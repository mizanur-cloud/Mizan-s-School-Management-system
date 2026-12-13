import express from 'express';
import type { Request, Response, NextFunction, Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type ServerUserRole = 'admin' | 'teacher' | 'accountant' | 'exam_controller';
export type ServerAttendanceStatus = 'Present' | 'Absent' | 'Late' | 'Leave';

export interface ServerOperatorAccount {
  id: string;
  username: string;
  fullName: string;
  role: ServerUserRole;
  passwordHash: string;
  salt: string;
  isActive: boolean;
  updatedAt: string;
}

export interface ServerStudentEntry {
  studentDbId: string;
  studentId: string;
  admissionNo: string;
  rollNumber: string;
  nameEn: string;
  nameBn: string;
  className: string;
  sectionName: string;
  academicYear: string;
  status: string;
  photoDataUrl?: string;
  qrTokenHash: string;
  qrTokenVersion: number;
  qrTokenStatus: 'active' | 'revoked';
  updatedAt: string;
}

export type ServerOcrPreference = 'hybrid' | 'gemini_vision' | 'tesseract_local';

export interface ServerQrSettings {
  id: 'primary';
  openingTime: string;
  lateCutoffTime: string;
  closingTime: string;
  enforceTimeWindow: boolean;
  duplicateScanBehavior: 'reject' | 'info_only';
  attendanceMode: 'daily' | 'period_wise';
  scannerAllowedRoles: ServerUserRole[];
  qrRegenAllowedRoles: ServerUserRole[];
  correctionAllowedRoles: ServerUserRole[];
  ocrConfidenceThreshold?: number;
  ocrCooldownMs?: number;
  ocrRequireConfirmation?: boolean;
  ocrEnginePreference?: ServerOcrPreference;
  scanAudioChimeEnabled?: boolean;
  updatedAt: string;
  updatedBy?: string;
}

export interface ServerQrSession {
  id: string;
  sessionKey: string;
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: string;
  periodIndex?: number;
  status: 'open' | 'closed';
  openedBy: string;
  openedAt: string;
  closedBy?: string;
  closedAt?: string;
}

export interface ServerQrLog {
  id: string;
  sessionKey: string;
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: string;
  periodIndex?: number;
  studentDbId: string;
  studentId: string;
  rollNumber: string;
  studentNameEn: string;
  studentNameBn: string;
  photoDataUrl?: string;
  status: ServerAttendanceStatus;
  scanTime: string;
  scannedAtIso: string;
  tokenVersion: number;
  operatorUsername: string;
  operatorRole: ServerUserRole;
  deviceInfo: string;
  syncStatus: 'synced';
  captureMethod?: 'qr' | 'ocr' | 'face' | 'manual';
  ocrConfidence?: number;
  ocrEngine?: 'gemini_vision' | 'tesseract_local' | 'hybrid' | 'manual';
  correctionReason?: string;
  correctedBy?: string;
  correctedAt?: string;
}

export interface ServerStudentLeave {
  id: string;
  studentDbId: string;
  studentId: string;
  studentName: string;
  className: string;
  sectionName: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  approvedBy?: string;
  updatedAt: string;
}

export interface ServerQrAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  summary: string;
  deviceInfo?: string;
}

interface QrAttendanceDatabase {
  settings: ServerQrSettings;
  operators: Record<string, ServerOperatorAccount>;
  students: Record<string, ServerStudentEntry>;
  revokedTokenHashes: Record<string, { studentDbId: string; version: number; revokedAt: string; revokedBy: string }>;
  sessions: Record<string, ServerQrSession>;
  logs: Record<string, ServerQrLog>; // key: `${sessionKey}::${studentDbId}`
  leaves: Record<string, ServerStudentLeave>;
  auditLogs: ServerQrAuditEntry[];
}

export interface VerifiedActor {
  username: string;
  role: ServerUserRole;
  authSource: 'firebase' | 'operator';
}

export interface CreateQrRouterOptions {
  dataDir?: string;
  sessionSecret?: string;
  verifyFirebaseBearer?: (token: string) => Promise<VerifiedActor | null>;
}

const DEFAULT_SETTINGS: ServerQrSettings = {
  id: 'primary',
  openingTime: '07:00',
  lateCutoffTime: '08:15',
  closingTime: '17:00',
  enforceTimeWindow: false,
  duplicateScanBehavior: 'reject',
  attendanceMode: 'daily',
  scannerAllowedRoles: ['admin', 'teacher'],
  qrRegenAllowedRoles: ['admin'],
  correctionAllowedRoles: ['admin', 'teacher'],
  ocrConfidenceThreshold: 75,
  ocrCooldownMs: 3000,
  ocrRequireConfirmation: false,
  ocrEnginePreference: 'hybrid',
  scanAudioChimeEnabled: true,
  updatedAt: new Date().toISOString(),
};

export function hashQrToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

function extractToken(rawPayload: string): string | null {
  const trimmed = (rawPayload || '').trim();
  if (!trimmed.startsWith('idsc2:')) return null;
  const tok = trimmed.slice('idsc2:'.length).trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(tok)) return null;
  return tok;
}

function getDhakaParts(dateInput: Date = new Date()): {
  dateIso: string;
  time24: string;
  timeWithSeconds: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(dateInput);

  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === t)?.value || '00';
  const rawHour = get('hour');
  const hh = rawHour === '24' ? '00' : rawHour;
  return {
    dateIso: `${get('year')}-${get('month')}-${get('day')}`,
    time24: `${hh}:${get('minute')}`,
    timeWithSeconds: `${hh}:${get('minute')}:${get('second')}`,
  };
}

function makeSessionKey(params: {
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: string;
  periodIndex?: number;
}): string {
  const base = `${params.date}__${params.academicYear}__${params.className}__${params.sectionName}__${params.sessionType}`;
  return params.periodIndex && params.periodIndex > 0 ? `${base}__P${params.periodIndex}` : base;
}

function verifyPbkdf2(password: string, saltHex: string, expectedHashHex: string): boolean {
  const computed = crypto.pbkdf2Sync(password, saltHex, 100000, 32, 'sha256').toString('hex');
  if (computed.length !== expectedHashHex.length) return false;
  return crypto.timingSafeEqual(Buffer.from(computed, 'utf8'), Buffer.from(expectedHashHex, 'utf8'));
}

function hashPbkdf2(password: string, saltHex: string): string {
  return crypto.pbkdf2Sync(password, saltHex, 100000, 32, 'sha256').toString('hex');
}

function signOperatorToken(
  payload: { username: string; role: ServerUserRole; exp: number },
  secret: string
): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `op.${body}.${sig}`;
}

function verifyOperatorToken(token: string, secret: string): VerifiedActor | null {
  if (!token.startsWith('op.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      username?: string;
      role?: ServerUserRole;
      exp?: number;
    };
    if (!parsed.username || !parsed.role || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    if (!['admin', 'teacher', 'accountant', 'exam_controller'].includes(parsed.role)) return null;
    return { username: parsed.username, role: parsed.role, authSource: 'operator' };
  } catch {
    return null;
  }
}

export interface SharedAttendanceAuthedRequest extends Request {
  actor?: VerifiedActor;
}

export interface SharedAttendanceContext {
  db: QrAttendanceDatabase;
  persistDb: () => void;
  appendAudit: (actor: string, role: string, action: string, summary: string, deviceInfo?: string) => void;
  withSessionLock: <T>(key: string, fn: () => Promise<T> | T) => Promise<T>;
  requireAuth: (req: SharedAttendanceAuthedRequest, res: Response, next: NextFunction) => Promise<unknown>;
  findApprovedLeave: (studentDbId: string, date: string) => ServerStudentLeave | undefined;
  getDhakaParts: typeof getDhakaParts;
  makeSessionKey: typeof makeSessionKey;
}

export function createAttendanceContextAndQrRouter(options: CreateQrRouterOptions = {}): {
  qrRouter: Router;
  context: SharedAttendanceContext;
} {
  const dataDir = options.dataDir || path.resolve(process.cwd(), '.data');
  fs.mkdirSync(dataDir, { recursive: true });

  const dbPath = path.join(dataDir, 'qr-attendance-db.json');
  const secretPath = path.join(dataDir, 'qr-session-secret.key');

  let sessionSecret = options.sessionSecret || process.env.QR_SESSION_SECRET || '';
  if (!sessionSecret) {
    if (fs.existsSync(secretPath)) {
      sessionSecret = fs.readFileSync(secretPath, 'utf8').trim();
    } else {
      sessionSecret = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(secretPath, sessionSecret, { mode: 0o600 });
    }
  }

  let db: QrAttendanceDatabase = {
    settings: { ...DEFAULT_SETTINGS },
    operators: {},
    students: {},
    revokedTokenHashes: {},
    sessions: {},
    logs: {},
    leaves: {},
    auditLogs: [],
  };

  if (fs.existsSync(dbPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(dbPath, 'utf8')) as Partial<QrAttendanceDatabase>;
      db = {
        settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
        operators: raw.operators || {},
        students: raw.students || {},
        revokedTokenHashes: raw.revokedTokenHashes || {},
        sessions: raw.sessions || {},
        logs: raw.logs || {},
        leaves: raw.leaves || {},
        auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
      };
    } catch {
      // keep clean empty initialized db if corrupt
    }
  }

  function persistDb() {
    const tmpPath = `${dbPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmpPath, dbPath);
  }

  function appendAudit(actor: string, role: string, action: string, summary: string, deviceInfo?: string) {
    db.auditLogs.unshift({
      id: `qraud-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actor,
      role,
      action,
      summary: summary.slice(0, 400),
      deviceInfo,
    });
    if (db.auditLogs.length > 500) {
      db.auditLogs.length = 500;
    }
  }

  // Per-session mutex queue to serialize concurrent requests cleanly
  const sessionLocks = new Map<string, Promise<unknown>>();
  function withSessionLock<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = sessionLocks.get(key) || Promise.resolve();
    const next = prev.then(() => fn());
    const cleanup = next.catch(() => {});
    sessionLocks.set(key, cleanup);
    return next;
  }

  interface AuthedRequest extends Request {
    actor?: VerifiedActor;
  }

  async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'Authentication required. Sign in as an authorized staff operator or Admin.',
      });
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ error: 'Empty authorization token.' });
    }

    const opActor = verifyOperatorToken(token, sessionSecret);
    if (opActor) {
      const existingOp = db.operators[opActor.username.toLowerCase()];
      if (existingOp && !existingOp.isActive) {
        return res.status(403).json({ error: 'Staff operator account is inactive.' });
      }
      req.actor = opActor;
      return next();
    }

    if (options.verifyFirebaseBearer) {
      try {
        const fbActor = await options.verifyFirebaseBearer(token);
        if (fbActor) {
          req.actor = fbActor;
          return next();
        }
      } catch {
        // reject below
      }
    }

    return res.status(401).json({ error: 'Invalid or expired authorization session.' });
  }

  function findApprovedLeave(studentDbId: string, date: string): ServerStudentLeave | undefined {
    return Object.values(db.leaves).find(
      l =>
        l.studentDbId === studentDbId &&
        l.status === 'Approved' &&
        l.startDate <= date &&
        date <= l.endDate
    );
  }

  const router = express.Router();

  // Public health probe with Bangladesh server time (no sensitive data)
  router.get('/health', (_req: Request, res: Response) => {
    const dhaka = getDhakaParts(new Date());
    res.json({
      ok: true,
      serverDateDhaka: dhaka.dateIso,
      serverTimeDhaka: dhaka.timeWithSeconds,
      hasOperators: Object.keys(db.operators).length > 0,
    });
  });

  // One-time bootstrap of initial Admin operator ONLY when zero operators exist on server
  router.post('/operators/bootstrap', (req: Request, res: Response) => {
    if (Object.keys(db.operators).length > 0) {
      return res.status(403).json({ error: 'Operators already initialized. Use admin sign-in.' });
    }
    const { username, fullName, password } = req.body ?? {};
    if (typeof username !== 'string' || username.trim().length < 3) {
      return res.status(400).json({ error: 'Username must be at least 3 characters.' });
    }
    if (typeof password !== 'string' || password.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters.' });
    }
    const key = username.trim().toLowerCase();
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPbkdf2(password, salt);
    db.operators[key] = {
      id: `op-${Date.now()}`,
      username: username.trim(),
      fullName: typeof fullName === 'string' && fullName.trim() ? fullName.trim() : username.trim(),
      role: 'admin',
      passwordHash,
      salt,
      isActive: true,
      updatedAt: new Date().toISOString(),
    };
    appendAudit(username.trim(), 'admin', 'operator_bootstrap', 'Initialized first QR Attendance operator account');
    persistDb();
    const token = signOperatorToken(
      { username: db.operators[key].username, role: 'admin', exp: Date.now() + 12 * 3600 * 1000 },
      sessionSecret
    );
    return res.json({
      ok: true,
      token,
      operator: { username: db.operators[key].username, fullName: db.operators[key].fullName, role: 'admin' },
    });
  });

  // Operator credential login -> returns signed HMAC token
  router.post('/operator-login', (req: Request, res: Response) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Username and password required.' });
    }
    const op = db.operators[username.trim().toLowerCase()];
    if (!op) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    if (!op.isActive) {
      return res.status(403).json({ error: 'Operator account is disabled.' });
    }
    if (!verifyPbkdf2(password, op.salt, op.passwordHash)) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    const token = signOperatorToken(
      { username: op.username, role: op.role, exp: Date.now() + 12 * 3600 * 1000 },
      sessionSecret
    );
    appendAudit(op.username, op.role, 'operator_login', 'Signed into Smart QR Attendance station');
    persistDb();
    return res.json({
      ok: true,
      token,
      operator: { username: op.username, fullName: op.fullName, role: op.role },
    });
  });

  // Admin-only sync of local ERP staff accounts so teachers/admins can sign into scanner station
  router.post('/operators/sync', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.actor?.role !== 'admin') {
      return res.status(403).json({ error: 'Only Admin can sync operator accounts.' });
    }
    const { operators } = req.body ?? {};
    if (!Array.isArray(operators)) {
      return res.status(400).json({ error: 'operators array required.' });
    }
    let count = 0;
    for (const item of operators) {
      if (
        item &&
        typeof item.username === 'string' &&
        typeof item.passwordHash === 'string' &&
        typeof item.salt === 'string' &&
        ['admin', 'teacher', 'accountant', 'exam_controller'].includes(item.role)
      ) {
        const key = item.username.trim().toLowerCase();
        db.operators[key] = {
          id: String(item.id || `op-${key}`),
          username: item.username.trim(),
          fullName: String(item.fullName || item.username).trim(),
          role: item.role,
          passwordHash: item.passwordHash,
          salt: item.salt,
          isActive: item.isActive !== false,
          updatedAt: new Date().toISOString(),
        };
        count++;
      }
    }
    persistDb();
    return res.json({ ok: true, synced: count });
  });

  // Settings GET & PUT
  router.get('/settings', requireAuth, (_req: AuthedRequest, res: Response) => {
    res.json({ ok: true, settings: db.settings });
  });

  router.put('/settings', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.actor?.role !== 'admin') {
      return res.status(403).json({ error: 'Only Administrator can change attendance settings.' });
    }
    const body = req.body ?? {};
    const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
    const validRoles = (arr: unknown, fallback: ServerUserRole[]): ServerUserRole[] => {
      if (!Array.isArray(arr)) return fallback;
      const filtered = arr.filter((r): r is ServerUserRole =>
        ['admin', 'teacher', 'accountant', 'exam_controller'].includes(String(r))
      );
      return filtered.length > 0 ? filtered : fallback;
    };

    const parsedConf = Number(body.ocrConfidenceThreshold);
    const parsedCool = Number(body.ocrCooldownMs);
    const rawEnginePref = String(body.ocrEnginePreference || '');

    db.settings = {
      id: 'primary',
      openingTime: timeRegex.test(String(body.openingTime)) ? String(body.openingTime) : db.settings.openingTime,
      lateCutoffTime: timeRegex.test(String(body.lateCutoffTime))
        ? String(body.lateCutoffTime)
        : db.settings.lateCutoffTime,
      closingTime: timeRegex.test(String(body.closingTime)) ? String(body.closingTime) : db.settings.closingTime,
      enforceTimeWindow:
        typeof body.enforceTimeWindow === 'boolean' ? body.enforceTimeWindow : db.settings.enforceTimeWindow,
      duplicateScanBehavior:
        body.duplicateScanBehavior === 'info_only' ? 'info_only' : 'reject',
      attendanceMode: body.attendanceMode === 'period_wise' ? 'period_wise' : 'daily',
      scannerAllowedRoles: validRoles(body.scannerAllowedRoles, db.settings.scannerAllowedRoles),
      qrRegenAllowedRoles: validRoles(body.qrRegenAllowedRoles, db.settings.qrRegenAllowedRoles),
      correctionAllowedRoles: validRoles(body.correctionAllowedRoles, db.settings.correctionAllowedRoles),
      ocrConfidenceThreshold:
        Number.isFinite(parsedConf) && parsedConf >= 50 && parsedConf <= 98
          ? Math.round(parsedConf)
          : db.settings.ocrConfidenceThreshold ?? 75,
      ocrCooldownMs:
        Number.isFinite(parsedCool) && parsedCool >= 1000 && parsedCool <= 15000
          ? Math.round(parsedCool)
          : db.settings.ocrCooldownMs ?? 3000,
      ocrRequireConfirmation:
        typeof body.ocrRequireConfirmation === 'boolean'
          ? body.ocrRequireConfirmation
          : db.settings.ocrRequireConfirmation ?? false,
      ocrEnginePreference:
        rawEnginePref === 'hybrid' || rawEnginePref === 'gemini_vision' || rawEnginePref === 'tesseract_local'
          ? rawEnginePref
          : db.settings.ocrEnginePreference ?? 'hybrid',
      scanAudioChimeEnabled:
        typeof body.scanAudioChimeEnabled === 'boolean'
          ? body.scanAudioChimeEnabled
          : db.settings.scanAudioChimeEnabled ?? true,
      updatedAt: new Date().toISOString(),
      updatedBy: req.actor.username,
    };
    appendAudit(req.actor.username, req.actor.role, 'settings_update', 'Updated Smart Attendance configuration');
    persistDb();
    return res.json({ ok: true, settings: db.settings });
  });

  // Sync student records & cryptographic QR hashes (preserves revoked hashes!)
  router.post('/students/sync', requireAuth, (req: AuthedRequest, res: Response) => {
    const { students } = req.body ?? {};
    if (!Array.isArray(students)) {
      return res.status(400).json({ error: 'students array required' });
    }
    const rejectedRevokedStudentIds: string[] = [];
    let synced = 0;

    for (const s of students) {
      if (!s || typeof s.id !== 'string') continue;
      const rawQrToken = typeof s.qrToken === 'string' ? s.qrToken.trim() : '';
      const existingServer = db.students[s.id];

      if (!rawQrToken) {
        if (!s.studentId && !existingServer?.studentId) continue;
        db.students[s.id] = {
          studentDbId: s.id,
          studentId: String(s.studentId || existingServer?.studentId || ''),
          admissionNo: String(s.admissionNo || existingServer?.admissionNo || ''),
          rollNumber: String(s.rollNumber || existingServer?.rollNumber || ''),
          nameEn: String(s.nameEn || existingServer?.nameEn || ''),
          nameBn: String(s.nameBn || s.nameEn || existingServer?.nameBn || ''),
          className: String(s.className || existingServer?.className || ''),
          sectionName: String(s.sectionName || existingServer?.sectionName || ''),
          academicYear: String(s.academicYear || existingServer?.academicYear || ''),
          status: String(s.status || existingServer?.status || 'Active'),
          photoDataUrl:
            typeof s.photoDataUrl === 'string' ? s.photoDataUrl : existingServer?.photoDataUrl,
          qrTokenHash: existingServer?.qrTokenHash || '',
          qrTokenVersion: existingServer?.qrTokenVersion || 1,
          qrTokenStatus: existingServer?.qrTokenHash
            ? existingServer.qrTokenStatus
            : 'revoked',
          updatedAt: new Date().toISOString(),
        };
        synced++;
        continue;
      }

      const incomingHash = hashQrToken(rawQrToken);

      // Never allow a stale client sync to resurrect an already-revoked token hash
      if (db.revokedTokenHashes[incomingHash]) {
        rejectedRevokedStudentIds.push(s.id);
        continue;
      }
      // If server already holds a newer token version, preserve server token hash
      if (
        existingServer &&
        existingServer.qrTokenVersion > Number(s.qrTokenVersion || 1)
      ) {
        db.students[s.id] = {
          ...existingServer,
          studentId: String(s.studentId || existingServer.studentId),
          admissionNo: String(s.admissionNo || existingServer.admissionNo),
          rollNumber: String(s.rollNumber || existingServer.rollNumber),
          nameEn: String(s.nameEn || existingServer.nameEn),
          nameBn: String(s.nameBn || existingServer.nameBn),
          className: String(s.className || existingServer.className),
          sectionName: String(s.sectionName || existingServer.sectionName),
          academicYear: String(s.academicYear || existingServer.academicYear),
          status: String(s.status || existingServer.status),
          photoDataUrl: typeof s.photoDataUrl === 'string' ? s.photoDataUrl : existingServer.photoDataUrl,
          updatedAt: new Date().toISOString(),
        };
        synced++;
        continue;
      }

      db.students[s.id] = {
        studentDbId: s.id,
        studentId: String(s.studentId || ''),
        admissionNo: String(s.admissionNo || ''),
        rollNumber: String(s.rollNumber || ''),
        nameEn: String(s.nameEn || ''),
        nameBn: String(s.nameBn || s.nameEn || ''),
        className: String(s.className || ''),
        sectionName: String(s.sectionName || ''),
        academicYear: String(s.academicYear || ''),
        status: String(s.status || 'Active'),
        photoDataUrl: typeof s.photoDataUrl === 'string' ? s.photoDataUrl : undefined,
        qrTokenHash: incomingHash,
        qrTokenVersion: Math.max(1, Number(s.qrTokenVersion || 1)),
        qrTokenStatus: s.qrTokenStatus === 'revoked' ? 'revoked' : 'active',
        updatedAt: new Date().toISOString(),
      };
      synced++;
    }

    persistDb();
    return res.json({ ok: true, synced, rejectedRevokedStudentIds });
  });

  // Pull synced student roster to client devices (never exposing qrTokenHash)
  router.get('/students', requireAuth, (_req: AuthedRequest, res: Response) => {
    const students = Object.values(db.students).map(s => ({
      studentDbId: s.studentDbId,
      studentId: s.studentId,
      admissionNo: s.admissionNo,
      rollNumber: s.rollNumber,
      nameEn: s.nameEn,
      nameBn: s.nameBn,
      className: s.className,
      sectionName: s.sectionName,
      academicYear: s.academicYear,
      status: s.status,
      photoDataUrl: s.photoDataUrl,
      qrTokenVersion: s.qrTokenVersion,
      qrTokenStatus: s.qrTokenStatus,
      updatedAt: s.updatedAt,
    }));
    return res.json({ ok: true, students });
  });

  // Delete student records from server roster (supports Bulk Delete & Undo Import)
  router.post('/students/delete', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.qrRegenAllowedRoles.includes(actor.role) && actor.role !== 'admin') {
      return res.status(403).json({
        error: `Role "${actor.role}" is not permitted to delete student records from attendance server.`,
      });
    }
    const { studentDbIds } = req.body ?? {};
    if (!Array.isArray(studentDbIds)) {
      return res.status(400).json({ error: 'studentDbIds array required' });
    }
    let deleted = 0;
    for (const id of studentDbIds) {
      if (typeof id === 'string' && db.students[id]) {
        delete db.students[id];
        deleted++;
      }
    }
    if (deleted > 0) {
      appendAudit(
        actor.username,
        actor.role,
        'delete_students',
        `Removed ${deleted} student record(s) from server attendance roster`
      );
      persistDb();
    }
    return res.json({ ok: true, deleted });
  });

  // Revoke old token & register new opaque token for a student
  router.post('/tokens/revoke', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.qrRegenAllowedRoles.includes(actor.role)) {
      return res.status(403).json({
        error: 'Permission denied: current role cannot revoke or regenerate student QR codes.',
      });
    }
    const { studentDbId, newToken, oldToken } = req.body ?? {};
    if (typeof studentDbId !== 'string' || typeof newToken !== 'string' || newToken.trim().length < 16) {
      return res.status(400).json({ error: 'studentDbId and a valid high-entropy newToken are required.' });
    }
    const student = db.students[studentDbId];
    const now = new Date().toISOString();
    if (student?.qrTokenHash) {
      db.revokedTokenHashes[student.qrTokenHash] = {
        studentDbId,
        version: student.qrTokenVersion,
        revokedAt: now,
        revokedBy: actor.username,
      };
    }
    if (typeof oldToken === 'string' && oldToken.trim().length >= 16) {
      const oldHash = hashQrToken(oldToken);
      db.revokedTokenHashes[oldHash] = {
        studentDbId,
        version: student?.qrTokenVersion || 1,
        revokedAt: now,
        revokedBy: actor.username,
      };
    }

    const nextVersion = (student?.qrTokenVersion || 1) + 1;
    const newHash = hashQrToken(newToken);
    if (student) {
      student.qrTokenHash = newHash;
      student.qrTokenVersion = nextVersion;
      student.qrTokenStatus = 'active';
      student.updatedAt = now;
    }

    appendAudit(
      actor.username,
      actor.role,
      'qr_token_regenerated',
      `Revoked previous QR token and issued v${nextVersion} for student ${student?.studentId || studentDbId}`
    );
    persistDb();
    return res.json({ ok: true, studentDbId, qrTokenVersion: nextVersion });
  });

  // Sync student leave approvals
  router.post('/leaves/sync', requireAuth, (req: AuthedRequest, res: Response) => {
    const { leaves } = req.body ?? {};
    if (!Array.isArray(leaves)) {
      return res.status(400).json({ error: 'leaves array required' });
    }
    for (const l of leaves) {
      if (!l || typeof l.id !== 'string' || typeof l.studentDbId !== 'string') continue;
      db.leaves[l.id] = {
        id: l.id,
        studentDbId: l.studentDbId,
        studentId: String(l.studentId || ''),
        studentName: String(l.studentName || ''),
        className: String(l.className || ''),
        sectionName: String(l.sectionName || ''),
        leaveType: String(l.leaveType || 'Personal'),
        startDate: String(l.startDate || ''),
        endDate: String(l.endDate || ''),
        reason: String(l.reason || ''),
        status: l.status === 'Approved' ? 'Approved' : l.status === 'Rejected' ? 'Rejected' : 'Pending',
        approvedBy: typeof l.approvedBy === 'string' ? l.approvedBy : undefined,
        updatedAt: new Date().toISOString(),
      };
    }
    persistDb();
    return res.json({ ok: true, count: Object.keys(db.leaves).length });
  });

  // Query live session logs & stats
  router.get('/session-state', requireAuth, (req: AuthedRequest, res: Response) => {
    const date = String(req.query.date || '').trim();
    const academicYear = String(req.query.academicYear || '').trim();
    const className = String(req.query.className || '').trim();
    const sectionName = String(req.query.sectionName || '').trim();
    const sessionType = String(req.query.sessionType || 'Morning Assembly').trim();
    const periodIndex = req.query.periodIndex ? Number(req.query.periodIndex) : undefined;

    if (!date || !className || !sectionName) {
      return res.status(400).json({ error: 'date, className, and sectionName are required' });
    }
    const sessionKey = makeSessionKey({
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
    });
    const logs = Object.values(db.logs)
      .filter(l => l.sessionKey === sessionKey)
      .sort((a, b) => b.scannedAtIso.localeCompare(a.scannedAtIso));
    const session = db.sessions[sessionKey] || null;
    return res.json({ ok: true, sessionKey, session, logs, settings: db.settings });
  });

  // Query all/filtered attendance logs & sessions across classes for Dashboard & Attendance Management
  router.get('/logs', requireAuth, (req: AuthedRequest, res: Response) => {
    const date = String(req.query.date || '').trim();
    const limitRaw = Number(req.query.limit || 600);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 2000) : 600;

    const logs = Object.values(db.logs)
      .filter(l => (!date || l.date === date))
      .sort((a, b) => b.scannedAtIso.localeCompare(a.scannedAtIso))
      .slice(0, limit);

    const sessions = Object.values(db.sessions).filter(s => (!date || s.date === date));
    return res.json({ ok: true, logs, sessions });
  });

  // Core atomic QR Scan verification & recording endpoint
  function processSingleScan(params: {
    rawPayload: string;
    date: string;
    academicYear: string;
    className: string;
    sectionName: string;
    sessionType: string;
    periodIndex?: number;
    deviceInfo: string;
    actor: VerifiedActor;
    overrideScannedAtIso?: string;
  }) {
    const {
      rawPayload,
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
      deviceInfo,
      actor,
      overrideScannedAtIso,
    } = params;

    const extractedToken = extractToken(rawPayload);
    if (!extractedToken) {
      appendAudit(actor.username, actor.role, 'invalid_qr_scan', 'Rejected malformed or non-cryptographic QR payload', deviceInfo);
      persistDb();
      return {
        httpStatus: 400,
        body: {
          ok: false,
          code: 'INVALID_QR',
          message: 'INVALID QR CODE — Student verification failed.',
          detail: 'QR payload format is invalid or unrecognized.',
        },
      };
    }

    const tokenHash = hashQrToken(extractedToken);
    if (db.revokedTokenHashes[tokenHash]) {
      appendAudit(actor.username, actor.role, 'revoked_qr_scan', 'Rejected scan using a revoked student QR token', deviceInfo);
      persistDb();
      return {
        httpStatus: 403,
        body: {
          ok: false,
          code: 'INVALID_QR',
          message: 'INVALID QR CODE — Student verification failed.',
          detail: 'This QR code has been revoked and replaced. Please print the new QR pass.',
        },
      };
    }

    const student = Object.values(db.students).find(
      s => Boolean(s.qrTokenHash) && s.qrTokenHash === tokenHash && s.qrTokenStatus === 'active'
    );

    if (!student) {
      appendAudit(actor.username, actor.role, 'unknown_qr_scan', 'Rejected unrecognized QR token hash', deviceInfo);
      persistDb();
      return {
        httpStatus: 404,
        body: {
          ok: false,
          code: 'INVALID_QR',
          message: 'INVALID QR CODE — Student verification failed.',
          detail: 'No active student matches this QR token.',
        },
      };
    }

    if (student.status !== 'Active') {
      return {
        httpStatus: 403,
        body: {
          ok: false,
          code: 'INVALID_QR',
          message: 'INVALID QR CODE — Student verification failed.',
          detail: `Student enrollment status is "${student.status}".`,
          student,
        },
      };
    }

    // Validate Academic Year, Class, and Section match
    if (academicYear && student.academicYear && student.academicYear !== academicYear) {
      return {
        httpStatus: 409,
        body: {
          ok: false,
          code: 'WRONG_ACADEMIC_YEAR',
          message: 'INVALID QR CODE — Student verification failed.',
          detail: `Academic year mismatch: student is in ${student.academicYear}, scanner set to ${academicYear}.`,
          student,
        },
      };
    }

    if (student.className !== className) {
      return {
        httpStatus: 409,
        body: {
          ok: false,
          code: 'WRONG_CLASS',
          message: 'INVALID QR CODE — Student verification failed.',
          detail: `Wrong Class: student belongs to ${student.className} (${student.sectionName}), scanner selected ${className}.`,
          student,
        },
      };
    }

    if (student.sectionName !== sectionName) {
      return {
        httpStatus: 409,
        body: {
          ok: false,
          code: 'WRONG_SECTION',
          message: 'INVALID QR CODE — Student verification failed.',
          detail: `Wrong Section: student belongs to ${student.className} (${student.sectionName}), scanner selected Section ${sectionName}.`,
          student,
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
            message: 'ALREADY PRESENT — Attendance has already been recorded.',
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
          message: 'ALREADY PRESENT — Attendance has already been recorded.',
          detail: `Recorded earlier at ${existingLog.scanTime} as ${existingLog.status}.`,
          student,
          record: existingLog,
        },
      };
    }

    const approvedLeave = findApprovedLeave(student.studentDbId, date);
    if (approvedLeave) {
      const leaveRecord: ServerQrLog = {
        id: `qrl-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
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
        status: 'Leave',
        scanTime: dhakaNow.timeWithSeconds,
        scannedAtIso: scanMoment.toISOString(),
        tokenVersion: student.qrTokenVersion,
        operatorUsername: actor.username,
        operatorRole: actor.role,
        deviceInfo,
        syncStatus: 'synced',
        correctionReason: `Approved leave: ${approvedLeave.reason}`,
      };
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
      db.logs[recordCompoundKey] = leaveRecord;
      appendAudit(
        actor.username,
        actor.role,
        'qr_scan_approved_leave',
        `Student ${student.studentId} (${student.nameEn}) has Approved Leave on ${date}; recorded as Leave`,
        deviceInfo
      );
      persistDb();
      return {
        httpStatus: 200,
        body: {
          ok: true,
          code: 'APPROVED_LEAVE',
          message: 'APPROVED LEAVE — Student is on approved leave for today.',
          detail: `Leave dates: ${approvedLeave.startDate} to ${approvedLeave.endDate}`,
          student,
          record: leaveRecord,
        },
      };
    }

    // Auto determine Present vs Late from lateCutoffTime (Bangladesh time)
    const computedStatus: ServerAttendanceStatus =
      dhakaNow.time24 > db.settings.lateCutoffTime ? 'Late' : 'Present';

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
      id: `qrl-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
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
      tokenVersion: student.qrTokenVersion,
      operatorUsername: actor.username,
      operatorRole: actor.role,
      deviceInfo,
      syncStatus: 'synced',
    };

    db.logs[recordCompoundKey] = newRecord;
    appendAudit(
      actor.username,
      actor.role,
      'qr_attendance_recorded',
      `QR Scan marked ${student.nameEn} (${student.studentId}, ${className}-${sectionName}) as ${computedStatus}`,
      deviceInfo
    );
    persistDb();

    return {
      httpStatus: 200,
      body: {
        ok: true,
        duplicate: false,
        code: 'RECORDED',
        message: 'ATTENDANCE SUCCESSFULLY RECORDED!',
        detail:
          computedStatus === 'Late'
            ? `Recorded as Late after ${db.settings.lateCutoffTime} BD Time.`
            : `Recorded Present at ${dhakaNow.timeWithSeconds} BD Time.`,
        student,
        record: newRecord,
      },
    };
  }

  router.post('/scan', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.scannerAllowedRoles.includes(actor.role)) {
      return res.status(403).json({
        error: `Access Denied (403): Role "${actor.role}" is not permitted to submit QR attendance scans.`,
      });
    }
    const {
      rawPayload,
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
      deviceInfo,
    } = req.body ?? {};

    if (typeof rawPayload !== 'string' || !date || !className || !sectionName) {
      return res.status(400).json({ error: 'rawPayload, date, className, and sectionName are required.' });
    }

    const sessionKey = makeSessionKey({
      date: String(date),
      academicYear: String(academicYear || ''),
      className: String(className),
      sectionName: String(sectionName),
      sessionType: String(sessionType || 'Morning Assembly'),
      periodIndex: periodIndex ? Number(periodIndex) : undefined,
    });

    const result = await withSessionLock(sessionKey, () =>
      processSingleScan({
        rawPayload,
        date: String(date),
        academicYear: String(academicYear || ''),
        className: String(className),
        sectionName: String(sectionName),
        sessionType: String(sessionType || 'Morning Assembly'),
        periodIndex: periodIndex ? Number(periodIndex) : undefined,
        deviceInfo: String(deviceInfo || req.headers['user-agent'] || 'Web Scanner').slice(0, 140),
        actor,
      })
    );

    return res.status(result.httpStatus).json(result.body);
  });

  // Batch sync offline queue idempotently
  router.post('/sync-queue', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.scannerAllowedRoles.includes(actor.role)) {
      return res.status(403).json({ error: 'Role not authorized for scanner sync.' });
    }
    const { items } = req.body ?? {};
    if (!Array.isArray(items)) {
      return res.status(400).json({ error: 'items array required.' });
    }

    const results: Array<{ queueId: string; status: 'synced' | 'duplicate' | 'rejected'; code: string; message: string; record?: ServerQrLog }> = [];
    for (const item of items) {
      if (!item || typeof item.id !== 'string' || typeof item.rawPayload !== 'string') continue;
      const sessionKey = makeSessionKey({
        date: String(item.date),
        academicYear: String(item.academicYear || ''),
        className: String(item.className),
        sectionName: String(item.sectionName),
        sessionType: String(item.sessionType || 'Morning Assembly'),
        periodIndex: item.periodIndex ? Number(item.periodIndex) : undefined,
      });

      const out = await withSessionLock(sessionKey, () =>
        processSingleScan({
          rawPayload: item.rawPayload,
          date: String(item.date),
          academicYear: String(item.academicYear || ''),
          className: String(item.className),
          sectionName: String(item.sectionName),
          sessionType: String(item.sessionType || 'Morning Assembly'),
          periodIndex: item.periodIndex ? Number(item.periodIndex) : undefined,
          deviceInfo: String(item.deviceId || 'Offline Queue'),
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

  // Close session: mark remaining unscanned students Absent (respecting Approved Leaves!)
  router.post('/session/close', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.scannerAllowedRoles.includes(actor.role)) {
      return res.status(403).json({ error: 'Permission denied to close attendance session.' });
    }
    const { date, academicYear, className, sectionName, sessionType, periodIndex } = req.body ?? {};
    if (!date || !className || !sectionName) {
      return res.status(400).json({ error: 'date, className, and sectionName are required.' });
    }
    const sessionKey = makeSessionKey({
      date: String(date),
      academicYear: String(academicYear || ''),
      className: String(className),
      sectionName: String(sectionName),
      sessionType: String(sessionType || 'Morning Assembly'),
      periodIndex: periodIndex ? Number(periodIndex) : undefined,
    });

    const outcome = await withSessionLock(sessionKey, () => {
      const nowIso = new Date().toISOString();
      const dhaka = getDhakaParts(new Date());
      const eligibleStudents = Object.values(db.students).filter(
        s =>
          s.status === 'Active' &&
          s.className === String(className) &&
          s.sectionName === String(sectionName) &&
          (!academicYear || !s.academicYear || s.academicYear === String(academicYear))
      );

      let markedAbsent = 0;
      let markedLeave = 0;
      const createdRecords: ServerQrLog[] = [];

      for (const stu of eligibleStudents) {
        const compoundKey = `${sessionKey}::${stu.studentDbId}`;
        if (db.logs[compoundKey]) continue;

        const approvedLeave = findApprovedLeave(stu.studentDbId, String(date));
        const finalStatus: ServerAttendanceStatus = approvedLeave ? 'Leave' : 'Absent';
        if (approvedLeave) markedLeave++;
        else markedAbsent++;

        const rec: ServerQrLog = {
          id: `qrl-cls-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
          sessionKey,
          date: String(date),
          academicYear: String(academicYear || ''),
          className: String(className),
          sectionName: String(sectionName),
          sessionType: String(sessionType || 'Morning Assembly'),
          periodIndex: periodIndex ? Number(periodIndex) : undefined,
          studentDbId: stu.studentDbId,
          studentId: stu.studentId,
          rollNumber: stu.rollNumber,
          studentNameEn: stu.nameEn,
          studentNameBn: stu.nameBn,
          photoDataUrl: stu.photoDataUrl,
          status: finalStatus,
          scanTime: dhaka.timeWithSeconds,
          scannedAtIso: nowIso,
          tokenVersion: stu.qrTokenVersion,
          operatorUsername: actor.username,
          operatorRole: actor.role,
          deviceInfo: 'Session Close Finalizer',
          syncStatus: 'synced',
          correctionReason: approvedLeave
            ? `Approved leave respected on close (${approvedLeave.startDate}..${approvedLeave.endDate})`
            : 'Session closed without QR scan',
        };
        db.logs[compoundKey] = rec;
        createdRecords.push(rec);
      }

      db.sessions[sessionKey] = {
        id: sessionKey,
        sessionKey,
        date: String(date),
        academicYear: String(academicYear || ''),
        className: String(className),
        sectionName: String(sectionName),
        sessionType: String(sessionType || 'Morning Assembly'),
        periodIndex: periodIndex ? Number(periodIndex) : undefined,
        status: 'closed',
        openedBy: db.sessions[sessionKey]?.openedBy || actor.username,
        openedAt: db.sessions[sessionKey]?.openedAt || nowIso,
        closedBy: actor.username,
        closedAt: nowIso,
      };

      appendAudit(
        actor.username,
        actor.role,
        'session_closed',
        `Closed ${className}-${sectionName} on ${date} (${sessionType}): ${markedAbsent} Absent, ${markedLeave} Leave`
      );
      persistDb();
      return { session: db.sessions[sessionKey], markedAbsent, markedLeave, createdRecords };
    });

    return res.json({ ok: true, ...outcome });
  });

  // Authorized Manual Correction with mandatory audit trail
  router.patch('/record/:recordId', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.actor!;
    if (!db.settings.correctionAllowedRoles.includes(actor.role)) {
      return res.status(403).json({ error: 'Permission denied to correct attendance records.' });
    }
    const { recordId } = req.params;
    const { status, reason } = req.body ?? {};
    if (!['Present', 'Absent', 'Late', 'Leave'].includes(String(status))) {
      return res.status(400).json({ error: 'Invalid attendance status.' });
    }
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      return res.status(400).json({ error: 'A correction reason is required for audit trail.' });
    }

    const foundEntry = Object.entries(db.logs).find(([, val]) => val.id === recordId);
    if (!foundEntry) {
      return res.status(404).json({ error: 'Attendance record not found.' });
    }
    const [compoundKey, record] = foundEntry;
    const prevStatus = record.status;
    const updated: ServerQrLog = {
      ...record,
      status: status as ServerAttendanceStatus,
      correctionReason: cleanReason.slice(0, 300),
      correctedBy: actor.username,
      correctedAt: new Date().toISOString(),
    };
    db.logs[compoundKey] = updated;
    appendAudit(
      actor.username,
      actor.role,
      'attendance_corrected',
      `Corrected ${record.studentNameEn} (${record.studentId}) from ${prevStatus} → ${status} | Reason: ${cleanReason}`
    );
    persistDb();
    return res.json({ ok: true, record: updated });
  });

  // Recent security & QR audit log
  router.get('/audit-logs', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.actor?.role !== 'admin') {
      return res.status(403).json({ error: 'Only Administrator can view server QR security logs.' });
    }
    return res.json({ ok: true, logs: db.auditLogs.slice(0, 150) });
  });

  return {
    qrRouter: router,
    context: {
      db,
      persistDb,
      appendAudit,
      withSessionLock,
      requireAuth,
      findApprovedLeave,
      getDhakaParts,
      makeSessionKey,
    },
  };
}

export function createQrAttendanceRouter(options: CreateQrRouterOptions = {}): Router {
  return createAttendanceContextAndQrRouter(options).qrRouter;
}
