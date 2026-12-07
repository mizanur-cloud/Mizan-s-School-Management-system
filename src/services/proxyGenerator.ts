import {
  DayOfWeek,
  PeriodTiming,
  ProxyLogEntry,
  SchoolClass,
  SchoolSettings,
  Subject,
  Teacher,
  TimetableEntry,
} from '../types';
import {
  AssignmentLimitEvaluation,
  TeacherWorkloadSummary,
  computeTeacherWorkload,
  evaluateAssignmentLimits,
  getLocalDateStr,
} from './workloadService';

export type ProxyMatchType = 'same_subject' | 'same_department' | 'free_teacher' | 'manual';

export interface ProxyAssignment {
  id: string;
  originalEntryId: string;
  date?: string;
  day: DayOfWeek;
  periodIndex: number;
  periodLabel: string;
  periodTime: string;
  classId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  subjectId: string;
  subjectName: string;
  subjectColor: string;
  absentTeacherId: string;
  absentTeacherName: string;
  substituteTeacherId: string;
  substituteTeacherName: string;
  matchType: ProxyMatchType;
  matchReason: string;
  room?: string;
  status: 'assigned' | 'unassigned' | 'manual';
  overriddenWarning?: string;
}

export interface ProxyPlanResult {
  date?: string;
  day: DayOfWeek;
  absentTeacherIds: string[];
  totalAbsentClasses: number;
  assignedCount: number;
  unassignedCount: number;
  assignments: ProxyAssignment[];
}

export type GapCategory =
  | 'optimal_midday_gap'
  | 'open_session_gap'
  | 'tight_bridge_gap'
  | 'no_scheduled_classes';

export interface GapTimelinePeriod {
  periodIndex: number;
  label: string;
  shortLabel: string;
  startTime?: string;
  endTime?: string;
  state: 'busy_regular' | 'busy_proxy' | 'target_gap' | 'free_gap' | 'break';
  detail?: string;
}

export interface AdjacentClassContext {
  periodIndex: number;
  periodLabel: string;
  className: string;
  subjectName: string;
  gapDistance: number;
}

export interface TeacherGapAnalysis {
  targetPeriodIndex: number;
  totalTeachingPeriodsOnDay: number;
  occupiedPeriodsOnDay: number[];
  gapPeriodsOnDay: number[];
  gapStreakAtTarget: number;
  gapBlockRangeLabel: string;
  isOnCampusDay: boolean;
  gapCategory: GapCategory;
  gapCategoryLabel: string;
  gapSummaryLabel: string;
  nearestBefore: AdjacentClassContext | null;
  nearestAfter: AdjacentClassContext | null;
  gapSuitabilityScore: number;
  timeline: GapTimelinePeriod[];
}

export interface RankedProxyCandidate {
  teacher: Teacher;
  workload: TeacherWorkloadSummary;
  limitEval: AssignmentLimitEvaluation;
  isSameSubject: boolean;
  isSameDepartment: boolean;
  isRecommendedLowestLoad: boolean;
  isRecommendedGapFit: boolean;
  gapAnalysis: TeacherGapAnalysis;
  inlineLabel: string; // e.g., "Free | Load: 16/24 | Proxy: 1"
}

export interface BusyProxyCandidate {
  teacher: Teacher;
  workload: TeacherWorkloadSummary;
  reason: string;
  reasonCode: 'absent' | 'exempt' | 'regular_class' | 'existing_proxy' | 'daily_proxy_limit' | 'blocked_slot';
}

export interface SlotProxyEvaluation {
  freeCandidates: RankedProxyCandidate[];
  busyCandidates: BusyProxyCandidate[];
}

export interface PeriodGapAnalysisReport {
  date: string;
  day: DayOfWeek;
  periodIndex: number;
  periodLabel: string;
  periodTime: string;
  freeCandidates: RankedProxyCandidate[];
  busyCandidates: BusyProxyCandidate[];
  counts: {
    totalFree: number;
    optimalMiddayGap: number;
    openSessionGap: number;
    tightBridgeGap: number;
    offDayFree: number;
    busyCount: number;
  };
}

// Department grouping for discipline-based proxy selection
const DEPARTMENT_GROUPS: Record<string, string[]> = {
  science_math: ['sub-mat', 'sub-hmt', 'sub-phy', 'sub-che', 'sub-bio', 'sub-sci', 'sub-ict'],
  languages: ['sub-ban', 'sub-eng'],
  humanities_social: ['sub-soc', 'sub-bgs', 'sub-rel'],
  arts_sports: ['sub-art', 'sub-ped'],
};

function getDepartmentOfSubject(subjectId: string): string | null {
  for (const [dept, subIds] of Object.entries(DEPARTMENT_GROUPS)) {
    if (subIds.includes(subjectId)) return dept;
  }
  return null;
}

function isTeacherBlockedAtDayPeriod(teacher: Teacher, day: DayOfWeek, periodIndex: number): boolean {
  if (teacher.unavailablePeriods?.includes(periodIndex)) return true;
  if (teacher.unavailableSlots?.some(s => s.day === day && s.periodIndex === periodIndex)) {
    return true;
  }
  return false;
}

function resolveDisplayPeriods(
  periodTimings: PeriodTiming[] | undefined,
  allEntries: TimetableEntry[],
  targetPeriodIndex: number
): PeriodTiming[] {
  if (periodTimings && periodTimings.length > 0) {
    return [...periodTimings].sort((a, b) => a.periodIndex - b.periodIndex);
  }
  const maxEntryPeriod = allEntries.reduce((m, e) => Math.max(m, e.periodIndex), 0);
  const count = Math.max(6, maxEntryPeriod, targetPeriodIndex);
  return Array.from({ length: count }, (_, idx) => ({
    periodIndex: idx + 1,
    label: `Period ${idx + 1}`,
    startTime: '',
    endTime: '',
    isBreak: false,
  }));
}

function toShortPeriodLabel(period: PeriodTiming, teachingOrderIdx?: number): string {
  if (period.isBreak || period.isLocked) return 'বিরতি';
  const numMatch = period.label.match(/\d+/);
  if (numMatch) return `P${numMatch[0]}`;
  return teachingOrderIdx !== undefined ? `P${teachingOrderIdx + 1}` : `P${period.periodIndex}`;
}

export function analyzeTeacherDayGap(params: {
  teacher: Teacher;
  date: string;
  day: DayOfWeek;
  targetPeriodIndex: number;
  allEntries: TimetableEntry[];
  existingProxyLogs: ProxyLogEntry[];
  classes: SchoolClass[];
  subjects: Subject[];
  periodTimings?: PeriodTiming[];
  workload: TeacherWorkloadSummary;
  limitEval: AssignmentLimitEvaluation;
  isSameSubject: boolean;
  isSameDepartment: boolean;
  ignoreProxyLogId?: string;
}): TeacherGapAnalysis {
  const {
    teacher,
    date,
    day,
    targetPeriodIndex,
    allEntries,
    existingProxyLogs,
    classes,
    subjects,
    periodTimings,
    workload,
    limitEval,
    isSameSubject,
    isSameDepartment,
    ignoreProxyLogId,
  } = params;

  const displayPeriods = resolveDisplayPeriods(periodTimings, allEntries, targetPeriodIndex);
  const teachingPeriods = displayPeriods.filter(p => !p.isBreak && !p.isLocked);
  const classMap = new Map(classes.map(c => [c.id, c]));
  const subjectMap = new Map(subjects.map(s => [s.id, s]));

  interface OccupiedDetail {
    kind: 'regular' | 'proxy';
    className: string;
    subjectName: string;
  }

  const occupiedMap = new Map<number, OccupiedDetail>();
  for (const e of allEntries) {
    if (e.teacherId !== teacher.id || e.day !== day) continue;
    const clsName = classMap.get(e.classId)?.name || 'Class';
    const subName = subjectMap.get(e.subjectId)?.name || 'Subject';
    const existing = occupiedMap.get(e.periodIndex);
    if (existing) {
      if (!existing.className.includes(clsName)) {
        existing.className = `${existing.className}/${clsName}`;
      }
    } else {
      occupiedMap.set(e.periodIndex, {
        kind: 'regular',
        className: clsName,
        subjectName: subName,
      });
    }
  }

  for (const log of existingProxyLogs) {
    if (
      log.status === 'cancelled' ||
      log.id === ignoreProxyLogId ||
      log.proxyTeacherId !== teacher.id ||
      log.date !== date
    ) {
      continue;
    }
    if (!occupiedMap.has(log.periodIndex)) {
      occupiedMap.set(log.periodIndex, {
        kind: 'proxy',
        className: log.className || 'Class',
        subjectName: log.subjectName || 'Proxy',
      });
    }
  }

  let teachingSeq = 0;
  const teachingOrderByIdx = new Map<number, number>();
  for (const p of displayPeriods) {
    if (!p.isBreak && !p.isLocked) {
      teachingOrderByIdx.set(p.periodIndex, teachingSeq++);
    }
  }

  const timeline: GapTimelinePeriod[] = displayPeriods.map(p => {
    const orderIdx = teachingOrderByIdx.get(p.periodIndex);
    const shortLabel = toShortPeriodLabel(p, orderIdx);
    if (p.isBreak || p.isLocked) {
      return {
        periodIndex: p.periodIndex,
        label: p.label,
        shortLabel,
        startTime: p.startTime,
        endTime: p.endTime,
        state: 'break',
        detail: 'টিফিন বিরতি',
      };
    }

    if (p.periodIndex === targetPeriodIndex && !occupiedMap.has(p.periodIndex)) {
      return {
        periodIndex: p.periodIndex,
        label: p.label,
        shortLabel,
        startTime: p.startTime,
        endTime: p.endTime,
        state: 'target_gap',
        detail: 'লক্ষ্য ফ্রি পিরিয়ড (প্রস্তাবিত)',
      };
    }

    const occ = occupiedMap.get(p.periodIndex);
    if (occ) {
      return {
        periodIndex: p.periodIndex,
        label: p.label,
        shortLabel,
        startTime: p.startTime,
        endTime: p.endTime,
        state: occ.kind === 'proxy' ? 'busy_proxy' : 'busy_regular',
        detail: `${occ.kind === 'proxy' ? 'প্রক্সি: ' : ''}${occ.className} · ${occ.subjectName}`,
      };
    }

    return {
      periodIndex: p.periodIndex,
      label: p.label,
      shortLabel,
      startTime: p.startTime,
      endTime: p.endTime,
      state: 'free_gap',
      detail: 'ফ্রি গ্যাপ পিরিয়ড',
    };
  });

  const occupiedPeriodsOnDay = teachingPeriods
    .filter(p => occupiedMap.has(p.periodIndex))
    .map(p => p.periodIndex);
  const gapPeriodsOnDay = teachingPeriods
    .filter(p => !occupiedMap.has(p.periodIndex))
    .map(p => p.periodIndex);

  const targetPos = teachingPeriods.findIndex(p => p.periodIndex === targetPeriodIndex);
  let startPos = targetPos;
  let endPos = targetPos;
  if (targetPos !== -1) {
    while (startPos > 0 && !occupiedMap.has(teachingPeriods[startPos - 1].periodIndex)) {
      startPos--;
    }
    while (
      endPos < teachingPeriods.length - 1 &&
      !occupiedMap.has(teachingPeriods[endPos + 1].periodIndex)
    ) {
      endPos++;
    }
  }

  const gapStreakAtTarget = targetPos !== -1 ? endPos - startPos + 1 : 1;
  const startShort =
    startPos !== -1
      ? toShortPeriodLabel(teachingPeriods[startPos], teachingOrderByIdx.get(teachingPeriods[startPos].periodIndex))
      : `P${targetPeriodIndex}`;
  const endShort =
    endPos !== -1
      ? toShortPeriodLabel(teachingPeriods[endPos], teachingOrderByIdx.get(teachingPeriods[endPos].periodIndex))
      : `P${targetPeriodIndex}`;
  const gapBlockRangeLabel = startPos === endPos ? startShort : `${startShort}–${endShort}`;

  let nearestBefore: AdjacentClassContext | null = null;
  if (targetPos > 0) {
    for (let idx = targetPos - 1; idx >= 0; idx--) {
      const tp = teachingPeriods[idx];
      const occ = occupiedMap.get(tp.periodIndex);
      if (occ) {
        nearestBefore = {
          periodIndex: tp.periodIndex,
          periodLabel: toShortPeriodLabel(tp, teachingOrderByIdx.get(tp.periodIndex)),
          className: occ.className,
          subjectName: occ.subjectName,
          gapDistance: targetPos - idx,
        };
        break;
      }
    }
  }

  let nearestAfter: AdjacentClassContext | null = null;
  if (targetPos !== -1 && targetPos < teachingPeriods.length - 1) {
    for (let idx = targetPos + 1; idx < teachingPeriods.length; idx++) {
      const tp = teachingPeriods[idx];
      const occ = occupiedMap.get(tp.periodIndex);
      if (occ) {
        nearestAfter = {
          periodIndex: tp.periodIndex,
          periodLabel: toShortPeriodLabel(tp, teachingOrderByIdx.get(tp.periodIndex)),
          className: occ.className,
          subjectName: occ.subjectName,
          gapDistance: idx - targetPos,
        };
        break;
      }
    }
  }

  const isOnCampusDay = occupiedPeriodsOnDay.length > 0;
  const exceedsConsecutive = limitEval.projectedConsecutive > limitEval.consecutiveMax;

  let gapCategory: GapCategory;
  let gapCategoryLabel: string;
  let gapSummaryLabel: string;

  if (!isOnCampusDay) {
    gapCategory = 'no_scheduled_classes';
    gapCategoryLabel = 'ক্লাসহীন দিন (সারা দিন ফ্রি)';
    gapSummaryLabel = `এই দিনে কোনো নিয়মিত ক্লাস নেই (${gapPeriodsOnDay.length}টি পিরিয়ড গ্যাপ)`;
  } else if (exceedsConsecutive) {
    gapCategory = 'tight_bridge_gap';
    gapCategoryLabel = 'সংযুক্ত গ্যাপ (একটানা চাপ)';
    const neighbors = [nearestBefore?.periodLabel, nearestAfter?.periodLabel]
      .filter(Boolean)
      .join(' ও ');
    gapSummaryLabel = neighbors
      ? `${gapBlockRangeLabel} গ্যাপ · ${neighbors}-এর মাঝে নিলে একটানা ${limitEval.projectedConsecutive} ক্লাস হবে`
      : `${gapBlockRangeLabel} গ্যাপ · নিলে একটানা ${limitEval.projectedConsecutive} ক্লাস হবে`;
  } else if (nearestBefore && nearestAfter) {
    gapCategory = 'optimal_midday_gap';
    gapCategoryLabel = 'মিড-ডে টিচিং গ্যাপ';
    gapSummaryLabel = `${gapBlockRangeLabel} ফ্রি (${gapStreakAtTarget} পিরিয়ড গ্যাপ) · আগে ${nearestBefore.periodLabel} (${nearestBefore.className}), পরে ${nearestAfter.periodLabel} (${nearestAfter.className})`;
  } else {
    gapCategory = 'open_session_gap';
    gapCategoryLabel = 'সেশনের আগে/পরে ফ্রি';
    gapSummaryLabel = nearestBefore
      ? `${gapBlockRangeLabel} ফ্রি (${gapStreakAtTarget} পিরিয়ড গ্যাপ) · আগে ${nearestBefore.periodLabel} (${nearestBefore.className})`
      : `${gapBlockRangeLabel} ফ্রি (${gapStreakAtTarget} পিরিয়ড গ্যাপ) · পরে ${nearestAfter!.periodLabel} (${nearestAfter!.className})`;
  }

  // Deterministic suitability score prioritizing active-day comfortable teaching gaps + low workload
  let score = 0;
  if (gapCategory === 'optimal_midday_gap') {
    score = 420 + (gapStreakAtTarget >= 2 ? 45 : 22);
  } else if (gapCategory === 'open_session_gap') {
    score = 350 + (gapStreakAtTarget >= 2 ? 25 : 10);
  } else if (gapCategory === 'no_scheduled_classes') {
    score = 230;
  } else {
    score = 135;
  }

  if (isSameSubject) score += 45;
  else if (isSameDepartment) score += 20;

  score -= workload.totalWeeklyLoad * 3;
  score -= workload.totalDailyLoad * 8;
  score -= workload.proxyWeeklyPeriods * 10;

  if (limitEval.hasOverloadWarning) score -= 280;
  else if (limitEval.isNearLimit) score -= 40;

  return {
    targetPeriodIndex,
    totalTeachingPeriodsOnDay: teachingPeriods.length,
    occupiedPeriodsOnDay,
    gapPeriodsOnDay,
    gapStreakAtTarget,
    gapBlockRangeLabel,
    isOnCampusDay,
    gapCategory,
    gapCategoryLabel,
    gapSummaryLabel,
    nearestBefore,
    nearestAfter,
    gapSuitabilityScore: score,
    timeline,
  };
}

/**
 * Checks if a teacher is eligible to be assigned a proxy class.
 * Institutional rules:
 * 1. কো-অর্ডিনেটরদের প্রক্সি ক্লাস দেওয়া যাবে না (Coordinators cannot be assigned proxy classes).
 * 2. যারা ব্লক টিচার (প্লে ও নার্সারি) থাকবে তাদের প্রক্সি ক্লাসেও দেওয়া যাবে না।
 * 3. মোয়াজ্জেম স্যার (বা noProxy ফ্ল্যাগযুক্ত শিক্ষক) কে প্রক্সি ক্লাস দেওয়া যাবে না।
 */
export function isEligibleForProxy(teacher: Teacher, classes?: SchoolClass[]): boolean {
  if (teacher.noProxy) return false;

  const lowerName = (teacher.name || '').toLowerCase();
  if (
    lowerName.includes('moazzem') ||
    lowerName.includes('মোয়াজ্জেম') ||
    lowerName.includes('মোয়াজ্জেম')
  ) {
    return false;
  }

  if (teacher.isCoordinator) return false;
  const desig = (teacher.designation || '').toLowerCase();
  if (
    desig.includes('coordinator') ||
    desig.includes('কো-অর্ডিনেটর') ||
    desig.includes('কো অর্ডিনেটর') ||
    desig.includes('কোঅর্ডিনেটর')
  ) {
    return false;
  }

  if (teacher.isBlockTeacher) return false;
  if (classes) {
    const isPlayNurBlock = classes.some(
      c =>
        (c.id === 'cls-play' || c.id === 'cls-nursery' || c.numericGrade <= -1) &&
        c.blockTeacherIds?.includes(teacher.id)
    );
    if (isPlayNurBlock) return false;
  }
  return true;
}

/**
 * Evaluates all teachers for a specific `(date, day, periodIndex)` slot,
 * analyzing both workload limits AND each teacher's current teaching gaps on that day & period.
 */
export function evaluateProxyCandidatesForSlot(params: {
  date: string;
  day: DayOfWeek;
  periodIndex: number;
  subjectId: string;
  absentTeacherIdsOnDate: string[];
  allEntries: TimetableEntry[];
  existingProxyLogs: ProxyLogEntry[];
  teachers: Teacher[];
  classes: SchoolClass[];
  subjects: Subject[];
  periodTimings?: PeriodTiming[];
  ignoreProxyLogId?: string;
  pendingSameDatePeriods?: { teacherId: string; periodIndex: number }[];
  sortMode?: 'lowest_load' | 'subject_first' | 'gap_fit';
  settings?: SchoolSettings;
}): SlotProxyEvaluation {
  const {
    date,
    day,
    periodIndex,
    subjectId,
    absentTeacherIdsOnDate,
    allEntries,
    existingProxyLogs,
    teachers,
    classes,
    subjects,
    periodTimings,
    ignoreProxyLogId,
    pendingSameDatePeriods = [],
    sortMode = 'lowest_load',
    settings,
  } = params;

  const subjectDept = subjectId ? getDepartmentOfSubject(subjectId) : null;
  const freeCandidates: RankedProxyCandidate[] = [];
  const busyCandidates: BusyProxyCandidate[] = [];

  for (const teacher of teachers) {
    const workload = computeTeacherWorkload(teacher, allEntries, existingProxyLogs, {
      targetDate: date,
      targetDay: day,
      settings,
    });

    if (absentTeacherIdsOnDate.includes(teacher.id)) {
      busyCandidates.push({
        teacher,
        workload,
        reason: 'অনুপস্থিত / ছুটিতে (Absent on Date)',
        reasonCode: 'absent',
      });
      continue;
    }

    if (!isEligibleForProxy(teacher, classes)) {
      busyCandidates.push({
        teacher,
        workload,
        reason: teacher.isCoordinator
          ? 'কো-অর্ডিনেটর (প্রক্সি মুক্ত)'
          : teacher.isBlockTeacher
          ? 'ব্লক টিচার (প্রক্সি মুক্ত)'
          : 'প্রক্সি মুক্ত (Exempted)',
        reasonCode: 'exempt',
      });
      continue;
    }

    if (isTeacherBlockedAtDayPeriod(teacher, day, periodIndex)) {
      busyCandidates.push({
        teacher,
        workload,
        reason: `${day} P${periodIndex} বন্ধ নির্ধারিত`,
        reasonCode: 'blocked_slot',
      });
      continue;
    }

    const regularEntry = allEntries.find(
      e => e.teacherId === teacher.id && e.day === day && e.periodIndex === periodIndex
    );
    if (regularEntry) {
      const clsName = classes.find(c => c.id === regularEntry.classId)?.name || 'Class';
      busyCandidates.push({
        teacher,
        workload,
        reason: `নিয়মিত ক্লাস (${clsName})`,
        reasonCode: 'regular_class',
      });
      continue;
    }

    const existingProxyAtSlot = existingProxyLogs.find(
      p =>
        p.status !== 'cancelled' &&
        p.id !== ignoreProxyLogId &&
        p.proxyTeacherId === teacher.id &&
        p.date === date &&
        p.periodIndex === periodIndex
    );
    const pendingProxyAtSlot = pendingSameDatePeriods.some(
      p => p.teacherId === teacher.id && p.periodIndex === periodIndex
    );
    if (existingProxyAtSlot || pendingProxyAtSlot) {
      busyCandidates.push({
        teacher,
        workload,
        reason: existingProxyAtSlot
          ? `অন্য প্রক্সি নির্ধারিত (${existingProxyAtSlot.className})`
          : 'এই পিরিয়ডে প্রক্সি নির্ধারিত',
        reasonCode: 'existing_proxy',
      });
      continue;
    }

    // Hard institutional rule: A teacher cannot be assigned more than 1 proxy class on the same date
    const existingProxyOnDate = existingProxyLogs.find(
      p =>
        p.status !== 'cancelled' &&
        p.id !== ignoreProxyLogId &&
        p.proxyTeacherId === teacher.id &&
        p.date === date
    );
    const pendingProxyOnDate = pendingSameDatePeriods.find(
      p => p.teacherId === teacher.id
    );
    if (existingProxyOnDate || pendingProxyOnDate) {
      busyCandidates.push({
        teacher,
        workload,
        reason: existingProxyOnDate
          ? `আজ ১টি প্রক্সি নির্ধারিত (${existingProxyOnDate.className} · P${existingProxyOnDate.periodIndex})`
          : `আজ ১টি প্রক্সি নির্ধারিত (P${pendingProxyOnDate!.periodIndex})`,
        reasonCode: 'daily_proxy_limit',
      });
      continue;
    }

    const limitEval = evaluateAssignmentLimits({
      mode: 'proxy',
      teacher,
      day,
      periodIndex,
      date,
      entries: allEntries,
      proxyLogs: existingProxyLogs,
      absentTeacherIdsOnDate,
      ignoreProxyLogId,
      settings,
    });

    const isSameSubject = Boolean(subjectId && teacher.subjectIds.includes(subjectId));
    const isSameDepartment = Boolean(
      subjectId && subjectDept && teacher.subjectIds.some(sId => getDepartmentOfSubject(sId) === subjectDept)
    );

    const gapAnalysis = analyzeTeacherDayGap({
      teacher,
      date,
      day,
      targetPeriodIndex: periodIndex,
      allEntries,
      existingProxyLogs,
      classes,
      subjects,
      periodTimings,
      workload,
      limitEval,
      isSameSubject,
      isSameDepartment,
      ignoreProxyLogId,
    });

    freeCandidates.push({
      teacher,
      workload,
      limitEval,
      isSameSubject,
      isSameDepartment,
      isRecommendedLowestLoad: false,
      isRecommendedGapFit: false,
      gapAnalysis,
      inlineLabel: `Free | Load: ${workload.totalWeeklyLoad}/${workload.weeklyMax} | Proxy: ${workload.proxyWeeklyPeriods}`,
    });
  }

  freeCandidates.sort((a, b) => {
    const aOver = a.limitEval.hasOverloadWarning ? 1 : 0;
    const bOver = b.limitEval.hasOverloadWarning ? 1 : 0;
    if (aOver !== bOver) return aOver - bOver;

    if (sortMode === 'gap_fit') {
      if (a.gapAnalysis.gapSuitabilityScore !== b.gapAnalysis.gapSuitabilityScore) {
        return b.gapAnalysis.gapSuitabilityScore - a.gapAnalysis.gapSuitabilityScore;
      }
    }

    if (sortMode === 'subject_first') {
      if (a.isSameSubject !== b.isSameSubject) return a.isSameSubject ? -1 : 1;
      if (a.isSameDepartment !== b.isSameDepartment) return a.isSameDepartment ? -1 : 1;
    }

    if (a.workload.totalWeeklyLoad !== b.workload.totalWeeklyLoad) {
      return a.workload.totalWeeklyLoad - b.workload.totalWeeklyLoad;
    }

    if (a.isSameSubject !== b.isSameSubject) return a.isSameSubject ? -1 : 1;
    if (a.isSameDepartment !== b.isSameDepartment) return a.isSameDepartment ? -1 : 1;

    if (a.workload.proxyWeeklyPeriods !== b.workload.proxyWeeklyPeriods) {
      return a.workload.proxyWeeklyPeriods - b.workload.proxyWeeklyPeriods;
    }

    return a.workload.totalDailyLoad - b.workload.totalDailyLoad;
  });

  if (freeCandidates.length > 0) {
    const nonOverPool = freeCandidates.filter(c => !c.limitEval.hasOverloadWarning);
    const refPool = nonOverPool.length > 0 ? nonOverPool : freeCandidates;
    const minWeeklyLoad = Math.min(...refPool.map(c => c.workload.totalWeeklyLoad));
    const maxGapScore = Math.max(...refPool.map(c => c.gapAnalysis.gapSuitabilityScore));
    for (const c of refPool) {
      if (c.workload.totalWeeklyLoad === minWeeklyLoad) {
        c.isRecommendedLowestLoad = true;
      }
      if (c.gapAnalysis.gapSuitabilityScore === maxGapScore) {
        c.isRecommendedGapFit = true;
      }
    }
  }

  return { freeCandidates, busyCandidates };
}

/**
 * Standalone analyzer for any specific `(date, day, periodIndex)` slot:
 * analyzes every teacher's current teaching gaps on that day & period and ranks substitute candidates.
 */
export function analyzePeriodTeachingGaps(params: {
  date: string;
  day: DayOfWeek;
  periodIndex: number;
  subjectId?: string;
  absentTeacherIdsOnDate: string[];
  allEntries: TimetableEntry[];
  existingProxyLogs: ProxyLogEntry[];
  teachers: Teacher[];
  classes: SchoolClass[];
  subjects: Subject[];
  periodTimings: PeriodTiming[];
  settings?: SchoolSettings;
}): PeriodGapAnalysisReport {
  const {
    date,
    day,
    periodIndex,
    subjectId = '',
    absentTeacherIdsOnDate,
    allEntries,
    existingProxyLogs,
    teachers,
    classes,
    subjects,
    periodTimings,
    settings,
  } = params;

  const period = periodTimings.find(p => p.periodIndex === periodIndex);
  const evaluation = evaluateProxyCandidatesForSlot({
    date,
    day,
    periodIndex,
    subjectId,
    absentTeacherIdsOnDate,
    allEntries,
    existingProxyLogs,
    teachers,
    classes,
    subjects,
    periodTimings,
    sortMode: 'gap_fit',
    settings,
  });

  let optimalMiddayGap = 0;
  let openSessionGap = 0;
  let tightBridgeGap = 0;
  let offDayFree = 0;

  for (const c of evaluation.freeCandidates) {
    if (c.gapAnalysis.gapCategory === 'optimal_midday_gap') optimalMiddayGap++;
    else if (c.gapAnalysis.gapCategory === 'open_session_gap') openSessionGap++;
    else if (c.gapAnalysis.gapCategory === 'tight_bridge_gap') tightBridgeGap++;
    else offDayFree++;
  }

  return {
    date,
    day,
    periodIndex,
    periodLabel: period?.label || `Period ${periodIndex}`,
    periodTime: period ? `${period.startTime} – ${period.endTime}` : '',
    freeCandidates: evaluation.freeCandidates,
    busyCandidates: evaluation.busyCandidates,
    counts: {
      totalFree: evaluation.freeCandidates.length,
      optimalMiddayGap,
      openSessionGap,
      tightBridgeGap,
      offDayFree,
      busyCount: evaluation.busyCandidates.length,
    },
  };
}

export function generateDailyProxyPlan(
  day: DayOfWeek,
  absentTeacherIds: string[],
  allEntries: TimetableEntry[],
  teachers: Teacher[],
  classes: SchoolClass[],
  subjects: Subject[],
  periodTimings: PeriodTiming[],
  options?: {
    targetDate?: string;
    proxyLogs?: ProxyLogEntry[];
    settings?: SchoolSettings;
  }
): ProxyPlanResult {
  const targetDate = options?.targetDate || getLocalDateStr();
  const proxyLogs = options?.proxyLogs || [];
  const settings = options?.settings;

  const teacherMap = new Map(teachers.map(t => [t.id, t]));
  const classMap = new Map(classes.map(c => [c.id, c]));
  const subjectMap = new Map(subjects.map(s => [s.id, s]));
  const periodMap = new Map(periodTimings.map(p => [p.periodIndex, p]));

  const affectedEntries = allEntries
    .filter(e => e.day === day && absentTeacherIds.includes(e.teacherId))
    .sort((a, b) => a.periodIndex - b.periodIndex);

  const pendingSameDatePeriods: { teacherId: string; periodIndex: number }[] = [];
  const virtualLogs: ProxyLogEntry[] = [...proxyLogs];

  const assignments: ProxyAssignment[] = [];
  let assignedCount = 0;
  let unassignedCount = 0;

  for (const entry of affectedEntries) {
    const period = periodMap.get(entry.periodIndex);
    const cls = classMap.get(entry.classId);
    const sec = cls?.sections.find(s => s.id === entry.sectionId);
    const sub = subjectMap.get(entry.subjectId);
    const absentTch = teacherMap.get(entry.teacherId);

    const alreadySaved = proxyLogs.find(
      p =>
        p.status !== 'cancelled' &&
        p.date === targetDate &&
        p.classId === entry.classId &&
        p.sectionId === entry.sectionId &&
        p.periodIndex === entry.periodIndex &&
        p.subjectId === entry.subjectId
    );
    if (alreadySaved) {
      assignedCount++;
      pendingSameDatePeriods.push({
        teacherId: alreadySaved.proxyTeacherId,
        periodIndex: entry.periodIndex,
      });
      assignments.push({
        id: alreadySaved.id,
        originalEntryId: entry.id,
        date: targetDate,
        day,
        periodIndex: entry.periodIndex,
        periodLabel: alreadySaved.periodLabel || period?.label || `Period ${entry.periodIndex}`,
        periodTime: alreadySaved.periodTime || `${period?.startTime || ''} - ${period?.endTime || ''}`,
        classId: entry.classId,
        className: cls?.name || alreadySaved.className,
        sectionId: entry.sectionId,
        sectionName: sec?.name || alreadySaved.sectionName,
        subjectId: entry.subjectId,
        subjectName: sub?.name || alreadySaved.subjectName,
        subjectColor: sub?.color || alreadySaved.subjectColor || '#3B82F6',
        absentTeacherId: entry.teacherId,
        absentTeacherName: absentTch?.name || alreadySaved.absentTeacherName,
        substituteTeacherId: alreadySaved.proxyTeacherId,
        substituteTeacherName: alreadySaved.proxyTeacherName,
        matchType: alreadySaved.matchType || 'manual',
        matchReason: alreadySaved.matchReason || 'Saved in Proxy Log',
        room: entry.room || sec?.roomNumber || alreadySaved.room,
        status: 'assigned',
        overriddenWarning: alreadySaved.overriddenWarning,
      });
      continue;
    }

    // Merged rule: preserve old priority (Same Subject -> Department Peer -> Free Teacher)
    // while strictly checking same-date proxy clashes, absences, and weekly/daily limits
    const { freeCandidates } = evaluateProxyCandidatesForSlot({
      date: targetDate,
      day,
      periodIndex: entry.periodIndex,
      subjectId: entry.subjectId,
      absentTeacherIdsOnDate: absentTeacherIds,
      allEntries,
      existingProxyLogs: virtualLogs,
      teachers,
      classes,
      subjects,
      periodTimings,
      pendingSameDatePeriods,
      sortMode: 'subject_first',
      settings,
    });

    const nonOverloaded = freeCandidates.filter(c => !c.limitEval.hasOverloadWarning);
    const pool = nonOverloaded.length > 0 ? nonOverloaded : freeCandidates;
    const chosenCandidate = pool[0] || null;
    const chosenTeacher = chosenCandidate?.teacher || null;

    let matchType: ProxyMatchType = 'free_teacher';
    let matchReason = 'Free Period Stand-in (Lowest Load)';

    if (chosenCandidate && chosenTeacher) {
      if (chosenCandidate.isSameSubject) {
        matchType = 'same_subject';
        matchReason = `Same Subject (${sub?.name || 'Subject'}) · Load ${chosenCandidate.workload.totalWeeklyLoad}/${chosenCandidate.workload.weeklyMax}`;
      } else if (chosenCandidate.isSameDepartment) {
        matchType = 'same_department';
        const dept = getDepartmentOfSubject(entry.subjectId) || 'dept';
        matchReason = `Dept Peer (${dept.replace('_', ' ').toUpperCase()}) · Load ${chosenCandidate.workload.totalWeeklyLoad}/${chosenCandidate.workload.weeklyMax}`;
      } else {
        matchType = 'free_teacher';
        matchReason = `Lowest Load (${chosenCandidate.workload.totalWeeklyLoad}/${chosenCandidate.workload.weeklyMax})`;
      }

      assignedCount++;
      pendingSameDatePeriods.push({
        teacherId: chosenTeacher.id,
        periodIndex: entry.periodIndex,
      });

      const assignmentId = `prx-${targetDate}-${entry.id}`;
      virtualLogs.push({
        id: assignmentId,
        date: targetDate,
        day,
        periodIndex: entry.periodIndex,
        periodLabel: period?.label || `Period ${entry.periodIndex}`,
        periodTime: `${period?.startTime || ''} - ${period?.endTime || ''}`,
        classId: entry.classId,
        className: cls?.name || 'Class',
        sectionId: entry.sectionId,
        sectionName: sec?.name || 'Section',
        subjectId: entry.subjectId,
        subjectName: sub?.name || 'Subject',
        absentTeacherId: entry.teacherId,
        absentTeacherName: absentTch?.name || 'Absent Teacher',
        proxyTeacherId: chosenTeacher.id,
        proxyTeacherName: chosenTeacher.name,
        assignedByEmail: 'auto@system.local',
        assignedByName: 'Auto Matcher',
        assignedByRole: 'admin',
        status: 'assigned',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      assignments.push({
        id: assignmentId,
        originalEntryId: entry.id,
        date: targetDate,
        day,
        periodIndex: entry.periodIndex,
        periodLabel: period?.label || `Period ${entry.periodIndex}`,
        periodTime: `${period?.startTime || ''} - ${period?.endTime || ''}`,
        classId: entry.classId,
        className: cls?.name || 'Class',
        sectionId: entry.sectionId,
        sectionName: sec?.name || 'Section',
        subjectId: entry.subjectId,
        subjectName: sub?.name || 'Subject',
        subjectColor: sub?.color || '#3B82F6',
        absentTeacherId: entry.teacherId,
        absentTeacherName: absentTch?.name || 'Absent Teacher',
        substituteTeacherId: chosenTeacher.id,
        substituteTeacherName: chosenTeacher.name,
        matchType,
        matchReason,
        room: entry.room || sec?.roomNumber,
        status: 'assigned',
      });
    } else {
      unassignedCount++;
      assignments.push({
        id: `prx-unassigned-${targetDate}-${entry.id}`,
        originalEntryId: entry.id,
        date: targetDate,
        day,
        periodIndex: entry.periodIndex,
        periodLabel: period?.label || `Period ${entry.periodIndex}`,
        periodTime: `${period?.startTime || ''} - ${period?.endTime || ''}`,
        classId: entry.classId,
        className: cls?.name || 'Class',
        sectionId: entry.sectionId,
        sectionName: sec?.name || 'Section',
        subjectId: entry.subjectId,
        subjectName: sub?.name || 'Subject',
        subjectColor: sub?.color || '#3B82F6',
        absentTeacherId: entry.teacherId,
        absentTeacherName: absentTch?.name || 'Absent Teacher',
        substituteTeacherId: '',
        substituteTeacherName: 'No Free Teacher Available',
        matchType: 'free_teacher',
        matchReason: 'All eligible teachers busy or absent during this period',
        room: entry.room || sec?.roomNumber,
        status: 'unassigned',
      });
    }
  }

  return {
    date: targetDate,
    day,
    absentTeacherIds,
    totalAbsentClasses: affectedEntries.length,
    assignedCount,
    unassignedCount,
    assignments,
  };
}
