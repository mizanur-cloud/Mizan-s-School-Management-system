import { DEFAULT_QR_ATTENDANCE_SETTINGS, erpDb } from '../../db/erpDatabase';
import { getFreshIdToken } from '../../services/rbacService';
import { recordErpAudit } from '../security';
import {
  AttendanceStatus,
  ErpUserRole,
  QrAttendanceLogRecord,
  QrAttendanceSessionRecord,
  QrAttendanceSessionType,
  QrAttendanceSettings,
  QrOfflineQueueItem,
  StudentLeaveRecord,
  StudentRecord,
} from '../types';
import {
  buildSessionKey,
  extractOpaqueQrToken,
  generateSecureQrToken,
  getBangladeshDateTime,
} from '../../utils/qrTokenGenerator';

const OPERATOR_TOKEN_KEY = 'idsc_qr_operator_token_v1';
const OPERATOR_USER_KEY = 'idsc_qr_operator_user_v1';
const DEVICE_ID_KEY = 'idsc_qr_device_id_v1';

export interface OperatorSessionInfo {
  username: string;
  fullName: string;
  role: ErpUserRole;
}

export interface QrScanOutcome {
  ok: boolean;
  duplicate?: boolean;
  offlineQueued?: boolean;
  code:
    | 'RECORDED'
    | 'ALREADY_PRESENT'
    | 'APPROVED_LEAVE'
    | 'INVALID_QR'
    | 'WRONG_CLASS'
    | 'WRONG_SECTION'
    | 'WRONG_ACADEMIC_YEAR'
    | 'SESSION_CLOSED'
    | 'OUTSIDE_TIME_WINDOW'
    | 'UNAUTHORIZED'
    | 'ERROR';
  message: string;
  detail?: string;
  student?: {
    studentDbId: string;
    studentId: string;
    rollNumber: string;
    nameEn: string;
    nameBn: string;
    className: string;
    sectionName: string;
    photoDataUrl?: string;
  };
  record?: QrAttendanceLogRecord;
}

export function getDeviceId(): string {
  try {
    let existing = localStorage.getItem(DEVICE_ID_KEY);
    if (!existing) {
      existing = `dev-${generateSecureQrToken().slice(0, 12)}`;
      localStorage.setItem(DEVICE_ID_KEY, existing);
    }
    return existing;
  } catch {
    return 'web-scanner-device';
  }
}

export function getStoredOperatorSession(): { token: string; operator: OperatorSessionInfo } | null {
  try {
    const token = sessionStorage.getItem(OPERATOR_TOKEN_KEY);
    const rawUser = sessionStorage.getItem(OPERATOR_USER_KEY);
    if (!token || !rawUser) return null;
    const operator = JSON.parse(rawUser) as OperatorSessionInfo;
    if (!operator?.username || !operator?.role) return null;
    return { token, operator };
  } catch {
    return null;
  }
}

export function saveStoredOperatorSession(token: string, operator: OperatorSessionInfo): void {
  try {
    sessionStorage.setItem(OPERATOR_TOKEN_KEY, token);
    sessionStorage.setItem(OPERATOR_USER_KEY, JSON.stringify(operator));
  } catch {
    // ignore storage limits
  }
}

export function clearStoredOperatorSession(): void {
  try {
    sessionStorage.removeItem(OPERATOR_TOKEN_KEY);
    sessionStorage.removeItem(OPERATOR_USER_KEY);
  } catch {
    // ignore
  }
}

export async function resolveAuthBearerToken(): Promise<string | null> {
  const fbToken = await getFreshIdToken();
  if (fbToken) return fbToken;
  const op = getStoredOperatorSession();
  return op?.token || null;
}

export async function checkServerHealth(): Promise<{
  online: boolean;
  serverDateDhaka?: string;
  serverTimeDhaka?: string;
  hasOperators?: boolean;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { online: false };
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2800);
  try {
    const resp = await fetch('/api/qr-attendance/health', {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!resp.ok) return { online: false };
    const json = (await resp.json()) as {
      ok?: boolean;
      serverDateDhaka?: string;
      serverTimeDhaka?: string;
      hasOperators?: boolean;
    };
    return {
      online: Boolean(json.ok),
      serverDateDhaka: json.serverDateDhaka,
      serverTimeDhaka: json.serverTimeDhaka,
      hasOperators: json.hasOperators,
    };
  } catch {
    return { online: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function bootstrapServerOperator(params: {
  username: string;
  fullName: string;
  password: string;
}): Promise<{ ok: boolean; error?: string; operator?: OperatorSessionInfo }> {
  try {
    const resp = await fetch('/api/qr-attendance/operators/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const json = (await resp.json()) as { ok?: boolean; token?: string; operator?: OperatorSessionInfo; error?: string };
    if (!resp.ok || !json.ok || !json.token || !json.operator) {
      return { ok: false, error: json.error || 'Failed to initialize operator account.' };
    }
    saveStoredOperatorSession(json.token, json.operator);
    return { ok: true, operator: json.operator };
  } catch {
    return { ok: false, error: 'Server unreachable.' };
  }
}

export async function loginServerOperator(params: {
  username: string;
  password: string;
}): Promise<{ ok: boolean; error?: string; operator?: OperatorSessionInfo }> {
  try {
    const resp = await fetch('/api/qr-attendance/operator-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const json = (await resp.json()) as { ok?: boolean; token?: string; operator?: OperatorSessionInfo; error?: string };
    if (!resp.ok || !json.ok || !json.token || !json.operator) {
      return { ok: false, error: json.error || 'Invalid credentials.' };
    }
    saveStoredOperatorSession(json.token, json.operator);
    return { ok: true, operator: json.operator };
  } catch {
    return { ok: false, error: 'Server unreachable.' };
  }
}

export async function syncStudentsToServer(students: StudentRecord[]): Promise<void> {
  const token = await resolveAuthBearerToken();
  if (!token) return;
  try {
    const resp = await fetch('/api/qr-attendance/students/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        students: students.map(s => ({
          id: s.id,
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
          qrToken: s.qrToken,
          qrTokenVersion: s.qrTokenVersion || 1,
          qrTokenStatus: s.qrTokenStatus || 'active',
        })),
      }),
    });
    if (resp.ok) {
      const json = (await resp.json()) as { rejectedRevokedStudentIds?: string[] };
      if (Array.isArray(json.rejectedRevokedStudentIds) && json.rejectedRevokedStudentIds.length > 0) {
        const now = new Date().toISOString();
        for (const sid of json.rejectedRevokedStudentIds) {
          await erpDb.students.update(sid, { qrTokenStatus: 'revoked', qrTokenRevokedAt: now });
        }
      }
    }
  } catch {
    // Offline or unreachable — harmless
  }
}

export async function deleteStudentsOnServer(studentDbIds: string[]): Promise<void> {
  if (studentDbIds.length === 0) return;
  const token = await resolveAuthBearerToken();
  if (!token) return;
  try {
    await fetch('/api/qr-attendance/students/delete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ studentDbIds }),
    });
  } catch {
    // Offline or unreachable — harmless
  }
}

export async function syncLeavesToServer(leaves: StudentLeaveRecord[]): Promise<void> {
  const token = await resolveAuthBearerToken();
  if (!token) return;
  try {
    await fetch('/api/qr-attendance/leaves/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ leaves }),
    });
  } catch {
    // Ignore offline
  }
}

export async function syncOperatorsToServer(): Promise<void> {
  const token = await resolveAuthBearerToken();
  if (!token) return;
  const users = await erpDb.erpUsers.toArray();
  if (users.length === 0) return;
  try {
    await fetch('/api/qr-attendance/operators/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ operators: users }),
    });
  } catch {
    // Ignore
  }
}

export async function fetchAndSyncQrSettings(): Promise<QrAttendanceSettings> {
  const local = (await erpDb.qrAttendanceSettings.get('primary')) || { ...DEFAULT_QR_ATTENDANCE_SETTINGS };
  const token = await resolveAuthBearerToken();
  if (!token) return local;
  try {
    const resp = await fetch('/api/qr-attendance/settings', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (resp.ok) {
      const json = (await resp.json()) as { settings?: QrAttendanceSettings };
      if (json.settings) {
        await erpDb.qrAttendanceSettings.put(json.settings);
        return json.settings;
      }
    }
  } catch {
    // fallback to local
  }
  return local;
}

export async function saveQrAttendanceSettings(
  next: QrAttendanceSettings,
  actor: { username: string; role: ErpUserRole }
): Promise<{ ok: boolean; error?: string; settings: QrAttendanceSettings }> {
  const updated: QrAttendanceSettings = {
    ...next,
    id: 'primary',
    updatedAt: new Date().toISOString(),
    updatedBy: actor.username,
  };

  const token = await resolveAuthBearerToken();
  if (token) {
    try {
      const resp = await fetch('/api/qr-attendance/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(updated),
      });
      const json = (await resp.json()) as { ok?: boolean; settings?: QrAttendanceSettings; error?: string };
      if (!resp.ok) {
        return { ok: false, error: json.error || 'Permission denied', settings: updated };
      }
      if (json.settings) {
        await erpDb.qrAttendanceSettings.put(json.settings);
        await recordErpAudit({
          actorUsername: actor.username,
          actorRole: actor.role,
          action: 'update',
          module: 'QrAttendanceSettings',
          summary: `Updated QR attendance timings & role permissions (cutoff ${json.settings.lateCutoffTime})`,
        });
        return { ok: true, settings: json.settings };
      }
    } catch {
      // Offline save below
    }
  }

  await erpDb.qrAttendanceSettings.put(updated);
  await recordErpAudit({
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'update',
    module: 'QrAttendanceSettings',
    summary: `Saved QR attendance settings locally (cutoff ${updated.lateCutoffTime})`,
  });
  return { ok: true, settings: updated };
}

/**
 * Keeps legacy `erpDb.studentAttendance` in sync so existing daily registers,
 * dashboards, reports, and scholarship eligibility automatically reflect QR & OCR scans.
 */
export async function syncClassSectionDailyRegister(params: {
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  actorUsername: string;
}): Promise<void> {
  const { date, academicYear, className, sectionName, actorUsername } = params;
  const [logs, allStudents] = await Promise.all([
    erpDb.qrAttendanceLogs
      .where('date')
      .equals(date)
      .filter(l => l.className === className && l.sectionName === sectionName)
      .toArray(),
    erpDb.students.toArray(),
  ]);

  if (logs.length === 0) return;

  const studentByDbId = new Map<string, StudentRecord>();
  const studentByStudentId = new Map<string, StudentRecord>();
  for (const s of allStudents) {
    studentByDbId.set(s.id, s);
    const sidKey = s.studentId.trim().toLowerCase();
    if (sidKey) studentByStudentId.set(sidKey, s);
  }

  const docId = `${date}__${className}__${sectionName}`;
  const existing = await erpDb.studentAttendance.get(docId);
  const nextRecords: Record<string, AttendanceStatus> = { ...(existing?.records || {}) };

  // Earlier daily status updated cleanly with newest QR/OCR logs
  const sorted = [...logs].sort((a, b) => a.scannedAtIso.localeCompare(b.scannedAtIso));
  for (const log of sorted) {
    const matched =
      studentByDbId.get(log.studentDbId) ||
      (log.studentId ? studentByStudentId.get(log.studentId.trim().toLowerCase()) : undefined);
    const targetId = matched?.id || log.studentDbId;
    nextRecords[targetId] = log.status;
  }

  await erpDb.studentAttendance.put({
    id: docId,
    date,
    className,
    sectionName,
    academicYear: academicYear || existing?.academicYear || sorted[0]?.academicYear || '',
    records: nextRecords,
    markedBy: actorUsername,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Reconciles all `erpDb.qrAttendanceLogs` into `erpDb.studentAttendance` documents
 * so Attendance Management and Dashboard always stay in sync across all classes/dates.
 */
export async function syncAllLogsToDailyRegisters(targetDate?: string): Promise<number> {
  const [logs, allStudents] = await Promise.all([
    targetDate
      ? erpDb.qrAttendanceLogs.where('date').equals(targetDate).toArray()
      : erpDb.qrAttendanceLogs.toArray(),
    erpDb.students.toArray(),
  ]);

  if (logs.length === 0) return 0;

  const studentByDbId = new Map<string, StudentRecord>();
  const studentByStudentId = new Map<string, StudentRecord>();
  for (const s of allStudents) {
    studentByDbId.set(s.id, s);
    const sidKey = s.studentId.trim().toLowerCase();
    if (sidKey) studentByStudentId.set(sidKey, s);
  }

  const grouped = new Map<string, QrAttendanceLogRecord[]>();
  for (const log of logs) {
    if (!log.date || !log.className || !log.sectionName) continue;
    const key = `${log.date}__${log.className}__${log.sectionName}`;
    const bucket = grouped.get(key) || [];
    bucket.push(log);
    grouped.set(key, bucket);
  }

  let updatedDocs = 0;
  for (const [docId, groupLogs] of grouped.entries()) {
    const sorted = [...groupLogs].sort((a, b) => a.scannedAtIso.localeCompare(b.scannedAtIso));
    const sample = sorted[sorted.length - 1];
    const existing = await erpDb.studentAttendance.get(docId);
    const nextRecords: Record<string, AttendanceStatus> = { ...(existing?.records || {}) };
    const existingUpdatedAt = existing?.updatedAt || '';
    let changed = !existing;

    for (const log of sorted) {
      const matched =
        studentByDbId.get(log.studentDbId) ||
        (log.studentId ? studentByStudentId.get(log.studentId.trim().toLowerCase()) : undefined);
      const targetId = matched?.id || log.studentDbId;
      const logIsNewerThanRegister = !existingUpdatedAt || log.scannedAtIso > existingUpdatedAt;
      if (!nextRecords[targetId] || (logIsNewerThanRegister && nextRecords[targetId] !== log.status)) {
        nextRecords[targetId] = log.status;
        changed = true;
      }
    }

    if (changed) {
      await erpDb.studentAttendance.put({
        id: docId,
        date: sample.date,
        className: sample.className,
        sectionName: sample.sectionName,
        academicYear: sample.academicYear || existing?.academicYear || '',
        records: nextRecords,
        markedBy: sample.operatorUsername || existing?.markedBy || 'Scanner',
        updatedAt: new Date().toISOString(),
      });
      updatedDocs++;
    }
  }

  return updatedDocs;
}

interface ServerSyncedStudentItem {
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
  qrTokenVersion?: number;
  qrTokenStatus?: 'active' | 'revoked';
  updatedAt?: string;
}

/**
 * Pulls server-side students, QR/OCR attendance logs, and sessions into IndexedDB
 * and reconciles daily registers so scans & student rosters match across all devices.
 */
export async function syncServerAttendanceToLocal(date?: string): Promise<boolean> {
  const token = await resolveAuthBearerToken();
  let pulled = false;

  if (token && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const qs = new URLSearchParams();
      if (date) qs.set('date', date);
      qs.set('limit', '800');

      const [logsResp, studentsResp] = await Promise.all([
        fetch(`/api/qr-attendance/logs?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        fetch('/api/qr-attendance/students', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
      ]);

      if (studentsResp.ok) {
        const sJson = (await studentsResp.json()) as { students?: ServerSyncedStudentItem[] };
        if (Array.isArray(sJson.students) && sJson.students.length > 0) {
          const existingLocal = await erpDb.students.toArray();
          const localById = new Map<string, StudentRecord>();
          const localBySid = new Map<string, StudentRecord>();
          for (const st of existingLocal) {
            localById.set(st.id, st);
            const normSid = st.studentId.trim().toLowerCase();
            if (normSid) localBySid.set(normSid, st);
          }

          const toPut: StudentRecord[] = [];
          const nowIso = new Date().toISOString();

          for (const srv of sJson.students) {
            if (!srv || !srv.studentDbId) continue;
            const normSid = (srv.studentId || '').trim().toLowerCase();
            const existing = localById.get(srv.studentDbId) || (normSid ? localBySid.get(normSid) : undefined);

            if (!existing) {
              toPut.push({
                id: srv.studentDbId,
                studentId: srv.studentId || srv.studentDbId,
                admissionNo: srv.admissionNo || '',
                rollNumber: srv.rollNumber || '',
                nameBn: srv.nameBn || srv.nameEn || '',
                nameEn: srv.nameEn || srv.nameBn || '',
                photoDataUrl: srv.photoDataUrl,
                className: srv.className || 'Class 6',
                sectionName: srv.sectionName || 'Section A',
                academicYear: srv.academicYear || '2026-2027',
                admissionDate: nowIso.slice(0, 10),
                dob: '',
                gender: 'Male',
                fatherName: '',
                motherName: '',
                guardianName: '',
                guardianPhone: '',
                guardianRelation: '',
                presentAddress: '',
                permanentAddress: '',
                status:
                  srv.status === 'Transferred' ||
                  srv.status === 'Graduated' ||
                  srv.status === 'Inactive'
                    ? srv.status
                    : srv.status === 'Passed Out'
                    ? 'Graduated'
                    : 'Active',
                qrToken: generateSecureQrToken(),
                qrTokenVersion: srv.qrTokenVersion || 1,
                qrTokenStatus: srv.qrTokenStatus === 'revoked' ? 'revoked' : 'active',
                qrTokenGeneratedAt: nowIso,
                createdAt: nowIso,
                updatedAt: srv.updatedAt || nowIso,
              });
            } else {
              const needsPatch =
                (!existing.photoDataUrl && Boolean(srv.photoDataUrl)) ||
                (!existing.nameEn && Boolean(srv.nameEn)) ||
                (!existing.nameBn && Boolean(srv.nameBn)) ||
                (!existing.rollNumber && Boolean(srv.rollNumber)) ||
                (!existing.className && Boolean(srv.className)) ||
                (!existing.sectionName && Boolean(srv.sectionName));

              if (needsPatch) {
                toPut.push({
                  ...existing,
                  photoDataUrl: existing.photoDataUrl || srv.photoDataUrl,
                  nameEn: existing.nameEn || srv.nameEn,
                  nameBn: existing.nameBn || srv.nameBn,
                  rollNumber: existing.rollNumber || srv.rollNumber,
                  className: existing.className || srv.className,
                  sectionName: existing.sectionName || srv.sectionName,
                  updatedAt: nowIso,
                });
              }
            }
          }

          if (toPut.length > 0) {
            await erpDb.students.bulkPut(toPut);
            pulled = true;
          }
        }
      }

      if (logsResp.ok) {
        const json = (await logsResp.json()) as {
          logs?: QrAttendanceLogRecord[];
          sessions?: QrAttendanceSessionRecord[];
        };
        if (Array.isArray(json.sessions) && json.sessions.length > 0) {
          await erpDb.qrAttendanceSessions.bulkPut(json.sessions);
        }
        if (Array.isArray(json.logs) && json.logs.length > 0) {
          await erpDb.qrAttendanceLogs.bulkPut(
            json.logs.map(l => ({ ...l, syncStatus: 'synced' }))
          );
          pulled = true;
        }
      }
    } catch {
      // Offline / unreachable — still reconcile local logs below
    }
  }

  const reconciled = await syncAllLogsToDailyRegisters(date);
  return pulled || reconciled > 0;
}

export async function revokeAndRegenerateStudentQr(params: {
  student: StudentRecord;
  actor: { username: string; role: ErpUserRole };
}): Promise<{ ok: boolean; updatedStudent?: StudentRecord; error?: string }> {
  const { student, actor } = params;
  const newToken = generateSecureQrToken();
  const nextVersion = (student.qrTokenVersion || 1) + 1;
  const now = new Date().toISOString();

  const token = await resolveAuthBearerToken();
  if (token) {
    try {
      const resp = await fetch('/api/qr-attendance/tokens/revoke', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ studentDbId: student.id, newToken, oldToken: student.qrToken }),
      });
      if (!resp.ok && resp.status < 500) {
        const errJson = (await resp.json()) as { error?: string };
        return { ok: false, error: errJson.error || 'Permission denied for QR regeneration.' };
      }
    } catch {
      // Offline fallback continues locally
    }
  }

  const updatedStudent: StudentRecord = {
    ...student,
    qrToken: newToken,
    qrTokenVersion: nextVersion,
    qrTokenStatus: 'active',
    qrTokenGeneratedAt: now,
    qrTokenRevokedAt: now,
    updatedAt: now,
    updatedBy: actor.username,
  };

  await erpDb.students.put(updatedStudent);
  await recordErpAudit({
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'update',
    module: 'StudentQR',
    targetId: student.id,
    summary: `Revoked old QR token and regenerated v${nextVersion} for ${student.nameEn} (${student.studentId})`,
  });

  return { ok: true, updatedStudent };
}

export async function fetchLiveSessionState(params: {
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
}): Promise<{
  session: QrAttendanceSessionRecord | null;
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
      const resp = await fetch(`/api/qr-attendance/session-state?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          session?: QrAttendanceSessionRecord | null;
          logs?: QrAttendanceLogRecord[];
        };
        const serverLogs = Array.isArray(json.logs) ? json.logs : [];
        if (json.session) {
          await erpDb.qrAttendanceSessions.put(json.session);
        }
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
        const localSess = (await erpDb.qrAttendanceSessions.get(sessionKey)) || null;
        return { session: json.session || localSess, logs: mergedLocal, fromServer: true };
      }
    } catch {
      // Fall through to local IndexedDB
    }
  }

  const localSess = (await erpDb.qrAttendanceSessions.get(sessionKey)) || null;
  const localLogs = await erpDb.qrAttendanceLogs
    .where('sessionKey')
    .equals(sessionKey)
    .toArray();
  localLogs.sort((a, b) => b.scannedAtIso.localeCompare(a.scannedAtIso));
  return { session: localSess, logs: localLogs, fromServer: false };
}

export async function submitQrScan(params: {
  rawPayload: string;
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  students: StudentRecord[];
  leaves: StudentLeaveRecord[];
  settings: QrAttendanceSettings;
  actor: { username: string; role: ErpUserRole };
}): Promise<QrScanOutcome> {
  const {
    rawPayload,
    date,
    academicYear,
    className,
    sectionName,
    sessionType,
    periodIndex,
    students,
    leaves,
    settings,
    actor,
  } = params;

  const deviceId = getDeviceId();
  const sessionKey = buildSessionKey({
    date,
    academicYear,
    className,
    sectionName,
    sessionType,
    periodIndex,
  });

  if (!settings.scannerAllowedRoles.includes(actor.role)) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: `Access denied for role "${actor.role}".`,
    };
  }

  const token = await resolveAuthBearerToken();
  const canTryServer = Boolean(token) && (typeof navigator === 'undefined' || navigator.onLine !== false);

  if (canTryServer && token) {
    try {
      const resp = await fetch('/api/qr-attendance/scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          rawPayload,
          date,
          academicYear,
          className,
          sectionName,
          sessionType,
          periodIndex,
          deviceInfo: deviceId,
        }),
      });

      if (resp.status === 401 || resp.status === 403) {
        const errJson = (await resp.json()) as { error?: string; code?: string; message?: string; detail?: string; student?: QrScanOutcome['student'] };
        if (errJson.code === 'INVALID_QR') {
          return {
            ok: false,
            code: 'INVALID_QR',
            message: errJson.message || 'INVALID QR CODE — Student verification failed.',
            detail: errJson.detail,
            student: errJson.student,
          };
        }
        return {
          ok: false,
          code: 'UNAUTHORIZED',
          message: errJson.error || 'Authentication or role permission denied.',
        };
      }

      const json = (await resp.json()) as QrScanOutcome;
      if (json.record) {
        await erpDb.qrAttendanceLogs.put({ ...json.record, syncStatus: 'synced' });
        await syncClassSectionDailyRegister({
          date: json.record.date || date,
          academicYear: json.record.academicYear || academicYear,
          className: json.record.className || className,
          sectionName: json.record.sectionName || sectionName,
          actorUsername: json.record.operatorUsername || actor.username,
        });
      }
      return json;
    } catch {
      // Network failure -> fall back to Offline Authenticated Queue below
    }
  }

  // Offline / Network-Down Local Verification & Queue Path
  const extractedToken = extractOpaqueQrToken(rawPayload);
  if (!extractedToken) {
    return {
      ok: false,
      code: 'INVALID_QR',
      message: 'INVALID QR CODE — Student verification failed.',
      detail: 'Unrecognized or legacy insecure QR format.',
    };
  }

  const student = students.find(
    s => s.qrToken === extractedToken && (s.qrTokenStatus || 'active') === 'active'
  );
  if (!student) {
    return {
      ok: false,
      code: 'INVALID_QR',
      message: 'INVALID QR CODE — Student verification failed.',
      detail: 'No active student matches this QR token (may be revoked or invalid).',
    };
  }

  const studentSummary = {
    studentDbId: student.id,
    studentId: student.studentId,
    rollNumber: student.rollNumber,
    nameEn: student.nameEn,
    nameBn: student.nameBn,
    className: student.className,
    sectionName: student.sectionName,
    photoDataUrl: student.photoDataUrl,
  };

  if (student.status !== 'Active') {
    return {
      ok: false,
      code: 'INVALID_QR',
      message: 'INVALID QR CODE — Student verification failed.',
      detail: `Student status is "${student.status}".`,
      student: studentSummary,
    };
  }

  if (academicYear && student.academicYear && student.academicYear !== academicYear) {
    return {
      ok: false,
      code: 'WRONG_ACADEMIC_YEAR',
      message: 'INVALID QR CODE — Student verification failed.',
      detail: `Wrong Academic Year: Student is in ${student.academicYear}, selected ${academicYear}.`,
      student: studentSummary,
    };
  }

  if (student.className !== className) {
    return {
      ok: false,
      code: 'WRONG_CLASS',
      message: 'INVALID QR CODE — Student verification failed.',
      detail: `Wrong Class: Student belongs to ${student.className} (${student.sectionName}), selected ${className}.`,
      student: studentSummary,
    };
  }

  if (student.sectionName !== sectionName) {
    return {
      ok: false,
      code: 'WRONG_SECTION',
      message: 'INVALID QR CODE — Student verification failed.',
      detail: `Wrong Section: Student belongs to Section ${student.sectionName}, selected Section ${sectionName}.`,
      student: studentSummary,
    };
  }

  const localSess = await erpDb.qrAttendanceSessions.get(sessionKey);
  if (localSess?.status === 'closed') {
    return {
      ok: false,
      code: 'SESSION_CLOSED',
      message: 'Attendance session is already closed.',
      student: studentSummary,
    };
  }

  const now = new Date();
  const dhaka = getBangladeshDateTime(now);
  if (settings.enforceTimeWindow && (dhaka.time24 < settings.openingTime || dhaka.time24 > settings.closingTime)) {
    return {
      ok: false,
      code: 'OUTSIDE_TIME_WINDOW',
      message: `Scanning open between ${settings.openingTime} and ${settings.closingTime} (BD Time).`,
      student: studentSummary,
    };
  }

  const existingLocalLog = await erpDb.qrAttendanceLogs
    .where('[sessionKey+studentDbId]')
    .equals([sessionKey, student.id])
    .first();

  if (existingLocalLog) {
    return {
      ok: false,
      duplicate: true,
      offlineQueued: true,
      code: 'ALREADY_PRESENT',
      message: 'ALREADY PRESENT — Attendance has already been recorded.',
      detail: `Recorded locally at ${existingLocalLog.scanTime} (${existingLocalLog.status}).`,
      student: studentSummary,
      record: existingLocalLog,
    };
  }

  const approvedLeave = leaves.find(
    l => l.studentDbId === student.id && l.status === 'Approved' && l.startDate <= date && date <= l.endDate
  );

  const computedStatus: AttendanceStatus = approvedLeave
    ? 'Leave'
    : dhaka.time24 > settings.lateCutoffTime
    ? 'Late'
    : 'Present';

  const localRecord: QrAttendanceLogRecord = {
    id: `qrl-off-${Date.now().toString(36)}-${generateSecureQrToken().slice(0, 6)}`,
    sessionKey,
    date,
    academicYear,
    className,
    sectionName,
    sessionType,
    periodIndex,
    studentDbId: student.id,
    studentId: student.studentId,
    rollNumber: student.rollNumber,
    studentNameEn: student.nameEn,
    studentNameBn: student.nameBn,
    photoDataUrl: student.photoDataUrl,
    status: computedStatus,
    scanTime: dhaka.timeWithSeconds,
    scannedAtIso: now.toISOString(),
    tokenVersion: student.qrTokenVersion || 1,
    operatorUsername: actor.username,
    operatorRole: actor.role,
    deviceInfo: deviceId,
    syncStatus: 'pending',
    correctionReason: approvedLeave ? `Approved leave (${approvedLeave.startDate}..${approvedLeave.endDate})` : undefined,
  };

  if (!localSess) {
    await erpDb.qrAttendanceSessions.put({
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
      openedAt: now.toISOString(),
    });
  }

  await erpDb.qrAttendanceLogs.put(localRecord);
  const queueItem: QrOfflineQueueItem = {
    id: `qroq-${Date.now().toString(36)}-${generateSecureQrToken().slice(0, 6)}`,
    rawPayload,
    sessionKey,
    date,
    academicYear,
    className,
    sectionName,
    sessionType,
    periodIndex,
    scannedAtIso: now.toISOString(),
    scanTimeLocal: dhaka.timeWithSeconds,
    deviceId,
    operatorUsername: actor.username,
    operatorRole: actor.role,
    status: 'pending',
    retryCount: 0,
    createdAt: now.toISOString(),
  };
  await erpDb.qrOfflineQueue.put(queueItem);

  await syncClassSectionDailyRegister({
    date,
    academicYear,
    className,
    sectionName,
    actorUsername: actor.username,
  });

  await recordErpAudit({
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'update',
    module: 'QrAttendanceOffline',
    targetId: localRecord.id,
    summary: `Offline QR scan queued for ${student.nameEn} (${student.studentId}) → ${computedStatus}`,
  });

  return {
    ok: true,
    offlineQueued: true,
    code: approvedLeave ? 'APPROVED_LEAVE' : 'RECORDED',
    message: approvedLeave
      ? 'APPROVED LEAVE — Student is on approved leave for today.'
      : 'ATTENDANCE SUCCESSFULLY RECORDED!',
    detail: 'Offline mode: Saved in local verification queue (Pending server sync).',
    student: studentSummary,
    record: localRecord,
  };
}

export async function flushOfflineQrQueue(): Promise<{
  processed: number;
  synced: number;
  duplicates: number;
  rejected: number;
  error?: string;
}> {
  const pending = await erpDb.qrOfflineQueue.where('status').equals('pending').toArray();
  if (pending.length === 0) {
    return { processed: 0, synced: 0, duplicates: 0, rejected: 0 };
  }
  const token = await resolveAuthBearerToken();
  if (!token) {
    return {
      processed: 0,
      synced: 0,
      duplicates: 0,
      rejected: 0,
      error: 'Authentication required to sync offline queue with server.',
    };
  }

  try {
    const resp = await fetch('/api/qr-attendance/sync-queue', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ items: pending }),
    });
    if (!resp.ok) {
      const errJson = (await resp.json()) as { error?: string };
      return {
        processed: 0,
        synced: 0,
        duplicates: 0,
        rejected: 0,
        error: errJson.error || 'Server rejected offline sync batch.',
      };
    }

    const json = (await resp.json()) as {
      results: Array<{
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

    for (const res of json.results || []) {
      const qItem = pending.find(p => p.id === res.queueId);
      if (!qItem) continue;
      if (res.status === 'synced') {
        synced++;
        await erpDb.qrOfflineQueue.update(qItem.id, { status: 'synced' });
        if (res.record) {
          const existingLocal = await erpDb.qrAttendanceLogs
            .where('[sessionKey+studentDbId]')
            .equals([res.record.sessionKey, res.record.studentDbId])
            .first();
          if (existingLocal && existingLocal.id !== res.record.id) {
            await erpDb.qrAttendanceLogs.delete(existingLocal.id);
          }
          await erpDb.qrAttendanceLogs.put({ ...res.record, syncStatus: 'synced' });
        }
      } else if (res.status === 'duplicate') {
        duplicates++;
        await erpDb.qrOfflineQueue.update(qItem.id, {
          status: 'conflict',
          errorMessage: res.message,
        });
        if (res.record) {
          const existingLocal = await erpDb.qrAttendanceLogs
            .where('[sessionKey+studentDbId]')
            .equals([res.record.sessionKey, res.record.studentDbId])
            .first();
          if (existingLocal && existingLocal.id !== res.record.id) {
            await erpDb.qrAttendanceLogs.delete(existingLocal.id);
          }
          await erpDb.qrAttendanceLogs.put({ ...res.record, syncStatus: 'synced' });
        }
      } else {
        rejected++;
        await erpDb.qrOfflineQueue.update(qItem.id, {
          status: 'failed',
          errorMessage: res.message,
          retryCount: (qItem.retryCount || 0) + 1,
        });
      }
    }

    return { processed: pending.length, synced, duplicates, rejected };
  } catch {
    return {
      processed: 0,
      synced: 0,
      duplicates: 0,
      rejected: 0,
      error: 'Server unreachable during queue sync.',
    };
  }
}

export async function closeQrSessionAndMarkAbsent(params: {
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  students: StudentRecord[];
  leaves: StudentLeaveRecord[];
  actor: { username: string; role: ErpUserRole };
}): Promise<{ ok: boolean; markedAbsent: number; markedLeave: number; error?: string }> {
  const {
    date,
    academicYear,
    className,
    sectionName,
    sessionType,
    periodIndex,
    students,
    leaves,
    actor,
  } = params;
  const sessionKey = buildSessionKey({
    date,
    academicYear,
    className,
    sectionName,
    sessionType,
    periodIndex,
  });

  const token = await resolveAuthBearerToken();
  if (token && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const resp = await fetch('/api/qr-attendance/session/close', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          date,
          academicYear,
          className,
          sectionName,
          sessionType,
          periodIndex,
        }),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          session: QrAttendanceSessionRecord;
          markedAbsent: number;
          markedLeave: number;
          createdRecords: QrAttendanceLogRecord[];
        };
        if (json.session) await erpDb.qrAttendanceSessions.put(json.session);
        if (json.createdRecords?.length) {
          await erpDb.qrAttendanceLogs.bulkPut(json.createdRecords);
        }
        await syncClassSectionDailyRegister({
          date,
          academicYear,
          className,
          sectionName,
          actorUsername: actor.username,
        });
        return {
          ok: true,
          markedAbsent: json.markedAbsent,
          markedLeave: json.markedLeave,
        };
      }
      if (resp.status === 401 || resp.status === 403) {
        const err = (await resp.json()) as { error?: string };
        return { ok: false, markedAbsent: 0, markedLeave: 0, error: err.error || 'Unauthorized' };
      }
    } catch {
      // Fallback to local close below
    }
  }

  // Offline local close fallback
  const nowIso = new Date().toISOString();
  const dhaka = getBangladeshDateTime(new Date());
  const existingLogs = await erpDb.qrAttendanceLogs.where('sessionKey').equals(sessionKey).toArray();
  const scannedIds = new Set(existingLogs.map(l => l.studentDbId));

  const eligible = students.filter(
    s =>
      s.status === 'Active' &&
      s.className === className &&
      s.sectionName === sectionName &&
      (!academicYear || !s.academicYear || s.academicYear === academicYear)
  );

  let markedAbsent = 0;
  let markedLeave = 0;
  const created: QrAttendanceLogRecord[] = [];

  for (const stu of eligible) {
    if (scannedIds.has(stu.id)) continue;
    const approvedLeave = leaves.find(
      l => l.studentDbId === stu.id && l.status === 'Approved' && l.startDate <= date && date <= l.endDate
    );
    const status: AttendanceStatus = approvedLeave ? 'Leave' : 'Absent';
    if (approvedLeave) markedLeave++;
    else markedAbsent++;

    created.push({
      id: `qrl-cls-${Date.now().toString(36)}-${generateSecureQrToken().slice(0, 6)}`,
      sessionKey,
      date,
      academicYear,
      className,
      sectionName,
      sessionType,
      periodIndex,
      studentDbId: stu.id,
      studentId: stu.studentId,
      rollNumber: stu.rollNumber,
      studentNameEn: stu.nameEn,
      studentNameBn: stu.nameBn,
      photoDataUrl: stu.photoDataUrl,
      status,
      scanTime: dhaka.timeWithSeconds,
      scannedAtIso: nowIso,
      tokenVersion: stu.qrTokenVersion || 1,
      operatorUsername: actor.username,
      operatorRole: actor.role,
      deviceInfo: getDeviceId(),
      syncStatus: 'pending',
      correctionReason: approvedLeave ? `Approved leave respected` : 'Session closed without scan',
    });
  }

  if (created.length > 0) {
    await erpDb.qrAttendanceLogs.bulkPut(created);
  }
  await erpDb.qrAttendanceSessions.put({
    id: sessionKey,
    sessionKey,
    date,
    academicYear,
    className,
    sectionName,
    sessionType,
    periodIndex,
    status: 'closed',
    openedBy: actor.username,
    openedAt: nowIso,
    closedBy: actor.username,
    closedAt: nowIso,
  });

  await syncClassSectionDailyRegister({
    date,
    academicYear,
    className,
    sectionName,
    actorUsername: actor.username,
  });

  return { ok: true, markedAbsent, markedLeave };
}

export async function correctQrAttendanceRecord(params: {
  existingRecord?: QrAttendanceLogRecord;
  student: StudentRecord;
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  nextStatus: AttendanceStatus;
  reason: string;
  actor: { username: string; role: ErpUserRole };
}): Promise<{ ok: boolean; error?: string; record?: QrAttendanceLogRecord }> {
  const {
    existingRecord,
    student,
    date,
    academicYear,
    className,
    sectionName,
    sessionType,
    periodIndex,
    nextStatus,
    reason,
    actor,
  } = params;

  const cleanReason = reason.trim();
  if (!cleanReason) {
    return { ok: false, error: 'Correction reason is required.' };
  }

  const sessionKey = buildSessionKey({
    date,
    academicYear,
    className,
    sectionName,
    sessionType,
    periodIndex,
  });

  const token = await resolveAuthBearerToken();
  if (existingRecord && token && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const resp = await fetch(`/api/qr-attendance/record/${encodeURIComponent(existingRecord.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: nextStatus, reason: cleanReason }),
      });
      if (resp.ok) {
        const json = (await resp.json()) as { record: QrAttendanceLogRecord };
        await erpDb.qrAttendanceLogs.put(json.record);
        await syncClassSectionDailyRegister({
          date,
          academicYear,
          className,
          sectionName,
          actorUsername: actor.username,
        });
        await recordErpAudit({
          actorUsername: actor.username,
          actorRole: actor.role,
          action: 'update',
          module: 'QrAttendanceCorrection',
          targetId: json.record.id,
          summary: `Corrected ${student.nameEn} (${student.studentId}) → ${nextStatus} | Reason: ${cleanReason}`,
        });
        return { ok: true, record: json.record };
      }
      if (resp.status === 401 || resp.status === 403) {
        const err = (await resp.json()) as { error?: string };
        return { ok: false, error: err.error || 'Permission denied.' };
      }
    } catch {
      // Fallback to local edit below
    }
  }

  const now = new Date();
  const dhaka = getBangladeshDateTime(now);
  const updated: QrAttendanceLogRecord = existingRecord
    ? {
        ...existingRecord,
        status: nextStatus,
        correctionReason: cleanReason,
        correctedBy: actor.username,
        correctedAt: now.toISOString(),
        syncStatus: 'pending',
      }
    : {
        id: `qrl-man-${Date.now().toString(36)}-${generateSecureQrToken().slice(0, 6)}`,
        sessionKey,
        date,
        academicYear,
        className,
        sectionName,
        sessionType,
        periodIndex,
        studentDbId: student.id,
        studentId: student.studentId,
        rollNumber: student.rollNumber,
        studentNameEn: student.nameEn,
        studentNameBn: student.nameBn,
        photoDataUrl: student.photoDataUrl,
        status: nextStatus,
        scanTime: dhaka.timeWithSeconds,
        scannedAtIso: now.toISOString(),
        tokenVersion: student.qrTokenVersion || 1,
        operatorUsername: actor.username,
        operatorRole: actor.role,
        deviceInfo: getDeviceId(),
        syncStatus: 'pending',
        correctionReason: cleanReason,
        correctedBy: actor.username,
        correctedAt: now.toISOString(),
      };

  await erpDb.qrAttendanceLogs.put(updated);
  await syncClassSectionDailyRegister({
    date,
    academicYear,
    className,
    sectionName,
    actorUsername: actor.username,
  });
  await recordErpAudit({
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'update',
    module: 'QrAttendanceCorrection',
    targetId: updated.id,
    summary: `Manual correction for ${student.nameEn} (${student.studentId}) → ${nextStatus} | Reason: ${cleanReason}`,
  });

  return { ok: true, record: updated };
}
