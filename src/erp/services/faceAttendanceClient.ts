import { erpDb } from '../../db/erpDatabase';
import {
  AttendanceStatus,
  FaceAttendanceRecord,
  FaceBiometricAuditEntry,
  FaceEnrollmentSummary,
  FaceFailureLogEntry,
  FacePersonCategory,
  FaceSystemSettings,
  QrAttendanceLogRecord,
  StaffRecord,
  StudentAttendanceRecord,
  TeacherAttendanceRecord,
} from '../types';
import { getDeviceId, resolveAuthBearerToken } from './qrAttendanceClient';
import type { LiveLivenessTelemetry } from './faceRecognitionEngine';

export interface TodayAttendanceStats {
  date: string;
  totals: {
    present: number;
    late: number;
    absent: number;
    leave: number;
    checkedOut: number;
  };
  students: {
    total: number;
    present: number;
    late: number;
    absent: number;
    leave: number;
    percentage: number;
  };
  teachers: {
    total: number;
    present: number;
    late: number;
    absent: number;
    percentage: number;
  };
  staff: {
    total: number;
    present: number;
    late: number;
    absent: number;
    percentage: number;
  };
}

export interface FaceCheckInResponse {
  ok: boolean;
  duplicate?: boolean;
  code: string;
  message: string;
  record?: FaceAttendanceRecord;
  unifiedStudentLog?: QrAttendanceLogRecord;
  metrics?: {
    detectMs?: number | null;
    embedMs?: number | null;
    matchMs?: number;
    totalMs?: number;
    confidencePct?: number;
    distance?: number | null;
  };
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await resolveAuthBearerToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

/**
 * Syncs local face attendance entry into IndexedDB (`studentAttendance`, `teacherAttendance`, `qrAttendanceLogs`)
 * so Dashboard & Daily Register stay immediately unified without stale overwrites.
 */
async function syncRecordedEntryToLocalErpDb(
  record: FaceAttendanceRecord,
  unifiedStudentLog?: QrAttendanceLogRecord
) {
  const nowIso = record.checkInAtIso || new Date().toISOString();
  if (record.category === 'Student' && record.className && record.sectionName) {
    if (unifiedStudentLog) {
      await erpDb.qrAttendanceLogs.put({ ...unifiedStudentLog, syncStatus: 'synced' }).catch(() => {});
    }
    const rowId = `${record.date}__${record.className}__${record.sectionName}`;
    const existing = await erpDb.studentAttendance.get(rowId);
    const nextRecords: Record<string, AttendanceStatus> = {
      ...(existing?.records || {}),
      [record.personDbId]: record.status,
    };
    const updatedRow: StudentAttendanceRecord = {
      id: rowId,
      date: record.date,
      className: record.className,
      sectionName: record.sectionName,
      academicYear: record.academicYear,
      records: nextRecords,
      markedBy: `face:${record.operatorUsername}`,
      updatedAt: nowIso,
    };
    await erpDb.studentAttendance.put(updatedRow);
  } else if (record.category === 'Teacher' || record.category === 'Staff') {
    const existing = await erpDb.teacherAttendance.get(record.date);
    const nextRecords: Record<string, AttendanceStatus> = {
      ...(existing?.records || {}),
      [record.personDbId]: record.status,
    };
    const updatedRow: TeacherAttendanceRecord = {
      id: record.date,
      date: record.date,
      records: nextRecords,
      markedBy: `face:${record.operatorUsername}`,
      updatedAt: nowIso,
    };
    await erpDb.teacherAttendance.put(updatedRow);
  }
}

export function classifyStaffCategory(stf: StaffRecord): 'Teacher' | 'Staff' {
  const desig = (stf.designation || '').toLowerCase();
  const dept = (stf.department || '').toLowerCase();
  const isTeacher =
    Boolean(stf.linkedTeacherId) ||
    desig.includes('teacher') ||
    desig.includes('lecturer') ||
    desig.includes('principal') ||
    desig.includes('head') ||
    dept === 'academic' ||
    dept === 'pre-primary';
  return isTeacher ? 'Teacher' : 'Staff';
}

export async function syncStaffRosterToFaceServer(staff: StaffRecord[]): Promise<void> {
  const headers = await authHeaders();
  if (!headers.Authorization) return;
  const payload = staff.map(s => ({
    id: s.id,
    employeeId: s.employeeId,
    name: s.name,
    nameBn: s.nameBn,
    category: classifyStaffCategory(s),
    designation: s.designation,
    department: s.department,
    photoDataUrl: s.photoDataUrl,
    employmentStatus: s.employmentStatus,
  }));
  await fetch('/api/face/sync-roster', {
    method: 'POST',
    headers,
    body: JSON.stringify({ staff: payload }),
  }).catch(() => {});
}

export async function fetchFaceRosterStatus(): Promise<{
  ok: boolean;
  indexedTemplatesCount: number;
  settings?: FaceSystemSettings;
  enrollments: Record<string, FaceEnrollmentSummary>;
  error?: string;
}> {
  const headers = await authHeaders();
  if (!headers.Authorization) {
    return { ok: false, indexedTemplatesCount: 0, enrollments: {}, error: 'UNAUTHORIZED' };
  }
  const resp = await fetch('/api/face/roster-status', { headers, cache: 'no-store' });
  const json = await resp.json();
  if (!resp.ok) {
    return { ok: false, indexedTemplatesCount: 0, enrollments: {}, error: json.error || 'Failed to fetch status' };
  }
  return {
    ok: true,
    indexedTemplatesCount: json.indexedTemplatesCount || 0,
    settings: json.settings,
    enrollments: json.enrollments || {},
  };
}

export async function enrollFaceBiometric(params: {
  category: FacePersonCategory;
  personDbId: string;
  embeddings: number[][];
  guardianConsentGranted: boolean;
  guardianConsentBy?: string;
  qualityScore: number;
}): Promise<{ ok: boolean; error?: string; code?: string }> {
  const headers = await authHeaders();
  if (!headers.Authorization) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Operator or Admin authentication required.' };
  }
  const resp = await fetch('/api/face/enroll', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...params,
      captureSource: 'live_camera',
      deviceInfo: getDeviceId(),
    }),
  });
  const json = await resp.json();
  if (!resp.ok) {
    return { ok: false, code: json.code, error: json.message || json.error || 'Enrollment failed.' };
  }
  return { ok: true };
}

export async function withdrawFaceBiometric(params: {
  category: FacePersonCategory;
  personDbId: string;
  reason?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const headers = await authHeaders();
  if (!headers.Authorization) {
    return { ok: false, error: 'Authentication required.' };
  }
  const resp = await fetch('/api/face/enrollment', {
    method: 'DELETE',
    headers,
    body: JSON.stringify(params),
  });
  const json = await resp.json();
  if (!resp.ok) return { ok: false, error: json.error || 'Failed to delete biometric enrollment.' };
  return { ok: true };
}

export async function updateFaceConsent(params: {
  category: FacePersonCategory;
  personDbId: string;
  guardianConsentGranted: boolean;
  guardianConsentBy?: string;
  nonBiometricAlternative: 'qr' | 'manual' | 'none';
}): Promise<{ ok: boolean; error?: string }> {
  const headers = await authHeaders();
  if (!headers.Authorization) return { ok: false, error: 'Authentication required.' };
  const resp = await fetch('/api/face/consent', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const json = await resp.json();
  if (!resp.ok) return { ok: false, error: json.error || 'Failed to update consent.' };
  return { ok: true };
}

export async function checkInWithFace(params: {
  embedding?: number[];
  liveness?: LiveLivenessTelemetry;
  categoryFilter?: FacePersonCategory | 'Auto';
  method?: 'face' | 'manual';
  manualCategory?: FacePersonCategory;
  manualPersonDbId?: string;
  manualReason?: string;
  academicYear: string;
}): Promise<FaceCheckInResponse> {
  const headers = await authHeaders();
  if (!headers.Authorization) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Please sign in as an Authorized Operator or Admin before marking attendance.',
    };
  }
  const resp = await fetch('/api/attendance/check-in', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      embedding: params.embedding,
      liveness: params.liveness,
      categoryFilter: params.categoryFilter === 'Auto' ? undefined : params.categoryFilter,
      method: params.method || 'face',
      manualCategory: params.manualCategory,
      manualPersonDbId: params.manualPersonDbId,
      manualReason: params.manualReason,
      academicYear: params.academicYear,
      deviceInfo: getDeviceId(),
    }),
  });
  const json = (await resp.json()) as FaceCheckInResponse & { error?: string };
  if (json.ok && json.record) {
    await syncRecordedEntryToLocalErpDb(json.record, json.unifiedStudentLog);
  }
  return {
    ...json,
    message: json.message || json.error || 'Verification response received.',
  };
}

export async function checkOutWithFace(params: {
  embedding?: number[];
  liveness?: LiveLivenessTelemetry;
  categoryFilter?: FacePersonCategory | 'Auto';
  method?: 'face' | 'manual';
  manualCategory?: FacePersonCategory;
  manualPersonDbId?: string;
}): Promise<FaceCheckInResponse> {
  const headers = await authHeaders();
  if (!headers.Authorization) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'Authentication required for check-out.',
    };
  }
  const resp = await fetch('/api/attendance/check-out', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      embedding: params.embedding,
      liveness: params.liveness,
      categoryFilter: params.categoryFilter === 'Auto' ? undefined : params.categoryFilter,
      method: params.method || 'face',
      manualCategory: params.manualCategory,
      manualPersonDbId: params.manualPersonDbId,
      deviceInfo: getDeviceId(),
    }),
  });
  const json = (await resp.json()) as FaceCheckInResponse & { error?: string };
  return {
    ...json,
    message: json.message || json.error || 'Check-out response received.',
  };
}

export async function fetchTodayFaceAttendance(params?: {
  date?: string;
  category?: string;
  className?: string;
  sectionName?: string;
  search?: string;
}): Promise<{
  ok: boolean;
  date?: string;
  stats?: TodayAttendanceStats;
  records: FaceAttendanceRecord[];
  recentFailures: FaceFailureLogEntry[];
}> {
  const headers = await authHeaders();
  if (!headers.Authorization) {
    return { ok: false, records: [], recentFailures: [] };
  }
  const q = new URLSearchParams();
  if (params?.date) q.set('date', params.date);
  if (params?.category) q.set('category', params.category);
  if (params?.className) q.set('className', params.className);
  if (params?.sectionName) q.set('sectionName', params.sectionName);
  if (params?.search) q.set('search', params.search);

  const resp = await fetch(`/api/attendance/today?${q.toString()}`, { headers, cache: 'no-store' });
  const json = await resp.json();
  if (!resp.ok) return { ok: false, records: [], recentFailures: [] };
  return {
    ok: true,
    date: json.date,
    stats: json.stats,
    records: json.records || [],
    recentFailures: json.recentFailures || [],
  };
}

export async function fetchFaceAttendanceReports(params: {
  period: 'daily' | 'weekly' | 'monthly';
  date?: string;
  month?: string;
  category?: string;
  className?: string;
  sectionName?: string;
  search?: string;
}): Promise<{
  ok: boolean;
  startDate?: string;
  endDate?: string;
  summary?: {
    totalRecords: number;
    present: number;
    late: number;
    absent: number;
    leave: number;
    checkedOut: number;
    failureCount: number;
  };
  records: FaceAttendanceRecord[];
  failures: FaceFailureLogEntry[];
}> {
  const headers = await authHeaders();
  if (!headers.Authorization) return { ok: false, records: [], failures: [] };
  const q = new URLSearchParams({ period: params.period });
  if (params.date) q.set('date', params.date);
  if (params.month) q.set('month', params.month);
  if (params.category) q.set('category', params.category);
  if (params.className) q.set('className', params.className);
  if (params.sectionName) q.set('sectionName', params.sectionName);
  if (params.search) q.set('search', params.search);

  const resp = await fetch(`/api/attendance/reports?${q.toString()}`, { headers, cache: 'no-store' });
  const json = await resp.json();
  if (!resp.ok) return { ok: false, records: [], failures: [] };
  return {
    ok: true,
    startDate: json.startDate,
    endDate: json.endDate,
    summary: json.summary,
    records: json.records || [],
    failures: json.failures || [],
  };
}

export async function manualCorrectFaceAttendance(params: {
  date: string;
  category: FacePersonCategory;
  personDbId: string;
  status: AttendanceStatus;
  reason: string;
}): Promise<{ ok: boolean; record?: FaceAttendanceRecord; error?: string }> {
  const headers = await authHeaders();
  if (!headers.Authorization) return { ok: false, error: 'Authentication required.' };
  const resp = await fetch('/api/attendance/manual-correct', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const json = await resp.json();
  if (!resp.ok) return { ok: false, error: json.error || 'Correction failed.' };
  if (json.record) {
    await syncRecordedEntryToLocalErpDb(json.record);
  }
  return { ok: true, record: json.record };
}

export async function fetchFaceBiometricAudit(): Promise<FaceBiometricAuditEntry[]> {
  const headers = await authHeaders();
  if (!headers.Authorization) return [];
  const resp = await fetch('/api/face/audit', { headers, cache: 'no-store' });
  if (!resp.ok) return [];
  const json = await resp.json();
  return json.auditLogs || [];
}

export async function saveFaceSystemSettings(
  settings: Partial<FaceSystemSettings>
): Promise<{ ok: boolean; settings?: FaceSystemSettings; error?: string }> {
  const headers = await authHeaders();
  if (!headers.Authorization) return { ok: false, error: 'Admin authentication required.' };
  const resp = await fetch('/api/face/settings', {
    method: 'PUT',
    headers,
    body: JSON.stringify(settings),
  });
  const json = await resp.json();
  if (!resp.ok) return { ok: false, error: json.error || 'Failed to update settings.' };
  return { ok: true, settings: json.settings };
}

export async function runFaceServerBenchmark(templateCount = 2500): Promise<{
  ok: boolean;
  benchmark?: {
    templateCount: number;
    runs: number;
    avgMatchMs: number;
    matchedCorrectTarget: boolean;
    liveEnrolledTemplates: number;
  };
  error?: string;
}> {
  const headers = await authHeaders();
  if (!headers.Authorization) return { ok: false, error: 'Authentication required.' };
  const resp = await fetch('/api/face/benchmark', {
    method: 'POST',
    headers,
    body: JSON.stringify({ templateCount }),
  });
  const json = await resp.json();
  if (!resp.ok) return { ok: false, error: json.error || 'Benchmark failed.' };
  return { ok: true, benchmark: json.benchmark };
}
