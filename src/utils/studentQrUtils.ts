import { erpDb } from '../db/erpDatabase';
import { recordErpAudit } from '../erp/security';
import {
  AttendanceStatus,
  ErpUserRole,
  StudentAttendanceRecord,
  StudentRecord,
} from '../erp/types';

/**
 * Compact, high-contrast scannable QR payload for a student.
 * Uses the student's internal ID so low-density QR modules scan fast in any light.
 */
export function buildStudentQrPayload(student: Pick<StudentRecord, 'id'>): string {
  return `idsc-stu:${student.id}`;
}

/**
 * Resolves any scanned QR payload (compact idsc-stu token, ID card pipe string,
 * JSON object, URL query parameter, studentId, or admissionNo) to a StudentRecord.
 */
export function resolveStudentFromQrPayload(
  rawPayload: string,
  students: StudentRecord[]
): StudentRecord | null {
  const trimmed = rawPayload.trim();
  if (!trimmed || students.length === 0) return null;

  const candidates: string[] = [];
  const pushCandidate = (value?: string | null) => {
    const clean = (value || '').trim();
    if (clean && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  // 1. JSON payload support
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (typeof parsed.id === 'string') pushCandidate(parsed.id);
      if (typeof parsed.studentId === 'string') pushCandidate(parsed.studentId);
      if (typeof parsed.admissionNo === 'string') pushCandidate(parsed.admissionNo);
    } catch {
      // Ignore malformed JSON
    }
  }

  // 2. URL query parameter support
  try {
    const normalized =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? trimmed
        : trimmed.startsWith('/') || trimmed.startsWith('?')
        ? `https://local.app${trimmed.startsWith('?') ? '/' : ''}${trimmed}`
        : null;
    if (normalized) {
      const parsed = new URL(normalized);
      pushCandidate(parsed.searchParams.get('id'));
      pushCandidate(parsed.searchParams.get('studentId'));
      pushCandidate(parsed.searchParams.get('admissionNo'));
    }
  } catch {
    // Ignore non-URL strings
  }

  // 3. Custom scheme: idsc-stu:<id> / idsc-student:<id> / student:<id>
  const schemeMatch = trimmed.match(/^(?:idsc-stu|idsc-student|student|idsc:\/\/student\/)[:/]?(.+)$/i);
  if (schemeMatch?.[1]) {
    try {
      pushCandidate(decodeURIComponent(schemeMatch[1]));
    } catch {
      pushCandidate(schemeMatch[1]);
    }
  }

  // 4. Pipe-delimited ID Card format: `${schoolName}|${studentId}|${name}|${phone}`
  if (trimmed.includes('|')) {
    const parts = trimmed
      .split('|')
      .map(p => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      pushCandidate(part);
    }
  }

  // 5. Raw fallback (e.g. STU-123456 or ADM-2026-1001)
  pushCandidate(trimmed);

  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();

    const byInternalId = students.find(s => s.id === candidate || s.id.toLowerCase() === lower);
    if (byInternalId) return byInternalId;

    const byStudentId = students.find(
      s => s.studentId.trim().toLowerCase() === lower
    );
    if (byStudentId) return byStudentId;

    const byAdmissionNo = students.find(
      s => s.admissionNo.trim().toLowerCase() === lower
    );
    if (byAdmissionNo) return byAdmissionNo;
  }

  return null;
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
 * grouped under `${date}__${student.className}__${student.sectionName}`, preserving existing
 * marks for sibling students in that class/section.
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

  const doc: StudentAttendanceRecord = {
    id: recordId,
    date,
    className: student.className,
    sectionName: student.sectionName,
    academicYear: student.academicYear || academicYear,
    records: nextRecords,
    markedBy: actor.username,
    updatedAt: new Date().toISOString(),
  };

  await erpDb.studentAttendance.put(doc);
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
