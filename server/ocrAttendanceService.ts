import express from 'express';
import type { Request, Response, Router } from 'express';
import crypto from 'crypto';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  ServerAttendanceStatus,
  ServerQrLog,
  ServerStudentEntry,
  SharedAttendanceAuthedRequest,
  SharedAttendanceContext,
  VerifiedActor,
} from './qrAttendanceService';

const BANGLA_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeServerStudentId(raw: string): string {
  return (raw || '')
    .replace(/[০-৯]/g, d => BANGLA_DIGITS[d] ?? d)
    .trim()
    .toUpperCase()
    .replace(/^(STUDENT\s*ID|STD\s*ID|ID\s*NO|ROLL\s*NO|ID|NO|ROLL)\s*[:#.-]?\s*/i, '')
    .replace(/[\s_.,:;'"`~!?()[\]{}<>|\\/*+]+/g, '')
    .replace(/^-+|-+$/g, '');
}

const ALLOWED_ROI_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_ROI_BYTES = 2 * 1024 * 1024; // 2 MB cap for cropped scanning ROI
const OCR_VISION_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

function parseRetryDelaySeconds(rawMessage: string): number {
  const jsonMatch = rawMessage.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (jsonMatch) {
    return Math.max(30, Math.min(86400, Number(jsonMatch[1])));
  }
  const humanMatch = rawMessage.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+)/i);
  if (humanMatch) {
    const h = Number(humanMatch[1] || 0);
    const m = Number(humanMatch[2] || 0);
    const s = Number(humanMatch[3] || 0);
    return Math.max(30, Math.min(86400, h * 3600 + m * 60 + s));
  }
  return 600;
}

function classifyGeminiVisionError(err: unknown): {
  isQuota: boolean;
  retryAfterSeconds: number;
  message: string;
} {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message?: unknown }).message ?? 'Unknown error')
      : String(err ?? 'Unknown error');
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : undefined;
  const isQuota =
    status === 429 ||
    message.includes('"code":429') ||
    message.includes('RESOURCE_EXHAUSTED') ||
    /quota exceeded|rate limit/i.test(message);

  return {
    isQuota,
    retryAfterSeconds: isQuota ? parseRetryDelaySeconds(message) : 0,
    message,
  };
}

export function createOcrAttendanceRouter(ctx: SharedAttendanceContext): Router {
  const router = express.Router();
  const modelCooldownUntil = new Map<string, number>();
  const {
    db,
    persistDb,
    appendAudit,
    withSessionLock,
    requireAuth,
    findApprovedLeave,
    getDhakaParts,
    makeSessionKey,
  } = ctx;

  function findStudentByExactId(normalizedId: string): ServerStudentEntry | undefined {
    const clean = normalizeServerStudentId(normalizedId);
    if (!clean) return undefined;
    const all = Object.values(db.students);
    // Prefer Active enrollment record if multiple records share an ID
    const activeMatch = all.find(
      s => normalizeServerStudentId(s.studentId) === clean && s.status === 'Active'
    );
    if (activeMatch) return activeMatch;
    return all.find(s => normalizeServerStudentId(s.studentId) === clean);
  }

  function processSingleOcrVerification(params: {
    recognizedId: string;
    confidence: number;
    ocrEngine: 'gemini_vision' | 'tesseract_local' | 'hybrid' | 'manual';
    date: string;
    academicYear: string;
    className: string;
    sectionName: string;
    sessionType: string;
    periodIndex?: number;
    previewOnly?: boolean;
    deviceInfo: string;
    actor: VerifiedActor;
    overrideScannedAtIso?: string;
  }) {
    const {
      recognizedId,
      confidence,
      ocrEngine,
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
      previewOnly,
      deviceInfo,
      actor,
      overrideScannedAtIso,
    } = params;

    const cleanId = normalizeServerStudentId(recognizedId);
    const minConfidence = db.settings.ocrConfidenceThreshold ?? 75;

    if (!cleanId || cleanId.length < 2) {
      return {
        httpStatus: 422,
        body: {
          ok: false,
          code: 'LOW_CONFIDENCE',
          message: 'ID NOT CLEAR — PLEASE HOLD THE PAPER STEADY.',
          detail: 'No readable Student ID could be extracted.',
        },
      };
    }

    if (ocrEngine !== 'manual' && confidence < minConfidence) {
      appendAudit(
        actor.username,
        actor.role,
        'ocr_low_confidence',
        `Rejected uncertain OCR read "${cleanId}" (${Math.round(confidence)}% < ${minConfidence}%)`,
        deviceInfo
      );
      persistDb();
      return {
        httpStatus: 422,
        body: {
          ok: false,
          code: 'LOW_CONFIDENCE',
          message: 'ID NOT CLEAR — PLEASE HOLD THE PAPER STEADY.',
          detail: `Confidence ${Math.round(confidence)}% is below required ${minConfidence}% accuracy threshold.`,
          recognizedId: cleanId,
          confidence: Math.round(confidence),
        },
      };
    }

    const student = findStudentByExactId(cleanId);
    if (!student) {
      appendAudit(
        actor.username,
        actor.role,
        'ocr_student_not_found',
        `Student ID "${cleanId}" not found in database during OCR scan`,
        deviceInfo
      );
      persistDb();
      return {
        httpStatus: 404,
        body: {
          ok: false,
          code: 'STUDENT_NOT_FOUND',
          message: 'STUDENT NOT FOUND — INVALID ID.',
          detail: `No enrolled student matches Student ID "${cleanId}".`,
          recognizedId: cleanId,
        },
      };
    }

    if (student.status !== 'Active') {
      return {
        httpStatus: 403,
        body: {
          ok: false,
          code: 'STUDENT_NOT_FOUND',
          message: 'STUDENT NOT FOUND — INVALID ID.',
          detail: `Student status is "${student.status}" (not Active).`,
          recognizedId: cleanId,
        },
      };
    }

    // Strict Class, Section, and Academic Year boundary enforcement
    const yearMismatch = Boolean(academicYear && student.academicYear && student.academicYear !== academicYear);
    const classMismatch = student.className !== className;
    const sectionMismatch = student.sectionName !== sectionName;

    if (yearMismatch || classMismatch || sectionMismatch) {
      appendAudit(
        actor.username,
        actor.role,
        'ocr_class_section_mismatch',
        `Blocked attendance for ${student.studentId} (${student.className}-${student.sectionName}, ${student.academicYear}): scanner set to ${className}-${sectionName} (${academicYear})`,
        deviceInfo
      );
      persistDb();
      return {
        httpStatus: 409,
        body: {
          ok: false,
          code: 'CLASS_SECTION_MISMATCH',
          message: 'CLASS/SECTION MISMATCH — ATTENDANCE NOT RECORDED.',
          detail: `ID ${student.studentId} belongs to ${student.className} (${student.sectionName}, ${student.academicYear}). Selected session is ${className} (${sectionName}, ${academicYear}).`,
          student: {
            studentDbId: student.studentDbId,
            studentId: student.studentId,
            rollNumber: student.rollNumber,
            nameEn: student.nameEn,
            nameBn: student.nameBn,
            className: student.className,
            sectionName: student.sectionName,
            academicYear: student.academicYear,
            photoDataUrl: student.photoDataUrl,
          },
        },
      };
    }

    const sessionKey = makeSessionKey({
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
    });

    const recordCompoundKey = `${sessionKey}::${student.studentDbId}`;
    const existingLog = db.logs[recordCompoundKey];
    const existingSession = db.sessions[sessionKey];

    if (existingSession?.status === 'closed') {
      if (
        overrideScannedAtIso &&
        existingLog &&
        (existingLog.status === 'Present' || existingLog.status === 'Late')
      ) {
        return {
          httpStatus: 200,
          body: {
            ok: false,
            duplicate: true,
            code: 'ALREADY_PRESENT',
            message: 'ALREADY PRESENT — ATTENDANCE HAS BEEN RECORDED.',
            detail: `Recorded earlier at ${existingLog.scanTime} as ${existingLog.status}.`,
            student,
            record: existingLog,
          },
        };
      }
      return {
        httpStatus: 409,
        body: {
          ok: false,
          code: 'SESSION_CLOSED',
          message: 'Attendance session is already closed.',
          detail: `Session closed at ${existingSession.closedAt || ''}.`,
          student,
        },
      };
    }

    const scanMoment = overrideScannedAtIso ? new Date(overrideScannedAtIso) : new Date();
    const dhakaNow = getDhakaParts(Number.isNaN(scanMoment.getTime()) ? new Date() : scanMoment);

    if (db.settings.enforceTimeWindow) {
      if (dhakaNow.time24 < db.settings.openingTime || dhakaNow.time24 > db.settings.closingTime) {
        return {
          httpStatus: 409,
          body: {
            ok: false,
            code: 'OUTSIDE_TIME_WINDOW',
            message: `Attendance scanning is allowed only between ${db.settings.openingTime} and ${db.settings.closingTime} (BD Time).`,
            detail: `Current Bangladesh time: ${dhakaNow.time24}.`,
            student,
          },
        };
      }
    }

    if (existingLog) {
      return {
        httpStatus: 200,
        body: {
          ok: false,
          duplicate: true,
          code: 'ALREADY_PRESENT',
          message: 'ALREADY PRESENT — ATTENDANCE HAS BEEN RECORDED.',
          detail: `Recorded earlier at ${existingLog.scanTime} as ${existingLog.status}.`,
          student,
          record: existingLog,
        },
      };
    }

    const approvedLeave = findApprovedLeave(student.studentDbId, date);
    const computedStatus: ServerAttendanceStatus = approvedLeave
      ? 'Leave'
      : dhakaNow.time24 > db.settings.lateCutoffTime
      ? 'Late'
      : 'Present';

    if (previewOnly) {
      return {
        httpStatus: 200,
        body: {
          ok: true,
          previewOnly: true,
          code: 'READY_TO_CONFIRM',
          message: `Verified ID ${student.studentId}. Confirm to record as ${computedStatus}.`,
          computedStatus,
          student,
          confidence: Math.round(confidence),
          ocrEngine,
        },
      };
    }

    if (!existingSession) {
      db.sessions[sessionKey] = {
        id: sessionKey,
        sessionKey,
        date,
        academicYear,
        className,
        sectionName,
        sessionType,
        periodIndex,
        status: 'open',
        openedBy: actor.username,
        openedAt: scanMoment.toISOString(),
      };
    }

    const newRecord: ServerQrLog = {
      id: `ocr-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      sessionKey,
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
      studentDbId: student.studentDbId,
      studentId: student.studentId,
      rollNumber: student.rollNumber,
      studentNameEn: student.nameEn,
      studentNameBn: student.nameBn,
      photoDataUrl: student.photoDataUrl,
      status: computedStatus,
      scanTime: dhakaNow.timeWithSeconds,
      scannedAtIso: scanMoment.toISOString(),
      tokenVersion: student.qrTokenVersion || 1,
      operatorUsername: actor.username,
      operatorRole: actor.role,
      deviceInfo,
      syncStatus: 'synced',
      captureMethod: ocrEngine === 'manual' ? 'manual' : 'ocr',
      ocrConfidence: Math.round(confidence),
      ocrEngine,
      ...(approvedLeave ? { correctionReason: `Approved leave: ${approvedLeave.reason}` } : {}),
    };

    db.logs[recordCompoundKey] = newRecord;
    appendAudit(
      actor.username,
      actor.role,
      ocrEngine === 'manual' ? 'ocr_manual_recorded' : 'ocr_attendance_recorded',
      `${ocrEngine === 'manual' ? 'Manual ID' : `OCR (${ocrEngine}, ${Math.round(confidence)}%)`} marked ${student.nameEn} (${student.studentId}, ${className}-${sectionName}) as ${computedStatus}`,
      deviceInfo
    );
    persistDb();

    return {
      httpStatus: 200,
      body: {
        ok: true,
        duplicate: false,
        code: approvedLeave ? 'APPROVED_LEAVE' : 'RECORDED',
        message: approvedLeave
          ? 'APPROVED LEAVE — Student is on approved leave for today.'
          : 'ATTENDANCE SUCCESSFULLY RECORDED!',
        detail:
          approvedLeave
            ? `Leave dates: ${approvedLeave.startDate} to ${approvedLeave.endDate}`
            : computedStatus === 'Late'
            ? `Recorded as Late after ${db.settings.lateCutoffTime} BD Time.`
            : `Recorded Present at ${dhakaNow.timeWithSeconds} BD Time.`,
        student,
        record: newRecord,
      },
    };
  }

  // Health & OCR capability probe
  router.get('/health', (_req: Request, res: Response) => {
    const dhaka = getDhakaParts(new Date());
    const now = Date.now();
    const hasKey = Boolean(process.env.GEMINI_API_KEY);
    const availableModels = OCR_VISION_MODELS.filter(m => (modelCooldownUntil.get(m) || 0) <= now);
    res.json({
      ok: true,
      serverDateDhaka: dhaka.dateIso,
      serverTimeDhaka: dhaka.timeWithSeconds,
      hasOperators: Object.keys(db.operators).length > 0,
      geminiConfigured: hasKey,
      cloudVisionAvailable: hasKey && availableModels.length > 0,
    });
  });

  // Server-side Vision OCR for handwritten & printed numeric Student IDs inside ROI crop
  router.post('/recognize', requireAuth, async (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.scannerAllowedRoles.includes(actor.role)) {
      return res.status(403).json({
        error: `Access Denied (403): Role "${actor.role}" is not permitted to run Smart ID OCR.`,
      });
    }

    const { imageBase64, mimeType } = req.body ?? {};
    if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
      return res.status(400).json({ error: 'Cropped ROI imageBase64 is required.' });
    }

    const cleanMime = typeof mimeType === 'string' ? mimeType.trim().toLowerCase() : 'image/jpeg';
    if (!ALLOWED_ROI_MIMES.has(cleanMime)) {
      return res.status(400).json({ error: 'Unsupported ROI image type.' });
    }

    const strippedBase64 = imageBase64.replace(/^data:image\/[a-z]+;base64,/i, '').trim();
    const byteSize = Buffer.byteLength(strippedBase64, 'base64');
    if (byteSize <= 0 || byteSize > MAX_ROI_BYTES) {
      return res.status(413).json({ error: 'Cropped ROI image exceeds 2 MB limit.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        code: 'AI_UNAVAILABLE',
        error: 'Cloud handwriting OCR is unconfigured on server; local offline OCR can still be used.',
      });
    }

    const nowMs = Date.now();
    const activeModels = OCR_VISION_MODELS.filter(m => (modelCooldownUntil.get(m) || 0) <= nowMs);
    if (activeModels.length === 0) {
      const nextReadyMs = Math.min(...OCR_VISION_MODELS.map(m => modelCooldownUntil.get(m) || nowMs));
      const retryAfterSeconds = Math.max(30, Math.ceil((nextReadyMs - nowMs) / 1000));
      return res.status(429).json({
        ok: false,
        status: 'UNAVAILABLE',
        code: 'QUOTA_EXCEEDED',
        retryAfterSeconds,
        error:
          'Cloud Vision OCR free-tier quota exceeded. Local offline OCR is active. Select a billing-enabled API key in Settings > Secrets to increase cloud quota.',
      });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const systemInstruction = `You are a precision optical character recognition (OCR) engine reading handwritten or printed Student IDs written on white paper inside a school attendance camera frame.
Rules:
1. Read ONLY Student IDs clearly visible inside the cropped box. Ignore faint background artifacts or stray pen dots.
2. Convert Bangla digits (০-৯) to Western ASCII digits (0-9) and remove internal spaces or decorative labels like "ID:", "No:", "Roll:".
3. If TWO OR MORE different Student ID numbers appear in the same frame, set status="MULTIPLE_IDS", list all distinct IDs in detectedIds, and set primaryId="".
4. If the image is blank, shows no readable Student ID number, set status="NO_ID", confidence=0, primaryId="".
5. If the handwriting/print is blurry, cropped off, occluded, poorly lit, or ambiguous (e.g. unclear whether digit is 3/8 or 1/7), set status="UNCLEAR", reduce confidence accordingly (<70), and explain briefly. NEVER guess an uncertain digit.
6. Only set status="CLEAR_SINGLE" with confidence 75-99 when a single Student ID is unambiguously readable.`;

    let lastNonQuotaMessage = '';
    let maxQuotaRetrySec = 0;

    for (const modelName of activeModels) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              role: 'user',
              parts: [
                { text: 'Read the handwritten or printed Student ID shown inside this cropped camera box.' },
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: strippedBase64,
                  },
                },
              ],
            },
          ],
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                status: {
                  type: Type.STRING,
                  description: 'CLEAR_SINGLE, MULTIPLE_IDS, UNCLEAR, or NO_ID',
                },
                primaryId: {
                  type: Type.STRING,
                  description: 'Normalized single Student ID or empty string if unclear/multiple/none',
                },
                detectedIds: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'List of distinct Student ID candidates detected in the frame',
                },
                confidence: {
                  type: Type.INTEGER,
                  description: 'Confidence score from 0 to 100',
                },
                isBlurry: { type: Type.BOOLEAN },
                isLowLight: { type: Type.BOOLEAN },
                reason: { type: Type.STRING },
              },
            },
          },
        });

        const rawJson = (response.text || '{}')
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/```$/i, '')
          .trim();
        const parsed = JSON.parse(rawJson) as {
          status?: string;
          primaryId?: string;
          detectedIds?: unknown[];
          confidence?: number;
          isBlurry?: boolean;
          isLowLight?: boolean;
          reason?: string;
        };

        const detectedIds = Array.isArray(parsed.detectedIds)
          ? Array.from(
              new Set(
                parsed.detectedIds
                  .map(v => normalizeServerStudentId(String(v || '')))
                  .filter(v => v.length >= 2)
              )
            )
          : [];
        const primaryId = normalizeServerStudentId(String(parsed.primaryId || ''));
        if (primaryId && !detectedIds.includes(primaryId)) {
          detectedIds.unshift(primaryId);
        }

        const multipleIdsDetected = parsed.status === 'MULTIPLE_IDS' || detectedIds.length > 1;
        const confidence = Math.max(0, Math.min(100, Math.round(Number(parsed.confidence || 0))));
        const normalizedStatus = multipleIdsDetected
          ? 'MULTIPLE_IDS'
          : parsed.status === 'NO_ID' || (!primaryId && detectedIds.length === 0)
          ? 'NO_ID'
          : parsed.status === 'UNCLEAR' || !primaryId
          ? 'UNCLEAR'
          : 'CLEAR_SINGLE';

        return res.json({
          ok: true,
          status: normalizedStatus,
          primaryId: multipleIdsDetected ? null : primaryId || detectedIds[0] || null,
          detectedIds,
          multipleIdsDetected,
          confidence: multipleIdsDetected ? Math.min(confidence, 50) : confidence,
          isBlurry: Boolean(parsed.isBlurry),
          isLowLight: Boolean(parsed.isLowLight),
          reason: typeof parsed.reason === 'string' ? parsed.reason.slice(0, 200) : '',
          engine: 'gemini_vision',
        });
      } catch (err) {
        const classified = classifyGeminiVisionError(err);
        if (classified.isQuota) {
          modelCooldownUntil.set(modelName, Date.now() + classified.retryAfterSeconds * 1000);
          maxQuotaRetrySec = Math.max(maxQuotaRetrySec, classified.retryAfterSeconds);
          console.warn(
            `OCR Vision quota limit reached for ${modelName}; cooling down for ${classified.retryAfterSeconds}s.`
          );
          continue;
        }
        lastNonQuotaMessage = classified.message;
        console.warn(`OCR Vision (${modelName}) error: ${classified.message.slice(0, 240)}`);
        break;
      }
    }

    if (maxQuotaRetrySec > 0 && !lastNonQuotaMessage) {
      return res.status(429).json({
        ok: false,
        status: 'UNAVAILABLE',
        code: 'QUOTA_EXCEEDED',
        retryAfterSeconds: maxQuotaRetrySec,
        error:
          'Cloud Vision OCR quota exceeded. Switched to local offline OCR; select a billing-enabled API key in Settings > Secrets to increase quota.',
      });
    }

    return res.status(502).json({
      ok: false,
      status: 'ERROR',
      code: 'AI_ERROR',
      error: 'Cloud handwriting recognition request failed. Please retry or use local OCR.',
    });
  });

  // Server-side Student ID Verification + Atomic Attendance Recording
  router.post('/verify-and-record', requireAuth, async (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.scannerAllowedRoles.includes(actor.role)) {
      return res.status(403).json({
        error: `Access Denied (403): Role "${actor.role}" is not permitted to record OCR attendance.`,
      });
    }

    const {
      recognizedId,
      confidence,
      ocrEngine,
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
      previewOnly,
      deviceInfo,
      overrideScannedAtIso,
    } = req.body ?? {};

    if (typeof recognizedId !== 'string' || !date || !className || !sectionName) {
      return res.status(400).json({ error: 'recognizedId, date, className, and sectionName are required.' });
    }

    const sessionKey = makeSessionKey({
      date: String(date),
      academicYear: String(academicYear || ''),
      className: String(className),
      sectionName: String(sectionName),
      sessionType: String(sessionType || 'Morning Assembly'),
      periodIndex: periodIndex ? Number(periodIndex) : undefined,
    });

    const engineVal =
      ocrEngine === 'gemini_vision' ||
      ocrEngine === 'tesseract_local' ||
      ocrEngine === 'hybrid' ||
      ocrEngine === 'manual'
        ? ocrEngine
        : 'hybrid';

    const result = await withSessionLock(sessionKey, () =>
      processSingleOcrVerification({
        recognizedId,
        confidence: Number(confidence ?? 0),
        ocrEngine: engineVal,
        date: String(date),
        academicYear: String(academicYear || ''),
        className: String(className),
        sectionName: String(sectionName),
        sessionType: String(sessionType || 'Morning Assembly'),
        periodIndex: periodIndex ? Number(periodIndex) : undefined,
        previewOnly: Boolean(previewOnly),
        deviceInfo: String(deviceInfo || req.headers['user-agent'] || 'Smart ID Camera').slice(0, 140),
        actor,
        overrideScannedAtIso: typeof overrideScannedAtIso === 'string' ? overrideScannedAtIso : undefined,
      })
    );

    return res.status(result.httpStatus).json(result.body);
  });

  // Authorized Manual Backup Attendance Recording
  router.post('/manual-record', requireAuth, async (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.scannerAllowedRoles.includes(actor.role)) {
      return res.status(403).json({ error: 'Access Denied (403): Role not authorized for manual attendance entry.' });
    }

    const {
      studentId,
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
      reason,
      deviceInfo,
    } = req.body ?? {};

    if (typeof studentId !== 'string' || !date || !className || !sectionName) {
      return res.status(400).json({ error: 'studentId, date, className, and sectionName are required.' });
    }

    const sessionKey = makeSessionKey({
      date: String(date),
      academicYear: String(academicYear || ''),
      className: String(className),
      sectionName: String(sectionName),
      sessionType: String(sessionType || 'Morning Assembly'),
      periodIndex: periodIndex ? Number(periodIndex) : undefined,
    });

    const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim() : 'Teacher manual backup lookup';

    const result = await withSessionLock(sessionKey, () => {
      const out = processSingleOcrVerification({
        recognizedId: studentId,
        confidence: 100,
        ocrEngine: 'manual',
        date: String(date),
        academicYear: String(academicYear || ''),
        className: String(className),
        sectionName: String(sectionName),
        sessionType: String(sessionType || 'Morning Assembly'),
        periodIndex: periodIndex ? Number(periodIndex) : undefined,
        previewOnly: false,
        deviceInfo: `${String(deviceInfo || 'Manual Backup').slice(0, 80)} (${cleanReason.slice(0, 50)})`,
        actor,
      });
      return out;
    });

    return res.status(result.httpStatus).json(result.body);
  });

  // Scoped server-side search by Student ID or Name (max 10 matches, never exposes full DB)
  router.get('/search-student', requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.scannerAllowedRoles.includes(actor.role)) {
      return res.status(403).json({ error: 'Access Denied (403): Role cannot search student attendance.' });
    }

    const rawQuery = String(req.query.q || '').trim();
    const className = String(req.query.className || '').trim();
    const sectionName = String(req.query.sectionName || '').trim();
    const academicYear = String(req.query.academicYear || '').trim();

    if (rawQuery.length < 2) {
      return res.status(400).json({ error: 'Enter at least 2 characters to search.' });
    }

    const qLower = rawQuery.toLowerCase();
    const qNormId = normalizeServerStudentId(rawQuery);

    const matches = Object.values(db.students)
      .filter(s => {
        if (s.status !== 'Active') return false;
        const idHit = qNormId ? normalizeServerStudentId(s.studentId).includes(qNormId) : false;
        const nameHit =
          s.nameEn.toLowerCase().includes(qLower) || s.nameBn.toLowerCase().includes(qLower);
        const rollHit = s.rollNumber.toLowerCase() === qLower;
        return idHit || nameHit || rollHit;
      })
      .sort((a, b) => {
        const aCtx =
          (className ? a.className === className : true) &&
          (sectionName ? a.sectionName === sectionName : true) &&
          (academicYear ? !a.academicYear || a.academicYear === academicYear : true)
            ? 0
            : 1;
        const bCtx =
          (className ? b.className === className : true) &&
          (sectionName ? b.sectionName === sectionName : true) &&
          (academicYear ? !b.academicYear || b.academicYear === academicYear : true)
            ? 0
            : 1;
        if (aCtx !== bCtx) return aCtx - bCtx;
        return Number(a.rollNumber || 9999) - Number(b.rollNumber || 9999);
      })
      .slice(0, 10)
      .map(s => ({
        studentDbId: s.studentDbId,
        studentId: s.studentId,
        rollNumber: s.rollNumber,
        nameEn: s.nameEn,
        nameBn: s.nameBn,
        className: s.className,
        sectionName: s.sectionName,
        academicYear: s.academicYear,
        photoDataUrl: s.photoDataUrl,
      }));

    return res.json({ ok: true, results: matches });
  });

  // Live Dashboard Stats & Session Logs (no full student directory leak)
  router.get('/session-summary', requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.scannerAllowedRoles.includes(actor.role)) {
      return res.status(403).json({ error: 'Access Denied (403).' });
    }

    const date = String(req.query.date || '').trim();
    const academicYear = String(req.query.academicYear || '').trim();
    const className = String(req.query.className || '').trim();
    const sectionName = String(req.query.sectionName || '').trim();
    const sessionType = String(req.query.sessionType || 'Morning Assembly').trim();
    const periodIndex = req.query.periodIndex ? Number(req.query.periodIndex) : undefined;

    if (!date || !className || !sectionName) {
      return res.status(400).json({ error: 'date, className, and sectionName are required.' });
    }

    const sessionKey = makeSessionKey({
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
    });

    const totalStudents = Object.values(db.students).filter(
      s =>
        s.status === 'Active' &&
        s.className === className &&
        s.sectionName === sectionName &&
        (!academicYear || !s.academicYear || s.academicYear === academicYear)
    ).length;

    const logs = Object.values(db.logs)
      .filter(l => l.sessionKey === sessionKey)
      .sort((a, b) => b.scannedAtIso.localeCompare(a.scannedAtIso));

    const presentCount = logs.filter(l => l.status === 'Present').length;
    const lateCount = logs.filter(l => l.status === 'Late').length;
    const absentCount = logs.filter(l => l.status === 'Absent').length;
    const leaveCount = logs.filter(l => l.status === 'Leave').length;
    const pendingCount = Math.max(0, totalStudents - (presentCount + lateCount + absentCount + leaveCount));
    const attendancePct =
      totalStudents > 0 ? Math.round(((presentCount + lateCount) / totalStudents) * 100) : 0;

    return res.json({
      ok: true,
      sessionKey,
      session: db.sessions[sessionKey] || null,
      settings: db.settings,
      stats: {
        totalStudents,
        presentCount,
        lateCount,
        absentCount,
        leaveCount,
        pendingCount,
        attendancePct,
      },
      logs,
    });
  });

  // Batch reconcile offline OCR queue idempotently
  router.post('/sync-queue', requireAuth, async (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.scannerAllowedRoles.includes(actor.role)) {
      return res.status(403).json({ error: 'Role not authorized for OCR queue sync.' });
    }
    const { items } = req.body ?? {};
    if (!Array.isArray(items)) {
      return res.status(400).json({ error: 'items array required.' });
    }

    const results: Array<{
      queueId: string;
      status: 'synced' | 'duplicate' | 'rejected';
      code: string;
      message: string;
      record?: ServerQrLog;
    }> = [];

    for (const item of items) {
      if (!item || typeof item.id !== 'string' || typeof item.recognizedStudentId !== 'string') continue;
      const sessionKey = makeSessionKey({
        date: String(item.date),
        academicYear: String(item.academicYear || ''),
        className: String(item.className),
        sectionName: String(item.sectionName),
        sessionType: String(item.sessionType || 'Morning Assembly'),
        periodIndex: item.periodIndex ? Number(item.periodIndex) : undefined,
      });

      const out = await withSessionLock(sessionKey, () =>
        processSingleOcrVerification({
          recognizedId: item.recognizedStudentId,
          confidence: Number(item.confidence ?? 80),
          ocrEngine:
            item.ocrEngine === 'gemini_vision' ||
            item.ocrEngine === 'tesseract_local' ||
            item.ocrEngine === 'hybrid' ||
            item.ocrEngine === 'manual'
              ? item.ocrEngine
              : 'tesseract_local',
          date: String(item.date),
          academicYear: String(item.academicYear || ''),
          className: String(item.className),
          sectionName: String(item.sectionName),
          sessionType: String(item.sessionType || 'Morning Assembly'),
          periodIndex: item.periodIndex ? Number(item.periodIndex) : undefined,
          previewOnly: false,
          deviceInfo: String(item.deviceId || 'Offline OCR Queue'),
          actor,
          overrideScannedAtIso: typeof item.scannedAtIso === 'string' ? item.scannedAtIso : undefined,
        })
      );

      if (out.body.ok) {
        results.push({
          queueId: item.id,
          status: 'synced',
          code: out.body.code,
          message: out.body.message,
          record: out.body.record,
        });
      } else if (out.body.duplicate) {
        results.push({
          queueId: item.id,
          status: 'duplicate',
          code: out.body.code,
          message: out.body.message,
          record: out.body.record,
        });
      } else {
        results.push({
          queueId: item.id,
          status: 'rejected',
          code: out.body.code,
          message: out.body.message,
        });
      }
    }

    return res.json({ ok: true, results });
  });

  return router;
}
