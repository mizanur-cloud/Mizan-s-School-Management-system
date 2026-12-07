import {
  AcademicCalendarDayOverride,
  AnnualSubjectPlan,
  AnnualTopicItem,
  DayOfWeek,
  SchoolClass,
  TimetableEntry,
} from '../types';
import {
  ACADEMIC_CALENDAR_2026_DAYS,
  ACADEMIC_CALENDAR_2026_MAP,
  resolveEffectiveCalendarDay,
} from '../data/academicCalendar2026';
import { isPlayOrNursery } from './parallelSubjects';

export const DEFAULT_ACADEMIC_WEEKS = 40;
export const MAX_ANNUAL_CLASSES = 500;
export const MAX_TOPICS_PER_PLAN = 350;
export const MAX_FILES_PER_PLAN = 15;
export const MAX_LESSON_PLAN_RAW_BYTES = 580 * 1024; // ~580 KB raw -> <= 795 KB base64 (< 820,000 char rule cap)
export const MAX_LESSON_PLAN_BASE64_LEN = 820000;

export const ALLOWED_LESSON_PLAN_MIMES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;

export type AllowedLessonPlanMime = (typeof ALLOWED_LESSON_PLAN_MIMES)[number];

const EXTENSION_TO_MIME: Record<string, AllowedLessonPlanMime> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const JS_DAY_TO_ENUM: Record<number, DayOfWeek> = {
  0: 'Sunday',
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
};

export function sanitizeRuleIdSegment(value: string, fallback = 'item'): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

export function buildAnnualPlanId(academicYear: string, classId: string, subjectId: string): string {
  const y = sanitizeRuleIdSegment(academicYear, 'year');
  const c = sanitizeRuleIdSegment(classId, 'class');
  const s = sanitizeRuleIdSegment(subjectId, 'sub');
  return `plan_${y}_${c}_${s}`.slice(0, 160);
}

export function resolveLessonPlanMimeType(
  fileName: string,
  browserMime?: string
): AllowedLessonPlanMime | null {
  const normalizedMime = (browserMime || '').trim().toLowerCase();
  if ((ALLOWED_LESSON_PLAN_MIMES as readonly string[]).includes(normalizedMime)) {
    return normalizedMime as AllowedLessonPlanMime;
  }
  const ext = fileName.trim().split('.').pop()?.toLowerCase() || '';
  return EXTENSION_TO_MIME[ext] || null;
}

export function validateLessonPlanCandidate(params: {
  fileName: string;
  mimeType?: string;
  fileSize: number;
  existingFileCount?: number;
}): { ok: true; resolvedMime: AllowedLessonPlanMime } | { ok: false; error: string } {
  const { fileName, mimeType, fileSize, existingFileCount = 0 } = params;

  if (existingFileCount >= MAX_FILES_PER_PLAN) {
    return {
      ok: false,
      error: `প্রতিটি বিষয়ে সর্বোচ্চ ${MAX_FILES_PER_PLAN}টি লেসন প্ল্যান ফাইল যুক্ত করা যাবে।`,
    };
  }

  const resolvedMime = resolveLessonPlanMimeType(fileName, mimeType);
  if (!resolvedMime) {
    return {
      ok: false,
      error: 'শুধুমাত্র Word (.doc, .docx), PDF (.pdf), অথবা Excel (.xls, .xlsx) ফাইল আপলোড করা যাবে।',
    };
  }

  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    return {
      ok: false,
      error: 'ফাইলটি খালি বা অকার্যকর। অনুগ্রহ করে সঠিক ফাইল নির্বাচন করুন।',
    };
  }

  if (fileSize > MAX_LESSON_PLAN_RAW_BYTES) {
    const kbLimit = Math.round(MAX_LESSON_PLAN_RAW_BYTES / 1024);
    const actualKb = Math.round(fileSize / 1024);
    return {
      ok: false,
      error: `ফাইলের সাইজ ${actualKb} KB — ক্লাউড ডাটাবেসে সর্বোচ্চ ${kbLimit} KB পর্যন্ত Word/PDF/Excel ফাইল আপলোড করা যায়। অনুগ্রহ করে ফাইলটি কমপ্রেস করে চেষ্টা করুন।`,
    };
  }

  return { ok: true, resolvedMime };
}

export function getLessonPlanFileKind(mimeType: string, fileName: string): 'word' | 'pdf' | 'excel' {
  const lowerMime = mimeType.toLowerCase();
  const lowerName = fileName.toLowerCase();
  if (lowerMime.includes('pdf') || lowerName.endsWith('.pdf')) return 'pdf';
  if (
    lowerMime.includes('excel') ||
    lowerMime.includes('spreadsheet') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.xlsx')
  ) {
    return 'excel';
  }
  return 'word';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function getWeeklyPeriodsForClassSubject(
  cls: SchoolClass | undefined,
  subjectId: string,
  entries: TimetableEntry[]
): number {
  if (!cls) return 4;

  if (isPlayOrNursery(cls) && subjectId === 'sub-block-play-nur') {
    const scheduledFirstSec = cls.sections[0]
      ? entries.filter(e => e.classId === cls.id && e.sectionId === cls.sections[0].id).length
      : 0;
    return scheduledFirstSec > 0 ? scheduledFirstSec : (cls.maxPeriods || 4) * 5;
  }

  const baseReq = cls.subjectRequirements.find(r => r.subjectId === subjectId);
  if (baseReq && baseReq.periodsPerWeek > 0) {
    return baseReq.periodsPerWeek;
  }

  // Fallback to section-level config if subject is configured per-section
  for (const sec of cls.sections) {
    const cfg = sec.subjectConfigs?.[subjectId];
    if (cfg && typeof cfg.periodsPerWeek === 'number' && cfg.periodsPerWeek > 0) {
      return cfg.periodsPerWeek;
    }
  }

  // Fallback to actual scheduled entries in primary section
  if (cls.sections[0]) {
    const secCount = entries.filter(
      e => e.classId === cls.id && e.sectionId === cls.sections[0].id && e.subjectId === subjectId
    ).length;
    if (secCount > 0) return secCount;
  }

  return 4;
}

export function suggestAnnualClassTotal(
  cls: SchoolClass | undefined,
  subjectId: string,
  entries: TimetableEntry[],
  academicWeeks: number = DEFAULT_ACADEMIC_WEEKS,
  calendarOptions?: {
    academicYear?: string;
    workingDays?: DayOfWeek[];
    offDates?: Iterable<string>;
    calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
    calendarStats?: CalendarActiveClassStats;
  }
): number {
  if (calendarOptions && cls) {
    const res = computeYearlyClassCountForClassSubject({
      cls,
      subjectId,
      entries,
      workingDays: calendarOptions.workingDays || [
        'Sunday',
        'Monday',
        'Tuesday',
        'Wednesday',
        'Thursday',
      ],
      academicYear: calendarOptions.academicYear || '2026',
      offDates: calendarOptions.offDates,
      calendarOverrides: calendarOptions.calendarOverrides,
      academicWeeks,
      calendarStats: calendarOptions.calendarStats,
    });
    return Math.max(1, Math.min(MAX_ANNUAL_CLASSES, res.yearlyTotal));
  }
  const weekly = getWeeklyPeriodsForClassSubject(cls, subjectId, entries);
  const safeWeeks = Math.max(1, Math.min(52, Math.round(academicWeeks)));
  return Math.max(1, Math.min(MAX_ANNUAL_CLASSES, Math.round(weekly * safeWeeks)));
}

export function computeAnnualProgress(
  plan: Pick<AnnualSubjectPlan, 'totalClassesPlanned' | 'completedClasses' | 'topics'> | undefined,
  suggestedTotal: number
): {
  total: number;
  completed: number;
  remaining: number;
  percent: number;
  topicCount: number;
  completedTopicCount: number;
} {
  const total = Math.max(
    1,
    Math.min(MAX_ANNUAL_CLASSES, Math.round(plan?.totalClassesPlanned ?? suggestedTotal))
  );
  const topics = plan?.topics || [];
  const completedTopicCount = topics.filter(t => t.isCompleted).length;
  const rawCompleted = plan ? plan.completedClasses : 0;
  const completed = Math.max(0, Math.min(total, Math.round(rawCompleted)));
  const remaining = Math.max(0, total - completed);
  const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  return {
    total,
    completed,
    remaining,
    percent,
    topicCount: topics.length,
    completedTopicCount,
  };
}

export function getPrimarySectionIdForClassSubject(
  entries: TimetableEntry[],
  classId: string,
  subjectId: string,
  cls?: SchoolClass
): string | undefined {
  const matching = entries.filter(e => e.classId === classId && e.subjectId === subjectId);
  if (matching.length === 0) return undefined;

  const sectionIdsPresent = new Set(matching.map(e => e.sectionId).filter(Boolean));
  if (cls && cls.sections.length > 0) {
    for (const sec of cls.sections) {
      if (sectionIdsPresent.has(sec.id)) {
        return sec.id;
      }
    }
  }

  return Array.from(sectionIdsPresent).sort()[0];
}

export function getActiveDaysForClassSubject(
  workingDays: DayOfWeek[],
  entries: TimetableEntry[],
  classId: string,
  subjectId: string,
  preferredSectionId?: string,
  cls?: SchoolClass
): DayOfWeek[] {
  const primarySectionId =
    preferredSectionId || getPrimarySectionIdForClassSubject(entries, classId, subjectId, cls);

  const scheduledDaysSet = new Set<DayOfWeek>();
  entries.forEach(e => {
    if (e.classId !== classId || e.subjectId !== subjectId) return;
    if (primarySectionId && e.sectionId !== primarySectionId) return;
    scheduledDaysSet.add(e.day);
  });

  // Fallback across all sections of the class if preferredSectionId had no entries
  if (scheduledDaysSet.size === 0 && primarySectionId) {
    entries.forEach(e => {
      if (e.classId === classId && e.subjectId === subjectId) {
        scheduledDaysSet.add(e.day);
      }
    });
  }

  const activeDays =
    scheduledDaysSet.size > 0
      ? workingDays.filter(d => scheduledDaysSet.has(d))
      : workingDays;
  return activeDays.length > 0 ? activeDays : workingDays;
}

export function getRoutineDaysSummaryForSubject(params: {
  workingDays: DayOfWeek[];
  entries: TimetableEntry[];
  classId: string;
  subjectId: string;
  cls?: SchoolClass;
}): {
  activeDays: DayOfWeek[];
  hasExplicitRoutineEntries: boolean;
  primarySectionId?: string;
} {
  const { workingDays, entries, classId, subjectId, cls } = params;
  const primarySectionId = getPrimarySectionIdForClassSubject(entries, classId, subjectId, cls);
  const hasExplicitRoutineEntries = entries.some(
    e => e.classId === classId && e.subjectId === subjectId
  );
  const activeDays = getActiveDaysForClassSubject(
    workingDays,
    entries,
    classId,
    subjectId,
    primarySectionId,
    cls
  );
  return { activeDays, hasExplicitRoutineEntries, primarySectionId };
}

export interface CalendarActiveClassStats {
  academicYear: string;
  hasCalendarSchedule: boolean;
  totalCalendarDays: number;
  totalOffDays: number;
  totalActiveClassDays: number;
  totalExamOnlyDays: number;
  totalEventOnlyDays: number;
  activeDateKeys: string[];
  activeDateSet: Set<string>;
  weekdayCounts: Record<DayOfWeek, number>;
}

const ALL_WEEKDAYS_ORDER: DayOfWeek[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function createEmptyWeekdayCounts(): Record<DayOfWeek, number> {
  return {
    Sunday: 0,
    Monday: 0,
    Tuesday: 0,
    Wednesday: 0,
    Thursday: 0,
    Friday: 0,
    Saturday: 0,
  };
}

function getDayEnumFromIsoDate(isoDate: string): DayOfWeek {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const utc = new Date(
    Date.UTC(Number(yStr) || 2026, (Number(mStr) || 1) - 1, Number(dStr) || 1)
  );
  return JS_DAY_TO_ENUM[utc.getUTCDay()];
}

export function isActiveAcademicClassDate(params: {
  dateKey: string;
  offDateSet: Set<string>;
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  workingDays?: DayOfWeek[];
}): boolean {
  const { dateKey, offDateSet, calendarOverrides, workingDays } = params;
  if (offDateSet.has(dateKey)) return false;

  const seed = ACADEMIC_CALENDAR_2026_MAP[dateKey];
  if (seed) {
    const effective = resolveEffectiveCalendarDay(seed, calendarOverrides?.[dateKey]);
    return effective.primary.color === 'blue' || effective.secondary?.color === 'blue';
  }

  const dayEnum = getDayEnumFromIsoDate(dateKey);
  if (workingDays && workingDays.length > 0) {
    return workingDays.includes(dayEnum);
  }
  return dayEnum !== 'Friday' && dayEnum !== 'Saturday';
}

export function getCalendarActiveClassStats(params: {
  academicYear?: string;
  offDates?: Iterable<string>;
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  workingDays?: DayOfWeek[];
}): CalendarActiveClassStats {
  const academicYear = params.academicYear || '2026';
  const offDateSet = new Set(params.offDates || []);
  const yearMatch = academicYear.trim().match(/^(\d{4})/);
  const yearNum = yearMatch ? Number(yearMatch[1]) : 2026;
  const weekdayCounts = createEmptyWeekdayCounts();
  const activeDateKeys: string[] = [];
  const activeDateSet = new Set<string>();

  if (yearNum === 2026) {
    let totalExamOnlyDays = 0;
    let totalEventOnlyDays = 0;
    let totalOffDays = 0;

    for (const seed of ACADEMIC_CALENDAR_2026_DAYS) {
      if (offDateSet.has(seed.dateKey)) {
        totalOffDays++;
        continue;
      }
      const eff = resolveEffectiveCalendarDay(seed, params.calendarOverrides?.[seed.dateKey]);
      const isBlueRegularClass =
        eff.primary.color === 'blue' || eff.secondary?.color === 'blue';

      if (isBlueRegularClass) {
        activeDateKeys.push(seed.dateKey);
        activeDateSet.add(seed.dateKey);
        const dayEnum = getDayEnumFromIsoDate(seed.dateKey);
        weekdayCounts[dayEnum] = (weekdayCounts[dayEnum] || 0) + 1;
      } else if (eff.primary.color === 'olive' || eff.secondary?.color === 'olive') {
        totalExamOnlyDays++;
      } else {
        totalEventOnlyDays++;
      }
    }

    return {
      academicYear,
      hasCalendarSchedule: true,
      totalCalendarDays: ACADEMIC_CALENDAR_2026_DAYS.length,
      totalOffDays,
      totalActiveClassDays: activeDateKeys.length,
      totalExamOnlyDays,
      totalEventOnlyDays,
      activeDateKeys,
      activeDateSet,
      weekdayCounts,
    };
  }

  // Fallback for non-2026 academic years
  const workingDays = params.workingDays || [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
  ];
  const cursor = new Date(Date.UTC(yearNum, 0, 1));
  let totalCalendarDays = 0;
  let totalOffDays = 0;
  while (cursor.getUTCFullYear() === yearNum) {
    totalCalendarDays++;
    const dateKey = cursor.toISOString().slice(0, 10);
    const dayEnum = JS_DAY_TO_ENUM[cursor.getUTCDay()];
    if (offDateSet.has(dateKey)) {
      totalOffDays++;
    } else if (workingDays.includes(dayEnum)) {
      activeDateKeys.push(dateKey);
      activeDateSet.add(dateKey);
      weekdayCounts[dayEnum] = (weekdayCounts[dayEnum] || 0) + 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return {
    academicYear,
    hasCalendarSchedule: false,
    totalCalendarDays,
    totalOffDays,
    totalActiveClassDays: activeDateKeys.length,
    totalExamOnlyDays: 0,
    totalEventOnlyDays: 0,
    activeDateKeys,
    activeDateSet,
    weekdayCounts,
  };
}

export function getRoutinePeriodsByDayForClassSubject(params: {
  entries: TimetableEntry[];
  classId: string;
  subjectId: string;
  preferredSectionId?: string;
  cls?: SchoolClass;
}): {
  periodsByDay: Record<DayOfWeek, number>;
  primarySectionId?: string;
  hasExplicitRoutineEntries: boolean;
} {
  const { entries, classId, subjectId, preferredSectionId, cls } = params;
  const primarySectionId =
    preferredSectionId || getPrimarySectionIdForClassSubject(entries, classId, subjectId, cls);
  const periodsByDay = createEmptyWeekdayCounts();
  let matchCount = 0;

  for (const e of entries) {
    if (e.classId !== classId || e.subjectId !== subjectId) continue;
    if (primarySectionId && e.sectionId !== primarySectionId) continue;
    periodsByDay[e.day] = (periodsByDay[e.day] || 0) + 1;
    matchCount++;
  }

  if (matchCount === 0 && primarySectionId) {
    for (const e of entries) {
      if (e.classId === classId && e.subjectId === subjectId) {
        periodsByDay[e.day] = (periodsByDay[e.day] || 0) + 1;
        matchCount++;
      }
    }
  }

  return {
    periodsByDay,
    primarySectionId,
    hasExplicitRoutineEntries: matchCount > 0,
  };
}

export interface YearlySubjectClassCountResult {
  yearlyTotal: number;
  weeklyPeriods: number;
  primarySectionId?: string;
  periodsByDay: Record<DayOfWeek, number>;
  activeDays: DayOfWeek[];
  hasExplicitRoutineEntries: boolean;
  source: 'routine_calendar' | 'estimated_calendar';
  calendarStats: CalendarActiveClassStats;
}

export function computeYearlyClassCountForClassSubject(params: {
  cls: SchoolClass | undefined;
  subjectId: string;
  entries: TimetableEntry[];
  workingDays: DayOfWeek[];
  academicYear?: string;
  offDates?: Iterable<string>;
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  academicWeeks?: number;
  calendarStats?: CalendarActiveClassStats;
}): YearlySubjectClassCountResult {
  const {
    cls,
    subjectId,
    entries,
    workingDays,
    academicYear = '2026',
    offDates,
    calendarOverrides,
    academicWeeks = DEFAULT_ACADEMIC_WEEKS,
  } = params;

  const calendarStats =
    params.calendarStats ||
    getCalendarActiveClassStats({
      academicYear,
      offDates,
      calendarOverrides,
      workingDays,
    });

  if (!cls) {
    const empty = createEmptyWeekdayCounts();
    return {
      yearlyTotal: 0,
      weeklyPeriods: 0,
      periodsByDay: empty,
      activeDays: workingDays,
      hasExplicitRoutineEntries: false,
      source: 'estimated_calendar',
      calendarStats,
    };
  }

  const { periodsByDay, primarySectionId, hasExplicitRoutineEntries } =
    getRoutinePeriodsByDayForClassSubject({
      entries,
      classId: cls.id,
      subjectId,
      cls,
    });

  const activeDays = ALL_WEEKDAYS_ORDER.filter(d => periodsByDay[d] > 0);

  if (hasExplicitRoutineEntries) {
    let yearlyTotal = 0;
    let weeklyPeriods = 0;
    for (const day of ALL_WEEKDAYS_ORDER) {
      const pCount = periodsByDay[day] || 0;
      if (pCount > 0) {
        weeklyPeriods += pCount;
        yearlyTotal += pCount * (calendarStats.weekdayCounts[day] || 0);
      }
    }
    return {
      yearlyTotal: Math.max(0, Math.min(MAX_ANNUAL_CLASSES, yearlyTotal)),
      weeklyPeriods,
      primarySectionId,
      periodsByDay,
      activeDays: activeDays.length > 0 ? activeDays : workingDays,
      hasExplicitRoutineEntries: true,
      source: 'routine_calendar',
      calendarStats,
    };
  }

  // Fallback when subject is configured on the class but has no placed routine entries yet
  const weeklyPeriods = getWeeklyPeriodsForClassSubject(cls, subjectId, entries);
  const estimated =
    calendarStats.totalActiveClassDays > 0
      ? Math.round(
          (weeklyPeriods / Math.max(1, workingDays.length)) * calendarStats.totalActiveClassDays
        )
      : weeklyPeriods * Math.max(1, Math.min(52, Math.round(academicWeeks)));

  return {
    yearlyTotal: Math.max(0, Math.min(MAX_ANNUAL_CLASSES, estimated)),
    weeklyPeriods,
    primarySectionId,
    periodsByDay,
    activeDays: workingDays,
    hasExplicitRoutineEntries: false,
    source: 'estimated_calendar',
    calendarStats,
  };
}

export function getDefaultAcademicStartDate(
  academicYear = '2026',
  offDates?: Iterable<string>,
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>
): string {
  const yearMatch = academicYear.trim().match(/^(\d{4})/);
  const yearNum = yearMatch ? Number(yearMatch[1]) : 2026;
  const offSet = new Set(offDates || []);
  const cursor = new Date(Date.UTC(yearNum, 0, 1));
  for (let i = 0; i < 180; i++) {
    const iso = cursor.toISOString().slice(0, 10);
    if (
      isActiveAcademicClassDate({
        dateKey: iso,
        offDateSet: offSet,
        calendarOverrides,
      })
    ) {
      return iso;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return `${yearNum}-01-11`;
}

export function getFirstClassStartDateForSubject(params: {
  academicYear?: string;
  workingDays: DayOfWeek[];
  entries: TimetableEntry[];
  classId: string;
  subjectId: string;
  offDates?: Iterable<string>;
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  preferredSectionId?: string;
  cls?: SchoolClass;
}): string {
  const {
    academicYear = '2026',
    workingDays,
    entries,
    classId,
    subjectId,
    offDates,
    calendarOverrides,
    preferredSectionId,
    cls,
  } = params;
  const yearMatch = academicYear.trim().match(/^(\d{4})/);
  const yearNum = yearMatch ? Number(yearMatch[1]) : 2026;
  const offSet = new Set(offDates || []);
  const activeDays = getActiveDaysForClassSubject(
    workingDays,
    entries,
    classId,
    subjectId,
    preferredSectionId,
    cls
  );

  const cursor = new Date(Date.UTC(yearNum, 0, 1));
  for (let i = 0; i < 200; i++) {
    const dayEnum = JS_DAY_TO_ENUM[cursor.getUTCDay()];
    const iso = cursor.toISOString().slice(0, 10);
    if (
      activeDays.includes(dayEnum) &&
      isActiveAcademicClassDate({
        dateKey: iso,
        offDateSet: offSet,
        calendarOverrides,
        workingDays,
      })
    ) {
      return iso;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return getDefaultAcademicStartDate(academicYear, offSet, calendarOverrides);
}

export function collectValidSchoolDates(params: {
  startDate: string;
  workingDays: DayOfWeek[];
  entries: TimetableEntry[];
  classId: string;
  subjectId: string;
  count: number;
  offDates?: Iterable<string>;
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  preferredSectionId?: string;
  cls?: SchoolClass;
}): string[] {
  const {
    startDate,
    workingDays,
    entries,
    classId,
    subjectId,
    count,
    offDates,
    calendarOverrides,
    preferredSectionId,
    cls,
  } = params;
  const targetCount = Math.max(0, Math.min(MAX_TOPICS_PER_PLAN, Math.round(count)));
  if (targetCount === 0) return [];

  const { periodsByDay, hasExplicitRoutineEntries } = getRoutinePeriodsByDayForClassSubject({
    entries,
    classId,
    subjectId,
    preferredSectionId,
    cls,
  });

  const fallbackDays = getActiveDaysForClassSubject(
    workingDays,
    entries,
    classId,
    subjectId,
    preferredSectionId,
    cls
  );
  if (fallbackDays.length === 0) return [];

  const offDateSet = new Set(offDates || []);
  const [yStr, mStr, dStr] = startDate.split('-');
  const startUtc = new Date(
    Date.UTC(Number(yStr) || new Date().getFullYear(), (Number(mStr) || 1) - 1, Number(dStr) || 1)
  );

  const dates: string[] = [];
  const cursor = new Date(startUtc.getTime());
  let guard = 0;

  while (dates.length < targetCount && guard < 900) {
    guard++;
    const dayEnum = JS_DAY_TO_ENUM[cursor.getUTCDay()];
    const isoDate = cursor.toISOString().slice(0, 10);
    if (
      fallbackDays.includes(dayEnum) &&
      isActiveAcademicClassDate({
        dateKey: isoDate,
        offDateSet,
        calendarOverrides,
        workingDays,
      })
    ) {
      const slotsOnThisDay = hasExplicitRoutineEntries
        ? Math.max(1, periodsByDay[dayEnum] || 1)
        : 1;
      for (let k = 0; k < slotsOnThisDay && dates.length < targetCount; k++) {
        dates.push(isoDate);
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return dates;
}

export function generateScheduleTopicSlots(params: {
  startDate: string; // YYYY-MM-DD
  workingDays: DayOfWeek[];
  entries: TimetableEntry[];
  classId: string;
  subjectId: string;
  count: number;
  existingTopics: AnnualTopicItem[];
  offDates?: Iterable<string>;
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  preferredSectionId?: string;
  cls?: SchoolClass;
}): AnnualTopicItem[] {
  const {
    startDate,
    workingDays,
    entries,
    classId,
    subjectId,
    count,
    existingTopics,
    offDates,
    calendarOverrides,
    preferredSectionId,
    cls,
  } = params;
  const maxAllowedNew = Math.max(0, MAX_TOPICS_PER_PLAN - existingTopics.length);
  const targetCount = Math.min(maxAllowedNew, Math.max(1, Math.round(count)));
  if (targetCount === 0) return [];

  const validDates = collectValidSchoolDates({
    startDate,
    workingDays,
    entries,
    classId,
    subjectId,
    count: targetCount,
    offDates,
    calendarOverrides,
    preferredSectionId,
    cls,
  });

  const highestClassNo = existingTopics.reduce(
    (max, t) => Math.max(max, Number(t.classNumber) || 0),
    0
  );

  return validDates.map((isoDate, idx) => ({
    id: `top-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    classNumber: highestClassNo + idx + 1,
    date: isoDate,
    topic: '',
    isCompleted: false,
  }));
}

export function assignDatesToTopicsSkippingOffDays(params: {
  startDate: string;
  workingDays: DayOfWeek[];
  entries: TimetableEntry[];
  classId: string;
  subjectId: string;
  topics: AnnualTopicItem[];
  targetTotalClasses?: number;
  offDates?: Iterable<string>;
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  overwriteExistingDates?: boolean;
  preferredSectionId?: string;
  cls?: SchoolClass;
}): AnnualTopicItem[] {
  const {
    startDate,
    workingDays,
    entries,
    classId,
    subjectId,
    topics,
    targetTotalClasses,
    offDates,
    calendarOverrides,
    overwriteExistingDates = true,
    preferredSectionId,
    cls,
  } = params;

  const offSet = new Set(offDates || []);
  const sorted = [...topics].sort((a, b) => a.classNumber - b.classNumber);
  const desiredCount = Math.min(
    MAX_TOPICS_PER_PLAN,
    Math.max(sorted.length, targetTotalClasses ? Math.round(targetTotalClasses) : sorted.length)
  );

  const normalized: AnnualTopicItem[] = [];
  for (let i = 0; i < desiredCount; i++) {
    const existing = sorted[i];
    if (existing) {
      normalized.push({ ...existing, classNumber: i + 1 });
    } else {
      normalized.push({
        id: `top-${Date.now().toString(36)}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        classNumber: i + 1,
        topic: '',
        isCompleted: false,
      });
    }
  }

  if (overwriteExistingDates) {
    const dates = collectValidSchoolDates({
      startDate,
      workingDays,
      entries,
      classId,
      subjectId,
      count: normalized.length,
      offDates: offSet,
      calendarOverrides,
      preferredSectionId,
      cls,
    });
    return normalized.map((item, idx) => ({
      ...item,
      date: dates[idx] || item.date,
    }));
  }

  const isDateActive = (d?: string): d is string =>
    typeof d === 'string' &&
    d.length > 0 &&
    isActiveAcademicClassDate({
      dateKey: d,
      offDateSet: offSet,
      calendarOverrides,
      workingDays,
    });

  // Only fill missing or non-active dates while keeping valid existing dates untouched
  const needsCount = normalized.filter(item => !isDateActive(item.date)).length;
  if (needsCount === 0) return normalized;

  const candidateDates = collectValidSchoolDates({
    startDate,
    workingDays,
    entries,
    classId,
    subjectId,
    count: Math.min(MAX_TOPICS_PER_PLAN, normalized.length + 60),
    offDates: offSet,
    calendarOverrides,
    preferredSectionId,
    cls,
  });

  const usedDates = new Set(
    normalized.map(t => t.date).filter((d): d is string => isDateActive(d))
  );
  const availablePool = candidateDates.filter(d => !usedDates.has(d));
  let poolIdx = 0;

  return normalized.map(item => {
    if (isDateActive(item.date)) return item;
    const assigned = availablePool[poolIdx++];
    return assigned ? { ...item, date: assigned } : { ...item, date: undefined };
  });
}

export function shiftConflictingTopicDates(params: {
  topics: AnnualTopicItem[];
  startDate: string;
  workingDays: DayOfWeek[];
  entries: TimetableEntry[];
  classId: string;
  subjectId: string;
  offDates: Iterable<string>;
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  preferredSectionId?: string;
  cls?: SchoolClass;
}): { updated: AnnualTopicItem[]; shiftedCount: number } {
  const {
    topics,
    startDate,
    workingDays,
    entries,
    classId,
    subjectId,
    offDates,
    calendarOverrides,
    preferredSectionId,
    cls,
  } = params;
  const offSet = new Set(offDates);
  const conflicts = topics.filter(
    t =>
      t.date &&
      !isActiveAcademicClassDate({
        dateKey: t.date,
        offDateSet: offSet,
        calendarOverrides,
        workingDays,
      })
  ).length;
  if (conflicts === 0) {
    return { updated: topics, shiftedCount: 0 };
  }

  const sorted = [...topics].sort((a, b) => a.classNumber - b.classNumber);
  const earliestExistingValid = sorted
    .map(t => t.date)
    .filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()[0];
  const anchorStart = earliestExistingValid || startDate;

  const reassigned = assignDatesToTopicsSkippingOffDays({
    startDate: anchorStart,
    workingDays,
    entries,
    classId,
    subjectId,
    topics: sorted,
    targetTotalClasses: sorted.length,
    offDates: offSet,
    calendarOverrides,
    overwriteExistingDates: true,
    preferredSectionId,
    cls,
  });

  let changedCount = 0;
  reassigned.forEach((nextItem, idx) => {
    if (nextItem.date !== sorted[idx]?.date) {
      changedCount++;
    }
  });

  return { updated: reassigned, shiftedCount: Math.max(conflicts, changedCount) };
}

export function syncAnnualPlanDatesWithRoutine(params: {
  plan: AnnualSubjectPlan;
  workingDays: DayOfWeek[];
  entries: TimetableEntry[];
  offDates?: Iterable<string>;
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  academicYearFallback?: string;
  classes?: SchoolClass[];
  syncPlannedTotal?: boolean;
}): {
  updatedPlan: AnnualSubjectPlan;
  changed: boolean;
  janStart: string;
  activeDays: DayOfWeek[];
  hasExplicitRoutineEntries: boolean;
  yearlyTotal: number;
} {
  const {
    plan,
    workingDays,
    entries,
    offDates,
    calendarOverrides,
    academicYearFallback = '2026',
    classes,
    syncPlannedTotal = false,
  } = params;
  const academicYear = plan.academicYear || academicYearFallback;
  const cls = classes?.find(c => c.id === plan.classId);
  const { activeDays, hasExplicitRoutineEntries, primarySectionId } =
    getRoutineDaysSummaryForSubject({
      workingDays,
      entries,
      classId: plan.classId,
      subjectId: plan.subjectId,
      cls,
    });

  const yearlyCountRes = computeYearlyClassCountForClassSubject({
    cls,
    subjectId: plan.subjectId,
    entries,
    workingDays,
    academicYear,
    offDates,
    calendarOverrides,
  });
  const targetYearlyTotal =
    yearlyCountRes.yearlyTotal > 0 ? yearlyCountRes.yearlyTotal : plan.totalClassesPlanned;

  const janStart = getFirstClassStartDateForSubject({
    academicYear,
    workingDays,
    entries,
    classId: plan.classId,
    subjectId: plan.subjectId,
    offDates,
    calendarOverrides,
    preferredSectionId: primarySectionId,
    cls,
  });

  const sortedOriginal = [...(plan.topics || [])].sort((a, b) => a.classNumber - b.classNumber);
  const canonicalTopics =
    sortedOriginal.length > 0
      ? assignDatesToTopicsSkippingOffDays({
          startDate: janStart,
          workingDays,
          entries,
          classId: plan.classId,
          subjectId: plan.subjectId,
          topics: sortedOriginal,
          targetTotalClasses: sortedOriginal.length,
          offDates,
          calendarOverrides,
          overwriteExistingDates: true,
          preferredSectionId: primarySectionId,
          cls,
        })
      : [];

  const datesChanged = canonicalTopics.some(
    (topic, idx) =>
      topic.date !== sortedOriginal[idx]?.date ||
      topic.classNumber !== sortedOriginal[idx]?.classNumber
  );

  const totalChanged =
    syncPlannedTotal &&
    yearlyCountRes.yearlyTotal > 0 &&
    plan.totalClassesPlanned !== targetYearlyTotal;

  if (!datesChanged && !totalChanged) {
    return {
      updatedPlan: plan,
      changed: false,
      janStart,
      activeDays,
      hasExplicitRoutineEntries,
      yearlyTotal: targetYearlyTotal,
    };
  }

  return {
    updatedPlan: {
      ...plan,
      ...(totalChanged ? { totalClassesPlanned: targetYearlyTotal } : {}),
      ...(datesChanged ? { topics: canonicalTopics } : {}),
    },
    changed: true,
    janStart,
    activeDays,
    hasExplicitRoutineEntries,
    yearlyTotal: targetYearlyTotal,
  };
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
