import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Coffee,
  CreditCard,
  DatabaseBackup,
  DoorOpen,
  Edit2,
  FileBadge,
  FileCheck2,
  FileSpreadsheet,
  GraduationCap,
  Grid,
  Home,
  MapPin,
  Pause,
  PenLine,
  Phone,
  Play,
  Radio,
  RotateCcw,
  ScanLine,
  ScanText,
  Search,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import { getBangladeshDateTime } from '../../utils/qrTokenGenerator';
import {
  AttendanceStatus,
  ErpGlobalSettings,
  ErpLanguage,
  ErpModuleId,
  ErpUserRole,
  ExamRecord,
  FeePaymentRecord,
  NoticeRecord,
  QrAttendanceLogRecord,
  SchoolProfile,
  StaffRecord,
  StudentAttendanceRecord,
  StudentRecord,
} from '../types';
import { DayOfWeek, PeriodTiming, SchoolClass } from '../../types';
import { AppState } from '../../services/storage';
import { BENGALI_DAY_NAMES, isSlotDismissed } from '../../services/scheduleTiers';
import { WorkspaceTab } from '../../components/Navbar';
import { LiveDashboardView } from '../../components/LiveDashboardView';
import { SchoolCrestLogo } from '../../components/SchoolCrestLogo';
import { useViewMode } from '../../context/ViewModeContext';

interface DashboardModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile | null;
  settings: ErpGlobalSettings | null;
  students: StudentRecord[];
  staff: StaffRecord[];
  attendance: StudentAttendanceRecord[];
  qrLogs?: QrAttendanceLogRecord[];
  feePayments: FeePaymentRecord[];
  exams: ExamRecord[];
  notices: NoticeRecord[];
  routineState: AppState;
  academicYear?: string;
  currentUser?: { username: string; role: ErpUserRole };
  onChanged?: () => void;
  onNotice?: (msg: string) => void;
  onNavigateModule: (mod: ErpModuleId) => void;
  onLaunchSmartManagement: (tab?: WorkspaceTab) => void;
}

const JS_DAY_TO_ENUM: DayOfWeek[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function parseTimeToMinutes(raw: string, minHintMinutes = 0): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase();
  const match = cleaned.match(/^(\d{1,2})[:.](\d{2})(?:\s*(AM|PM))?$/);
  if (!match) return null;
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const meridiem = match[3];
  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes < 0 || minutes > 59) return null;
  if (meridiem) {
    if (hours === 12) hours = 0;
    if (meridiem === 'PM') hours += 12;
  } else if (hours * 60 + minutes < minHintMinutes && hours < 12) {
    hours += 12;
  }
  return hours * 60 + minutes;
}

function buildPeriodWindows(periodTimings: PeriodTiming[]) {
  const sorted = [...periodTimings].sort((a, b) => a.periodIndex - b.periodIndex);
  let lastEnd = 7 * 60;
  const out: Array<{ period: PeriodTiming; startMinutes: number; endMinutes: number }> = [];
  for (const period of sorted) {
    const start = parseTimeToMinutes(period.startTime, lastEnd);
    const end = parseTimeToMinutes(period.endTime, start ?? lastEnd);
    if (start !== null && end !== null && end > start) {
      out.push({ period, startMinutes: start, endMinutes: end });
      lastEnd = end;
    }
  }
  return out;
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function extractClassOrder(cls: SchoolClass): number {
  const normalized = cls.name.toLowerCase();
  if (normalized.includes('play')) return -3;
  if (normalized.includes('nursery')) return -2;
  if (normalized.includes('kg')) return -1;
  const bnToEn = cls.name.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).trim();
  const match = bnToEn.match(/(\d+)/);
  return match ? parseInt(match[1], 10) : 99;
}

function normClassKey(val?: string): string {
  return (val || '').trim().toLowerCase();
}

function normSectionKey(val?: string): string {
  const clean = (val || '').trim().toLowerCase();
  return clean.startsWith('section ') ? clean.slice('section '.length).trim() : clean;
}

export const DashboardModule: React.FC<DashboardModuleProps> = ({
  lang,
  profile,
  settings,
  students,
  staff,
  attendance,
  qrLogs = [],
  feePayments,
  exams,
  notices,
  routineState,
  academicYear = '2026-2027',
  currentUser = { username: 'Administrator', role: 'admin' },
  onChanged,
  onNotice,
  onNavigateModule,
  onLaunchSmartManagement,
}) => {
  const { isMobileView } = useViewMode();
  const today = getBangladeshDateTime().dateIso;
  const currentMonth = today.slice(0, 7);

  // Live Clock & Routine Block Interactive State
  const [now, setNow] = useState<Date>(() => new Date());
  const [routineInspectMode, setRoutineInspectMode] = useState<'live' | 'manual'>('live');
  const [manualPeriodIndex, setManualPeriodIndex] = useState<number>(
    () => routineState.settings.periodTimings[0]?.periodIndex ?? 1
  );
  const [spotlightIndex, setSpotlightIndex] = useState(0);
  const [spotlightAuto, setSpotlightAuto] = useState(true);
  const [showFullLiveBoard, setShowFullLiveBoard] = useState(false);

  // Quick Student Attendance Summary & One-Click Mark State
  const [attPanelTab, setAttPanelTab] = useState<'quick' | 'classes' | 'scans'>('quick');
  const [quickClassFilter, setQuickClassFilter] = useState<string>('ALL');
  const [quickStatusFilter, setQuickStatusFilter] = useState<'All' | 'Pending' | AttendanceStatus>('All');
  const [quickSearch, setQuickSearch] = useState<string>('');
  const [optimisticMarks, setOptimisticMarks] = useState<Record<string, AttendanceStatus>>({});
  const [savingStudentId, setSavingStudentId] = useState<string | null>(null);
  const [recentFlashId, setRecentFlashId] = useState<string | null>(null);
  const [markingBatch, setMarkingBatch] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const activeStudents = useMemo(
    () => students.filter(s => s.status === 'Active'),
    [students]
  );

  const activeStaff = useMemo(
    () => staff.filter(s => s.employmentStatus === 'Active'),
    [staff]
  );

  /* -------------------- TODAY ATTENDANCE STATS -------------------- */
  const todayAttendanceStats = useMemo(() => {
    const statusByStudentId = new Map<string, AttendanceStatus>();
    const updatedAtByStudentId = new Map<string, string>();
    const methodByStudentId = new Map<string, 'OCR' | 'QR' | 'Manual'>();
    const studentByNormSid = new Map<string, StudentRecord>();
    const studentByDbId = new Map<string, StudentRecord>();

    activeStudents.forEach(s => {
      studentByDbId.set(s.id, s);
      const norm = s.studentId.trim().toLowerCase();
      if (norm) studentByNormSid.set(norm, s);
    });

    attendance
      .filter(a => a.date === today)
      .sort((a, b) => (a.updatedAt || '').localeCompare(b.updatedAt || ''))
      .forEach(rec => {
        Object.entries(rec.records || {}).forEach(([sid, st]) => {
          if (st) {
            statusByStudentId.set(sid, st);
            updatedAtByStudentId.set(sid, rec.updatedAt || '');
            methodByStudentId.set(sid, 'Manual');
          }
        });
      });

    const todayLogs = qrLogs
      .filter(l => l.date === today)
      .sort((a, b) => a.scannedAtIso.localeCompare(b.scannedAtIso));

    for (const log of todayLogs) {
      const matched =
        studentByDbId.get(log.studentDbId) ||
        (log.studentId ? studentByNormSid.get(log.studentId.trim().toLowerCase()) : undefined);
      const key = matched?.id || log.studentDbId;
      const existingUpdated = updatedAtByStudentId.get(key) || '';
      if (!statusByStudentId.has(key) || !existingUpdated || log.scannedAtIso >= existingUpdated) {
        statusByStudentId.set(key, log.status);
        updatedAtByStudentId.set(key, log.scannedAtIso);
        methodByStudentId.set(key, log.captureMethod === 'ocr' ? 'OCR' : log.captureMethod === 'qr' ? 'QR' : 'Manual');
      }
    }

    Object.entries(optimisticMarks).forEach(([sid, st]) => {
      if (st) {
        statusByStudentId.set(sid, st);
        methodByStudentId.set(sid, 'Manual');
      }
    });

    let present = 0;
    let late = 0;
    let absent = 0;
    let leave = 0;

    statusByStudentId.forEach(st => {
      if (st === 'Present') present++;
      else if (st === 'Late') late++;
      else if (st === 'Absent') absent++;
      else if (st === 'Leave') leave++;
    });

    const marked = present + late + absent + leave;
    const totalUniverse = activeStudents.length > 0 ? activeStudents.length : marked;
    const unmarked = Math.max(0, activeStudents.length - marked);
    const attended = present + late;
    const pct = totalUniverse > 0 ? Math.round((attended / totalUniverse) * 100) : 0;

    const classMap = new Map<
      string,
      { className: string; total: number; present: number; late: number; absent: number; leave: number }
    >();

    const countedIds = new Set<string>();
    activeStudents.forEach(s => {
      countedIds.add(s.id);
      const bucket = classMap.get(s.className) || {
        className: s.className,
        total: 0,
        present: 0,
        late: 0,
        absent: 0,
        leave: 0,
      };
      bucket.total++;
      const st = statusByStudentId.get(s.id);
      if (st === 'Present') bucket.present++;
      else if (st === 'Late') bucket.late++;
      else if (st === 'Absent') bucket.absent++;
      else if (st === 'Leave') bucket.leave++;
      classMap.set(s.className, bucket);
    });

    todayLogs.forEach(log => {
      const matched =
        studentByDbId.get(log.studentDbId) ||
        (log.studentId ? studentByNormSid.get(log.studentId.trim().toLowerCase()) : undefined);
      const key = matched?.id || log.studentDbId;
      if (countedIds.has(key)) return;
      countedIds.add(key);
      const bucket = classMap.get(log.className) || {
        className: log.className,
        total: 0,
        present: 0,
        late: 0,
        absent: 0,
        leave: 0,
      };
      bucket.total++;
      const st = statusByStudentId.get(key) || log.status;
      if (st === 'Present') bucket.present++;
      else if (st === 'Late') bucket.late++;
      else if (st === 'Absent') bucket.absent++;
      else if (st === 'Leave') bucket.leave++;
      classMap.set(log.className, bucket);
    });

    const classBreakdown = Array.from(classMap.values()).filter(
      b => b.total > 0 || b.present + b.late + b.absent + b.leave > 0
    );

    const recentScans = [...todayLogs].reverse().slice(0, 6);

    return {
      present,
      late,
      absent,
      leave,
      attended,
      marked,
      unmarked,
      total: totalUniverse,
      pct,
      classBreakdown,
      recentScans,
      statusByStudentId,
      methodByStudentId,
    };
  }, [attendance, qrLogs, activeStudents, today, optimisticMarks]);

  const quickClassOptions = useMemo(() => {
    const set = new Set<string>();
    activeStudents.forEach(s => {
      if (s.className) set.add(s.className);
    });
    return Array.from(set);
  }, [activeStudents]);

  const quickFilteredStudents = useMemo(() => {
    const q = quickSearch.trim().toLowerCase();
    return [...activeStudents]
      .filter(s => quickClassFilter === 'ALL' || normClassKey(s.className) === normClassKey(quickClassFilter))
      .filter(s => {
        const st = todayAttendanceStats.statusByStudentId.get(s.id);
        if (quickStatusFilter === 'Pending') return !st;
        if (quickStatusFilter !== 'All') return st === quickStatusFilter;
        return true;
      })
      .filter(s => {
        if (!q) return true;
        const hay = `${s.nameEn} ${s.nameBn || ''} ${s.studentId} ${s.rollNumber || ''} ${s.className} ${s.sectionName || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const clsCmp = a.className.localeCompare(b.className);
        if (clsCmp !== 0) return clsCmp;
        return Number(a.rollNumber || 9999) - Number(b.rollNumber || 9999);
      });
  }, [activeStudents, quickClassFilter, quickStatusFilter, quickSearch, todayAttendanceStats]);

  const quickPendingCount = useMemo(
    () => quickFilteredStudents.filter(s => !todayAttendanceStats.statusByStudentId.get(s.id)).length,
    [quickFilteredStudents, todayAttendanceStats]
  );

  const handleQuickMarkStudent = async (student: StudentRecord, nextStatus: 'Present' | 'Absent') => {
    setSavingStudentId(student.id);
    setRecentFlashId(student.id);
    setOptimisticMarks(prev => ({ ...prev, [student.id]: nextStatus }));
    try {
      const todayDocs = await erpDb.studentAttendance.where('date').equals(today).toArray();
      const matchedDoc = todayDocs.find(
        doc =>
          normClassKey(doc.className) === normClassKey(student.className) &&
          normSectionKey(doc.sectionName) === normSectionKey(student.sectionName)
      );
      const docId = matchedDoc?.id || `${today}__${student.className}__${student.sectionName || 'Section A'}`;
      const nowIso = new Date().toISOString();
      const nextRecords: Record<string, AttendanceStatus> = {
        ...(matchedDoc?.records || {}),
        [student.id]: nextStatus,
      };
      await erpDb.studentAttendance.put({
        id: docId,
        date: today,
        className: matchedDoc?.className || student.className,
        sectionName: matchedDoc?.sectionName || student.sectionName || 'Section A',
        academicYear: matchedDoc?.academicYear || student.academicYear || academicYear,
        records: nextRecords,
        markedBy: currentUser.username,
        updatedAt: nowIso,
      });
      await recordErpAudit({
        actorUsername: currentUser.username,
        actorRole: currentUser.role,
        action: 'update',
        module: 'Attendance',
        targetId: docId,
        summary: `Dashboard quick-marked ${student.nameEn} (${student.studentId}) as ${nextStatus} on ${today}`,
      });
      onChanged?.();
      const displayName = lang === 'bn' ? student.nameBn || student.nameEn : student.nameEn;
      onNotice?.(
        nextStatus === 'Present'
          ? tr(lang, `${displayName}-কে উপস্থিত চিহ্নিত করা হয়েছে।`, `Marked ${displayName} as Present.`)
          : tr(lang, `${displayName}-কে অনুপস্থিত চিহ্নিত করা হয়েছে।`, `Marked ${displayName} as Absent.`)
      );
    } finally {
      setSavingStudentId(null);
      setOptimisticMarks(prev => {
        const next = { ...prev };
        delete next[student.id];
        return next;
      });
      window.setTimeout(() => {
        setRecentFlashId(cur => (cur === student.id ? null : cur));
      }, 360);
    }
  };

  const handleMarkPendingPresent = async () => {
    const pendingStudents = quickFilteredStudents.filter(s => !todayAttendanceStats.statusByStudentId.get(s.id));
    if (pendingStudents.length === 0) return;
    setMarkingBatch(true);
    const optimisticPatch: Record<string, AttendanceStatus> = {};
    pendingStudents.forEach(s => {
      optimisticPatch[s.id] = 'Present';
    });
    setOptimisticMarks(prev => ({ ...prev, ...optimisticPatch }));
    try {
      const todayDocs = await erpDb.studentAttendance.where('date').equals(today).toArray();
      const grouped = new Map<string, StudentRecord[]>();
      pendingStudents.forEach(s => {
        const key = `${normClassKey(s.className)}__${normSectionKey(s.sectionName)}`;
        const arr = grouped.get(key) || [];
        arr.push(s);
        grouped.set(key, arr);
      });

      const nowIso = new Date().toISOString();
      for (const groupList of grouped.values()) {
        const sample = groupList[0];
        const matchedDoc = todayDocs.find(
          doc =>
            normClassKey(doc.className) === normClassKey(sample.className) &&
            normSectionKey(doc.sectionName) === normSectionKey(sample.sectionName)
        );
        const docId = matchedDoc?.id || `${today}__${sample.className}__${sample.sectionName || 'Section A'}`;
        const nextRecords: Record<string, AttendanceStatus> = { ...(matchedDoc?.records || {}) };
        groupList.forEach(s => {
          nextRecords[s.id] = 'Present';
        });
        await erpDb.studentAttendance.put({
          id: docId,
          date: today,
          className: matchedDoc?.className || sample.className,
          sectionName: matchedDoc?.sectionName || sample.sectionName || 'Section A',
          academicYear: matchedDoc?.academicYear || sample.academicYear || academicYear,
          records: nextRecords,
          markedBy: currentUser.username,
          updatedAt: nowIso,
        });
      }

      await recordErpAudit({
        actorUsername: currentUser.username,
        actorRole: currentUser.role,
        action: 'update',
        module: 'Attendance',
        targetId: today,
        summary: `Dashboard quick-marked ${pendingStudents.length} pending students as Present on ${today}`,
      });
      onChanged?.();
      onNotice?.(
        tr(
          lang,
          `বাকি ${formatNum(pendingStudents.length, lang)} জন শিক্ষার্থীকে উপস্থিত চিহ্নিত করা হয়েছে।`,
          `Marked ${pendingStudents.length} remaining students as Present.`
        )
      );
    } finally {
      setMarkingBatch(false);
      setOptimisticMarks({});
    }
  };

  /* -------------------- LIVE ROUTINE BLOCK COMPUTATION -------------------- */
  const subjectMap = useMemo(
    () => new Map(routineState.subjects.map(s => [s.id, s])),
    [routineState.subjects]
  );
  const teacherMap = useMemo(
    () => new Map(routineState.teachers.map(t => [t.id, t])),
    [routineState.teachers]
  );

  const periodTimings = routineState.settings.periodTimings;
  const workingDays = routineState.settings.workingDays;
  const parsedWindows = useMemo(() => buildPeriodWindows(periodTimings), [periodTimings]);

  const currentDayEnum = JS_DAY_TO_ENUM[now.getDay()];
  const isTodayWorkingDay = workingDays.includes(currentDayEnum);
  const nowSeconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const nowMinutesFloat = nowSeconds / 60;

  const liveWindow = useMemo(() => {
    if (!isTodayWorkingDay) return null;
    return parsedWindows.find(w => nowMinutesFloat >= w.startMinutes && nowMinutesFloat < w.endMinutes) || null;
  }, [isTodayWorkingDay, parsedWindows, nowMinutesFloat]);

  const nextUpcomingWindow = useMemo(() => {
    if (!isTodayWorkingDay) return null;
    return parsedWindows.find(w => w.startMinutes > nowMinutesFloat) || null;
  }, [isTodayWorkingDay, parsedWindows, nowMinutesFloat]);

  const activeDay: DayOfWeek =
    isTodayWorkingDay ? currentDayEnum : workingDays[0] || 'Sunday';

  const activePeriod = useMemo(() => {
    if (routineInspectMode === 'manual') {
      return periodTimings.find(p => p.periodIndex === manualPeriodIndex) || periodTimings[0] || null;
    }
    return liveWindow?.period || null;
  }, [routineInspectMode, liveWindow, manualPeriodIndex, periodTimings]);

  const nextTeachingPeriod = useMemo(() => {
    if (activePeriod) {
      return (
        periodTimings.find(p => p.periodIndex > activePeriod.periodIndex && !p.isBreak && !p.isLocked) ||
        null
      );
    }
    if (routineInspectMode === 'live' && nextUpcomingWindow) {
      return nextUpcomingWindow.period;
    }
    return null;
  }, [activePeriod, routineInspectMode, nextUpcomingWindow, periodTimings]);

  const routineTelemetry = useMemo(() => {
    if (routineInspectMode === 'manual' && activePeriod) {
      const win = parsedWindows.find(w => w.period.periodIndex === activePeriod.periodIndex);
      return {
        mode: activePeriod.isBreak || activePeriod.isLocked ? ('break' as const) : ('preview' as const),
        progressPct: 100,
        countdown: win ? `${Math.round(win.endMinutes - win.startMinutes)}m` : '--:--',
        subLabel: `${activePeriod.startTime} – ${activePeriod.endTime}`,
      };
    }
    if (!isTodayWorkingDay) {
      return {
        mode: 'holiday' as const,
        progressPct: 0,
        countdown: 'OFF',
        subLabel: tr(lang, 'সাপ্তাহিক ছুটি', 'Weekly Holiday'),
      };
    }
    if (liveWindow) {
      const startSec = liveWindow.startMinutes * 60;
      const endSec = liveWindow.endMinutes * 60;
      const totalSec = Math.max(1, endSec - startSec);
      const elapsed = Math.max(0, Math.min(totalSec, nowSeconds - startSec));
      const rem = Math.max(0, endSec - nowSeconds);
      const isBrk = Boolean(liveWindow.period.isBreak || liveWindow.period.isLocked);
      return {
        mode: isBrk ? ('break' as const) : ('live' as const),
        progressPct: Math.min(100, Math.max(0, (elapsed / totalSec) * 100)),
        countdown: formatCountdown(rem),
        subLabel: isBrk ? tr(lang, 'বিরতি চলছে', 'Tiffin Break') : tr(lang, 'বাকি সময়', 'Remaining'),
      };
    }
    if (nextUpcomingWindow) {
      const rem = Math.max(0, nextUpcomingWindow.startMinutes * 60 - nowSeconds);
      return {
        mode: 'upcoming' as const,
        progressPct: 0,
        countdown: formatCountdown(rem),
        subLabel: `${nextUpcomingWindow.period.label} ${tr(lang, 'শুরু হতে', 'starts in')}`,
      };
    }
    return {
      mode: 'off_hours' as const,
      progressPct: 0,
      countdown: 'DONE',
      subLabel: tr(lang, 'বিদ্যালয় সময় সমাপ্ত', 'Classes ended'),
    };
  }, [routineInspectMode, activePeriod, parsedWindows, isTodayWorkingDay, liveWindow, nextUpcomingWindow, nowSeconds, lang]);

  const orderedSections = useMemo(() => {
    const sortedClasses = [...routineState.classes].sort(
      (a, b) => extractClassOrder(a) - extractClassOrder(b)
    );
    const list: Array<{
      key: string;
      cls: SchoolClass;
      section: SchoolClass['sections'][number];
      isBreak: boolean;
      isDismissed: boolean;
      currentEntries: Array<{
        id: string;
        subjectName: string;
        subjectColor: string;
        teacherName: string;
        teacherInitials?: string;
        room?: string;
      }>;
      nextEntries: Array<{
        id: string;
        subjectName: string;
        teacherName: string;
      }>;
    }> = [];

    const isBreak = Boolean(activePeriod && (activePeriod.isBreak || activePeriod.isLocked));
    const isOffline = routineInspectMode === 'live' && (!isTodayWorkingDay || !activePeriod);

    for (const cls of sortedClasses) {
      for (const sec of cls.sections) {
        const dismissed = Boolean(
          activePeriod &&
            !isBreak &&
            isSlotDismissed(cls, activeDay, activePeriod.periodIndex, sec.id, workingDays)
        );

        const rawCur =
          activePeriod && !isBreak && !dismissed && !isOffline
            ? routineState.entries.filter(
                e =>
                  e.classId === cls.id &&
                  e.sectionId === sec.id &&
                  e.day === activeDay &&
                  e.periodIndex === activePeriod.periodIndex
              )
            : [];

        const rawNext = nextTeachingPeriod
          ? routineState.entries.filter(
              e =>
                e.classId === cls.id &&
                e.sectionId === sec.id &&
                e.day === activeDay &&
                e.periodIndex === nextTeachingPeriod.periodIndex
            )
          : [];

        list.push({
          key: `${cls.id}_${sec.id}`,
          cls,
          section: sec,
          isBreak,
          isDismissed: dismissed,
          currentEntries: rawCur.map(e => {
            const sub = subjectMap.get(e.subjectId);
            const tchr = teacherMap.get(e.teacherId);
            return {
              id: e.id,
              subjectName: sub?.name || 'Subject',
              subjectColor: sub?.color || '#145343',
              teacherName: tchr?.name || tr(lang, 'নির্ধারিত নয়', 'Unassigned'),
              teacherInitials: tchr?.initials,
              room: e.room || sec.roomNumber,
            };
          }),
          nextEntries: rawNext.map(e => {
            const sub = subjectMap.get(e.subjectId);
            const tchr = teacherMap.get(e.teacherId);
            return {
              id: e.id,
              subjectName: sub?.name || 'Subject',
              teacherName: tchr?.name || tr(lang, 'নির্ধারিত নয়', 'Unassigned'),
            };
          }),
        });
      }
    }
    return list;
  }, [
    routineState.classes,
    routineState.entries,
    activePeriod,
    activeDay,
    workingDays,
    nextTeachingPeriod,
    routineInspectMode,
    isTodayWorkingDay,
    subjectMap,
    teacherMap,
    lang,
  ]);

  const routineCampusMetrics = useMemo(() => {
    let runningSections = 0;
    let dismissedSections = 0;
    const activeTeacherIds = new Set<string>();
    const isBreak = Boolean(activePeriod && (activePeriod.isBreak || activePeriod.isLocked));
    const isOffline = routineInspectMode === 'live' && (!isTodayWorkingDay || !activePeriod);

    for (const cls of routineState.classes) {
      for (const sec of cls.sections) {
        if (isOffline || isBreak || !activePeriod) continue;
        if (isSlotDismissed(cls, activeDay, activePeriod.periodIndex, sec.id, workingDays)) {
          dismissedSections++;
          continue;
        }
        const cur = routineState.entries.filter(
          e =>
            e.classId === cls.id &&
            e.sectionId === sec.id &&
            e.day === activeDay &&
            e.periodIndex === activePeriod.periodIndex
        );
        if (cur.length > 0) {
          runningSections++;
          cur.forEach(e => {
            if (e.teacherId) activeTeacherIds.add(e.teacherId);
          });
        }
      }
    }

    return {
      totalSections: orderedSections.length,
      runningSections,
      dismissedSections,
      teachersInClass: activeTeacherIds.size,
      freeTeachers: Math.max(0, routineState.teachers.length - activeTeacherIds.size),
    };
  }, [
    routineState.classes,
    routineState.entries,
    routineState.teachers.length,
    orderedSections.length,
    activePeriod,
    activeDay,
    workingDays,
    routineInspectMode,
    isTodayWorkingDay,
  ]);

  useEffect(() => {
    if (!spotlightAuto || orderedSections.length <= 1) return;
    const timer = window.setInterval(() => {
      setSpotlightIndex(i => (i + 1) % orderedSections.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [spotlightAuto, orderedSections.length]);

  const currentSpotlight =
    orderedSections[spotlightIndex % Math.max(1, orderedSections.length)] || null;

  /* -------------------- FINANCE & DISTRIBUTION -------------------- */
  const monthlyCollection = useMemo(() => {
    return feePayments
      .filter(p => p.paymentDate.startsWith(currentMonth))
      .reduce((sum, p) => sum + p.totalPaid, 0);
  }, [feePayments, currentMonth]);

  const classDistribution = useMemo(() => {
    const map = new Map<string, number>();
    routineState.classes.forEach(c => map.set(c.name, 0));
    activeStudents.forEach(s => {
      map.set(s.className, (map.get(s.className) || 0) + 1);
    });
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [activeStudents, routineState.classes]);

  const maxClassCount = Math.max(1, ...classDistribution.map(c => c.count));

  const backupOverdue = useMemo(() => {
    if (!settings?.lastBackupAt) return true;
    const last = new Date(settings.lastBackupAt).getTime();
    const diffDays = (Date.now() - last) / (1000 * 60 * 60 * 24);
    return diffDays >= (settings.backupReminderDays || 7);
  }, [settings]);

  const liveClockStr = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  // Circular SVG Ring helpers (42px radius for compact 68px rings)
  const attRadius = 28;
  const attCirc = 2 * Math.PI * attRadius;
  const attOffset = attCirc - (todayAttendanceStats.pct / 100) * attCirc;

  const periodRadius = 28;
  const periodCirc = 2 * Math.PI * periodRadius;
  const periodOffset =
    routineTelemetry.mode === 'live' || routineTelemetry.mode === 'break'
      ? periodCirc - (routineTelemetry.progressPct / 100) * periodCirc
      : periodCirc;

  return (
    <div className="space-y-4">
      {/* Compact Offline Backup Reminder */}
      {backupOverdue && (
        <div className="rounded-xl border border-amber-300/90 dark:border-amber-800 bg-amber-50/95 dark:bg-amber-950/35 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="text-xs text-amber-900 dark:text-amber-200">
            <span className="font-bold">
              {tr(lang, 'অফলাইন ব্যাকআপ সতর্কতা:', 'Backup Reminder:')}
            </span>{' '}
            {tr(
              lang,
              'সকল তথ্য ব্রাউজার ডেটাবেসে সংরক্ষিত—নিরাপত্তার জন্য নিয়মিত ব্যাকআপ ডাউনলোড করুন।',
              'Records are stored locally—download a backup regularly for safety.'
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigateModule('backup')}
            className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 self-start sm:self-auto"
          >
            <DatabaseBackup className="w-3.5 h-3.5" />
            <span>{tr(lang, 'এখনই ব্যাকআপ নিন', 'Backup Now')}</span>
          </button>
        </div>
      )}

      {/* 1. CLEAN INSTITUTIONAL HEADER (School Info Intact — Smart Routine & Proxy buttons removed) */}
      <section className="rounded-2xl border border-[#bfd5cc] dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 sm:p-5 shadow-[0_8px_28px_-18px_rgba(15,23,42,0.12)]">
        <div className={`flex ${isMobileView ? 'flex-col gap-3.5' : 'flex-col lg:flex-row lg:items-center justify-between gap-4'}`}>
          <div className="flex items-start gap-3.5 sm:gap-4 min-w-0 flex-1">
            {profile?.logoDataUrl ? (
              <img
                src={profile.logoDataUrl}
                alt={profile.nameEn || 'School Logo'}
                className="w-14 h-14 sm:w-18 sm:h-18 rounded-xl object-contain border border-stone-200 dark:border-slate-700 bg-white p-1 shrink-0"
              />
            ) : (
              <SchoolCrestLogo className="w-14 h-14 sm:w-18 sm:h-18 shrink-0" />
            )}

            <div className="space-y-1.5 min-w-0 flex-1">
              <div>
                <h2 className="text-lg sm:text-2xl font-bold text-stone-900 dark:text-white tracking-tight truncate">
                  {lang === 'bn'
                    ? profile?.nameBn || profile?.nameEn || 'আইকন ড্রিমস স্কুল অ্যান্ড কলেজ'
                    : profile?.nameEn || profile?.nameBn || 'Icon Dreams School and College'}
                </h2>
                {(lang === 'bn' ? profile?.nameEn : profile?.nameBn) && (
                  <div className="text-xs sm:text-sm font-medium text-[#145343] dark:text-emerald-400 truncate">
                    {lang === 'bn' ? profile?.nameEn : profile?.nameBn}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-600 dark:text-slate-300">
                {(lang === 'bn' ? profile?.addressBn : profile?.addressEn) && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    <span>{lang === 'bn' ? profile?.addressBn : profile?.addressEn}</span>
                  </span>
                )}
                {profile?.phone && (
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    <span>{profile.phone}</span>
                  </span>
                )}
                {profile?.principalNameEn && (
                  <span className="inline-flex items-center gap-1">
                    <Building2 className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    <span>
                      {tr(lang, 'অধ্যক্ষ:', 'Principal:')}{' '}
                      <strong className="text-stone-800 dark:text-slate-100">
                        {lang === 'bn' ? profile.principalNameBn || profile.principalNameEn : profile.principalNameEn}
                      </strong>
                    </span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-stone-100 dark:border-slate-800 text-xs">
                <div>
                  <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'EIIN নং:', 'EIIN:')} </span>
                  <strong className="font-mono tabular-nums text-stone-900 dark:text-white">
                    {profile?.eiin || tr(lang, 'নির্ধারিত নয়', 'Not Set')}
                  </strong>
                </div>
                <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                <div>
                  <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'স্কুল কোড:', 'School Code:')} </span>
                  <strong className="font-mono tabular-nums text-stone-900 dark:text-white">
                    {profile?.schoolCode || tr(lang, 'নির্ধারিত নয়', 'Not Set')}
                  </strong>
                </div>
                {profile?.mpoCode && (
                  <>
                    <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                    <div>
                      <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'এমপিও কোড:', 'MPO Code:')} </span>
                      <strong className="font-mono tabular-nums text-stone-900 dark:text-white">{profile.mpoCode}</strong>
                    </div>
                  </>
                )}
                <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                <div>
                  <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'বোর্ড:', 'Board:')} </span>
                  <strong className="text-stone-900 dark:text-white">{profile?.educationBoard || 'Dhaka'}</strong>
                </div>
                <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                <div>
                  <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'স্থাপিত:', 'Est:')} </span>
                  <strong className="font-mono tabular-nums text-stone-900 dark:text-white">
                    {profile?.establishedYear || '2018'}
                  </strong>
                </div>
                {profile?.mediumVersion && (
                  <>
                    <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                    <div>
                      <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'মাধ্যম:', 'Version:')} </span>
                      <strong className="text-stone-900 dark:text-white">{profile.mediumVersion}</strong>
                    </div>
                  </>
                )}
                {profile?.shiftMode && (
                  <>
                    <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                    <div>
                      <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'শিফট:', 'Shift:')} </span>
                      <strong className="text-stone-900 dark:text-white">{profile.shiftMode}</strong>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between lg:flex-col lg:items-end gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-stone-100 dark:border-slate-800">
            <div className="lg:text-right">
              <div className="text-xs font-bold text-[#145343] dark:text-emerald-400 flex items-center lg:justify-end gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                <span>{BENGALI_DAY_NAMES[currentDayEnum] || currentDayEnum} · {today}</span>
              </div>
              <div className="text-base sm:text-lg font-mono font-bold text-stone-900 dark:text-white tabular-nums mt-0.5">
                {liveClockStr} <span className="text-[10px] font-semibold text-[#c89226]">BDT</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigateModule('settings')}
              className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
              title={tr(lang, 'প্রতিষ্ঠানের তথ্য সম্পাদনা করুন', 'Edit School Info')}
            >
              <Edit2 className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'তথ্য আপডেট', 'Edit Info')}</span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. AT-A-GLANCE 4-COLUMN COMMAND KPI STRIP */}
      <div className={`grid ${isMobileView ? 'grid-cols-2 gap-3' : 'grid-cols-2 lg:grid-cols-4 gap-3.5'}`}>
        <button
          type="button"
          onClick={() => onNavigateModule('students')}
          className="group text-left rounded-xl border border-stone-200/90 dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 hover:border-[#145343]/60 hover:-translate-y-0.5 transition-all"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-stone-500 dark:text-slate-400">
            <span>{tr(lang, 'সক্রিয় শিক্ষার্থী', 'Active Students')}</span>
            <span className="w-7 h-7 rounded-lg bg-[#eef5f2] dark:bg-emerald-950/60 flex items-center justify-center">
              <GraduationCap className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
            </span>
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
            {formatNum(activeStudents.length, lang)}
          </div>
          <div className="mt-1 text-[11px] text-stone-500 dark:text-slate-400">
            {tr(lang, `মোট নিবন্ধিত: ${formatNum(students.length, lang)} · ${formatNum(routineState.classes.length, lang)} শ্রেণি`, `Enrolled: ${students.length} · ${routineState.classes.length} classes`)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateModule('staff')}
          className="group text-left rounded-xl border border-stone-200/90 dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 hover:border-teal-600/60 hover:-translate-y-0.5 transition-all"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-stone-500 dark:text-slate-400">
            <span>{tr(lang, 'শিক্ষক ও কর্মচারী', 'Teachers & Staff')}</span>
            <span className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center">
              <Users className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            </span>
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
            {formatNum(activeStaff.length, lang)}
          </div>
          <div className="mt-1 text-[11px] text-stone-500 dark:text-slate-400 font-mono tabular-nums">
            {tr(
              lang,
              `ক্লাসে: ${formatNum(routineCampusMetrics.teachersInClass, lang)} · ফ্রি: ${formatNum(routineCampusMetrics.freeTeachers, lang)}`,
              `In class: ${routineCampusMetrics.teachersInClass} · Free: ${routineCampusMetrics.freeTeachers}`
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateModule('attendance')}
          className="group text-left rounded-xl border border-stone-200/90 dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 hover:border-emerald-600/60 hover:-translate-y-0.5 transition-all"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-stone-500 dark:text-slate-400">
            <span>{tr(lang, 'আজকের উপস্থিতি', "Today's Attendance")}</span>
            <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 flex items-center justify-center">
              <ClipboardCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#145343] dark:text-emerald-400">
              {formatNum(todayAttendanceStats.pct, lang)}%
            </span>
            <span className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-slate-400">
              {formatNum(todayAttendanceStats.attended, lang)}/{formatNum(todayAttendanceStats.total, lang)}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full bg-stone-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-600 dark:bg-emerald-400 rounded-full transition-all duration-300"
              style={{ width: `${todayAttendanceStats.pct}%` }}
            />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateModule('fees')}
          className="group text-left rounded-xl border border-stone-200/90 dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 hover:border-amber-600/60 hover:-translate-y-0.5 transition-all"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-stone-500 dark:text-slate-400">
            <span>{tr(lang, 'চলতি মাসের ফি আদায়', 'Monthly Collection')}</span>
            <span className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/60 flex items-center justify-center">
              <CreditCard className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            </span>
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
            ৳{formatNum(monthlyCollection.toLocaleString(), lang)}
          </div>
          <div className="mt-1 text-[11px] text-stone-500 dark:text-slate-400">
            {tr(lang, `মোট রশিদ: ${formatNum(feePayments.length, lang)}টি`, `Receipts: ${feePayments.length}`)}
          </div>
        </button>
      </div>

      {/* 3. CORE SIDE-BY-SIDE BENTO BLOCKS: LIVE ATTENDANCE (LEFT) | LIVE ROUTINE (RIGHT) */}
      <div className={`grid ${isMobileView ? 'grid-cols-1 gap-4' : 'grid-cols-1 xl:grid-cols-12 gap-4 items-stretch'}`}>
        {/* LEFT BLOCK: TODAY'S ATTENDANCE & SMART SCANNER MONITOR */}
        <section
          className={`${
            isMobileView ? '' : 'xl:col-span-6'
          } rounded-2xl border border-stone-200/90 dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 sm:p-5 flex flex-col justify-between gap-4`}
        >
          <div className="space-y-4">
            {/* Block Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-200/80 dark:border-slate-800">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
                  <span>{tr(lang, 'আজকের উপস্থিতি ও লাইভ স্ক্যান', "Today's Live Attendance")}</span>
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                  {tr(lang, 'QR, ID ক্যামেরা ও দৈনিক রেজিস্টারের সমন্বিত তথ্য', 'Live QR, ID Camera & Daily Register sync')} ·{' '}
                  <span className="font-mono tabular-nums">{today}</span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => onNavigateModule('ocr-scanner')}
                  className="px-2.5 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-semibold flex items-center gap-1 whitespace-nowrap"
                >
                  <ScanText className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'ID ক্যামেরা', 'ID Scan')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateModule('qr-scanner')}
                  className="px-2.5 py-1.5 rounded-lg border border-emerald-700/70 text-emerald-800 dark:text-emerald-300 dark:border-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 font-semibold flex items-center gap-1 whitespace-nowrap"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'QR স্ক্যান', 'QR Scan')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateModule('attendance')}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 font-semibold flex items-center gap-1 whitespace-nowrap"
                >
                  <span>{tr(lang, 'হাজিরা', 'Register')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Circular Attendance Gauge + 5 Status Counters */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3.5">
              <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-[#f7f5f0]/80 dark:bg-slate-900/70 border border-stone-200/80 dark:border-slate-800 shrink-0">
                <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
                  <svg className="w-16 h-16 -rotate-90" viewBox="0 0 72 72" aria-hidden="true">
                    <circle
                      cx="36"
                      cy="36"
                      r={attRadius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="6"
                      className="text-stone-200 dark:text-slate-800"
                    />
                    <circle
                      cx="36"
                      cy="36"
                      r={attRadius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={attCirc}
                      strokeDashoffset={attOffset}
                      className="text-emerald-600 dark:text-emerald-400 transition-[stroke-dashoffset] duration-500 ease-out"
                    />
                  </svg>
                  <span className="absolute text-xs font-mono font-extrabold text-stone-900 dark:text-white tabular-nums">
                    {formatNum(todayAttendanceStats.pct, lang)}%
                  </span>
                </div>
                <div className="text-xs">
                  <div className="font-bold text-stone-900 dark:text-white">
                    {tr(lang, 'উপস্থিতির হার', 'Attendance Rate')}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-slate-400 mt-0.5">
                    {formatNum(todayAttendanceStats.attended, lang)} / {formatNum(todayAttendanceStats.total, lang)} {tr(lang, 'জন', '')}
                  </div>
                </div>
              </div>

              <div className="flex-1 grid grid-cols-5 gap-1.5 text-center text-xs">
                {[
                  {
                    key: 'Present' as const,
                    label: tr(lang, 'উপস্থিত', 'Present'),
                    val: todayAttendanceStats.present,
                    cls: 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/75 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300',
                  },
                  {
                    key: 'Late' as const,
                    label: tr(lang, 'বিলম্ব', 'Late'),
                    val: todayAttendanceStats.late,
                    cls: 'border-amber-200 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300',
                  },
                  {
                    key: 'Absent' as const,
                    label: tr(lang, 'অনুপস্থিত', 'Absent'),
                    val: todayAttendanceStats.absent,
                    cls: 'border-rose-200 dark:border-rose-800/80 bg-rose-50/75 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300',
                  },
                  {
                    key: 'Leave' as const,
                    label: tr(lang, 'ছুটি', 'Leave'),
                    val: todayAttendanceStats.leave,
                    cls: 'border-sky-200 dark:border-sky-800/80 bg-sky-50/75 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300',
                  },
                  {
                    key: 'Pending' as const,
                    label: tr(lang, 'বাকি', 'Pending'),
                    val: todayAttendanceStats.unmarked,
                    cls: 'border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 text-stone-700 dark:text-slate-300',
                  },
                ].map(item => {
                  const isActiveFilter = attPanelTab === 'quick' && quickStatusFilter === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        setAttPanelTab('quick');
                        setQuickStatusFilter(prev => (prev === item.key ? 'All' : item.key));
                      }}
                      className={`rounded-xl border px-1.5 py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#145343] ${item.cls} ${
                        isActiveFilter ? 'ring-2 ring-[#145343] dark:ring-emerald-400' : 'hover:opacity-90'
                      }`}
                    >
                      <div className="text-[10px] font-semibold truncate">{item.label}</div>
                      <div className="text-base sm:text-lg font-bold font-mono tabular-nums mt-0.5 leading-tight">
                        {formatNum(item.val, lang)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quick Student Attendance Sub-panel Switcher (Quick Mark | Class Summary | Live Scans) */}
            <div className="pt-2.5 border-t border-stone-200/75 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-900 border border-stone-200/70 dark:border-slate-800 text-xs">
                  <button
                    type="button"
                    onClick={() => setAttPanelTab('quick')}
                    className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition-colors ${
                      attPanelTab === 'quick'
                        ? 'bg-white dark:bg-slate-800 text-[#145343] dark:text-emerald-300 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                    }`}
                  >
                    {tr(lang, '১-ক্লিক হাজিরা', 'Quick Mark')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttPanelTab('classes')}
                    className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition-colors ${
                      attPanelTab === 'classes'
                        ? 'bg-white dark:bg-slate-800 text-[#145343] dark:text-emerald-300 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                    }`}
                  >
                    {tr(lang, 'শ্রেণি সারসংক্ষেপ', 'Class Summary')} · {formatNum(todayAttendanceStats.classBreakdown.length, lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttPanelTab('scans')}
                    className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition-colors ${
                      attPanelTab === 'scans'
                        ? 'bg-white dark:bg-slate-800 text-[#145343] dark:text-emerald-300 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                    }`}
                  >
                    {tr(lang, 'লাইভ স্ক্যান', 'Scans')} · {formatNum(todayAttendanceStats.recentScans.length, lang)}
                  </button>
                </div>

                {attPanelTab === 'quick' && quickPendingCount > 0 && (
                  <button
                    type="button"
                    disabled={markingBatch}
                    onClick={() => void handleMarkPendingPresent()}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50 transition-colors"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {tr(lang, `বাকি ${formatNum(quickPendingCount, lang)} জন উপস্থিত`, `Mark ${quickPendingCount} Present`)}
                    </span>
                  </button>
                )}
              </div>

              {attPanelTab === 'quick' && (
                <div className="space-y-2">
                  {/* Quick Class + Search + Status Filters */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={quickSearch}
                        onChange={e => setQuickSearch(e.target.value)}
                        placeholder={tr(lang, 'শিক্ষার্থীর নাম, রোল বা ID লিখুন...', 'Search name, roll or ID...')}
                        className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white placeholder:text-stone-400"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <select
                        aria-label={tr(lang, 'শ্রেণি নির্বাচন', 'Filter by class')}
                        value={quickClassFilter}
                        onChange={e => setQuickClassFilter(e.target.value)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-800 dark:text-slate-100 font-medium"
                      >
                        <option value="ALL">{tr(lang, 'সকল শ্রেণি', 'All Classes')}</option>
                        {quickClassOptions.map(c => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <select
                        aria-label={tr(lang, 'অবস্থা ফিল্টার', 'Filter by status')}
                        value={quickStatusFilter}
                        onChange={e => setQuickStatusFilter(e.target.value as 'All' | 'Pending' | AttendanceStatus)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-800 dark:text-slate-100 font-medium"
                      >
                        <option value="All">{tr(lang, 'সব অবস্থা', 'All Status')}</option>
                        <option value="Pending">{tr(lang, 'অচিহ্নিত (Pending)', 'Pending')}</option>
                        <option value="Present">{tr(lang, 'উপস্থিত (Present)', 'Present')}</option>
                        <option value="Absent">{tr(lang, 'অনুপস্থিত (Absent)', 'Absent')}</option>
                        <option value="Late">{tr(lang, 'বিলম্ব (Late)', 'Late')}</option>
                        <option value="Leave">{tr(lang, 'ছুটি (Leave)', 'Leave')}</option>
                      </select>
                    </div>
                  </div>

                  {/* High-Density 1-Click Present / Absent Student Rows */}
                  {activeStudents.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-stone-200 dark:border-slate-700 p-4 text-xs text-stone-500 dark:text-slate-400 flex items-center justify-between gap-3">
                      <span>{tr(lang, 'কোনো সক্রিয় শিক্ষার্থী নিবন্ধিত নেই।', 'No active students enrolled yet.')}</span>
                      <button
                        type="button"
                        onClick={() => onNavigateModule('students')}
                        className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold whitespace-nowrap"
                      >
                        {tr(lang, 'শিক্ষার্থী যোগ করুন', 'Add Students')}
                      </button>
                    </div>
                  ) : quickFilteredStudents.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-stone-200 dark:border-slate-700 p-4 text-xs text-stone-500 dark:text-slate-400 flex items-center justify-between gap-3">
                      <span>{tr(lang, 'নির্বাচিত ফিল্টারে কোনো শিক্ষার্থী পাওয়া যায়নি।', 'No students match the current filter.')}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setQuickSearch('');
                          setQuickClassFilter('ALL');
                          setQuickStatusFilter('All');
                        }}
                        className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold text-stone-700 dark:text-slate-200 whitespace-nowrap"
                      >
                        {tr(lang, 'ফিল্টার রিসেট', 'Reset Filter')}
                      </button>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-stone-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/55 divide-y divide-stone-100 dark:divide-slate-800 max-h-[238px] overflow-y-auto">
                      {quickFilteredStudents.map(stu => {
                        const st = todayAttendanceStats.statusByStudentId.get(stu.id);
                        const source = todayAttendanceStats.methodByStudentId.get(stu.id);
                        const isPresent = st === 'Present';
                        const isAbsent = st === 'Absent';
                        const isFlashing = recentFlashId === stu.id;
                        const isSaving = savingStudentId === stu.id;

                        const statusTextClass =
                          st === 'Present'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : st === 'Absent'
                            ? 'text-rose-700 dark:text-rose-400'
                            : st === 'Late'
                            ? 'text-amber-700 dark:text-amber-400'
                            : st === 'Leave'
                            ? 'text-sky-700 dark:text-sky-400'
                            : 'text-stone-400 dark:text-slate-500';

                        const statusText =
                          st === 'Present'
                            ? tr(lang, 'উপস্থিত', 'Present')
                            : st === 'Absent'
                            ? tr(lang, 'অনুপস্থিত', 'Absent')
                            : st === 'Late'
                            ? tr(lang, 'বিলম্ব', 'Late')
                            : st === 'Leave'
                            ? tr(lang, 'ছুটি', 'Leave')
                            : tr(lang, 'অচিহ্নিত', 'Pending');

                        return (
                          <div
                            key={stu.id}
                            className={`px-3 py-2 flex items-center justify-between gap-2.5 text-xs transition-all duration-150 ${
                              isFlashing
                                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 scale-[0.995]'
                                : 'hover:bg-stone-50/80 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-mono tabular-nums text-[11px] text-stone-500 dark:text-slate-400 shrink-0">
                                  #{stu.rollNumber || '—'}
                                </span>
                                <span className="font-semibold text-stone-900 dark:text-white truncate">
                                  {lang === 'bn' ? stu.nameBn || stu.nameEn : stu.nameEn}
                                </span>
                              </div>
                              <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono tabular-nums">
                                <span>{stu.className} ({stu.sectionName || 'A'})</span>
                                <span aria-hidden="true">·</span>
                                <span>{stu.studentId}</span>
                                <span aria-hidden="true">·</span>
                                <span className={`font-sans font-semibold ${statusTextClass}`}>
                                  {statusText}
                                  {source && st ? ` (${source})` : ''}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                aria-pressed={isPresent}
                                disabled={isSaving}
                                onClick={() => void handleQuickMarkStudent(stu, 'Present')}
                                className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                                  isPresent
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 border-stone-200 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:border-emerald-300'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5 shrink-0" />
                                <span>{tr(lang, 'উপস্থিত', 'Present')}</span>
                              </button>
                              <button
                                type="button"
                                aria-pressed={isAbsent}
                                disabled={isSaving}
                                onClick={() => void handleQuickMarkStudent(stu, 'Absent')}
                                className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 ${
                                  isAbsent
                                    ? 'bg-rose-600 text-white border-rose-600'
                                    : 'bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 border-stone-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:border-rose-300'
                                }`}
                              >
                                <X className="w-3.5 h-3.5 shrink-0" />
                                <span>{tr(lang, 'অনুপস্থিত', 'Absent')}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {attPanelTab === 'classes' && (
                <div>
                  {todayAttendanceStats.classBreakdown.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-stone-200 dark:border-slate-700 p-4 text-xs text-stone-500">
                      {tr(lang, 'কোনো সক্রিয় শ্রেণি পাওয়া যায়নি।', 'No active classes found.')}
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-[250px] overflow-y-auto pr-1">
                      {todayAttendanceStats.classBreakdown.map(cls => {
                        const att = cls.present + cls.late;
                        const pct = cls.total > 0 ? Math.round((att / cls.total) * 100) : 0;
                        return (
                          <button
                            key={cls.className}
                            type="button"
                            onClick={() => {
                              setQuickClassFilter(cls.className);
                              setQuickStatusFilter('All');
                              setAttPanelTab('quick');
                            }}
                            className="w-full text-left rounded-lg border border-stone-200/80 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-900/50 hover:border-[#145343]/50 px-3 py-2 text-xs space-y-1.5 transition"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-stone-800 dark:text-slate-100 truncate">
                                {cls.className}
                              </span>
                              <span className="font-mono tabular-nums text-[11px] text-stone-600 dark:text-slate-300 shrink-0">
                                <strong className="text-emerald-700 dark:text-emerald-400">{formatNum(att, lang)}</strong>/{formatNum(cls.total, lang)} ({formatNum(pct, lang)}%)
                                {cls.absent > 0 ? ` · ${tr(lang, 'অনু:', 'Abs:')} ${formatNum(cls.absent, lang)}` : ''}
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {attPanelTab === 'scans' && (
                <div>
                  {todayAttendanceStats.recentScans.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-stone-200 dark:border-slate-700 p-4 text-xs text-stone-500 dark:text-slate-400 space-y-2">
                      <p>
                        {tr(
                          lang,
                          'আজ এখনো কোনো QR বা ID ক্যামেরা স্ক্যান হয়নি।',
                          'No QR or ID Camera scans recorded today yet.'
                        )}
                      </p>
                      <button
                        type="button"
                        onClick={() => onNavigateModule('ocr-scanner')}
                        className="text-xs font-semibold text-[#145343] dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                      >
                        <ScanText className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'স্ক্যানার চালু করুন', 'Open Scanner')}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="divide-y divide-stone-100 dark:divide-slate-800 rounded-xl border border-stone-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 max-h-[250px] overflow-y-auto">
                      {todayAttendanceStats.recentScans.map(log => {
                        const method = log.captureMethod === 'ocr' ? 'OCR' : log.captureMethod === 'qr' ? 'QR' : 'Manual';
                        const statusCls =
                          log.status === 'Present'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : log.status === 'Late'
                            ? 'text-amber-700 dark:text-amber-400'
                            : log.status === 'Absent'
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-sky-700 dark:text-sky-400';
                        return (
                          <div key={log.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="font-semibold text-stone-900 dark:text-white truncate">
                                {lang === 'bn' ? log.studentNameBn || log.studentNameEn : log.studentNameEn}
                              </div>
                              <div className="text-[11px] text-stone-500 dark:text-slate-400 font-mono tabular-nums truncate">
                                {log.studentId} · {log.className} ({log.sectionName}) · {log.scanTime} · {method}
                              </div>
                            </div>
                            <span className={`shrink-0 text-xs font-bold ${statusCls}`}>
                              {log.status}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT BLOCK: LIVE ROUTINE & CAMPUS MONITOR */}
        <section
          className={`${
            isMobileView ? '' : 'xl:col-span-6'
          } rounded-2xl border border-stone-200/90 dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 sm:p-5 flex flex-col justify-between gap-4`}
        >
          <div className="space-y-4">
            {/* Block Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-200/80 dark:border-slate-800">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                  <Radio className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
                  <span>{tr(lang, 'লাইভ রুটিন ও ক্যাম্পাস মনিটর', 'Live Routine Monitor')}</span>
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                  {BENGALI_DAY_NAMES[activeDay] || activeDay} ·{' '}
                  {activePeriod
                    ? `${activePeriod.label} (${activePeriod.startTime} – ${activePeriod.endTime})`
                    : tr(lang, 'বিদ্যালয় সময়ের বাইরে', 'Outside class hours')}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setShowFullLiveBoard(v => !v)}
                  className={`px-2.5 py-1.5 rounded-lg border font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
                    showFullLiveBoard
                      ? 'bg-[#145343] text-white border-[#145343]'
                      : 'border-[#bfd5cc] dark:border-emerald-800 bg-[#eef5f2] dark:bg-emerald-950/50 text-[#145343] dark:text-emerald-300 hover:bg-[#e1efe9]'
                  }`}
                >
                  {showFullLiveBoard ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  <span>{tr(lang, showFullLiveBoard ? 'বোর্ড সংক্ষিপ্ত করুন' : 'পূর্ণ লাইভ বোর্ড', showFullLiveBoard ? 'Hide Full Board' : 'Full Live Board')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onLaunchSmartManagement('live')}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 font-semibold flex items-center gap-1 whitespace-nowrap"
                >
                  <span>{tr(lang, 'ওয়ার্কস্পেস', 'Workspace')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Period Countdown Gauge + 4 Campus Stats */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3.5">
              <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-gradient-to-br from-[#0e2d24] to-[#081a15] dark:from-[#0b231b] dark:to-[#07131a] border border-[#1f5143]/80 dark:border-emerald-500/30 text-white shrink-0">
                <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
                  <svg className="w-16 h-16 -rotate-90" viewBox="0 0 72 72" aria-hidden="true">
                    <circle
                      cx="36"
                      cy="36"
                      r={periodRadius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="6"
                      className="text-white/15"
                    />
                    <circle
                      cx="36"
                      cy="36"
                      r={periodRadius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={periodCirc}
                      strokeDashoffset={periodOffset}
                      className={`transition-[stroke-dashoffset] duration-700 ease-out ${
                        routineTelemetry.mode === 'break' ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    />
                  </svg>
                  <Clock className="w-4 h-4 text-emerald-300 absolute" />
                </div>
                <div className="text-xs min-w-[92px]">
                  <div className="text-[10px] text-emerald-200/80 font-semibold">
                    {routineTelemetry.subLabel}
                  </div>
                  <div className="text-lg font-mono font-extrabold text-white tabular-nums leading-tight mt-0.5">
                    {routineTelemetry.countdown}
                  </div>
                  <div className="text-[10px] font-mono text-[#dfb053] mt-0.5">
                    {routineInspectMode === 'live' ? tr(lang, 'লাইভ', 'LIVE') : tr(lang, 'প্রিভিউ', 'PREVIEW')}
                  </div>
                </div>
              </div>

              <div className="flex-1 grid grid-cols-4 gap-1.5 text-center text-xs">
                <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/75 dark:bg-slate-900/60 px-1.5 py-2">
                  <div className="text-[10px] font-semibold text-stone-500 dark:text-slate-400 truncate">
                    {tr(lang, 'চলমান ক্লাস', 'Running')}
                  </div>
                  <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-[#145343] dark:text-emerald-400 mt-0.5">
                    {formatNum(routineCampusMetrics.runningSections, lang)}
                    <span className="text-[10px] font-normal text-stone-400">/{formatNum(routineCampusMetrics.totalSections, lang)}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/75 dark:bg-slate-900/60 px-1.5 py-2">
                  <div className="text-[10px] font-semibold text-stone-500 dark:text-slate-400 truncate">
                    {tr(lang, 'ক্লাসে শিক্ষক', 'In Class')}
                  </div>
                  <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-stone-900 dark:text-white mt-0.5">
                    {formatNum(routineCampusMetrics.teachersInClass, lang)}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200/90 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/30 px-1.5 py-2">
                  <div className="text-[10px] font-semibold text-amber-800 dark:text-amber-300 truncate">
                    {tr(lang, 'ফ্রি শিক্ষক', 'Standby')}
                  </div>
                  <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-0.5">
                    {formatNum(routineCampusMetrics.freeTeachers, lang)}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/75 dark:bg-slate-900/60 px-1.5 py-2">
                  <div className="text-[10px] font-semibold text-stone-500 dark:text-slate-400 truncate">
                    {tr(lang, 'ছুটি', 'Off')}
                  </div>
                  <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-stone-600 dark:text-slate-300 mt-0.5">
                    {formatNum(routineCampusMetrics.dismissedSections, lang)}
                  </div>
                </div>
              </div>
            </div>

            {/* Interactive Period Selector Strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              {routineInspectMode === 'manual' && (
                <button
                  type="button"
                  onClick={() => setRoutineInspectMode('live')}
                  className="px-2.5 py-1.5 rounded-lg bg-[#145343] text-white text-[11px] font-bold flex items-center gap-1 shrink-0"
                  title={tr(lang, 'লাইভ সময়ে ফিরুন', 'Return to Live')}
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{tr(lang, 'লাইভ', 'Live')}</span>
                </button>
              )}
              {periodTimings.map(p => {
                const isSelected = activePeriod?.periodIndex === p.periodIndex;
                const isLive = routineInspectMode === 'live' && liveWindow?.period.periodIndex === p.periodIndex;
                const isBrk = Boolean(p.isBreak || p.isLocked);
                return (
                  <button
                    key={p.periodIndex}
                    type="button"
                    onClick={() => {
                      if (routineInspectMode === 'manual' && manualPeriodIndex === p.periodIndex) {
                        setRoutineInspectMode('live');
                      } else {
                        setRoutineInspectMode('manual');
                        setManualPeriodIndex(p.periodIndex);
                      }
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border text-left transition-colors shrink-0 ${
                      isLive
                        ? 'bg-[#145343] text-white border-[#145343]'
                        : isSelected
                        ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200 border-sky-400 dark:border-sky-600'
                        : isBrk
                        ? 'bg-amber-50/70 dark:bg-amber-950/25 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                        : 'bg-stone-50 dark:bg-slate-900 text-stone-700 dark:text-slate-300 border-stone-200 dark:border-slate-800 hover:border-[#145343]/50'
                    }`}
                  >
                    <div className="text-[11px] font-bold leading-none">
                      {isBrk ? tr(lang, 'টিফিন', 'Break') : `P${p.periodIndex}`}
                    </div>
                    <div className={`text-[9px] font-mono tabular-nums mt-0.5 leading-none ${isLive ? 'text-emerald-100' : 'opacity-75'}`}>
                      {p.startTime}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Interactive Class Spotlight Card (Auto-Cycles + Manual Jump) */}
            <div className="rounded-xl border border-stone-200/85 dark:border-slate-800 bg-[#f7f5f0]/75 dark:bg-slate-900/55 overflow-hidden">
              <div className="px-3 py-2 border-b border-stone-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-stone-800 dark:text-slate-100 truncate">
                    {tr(lang, 'শ্রেণি স্পটলাইট', 'Class Spotlight')}
                  </span>
                  {orderedSections.length > 0 && (
                    <span className="font-mono text-[11px] text-[#145343] dark:text-emerald-400 font-semibold tabular-nums">
                      ({(spotlightIndex % orderedSections.length) + 1}/{orderedSections.length})
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <select
                    aria-label="Select Spotlight Class"
                    value={currentSpotlight?.key || ''}
                    onChange={e => {
                      const idx = orderedSections.findIndex(item => item.key === e.target.value);
                      if (idx >= 0) setSpotlightIndex(idx);
                    }}
                    className="max-w-[140px] px-2 py-1 rounded-md border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-semibold"
                  >
                    {orderedSections.map(item => (
                      <option key={item.key} value={item.key}>
                        {item.cls.name} ({item.section.name})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setSpotlightIndex(i => (i - 1 + Math.max(1, orderedSections.length)) % Math.max(1, orderedSections.length))
                    }
                    className="p-1 rounded-md border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-stone-100 dark:hover:bg-slate-700"
                    aria-label="Previous Class"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpotlightAuto(a => !a)}
                    className={`px-2 py-1 rounded-md border text-[11px] font-bold flex items-center gap-1 ${
                      spotlightAuto
                        ? 'bg-[#145343] text-white border-[#145343]'
                        : 'bg-white dark:bg-slate-800 text-stone-700 dark:text-slate-200 border-stone-200 dark:border-slate-700'
                    }`}
                  >
                    {spotlightAuto ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    <span>{spotlightAuto ? '5s' : tr(lang, 'চালু', 'Play')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpotlightIndex(i => (i + 1) % Math.max(1, orderedSections.length))}
                    className="p-1 rounded-md border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-stone-100 dark:hover:bg-slate-700"
                    aria-label="Next Class"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {currentSpotlight ? (
                <div className="p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
                  <div className="sm:col-span-4 space-y-1 sm:border-r border-stone-200/80 dark:border-slate-800 sm:pr-3">
                    <div className="text-[10px] font-semibold text-stone-500 dark:text-slate-400 flex items-center gap-1">
                      <DoorOpen className="w-3 h-3 text-[#145343] dark:text-emerald-400" />
                      <span>{tr(lang, 'শ্রেণি ও রুম', 'Class & Section')}</span>
                    </div>
                    <div className="text-base font-extrabold text-stone-900 dark:text-white">
                      {currentSpotlight.cls.name}
                    </div>
                    <div className="text-xs font-semibold text-[#145343] dark:text-emerald-400">
                      {currentSpotlight.section.name}
                      {currentSpotlight.section.roomNumber ? ` · রুম ${currentSpotlight.section.roomNumber}` : ''}
                    </div>
                  </div>

                  <div className="sm:col-span-4 space-y-1 sm:border-r border-stone-200/80 dark:border-slate-800 sm:pr-3">
                    <div className="text-[10px] font-semibold text-stone-500 dark:text-slate-400 flex items-center gap-1">
                      <BookOpen className="w-3 h-3 text-[#145343] dark:text-emerald-400" />
                      <span>{tr(lang, 'চলমান বিষয়', 'Current Subject')}</span>
                    </div>
                    {currentSpotlight.isBreak ? (
                      <div className="font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5 pt-0.5">
                        <Coffee className="w-4 h-4" />
                        <span>{tr(lang, 'টিফিন বিরতি', 'Tiffin Break')}</span>
                      </div>
                    ) : currentSpotlight.isDismissed ? (
                      <div className="font-semibold text-stone-500 flex items-center gap-1.5 pt-0.5">
                        <Home className="w-4 h-4" />
                        <span>{tr(lang, 'শ্রেণি ছুটি', 'Dismissed')}</span>
                      </div>
                    ) : currentSpotlight.currentEntries.length > 0 ? (
                      <div className="space-y-1">
                        {currentSpotlight.currentEntries.map(item => (
                          <div key={item.id} className="font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: item.subjectColor }}
                            />
                            <span className="truncate">{item.subjectName}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-stone-500 dark:text-slate-400 pt-0.5">
                        {routineInspectMode === 'live' && (!isTodayWorkingDay || !activePeriod)
                          ? tr(lang, 'চলমান ক্লাস নেই', 'School off hours')
                          : tr(lang, 'ফাঁকা পিরিয়ড', 'Free period')}
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-4 space-y-1">
                    <div className="text-[10px] font-semibold text-stone-500 dark:text-slate-400 flex items-center gap-1">
                      <UserCheck className="w-3 h-3 text-[#145343] dark:text-emerald-400" />
                      <span>{tr(lang, 'শিক্ষক ও পরবর্তী পিরিয়ড', 'Teacher & Next')}</span>
                    </div>
                    {currentSpotlight.currentEntries.length > 0 ? (
                      <div className="space-y-0.5">
                        {currentSpotlight.currentEntries.map(item => (
                          <div key={item.id} className="font-bold text-stone-900 dark:text-white truncate">
                            {item.teacherName}
                            {item.teacherInitials ? ` (${item.teacherInitials})` : ''}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-stone-500 dark:text-slate-400">—</div>
                    )}
                    {nextTeachingPeriod && currentSpotlight.nextEntries.length > 0 && (
                      <div className="text-[11px] text-stone-500 dark:text-slate-400 pt-1 border-t border-stone-200/70 dark:border-slate-800 truncate">
                        {tr(lang, 'পরবর্তী:', 'Next:')}{' '}
                        <span className="font-semibold text-stone-700 dark:text-slate-200">
                          {currentSpotlight.nextEntries[0].subjectName}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-4 text-xs text-stone-500 text-center">
                  {tr(lang, 'কোনো শ্রেণি রুটিন পাওয়া যায়নি।', 'No class routine entries found.')}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* OPTIONAL EXPANDABLE FULL CAMPUS LIVE BOARD */}
      {showFullLiveBoard && (
        <section className="space-y-2 pt-1">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'পূর্ণ ক্যাম্পাস লাইভ বোর্ড', 'Full Campus Live Board')}</span>
            </h3>
            <button
              type="button"
              onClick={() => setShowFullLiveBoard(false)}
              className="px-3 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-stone-600 dark:text-slate-300 hover:bg-stone-50"
            >
              {tr(lang, 'সংক্ষিপ্ত করুন', 'Collapse')}
            </button>
          </div>
          <LiveDashboardView
            classes={routineState.classes}
            teachers={routineState.teachers}
            subjects={routineState.subjects}
            workingDays={routineState.settings.workingDays}
            periodTimings={routineState.settings.periodTimings}
            entries={routineState.entries}
            settings={{
              ...routineState.settings,
              schoolName:
                lang === 'bn'
                  ? profile?.nameBn || profile?.nameEn || routineState.settings.schoolName
                  : profile?.nameEn || profile?.nameBn || routineState.settings.schoolName,
            }}
            onSelectClassSection={() => onLaunchSmartManagement('classes')}
            onSelectTeacher={() => onLaunchSmartManagement('teachers')}
          />
        </section>
      )}

      {/* 4. BALANCED 3-BLOCK BOTTOM ROW: ENROLLMENT | QUICK OPERATIONS | NOTICES & STATUS */}
      <div className={`grid ${isMobileView ? 'grid-cols-1 gap-4' : 'grid-cols-1 lg:grid-cols-12 gap-4 items-stretch'}`}>
        {/* Block 1: Class-wise Enrollment */}
        <div className={`${isMobileView ? '' : 'lg:col-span-4'} rounded-2xl border border-stone-200/90 dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 sm:p-5 flex flex-col justify-between gap-3`}>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-stone-900 dark:text-white">
                  {tr(lang, 'শ্রেণিভিত্তিক শিক্ষার্থী', 'Class-wise Enrollment')}
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400">
                  {tr(lang, 'প্লে থেকে দশম শ্রেণি সক্রিয় তালিকা', 'Active students across classes')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateModule('students')}
                className="text-xs font-semibold text-[#145343] dark:text-emerald-400 hover:underline flex items-center gap-1 whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{tr(lang, 'নতুন ভর্তি', 'Admit')}</span>
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {classDistribution.map(item => (
                <div key={item.name} className="flex items-center gap-2.5 text-xs">
                  <div className="w-18 shrink-0 font-medium text-stone-700 dark:text-slate-300 truncate">
                    {item.name}
                  </div>
                  <div className="flex-1 h-4 rounded bg-stone-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-[#145343] dark:bg-emerald-600 rounded transition-all duration-300"
                      style={{ width: `${Math.max(item.count > 0 ? 5 : 0, (item.count / maxClassCount) * 100)}%` }}
                    />
                  </div>
                  <div className="w-8 text-right font-mono tabular-nums font-semibold text-stone-800 dark:text-slate-200">
                    {formatNum(item.count, lang)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Block 2: Quick Operations Portal */}
        <div className={`${isMobileView ? '' : 'lg:col-span-4'} rounded-2xl border border-stone-200/90 dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 sm:p-5 space-y-3`}>
          <div>
            <h3 className="text-sm font-bold text-stone-900 dark:text-white">
              {tr(lang, 'দ্রুত সেবা পোর্টাল', 'Quick Operations')}
            </h3>
            <p className="text-[11px] text-stone-500 dark:text-slate-400">
              {tr(lang, 'সব প্রধান মডিউলে ১ ক্লিকে প্রবেশ', 'One-click access to daily tools')}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigateModule('qr-scanner')}
              className="p-2.5 rounded-xl border border-[#bfd5cc] dark:border-emerald-800/70 bg-[#eef5f2] dark:bg-emerald-950/40 hover:bg-[#e1efe9] text-left font-semibold text-[#145343] dark:text-emerald-300 flex items-center gap-2"
            >
              <ScanLine className="w-4 h-4 shrink-0" />
              <span className="truncate">{tr(lang, 'স্মার্ট QR', 'QR Scanner')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('ocr-scanner')}
              className="p-2.5 rounded-xl border border-[#bfd5cc] dark:border-emerald-800/70 bg-[#eef5f2] dark:bg-emerald-950/40 hover:bg-[#e1efe9] text-left font-semibold text-[#145343] dark:text-emerald-300 flex items-center gap-2"
            >
              <ScanText className="w-4 h-4 shrink-0" />
              <span className="truncate">{tr(lang, 'ID ক্যামেরা', 'ID Camera')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('attendance')}
              className="p-2.5 rounded-xl border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
            >
              <ClipboardCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span className="truncate">{tr(lang, 'দৈনিক হাজিরা', 'Attendance')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('mark-entry')}
              className="p-2.5 rounded-xl border border-[#bfd5cc] dark:border-emerald-800/70 bg-[#eef5f2] dark:bg-emerald-950/40 hover:bg-[#e1efe9] text-left font-semibold text-[#145343] dark:text-emerald-300 flex items-center gap-2"
            >
              <PenLine className="w-4 h-4 shrink-0" />
              <span className="truncate">{tr(lang, 'নম্বর এন্ট্রি পোর্টাল', 'Mark Entry')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('results')}
              className="p-2.5 rounded-xl border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
            >
              <FileSpreadsheet className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
              <span className="truncate">{tr(lang, 'ফলাফল শিট', 'Results')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('admit-card')}
              className="p-2.5 rounded-xl border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
            >
              <FileBadge className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="truncate">{tr(lang, 'প্রবেশপত্র', 'Admit Card')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('seat-plan')}
              className="p-2.5 rounded-xl border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
            >
              <Grid className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="truncate">{tr(lang, 'আসন বিন্যাস', 'Seat Plan')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('fees')}
              className="p-2.5 rounded-xl border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
            >
              <CreditCard className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span className="truncate">{tr(lang, 'ফি রশিদ', 'Fee Receipt')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('certificates')}
              className="p-2.5 rounded-xl border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
            >
              <FileCheck2 className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <span className="truncate">{tr(lang, 'প্রশংসাপত্র', 'Certificates')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('id-card')}
              className="p-2.5 rounded-xl border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
            >
              <Award className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span className="truncate">{tr(lang, 'ডিজিটাল আইডি', 'Digital ID')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('document-center')}
              className="p-2.5 rounded-xl border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
            >
              <BookOpen className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
              <span className="truncate">{tr(lang, 'ডক ইমপোর্ট', 'Doc Import')}</span>
            </button>
          </div>
        </div>

        {/* Block 3: Recent Notices & Academic Readiness */}
        <div className={`${isMobileView ? '' : 'lg:col-span-4'} rounded-2xl border border-stone-200/90 dark:border-emerald-500/20 bg-white/88 dark:bg-[#0c1420]/86 backdrop-blur-md p-4 sm:p-5 flex flex-col justify-between gap-3`}>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                <span>{tr(lang, 'সাম্প্রতিক নোটিশ', 'Recent Notices')}</span>
              </h3>
              <button
                type="button"
                onClick={() => onNavigateModule('notices')}
                className="text-xs text-[#145343] dark:text-emerald-400 hover:underline font-semibold"
              >
                {tr(lang, 'সব দেখুন', 'View All')}
              </button>
            </div>

            {notices.length === 0 ? (
              <p className="text-xs text-stone-500 dark:text-slate-400 py-3">
                {tr(lang, 'কোনো নোটিশ প্রকাশ করা হয়নি।', 'No notices published yet.')}
              </p>
            ) : (
              <ul className="divide-y divide-stone-100 dark:divide-slate-800">
                {notices.slice(0, 4).map(n => (
                  <li key={n.id} className="py-2 text-xs">
                    <div className="font-semibold text-stone-800 dark:text-slate-100 truncate">
                      {lang === 'bn' ? n.titleBn || n.title : n.title}
                    </div>
                    <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                      <span>{n.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{n.publishDate}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="pt-3 border-t border-stone-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-stone-600 dark:text-slate-300 font-medium">
              {tr(lang, `চলমান পরীক্ষা: ${formatNum(exams.length, lang)}টি`, `Exams: ${exams.length}`)}
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{tr(lang, 'লোকাল ডেটাবেস সক্রিয়', 'Offline DB Ready')}</span>
              <CheckCircle2 className="w-3 h-3" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
