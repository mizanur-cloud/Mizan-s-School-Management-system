import React, { useMemo, useRef, useState } from 'react';
import {
  LessonPlanEntry,
  LessonPlanStatus,
  SchoolClass,
  SchoolSettings,
  Subject,
} from '../types';
import {
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  CircleDashed,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  AlertTriangle,
  X,
} from 'lucide-react';
import { useViewMode } from '../context/ViewModeContext';
import { SchoolCrestLogo } from './SchoolCrestLogo';
import {
  buildClassOptionsForLessonPlan,
  computeLessonPlanSummary,
  downloadLessonPlanTemplateExcel,
  LESSON_PLAN_STATUSES,
  LessonPlanDraftInput,
  ParsedLessonPlanImportResult,
  parseLessonPlanImportFile,
  sanitizeLessonPlanDraft,
  validateSafeResourceUrl,
} from '../services/lessonPlanService';

interface AnnualLessonPlanModuleProps {
  classes: SchoolClass[];
  subjects: Subject[];
  settings: SchoolSettings;
  lessonPlans: LessonPlanEntry[];
  actorUid?: string;
  actorName: string;
  readOnly?: boolean;
  onSaveLessonPlan: (plan: LessonPlanEntry, isNew: boolean, summary: string) => Promise<void>;
  onQuickToggleStatus: (plan: LessonPlanEntry, nextStatus: LessonPlanStatus) => Promise<void>;
  onDeleteLessonPlan: (plan: LessonPlanEntry) => Promise<void>;
  onBulkImportLessonPlans: (plans: LessonPlanEntry[]) => Promise<void>;
}

const STATUS_STYLE_MAP: Record<
  LessonPlanStatus,
  { label: string; labelBn: string; cls: string; icon: React.ReactNode }
> = {
  Completed: {
    label: 'Completed',
    labelBn: 'সম্পন্ন',
    cls: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
  },
  Ongoing: {
    label: 'Ongoing',
    labelBn: 'চলমান',
    cls: 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/80',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
  },
  Upcoming: {
    label: 'Upcoming',
    labelBn: 'আসন্ন',
    cls: 'bg-stone-100 dark:bg-slate-800 text-stone-600 dark:text-slate-300 border-stone-200 dark:border-slate-700',
    icon: <CircleDashed className="w-3.5 h-3.5 shrink-0" />,
  },
};

export const AnnualLessonPlanModule: React.FC<AnnualLessonPlanModuleProps> = ({
  classes,
  subjects,
  settings,
  lessonPlans,
  actorUid = '',
  actorName,
  readOnly = false,
  onSaveLessonPlan,
  onQuickToggleStatus,
  onDeleteLessonPlan,
  onBulkImportLessonPlans,
}) => {
  const { isMobileView, isCompactMobile } = useViewMode();
  const defaultAcademicYear = settings.academicYear || String(new Date().getFullYear());

  // Filter Bar state
  const [filterYear, setFilterYear] = useState<string>(defaultAcademicYear);
  const [filterClass, setFilterClass] = useState<string>('ALL');
  const [filterSubject, setFilterSubject] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Inline UI action states
  const [statusUpdatingId, setStatusUpdatingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Add / Edit Modal state
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LessonPlanEntry | null>(null);
  const [formDraft, setFormDraft] = useState<LessonPlanDraftInput>({
    academicYear: defaultAcademicYear,
    className: classes[0]?.name || 'Play',
    subject: subjects[0]?.name || '',
    monthOrTerm: 'January / Term 1',
    sortOrder: 1,
    chapterTitle: '',
    topics: '',
    activities: '',
    plannedClasses: 6,
    status: 'Upcoming',
    resourceUrl: '',
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmittingForm, setIsSubmittingForm] = useState(false);

  // Bulk CSV/Excel Import Modal state
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [bulkResult, setBulkResult] = useState<ParsedLessonPlanImportResult | null>(null);
  const [bulkDefaultYear, setBulkDefaultYear] = useState<string>(defaultAcademicYear);
  const [bulkDefaultClass, setBulkDefaultClass] = useState<string>(classes[0]?.name || 'Class 6');
  const [bulkDefaultSubject, setBulkDefaultSubject] = useState<string>(subjects[0]?.name || 'Mathematics');
  const [isParsingBulk, setIsParsingBulk] = useState(false);
  const [isImportingBulk, setIsImportingBulk] = useState(false);
  const bulkFileInputRef = useRef<HTMLInputElement | null>(null);

  // Dropdown option lists
  const yearOptions = useMemo(() => {
    const set = new Set<string>([defaultAcademicYear, '2025', '2026', '2027']);
    lessonPlans.forEach(p => {
      if (p.academicYear) set.add(p.academicYear);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [defaultAcademicYear, lessonPlans]);

  const classOptions = useMemo(
    () => buildClassOptionsForLessonPlan(classes, lessonPlans),
    [classes, lessonPlans]
  );

  const subjectOptions = useMemo(() => {
    const set = new Set<string>();
    subjects.forEach(s => {
      if (s.name && s.id !== 'sub-block-play-nur') set.add(s.name);
    });
    lessonPlans.forEach(p => {
      if (p.subject) set.add(p.subject);
    });
    return Array.from(set);
  }, [subjects, lessonPlans]);

  // Filtered and sorted rows
  const filteredPlans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...lessonPlans]
      .filter(p => {
        if (filterYear !== 'ALL' && p.academicYear !== filterYear) return false;
        if (filterClass !== 'ALL' && p.className !== filterClass) return false;
        if (filterSubject !== 'ALL' && p.subject !== filterSubject) return false;
        if (!q) return true;
        return (
          p.chapterTitle.toLowerCase().includes(q) ||
          p.topics.toLowerCase().includes(q) ||
          p.activities.toLowerCase().includes(q) ||
          p.monthOrTerm.toLowerCase().includes(q) ||
          p.className.toLowerCase().includes(q) ||
          p.subject.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.chapterTitle.localeCompare(b.chapterTitle);
      });
  }, [lessonPlans, filterYear, filterClass, filterSubject, searchQuery]);

  const summary = useMemo(() => computeLessonPlanSummary(filteredPlans), [filteredPlans]);

  const hasActiveFilter =
    filterYear !== defaultAcademicYear ||
    filterClass !== 'ALL' ||
    filterSubject !== 'ALL' ||
    searchQuery.trim().length > 0;

  const resetFilters = () => {
    setFilterYear(defaultAcademicYear);
    setFilterClass('ALL');
    setFilterSubject('ALL');
    setSearchQuery('');
  };

  // Open Add Modal
  const openAddModal = () => {
    if (readOnly) return;
    const nextSort =
      filteredPlans.length > 0
        ? Math.max(...filteredPlans.map(p => Number(p.sortOrder) || 0)) + 1
        : 1;
    setEditingEntry(null);
    setFormDraft({
      academicYear: filterYear === 'ALL' ? defaultAcademicYear : filterYear,
      className: filterClass === 'ALL' ? (classOptions[0] || 'Play') : filterClass,
      subject: filterSubject === 'ALL' ? (subjectOptions[0] || '') : filterSubject,
      monthOrTerm: 'January / Term 1',
      sortOrder: nextSort,
      chapterTitle: '',
      topics: '',
      activities: '',
      plannedClasses: 6,
      status: 'Upcoming',
      resourceUrl: '',
    });
    setFormError(null);
    setIsFormModalOpen(true);
  };

  // Open Edit Modal
  const openEditModal = (entry: LessonPlanEntry) => {
    if (readOnly) return;
    setEditingEntry(entry);
    setFormDraft({
      id: entry.id,
      academicYear: entry.academicYear,
      className: entry.className,
      subject: entry.subject,
      monthOrTerm: entry.monthOrTerm,
      sortOrder: entry.sortOrder,
      chapterTitle: entry.chapterTitle,
      topics: entry.topics,
      activities: entry.activities,
      plannedClasses: entry.plannedClasses,
      status: entry.status,
      resourceUrl: entry.resourceUrl || '',
    });
    setFormError(null);
    setIsFormModalOpen(true);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setFormError(null);

    const validated = sanitizeLessonPlanDraft(formDraft, actorUid, actorName);
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }

    setIsSubmittingForm(true);
    try {
      const isNew = !editingEntry;
      const actionLabel = isNew ? 'নতুন ইউনিট যোগ' : 'ইউনিট আপডেট';
      await onSaveLessonPlan(
        validated.entry,
        isNew,
        `Annual Lesson Plan (${validated.entry.className} · ${validated.entry.subject}): ${validated.entry.chapterTitle} — ${actionLabel}`
      );
      setIsFormModalOpen(false);
    } catch (err: any) {
      setFormError(err?.message || 'লেসন প্ল্যান সংরক্ষণ করতে সমস্যা হয়েছে।');
    } finally {
      setIsSubmittingForm(false);
    }
  };

  const handleStatusChange = async (entry: LessonPlanEntry, nextStatus: LessonPlanStatus) => {
    if (readOnly || entry.status === nextStatus) return;
    setStatusUpdatingId(entry.id);
    try {
      await onQuickToggleStatus(entry, nextStatus);
    } finally {
      setStatusUpdatingId(null);
    }
  };

  const handleConfirmDelete = async (entry: LessonPlanEntry) => {
    if (readOnly) return;
    setDeletingId(entry.id);
    try {
      await onDeleteLessonPlan(entry);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  // Bulk import handlers
  const openBulkModal = () => {
    if (readOnly) return;
    setBulkDefaultYear(filterYear === 'ALL' ? defaultAcademicYear : filterYear);
    setBulkDefaultClass(filterClass === 'ALL' ? (classOptions[0] || 'Class 6') : filterClass);
    setBulkDefaultSubject(filterSubject === 'ALL' ? (subjectOptions[0] || 'Mathematics') : filterSubject);
    setBulkResult(null);
    setIsBulkModalOpen(true);
  };

  const handleBulkFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsParsingBulk(true);
    try {
      const res = await parseLessonPlanImportFile({
        file,
        defaultYear: bulkDefaultYear,
        defaultClass: bulkDefaultClass,
        defaultSubject: bulkDefaultSubject,
        actorUid,
        actorName,
      });
      setBulkResult(res);
    } catch {
      setBulkResult({
        validEntries: [],
        errors: ['ফাইলটি পড়তে সমস্যা হয়েছে। সঠিক .csv বা .xlsx ফাইল নির্বাচন করুন।'],
        totalRowsRead: 0,
      });
    } finally {
      setIsParsingBulk(false);
      if (bulkFileInputRef.current) {
        bulkFileInputRef.current.value = '';
      }
    }
  };

  const handleCommitBulkImport = async () => {
    if (readOnly || !bulkResult || bulkResult.validEntries.length === 0) return;
    setIsImportingBulk(true);
    try {
      await onBulkImportLessonPlans(bulkResult.validEntries);
      setIsBulkModalOpen(false);
      setBulkResult(null);
    } finally {
      setIsImportingBulk(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* A4 Academic Print Header (Visible strictly in Print / PDF output) */}
      <div className="hidden print:block pb-4 mb-4 border-b-2 border-[#145343]">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <SchoolCrestLogo className="w-12 h-12 shrink-0" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 leading-tight">
                {settings.schoolName}
              </h1>
              <p className="text-xs text-slate-600">
                {settings.schoolAddress}
                {(settings.schoolEiin || settings.schoolCode) && (
                  <>
                    {' · '}
                    {[
                      settings.schoolEiin ? `EIIN: ${settings.schoolEiin}` : '',
                      settings.schoolCode ? `School Code: ${settings.schoolCode}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </>
                )}
              </p>
            </div>
          </div>
          <div className="text-right text-xs text-slate-700 space-y-0.5">
            <div className="font-bold text-sm text-[#145343]">
              Annual Lesson Plan (বার্ষিক লেসন প্ল্যান)
            </div>
            <div>
              Academic Year: <strong>{filterYear === 'ALL' ? 'All Years' : filterYear}</strong>
              {' · '}Class: <strong>{filterClass === 'ALL' ? 'All Classes' : filterClass}</strong>
              {' · '}Subject: <strong>{filterSubject === 'ALL' ? 'All Subjects' : filterSubject}</strong>
            </div>
            <div>Principal: {settings.principalName}</div>
          </div>
        </div>
      </div>

      {/* Top Module Bar & Actions */}
      <div className="no-print bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-stone-500 dark:text-slate-400">
            <span>Annual Syllabus &amp; Lesson Plan</span>
            <span aria-hidden="true">·</span>
            <span>{readOnly ? 'Public Viewer (Read-Only)' : 'Admin Workspace'}</span>
          </div>
          <h2 className="text-base sm:text-lg font-bold text-stone-900 dark:text-white tracking-tight mt-0.5">
            বার্ষিক লেসন প্ল্যান ও পাঠ পরিকল্পনা (Annual Lesson Plan)
          </h2>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 text-xs font-semibold text-stone-700 dark:text-slate-200 bg-[#f7f5f0] dark:bg-slate-800 hover:bg-stone-200/70 dark:hover:bg-slate-700 border border-stone-200 dark:border-slate-700 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / Save PDF</span>
          </button>

          {!readOnly && (
            <>
              <button
                type="button"
                onClick={openBulkModal}
                className="px-3 py-2 text-xs font-semibold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/60 hover:bg-[#dfece6] dark:hover:bg-emerald-900/60 border border-[#bfd5cc] dark:border-emerald-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Bulk CSV/Excel Import</span>
              </button>

              <button
                type="button"
                onClick={openAddModal}
                className="px-3.5 py-2 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Lesson Plan</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filter Bar (Academic Year, Class, Subject, Live Search) */}
      <div className="no-print bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-600 dark:text-slate-300">
            <Filter className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
            <span>ফিল্টার ও অনুসন্ধান</span>
          </div>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-semibold text-[#145343] dark:text-emerald-400 hover:underline flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>ফিল্টার রিসেট</span>
            </button>
          )}
        </div>

        <div className={`grid gap-2.5 ${isMobileView ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'}`}>
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
              Academic Year (শিক্ষাবর্ষ)
            </span>
            <select
              value={filterYear}
              onChange={e => setFilterYear(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800/80 text-stone-900 dark:text-white font-medium"
            >
              <option value="ALL">All Academic Years</option>
              {yearOptions.map(yr => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
              Class (শ্রেণি: Play–Class 10)
            </span>
            <select
              value={filterClass}
              onChange={e => setFilterClass(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800/80 text-stone-900 dark:text-white font-medium"
            >
              <option value="ALL">All Classes (Play–10)</option>
              {classOptions.map(clsName => (
                <option key={clsName} value={clsName}>
                  {clsName}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
              Subject (বিষয়)
            </span>
            <select
              value={filterSubject}
              onChange={e => setFilterSubject(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800/80 text-stone-900 dark:text-white font-medium"
            >
              <option value="ALL">All Subjects</option>
              {subjectOptions.map(subName => (
                <option key={subName} value={subName}>
                  {subName}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
              Search Topics / Chapters
            </span>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="অধ্যায়, টপিক বা মাস খুঁজুন..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800/80 text-stone-900 dark:text-white placeholder:text-stone-400"
              />
            </div>
          </label>
        </div>
      </div>

      {/* Progress Summary Strip + Completion Bar */}
      <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-4 space-y-3">
        <div className={`grid gap-3 ${isMobileView ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
          <div className="p-3 rounded-lg bg-[#f7f5f0] dark:bg-slate-800/60 border border-stone-200/80 dark:border-slate-700/80">
            <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
              Total Units / Chapters
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-stone-900 dark:text-white mt-0.5">
              {summary.totalUnits}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#f7f5f0] dark:bg-slate-800/60 border border-stone-200/80 dark:border-slate-700/80">
            <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
              Total Planned Classes
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-[#145343] dark:text-emerald-400 mt-0.5">
              {summary.totalPlannedClasses}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#f7f5f0] dark:bg-slate-800/60 border border-stone-200/80 dark:border-slate-700/80">
            <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
              Completed Units
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
              {summary.completedUnits} <span className="text-xs font-normal text-stone-500">/ {summary.totalUnits}</span>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#f7f5f0] dark:bg-slate-800/60 border border-stone-200/80 dark:border-slate-700/80">
            <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
              Syllabus Progress
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-stone-900 dark:text-white mt-0.5">
              {summary.completionPercentage}%
            </div>
          </div>
        </div>

        {/* Completion Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-semibold text-stone-800 dark:text-slate-200">
              সম্পন্ন পাঠ অগ্রগতি (Completed Progress):{' '}
              <span className="font-mono tabular-nums text-[#145343] dark:text-emerald-400">
                {summary.completionPercentage}%
              </span>
            </div>
            <div className="text-[11px] text-stone-500 dark:text-slate-400 flex items-center gap-2 font-mono tabular-nums">
              <span>Completed: {summary.completedUnits}</span>
              <span aria-hidden="true">·</span>
              <span>Ongoing: {summary.ongoingUnits}</span>
              <span aria-hidden="true">·</span>
              <span>Upcoming: {summary.upcomingUnits}</span>
            </div>
          </div>
          <div className="w-full h-2.5 rounded-full bg-stone-200/80 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-[#145343] dark:bg-emerald-500 transition-all duration-200 rounded-full"
              style={{ width: `${summary.completionPercentage}%` }}
            />
          </div>
        </div>
      </div>

      {/* Empty State or Responsive Data Table / Cards */}
      {filteredPlans.length === 0 ? (
        <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-[#eef5f2] dark:bg-emerald-950/50 text-[#145343] dark:text-emerald-400 flex items-center justify-center mx-auto">
            <BookOpen className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-sm font-bold text-stone-900 dark:text-white">
              কোনো লেসন প্ল্যান এন্ট্রি পাওয়া যায়নি
            </h3>
            <p className="text-xs text-stone-500 dark:text-slate-400">
              {hasActiveFilter
                ? 'নির্বাচিত ফিল্টার বা সার্চের সাথে কোনো অধ্যায় মেলেনি। ফিল্টার পরিবর্তন করুন অথবা রিসেট করুন।'
                : 'এই শ্রেণি বা শিক্ষাবর্ষের জন্য এখনো বার্ষিক লেসন প্ল্যান যুক্ত করা হয়নি।'}
            </p>
          </div>
          {!readOnly && (
            <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
              <button
                type="button"
                onClick={openAddModal}
                className="px-3.5 py-2 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add First Lesson Plan</span>
              </button>
              <button
                type="button"
                onClick={openBulkModal}
                className="px-3.5 py-2 text-xs font-semibold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/60 border border-[#bfd5cc] dark:border-emerald-800 rounded-lg inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Bulk CSV/Excel Import</span>
              </button>
            </div>
          )}
        </div>
      ) : isMobileView ? (
        /* Mobile Touch Card List */
        <div className="space-y-3">
          {filteredPlans.map(entry => {
            const statusStyle = STATUS_STYLE_MAP[entry.status] || STATUS_STYLE_MAP.Upcoming;
            const isDeletingThis = deletingId === entry.id;
            const isConfirming = confirmDeleteId === entry.id;

            return (
              <div
                key={entry.id}
                className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono tabular-nums">#{entry.sortOrder}</span>
                      <span aria-hidden="true">·</span>
                      <span>{entry.monthOrTerm}</span>
                      <span aria-hidden="true">·</span>
                      <span>{entry.className}</span>
                      <span aria-hidden="true">·</span>
                      <span>{entry.subject}</span>
                    </div>
                    <h3 className="text-sm font-bold text-stone-900 dark:text-white leading-snug">
                      {entry.chapterTitle}
                    </h3>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-[11px] text-stone-500 dark:text-slate-400">Classes</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-[#145343] dark:text-emerald-400">
                      {entry.plannedClasses}
                    </div>
                  </div>
                </div>

                {entry.topics && (
                  <div className="text-xs text-stone-700 dark:text-slate-300 leading-relaxed">
                    <span className="font-semibold text-stone-900 dark:text-slate-100">Topics: </span>
                    {entry.topics}
                  </div>
                )}

                {entry.activities && (
                  <div className="text-xs text-stone-600 dark:text-slate-400 leading-relaxed">
                    <span className="font-semibold text-stone-800 dark:text-slate-200">Activities: </span>
                    {entry.activities}
                  </div>
                )}

                <div className="pt-2 border-t border-stone-100 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                  {readOnly ? (
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-semibold ${statusStyle.cls}`}
                    >
                      {statusStyle.icon}
                      <span>{statusStyle.label}</span>
                    </span>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={`Change status for ${entry.chapterTitle}`}
                        value={entry.status}
                        disabled={statusUpdatingId === entry.id}
                        onChange={e => handleStatusChange(entry, e.target.value as LessonPlanStatus)}
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold min-h-[36px] ${statusStyle.cls}`}
                      >
                        {LESSON_PLAN_STATUSES.map(st => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      {statusUpdatingId === entry.id && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#145343]" />
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    {entry.resourceUrl && (
                      <a
                        href={entry.resourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Download / Open Worksheet"
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold text-[#145343] dark:text-emerald-300 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 inline-flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Worksheet</span>
                      </a>
                    )}

                    {!readOnly && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(entry)}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => handleConfirmDelete(entry)}
                              className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold inline-flex items-center gap-1"
                            >
                              {isDeletingThis ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                              <span>Confirm</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[36px] px-2 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-500 dark:text-slate-300"
                              aria-label="Cancel delete"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(entry.id)}
                            className="min-h-[36px] px-2 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            aria-label="Delete lesson plan"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Desktop Responsive Data Table (Print-Friendly) */
        <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 overflow-hidden print:border-stone-300">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f7f5f0]/80 dark:bg-[#08101a]/80 border-b border-stone-200 dark:border-slate-800 text-[11px] font-bold text-stone-600 dark:text-slate-300 uppercase tracking-wide print:bg-stone-100 print:text-slate-900">
                  <th className="py-3 px-3.5 whitespace-nowrap">Month / Term</th>
                  <th className="py-3 px-3.5 min-w-[180px]">Unit / Chapter</th>
                  <th className="py-3 px-3.5 min-w-[220px]">Key Topics</th>
                  <th className="py-3 px-3.5 min-w-[180px]">Teaching Aids / Activities</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Planned Classes</th>
                  <th className="py-3 px-3.5 whitespace-nowrap">Status</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap no-print">Worksheet</th>
                  {!readOnly && (
                    <th className="py-3 px-3.5 text-right whitespace-nowrap no-print">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/80 dark:divide-slate-800 text-xs">
                {filteredPlans.map(entry => {
                  const statusStyle = STATUS_STYLE_MAP[entry.status] || STATUS_STYLE_MAP.Upcoming;
                  const isDeletingThis = deletingId === entry.id;
                  const isConfirming = confirmDeleteId === entry.id;

                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-stone-50/80 dark:hover:bg-slate-800/40 transition-colors align-top"
                    >
                      <td className="py-3 px-3.5 whitespace-nowrap">
                        <div className="font-semibold text-stone-900 dark:text-white">
                          {entry.monthOrTerm}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-stone-400 dark:text-slate-500 mt-0.5">
                          Order #{entry.sortOrder} · {entry.academicYear}
                        </div>
                      </td>

                      <td className="py-3 px-3.5">
                        <div className="font-bold text-stone-900 dark:text-white leading-snug">
                          {entry.chapterTitle}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                          {entry.className} · {entry.subject}
                        </div>
                      </td>

                      <td className="py-3 px-3.5 text-stone-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                        {entry.topics || '—'}
                      </td>

                      <td className="py-3 px-3.5 text-stone-600 dark:text-slate-400 leading-relaxed whitespace-pre-line">
                        {entry.activities || '—'}
                      </td>

                      <td className="py-3 px-3 text-right font-mono font-bold tabular-nums text-[#145343] dark:text-emerald-400 whitespace-nowrap">
                        {entry.plannedClasses}
                      </td>

                      <td className="py-3 px-3.5 whitespace-nowrap">
                        {readOnly ? (
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-semibold ${statusStyle.cls}`}
                          >
                            {statusStyle.icon}
                            <span>{statusStyle.label}</span>
                          </span>
                        ) : (
                          <>
                            <div className="no-print flex items-center gap-1.5">
                              <select
                                aria-label={`Status for ${entry.chapterTitle}`}
                                value={entry.status}
                                disabled={statusUpdatingId === entry.id}
                                onChange={e =>
                                  handleStatusChange(entry, e.target.value as LessonPlanStatus)
                                }
                                className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${statusStyle.cls}`}
                              >
                                {LESSON_PLAN_STATUSES.map(st => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                              {statusUpdatingId === entry.id && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#145343]" />
                              )}
                            </div>
                            <span
                              className={`hidden print:inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold ${statusStyle.cls}`}
                            >
                              {statusStyle.label}
                            </span>
                          </>
                        )}
                      </td>

                      <td className="py-3 px-3 text-center whitespace-nowrap no-print">
                        {entry.resourceUrl ? (
                          <a
                            href={entry.resourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Download Worksheet / PDF"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#bfd5cc] dark:border-emerald-800 bg-[#eef5f2] dark:bg-emerald-950/50 text-[#145343] dark:text-emerald-300 text-[11px] font-semibold hover:bg-[#dfece6] transition-colors"
                          >
                            <Download className="w-3 h-3" />
                            <span>Worksheet</span>
                            <ExternalLink className="w-2.5 h-2.5 opacity-75" />
                          </a>
                        ) : (
                          <span className="text-stone-300 dark:text-slate-600">—</span>
                        )}
                      </td>

                      {!readOnly && (
                        <td className="py-3 px-3.5 text-right whitespace-nowrap no-print">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(entry)}
                              title="Edit Lesson Plan"
                              className="p-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 transition-colors"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>

                            {isConfirming ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isDeletingThis}
                                  onClick={() => handleConfirmDelete(entry)}
                                  className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1"
                                >
                                  {isDeletingThis ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Check className="w-3 h-3" />
                                  )}
                                  <span>মুছুন</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="p-1 rounded-md text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800"
                                  aria-label="Cancel delete"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(entry.id)}
                                title="Delete Lesson Plan"
                                className="p-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Lesson Plan Modal */}
      {isFormModalOpen && !readOnly && (
        <div
          className={`no-print fixed inset-0 z-50 flex justify-center bg-slate-950/60 backdrop-blur-xs ${
            isCompactMobile ? 'items-end sm:items-center p-0 sm:p-3' : 'items-center p-4'
          }`}
          onClick={() => !isSubmittingForm && setIsFormModalOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className={`w-full bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden ${
              isCompactMobile
                ? `${isMobileView ? 'max-w-[430px] mx-auto' : ''} h-[92dvh] max-h-[92dvh] rounded-t-3xl sm:rounded-2xl`
                : 'max-w-2xl max-h-[90vh] rounded-2xl'
            }`}
          >
            {isCompactMobile && (
              <div className="w-10 h-1 rounded-full bg-stone-300 dark:bg-slate-700 mx-auto mt-2.5 mb-0.5 shrink-0" />
            )}

            <div
              className={`border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 ${
                isCompactMobile ? 'px-4 py-3' : 'px-5 py-4'
              }`}
            >
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-stone-900 dark:text-white truncate">
                  {editingEntry ? 'লেসন প্ল্যান এডিট করুন' : 'নতুন লেসন প্ল্যান যোগ করুন'}
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 truncate">
                  শ্রেণি, বিষয়, অধ্যায় এবং পাঠ পরিকল্পনা নির্ধারণ করুন
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isSubmittingForm && setIsFormModalOpen(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800 shrink-0"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleFormSubmit}
              className={`${isCompactMobile ? 'p-4' : 'p-5'} space-y-4 overflow-y-auto mobile-scroll-smooth flex-1`}
            >
              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className={`grid gap-3 ${isCompactMobile ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                    Academic Year *
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={formDraft.academicYear}
                    onChange={e => setFormDraft(d => ({ ...d, academicYear: e.target.value }))}
                    placeholder="2026"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                    Class (Play–10) *
                  </span>
                  <select
                    required
                    value={formDraft.className}
                    onChange={e => setFormDraft(d => ({ ...d, className: e.target.value }))}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  >
                    {classOptions.map(c => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                    Subject *
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    list="lesson-plan-subject-list"
                    value={formDraft.subject}
                    onChange={e => setFormDraft(d => ({ ...d, subject: e.target.value }))}
                    placeholder="Mathematics / বাংলা"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  />
                  <datalist id="lesson-plan-subject-list">
                    {subjectOptions.map(s => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </label>
              </div>

              <div className={`grid gap-3 ${isCompactMobile ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                    Month / Term *
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={formDraft.monthOrTerm}
                    onChange={e => setFormDraft(d => ({ ...d, monthOrTerm: e.target.value }))}
                    placeholder="January / Term 1"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                    Sort Order *
                  </span>
                  <input
                    type="number"
                    required
                    min={0}
                    max={10000}
                    value={formDraft.sortOrder}
                    onChange={e => setFormDraft(d => ({ ...d, sortOrder: Number(e.target.value) }))}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                    Planned Classes *
                  </span>
                  <input
                    type="number"
                    required
                    min={1}
                    max={500}
                    value={formDraft.plannedClasses}
                    onChange={e =>
                      setFormDraft(d => ({ ...d, plannedClasses: Number(e.target.value) }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  />
                </label>
              </div>

              <div className={`grid gap-3 ${isCompactMobile ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}>
                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                    Unit / Chapter Title *
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={200}
                    value={formDraft.chapterTitle}
                    onChange={e => setFormDraft(d => ({ ...d, chapterTitle: e.target.value }))}
                    placeholder="অধ্যায় ১: স্বাভাবিক সংখ্যা ও ভগ্নাংশ"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                    Status *
                  </span>
                  <select
                    value={formDraft.status}
                    onChange={e =>
                      setFormDraft(d => ({ ...d, status: e.target.value as LessonPlanStatus }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white font-semibold"
                  >
                    {LESSON_PLAN_STATUSES.map(st => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                  Key Topics (মূল আলোচ্য বিষয়)
                </span>
                <textarea
                  rows={3}
                  maxLength={1500}
                  value={formDraft.topics}
                  onChange={e => setFormDraft(d => ({ ...d, topics: e.target.value }))}
                  placeholder="এই অধ্যায়ের প্রধান টপিকগুলো লিখুন..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                  Teaching Aids / Activities (শিক্ষা উপকরণ ও কার্যক্রম)
                </span>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={formDraft.activities}
                  onChange={e => setFormDraft(d => ({ ...d, activities: e.target.value }))}
                  placeholder="চার্ট, বোর্ড অনুশীলন, দলীয় কাজ বা কুইজ..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                  Worksheet / PDF Link (Optional — https://)
                </span>
                <input
                  type="url"
                  maxLength={500}
                  value={formDraft.resourceUrl || ''}
                  onChange={e => setFormDraft(d => ({ ...d, resourceUrl: e.target.value }))}
                  placeholder="https://drive.google.com/..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                />
                {formDraft.resourceUrl && !validateSafeResourceUrl(formDraft.resourceUrl).ok && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">
                    শুধুমাত্র বৈধ https:// বা http:// লিংক গ্রহণযোগ্য।
                  </p>
                )}
              </label>

              <div className="pt-2 border-t border-stone-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSubmittingForm}
                  onClick={() => setIsFormModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-stone-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingForm}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {isSubmittingForm && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingEntry ? 'Save Changes' : 'Create Lesson Plan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk CSV / Excel Import Modal */}
      {isBulkModalOpen && !readOnly && (
        <div
          className={`no-print fixed inset-0 z-50 flex justify-center bg-slate-950/60 backdrop-blur-xs ${
            isCompactMobile ? 'items-end sm:items-center p-0 sm:p-3' : 'items-center p-4'
          }`}
          onClick={() => !isImportingBulk && setIsBulkModalOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className={`w-full bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden ${
              isCompactMobile
                ? `${isMobileView ? 'max-w-[430px] mx-auto' : ''} h-[92dvh] max-h-[92dvh] rounded-t-3xl sm:rounded-2xl`
                : 'max-w-3xl max-h-[90vh] rounded-2xl'
            }`}
          >
            {isCompactMobile && (
              <div className="w-10 h-1 rounded-full bg-stone-300 dark:bg-slate-700 mx-auto mt-2.5 mb-0.5 shrink-0" />
            )}

            <div
              className={`border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 ${
                isCompactMobile ? 'px-4 py-3' : 'px-5 py-4'
              }`}
            >
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-stone-900 dark:text-white truncate">
                  {isCompactMobile ? 'Bulk Excel / CSV Import' : 'Bulk CSV / Excel Import (পূর্ণ বছরের লেসন প্ল্যান আপলোড)'}
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 truncate">
                  একসাথে পুরো বছরের অধ্যায় ও টপিক আপলোড করতে .xlsx বা .csv ফাইল নির্বাচন করুন
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isImportingBulk && setIsBulkModalOpen(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800 shrink-0"
                aria-label="Close bulk import"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={`${isCompactMobile ? 'p-4' : 'p-5'} space-y-4 overflow-y-auto mobile-scroll-smooth flex-1`}>
              {/* Default fallbacks when CSV omits year/class/subject */}
              <div className={`grid gap-3 ${isCompactMobile ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                    Default Academic Year
                  </span>
                  <input
                    type="text"
                    value={bulkDefaultYear}
                    onChange={e => setBulkDefaultYear(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                    Default Class (যদি ফাইলে না থাকে)
                  </span>
                  <select
                    value={bulkDefaultClass}
                    onChange={e => setBulkDefaultClass(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  >
                    {classOptions.map(c => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-stone-500 dark:text-slate-400">
                    Default Subject (যদি ফাইলে না থাকে)
                  </span>
                  <input
                    type="text"
                    list="bulk-subject-list"
                    value={bulkDefaultSubject}
                    onChange={e => setBulkDefaultSubject(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-900 dark:text-white"
                  />
                  <datalist id="bulk-subject-list">
                    {subjectOptions.map(s => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </label>
              </div>

              <div className="p-4 rounded-xl border border-dashed border-[#bfd5cc] dark:border-emerald-800 bg-[#eef5f2]/60 dark:bg-emerald-950/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-stone-900 dark:text-white">
                    ধাপ ১: টেমপ্লেট ডাউনলোড করুন অথবা ফাইল আপলোড করুন (.xlsx / .csv)
                  </div>
                  <div className="text-[11px] text-stone-600 dark:text-slate-400">
                    কলামসমূহ: Academic Year, Class, Subject, Month / Term, Sort Order, Unit / Chapter, Key Topics, Teaching Aids / Activities, Planned Classes, Status, Resource URL
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() =>
                      void downloadLessonPlanTemplateExcel(
                        bulkDefaultYear,
                        bulkDefaultClass,
                        bulkDefaultSubject
                      )
                    }
                    className="px-3 py-2 text-xs font-semibold text-stone-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Sample Excel</span>
                  </button>

                  <label className="px-3.5 py-2 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg inline-flex items-center gap-1.5 cursor-pointer">
                    {isParsingBulk ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>Choose CSV / Excel</span>
                    <input
                      ref={bulkFileInputRef}
                      type="file"
                      accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      onChange={handleBulkFileSelect}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

              {bulkResult && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-stone-900 dark:text-white">
                      পাঠযোগ্য সারি: {bulkResult.totalRowsRead} · বৈধ এন্ট্রি: {bulkResult.validEntries.length}
                    </span>
                    {bulkResult.errors.length > 0 && (
                      <span className="text-rose-600 dark:text-rose-400 font-semibold">
                        ত্রুটি: {bulkResult.errors.length}টি
                      </span>
                    )}
                  </div>

                  {bulkResult.errors.length > 0 && (
                    <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300 space-y-1 max-h-32 overflow-y-auto">
                      {bulkResult.errors.slice(0, 10).map((err, i) => (
                        <div key={i}>{err}</div>
                      ))}
                    </div>
                  )}

                  {bulkResult.validEntries.length > 0 && (
                    <div className="border border-stone-200 dark:border-slate-800 rounded-lg overflow-hidden max-h-56 overflow-y-auto">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead className="bg-[#f7f5f0] dark:bg-slate-900 text-stone-600 dark:text-slate-300 sticky top-0">
                          <tr>
                            <th className="p-2">Class / Subject</th>
                            <th className="p-2">Month / Term</th>
                            <th className="p-2">Unit / Chapter</th>
                            <th className="p-2 text-right">Classes</th>
                            <th className="p-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                          {bulkResult.validEntries.slice(0, 50).map(item => (
                            <tr key={item.id}>
                              <td className="p-2 font-medium text-stone-800 dark:text-slate-200">
                                {item.className} · {item.subject}
                              </td>
                              <td className="p-2 text-stone-600 dark:text-slate-400">
                                {item.monthOrTerm}
                              </td>
                              <td className="p-2 font-semibold text-stone-900 dark:text-white">
                                {item.chapterTitle}
                              </td>
                              <td className="p-2 text-right font-mono tabular-nums">
                                {item.plannedClasses}
                              </td>
                              <td className="p-2">{item.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 border-t border-stone-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isImportingBulk}
                  onClick={() => setIsBulkModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-stone-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={isImportingBulk || !bulkResult || bulkResult.validEntries.length === 0}
                  onClick={handleCommitBulkImport}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isImportingBulk && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    Import {bulkResult?.validEntries.length || 0} Lesson Plans
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
