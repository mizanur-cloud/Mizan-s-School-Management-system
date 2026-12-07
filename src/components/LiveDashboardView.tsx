import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  AcademicCalendarDayOverride,
  AnnualSubjectPlan,
  DayOfWeek,
  LessonPlanEntry,
  PeriodTiming,
  ProxyLogEntry,
  SchoolClass,
  SchoolSettings,
  Subject,
  Teacher,
  TimetableEntry,
} from '../types';
import {
  ACADEMIC_CALENDAR_2026_MAP,
  resolveEffectiveCalendarDay,
} from '../data/academicCalendar2026';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BookMarked,
  BookOpen,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Coffee,
  DoorOpen,
  FileText,
  Home,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Search,
  Timer,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { BENGALI_DAY_NAMES, isSlotDismissed } from '../services/scheduleTiers';
import { SchoolCrestLogo } from './SchoolCrestLogo';
import { useViewMode } from '../context/ViewModeContext';
import { TeacherQuickRoutineModal } from './TeacherQuickRoutineModal';

interface LiveDashboardViewProps {
  classes: SchoolClass[];
  teachers: Teacher[];
  subjects: Subject[];
  workingDays: DayOfWeek[];
  periodTimings: PeriodTiming[];
  entries: TimetableEntry[];
  proxyLogs?: ProxyLogEntry[];
  annualPlans?: AnnualSubjectPlan[];
  lessonPlans?: LessonPlanEntry[];
  offDates?: string[];
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  settings: SchoolSettings;
  onSelectClassSection: (classId: string, sectionId: string) => void;
  onSelectTeacher: (teacherId: string) => void;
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

interface ParsedPeriodWindow {
  period: PeriodTiming;
  startMinutes: number;
  endMinutes: number;
}

function parseTimeStringToMinutes(raw: string, minHintMinutes: number = 0): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase();
  const match = cleaned.match(/^(\d{1,2})[:.](\d{2})(?:\s*(AM|PM))?$/);
  if (!match) return null;

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const meridiem = match[3];

  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes < 0 || minutes > 59) {
    return null;
  }

  if (meridiem) {
    if (hours === 12) hours = 0;
    if (meridiem === 'PM') hours += 12;
  } else {
    if (hours * 60 + minutes < minHintMinutes && hours < 12) {
      hours += 12;
    }
  }

  return hours * 60 + minutes;
}

function buildParsedWindows(periodTimings: PeriodTiming[]): ParsedPeriodWindow[] {
  const sorted = [...periodTimings].sort((a, b) => a.periodIndex - b.periodIndex);
  let lastEnd = 7 * 60;
  const result: ParsedPeriodWindow[] = [];

  for (const period of sorted) {
    const start = parseTimeStringToMinutes(period.startTime, lastEnd);
    const end = parseTimeStringToMinutes(period.endTime, start ?? lastEnd);
    if (start !== null && end !== null && end > start) {
      result.push({ period, startMinutes: start, endMinutes: end });
      lastEnd = end;
    }
  }
  return result;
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

function toLocalDateKey(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function extractNumericClassLevel(cls: SchoolClass): number | null {
  const bnToEn = cls.name
    .replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .trim();
  const match = bnToEn.match(/^(?:class|শ্রেণি|শ্রেণী)?\s*[-:]?\s*(10|[1-9])\b/i);
  if (!match) return null;
  const level = parseInt(match[1], 10);
  return level >= 1 && level <= 10 ? level : null;
}

interface DailyTopicSnapshot {
  topic: string;
  classNumber?: number;
  date?: string;
  notes?: string;
  sourceLabel: string;
  isExactDateMatch?: boolean;
}

function normalizeLookupName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

interface ResolvedSlotItem {
  entry: TimetableEntry;
  subject?: Subject;
  regularTeacher?: Teacher;
  proxyMatch?: ProxyLogEntry;
  effectiveTeacher?: Teacher;
  dailyTopic: DailyTopicSnapshot | null;
}

interface SpotlightPlaylistItem {
  key: string;
  classId: string;
  sectionId: string;
  classLevel: number | null;
}

interface SpotlightSummary {
  key: string;
  cls: SchoolClass;
  section: SchoolClass['sections'][number];
  classTeacher?: Teacher;
  isBreak: boolean;
  isDismissed: boolean;
  isHolidayOrOff: boolean;
  currentResolved: ResolvedSlotItem[];
  nextPeriod: PeriodTiming | null;
  nextDismissed: boolean;
  nextResolved: ResolvedSlotItem[];
}

export const LiveDashboardView: React.FC<LiveDashboardViewProps> = ({
  classes,
  teachers,
  subjects,
  workingDays,
  periodTimings,
  entries,
  proxyLogs = [],
  annualPlans = [],
  lessonPlans = [],
  offDates = [],
  calendarOverrides,
  settings,
  onSelectClassSection,
  onSelectTeacher,
}) => {
  const { isMobileView } = useViewMode();
  const [now, setNow] = useState<Date>(() => new Date());
  const [inspectMode, setInspectMode] = useState<'live' | 'manual'>('live');
  const [manualDay, setManualDay] = useState<DayOfWeek>(() => {
    const today = JS_DAY_TO_ENUM[new Date().getDay()];
    return workingDays.includes(today) ? today : workingDays[0] || 'Sunday';
  });
  const [manualPeriodIndex, setManualPeriodIndex] = useState<number>(() => {
    return periodTimings[0]?.periodIndex ?? 1;
  });

  const [viewScope, setViewScope] = useState<'classes' | 'teachers'>('classes');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedClassFilter, setSelectedClassFilter] = useState<string>('all');

  // Interactive teacher quick routine modal
  const [modalTeacherId, setModalTeacherId] = useState<string | null>(null);
  const modalTeacher = useMemo(
    () => (modalTeacherId ? teachers.find(t => t.id === modalTeacherId) || null : null),
    [modalTeacherId, teachers]
  );

  // Interactive Full Class Topic Reader Modal (triggered by clicking today's topic)
  const [topicModalTarget, setTopicModalTarget] = useState<{
    classId: string;
    sectionId: string;
    subjectId: string;
    snapshot: DailyTopicSnapshot;
  } | null>(null);
  const [focusedModalClassNo, setFocusedModalClassNo] = useState<number | null>(null);

  useEffect(() => {
    if (!topicModalTarget) {
      setFocusedModalClassNo(null);
      return;
    }
    setFocusedModalClassNo(topicModalTarget.snapshot.classNumber ?? null);
  }, [topicModalTarget]);

  useEffect(() => {
    if (!topicModalTarget) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTopicModalTarget(null);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [topicModalTarget]);

  // Build ordered Class 1 -> Class 10 Spotlight playlist (all sections sequentially)
  const spotlightPlaylist = useMemo<SpotlightPlaylistItem[]>(() => {
    const classOneToTen = classes
      .map(cls => ({ cls, level: extractNumericClassLevel(cls) }))
      .filter((item): item is { cls: SchoolClass; level: number } => item.level !== null)
      .sort((a, b) => a.level - b.level);

    const sourceList =
      classOneToTen.length > 0
        ? classOneToTen
        : classes.map(cls => ({ cls, level: null as number | null }));

    const items: SpotlightPlaylistItem[] = [];
    for (const { cls, level } of sourceList) {
      for (const sec of cls.sections) {
        items.push({
          key: `${cls.id}_${sec.id}`,
          classId: cls.id,
          sectionId: sec.id,
          classLevel: level,
        });
      }
    }
    return items;
  }, [classes]);

  // Unique class levels present in Class 1 -> 10 for quick visual step strip
  const classOneToTenTabs = useMemo(() => {
    const map = new Map<number, { level: number; classId: string; firstSectionId: string }>();
    for (const item of spotlightPlaylist) {
      if (item.classLevel !== null && !map.has(item.classLevel)) {
        map.set(item.classLevel, {
          level: item.classLevel,
          classId: item.classId,
          firstSectionId: item.sectionId,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.level - b.level);
  }, [spotlightPlaylist]);

  const [isAutoRotating, setIsAutoRotating] = useState<boolean>(true);
  const [manualJumpToken, setManualJumpToken] = useState<number>(0);
  const [spotlightSearchQuery, setSpotlightSearchQuery] = useState<string>('');
  const [slideDirection, setSlideDirection] = useState<1 | -1>(1);

  const [focusTarget, setFocusTarget] = useState<{ classId: string; sectionId: string }>(() => {
    const first = spotlightPlaylist[0];
    if (first) {
      return { classId: first.classId, sectionId: first.sectionId };
    }
    const c = classes[0];
    return {
      classId: c?.id || '',
      sectionId: c?.sections[0]?.id || '',
    };
  });

  // 1-second running clock tick
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const parsedWindows = useMemo(() => buildParsedWindows(periodTimings), [periodTimings]);
  const subjectMap = useMemo(() => new Map(subjects.map(s => [s.id, s])), [subjects]);
  const teacherMap = useMemo(() => new Map(teachers.map(t => [t.id, t])), [teachers]);
  const classMap = useMemo(() => new Map(classes.map(c => [c.id, c])), [classes]);

  // Index Annual Plans by classId__subjectId (preferring active academicYear)
  const annualPlanMap = useMemo(() => {
    const map = new Map<string, AnnualSubjectPlan>();
    const targetYear = (settings.academicYear || '').trim();
    for (const plan of annualPlans) {
      const key = `${plan.classId}__${plan.subjectId}`;
      const existing = map.get(key);
      if (!existing || (targetYear && plan.academicYear === targetYear)) {
        map.set(key, plan);
      }
    }
    return map;
  }, [annualPlans, settings.academicYear]);

  // Index Lesson Plans by normalized className__subjectName as fallback
  const lessonPlanMap = useMemo(() => {
    const map = new Map<string, LessonPlanEntry[]>();
    for (const lp of lessonPlans) {
      const key = `${normalizeLookupName(lp.className)}__${normalizeLookupName(lp.subject)}`;
      const bucket = map.get(key) || [];
      bucket.push(lp);
      map.set(key, bucket);
    }
    return map;
  }, [lessonPlans]);

  const topicModalContext = useMemo(() => {
    if (!topicModalTarget) return null;
    const cls = classMap.get(topicModalTarget.classId);
    if (!cls) return null;
    const section = cls.sections.find(s => s.id === topicModalTarget.sectionId) || cls.sections[0];
    const subject = subjectMap.get(topicModalTarget.subjectId);
    const annualPlan = annualPlanMap.get(`${cls.id}__${topicModalTarget.subjectId}`);
    const filledTopics = [...(annualPlan?.topics || [])]
      .filter(t => t.topic && t.topic.trim().length > 0)
      .sort((a, b) => a.classNumber - b.classNumber);
    const syllabusEntries = [
      ...(lessonPlanMap.get(
        `${normalizeLookupName(cls.name)}__${normalizeLookupName(subject?.name || '')}`
      ) || []),
    ].sort((a, b) => a.sortOrder - b.sortOrder);

    const activeTopicItem =
      (focusedModalClassNo !== null
        ? filledTopics.find(t => t.classNumber === focusedModalClassNo)
        : undefined) ||
      (topicModalTarget.snapshot.classNumber !== undefined
        ? filledTopics.find(t => t.classNumber === topicModalTarget.snapshot.classNumber)
        : undefined) ||
      null;

    return {
      cls,
      section,
      subject,
      annualPlan,
      filledTopics,
      syllabusEntries,
      activeTopicItem,
      snapshot: topicModalTarget.snapshot,
    };
  }, [
    topicModalTarget,
    focusedModalClassNo,
    classMap,
    subjectMap,
    annualPlanMap,
    lessonPlanMap,
  ]);

  const currentDayEnum = JS_DAY_TO_ENUM[now.getDay()];
  const todayDateKey = toLocalDateKey(now);
  const offDateSet = useMemo(() => new Set(offDates), [offDates]);
  const isTodayCalendarOffDay = offDateSet.has(todayDateKey);
  const todayCalendarEventLabel = useMemo(() => {
    const seed = ACADEMIC_CALENDAR_2026_MAP[todayDateKey];
    if (!seed) return null;
    const eff = resolveEffectiveCalendarDay(seed, calendarOverrides?.[todayDateKey]);
    return eff.secondary?.label || eff.primary.label || null;
  }, [todayDateKey, calendarOverrides]);

  const isTodayWorkingDay = workingDays.includes(currentDayEnum);
  const isSchoolOpenToday = isTodayWorkingDay && !isTodayCalendarOffDay;
  const nowSecondsSinceMidnight =
    now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const nowMinutesFloat = nowSecondsSinceMidnight / 60;

  const liveWindow = useMemo(() => {
    if (!isSchoolOpenToday) return null;
    return (
      parsedWindows.find(
        w => nowMinutesFloat >= w.startMinutes && nowMinutesFloat < w.endMinutes
      ) || null
    );
  }, [isSchoolOpenToday, parsedWindows, nowMinutesFloat]);

  const nextUpcomingWindow = useMemo(() => {
    if (!isSchoolOpenToday) return null;
    return parsedWindows.find(w => w.startMinutes > nowMinutesFloat) || null;
  }, [isSchoolOpenToday, parsedWindows, nowMinutesFloat]);

  const activeDay: DayOfWeek = inspectMode === 'live' ? currentDayEnum : manualDay;
  const activePeriod: PeriodTiming | null = useMemo(() => {
    if (inspectMode === 'manual') {
      return periodTimings.find(p => p.periodIndex === manualPeriodIndex) || periodTimings[0] || null;
    }
    return liveWindow?.period || null;
  }, [inspectMode, liveWindow, manualPeriodIndex, periodTimings]);

  const activeWindow = useMemo(() => {
    if (inspectMode === 'manual') {
      return parsedWindows.find(w => w.period.periodIndex === manualPeriodIndex) || null;
    }
    return liveWindow;
  }, [inspectMode, manualPeriodIndex, parsedWindows, liveWindow]);

  const nextPeriodCandidate = useMemo(() => {
    if (activePeriod) {
      return (
        periodTimings.find(
          p => p.periodIndex > activePeriod.periodIndex && !p.isBreak && !p.isLocked
        ) || null
      );
    }
    if (inspectMode === 'live' && nextUpcomingWindow) {
      if (nextUpcomingWindow.period.isBreak || nextUpcomingWindow.period.isLocked) {
        return (
          periodTimings.find(
            p =>
              p.periodIndex > nextUpcomingWindow.period.periodIndex &&
              !p.isBreak &&
              !p.isLocked
          ) || nextUpcomingWindow.period
        );
      }
      return nextUpcomingWindow.period;
    }
    return null;
  }, [activePeriod, inspectMode, nextUpcomingWindow, periodTimings]);

  const isGlobalBreak = Boolean(activePeriod && (activePeriod.isBreak || activePeriod.isLocked));
  const isSchoolOffline = inspectMode === 'live' && (!isSchoolOpenToday || !activePeriod);

  const timingTelemetry = useMemo(() => {
    if (inspectMode === 'manual') {
      return {
        state: activePeriod
          ? activePeriod.isBreak || activePeriod.isLocked
            ? ('break' as const)
            : ('preview' as const)
          : ('off_hours' as const),
        progressPercent: activePeriod ? 100 : 0,
        countdownFormatted: activeWindow
          ? `${Math.round(activeWindow.endMinutes - activeWindow.startMinutes)} মি.`
          : '--:--',
        subLabel: activePeriod ? `${activePeriod.startTime} – ${activePeriod.endTime}` : '',
      };
    }

    if (!isTodayWorkingDay || isTodayCalendarOffDay) {
      return {
        state: 'holiday' as const,
        progressPercent: 0,
        countdownFormatted: 'OFF',
        subLabel:
          todayCalendarEventLabel ||
          (!isTodayWorkingDay ? 'সাপ্তাহিক ছুটি' : 'একাডেমিক ক্যালেন্ডার ছুটি (Off Day)'),
      };
    }

    if (liveWindow) {
      const startSec = liveWindow.startMinutes * 60;
      const endSec = liveWindow.endMinutes * 60;
      const totalSec = Math.max(1, endSec - startSec);
      const elapsedSec = Math.max(0, Math.min(totalSec, nowSecondsSinceMidnight - startSec));
      const remainingSec = Math.max(0, endSec - nowSecondsSinceMidnight);
      const pct = Math.min(100, Math.max(0, (elapsedSec / totalSec) * 100));
      const isBreak = Boolean(liveWindow.period.isBreak || liveWindow.period.isLocked);

      return {
        state: isBreak ? ('break' as const) : ('live' as const),
        progressPercent: pct,
        countdownFormatted: formatCountdown(remainingSec),
        subLabel: isBreak ? 'বিরতি শেষ হতে বাকি' : 'পিরিয়ড শেষ হতে বাকি',
      };
    }

    if (nextUpcomingWindow) {
      const startSec = nextUpcomingWindow.startMinutes * 60;
      const remainingToStart = Math.max(0, startSec - nowSecondsSinceMidnight);
      return {
        state: 'upcoming' as const,
        progressPercent: 0,
        countdownFormatted: formatCountdown(remainingToStart),
        subLabel: `${nextUpcomingWindow.period.label} শুরু হতে বাকি`,
      };
    }

    return {
      state: 'off_hours' as const,
      progressPercent: 0,
      countdownFormatted: 'DONE',
      subLabel: 'বিদ্যালয় সময় সমাপ্ত',
    };
  }, [
    inspectMode,
    activePeriod,
    activeWindow,
    isTodayWorkingDay,
    isTodayCalendarOffDay,
    todayCalendarEventLabel,
    liveWindow,
    nextUpcomingWindow,
    nowSecondsSinceMidnight,
  ]);

  // Precompute ALL class/section Spotlight summaries ONCE per period/day/data update
  // so 5-second rotation switches between pre-cached summaries with ZERO data reload
  const activePeriodIndexValue = activePeriod?.periodIndex ?? null;
  const nextPeriodIndexValue = nextPeriodCandidate?.periodIndex ?? null;
  const telemetryStateKey = timingTelemetry.state;

  const spotlightSummaryMap = useMemo(() => {
    const activeDayProxies =
      inspectMode === 'live' && activeDay === currentDayEnum
        ? proxyLogs.filter(p => p.date === todayDateKey && p.status !== 'cancelled')
        : [];

    const resolveDailyTopic = (
      classId: string,
      subjectId: string
    ): DailyTopicSnapshot | null => {
      const plan = annualPlanMap.get(`${classId}__${subjectId}`);
      if (plan && plan.topics.length > 0) {
        const filledTopics = plan.topics
          .filter(t => t.topic && t.topic.trim().length > 0)
          .sort((a, b) => a.classNumber - b.classNumber);

        if (filledTopics.length > 0) {
          // 1. Exact today's date match takes highest priority
          const exactDateMatch = filledTopics.find(
            t => (t.date || '').trim() === todayDateKey
          );
          if (exactDateMatch) {
            return {
              topic: exactDateMatch.topic.trim(),
              classNumber: exactDateMatch.classNumber,
              date: exactDateMatch.date,
              notes: exactDateMatch.notes?.trim() || undefined,
              sourceLabel: 'আজকের নির্ধারিত পাঠ',
              isExactDateMatch: true,
            };
          }

          // 2. Next uncompleted class based on completedClasses counter, or first pending topic
          const expectedNextNo = Math.max(1, (plan.completedClasses || 0) + 1);
          const nextByCounter = filledTopics.find(
            t => t.classNumber === expectedNextNo && !t.isCompleted
          );
          const firstPending = filledTopics.find(t => !t.isCompleted);
          const picked = nextByCounter || firstPending || filledTopics[filledTopics.length - 1];

          return {
            topic: picked.topic.trim(),
            classNumber: picked.classNumber,
            date: picked.date,
            notes: picked.notes?.trim() || undefined,
            sourceLabel: firstPending ? 'চলমান পাঠ' : 'সম্পন্ন পাঠ',
            isExactDateMatch: false,
          };
        }
      }

      // 3. Fallback to Syllabus / LessonPlanEntry if class-wise topics aren't filled yet
      const clsObj = classMap.get(classId);
      const subObj = subjectMap.get(subjectId);
      if (clsObj && subObj) {
        const lpList =
          lessonPlanMap.get(
            `${normalizeLookupName(clsObj.name)}__${normalizeLookupName(subObj.name)}`
          ) || [];
        if (lpList.length > 0) {
          const sorted = [...lpList].sort((a, b) => a.sortOrder - b.sortOrder);
          const picked =
            sorted.find(l => l.status === 'Ongoing') ||
            sorted.find(l => l.status === 'Upcoming') ||
            sorted[sorted.length - 1];
          const text =
            picked.topics?.trim() || picked.chapterTitle?.trim() || '';
          if (text) {
            const fullTopic =
              picked.chapterTitle?.trim() &&
              picked.topics?.trim() &&
              picked.topics.trim() !== picked.chapterTitle.trim()
                ? `${picked.chapterTitle.trim()} — ${picked.topics.trim()}`
                : text;
            return {
              topic: fullTopic,
              notes: picked.activities?.trim() || undefined,
              sourceLabel: picked.monthOrTerm
                ? `সিলেবাস (${picked.monthOrTerm})`
                : 'বার্ষিক সিলেবাস',
              isExactDateMatch: false,
            };
          }
        }
      }

      return null;
    };

    const resolveEntries = (slotEntries: TimetableEntry[]): ResolvedSlotItem[] =>
      slotEntries.map(entry => {
        const sub = subjectMap.get(entry.subjectId);
        const regularTeacher = teacherMap.get(entry.teacherId);
        const proxyMatch = activeDayProxies.find(
          p =>
            p.classId === entry.classId &&
            p.sectionId === entry.sectionId &&
            p.periodIndex === entry.periodIndex &&
            p.subjectId === entry.subjectId
        );
        const proxyTeacher = proxyMatch ? teacherMap.get(proxyMatch.proxyTeacherId) : undefined;
        return {
          entry,
          subject: sub,
          regularTeacher,
          proxyMatch,
          effectiveTeacher: proxyTeacher || regularTeacher,
          dailyTopic: resolveDailyTopic(entry.classId, entry.subjectId),
        };
      });

    const isHolidayOrOff =
      activePeriodIndexValue === null &&
      (telemetryStateKey === 'holiday' ||
        telemetryStateKey === 'off_hours' ||
        telemetryStateKey === 'upcoming');
    const isBreak = Boolean(
      activePeriod && (activePeriod.isBreak || activePeriod.isLocked)
    );

    const map = new Map<string, SpotlightSummary>();

    for (const cls of classes) {
      for (const sec of cls.sections) {
        const key = `${cls.id}_${sec.id}`;
        const classTeacher = sec.classTeacherId
          ? teacherMap.get(sec.classTeacherId)
          : undefined;

        const isDismissed = Boolean(
          activePeriod &&
            !isBreak &&
            isSlotDismissed(cls, activeDay, activePeriod.periodIndex, sec.id, workingDays)
        );

        const currentEntries =
          activePeriod && !isBreak && !isDismissed && !isHolidayOrOff
            ? entries.filter(
                e =>
                  e.classId === cls.id &&
                  e.sectionId === sec.id &&
                  e.day === activeDay &&
                  e.periodIndex === activePeriod.periodIndex
              )
            : [];

        const nextDismissed = Boolean(
          nextPeriodCandidate &&
            isSlotDismissed(cls, activeDay, nextPeriodCandidate.periodIndex, sec.id, workingDays)
        );

        const nextEntries =
          nextPeriodCandidate && !nextDismissed
            ? entries.filter(
                e =>
                  e.classId === cls.id &&
                  e.sectionId === sec.id &&
                  e.day === activeDay &&
                  e.periodIndex === nextPeriodCandidate.periodIndex
              )
            : [];

        map.set(key, {
          key,
          cls,
          section: sec,
          classTeacher,
          isBreak,
          isDismissed,
          isHolidayOrOff,
          currentResolved: resolveEntries(currentEntries),
          nextPeriod: nextPeriodCandidate,
          nextDismissed,
          nextResolved: resolveEntries(nextEntries),
        });
      }
    }

    return map;
  }, [
    classes,
    entries,
    workingDays,
    activeDay,
    activePeriod,
    activePeriodIndexValue,
    nextPeriodCandidate,
    nextPeriodIndexValue,
    telemetryStateKey,
    inspectMode,
    currentDayEnum,
    todayDateKey,
    proxyLogs,
    subjectMap,
    teacherMap,
    classMap,
    annualPlanMap,
    lessonPlanMap,
  ]);

  const filteredSpotlightPlaylist = useMemo<SpotlightPlaylistItem[]>(() => {
    const q = spotlightSearchQuery.trim().toLowerCase();
    if (!q) return spotlightPlaylist;

    return spotlightPlaylist.filter(item => {
      const summary = spotlightSummaryMap.get(item.key);
      if (!summary) return false;

      if (
        summary.cls.name.toLowerCase().includes(q) ||
        summary.section.name.toLowerCase().includes(q) ||
        (summary.section.roomNumber || '').toLowerCase().includes(q)
      ) {
        return true;
      }

      if (
        summary.classTeacher &&
        (summary.classTeacher.name.toLowerCase().includes(q) ||
          summary.classTeacher.initials.toLowerCase().includes(q) ||
          summary.classTeacher.designation.toLowerCase().includes(q))
      ) {
        return true;
      }

      const matchesSlot = (items: ResolvedSlotItem[]) =>
        items.some(
          r =>
            (r.effectiveTeacher?.name || '').toLowerCase().includes(q) ||
            (r.effectiveTeacher?.initials || '').toLowerCase().includes(q) ||
            (r.regularTeacher?.name || '').toLowerCase().includes(q) ||
            (r.regularTeacher?.initials || '').toLowerCase().includes(q) ||
            (r.subject?.name || '').toLowerCase().includes(q) ||
            (r.subject?.code || '').toLowerCase().includes(q)
        );

      return matchesSlot(summary.currentResolved) || matchesSlot(summary.nextResolved);
    });
  }, [spotlightPlaylist, spotlightSummaryMap, spotlightSearchQuery]);

  const filteredClassOneToTenTabs = useMemo(() => {
    if (!spotlightSearchQuery.trim()) return classOneToTenTabs;
    const matchedClassIds = new Set(filteredSpotlightPlaylist.map(item => item.classId));
    return classOneToTenTabs.filter(tab => matchedClassIds.has(tab.classId));
  }, [classOneToTenTabs, filteredSpotlightPlaylist, spotlightSearchQuery]);

  // Keep focusTarget within filteredSpotlightPlaylist when user searches
  useEffect(() => {
    if (filteredSpotlightPlaylist.length === 0) return;
    const stillVisible = filteredSpotlightPlaylist.some(
      item => item.classId === focusTarget.classId && item.sectionId === focusTarget.sectionId
    );
    if (!stillVisible) {
      const firstMatch = filteredSpotlightPlaylist[0];
      setFocusTarget({ classId: firstMatch.classId, sectionId: firstMatch.sectionId });
    }
  }, [filteredSpotlightPlaylist, focusTarget.classId, focusTarget.sectionId]);

  // Stable 5-second interval timer that switches between precomputed filtered class summaries smoothly
  useEffect(() => {
    if (
      !isAutoRotating ||
      filteredSpotlightPlaylist.length <= 1 ||
      modalTeacherId !== null ||
      topicModalTarget !== null
    ) {
      return;
    }

    const rotationTimer = window.setInterval(() => {
      setSlideDirection(1);
      setFocusTarget(prev => {
        const idx = filteredSpotlightPlaylist.findIndex(
          item => item.classId === prev.classId && item.sectionId === prev.sectionId
        );
        const nextIdx = idx >= 0 ? (idx + 1) % filteredSpotlightPlaylist.length : 0;
        const nextItem = filteredSpotlightPlaylist[nextIdx];
        return { classId: nextItem.classId, sectionId: nextItem.sectionId };
      });
    }, 5000);

    return () => window.clearInterval(rotationTimer);
  }, [isAutoRotating, filteredSpotlightPlaylist, modalTeacherId, topicModalTarget, manualJumpToken]);

  const activePlaylistIndex = useMemo(
    () =>
      filteredSpotlightPlaylist.findIndex(
        item => item.classId === focusTarget.classId && item.sectionId === focusTarget.sectionId
      ),
    [filteredSpotlightPlaylist, focusTarget]
  );

  const focusClass = useMemo(
    () => classes.find(c => c.id === focusTarget.classId) || classes[0],
    [classes, focusTarget.classId]
  );
  const focusSection = useMemo(
    () => focusClass?.sections.find(s => s.id === focusTarget.sectionId) || focusClass?.sections[0],
    [focusClass, focusTarget.sectionId]
  );

  const spotlightData: SpotlightSummary | null = useMemo(() => {
    if (!focusClass || !focusSection) return null;
    if (spotlightSearchQuery.trim() && filteredSpotlightPlaylist.length === 0) return null;
    return spotlightSummaryMap.get(`${focusClass.id}_${focusSection.id}`) || null;
  }, [
    spotlightSummaryMap,
    focusClass,
    focusSection,
    spotlightSearchQuery,
    filteredSpotlightPlaylist.length,
  ]);

  const jumpToSpotlight = (
    classId: string,
    sectionId: string,
    preserveAuto?: boolean,
    explicitDirection?: 1 | -1
  ) => {
    if (explicitDirection) {
      setSlideDirection(explicitDirection);
    } else {
      const targetIdx = filteredSpotlightPlaylist.findIndex(
        item => item.classId === classId && item.sectionId === sectionId
      );
      if (targetIdx >= 0 && activePlaylistIndex >= 0 && targetIdx !== activePlaylistIndex) {
        setSlideDirection(targetIdx > activePlaylistIndex ? 1 : -1);
      } else {
        setSlideDirection(1);
      }
    }

    if (
      spotlightSearchQuery.trim() &&
      !filteredSpotlightPlaylist.some(
        item => item.classId === classId && item.sectionId === sectionId
      )
    ) {
      setSpotlightSearchQuery('');
    }
    setFocusTarget({ classId, sectionId });
    setManualJumpToken(t => t + 1);
    if (!preserveAuto) {
      const targetCls = classMap.get(classId);
      if (targetCls && extractNumericClassLevel(targetCls) === null) {
        setIsAutoRotating(false);
      }
    }
  };

  const stepSpotlight = (direction: -1 | 1) => {
    if (filteredSpotlightPlaylist.length === 0) return;
    const baseIdx = activePlaylistIndex >= 0 ? activePlaylistIndex : 0;
    const targetIdx =
      (baseIdx + direction + filteredSpotlightPlaylist.length) %
      filteredSpotlightPlaylist.length;
    const nextItem = filteredSpotlightPlaylist[targetIdx];
    jumpToSpotlight(nextItem.classId, nextItem.sectionId, true, direction);
  };

  // Build section snapshots for the unified campus board below
  const sectionSnapshots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list: {
      cls: SchoolClass;
      sectionId: string;
      sectionName: string;
      room?: string;
      classTeacher?: Teacher;
      status: 'offline' | 'break' | 'dismissed' | 'active' | 'free';
      currentResolved: ResolvedSlotItem[];
      nextPeriod: PeriodTiming | null;
      nextDismissed: boolean;
      nextResolved: ResolvedSlotItem[];
    }[] = [];

    for (const cls of classes) {
      if (selectedClassFilter !== 'all' && cls.id !== selectedClassFilter) continue;

      for (const sec of cls.sections) {
        const cached = spotlightSummaryMap.get(`${cls.id}_${sec.id}`);
        if (!cached) continue;

        let status: 'offline' | 'break' | 'dismissed' | 'active' | 'free' = 'free';
        if (isSchoolOffline || !activePeriod) {
          status = 'offline';
        } else if (cached.isBreak) {
          status = 'break';
        } else if (cached.isDismissed) {
          status = 'dismissed';
        } else if (cached.currentResolved.length > 0) {
          status = 'active';
        } else {
          status = 'free';
        }

        if (statusFilter === 'active' && status !== 'active') continue;

        if (q) {
          const matchesText =
            cls.name.toLowerCase().includes(q) ||
            sec.name.toLowerCase().includes(q) ||
            (sec.roomNumber || '').toLowerCase().includes(q) ||
            (cached.classTeacher?.name || '').toLowerCase().includes(q) ||
            cached.currentResolved.some(
              r =>
                (r.subject?.name || '').toLowerCase().includes(q) ||
                (r.effectiveTeacher?.name || '').toLowerCase().includes(q) ||
                (r.effectiveTeacher?.initials || '').toLowerCase().includes(q)
            ) ||
            cached.nextResolved.some(
              r =>
                (r.subject?.name || '').toLowerCase().includes(q) ||
                (r.effectiveTeacher?.name || '').toLowerCase().includes(q)
            );
          if (!matchesText) continue;
        }

        list.push({
          cls,
          sectionId: sec.id,
          sectionName: sec.name,
          room: sec.roomNumber,
          classTeacher: cached.classTeacher,
          status,
          currentResolved: cached.currentResolved,
          nextPeriod: cached.nextPeriod,
          nextDismissed: cached.nextDismissed,
          nextResolved: cached.nextResolved,
        });
      }
    }

    return list;
  }, [
    classes,
    selectedClassFilter,
    statusFilter,
    searchQuery,
    spotlightSummaryMap,
    isSchoolOffline,
    activePeriod,
  ]);

  // Campus-wide metrics (unfiltered)
  const metrics = useMemo(() => {
    let totalSections = 0;
    let runningSections = 0;
    let dismissedSections = 0;
    const activeTeacherIds = new Set<string>();

    for (const cls of classes) {
      for (const sec of cls.sections) {
        totalSections += 1;
        const cached = spotlightSummaryMap.get(`${cls.id}_${sec.id}`);
        if (!cached || isSchoolOffline || !activePeriod || cached.isBreak) continue;
        if (cached.isDismissed) {
          dismissedSections += 1;
          continue;
        }
        if (cached.currentResolved.length > 0) {
          runningSections += 1;
          cached.currentResolved.forEach(item => {
            if (item.effectiveTeacher?.id) activeTeacherIds.add(item.effectiveTeacher.id);
          });
        }
      }
    }

    return {
      totalSections,
      runningSections,
      dismissedSections,
      teachersInClass: activeTeacherIds.size,
      freeTeachers: Math.max(0, teachers.length - activeTeacherIds.size),
    };
  }, [classes, teachers.length, spotlightSummaryMap, isSchoolOffline, activePeriod]);

  // Group class sections by SchoolClass for clean hierarchy
  const groupedByClass = useMemo(() => {
    const map = new Map<
      string,
      { cls: SchoolClass; items: typeof sectionSnapshots }
    >();
    for (const item of sectionSnapshots) {
      const existing = map.get(item.cls.id);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(item.cls.id, { cls: item.cls, items: [item] });
      }
    }
    return Array.from(map.values());
  }, [sectionSnapshots]);

  // Teacher directory split into In Class vs Standby/Free (accounts for active proxy swaps too)
  const teacherSnapshots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const activeAssignmentsByTeacher = new Map<
      string,
      {
        id: string;
        classId: string;
        sectionId: string;
        subjectId: string;
        room?: string;
        isProxy?: boolean;
      }[]
    >();

    if (activePeriod && !isSchoolOffline && !isGlobalBreak) {
      spotlightSummaryMap.forEach(summary => {
        if (summary.isDismissed) return;
        for (const item of summary.currentResolved) {
          const effId = item.effectiveTeacher?.id;
          if (!effId) continue;
          const existing = activeAssignmentsByTeacher.get(effId) || [];
          existing.push({
            id: item.entry.id,
            classId: item.entry.classId,
            sectionId: item.entry.sectionId,
            subjectId: item.entry.subjectId,
            room: item.entry.room,
            isProxy: Boolean(item.proxyMatch),
          });
          activeAssignmentsByTeacher.set(effId, existing);
        }
      });
    }

    const inClass: {
      teacher: Teacher;
      assignments: NonNullable<ReturnType<typeof activeAssignmentsByTeacher.get>>;
    }[] = [];
    const standby: Teacher[] = [];

    for (const teacher of teachers) {
      const currentAssignments = activeAssignmentsByTeacher.get(teacher.id) || [];

      if (q) {
        const hitTeacher =
          teacher.name.toLowerCase().includes(q) ||
          teacher.initials.toLowerCase().includes(q) ||
          teacher.designation.toLowerCase().includes(q);
        const hitAssignment = currentAssignments.some(a => {
          const c = classMap.get(a.classId);
          const s = subjectMap.get(a.subjectId);
          return (
            (c?.name || '').toLowerCase().includes(q) ||
            (s?.name || '').toLowerCase().includes(q)
          );
        });
        if (!hitTeacher && !hitAssignment) continue;
      }

      if (currentAssignments.length > 0) {
        inClass.push({ teacher, assignments: currentAssignments });
      } else {
        standby.push(teacher);
      }
    }

    return { inClass, standby };
  }, [
    teachers,
    activePeriod,
    isSchoolOffline,
    isGlobalBreak,
    spotlightSummaryMap,
    searchQuery,
    classMap,
    subjectMap,
  ]);

  const liveClockFormatted = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  const liveDateFormatted = now.toLocaleDateString('bn-BD', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const liveDateEnFormatted = now.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const liveRemainingText = useMemo(() => {
    if (inspectMode !== 'live') return null;
    if (liveWindow) {
      const endSec = liveWindow.endMinutes * 60;
      const diff = Math.max(0, endSec - nowSecondsSinceMidnight);
      return `পিরিয়ড শেষ হতে বাকি ${formatCountdown(diff)}`;
    }
    if (nextUpcomingWindow) {
      const startSec = nextUpcomingWindow.startMinutes * 60;
      const diff = Math.max(0, startSec - nowSecondsSinceMidnight);
      return `${nextUpcomingWindow.period.label} শুরু হতে বাকি ${formatCountdown(diff)}`;
    }
    return null;
  }, [inspectMode, liveWindow, nextUpcomingWindow, nowSecondsSinceMidnight]);

  const ringRadius = 42;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset =
    ringCircumference - (timingTelemetry.progressPercent / 100) * ringCircumference;

  const activeFocusLevel = focusClass ? extractNumericClassLevel(focusClass) : null;

  const renderSpotlightSummaryCards = (summary: SpotlightSummary, interactive: boolean) => (
    <div
      className={`grid gap-4 sm:gap-5 items-stretch ${
        isMobileView ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'
      }`}
    >
      {/* Left 8 cols: Current Class + (Current Subject & Current Teacher) + Today's Topic Directly Underneath */}
      <div
        className={`${
          isMobileView ? '' : 'lg:col-span-8'
        } grid grid-cols-1 sm:grid-cols-12 rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 bg-[#f7f5f0]/70 dark:bg-[#09111c]/75 overflow-hidden`}
      >
        {/* Current Class (Left 4/12) */}
        <div className="sm:col-span-4 p-4 sm:p-5 flex flex-col justify-between gap-3 border-b sm:border-b-0 sm:border-r border-stone-200/80 dark:border-slate-800/90">
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold tracking-wide text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
              <DoorOpen className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
              <span>চলমান শ্রেণি</span>
            </div>
            <div className="text-xl font-extrabold text-stone-900 dark:text-white tracking-tight">
              {summary.cls.name}
            </div>
            <div className="text-xs font-semibold text-[#145343] dark:text-emerald-400">
              {summary.section.name}
              {summary.section.roomNumber ? ` · রুম ${summary.section.roomNumber}` : ''}
            </div>
          </div>

          {summary.classTeacher && (
            <div className="text-[11px] text-stone-500 dark:text-slate-400 pt-2.5 border-t border-stone-200/70 dark:border-slate-800/90">
              শ্রেণি শিক্ষক:{' '}
              {interactive ? (
                <button
                  type="button"
                  onClick={() => setModalTeacherId(summary.classTeacher!.id)}
                  className="font-semibold text-[#145343] dark:text-emerald-400 hover:underline underline-offset-2 cursor-pointer inline-flex items-center gap-0.5"
                  title="শিক্ষকের সাপ্তাহিক রুটিন ও যোগাযোগ দেখুন"
                >
                  <span>
                    {summary.classTeacher.name} ({summary.classTeacher.initials})
                  </span>
                </button>
              ) : (
                <span className="font-semibold text-[#145343] dark:text-emerald-400">
                  {summary.classTeacher.name} ({summary.classTeacher.initials})
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right 8/12: Top = Current Subject & Teaching Teacher | Bottom = Today's Lesson Topic */}
        <div className="sm:col-span-8 flex flex-col divide-y divide-stone-200/80 dark:divide-slate-800/90">
          <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-stone-200/80 dark:divide-slate-800/90 flex-1">
            {/* Current Subject */}
            <div className="p-4 sm:p-5 space-y-2">
              <div className="text-[11px] font-semibold tracking-wide text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                <span>চলমান বিষয়</span>
              </div>

              {summary.isBreak ? (
                <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-bold text-base pt-1">
                  <Coffee className="w-5 h-5 shrink-0" />
                  <span>টিফিন বিরতি</span>
                </div>
              ) : summary.isDismissed ? (
                <div className="flex items-center gap-2 text-stone-500 dark:text-slate-400 font-bold text-base pt-1">
                  <Home className="w-5 h-5 shrink-0" />
                  <span>শ্রেণি ছুটি</span>
                </div>
              ) : summary.isHolidayOrOff ? (
                <div className="text-sm font-semibold text-stone-500 dark:text-slate-400 pt-1">
                  বর্তমানে চলমান ক্লাস নেই
                </div>
              ) : summary.currentResolved.length > 0 ? (
                <div className="space-y-2">
                  {summary.currentResolved.map(item => (
                    <div key={item.entry.id}>
                      <div className="text-base sm:text-lg font-extrabold text-stone-900 dark:text-white flex items-center gap-2 leading-snug">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: item.subject?.color || '#145343' }}
                        />
                        <span className="truncate">{item.subject?.name || 'Subject'}</span>
                      </div>
                      <div className="text-[11px] font-mono text-stone-500 dark:text-slate-400 pl-4.5 tabular-nums mt-0.5">
                        কোড: {item.subject?.code || 'N/A'}
                        {item.entry.room ? ` · রুম ${item.entry.room}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-sm font-semibold text-stone-500 dark:text-slate-400 pt-1">
                  ফাঁকা পিরিয়ড (ক্লাস নেই)
                </div>
              )}
            </div>

            {/* Current Teacher */}
            <div className="p-4 sm:p-5 space-y-2">
              <div className="text-[11px] font-semibold tracking-wide text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                <span>পাঠদানরত শিক্ষক</span>
              </div>

              {summary.currentResolved.length > 0 ? (
                <div className="space-y-2.5">
                  {summary.currentResolved.map(item => (
                    <div key={item.entry.id}>
                      {item.effectiveTeacher ? (
                        <div>
                          {interactive ? (
                            <button
                              type="button"
                              onClick={() => setModalTeacherId(item.effectiveTeacher!.id)}
                              className="w-full text-left group cursor-pointer rounded-lg p-1.5 -m-1.5 hover:bg-white/85 dark:hover:bg-slate-800/70 transition-colors"
                              title="শিক্ষকের সাপ্তাহিক রুটিন ও যোগাযোগ দেখুন"
                            >
                              <div className="text-base font-extrabold text-[#145343] dark:text-emerald-400 group-hover:underline underline-offset-2 flex items-center justify-between gap-1.5">
                                <span className="truncate">{item.effectiveTeacher.name}</span>
                                <ArrowUpRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
                              </div>
                              <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                                {item.effectiveTeacher.initials} · {item.effectiveTeacher.designation}
                              </div>
                            </button>
                          ) : (
                            <div>
                              <div className="text-base font-extrabold text-[#145343] dark:text-emerald-400">
                                {item.effectiveTeacher.name}
                              </div>
                              <div className="text-[11px] text-stone-500 dark:text-slate-400">
                                {item.effectiveTeacher.initials} · {item.effectiveTeacher.designation}
                              </div>
                            </div>
                          )}
                          {item.proxyMatch && (
                            <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 mt-1">
                              বদলি:{' '}
                              {interactive && item.regularTeacher ? (
                                <button
                                  type="button"
                                  onClick={() => setModalTeacherId(item.regularTeacher!.id)}
                                  className="underline hover:text-rose-700 dark:hover:text-rose-300 cursor-pointer"
                                >
                                  {item.regularTeacher.name}
                                </button>
                              ) : (
                                item.regularTeacher?.name || item.proxyMatch.absentTeacherName
                              )}
                              -এর পরিবর্তে
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-stone-500">শিক্ষক নির্ধারিত নয়</span>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-sm font-semibold text-stone-500 dark:text-slate-400 pt-1">
                  {summary.isBreak
                    ? 'বিরতি সময়'
                    : summary.isDismissed
                    ? 'ছুটি'
                    : 'নির্ধারিত শিক্ষক নেই'}
                </div>
              )}
            </div>
          </div>

          {/* Integrated Daily Topic Bar Directly Underneath Current Subject & Teaching Teacher */}
          {!summary.isBreak &&
            !summary.isDismissed &&
            !summary.isHolidayOrOff &&
            summary.currentResolved.length > 0 && (
              <div className="px-4 sm:px-5 py-3.5 bg-[#eef5f2]/70 dark:bg-emerald-950/25 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold tracking-wide text-[#145343] dark:text-emerald-400 flex items-center gap-1.5">
                    <BookMarked className="w-3.5 h-3.5 shrink-0" />
                    <span>আজকের পাঠ্য টপিক (কী পড়ানো হচ্ছে)</span>
                  </span>
                  <span className="font-mono text-[10px] font-semibold text-stone-500 dark:text-[#e5b95c] tabular-nums">
                    {todayDateKey}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {summary.currentResolved.map(item => (
                    <div key={`topic-${item.entry.id}`} className="text-xs leading-relaxed">
                      {item.dailyTopic ? (
                        interactive ? (
                          <button
                            type="button"
                            onClick={() =>
                              setTopicModalTarget({
                                classId: summary.cls.id,
                                sectionId: summary.section.id,
                                subjectId: item.entry.subjectId,
                                snapshot: item.dailyTopic!,
                              })
                            }
                            className="w-full text-left rounded-xl p-2 -m-1.5 hover:bg-white/90 dark:hover:bg-slate-800/70 transition-colors group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#145343]"
                            title="ক্লিক করে এই ক্লাস ও বিষয়ের পুরো টপিক দেখুন"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-0.5 min-w-0 flex-1">
                                <div className="flex items-baseline flex-wrap gap-x-2 gap-y-0.5">
                                  {summary.currentResolved.length > 1 && item.subject && (
                                    <span className="font-bold text-[#145343] dark:text-emerald-300">
                                      {item.subject.name}:
                                    </span>
                                  )}
                                  {item.dailyTopic.classNumber !== undefined && (
                                    <span className="font-mono font-bold text-[#9a6e14] dark:text-[#e5b95c] tabular-nums">
                                      ক্লাস #{item.dailyTopic.classNumber}
                                    </span>
                                  )}
                                  <span className="font-bold text-stone-900 dark:text-white text-[13px] group-hover:text-[#145343] dark:group-hover:text-emerald-300 group-hover:underline underline-offset-2">
                                    {item.dailyTopic.topic}
                                  </span>
                                  <span className="text-[10px] font-semibold text-[#145343]/80 dark:text-emerald-400/80">
                                    · {item.dailyTopic.sourceLabel}
                                    {item.dailyTopic.date && !item.dailyTopic.isExactDateMatch
                                      ? ` (${item.dailyTopic.date})`
                                      : ''}
                                  </span>
                                </div>
                                {item.dailyTopic.notes && (
                                  <div className="text-[11px] text-stone-600 dark:text-slate-300">
                                    নোট/কাজ: {item.dailyTopic.notes}
                                  </div>
                                )}
                              </div>
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#145343] dark:text-emerald-400 shrink-0 mt-0.5 opacity-80 group-hover:opacity-100">
                                <span>পুরো টপিক</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </span>
                            </div>
                          </button>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="flex items-baseline flex-wrap gap-x-2 gap-y-0.5">
                              {summary.currentResolved.length > 1 && item.subject && (
                                <span className="font-bold text-[#145343] dark:text-emerald-300">
                                  {item.subject.name}:
                                </span>
                              )}
                              {item.dailyTopic.classNumber !== undefined && (
                                <span className="font-mono font-bold text-[#9a6e14] dark:text-[#e5b95c] tabular-nums">
                                  ক্লাস #{item.dailyTopic.classNumber}
                                </span>
                              )}
                              <span className="font-bold text-stone-900 dark:text-white text-[13px]">
                                {item.dailyTopic.topic}
                              </span>
                              <span className="text-[10px] font-semibold text-[#145343]/80 dark:text-emerald-400/80">
                                · {item.dailyTopic.sourceLabel}
                                {item.dailyTopic.date && !item.dailyTopic.isExactDateMatch
                                  ? ` (${item.dailyTopic.date})`
                                  : ''}
                              </span>
                            </div>
                            {item.dailyTopic.notes && (
                              <div className="text-[11px] text-stone-600 dark:text-slate-300">
                                নোট/কাজ: {item.dailyTopic.notes}
                              </div>
                            )}
                          </div>
                        )
                      ) : (
                        <div className="text-[11px] text-stone-500 dark:text-slate-400">
                          {summary.currentResolved.length > 1 && item.subject
                            ? `${item.subject.name}: `
                            : ''}
                          আজকের পাঠ্য টপিক এখনো বার্ষিক প্ল্যানে যুক্ত হয়নি
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
        </div>
      </div>

      {/* Right 4 cols: Next Period Panel */}
      <div
        className={`${
          isMobileView ? '' : 'lg:col-span-4'
        } rounded-2xl border border-[#d6e2dc] dark:border-emerald-500/20 bg-[#eef5f2]/70 dark:bg-emerald-950/20 p-4 sm:p-5 flex flex-col justify-between gap-3`}
      >
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wide text-[#145343] dark:text-emerald-400 flex items-center gap-1.5">
              <ArrowRight className="w-3.5 h-3.5" />
              <span>পরবর্তী পিরিয়ড</span>
            </span>
            {summary.nextPeriod && (
              <span className="text-[11px] font-mono font-semibold text-stone-500 dark:text-slate-400 tabular-nums">
                {summary.nextPeriod.startTime}
              </span>
            )}
          </div>

          {!summary.nextPeriod ? (
            <div className="py-1.5 space-y-1">
              <div className="text-sm font-bold text-stone-900 dark:text-white">
                আজ আর কোনো পিরিয়ড নেই
              </div>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                এটিই আজকের শেষ পিরিয়ড বা বিদ্যালয় সময় শেষ হয়েছে।
              </p>
            </div>
          ) : summary.nextDismissed ? (
            <div className="py-1.5 space-y-1">
              <div className="text-sm font-bold text-stone-900 dark:text-white">
                {summary.nextPeriod.label} — শ্রেণি ছুটি
              </div>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                এই পিরিয়ডে {summary.cls.name} ({summary.section.name}) ছুটি থাকবে।
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div>
                <div className="text-base font-extrabold text-stone-900 dark:text-white">
                  {summary.nextPeriod.label}
                </div>
                <div className="text-[11px] font-mono text-stone-500 dark:text-slate-400 tabular-nums">
                  {summary.nextPeriod.startTime} – {summary.nextPeriod.endTime}
                </div>
              </div>

              {summary.nextResolved.length > 0 ? (
                <div className="space-y-2 pt-2 border-t border-stone-200/70 dark:border-slate-800/80">
                  {summary.nextResolved.map(nextItem => (
                    <div key={nextItem.entry.id} className="space-y-0.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-stone-900 dark:text-white">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: nextItem.subject?.color || '#145343' }}
                        />
                        <span className="truncate">{nextItem.subject?.name || 'Subject'}</span>
                      </div>
                      <div className="text-[11px] text-stone-600 dark:text-slate-300 pl-4">
                        শিক্ষক:{' '}
                        {interactive && nextItem.effectiveTeacher ? (
                          <button
                            type="button"
                            onClick={() => setModalTeacherId(nextItem.effectiveTeacher!.id)}
                            className="font-semibold text-[#145343] dark:text-emerald-400 hover:underline underline-offset-2 cursor-pointer"
                            title="শিক্ষকের সাপ্তাহিক রুটিন ও যোগাযোগ দেখুন"
                          >
                            {nextItem.effectiveTeacher.name}
                            {nextItem.effectiveTeacher.initials
                              ? ` (${nextItem.effectiveTeacher.initials})`
                              : ''}
                          </button>
                        ) : (
                          <span className="font-semibold text-[#145343] dark:text-emerald-400">
                            {nextItem.effectiveTeacher?.name || 'নির্ধারিত নয়'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="pt-2 border-t border-stone-200/70 dark:border-slate-800/80 text-xs text-stone-500 dark:text-slate-400">
                  পরবর্তী পিরিয়ডে কোনো বিষয় নির্ধারিত নেই।
                </div>
              )}
            </div>
          )}
        </div>

        <div className="pt-2.5 border-t border-stone-200/70 dark:border-slate-800/80 flex items-center justify-between text-[11px] text-stone-500 dark:text-slate-400 tabular-nums">
          <span>চলমান শ্রেণি: {metrics.runningSections} টি</span>
          <span className="font-mono">{BENGALI_DAY_NAMES[activeDay] || activeDay}</span>
        </div>
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        {/* 1. Smart Live Telemetry Header */}
        <section className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-4 sm:p-6 shadow-[0_12px_36px_-18px_rgba(15,23,42,0.14)] dark:shadow-[0_16px_42px_-18px_rgba(0,0,0,0.65)]">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-stone-200/80 dark:border-slate-800/80">
            <div className="flex items-start gap-3.5 min-w-0">
              <SchoolCrestLogo className="w-11 h-11 shrink-0 hidden sm:block mt-0.5" />
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap text-xs">
                  <span className="inline-flex items-center gap-2 font-bold text-[#145343] dark:text-emerald-400">
                    {inspectMode === 'live' &&
                      (timingTelemetry.state === 'live' ||
                        timingTelemetry.state === 'break' ||
                        timingTelemetry.state === 'upcoming') && (
                        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                          <span
                            className={`absolute inline-flex h-full w-full rounded-full opacity-75 animate-ping ${
                              timingTelemetry.state === 'live'
                                ? 'bg-emerald-500'
                                : timingTelemetry.state === 'break'
                                ? 'bg-amber-500'
                                : 'bg-teal-500'
                            }`}
                          />
                          <span
                            className={`relative inline-flex rounded-full h-2 w-2 ${
                              timingTelemetry.state === 'live'
                                ? 'bg-emerald-500'
                                : timingTelemetry.state === 'break'
                                ? 'bg-amber-500'
                                : 'bg-teal-500'
                            }`}
                          />
                        </span>
                      )}
                    <span>
                      {inspectMode === 'live'
                        ? 'Smart Live Dashboard'
                        : 'পিরিয়ড ইন্সপেক্টর প্রিভিউ'}
                    </span>
                  </span>
                  <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-stone-600 dark:text-slate-300 font-medium truncate">
                    {settings.schoolName}
                  </span>
                </div>

                <h1 className="text-xl sm:text-2xl font-extrabold text-stone-900 dark:text-white tracking-tight leading-snug">
                  {isSchoolOffline ? (
                    !isTodayWorkingDay ? (
                      `আজ ${BENGALI_DAY_NAMES[currentDayEnum] || currentDayEnum} — সাপ্তাহিক ছুটি`
                    ) : (
                      'বর্তমানে শ্রেণি কার্যক্রম চলমান নেই (বিদ্যালয় সময়ের বাইরে)'
                    )
                  ) : isGlobalBreak ? (
                    `টিফিন বিরতি চলমান · ${activePeriod?.label || '4th Period'} (${activePeriod?.startTime} – ${activePeriod?.endTime})`
                  ) : (
                    `${BENGALI_DAY_NAMES[activeDay] || activeDay} · ${activePeriod?.label || ''} (${activePeriod?.startTime || ''} – ${activePeriod?.endTime || ''})`
                  )}
                </h1>

                <div className="flex items-center gap-2 flex-wrap text-xs text-stone-500 dark:text-slate-400">
                  <Calendar className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400 shrink-0" />
                  <span className="font-semibold text-stone-700 dark:text-slate-200">
                    {liveDateFormatted}
                  </span>
                  <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">
                    /
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">{liveDateEnFormatted}</span>
                  {liveRemainingText && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-semibold text-[#145343] dark:text-emerald-400 tabular-nums">
                        {liveRemainingText}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Running Digital Clock Instrument + Live/Inspector Toggle */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
              <div className="px-4 py-2.5 rounded-xl bg-gradient-to-br from-[#0e2d24] to-[#081a15] dark:from-[#0a231c] dark:to-[#07131a] border border-[#1f5143]/80 dark:border-emerald-500/30 text-white min-w-[188px] shadow-xs">
                <div className="flex items-center justify-between gap-2 text-[10px] font-semibold tracking-wide text-emerald-200/85">
                  <span>চলমান সময়</span>
                  <span className="font-mono text-[#dfb053]">BDT</span>
                </div>
                <div className="text-xl font-mono font-bold text-white tabular-nums tracking-tight leading-tight mt-0.5">
                  {liveClockFormatted}
                </div>
              </div>

              <div className="relative flex items-center p-1 rounded-xl bg-[#f7f5f0]/80 dark:bg-[#08101a]/85 border border-stone-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setInspectMode('live')}
                  className={`relative z-10 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    inspectMode === 'live'
                      ? 'text-white'
                      : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  {inspectMode === 'live' && (
                    <motion.span
                      layoutId="live-inspect-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                      className="absolute inset-0 rounded-lg bg-[#145343] dark:bg-emerald-600 -z-10"
                    />
                  )}
                  Live এখন
                </button>
                <button
                  type="button"
                  onClick={() => setInspectMode('manual')}
                  className={`relative z-10 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                    inspectMode === 'manual'
                      ? 'text-white'
                      : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  {inspectMode === 'manual' && (
                    <motion.span
                      layoutId="live-inspect-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                      className="absolute inset-0 rounded-lg bg-[#145343] dark:bg-emerald-600 -z-10"
                    />
                  )}
                  <CalendarClock className="w-3.5 h-3.5" />
                  <span>অন্য সময় দেখুন</span>
                </button>
              </div>
            </div>
          </div>

          {/* Interactive Bell Period Timeline Strip */}
          <div className="py-4 border-b border-stone-200/80 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-semibold text-stone-700 dark:text-slate-300">
                <Activity className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                <span>আজকের পিরিয়ড টাইমলাইন ({BENGALI_DAY_NAMES[activeDay] || activeDay})</span>
              </div>
              {inspectMode === 'manual' ? (
                <button
                  type="button"
                  onClick={() => setInspectMode('live')}
                  className="text-[11px] font-bold text-[#145343] dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>লাইভ সময়ে ফিরুন</span>
                </button>
              ) : (
                <span className="text-[11px] text-stone-500 dark:text-slate-400">
                  যেকোনো পিরিয়ডে ক্লিক করে প্রিভিউ করুন
                </span>
              )}
            </div>

            <div className="flex items-stretch gap-2 overflow-x-auto scrollbar-none pb-1">
              {periodTimings.map(p => {
                const win = parsedWindows.find(w => w.period.periodIndex === p.periodIndex);
                const isLiveSlot =
                  inspectMode === 'live' && liveWindow?.period.periodIndex === p.periodIndex;
                const isSelectedSlot = activePeriod?.periodIndex === p.periodIndex;
                const isPassed =
                  inspectMode === 'live' &&
                  isTodayWorkingDay &&
                  win !== undefined &&
                  nowMinutesFloat >= win.endMinutes;
                const isBreakSlot = Boolean(p.isBreak || p.isLocked);

                return (
                  <motion.button
                    whileTap={{ scale: 0.97 }}
                    key={p.periodIndex}
                    type="button"
                    onClick={() => {
                      if (inspectMode === 'manual' && manualPeriodIndex === p.periodIndex) {
                        setInspectMode('live');
                      } else {
                        setInspectMode('manual');
                        setManualDay(isTodayWorkingDay ? currentDayEnum : workingDays[0] || 'Sunday');
                        setManualPeriodIndex(p.periodIndex);
                      }
                    }}
                    className={`relative min-w-[126px] flex-1 px-3 py-2.5 rounded-xl border text-left transition-colors shrink-0 cursor-pointer ${
                      isLiveSlot
                        ? 'bg-[#eef5f2] dark:bg-emerald-950/50 border-[#145343] dark:border-emerald-500'
                        : isSelectedSlot
                        ? 'bg-sky-50/80 dark:bg-sky-950/40 border-sky-500 dark:border-sky-500'
                        : isBreakSlot
                        ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/50 hover:border-amber-400'
                        : isPassed
                        ? 'bg-stone-50 dark:bg-slate-900/50 border-stone-200/80 dark:border-slate-800 opacity-75 hover:opacity-100'
                        : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 hover:border-[#145343]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className={`text-[11px] font-bold truncate ${
                          isLiveSlot
                            ? 'text-[#145343] dark:text-emerald-300'
                            : isBreakSlot
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-stone-800 dark:text-slate-100'
                        }`}
                      >
                        {isBreakSlot ? 'টিফিন বিরতি' : p.label}
                      </span>
                      {isLiveSlot ? (
                        <span className="flex items-center gap-1 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300 shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                          <span>NOW</span>
                        </span>
                      ) : isPassed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-stone-400 dark:text-slate-500 shrink-0" />
                      ) : null}
                    </div>

                    <div className="text-[10px] font-mono text-stone-500 dark:text-slate-400 tabular-nums mt-0.5 whitespace-nowrap">
                      {p.startTime} – {p.endTime}
                    </div>

                    {isLiveSlot && (
                      <div className="mt-2 h-1 w-full bg-stone-200 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full w-full bg-[#145343] dark:bg-emerald-400 origin-left transition-transform duration-700 ease-out"
                          style={{
                            transform: `scaleX(${Math.max(0.03, timingTelemetry.progressPercent / 100)})`,
                          }}
                        />
                      </div>
                    )}
                  </motion.button>
                );
              })}
            </div>
          </div>

          {/* Manual Day/Period Picker */}
          <AnimatePresence initial={false}>
            {inspectMode === 'manual' && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="pt-4 pb-3 flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-stone-200/70 dark:border-slate-800"
              >
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-semibold text-stone-500 dark:text-slate-400 mr-1">
                    দিন:
                  </span>
                  {workingDays.map(day => (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setManualDay(day)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        manualDay === day
                          ? 'bg-[#145343] text-white'
                          : 'bg-stone-100 dark:bg-slate-800 text-stone-700 dark:text-slate-300 hover:bg-stone-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {BENGALI_DAY_NAMES[day] || day}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-semibold text-stone-500 dark:text-slate-400 mr-1">
                    পিরিয়ড:
                  </span>
                  {periodTimings.map(p => (
                    <button
                      key={p.periodIndex}
                      type="button"
                      onClick={() => setManualPeriodIndex(p.periodIndex)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        manualPeriodIndex === p.periodIndex
                          ? p.isBreak || p.isLocked
                            ? 'bg-amber-600 text-white'
                            : 'bg-[#145343] text-white'
                          : 'bg-stone-100 dark:bg-slate-800 text-stone-700 dark:text-slate-300 hover:bg-stone-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {p.isBreak || p.isLocked ? 'টিফিন' : `P${p.periodIndex}`}
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Crisp 4-Column Tabular Metrics Strip */}
          <div className={`grid gap-4 pt-4 ${isMobileView ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4'}`}>
            <div className="border-r border-stone-200/80 dark:border-slate-800 pr-4">
              <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                চলমান সেকশন
              </div>
              <div className="text-2xl font-mono font-bold text-[#145343] dark:text-emerald-400 tabular-nums mt-0.5">
                {metrics.runningSections}
                <span className="text-xs font-normal text-stone-400 ml-1">/ {metrics.totalSections}</span>
              </div>
            </div>

            <div className="lg:border-r border-stone-200/80 dark:border-slate-800 pr-4">
              <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                ক্লাসরুমে শিক্ষক
              </div>
              <div className="text-2xl font-mono font-bold text-stone-900 dark:text-white tabular-nums mt-0.5">
                {metrics.teachersInClass}
                <span className="text-xs font-normal text-stone-400 ml-1">জন</span>
              </div>
            </div>

            <div className="border-r border-stone-200/80 dark:border-slate-800 pr-4">
              <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                ফ্রি / স্ট্যান্ডবাই শিক্ষক
              </div>
              <div className="text-2xl font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
                {metrics.freeTeachers}
                <span className="text-xs font-normal text-stone-400 ml-1">জন</span>
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                ছুটিপ্রাপ্ত সেকশন
              </div>
              <div className="text-2xl font-mono font-bold text-stone-600 dark:text-slate-300 tabular-nums mt-0.5">
                {metrics.dismissedSections}
                <span className="text-xs font-normal text-stone-400 ml-1">টি</span>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Dominant Animated Spotlight Stage (Auto-Cycles Classes 1-10 every 5s with spring motion) */}
        {(spotlightPlaylist.length > 0 || spotlightData) && (
          <section className="bg-white/86 dark:bg-[#0c1420]/86 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/20 overflow-hidden shadow-[0_16px_42px_-18px_rgba(20,83,67,0.18)] dark:shadow-[0_20px_50px_-20px_rgba(0,0,0,0.72)]">
            {/* Spotlight Header & Controls */}
            <div className="px-4 sm:px-6 py-4 bg-[#f7f5f0]/80 dark:bg-[#08101a]/80 border-b border-stone-200/85 dark:border-slate-800/90 space-y-3">
              <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                  <Radio
                    className={`w-4 h-4 shrink-0 ${
                      timingTelemetry.state === 'live'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-[#145343] dark:text-emerald-400'
                    }`}
                  />
                  <h2 className="text-sm font-extrabold text-stone-900 dark:text-white truncate">
                    Spotlight · চলমান ক্লাস ও পরবর্তী পিরিয়ড
                  </h2>
                  <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs font-mono font-semibold text-[#145343] dark:text-emerald-400 tabular-nums whitespace-nowrap">
                    {filteredSpotlightPlaylist.length === 0
                      ? `০/${spotlightPlaylist.length} মিলেছে`
                      : isAutoRotating && filteredSpotlightPlaylist.length > 1
                      ? `${spotlightSearchQuery.trim() ? 'ফিল্টার্ড অটো' : 'Class 1–10 অটো'} (${
                          activePlaylistIndex >= 0 ? activePlaylistIndex + 1 : 1
                        }/${filteredSpotlightPlaylist.length})`
                      : filteredSpotlightPlaylist.length === 1
                      ? '১টি সেকশন মিলেছে'
                      : `বিরতি (${
                          activePlaylistIndex >= 0 ? activePlaylistIndex + 1 : 1
                        }/${filteredSpotlightPlaylist.length})`}
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {/* Spotlight Cycling List Search Bar */}
                  <div className="relative flex-1 min-w-[210px] sm:w-64">
                    <Search
                      className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={spotlightSearchQuery}
                      onChange={e => setSpotlightSearchQuery(e.target.value)}
                      placeholder="সাইক্লিং তালিকায় শ্রেণি বা শিক্ষক খুঁজুন..."
                      aria-label="সাইক্লিং তালিকায় শ্রেণি বা শিক্ষক খুঁজুন"
                      className="w-full min-h-[38px] pl-8 pr-8 py-1.5 text-xs bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white placeholder:text-stone-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#145343]/40 focus:border-[#145343]"
                    />
                    {spotlightSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setSpotlightSearchQuery('')}
                        aria-label="অনুসন্ধান মুছুন"
                        title="অনুসন্ধান মুছুন"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Transport Controls */}
                  <div className="flex items-center border border-stone-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 p-0.5">
                    <motion.button
                      whileTap={{ scale: 0.92 }}
                      type="button"
                      onClick={() => stepSpotlight(-1)}
                      disabled={filteredSpotlightPlaylist.length <= 1}
                      title="পূর্ববর্তী শ্রেণি"
                      aria-label="Previous Class"
                      className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-stone-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </motion.button>
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => {
                        if (
                          !isAutoRotating &&
                          activePlaylistIndex < 0 &&
                          filteredSpotlightPlaylist[0]
                        ) {
                          jumpToSpotlight(
                            filteredSpotlightPlaylist[0].classId,
                            filteredSpotlightPlaylist[0].sectionId,
                            true
                          );
                        }
                        setIsAutoRotating(prev => !prev);
                      }}
                      title={isAutoRotating ? 'অটো-রোটেশন বিরতি দিন' : 'Class 1–10 অটো-রোটেশন চালু করুন'}
                      className={`min-h-[34px] px-2.5 rounded-md text-[11px] font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                        isAutoRotating
                          ? 'bg-[#145343] text-white dark:bg-emerald-600'
                          : 'text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      {isAutoRotating ? (
                        <>
                          <Pause className="w-3.5 h-3.5 shrink-0" />
                          <span>বিরতি</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 shrink-0" />
                          <span>অটো (5s)</span>
                        </>
                      )}
                    </motion.button>
                    <motion.button
                      whileTap={{ scale: 0.92 }}
                      type="button"
                      onClick={() => stepSpotlight(1)}
                      disabled={filteredSpotlightPlaylist.length <= 1}
                      title="পরবর্তী শ্রেণি"
                      aria-label="Next Class"
                      className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-stone-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </motion.button>
                  </div>

                  <select
                    aria-label="Select Spotlight Class"
                    value={focusClass?.id || ''}
                    onChange={e => {
                      const nextCls = classes.find(c => c.id === e.target.value);
                      if (!nextCls) return;
                      jumpToSpotlight(nextCls.id, nextCls.sections[0]?.id || '');
                    }}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white cursor-pointer"
                  >
                    {classes.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Select Spotlight Section"
                    value={focusSection?.id || ''}
                    onChange={e => jumpToSpotlight(focusClass.id, e.target.value)}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white cursor-pointer"
                  >
                    {focusClass?.sections.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.roomNumber ? ` (Room ${s.roomNumber})` : ''}
                      </option>
                    ))}
                  </select>

                  {spotlightData && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() =>
                        onSelectClassSection(spotlightData.cls.id, spotlightData.section.id)
                      }
                      className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-[#145343] dark:text-emerald-300 bg-white dark:bg-slate-800 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/60 border border-[#bfd5cc] dark:border-emerald-800 rounded-lg flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>পূর্ণ রুটিন</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </motion.button>
                  )}
                </div>
              </div>

              {/* Class 1 -> 10 Quick Progress Step Track with spring layoutId */}
              {filteredClassOneToTenTabs.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-0.5">
                  <span className="text-[11px] font-semibold text-stone-500 dark:text-slate-400 mr-1 whitespace-nowrap shrink-0">
                    Class 1–10:
                  </span>
                  {filteredClassOneToTenTabs.map(tab => {
                    const isCurrentLevel =
                      spotlightData !== null && activeFocusLevel === tab.level;
                    const firstMatchedSection =
                      filteredSpotlightPlaylist.find(item => item.classId === tab.classId)
                        ?.sectionId || tab.firstSectionId;
                    return (
                      <button
                        key={tab.level}
                        type="button"
                        onClick={() => jumpToSpotlight(tab.classId, firstMatchedSection, true)}
                        title={`Class ${tab.level} দেখুন`}
                        className={`relative z-10 min-w-[32px] h-7 px-2.5 rounded-md text-[11px] font-mono font-bold tabular-nums transition-colors shrink-0 cursor-pointer ${
                          isCurrentLevel
                            ? 'text-white'
                            : 'bg-white dark:bg-slate-800 text-stone-600 dark:text-slate-300 border border-stone-200 dark:border-slate-700 hover:border-[#145343]/60'
                        }`}
                      >
                        {isCurrentLevel && (
                          <motion.span
                            layoutId="spotlight-level-active"
                            transition={{ type: 'spring', stiffness: 450, damping: 30 }}
                            className="absolute inset-0 rounded-md bg-[#145343] dark:bg-emerald-600 -z-10"
                          />
                        )}
                        {tab.level}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 5-Second Animated Cycle Progress Sweep Bar */}
            <div className="h-1 w-full bg-stone-100 dark:bg-slate-800 overflow-hidden" aria-hidden="true">
              {isAutoRotating &&
              filteredSpotlightPlaylist.length > 1 &&
              modalTeacherId === null &&
              spotlightData ? (
                <div
                  key={`${spotlightData.key}-${manualJumpToken}-sweep`}
                  className="h-full w-full bg-[#145343] dark:bg-emerald-400 origin-left animate-spotlight-progress"
                />
              ) : (
                <div className="h-full w-full bg-stone-300 dark:bg-slate-700 origin-left scale-x-100" />
              )}
            </div>

            {/* Continuously Mounted Spotlight Shell (Period & Countdown stay mounted; Summary uses spring directional transitions) */}
            <div className="p-4 sm:p-6 space-y-5">
              {/* Top Row: Current Period + Circular Remaining Time Gauge */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-stone-200/70 dark:border-slate-800">
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold tracking-wide text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                    <span>বর্তমান পিরিয়ড</span>
                  </div>
                  <div className="text-xl sm:text-2xl font-extrabold text-stone-900 dark:text-white flex items-center gap-2.5 flex-wrap tracking-tight">
                    <span>
                      {activePeriod
                        ? activePeriod.label
                        : timingTelemetry.state === 'upcoming' && nextUpcomingWindow
                        ? `${nextUpcomingWindow.period.label} (আসন্ন)`
                        : 'এখন কোনো পিরিয়ড নেই'}
                    </span>
                    {activePeriod && (
                      <span className="text-xs sm:text-sm font-mono font-semibold text-stone-500 dark:text-slate-400 tabular-nums">
                        ({activePeriod.startTime} – {activePeriod.endTime})
                      </span>
                    )}
                  </div>
                </div>

                {/* Animated Circular Remaining Time Indicator */}
                <div className="flex items-center gap-3.5 bg-[#f7f5f0] dark:bg-slate-900/80 border border-stone-200 dark:border-slate-800 rounded-2xl px-4 py-2.5 shrink-0">
                  <div className="relative w-14 h-14 flex items-center justify-center shrink-0">
                    <svg className="w-14 h-14 -rotate-90" viewBox="0 0 96 96" aria-hidden="true">
                      <circle
                        cx="48"
                        cy="48"
                        r={ringRadius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="7"
                        className="text-stone-200 dark:text-slate-800"
                      />
                      <circle
                        cx="48"
                        cy="48"
                        r={ringRadius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="7"
                        strokeLinecap="round"
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={
                          timingTelemetry.state === 'live' || timingTelemetry.state === 'break'
                            ? ringOffset
                            : ringCircumference
                        }
                        className={`transition-[stroke-dashoffset] duration-700 ease-out ${
                          timingTelemetry.state === 'break'
                            ? 'text-amber-500'
                            : 'text-[#145343] dark:text-emerald-400'
                        }`}
                      />
                    </svg>
                    <Timer className="w-4 h-4 text-[#145343] dark:text-emerald-400 absolute" />
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                      অবশিষ্ট সময়
                    </div>
                    <div className="text-xl font-mono font-extrabold text-[#145343] dark:text-emerald-400 tabular-nums leading-tight">
                      {timingTelemetry.countdownFormatted}
                    </div>
                    <div className="text-[11px] text-stone-500 dark:text-slate-400">
                      {timingTelemetry.subLabel || 'রুটিন সিঙ্কড'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Directional Spring Slide+Fade Spotlight Deck (or Clean No-Match State) */}
              {spotlightData ? (
                <div className="relative overflow-hidden">
                  <AnimatePresence mode="popLayout" initial={false} custom={slideDirection}>
                    <motion.div
                      key={spotlightData.key}
                      custom={slideDirection}
                      initial={{
                        opacity: 0,
                        x: slideDirection > 0 ? 32 : -32,
                        scale: 0.985,
                      }}
                      animate={{
                        opacity: 1,
                        x: 0,
                        scale: 1,
                      }}
                      exit={{
                        opacity: 0,
                        x: slideDirection > 0 ? -32 : 32,
                        scale: 0.985,
                      }}
                      transition={{
                        type: 'spring',
                        stiffness: 360,
                        damping: 30,
                        mass: 0.85,
                      }}
                      className="will-change-transform"
                    >
                      {renderSpotlightSummaryCards(spotlightData, true)}
                    </motion.div>
                  </AnimatePresence>
                </div>
              ) : (
                <div className="py-9 px-4 rounded-xl bg-[#f7f5f0]/70 dark:bg-slate-900/50 border border-stone-200/80 dark:border-slate-800 text-center space-y-3">
                  <p className="text-sm font-bold text-stone-800 dark:text-slate-200">
                    "{spotlightSearchQuery.trim()}"-এর সাথে মিলে এমন কোনো শ্রেণি বা শিক্ষক সাইক্লিং তালিকায় পাওয়া যায়নি
                  </p>
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    অন্য শ্রেণির নাম (যেমন: Class 5), শিক্ষকের নাম, বা বিষয় লিখে পুনরায় খুঁজুন।
                  </p>
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={() => setSpotlightSearchQuery('')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>সকল শ্রেণি দেখুন</span>
                  </motion.button>
                </div>
              )}

              {/* Continuously Mounted Full-Width Elapsed Progress Bar */}
              {(timingTelemetry.state === 'live' || timingTelemetry.state === 'break') && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] font-medium text-stone-500 dark:text-slate-400">
                    <span>পিরিয়ড অগ্রগতি</span>
                    <span className="font-mono font-bold text-[#145343] dark:text-emerald-400 tabular-nums">
                      {Math.round(timingTelemetry.progressPercent)}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full w-full origin-left transition-transform duration-700 ease-out ${
                        timingTelemetry.state === 'break'
                          ? 'bg-amber-500'
                          : 'bg-[#145343] dark:bg-emerald-500'
                      }`}
                      style={{
                        transform: `scaleX(${Math.max(0.02, timingTelemetry.progressPercent / 100)})`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Offline Notice Banner (Live mode outside school hours) */}
        {isSchoolOffline && (
          <div className="bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
            <div>
              <strong>এখন লাইভ ক্লাস চলাকালীন সময় নয়</strong> ({BENGALI_DAY_NAMES[currentDayEnum]},{' '}
              {liveClockFormatted})। নিচে যেকোনো দিনের নির্দিষ্ট পিরিয়ডে কোন শ্রেণিতে কে ক্লাস নিচ্ছেন তা পরীক্ষা করতে পারেন।
            </div>
            <motion.button
              whileTap={{ scale: 0.96 }}
              type="button"
              onClick={() => setInspectMode('manual')}
              className="px-3.5 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-semibold shrink-0 transition-colors cursor-pointer whitespace-nowrap"
            >
              নির্দিষ্ট পিরিয়ড দেখুন
            </motion.button>
          </div>
        )}

        {/* 3. Unified Sub-navigation & Filters */}
        <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-5 border-b md:border-b-0 border-stone-100 dark:border-slate-800 pb-2 md:pb-0 flex-wrap">
            <button
              type="button"
              onClick={() => setViewScope('classes')}
              className={`relative pb-2 md:pb-1 text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                viewScope === 'classes'
                  ? 'text-[#145343] dark:text-emerald-400'
                  : 'text-stone-500 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>শ্রেণি ও সেকশন লাইভ বোর্ড ({sectionSnapshots.length})</span>
              {viewScope === 'classes' && (
                <motion.span
                  layoutId="board-scope-underline"
                  transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                  className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-[#145343] dark:bg-emerald-400"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setViewScope('teachers')}
              className={`relative pb-2 md:pb-1 text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                viewScope === 'teachers'
                  ? 'text-[#145343] dark:text-emerald-400'
                  : 'text-stone-500 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>শিক্ষক অবস্থান ({teachers.length})</span>
              {viewScope === 'teachers' && (
                <motion.span
                  layoutId="board-scope-underline"
                  transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                  className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-[#145343] dark:bg-emerald-400"
                />
              )}
            </button>

            {viewScope === 'classes' && (
              <div className="relative flex items-center p-0.5 rounded-lg bg-[#f7f5f0]/85 dark:bg-[#08101a]/85 border border-stone-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`relative z-10 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === 'all'
                      ? 'text-[#145343] dark:text-emerald-300'
                      : 'text-stone-600 dark:text-slate-400'
                  }`}
                >
                  {statusFilter === 'all' && (
                    <motion.span
                      layoutId="board-status-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                      className="absolute inset-0 rounded-md bg-white dark:bg-slate-800 shadow-2xs -z-10"
                    />
                  )}
                  সব সেকশন
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('active')}
                  className={`relative z-10 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === 'active'
                      ? 'text-[#145343] dark:text-emerald-300'
                      : 'text-stone-600 dark:text-slate-400'
                  }`}
                >
                  {statusFilter === 'active' && (
                    <motion.span
                      layoutId="board-status-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                      className="absolute inset-0 rounded-md bg-white dark:bg-slate-800 shadow-2xs -z-10"
                    />
                  )}
                  শুধু চলমান ({metrics.runningSections})
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {viewScope === 'classes' && (
              <select
                aria-label="Filter by Class"
                value={selectedClassFilter}
                onChange={e => setSelectedClassFilter(e.target.value)}
                className="min-h-[38px] py-1.5 px-2.5 text-xs bg-[#f7f5f0]/85 dark:bg-[#08101a]/85 border border-stone-200 dark:border-slate-700 rounded-lg text-stone-800 dark:text-slate-200 font-medium focus:outline-none cursor-pointer"
              >
                <option value="all">সকল শ্রেণি (Play – 10)</option>
                {classes.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}

            <div className="relative flex-1 min-w-[200px] sm:w-64">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="শ্রেণি, শিক্ষক বা বিষয় খুঁজুন..."
                aria-label="শ্রেণি, শিক্ষক বা বিষয় খুঁজুন"
                className="w-full min-h-[38px] pl-8 pr-8 py-1.5 text-xs bg-[#f7f5f0]/85 dark:bg-[#08101a]/85 border border-stone-200 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-[#145343]/35 focus:border-[#145343]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="বোর্ড অনুসন্ধান মুছুন"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-slate-200 hover:bg-stone-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 4. Main Unified Campus Live Board */}
        {viewScope === 'classes' ? (
          <div className="space-y-4">
            {groupedByClass.length === 0 ? (
              <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-10 text-center space-y-3">
                <p className="text-xs font-medium text-stone-500 dark:text-slate-400">
                  অনুসন্ধানের সাথে মিলে এমন কোনো সেকশন পাওয়া যায়নি।
                </p>
                {(searchQuery || selectedClassFilter !== 'all' || statusFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedClassFilter('all');
                      setStatusFilter('all');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#145343] text-white hover:bg-[#0f3f33] transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>ফিল্টার রিসেট করুন</span>
                  </button>
                )}
              </div>
            ) : (
              groupedByClass.map(({ cls, items }) => (
                <div
                  key={cls.id}
                  className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 overflow-hidden shadow-[0_8px_28px_-18px_rgba(15,23,42,0.12)] dark:shadow-[0_12px_34px_-18px_rgba(0,0,0,0.6)]"
                >
                  <div className="px-4 py-2.5 bg-[#f7f5f0]/80 dark:bg-[#08101a]/80 border-b border-stone-200/85 dark:border-slate-800/90 flex items-center justify-between">
                    <div className="text-xs font-extrabold text-stone-900 dark:text-white">
                      {cls.name}
                    </div>
                    <div className="text-[11px] font-mono text-stone-500 dark:text-slate-400 tabular-nums">
                      {items.length} টি সেকশন
                    </div>
                  </div>

                  <div
                    className={
                      isMobileView
                        ? 'grid grid-cols-1 divide-y divide-stone-200/70 dark:divide-slate-800/85 bg-transparent'
                        : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-stone-200/65 dark:bg-slate-800/75'
                    }
                  >
                    {items.map(item => {
                      const isSpotlighted =
                        spotlightData?.cls.id === cls.id &&
                        spotlightData?.section.id === item.sectionId;

                      return (
                        <div
                          key={`${cls.id}-${item.sectionId}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => jumpToSpotlight(cls.id, item.sectionId)}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              jumpToSpotlight(cls.id, item.sectionId);
                            }
                          }}
                          className={`cursor-pointer text-left p-4 transition-colors flex flex-col justify-between gap-2.5 group ${
                            isSpotlighted
                              ? 'bg-[#eff7f3]/95 dark:bg-emerald-950/35 ring-1 ring-inset ring-[#145343]/45 dark:ring-emerald-400/35'
                              : 'bg-white/90 dark:bg-[#0d1522]/90 hover:bg-stone-50/95 dark:hover:bg-slate-800/55'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-bold text-sm text-stone-900 dark:text-white truncate">
                                  {item.sectionName}
                                </span>
                                {item.room && (
                                  <span className="text-[11px] font-mono text-stone-500 dark:text-slate-400 shrink-0 tabular-nums">
                                    রুম {item.room}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                {item.status === 'active' ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-400">
                                    <span className="relative flex h-2 w-2" aria-hidden="true">
                                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                                    </span>
                                    <span>ONGOING</span>
                                  </span>
                                ) : item.status === 'break' ? (
                                  <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400">
                                    TIFFIN
                                  </span>
                                ) : item.status === 'dismissed' ? (
                                  <span className="text-[10px] font-semibold text-stone-400 dark:text-slate-500">
                                    ছুটি
                                  </span>
                                ) : item.status === 'offline' ? (
                                  <span className="text-[10px] font-semibold text-stone-400 dark:text-slate-500">
                                    অফ
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-semibold text-stone-400 dark:text-slate-500">
                                    ফ্রি
                                  </span>
                                )}

                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    onSelectClassSection(cls.id, item.sectionId);
                                  }}
                                  title="পূর্ণ ক্লাস রুটিন দেখুন"
                                  aria-label={`Open full routine for ${cls.name} ${item.sectionName}`}
                                  className="p-1 rounded-md text-stone-400 hover:text-[#145343] dark:hover:text-emerald-400 hover:bg-stone-200/60 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                                >
                                  <ArrowUpRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {item.classTeacher && (
                              <div className="text-[11px] text-stone-500 dark:text-slate-400 truncate">
                                শ্রেণি শিক্ষক:{' '}
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setModalTeacherId(item.classTeacher!.id);
                                  }}
                                  className="font-semibold text-[#145343] dark:text-emerald-400 hover:underline underline-offset-2 cursor-pointer"
                                >
                                  {item.classTeacher.name} ({item.classTeacher.initials})
                                </button>
                              </div>
                            )}
                          </div>

                          {item.status === 'active' ? (
                            <div className="space-y-1.5">
                              {item.currentResolved.map(resolved => (
                                <div key={resolved.entry.id} className="space-y-0.5">
                                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#145343] dark:text-emerald-400">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: resolved.subject?.color || '#145343' }}
                                    />
                                    <span className="truncate">{resolved.subject?.name || 'Subject'}</span>
                                    {resolved.entry.room && resolved.entry.room !== item.room && (
                                      <span className="text-[10px] font-mono text-stone-500 dark:text-slate-400">
                                        [{resolved.entry.room}]
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-xs text-stone-700 dark:text-slate-200 font-medium pl-3.5 truncate">
                                    শিক্ষক:{' '}
                                    {resolved.effectiveTeacher ? (
                                      <button
                                        type="button"
                                        onClick={e => {
                                          e.stopPropagation();
                                          setModalTeacherId(resolved.effectiveTeacher!.id);
                                        }}
                                        className="font-semibold text-stone-900 dark:text-white hover:text-[#145343] dark:hover:text-emerald-400 hover:underline underline-offset-2 cursor-pointer"
                                        title="শিক্ষকের সাপ্তাহিক রুটিন ও যোগাযোগ দেখুন"
                                      >
                                        {resolved.effectiveTeacher.name}
                                        {resolved.effectiveTeacher.initials
                                          ? ` (${resolved.effectiveTeacher.initials})`
                                          : ''}
                                      </button>
                                    ) : (
                                      <span>নির্ধারিত নয়</span>
                                    )}
                                    {resolved.proxyMatch ? ' · বদলি' : ''}
                                  </div>
                                  {resolved.dailyTopic && (
                                    <button
                                      type="button"
                                      onClick={e => {
                                        e.stopPropagation();
                                        setTopicModalTarget({
                                          classId: cls.id,
                                          sectionId: item.sectionId,
                                          subjectId: resolved.entry.subjectId,
                                          snapshot: resolved.dailyTopic!,
                                        });
                                      }}
                                      title="ক্লিক করে পুরো টপিক ও সকল ক্লাসের পাঠ দেখুন"
                                      className="w-full text-left text-[11px] text-[#145343]/95 dark:text-emerald-300/95 pl-3.5 pr-1.5 py-1 -my-0.5 rounded-lg hover:bg-[#eef5f2] dark:hover:bg-emerald-950/50 transition-colors flex items-center justify-between gap-1.5 group cursor-pointer"
                                    >
                                      <span className="flex items-center gap-1 min-w-0">
                                        <BookMarked className="w-3 h-3 shrink-0 text-[#9a6e14] dark:text-[#e5b95c]" />
                                        <span className="truncate font-medium group-hover:underline underline-offset-2">
                                          {resolved.dailyTopic.classNumber !== undefined
                                            ? `ক্লাস #${resolved.dailyTopic.classNumber}: `
                                            : 'পাঠ: '}
                                          {resolved.dailyTopic.topic}
                                        </span>
                                      </span>
                                      <ArrowUpRight className="w-3 h-3 shrink-0 opacity-60 group-hover:opacity-100" />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : item.status === 'break' ? (
                            <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300 font-semibold py-1">
                              <Coffee className="w-4 h-4 shrink-0" />
                              <span>টিফিন বিরতি চলমান</span>
                            </div>
                          ) : item.status === 'dismissed' ? (
                            <div className="flex items-center gap-2 text-xs text-stone-400 dark:text-slate-500 font-medium py-1">
                              <Home className="w-4 h-4 shrink-0" />
                              <span>এই পিরিয়ডে শ্রেণি ছুটি</span>
                            </div>
                          ) : item.status === 'offline' ? (
                            <div className="text-xs text-stone-400 dark:text-slate-500 py-1">
                              বর্তমানে চলমান কোনো পিরিয়ড নেই
                            </div>
                          ) : (
                            <div className="text-xs text-stone-400 dark:text-slate-500 py-1">
                              এই পিরিয়ডে কোনো ক্লাস নির্ধারিত নেই
                            </div>
                          )}

                          <div className="pt-2 border-t border-stone-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-slate-400">
                            <span className="truncate">
                              {item.nextPeriod &&
                              !item.nextDismissed &&
                              item.nextResolved.length > 0 ? (
                                <>
                                  পরবর্তী ({item.nextPeriod.label}):{' '}
                                  <span className="font-semibold text-stone-700 dark:text-slate-300">
                                    {item.nextResolved
                                      .map(ne => ne.subject?.name || '')
                                      .filter(Boolean)
                                      .join(' / ')}
                                  </span>
                                </>
                              ) : item.nextPeriod && item.nextDismissed ? (
                                'পরবর্তী: শ্রেণি ছুটি'
                              ) : (
                                'শেষ পিরিয়ড'
                              )}
                            </span>

                            {item.status === 'active' && timingTelemetry.state === 'live' && (
                              <span className="font-mono font-bold text-[#145343] dark:text-emerald-400 tabular-nums shrink-0">
                                {timingTelemetry.countdownFormatted}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className={`grid gap-5 ${isMobileView ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'}`}>
            {/* Active In Class Teachers */}
            <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 overflow-hidden">
              <div className="px-4 py-3 bg-[#f7f5f0]/80 dark:bg-[#08101a]/80 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between">
                <div className="text-xs font-extrabold text-[#145343] dark:text-emerald-400">
                  বর্তমানে ক্লাসরুমে আছেন ({teacherSnapshots.inClass.length} জন)
                </div>
                <div className="text-[11px] text-stone-500 dark:text-slate-400">
                  নামে ক্লিক করে রুটিন দেখুন
                </div>
              </div>

              {teacherSnapshots.inClass.length === 0 ? (
                <div className="p-8 text-center text-xs text-stone-500">
                  এই মুহূর্তে কোনো শিক্ষক ক্লাসরুমে নেই।
                </div>
              ) : (
                <div className="divide-y divide-stone-100 dark:divide-slate-800">
                  {teacherSnapshots.inClass.map(({ teacher, assignments }) => (
                    <button
                      key={teacher.id}
                      type="button"
                      onClick={() => setModalTeacherId(teacher.id)}
                      className="w-full text-left px-4 py-3 hover:bg-stone-50/90 dark:hover:bg-slate-800/45 transition-colors flex items-start justify-between gap-3 cursor-pointer group"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-[#eef5f2] dark:bg-emerald-950/60 text-[#145343] dark:text-emerald-300 font-mono font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                          {teacher.initials || teacher.name.slice(0, 2).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-stone-900 dark:text-white truncate group-hover:text-[#145343] dark:group-hover:text-emerald-400 transition-colors">
                            {teacher.name}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 truncate">
                            {teacher.designation}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0 space-y-0.5">
                        {assignments.map(a => {
                          const cls = classMap.get(a.classId);
                          const sec = cls?.sections.find(s => s.id === a.sectionId);
                          const sub = subjectMap.get(a.subjectId);
                          return (
                            <div key={a.id} className="text-xs">
                              <span className="font-bold text-[#145343] dark:text-emerald-400">
                                {cls?.name} · {sec?.name}
                              </span>
                              <div className="text-[11px] text-stone-600 dark:text-slate-300">
                                {sub?.name}
                                {(a.room || sec?.roomNumber)
                                  ? ` · রুম ${a.room || sec?.roomNumber}`
                                  : ''}
                                {a.isProxy ? ' · বদলি' : ''}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Free / Standby Teachers */}
            <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 overflow-hidden">
              <div className="px-4 py-3 bg-[#f7f5f0]/80 dark:bg-[#08101a]/80 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between">
                <div className="text-xs font-extrabold text-stone-800 dark:text-slate-200">
                  ফ্রি / স্ট্যান্ডবাই শিক্ষক ({teacherSnapshots.standby.length} জন)
                </div>
                <div className="text-[11px] text-stone-500 dark:text-slate-400">
                  নামে ক্লিক করে রুটিন দেখুন
                </div>
              </div>

              {teacherSnapshots.standby.length === 0 ? (
                <div className="p-8 text-center text-xs text-stone-500">
                  সকল শিক্ষকই বর্তমানে ব্যস্ত আছেন।
                </div>
              ) : (
                <div className="divide-y divide-stone-100 dark:divide-slate-800">
                  {teacherSnapshots.standby.map(teacher => {
                    const notes: string[] = [];
                    if (teacher.isBlockTeacher) notes.push('ব্লক শিক্ষক');
                    if (teacher.isCoordinator) notes.push('কো-অর্ডিনেটর');
                    if (teacher.noProxy) notes.push('প্রক্সি-মুক্ত');
                    return (
                      <button
                        key={teacher.id}
                        type="button"
                        onClick={() => setModalTeacherId(teacher.id)}
                        className="w-full text-left px-4 py-3 hover:bg-stone-50/90 dark:hover:bg-slate-800/45 transition-colors flex items-center justify-between gap-3 cursor-pointer group"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-8 h-8 rounded-lg bg-[#f7f5f0] dark:bg-slate-800 text-stone-700 dark:text-slate-300 font-mono font-bold text-[11px] flex items-center justify-center shrink-0">
                            {teacher.initials || teacher.name.slice(0, 2).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <div className="font-bold text-xs text-stone-900 dark:text-white truncate group-hover:text-[#145343] dark:group-hover:text-emerald-400 transition-colors">
                              {teacher.name}
                            </div>
                            <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 truncate">
                              {teacher.designation}
                              {notes.length > 0 ? ` · ${notes.join(', ')}` : ''}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                          {isGlobalBreak ? 'বিরতি' : isSchoolOffline ? 'অফ-আওয়ার' : 'ফ্রি'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Interactive Spring-Bounce Teacher Weekly Routine & Contact Modal */}
        <TeacherQuickRoutineModal
          teacher={modalTeacher}
          classes={classes}
          subjects={subjects}
          workingDays={workingDays}
          periodTimings={periodTimings}
          entries={entries}
          proxyLogs={proxyLogs}
          activeDay={activeDay}
          activePeriodIndex={activePeriod?.periodIndex ?? null}
          todayDateKey={todayDateKey}
          onClose={() => setModalTeacherId(null)}
          onOpenFullTeacherView={onSelectTeacher}
        />

        {/* Interactive Full Class Topic Reader Modal */}
        <AnimatePresence>
          {topicModalContext && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setTopicModalTarget(null)}
              className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-xs"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 16 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 12 }}
                transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                onClick={e => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label="পূর্ণ ক্লাস টপিক"
                className="w-full max-w-2xl max-h-[88vh] bg-white/95 dark:bg-[#0c1420]/96 backdrop-blur-xl rounded-2xl border border-stone-200 dark:border-emerald-500/20 shadow-2xl flex flex-col overflow-hidden"
              >
                {/* Modal Header */}
                <div className="px-4 sm:px-5 py-3.5 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-[#f7f5f0]/85 dark:bg-[#08101a]/85">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: topicModalContext.subject?.color || '#145343' }}
                    />
                    <div className="min-w-0">
                      <h3 className="text-sm sm:text-base font-extrabold text-stone-900 dark:text-white truncate">
                        {topicModalContext.cls.name}
                        {topicModalContext.section ? ` (${topicModalContext.section.name})` : ''} —{' '}
                        {topicModalContext.subject?.name || 'Subject'}
                      </h3>
                      <div className="text-[11px] text-stone-500 dark:text-slate-400 flex items-center gap-2 flex-wrap font-mono tabular-nums mt-0.5">
                        <span>তারিখ: {todayDateKey}</span>
                        {topicModalContext.filledTopics.length > 0 && (
                          <span>
                            · মোট ক্লাস টপিক: {topicModalContext.filledTopics.length}
                            {topicModalContext.annualPlan?.totalClassesPlanned
                              ? ` / ${topicModalContext.annualPlan.totalClassesPlanned}`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {topicModalContext.section && (
                      <button
                        type="button"
                        onClick={() => {
                          const cId = topicModalContext.cls.id;
                          const sId = topicModalContext.section!.id;
                          setTopicModalTarget(null);
                          onSelectClassSection(cId, sId);
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-bold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/60 hover:bg-[#dcebe4] border border-[#bfd5cc] dark:border-emerald-800 rounded-lg hidden sm:inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>রুটিন দেখুন</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setTopicModalTarget(null)}
                      aria-label="বন্ধ করুন"
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 dark:text-slate-400 dark:hover:text-white hover:bg-stone-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {/* Modal Body */}
                <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
                  {/* Highlighted Full Topic Card */}
                  <div className="rounded-2xl border border-[#bfd5cc] dark:border-emerald-500/25 bg-[#eef5f2]/70 dark:bg-emerald-950/25 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 text-xs font-bold text-[#145343] dark:text-emerald-300">
                        <BookMarked className="w-4 h-4 shrink-0" />
                        <span>
                          {topicModalContext.activeTopicItem
                            ? `ক্লাস #${topicModalContext.activeTopicItem.classNumber}-এর পুরো টপিক`
                            : topicModalContext.snapshot.classNumber !== undefined
                            ? `ক্লাস #${topicModalContext.snapshot.classNumber}-এর পুরো টপিক`
                            : topicModalContext.snapshot.sourceLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                        {(topicModalContext.activeTopicItem?.date || topicModalContext.snapshot.date) && (
                          <span className="font-bold text-stone-700 dark:text-slate-200">
                            {topicModalContext.activeTopicItem?.date || topicModalContext.snapshot.date}
                          </span>
                        )}
                        {topicModalContext.activeTopicItem && (
                          <span
                            className={`font-sans font-bold ${
                              topicModalContext.activeTopicItem.isCompleted
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-amber-700 dark:text-[#e5b95c]'
                            }`}
                          >
                            · {topicModalContext.activeTopicItem.isCompleted ? 'সম্পন্ন' : 'চলমান / বাকি'}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-base sm:text-lg font-extrabold text-stone-900 dark:text-white leading-relaxed break-words">
                      {topicModalContext.activeTopicItem?.topic || topicModalContext.snapshot.topic}
                    </div>

                    {(topicModalContext.activeTopicItem?.notes || topicModalContext.snapshot.notes) && (
                      <div className="pt-2 border-t border-[#d6e2dc] dark:border-emerald-500/20 text-xs text-stone-700 dark:text-slate-200 leading-relaxed flex items-start gap-2">
                        <FileText className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400 shrink-0 mt-0.5" />
                        <div>
                          <span className="font-bold">নোট / বাড়ির কাজ: </span>
                          <span>
                            {topicModalContext.activeTopicItem?.notes || topicModalContext.snapshot.notes}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Complete Ordered Class-by-Class Topics for this Class & Subject */}
                  {topicModalContext.filledTopics.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs font-bold text-stone-700 dark:text-slate-300">
                        <span>
                          {topicModalContext.cls.name} ({topicModalContext.subject?.name}) — সকল নির্ধারিত ক্লাস টপিক ({topicModalContext.filledTopics.length}টি)
                        </span>
                        <span className="text-[11px] font-normal text-stone-500 dark:text-slate-400">
                          যেকোনো ক্লাসে ক্লিক করে বিস্তারিত দেখুন
                        </span>
                      </div>

                      <div className="rounded-xl border border-stone-200 dark:border-slate-800 divide-y divide-stone-100 dark:divide-slate-800 overflow-hidden bg-white/80 dark:bg-[#09111c]/80">
                        {topicModalContext.filledTopics.map(item => {
                          const isFocusedRow =
                            (topicModalContext.activeTopicItem?.classNumber ??
                              topicModalContext.snapshot.classNumber) === item.classNumber;
                          const isTodayDate = item.date === todayDateKey;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setFocusedModalClassNo(item.classNumber)}
                              className={`w-full text-left px-3.5 py-2.5 transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                                isFocusedRow
                                  ? 'bg-[#eef5f2] dark:bg-emerald-950/45'
                                  : 'hover:bg-stone-50 dark:hover:bg-slate-800/50'
                              }`}
                            >
                              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                <span
                                  className={`font-mono text-[11px] font-bold tabular-nums shrink-0 mt-0.5 ${
                                    isFocusedRow
                                      ? 'text-[#145343] dark:text-emerald-300'
                                      : 'text-stone-500 dark:text-slate-400'
                                  }`}
                                >
                                  #{item.classNumber}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-bold text-stone-900 dark:text-white leading-snug break-words">
                                    {item.topic}
                                  </div>
                                  {item.notes && (
                                    <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 break-words">
                                      {item.notes}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums mt-0.5">
                                {item.date && (
                                  <span
                                    className={
                                      isTodayDate
                                        ? 'font-bold text-[#145343] dark:text-emerald-300'
                                        : 'text-stone-500 dark:text-slate-400'
                                    }
                                  >
                                    {item.date}
                                  </span>
                                )}
                                {item.isCompleted ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                ) : (
                                  <Circle className="w-3.5 h-3.5 text-stone-300 dark:text-slate-600" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Syllabus Chapter List (when general syllabus entries exist) */}
                  {topicModalContext.syllabusEntries.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-stone-700 dark:text-slate-300">
                        সাধারণ অধ্যায়ভিত্তিক সিলেবাস ({topicModalContext.syllabusEntries.length}টি অধ্যায়)
                      </div>
                      <div className="rounded-xl border border-stone-200 dark:border-slate-800 divide-y divide-stone-100 dark:divide-slate-800 overflow-hidden bg-white/80 dark:bg-[#09111c]/80">
                        {topicModalContext.syllabusEntries.map(lp => (
                          <div key={lp.id} className="px-3.5 py-2.5 space-y-1 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-stone-900 dark:text-white">
                                {lp.chapterTitle}
                              </span>
                              <span className="text-[11px] font-semibold text-[#145343] dark:text-emerald-400 shrink-0">
                                {lp.monthOrTerm || lp.status}
                              </span>
                            </div>
                            {lp.topics && (
                              <p className="text-stone-600 dark:text-slate-300 leading-relaxed break-words">
                                {lp.topics}
                              </p>
                            )}
                            {lp.activities && (
                              <p className="text-[11px] text-stone-500 dark:text-slate-400 break-words">
                                কার্যক্রম: {lp.activities}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
};

