import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  DayOfWeek,
  PeriodTiming,
  ProxyLogEntry,
  SchoolClass,
  Subject,
  Teacher,
  TimetableEntry,
} from '../types';
import {
  ArrowUpRight,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Coffee,
  Copy,
  Mail,
  Phone,
  Shield,
  UserCheck,
  X,
} from 'lucide-react';
import { BENGALI_DAY_NAMES } from '../services/scheduleTiers';
import { useViewMode } from '../context/ViewModeContext';

interface TeacherQuickRoutineModalProps {
  teacher: Teacher | null;
  classes: SchoolClass[];
  subjects: Subject[];
  workingDays: DayOfWeek[];
  periodTimings: PeriodTiming[];
  entries: TimetableEntry[];
  proxyLogs?: ProxyLogEntry[];
  activeDay?: DayOfWeek;
  activePeriodIndex?: number | null;
  todayDateKey?: string;
  onClose: () => void;
  onOpenFullTeacherView?: (teacherId: string) => void;
}

const MODAL_SPRING_DESKTOP = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 23,
  mass: 0.85,
};

const MODAL_SPRING_MOBILE = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 27,
  mass: 0.9,
};

export const TeacherQuickRoutineModal: React.FC<TeacherQuickRoutineModalProps> = ({
  teacher,
  classes,
  subjects,
  workingDays,
  periodTimings,
  entries,
  proxyLogs = [],
  activeDay,
  activePeriodIndex = null,
  todayDateKey,
  onClose,
  onOpenFullTeacherView,
}) => {
  const { isMobileView, isCompactMobile } = useViewMode();
  const [copiedField, setCopiedField] = useState<'phone' | 'email' | null>(null);
  const [mobileDay, setMobileDay] = useState<DayOfWeek>(() => {
    if (activeDay && workingDays.includes(activeDay)) return activeDay;
    return workingDays[0] || 'Sunday';
  });
  const [mobileViewStyle, setMobileViewStyle] = useState<'day' | 'matrix'>('day');

  useEffect(() => {
    if (activeDay && workingDays.includes(activeDay)) {
      setMobileDay(activeDay);
    } else if (workingDays[0]) {
      setMobileDay(workingDays[0]);
    }
  }, [activeDay, workingDays, teacher?.id]);

  useEffect(() => {
    if (!teacher) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [teacher, onClose]);

  // Lock background scroll cleanly while modal is open
  useEffect(() => {
    if (!teacher) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [teacher]);

  const classMap = useMemo(() => new Map(classes.map(c => [c.id, c])), [classes]);
  const subjectMap = useMemo(() => new Map(subjects.map(s => [s.id, s])), [subjects]);

  const teacherEntries = useMemo(() => {
    if (!teacher) return [];
    return entries.filter(e => e.teacherId === teacher.id);
  }, [entries, teacher]);

  const todayActiveProxies = useMemo(() => {
    if (!teacher || !todayDateKey || !activeDay) return [];
    return proxyLogs.filter(
      p =>
        p.date === todayDateKey &&
        p.day === activeDay &&
        p.status !== 'cancelled' &&
        p.proxyTeacherId === teacher.id
    );
  }, [proxyLogs, teacher, todayDateKey, activeDay]);

  const slotMap = useMemo(() => {
    const map = new Map<string, TimetableEntry[]>();
    for (const entry of teacherEntries) {
      const key = `${entry.day}_${entry.periodIndex}`;
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    }
    return map;
  }, [teacherEntries]);

  const stats = useMemo(() => {
    if (!teacher) {
      return {
        weeklySlots: 0,
        activeDays: 0,
        assignedSubjects: [] as Subject[],
        classTeacherOf: [] as string[],
      };
    }

    const slotSet = new Set<string>();
    const daySet = new Set<DayOfWeek>();
    const subjectIds = new Set<string>(teacher.subjectIds || []);

    for (const entry of teacherEntries) {
      slotSet.add(`${entry.day}_${entry.periodIndex}`);
      daySet.add(entry.day);
      if (entry.subjectId) subjectIds.add(entry.subjectId);
    }

    const assignedSubjects = Array.from(subjectIds)
      .map(id => subjectMap.get(id))
      .filter((s): s is Subject => Boolean(s));

    const classTeacherOf: string[] = [];
    for (const cls of classes) {
      for (const sec of cls.sections) {
        if (sec.classTeacherId === teacher.id) {
          classTeacherOf.push(`${cls.name} (${sec.name})`);
        }
      }
    }

    return {
      weeklySlots: slotSet.size,
      activeDays: daySet.size,
      assignedSubjects,
      classTeacherOf,
    };
  }, [teacher, teacherEntries, subjectMap, classes]);

  const sortedPeriods = useMemo(
    () => [...periodTimings].sort((a, b) => a.periodIndex - b.periodIndex),
    [periodTimings]
  );
  const selectedMobileDay = workingDays.includes(mobileDay) ? mobileDay : workingDays[0] || 'Sunday';

  const handleCopy = (field: 'phone' | 'email', value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedField(field);
    window.setTimeout(() => setCopiedField(null), 2000);
  };

  const roleNotes: string[] = [];
  if (teacher?.isBlockTeacher) roleNotes.push('ব্লক শিক্ষক');
  if (teacher?.isCoordinator) roleNotes.push('কো-অর্ডিনেটর');
  if (teacher?.noProxy) roleNotes.push('প্রক্সি-মুক্ত');

  const hasContactInfo = Boolean(teacher?.phone?.trim() || teacher?.email?.trim());

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait">
        {teacher && (
          <motion.div
            key="teacher-quick-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className={`no-print fixed inset-0 z-50 flex justify-center bg-slate-950/65 backdrop-blur-sm ${
              isCompactMobile ? 'items-end sm:items-center p-0 sm:p-3' : 'items-center p-4 sm:p-6'
            }`}
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-labelledby="teacher-quick-modal-title"
          >
            <motion.div
              key={teacher.id}
              onClick={e => e.stopPropagation()}
              initial={
                isCompactMobile
                  ? { opacity: 0, y: 80, scale: 0.98 }
                  : { opacity: 0, scale: 0.88, y: 28 }
              }
              animate={
                isCompactMobile
                  ? { opacity: 1, y: 0, scale: 1 }
                  : { opacity: 1, scale: 1, y: 0 }
              }
              exit={
                isCompactMobile
                  ? { opacity: 0, y: 72, scale: 0.98 }
                  : { opacity: 0, scale: 0.93, y: 18 }
              }
              transition={isCompactMobile ? MODAL_SPRING_MOBILE : MODAL_SPRING_DESKTOP}
              className={`bg-white dark:bg-[#141a20] border border-stone-200/90 dark:border-slate-800 shadow-[0_28px_70px_-18px_rgba(12,35,29,0.38)] dark:shadow-[0_28px_70px_-18px_rgba(0,0,0,0.75)] w-full flex flex-col overflow-hidden will-change-transform ${
                isCompactMobile
                  ? `${
                      isMobileView ? 'max-w-[430px] mx-auto' : ''
                    } h-[92dvh] max-h-[92dvh] rounded-t-3xl sm:rounded-2xl`
                  : 'max-w-5xl max-h-[90vh] rounded-2xl'
              }`}
            >
              {isCompactMobile && (
                <div className="w-10 h-1 rounded-full bg-stone-300 dark:bg-slate-700 mx-auto mt-2.5 mb-0.5 shrink-0" />
              )}

              {/* Modal Header */}
              <div
                className={`border-b border-stone-200 dark:border-slate-800 bg-[#f7f5f0] dark:bg-slate-900/75 flex items-start justify-between gap-3 shrink-0 ${
                  isCompactMobile ? 'px-4 py-3.5' : 'px-6 py-4.5'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <motion.div
                    initial={{ scale: 0.82, rotate: -6 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={{ type: 'spring', stiffness: 460, damping: 20, delay: 0.05 }}
                    className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#145343] to-[#0b3329] dark:from-emerald-600 dark:to-emerald-800 text-white font-mono font-extrabold text-sm flex items-center justify-center shrink-0 shadow-sm"
                  >
                    {teacher.initials || teacher.name.slice(0, 2).toUpperCase()}
                  </motion.div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2
                        id="teacher-quick-modal-title"
                        className="text-base sm:text-lg font-extrabold text-stone-900 dark:text-white truncate tracking-tight"
                      >
                        {teacher.name}
                      </h2>
                      <span className="text-xs font-mono font-bold text-[#145343] dark:text-emerald-400">
                        {teacher.initials}
                      </span>
                    </div>
                    <div className="text-xs text-stone-600 dark:text-slate-300 flex items-center gap-2 flex-wrap mt-0.5">
                      <span className="font-medium">{teacher.designation || 'Assistant Teacher'}</span>
                      {roleNotes.length > 0 && (
                        <>
                          <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">
                            ·
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                            <Shield className="w-3 h-3 shrink-0" />
                            <span>{roleNotes.join(' · ')}</span>
                          </span>
                        </>
                      )}
                      {stats.classTeacherOf.length > 0 && (
                        <>
                          <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[11px] font-semibold text-[#145343] dark:text-emerald-400">
                            শ্রেণি শিক্ষক: {stats.classTeacherOf.join(', ')}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <motion.button
                  whileTap={{ scale: 0.92 }}
                  type="button"
                  onClick={onClose}
                  aria-label="Close modal"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 dark:text-slate-400 dark:hover:text-white hover:bg-stone-200/70 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </motion.button>
              </div>

              {/* Scrollable Body */}
              <div
                className={`${
                  isCompactMobile ? 'p-4' : 'p-6'
                } overflow-y-auto mobile-scroll-smooth space-y-5 flex-1`}
              >
                {/* Contact Information & Workload Overview */}
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 28, delay: 0.04 }}
                  className={`grid gap-4 ${
                    isCompactMobile ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'
                  }`}
                >
                  {/* Contact Info Panel */}
                  <div
                    className={`${
                      isCompactMobile ? '' : 'lg:col-span-5'
                    } p-4 rounded-xl bg-[#f7f5f0] dark:bg-slate-900/70 border border-stone-200 dark:border-slate-800 space-y-2.5`}
                  >
                    <div className="text-[11px] font-bold tracking-wide text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                      <span>যোগাযোগের তথ্য</span>
                    </div>

                    {hasContactInfo ? (
                      <div className="space-y-2">
                        {teacher.phone?.trim() && (
                          <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#141a20] px-3 py-2 rounded-lg border border-stone-200/80 dark:border-slate-800">
                            <a
                              href={`tel:${teacher.phone.trim()}`}
                              className="flex items-center gap-2 text-xs font-mono font-semibold text-stone-900 dark:text-white hover:text-[#145343] dark:hover:text-emerald-400 truncate"
                            >
                              <Phone className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400 shrink-0" />
                              <span className="truncate tabular-nums">{teacher.phone.trim()}</span>
                            </a>
                            <motion.button
                              whileTap={{ scale: 0.88 }}
                              type="button"
                              onClick={() => handleCopy('phone', teacher.phone!.trim())}
                              title="ফোন নম্বর কপি করুন"
                              aria-label="ফোন নম্বর কপি করুন"
                              className="p-1.5 rounded-md text-stone-400 hover:text-[#145343] dark:hover:text-emerald-400 hover:bg-stone-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                            >
                              {copiedField === 'phone' ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </motion.button>
                          </div>
                        )}

                        {teacher.email?.trim() && (
                          <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#141a20] px-3 py-2 rounded-lg border border-stone-200/80 dark:border-slate-800">
                            <a
                              href={`mailto:${teacher.email.trim()}`}
                              className="flex items-center gap-2 text-xs font-medium text-stone-900 dark:text-white hover:text-[#145343] dark:hover:text-emerald-400 truncate"
                            >
                              <Mail className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400 shrink-0" />
                              <span className="truncate">{teacher.email.trim()}</span>
                            </a>
                            <motion.button
                              whileTap={{ scale: 0.88 }}
                              type="button"
                              onClick={() => handleCopy('email', teacher.email!.trim())}
                              title="ইমেইল কপি করুন"
                              aria-label="ইমেইল কপি করুন"
                              className="p-1.5 rounded-md text-stone-400 hover:text-[#145343] dark:hover:text-emerald-400 hover:bg-stone-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                            >
                              {copiedField === 'email' ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </motion.button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-stone-500 dark:text-slate-400 leading-relaxed">
                        ফোন বা ইমেইল তথ্য প্রোফাইলে যুক্ত করা হয়নি অথবা পাবলিক ভিউতে গোপন রাখা হয়েছে।
                      </p>
                    )}
                  </div>

                  {/* Weekly Workload & Subjects Summary */}
                  <div
                    className={`${
                      isCompactMobile ? '' : 'lg:col-span-7'
                    } p-4 rounded-xl bg-[#f7f5f0] dark:bg-slate-900/70 border border-stone-200 dark:border-slate-800 flex flex-col justify-between gap-3`}
                  >
                    <div className="grid grid-cols-3 divide-x divide-stone-200/80 dark:divide-slate-800">
                      <div className="pr-3">
                        <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                          সাপ্তাহিক ক্লাস
                        </div>
                        <div className="text-xl font-mono font-extrabold text-[#145343] dark:text-emerald-400 tabular-nums mt-0.5">
                          {stats.weeklySlots}
                          <span className="text-[11px] font-normal text-stone-400 ml-1">
                            / {teacher.maxWeeklyPeriods ?? 24}
                          </span>
                        </div>
                      </div>
                      <div className="px-3">
                        <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                          দৈনিক সীমা
                        </div>
                        <div className="text-xl font-mono font-extrabold text-stone-900 dark:text-white tabular-nums mt-0.5">
                          {teacher.maxDailyPeriods ?? 4}
                          <span className="text-[11px] font-normal text-stone-400 ml-1">ক্লাস</span>
                        </div>
                      </div>
                      <div className="pl-3">
                        <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                          কার্যদিবস
                        </div>
                        <div className="text-xl font-mono font-extrabold text-stone-900 dark:text-white tabular-nums mt-0.5">
                          {stats.activeDays}
                          <span className="text-[11px] font-normal text-stone-400 ml-1">
                            / {teacher.maxWorkingDays ?? workingDays.length} দিন
                          </span>
                        </div>
                      </div>
                    </div>

                    {stats.assignedSubjects.length > 0 && (
                      <div className="pt-2.5 border-t border-stone-200/80 dark:border-slate-800 flex items-center gap-x-3 gap-y-1 flex-wrap text-xs">
                        <span className="text-[11px] font-semibold text-stone-500 dark:text-slate-400 flex items-center gap-1 shrink-0">
                          <BookOpen className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                          <span>পাঠ্যবিষয়:</span>
                        </span>
                        {stats.assignedSubjects.map((sub, idx) => (
                          <span
                            key={sub.id}
                            className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-stone-800 dark:text-slate-200"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: sub.color || '#145343' }}
                            />
                            <span>{sub.name}</span>
                            {idx < stats.assignedSubjects.length - 1 && (
                              <span className="text-stone-300 dark:text-slate-700 pl-1" aria-hidden="true">
                                ·
                              </span>
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>

                {/* Weekly Schedule Header + Mobile Day/Matrix Switcher */}
                <motion.div
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 28, delay: 0.08 }}
                  className="space-y-3"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-xs font-bold text-stone-900 dark:text-white">
                      <Calendar className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                      <span>পূর্ণ সাপ্তাহিক রুটিন</span>
                    </div>

                    {isCompactMobile && (
                      <div className="flex items-center p-0.5 rounded-lg bg-[#f7f5f0] dark:bg-slate-900 border border-stone-200 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => setMobileViewStyle('day')}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                            mobileViewStyle === 'day'
                              ? 'bg-[#145343] text-white'
                              : 'text-stone-600 dark:text-slate-300'
                          }`}
                        >
                          দিনভিত্তিক
                        </button>
                        <button
                          type="button"
                          onClick={() => setMobileViewStyle('matrix')}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                            mobileViewStyle === 'matrix'
                              ? 'bg-[#145343] text-white'
                              : 'text-stone-600 dark:text-slate-300'
                          }`}
                        >
                          পূর্ণ ছক
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Compact Mobile Day-by-Day Card View */}
                  {isCompactMobile && mobileViewStyle === 'day' ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1">
                        {workingDays.map(day => {
                          const isToday = day === activeDay;
                          const isSelected = day === selectedMobileDay;
                          const daySlotCount = new Set(
                            teacherEntries.filter(e => e.day === day).map(e => e.periodIndex)
                          ).size;

                          return (
                            <motion.button
                              whileTap={{ scale: 0.96 }}
                              key={day}
                              type="button"
                              onClick={() => setMobileDay(day)}
                              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors ${
                                isSelected
                                  ? 'bg-[#145343] border-[#145343] text-white'
                                  : isToday
                                  ? 'bg-[#eef5f2] dark:bg-emerald-950/50 border-[#bfd5cc] dark:border-emerald-800 text-[#145343] dark:text-emerald-300'
                                  : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-700 dark:text-slate-300'
                              }`}
                            >
                              <span>{BENGALI_DAY_NAMES[day] || day}</span>
                              <span className="font-mono text-[10px] opacity-80 tabular-nums">
                                ({daySlotCount})
                              </span>
                            </motion.button>
                          );
                        })}
                      </div>

                      <div className="space-y-2">
                        {sortedPeriods.map(period => {
                          const isBreak = Boolean(period.isBreak || period.isLocked);
                          const isLiveNow =
                            selectedMobileDay === activeDay && activePeriodIndex === period.periodIndex;
                          const cellEntries =
                            slotMap.get(`${selectedMobileDay}_${period.periodIndex}`) || [];
                          const proxyHere =
                            selectedMobileDay === activeDay
                              ? todayActiveProxies.filter(p => p.periodIndex === period.periodIndex)
                              : [];

                          if (isBreak) {
                            return (
                              <div
                                key={period.periodIndex}
                                className="px-3.5 py-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 flex items-center justify-between text-xs text-amber-800 dark:text-amber-300"
                              >
                                <span className="flex items-center gap-2 font-semibold">
                                  <Coffee className="w-3.5 h-3.5 shrink-0" />
                                  <span>টিফিন বিরতি</span>
                                </span>
                                <span className="font-mono text-[11px] tabular-nums">
                                  {period.startTime} – {period.endTime}
                                </span>
                              </div>
                            );
                          }

                          return (
                            <div
                              key={period.periodIndex}
                              className={`p-3 rounded-xl border transition-colors ${
                                isLiveNow
                                  ? 'bg-[#eef5f2] dark:bg-emerald-950/50 border-[#145343] dark:border-emerald-500'
                                  : cellEntries.length > 0 || proxyHere.length > 0
                                  ? 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800'
                                  : 'bg-stone-50/60 dark:bg-slate-900/40 border-stone-200/70 dark:border-slate-800/70'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-bold text-stone-900 dark:text-white">
                                    {period.label}
                                  </span>
                                  {isLiveNow && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                                      <span>LIVE</span>
                                    </span>
                                  )}
                                </div>
                                <span className="text-[11px] font-mono text-stone-500 dark:text-slate-400 tabular-nums">
                                  {period.startTime} – {period.endTime}
                                </span>
                              </div>

                              {cellEntries.length > 0 ? (
                                <div className="space-y-1">
                                  {cellEntries.map(entry => {
                                    const cls = classMap.get(entry.classId);
                                    const sec = cls?.sections.find(s => s.id === entry.sectionId);
                                    const sub = subjectMap.get(entry.subjectId);
                                    const room = entry.room || sec?.roomNumber;
                                    return (
                                      <div
                                        key={entry.id}
                                        className="flex items-center justify-between gap-2 text-xs"
                                      >
                                        <span className="font-bold text-[#145343] dark:text-emerald-400 truncate">
                                          {cls?.name} · {sec?.name}
                                        </span>
                                        <span className="text-stone-700 dark:text-slate-300 font-medium truncate">
                                          {sub?.name}
                                          {room ? ` (রুম ${room})` : ''}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : proxyHere.length > 0 ? (
                                <div className="space-y-1">
                                  {proxyHere.map(px => (
                                    <div
                                      key={px.id}
                                      className="text-xs font-semibold text-rose-600 dark:text-rose-400"
                                    >
                                      বদলি ক্লাস: {px.className} ({px.sectionName}) · {px.subjectName}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-[11px] text-stone-400 dark:text-slate-500">
                                  ফ্রি পিরিয়ড (কোনো ক্লাস নেই)
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    /* Full Weekly Matrix Table */
                    <div className="rounded-xl border border-stone-200 dark:border-slate-800 overflow-x-auto mobile-scroll-smooth">
                      <table className="w-full min-w-[720px] border-collapse text-left">
                        <thead>
                          <tr className="bg-[#f7f5f0] dark:bg-slate-900 border-b border-stone-200 dark:border-slate-800">
                            <th className="px-3 py-2.5 text-[11px] font-bold text-stone-700 dark:text-slate-200 border-r border-stone-200 dark:border-slate-800 w-28">
                              দিন / পিরিয়ড
                            </th>
                            {sortedPeriods.map(p => {
                              const isBreak = Boolean(p.isBreak || p.isLocked);
                              const isLivePeriod = activePeriodIndex === p.periodIndex;
                              return (
                                <th
                                  key={p.periodIndex}
                                  className={`px-2.5 py-2 text-center border-r last:border-r-0 border-stone-200 dark:border-slate-800 ${
                                    isBreak
                                      ? 'bg-amber-50/70 dark:bg-amber-950/20 w-20'
                                      : isLivePeriod
                                      ? 'bg-[#eef5f2] dark:bg-emerald-950/40'
                                      : ''
                                  }`}
                                >
                                  <div className="text-[11px] font-bold text-stone-900 dark:text-white flex items-center justify-center gap-1">
                                    <span>{isBreak ? 'টিফিন' : p.label}</span>
                                    {isLivePeriod && !isBreak && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                                    )}
                                  </div>
                                  <div className="text-[10px] font-mono text-stone-500 dark:text-slate-400 tabular-nums whitespace-nowrap mt-0.5">
                                    {p.startTime} – {p.endTime}
                                  </div>
                                </th>
                              );
                            })}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200 dark:divide-slate-800">
                          {workingDays.map(day => {
                            const isToday = day === activeDay;
                            return (
                              <tr
                                key={day}
                                className={
                                  isToday
                                    ? 'bg-[#f7fbf9] dark:bg-emerald-950/15'
                                    : 'bg-white dark:bg-[#141a20]'
                                }
                              >
                                <td className="px-3 py-2.5 border-r border-stone-200 dark:border-slate-800 align-middle">
                                  <div className="text-xs font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                                    <span>{BENGALI_DAY_NAMES[day] || day}</span>
                                  </div>
                                  <div className="text-[10px] font-mono text-stone-400 dark:text-slate-500">
                                    {day}
                                  </div>
                                </td>

                                {sortedPeriods.map(period => {
                                  const isBreak = Boolean(period.isBreak || period.isLocked);
                                  if (isBreak) {
                                    return (
                                      <td
                                        key={period.periodIndex}
                                        className="px-2 py-2 border-r last:border-r-0 border-stone-200 dark:border-slate-800 bg-amber-50/40 dark:bg-amber-950/10 text-center align-middle"
                                      >
                                        <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                                          বিরতি
                                        </span>
                                      </td>
                                    );
                                  }

                                  const isLiveCell =
                                    isToday && activePeriodIndex === period.periodIndex;
                                  const cellEntries =
                                    slotMap.get(`${day}_${period.periodIndex}`) || [];
                                  const proxyHere = isToday
                                    ? todayActiveProxies.filter(p => p.periodIndex === period.periodIndex)
                                    : [];

                                  return (
                                    <td
                                      key={period.periodIndex}
                                      className={`px-2.5 py-2 border-r last:border-r-0 border-stone-200 dark:border-slate-800 align-top ${
                                        isLiveCell
                                          ? 'bg-[#eef5f2] dark:bg-emerald-950/40 ring-1 ring-inset ring-[#145343]/40'
                                          : ''
                                      }`}
                                    >
                                      {cellEntries.length > 0 ? (
                                        <div className="space-y-1">
                                          {cellEntries.map(entry => {
                                            const cls = classMap.get(entry.classId);
                                            const sec = cls?.sections.find(
                                              s => s.id === entry.sectionId
                                            );
                                            const sub = subjectMap.get(entry.subjectId);
                                            const room = entry.room || sec?.roomNumber;
                                            return (
                                              <div key={entry.id} className="space-y-0.5">
                                                <div className="text-[11px] font-extrabold text-[#145343] dark:text-emerald-400 leading-tight">
                                                  {cls?.name} · {sec?.name}
                                                </div>
                                                <div className="text-[11px] font-medium text-stone-800 dark:text-slate-200 leading-tight flex items-center gap-1">
                                                  <span
                                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                                    style={{ backgroundColor: sub?.color || '#145343' }}
                                                  />
                                                  <span className="truncate">{sub?.name || 'Subject'}</span>
                                                </div>
                                                {room && (
                                                  <div className="text-[10px] font-mono text-stone-400 dark:text-slate-500">
                                                    রুম {room}
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      ) : proxyHere.length > 0 ? (
                                        <div className="space-y-0.5">
                                          {proxyHere.map(px => (
                                            <div
                                              key={px.id}
                                              className="text-[10px] font-bold text-rose-600 dark:text-rose-400 leading-tight"
                                            >
                                              বদলি: {px.className} ({px.sectionName}) ·{' '}
                                              {px.subjectName}
                                            </div>
                                          ))}
                                        </div>
                                      ) : (
                                        <div className="text-[11px] text-stone-300 dark:text-slate-600 text-center py-1">
                                          —
                                        </div>
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </motion.div>
              </div>

              {/* Modal Footer */}
              <div
                className={`border-t border-stone-200 dark:border-slate-800 bg-[#f7f5f0] dark:bg-slate-900/75 flex items-center justify-between gap-3 shrink-0 ${
                  isCompactMobile ? 'px-4 py-3' : 'px-6 py-3.5'
                }`}
              >
                <div className="text-[11px] text-stone-500 dark:text-slate-400 flex items-center gap-1.5 truncate tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400 shrink-0" />
                  <span className="truncate">
                    মোট {stats.weeklySlots}টি সাপ্তাহিক পিরিয়ড নির্ধারিত
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {onOpenFullTeacherView && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => {
                        const id = teacher.id;
                        onClose();
                        onOpenFullTeacherView(id);
                      }}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-[#bfd5cc] dark:border-emerald-800 bg-white dark:bg-slate-800 text-xs font-semibold text-[#145343] dark:text-emerald-300 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/50 flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <span>পূর্ণ রুটিন পেজ</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </motion.button>
                  )}
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={onClose}
                    className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                  >
                    বন্ধ করুন
                  </motion.button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
};
