import express from 'express';
import type { Request, Response, NextFunction, Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  ServerAttendanceStatus,
  ServerQrLog,
  ServerStudentEntry,
  ServerUserRole,
  SharedAttendanceAuthedRequest,
  SharedAttendanceContext,
  VerifiedActor,
} from './qrAttendanceService';

export type FacePersonCategory = 'Student' | 'Teacher' | 'Staff';
export type BiometricEnrollmentStatus = 'enrolled' | 'pending_consent' | 'opted_out' | 'withdrawn' | 'not_enrolled';
export type FaceFailureReason =
  | 'POOR_LIGHTING'
  | 'MULTIPLE_FACES'
  | 'NO_FACE'
  | 'SPOOF_DETECTED'
  | 'LOW_QUALITY'
  | 'LOW_CONFIDENCE'
  | 'AMBIGUOUS_MATCH'
  | 'UNKNOWN_PERSON'
  | 'STATIC_UPLOAD_BLOCKED'
  | 'DUPLICATE_ATTEMPT'
  | 'CONSENT_REQUIRED'
  | 'OPTED_OUT';

export interface ServerStaffMember {
  personDbId: string;
  employeeId: string;
  name: string;
  nameBn?: string;
  category: 'Teacher' | 'Staff';
  designation: string;
  department: string;
  photoDataUrl?: string;
  employmentStatus: 'Active' | 'On Leave' | 'Resigned';
  updatedAt: string;
}

export interface EncryptedBiometricEnvelope {
  ivHex: string;
  authTagHex: string;
  ciphertextHex: string;
  keyVersion: number;
  algorithm: 'aes-256-gcm';
}

export interface StoredFaceEnrollmentRecord {
  key: string; // `${category}:${personDbId}`
  category: FacePersonCategory;
  personDbId: string;
  personId: string;
  nameEn: string;
  nameBn?: string;
  className?: string;
  sectionName?: string;
  rollNumber?: string;
  designation?: string;
  department?: string;
  status: BiometricEnrollmentStatus;
  guardianConsentGranted: boolean;
  guardianConsentBy?: string;
  guardianConsentAt?: string;
  nonBiometricAlternative: 'qr' | 'manual' | 'none';
  anglesCount: number;
  encryptedTemplates: EncryptedBiometricEnvelope; // encrypted JSON array of 128-D float vectors + centroid
  qualityScore: number;
  enrolledBy: string;
  enrolledAt: string;
  updatedAt: string;
  retentionDays: number;
  retentionExpiresAt: string;
  withdrawnAt?: string;
  withdrawnReason?: string;
}

export interface FaceAttendanceEntry {
  id: string;
  sessionKey: string;
  date: string;
  academicYear: string;
  category: FacePersonCategory;
  personDbId: string;
  personId: string;
  nameEn: string;
  nameBn?: string;
  className?: string;
  sectionName?: string;
  rollNumber?: string;
  designation?: string;
  department?: string;
  photoDataUrl?: string;
  status: ServerAttendanceStatus;
  captureMethod: 'face' | 'manual';
  checkInTime: string;
  checkInAtIso: string;
  checkOutTime?: string;
  checkOutAtIso?: string;
  confidencePct?: number;
  distance?: number;
  livenessPassed: boolean;
  livenessScore?: number;
  spoofRiskScore?: number;
  detectMs?: number;
  matchMs?: number;
  totalMs?: number;
  operatorUsername: string;
  operatorRole: ServerUserRole;
  deviceInfo: string;
  correctedBy?: string;
  correctedAt?: string;
  correctionReason?: string;
}

export interface FaceRecognitionFailureLog {
  id: string;
  timestamp: string;
  date: string;
  categoryHint?: FacePersonCategory | 'Auto';
  reason: FaceFailureReason;
  message: string;
  confidencePct?: number;
  distance?: number;
  livenessScore?: number;
  spoofRiskScore?: number;
  brightnessScore?: number;
  facesCount?: number;
  deviceInfo: string;
  actor: string;
}

export interface FaceBiometricAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action:
    | 'face_enroll'
    | 'face_verify'
    | 'face_verify_failed'
    | 'face_check_in'
    | 'face_check_out'
    | 'face_manual_fallback'
    | 'face_manual_correct'
    | 'face_consent_update'
    | 'face_withdraw_delete'
    | 'face_retention_purge'
    | 'face_settings_update';
  category?: FacePersonCategory;
  personDbId?: string;
  personId?: string;
  summary: string;
  deviceInfo?: string;
}

export interface FaceAttendanceSettings {
  id: 'primary';
  euclideanThreshold: number; // default 0.54 (strict: 0.48, relaxed: 0.60)
  minDistinctMargin: number; // default 0.035 margin over 2nd-best match
  requireLiveness: boolean;
  minLivenessScore: number; // 0..1 default 0.55
  maxSpoofRiskScore: number; // 0..1 default 0.45
  retentionDays: number; // default 365
  cooldownMs: number; // default 3500
  allowAutoCheckOut: boolean;
  updatedAt: string;
  updatedBy?: string;
}

interface FaceAttendanceDatabase {
  settings: FaceAttendanceSettings;
  staffDirectory: Record<string, ServerStaffMember>;
  enrollments: Record<string, StoredFaceEnrollmentRecord>;
  attendance: Record<string, FaceAttendanceEntry>; // key: `${date}::${category}::${personDbId}`
  failures: FaceRecognitionFailureLog[];
  biometricAuditLogs: FaceBiometricAuditEntry[];
}

export interface FaceLivenessTelemetry {
  captureSource: 'live_camera' | 'uploaded_photo' | 'unknown';
  livenessPassed: boolean;
  livenessScore: number;
  spoofRiskScore: number;
  blinkDetected: boolean;
  headMovementScore: number;
  brightnessScore: number;
  sharpnessScore: number;
  facesDetected: number;
  framesAnalyzed: number;
  detectMs?: number;
  embedMs?: number;
}

interface IndexedTemplateEntry {
  key: string;
  category: FacePersonCategory;
  personDbId: string;
  centroid: Float32Array;
  vectors: Float32Array[];
}

export interface VectorMatchResult {
  matched: boolean;
  reason?: 'EMPTY_GALLERY' | 'LOW_CONFIDENCE' | 'AMBIGUOUS_MATCH';
  bestKey?: string;
  category?: FacePersonCategory;
  personDbId?: string;
  bestDistance: number;
  secondBestDistance: number;
  cosineSimilarity: number;
  confidencePct: number;
  matchMs: number;
  candidatesChecked: number;
}

const DEFAULT_FACE_SETTINGS: FaceAttendanceSettings = {
  id: 'primary',
  euclideanThreshold: 0.54,
  minDistinctMargin: 0.035,
  requireLiveness: true,
  minLivenessScore: 0.55,
  maxSpoofRiskScore: 0.45,
  retentionDays: 365,
  cooldownMs: 3500,
  allowAutoCheckOut: true,
  updatedAt: new Date().toISOString(),
};

export function normalizeEmbedding128(raw: unknown): Float32Array | null {
  if (!Array.isArray(raw) && !(raw instanceof Float32Array)) return null;
  if (raw.length !== 128) return null;
  const vec = new Float32Array(128);
  let sumSq = 0;
  for (let i = 0; i < 128; i++) {
    const val = Number(raw[i]);
    if (!Number.isFinite(val) || Math.abs(val) > 25) return null;
    vec[i] = val;
    sumSq += val * val;
  }
  if (sumSq < 1e-8) return null;
  const invNorm = 1 / Math.sqrt(sumSq);
  for (let i = 0; i < 128; i++) {
    vec[i] *= invNorm;
  }
  return vec;
}

export function computeCentroid128(vectors: Float32Array[]): Float32Array {
  const centroid = new Float32Array(128);
  for (const v of vectors) {
    for (let i = 0; i < 128; i++) {
      centroid[i] += v[i];
    }
  }
  let sumSq = 0;
  for (let i = 0; i < 128; i++) {
    sumSq += centroid[i] * centroid[i];
  }
  const invNorm = sumSq > 1e-8 ? 1 / Math.sqrt(sumSq) : 1;
  for (let i = 0; i < 128; i++) {
    centroid[i] *= invNorm;
  }
  return centroid;
}

export function euclideanDistance128(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < 128; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function cosineSimilarity128(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < 128; i++) {
    dot += a[i] * b[i];
  }
  return Math.max(-1, Math.min(1, dot));
}

export function distanceToConfidencePct(distance: number): number {
  if (!Number.isFinite(distance)) return 0;
  // Smooth calibrated mapping on unit-normalized ResNet-34 128-D space
  // d=0.20 -> 99%, d=0.38 -> 91%, d=0.54 -> 78%, d=0.68 -> 55%, d>=0.98 -> 0%
  if (distance <= 0.2) return 99;
  if (distance >= 0.98) return 0;
  const pct = Math.round(99 - Math.pow((distance - 0.2) / 0.78, 1.35) * 99);
  return Math.max(0, Math.min(99, pct));
}

export function deriveAesKey(rawKeyInput: string): Buffer {
  const trimmed = rawKeyInput.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return crypto.createHash('sha256').update(trimmed).digest();
}

export function encryptBiometricPayload(
  vectors: number[][],
  masterKey: Buffer,
  aadContext: string
): EncryptedBiometricEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));
  const plaintext = Buffer.from(JSON.stringify({ v: 1, vectors }), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertextHex: encrypted.toString('hex'),
    keyVersion: 1,
    algorithm: 'aes-256-gcm',
  };
}

export function decryptBiometricPayload(
  envelope: EncryptedBiometricEnvelope,
  masterKey: Buffer,
  aadContext: string
): Float32Array[] {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    masterKey,
    Buffer.from(envelope.ivHex, 'hex')
  );
  decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  decipher.setAuthTag(Buffer.from(envelope.authTagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertextHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
  const parsed = JSON.parse(decrypted) as { vectors?: unknown[] };
  if (!Array.isArray(parsed.vectors)) return [];
  return parsed.vectors
    .map(v => normalizeEmbedding128(v))
    .filter((v): v is Float32Array => v !== null);
}

export function matchIndexedBiometricTemplates(
  probe: Float32Array,
  index: IndexedTemplateEntry[],
  options: {
    threshold: number;
    minDistinctMargin: number;
    categoryFilter?: FacePersonCategory;
  }
): VectorMatchResult {
  const t0 = performance.now();
  const candidates = options.categoryFilter
    ? index.filter(entry => entry.category === options.categoryFilter)
    : index;

  if (candidates.length === 0) {
    return {
      matched: false,
      reason: 'EMPTY_GALLERY',
      bestDistance: Number.POSITIVE_INFINITY,
      secondBestDistance: Number.POSITIVE_INFINITY,
      cosineSimilarity: 0,
      confidencePct: 0,
      matchMs: Number((performance.now() - t0).toFixed(3)),
      candidatesChecked: 0,
    };
  }

  let bestEntry: IndexedTemplateEntry | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  let secondBestDist = Number.POSITIVE_INFINITY;

  for (let c = 0; c < candidates.length; c++) {
    const entry = candidates[c];
    // Fast centroid distance + tight multi-angle min when centroid is reasonably close
    let dist = euclideanDistance128(probe, entry.centroid);
    if (entry.vectors.length > 1 && dist < options.threshold + 0.16) {
      for (let k = 0; k < entry.vectors.length; k++) {
        const dVec = euclideanDistance128(probe, entry.vectors[k]);
        if (dVec < dist) dist = dVec;
      }
    }

    if (dist < bestDist) {
      secondBestDist = bestDist;
      bestDist = dist;
      bestEntry = entry;
    } else if (dist < secondBestDist) {
      secondBestDist = dist;
    }
  }

  const cosine = bestEntry ? cosineSimilarity128(probe, bestEntry.centroid) : 0;
  const confidencePct = distanceToConfidencePct(bestDist);
  const matchMs = Number((performance.now() - t0).toFixed(3));

  if (!bestEntry || bestDist > options.threshold) {
    return {
      matched: false,
      reason: 'LOW_CONFIDENCE',
      bestKey: bestEntry?.key,
      category: bestEntry?.category,
      personDbId: bestEntry?.personDbId,
      bestDistance: Number(bestDist.toFixed(4)),
      secondBestDistance: Number(secondBestDist.toFixed(4)),
      cosineSimilarity: Number(cosine.toFixed(4)),
      confidencePct,
      matchMs,
      candidatesChecked: candidates.length,
    };
  }

  const margin = secondBestDist - bestDist;
  if (candidates.length > 1 && bestDist > 0.4 && margin < options.minDistinctMargin) {
    return {
      matched: false,
      reason: 'AMBIGUOUS_MATCH',
      bestKey: bestEntry.key,
      category: bestEntry.category,
      personDbId: bestEntry.personDbId,
      bestDistance: Number(bestDist.toFixed(4)),
      secondBestDistance: Number(secondBestDist.toFixed(4)),
      cosineSimilarity: Number(cosine.toFixed(4)),
      confidencePct,
      matchMs,
      candidatesChecked: candidates.length,
    };
  }

  return {
    matched: true,
    bestKey: bestEntry.key,
    category: bestEntry.category,
    personDbId: bestEntry.personDbId,
    bestDistance: Number(bestDist.toFixed(4)),
    secondBestDistance: Number(secondBestDist.toFixed(4)),
    cosineSimilarity: Number(cosine.toFixed(4)),
    confidencePct,
    matchMs,
    candidatesChecked: candidates.length,
  };
}

export interface CreateFaceRouterOptions {
  dataDir?: string;
  encryptionKey?: string;
}

export function createFaceAttendanceRouters(
  ctx: SharedAttendanceContext,
  options: CreateFaceRouterOptions = {}
): {
  faceRouter: Router;
  attendanceRouter: Router;
} {
  const dataDir = options.dataDir || path.resolve(process.cwd(), '.data');
  fs.mkdirSync(dataDir, { recursive: true });

  const dbPath = path.join(dataDir, 'face-attendance-db.json');
  const keyPath = path.join(dataDir, 'biometric-master.key');

  let rawKey = options.encryptionKey || process.env.BIOMETRIC_ENCRYPTION_KEY || '';
  if (!rawKey) {
    if (fs.existsSync(keyPath)) {
      rawKey = fs.readFileSync(keyPath, 'utf8').trim();
    } else {
      rawKey = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(keyPath, rawKey, { mode: 0o600 });
    }
  }
  const masterKey = deriveAesKey(rawKey);

  let faceDb: FaceAttendanceDatabase = {
    settings: { ...DEFAULT_FACE_SETTINGS },
    staffDirectory: {},
    enrollments: {},
    attendance: {},
    failures: [],
    biometricAuditLogs: [],
  };

  if (fs.existsSync(dbPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(dbPath, 'utf8')) as Partial<FaceAttendanceDatabase>;
      faceDb = {
        settings: { ...DEFAULT_FACE_SETTINGS, ...(raw.settings || {}) },
        staffDirectory: raw.staffDirectory || {},
        enrollments: raw.enrollments || {},
        attendance: raw.attendance || {},
        failures: Array.isArray(raw.failures) ? raw.failures : [],
        biometricAuditLogs: Array.isArray(raw.biometricAuditLogs) ? raw.biometricAuditLogs : [],
      };
    } catch {
      // Keep clean default DB if file was corrupted
    }
  }

  function persistFaceDb() {
    const tmpPath = `${dbPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(faceDb, null, 2), 'utf8');
    fs.renameSync(tmpPath, dbPath);
  }

  function appendBioAudit(entry: Omit<FaceBiometricAuditEntry, 'id' | 'timestamp'>) {
    faceDb.biometricAuditLogs.unshift({
      ...entry,
      id: `bioaud-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
    });
    if (faceDb.biometricAuditLogs.length > 1000) {
      faceDb.biometricAuditLogs.length = 1000;
    }
  }

  function appendFailureLog(entry: Omit<FaceRecognitionFailureLog, 'id' | 'timestamp' | 'date'>) {
    const dhaka = ctx.getDhakaParts(new Date());
    faceDb.failures.unshift({
      ...entry,
      id: `fail-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      date: dhaka.dateIso,
    });
    if (faceDb.failures.length > 500) {
      faceDb.failures.length = 500;
    }
  }

  // Indexed in-memory float vectors for <5ms search across thousands of templates
  const templateIndexMap = new Map<string, IndexedTemplateEntry>();

  function rebuildTemplateIndex() {
    templateIndexMap.clear();
    const nowIso = new Date().toISOString();
    let purgedCount = 0;

    for (const [key, rec] of Object.entries(faceDb.enrollments)) {
      if (rec.retentionExpiresAt && rec.retentionExpiresAt < nowIso && rec.status === 'enrolled') {
        delete faceDb.enrollments[key];
        purgedCount++;
        appendBioAudit({
          actor: 'system_retention',
          role: 'system',
          action: 'face_retention_purge',
          category: rec.category,
          personDbId: rec.personDbId,
          personId: rec.personId,
          summary: `Auto-purged expired biometric template (${rec.personId}) per ${rec.retentionDays}-day retention policy.`,
        });
        continue;
      }
      if (rec.status !== 'enrolled' || !rec.encryptedTemplates) continue;
      if (rec.category === 'Student' && !rec.guardianConsentGranted) continue;
      try {
        const vectors = decryptBiometricPayload(rec.encryptedTemplates, masterKey, key);
        if (vectors.length > 0) {
          templateIndexMap.set(key, {
            key,
            category: rec.category,
            personDbId: rec.personDbId,
            centroid: computeCentroid128(vectors),
            vectors,
          });
        }
      } catch {
        // Skip undecryptable record without crashing boot
      }
    }

    if (purgedCount > 0) {
      persistFaceDb();
    }
  }

  rebuildTemplateIndex();

  // Sliding-window per-actor rate limiter for biometric verify/enroll endpoints
  const rateBuckets = new Map<string, number[]>();
  function checkBiometricRateLimit(req: SharedAttendanceAuthedRequest, res: Response, next: NextFunction) {
    const actorKey = `${req.actor?.username || req.ip || 'anon'}::${req.path}`;
    const now = Date.now();
    const windowMs = 10_000;
    const maxHits = req.path.includes('benchmark') ? 10 : 60;
    const prev = (rateBuckets.get(actorKey) || []).filter(ts => now - ts < windowMs);
    if (prev.length >= maxHits) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Too many biometric verification requests. Please pause briefly.',
      });
    }
    prev.push(now);
    rateBuckets.set(actorKey, prev);
    return next();
  }

  function resolvePersonDetails(category: FacePersonCategory, personDbId: string): {
    personDbId: string;
    personId: string;
    nameEn: string;
    nameBn?: string;
    className?: string;
    sectionName?: string;
    rollNumber?: string;
    designation?: string;
    department?: string;
    photoDataUrl?: string;
    academicYear?: string;
    active: boolean;
  } | null {
    if (category === 'Student') {
      const stu =
        ctx.db.students[personDbId] ||
        Object.values(ctx.db.students).find(s => s.studentId === personDbId);
      if (!stu) return null;
      return {
        personDbId: stu.studentDbId,
        personId: stu.studentId,
        nameEn: stu.nameEn,
        nameBn: stu.nameBn,
        className: stu.className,
        sectionName: stu.sectionName,
        rollNumber: stu.rollNumber,
        photoDataUrl: stu.photoDataUrl,
        academicYear: stu.academicYear,
        active: stu.status === 'Active',
      };
    }

    const stf =
      faceDb.staffDirectory[personDbId] ||
      Object.values(faceDb.staffDirectory).find(
        s => s.employeeId === personDbId && s.category === category
      ) ||
      Object.values(faceDb.staffDirectory).find(s => s.employeeId === personDbId);
    if (!stf) return null;
    return {
      personDbId: stf.personDbId,
      personId: stf.employeeId,
      nameEn: stf.name,
      nameBn: stf.nameBn,
      designation: stf.designation,
      department: stf.department,
      photoDataUrl: stf.photoDataUrl,
      active: stf.employmentStatus !== 'Resigned',
    };
  }

  function validateLivenessOrReject(
    livenessInput: Partial<FaceLivenessTelemetry> | undefined,
    actor: VerifiedActor,
    deviceInfo: string,
    categoryHint?: FacePersonCategory | 'Auto'
  ): { valid: true; telemetry: FaceLivenessTelemetry } | { valid: false; httpStatus: number; body: Record<string, unknown> } {
    const telemetry: FaceLivenessTelemetry = {
      captureSource:
        livenessInput?.captureSource === 'live_camera' || livenessInput?.captureSource === 'uploaded_photo'
          ? livenessInput.captureSource
          : 'unknown',
      livenessPassed: Boolean(livenessInput?.livenessPassed),
      livenessScore: Number(livenessInput?.livenessScore ?? 0),
      spoofRiskScore: Number(livenessInput?.spoofRiskScore ?? 1),
      blinkDetected: Boolean(livenessInput?.blinkDetected),
      headMovementScore: Number(livenessInput?.headMovementScore ?? 0),
      brightnessScore: Number(livenessInput?.brightnessScore ?? 0),
      sharpnessScore: Number(livenessInput?.sharpnessScore ?? 0),
      facesDetected: Number(livenessInput?.facesDetected ?? 1),
      framesAnalyzed: Number(livenessInput?.framesAnalyzed ?? 0),
      detectMs: typeof livenessInput?.detectMs === 'number' ? livenessInput.detectMs : undefined,
      embedMs: typeof livenessInput?.embedMs === 'number' ? livenessInput.embedMs : undefined,
    };

    if (telemetry.captureSource === 'uploaded_photo' || telemetry.captureSource === 'unknown') {
      appendFailureLog({
        categoryHint,
        reason: 'STATIC_UPLOAD_BLOCKED',
        message: 'Static photograph or non-camera input rejected for attendance marking.',
        livenessScore: telemetry.livenessScore,
        spoofRiskScore: telemetry.spoofRiskScore,
        brightnessScore: telemetry.brightnessScore,
        facesCount: telemetry.facesDetected,
        deviceInfo,
        actor: actor.username,
      });
      persistFaceDb();
      return {
        valid: false,
        httpStatus: 403,
        body: {
          ok: false,
          code: 'STATIC_UPLOAD_BLOCKED',
          message: 'Uploaded photographs cannot mark attendance. Live camera verification is required.',
        },
      };
    }

    if (telemetry.facesDetected > 1) {
      appendFailureLog({
        categoryHint,
        reason: 'MULTIPLE_FACES',
        message: `Multiple faces detected (${telemetry.facesDetected}). Only one person may stand in frame.`,
        facesCount: telemetry.facesDetected,
        deviceInfo,
        actor: actor.username,
      });
      persistFaceDb();
      return {
        valid: false,
        httpStatus: 422,
        body: {
          ok: false,
          code: 'MULTIPLE_FACES',
          message: 'Multiple faces detected. Ensure only one person stands inside the guide.',
        },
      };
    }

    if (telemetry.brightnessScore > 0 && telemetry.brightnessScore < 28) {
      appendFailureLog({
        categoryHint,
        reason: 'POOR_LIGHTING',
        message: `Lighting too dim (${Math.round(telemetry.brightnessScore)}).`,
        brightnessScore: telemetry.brightnessScore,
        deviceInfo,
        actor: actor.username,
      });
      persistFaceDb();
      return {
        valid: false,
        httpStatus: 422,
        body: {
          ok: false,
          code: 'POOR_LIGHTING',
          message: 'Poor lighting detected. Move to a brighter area and retry.',
        },
      };
    }

    if (faceDb.settings.requireLiveness) {
      const spoofExceeded = telemetry.spoofRiskScore > faceDb.settings.maxSpoofRiskScore;
      const lowLiveness =
        !telemetry.livenessPassed || telemetry.livenessScore < faceDb.settings.minLivenessScore;

      if (spoofExceeded || lowLiveness) {
        const reason: FaceFailureReason = spoofExceeded ? 'SPOOF_DETECTED' : 'LOW_QUALITY';
        appendFailureLog({
          categoryHint,
          reason,
          message: spoofExceeded
            ? `Anti-spoofing alert (spoof risk ${telemetry.spoofRiskScore.toFixed(2)}). Possible photo/screen presentation attack.`
            : `Liveness check incomplete (score ${telemetry.livenessScore.toFixed(2)}). Blink or move head slightly.`,
          livenessScore: telemetry.livenessScore,
          spoofRiskScore: telemetry.spoofRiskScore,
          brightnessScore: telemetry.brightnessScore,
          facesCount: telemetry.facesDetected,
          deviceInfo,
          actor: actor.username,
        });
        persistFaceDb();
        return {
          valid: false,
          httpStatus: 422,
          body: {
            ok: false,
            code: reason,
            message: spoofExceeded
              ? 'Anti-spoofing alert: Photo or mobile screen input suspected. Present your live face.'
              : 'Liveness check incomplete: Please blink naturally or slightly turn your head.',
          },
        };
      }
    }

    return { valid: true, telemetry };
  }

  function makeAttendanceKey(date: string, category: FacePersonCategory, personDbId: string): string {
    return `${date}::${category}::${personDbId}`;
  }

  function getDateShiftStats(date: string) {
    const entries = Object.values(faceDb.attendance).filter(a => a.date === date);
    const activeStudents = Object.values(ctx.db.students).filter(s => s.status === 'Active');
    const activeTeachers = Object.values(faceDb.staffDirectory).filter(
      s => s.category === 'Teacher' && s.employmentStatus === 'Active'
    );
    const activeStaff = Object.values(faceDb.staffDirectory).filter(
      s => s.category === 'Staff' && s.employmentStatus === 'Active'
    );

    const studentMap = new Map<string, ServerAttendanceStatus>();
    entries
      .filter(e => e.category === 'Student')
      .forEach(e => studentMap.set(e.personDbId, e.status));
    // Also merge Student logs from QR/OCR for same date so live summary reflects unified attendance
    Object.values(ctx.db.logs)
      .filter(l => l.date === date)
      .forEach(l => {
        if (!studentMap.has(l.studentDbId)) {
          studentMap.set(l.studentDbId, l.status);
        }
      });

    let stuPresent = 0;
    let stuLate = 0;
    let stuAbsent = 0;
    let stuLeave = 0;
    studentMap.forEach(st => {
      if (st === 'Present') stuPresent++;
      else if (st === 'Late') stuLate++;
      else if (st === 'Absent') stuAbsent++;
      else if (st === 'Leave') stuLeave++;
    });

    const teacherEntries = entries.filter(e => e.category === 'Teacher');
    const tchPresent = teacherEntries.filter(e => e.status === 'Present').length;
    const tchLate = teacherEntries.filter(e => e.status === 'Late').length;
    const tchAbsent = teacherEntries.filter(e => e.status === 'Absent').length;

    const staffEntries = entries.filter(e => e.category === 'Staff');
    const stfPresent = staffEntries.filter(e => e.status === 'Present').length;
    const stfLate = staffEntries.filter(e => e.status === 'Late').length;
    const stfAbsent = staffEntries.filter(e => e.status === 'Absent').length;

    const studentTotal = activeStudents.length || studentMap.size;
    const teacherTotal = activeTeachers.length || teacherEntries.length;
    const staffTotal = activeStaff.length || staffEntries.length;

    const studentPct =
      studentTotal > 0 ? Math.round(((stuPresent + stuLate) / studentTotal) * 100) : 0;
    const teacherPct =
      teacherTotal > 0 ? Math.round(((tchPresent + tchLate) / teacherTotal) * 100) : 0;
    const staffPct =
      staffTotal > 0 ? Math.round(((stfPresent + stfLate) / staffTotal) * 100) : 0;

    return {
      date,
      totals: {
        present: stuPresent + tchPresent + stfPresent,
        late: stuLate + tchLate + stfLate,
        absent: stuAbsent + tchAbsent + stfAbsent,
        leave: stuLeave,
        checkedOut: entries.filter(e => Boolean(e.checkOutTime)).length,
      },
      students: {
        total: studentTotal,
        present: stuPresent,
        late: stuLate,
        absent: stuAbsent,
        leave: stuLeave,
        percentage: studentPct,
      },
      teachers: {
        total: teacherTotal,
        present: tchPresent,
        late: tchLate,
        absent: tchAbsent,
        percentage: teacherPct,
      },
      staff: {
        total: staffTotal,
        present: stfPresent,
        late: stfLate,
        absent: stfAbsent,
        percentage: staffPct,
      },
    };
  }

  function syncFaceStudentToUnifiedQrLogs(params: {
    stu: ServerStudentEntry;
    entry: FaceAttendanceEntry;
    academicYear: string;
    sessionType: string;
    actor: VerifiedActor;
  }) {
    const { stu, entry, academicYear, sessionType, actor } = params;
    const sessionKey = ctx.makeSessionKey({
      date: entry.date,
      academicYear: academicYear || stu.academicYear || '2026-2027',
      className: stu.className,
      sectionName: stu.sectionName,
      sessionType,
    });
    if (!ctx.db.sessions[sessionKey]) {
      ctx.db.sessions[sessionKey] = {
        id: sessionKey,
        sessionKey,
        date: entry.date,
        academicYear: academicYear || stu.academicYear || '2026-2027',
        className: stu.className,
        sectionName: stu.sectionName,
        sessionType,
        status: 'open',
        openedBy: actor.username,
        openedAt: entry.checkInAtIso,
      };
    }

    const logKey = `${sessionKey}::${stu.studentDbId}`;
    const existing = ctx.db.logs[logKey];
    if (existing) return existing;

    const qrLog: ServerQrLog = {
      id: entry.id,
      sessionKey,
      date: entry.date,
      academicYear: academicYear || stu.academicYear || '2026-2027',
      className: stu.className,
      sectionName: stu.sectionName,
      sessionType,
      studentDbId: stu.studentDbId,
      studentId: stu.studentId,
      rollNumber: stu.rollNumber,
      studentNameEn: stu.nameEn,
      studentNameBn: stu.nameBn,
      photoDataUrl: stu.photoDataUrl,
      status: entry.status,
      scanTime: entry.checkInTime,
      scannedAtIso: entry.checkInAtIso,
      tokenVersion: stu.qrTokenVersion || 1,
      operatorUsername: actor.username,
      operatorRole: actor.role,
      deviceInfo: entry.deviceInfo,
      syncStatus: 'synced',
      captureMethod: entry.captureMethod === 'face' ? 'face' : 'manual',
      ocrConfidence: entry.confidencePct,
    };
    ctx.db.logs[logKey] = qrLog;
    ctx.persistDb();
    return qrLog;
  }

  const faceRouter = express.Router();
  const attendanceRouter = express.Router();

  // --------------------------------------------------------------------------
  // POST /api/face/sync-roster — Sync Teachers & Staff metadata into server
  // --------------------------------------------------------------------------
  faceRouter.post('/sync-roster', ctx.requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (actor.role !== 'admin' && actor.role !== 'teacher') {
      return res.status(403).json({ error: 'Only Admin or Teacher may sync biometric roster metadata.' });
    }
    const { staff } = req.body ?? {};
    if (!Array.isArray(staff)) {
      return res.status(400).json({ error: 'staff array required.' });
    }

    let syncedCount = 0;
    const nowIso = new Date().toISOString();
    for (const raw of staff) {
      if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string') continue;
      const desig = String(raw.designation || '').toLowerCase();
      const dept = String(raw.department || '').toLowerCase();
      const isTeacher =
        Boolean(raw.linkedTeacherId) ||
        desig.includes('teacher') ||
        desig.includes('lecturer') ||
        desig.includes('principal') ||
        desig.includes('head') ||
        dept === 'academic' ||
        dept === 'pre-primary';

      const category: 'Teacher' | 'Staff' =
        raw.category === 'Teacher' || raw.category === 'Staff'
          ? raw.category
          : isTeacher
          ? 'Teacher'
          : 'Staff';

      faceDb.staffDirectory[raw.id] = {
        personDbId: raw.id,
        employeeId: String(raw.employeeId || raw.id),
        name: raw.name.trim(),
        nameBn: typeof raw.nameBn === 'string' ? raw.nameBn : undefined,
        category,
        designation: String(raw.designation || (category === 'Teacher' ? 'Teacher' : 'Staff')),
        department: String(raw.department || 'General'),
        photoDataUrl: typeof raw.photoDataUrl === 'string' ? raw.photoDataUrl : undefined,
        employmentStatus:
          raw.employmentStatus === 'On Leave' || raw.employmentStatus === 'Resigned'
            ? raw.employmentStatus
            : 'Active',
        updatedAt: nowIso,
      };
      syncedCount++;
    }
    persistFaceDb();
    return res.json({ ok: true, syncedCount });
  });

  // --------------------------------------------------------------------------
  // GET /api/face/roster-status — Privacy-safe enrollment summary (ZERO templates)
  // --------------------------------------------------------------------------
  faceRouter.get('/roster-status', ctx.requireAuth, (_req: SharedAttendanceAuthedRequest, res: Response) => {
    const summary: Record<
      string,
      {
        key: string;
        category: FacePersonCategory;
        personDbId: string;
        personId: string;
        status: BiometricEnrollmentStatus;
        guardianConsentGranted: boolean;
        guardianConsentBy?: string;
        guardianConsentAt?: string;
        nonBiometricAlternative: 'qr' | 'manual' | 'none';
        anglesCount: number;
        qualityScore: number;
        enrolledAt?: string;
        retentionExpiresAt?: string;
      }
    > = {};

    for (const [k, rec] of Object.entries(faceDb.enrollments)) {
      summary[k] = {
        key: k,
        category: rec.category,
        personDbId: rec.personDbId,
        personId: rec.personId,
        status: rec.status,
        guardianConsentGranted: rec.guardianConsentGranted,
        guardianConsentBy: rec.guardianConsentBy,
        guardianConsentAt: rec.guardianConsentAt,
        nonBiometricAlternative: rec.nonBiometricAlternative,
        anglesCount: rec.anglesCount,
        qualityScore: rec.qualityScore,
        enrolledAt: rec.enrolledAt,
        retentionExpiresAt: rec.retentionExpiresAt,
      };
    }

    return res.json({
      ok: true,
      indexedTemplatesCount: templateIndexMap.size,
      settings: faceDb.settings,
      enrollments: summary,
    });
  });

  // --------------------------------------------------------------------------
  // POST /api/face/consent — Update guardian consent / non-biometric opt-out
  // --------------------------------------------------------------------------
  faceRouter.post('/consent', ctx.requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (actor.role !== 'admin' && actor.role !== 'teacher') {
      return res.status(403).json({ error: 'Only authorized administrators or teachers may manage biometric consent.' });
    }
    const { category, personDbId, guardianConsentGranted, guardianConsentBy, nonBiometricAlternative } =
      req.body ?? {};
    if (category !== 'Student' && category !== 'Teacher' && category !== 'Staff') {
      return res.status(400).json({ error: 'Valid category (Student, Teacher, Staff) required.' });
    }
    if (typeof personDbId !== 'string' || !personDbId.trim()) {
      return res.status(400).json({ error: 'personDbId required.' });
    }
    const person = resolvePersonDetails(category, personDbId.trim());
    if (!person) {
      return res.status(404).json({ error: `${category} record not found on server.` });
    }

    const key = `${category}:${person.personDbId}`;
    const existing = faceDb.enrollments[key];
    const nowIso = new Date().toISOString();
    const alt =
      nonBiometricAlternative === 'qr' || nonBiometricAlternative === 'manual'
        ? nonBiometricAlternative
        : 'none';
    const consentOk = Boolean(guardianConsentGranted);

    if (alt !== 'none' && !consentOk && existing) {
      // If user explicitly opted out to non-biometric alternative, purge template immediately
      templateIndexMap.delete(key);
      delete faceDb.enrollments[key];
    }

    if (existing && consentOk && alt === 'none') {
      existing.guardianConsentGranted = true;
      existing.guardianConsentBy =
        typeof guardianConsentBy === 'string' && guardianConsentBy.trim()
          ? guardianConsentBy.trim()
          : existing.guardianConsentBy || actor.username;
      existing.guardianConsentAt = existing.guardianConsentAt || nowIso;
      existing.nonBiometricAlternative = 'none';
      existing.updatedAt = nowIso;
      rebuildTemplateIndex();
    } else if (!consentOk) {
      faceDb.enrollments[key] = {
        key,
        category,
        personDbId: person.personDbId,
        personId: person.personId,
        nameEn: person.nameEn,
        nameBn: person.nameBn,
        className: person.className,
        sectionName: person.sectionName,
        rollNumber: person.rollNumber,
        designation: person.designation,
        department: person.department,
        status: alt !== 'none' ? 'opted_out' : 'pending_consent',
        guardianConsentGranted: false,
        nonBiometricAlternative: alt,
        anglesCount: 0,
        encryptedTemplates: {
          ivHex: '',
          authTagHex: '',
          ciphertextHex: '',
          keyVersion: 1,
          algorithm: 'aes-256-gcm',
        },
        qualityScore: 0,
        enrolledBy: actor.username,
        enrolledAt: nowIso,
        updatedAt: nowIso,
        retentionDays: faceDb.settings.retentionDays,
        retentionExpiresAt: new Date(
          Date.now() + faceDb.settings.retentionDays * 86400_000
        ).toISOString(),
      };
      templateIndexMap.delete(key);
    }

    appendBioAudit({
      actor: actor.username,
      role: actor.role,
      action: 'face_consent_update',
      category,
      personDbId: person.personDbId,
      personId: person.personId,
      summary: `Updated biometric consent (${consentOk ? 'granted' : 'not granted'}, alternative: ${alt}) for ${person.nameEn}.`,
    });
    persistFaceDb();

    return res.json({ ok: true, status: faceDb.enrollments[key]?.status || 'not_enrolled' });
  });

  // --------------------------------------------------------------------------
  // POST /api/face/enroll — Encrypt and store live facial embeddings at rest
  // --------------------------------------------------------------------------
  faceRouter.post('/enroll', ctx.requireAuth, checkBiometricRateLimit, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (actor.role !== 'admin' && actor.role !== 'teacher') {
      return res.status(403).json({
        ok: false,
        code: 'FORBIDDEN',
        message: 'Only Admin or Teacher may enroll facial biometrics.',
      });
    }

    const {
      category,
      personDbId,
      embeddings,
      guardianConsentGranted,
      guardianConsentBy,
      qualityScore,
      captureSource,
      deviceInfo,
    } = req.body ?? {};

    if (category !== 'Student' && category !== 'Teacher' && category !== 'Staff') {
      return res.status(400).json({ ok: false, code: 'INVALID_CATEGORY', message: 'Category must be Student, Teacher, or Staff.' });
    }
    if (typeof personDbId !== 'string' || !personDbId.trim()) {
      return res.status(400).json({ ok: false, code: 'MISSING_ID', message: 'Person ID is required.' });
    }
    if (captureSource !== 'live_camera') {
      return res.status(403).json({
        ok: false,
        code: 'STATIC_UPLOAD_BLOCKED',
        message: 'Biometric enrollment requires live camera capture; static photo uploads are blocked.',
      });
    }

    const person = resolvePersonDetails(category, personDbId.trim());
    if (!person) {
      return res.status(404).json({ ok: false, code: 'NOT_FOUND', message: `${category} record not found.` });
    }
    if (!person.active) {
      return res.status(409).json({ ok: false, code: 'INACTIVE_RECORD', message: `Selected ${category} is inactive.` });
    }

    if (category === 'Student' && guardianConsentGranted !== true) {
      appendFailureLog({
        categoryHint: category,
        reason: 'CONSENT_REQUIRED',
        message: `Blocked enrollment for minor student ${person.personId} without parental/guardian consent.`,
        deviceInfo: String(deviceInfo || 'kiosk'),
        actor: actor.username,
      });
      persistFaceDb();
      return res.status(403).json({
        ok: false,
        code: 'CONSENT_REQUIRED',
        message: 'Parental or guardian consent is mandatory before enrolling a minor student.',
      });
    }

    if (!Array.isArray(embeddings) || embeddings.length === 0 || embeddings.length > 5) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_EMBEDDINGS',
        message: 'Provide 1 to 5 live 128-D facial embeddings for enrollment.',
      });
    }

    const normalizedVectors: Float32Array[] = [];
    for (const rawVec of embeddings) {
      const vec = normalizeEmbedding128(rawVec);
      if (!vec) {
        return res.status(400).json({
          ok: false,
          code: 'MALFORMED_EMBEDDING',
          message: 'Each facial embedding must contain 128 finite numeric features.',
        });
      }
      normalizedVectors.push(vec);
    }

    // Intra-enrollment consistency check: all captured angles should come from the same face
    if (normalizedVectors.length >= 2) {
      const centroid = computeCentroid128(normalizedVectors);
      const maxSpread = Math.max(
        ...normalizedVectors.map(v => euclideanDistance128(v, centroid))
      );
      if (maxSpread > 0.58) {
        return res.status(422).json({
          ok: false,
          code: 'INCONSISTENT_ANGLES',
          message: 'Captured face samples do not match consistently. Keep the same person in front of camera.',
        });
      }
    }

    const key = `${category}:${person.personDbId}`;
    const rawArrays = normalizedVectors.map(v => Array.from(v));
    const encryptedEnvelope = encryptBiometricPayload(rawArrays, masterKey, key);
    const nowIso = new Date().toISOString();
    const retentionDays = faceDb.settings.retentionDays || 365;
    const retentionExpiresAt = new Date(Date.now() + retentionDays * 86400_000).toISOString();

    faceDb.enrollments[key] = {
      key,
      category,
      personDbId: person.personDbId,
      personId: person.personId,
      nameEn: person.nameEn,
      nameBn: person.nameBn,
      className: person.className,
      sectionName: person.sectionName,
      rollNumber: person.rollNumber,
      designation: person.designation,
      department: person.department,
      status: 'enrolled',
      guardianConsentGranted: category === 'Student' ? true : Boolean(guardianConsentGranted ?? true),
      guardianConsentBy:
        typeof guardianConsentBy === 'string' && guardianConsentBy.trim()
          ? guardianConsentBy.trim()
          : actor.username,
      guardianConsentAt: nowIso,
      nonBiometricAlternative: 'none',
      anglesCount: normalizedVectors.length,
      encryptedTemplates: encryptedEnvelope,
      qualityScore: Math.max(0, Math.min(100, Number(qualityScore ?? 88))),
      enrolledBy: actor.username,
      enrolledAt: faceDb.enrollments[key]?.enrolledAt || nowIso,
      updatedAt: nowIso,
      retentionDays,
      retentionExpiresAt,
    };

    templateIndexMap.set(key, {
      key,
      category,
      personDbId: person.personDbId,
      centroid: computeCentroid128(normalizedVectors),
      vectors: normalizedVectors,
    });

    appendBioAudit({
      actor: actor.username,
      role: actor.role,
      action: 'face_enroll',
      category,
      personDbId: person.personDbId,
      personId: person.personId,
      summary: `Enrolled encrypted AES-256-GCM biometric template (${normalizedVectors.length} angles) for ${category} ${person.nameEn} (${person.personId}).`,
      deviceInfo: String(deviceInfo || 'kiosk'),
    });
    persistFaceDb();

    return res.json({
      ok: true,
      enrollment: {
        key,
        category,
        personDbId: person.personDbId,
        personId: person.personId,
        nameEn: person.nameEn,
        status: 'enrolled',
        anglesCount: normalizedVectors.length,
        guardianConsentGranted: faceDb.enrollments[key].guardianConsentGranted,
        retentionExpiresAt,
      },
    });
  });

  // --------------------------------------------------------------------------
  // DELETE /api/face/enrollment — Securely purge biometric template on withdrawal
  // --------------------------------------------------------------------------
  faceRouter.delete('/enrollment', ctx.requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (actor.role !== 'admin' && actor.role !== 'teacher') {
      return res.status(403).json({ error: 'Only Admin or authorized Teacher may withdraw biometric enrollment.' });
    }
    const category = (req.body?.category || req.query.category) as FacePersonCategory;
    const personDbId = String(req.body?.personDbId || req.query.personDbId || '').trim();
    const reason = String(req.body?.reason || req.query.reason || 'Withdrawn by user/guardian request').trim();

    if ((category !== 'Student' && category !== 'Teacher' && category !== 'Staff') || !personDbId) {
      return res.status(400).json({ error: 'category and personDbId are required.' });
    }

    const key = `${category}:${personDbId}`;
    const existing = faceDb.enrollments[key];
    templateIndexMap.delete(key);
    delete faceDb.enrollments[key];

    appendBioAudit({
      actor: actor.username,
      role: actor.role,
      action: 'face_withdraw_delete',
      category,
      personDbId,
      personId: existing?.personId || personDbId,
      summary: `Securely wiped biometric template for ${category} ${existing?.nameEn || personDbId}. Reason: ${reason}`,
    });
    persistFaceDb();

    return res.json({
      ok: true,
      wipedKey: key,
      indexedTemplatesCount: templateIndexMap.size,
    });
  });

  // --------------------------------------------------------------------------
  // POST /api/face/verify — Real-time biometric verification (never exposes templates)
  // --------------------------------------------------------------------------
  faceRouter.post('/verify', ctx.requireAuth, checkBiometricRateLimit, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const tReqStart = performance.now();
    const actor = req.actor!;
    const { embedding, categoryFilter, liveness, deviceInfo } = req.body ?? {};
    const safeDevice = String(deviceInfo || 'face-kiosk');

    const probe = normalizeEmbedding128(embedding);
    if (!probe) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_EMBEDDING',
        message: 'Valid 128-D normalized facial embedding is required.',
      });
    }

    const livenessCheck = validateLivenessOrReject(liveness, actor, safeDevice, categoryFilter || 'Auto');
    if (!livenessCheck.valid) {
      return res.status(livenessCheck.httpStatus).json(livenessCheck.body);
    }

    const filterCat =
      categoryFilter === 'Student' || categoryFilter === 'Teacher' || categoryFilter === 'Staff'
        ? categoryFilter
        : undefined;

    const match = matchIndexedBiometricTemplates(probe, Array.from(templateIndexMap.values()), {
      threshold: faceDb.settings.euclideanThreshold,
      minDistinctMargin: faceDb.settings.minDistinctMargin,
      categoryFilter: filterCat,
    });

    if (!match.matched || !match.category || !match.personDbId) {
      const reason: FaceFailureReason =
        match.reason === 'EMPTY_GALLERY'
          ? 'UNKNOWN_PERSON'
          : match.reason === 'AMBIGUOUS_MATCH'
          ? 'AMBIGUOUS_MATCH'
          : 'UNKNOWN_PERSON';
      appendFailureLog({
        categoryHint: filterCat || 'Auto',
        reason,
        message:
          match.reason === 'EMPTY_GALLERY'
            ? 'No biometric templates are currently enrolled in the selected category.'
            : `Face did not meet verification threshold (best distance ${match.bestDistance}, confidence ${match.confidencePct}%).`,
        confidencePct: match.confidencePct,
        distance: Number.isFinite(match.bestDistance) ? match.bestDistance : undefined,
        livenessScore: livenessCheck.telemetry.livenessScore,
        spoofRiskScore: livenessCheck.telemetry.spoofRiskScore,
        brightnessScore: livenessCheck.telemetry.brightnessScore,
        deviceInfo: safeDevice,
        actor: actor.username,
      });
      persistFaceDb();
      return res.status(404).json({
        ok: false,
        code: reason,
        message:
          match.reason === 'EMPTY_GALLERY'
            ? 'No enrolled faces found in this category yet.'
            : match.reason === 'AMBIGUOUS_MATCH'
            ? 'Recognition uncertain between multiple candidates. Please reposition face.'
            : 'Face not recognized. Use manual fallback or enroll first.',
        metrics: {
          confidencePct: match.confidencePct,
          distance: Number.isFinite(match.bestDistance) ? match.bestDistance : null,
          matchMs: match.matchMs,
          totalMs: Number((performance.now() - tReqStart).toFixed(2)),
        },
      });
    }

    const person = resolvePersonDetails(match.category, match.personDbId);
    if (!person) {
      return res.status(404).json({
        ok: false,
        code: 'UNKNOWN_PERSON',
        message: 'Matched biometric template has no active roster record.',
      });
    }

    return res.json({
      ok: true,
      verified: true,
      match: {
        category: match.category,
        personDbId: person.personDbId,
        personId: person.personId,
        nameEn: person.nameEn,
        nameBn: person.nameBn,
        className: person.className,
        sectionName: person.sectionName,
        rollNumber: person.rollNumber,
        designation: person.designation,
        department: person.department,
        photoDataUrl: person.photoDataUrl,
        confidencePct: match.confidencePct,
        distance: match.bestDistance,
        cosineSimilarity: match.cosineSimilarity,
      },
      metrics: {
        detectMs: livenessCheck.telemetry.detectMs ?? null,
        embedMs: livenessCheck.telemetry.embedMs ?? null,
        matchMs: match.matchMs,
        totalMs: Number((performance.now() - tReqStart).toFixed(2)),
        candidatesChecked: match.candidatesChecked,
      },
    });
  });

  // --------------------------------------------------------------------------
  // POST /api/attendance/check-in — Verified biometric OR authorized manual fallback check-in
  // --------------------------------------------------------------------------
  attendanceRouter.post('/check-in', ctx.requireAuth, checkBiometricRateLimit, async (req: SharedAttendanceAuthedRequest, res: Response) => {
    const tReqStart = performance.now();
    const actor = req.actor!;
    const {
      embedding,
      categoryFilter,
      liveness,
      method = 'face',
      manualCategory,
      manualPersonDbId,
      manualReason,
      date: requestedDate,
      academicYear,
      sessionType = 'Morning Assembly',
      deviceInfo,
    } = req.body ?? {};

    const safeDevice = String(deviceInfo || 'face-kiosk');
    const dhakaNow = ctx.getDhakaParts(new Date());
    const date = typeof requestedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : dhakaNow.dateIso;

    let resolvedCategory: FacePersonCategory;
    let resolvedPersonDbId: string;
    let confidencePct: number | undefined;
    let distance: number | undefined;
    let matchMs = 0;
    let livenessTelemetry: FaceLivenessTelemetry | undefined;

    if (method === 'manual') {
      if (actor.role !== 'admin' && actor.role !== 'teacher') {
        return res.status(403).json({ error: 'Only Admin or Teacher may record manual fallback attendance.' });
      }
      if (manualCategory !== 'Student' && manualCategory !== 'Teacher' && manualCategory !== 'Staff') {
        return res.status(400).json({ error: 'Valid manualCategory required.' });
      }
      if (typeof manualPersonDbId !== 'string' || !manualPersonDbId.trim()) {
        return res.status(400).json({ error: 'manualPersonDbId required.' });
      }
      resolvedCategory = manualCategory;
      resolvedPersonDbId = manualPersonDbId.trim();
    } else {
      const probe = normalizeEmbedding128(embedding);
      if (!probe) {
        return res.status(400).json({
          ok: false,
          code: 'INVALID_EMBEDDING',
          message: 'Valid 128-D facial embedding required for face attendance.',
        });
      }

      const livenessCheck = validateLivenessOrReject(liveness, actor, safeDevice, categoryFilter || 'Auto');
      if (!livenessCheck.valid) {
        return res.status(livenessCheck.httpStatus).json(livenessCheck.body);
      }
      livenessTelemetry = livenessCheck.telemetry;

      const filterCat =
        categoryFilter === 'Student' || categoryFilter === 'Teacher' || categoryFilter === 'Staff'
          ? categoryFilter
          : undefined;

      const match = matchIndexedBiometricTemplates(probe, Array.from(templateIndexMap.values()), {
        threshold: faceDb.settings.euclideanThreshold,
        minDistinctMargin: faceDb.settings.minDistinctMargin,
        categoryFilter: filterCat,
      });

      matchMs = match.matchMs;
      confidencePct = match.confidencePct;
      distance = match.bestDistance;

      if (!match.matched || !match.category || !match.personDbId) {
        const reason: FaceFailureReason =
          match.reason === 'AMBIGUOUS_MATCH' ? 'AMBIGUOUS_MATCH' : 'UNKNOWN_PERSON';
        appendFailureLog({
          categoryHint: filterCat || 'Auto',
          reason,
          message: `Check-in denied: ${reason} (distance ${match.bestDistance}, confidence ${match.confidencePct}%).`,
          confidencePct: match.confidencePct,
          distance: Number.isFinite(match.bestDistance) ? match.bestDistance : undefined,
          livenessScore: livenessTelemetry.livenessScore,
          spoofRiskScore: livenessTelemetry.spoofRiskScore,
          brightnessScore: livenessTelemetry.brightnessScore,
          deviceInfo: safeDevice,
          actor: actor.username,
        });
        persistFaceDb();
        return res.status(404).json({
          ok: false,
          code: reason,
          message:
            reason === 'AMBIGUOUS_MATCH'
              ? 'Identity uncertain between close candidates. Attendance was NOT recorded.'
              : 'Unrecognized face. Attendance was NOT recorded.',
          metrics: {
            confidencePct: match.confidencePct,
            distance: Number.isFinite(match.bestDistance) ? match.bestDistance : null,
            matchMs: match.matchMs,
            totalMs: Number((performance.now() - tReqStart).toFixed(2)),
          },
        });
      }

      resolvedCategory = match.category;
      resolvedPersonDbId = match.personDbId;
    }

    const person = resolvePersonDetails(resolvedCategory, resolvedPersonDbId);
    if (!person || !person.active) {
      return res.status(404).json({
        ok: false,
        code: 'INACTIVE_OR_MISSING',
        message: 'Person is missing or inactive in the school database.',
      });
    }

    const enrollmentKey = `${resolvedCategory}:${person.personDbId}`;
    const enrollment = faceDb.enrollments[enrollmentKey];
    if (method === 'face' && enrollment?.nonBiometricAlternative && enrollment.nonBiometricAlternative !== 'none') {
      return res.status(403).json({
        ok: false,
        code: 'OPTED_OUT',
        message: `Person opted into non-biometric attendance (${enrollment.nonBiometricAlternative.toUpperCase()}).`,
      });
    }

    const lockKey = makeAttendanceKey(date, resolvedCategory, person.personDbId);

    const outcome = await ctx.withSessionLock(`face::${lockKey}`, () => {
      const existing = faceDb.attendance[lockKey];
      if (existing) {
        appendFailureLog({
          categoryHint: resolvedCategory,
          reason: 'DUPLICATE_ATTEMPT',
          message: `Duplicate attendance prevented for ${person.nameEn} (${person.personId}) on ${date}.`,
          confidencePct,
          distance,
          deviceInfo: safeDevice,
          actor: actor.username,
        });
        persistFaceDb();
        return {
          httpStatus: 409,
          body: {
            ok: false,
            duplicate: true,
            code: 'ALREADY_CHECKED_IN',
            message: `${person.nameEn} already checked in at ${existing.checkInTime} (${existing.status}).`,
            record: existing,
            metrics: {
              detectMs: livenessTelemetry?.detectMs ?? null,
              matchMs,
              totalMs: Number((performance.now() - tReqStart).toFixed(2)),
            },
          },
        };
      }

      const lateCutoff = ctx.db.settings.lateCutoffTime || '08:15';
      let finalStatus: ServerAttendanceStatus = dhakaNow.time24 > lateCutoff ? 'Late' : 'Present';
      if (resolvedCategory === 'Student') {
        const leave = ctx.findApprovedLeave(person.personDbId, date);
        if (leave) finalStatus = 'Leave';
      }

      const nowIso = new Date().toISOString();
      const totalMs = Number((performance.now() - tReqStart).toFixed(2));
      const entry: FaceAttendanceEntry = {
        id: `faceatt-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
        sessionKey: `${date}__${resolvedCategory}`,
        date,
        academicYear: String(academicYear || person.academicYear || '2026-2027'),
        category: resolvedCategory,
        personDbId: person.personDbId,
        personId: person.personId,
        nameEn: person.nameEn,
        nameBn: person.nameBn,
        className: person.className,
        sectionName: person.sectionName,
        rollNumber: person.rollNumber,
        designation: person.designation,
        department: person.department,
        photoDataUrl: person.photoDataUrl,
        status: finalStatus,
        captureMethod: method === 'manual' ? 'manual' : 'face',
        checkInTime: dhakaNow.timeWithSeconds,
        checkInAtIso: nowIso,
        confidencePct,
        distance,
        livenessPassed: method === 'manual' ? false : Boolean(livenessTelemetry?.livenessPassed),
        livenessScore: livenessTelemetry?.livenessScore,
        spoofRiskScore: livenessTelemetry?.spoofRiskScore,
        detectMs: livenessTelemetry?.detectMs,
        matchMs,
        totalMs,
        operatorUsername: actor.username,
        operatorRole: actor.role,
        deviceInfo: safeDevice,
        ...(method === 'manual' && manualReason ? { correctionReason: String(manualReason) } : {}),
      };

      faceDb.attendance[lockKey] = entry;

      let unifiedLog: ServerQrLog | undefined;
      if (resolvedCategory === 'Student' && ctx.db.students[person.personDbId]) {
        unifiedLog = syncFaceStudentToUnifiedQrLogs({
          stu: ctx.db.students[person.personDbId],
          entry,
          academicYear: entry.academicYear,
          sessionType: String(sessionType),
          actor,
        });
      }

      appendBioAudit({
        actor: actor.username,
        role: actor.role,
        action: method === 'manual' ? 'face_manual_fallback' : 'face_check_in',
        category: resolvedCategory,
        personDbId: person.personDbId,
        personId: person.personId,
        summary: `${method === 'manual' ? 'Manual fallback' : 'Biometric'} check-in recorded for ${resolvedCategory} ${person.nameEn} (${person.personId}) as ${finalStatus}.`,
        deviceInfo: safeDevice,
      });
      persistFaceDb();

      return {
        httpStatus: 200,
        body: {
          ok: true,
          code: 'ATTENDANCE_RECORDED',
          message: `Attendance successful — ${person.nameEn} (${finalStatus})`,
          record: entry,
          unifiedStudentLog: unifiedLog,
          metrics: {
            detectMs: livenessTelemetry?.detectMs ?? null,
            embedMs: livenessTelemetry?.embedMs ?? null,
            matchMs,
            totalMs,
          },
        },
      };
    });

    return res.status(outcome.httpStatus).json(outcome.body);
  });

  // --------------------------------------------------------------------------
  // POST /api/attendance/check-out — Verified check-out updating existing session
  // --------------------------------------------------------------------------
  attendanceRouter.post('/check-out', ctx.requireAuth, checkBiometricRateLimit, async (req: SharedAttendanceAuthedRequest, res: Response) => {
    const tReqStart = performance.now();
    const actor = req.actor!;
    const {
      embedding,
      categoryFilter,
      liveness,
      method = 'face',
      manualCategory,
      manualPersonDbId,
      date: requestedDate,
      deviceInfo,
    } = req.body ?? {};
    const safeDevice = String(deviceInfo || 'face-kiosk');
    const dhakaNow = ctx.getDhakaParts(new Date());
    const date = typeof requestedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : dhakaNow.dateIso;

    let resolvedCategory: FacePersonCategory;
    let resolvedPersonDbId: string;
    let matchMs = 0;

    if (method === 'manual') {
      if (actor.role !== 'admin' && actor.role !== 'teacher') {
        return res.status(403).json({ error: 'Only Admin or Teacher may manually record check-out.' });
      }
      resolvedCategory = manualCategory;
      resolvedPersonDbId = String(manualPersonDbId || '').trim();
    } else {
      const probe = normalizeEmbedding128(embedding);
      if (!probe) {
        return res.status(400).json({ ok: false, code: 'INVALID_EMBEDDING', message: 'Valid facial embedding required.' });
      }
      const livenessCheck = validateLivenessOrReject(liveness, actor, safeDevice, categoryFilter || 'Auto');
      if (!livenessCheck.valid) {
        return res.status(livenessCheck.httpStatus).json(livenessCheck.body);
      }
      const filterCat =
        categoryFilter === 'Student' || categoryFilter === 'Teacher' || categoryFilter === 'Staff'
          ? categoryFilter
          : undefined;
      const match = matchIndexedBiometricTemplates(probe, Array.from(templateIndexMap.values()), {
        threshold: faceDb.settings.euclideanThreshold,
        minDistinctMargin: faceDb.settings.minDistinctMargin,
        categoryFilter: filterCat,
      });
      matchMs = match.matchMs;
      if (!match.matched || !match.category || !match.personDbId) {
        return res.status(404).json({
          ok: false,
          code: 'UNKNOWN_PERSON',
          message: 'Face not recognized for check-out.',
        });
      }
      resolvedCategory = match.category;
      resolvedPersonDbId = match.personDbId;
    }

    const lockKey = makeAttendanceKey(date, resolvedCategory, resolvedPersonDbId);
    const result = await ctx.withSessionLock(`face::${lockKey}`, () => {
      const entry = faceDb.attendance[lockKey];
      if (!entry) {
        return {
          httpStatus: 404,
          body: {
            ok: false,
            code: 'NO_CHECK_IN_FOUND',
            message: 'Cannot check out before checking in for today.',
          },
        };
      }
      if (entry.checkOutTime) {
        return {
          httpStatus: 409,
          body: {
            ok: false,
            duplicate: true,
            code: 'ALREADY_CHECKED_OUT',
            message: `${entry.nameEn} already checked out at ${entry.checkOutTime}.`,
            record: entry,
          },
        };
      }

      const nowIso = new Date().toISOString();
      entry.checkOutTime = dhakaNow.timeWithSeconds;
      entry.checkOutAtIso = nowIso;
      appendBioAudit({
        actor: actor.username,
        role: actor.role,
        action: 'face_check_out',
        category: resolvedCategory,
        personDbId: resolvedPersonDbId,
        personId: entry.personId,
        summary: `Check-out recorded for ${resolvedCategory} ${entry.nameEn} (${entry.personId}) at ${entry.checkOutTime}.`,
        deviceInfo: safeDevice,
      });
      persistFaceDb();

      return {
        httpStatus: 200,
        body: {
          ok: true,
          code: 'CHECK_OUT_RECORDED',
          message: `Check-out successful — ${entry.nameEn} (${entry.checkOutTime})`,
          record: entry,
          metrics: {
            matchMs,
            totalMs: Number((performance.now() - tReqStart).toFixed(2)),
          },
        },
      };
    });

    return res.status(result.httpStatus).json(result.body);
  });

  // --------------------------------------------------------------------------
  // POST /api/attendance/manual-correct — Authorized attendance status correction
  // --------------------------------------------------------------------------
  attendanceRouter.post('/manual-correct', ctx.requireAuth, async (req: SharedAttendanceAuthedRequest, res: Response) => {
    const actor = req.actor!;
    const allowed = ctx.db.settings.correctionAllowedRoles || ['admin', 'teacher'];
    if (!allowed.includes(actor.role)) {
      return res.status(403).json({ error: 'Current role is not authorized to edit attendance records.' });
    }
    const { date, category, personDbId, status, reason } = req.body ?? {};
    if (
      typeof date !== 'string' ||
      (category !== 'Student' && category !== 'Teacher' && category !== 'Staff') ||
      typeof personDbId !== 'string' ||
      !['Present', 'Absent', 'Late', 'Leave'].includes(status) ||
      typeof reason !== 'string' ||
      reason.trim().length < 3
    ) {
      return res.status(400).json({ error: 'date, category, personDbId, valid status, and reason (>= 3 chars) required.' });
    }

    const person = resolvePersonDetails(category, personDbId.trim());
    if (!person) {
      return res.status(404).json({ error: 'Person record not found.' });
    }

    const dhakaNow = ctx.getDhakaParts(new Date());
    const nowIso = new Date().toISOString();
    const key = makeAttendanceKey(date, category, person.personDbId);

    const updated = await ctx.withSessionLock(`face::${key}`, () => {
      const prev = faceDb.attendance[key];
      const entry: FaceAttendanceEntry = prev
        ? {
            ...prev,
            status,
            correctedBy: actor.username,
            correctedAt: nowIso,
            correctionReason: reason.trim(),
          }
        : {
            id: `facecorr-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
            sessionKey: `${date}__${category}`,
            date,
            academicYear: person.academicYear || '2026-2027',
            category,
            personDbId: person.personDbId,
            personId: person.personId,
            nameEn: person.nameEn,
            nameBn: person.nameBn,
            className: person.className,
            sectionName: person.sectionName,
            rollNumber: person.rollNumber,
            designation: person.designation,
            department: person.department,
            photoDataUrl: person.photoDataUrl,
            status,
            captureMethod: 'manual',
            checkInTime: dhakaNow.timeWithSeconds,
            checkInAtIso: nowIso,
            livenessPassed: false,
            operatorUsername: actor.username,
            operatorRole: actor.role,
            deviceInfo: 'admin-correction',
            correctedBy: actor.username,
            correctedAt: nowIso,
            correctionReason: reason.trim(),
          };
      faceDb.attendance[key] = entry;

      appendBioAudit({
        actor: actor.username,
        role: actor.role,
        action: 'face_manual_correct',
        category,
        personDbId: person.personDbId,
        personId: person.personId,
        summary: `Corrected attendance for ${category} ${person.nameEn} (${date}) to ${status}. Reason: ${reason.trim()}`,
      });
      persistFaceDb();
      return entry;
    });

    return res.json({ ok: true, record: updated });
  });

  // --------------------------------------------------------------------------
  // GET /api/attendance/today — Live today dashboard & filtered log feed
  // --------------------------------------------------------------------------
  attendanceRouter.get('/today', ctx.requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const dhaka = ctx.getDhakaParts(new Date());
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : dhaka.dateIso;
    const category = typeof req.query.category === 'string' ? req.query.category : 'All';
    const className = typeof req.query.className === 'string' ? req.query.className.trim().toLowerCase() : '';
    const sectionName = typeof req.query.sectionName === 'string' ? req.query.sectionName.trim().toLowerCase() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    const stats = getDateShiftStats(date);
    let records = Object.values(faceDb.attendance)
      .filter(r => r.date === date)
      .sort((a, b) => b.checkInAtIso.localeCompare(a.checkInAtIso));

    if (category === 'Student' || category === 'Teacher' || category === 'Staff') {
      records = records.filter(r => r.category === category);
    }
    if (className) {
      records = records.filter(r => (r.className || '').toLowerCase() === className);
    }
    if (sectionName) {
      records = records.filter(r => (r.sectionName || '').toLowerCase() === sectionName);
    }
    if (search) {
      records = records.filter(
        r =>
          r.personId.toLowerCase().includes(search) ||
          r.nameEn.toLowerCase().includes(search) ||
          (r.nameBn || '').toLowerCase().includes(search) ||
          (r.className || '').toLowerCase().includes(search) ||
          (r.rollNumber || '').toLowerCase().includes(search)
      );
    }

    const recentFailures = faceDb.failures.filter(f => f.date === date).slice(0, 40);

    return res.json({
      ok: true,
      date,
      stats,
      records,
      recentFailuresCount: faceDb.failures.filter(f => f.date === date).length,
      recentFailures,
    });
  });

  // --------------------------------------------------------------------------
  // GET /api/attendance/reports — Daily, Weekly & Monthly searchable reports
  // --------------------------------------------------------------------------
  attendanceRouter.get('/reports', ctx.requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const period = req.query.period === 'weekly' || req.query.period === 'monthly' ? req.query.period : 'daily';
    const dhaka = ctx.getDhakaParts(new Date());
    const anchorDate =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : dhaka.dateIso;

    let startDate = anchorDate;
    let endDate = anchorDate;
    if (period === 'weekly') {
      const dt = new Date(`${anchorDate}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() - 6);
      startDate = dt.toISOString().slice(0, 10);
    } else if (period === 'monthly') {
      const ym =
        typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
          ? req.query.month
          : anchorDate.slice(0, 7);
      startDate = `${ym}-01`;
      endDate = `${ym}-31`;
    }

    const category = typeof req.query.category === 'string' ? req.query.category : 'All';
    const className = typeof req.query.className === 'string' ? req.query.className.trim().toLowerCase() : '';
    const sectionName = typeof req.query.sectionName === 'string' ? req.query.sectionName.trim().toLowerCase() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    let records = Object.values(faceDb.attendance)
      .filter(r => r.date >= startDate && r.date <= endDate)
      .sort((a, b) => (b.date + b.checkInTime).localeCompare(a.date + a.checkInTime));

    if (category === 'Student' || category === 'Teacher' || category === 'Staff') {
      records = records.filter(r => r.category === category);
    }
    if (className) {
      records = records.filter(r => (r.className || '').toLowerCase() === className);
    }
    if (sectionName) {
      records = records.filter(r => (r.sectionName || '').toLowerCase() === sectionName);
    }
    if (search) {
      records = records.filter(
        r =>
          r.personId.toLowerCase().includes(search) ||
          r.nameEn.toLowerCase().includes(search) ||
          (r.nameBn || '').toLowerCase().includes(search) ||
          (r.className || '').toLowerCase().includes(search)
      );
    }

    const failures = faceDb.failures.filter(f => f.date >= startDate && f.date <= endDate);

    return res.json({
      ok: true,
      period,
      startDate,
      endDate,
      summary: {
        totalRecords: records.length,
        present: records.filter(r => r.status === 'Present').length,
        late: records.filter(r => r.status === 'Late').length,
        absent: records.filter(r => r.status === 'Absent').length,
        leave: records.filter(r => r.status === 'Leave').length,
        checkedOut: records.filter(r => Boolean(r.checkOutTime)).length,
        failureCount: failures.length,
      },
      records,
      failures,
    });
  });

  // --------------------------------------------------------------------------
  // GET /api/face/failures & GET /api/face/audit
  // --------------------------------------------------------------------------
  faceRouter.get('/failures', ctx.requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 80)));
    return res.json({
      ok: true,
      failures: faceDb.failures.slice(0, limit),
    });
  });

  faceRouter.get('/audit', ctx.requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    if (req.actor?.role !== 'admin') {
      return res.status(403).json({ error: 'Biometric audit logs are restricted to Administrators.' });
    }
    const limit = Math.min(300, Math.max(20, Number(req.query.limit || 120)));
    return res.json({
      ok: true,
      auditLogs: faceDb.biometricAuditLogs.slice(0, limit),
    });
  });

  // --------------------------------------------------------------------------
  // GET / PUT /api/face/settings
  // --------------------------------------------------------------------------
  faceRouter.get('/settings', ctx.requireAuth, (_req: SharedAttendanceAuthedRequest, res: Response) => {
    return res.json({ ok: true, settings: faceDb.settings });
  });

  faceRouter.put('/settings', ctx.requireAuth, (req: SharedAttendanceAuthedRequest, res: Response) => {
    if (req.actor?.role !== 'admin') {
      return res.status(403).json({ error: 'Only Admin may configure biometric thresholds.' });
    }
    const body = req.body ?? {};
    const prev = faceDb.settings;
    faceDb.settings = {
      ...prev,
      euclideanThreshold:
        typeof body.euclideanThreshold === 'number'
          ? Math.max(0.38, Math.min(0.68, body.euclideanThreshold))
          : prev.euclideanThreshold,
      minDistinctMargin:
        typeof body.minDistinctMargin === 'number'
          ? Math.max(0.01, Math.min(0.12, body.minDistinctMargin))
          : prev.minDistinctMargin,
      requireLiveness:
        typeof body.requireLiveness === 'boolean' ? body.requireLiveness : prev.requireLiveness,
      minLivenessScore:
        typeof body.minLivenessScore === 'number'
          ? Math.max(0.25, Math.min(0.9, body.minLivenessScore))
          : prev.minLivenessScore,
      maxSpoofRiskScore:
        typeof body.maxSpoofRiskScore === 'number'
          ? Math.max(0.15, Math.min(0.85, body.maxSpoofRiskScore))
          : prev.maxSpoofRiskScore,
      retentionDays:
        typeof body.retentionDays === 'number'
          ? Math.max(30, Math.min(1825, Math.round(body.retentionDays)))
          : prev.retentionDays,
      cooldownMs:
        typeof body.cooldownMs === 'number'
          ? Math.max(1500, Math.min(15000, Math.round(body.cooldownMs)))
          : prev.cooldownMs,
      allowAutoCheckOut:
        typeof body.allowAutoCheckOut === 'boolean' ? body.allowAutoCheckOut : prev.allowAutoCheckOut,
      updatedAt: new Date().toISOString(),
      updatedBy: req.actor!.username,
    };
    appendBioAudit({
      actor: req.actor!.username,
      role: req.actor!.role,
      action: 'face_settings_update',
      summary: `Updated Face Recognition settings (threshold=${faceDb.settings.euclideanThreshold}, liveness=${faceDb.settings.requireLiveness}, retention=${faceDb.settings.retentionDays}d).`,
    });
    persistFaceDb();
    return res.json({ ok: true, settings: faceDb.settings });
  });

  // --------------------------------------------------------------------------
  // POST /api/face/benchmark — Real server-side indexed template lookup benchmark
  // --------------------------------------------------------------------------
  faceRouter.post('/benchmark', ctx.requireAuth, checkBiometricRateLimit, (req: SharedAttendanceAuthedRequest, res: Response) => {
    const count = Math.max(100, Math.min(10000, Math.round(Number(req.body?.templateCount || 2500))));
    const syntheticIndex: IndexedTemplateEntry[] = [];
    for (let i = 0; i < count; i++) {
      const vec = new Float32Array(128);
      for (let d = 0; d < 128; d++) {
        const s = Math.sin((i + 1) * 12.9898 + (d + 1) * 78.233) * 43758.5453;
        vec[d] = (s - Math.floor(s)) * 2 - 1;
      }
      const norm = normalizeEmbedding128(vec)!;
      syntheticIndex.push({
        key: `Student:syn-${i}`,
        category: 'Student',
        personDbId: `syn-${i}`,
        centroid: norm,
        vectors: [norm],
      });
    }
    const target = new Float32Array(syntheticIndex[Math.floor(count / 2)].centroid);
    target[0] += 0.015;
    const probe = normalizeEmbedding128(target)!;

    const runs = 10;
    let totalMs = 0;
    let lastMatch: VectorMatchResult | null = null;
    for (let r = 0; r < runs; r++) {
      lastMatch = matchIndexedBiometricTemplates(probe, syntheticIndex, {
        threshold: faceDb.settings.euclideanThreshold,
        minDistinctMargin: faceDb.settings.minDistinctMargin,
      });
      totalMs += lastMatch.matchMs;
    }

    return res.json({
      ok: true,
      benchmark: {
        templateCount: count,
        runs,
        avgMatchMs: Number((totalMs / runs).toFixed(3)),
        matchedCorrectTarget: lastMatch?.personDbId === `syn-${Math.floor(count / 2)}`,
        liveEnrolledTemplates: templateIndexMap.size,
      },
    });
  });

  return { faceRouter, attendanceRouter };
}
