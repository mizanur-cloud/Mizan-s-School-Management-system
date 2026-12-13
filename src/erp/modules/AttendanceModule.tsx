import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  History,
  Printer,
  RefreshCw,
  Save,
  ScanFace,
  ScanLine,
  ScanText,
  Search,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import { toAsciiDigits } from '../services/documentImportService';
import { exportRowsToExcel, exportRowsToPdf } from '../services/erpExportService';
import { syncServerAttendanceToLocal } from '../services/qrAttendanceClient';
import { getBangladeshDateTime } from '../../utils/qrTokenGenerator';
import { SmartQrScannerModule } from './SmartQrScannerModule';
import { SmartOcrScannerModule } from './SmartOcrScannerModule';
import { SmartFaceAttendanceModule } from './SmartFaceAttendanceModule';
import {
  AttendanceStatus,
  ErpLanguage,
  ErpUserRole,
  QrAttendanceLogRecord,
  SchoolProfile,
  StaffRecord,
  StudentAttendanceRecord,
  StudentRecord,
  TeacherAttendanceRecord,
} from '../types';
import { PeriodTiming, SchoolClass } from '../../types';

export type AttendanceHubTab = 'daily' | 'scanner' | 'history' | 'reports';
export type ScannerEngineMode = 'qr' | 'ocr' | 'face';

interface AttendanceModuleProps {
  lang: ErpLanguage;
  profile?: SchoolProfile | null;
  students: StudentRecord[];
  staff: StaffRecord[];
  classes: SchoolClass[];
  periodTimings?: PeriodTiming[];
  studentAttendance: StudentAttendanceRecord[];
  qrLogs?: QrAttendanceLogRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  academicYear: string;
  currentUser: { username: string; role: ErpUserRole };
  cloudCanEdit?: boolean;
  initialTab?: AttendanceHubTab;
  initialScannerMode?: ScannerEngineMode;
  navigationNonce?: number;
  onOpenCloudLogin?: () => void;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

interface StudentDayLogRow {
  date: string;
  dayName: string;
  status: AttendanceStatus;
  scanTime?: string;
  method: 'OCR' | 'QR' | 'Face AI' | 'Manual';
  sessionLabel?: string;
  remarks?: string;
}

function normClass(val?: string): string {
  return (val || '').trim().toLowerCase();
}

function normSection(val?: string): string {
  const clean = (val || '').trim().toLowerCase();
  if (clean.startsWith('section ')) {
    return clean.slice('section '.length).trim();
  }
  return clean;
}

function matchesClassSection(
  itemClass: string | undefined,
  itemSection: string | undefined,
  targetClass: string,
  targetSection: string
): boolean {
  if (normClass(itemClass) !== normClass(targetClass)) return false;
  return normSection(itemSection) === normSection(targetSection);
}

function getStatusBadgeClass(status?: AttendanceStatus): string {
  if (status === 'Present') {
    return 'bg-emerald-600 text-white border-emerald-600';
  }
  if (status === 'Absent') {
    return 'bg-rose-600 text-white border-rose-600';
  }
  if (status === 'Late') {
    return 'bg-amber-500 text-slate-950 border-amber-500';
  }
  if (status === 'Leave') {
    return 'bg-sky-600 text-white border-sky-600';
  }
  return 'bg-stone-100 dark:bg-slate-800 text-stone-600 dark:text-slate-300 border-stone-200 dark:border-slate-700';
}

function getStatusSoftBadgeClass(status?: AttendanceStatus): string {
  if (status === 'Present') {
    return 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
  }
  if (status === 'Absent') {
    return 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800';
  }
  if (status === 'Late') {
    return 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
  }
  if (status === 'Leave') {
    return 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800';
  }
  return 'bg-stone-100 dark:bg-slate-800 text-stone-500 dark:text-slate-400 border-stone-200 dark:border-slate-700';
}

function getStatusLabel(lang: ErpLanguage, status?: AttendanceStatus): string {
  if (status === 'Present') return tr(lang, 'উপস্থিত (Present)', 'Present');
  if (status === 'Absent') return tr(lang, 'অনুপস্থিত (Absent)', 'Absent');
  if (status === 'Late') return tr(lang, 'বিলম্ব (Late)', 'Late');
  if (status === 'Leave') return tr(lang, 'ছুটি (Leave)', 'Leave');
  return tr(lang, 'অচিহ্নিত (Pending)', 'Pending');
}

function getCaptureMethodLabel(log?: QrAttendanceLogRecord): 'OCR' | 'QR' | 'Face AI' | 'Manual' {
  if (!log) return 'Manual';
  if (log.captureMethod === 'face') return 'Face AI';
  if (log.captureMethod === 'ocr') return 'OCR';
  if (log.captureMethod === 'qr') return 'QR';
  return 'Manual';
}

function synthesizeStudentFromLog(log: QrAttendanceLogRecord): StudentRecord {
  return {
    id: log.studentDbId,
    studentId: log.studentId || log.studentDbId,
    admissionNo: '',
    rollNumber: log.rollNumber || '',
    nameBn: log.studentNameBn || log.studentNameEn || log.studentId,
    nameEn: log.studentNameEn || log.studentNameBn || log.studentId,
    photoDataUrl: log.photoDataUrl,
    className: log.className,
    sectionName: log.sectionName,
    academicYear: log.academicYear || '',
    admissionDate: log.date,
    dob: '',
    gender: 'Male',
    fatherName: '',
    motherName: '',
    guardianName: '',
    guardianPhone: '',
    guardianRelation: '',
    presentAddress: '',
    permanentAddress: '',
    status: 'Active',
    createdAt: log.scannedAtIso,
    updatedAt: log.scannedAtIso,
  };
}

export const AttendanceModule: React.FC<AttendanceModuleProps> = ({
  lang,
  profile = null,
  students,
  staff,
  classes,
  periodTimings = [],
  studentAttendance,
  qrLogs: propQrLogs = [],
  teacherAttendance,
  academicYear,
  currentUser,
  cloudCanEdit = false,
  initialTab = 'daily',
  initialScannerMode = 'qr',
  navigationNonce = 0,
  onOpenCloudLogin = () => {},
  onChanged,
  onNotice,
}) => {
  const [activeTab, setActiveTab] = useState<AttendanceHubTab>(initialTab);
  const [scannerMode, setScannerMode] = useState<ScannerEngineMode>(initialScannerMode);
  const [dailyEntity, setDailyEntity] = useState<'students' | 'teachers'>('students');
  const [reportEntity, setReportEntity] = useState<'students' | 'teachers'>('students');
  const [syncingNow, setSyncingNow] = useState(false);

  useEffect(() => {
    if (navigationNonce > 0) {
      setActiveTab(initialTab);
      setScannerMode(initialScannerMode);
    }
  }, [navigationNonce, initialTab, initialScannerMode]);

  const [date, setDate] = useState(() => getBangladeshDateTime().dateIso);

  const [localQrLogs, setLocalQrLogs] = useState<QrAttendanceLogRecord[]>([]);
  useEffect(() => {
    let active = true;
    void erpDb.qrAttendanceLogs.toArray().then(rows => {
      if (active) setLocalQrLogs(rows);
    });
    return () => {
      active = false;
    };
  }, [studentAttendance, propQrLogs, date, activeTab]);

  const qrLogs = useMemo(() => {
    const map = new Map<string, QrAttendanceLogRecord>();
    for (const r of localQrLogs) map.set(r.id, r);
    for (const r of propQrLogs) map.set(r.id, r);
    return Array.from(map.values());
  }, [localQrLogs, propQrLogs]);

  // Unified student directory: real IndexedDB/server students + synthetic fallback from any scan logs
  const mergedStudents = useMemo(() => {
    const byId = new Map<string, StudentRecord>();
    const byNormSid = new Map<string, StudentRecord>();
    for (const s of students) {
      byId.set(s.id, s);
      const normSid = (s.studentId || '').trim().toLowerCase();
      if (normSid) byNormSid.set(normSid, s);
    }
    for (const log of qrLogs) {
      const normSid = (log.studentId || '').trim().toLowerCase();
      const exists = byId.has(log.studentDbId) || (normSid ? byNormSid.has(normSid) : false);
      if (!exists && log.className && log.sectionName) {
        const syn = synthesizeStudentFromLog(log);
        byId.set(syn.id, syn);
        if (normSid) byNormSid.set(normSid, syn);
      }
    }
    return Array.from(byId.values());
  }, [students, qrLogs]);

  // Combine routine classes with any classes present in students/logs so imported classes are never invisible
  const availableClasses = useMemo(() => {
    const map = new Map<string, { id: string; name: string; sections: { id: string; name: string }[] }>();
    classes.forEach(c => {
      map.set(c.name, {
        id: c.id,
        name: c.name,
        sections: c.sections.map(sec => ({ id: sec.id, name: sec.name })),
      });
    });

    const ensureClassSection = (clsName?: string, secName?: string) => {
      const cName = (clsName || '').trim();
      const sName = (secName || 'Section A').trim();
      if (!cName) return;
      let existing = Array.from(map.values()).find(c => normClass(c.name) === normClass(cName));
      if (!existing) {
        existing = {
          id: `cls-${cName.toLowerCase().replace(/\s+/g, '-')}`,
          name: cName,
          sections: [{ id: `sec-${sName.toLowerCase()}`, name: sName }],
        };
        map.set(existing.name, existing);
      } else if (!existing.sections.some(sec => normSection(sec.name) === normSection(sName))) {
        existing.sections.push({ id: `sec-${sName.toLowerCase()}`, name: sName });
      }
    };

    mergedStudents.forEach(s => {
      if (s.status === 'Active') ensureClassSection(s.className, s.sectionName);
    });
    qrLogs.forEach(l => ensureClassSection(l.className, l.sectionName));

    return Array.from(map.values());
  }, [classes, mergedStudents, qrLogs]);

  const defaultClassSection = useMemo(() => {
    const active = mergedStudents.filter(s => s.status === 'Active');
    for (const c of availableClasses) {
      for (const sec of c.sections) {
        if (active.some(s => matchesClassSection(s.className, s.sectionName, c.name, sec.name))) {
          return { className: c.name, sectionName: sec.name };
        }
      }
    }
    return {
      className: availableClasses[0]?.name || 'Class 6',
      sectionName: availableClasses[0]?.sections[0]?.name || 'Section A',
    };
  }, [availableClasses, mergedStudents]);

  const [selectedClass, setSelectedClass] = useState(defaultClassSection.className);
  const [selectedSection, setSelectedSection] = useState(defaultClassSection.sectionName);
  const [userPickedClass, setUserPickedClass] = useState(false);
  const [dailySearch, setDailySearch] = useState('');
  const [dailyStatusFilter, setDailyStatusFilter] = useState<'All' | 'Pending' | AttendanceStatus>('All');

  const [reportPeriod, setReportPeriod] = useState<'monthly' | 'quarterly' | 'annual'>('monthly');
  const [reportMonth, setReportMonth] = useState(() => getBangladeshDateTime().dateIso.slice(0, 7));

  // Student Individual History & Calendar state
  const [historyStudentId, setHistoryStudentId] = useState<string>('');
  const [historySearch, setHistorySearch] = useState<string>('');
  const [historyScope, setHistoryScope] = useState<'month' | 'all'>('month');
  const [historyMonth, setHistoryMonth] = useState(() => getBangladeshDateTime().dateIso.slice(0, 7));
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'All' | AttendanceStatus>('All');

  // Summary of all Class/Section attendance activity on selected date
  const dateActivityBuckets = useMemo(() => {
    const map = new Map<
      string,
      { className: string; sectionName: string; present: number; late: number; absent: number; leave: number; total: number }
    >();

    const ensureBucket = (cls: string, sec: string) => {
      const key = `${normClass(cls)}__${normSection(sec)}`;
      const existing = map.get(key) || {
        className: cls,
        sectionName: sec,
        present: 0,
        late: 0,
        absent: 0,
        leave: 0,
        total: 0,
      };
      map.set(key, existing);
      return existing;
    };

    const perClassStudentStatus = new Map<string, { cls: string; sec: string; status: AttendanceStatus }>();
    studentAttendance
      .filter(a => a.date === date)
      .forEach(doc => {
        Object.entries(doc.records || {}).forEach(([sid, st]) => {
          if (st) {
            perClassStudentStatus.set(`${normClass(doc.className)}__${normSection(doc.sectionName)}__${sid}`, {
              cls: doc.className,
              sec: doc.sectionName,
              status: st,
            });
          }
        });
      });

    qrLogs
      .filter(l => l.date === date)
      .sort((a, b) => a.scannedAtIso.localeCompare(b.scannedAtIso))
      .forEach(log => {
        const matched = mergedStudents.find(
          s =>
            s.id === log.studentDbId ||
            (log.studentId && s.studentId.trim().toLowerCase() === log.studentId.trim().toLowerCase())
        );
        const sid = matched?.id || log.studentDbId;
        perClassStudentStatus.set(`${normClass(log.className)}__${normSection(log.sectionName)}__${sid}`, {
          cls: log.className,
          sec: log.sectionName,
          status: log.status,
        });
      });

    perClassStudentStatus.forEach(({ cls, sec, status }) => {
      const b = ensureBucket(cls, sec);
      b.total++;
      if (status === 'Present') b.present++;
      else if (status === 'Late') b.late++;
      else if (status === 'Absent') b.absent++;
      else if (status === 'Leave') b.leave++;
    });

    return Array.from(map.values()).filter(b => b.total > 0);
  }, [studentAttendance, qrLogs, mergedStudents, date]);

  // Populated Class/Section quick-jump buckets (all active classes with student counts)
  const enrolledClassBuckets = useMemo(() => {
    const map = new Map<string, { className: string; sectionName: string; count: number }>();
    mergedStudents
      .filter(s => s.status === 'Active')
      .forEach(s => {
        const key = `${normClass(s.className)}__${normSection(s.sectionName)}`;
        const existing = map.get(key) || {
          className: s.className,
          sectionName: s.sectionName,
          count: 0,
        };
        existing.count++;
        map.set(key, existing);
      });
    return Array.from(map.values()).sort((a, b) => a.className.localeCompare(b.className));
  }, [mergedStudents]);

  // Auto-select scanned class (or first populated class) on initial load before user manually picks
  useEffect(() => {
    if (userPickedClass) return;
    if (dateActivityBuckets.length > 0) {
      const currentHasActivity = dateActivityBuckets.some(b =>
        matchesClassSection(b.className, b.sectionName, selectedClass, selectedSection)
      );
      if (!currentHasActivity) {
        const first = dateActivityBuckets[0];
        setSelectedClass(first.className);
        setSelectedSection(first.sectionName);
        return;
      }
    }

    const currentHasStudents = mergedStudents.some(
      s => s.status === 'Active' && matchesClassSection(s.className, s.sectionName, selectedClass, selectedSection)
    );
    if (!currentHasStudents && enrolledClassBuckets.length > 0) {
      setSelectedClass(enrolledClassBuckets[0].className);
      setSelectedSection(enrolledClassBuckets[0].sectionName);
    }
  }, [userPickedClass, dateActivityBuckets, enrolledClassBuckets, mergedStudents, selectedClass, selectedSection]);

  const classObj = useMemo(
    () => availableClasses.find(c => normClass(c.name) === normClass(selectedClass)),
    [availableClasses, selectedClass]
  );

  const classStudents = useMemo(
    () =>
      mergedStudents
        .filter(
          s =>
            s.status === 'Active' &&
            matchesClassSection(s.className, s.sectionName, selectedClass, selectedSection)
        )
        .sort((a, b) => Number(a.rollNumber || 9999) - Number(b.rollNumber || 9999)),
    [mergedStudents, selectedClass, selectedSection]
  );

  const [draftStudentMap, setDraftStudentMap] = useState<Record<string, AttendanceStatus>>({});
  useEffect(() => {
    setDraftStudentMap({});
  }, [date, selectedClass, selectedSection]);

  const existingStudentDoc = useMemo(
    () =>
      studentAttendance.find(a =>
        a.date === date && matchesClassSection(a.className, a.sectionName, selectedClass, selectedSection)
      ),
    [studentAttendance, date, selectedClass, selectedSection]
  );

  // Live QR/OCR scan logs indexed by studentDbId (and studentId fallback) for the active date + class + section
  const liveScanLogByStudentId = useMemo(() => {
    const map: Record<string, QrAttendanceLogRecord> = {};
    const stuByNormSid = new Map<string, StudentRecord>();
    classStudents.forEach(s => {
      const norm = s.studentId.trim().toLowerCase();
      if (norm) stuByNormSid.set(norm, s);
    });

    const sorted = qrLogs
      .filter(
        l =>
          l.date === date &&
          matchesClassSection(l.className, l.sectionName, selectedClass, selectedSection)
      )
      .sort((a, b) => a.scannedAtIso.localeCompare(b.scannedAtIso));

    for (const log of sorted) {
      map[log.studentDbId] = log;
      if (log.studentId) {
        const matched = stuByNormSid.get(log.studentId.trim().toLowerCase());
        if (matched) map[matched.id] = log;
      }
    }
    return map;
  }, [qrLogs, classStudents, date, selectedClass, selectedSection]);

  // Effective status for each student: Draft -> Saved Daily Register -> Live QR/OCR Log -> Pending (undefined)
  const effectiveStudentMap = useMemo(() => {
    const base: Record<string, AttendanceStatus | undefined> = {};
    classStudents.forEach(s => {
      base[s.id] =
        draftStudentMap[s.id] ??
        existingStudentDoc?.records[s.id] ??
        liveScanLogByStudentId[s.id]?.status;
    });
    return base;
  }, [classStudents, draftStudentMap, existingStudentDoc, liveScanLogByStudentId]);

  const dailyContextKey = `${date}__${selectedClass}__${selectedSection}`;
  const prevDailyContextRef = useRef<string | null>(null);
  const prevEffectiveStatusRef = useRef<Record<string, AttendanceStatus | undefined>>({});
  const markTransitionSeqRef = useRef<Record<string, number>>({});
  const [recentMarkSeqByStudent, setRecentMarkSeqByStudent] = useState<Record<string, number>>({});
  const [activeRowEntrySeqByStudent, setActiveRowEntrySeqByStudent] = useState<Record<string, number>>({});

  useLayoutEffect(() => {
    if (prevDailyContextRef.current !== dailyContextKey) {
      prevDailyContextRef.current = dailyContextKey;
      prevEffectiveStatusRef.current = { ...effectiveStudentMap };
      setRecentMarkSeqByStudent({});
      setActiveRowEntrySeqByStudent({});
      return;
    }

    const prevMap = prevEffectiveStatusRef.current;
    const newlyMarkedIds: string[] = [];

    for (const [stuId, nextStatus] of Object.entries(effectiveStudentMap)) {
      const prevStatus = prevMap[stuId];
      if (prevStatus !== nextStatus && (nextStatus === 'Present' || nextStatus === 'Absent')) {
        newlyMarkedIds.push(stuId);
      }
    }

    prevEffectiveStatusRef.current = { ...effectiveStudentMap };
    if (newlyMarkedIds.length === 0) return;

    const seqUpdates: Record<string, number> = {};
    newlyMarkedIds.forEach(id => {
      const nextSeq = (markTransitionSeqRef.current[id] || 0) + 1;
      markTransitionSeqRef.current[id] = nextSeq;
      seqUpdates[id] = nextSeq;
    });

    setRecentMarkSeqByStudent(prev => ({ ...prev, ...seqUpdates }));
    setActiveRowEntrySeqByStudent(prev => ({ ...prev, ...seqUpdates }));

    const timer = window.setTimeout(() => {
      setActiveRowEntrySeqByStudent(prev => {
        const next = { ...prev };
        let changed = false;
        newlyMarkedIds.forEach(id => {
          if (next[id] === seqUpdates[id]) {
            delete next[id];
            changed = true;
          }
        });
        return changed ? next : prev;
      });
    }, 240);

    return () => window.clearTimeout(timer);
  }, [dailyContextKey, effectiveStudentMap]);

  const dailySummaryCounts = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;
    let leave = 0;
    let pending = 0;
    classStudents.forEach(s => {
      const st = effectiveStudentMap[s.id];
      if (st === 'Present') present++;
      else if (st === 'Absent') absent++;
      else if (st === 'Late') late++;
      else if (st === 'Leave') leave++;
      else pending++;
    });
    return {
      total: classStudents.length,
      present,
      absent,
      late,
      leave,
      pending,
    };
  }, [classStudents, effectiveStudentMap]);

  const unsavedStudentEdits = Object.keys(draftStudentMap).length;

  const filteredDailyStudents = useMemo(() => {
    const q = dailySearch.trim().toLowerCase();
    return classStudents.filter(s => {
      const st = effectiveStudentMap[s.id];
      if (dailyStatusFilter === 'Pending' && st !== undefined) return false;
      if (dailyStatusFilter !== 'All' && dailyStatusFilter !== 'Pending' && st !== dailyStatusFilter) {
        return false;
      }
      if (q) {
        const hay = `${s.nameEn} ${s.nameBn} ${s.studentId} ${s.rollNumber}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [classStudents, effectiveStudentMap, dailyStatusFilter, dailySearch]);

  const existingTeacherDoc = useMemo(
    () => teacherAttendance.find(a => a.date === date),
    [teacherAttendance, date]
  );
  const [draftTeacherMap, setDraftTeacherMap] = useState<Record<string, AttendanceStatus>>({});
  useEffect(() => {
    setDraftTeacherMap({});
  }, [date]);

  const effectiveTeacherMap = useMemo(() => {
    const base: Record<string, AttendanceStatus | undefined> = {};
    staff.forEach(s => {
      base[s.id] = draftTeacherMap[s.id] ?? existingTeacherDoc?.records[s.id];
    });
    return base;
  }, [staff, draftTeacherMap, existingTeacherDoc]);

  const handleManualSync = async () => {
    setSyncingNow(true);
    try {
      await syncServerAttendanceToLocal();
      onChanged();
      onNotice(tr(lang, 'সার্ভার থেকে শিক্ষার্থী ও হাজিরার তথ্য সিঙ্ক হয়েছে।', 'Synced students & attendance from server.'));
    } finally {
      setSyncingNow(false);
    }
  };

  const handleSaveStudentAttendance = async () => {
    const id = `${date}__${selectedClass}__${selectedSection}`;
    const cleanRecords: Record<string, AttendanceStatus> = {};
    classStudents.forEach(s => {
      const st = effectiveStudentMap[s.id];
      if (st) cleanRecords[s.id] = st;
    });
    if (Object.keys(cleanRecords).length === 0) {
      onNotice(
        tr(
          lang,
          'সংরক্ষণের আগে অন্তত একজন শিক্ষার্থীর উপস্থিতি নির্বাচন করুন বা "বাকিদের উপস্থিত দিন" চাপুন।',
          'Mark at least one student (or use "Mark Remaining Present") before saving.'
        )
      );
      return;
    }
    const doc: StudentAttendanceRecord = {
      id,
      date,
      className: selectedClass,
      sectionName: selectedSection,
      academicYear,
      records: cleanRecords,
      markedBy: currentUser.username,
      updatedAt: new Date().toISOString(),
    };
    await erpDb.studentAttendance.put(doc);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'Attendance',
      targetId: id,
      summary: `Saved attendance for ${selectedClass}-${selectedSection} on ${date} (${Object.keys(cleanRecords).length} marked)`,
    });
    setDraftStudentMap({});
    onChanged();
    onNotice(tr(lang, 'শিক্ষার্থী উপস্থিতি সংরক্ষিত হয়েছে।', 'Student attendance saved.'));
  };

  const handleSaveTeacherAttendance = async () => {
    const cleanRecords: Record<string, AttendanceStatus> = {};
    staff.forEach(s => {
      const st = effectiveTeacherMap[s.id];
      if (st) cleanRecords[s.id] = st;
    });
    if (Object.keys(cleanRecords).length === 0) {
      onNotice(tr(lang, 'অন্তত একজন শিক্ষকের উপস্থিতি নির্বাচন করুন।', 'Mark at least one staff member before saving.'));
      return;
    }
    const doc: TeacherAttendanceRecord = {
      id: date,
      date,
      records: cleanRecords,
      markedBy: currentUser.username,
      updatedAt: new Date().toISOString(),
    };
    await erpDb.teacherAttendance.put(doc);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'TeacherAttendance',
      targetId: date,
      summary: `Marked teacher attendance on ${date}`,
    });
    setDraftTeacherMap({});
    onChanged();
    onNotice(tr(lang, 'শিক্ষক উপস্থিতি সংরক্ষিত হয়েছে।', 'Teacher attendance saved.'));
  };

  // Student History selection & date-by-date aggregation
  const historyStudentPool = useMemo(() => {
    const q = toAsciiDigits(historySearch).trim().toLowerCase();
    return mergedStudents
      .filter(s => s.status === 'Active')
      .filter(s => {
        if (!q) return true;
        const searchable = toAsciiDigits(
          `${s.nameEn} ${s.nameBn} ${s.studentId} ${s.admissionNo || ''} ${s.rollNumber} ${s.className} ${s.sectionName}`
        ).toLowerCase();
        return searchable.includes(q);
      })
      .sort((a, b) => {
        if (q) {
          const aExact =
            toAsciiDigits(a.studentId || '').trim().toLowerCase() === q ||
            toAsciiDigits(a.rollNumber || '').trim().toLowerCase() === q;
          const bExact =
            toAsciiDigits(b.studentId || '').trim().toLowerCase() === q ||
            toAsciiDigits(b.rollNumber || '').trim().toLowerCase() === q;
          if (aExact !== bExact) return aExact ? -1 : 1;
        }
        const clsCmp = a.className.localeCompare(b.className);
        if (clsCmp !== 0) return clsCmp;
        return Number(a.rollNumber || 9999) - Number(b.rollNumber || 9999);
      });
  }, [mergedStudents, historySearch]);

  useEffect(() => {
    if (historySearch.trim() && historyStudentPool.length > 0) {
      const stillInPool = historyStudentPool.some(s => s.id === historyStudentId);
      if (!stillInPool) {
        setHistoryStudentId(historyStudentPool[0].id);
      }
    }
  }, [historySearch, historyStudentPool, historyStudentId]);

  const selectedHistoryStudent = useMemo(() => {
    if (historyStudentPool.length === 0) return null;
    if (historyStudentId) {
      const foundInPool = historyStudentPool.find(s => s.id === historyStudentId);
      if (foundInPool) return foundInPool;
    }
    if (historySearch.trim()) {
      return historyStudentPool[0];
    }
    const firstClassStu = classStudents.find(cs => historyStudentPool.some(p => p.id === cs.id));
    return firstClassStu || historyStudentPool[0] || null;
  }, [historyStudentId, historyStudentPool, historySearch, classStudents]);

  const openStudentHistory = (stu: StudentRecord) => {
    setHistorySearch('');
    setHistoryStudentId(stu.id);
    setActiveTab('history');
  };

  const studentHistoryAllLogs = useMemo((): StudentDayLogRow[] => {
    if (!selectedHistoryStudent) return [];
    const byDate = new Map<string, StudentDayLogRow>();
    const updatedAtByDate = new Map<string, string>();

    const formatDay = (iso: string) => {
      const d = new Date(`${iso}T12:00:00Z`);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    };

    for (const doc of studentAttendance) {
      const st = doc.records?.[selectedHistoryStudent.id];
      if (!st) continue;
      byDate.set(doc.date, {
        date: doc.date,
        dayName: formatDay(doc.date),
        status: st,
        method: 'Manual',
        sessionLabel: `${doc.className} (${doc.sectionName})`,
      });
      updatedAtByDate.set(doc.date, doc.updatedAt || '');
    }

    const matchingScans = qrLogs
      .filter(
        l =>
          l.studentDbId === selectedHistoryStudent.id ||
          (selectedHistoryStudent.studentId &&
            l.studentId.trim().toLowerCase() === selectedHistoryStudent.studentId.trim().toLowerCase())
      )
      .sort((a, b) => a.scannedAtIso.localeCompare(b.scannedAtIso));

    for (const log of matchingScans) {
      const prev = byDate.get(log.date);
      const regUpdatedAt = updatedAtByDate.get(log.date) || '';
      if (prev && regUpdatedAt && log.scannedAtIso < regUpdatedAt) {
        continue;
      }
      const method = getCaptureMethodLabel(log);
      byDate.set(log.date, {
        date: log.date,
        dayName: formatDay(log.date),
        status: log.status,
        scanTime: log.scanTime,
        method,
        sessionLabel: log.periodIndex ? `${log.sessionType} (P${log.periodIndex})` : log.sessionType,
        remarks: log.correctionReason || prev?.remarks,
      });
      updatedAtByDate.set(log.date, log.scannedAtIso);
    }

    return Array.from(byDate.values())
      .filter(row => (historyScope === 'month' ? row.date.startsWith(historyMonth) : true))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [selectedHistoryStudent, studentAttendance, qrLogs, historyScope, historyMonth]);

  const studentHistoryStats = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;
    let leave = 0;
    studentHistoryAllLogs.forEach(r => {
      if (r.status === 'Present') present++;
      else if (r.status === 'Absent') absent++;
      else if (r.status === 'Late') late++;
      else if (r.status === 'Leave') leave++;
    });
    const total = present + absent + late + leave;
    const pct = total > 0 ? Math.round(((present + late) / total) * 100) : 0;
    return { present, absent, late, leave, total, pct };
  }, [studentHistoryAllLogs]);

  const filteredHistoryRows = useMemo(() => {
    if (historyStatusFilter === 'All') return studentHistoryAllLogs;
    return studentHistoryAllLogs.filter(r => r.status === historyStatusFilter);
  }, [studentHistoryAllLogs, historyStatusFilter]);

  const historyCalendarCells = useMemo(() => {
    const [yrStr, moStr] = historyMonth.split('-');
    const yr = Number(yrStr);
    const mo = Number(moStr);
    if (!yr || !mo) return [];
    const firstDayWeekday = new Date(Date.UTC(yr, mo - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    const rowByDate = new Map<string, StudentDayLogRow>();
    studentHistoryAllLogs.forEach(r => rowByDate.set(r.date, r));

    const cells: Array<{ dayNum: number | null; iso?: string; record?: StudentDayLogRow }> = [];
    for (let i = 0; i < firstDayWeekday; i++) {
      cells.push({ dayNum: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${yrStr}-${moStr}-${String(d).padStart(2, '0')}`;
      cells.push({ dayNum: d, iso, record: rowByDate.get(iso) });
    }
    return cells;
  }, [historyMonth, studentHistoryAllLogs]);

  // Summary calculation for Monthly / Quarterly / Annual student attendance
  const studentReportRows = useMemo(() => {
    const year = reportMonth.slice(0, 4);
    const monthNum = Number(reportMonth.slice(5, 7));
    const qStart = Math.floor((monthNum - 1) / 3) * 3 + 1;
    const matchesPeriod = (d: string) => {
      if (reportPeriod === 'monthly') return d.startsWith(reportMonth);
      if (reportPeriod === 'quarterly') {
        const y = d.slice(0, 4);
        const m = Number(d.slice(5, 7));
        return y === year && m >= qStart && m < qStart + 3;
      }
      return d.startsWith(year);
    };

    const relevantDocs = studentAttendance.filter(
      a =>
        matchesClassSection(a.className, a.sectionName, selectedClass, selectedSection) &&
        matchesPeriod(a.date)
    );
    const relevantScans = qrLogs
      .filter(
        l =>
          matchesClassSection(l.className, l.sectionName, selectedClass, selectedSection) &&
          matchesPeriod(l.date)
      )
      .sort((a, b) => a.scannedAtIso.localeCompare(b.scannedAtIso));

    return classStudents.map(stu => {
      const statusByDate = new Map<string, AttendanceStatus>();
      relevantDocs.forEach(doc => {
        const st = doc.records[stu.id];
        if (st) statusByDate.set(doc.date, st);
      });
      relevantScans.forEach(log => {
        if (
          log.studentDbId === stu.id ||
          (stu.studentId &&
            log.studentId.trim().toLowerCase() === stu.studentId.trim().toLowerCase())
        ) {
          statusByDate.set(log.date, log.status);
        }
      });

      let present = 0,
        absent = 0,
        late = 0,
        leave = 0;
      statusByDate.forEach(st => {
        if (st === 'Present') present++;
        else if (st === 'Absent') absent++;
        else if (st === 'Late') late++;
        else if (st === 'Leave') leave++;
      });
      const total = present + absent + late + leave;
      const pct = total > 0 ? Math.round(((present + late) / total) * 100) : 0;
      return { stu, present, absent, late, leave, total, pct };
    });
  }, [studentAttendance, qrLogs, selectedClass, selectedSection, reportPeriod, reportMonth, classStudents]);

  const teacherReportRows = useMemo(() => {
    const year = reportMonth.slice(0, 4);
    const relevantDocs = teacherAttendance.filter(a =>
      reportPeriod === 'annual' ? a.date.startsWith(year) : a.date.startsWith(reportMonth)
    );
    return staff.map(stf => {
      let present = 0,
        absent = 0,
        late = 0,
        leave = 0;
      relevantDocs.forEach(doc => {
        const st = doc.records[stf.id];
        if (st === 'Present') present++;
        else if (st === 'Absent') absent++;
        else if (st === 'Late') late++;
        else if (st === 'Leave') leave++;
      });
      const total = present + absent + late + leave;
      const pct = total > 0 ? Math.round(((present + late) / total) * 100) : 0;
      return { staff: stf, present, absent, late, leave, total, pct };
    });
  }, [teacherAttendance, staff, reportPeriod, reportMonth]);

  return (
    <div className="space-y-4">
      {/* Unified Header & 4 Single-Line Navigation Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-[#145343] dark:text-emerald-400 shrink-0" />
              <span>{tr(lang, 'উপস্থিতি ও স্মার্ট স্ক্যানার', 'Attendance & Scanners')}</span>
            </h2>
            <p className="text-xs text-stone-500 dark:text-slate-400">
              {tr(
                lang,
                'দৈনিক হাজিরা রেজিস্টার, QR ও ID ক্যামেরা স্ক্যানার, ইতিহাস ও রিপোর্ট',
                'Daily attendance register, QR & ID camera scanners, student history & reports'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={syncingNow}
            className="lg:hidden px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-stone-700 dark:text-slate-200 flex items-center gap-1 shrink-0"
            title={tr(lang, 'সার্ভার থেকে সিঙ্ক করুন', 'Sync from server')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
            <span>{tr(lang, 'সিঙ্ক', 'Sync')}</span>
          </button>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-xs shrink-0">
            {([
              ['daily', ClipboardCheck, tr(lang, 'দৈনিক হাজিরা', 'Daily Register')],
              ['scanner', ScanLine, tr(lang, 'স্মার্ট স্ক্যানার', 'Smart Scanner')],
              ['history', History, tr(lang, 'শিক্ষার্থীর ইতিহাস', 'Student History')],
              ['reports', BarChart3, tr(lang, 'রিপোর্ট', 'Reports')],
            ] as const).map(([key, Icon, lbl]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`px-3 py-1.5 rounded-lg font-semibold transition flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  activeTab === key
                    ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                    : 'text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{lbl}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={syncingNow}
            className="hidden lg:inline-flex px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-xs font-semibold text-stone-700 dark:text-slate-200 items-center gap-1.5 whitespace-nowrap shrink-0"
            title={tr(lang, 'সার্ভার থেকে শিক্ষার্থী ও স্ক্যান সিঙ্ক করুন', 'Sync students & scans from server')}
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#145343] dark:text-emerald-400 ${syncingNow ? 'animate-spin' : ''}`} />
            <span>{tr(lang, 'সিঙ্ক করুন', 'Sync')}</span>
          </button>
        </div>
      </div>

      {/* UNIFIED SMART SCANNER HUB (QR + ID CAMERA OCR) */}
      {activeTab === 'scanner' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="text-xs">
              <span className="font-bold text-stone-900 dark:text-white">
                {tr(lang, 'স্ক্যানিং মোড নির্বাচন করুন:', 'Select Scanner Mode:')}
              </span>
              <span className="ml-2 text-stone-500 dark:text-slate-400">
                {tr(
                  lang,
                  'স্ক্যান করার সাথে সাথে দৈনিক হাজিরা ও ড্যাশবোর্ডে সেভ হবে।',
                  'All scans automatically save to Daily Register & Dashboard.'
                )}
              </span>
            </div>
            <div className="flex items-center gap-1.5 p-1 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-xs self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setScannerMode('qr')}
                className={`px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 whitespace-nowrap transition ${
                  scannerMode === 'qr'
                    ? 'bg-[#145343] text-white'
                    : 'text-stone-600 dark:text-slate-300 hover:text-stone-900'
                }`}
              >
                <ScanLine className="w-3.5 h-3.5" />
                <span>{tr(lang, 'QR কোড স্ক্যানার', 'QR Code Scanner')}</span>
              </button>
              <button
                type="button"
                onClick={() => setScannerMode('ocr')}
                className={`px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 whitespace-nowrap transition ${
                  scannerMode === 'ocr'
                    ? 'bg-[#145343] text-white'
                    : 'text-stone-600 dark:text-slate-300 hover:text-stone-900'
                }`}
              >
                <ScanText className="w-3.5 h-3.5" />
                <span>{tr(lang, 'ID কাগজ ক্যামেরা (OCR)', 'ID Paper Camera (OCR)')}</span>
              </button>
              <button
                type="button"
                onClick={() => setScannerMode('face')}
                className={`px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 whitespace-nowrap transition ${
                  scannerMode === 'face'
                    ? 'bg-[#145343] text-white'
                    : 'text-stone-600 dark:text-slate-300 hover:text-stone-900'
                }`}
              >
                <ScanFace className="w-3.5 h-3.5" />
                <span>{tr(lang, 'AI ফেস রিকগনিশন', 'AI Face Recognition')}</span>
              </button>
            </div>
          </div>

          {scannerMode === 'qr' ? (
            <SmartQrScannerModule
              lang={lang}
              profile={profile}
              students={mergedStudents}
              classes={classes}
              periodTimings={periodTimings}
              academicYear={academicYear}
              currentUser={currentUser}
              cloudCanEdit={cloudCanEdit}
              studentAttendance={studentAttendance}
              onOpenCloudLogin={onOpenCloudLogin}
              onChanged={onChanged}
              onNotice={onNotice}
            />
          ) : scannerMode === 'ocr' ? (
            <SmartOcrScannerModule
              lang={lang}
              profile={profile}
              students={mergedStudents}
              classes={classes}
              periodTimings={periodTimings}
              academicYear={academicYear}
              currentUser={currentUser}
              cloudCanEdit={cloudCanEdit}
              studentAttendance={studentAttendance}
              onOpenCloudLogin={onOpenCloudLogin}
              onChanged={onChanged}
              onNotice={onNotice}
            />
          ) : (
            <SmartFaceAttendanceModule
              lang={lang}
              profile={profile}
              students={mergedStudents}
              staff={staff}
              classes={classes}
              academicYear={academicYear}
              currentUser={currentUser}
              cloudCanEdit={cloudCanEdit}
              onOpenCloudLogin={onOpenCloudLogin}
              onChanged={onChanged}
              onNotice={onNotice}
            />
          )}
        </div>
      )}

      {/* DAILY REGISTER (STUDENTS OR TEACHERS) */}
      {activeTab === 'daily' && (
        <div className="space-y-3.5">
          {/* Unified Controls Bar: Date + Students/Teachers Switch + Class & Section */}
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center p-0.5 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setDailyEntity('students')}
                  className={`px-2.5 py-1.5 rounded-md font-semibold flex items-center gap-1 whitespace-nowrap ${
                    dailyEntity === 'students'
                      ? 'bg-[#145343] text-white'
                      : 'text-stone-600 dark:text-slate-300'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'শিক্ষার্থী', 'Students')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDailyEntity('teachers')}
                  className={`px-2.5 py-1.5 rounded-md font-semibold flex items-center gap-1 whitespace-nowrap ${
                    dailyEntity === 'teachers'
                      ? 'bg-[#145343] text-white'
                      : 'text-stone-600 dark:text-slate-300'
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'শিক্ষক ও স্টাফ', 'Teachers')}</span>
                </button>
              </div>

              <input
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums"
              />

              {dailyEntity === 'students' && (
                <>
                  <select
                    value={selectedClass}
                    onChange={e => {
                      const c = availableClasses.find(x => normClass(x.name) === normClass(e.target.value));
                      setUserPickedClass(true);
                      setSelectedClass(c?.name || e.target.value);
                      setSelectedSection(c?.sections[0]?.name || 'Section A');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  >
                    {availableClasses.map(c => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={selectedSection}
                    onChange={e => {
                      setUserPickedClass(true);
                      setSelectedSection(e.target.value);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {(classObj?.sections || [{ id: 'a', name: 'Section A' }]).map(s => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>

            {dailyEntity === 'students' && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setScannerMode('qr');
                    setActiveTab('scanner');
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'QR স্ক্যান', 'QR Scan')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScannerMode('ocr');
                    setActiveTab('scanner');
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-emerald-700 text-emerald-800 dark:text-emerald-300 dark:border-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ScanText className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'ID ক্যামেরা', 'ID Camera')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScannerMode('face');
                    setActiveTab('scanner');
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ScanFace className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'AI ফেস', 'AI Face')}</span>
                </button>
              </div>
            )}
          </div>

          {dailyEntity === 'students' ? (
            <>
              {/* Active Scans & Enrolled Class Quick Switcher */}
              {(dateActivityBuckets.length > 0 || enrolledClassBuckets.length > 0) && (
                <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] px-3 py-2.5 space-y-2 text-xs">
                  {dateActivityBuckets.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-emerald-800 dark:text-emerald-300 mr-1">
                        {tr(lang, `${date} স্ক্যান/হাজিরা:`, `Scans on ${date}:`)}
                      </span>
                      {dateActivityBuckets.map(b => {
                        const isActive = matchesClassSection(b.className, b.sectionName, selectedClass, selectedSection);
                        const parts = [
                          b.present > 0 ? `${formatNum(b.present, lang)} Present` : '',
                          b.late > 0 ? `${formatNum(b.late, lang)} Late` : '',
                          b.absent > 0 ? `${formatNum(b.absent, lang)} Absent` : '',
                          b.leave > 0 ? `${formatNum(b.leave, lang)} Leave` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        return (
                          <button
                            key={`${b.className}-${b.sectionName}`}
                            type="button"
                            onClick={() => {
                              setUserPickedClass(true);
                              setSelectedClass(b.className);
                              setSelectedSection(b.sectionName);
                            }}
                            className={`px-2.5 py-1 rounded-lg font-semibold border transition whitespace-nowrap ${
                              isActive
                                ? 'bg-[#145343] text-white border-[#145343]'
                                : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                            }`}
                          >
                            {b.className} ({b.sectionName}) · {parts}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {enrolledClassBuckets.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-stone-500 dark:text-slate-400 mr-1">
                        {tr(lang, 'শিক্ষার্থী আছে:', 'Classes with students:')}
                      </span>
                      {enrolledClassBuckets.map(c => {
                        const isActive = matchesClassSection(c.className, c.sectionName, selectedClass, selectedSection);
                        return (
                          <button
                            key={`${c.className}-${c.sectionName}`}
                            type="button"
                            onClick={() => {
                              setUserPickedClass(true);
                              setSelectedClass(c.className);
                              setSelectedSection(c.sectionName);
                            }}
                            className={`px-2 py-0.5 rounded-md font-medium border transition whitespace-nowrap ${
                              isActive
                                ? 'border-[#145343] bg-[#eef5f2] dark:bg-emerald-950/40 text-[#145343] dark:text-emerald-300 font-bold'
                                : 'border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            {c.className} ({c.sectionName}) · {formatNum(c.count, lang)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Compact 6-Column / 3x2 Summary Strip */}
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {[
                  { key: 'All' as const, label: tr(lang, 'মোট', 'Total'), val: dailySummaryCounts.total, cls: 'text-stone-900 dark:text-white' },
                  { key: 'Present' as const, label: tr(lang, 'উপস্থিত', 'Present'), val: dailySummaryCounts.present, cls: 'text-emerald-700 dark:text-emerald-400' },
                  { key: 'Late' as const, label: tr(lang, 'বিলম্ব', 'Late'), val: dailySummaryCounts.late, cls: 'text-amber-700 dark:text-amber-400' },
                  { key: 'Absent' as const, label: tr(lang, 'অনুপস্থিত', 'Absent'), val: dailySummaryCounts.absent, cls: 'text-rose-700 dark:text-rose-400' },
                  { key: 'Leave' as const, label: tr(lang, 'ছুটি', 'Leave'), val: dailySummaryCounts.leave, cls: 'text-sky-700 dark:text-sky-400' },
                  { key: 'Pending' as const, label: tr(lang, 'অচিহ্নিত', 'Pending'), val: dailySummaryCounts.pending, cls: 'text-stone-500 dark:text-slate-400' },
                ].map(item => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setDailyStatusFilter(item.key)}
                    className={`text-left rounded-xl border px-3 py-2 transition ${
                      dailyStatusFilter === item.key
                        ? 'border-[#145343] dark:border-emerald-500 bg-[#eef5f2]/70 dark:bg-emerald-950/30 ring-1 ring-[#145343]/25'
                        : 'border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] hover:border-stone-300'
                    }`}
                  >
                    <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400 truncate">{item.label}</div>
                    <div className={`text-lg sm:text-xl font-bold font-mono tabular-nums mt-0.5 ${item.cls}`}>
                      {formatNum(item.val, lang)}
                    </div>
                  </button>
                ))}
              </div>

              {/* Student List Container */}
              <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 sm:p-4 space-y-3">
                {/* Search + Bulk Actions + Save */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={dailySearch}
                      onChange={e => setDailySearch(e.target.value)}
                      placeholder={tr(lang, 'নাম, রোল বা ID খুঁজুন...', 'Search name, roll or ID...')}
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-900"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, AttendanceStatus> = { ...draftStudentMap };
                        classStudents.forEach(s => {
                          if (!effectiveStudentMap[s.id]) next[s.id] = 'Present';
                        });
                        setDraftStudentMap(next);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 font-semibold flex items-center gap-1 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'বাকিরা উপস্থিত', 'Rest Present')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, AttendanceStatus> = { ...draftStudentMap };
                        classStudents.forEach(s => {
                          if (!effectiveStudentMap[s.id]) next[s.id] = 'Absent';
                        });
                        setDraftStudentMap(next);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 font-semibold flex items-center gap-1 whitespace-nowrap"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'বাকিরা অনুপস্থিত', 'Rest Absent')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveStudentAttendance}
                      className="px-3.5 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {unsavedStudentEdits > 0
                          ? tr(lang, `সেভ (${formatNum(unsavedStudentEdits, lang)})`, `Save (${unsavedStudentEdits})`)
                          : tr(lang, 'হাজিরা সেভ করুন', 'Save')}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Mobile Card List (< md) — Thumb-friendly, zero horizontal cram */}
                <div className="md:hidden space-y-2.5">
                  {filteredDailyStudents.map(stu => {
                    const status = effectiveStudentMap[stu.id];
                    const scanLog = liveScanLogByStudentId[stu.id];
                    const isDraft = Boolean(draftStudentMap[stu.id]);
                    const entrySeq = activeRowEntrySeqByStudent[stu.id];
                    const badgeSeq = recentMarkSeqByStudent[stu.id] || 0;
                    const rowEntryAnimCls =
                      entrySeq && (status === 'Present' || status === 'Absent')
                        ? entrySeq % 2 === 0
                          ? 'animate-attendance-record-entry-a'
                          : 'animate-attendance-record-entry-b'
                        : '';
                    return (
                      <div
                        key={stu.id}
                        className={`rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/50 dark:bg-slate-900/50 p-3 space-y-2.5 transition-colors duration-150 ${rowEntryAnimCls}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {stu.photoDataUrl ? (
                              <img
                                src={stu.photoDataUrl}
                                alt={stu.nameEn}
                                className="w-10 h-10 rounded-full object-cover object-top border border-stone-200 dark:border-slate-700 shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-full bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-300 flex items-center justify-center font-bold shrink-0">
                                {(stu.nameEn || stu.nameBn || 'S')[0]}
                              </div>
                            )}
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => openStudentHistory(stu)}
                                className="text-xs font-bold text-stone-900 dark:text-white text-left truncate block max-w-[190px]"
                              >
                                {lang === 'bn' ? stu.nameBn || stu.nameEn : stu.nameEn}
                              </button>
                              <div className="text-[11px] font-mono text-stone-500 tabular-nums">
                                Roll #{formatNum(stu.rollNumber || '-', lang)} · ID: {stu.studentId}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => openStudentHistory(stu)}
                            className="px-2 py-1 rounded-md border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-semibold text-stone-700 dark:text-slate-200 flex items-center gap-1 shrink-0"
                          >
                            <History className="w-3 h-3 text-[#145343] dark:text-emerald-400" />
                            <span>{tr(lang, 'ইতিহাস', 'Dates')}</span>
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span
                            key={
                              badgeSeq > 0 && (status === 'Present' || status === 'Absent')
                                ? `${stu.id}-${badgeSeq}`
                                : stu.id
                            }
                            className={`inline-block px-2 py-0.5 rounded-md font-bold border ${getStatusSoftBadgeClass(status)} ${
                              badgeSeq > 0 && (status === 'Present' || status === 'Absent')
                                ? 'animate-attendance-entry'
                                : ''
                            }`}
                          >
                            {getStatusLabel(lang, status)}
                          </span>
                          {scanLog && (
                            <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 font-mono text-[10px] text-stone-600 dark:text-slate-300 inline-flex items-center gap-1">
                              <Clock className="w-2.5 h-2.5" />
                              {getCaptureMethodLabel(scanLog)} · {scanLog.scanTime}
                            </span>
                          )}
                          {isDraft && (
                            <span className="text-[10px] font-semibold text-amber-600">
                              ({tr(lang, 'অসংরক্ষিত', 'Unsaved')})
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-4 gap-1.5">
                          {(['Present', 'Absent', 'Late', 'Leave'] as AttendanceStatus[]).map(st => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => setDraftStudentMap(prev => ({ ...prev, [stu.id]: st }))}
                              className={`min-h-[36px] rounded-lg text-[11px] font-bold border transition-all duration-150 ease-out active:scale-[0.97] ${
                                status === st
                                  ? getStatusBadgeClass(st)
                                  : 'bg-white dark:bg-slate-800 text-stone-600 dark:text-slate-300 border-stone-200 dark:border-slate-700'
                              }`}
                            >
                              {st}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {filteredDailyStudents.length === 0 && (
                    <div className="p-6 text-center text-xs text-stone-500 space-y-2">
                      <p>
                        {classStudents.length === 0
                          ? tr(
                              lang,
                              `${selectedClass} (${selectedSection})-এ কোনো শিক্ষার্থী পাওয়া যায়নি।`,
                              `No students found in ${selectedClass} (${selectedSection}).`
                            )
                          : tr(lang, 'এই ফিল্টারে কোনো শিক্ষার্থী পাওয়া যায়নি।', 'No students match your current filter.')}
                      </p>
                      {classStudents.length === 0 && (
                        <button
                          type="button"
                          onClick={() => void handleManualSync()}
                          className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold inline-flex items-center gap-1.5"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                          <span>{tr(lang, 'সার্ভার থেকে সিঙ্ক করুন', 'Sync Students From Server')}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                        <th className="p-2">{tr(lang, 'রোল', 'Roll')}</th>
                        <th className="p-2">{tr(lang, 'শিক্ষার্থীর নাম', 'Student')}</th>
                        <th className="p-2">{tr(lang, 'বর্তমান অবস্থা ও সময়', 'Current Status & Scan')}</th>
                        <th className="p-2">{tr(lang, 'উপস্থিতি নির্বাচন', 'Mark Attendance')}</th>
                        <th className="p-2 text-right">{tr(lang, 'ইতিহাস', 'History')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                      {filteredDailyStudents.map(stu => {
                        const status = effectiveStudentMap[stu.id];
                        const scanLog = liveScanLogByStudentId[stu.id];
                        const isDraft = Boolean(draftStudentMap[stu.id]);
                        const entrySeq = activeRowEntrySeqByStudent[stu.id];
                        const badgeSeq = recentMarkSeqByStudent[stu.id] || 0;
                        const rowEntryAnimCls =
                          entrySeq && (status === 'Present' || status === 'Absent')
                            ? entrySeq % 2 === 0
                              ? 'animate-attendance-record-entry-a'
                              : 'animate-attendance-record-entry-b'
                            : '';
                        return (
                          <tr
                            key={stu.id}
                            className={`hover:bg-stone-50/70 dark:hover:bg-slate-800/30 transition-colors duration-150 ${rowEntryAnimCls}`}
                          >
                            <td className="p-2 font-mono font-bold tabular-nums">
                              #{formatNum(stu.rollNumber || '-', lang)}
                            </td>
                            <td className="p-2">
                              <div className="flex items-center gap-2.5">
                                {stu.photoDataUrl ? (
                                  <img
                                    src={stu.photoDataUrl}
                                    alt={stu.nameEn}
                                    className="w-8 h-8 rounded-full object-cover object-top border border-stone-200 dark:border-slate-700 shrink-0"
                                  />
                                ) : (
                                  <div className="w-8 h-8 rounded-full bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-300 flex items-center justify-center font-bold shrink-0">
                                    {(stu.nameEn || stu.nameBn || 'S')[0]}
                                  </div>
                                )}
                                <div>
                                  <button
                                    type="button"
                                    onClick={() => openStudentHistory(stu)}
                                    className="font-semibold text-stone-900 dark:text-white hover:text-[#145343] dark:hover:text-emerald-400 text-left"
                                  >
                                    {lang === 'bn' ? stu.nameBn || stu.nameEn : stu.nameEn}
                                  </button>
                                  <div className="text-[11px] font-mono text-stone-500">ID: {stu.studentId}</div>
                                </div>
                              </div>
                            </td>
                            <td className="p-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  key={
                                    badgeSeq > 0 && (status === 'Present' || status === 'Absent')
                                      ? `${stu.id}-${badgeSeq}`
                                      : stu.id
                                  }
                                  className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold border ${getStatusSoftBadgeClass(status)} ${
                                    badgeSeq > 0 && (status === 'Present' || status === 'Absent')
                                      ? 'animate-attendance-entry'
                                      : ''
                                  }`}
                                >
                                  {getStatusLabel(lang, status)}
                                </span>
                                {scanLog && (
                                  <span className="px-1.5 py-0.5 rounded bg-stone-100 dark:bg-slate-800 text-[10px] font-mono text-stone-600 dark:text-slate-300 inline-flex items-center gap-1">
                                    <Clock className="w-2.5 h-2.5" />
                                    {getCaptureMethodLabel(scanLog)} · {scanLog.scanTime}
                                  </span>
                                )}
                                {isDraft && (
                                  <span className="text-[10px] font-semibold text-amber-600">
                                    ({tr(lang, 'অসংরক্ষিত', 'Unsaved')})
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="p-2">
                              <div className="flex flex-wrap gap-1.5">
                                {(['Present', 'Absent', 'Late', 'Leave'] as AttendanceStatus[]).map(st => (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={() => setDraftStudentMap(prev => ({ ...prev, [stu.id]: st }))}
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-all duration-150 ease-out active:scale-[0.97] ${
                                      status === st
                                        ? getStatusBadgeClass(st)
                                        : 'bg-stone-50 dark:bg-slate-800 text-stone-600 dark:text-slate-300 border-stone-200 dark:border-slate-700 hover:bg-stone-100 dark:hover:bg-slate-700'
                                    }`}
                                  >
                                    {st}
                                  </button>
                                ))}
                              </div>
                            </td>
                            <td className="p-2 text-right">
                              <button
                                type="button"
                                onClick={() => openStudentHistory(stu)}
                                className="px-2.5 py-1 rounded-md border border-stone-200 dark:border-slate-700 hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1"
                              >
                                <History className="w-3 h-3 text-[#145343] dark:text-emerald-400" />
                                <span>{tr(lang, 'ইতিহাস', 'Dates')}</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredDailyStudents.length === 0 && (
                        <tr>
                          <td colSpan={5} className="p-6 text-center text-stone-400 space-y-2">
                            <div>
                              {classStudents.length === 0
                                ? tr(lang, 'এই শ্রেণি ও সেকশনে কোনো সক্রিয় শিক্ষার্থী নেই।', 'No active students in this class/section.')
                                : tr(lang, 'এই ফিল্টারে কোনো শিক্ষার্থী পাওয়া যায়নি।', 'No students match your current filter.')}
                            </div>
                            {classStudents.length === 0 && (
                              <button
                                type="button"
                                onClick={() => void handleManualSync()}
                                className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold inline-flex items-center gap-1.5"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                                <span>{tr(lang, 'সার্ভার থেকে সিঙ্ক করুন', 'Sync Students From Server')}</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            /* TEACHER DAILY REGISTER */
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-2 text-xs">
                <span className="font-bold">
                  {tr(lang, 'শিক্ষক ও স্টাফ দৈনিক হাজিরা', 'Daily Teacher & Staff Attendance')} · {date}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, AttendanceStatus> = { ...draftTeacherMap };
                      staff.forEach(s => {
                        if (!effectiveTeacherMap[s.id]) next[s.id] = 'Present';
                      });
                      setDraftTeacherMap(next);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 font-semibold flex items-center gap-1"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'বাকিদের উপস্থিত দিন', 'Rest Present')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveTeacherAttendance}
                    className="px-4 py-1.5 rounded-lg bg-[#145343] text-white font-bold flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" /> {tr(lang, 'সংরক্ষণ করুন', 'Save')}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="p-2">ID</th>
                      <th className="p-2">Name</th>
                      <th className="p-2">Current</th>
                      <th className="p-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {staff.map(stf => {
                      const status = effectiveTeacherMap[stf.id];
                      return (
                        <tr key={stf.id}>
                          <td className="p-2 font-mono">{stf.employeeId}</td>
                          <td className="p-2 font-semibold">{stf.name}</td>
                          <td className="p-2">
                            <span className={`px-2 py-0.5 rounded text-[11px] font-bold border ${getStatusSoftBadgeClass(status)}`}>
                              {getStatusLabel(lang, status)}
                            </span>
                          </td>
                          <td className="p-2">
                            <div className="flex flex-wrap gap-1.5">
                              {(['Present', 'Absent', 'Late', 'Leave'] as AttendanceStatus[]).map(st => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => setDraftTeacherMap(prev => ({ ...prev, [stf.id]: st }))}
                                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                                    status === st
                                      ? getStatusBadgeClass(st)
                                      : 'border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-stone-600 dark:text-slate-300'
                                  }`}
                                >
                                  {st}
                                </button>
                              ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STUDENT INDIVIDUAL ATTENDANCE HISTORY & CALENDAR */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 grid grid-cols-1 md:grid-cols-12 gap-3 text-xs items-end">
            <div className="md:col-span-4">
              <label className="block font-semibold text-stone-500 mb-1">
                {tr(lang, 'শিক্ষার্থী খুঁজুন (নাম, ID বা রোল)', 'Search Student (Name, ID or Roll)')}
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={e => setHistorySearch(e.target.value)}
                  placeholder={tr(lang, 'নাম / Student ID / রোল...', 'Type name, ID or roll...')}
                  className="w-full pl-8 pr-8 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-900"
                />
                {historySearch && (
                  <button
                    type="button"
                    onClick={() => setHistorySearch('')}
                    className="absolute right-2 top-2 p-0.5 rounded text-stone-400 hover:text-stone-700 dark:hover:text-slate-200"
                    aria-label={tr(lang, 'সার্চ মুছুন', 'Clear search')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="md:col-span-4">
              <label className="block font-semibold text-stone-500 mb-1">
                {tr(
                  lang,
                  `শিক্ষার্থী নির্বাচন করুন (${formatNum(historyStudentPool.length, lang)})`,
                  `Select Student (${historyStudentPool.length})`
                )}
              </label>
              <select
                value={selectedHistoryStudent?.id || ''}
                onChange={e => setHistoryStudentId(e.target.value)}
                disabled={historyStudentPool.length === 0}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold disabled:opacity-60"
              >
                {historyStudentPool.length === 0 ? (
                  <option value="">
                    {tr(lang, 'কোনো শিক্ষার্থী মেলেনি', 'No matching student found')}
                  </option>
                ) : (
                  historyStudentPool.map(s => (
                    <option key={s.id} value={s.id}>
                      #{s.rollNumber || '-'} · {s.nameEn} ({s.className}-{s.sectionName} · ID: {s.studentId})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block font-semibold text-stone-500 mb-1">
                {tr(lang, 'সময়কাল', 'Period')}
              </label>
              <select
                value={historyScope}
                onChange={e => setHistoryScope(e.target.value as 'month' | 'all')}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="month">{tr(lang, 'নির্দিষ্ট মাস', 'Single Month')}</option>
                <option value="all">{tr(lang, 'সকল সংরক্ষিত তারিখ', 'All Recorded Dates')}</option>
              </select>
            </div>

            {historyScope === 'month' && (
              <div className="md:col-span-2">
                <label className="block font-semibold text-stone-500 mb-1">
                  {tr(lang, 'মাস নির্বাচন', 'Month')}
                </label>
                <input
                  type="month"
                  value={historyMonth}
                  onChange={e => setHistoryMonth(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            )}
          </div>

          {!selectedHistoryStudent ? (
            <div className="animate-student-slide-down rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-10 text-center text-xs text-stone-500">
              {historySearch.trim()
                ? tr(lang, `"${historySearch}" এর সাথে মিলে এমন কোনো শিক্ষার্থী পাওয়া যায়নি।`, `No active student matched "${historySearch}".`)
                : tr(lang, 'কোনো সক্রিয় শিক্ষার্থী পাওয়া যায়নি।', 'No active students found.')}
            </div>
          ) : (
            <div key={selectedHistoryStudent.id} className="space-y-4">
              <div className="animate-student-slide-down rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-all duration-200 shadow-2xs">
                <div className="flex items-center gap-3.5">
                  {selectedHistoryStudent.photoDataUrl ? (
                    <img
                      src={selectedHistoryStudent.photoDataUrl}
                      alt={selectedHistoryStudent.nameEn}
                      className="w-14 h-16 rounded-xl object-cover object-top border border-stone-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-16 rounded-xl bg-[#145343] text-white flex items-center justify-center font-bold text-lg shrink-0">
                      {(selectedHistoryStudent.nameEn || 'S')[0]}
                    </div>
                  )}
                  <div className="space-y-0.5 text-xs">
                    <div className="text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                      <span>{selectedHistoryStudent.nameEn}</span>
                      {selectedHistoryStudent.nameBn && (
                        <span className="text-sm font-medium text-stone-500">({selectedHistoryStudent.nameBn})</span>
                      )}
                    </div>
                    <div className="font-mono text-stone-600 dark:text-slate-300">
                      ID: <strong>{selectedHistoryStudent.studentId}</strong> · Roll: <strong>#{selectedHistoryStudent.rollNumber || '-'}</strong>
                    </div>
                    <div className="text-stone-500 dark:text-slate-400">
                      {selectedHistoryStudent.className} · {selectedHistoryStudent.sectionName} · {selectedHistoryStudent.academicYear}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-5 gap-2 text-center text-xs">
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-2.5 py-2">
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">{tr(lang, 'উপস্থিত', 'Present')}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-300">{formatNum(studentHistoryStats.present, lang)}</div>
                  </div>
                  <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 px-2.5 py-2">
                    <div className="text-[11px] text-rose-700 dark:text-rose-400 font-semibold">{tr(lang, 'অনুপস্থিত', 'Absent')}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-rose-800 dark:text-rose-300">{formatNum(studentHistoryStats.absent, lang)}</div>
                  </div>
                  <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 px-2.5 py-2">
                    <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">{tr(lang, 'বিলম্ব', 'Late')}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-amber-800 dark:text-amber-300">{formatNum(studentHistoryStats.late, lang)}</div>
                  </div>
                  <div className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 px-2.5 py-2">
                    <div className="text-[11px] text-sky-700 dark:text-sky-400 font-semibold">{tr(lang, 'ছুটি', 'Leave')}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-sky-800 dark:text-sky-300">{formatNum(studentHistoryStats.leave, lang)}</div>
                  </div>
                  <div className="rounded-lg border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 px-2.5 py-2">
                    <div className="text-[11px] text-stone-500 font-semibold">{tr(lang, 'হার %', 'Rate %')}</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-[#145343] dark:text-emerald-300">{formatNum(studentHistoryStats.pct, lang)}%</div>
                  </div>
                </div>
              </div>

              <div className="animate-student-details-reveal grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {historyScope === 'month' && (
                  <div className="lg:col-span-5 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                        <CalendarDays className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                        <span>{tr(lang, 'মাসিক হাজিরা ক্যালেন্ডার', 'Monthly Attendance Calendar')} ({historyMonth})</span>
                      </h3>
                    </div>

                    <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-stone-500">
                      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
                        <div key={d} className="py-1">{d}</div>
                      ))}
                    </div>

                    <div className="grid grid-cols-7 gap-1.5">
                      {historyCalendarCells.map((cell, idx) => {
                        if (cell.dayNum === null) {
                          return <div key={`empty-${idx}`} className="h-11 rounded-lg" />;
                        }
                        const st = cell.record?.status;
                        return (
                          <div
                            key={cell.iso}
                            title={
                              cell.record
                                ? `${cell.iso}: ${cell.record.status}${cell.record.scanTime ? ` (${cell.record.scanTime})` : ''} [${cell.record.method}]`
                                : `${cell.iso}: No record`
                            }
                            className={`h-11 rounded-lg border flex flex-col items-center justify-center p-1 transition ${
                              st === 'Present'
                                ? 'bg-emerald-600 text-white border-emerald-600 font-bold'
                                : st === 'Absent'
                                ? 'bg-rose-600 text-white border-rose-600 font-bold'
                                : st === 'Late'
                                ? 'bg-amber-500 text-slate-950 border-amber-500 font-bold'
                                : st === 'Leave'
                                ? 'bg-sky-600 text-white border-sky-600 font-bold'
                                : 'bg-stone-50 dark:bg-slate-900 text-stone-600 dark:text-slate-400 border-stone-200 dark:border-slate-800'
                            }`}
                          >
                            <span className="font-mono text-xs leading-none">{cell.dayNum}</span>
                            {st && (
                              <span className="text-[9px] uppercase tracking-tight mt-0.5 opacity-95 leading-none">
                                {st === 'Present' ? 'P' : st === 'Absent' ? 'A' : st === 'Late' ? 'L' : 'LV'}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap gap-3 pt-2 border-t border-stone-100 dark:border-slate-800 text-[11px] text-stone-600 dark:text-slate-300">
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-emerald-600" /> P = Present</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-rose-600" /> A = Absent</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-amber-500" /> L = Late</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-sky-600" /> LV = Leave</span>
                    </div>
                  </div>
                )}

                <div
                  className={`${
                    historyScope === 'month' ? 'lg:col-span-7' : 'lg:col-span-12'
                  } rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3 text-xs`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {(['All', 'Present', 'Absent', 'Late', 'Leave'] as const).map(st => {
                        const cnt =
                          st === 'All'
                            ? studentHistoryStats.total
                            : st === 'Present'
                            ? studentHistoryStats.present
                            : st === 'Absent'
                            ? studentHistoryStats.absent
                            : st === 'Late'
                            ? studentHistoryStats.late
                            : studentHistoryStats.leave;
                        return (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setHistoryStatusFilter(st)}
                            className={`px-2.5 py-1 rounded-md font-semibold border ${
                              historyStatusFilter === st
                                ? 'bg-[#145343] text-white border-[#145343]'
                                : 'bg-stone-50 dark:bg-slate-900 text-stone-600 dark:text-slate-300 border-stone-200 dark:border-slate-700'
                            }`}
                          >
                            {st} ({formatNum(cnt, lang)})
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          exportRowsToExcel(
                            `Student_Attendance_${selectedHistoryStudent.studentId}_${historyScope === 'month' ? historyMonth : 'All'}`,
                            'History',
                            ['Date', 'Day', 'Status', 'Scan Time', 'Method', 'Session'],
                            filteredHistoryRows.map(r => [
                              r.date,
                              r.dayName,
                              r.status,
                              r.scanTime || '-',
                              r.method,
                              r.sessionLabel || '-',
                            ])
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" /> Excel
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          exportRowsToPdf({
                            fileName: `Student_Attendance_${selectedHistoryStudent.studentId}`,
                            title: `Attendance History — ${selectedHistoryStudent.nameEn}`,
                            subtitle: `ID: ${selectedHistoryStudent.studentId} · ${selectedHistoryStudent.className}-${selectedHistoryStudent.sectionName} · Roll ${selectedHistoryStudent.rollNumber}`,
                            headers: ['Date', 'Day', 'Status', 'Time', 'Method', 'Session'],
                            rows: filteredHistoryRows.map(r => [
                              r.date,
                              r.dayName,
                              r.status,
                              r.scanTime || '-',
                              r.method,
                              r.sessionLabel || '-',
                            ]),
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#145343] text-white font-semibold flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" /> PDF
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto max-h-[420px]">
                    <table className="w-full text-xs text-left">
                      <thead className="sticky top-0 bg-stone-50 dark:bg-slate-900">
                        <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                          <th className="p-2">{tr(lang, 'তারিখ', 'Date')}</th>
                          <th className="p-2">{tr(lang, 'বার', 'Day')}</th>
                          <th className="p-2">{tr(lang, 'অবস্থা', 'Status')}</th>
                          <th className="p-2">{tr(lang, 'সময়', 'Scan Time')}</th>
                          <th className="p-2">{tr(lang, 'পদ্ধতি', 'Method')}</th>
                          <th className="p-2">{tr(lang, 'সেশন / মন্তব্য', 'Session / Remarks')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                        {filteredHistoryRows.map(row => (
                          <tr key={row.date} className="hover:bg-stone-50/70 dark:hover:bg-slate-800/30">
                            <td className="p-2 font-mono font-semibold tabular-nums">{row.date}</td>
                            <td className="p-2 text-stone-600 dark:text-slate-300">{row.dayName}</td>
                            <td className="p-2">
                              <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${getStatusSoftBadgeClass(row.status)}`}>
                                {row.status}
                              </span>
                            </td>
                            <td className="p-2 font-mono tabular-nums text-stone-600 dark:text-slate-300">
                              {row.scanTime || '-'}
                            </td>
                            <td className="p-2">
                              <span className="px-1.5 py-0.5 rounded bg-stone-100 dark:bg-slate-800 font-mono text-[10px]">
                                {row.method}
                              </span>
                            </td>
                            <td className="p-2 text-stone-500 dark:text-slate-400">
                              {[row.sessionLabel, row.remarks].filter(Boolean).join(' · ') || '-'}
                            </td>
                          </tr>
                        ))}
                        {filteredHistoryRows.length === 0 && (
                          <tr>
                            <td colSpan={6} className="p-8 text-center text-stone-400">
                              {tr(
                                lang,
                                'নির্বাচিত সময়কালে এই শিক্ষার্থীর কোনো উপস্থিতির রেকর্ড পাওয়া যায়নি।',
                                'No attendance records found for this student in the selected range.'
                              )}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* UNIFIED SUMMARY & REPORTS (CLASS SUMMARY OR TEACHER SUMMARY) */}
      {activeTab === 'reports' && (
        <div className="space-y-3.5">
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center p-0.5 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setReportEntity('students')}
                  className={`px-2.5 py-1.5 rounded-md font-semibold flex items-center gap-1 whitespace-nowrap ${
                    reportEntity === 'students'
                      ? 'bg-[#145343] text-white'
                      : 'text-stone-600 dark:text-slate-300'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'শ্রেণি রিপোর্ট', 'Class Summary')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReportEntity('teachers')}
                  className={`px-2.5 py-1.5 rounded-md font-semibold flex items-center gap-1 whitespace-nowrap ${
                    reportEntity === 'teachers'
                      ? 'bg-[#145343] text-white'
                      : 'text-stone-600 dark:text-slate-300'
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'শিক্ষক রিপোর্ট', 'Teacher Summary')}</span>
                </button>
              </div>

              <select
                value={reportPeriod}
                onChange={e => setReportPeriod(e.target.value as 'monthly' | 'quarterly' | 'annual')}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="monthly">{tr(lang, 'মাসিক', 'Monthly')}</option>
                <option value="quarterly">{tr(lang, 'ত্রৈমাসিক', 'Quarterly')}</option>
                <option value="annual">{tr(lang, 'বার্ষিক', 'Annual')}</option>
              </select>
              <input
                type="month"
                value={reportMonth}
                onChange={e => setReportMonth(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />

              {reportEntity === 'students' && (
                <>
                  <select
                    value={selectedClass}
                    onChange={e => {
                      const c = availableClasses.find(x => normClass(x.name) === normClass(e.target.value));
                      setUserPickedClass(true);
                      setSelectedClass(c?.name || e.target.value);
                      setSelectedSection(c?.sections[0]?.name || 'Section A');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {availableClasses.map(c => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={selectedSection}
                    onChange={e => {
                      setUserPickedClass(true);
                      setSelectedSection(e.target.value);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {(classObj?.sections || [{ id: 'a', name: 'Section A' }]).map(s => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          </div>

          {reportEntity === 'students' ? (
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2 text-xs">
                <div className="font-bold">
                  {selectedClass} ({selectedSection}) — {reportPeriod.toUpperCase()} ({reportMonth})
                </div>
                <div className="no-print flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToExcel(
                        `Attendance_${selectedClass}_${selectedSection}_${reportMonth}`,
                        'Attendance',
                        ['Roll', 'Name', 'Present', 'Absent', 'Late', 'Leave', 'Total Days', 'Percentage %'],
                        studentReportRows.map(r => [
                          r.stu.rollNumber,
                          r.stu.nameEn,
                          r.present,
                          r.absent,
                          r.late,
                          r.leave,
                          r.total,
                          `${r.pct}%`,
                        ])
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> Excel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToPdf({
                        fileName: `Attendance_${selectedClass}_${reportMonth}`,
                        title: `Attendance Register — ${selectedClass} (${selectedSection})`,
                        subtitle: `${reportPeriod.toUpperCase()} · ${reportMonth}`,
                        headers: ['Roll', 'Name', 'Present', 'Absent', 'Late', 'Leave', 'Total', '%'],
                        rows: studentReportRows.map(r => [
                          r.stu.rollNumber,
                          r.stu.nameEn,
                          r.present,
                          r.absent,
                          r.late,
                          r.leave,
                          r.total,
                          `${r.pct}%`,
                        ]),
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3 py-1.5 rounded-lg border border-stone-200 flex items-center gap-1"
                  >
                    <Printer className="w-3.5 h-3.5" /> Print
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="p-2">Roll</th>
                      <th className="p-2">Name</th>
                      <th className="p-2 text-right">Present</th>
                      <th className="p-2 text-right">Absent</th>
                      <th className="p-2 text-right">Late</th>
                      <th className="p-2 text-right">Leave</th>
                      <th className="p-2 text-right">Percentage</th>
                      <th className="p-2 text-right no-print">{tr(lang, 'তারিখ তালিকা', 'Dates')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {studentReportRows.map(r => (
                      <tr key={r.stu.id} className="hover:bg-stone-50/70 dark:hover:bg-slate-800/30">
                        <td className="p-2 font-mono tabular-nums">{r.stu.rollNumber}</td>
                        <td className="p-2 font-semibold">{r.stu.nameEn}</td>
                        <td className="p-2 text-right font-mono tabular-nums text-emerald-700 font-bold">{r.present}</td>
                        <td className="p-2 text-right font-mono tabular-nums text-rose-600 font-bold">{r.absent}</td>
                        <td className="p-2 text-right font-mono tabular-nums text-amber-600 font-bold">{r.late}</td>
                        <td className="p-2 text-right font-mono tabular-nums text-sky-600 font-bold">{r.leave}</td>
                        <td className="p-2 text-right font-mono tabular-nums font-bold">{r.pct}%</td>
                        <td className="p-2 text-right no-print">
                          <button
                            type="button"
                            onClick={() => openStudentHistory(r.stu)}
                            className="px-2 py-1 rounded border border-stone-200 dark:border-slate-700 hover:bg-stone-100 dark:hover:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <UserCheck className="w-3 h-3 text-[#145343]" />
                            <span>{tr(lang, 'বিস্তারিত', 'View Dates')}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
              <div className="flex justify-between items-center text-xs">
                <span className="font-bold">{tr(lang, 'শিক্ষক উপস্থিতি পরিসংখ্যান', 'Teacher Attendance Report')}</span>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToPdf({
                      fileName: `Teacher_Attendance_${reportMonth}`,
                      title: 'Teacher & Staff Attendance Summary',
                      subtitle: `${reportPeriod.toUpperCase()} · ${reportMonth}`,
                      headers: ['ID', 'Name', 'Present', 'Absent', 'Late', 'Leave', '%'],
                      rows: teacherReportRows.map(r => [
                        r.staff.employeeId,
                        r.staff.name,
                        r.present,
                        r.absent,
                        r.late,
                        r.leave,
                        `${r.pct}%`,
                      ]),
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="p-2">ID</th>
                      <th className="p-2">Name</th>
                      <th className="p-2 text-right">Present</th>
                      <th className="p-2 text-right">Absent</th>
                      <th className="p-2 text-right">Late</th>
                      <th className="p-2 text-right">Leave</th>
                      <th className="p-2 text-right">%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {teacherReportRows.map(r => (
                      <tr key={r.staff.id}>
                        <td className="p-2 font-mono">{r.staff.employeeId}</td>
                        <td className="p-2 font-semibold">{r.staff.name}</td>
                        <td className="p-2 text-right font-mono tabular-nums text-emerald-700 font-bold">{r.present}</td>
                        <td className="p-2 text-right font-mono tabular-nums text-rose-600 font-bold">{r.absent}</td>
                        <td className="p-2 text-right font-mono tabular-nums text-amber-600 font-bold">{r.late}</td>
                        <td className="p-2 text-right font-mono tabular-nums text-sky-600 font-bold">{r.leave}</td>
                        <td className="p-2 text-right font-mono tabular-nums font-bold">{r.pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
