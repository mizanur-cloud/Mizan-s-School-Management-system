import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Flame,
  Search,
  ShieldAlert,
  TrendingUp,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { DailyAbsenceRecord, DayOfWeek, ProxyLogEntry, Teacher } from '../types';
import { useViewMode } from '../context/ViewModeContext';

interface TeacherAbsenceHeatmapProps {
  teachers: Teacher[];
  dailyAbsences: Record<string, DailyAbsenceRecord>;
  proxyLogs: ProxyLogEntry[];
  academicYear: string;
  workingDays: DayOfWeek[];
  offDates?: string[];
  readOnly?: boolean;
}

interface DateAbsenceBucket {
  dateKey: string;
  teacherIds: string[];
  proxyPeriodsByTeacher: Record<string, number>;
  sourceDaily: boolean;
  sourceProxy: boolean;
}

interface TeacherAbsenceSummary {
  teacherId: string;
  name: string;
  initials: string;
  designation: string;
  dates: string[];
  totalDays: number;
  proxyPeriodsCovered: number;
  lastDate: string;
  monthCounts: number[];
}

const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const MONTH_NAMES_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const DAY_INDEX_TO_NAME: DayOfWeek[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getDaysInMonth(yearNum: number, monthIdx0: number): number {
  return new Date(yearNum, monthIdx0 + 1, 0).getDate();
}

function getFirstWeekdayOfMonth(yearNum: number, monthIdx0: number): number {
  return new Date(yearNum, monthIdx0, 1).getDay();
}

export const TeacherAbsenceHeatmap: React.FC<TeacherAbsenceHeatmapProps> = ({
  teachers,
  dailyAbsences,
  proxyLogs,
  academicYear,
  workingDays,
  offDates = [],
  readOnly = false,
}) => {
  const { isMobileView } = useViewMode();

  // Extract calendar years represented in academicYear (e.g., "2026-2027" -> ["2026", "2027"])
  // and merge with any years actually present in absence/proxy records.
  const availableYears = useMemo(() => {
    const yearSet = new Set<string>();
    const sessionMatches: string[] = (academicYear || '').match(/\d{4}/g) ?? [];
    sessionMatches.forEach(y => yearSet.add(y));

    Object.keys(dailyAbsences || {}).forEach(dateKey => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
        yearSet.add(dateKey.slice(0, 4));
      }
    });
    (proxyLogs || []).forEach(log => {
      if (log.status !== 'cancelled' && /^\d{4}-\d{2}-\d{2}$/.test(log.date || '')) {
        yearSet.add(log.date.slice(0, 4));
      }
    });

    if (yearSet.size === 0) {
      yearSet.add(String(new Date().getFullYear()));
    }
    return Array.from(yearSet).sort();
  }, [academicYear, dailyAbsences, proxyLogs]);

  const defaultYear = useMemo(() => {
    const sessionMatches: string[] = (academicYear || '').match(/\d{4}/g) ?? [];
    const currentYearStr = String(new Date().getFullYear());
    if (sessionMatches.includes(currentYearStr)) return currentYearStr;
    return sessionMatches[0] || availableYears[0] || currentYearStr;
  }, [academicYear, availableYears]);

  const [selectedYear, setSelectedYear] = useState<string>(defaultYear);
  const activeYear = availableYears.includes(selectedYear) ? selectedYear : defaultYear;
  const activeYearNum = Number(activeYear) || new Date().getFullYear();

  const [isExpanded, setIsExpanded] = useState(true);
  const [teacherSearch, setTeacherSearch] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState<string | null>(null);
  const [inspectedDateKey, setInspectedDateKey] = useState<string | null>(null);

  const teacherMap = useMemo(() => new Map(teachers.map(t => [t.id, t])), [teachers]);
  const offDateSet = useMemo(() => new Set(offDates), [offDates]);
  const workingDaySet = useMemo(() => new Set(workingDays), [workingDays]);

  // Aggregate daily absences + active proxy logs into unified date buckets and per-teacher records
  const {
    dateBuckets,
    teacherSummaries,
    monthlyTotals,
    totalAbsenceDates,
    totalTeacherAbsenceDays,
    peakDay,
    peakMonthIdx,
    peakMonthCount,
    maxDailyCount,
  } = useMemo(() => {
    const tempDateMap = new Map<
      string,
      {
        teacherSet: Set<string>;
        proxyCountByTeacher: Record<string, number>;
        sourceDaily: boolean;
        sourceProxy: boolean;
      }
    >();
    const fallbackNames = new Map<string, string>();

    const ensureDateBucket = (dateKey: string) => {
      let bucket = tempDateMap.get(dateKey);
      if (!bucket) {
        bucket = {
          teacherSet: new Set<string>(),
          proxyCountByTeacher: {},
          sourceDaily: false,
          sourceProxy: false,
        };
        tempDateMap.set(dateKey, bucket);
      }
      return bucket;
    };

    Object.values(dailyAbsences || {}).forEach(rec => {
      if (!rec?.date || !rec.date.startsWith(`${activeYear}-`)) return;
      const ids = Array.isArray(rec.absentTeacherIds) ? rec.absentTeacherIds.filter(Boolean) : [];
      if (ids.length === 0) return;
      const bucket = ensureDateBucket(rec.date);
      bucket.sourceDaily = true;
      ids.forEach(id => bucket.teacherSet.add(id));
    });

    (proxyLogs || []).forEach(log => {
      if (!log || log.status === 'cancelled') return;
      if (!log.date || !log.date.startsWith(`${activeYear}-`)) return;
      if (!log.absentTeacherId) return;
      if (log.absentTeacherName) {
        fallbackNames.set(log.absentTeacherId, log.absentTeacherName);
      }
      const bucket = ensureDateBucket(log.date);
      bucket.sourceProxy = true;
      bucket.teacherSet.add(log.absentTeacherId);
      bucket.proxyCountByTeacher[log.absentTeacherId] =
        (bucket.proxyCountByTeacher[log.absentTeacherId] || 0) + 1;
    });

    const buckets = new Map<string, DateAbsenceBucket>();
    const perTeacherDates = new Map<string, Set<string>>();
    const perTeacherProxyPeriods = new Map<string, number>();
    const mTotals = Array.from({ length: 12 }, () => 0);

    let peakDate: { dateKey: string; count: number } | null = null;
    let totalInstances = 0;
    let maxDaily = 0;

    tempDateMap.forEach((raw, dateKey) => {
      if (raw.teacherSet.size === 0) return;
      const teacherIds = Array.from(raw.teacherSet);
      buckets.set(dateKey, {
        dateKey,
        teacherIds,
        proxyPeriodsByTeacher: raw.proxyCountByTeacher,
        sourceDaily: raw.sourceDaily,
        sourceProxy: raw.sourceProxy,
      });

      const monthIdx = Number(dateKey.slice(5, 7)) - 1;
      if (monthIdx >= 0 && monthIdx < 12) {
        mTotals[monthIdx] += teacherIds.length;
      }

      totalInstances += teacherIds.length;
      if (teacherIds.length > maxDaily) maxDaily = teacherIds.length;
      if (
        !peakDate ||
        teacherIds.length > peakDate.count ||
        (teacherIds.length === peakDate.count && dateKey > peakDate.dateKey)
      ) {
        peakDate = { dateKey, count: teacherIds.length };
      }

      teacherIds.forEach(tId => {
        let dSet = perTeacherDates.get(tId);
        if (!dSet) {
          dSet = new Set<string>();
          perTeacherDates.set(tId, dSet);
        }
        dSet.add(dateKey);
        perTeacherProxyPeriods.set(
          tId,
          (perTeacherProxyPeriods.get(tId) || 0) + (raw.proxyCountByTeacher[tId] || 0)
        );
      });
    });

    const summaries: TeacherAbsenceSummary[] = Array.from(perTeacherDates.entries())
      .map(([teacherId, dateSet]) => {
        const tch = teacherMap.get(teacherId);
        const sortedDates = Array.from(dateSet).sort();
        const monthCounts = Array.from({ length: 12 }, () => 0);
        sortedDates.forEach(d => {
          const mIdx = Number(d.slice(5, 7)) - 1;
          if (mIdx >= 0 && mIdx < 12) monthCounts[mIdx] += 1;
        });

        return {
          teacherId,
          name: tch?.name || fallbackNames.get(teacherId) || teacherId,
          initials: tch?.initials || '?',
          designation: tch?.designation || 'Faculty Member',
          dates: sortedDates,
          totalDays: sortedDates.length,
          proxyPeriodsCovered: perTeacherProxyPeriods.get(teacherId) || 0,
          lastDate: sortedDates[sortedDates.length - 1] || '',
          monthCounts,
        };
      })
      .sort((a, b) => {
        if (b.totalDays !== a.totalDays) return b.totalDays - a.totalDays;
        if (b.proxyPeriodsCovered !== a.proxyPeriodsCovered) {
          return b.proxyPeriodsCovered - a.proxyPeriodsCovered;
        }
        return a.name.localeCompare(b.name);
      });

    let pMonthIdx = 0;
    let pMonthCount = 0;
    mTotals.forEach((cnt, idx) => {
      if (cnt > pMonthCount) {
        pMonthCount = cnt;
        pMonthIdx = idx;
      }
    });

    return {
      dateBuckets: buckets,
      teacherSummaries: summaries,
      monthlyTotals: mTotals,
      totalAbsenceDates: buckets.size,
      totalTeacherAbsenceDays: totalInstances,
      peakDay: peakDate as { dateKey: string; count: number } | null,
      peakMonthIdx: pMonthIdx,
      peakMonthCount: pMonthCount,
      maxDailyCount: maxDaily,
    };
  }, [activeYear, dailyAbsences, proxyLogs, teacherMap]);

  const activeTeacherSummary = useMemo(
    () =>
      selectedTeacherId
        ? teacherSummaries.find(t => t.teacherId === selectedTeacherId) || null
        : null,
    [selectedTeacherId, teacherSummaries]
  );

  const filteredTeachers = useMemo(() => {
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return teacherSummaries;
    return teacherSummaries.filter(
      t =>
        t.name.toLowerCase().includes(q) ||
        t.initials.toLowerCase().includes(q) ||
        t.designation.toLowerCase().includes(q)
    );
  }, [teacherSummaries, teacherSearch]);

  const effectiveInspectedDate = useMemo(() => {
    if (inspectedDateKey && dateBuckets.has(inspectedDateKey)) return inspectedDateKey;
    if (activeTeacherSummary && activeTeacherSummary.lastDate) {
      return activeTeacherSummary.lastDate;
    }
    if (peakDay?.dateKey) return peakDay.dateKey;
    return inspectedDateKey;
  }, [inspectedDateKey, dateBuckets, activeTeacherSummary, peakDay]);

  const inspectedBucket = effectiveInspectedDate
    ? dateBuckets.get(effectiveInspectedDate) || null
    : null;

  const activeMonthlyTotals = useMemo(() => {
    if (activeTeacherSummary) return activeTeacherSummary.monthCounts;
    return monthlyTotals;
  }, [activeTeacherSummary, monthlyTotals]);

  const maxMonthlyVal = Math.max(1, ...activeMonthlyTotals);

  const getCellIntensityClass = (count: number, isTeacherFiltered: boolean, isOff: boolean) => {
    if (isTeacherFiltered) {
      if (count > 0) {
        return 'bg-rose-600 text-white font-bold ring-1 ring-rose-300 dark:ring-rose-400 shadow-2xs';
      }
      return isOff
        ? 'bg-stone-100/60 dark:bg-slate-900/50 text-stone-300 dark:text-slate-600'
        : 'bg-stone-100 dark:bg-slate-800/75 text-stone-500 dark:text-slate-400';
    }

    if (count <= 0) {
      return isOff
        ? 'bg-stone-100/60 dark:bg-slate-900/45 text-stone-300 dark:text-slate-600'
        : 'bg-stone-100 dark:bg-slate-800/75 text-stone-600 dark:text-slate-300';
    }
    if (count === 1) {
      return 'bg-amber-200 dark:bg-amber-900/70 text-amber-950 dark:text-amber-100 font-bold';
    }
    if (count === 2) {
      return 'bg-orange-400 dark:bg-orange-700/85 text-white font-bold';
    }
    return 'bg-rose-600 dark:bg-rose-600 text-white font-bold ring-1 ring-rose-300 dark:ring-rose-400';
  };

  return (
    <section
      id="annual-absence-heatmap"
      className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 overflow-hidden shadow-[0_8px_28px_-18px_rgba(15,23,42,0.12)] dark:shadow-[0_14px_36px_-18px_rgba(0,0,0,0.65)]"
    >
      {/* Header Bar */}
      <div className="px-4 py-3.5 border-b border-stone-200/85 dark:border-slate-800/90 bg-[#f7f5f0]/75 dark:bg-[#08101a]/75 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Flame className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-stone-900 dark:text-white tracking-tight">
              শিক্ষকদের অনুপস্থিতি রেকর্ড ও ক্যালেন্ডার হিট ম্যাপ ({activeYear})
            </h2>
            <span className="text-[11px] font-mono font-bold tabular-nums px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70">
              {teacherSummaries.length} জন শিক্ষক
            </span>
          </div>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            চলতি শিক্ষাবর্ষে শিক্ষকদের সক্রিয় অনুপস্থিতির তালিকা এবং বছরব্যাপী সর্বোচ্চ অনুপস্থিতির সময়কাল (Peak Absence Periods) বিশ্লেষণ
          </p>
        </div>

        <div className="no-print flex items-center gap-2 flex-wrap shrink-0">
          {availableYears.length > 1 && (
            <div className="inline-flex items-center rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
              {availableYears.map(yr => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => {
                    setSelectedYear(yr);
                    setInspectedDateKey(null);
                  }}
                  className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded-md transition-colors ${
                    activeYear === yr
                      ? 'bg-[#145343] dark:bg-emerald-600 text-white'
                      : 'text-stone-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {yr}
                </button>
              ))}
            </div>
          )}

          {/* Color Scale Legend */}
          <div className="hidden md:flex items-center gap-1.5 text-[10px] font-semibold text-stone-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 rounded-lg px-2.5 py-1">
            <span>কম</span>
            <span className="w-3 h-3 rounded-xs bg-stone-100 dark:bg-slate-800 border border-stone-300 dark:border-slate-700" title="0 অনুপস্থিতি" />
            <span className="w-3 h-3 rounded-xs bg-amber-200 dark:bg-amber-900/70" title="1 জন শিক্ষক অনুপস্থিত" />
            <span className="w-3 h-3 rounded-xs bg-orange-400 dark:bg-orange-700/85" title="2 জন শিক্ষক অনুপস্থিত" />
            <span className="w-3 h-3 rounded-xs bg-rose-600" title="3+ জন (Peak)" />
            <span>বেশি (Peak)</span>
          </div>

          <button
            type="button"
            onClick={() => setIsExpanded(prev => !prev)}
            className="px-2.5 py-1.5 text-xs font-semibold text-stone-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 rounded-lg hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
          >
            {isExpanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>সংকুচিত করুন</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>বিস্তারিত দেখুন</span>
              </>
            )}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="p-4 space-y-4">
          {/* KPI Strip */}
          <div className={`grid gap-3 ${isMobileView ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4'}`}>
            <div className="rounded-xl bg-[#f7f5f0] dark:bg-[#08101a] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                <span>অনুপস্থিতির রেকর্ডযুক্ত শিক্ষক</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
                  {teacherSummaries.length} জন
                </span>
                <span className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-slate-400">
                  মোট {teachers.length} জনের মধ্যে
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-[#f7f5f0] dark:bg-[#08101a] border border-stone-200/80 dark:border-slate-800 p-3">
              <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
                <CalendarDays className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>মোট অনুপস্থিত দিন ({activeYear})</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
                  {totalAbsenceDates} দিন
                </span>
                <span className="text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-400 font-semibold">
                  {totalTeacherAbsenceDays} শিক্ষক-দিবস
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-rose-50/75 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-900/60 p-3">
              <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5" />
                <span>সর্বোচ্চ অনুপস্থিতির দিন (Peak Day)</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-rose-800 dark:text-rose-200 truncate">
                  {peakDay ? peakDay.dateKey : '—'}
                </span>
                <span className="text-xs font-mono font-bold tabular-nums text-rose-700 dark:text-rose-300 shrink-0">
                  {peakDay ? `${peakDay.count} জন` : '০ জন'}
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-amber-50/75 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/60 p-3">
              <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                <span>পিক অনুপস্থিতির মাস (Peak Period)</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-base sm:text-lg font-bold text-amber-900 dark:text-amber-200 truncate">
                  {peakMonthCount > 0 ? `${MONTH_NAMES_FULL[peakMonthIdx]} ${activeYear}` : '—'}
                </span>
                <span className="text-xs font-mono font-bold tabular-nums text-amber-800 dark:text-amber-300 shrink-0">
                  {peakMonthCount > 0 ? `${peakMonthCount} দিন` : '০ দিন'}
                </span>
              </div>
            </div>
          </div>

          {/* Empty / Read-only Notice if no records exist */}
          {teacherSummaries.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 dark:border-slate-700 bg-[#faf7ee]/70 dark:bg-slate-900/50 p-6 text-center space-y-2">
              {readOnly ? (
                <>
                  <ShieldAlert className="w-7 h-7 mx-auto text-amber-600 dark:text-amber-400" />
                  <p className="text-xs sm:text-sm font-semibold text-stone-800 dark:text-slate-200">
                    শিক্ষকদের অনুপস্থিতি ও প্রক্সি রেকর্ড অ্যাডমিন-সংরক্ষিত
                  </p>
                  <p className="text-xs text-stone-500 dark:text-slate-400 max-w-md mx-auto">
                    চলতি শিক্ষাবর্ষের অনুপস্থিতির তালিকা এবং হিট ম্যাপ দেখতে অনুগ্রহ করে Admin হিসেবে সাইন-ইন করুন।
                  </p>
                </>
              ) : (
                <>
                  <UserX className="w-7 h-7 mx-auto text-stone-400 dark:text-slate-500" />
                  <p className="text-xs sm:text-sm font-semibold text-stone-700 dark:text-slate-200">
                    {activeYear} শিক্ষাবর্ষে এখনো কোনো শিক্ষকের অনুপস্থিতি রেকর্ড পাওয়া যায়নি
                  </p>
                  <p className="text-xs text-stone-500 dark:text-slate-400 max-w-md mx-auto">
                    Daily Proxy &amp; Absence ট্যাবে অনুপস্থিত শিক্ষক নির্বাচন ও সংরক্ষণ করলে স্বয়ংক্রিয়ভাবে এখানে শিক্ষকদের তালিকা ও ক্যালেন্ডার হিট ম্যাপ তৈরি হবে।
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left Column: Teachers with Active Absence Records (5 cols) */}
              <div className="lg:col-span-5 rounded-xl border border-stone-200/90 dark:border-slate-800 bg-white dark:bg-[#09111c] overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-stone-200 dark:border-slate-800 bg-[#f7f5f0]/75 dark:bg-[#08101a]/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-stone-900 dark:text-white uppercase tracking-wide">
                      সক্রিয় অনুপস্থিতির তালিকাভুক্ত শিক্ষক ({filteredTeachers.length})
                    </h3>
                    {selectedTeacherId && (
                      <button
                        type="button"
                        onClick={() => setSelectedTeacherId(null)}
                        className="no-print text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:underline inline-flex items-center gap-1"
                      >
                        <X className="w-3 h-3" />
                        <span>সব শিক্ষক দেখুন</span>
                      </button>
                    )}
                  </div>

                  <div className="no-print relative">
                    <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={teacherSearch}
                      onChange={e => setTeacherSearch(e.target.value)}
                      placeholder="শিক্ষকের নাম বা ইনিশিয়াল খুঁজুন..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="max-h-[420px] overflow-y-auto divide-y divide-stone-100 dark:divide-slate-800/80">
                  {filteredTeachers.length === 0 ? (
                    <div className="p-5 text-center text-xs text-stone-500 dark:text-slate-400">
                      খোঁজার শর্ত অনুযায়ী কোনো শিক্ষক পাওয়া যায়নি।
                    </div>
                  ) : (
                    filteredTeachers.map((item, idx) => {
                      const isSelected = selectedTeacherId === item.teacherId;
                      const sharePct =
                        maxDailyCount > 0 && totalAbsenceDates > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (item.totalDays /
                                  Math.max(1, teacherSummaries[0]?.totalDays || 1)) *
                                  100
                              )
                            )
                          : 0;

                      return (
                        <button
                          key={item.teacherId}
                          type="button"
                          onClick={() =>
                            setSelectedTeacherId(prev =>
                              prev === item.teacherId ? null : item.teacherId
                            )
                          }
                          className={`w-full text-left px-3.5 py-2.5 transition-colors flex items-start justify-between gap-2.5 ${
                            isSelected
                              ? 'bg-rose-50/90 dark:bg-rose-950/35 ring-1 ring-inset ring-rose-400/50'
                              : 'hover:bg-stone-50 dark:hover:bg-slate-800/45'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-mono font-bold text-stone-400 dark:text-slate-500 w-4 shrink-0">
                                {idx + 1}.
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-[#eef5f2] dark:bg-emerald-950/60 text-[#145343] dark:text-emerald-300 text-[10px] font-mono font-bold shrink-0">
                                {item.initials}
                              </span>
                              <span className="text-xs font-bold text-stone-900 dark:text-white truncate">
                                {item.name}
                              </span>
                            </div>

                            <div className="mt-1 pl-6 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-stone-500 dark:text-slate-400">
                              <span className="truncate max-w-[160px]">{item.designation}</span>
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                সর্বশেষ: {item.lastDate}
                              </span>
                              {item.proxyPeriodsCovered > 0 && (
                                <>
                                  <span>·</span>
                                  <span className="text-[#145343] dark:text-emerald-400 font-semibold font-mono tabular-nums">
                                    {item.proxyPeriodsCovered} প্রক্সি পিরিয়ড
                                  </span>
                                </>
                              )}
                            </div>

                            <div className="mt-1.5 pl-6 w-full max-w-[220px]">
                              <div className="w-full h-1.5 rounded-full bg-stone-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${
                                    isSelected
                                      ? 'bg-rose-600'
                                      : 'bg-amber-500 dark:bg-amber-400'
                                  }`}
                                  style={{ width: `${sharePct}%` }}
                                />
                              </div>
                            </div>
                          </div>

                          <div className="shrink-0 text-right">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-xs font-mono font-bold tabular-nums ${
                                item.totalDays >= 3
                                  ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                  : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {item.totalDays} দিন
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Column: 12-Month Calendar Heat Map & Monthly Peak Strip (7 cols) */}
              <div className="lg:col-span-7 space-y-3">
                {/* Active Filter / Monthly Peak Strip */}
                <div className="rounded-xl border border-stone-200/90 dark:border-slate-800 bg-white dark:bg-[#09111c] p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-stone-800 dark:text-slate-100">
                      {activeTeacherSummary
                        ? `${activeTeacherSummary.name} (${activeTeacherSummary.initials}) — বার্ষিক অনুপস্থিতি হিট ম্যাপ`
                        : `মাসভিত্তিক অনুপস্থিতির ঘনত্ব ও পিক পিরিয়ড (${activeYear})`}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-stone-500 dark:text-slate-400 md:hidden">
                      <span className="w-2.5 h-2.5 rounded-xs bg-amber-200 dark:bg-amber-900/70" />
                      <span>1</span>
                      <span className="w-2.5 h-2.5 rounded-xs bg-orange-400 dark:bg-orange-700/85" />
                      <span>2</span>
                      <span className="w-2.5 h-2.5 rounded-xs bg-rose-600" />
                      <span>3+</span>
                    </div>
                  </div>

                  {/* 12-Month Bar Intensity Strip */}
                  <div className="grid grid-cols-12 gap-1 sm:gap-1.5 items-end pt-1">
                    {activeMonthlyTotals.map((val, mIdx) => {
                      const pct = val > 0 ? Math.max(18, Math.round((val / maxMonthlyVal) * 100)) : 6;
                      const isPeakMonth = val > 0 && val === Math.max(...activeMonthlyTotals);
                      return (
                        <div key={MONTH_NAMES_SHORT[mIdx]} className="flex flex-col items-center gap-1">
                          <span
                            className={`text-[9px] font-mono font-bold tabular-nums ${
                              isPeakMonth
                                ? 'text-rose-600 dark:text-rose-400'
                                : val > 0
                                ? 'text-stone-700 dark:text-slate-300'
                                : 'text-stone-300 dark:text-slate-600'
                            }`}
                          >
                            {val}
                          </span>
                          <div className="w-full h-9 rounded-xs bg-stone-100 dark:bg-slate-800/70 flex items-end overflow-hidden p-0.5">
                            <div
                              className={`w-full rounded-xs transition-all duration-300 ${
                                val === 0
                                  ? 'bg-stone-200/60 dark:bg-slate-700/50'
                                  : isPeakMonth
                                  ? 'bg-rose-600 dark:bg-rose-500'
                                  : 'bg-amber-400 dark:bg-amber-500/80'
                              }`}
                              style={{ height: `${pct}%` }}
                              title={`${MONTH_NAMES_FULL[mIdx]} ${activeYear}: ${val} অনুপস্থিতি`}
                            />
                          </div>
                          <span className="text-[9px] font-semibold text-stone-500 dark:text-slate-400">
                            {MONTH_NAMES_SHORT[mIdx]}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 12-Month Mini Calendar Grid */}
                <div
                  className={`grid gap-2.5 ${
                    isMobileView ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4'
                  }`}
                >
                  {MONTH_NAMES_SHORT.map((mName, mIdx) => {
                    const daysInMonth = getDaysInMonth(activeYearNum, mIdx);
                    const firstWeekday = getFirstWeekdayOfMonth(activeYearNum, mIdx);
                    const monthCount = activeMonthlyTotals[mIdx] || 0;

                    return (
                      <div
                        key={mName}
                        className="rounded-xl border border-stone-200/85 dark:border-slate-800 bg-white dark:bg-[#09111c] p-2.5"
                      >
                        <div className="flex items-center justify-between gap-1 mb-1.5">
                          <span className="text-[11px] font-bold text-stone-800 dark:text-slate-100">
                            {mName} {activeYear.slice(2)}
                          </span>
                          {monthCount > 0 && (
                            <span
                              className={`text-[10px] font-mono font-bold tabular-nums px-1.5 py-0.2 rounded ${
                                monthCount === Math.max(...activeMonthlyTotals)
                                  ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                  : 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {monthCount}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-7 gap-0.5 mb-0.5">
                          {WEEKDAY_LETTERS.map((wl, wIdx) => (
                            <div
                              key={`${mName}-w-${wIdx}`}
                              className="text-[8px] font-bold text-center text-stone-400 dark:text-slate-500"
                            >
                              {wl}
                            </div>
                          ))}
                        </div>

                        <div className="grid grid-cols-7 gap-0.5">
                          {Array.from({ length: firstWeekday }).map((_, blankIdx) => (
                            <div key={`${mName}-b-${blankIdx}`} className="h-5" />
                          ))}
                          {Array.from({ length: daysInMonth }).map((_, dIdx) => {
                            const dayNum = dIdx + 1;
                            const dateKey = `${activeYear}-${pad2(mIdx + 1)}-${pad2(dayNum)}`;
                            const bucket = dateBuckets.get(dateKey);
                            const count = activeTeacherSummary
                              ? bucket?.teacherIds.includes(activeTeacherSummary.teacherId)
                                ? 1
                                : 0
                              : bucket?.teacherIds.length || 0;
                            const weekdayIdx = new Date(activeYearNum, mIdx, dayNum).getDay();
                            const dayName = DAY_INDEX_TO_NAME[weekdayIdx];
                            const isOff = offDateSet.has(dateKey) || !workingDaySet.has(dayName);
                            const isInspected = effectiveInspectedDate === dateKey;

                            const absentNamesList = bucket
                              ? bucket.teacherIds.map(id => teacherMap.get(id)?.name || id).join(', ')
                              : '';

                            return (
                              <button
                                key={dateKey}
                                type="button"
                                onClick={() => setInspectedDateKey(dateKey)}
                                title={
                                  bucket && bucket.teacherIds.length > 0
                                    ? `${dateKey} (${dayName}): ${bucket.teacherIds.length} জন অনুপস্থিত — ${absentNamesList}`
                                    : `${dateKey} (${dayName}): কোনো অনুপস্থিতি নেই`
                                }
                                className={`h-5 rounded-[4px] text-[9px] font-mono tabular-nums flex items-center justify-center transition-transform ${getCellIntensityClass(
                                  count,
                                  Boolean(activeTeacherSummary),
                                  isOff
                                )} ${
                                  isInspected
                                    ? 'ring-2 ring-stone-900 dark:ring-white scale-105 z-10'
                                    : 'hover:brightness-95'
                                }`}
                              >
                                {dayNum}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Selected Date Absence Detail Bar */}
                {effectiveInspectedDate && (
                  <div className="rounded-xl border border-stone-200/90 dark:border-slate-800 bg-[#f7f5f0]/80 dark:bg-[#08101a]/85 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold text-stone-900 dark:text-white font-mono">
                        তারিখ বিশ্লেষণ: {effectiveInspectedDate}
                      </div>
                      {inspectedBucket ? (
                        <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300 font-mono tabular-nums">
                          {inspectedBucket.teacherIds.length} জন শিক্ষক অনুপস্থিত
                        </span>
                      ) : (
                        <span className="text-[11px] text-stone-500 dark:text-slate-400">
                          কোনো অনুপস্থিতি রেকর্ড নেই
                        </span>
                      )}
                    </div>

                    {inspectedBucket && inspectedBucket.teacherIds.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {inspectedBucket.teacherIds.map(tId => {
                          const t = teacherMap.get(tId);
                          const proxyPeriods = inspectedBucket.proxyPeriodsByTeacher[tId] || 0;
                          return (
                            <span
                              key={tId}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 text-[11px] text-stone-800 dark:text-slate-100 shadow-2xs"
                            >
                              <span className="font-mono font-bold text-[#145343] dark:text-emerald-400">
                                {t?.initials || '?'}
                              </span>
                              <span className="font-semibold">{t?.name || tId}</span>
                              {proxyPeriods > 0 && (
                                <span className="text-[10px] font-mono text-rose-600 dark:text-rose-400 font-bold">
                                  ({proxyPeriods} প্রক্সি)
                                </span>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
