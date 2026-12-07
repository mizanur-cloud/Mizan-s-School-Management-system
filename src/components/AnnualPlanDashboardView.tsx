import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  AcademicCalendarDayOverride,
  AnnualSubjectPlan,
  AnnualTopicItem,
  DailyAbsenceRecord,
  DayOfWeek,
  LessonPlanEntry,
  LessonPlanFileMeta,
  LessonPlanStatus,
  ProxyLogEntry,
  SchoolClass,
  SchoolSettings,
  Subject,
  Teacher,
  TimetableEntry,
} from '../types';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CalendarDays,
  CalendarOff,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  FileType2,
  FolderOpen,
  Layers,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useViewMode } from '../context/ViewModeContext';
import { isPlayOrNursery } from '../services/parallelSubjects';
import { BENGALI_DAY_NAMES } from '../services/scheduleTiers';
import {
  arrayBufferToBase64,
  assignDatesToTopicsSkippingOffDays,
  buildAnnualPlanId,
  collectValidSchoolDates,
  computeAnnualProgress,
  computeYearlyClassCountForClassSubject,
  DEFAULT_ACADEMIC_WEEKS,
  formatFileSize,
  generateScheduleTopicSlots,
  getCalendarActiveClassStats,
  getDefaultAcademicStartDate,
  getFirstClassStartDateForSubject,
  getLessonPlanFileKind,
  getRoutineDaysSummaryForSubject,
  isActiveAcademicClassDate,
  MAX_ANNUAL_CLASSES,
  MAX_TOPICS_PER_PLAN,
  shiftConflictingTopicDates,
  suggestAnnualClassTotal,
  validateLessonPlanCandidate,
} from '../services/annualPlanUtils';
import {
  mergeParsedTopicsIntoPlan,
  parseAnnualPlanFile,
  ParsedAnnualTopicSlot,
} from '../services/annualPlanParser';
import { getFreshIdToken } from '../services/rbacService';
import { AnnualLessonPlanModule } from './AnnualLessonPlanModule';
import { TeacherAbsenceHeatmap } from './TeacherAbsenceHeatmap';

interface AnnualPlanDashboardViewProps {
  classes: SchoolClass[];
  subjects: Subject[];
  teachers: Teacher[];
  entries: TimetableEntry[];
  settings: SchoolSettings;
  selectedClassId: string;
  setSelectedClassId: (id: string) => void;
  annualPlans: AnnualSubjectPlan[];
  actorUid?: string;
  actorName: string;
  readOnly?: boolean;
  onSaveAnnualPlan: (plan: AnnualSubjectPlan, summary: string) => Promise<void>;
  onUploadLessonPlanFile: (params: {
    plan: AnnualSubjectPlan;
    fileMeta: LessonPlanFileMeta;
    dataBase64: string;
    summary: string;
  }) => Promise<void>;
  onDownloadLessonPlanFile: (fileMeta: LessonPlanFileMeta) => Promise<void>;
  onDeleteLessonPlanFile: (
    plan: AnnualSubjectPlan,
    fileMeta: LessonPlanFileMeta,
    summary: string
  ) => Promise<void>;
  lessonPlans: LessonPlanEntry[];
  onSaveLessonPlan: (plan: LessonPlanEntry, isNew: boolean, summary: string) => Promise<void>;
  onQuickToggleLessonPlanStatus: (plan: LessonPlanEntry, nextStatus: LessonPlanStatus) => Promise<void>;
  onDeleteLessonPlan: (plan: LessonPlanEntry) => Promise<void>;
  onBulkImportLessonPlans: (plans: LessonPlanEntry[]) => Promise<void>;
  offDates?: string[];
  calendarOverrides?: Record<string, AcademicCalendarDayOverride>;
  onOpenAcademicCalendar?: () => void;
  dailyAbsences?: Record<string, DailyAbsenceRecord>;
  proxyLogs?: ProxyLogEntry[];
}

interface PendingUploadImportState {
  subjectId: string;
  subjectName: string;
  classId: string;
  className: string;
  file: File;
  fileKind: 'word' | 'pdf' | 'excel';
  parseSource: 'excel' | 'csv' | 'word' | 'pdf' | 'ai';
  items: ParsedAnnualTopicSlot[];
  warnings: string[];
  mergeMode: 'merge' | 'replace';
  attachArchiveFile: boolean;
  canAttachArchive: boolean;
  archiveValidationError?: string;
  autoAssignDates: boolean;
  resetAllDatesFromStart: boolean;
  importStartDate: string;
}

const ACCEPTED_PLAN_FILES =
  '.doc,.docx,.pdf,.xls,.xlsx,.csv,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv';

export const AnnualPlanDashboardView: React.FC<AnnualPlanDashboardViewProps> = ({
  classes,
  subjects,
  teachers,
  entries,
  settings,
  selectedClassId,
  setSelectedClassId,
  annualPlans,
  actorUid = '',
  actorName,
  readOnly = false,
  onSaveAnnualPlan,
  onUploadLessonPlanFile,
  onDownloadLessonPlanFile,
  onDeleteLessonPlanFile,
  lessonPlans,
  onSaveLessonPlan,
  onQuickToggleLessonPlanStatus,
  onDeleteLessonPlan,
  onBulkImportLessonPlans,
  offDates = [],
  calendarOverrides = {},
  onOpenAcademicCalendar,
  dailyAbsences = {},
  proxyLogs = [],
}) => {
  const { isMobileView } = useViewMode();
  const [viewMode, setViewMode] = useState<'tracker' | 'syllabus'>('tracker');
  const activeClass = classes.find(c => c.id === selectedClassId) || classes[0];
  const academicYear = settings.academicYear || String(new Date().getFullYear());
  const offDateSet = useMemo(() => new Set(offDates), [offDates]);
  const calendarStats = useMemo(
    () =>
      getCalendarActiveClassStats({
        academicYear,
        offDates,
        calendarOverrides,
        workingDays: settings.workingDays as DayOfWeek[],
      }),
    [academicYear, offDates, calendarOverrides, settings.workingDays]
  );

  const [academicWeeks, setAcademicWeeks] = useState<number>(DEFAULT_ACADEMIC_WEEKS);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [mobileDetailOpen, setMobileDetailOpen] = useState<boolean>(false);
  const [subjectSearch, setSubjectSearch] = useState('');
  const [extraTrackSubjectId, setExtraTrackSubjectId] = useState<string>('');

  // Slot / topic filtering inside selected subject
  const [slotDisplayMode, setSlotDisplayMode] = useState<'slots' | 'filled'>('slots');
  const [topicFilter, setTopicFilter] = useState<'all' | 'pending' | 'completed'>('all');
  const [topicSearch, setTopicSearch] = useState('');
  const [visibleSlotLimit, setVisibleSlotLimit] = useState<number>(60);

  // Editable annual total/completed inputs for active subject
  const [totalDraft, setTotalDraft] = useState<string>('');
  const [completedDraft, setCompletedDraft] = useState<string>('');
  const [isSavingPlan, setIsSavingPlan] = useState(false);

  // Add new topic state
  const [newTopicClassNo, setNewTopicClassNo] = useState<string>('');
  const [newTopicDate, setNewTopicDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [newTopicText, setNewTopicText] = useState('');
  const [newTopicNotes, setNewTopicNotes] = useState('');

  // Inline edit slot/topic state (keyed by classNumber)
  const [editingClassNo, setEditingClassNo] = useState<number | null>(null);
  const [editTopicDate, setEditTopicDate] = useState('');
  const [editTopicText, setEditTopicText] = useState('');
  const [editTopicNotes, setEditTopicNotes] = useState('');

  // Auto-generate dated topic rows from weekly timetable (skipping Academic Calendar Off-Days)
  const [showSlotGenerator, setShowSlotGenerator] = useState(false);
  const [genStartDate, setGenStartDate] = useState<string>(() =>
    getDefaultAcademicStartDate(academicYear, offDates, calendarOverrides)
  );
  const [genCount, setGenCount] = useState<number>(10);

  // Lesson plan upload / parse / download states
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetSubjectRef = useRef<string>('');
  const [parsingSubjectId, setParsingSubjectId] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingUploadImportState | null>(null);
  const [isApplyingImport, setIsApplyingImport] = useState(false);
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
  const [confirmDeleteFileId, setConfirmDeleteFileId] = useState<string | null>(null);
  const [topicPreviewModal, setTopicPreviewModal] = useState<{
    classNumber: number;
    item: AnnualTopicItem;
  } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);

  const subjectMap = useMemo(() => new Map(subjects.map(s => [s.id, s])), [subjects]);
  const teacherMap = useMemo(() => new Map(teachers.map(t => [t.id, t])), [teachers]);

  // Map plans by (classId + subjectId) for active academic year
  const planByClassSubject = useMemo(() => {
    const map = new Map<string, AnnualSubjectPlan>();
    annualPlans.forEach(p => {
      if (p.academicYear === academicYear) {
        map.set(`${p.classId}__${p.subjectId}`, p);
      }
    });
    return map;
  }, [annualPlans, academicYear]);

  // All subjects for the active class — sourced directly from the Class Routine & class setup
  const { classSubjectIds, routineSubjectSet, teachersBySubjectId } = useMemo(() => {
    const ids: string[] = [];
    const fromRoutine = new Set<string>();
    const teacherLookup = new Map<string, Teacher[]>();
    const teacherSeen = new Map<string, Set<string>>();

    if (!activeClass) {
      return {
        classSubjectIds: ids,
        routineSubjectSet: fromRoutine,
        teachersBySubjectId: teacherLookup,
      };
    }

    const pushUnique = (id: string, isRoutineSource: boolean) => {
      if (id && subjectMap.has(id)) {
        if (isRoutineSource) fromRoutine.add(id);
        if (!ids.includes(id)) ids.push(id);
      }
    };

    const addSubjectTeacher = (subId: string, teacherId: string) => {
      const teacher = teacherMap.get(teacherId);
      if (!teacher) return;
      if (!teacherSeen.has(subId)) teacherSeen.set(subId, new Set());
      if (!teacherLookup.has(subId)) teacherLookup.set(subId, []);
      if (!teacherSeen.get(subId)!.has(teacherId)) {
        teacherSeen.get(subId)!.add(teacherId);
        teacherLookup.get(subId)!.push(teacher);
      }
    };

    if (isPlayOrNursery(activeClass)) {
      pushUnique('sub-block-play-nur', true);
      activeClass.blockTeacherIds?.forEach(tId => addSubjectTeacher('sub-block-play-nur', tId));
    }

    // 1. Primary source: Actual class routine timetable entries for this class
    entries.forEach(e => {
      if (e.classId === activeClass.id) {
        pushUnique(e.subjectId, true);
        if (e.teacherId) addSubjectTeacher(e.subjectId, e.teacherId);
      }
    });

    // 2. Class-level routine subject requirements & section-level routine configs
    activeClass.subjectRequirements.forEach(req => {
      pushUnique(req.subjectId, true);
      if (req.assignedTeacherId) addSubjectTeacher(req.subjectId, req.assignedTeacherId);
    });
    activeClass.sections.forEach(sec => {
      sec.selectedSubjectIds?.forEach(id => pushUnique(id, true));
      if (sec.subjectConfigs) {
        Object.entries(sec.subjectConfigs).forEach(([subId, cfg]) => {
          pushUnique(subId, true);
          if (cfg?.assignedTeacherId) addSubjectTeacher(subId, cfg.assignedTeacherId);
        });
      }
    });

    // 3. Previously saved annual plans for this class (only if they already have saved topics/files)
    annualPlans.forEach(p => {
      if (
        p.classId === activeClass.id &&
        p.academicYear === academicYear &&
        ((p.topics && p.topics.length > 0) || (p.fileRefs && p.fileRefs.length > 0))
      ) {
        pushUnique(p.subjectId, false);
      }
    });

    return {
      classSubjectIds: ids,
      routineSubjectSet: fromRoutine,
      teachersBySubjectId: teacherLookup,
    };
  }, [activeClass, entries, annualPlans, academicYear, subjectMap, teacherMap]);

  useEffect(() => {
    if (classSubjectIds.length === 0) {
      setSelectedSubjectId('');
      return;
    }
    if (!selectedSubjectId || !classSubjectIds.includes(selectedSubjectId)) {
      setSelectedSubjectId(classSubjectIds[0]);
      setMobileDetailOpen(false);
    }
  }, [classSubjectIds, selectedSubjectId]);

  useEffect(() => {
    setMobileDetailOpen(false);
    setSubjectSearch('');
    setLocalError(null);
    setLocalSuccess(null);
  }, [activeClass?.id]);

  const unaddedSubjects = useMemo(
    () => subjects.filter(s => !classSubjectIds.includes(s.id)),
    [subjects, classSubjectIds]
  );

  // Build subject summary rows for selected class using Academic Calendar (blue) + Class Routine
  const subjectRows = useMemo(() => {
    if (!activeClass) return [];
    return classSubjectIds.map(subId => {
      const subject = subjectMap.get(subId)!;
      const plan = planByClassSubject.get(`${activeClass.id}__${subId}`);
      const yearlyCount = computeYearlyClassCountForClassSubject({
        cls: activeClass,
        subjectId: subId,
        entries,
        workingDays: settings.workingDays as DayOfWeek[],
        academicYear,
        offDates,
        calendarOverrides,
        academicWeeks,
        calendarStats,
      });
      const weeklyPeriods = yearlyCount.weeklyPeriods;
      const suggestedTotal = Math.max(1, yearlyCount.yearlyTotal);
      const progress = computeAnnualProgress(plan, suggestedTotal);
      const assignedTeachers = teachersBySubjectId.get(subId) || [];
      const filledTopicsCount = (plan?.topics || []).filter(t => t.topic.trim().length > 0).length;
      return {
        subjectId: subId,
        subject,
        plan,
        weeklyPeriods,
        suggestedTotal,
        yearlyCountSource: yearlyCount.source,
        progress,
        filledTopicsCount,
        assignedTeachers,
        isFromRoutine: routineSubjectSet.has(subId),
        fileCount: plan?.fileRefs?.length || 0,
      };
    });
  }, [
    activeClass,
    classSubjectIds,
    subjectMap,
    planByClassSubject,
    entries,
    settings.workingDays,
    academicYear,
    offDates,
    calendarOverrides,
    academicWeeks,
    calendarStats,
    teachersBySubjectId,
    routineSubjectSet,
  ]);

  const filteredSubjectRows = useMemo(() => {
    const q = subjectSearch.trim().toLowerCase();
    if (!q) return subjectRows;
    return subjectRows.filter(
      row =>
        row.subject.name.toLowerCase().includes(q) ||
        (row.subject.code || '').toLowerCase().includes(q) ||
        row.assignedTeachers.some(
          t => t.name.toLowerCase().includes(q) || t.initials.toLowerCase().includes(q)
        )
    );
  }, [subjectRows, subjectSearch]);

  // Aggregate KPI totals for the selected class
  const classKpis = useMemo(() => {
    let totalPlanned = 0;
    let totalCompleted = 0;
    let totalFiles = 0;
    let totalFilledTopics = 0;
    subjectRows.forEach(row => {
      totalPlanned += row.progress.total;
      totalCompleted += row.progress.completed;
      totalFiles += row.fileCount;
      totalFilledTopics += row.filledTopicsCount;
    });
    const totalRemaining = Math.max(0, totalPlanned - totalCompleted);
    const overallPercent =
      totalPlanned > 0 ? Math.min(100, Math.round((totalCompleted / totalPlanned) * 100)) : 0;

    return {
      subjectCount: subjectRows.length,
      totalPlanned,
      totalCompleted,
      totalRemaining,
      overallPercent,
      totalFiles,
      totalFilledTopics,
    };
  }, [subjectRows]);

  const activeRow =
    subjectRows.find(r => r.subjectId === selectedSubjectId) || subjectRows[0] || null;

  const activeOffDayConflictCount = useMemo(() => {
    if (!activeRow?.plan?.topics) return 0;
    return activeRow.plan.topics.filter(
      t =>
        t.date &&
        !isActiveAcademicClassDate({
          dateKey: t.date,
          offDateSet,
          calendarOverrides,
          workingDays: settings.workingDays as DayOfWeek[],
        })
    ).length;
  }, [activeRow, offDateSet, calendarOverrides, settings.workingDays]);

  const activeRoutineSummary = useMemo(() => {
    if (!activeClass || !activeRow) {
      return {
        activeDays: (settings.workingDays as DayOfWeek[]) || [],
        hasExplicitRoutineEntries: false,
      };
    }
    return getRoutineDaysSummaryForSubject({
      workingDays: settings.workingDays as DayOfWeek[],
      entries,
      classId: activeClass.id,
      subjectId: activeRow.subjectId,
      cls: activeClass,
    });
  }, [activeClass, activeRow, settings.workingDays, entries]);

  const activeRoutineDaysLabel = useMemo(() => {
    return activeRoutineSummary.activeDays
      .map(d => (BENGALI_DAY_NAMES[d] || d).replace('বার', ''))
      .join(', ');
  }, [activeRoutineSummary.activeDays]);

  const activeJanFirstClassDate = useMemo(() => {
    if (!activeClass || !activeRow) {
      return getDefaultAcademicStartDate(academicYear, offDates, calendarOverrides);
    }
    return getFirstClassStartDateForSubject({
      academicYear,
      workingDays: settings.workingDays as DayOfWeek[],
      entries,
      classId: activeClass.id,
      subjectId: activeRow.subjectId,
      offDates,
      calendarOverrides,
      cls: activeClass,
    });
  }, [activeClass, activeRow, academicYear, settings.workingDays, entries, offDates, calendarOverrides]);

  const activePreJanOrMissingDateCount = useMemo(() => {
    const topics = activeRow?.plan?.topics || [];
    if (topics.length === 0) return 0;
    return topics.filter(
      t =>
        !t.date ||
        t.date < activeJanFirstClassDate ||
        !isActiveAcademicClassDate({
          dateKey: t.date,
          offDateSet,
          calendarOverrides,
          workingDays: settings.workingDays as DayOfWeek[],
        })
    ).length;
  }, [activeRow, activeJanFirstClassDate, offDateSet, calendarOverrides, settings.workingDays]);

  // Materialize an AnnualSubjectPlan object (from saved cloud doc or fresh draft)
  const buildWorkingPlan = (row: NonNullable<typeof activeRow>): AnnualSubjectPlan => {
    if (row.plan) {
      return {
        ...row.plan,
        topics: [...(row.plan.topics || [])],
        fileRefs: [...(row.plan.fileRefs || [])],
      };
    }
    return {
      id: buildAnnualPlanId(academicYear, activeClass.id, row.subjectId),
      academicYear,
      classId: activeClass.id,
      subjectId: row.subjectId,
      totalClassesPlanned: row.suggestedTotal,
      completedClasses: 0,
      topics: [],
      fileRefs: [],
      updatedAt: new Date().toISOString(),
      updatedByUid: actorUid || 'admin',
      updatedByName: actorName || 'Admin',
    };
  };

  useEffect(() => {
    if (!activeRow) {
      setTotalDraft('');
      setCompletedDraft('');
      setNewTopicClassNo('');
      return;
    }
    setTotalDraft(String(activeRow.progress.total));
    setCompletedDraft(String(activeRow.progress.completed));
    const existingTopics = activeRow.plan?.topics || [];
    const nextSuggestedNo =
      existingTopics.reduce((max, t) => Math.max(max, Number(t.classNumber) || 0), 0) + 1;
    setNewTopicClassNo(String(Math.min(MAX_ANNUAL_CLASSES, nextSuggestedNo)));
    setEditingClassNo(null);
    setConfirmDeleteFileId(null);
    setVisibleSlotLimit(60);
    setGenStartDate(activeJanFirstClassDate);
  }, [activeRow?.subjectId, activeRow?.progress.total, activeRow?.progress.completed, activeClass?.id, activeJanFirstClassDate]);

  // Build numbered class rows (`1..N`) merged with saved topics
  const classSlotRows = useMemo(() => {
    if (!activeRow) return [];
    const savedTopics = activeRow.plan?.topics || [];
    const byClassNo = new Map<number, AnnualTopicItem>();
    let highestSavedNo = 0;
    savedTopics.forEach(t => {
      const n = Math.max(1, Math.round(Number(t.classNumber) || 0));
      if (n >= 1) {
        byClassNo.set(n, t);
        if (n > highestSavedNo) highestSavedNo = n;
      }
    });

    const q = topicSearch.trim().toLowerCase();
    const maxSlot = Math.min(
      MAX_ANNUAL_CLASSES,
      Math.max(activeRow.progress.total, highestSavedNo)
    );

    interface DisplayClassSlot {
      classNumber: number;
      item: AnnualTopicItem | null;
    }

    const slots: DisplayClassSlot[] = [];
    if (slotDisplayMode === 'filled') {
      const sorted = [...savedTopics].sort((a, b) => a.classNumber - b.classNumber);
      for (const item of sorted) {
        slots.push({ classNumber: item.classNumber, item });
      }
    } else {
      const limit = Math.min(maxSlot, visibleSlotLimit);
      for (let num = 1; num <= limit; num++) {
        slots.push({ classNumber: num, item: byClassNo.get(num) || null });
      }
      // Also always append any saved topics beyond visibleSlotLimit so uploaded high class numbers are immediately visible
      savedTopics
        .filter(t => t.classNumber > limit)
        .sort((a, b) => a.classNumber - b.classNumber)
        .forEach(item => {
          slots.push({ classNumber: item.classNumber, item });
        });
    }

    return slots.filter(({ classNumber, item }) => {
      if (topicFilter === 'completed' && !item?.isCompleted) return false;
      if (topicFilter === 'pending' && item?.isCompleted) return false;
      if (!q) return true;
      return (
        String(classNumber).includes(q) ||
        `#${classNumber}`.includes(q) ||
        (item?.topic || '').toLowerCase().includes(q) ||
        (item?.date || '').toLowerCase().includes(q) ||
        (item?.notes || '').toLowerCase().includes(q)
      );
    });
  }, [activeRow, slotDisplayMode, visibleSlotLimit, topicFilter, topicSearch]);

  const persistPlanUpdate = async (
    nextPlan: AnnualSubjectPlan,
    summary: string,
    successNotice?: string
  ) => {
    if (readOnly) return;
    setLocalError(null);
    setIsSavingPlan(true);
    try {
      await onSaveAnnualPlan(nextPlan, summary);
      if (successNotice) setLocalSuccess(successNotice);
    } catch (err: any) {
      setLocalError(err?.message || 'পরিবর্তন সংরক্ষণ করতে সমস্যা হয়েছে।');
    } finally {
      setIsSavingPlan(false);
    }
  };

  const handleSaveCounts = async () => {
    if (!activeRow || readOnly) return;
    const parsedTotal = Math.max(
      1,
      Math.min(MAX_ANNUAL_CLASSES, Math.round(Number(totalDraft) || activeRow.suggestedTotal))
    );
    const parsedCompleted = Math.max(
      0,
      Math.min(parsedTotal, Math.round(Number(completedDraft) || 0))
    );
    const working = buildWorkingPlan(activeRow);
    working.totalClassesPlanned = parsedTotal;
    working.completedClasses = parsedCompleted;
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): মোট ক্লাস ${parsedTotal}, সম্পন্ন ${parsedCompleted}`,
      `${activeRow.subject.name}: মোট ক্লাস সংখ্যা (${parsedTotal}) সংরক্ষিত হয়েছে।`
    );
  };

  const handleQuickAdjustCompleted = async (
    row: NonNullable<typeof activeRow>,
    delta: number
  ) => {
    if (readOnly) return;
    const working = buildWorkingPlan(row);
    const total = Math.max(1, Math.min(MAX_ANNUAL_CLASSES, working.totalClassesPlanned));
    const nextCompleted = Math.max(0, Math.min(total, (working.completedClasses || 0) + delta));
    if (nextCompleted === working.completedClasses && row.plan) return;
    working.totalClassesPlanned = total;
    working.completedClasses = nextCompleted;
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${row.subject.name}): সম্পন্ন ক্লাস ${nextCompleted}/${total}`
    );
  };

  const handleAddTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRow || readOnly) return;
    const cleanTopic = newTopicText.trim();
    if (!cleanTopic) {
      setLocalError('সেই দিনের ক্লাসের টপিক লিখুন।');
      return;
    }
    const working = buildWorkingPlan(activeRow);
    const fallbackNo =
      working.topics.reduce((max, t) => Math.max(max, Number(t.classNumber) || 0), 0) + 1;
    const targetClassNo = Math.max(
      1,
      Math.min(MAX_ANNUAL_CLASSES, Math.round(Number(newTopicClassNo) || fallbackNo))
    );

    const existingIdx = working.topics.findIndex(t => t.classNumber === targetClassNo);
    if (existingIdx === -1 && working.topics.length >= MAX_TOPICS_PER_PLAN) {
      setLocalError(`প্রতিটি বিষয়ে সর্বোচ্চ ${MAX_TOPICS_PER_PLAN}টি টপিক এন্ট্রি রাখা যায়।`);
      return;
    }

    const updatedItem: AnnualTopicItem = {
      id:
        existingIdx >= 0
          ? working.topics[existingIdx].id
          : `top-${Date.now().toString(36)}-${targetClassNo}-${Math.random().toString(36).slice(2, 6)}`,
      classNumber: targetClassNo,
      ...(newTopicDate ? { date: newTopicDate } : {}),
      topic: cleanTopic.slice(0, 300),
      isCompleted: existingIdx >= 0 ? working.topics[existingIdx].isCompleted : false,
      ...(newTopicNotes.trim() ? { notes: newTopicNotes.trim().slice(0, 400) } : {}),
    };

    if (existingIdx >= 0) {
      working.topics = working.topics.map((t, i) => (i === existingIdx ? updatedItem : t));
    } else {
      working.topics = [...working.topics, updatedItem].sort(
        (a, b) => a.classNumber - b.classNumber
      );
    }
    if (targetClassNo > working.totalClassesPlanned) {
      working.totalClassesPlanned = Math.min(MAX_ANNUAL_CLASSES, targetClassNo);
    }

    setNewTopicText('');
    setNewTopicNotes('');
    setNewTopicClassNo(String(Math.min(MAX_ANNUAL_CLASSES, targetClassNo + 1)));
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): ক্লাস #${targetClassNo} টপিক সংরক্ষিত`,
      `ক্লাস #${targetClassNo}-এর টপিক সংরক্ষিত হয়েছে।`
    );
  };

  const handleToggleTopicCompleted = async (topicId: string) => {
    if (!activeRow || readOnly) return;
    const working = buildWorkingPlan(activeRow);
    const target = working.topics.find(t => t.id === topicId);
    if (!target) return;
    const nextDone = !target.isCompleted;
    working.topics = working.topics.map(t =>
      t.id === topicId ? { ...t, isCompleted: nextDone } : t
    );
    const total = Math.max(1, working.totalClassesPlanned);
    working.completedClasses = Math.max(
      0,
      Math.min(total, (working.completedClasses || 0) + (nextDone ? 1 : -1))
    );
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): ক্লাস #${target.classNumber} ${
        nextDone ? 'সম্পন্ন' : 'বাকি'
      } চিহ্নিত`
    );
  };

  const handleSaveSlotEdit = async (classNumber: number) => {
    if (!activeRow || readOnly) return;
    const cleanTopic = editTopicText.trim();
    if (!cleanTopic) {
      setLocalError('টপিকের নাম খালি রাখা যাবে না।');
      return;
    }
    const working = buildWorkingPlan(activeRow);
    const existingIdx = working.topics.findIndex(t => t.classNumber === classNumber);
    if (existingIdx === -1 && working.topics.length >= MAX_TOPICS_PER_PLAN) {
      setLocalError(`প্রতিটি বিষয়ে সর্বোচ্চ ${MAX_TOPICS_PER_PLAN}টি টপিক এন্ট্রি রাখা যায়।`);
      return;
    }

    if (existingIdx >= 0) {
      working.topics = working.topics.map((t, i) =>
        i === existingIdx
          ? {
              ...t,
              ...(editTopicDate ? { date: editTopicDate } : { date: undefined }),
              topic: cleanTopic.slice(0, 300),
              ...(editTopicNotes.trim()
                ? { notes: editTopicNotes.trim().slice(0, 400) }
                : { notes: undefined }),
            }
          : t
      );
    } else {
      working.topics = [
        ...working.topics,
        {
          id: `top-${Date.now().toString(36)}-${classNumber}-${Math.random().toString(36).slice(2, 6)}`,
          classNumber,
          ...(editTopicDate ? { date: editTopicDate } : {}),
          topic: cleanTopic.slice(0, 300),
          isCompleted: false,
          ...(editTopicNotes.trim() ? { notes: editTopicNotes.trim().slice(0, 400) } : {}),
        },
      ].sort((a, b) => a.classNumber - b.classNumber);
    }

    setEditingClassNo(null);
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): ক্লাস #${classNumber} টপিক আপডেট হয়েছে`
    );
  };

  const handleDeleteTopic = async (topicId: string) => {
    if (!activeRow || readOnly) return;
    const working = buildWorkingPlan(activeRow);
    const target = working.topics.find(t => t.id === topicId);
    // Keep other numbered class slots aligned to their exact classNumber!
    working.topics = working.topics.filter(t => t.id !== topicId);
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): ক্লাস #${target?.classNumber ?? ''} টপিক মুছে ফেলা হয়েছে`
    );
  };

  const handleGenerateRoutineSlots = async () => {
    if (!activeRow || readOnly) return;
    const working = buildWorkingPlan(activeRow);
    const generated = generateScheduleTopicSlots({
      startDate: genStartDate,
      workingDays: settings.workingDays as DayOfWeek[],
      entries,
      classId: activeClass.id,
      subjectId: activeRow.subjectId,
      count: genCount,
      existingTopics: working.topics,
      offDates,
      calendarOverrides,
      cls: activeClass,
    });
    if (generated.length === 0) {
      setLocalError('নতুন কোনো স্লট তৈরি করা যায়নি (সর্বোচ্চ সীমা পূর্ণ অথবা কর্মদিবস নেই)।');
      return;
    }
    working.topics = [...working.topics, ...generated];
    setShowSlotGenerator(false);
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): অফ-ডে বাদ দিয়ে ${generated.length}টি ক্লাস তারিখ তৈরি`,
      `নিয়মিত ও একাডেমিক ক্লাস দিন অনুযায়ী (${calendarStats.totalActiveClassDays} সক্রিয় দিন) ${generated.length}টি নতুন ক্লাসের তারিখ বসানো হয়েছে।`
    );
  };

  const handleAssignAllSlotDates = async () => {
    if (!activeRow || readOnly) return;
    const working = buildWorkingPlan(activeRow);
    working.topics = assignDatesToTopicsSkippingOffDays({
      startDate: genStartDate,
      workingDays: settings.workingDays as DayOfWeek[],
      entries,
      classId: activeClass.id,
      subjectId: activeRow.subjectId,
      topics: working.topics,
      targetTotalClasses: working.totalClassesPlanned,
      offDates,
      calendarOverrides,
      overwriteExistingDates: true,
      cls: activeClass,
    });
    setShowSlotGenerator(false);
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): সক্রিয় ক্লাস দিন অনুযায়ী (#1–#${working.topics.length}) তারিখ সিঙ্ক`,
      `একাডেমিক ক্যালেন্ডারের নিয়মিত পাঠদিবস (${calendarStats.totalActiveClassDays} দিন) অনুযায়ী ${working.topics.length}টি ক্লাসে তারিখ বসানো হয়েছে।`
    );
  };

  const handleRescheduleActivePlanOffDays = async () => {
    if (!activeRow || readOnly) return;
    const working = buildWorkingPlan(activeRow);
    const { updated, shiftedCount } = shiftConflictingTopicDates({
      topics: working.topics,
      startDate: genStartDate,
      workingDays: settings.workingDays as DayOfWeek[],
      entries,
      classId: activeClass.id,
      subjectId: activeRow.subjectId,
      offDates,
      calendarOverrides,
      cls: activeClass,
    });
    if (shiftedCount === 0) {
      setLocalSuccess('এই বিষয়ের কোনো ক্লাস অফ-ডে বা পরীক্ষা/বন্ধ দিনে পড়েনি।');
      return;
    }
    working.topics = updated;
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): সক্রিয় পাঠদিবস অনুযায়ী ${shiftedCount}টি তারিখ পুনঃবিন্যাস`,
      `${shiftedCount}টি ক্লাসের তারিখ অফ-ডে/বিশেষ দিন বাদ দিয়ে পরবর্তী নিয়মিত ক্লাসের দিনে বসানো হয়েছে।`
    );
  };

  const handleSyncDatesFromJanuaryFirstClass = async () => {
    if (!activeRow || !activeClass || readOnly) return;
    const working = buildWorkingPlan(activeRow);
    const janStart = getFirstClassStartDateForSubject({
      academicYear,
      workingDays: settings.workingDays as DayOfWeek[],
      entries,
      classId: activeClass.id,
      subjectId: activeRow.subjectId,
      offDates,
      calendarOverrides,
      cls: activeClass,
    });
    working.topics = assignDatesToTopicsSkippingOffDays({
      startDate: janStart,
      workingDays: settings.workingDays as DayOfWeek[],
      entries,
      classId: activeClass.id,
      subjectId: activeRow.subjectId,
      topics: working.topics,
      targetTotalClasses: working.topics.length,
      offDates,
      calendarOverrides,
      overwriteExistingDates: true,
      cls: activeClass,
    });
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): জানুয়ারির ১ম ক্লাস (${janStart}) থেকে সব তারিখ সিঙ্ক`,
      `জানুয়ারির ১ম ক্লাস (${janStart}) থেকে ক্যালেন্ডারের নিয়মিত পাঠদিবস অনুযায়ী সব তারিখ বসানো হয়েছে।`
    );
  };

  const handleSyncCompletedFromTopics = async () => {
    if (!activeRow || readOnly) return;
    const working = buildWorkingPlan(activeRow);
    const doneCount = working.topics.filter(t => t.isCompleted).length;
    working.completedClasses = Math.min(working.totalClassesPlanned, doneCount);
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): টপিক তালিকা অনুযায়ী সম্পন্ন ক্লাস (${working.completedClasses}) সিঙ্ক`
    );
  };

  const handleApplySuggestedTotalForActive = async () => {
    if (!activeRow || !activeClass || readOnly) return;
    const working = buildWorkingPlan(activeRow);
    const nextTotal = Math.max(1, Math.min(MAX_ANNUAL_CLASSES, activeRow.suggestedTotal));
    working.totalClassesPlanned = nextTotal;
    working.completedClasses = Math.min(nextTotal, working.completedClasses || 0);
    setTotalDraft(String(nextTotal));
    await persistPlanUpdate(
      working,
      `${activeClass.name} (${activeRow.subject.name}): ক্যালেন্ডার ও রুটিন অনুযায়ী মোট ক্লাস ${nextTotal} নির্ধারিত`,
      `${activeRow.subject.name}: বাৎসরিক মোট ক্লাস সংখ্যা ক্যালেন্ডার ও রুটিন অনুযায়ী ${nextTotal} সেট হয়েছে।`
    );
  };

  const handleTrackExtraSubject = async () => {
    if (!activeClass || !extraTrackSubjectId || readOnly) return;
    const sub = subjectMap.get(extraTrackSubjectId);
    if (!sub) return;
    const suggested = suggestAnnualClassTotal(activeClass, extraTrackSubjectId, entries, academicWeeks, {
      academicYear,
      workingDays: settings.workingDays as DayOfWeek[],
      offDates,
      calendarOverrides,
      calendarStats,
    });
    const newPlan: AnnualSubjectPlan = {
      id: buildAnnualPlanId(academicYear, activeClass.id, extraTrackSubjectId),
      academicYear,
      classId: activeClass.id,
      subjectId: extraTrackSubjectId,
      totalClassesPlanned: suggested,
      completedClasses: 0,
      topics: [],
      fileRefs: [],
      updatedAt: new Date().toISOString(),
      updatedByUid: actorUid || 'admin',
      updatedByName: actorName || 'Admin',
    };
    const targetId = extraTrackSubjectId;
    setExtraTrackSubjectId('');
    setSelectedSubjectId(targetId);
    await persistPlanUpdate(newPlan, `${activeClass.name}: "${sub.name}" বার্ষিক পরিকল্পনায় যুক্ত`);
  };

  // Trigger file picker specifically for ANY subject (directly from subject list row OR detail header)
  const triggerSubjectFileUpload = (subjectId: string) => {
    if (readOnly || parsingSubjectId) return;
    uploadTargetSubjectRef.current = subjectId;
    setSelectedSubjectId(subjectId);
    fileInputRef.current?.click();
  };

  const handlePlanFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetSubId = uploadTargetSubjectRef.current || activeRow?.subjectId || '';
    const targetRow = subjectRows.find(r => r.subjectId === targetSubId) || activeRow;
    if (!file || !targetRow || !activeClass || readOnly) return;

    const working = buildWorkingPlan(targetRow);
    const fileKind = getLessonPlanFileKind(file.type || '', file.name);
    const archiveCheck = validateLessonPlanCandidate({
      fileName: file.name,
      mimeType: file.type,
      fileSize: file.size,
      existingFileCount: working.fileRefs.length,
    });

    setLocalError(null);
    setLocalSuccess(null);
    setParsingSubjectId(targetRow.subjectId);

    try {
      const idToken = await getFreshIdToken();
      const parsedResult = await parseAnnualPlanFile(file, {
        className: activeClass.name,
        subjectName: targetRow.subject.name,
        idToken,
      });

      const janFirstClassDate = getFirstClassStartDateForSubject({
        academicYear,
        workingDays: settings.workingDays as DayOfWeek[],
        entries,
        classId: activeClass.id,
        subjectId: targetRow.subjectId,
        offDates,
        calendarOverrides,
        cls: activeClass,
      });

      const sortedParsed = [...parsedResult.items].sort((a, b) => a.classNumber - b.classNumber);
      const previewDates = collectValidSchoolDates({
        startDate: janFirstClassDate,
        workingDays: settings.workingDays as DayOfWeek[],
        entries,
        classId: activeClass.id,
        subjectId: targetRow.subjectId,
        count: sortedParsed.length,
        offDates,
        calendarOverrides,
        cls: activeClass,
      });

      const itemsWithJanDates: ParsedAnnualTopicSlot[] = sortedParsed.map((item, idx) => ({
        ...item,
        date: previewDates[idx] || item.date,
      }));

      setPendingImport({
        subjectId: targetRow.subjectId,
        subjectName: targetRow.subject.name,
        classId: activeClass.id,
        className: activeClass.name,
        file,
        fileKind,
        parseSource: parsedResult.source,
        items: itemsWithJanDates,
        warnings: parsedResult.warnings,
        mergeMode: 'merge',
        attachArchiveFile: archiveCheck.ok,
        canAttachArchive: archiveCheck.ok,
        archiveValidationError: archiveCheck.ok ? undefined : archiveCheck.error,
        autoAssignDates: true,
        resetAllDatesFromStart: true,
        importStartDate: janFirstClassDate,
      });
    } catch (err: any) {
      setLocalError(err?.message || 'ফাইলটি পড়ে ক্লাস-ভিত্তিক টপিক আলাদা করা যায়নি।');
    } finally {
      setParsingSubjectId(null);
    }
  };

  const handleUpdatePendingRow = (
    idx: number,
    patch: Partial<ParsedAnnualTopicSlot>
  ) => {
    setPendingImport(prev => {
      if (!prev) return null;
      return {
        ...prev,
        items: prev.items.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
      };
    });
  };

  const handleRemovePendingRow = (idx: number) => {
    setPendingImport(prev => {
      if (!prev) return null;
      return {
        ...prev,
        items: prev.items.filter((_, i) => i !== idx),
      };
    });
  };

  const handleConfirmApplyImportedPlan = async () => {
    if (!pendingImport || readOnly) return;
    const targetRow = subjectRows.find(r => r.subjectId === pendingImport.subjectId);
    if (!targetRow || !activeClass) return;

    const cleanItems = pendingImport.items
      .filter(it => it.topic.trim().length > 0 && it.classNumber >= 1)
      .map(it => ({
        ...it,
        classNumber: Math.max(1, Math.min(MAX_ANNUAL_CLASSES, Math.round(it.classNumber))),
        topic: it.topic.trim().slice(0, 300),
      }));

    if (cleanItems.length === 0 && !pendingImport.attachArchiveFile) {
      setLocalError('বসানোর মতো কোনো টপিক পাওয়া যায়নি।');
      return;
    }

    setLocalError(null);
    setIsApplyingImport(true);
    try {
      const working = buildWorkingPlan(targetRow);
      if (cleanItems.length > 0) {
        const mergedTopics = mergeParsedTopicsIntoPlan(
          working.topics,
          cleanItems,
          pendingImport.mergeMode
        );
        const highestImportedNo = cleanItems.reduce(
          (max, item) => Math.max(max, item.classNumber),
          0
        );
        if (highestImportedNo > working.totalClassesPlanned) {
          working.totalClassesPlanned = Math.min(MAX_ANNUAL_CLASSES, highestImportedNo);
        }
        const fallbackStart = getFirstClassStartDateForSubject({
          academicYear,
          workingDays: settings.workingDays as DayOfWeek[],
          entries,
          classId: activeClass.id,
          subjectId: targetRow.subjectId,
          offDates,
          calendarOverrides,
          cls: activeClass,
        });
        working.topics = pendingImport.autoAssignDates
          ? assignDatesToTopicsSkippingOffDays({
              startDate: pendingImport.importStartDate || fallbackStart,
              workingDays: settings.workingDays as DayOfWeek[],
              entries,
              classId: activeClass.id,
              subjectId: targetRow.subjectId,
              topics: mergedTopics,
              targetTotalClasses: mergedTopics.length,
              offDates,
              calendarOverrides,
              overwriteExistingDates: pendingImport.resetAllDatesFromStart,
              cls: activeClass,
            })
          : mergedTopics;
      }

      if (pendingImport.attachArchiveFile && pendingImport.canAttachArchive) {
        const archiveCheck = validateLessonPlanCandidate({
          fileName: pendingImport.file.name,
          mimeType: pendingImport.file.type,
          fileSize: pendingImport.file.size,
          existingFileCount: working.fileRefs.length,
        });
        if (archiveCheck.ok) {
          const buffer = await pendingImport.file.arrayBuffer();
          const base64 = arrayBufferToBase64(buffer);
          const fileId = `lp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
          const fileMeta: LessonPlanFileMeta = {
            id: fileId,
            fileName: pendingImport.file.name.slice(0, 160),
            mimeType: archiveCheck.resolvedMime,
            fileSize: pendingImport.file.size,
            uploadedAtIso: new Date().toISOString(),
            uploadedByName: actorName || 'Admin',
          };
          await onUploadLessonPlanFile({
            plan: working,
            fileMeta,
            dataBase64: base64,
            summary: `${pendingImport.className} (${pendingImport.subjectName}): ফাইল আপলোড ও ${cleanItems.length}টি ক্লাস টপিক সংযুক্ত (${pendingImport.file.name})`,
          });
        } else {
          await onSaveAnnualPlan(
            working,
            `${pendingImport.className} (${pendingImport.subjectName}): ফাইল থেকে ${cleanItems.length}টি ক্লাস টপিক ঘরে বসানো হয়েছে`
          );
        }
      } else {
        await onSaveAnnualPlan(
          working,
          `${pendingImport.className} (${pendingImport.subjectName}): ফাইল থেকে ${cleanItems.length}টি ক্লাস টপিক ঘরে বসানো হয়েছে`
        );
      }

      setSelectedSubjectId(pendingImport.subjectId);
      setMobileDetailOpen(true);
      setSlotDisplayMode('slots');
      setLocalSuccess(
        `${pendingImport.subjectName}: "${pendingImport.file.name}" থেকে ${cleanItems.length}টি ক্লাস টপিক সংখ্যা অনুযায়ী ঘরে বসানো হয়েছে!`
      );
      setPendingImport(null);
    } catch (err: any) {
      setLocalError(err?.message || 'তথ্য সংরক্ষণ করতে সমস্যা হয়েছে।');
    } finally {
      setIsApplyingImport(false);
    }
  };

  const handleDownloadFile = async (meta: LessonPlanFileMeta) => {
    setLocalError(null);
    setDownloadingFileId(meta.id);
    try {
      await onDownloadLessonPlanFile(meta);
    } catch (err: any) {
      setLocalError(err?.message || 'ফাইল ডাউনলোড করতে সমস্যা হয়েছে।');
    } finally {
      setDownloadingFileId(null);
    }
  };

  const handleDeleteFile = async (meta: LessonPlanFileMeta) => {
    if (!activeRow || readOnly) return;
    const working = buildWorkingPlan(activeRow);
    setLocalError(null);
    setIsSavingPlan(true);
    try {
      await onDeleteLessonPlanFile(
        working,
        meta,
        `${activeClass.name} (${activeRow.subject.name}): লেসন প্ল্যান ফাইল অপসারণ (${meta.fileName})`
      );
      setConfirmDeleteFileId(null);
    } catch (err: any) {
      setLocalError(err?.message || 'ফাইল মুছতে সমস্যা হয়েছে।');
    } finally {
      setIsSavingPlan(false);
    }
  };

  const renderFileKindIcon = (mimeType: string, fileName: string) => {
    const kind = getLessonPlanFileKind(mimeType, fileName);
    if (kind === 'pdf') {
      return (
        <div className="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0">
          <FileType2 className="w-4 h-4" />
        </div>
      );
    }
    if (kind === 'excel') {
      return (
        <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
          <FileSpreadsheet className="w-4 h-4" />
        </div>
      );
    }
    return (
      <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800/70 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
        <FileText className="w-4 h-4" />
      </div>
    );
  };

  const showMasterList = !isMobileView || !mobileDetailOpen;
  const showDetailPane = !isMobileView || mobileDetailOpen;

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-4">
        {/* Shared Hidden File Input (Supports Word, PDF, Excel per any subject) */}
        {!readOnly && (
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_PLAN_FILES}
            onChange={e => void handlePlanFileSelected(e)}
            className="hidden"
          />
        )}

        {/* Sub-module Switcher */}
        <div className="no-print bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-1.5 inline-flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode('tracker')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              viewMode === 'tracker'
                ? 'bg-[#145343] dark:bg-emerald-600 text-white'
                : 'text-stone-600 dark:text-slate-300 hover:bg-[#f7f5f0] dark:hover:bg-slate-800/70'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>শ্রেণি ও বিষয়ভিত্তিক ক্লাস প্ল্যান (Routine)</span>
          </button>

          <button
            type="button"
            onClick={() => setViewMode('syllabus')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              viewMode === 'syllabus'
                ? 'bg-[#145343] dark:bg-emerald-600 text-white'
                : 'text-stone-600 dark:text-slate-300 hover:bg-[#f7f5f0] dark:hover:bg-slate-800/70'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>সাধারণ অধ্যায়ভিত্তিক তালিকা</span>
          </button>
        </div>

        {viewMode === 'syllabus' ? (
          <AnnualLessonPlanModule
            classes={classes}
            subjects={subjects}
            settings={settings}
            lessonPlans={lessonPlans}
            actorUid={actorUid}
            actorName={actorName}
            readOnly={readOnly}
            onSaveLessonPlan={onSaveLessonPlan}
            onQuickToggleStatus={onQuickToggleLessonPlanStatus}
            onDeleteLessonPlan={onDeleteLessonPlan}
            onBulkImportLessonPlans={onBulkImportLessonPlans}
          />
        ) : (
          <>
            {/* Top Workspace Header & Class Selector */}
            <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-4 space-y-3 shadow-[0_8px_28px_-18px_rgba(15,23,42,0.12)] dark:shadow-[0_14px_36px_-18px_rgba(0,0,0,0.65)]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-base sm:text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
                    <BookOpen className="w-5 h-5 text-[#145343] dark:text-emerald-400 shrink-0" />
                    <span>শ্রেণি অনুযায়ী রুটিনের বিষয়, ক্লাস সংখ্যা ও পাঠ পরিকল্পনা</span>
                  </h1>
                  <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                    সেশন {academicYear} · ক্লাস রুটিন থেকে প্রতিটি শ্রেণির বিষয়গুলো স্বয়ংক্রিয়ভাবে লোড হয়েছে। প্রতিটি বিষয়ের পাশে Word, PDF বা Excel প্ল্যান আপলোড করলে সংখ্যা অনুযায়ী প্রতিটি ক্লাসের ঘরে টপিক বসে যাবে।
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="px-2.5 py-1.5 text-[11px] font-bold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/45 border border-[#bfd5cc] dark:border-emerald-800/70 rounded-lg flex items-center gap-1.5 whitespace-nowrap tabular-nums">
                    <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                    <span>নিয়মিত ক্লাস: {calendarStats.totalActiveClassDays} দিন</span>
                  </div>
                  {onOpenAcademicCalendar && (
                    <button
                      type="button"
                      onClick={onOpenAcademicCalendar}
                      className="px-2.5 py-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 border border-rose-200 dark:border-rose-800/70 rounded-lg flex items-center gap-1.5 whitespace-nowrap tabular-nums"
                    >
                      <CalendarOff className="w-3.5 h-3.5 shrink-0" />
                      <span>Academic Calendar (Off: {calendarStats.totalOffDays})</span>
                    </button>
                  )}
                  {!calendarStats.hasCalendarSchedule && (
                    <>
                      <label className="text-[11px] font-semibold text-stone-600 dark:text-slate-300 whitespace-nowrap">
                        বাৎসরিক কর্মসপ্তাহ:
                      </label>
                      <select
                        aria-label="Academic Weeks Per Year"
                        value={academicWeeks}
                        onChange={e => setAcademicWeeks(Number(e.target.value) || DEFAULT_ACADEMIC_WEEKS)}
                        className="px-2.5 py-1.5 text-xs font-mono font-semibold bg-[#f7f5f0] dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#145343]"
                      >
                        <option value={36}>36 Weeks</option>
                        <option value={40}>40 Weeks</option>
                        <option value={44}>44 Weeks</option>
                        <option value={48}>48 Weeks</option>
                      </select>
                    </>
                  )}
                </div>
              </div>

              {/* Class Selector Strip */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                {classes.map(cls => {
                  const isSelected = cls.id === activeClass?.id;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() => setSelectedClassId(cls.id)}
                      className={`px-3 py-1.5 text-xs rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                        isSelected
                          ? 'bg-[#145343] text-white font-bold'
                          : 'bg-[#f7f5f0] dark:bg-slate-800 text-stone-700 dark:text-slate-200 hover:bg-stone-200/70 dark:hover:bg-slate-700 font-medium'
                      }`}
                    >
                      <span>{cls.name}</span>
                    </button>
                  );
                })}
              </div>

              {/* Class Teachers Assignment Summary */}
              {activeClass && (
                <div className="pt-2.5 border-t border-stone-100 dark:border-slate-800 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-stone-700 dark:text-slate-300">
                    <UserCheck className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                    <span>শ্রেণি শিক্ষক ({activeClass.name}):</span>
                  </span>
                  {activeClass.sections.map(sec => {
                    const ct = sec.classTeacherId ? teacherMap.get(sec.classTeacherId) : undefined;
                    return (
                      <span key={sec.id} className="text-stone-600 dark:text-slate-300">
                        <strong className="text-stone-800 dark:text-slate-100">{sec.name}:</strong>{' '}
                        {ct ? (
                          <span className="text-[#145343] dark:text-emerald-400 font-semibold">
                            {ct.name} ({ct.initials})
                          </span>
                        ) : (
                          <span className="text-stone-400">নির্ধারিত নয়</span>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 4-Metric KPI Strip */}
            <div className={`grid gap-3 ${isMobileView ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4'}`}>
              <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-3.5">
                <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                  রুটিনের বিষয় ({activeClass?.name})
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
                    {classKpis.subjectCount}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#145343] dark:text-emerald-400 font-semibold">
                    {classKpis.totalFilledTopics} টপিক
                  </span>
                </div>
              </div>

              <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-3.5">
                <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                  মোট ক্লাস সংখ্যা (Planned)
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
                    {classKpis.totalPlanned}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-stone-500 dark:text-slate-400">
                    {classKpis.totalFiles} ফাইল
                  </span>
                </div>
              </div>

              <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-3.5">
                <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                  ক্লাস সম্পন্ন হয়েছে
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#145343] dark:text-emerald-400">
                    {classKpis.totalCompleted}
                  </span>
                  <span className="text-xs font-mono font-bold tabular-nums text-[#145343] dark:text-emerald-400">
                    {classKpis.overallPercent}%
                  </span>
                </div>
              </div>

              <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-3.5">
                <div className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                  ক্লাস বাকি আছে
                </div>
                <div className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-[#e5b95c]">
                  {classKpis.totalRemaining}
                </div>
              </div>
            </div>

            {/* Inline Status Alerts */}
            {localError && (
              <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl px-4 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span>{localError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setLocalError(null)}
                  className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50"
                  aria-label="Dismiss error"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {localSuccess && (
              <div className="bg-[#eef5f2] dark:bg-emerald-950/40 border border-[#bfd5cc] dark:border-emerald-800 rounded-xl px-4 py-2.5 text-xs text-[#145343] dark:text-emerald-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-[#145343] dark:text-emerald-400" />
                  <span>{localSuccess}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setLocalSuccess(null)}
                  className="p-1 rounded hover:bg-[#dfece6] dark:hover:bg-emerald-900/50"
                  aria-label="Dismiss notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Main Master-Detail Split Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left: Class Routine Subjects List with Per-Subject Word/PDF/Excel Upload (5 cols) */}
              {showMasterList && (
                <div className="lg:col-span-5 bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 overflow-hidden">
                  <div className="px-4 py-3 border-b border-stone-200/85 dark:border-slate-800/90 space-y-2 bg-[#f7f5f0]/75 dark:bg-[#08101a]/75">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-xs font-bold text-stone-900 dark:text-white uppercase tracking-wide">
                          {activeClass?.name} — রুটিনের বিষয়সমূহ
                        </h2>
                        <p className="text-[11px] text-stone-500 dark:text-slate-400">
                          বিষয়ে প্রবেশ করতে ক্লিক করুন অথবা পাশের বাটনে প্ল্যান আপলোড দিন
                        </p>
                      </div>
                      <span className="text-[11px] font-mono font-bold tabular-nums text-stone-600 dark:text-slate-300">
                        {subjectRows.length} টি
                      </span>
                    </div>

                    {subjectRows.length > 4 && (
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={subjectSearch}
                          onChange={e => setSubjectSearch(e.target.value)}
                          placeholder="বিষয় বা শিক্ষকের নাম খুঁজুন..."
                          className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                        />
                      </div>
                    )}
                  </div>

                  {filteredSubjectRows.length === 0 ? (
                    <div className="p-6 text-center text-xs text-stone-500 dark:text-slate-400 space-y-2">
                      <p>
                        {subjectRows.length === 0
                          ? `${activeClass?.name} শ্রেণির রুটিনে এখনো কোনো বিষয় যুক্ত করা হয়নি।`
                          : 'খোঁজার শর্ত অনুযায়ী কোনো বিষয় পাওয়া যায়নি।'}
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-stone-100 dark:divide-slate-800">
                      {filteredSubjectRows.map(row => {
                        const isSelected = activeRow?.subjectId === row.subjectId;
                        const isParsingThis = parsingSubjectId === row.subjectId;
                        const teacherSummary =
                          row.assignedTeachers.length > 0
                            ? row.assignedTeachers.map(t => t.initials || t.name).join(', ')
                            : '';

                        return (
                          <div
                            key={row.subjectId}
                            onClick={() => {
                              setSelectedSubjectId(row.subjectId);
                              if (isMobileView) setMobileDetailOpen(true);
                            }}
                            className={`px-3.5 py-3 cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-[#eef5f2]/90 dark:bg-emerald-950/40 ring-1 ring-inset ring-[#145343]/35 dark:ring-emerald-400/35'
                                : 'hover:bg-stone-50/85 dark:hover:bg-slate-800/45'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: row.subject.color || '#145343' }}
                                  />
                                  <span className="text-xs sm:text-[13px] font-bold text-stone-900 dark:text-white truncate">
                                    {row.subject.name}
                                  </span>
                                  {!row.isFromRoutine && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-stone-100 dark:bg-slate-800 text-stone-500 dark:text-slate-400 shrink-0">
                                      অতিরিক্ত
                                    </span>
                                  )}
                                </div>

                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-stone-500 dark:text-slate-400">
                                  <span>সপ্তাহে {row.weeklyPeriods} ক্লাস</span>
                                  {teacherSummary && (
                                    <>
                                      <span>·</span>
                                      <span className="inline-flex items-center gap-1 text-stone-600 dark:text-slate-300 font-medium">
                                        <Users className="w-3 h-3 text-[#145343] dark:text-emerald-400" />
                                        {teacherSummary}
                                      </span>
                                    </>
                                  )}
                                  <span>·</span>
                                  <span className="font-mono tabular-nums font-semibold text-[#145343] dark:text-emerald-400">
                                    টপিক: {row.filledTopicsCount}/{row.progress.total}
                                  </span>
                                  {row.fileCount > 0 && (
                                    <>
                                      <span>·</span>
                                      <span className="font-mono tabular-nums text-sky-700 dark:text-sky-400 font-semibold">
                                        {row.fileCount} ফাইল
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>

                              {/* Direct Upload Plan Button Next to EVERY Subject */}
                              <div
                                className="flex items-center gap-1 shrink-0"
                                onClick={e => e.stopPropagation()}
                              >
                                {!readOnly && (
                                  <button
                                    type="button"
                                    disabled={Boolean(parsingSubjectId)}
                                    onClick={() => triggerSubjectFileUpload(row.subjectId)}
                                    title={`${row.subject.name}-এর Word, PDF বা Excel প্ল্যান আপলোড করুন`}
                                    className="px-2 py-1.5 min-h-[34px] rounded-lg border border-[#bfd5cc] dark:border-emerald-800/80 bg-white dark:bg-slate-800 text-[#145343] dark:text-emerald-300 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/60 text-[11px] font-bold inline-flex items-center gap-1 transition-colors disabled:opacity-50 whitespace-nowrap"
                                  >
                                    {isParsingThis ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                    ) : (
                                      <Upload className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                    <span>{isParsingThis ? 'পড়া হচ্ছে...' : 'প্ল্যান আপলোড'}</span>
                                  </button>
                                )}

                                {!readOnly && (
                                  <div className="hidden sm:flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      disabled={isSavingPlan || row.progress.completed <= 0}
                                      onClick={() => void handleQuickAdjustCompleted(row, -1)}
                                      title="সম্পন্ন ক্লাস ১ কমান"
                                      className="w-7 h-7 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-stone-700 dark:text-slate-200 flex items-center justify-center hover:bg-stone-100 disabled:opacity-40"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        isSavingPlan ||
                                        row.progress.completed >= row.progress.total
                                      }
                                      onClick={() => void handleQuickAdjustCompleted(row, 1)}
                                      title="সম্পন্ন ক্লাস ১ বাড়ান"
                                      className="w-7 h-7 rounded border border-[#bfd5cc] dark:border-emerald-800 bg-white dark:bg-slate-800 text-[#145343] dark:text-emerald-400 flex items-center justify-center hover:bg-[#eef5f2] disabled:opacity-40"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}

                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedSubjectId(row.subjectId);
                                    if (isMobileView) setMobileDetailOpen(true);
                                  }}
                                  aria-label={`${row.subject.name} খুলুন`}
                                  className="p-1.5 text-stone-400 hover:text-[#145343] dark:hover:text-emerald-400"
                                >
                                  <ChevronRight className="w-4 h-4" />
                                </button>
                              </div>
                            </div>

                            {/* Class Count Summary + Progress Bar */}
                            <div className="mt-2.5 flex items-center justify-between text-[11px] font-mono tabular-nums">
                              <span className="text-stone-600 dark:text-slate-300">
                                মোট ক্লাস:{' '}
                                <strong className="text-stone-900 dark:text-white">
                                  {row.progress.total}
                                </strong>
                              </span>
                              <span className="text-[#145343] dark:text-emerald-400">
                                সম্পন্ন: <strong>{row.progress.completed}</strong>
                              </span>
                              <span className="text-amber-700 dark:text-amber-400">
                                বাকি: <strong>{row.progress.remaining}</strong>
                              </span>
                              <span className="text-stone-500 dark:text-slate-400 font-bold">
                                {row.progress.percent}%
                              </span>
                            </div>
                            <div className="mt-1.5 w-full h-1.5 rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full bg-[#145343] dark:bg-emerald-500 transition-all duration-300"
                                style={{ width: `${row.progress.percent}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Add Extra Subject Option (Admins only) */}
                  {!readOnly && unaddedSubjects.length > 0 && (
                    <div className="p-3 border-t border-stone-200 dark:border-slate-800 bg-[#f7f5f0]/50 dark:bg-slate-900/40 flex items-center gap-2">
                      <select
                        aria-label="অতিরিক্ত বিষয় নির্বাচন"
                        value={extraTrackSubjectId}
                        onChange={e => setExtraTrackSubjectId(e.target.value)}
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                      >
                        <option value="">অতিরিক্ত বিষয় যুক্ত করতে নির্বাচন করুন...</option>
                        {unaddedSubjects.map(s => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.code})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!extraTrackSubjectId || isSavingPlan}
                        onClick={() => void handleTrackExtraSubject()}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 rounded-lg disabled:opacity-40 shrink-0"
                      >
                        যুক্ত করুন
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Right: Subject Detail Workspace — Class Count, Numbered Class Slots & Topics, Attached Files (7 cols) */}
              {showDetailPane && (
                <div className="lg:col-span-7 space-y-4">
                  {!activeRow ? (
                    <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-8 text-center text-xs text-stone-500 dark:text-slate-400">
                      বাম পাশ থেকে একটি বিষয় নির্বাচন করুন।
                    </div>
                  ) : (
                    <>
                      {/* Mobile Back Bar */}
                      {isMobileView && mobileDetailOpen && (
                        <button
                          type="button"
                          onClick={() => setMobileDetailOpen(false)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#145343] dark:text-emerald-300 bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md border border-stone-200 dark:border-emerald-500/15 rounded-xl"
                        >
                          <ArrowLeft className="w-4 h-4" />
                          <span>সকল বিষয় ({activeClass?.name})</span>
                        </button>
                      )}

                      {/* Subject Header & Class Count Panel */}
                      <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-4 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span
                                className="w-3 h-3 rounded-full shrink-0"
                                style={{ backgroundColor: activeRow.subject.color || '#145343' }}
                              />
                              <h2 className="text-sm sm:text-base font-bold text-stone-900 dark:text-white">
                                {activeClass?.name} — {activeRow.subject.name}
                              </h2>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-500 dark:text-slate-400">
                              <span className="font-mono tabular-nums">
                                ক্যালেন্ডার ({calendarStats.totalActiveClassDays} সক্রিয় দিন) × রুটিন ({activeRow.weeklyPeriods}/সপ্তাহ) ={' '}
                                <strong className="text-stone-800 dark:text-slate-200">
                                  {activeRow.suggestedTotal}
                                </strong>{' '}
                                ক্লাস
                              </span>
                              {!readOnly &&
                                activeRow.plan &&
                                activeRow.plan.totalClassesPlanned !== activeRow.suggestedTotal && (
                                  <button
                                    type="button"
                                    disabled={isSavingPlan}
                                    onClick={() => void handleApplySuggestedTotalForActive()}
                                    className="px-2 py-0.5 text-[10px] font-bold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/60 border border-[#bfd5cc] dark:border-emerald-800 rounded-md hover:bg-[#e1efe9] disabled:opacity-50"
                                  >
                                    ক্যালেন্ডার হিসাব ({activeRow.suggestedTotal}) সেট করুন
                                  </button>
                                )}
                              <span className="text-stone-700 dark:text-slate-300 font-medium">
                                রুটিনের দিন: <strong className="text-[#145343] dark:text-emerald-300">{activeRoutineDaysLabel}</strong>
                                {' · '}১ম ক্লাস: <span className="font-mono tabular-nums">{activeJanFirstClassDate}</span>
                              </span>
                              {activeRow.assignedTeachers.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-[#145343] dark:text-emerald-400 font-semibold">
                                  <Users className="w-3.5 h-3.5" />
                                  শিক্ষক:{' '}
                                  {activeRow.assignedTeachers.map(t => t.name).join(', ')}
                                </span>
                              )}
                            </div>
                          </div>

                          {!readOnly && (
                            <button
                              type="button"
                              disabled={Boolean(parsingSubjectId)}
                              onClick={() => triggerSubjectFileUpload(activeRow.subjectId)}
                              className="px-3.5 py-2 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
                            >
                              {parsingSubjectId === activeRow.subjectId ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Upload className="w-4 h-4" />
                              )}
                              <span>Word / PDF / Excel প্ল্যান আপলোড</span>
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                          <div>
                            <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                              মোট ক্লাস সংখ্যা (Planned)
                            </label>
                            {readOnly ? (
                              <div className="px-3 py-2 text-sm font-mono font-bold tabular-nums bg-[#f7f5f0] dark:bg-slate-900 rounded-lg border border-stone-200 dark:border-slate-800 text-stone-900 dark:text-white">
                                {activeRow.progress.total}
                              </div>
                            ) : (
                              <input
                                type="number"
                                min={1}
                                max={MAX_ANNUAL_CLASSES}
                                value={totalDraft}
                                onChange={e => setTotalDraft(e.target.value)}
                                className="w-full px-3 py-1.5 text-sm font-mono font-bold tabular-nums bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-[#145343]"
                              />
                            )}
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                              ক্লাস হয়েছে (Completed)
                            </label>
                            {readOnly ? (
                              <div className="px-3 py-2 text-sm font-mono font-bold tabular-nums bg-[#eef5f2] dark:bg-emerald-950/40 rounded-lg border border-[#bfd5cc] dark:border-emerald-800 text-[#145343] dark:text-emerald-300">
                                {activeRow.progress.completed}
                              </div>
                            ) : (
                              <input
                                type="number"
                                min={0}
                                max={MAX_ANNUAL_CLASSES}
                                value={completedDraft}
                                onChange={e => setCompletedDraft(e.target.value)}
                                className="w-full px-3 py-1.5 text-sm font-mono font-bold tabular-nums bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded-lg text-[#145343] dark:text-emerald-300 focus:outline-none focus:ring-1 focus:ring-[#145343]"
                              />
                            )}
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                              ক্লাস বাকি আছে (Remaining)
                            </label>
                            <div className="px-3 py-1.5 text-sm font-mono font-bold tabular-nums bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 rounded-lg text-amber-800 dark:text-amber-300">
                              {Math.max(
                                0,
                                (Number(totalDraft) || activeRow.progress.total) -
                                  (Number(completedDraft) || 0)
                              )}
                            </div>
                          </div>
                        </div>

                        {!readOnly && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <button
                              type="button"
                              disabled={isSavingPlan}
                              onClick={() => void handleSyncCompletedFromTopics()}
                              className="px-2.5 py-1.5 text-[11px] font-semibold text-stone-700 dark:text-slate-200 bg-stone-100 dark:bg-slate-800 hover:bg-stone-200 dark:hover:bg-slate-700 rounded-lg flex items-center gap-1.5"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                              <span>
                                টপিক চেকলিস্ট ({activeRow.progress.completedTopicCount}) থেকে সিঙ্ক
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isSavingPlan}
                              onClick={() => void handleSaveCounts()}
                              className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg flex items-center gap-1.5 disabled:opacity-50"
                            >
                              {isSavingPlan ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              <span>ক্লাস সংখ্যা সংরক্ষণ করুন</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Class-Number-Wise Topic Planner (`#1 .. #N`) */}
                      <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-xs sm:text-sm font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                              <CalendarDays className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                              <span>
                                প্রতি ক্লাসের টপিক সূচি — ওই দিন ক্লাসে কী পড়ানো হবে ({activeRow.filledTopicsCount}/{activeRow.progress.total})
                              </span>
                            </h3>
                            <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                              ক্লাস নম্বর (#1, #2, #3...) অনুযায়ী টপিক লিখুন অথবা Word / PDF / Excel ফাইল আপলোড করে স্বয়ংক্রিয়ভাবে ঘরে বসান।
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {!readOnly && (
                              <button
                                type="button"
                                onClick={() => setShowSlotGenerator(prev => !prev)}
                                className="px-2.5 py-1.5 text-[11px] font-semibold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/50 border border-[#bfd5cc] dark:border-emerald-800 rounded-lg flex items-center gap-1"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>রুটিন থেকে তারিখ</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Auto-Generate Scheduled Dates Form (Automatically skips Academic Calendar Off-Days) */}
                        {!readOnly && activeOffDayConflictCount > 0 && (
                          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5 text-amber-900 dark:text-amber-200 font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span>
                                এই বিষয়ের <strong>{activeOffDayConflictCount}টি ক্লাসের তারিখ</strong> ক্যালেন্ডারের অফ-ডেতে পড়েছে।
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={isSavingPlan}
                              onClick={() => void handleRescheduleActivePlanOffDays()}
                              className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center gap-1 disabled:opacity-50"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>অফ-ডে বাদ দিয়ে তারিখ ঠিক করুন</span>
                            </button>
                          </div>
                        )}

                        {!readOnly && activePreJanOrMissingDateCount > 0 && activeRow.plan && activeRow.plan.topics.length > 0 && (
                          <div className="p-2.5 rounded-xl bg-[#eef5f2] dark:bg-emerald-950/35 border border-[#bfd5cc] dark:border-emerald-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5 text-[#145343] dark:text-emerald-200 font-semibold">
                              <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                জানুয়ারির ১ম ক্লাস (<strong>{activeJanFirstClassDate}</strong>) থেকে সব টপিকের তারিখ ধারাবাহিকভাবে সিঙ্ক করতে পারেন।
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={isSavingPlan}
                              onClick={() => void handleSyncDatesFromJanuaryFirstClass()}
                              className="px-2.5 py-1 rounded-lg bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 text-white font-bold flex items-center gap-1 disabled:opacity-50"
                            >
                              <CalendarDays className="w-3 h-3" />
                              <span>জানুয়ারির ১ম ক্লাস থেকে সিঙ্ক</span>
                            </button>
                          </div>
                        )}

                        {!readOnly && showSlotGenerator && (
                          <div className="p-3 rounded-lg bg-[#f7f5f0] dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-2.5">
                            <div className="text-[11px] text-[#145343] dark:text-emerald-300 font-semibold flex items-center justify-between flex-wrap gap-2">
                              <span>
                                একাডেমিক ক্যালেন্ডারের {calendarStats.totalActiveClassDays}টি নিয়মিত পাঠদিবস অনুযায়ী (Off-Day/বন্ধ বাদ দিয়ে) তারিখ বসানো হবে।
                              </span>
                              {onOpenAcademicCalendar && (
                                <button
                                  type="button"
                                  onClick={onOpenAcademicCalendar}
                                  className="underline font-bold"
                                >
                                  ক্যালেন্ডার সম্পাদনা
                                </button>
                              )}
                            </div>
                            <div className="flex flex-wrap items-end gap-2.5">
                              <div>
                                <label className="block text-[10px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                                  শুরুর তারিখ
                                </label>
                                <input
                                  type="date"
                                  value={genStartDate}
                                  onChange={e => setGenStartDate(e.target.value)}
                                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-stone-300 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-semibold text-stone-600 dark:text-slate-400 mb-1">
                                  নতুন ক্লাস স্লট সংখ্যা
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={genCount}
                                  onChange={e =>
                                    setGenCount(
                                      Math.max(1, Math.min(100, Number(e.target.value) || 10))
                                    )
                                  }
                                  className="w-24 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-800 border border-stone-300 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                                />
                              </div>
                              <button
                                type="button"
                                disabled={isSavingPlan}
                                onClick={() => void handleGenerateRoutineSlots()}
                                className="px-3 py-1.5 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] rounded-lg"
                              >
                                নতুন তারিখ তৈরি
                              </button>
                              <button
                                type="button"
                                disabled={isSavingPlan}
                                onClick={() => void handleAssignAllSlotDates()}
                                className="px-3 py-1.5 text-xs font-bold text-[#145343] dark:text-emerald-300 bg-white dark:bg-slate-800 border border-[#bfd5cc] dark:border-emerald-800 rounded-lg hover:bg-[#eef5f2]"
                              >
                                সব {activeRow.progress.total} ক্লাসে তারিখ বসান
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Quick Add / Assign Any Class Number Topic Form */}
                        {!readOnly && (
                          <form
                            onSubmit={e => void handleAddTopic(e)}
                            className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1"
                          >
                            <div className="sm:col-span-2">
                              <input
                                type="number"
                                min={1}
                                max={MAX_ANNUAL_CLASSES}
                                aria-label="ক্লাস নং"
                                placeholder="ক্লাস #"
                                value={newTopicClassNo}
                                onChange={e => setNewTopicClassNo(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                              />
                            </div>
                            <input
                              type="date"
                              aria-label="ক্লাসের তারিখ"
                              value={newTopicDate}
                              onChange={e => setNewTopicDate(e.target.value)}
                              className="sm:col-span-3 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                            />
                            <input
                              type="text"
                              maxLength={300}
                              placeholder="সেই দিনের ক্লাস টপিক (যেমন: অধ্যায় ২ — ভগ্নাংশ)..."
                              value={newTopicText}
                              onChange={e => setNewTopicText(e.target.value)}
                              className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                            />
                            <button
                              type="submit"
                              disabled={isSavingPlan}
                              className="sm:col-span-2 px-3 py-1.5 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 rounded-lg flex items-center justify-center gap-1"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>বসান</span>
                            </button>
                            <input
                              type="text"
                              maxLength={200}
                              placeholder="ঐ দিনের বাড়ির কাজ / নোট (ঐচ্ছিক)"
                              value={newTopicNotes}
                              onChange={e => setNewTopicNotes(e.target.value)}
                              className="sm:col-span-12 px-2.5 py-1.5 text-[11px] bg-[#f7f5f0]/70 dark:bg-slate-900/70 border border-stone-200 dark:border-slate-800 rounded-lg text-stone-800 dark:text-slate-200"
                            />
                          </form>
                        )}

                        {/* Search + View Mode & Status Filters */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="relative flex-1 min-w-[180px]">
                            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              placeholder="ক্লাস নং, টপিক বা তারিখ খুঁজুন..."
                              value={topicSearch}
                              onChange={e => setTopicSearch(e.target.value)}
                              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#f7f5f0] dark:bg-slate-900 border border-stone-200 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <div className="flex items-center gap-1 border border-stone-200 dark:border-slate-700 rounded-lg p-0.5 bg-[#f7f5f0] dark:bg-slate-900">
                              <button
                                type="button"
                                onClick={() => setSlotDisplayMode('slots')}
                                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                                  slotDisplayMode === 'slots'
                                    ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                                    : 'text-stone-600 dark:text-slate-400'
                                }`}
                              >
                                সব ক্লাস স্লট (১–{activeRow.progress.total})
                              </button>
                              <button
                                type="button"
                                onClick={() => setSlotDisplayMode('filled')}
                                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                                  slotDisplayMode === 'filled'
                                    ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                                    : 'text-stone-600 dark:text-slate-400'
                                }`}
                              >
                                শুধু টপিক যুক্ত ({activeRow.filledTopicsCount})
                              </button>
                            </div>

                            <div className="flex items-center gap-1 border border-stone-200 dark:border-slate-700 rounded-lg p-0.5 bg-[#f7f5f0] dark:bg-slate-900">
                              {(
                                [
                                  { id: 'all', label: 'সবগুলো' },
                                  { id: 'pending', label: 'বাকি' },
                                  { id: 'completed', label: 'সম্পন্ন' },
                                ] as const
                              ).map(f => (
                                <button
                                  key={f.id}
                                  type="button"
                                  onClick={() => setTopicFilter(f.id)}
                                  className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                                    topicFilter === f.id
                                      ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                                      : 'text-stone-600 dark:text-slate-400'
                                  }`}
                                >
                                  {f.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* Numbered Class Slots & Topics Table */}
                        {classSlotRows.length === 0 ? (
                          <div className="py-6 text-center text-xs text-stone-500 dark:text-slate-400 border border-dashed border-stone-200 dark:border-slate-800 rounded-lg">
                            {slotDisplayMode === 'filled' && activeRow.filledTopicsCount === 0
                              ? 'এখনো কোনো ক্লাস টপিক বসানো হয়নি। "সব ক্লাস স্লট" মোড দেখুন অথবা উপরে Word/PDF/Excel ফাইল আপলোড করুন।'
                              : 'খোঁজার শর্ত অনুযায়ী কোনো ক্লাস পাওয়া যায়নি।'}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-lg">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead className="bg-[#f7f5f0] dark:bg-slate-900 text-[11px] text-stone-600 dark:text-slate-300 border-b border-stone-200 dark:border-slate-800">
                                  <tr>
                                    <th className="py-2 px-3 font-bold w-20">ক্লাস নং</th>
                                    <th className="py-2 px-3 font-bold w-28">তারিখ</th>
                                    <th className="py-2 px-3 font-bold">
                                      ঐ দিনে ক্লাসে কী পড়ানো হবে (টপিক ও নোট)
                                    </th>
                                    <th className="py-2 px-3 font-bold w-24 text-center">অবস্থা</th>
                                    {!readOnly && (
                                      <th className="py-2 px-3 font-bold w-20 text-right">কাজ</th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                                  {classSlotRows.map(({ classNumber, item }) => {
                                    const isEditing = editingClassNo === classNumber;
                                    const hasTopic = Boolean(item && item.topic.trim().length > 0);
                                    return (
                                      <tr
                                        key={`slot-${classNumber}`}
                                        className={`transition-colors ${
                                          hasTopic
                                            ? 'hover:bg-stone-50/80 dark:hover:bg-slate-800/40'
                                            : 'bg-stone-50/40 dark:bg-slate-900/20 hover:bg-stone-50 dark:hover:bg-slate-800/30'
                                        }`}
                                      >
                                        <td className="py-2.5 px-3 font-mono font-bold tabular-nums text-[#145343] dark:text-emerald-400 whitespace-nowrap">
                                          ক্লাস #{classNumber}
                                        </td>
                                        <td className="py-2.5 px-3 font-mono tabular-nums text-stone-600 dark:text-slate-400 whitespace-nowrap">
                                          {isEditing ? (
                                            <input
                                              type="date"
                                              value={editTopicDate}
                                              onChange={e => setEditTopicDate(e.target.value)}
                                              className="px-1.5 py-1 text-[11px] bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded text-stone-900 dark:text-white"
                                            />
                                          ) : item?.date ? (
                                            <div className="flex flex-col">
                                              <span>{item.date}</span>
                                              {!isActiveAcademicClassDate({
                                                dateKey: item.date,
                                                offDateSet,
                                                calendarOverrides,
                                                workingDays: settings.workingDays as DayOfWeek[],
                                              }) && (
                                                <span className="text-[10px] font-sans font-bold text-rose-600 dark:text-rose-400">
                                                  {offDateSet.has(item.date) ? 'Off-Day (ছুটি)' : 'পরীক্ষা/বিশেষ দিন'}
                                                </span>
                                              )}
                                            </div>
                                          ) : (
                                            '—'
                                          )}
                                        </td>
                                        <td className="py-2.5 px-3">
                                          {isEditing ? (
                                            <div className="space-y-1">
                                              <input
                                                type="text"
                                                maxLength={300}
                                                autoFocus
                                                value={editTopicText}
                                                onChange={e => setEditTopicText(e.target.value)}
                                                placeholder={`ক্লাস #${classNumber}-এ কী পড়ানো হবে...`}
                                                className="w-full px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-[#145343] rounded text-stone-900 dark:text-white"
                                              />
                                              <input
                                                type="text"
                                                maxLength={200}
                                                value={editTopicNotes}
                                                onChange={e => setEditTopicNotes(e.target.value)}
                                                placeholder="নোট / বাড়ির কাজ (ঐচ্ছিক)"
                                                className="w-full px-2 py-1 text-[11px] bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded text-stone-700 dark:text-slate-300"
                                              />
                                            </div>
                                          ) : hasTopic && item ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setTopicPreviewModal({ classNumber, item })
                                              }
                                              title="সম্পূর্ণ টপিক ও এই বিষয়ের সব ক্লাসের পাঠ্যক্রম দেখতে ক্লিক করুন"
                                              className="w-full text-left group rounded-lg px-1.5 py-1 -mx-1.5 -my-1 hover:bg-[#eef5f2]/75 dark:hover:bg-emerald-950/35 transition-colors focus:outline-none focus:ring-2 focus:ring-[#145343]/40"
                                            >
                                              <div
                                                className={`font-semibold group-hover:text-[#145343] dark:group-hover:text-emerald-300 transition-colors ${
                                                  item.isCompleted
                                                    ? 'text-stone-500 dark:text-slate-400 line-through'
                                                    : 'text-stone-900 dark:text-white'
                                                }`}
                                              >
                                                {item.topic}
                                              </div>
                                              {item.notes && (
                                                <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                                                  {item.notes}
                                                </div>
                                              )}
                                              <div className="text-[10px] font-semibold text-[#145343] dark:text-emerald-400 mt-0.5 opacity-85 group-hover:opacity-100">
                                                সম্পূর্ণ টপিক ও ক্লাস তালিকা দেখুন →
                                              </div>
                                            </button>
                                          ) : readOnly ? (
                                            <span className="italic text-stone-400 text-[11px]">
                                              টপিক নির্ধারিত হয়নি
                                            </span>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingClassNo(classNumber);
                                                setEditTopicDate(item?.date || '');
                                                setEditTopicText(item?.topic || '');
                                                setEditTopicNotes(item?.notes || '');
                                              }}
                                              className="text-[11px] italic text-stone-400 hover:text-[#145343] dark:hover:text-emerald-400 transition-colors text-left"
                                            >
                                              + ক্লাস #{classNumber}-এর টপিক লিখতে ক্লিক করুন...
                                            </button>
                                          )}
                                        </td>
                                        <td className="py-2.5 px-3 text-center">
                                          {!item ? (
                                            <span className="text-[11px] text-stone-400">খালি</span>
                                          ) : readOnly ? (
                                            <span
                                              className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                                                item.isCompleted
                                                  ? 'text-[#145343] dark:text-emerald-400'
                                                  : 'text-amber-700 dark:text-amber-400'
                                              }`}
                                            >
                                              {item.isCompleted ? (
                                                <>
                                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                                  <span>সম্পন্ন</span>
                                                </>
                                              ) : (
                                                <>
                                                  <Circle className="w-3.5 h-3.5" />
                                                  <span>বাকি</span>
                                                </>
                                              )}
                                            </span>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={isSavingPlan}
                                              onClick={() => void handleToggleTopicCompleted(item.id)}
                                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                                                item.isCompleted
                                                  ? 'bg-[#eef5f2] dark:bg-emerald-950/60 text-[#145343] dark:text-emerald-300'
                                                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100'
                                              }`}
                                            >
                                              {item.isCompleted ? (
                                                <>
                                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                                  <span>সম্পন্ন</span>
                                                </>
                                              ) : (
                                                <>
                                                  <Circle className="w-3.5 h-3.5" />
                                                  <span>বাকি</span>
                                                </>
                                              )}
                                            </button>
                                          )}
                                        </td>
                                        {!readOnly && (
                                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                            {isEditing ? (
                                              <div className="inline-flex items-center gap-1">
                                                <button
                                                  type="button"
                                                  onClick={() => void handleSaveSlotEdit(classNumber)}
                                                  className="p-1 rounded bg-[#145343] text-white"
                                                  title="সংরক্ষণ"
                                                >
                                                  <Check className="w-3.5 h-3.5" />
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => setEditingClassNo(null)}
                                                  className="p-1 rounded bg-stone-200 dark:bg-slate-700 text-stone-700 dark:text-slate-200"
                                                  title="বাতিল"
                                                >
                                                  <X className="w-3.5 h-3.5" />
                                                </button>
                                              </div>
                                            ) : (
                                              <div className="inline-flex items-center gap-1">
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    setEditingClassNo(classNumber);
                                                    setEditTopicDate(item?.date || '');
                                                    setEditTopicText(item?.topic || '');
                                                    setEditTopicNotes(item?.notes || '');
                                                  }}
                                                  className="p-1 text-stone-400 hover:text-[#145343] dark:hover:text-emerald-400 rounded"
                                                  title="এডিট"
                                                >
                                                  <Edit3 className="w-3.5 h-3.5" />
                                                </button>
                                                {item && (
                                                  <button
                                                    type="button"
                                                    onClick={() => void handleDeleteTopic(item.id)}
                                                    className="p-1 text-stone-400 hover:text-rose-600 rounded"
                                                    title="মুছুন"
                                                  >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                  </button>
                                                )}
                                              </div>
                                            )}
                                          </td>
                                        )}
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>

                            {slotDisplayMode === 'slots' &&
                              activeRow.progress.total > visibleSlotLimit && (
                                <div className="flex justify-center pt-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setVisibleSlotLimit(prev =>
                                        Math.min(MAX_ANNUAL_CLASSES, prev + 60)
                                      )
                                    }
                                    className="px-3.5 py-1.5 text-xs font-semibold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/50 border border-[#bfd5cc] dark:border-emerald-800 rounded-lg hover:bg-[#dfece6]"
                                  >
                                    আরও ক্লাস স্লট দেখুন ({visibleSlotLimit} / {activeRow.progress.total})
                                  </button>
                                </div>
                              )}
                          </div>
                        )}
                      </div>

                      {/* Attached Lesson Plan Files Archive (Word / PDF / Excel) */}
                      <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-xs font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                              <FolderOpen className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                              <span>সংযুক্ত প্ল্যান ফাইল আর্কাইভ (Word / PDF / Excel)</span>
                            </h3>
                            <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                              সর্বোচ্চ 580 KB পর্যন্ত ফাইল মূল কপি হিসেবেও সংরক্ষিত থাকে; বড় ফাইল থেকেও টপিক অটো-ইমপোর্ট হয়।
                            </p>
                          </div>

                          {!readOnly && (
                            <button
                              type="button"
                              disabled={Boolean(parsingSubjectId)}
                              onClick={() => triggerSubjectFileUpload(activeRow.subjectId)}
                              className="px-3 py-1.5 text-xs font-bold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/60 hover:bg-[#dfece6] border border-[#bfd5cc] dark:border-emerald-800 rounded-lg flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                            >
                              {parsingSubjectId === activeRow.subjectId ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Upload className="w-3.5 h-3.5" />
                              )}
                              <span>ফাইল আপলোড ও পার্স</span>
                            </button>
                          )}
                        </div>

                        {(activeRow.plan?.fileRefs?.length || 0) === 0 ? (
                          <div className="py-4 px-3 rounded-lg border border-dashed border-stone-200 dark:border-slate-800 text-center text-xs text-stone-500 dark:text-slate-400">
                            এই বিষয়ের জন্য এখনো কোনো ফাইল সংযুক্ত করা হয়নি।
                          </div>
                        ) : (
                          <div className="divide-y divide-stone-100 dark:divide-slate-800 border border-stone-200 dark:border-slate-800 rounded-lg overflow-hidden">
                            {activeRow.plan!.fileRefs.map(file => {
                              const kind = getLessonPlanFileKind(file.mimeType, file.fileName);
                              const isDownloading = downloadingFileId === file.id;
                              const isConfirmingDel = confirmDeleteFileId === file.id;
                              return (
                                <div
                                  key={file.id}
                                  className="px-3 py-2.5 flex items-center justify-between gap-3 bg-white/75 dark:bg-[#0c1420]/75"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    {renderFileKindIcon(file.mimeType, file.fileName)}
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-stone-900 dark:text-white truncate">
                                        {file.fileName}
                                      </div>
                                      <div className="text-[11px] text-stone-500 dark:text-slate-400 flex items-center gap-2 font-mono tabular-nums">
                                        <span className="uppercase font-semibold">{kind}</span>
                                        <span>·</span>
                                        <span>{formatFileSize(file.fileSize)}</span>
                                        <span>·</span>
                                        <span className="font-sans truncate">
                                          {file.uploadedByName}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      disabled={isDownloading}
                                      onClick={() => void handleDownloadFile(file)}
                                      className="px-2.5 py-1.5 text-[11px] font-semibold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/60 hover:bg-[#dfece6] border border-[#bfd5cc] dark:border-emerald-800 rounded-lg flex items-center gap-1 disabled:opacity-50"
                                    >
                                      {isDownloading ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Download className="w-3.5 h-3.5" />
                                      )}
                                      <span>ডাউনলোড</span>
                                    </button>

                                    {!readOnly &&
                                      (isConfirmingDel ? (
                                        <div className="flex items-center gap-1">
                                          <button
                                            type="button"
                                            disabled={isSavingPlan}
                                            onClick={() => void handleDeleteFile(file)}
                                            className="px-2 py-1 text-[11px] font-bold text-white bg-rose-600 rounded"
                                          >
                                            মুছুন
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteFileId(null)}
                                            className="px-2 py-1 text-[11px] text-stone-600 dark:text-slate-300 bg-stone-100 dark:bg-slate-800 rounded"
                                          >
                                            না
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteFileId(file.id)}
                                          title="ফাইল মুছুন"
                                          className="p-1.5 text-stone-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Faculty Absence Records & 12-Month Calendar Heat Map */}
            <TeacherAbsenceHeatmap
              teachers={teachers}
              dailyAbsences={dailyAbsences}
              proxyLogs={proxyLogs}
              academicYear={academicYear}
              workingDays={settings.workingDays as DayOfWeek[]}
              offDates={offDates}
              readOnly={readOnly}
            />
          </>
        )}

        {/* Parsed Plan Review & Auto-Fill Confirmation Modal */}
        <AnimatePresence>
          {pendingImport && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-xs"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 16 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 12 }}
                transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                className="w-full max-w-3xl max-h-[90vh] bg-white/95 dark:bg-[#0c1420]/96 backdrop-blur-xl rounded-2xl border border-stone-200 dark:border-emerald-500/20 shadow-2xl flex flex-col overflow-hidden"
              >
                {/* Modal Header */}
                <div className="px-4 sm:px-5 py-3.5 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-[#f7f5f0]/80 dark:bg-[#08101a]/80">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
                      <h3 className="text-sm sm:text-base font-bold text-stone-900 dark:text-white truncate">
                        {pendingImport.className} · {pendingImport.subjectName} — ফাইল প্রিভিউ
                      </h3>
                    </div>
                    <p className="text-[11px] text-stone-500 dark:text-slate-400 truncate mt-0.5">
                      ফাইল: <strong>{pendingImport.file.name}</strong> (
                      {formatFileSize(pendingImport.file.size)}) · পার্সার:{' '}
                      <span className="uppercase font-mono font-semibold">
                        {pendingImport.parseSource}
                      </span>{' '}
                      · শনাক্তকৃত ক্লাস টপিক:{' '}
                      <strong className="text-[#145343] dark:text-emerald-400 font-mono">
                        {pendingImport.items.length}টি
                      </strong>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPendingImport(null)}
                    aria-label="Close preview"
                    className="p-2 text-stone-400 hover:text-stone-700 dark:hover:text-slate-200 rounded-lg"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Modal Body */}
                <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
                  {pendingImport.warnings.length > 0 && (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                      {pendingImport.warnings.map((w, idx) => (
                        <div key={idx} className="flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {pendingImport.items.length === 0 ? (
                    <div className="py-8 text-center text-xs text-stone-500 dark:text-slate-400 border border-dashed border-stone-200 dark:border-slate-800 rounded-xl space-y-2">
                      <p>
                        এই ফাইল থেকে স্বয়ংক্রিয়ভাবে সংখ্যা-ভিত্তিক কোনো টপিক সারি আলাদা করা যায়নি।
                      </p>
                      <p className="text-[11px]">
                        টিপস: Word/PDF-এ <code>1. টপিক</code> বা <code>Class 1: টপিক</code> ফরম্যাট অথবা Excel-এ <code>Class No</code> ও <code>Topic</code> কলাম ব্যবহার করুন।
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Merge Mode Selector */}
                      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#f7f5f0] dark:bg-slate-900 border border-stone-200 dark:border-slate-800">
                        <div className="text-xs font-semibold text-stone-700 dark:text-slate-200">
                          ক্লাসের ঘরে বসানোর পদ্ধতি:
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setPendingImport(p => (p ? { ...p, mergeMode: 'merge' } : null))
                            }
                            className={`px-2.5 py-1.5 text-[11px] font-bold rounded-lg border transition-colors ${
                              pendingImport.mergeMode === 'merge'
                                ? 'bg-[#145343] text-white border-[#145343]'
                                : 'bg-white dark:bg-slate-800 text-stone-700 dark:text-slate-300 border-stone-300 dark:border-slate-700'
                            }`}
                          >
                            সংখ্যা অনুযায়ী আপডেট (Merge)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingImport(p => (p ? { ...p, mergeMode: 'replace' } : null))
                            }
                            className={`px-2.5 py-1.5 text-[11px] font-bold rounded-lg border transition-colors ${
                              pendingImport.mergeMode === 'replace'
                                ? 'bg-[#145343] text-white border-[#145343]'
                                : 'bg-white dark:bg-slate-800 text-stone-700 dark:text-slate-300 border-stone-300 dark:border-slate-700'
                            }`}
                          >
                            পূর্বের সব বদলে নতুন বসান (Replace)
                          </button>
                        </div>
                      </div>

                      {/* Editable Extracted Items Table */}
                      <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-xl">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="bg-[#f7f5f0] dark:bg-slate-900 text-[11px] text-stone-600 dark:text-slate-300 border-b border-stone-200 dark:border-slate-800">
                            <tr>
                              <th className="py-2 px-2.5 font-bold w-24">ক্লাস নং (#)</th>
                              <th className="py-2 px-2.5 font-bold w-32">তারিখ</th>
                              <th className="py-2 px-2.5 font-bold">পাঠ্য টপিক</th>
                              <th className="py-2 px-2.5 font-bold w-36">নোট</th>
                              <th className="py-2 px-2.5 w-10"></th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                            {pendingImport.items.map((item, idx) => (
                              <tr key={idx}>
                                <td className="py-1.5 px-2.5">
                                  <input
                                    type="number"
                                    min={1}
                                    max={MAX_ANNUAL_CLASSES}
                                    value={item.classNumber}
                                    onChange={e =>
                                      handleUpdatePendingRow(idx, {
                                        classNumber: Math.max(1, Number(e.target.value) || 1),
                                      })
                                    }
                                    className="w-16 px-2 py-1 text-xs font-mono font-bold bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded text-[#145343] dark:text-emerald-400"
                                  />
                                </td>
                                <td className="py-1.5 px-2.5">
                                  <input
                                    type="date"
                                    value={item.date || ''}
                                    onChange={e =>
                                      handleUpdatePendingRow(idx, {
                                        date: e.target.value || undefined,
                                      })
                                    }
                                    className="w-full px-1.5 py-1 text-[11px] font-mono bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded text-stone-800 dark:text-slate-200"
                                  />
                                </td>
                                <td className="py-1.5 px-2.5">
                                  <input
                                    type="text"
                                    maxLength={300}
                                    value={item.topic}
                                    onChange={e =>
                                      handleUpdatePendingRow(idx, { topic: e.target.value })
                                    }
                                    className="w-full px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded text-stone-900 dark:text-white"
                                  />
                                </td>
                                <td className="py-1.5 px-2.5">
                                  <input
                                    type="text"
                                    maxLength={200}
                                    value={item.notes || ''}
                                    onChange={e =>
                                      handleUpdatePendingRow(idx, {
                                        notes: e.target.value || undefined,
                                      })
                                    }
                                    placeholder="ঐচ্ছিক"
                                    className="w-full px-2 py-1 text-[11px] bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded text-stone-700 dark:text-slate-300"
                                  />
                                </td>
                                <td className="py-1.5 px-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => handleRemovePendingRow(idx)}
                                    aria-label="সারি বাদ দিন"
                                    className="p-1 text-stone-400 hover:text-rose-600 rounded"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}

                  {/* Auto-Assign Dates From January's 1st Active Class Skipping Calendar Off-Days */}
                  {pendingImport.items.length > 0 && (
                    <div className="p-3 rounded-xl border border-[#bfd5cc] dark:border-emerald-800/70 bg-[#eef5f2]/65 dark:bg-emerald-950/30 text-xs space-y-2">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <label className="flex items-start sm:items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={pendingImport.autoAssignDates}
                            onChange={e =>
                              setPendingImport(p =>
                                p ? { ...p, autoAssignDates: e.target.checked } : null
                              )
                            }
                            className="w-4 h-4 mt-0.5 sm:mt-0 accent-[#145343] rounded shrink-0"
                          />
                          <span className="text-stone-800 dark:text-slate-100 font-semibold">
                            রুটিন অনুযায়ী ({activeRoutineDaysLabel}) জানুয়ারির ১ম ক্লাস ({pendingImport.importStartDate}) থেকে ক্যালেন্ডারের নিয়মিত পাঠদিবসে ({calendarStats.totalActiveClassDays} দিন) তারিখ বসান
                          </span>
                        </label>
                        {pendingImport.autoAssignDates && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[11px] text-stone-600 dark:text-slate-300">১ম ক্লাস:</span>
                            <input
                              type="date"
                              value={pendingImport.importStartDate}
                              onChange={e => {
                                const nextStart = e.target.value;
                                setPendingImport(p => {
                                  if (!p) return null;
                                  const nextDates = nextStart
                                    ? collectValidSchoolDates({
                                        startDate: nextStart,
                                        workingDays: settings.workingDays as DayOfWeek[],
                                        entries,
                                        classId: p.classId,
                                        subjectId: p.subjectId,
                                        count: p.items.length,
                                        offDates,
                                        calendarOverrides,
                                        cls: activeClass,
                                      })
                                    : [];
                                  return {
                                    ...p,
                                    importStartDate: nextStart,
                                    items:
                                      nextDates.length > 0
                                        ? p.items.map((it, idx) => ({
                                            ...it,
                                            date: nextDates[idx] || it.date,
                                          }))
                                        : p.items,
                                  };
                                });
                              }}
                              className="px-2 py-1 text-[11px] font-mono bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 rounded-lg text-stone-900 dark:text-white"
                            />
                          </div>
                        )}
                      </div>
                      {pendingImport.autoAssignDates && (
                        <label className="flex items-center gap-2 cursor-pointer text-[11px] text-stone-700 dark:text-slate-300 pl-6">
                          <input
                            type="checkbox"
                            checked={pendingImport.resetAllDatesFromStart}
                            onChange={e =>
                              setPendingImport(p =>
                                p ? { ...p, resetAllDatesFromStart: e.target.checked } : null
                              )
                            }
                            className="w-3.5 h-3.5 accent-[#145343] rounded shrink-0"
                          />
                          <span>
                            পূর্বের তারিখ পুনঃবিন্যাস করে ক্লাস #1 থেকেই ধারাবাহিক তারিখ সেট করুন
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  {/* Attach Archive Checkbox */}
                  <div className="p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 text-xs">
                    {pendingImport.canAttachArchive ? (
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={pendingImport.attachArchiveFile}
                          onChange={e =>
                            setPendingImport(p =>
                              p ? { ...p, attachArchiveFile: e.target.checked } : null
                            )
                          }
                          className="w-4 h-4 accent-[#145343] rounded"
                        />
                        <span className="text-stone-700 dark:text-slate-200 font-medium">
                          মূল {pendingImport.fileKind.toUpperCase()} ফাইলটিও এই বিষয়ের ফাইল আর্কাইভে সংযুক্ত রাখুন
                        </span>
                      </label>
                    ) : (
                      <div className="text-[11px] text-stone-500 dark:text-slate-400">
                        নোট: {pendingImport.archiveValidationError} (তবে উপরের সব টপিক সরাসরি বিষয়ের ক্লাস ঘরে সংরক্ষণ হবে)।
                      </div>
                    )}
                  </div>
                </div>

                {/* Modal Footer */}
                <div className="px-4 sm:px-5 py-3.5 border-t border-stone-200 dark:border-slate-800 flex items-center justify-end gap-2.5 bg-[#f7f5f0]/60 dark:bg-slate-900/60">
                  <button
                    type="button"
                    disabled={isApplyingImport}
                    onClick={() => setPendingImport(null)}
                    className="px-4 py-2 text-xs font-semibold text-stone-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-stone-300 dark:border-slate-700 rounded-lg hover:bg-stone-50"
                  >
                    বাতিল
                  </button>
                  <button
                    type="button"
                    disabled={
                      isApplyingImport ||
                      (pendingImport.items.length === 0 && !pendingImport.attachArchiveFile)
                    }
                    onClick={() => void handleConfirmApplyImportedPlan()}
                    className="px-4 py-2 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {isApplyingImport ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>
                      {pendingImport.items.length > 0
                        ? `সংখ্যা অনুযায়ী ঘরে বসান (${pendingImport.items.length}টি)`
                        : 'মূল ফাইলটি সংযুক্ত করুন'}
                    </span>
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Full Class Topic Reader Modal */}
        <AnimatePresence>
          {topicPreviewModal && activeRow && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setTopicPreviewModal(null)}
              className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-xs"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 14 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 10 }}
                transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                onClick={e => e.stopPropagation()}
                className="w-full max-w-2xl max-h-[88vh] bg-white/95 dark:bg-[#0c1420]/96 backdrop-blur-xl rounded-2xl border border-stone-200 dark:border-emerald-500/20 shadow-2xl flex flex-col overflow-hidden"
              >
                <div className="px-4 sm:px-5 py-3.5 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-[#f7f5f0]/80 dark:bg-[#08101a]/80">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
                      <h3 className="text-sm sm:text-base font-bold text-stone-900 dark:text-white truncate">
                        {activeClass?.name} · {activeRow.subject.name} — ক্লাস #{topicPreviewModal.classNumber}
                      </h3>
                    </div>
                    <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                      {topicPreviewModal.item.date
                        ? `তারিখ: ${topicPreviewModal.item.date}`
                        : 'তারিখ নির্ধারিত নয়'}
                      {' · '}রুটিনের দিন: {activeRoutineDaysLabel}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTopicPreviewModal(null)}
                    aria-label="বন্ধ করুন"
                    className="p-2 text-stone-400 hover:text-stone-700 dark:hover:text-slate-200 rounded-lg"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
                  <div className="p-3.5 rounded-xl bg-[#eef5f2]/75 dark:bg-emerald-950/35 border border-[#bfd5cc] dark:border-emerald-800/60 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-[#145343] dark:text-emerald-300">
                        নির্বাচিত ক্লাসের সম্পূর্ণ টপিক (#{topicPreviewModal.classNumber})
                      </span>
                      <span
                        className={`font-semibold ${
                          topicPreviewModal.item.isCompleted
                            ? 'text-[#145343] dark:text-emerald-300'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {topicPreviewModal.item.isCompleted ? 'সম্পন্ন' : 'বাকি'}
                      </span>
                    </div>
                    <p className="text-sm sm:text-base font-bold text-stone-900 dark:text-white leading-relaxed">
                      {topicPreviewModal.item.topic}
                    </p>
                    {topicPreviewModal.item.notes && (
                      <div className="pt-2 border-t border-[#bfd5cc]/70 dark:border-emerald-800/50 text-xs text-stone-700 dark:text-slate-300">
                        <span className="font-semibold">নোট / বাড়ির কাজ: </span>
                        {topicPreviewModal.item.notes}
                      </div>
                    )}
                  </div>

                  {/* Full ordered class-by-class topic list for this class & subject */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-stone-700 dark:text-slate-300">
                      <span>এই বিষয়ের সকল ক্লাসের টপিক ({activeRow.filledTopicsCount}টি)</span>
                      <span className="text-[11px] font-normal text-stone-500 dark:text-slate-400">
                        যেকোনো ক্লাসে ক্লিক করে বিস্তারিত দেখুন
                      </span>
                    </div>
                    <div className="border border-stone-200 dark:border-slate-800 rounded-xl divide-y divide-stone-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
                      {[...(activeRow.plan?.topics || [])]
                        .filter(t => t.topic.trim().length > 0)
                        .sort((a, b) => a.classNumber - b.classNumber)
                        .map(t => {
                          const isFocused = t.classNumber === topicPreviewModal.classNumber;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() =>
                                setTopicPreviewModal({ classNumber: t.classNumber, item: t })
                              }
                              className={`w-full text-left px-3 py-2.5 flex items-start gap-3 transition-colors ${
                                isFocused
                                  ? 'bg-[#eef5f2] dark:bg-emerald-950/50'
                                  : 'hover:bg-stone-50 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <span className="text-[11px] font-mono font-bold tabular-nums text-[#145343] dark:text-emerald-400 shrink-0 mt-0.5">
                                #{t.classNumber}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-stone-900 dark:text-white leading-snug">
                                  {t.topic}
                                </div>
                                {t.notes && (
                                  <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                                    {t.notes}
                                  </div>
                                )}
                              </div>
                              <div className="text-right shrink-0 text-[10px] font-mono tabular-nums text-stone-500 dark:text-slate-400">
                                <div>{t.date || '—'}</div>
                                <div
                                  className={`font-sans font-semibold ${
                                    t.isCompleted
                                      ? 'text-[#145343] dark:text-emerald-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {t.isCompleted ? 'সম্পন্ন' : 'বাকি'}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                </div>

                <div className="px-4 sm:px-5 py-3 border-t border-stone-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-[#f7f5f0]/60 dark:bg-slate-900/60">
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = topicPreviewModal;
                        setTopicPreviewModal(null);
                        setEditingClassNo(target.classNumber);
                        setEditTopicDate(target.item.date || '');
                        setEditTopicText(target.item.topic || '');
                        setEditTopicNotes(target.item.notes || '');
                      }}
                      className="px-3.5 py-1.5 text-xs font-semibold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/60 border border-[#bfd5cc] dark:border-emerald-800 rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>এডিট করুন</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTopicPreviewModal(null)}
                    className="px-4 py-1.5 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 rounded-lg"
                  >
                    বন্ধ করুন
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
};
