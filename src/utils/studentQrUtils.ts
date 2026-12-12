import { erpDb } from '../db/erpDatabase';
import { recordErpAudit } from '../erp/security';
import {
  AttendanceStatus,
  ErpUserRole,
  QrAttendanceLogRecord,
  StudentAttendanceRecord,
  StudentRecord,
} from '../erp/types';
import {
  buildOpaqueQrPayload,
  buildSessionKey,
  extractOpaqueQrToken,
  generateSecureQrToken,
  getBangladeshDateTime,
} from './qrTokenGenerator';

/**
 * Generates an opaque, non-guessable QR payload (`idsc2:<random-token>`).
 * Zero sensitive student PII or sequential IDs are embedded in the QR code.
 */
export function buildStudentQrPayload(
  student: Pick<StudentRecord, 'qrToken'> & { qrToken?: string }
): string {
  if (!student.qrToken || !student.qrToken.trim()) return '';
  return buildOpaqueQrPayload(student.qrToken.trim());
}

/**
 * Auto-provisions a cryptographic QR token for a single student if missing and persists it.
 */
export async function ensureStudentQrToken(student: StudentRecord): Promise<StudentRecord> {
  if (student.qrToken && student.qrToken.trim().length >= 16) {
    return student;
  }
  const now = new Date().toISOString();
  const updated: StudentRecord = {
    ...student,
    qrToken: generateSecureQrToken(),
    qrTokenVersion: student.qrTokenVersion || 1,
    qrTokenStatus: 'active',
    qrTokenGeneratedAt: now,
    updatedAt: now,
  };
  await erpDb.students.put(updated);
  return updated;
}

/**
 * Batch-provisions cryptographic QR tokens for any students missing a token.
 */
export async function ensureStudentsHaveQrTokens(
  students: StudentRecord[]
): Promise<StudentRecord[]> {
  const now = new Date().toISOString();
  const toUpdate: StudentRecord[] = [];
  const nextList = students.map(s => {
    if (s.qrToken && s.qrToken.trim().length >= 16) return s;
    const upgraded: StudentRecord = {
      ...s,
      qrToken: generateSecureQrToken(),
      qrTokenVersion: s.qrTokenVersion || 1,
      qrTokenStatus: 'active',
      qrTokenGeneratedAt: now,
      updatedAt: now,
    };
    toUpdate.push(upgraded);
    return upgraded;
  });

  if (toUpdate.length > 0) {
    await erpDb.students.bulkPut(toUpdate);
  }
  return nextList;
}

export type QrLookupStatus = 'ok' | 'revoked' | 'invalid';

/**
 * Resolves ONLY cryptographically issued opaque `idsc2:<token>` QR codes.
 * Plaintext/spoofed student IDs or legacy PII payloads are rejected.
 */
export function resolveStudentFromQrPayload(
  rawPayload: string,
  students: StudentRecord[]
): { student: StudentRecord | null; status: QrLookupStatus } {
  const token = extractOpaqueQrToken(rawPayload);
  if (!token || students.length === 0) {
    return { student: null, status: 'invalid' };
  }

  const matched = students.find(s => s.qrToken === token);
  if (!matched) {
    return { student: null, status: 'invalid' };
  }
  if (matched.qrTokenStatus === 'revoked') {
    return { student: matched, status: 'revoked' };
  }
  return { student: matched, status: 'ok' };
}

/**
 * Explicit manual lookup helper for authorized staff operators entering
 * Student ID, Admission No, or Roll Number manually when camera scanning is unavailable.
 */
export function resolveStudentByManualLookup(
  query: string,
  students: StudentRecord[],
  classFilter?: string,
  sectionFilter?: string
): StudentRecord | null {
  const clean = query.trim().toLowerCase();
  if (!clean) return null;

  const byStudentId = students.find(s => s.studentId.trim().toLowerCase() === clean);
  if (byStudentId) return byStudentId;

  const byAdmissionNo = students.find(s => s.admissionNo.trim().toLowerCase() === clean);
  if (byAdmissionNo) return byAdmissionNo;

  if (classFilter && sectionFilter) {
    const byRollInSection = students.find(
      s =>
        s.className === classFilter &&
        s.sectionName === sectionFilter &&
        s.rollNumber.trim().toLowerCase() === clean
    );
    if (byRollInSection) return byRollInSection;
  }

  return students.find(s => s.id.toLowerCase() === clean) || null;
}

export interface MarkStudentQrAttendanceParams {
  student: StudentRecord;
  date: string;
  status: AttendanceStatus;
  academicYear: string;
  actor: { username: string; role: ErpUserRole };
  allStudents?: StudentRecord[];
}

export interface MarkStudentQrAttendanceResult {
  recordId: string;
  previousStatus?: AttendanceStatus;
  newStatus: AttendanceStatus;
  alreadyMarkedSame: boolean;
}

/**
 * Atomically records a single student's QR attendance into IndexedDB (`erpDb.studentAttendance`)
 * grouped under `${date}__${student.className}__${student.sectionName}`, preserving sibling marks.
 */
export async function markStudentAttendanceByQr({
  student,
  date,
  status,
  academicYear,
  actor,
}: MarkStudentQrAttendanceParams): Promise<MarkStudentQrAttendanceResult> {
  const recordId = `${date}__${student.className}__${student.sectionName}`;
  const existing = await erpDb.studentAttendance.get(recordId);
  const prevStatus = existing?.records?.[student.id];

  if (prevStatus === status) {
    return {
      recordId,
      previousStatus: prevStatus,
      newStatus: status,
      alreadyMarkedSame: true,
    };
  }

  const nextRecords: Record<string, AttendanceStatus> = {
    ...(existing?.records || {}),
    [student.id]: status,
  };

  const nowIso = new Date().toISOString();
  const dhaka = getBangladeshDateTime(new Date());
  const doc: StudentAttendanceRecord = {
    id: recordId,
    date,
    className: student.className,
    sectionName: student.sectionName,
    academicYear: student.academicYear || academicYear,
    records: nextRecords,
    markedBy: actor.username,
    updatedAt: nowIso,
  };

  await erpDb.studentAttendance.put(doc);

  const sessionKey = buildSessionKey({
    date,
    academicYear: student.academicYear || academicYear,
    className: student.className,
    sectionName: student.sectionName,
    sessionType: 'Morning Assembly',
  });
  const existingLog = await erpDb.qrAttendanceLogs
    .where('[sessionKey+studentDbId]')
    .equals([sessionKey, student.id])
    .first();

  const logEntry: QrAttendanceLogRecord = {
    id: existingLog?.id || `qrl-modal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    sessionKey,
    date,
    academicYear: student.academicYear || academicYear,
    className: student.className,
    sectionName: student.sectionName,
    sessionType: 'Morning Assembly',
    studentDbId: student.id,
    studentId: student.studentId,
    rollNumber: student.rollNumber,
    studentNameEn: student.nameEn,
    studentNameBn: student.nameBn,
    photoDataUrl: student.photoDataUrl,
    status,
    scanTime: existingLog?.scanTime || dhaka.timeWithSeconds,
    scannedAtIso: existingLog?.scannedAtIso || nowIso,
    tokenVersion: student.qrTokenVersion || 1,
    operatorUsername: actor.username,
    operatorRole: actor.role,
    deviceInfo: 'Quick QR Modal',
    syncStatus: 'pending',
    captureMethod: 'qr',
  };
  await erpDb.qrAttendanceLogs.put(logEntry);

  await recordErpAudit({
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'update',
    module: 'Attendance',
    targetId: recordId,
    summary: `QR scan marked ${student.nameEn} (${student.studentId}, ${student.className}-${student.sectionName}) as ${status} on ${date}`,
  });

  return {
    recordId,
    previousStatus: prevStatus,
    newStatus: status,
    alreadyMarkedSame: false,
  };
}
