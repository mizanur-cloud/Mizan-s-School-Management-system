import { erpDb } from '../../db/erpDatabase';
import {
  AttendanceStatus,
  ErpUserRole,
  OcrOfflineQueueItem,
  QrAttendanceLogRecord,
  QrAttendanceSessionRecord,
  QrAttendanceSessionType,
  QrAttendanceSettings,
} from '../types';
import { buildSessionKey, getBangladeshDateTime } from '../../utils/qrTokenGenerator';
import { normalizeStudentIdString } from '../../utils/ocrImageProcessor';
import {
  getDeviceId,
  resolveAuthBearerToken,
  syncAllLogsToDailyRegisters,
  syncClassSectionDailyRegister,
} from './qrAttendanceClient';

export interface OcrVisionApiResult {
  ok: boolean;
  status: 'CLEAR_SINGLE' | 'MULTIPLE_IDS' | 'UNCLEAR' | 'NO_ID' | 'UNAVAILABLE' | 'ERROR';
  code?: 'QUOTA_EXCEEDED' | 'AI_UNAVAILABLE' | 'AI_ERROR';
  retryAfterSeconds?: number;
  primaryId: string | null;
  detectedIds: string[];
  multipleIdsDetected: boolean;
  confidence: number;
  isBlurry: boolean;
  isLowLight: boolean;
  reason?: string;
  engine: 'gemini_vision';
  error?: string;
}

export interface OcrVerificationOutcome {
  ok: boolean;
  previewOnly?: boolean;
  duplicate?: boolean;
  offlineQueued?: boolean;
  code:
    | 'RECORDED'
    | 'READY_TO_CONFIRM'
    | 'ALREADY_PRESENT'
    | 'APPROVED_LEAVE'
    | 'LOW_CONFIDENCE'
    | 'STUDENT_NOT_FOUND'
    | 'CLASS_SECTION_MISMATCH'
    | 'SESSION_CLOSED'
    | 'OUTSIDE_TIME_WINDOW'
    | 'OFFLINE_QUEUED'
    | 'UNAUTHORIZED'
    | 'ERROR';
  message: string;
  detail?: string;
  computedStatus?: AttendanceStatus;
  confidence?: number;
  ocrEngine?: 'gemini_vision' | 'tesseract_local' | 'hybrid' | 'manual';
  student?: {
    studentDbId: string;
    studentId: string;
    rollNumber: string;
    nameEn: string;
    nameBn: string;
    className: string;
    sectionName: string;
    academicYear?: string;
    photoDataUrl?: string;
  };
  record?: QrAttendanceLogRecord;
}

export interface OcrSessionStats {
  totalStudents: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  leaveCount: number;
  pendingCount: number;
  attendancePct: number;
}

export interface ServerStudentSearchItem {
  studentDbId: string;
  studentId: string;
  rollNumber: string;
  nameEn: string;
  nameBn: string;
  className: string;
  sectionName: string;
  academicYear: string;
  photoDataUrl?: string;
}

export async function checkOcrServerHealth(): Promise<{
  online: boolean;
  geminiConfigured: boolean;
  cloudVisionAvailable?: boolean;
  hasOperators?: boolean;
  serverDateDhaka?: string;
  serverTimeDhaka?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { online: false, geminiConfigured: false, cloudVisionAvailable: false };
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2800);
  try {
    const resp = await fetch('/api/ocr-attendance/health', {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!resp.ok) return { online: false, geminiConfigured: false, cloudVisionAvailable: false };
    const json = (await resp.json()) as {
      ok?: boolean;
      geminiConfigured?: boolean;
      cloudVisionAvailable?: boolean;
      hasOperators?: boolean;
      serverDateDhaka?: string;
      serverTimeDhaka?: string;
    };
    return {
      online: Boolean(json.ok),
      geminiConfigured: Boolean(json.geminiConfigured),
      cloudVisionAvailable:
        typeof json.cloudVisionAvailable === 'boolean'
          ? json.cloudVisionAvailable
          : Boolean(json.geminiConfigured),
      hasOperators: json.hasOperators,
      serverDateDhaka: json.serverDateDhaka,
      serverTimeDhaka: json.serverTimeDhaka,
    };
  } catch {
    return { online: false, geminiConfigured: false, cloudVisionAvailable: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function recognizeWithServerVision(
  roiImageDataUrl: string
): Promise<OcrVisionApiResult> {
  const token = await resolveAuthBearerToken();
  if (!token) {
    return {
      ok: false,
      status: 'ERROR',
      primaryId: null,
      detectedIds: [],
      multipleIdsDetected: false,
      confidence: 0,
      isBlurry: false,
      isLowLight: false,
      engine: 'gemini_vision',
      error: 'Authentication token required for server OCR.',
    };
  }

  try {
    const resp = await fetch('/api/ocr-attendance/recognize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        imageBase64: roiImageDataUrl,
        mimeType: roiImageDataUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
      }),
    });

    if (resp.status === 429) {
      const err = (await resp.json().catch(() => ({}))) as {
        error?: string;
        retryAfterSeconds?: number;
      };
      return {
        ok: false,
        status: 'UNAVAILABLE',
        code: 'QUOTA_EXCEEDED',
        retryAfterSeconds: err.retryAfterSeconds ?? 600,
        primaryId: null,
        detectedIds: [],
        multipleIdsDetected: false,
        confidence: 0,
        isBlurry: false,
        isLowLight: false,
        engine: 'gemini_vision',
        error: err.error || 'Cloud Vision OCR quota reached.',
      };
    }

    if (resp.status === 503) {
      return {
        ok: false,
        status: 'UNAVAILABLE',
        code: 'AI_UNAVAILABLE',
        primaryId: null,
        detectedIds: [],
        multipleIdsDetected: false,
        confidence: 0,
        isBlurry: false,
        isLowLight: false,
        engine: 'gemini_vision',
      };
    }

    if (!resp.ok) {
      const err = (await resp.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        status: 'ERROR',
        code: 'AI_ERROR',
        primaryId: null,
        detectedIds: [],
        multipleIdsDetected: false,
        confidence: 0,
        isBlurry: false,
        isLowLight: false,
        engine: 'gemini_vision',
        error: err.error || 'OCR service error',
      };
    }

    const json = (await resp.json()) as OcrVisionApiResult;
    return json;
  } catch {
    return {
      ok: false,
      status: 'UNAVAILABLE',
      primaryId: null,
      detectedIds: [],
      multipleIdsDetected: false,
      confidence: 0,
      isBlurry: false,
      isLowLight: false,
      engine: 'gemini_vision',
    };
  }
}

async function queueOfflineOcrScan(params: {
  recognizedId: string;
  confidence: number;
  ocrEngine: 'gemini_vision' | 'tesseract_local' | 'hybrid' | 'manual';
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  actor: { username: string; role: ErpUserRole };
}): Promise<OcrVerificationOutcome> {
  const cleanId = normalizeStudentIdString(params.recognizedId);
  const sessionKey = buildSessionKey({
    date: params.date,
    academicYear: params.academicYear,
    className: params.className,
    sectionName: params.sectionName,
    sessionType: params.sessionType,
    periodIndex: params.periodIndex,
  });

  // Prevent queueing duplicate of same ID within same offline session
  const alreadyLogged = await erpDb.qrAttendanceLogs
    .where('sessionKey')
    .equals(sessionKey)
    .filter(l => normalizeStudentIdString(l.studentId) === cleanId)
    .first();

  if (alreadyLogged) {
    return {
      ok: false,
      duplicate: true,
      code: 'ALREADY_PRESENT',
      message: 'ALREADY PRESENT — ATTENDANCE HAS BEEN RECORDED.',
      detail: `Recorded earlier at ${alreadyLogged.scanTime} as ${alreadyLogged.status}.`,
      record: alreadyLogged,
    };
  }

  const alreadyQueued = await erpDb.ocrOfflineQueue
    .where('sessionKey')
    .equals(sessionKey)
    .filter(q => q.status === 'pending' && normalizeStudentIdString(q.recognizedStudentId) === cleanId)
    .first();

  if (alreadyQueued) {
    return {
      ok: false,
      duplicate: true,
      offlineQueued: true,
      code: 'ALREADY_PRESENT',
      message: 'ALREADY PRESENT — ATTENDANCE HAS BEEN RECORDED.',
      detail: `Student ID ${cleanId} is already queued for server verification (${alreadyQueued.scanTimeLocal}).`,
    };
  }

  const dhaka = getBangladeshDateTime();
  const item: OcrOfflineQueueItem = {
    id: `ocrq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    recognizedStudentId: cleanId,
    confidence: Math.round(params.confidence),
    ocrEngine: params.ocrEngine,
    sessionKey,
    date: params.date,
    academicYear: params.academicYear,
    className: params.className,
    sectionName: params.sectionName,
    sessionType: params.sessionType,
    periodIndex: params.periodIndex,
    scannedAtIso: new Date().toISOString(),
    scanTimeLocal: dhaka.timeWithSeconds,
    deviceId: getDeviceId(),
    operatorUsername: params.actor.username,
    operatorRole: params.actor.role,
    status: 'pending',
    retryCount: 0,
    createdAt: new Date().toISOString(),
  };

  await erpDb.ocrOfflineQueue.put(item);

  // Also record local pending attendance log & daily register immediately so Attendance & Dashboard update right away
  const localStudents = await erpDb.students.toArray();
  const matchedStu = localStudents.find(
    s => normalizeStudentIdString(s.studentId) === cleanId
  );
  if (matchedStu) {
    const localLog: QrAttendanceLogRecord = {
      id: `qrl-ocroff-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      sessionKey,
      date: params.date,
      academicYear: params.academicYear,
      className: params.className,
      sectionName: params.sectionName,
      sessionType: params.sessionType,
      periodIndex: params.periodIndex,
      studentDbId: matchedStu.id,
      studentId: matchedStu.studentId,
      rollNumber: matchedStu.rollNumber,
      studentNameEn: matchedStu.nameEn,
      studentNameBn: matchedStu.nameBn,
      photoDataUrl: matchedStu.photoDataUrl,
      status: 'Present',
      scanTime: dhaka.timeWithSeconds,
      scannedAtIso: item.scannedAtIso,
      tokenVersion: matchedStu.qrTokenVersion || 1,
      operatorUsername: params.actor.username,
      operatorRole: params.actor.role,
      deviceInfo: item.deviceId,
      syncStatus: 'pending',
      captureMethod: 'ocr',
      ocrConfidence: Math.round(params.confidence),
      ocrEngine: params.ocrEngine,
    };
    await erpDb.qrAttendanceLogs.put(localLog);
    await syncClassSectionDailyRegister({
      date: params.date,
      academicYear: params.academicYear,
      className: params.className,
      sectionName: params.sectionName,
      actorUsername: params.actor.username,
    });
  }

  return {
    ok: false,
    offlineQueued: true,
    code: 'OFFLINE_QUEUED',
    message: 'OFFLINE QUEUED — Saved locally for server verification.',
    detail: `ID ${cleanId} (${Math.round(params.confidence)}%) queued at ${dhaka.timeWithSeconds} BD Time. Will verify and commit when connection restores.`,
    student: matchedStu
      ? {
          studentDbId: matchedStu.id,
          studentId: matchedStu.studentId,
          rollNumber: matchedStu.rollNumber,
          nameEn: matchedStu.nameEn,
          nameBn: matchedStu.nameBn,
          className: matchedStu.className,
          sectionName: matchedStu.sectionName,
          academicYear: matchedStu.academicYear,
          photoDataUrl: matchedStu.photoDataUrl,
        }
      : undefined,
  };
}

export async function verifyAndRecordOcrAttendance(params: {
  recognizedId: string;
  confidence: number;
  ocrEngine: 'gemini_vision' | 'tesseract_local' | 'hybrid' | 'manual';
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  previewOnly?: boolean;
  actor: { username: string; role: ErpUserRole };
}): Promise<OcrVerificationOutcome> {
  const token = await resolveAuthBearerToken();
  if (!token) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Unauthorized: Sign in as an authorized teacher or administrator first.',
    };
  }

  const onlineLikely = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!onlineLikely) {
    if (params.previewOnly) {
      return {
        ok: false,
        code: 'ERROR',
        message: 'Internet disconnected — Server verification unavailable right now.',
      };
    }
    return queueOfflineOcrScan(params);
  }

  try {
    const resp = await fetch('/api/ocr-attendance/verify-and-record', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        recognizedId: params.recognizedId,
        confidence: params.confidence,
        ocrEngine: params.ocrEngine,
        date: params.date,
        academicYear: params.academicYear,
        className: params.className,
        sectionName: params.sectionName,
        sessionType: params.sessionType,
        periodIndex: params.periodIndex,
        previewOnly: Boolean(params.previewOnly),
        deviceInfo: getDeviceId(),
      }),
    });

    if (resp.status === 401) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Session expired or invalid authorization. Please sign in again.',
      };
    }

    const json = (await resp.json()) as OcrVerificationOutcome & { error?: string };
    if (resp.status === 403 && json.code !== 'STUDENT_NOT_FOUND') {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: json.error || json.message || 'Access denied.',
      };
    }

    if (json.record) {
      await erpDb.qrAttendanceLogs.put({
        ...json.record,
        captureMethod: json.record.captureMethod || 'ocr',
        syncStatus: 'synced',
      });
      await syncClassSectionDailyRegister({
        date: json.record.date || params.date,
        academicYear: json.record.academicYear || params.academicYear,
        className: json.record.className || params.className,
        sectionName: json.record.sectionName || params.sectionName,
        actorUsername: json.record.operatorUsername || params.actor.username,
      });
    }

    return json;
  } catch {
    if (params.previewOnly) {
      return {
        ok: false,
        code: 'ERROR',
        message: 'Network unreachable — Could not verify Student ID with server.',
      };
    }
    return queueOfflineOcrScan(params);
  }
}

export async function recordManualOcrBackup(params: {
  studentId: string;
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  reason?: string;
  actor: { username: string; role: ErpUserRole };
}): Promise<OcrVerificationOutcome> {
  const token = await resolveAuthBearerToken();
  if (!token) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Authentication required to submit manual attendance.',
    };
  }

  try {
    const resp = await fetch('/api/ocr-attendance/manual-record', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        studentId: params.studentId,
        date: params.date,
        academicYear: params.academicYear,
        className: params.className,
        sectionName: params.sectionName,
        sessionType: params.sessionType,
        periodIndex: params.periodIndex,
        reason: params.reason,
        deviceInfo: getDeviceId(),
      }),
    });

    if (resp.status === 401 || resp.status === 403) {
      const err = (await resp.json().catch(() => ({}))) as { error?: string; message?: string };
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: err.error || err.message || 'Authorization denied.',
      };
    }

    const json = (await resp.json()) as OcrVerificationOutcome;
    if (json.record) {
      await erpDb.qrAttendanceLogs.put({
        ...json.record,
        captureMethod: json.record.captureMethod || 'manual',
        syncStatus: 'synced',
      });
      await syncClassSectionDailyRegister({
        date: json.record.date || params.date,
        academicYear: json.record.academicYear || params.academicYear,
        className: json.record.className || params.className,
        sectionName: json.record.sectionName || params.sectionName,
        actorUsername: json.record.operatorUsername || params.actor.username,
      });
    }
    return json;
  } catch {
    return queueOfflineOcrScan({
      recognizedId: params.studentId,
      confidence: 100,
      ocrEngine: 'manual',
      date: params.date,
      academicYear: params.academicYear,
      className: params.className,
      sectionName: params.sectionName,
      sessionType: params.sessionType,
      periodIndex: params.periodIndex,
      actor: params.actor,
    });
  }
}

export async function searchStudentsOnServer(params: {
  query: string;
  className?: string;
  sectionName?: string;
  academicYear?: string;
}): Promise<{ ok: boolean; results: ServerStudentSearchItem[]; error?: string }> {
  const token = await resolveAuthBearerToken();
  if (!token) {
    return { ok: false, results: [], error: 'Sign in required.' };
  }
  const clean = params.query.trim();
  if (clean.length < 2) {
    return { ok: true, results: [] };
  }

  try {
    const qs = new URLSearchParams({
      q: clean,
      ...(params.className ? { className: params.className } : {}),
      ...(params.sectionName ? { sectionName: params.sectionName } : {}),
      ...(params.academicYear ? { academicYear: params.academicYear } : {}),
    });
    const resp = await fetch(`/api/ocr-attendance/search-student?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!resp.ok) {
      const err = (await resp.json().catch(() => ({}))) as { error?: string };
      return { ok: false, results: [], error: err.error || 'Search failed.' };
    }
    const json = (await resp.json()) as { results?: ServerStudentSearchItem[] };
    return { ok: true, results: Array.isArray(json.results) ? json.results : [] };
  } catch {
    return { ok: false, results: [], error: 'Offline: Server student search unavailable.' };
  }
}

export async function fetchOcrSessionSummary(params: {
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  fallbackClassCount?: number;
}): Promise<{
  session: QrAttendanceSessionRecord | null;
  settings?: QrAttendanceSettings;
  stats: OcrSessionStats;
  logs: QrAttendanceLogRecord[];
  fromServer: boolean;
}> {
  const sessionKey = buildSessionKey(params);
  const token = await resolveAuthBearerToken();

  if (token && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const qs = new URLSearchParams({
        date: params.date,
        academicYear: params.academicYear,
        className: params.className,
        sectionName: params.sectionName,
        sessionType: params.sessionType,
        ...(params.periodIndex ? { periodIndex: String(params.periodIndex) } : {}),
      });
      const resp = await fetch(`/api/ocr-attendance/session-summary?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          session?: QrAttendanceSessionRecord | null;
          settings?: QrAttendanceSettings;
          stats: OcrSessionStats;
          logs?: QrAttendanceLogRecord[];
        };
        const serverLogs = Array.isArray(json.logs) ? json.logs : [];
        if (json.session) await erpDb.qrAttendanceSessions.put(json.session);
        if (json.settings) await erpDb.qrAttendanceSettings.put(json.settings);
        if (serverLogs.length > 0) {
          await erpDb.qrAttendanceLogs.bulkPut(serverLogs);
          await syncClassSectionDailyRegister({
            date: params.date,
            academicYear: params.academicYear,
            className: params.className,
            sectionName: params.sectionName,
            actorUsername: serverLogs[0]?.operatorUsername || 'System',
          });
        }
        const mergedLocal = await erpDb.qrAttendanceLogs
          .where('sessionKey')
          .equals(sessionKey)
          .toArray();
        mergedLocal.sort((a, b) => b.scannedAtIso.localeCompare(a.scannedAtIso));
        return {
          session: json.session || null,
          settings: json.settings,
          stats: json.stats,
          logs: mergedLocal,
          fromServer: true,
        };
      }
    } catch {
      // Fallback to local records
    }
  }

  const localSess = (await erpDb.qrAttendanceSessions.get(sessionKey)) || null;
  const localLogs = await erpDb.qrAttendanceLogs
    .where('sessionKey')
    .equals(sessionKey)
    .toArray();
  localLogs.sort((a, b) => b.scannedAtIso.localeCompare(a.scannedAtIso));

  const totalStudents = params.fallbackClassCount ?? 0;
  const presentCount = localLogs.filter(l => l.status === 'Present').length;
  const lateCount = localLogs.filter(l => l.status === 'Late').length;
  const absentCount = localLogs.filter(l => l.status === 'Absent').length;
  const leaveCount = localLogs.filter(l => l.status === 'Leave').length;
  const pendingCount = Math.max(0, totalStudents - (presentCount + lateCount + absentCount + leaveCount));
  const attendancePct =
    totalStudents > 0 ? Math.round(((presentCount + lateCount) / totalStudents) * 100) : 0;

  return {
    session: localSess,
    stats: {
      totalStudents,
      presentCount,
      lateCount,
      absentCount,
      leaveCount,
      pendingCount,
      attendancePct,
    },
    logs: localLogs,
    fromServer: false,
  };
}

export async function flushOfflineOcrQueue(): Promise<{
  synced: number;
  duplicates: number;
  rejected: number;
}> {
  const pending = await erpDb.ocrOfflineQueue
    .where('status')
    .equals('pending')
    .toArray();

  if (pending.length === 0) return { synced: 0, duplicates: 0, rejected: 0 };

  const token = await resolveAuthBearerToken();
  if (!token) return { synced: 0, duplicates: 0, rejected: 0 };

  try {
    const resp = await fetch('/api/ocr-attendance/sync-queue', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ items: pending }),
    });
    if (!resp.ok) return { synced: 0, duplicates: 0, rejected: 0 };

    const json = (await resp.json()) as {
      results?: Array<{
        queueId: string;
        status: 'synced' | 'duplicate' | 'rejected';
        code: string;
        message: string;
        record?: QrAttendanceLogRecord;
      }>;
    };

    let synced = 0;
    let duplicates = 0;
    let rejected = 0;

    for (const r of json.results || []) {
      const qItem = pending.find(p => p.id === r.queueId);
      if (!qItem) continue;
      if (r.status === 'synced') {
        synced++;
        if (r.record) {
          await erpDb.qrAttendanceLogs.put({ ...r.record, syncStatus: 'synced' });
        }
        await erpDb.ocrOfflineQueue.update(qItem.id, { status: 'synced' });
      } else if (r.status === 'duplicate') {
        duplicates++;
        if (r.record) {
          await erpDb.qrAttendanceLogs.put({ ...r.record, syncStatus: 'synced' });
        }
        await erpDb.ocrOfflineQueue.update(qItem.id, {
          status: 'synced',
          errorMessage: r.message,
        });
      } else {
        rejected++;
        await erpDb.ocrOfflineQueue.update(qItem.id, {
          status: 'conflict',
          errorMessage: r.message,
          retryCount: qItem.retryCount + 1,
        });
      }
    }

    await syncAllLogsToDailyRegisters();
    return { synced, duplicates, rejected };
  } catch {
    return { synced: 0, duplicates: 0, rejected: 0 };
  }
}
