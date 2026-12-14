import React, { useMemo, useState } from 'react';
import {
  BookOpenCheck,
  CheckCircle2,
  Edit2,
  FileSpreadsheet,
  Layers,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import {
  AutoExtractedSheetPayload,
  buildSubjectsForClassName,
  extractAutoImportSheetData,
  getPlayToTenTargetClasses,
  importPreviousAnnual2026Sheet,
  importResultSheetAuto,
} from '../services/examExcelAutoImportService';
import { syncExamToCloud } from '../services/markEntryCloudService';
import { inferSubjectCategory, isWeightedTermExam } from '../services/resultCalculator';
import {
  ErpLanguage,
  ErpUserRole,
  ExamRecord,
  ExamSubjectConfig,
  ExamType,
  GradingRuleConfig,
} from '../types';
import { SchoolClass, Subject } from '../../types';

interface ExamManagementModuleProps {
  lang: ErpLanguage;
  exams: ExamRecord[];
  classes: SchoolClass[];
  subjects: Subject[];
  gradingRules: GradingRuleConfig[];
  academicYear: string;
  currentUser: { username: string; role: ErpUserRole };
  cloudCanEdit?: boolean;
  cloudEmail?: string | null;
  cloudDisplayName?: string;
  cloudUid?: string | null;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

const EXAM_TYPES: ExamType[] = [
  'Half-Yearly',
  'Annual',
  'First Term',
  'Second Term',
  'Pre-Test',
  'Test Exam',
  'Model Test',
  'Class Test',
  'Evaluation Test',
  'Scholarship',
  'Custom',
];

const EXAM_TYPE_LABELS: Record<ExamType, { bn: string; en: string }> = {
  'Half-Yearly': { bn: 'অর্ধবার্ষিক পরীক্ষা (Half-Yearly)', en: 'Half-Yearly' },
  Annual: { bn: 'বার্ষিক পরীক্ষা (Annual)', en: 'Annual' },
  'First Term': { bn: 'প্রথম সাময়িক (First Term)', en: 'First Term' },
  'Second Term': { bn: 'দ্বিতীয় সাময়িক (Second Term)', en: 'Second Term' },
  'Pre-Test': { bn: 'প্রাক-নির্বাচনী (Pre-Test)', en: 'Pre-Test' },
  'Test Exam': { bn: 'নির্বাচনী পরীক্ষা (Test Exam)', en: 'Test Exam' },
  'Model Test': { bn: 'মডেল টেস্ট (Model Test)', en: 'Model Test' },
  'Class Test': { bn: 'শ্রেণি পরীক্ষা / সিটি (Class Test)', en: 'Class Test / CT' },
  'Evaluation Test': { bn: 'মূল্যায়ন পরীক্ষা (Evaluation)', en: 'Evaluation Test' },
  Scholarship: { bn: 'বৃত্তি পরীক্ষা (Scholarship)', en: 'Scholarship' },
  Custom: { bn: 'কাস্টম পরীক্ষা (Custom)', en: 'Custom' },
};

const WEIGHTED_SHEET_PRESET_SUBJECTS: ExamSubjectConfig[] = [
  { id: 'esub-bangla', subjectName: 'Bangla', subjectNameBn: 'বাংলা', fullMarks: 100, passMarks: 33, subjectCategory: 'main' },
  { id: 'esub-english', subjectName: 'English', subjectNameBn: 'ইংরেজি', fullMarks: 100, passMarks: 33, subjectCategory: 'main' },
  { id: 'esub-math', subjectName: 'Math', subjectNameBn: 'গণিত', fullMarks: 100, passMarks: 33, subjectCategory: 'main' },
  { id: 'esub-esgk', subjectName: 'ES & GK', subjectNameBn: 'পরিবেশ ও সাধারণ জ্ঞান', fullMarks: 100, passMarks: 33, subjectCategory: 'evaluation' },
  { id: 'esub-religion', subjectName: 'Religion', subjectNameBn: 'ধর্ম', fullMarks: 100, passMarks: 33, subjectCategory: 'evaluation' },
  { id: 'esub-arts', subjectName: 'Arts & Crafts', subjectNameBn: 'চারু ও কারুকলা', fullMarks: 100, passMarks: 33, subjectCategory: 'evaluation' },
];

export const ExamManagementModule: React.FC<ExamManagementModuleProps> = ({
  lang,
  exams,
  classes,
  subjects,
  gradingRules,
  academicYear,
  currentUser,
  cloudCanEdit = false,
  cloudEmail = null,
  cloudDisplayName = '',
  cloudUid = null,
  onChanged,
  onNotice,
}) => {
  const playToTenClasses = useMemo(() => getPlayToTenTargetClasses(classes), [classes]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creationScope, setCreationScope] = useState<'ALL_PLAY_TO_TEN' | 'SINGLE'>('ALL_PLAY_TO_TEN');
  const [subjectDistributionMode, setSubjectDistributionMode] = useState<'PER_CLASS_ROUTINE' | 'UNIFORM_LIST'>('PER_CLASS_ROUTINE');
  const [name, setName] = useState('');
  const [nameBn, setNameBn] = useState('');
  const [examType, setExamType] = useState<ExamType>('Half-Yearly');
  const [className, setClassName] = useState(playToTenClasses[0]?.name || 'Play');
  const [sectionName, setSectionName] = useState('All');
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [publishDate, setPublishDate] = useState(new Date().toISOString().slice(0, 10));
  const [gradingRuleId, setGradingRuleId] = useState(gradingRules[0]?.id || 'rule-bd-standard');
  const [examSubjects, setExamSubjects] = useState<ExamSubjectConfig[]>([]);

  // Filter state for viewing exams cleanly across Play..Ten
  const [listClassFilter, setListClassFilter] = useState<string>('All');
  const [listTypeFilter, setListTypeFilter] = useState<string>('All');

  // Optional Excel attachment inside Create/Edit modal + direct toolbar upload
  const [attachedFile, setAttachedFile] = useState<{ fileName: string; buffer: ArrayBuffer; preview: AutoExtractedSheetPayload } | null>(null);
  const [importingBusy, setImportingBusy] = useState(false);
  const [savingExam, setSavingExam] = useState(false);

  const weightedExamSelected = isWeightedTermExam({ examType });

  const seedSubjectsFromClass = (clsName: string, targetExamType: ExamType = examType): ExamSubjectConfig[] =>
    buildSubjectsForClassName({
      className: clsName,
      classes,
      subjects,
      examType: targetExamType,
    });

  const openCreateModal = () => {
    setEditingId(null);
    setCreationScope('ALL_PLAY_TO_TEN');
    setSubjectDistributionMode('PER_CLASS_ROUTINE');
    const defaultCls = playToTenClasses[0]?.name || classes[0]?.name || 'Play';
    setName(`${examType} Examination ${academicYear}`);
    setNameBn(examType === 'Annual' ? `বার্ষিক পরীক্ষা ${academicYear}` : `অর্ধবার্ষিক পরীক্ষা ${academicYear}`);
    setClassName(defaultCls);
    setSectionName('All');
    setExamSubjects(seedSubjectsFromClass('Class 4', examType));
    setAttachedFile(null);
    setIsModalOpen(true);
  };

  const openEditModal = (ex: ExamRecord) => {
    setEditingId(ex.id);
    setCreationScope('SINGLE');
    setSubjectDistributionMode('UNIFORM_LIST');
    setName(ex.name);
    setNameBn(ex.nameBn);
    setExamType(ex.examType);
    setClassName(ex.className);
    setSectionName(ex.sectionName);
    setStartDate(ex.startDate);
    setPublishDate(ex.publishDate);
    setGradingRuleId(ex.gradingRuleId);
    setExamSubjects(
      ex.subjects.map(s => ({
        ...s,
        subjectCategory: isWeightedTermExam(ex) ? inferSubjectCategory(s) : s.subjectCategory,
      }))
    );
    setAttachedFile(null);
    setIsModalOpen(true);
  };

  const handleAttachModalExcel = async (file: File) => {
    try {
      const buffer = await file.arrayBuffer();
      const fallbackCls = creationScope === 'SINGLE' ? className : 'Class 4';
      const preview = extractAutoImportSheetData(buffer, file.name, fallbackCls);
      if (preview.totalRows === 0) {
        onNotice(tr(lang, 'ফাইলটিতে কোনো শিক্ষার্থীর নম্বর বা সারি পাওয়া যায়নি।', 'No readable student rows found in sheet.'));
        return;
      }
      setAttachedFile({ fileName: file.name, buffer, preview });

      // Reflect detected subjects cleanly in the modal editor
      const nextSubs: ExamSubjectConfig[] = [];
      if (preview.isWeightedFormat) {
        preview.mainSubjects.forEach((sName, idx) =>
          nextSubs.push({
            id: `esub-xls-m-${idx}-${sName.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
            subjectName: sName,
            fullMarks: 100,
            passMarks: 33,
            subjectCategory: 'main',
          })
        );
        preview.evaluationSubjects.forEach((sName, idx) =>
          nextSubs.push({
            id: `esub-xls-e-${idx}-${sName.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
            subjectName: sName,
            fullMarks: 100,
            passMarks: 33,
            subjectCategory: 'evaluation',
          })
        );
      } else {
        preview.flatSubjects.forEach((sName, idx) =>
          nextSubs.push({
            id: `esub-xls-f-${idx}-${sName.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
            subjectName: sName,
            fullMarks: 100,
            passMarks: 33,
            subjectCategory: isWeightedTermExam({ examType: preview.inferredExamType })
              ? inferSubjectCategory({ subjectName: sName })
              : 'main',
          })
        );
      }
      if (nextSubs.length > 0) {
        setExamSubjects(nextSubs);
      }
      if (!editingId && preview.inferredExamType && preview.inferredExamType !== 'Custom') {
        setExamType(preview.inferredExamType);
        setName(`${preview.inferredExamType} Examination ${academicYear}`);
        setNameBn(
          preview.inferredExamType === 'Annual'
            ? `বার্ষিক পরীক্ষা ${academicYear}`
            : preview.inferredExamType === 'Half-Yearly'
            ? `অর্ধবার্ষিক পরীক্ষা ${academicYear}`
            : `${preview.inferredExamType} ${academicYear}`
        );
      }
      onNotice(
        tr(
          lang,
          `"${file.name}" যুক্ত হয়েছে (${preview.totalRows} জন শিক্ষার্থী ও বিষয় শনাক্ত হয়েছে) — সংরক্ষণ করলে স্বয়ংক্রিয়ভাবে ডাটা যুক্ত হবে।`,
          `Attached "${file.name}" (${preview.totalRows} students & subjects detected) — saving will auto-import all data.`
        )
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : tr(lang, 'ফাইল পড়া যায়নি।', 'Could not read Excel sheet.'));
    }
  };

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onNotice(tr(lang, 'পরীক্ষার নাম লিখুন।', 'Enter examination name.'));
      return;
    }
    if (
      (editingId || creationScope === 'SINGLE' || subjectDistributionMode === 'UNIFORM_LIST') &&
      examSubjects.length === 0
    ) {
      onNotice(tr(lang, 'কমপক্ষে ১টি বিষয় যুক্ত করুন।', 'Add at least 1 subject.'));
      return;
    }

    setSavingExam(true);
    try {
      const now = new Date().toISOString();
      const baseTs = Date.now();
      let primarySavedExam: ExamRecord | undefined;

      if (!editingId && creationScope === 'ALL_PLAY_TO_TEN') {
        const records: ExamRecord[] = playToTenClasses.map((cls, idx) => {
          const clsSubjects =
            subjectDistributionMode === 'PER_CLASS_ROUTINE'
              ? buildSubjectsForClassName({
                  className: cls.name,
                  classes,
                  subjects,
                  examType,
                  fallbackSubjects: examSubjects,
                })
              : examSubjects.map(s => ({
                  ...s,
                  subjectCategory: weightedExamSelected ? inferSubjectCategory(s) : s.subjectCategory,
                }));

          return {
            id: `exm-${baseTs}-${idx}-${cls.name.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
            name: name.trim(),
            nameBn: (nameBn || name).trim(),
            examType,
            academicYear,
            className: cls.name,
            sectionName: 'All',
            startDate,
            publishDate,
            subjects: clsSubjects,
            gradingRuleId,
            isPublished: false,
            createdAt: now,
            updatedAt: now,
          };
        });

        await erpDb.exams.bulkPut(records);
        primarySavedExam = records.find(r => r.className === 'Class 4') || records[0];

        if (cloudCanEdit && cloudEmail) {
          for (const rec of records) {
            await syncExamToCloud(rec, {
              email: cloudEmail,
              name: cloudDisplayName || currentUser.username,
            }).catch(() => {});
          }
        }

        await recordErpAudit({
          actorUsername: currentUser.username,
          actorRole: currentUser.role,
          action: 'create',
          module: 'Examinations',
          targetId: records[0]?.id,
          summary: `Created ${examType} exam "${name.trim()}" across all ${records.length} classes (Play to Class 10)`,
        });

        let autoMsg = '';
        if (attachedFile) {
          const importRes = await importResultSheetAuto({
            buffer: attachedFile.buffer,
            fileName: attachedFile.fileName,
            academicYear,
            gradingRuleId,
            preferredExamType: examType,
            preferredExamName: name.trim(),
            preferredExamNameBn: (nameBn || name).trim(),
            defaultClassName:
              attachedFile.preview.groupsByClass.length === 1
                ? attachedFile.preview.groupsByClass[0].className
                : 'Class 4',
            actor: {
              username: currentUser.username,
              role: currentUser.role,
              cloudEmail,
              cloudDisplayName,
              cloudUid,
              canCloudSync: cloudCanEdit,
            },
          });
          autoMsg = tr(
            lang,
            ` এবং শিট থেকে ${importRes.marksSaved} জনের নম্বর ও ${importRes.studentsAdded} জন নতুন শিক্ষার্থী যুক্ত হয়েছে।`,
            ` and auto-imported ${importRes.marksSaved} marks (${importRes.studentsAdded} new students).`
          );
        }

        setIsModalOpen(false);
        setAttachedFile(null);
        onChanged();
        onNotice(
          tr(
            lang,
            `Play থেকে Class 10 পর্যন্ত সকল ${records.length}টি শ্রেণির জন্য "${nameBn || name}" তৈরি হয়েছে${autoMsg}`,
            `Created "${name}" across all ${records.length} classes (Play to Ten)${autoMsg}`
          )
        );
        return;
      }

      // Single class create or edit existing
      const record: ExamRecord = {
        id: editingId || `exm-${baseTs}`,
        name: name.trim(),
        nameBn: (nameBn || name).trim(),
        examType,
        academicYear,
        className,
        sectionName,
        startDate,
        publishDate,
        subjects: examSubjects,
        gradingRuleId,
        isPublished: false,
        createdAt: now,
        updatedAt: now,
      };
      await erpDb.exams.put(record);
      primarySavedExam = record;

      if (cloudCanEdit && cloudEmail) {
        await syncExamToCloud(record, {
          email: cloudEmail,
          name: cloudDisplayName || currentUser.username,
        }).catch(() => {});
      }

      await recordErpAudit({
        actorUsername: currentUser.username,
        actorRole: currentUser.role,
        action: editingId ? 'update' : 'create',
        module: 'Examinations',
        targetId: record.id,
        summary: `${editingId ? 'Updated' : 'Created'} exam ${record.name} (${record.className})`,
      });

      let autoMsg = '';
      if (attachedFile) {
        const importRes = await importResultSheetAuto({
          buffer: attachedFile.buffer,
          fileName: attachedFile.fileName,
          academicYear,
          gradingRuleId,
          targetExam: primarySavedExam,
          defaultClassName: record.className,
          preferredExamType: examType,
          preferredExamName: record.name,
          preferredExamNameBn: record.nameBn,
          actor: {
            username: currentUser.username,
            role: currentUser.role,
            cloudEmail,
            cloudDisplayName,
            cloudUid,
            canCloudSync: cloudCanEdit,
          },
        });
        autoMsg = tr(
          lang,
          ` · ${importRes.marksSaved} জনের নম্বর ও ${importRes.studentsAdded} জন নতুন শিক্ষার্থী অটো-যুক্ত হয়েছে`,
          ` · auto-imported ${importRes.marksSaved} marks & ${importRes.studentsAdded} new students`
        );
      }

      setIsModalOpen(false);
      setAttachedFile(null);
      onChanged();
      onNotice(tr(lang, `পরীক্ষার তথ্য সংরক্ষিত হয়েছে${autoMsg}।`, `Examination saved${autoMsg}.`));
    } finally {
      setSavingExam(false);
    }
  };

  const handleDirectToolbarExcelUpload = async (file: File) => {
    setImportingBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      const res = await importResultSheetAuto({
        buffer,
        fileName: file.name,
        academicYear,
        gradingRuleId: gradingRules[0]?.id || 'rule-bd-standard',
        defaultClassName: listClassFilter !== 'All' ? listClassFilter : 'Class 4',
        actor: {
          username: currentUser.username,
          role: currentUser.role,
          cloudEmail,
          cloudDisplayName,
          cloudUid,
          canCloudSync: cloudCanEdit,
        },
      });
      onChanged();
      onNotice(
        tr(
          lang,
          `এক্সেল শিট থেকে ${res.marksSaved}টি নম্বর, ${res.studentsAdded} জন নতুন শিক্ষার্থী (${res.studentsUpdated} জন আপডেট) ও ${res.examsAffected}টি পরীক্ষা স্বয়ংক্রিয়ভাবে যুক্ত হয়েছে।`,
          `Auto-imported "${file.name}": ${res.marksSaved} marks, ${res.studentsAdded} new students (${res.studentsUpdated} updated), ${res.examsAffected} exam(s).`
        )
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : tr(lang, 'ইমপোর্ট ব্যর্থ হয়েছে।', 'Excel import failed.'));
    } finally {
      setImportingBusy(false);
    }
  };

  const handleImportPreviousCsv = async () => {
    setImportingBusy(true);
    try {
      const res = await importPreviousAnnual2026Sheet({
        academicYear,
        gradingRuleId: gradingRules[0]?.id || 'rule-bd-standard',
        defaultClassName: listClassFilter !== 'All' ? listClassFilter : 'Class 4',
        actor: {
          username: currentUser.username,
          role: currentUser.role,
          cloudEmail,
          cloudDisplayName,
          cloudUid,
          canCloudSync: cloudCanEdit,
        },
      });
      onChanged();
      onNotice(
        tr(
          lang,
          `পূর্বের আপলোডকৃত ২০২৬ বার্ষিক শিট থেকে ${res.marksSaved} জন শিক্ষার্থীর নম্বর ও তথ্য যুক্ত হয়েছে।`,
          `Imported ${res.marksSaved} students & marks from previous 2026 Annual CSV sheet (${res.matchedClassNames.join(', ')}).`
        )
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : tr(lang, 'শিট লোড করা যায়নি।', 'Failed to import previous sheet.'));
    } finally {
      setImportingBusy(false);
    }
  };

  const filteredExams = useMemo(() => {
    const classOrderMap = new Map(playToTenClasses.map((c, i) => [c.name, i]));
    return exams
      .filter(ex => {
        if (listClassFilter !== 'All' && ex.className !== listClassFilter) return false;
        if (listTypeFilter !== 'All' && ex.examType !== listTypeFilter) return false;
        return true;
      })
      .sort((a, b) => {
        const ia = classOrderMap.get(a.className) ?? 99;
        const ib = classOrderMap.get(b.className) ?? 99;
        if (ia !== ib) return ia - ib;
        return b.createdAt.localeCompare(a.createdAt);
      });
  }, [exams, listClassFilter, listTypeFilter, playToTenClasses]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <BookOpenCheck className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'পরীক্ষা ব্যবস্থাপনা (Play থেকে Class 10)', 'Examination Management (Play to Class 10)')}</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(
              lang,
              'এক ক্লিকে Play থেকে দশম শ্রেণির পরীক্ষা তৈরি করুন অথবা এক্সেল শিট আপলোড করে নম্বর ও শিক্ষার্থীর সকল তথ্য স্বয়ংক্রিয়ভাবে যোগ করুন',
              'Create examinations for all classes (Play to Ten) or upload an Excel/CSV result sheet to auto-import marks, subjects & student profiles'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={importingBusy}
            onClick={() => void handleImportPreviousCsv()}
            className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>{tr(lang, 'পূর্বের ২০২৬ শিট ইমপোর্ট (৩০ জন)', 'Load 2026 Annual Sheet (30)')}</span>
          </button>

          <label className="px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 text-[#145343] dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>{importingBusy ? tr(lang, 'ইমপোর্ট হচ্ছে...', 'Importing...') : tr(lang, 'এক্সেল শিট আপলোড (অটো-অ্যাড)', 'Upload Excel (Auto-Add)')}</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              disabled={importingBusy}
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) void handleDirectToolbarExcelUpload(f);
                e.currentTarget.value = '';
              }}
            />
          </label>

          <button
            type="button"
            onClick={openCreateModal}
            className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{tr(lang, 'নতুন পরীক্ষা তৈরি করুন', 'Create Examination')}</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      {exams.length > 0 && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-stone-600 dark:text-slate-300">{tr(lang, 'শ্রেণি:', 'Class:')}</span>
              <select
                value={listClassFilter}
                onChange={e => setListClassFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              >
                <option value="All">{tr(lang, 'সকল শ্রেণি (Play–10)', 'All Classes (Play–10)')}</option>
                {playToTenClasses.map(c => (
                  <option key={c.name} value={c.name}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-stone-600 dark:text-slate-300">{tr(lang, 'ধরন:', 'Type:')}</span>
              <select
                value={listTypeFilter}
                onChange={e => setListTypeFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              >
                <option value="All">{tr(lang, 'সকল পরীক্ষা', 'All Exam Types')}</option>
                {EXAM_TYPES.map(t => (
                  <option key={t} value={t}>
                    {lang === 'bn' ? EXAM_TYPE_LABELS[t].bn : EXAM_TYPE_LABELS[t].en}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="text-stone-500 dark:text-slate-400 tabular-nums">
            {tr(lang, 'মোট পরীক্ষা:', 'Showing:')} <strong className="text-stone-900 dark:text-white">{formatNum(filteredExams.length, lang)}</strong> / {formatNum(exams.length, lang)}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredExams.map(ex => {
          const isWeighted = isWeightedTermExam(ex);
          return (
            <div key={ex.id} className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-sm text-stone-900 dark:text-white">{lang === 'bn' ? ex.nameBn : ex.name}</div>
                  <div className="text-stone-500 dark:text-slate-400 mt-0.5">
                    {(lang === 'bn' ? EXAM_TYPE_LABELS[ex.examType]?.bn : EXAM_TYPE_LABELS[ex.examType]?.en) || ex.examType} · <strong className="text-stone-700 dark:text-slate-200">{ex.className}</strong> ({ex.sectionName}) · {ex.academicYear}
                  </div>
                  {isWeighted && (
                    <div className="text-[11px] text-[#145343] dark:text-emerald-400 font-medium mt-0.5">
                      {tr(lang, 'ফরম্যাট: ৬৫% TF + ২০ MT + ১০ CT + ৫ উপস্থিতি', 'Format: 65% TF + 20 MT + 10 CT + 5 Attendance')}
                    </div>
                  )}
                </div>
                <div className="flex gap-1">
                  <button type="button" onClick={() => openEditModal(ex)} className="p-1.5 rounded hover:bg-stone-100 dark:hover:bg-slate-800 text-[#145343] dark:text-emerald-400">
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await erpDb.exams.delete(ex.id);
                      onChanged();
                    }}
                    className="p-1.5 rounded hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-stone-600 dark:text-slate-300 border-t border-stone-100 dark:border-slate-800 pt-2">
                <div>{tr(lang, 'শুরু:', 'Start:')} <span className="font-mono">{ex.startDate}</span></div>
                <div>{tr(lang, 'প্রকাশ:', 'Publish:')} <span className="font-mono">{ex.publishDate}</span></div>
                <div>{tr(lang, 'বিষয়:', 'Subjects:')} <strong className="font-mono tabular-nums">{formatNum(ex.subjects.length, lang)}</strong></div>
                <div>{tr(lang, 'পূর্ণমান:', 'Full Marks:')} <strong className="font-mono tabular-nums">{formatNum(ex.subjects.reduce((s, x) => s + x.fullMarks, 0), lang)}</strong></div>
              </div>
            </div>
          );
        })}
        {filteredExams.length === 0 && (
          <div className="md:col-span-2 lg:col-span-3 rounded-xl border border-dashed border-stone-300 dark:border-slate-700 p-8 text-center text-xs text-stone-500">
            {tr(lang, 'কোনো পরীক্ষা পাওয়া যায়নি। "নতুন পরীক্ষা তৈরি করুন" বা "এক্সেল শিট আপলোড" বাটনে ক্লিক করুন।', 'No examinations found. Click "Create Examination" or upload an Excel result sheet to get started.')}
          </div>
        )}
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveExam} className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-3xl max-h-[92vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex justify-between items-center border-b border-stone-200 dark:border-slate-800 pb-2">
              <h3 className="text-base font-bold">{editingId ? tr(lang, 'পরীক্ষা সম্পাদনা', 'Edit Examination') : tr(lang, 'নতুন পরীক্ষা সেটআপ (সকল শ্রেণি বা একক শ্রেণি)', 'New Examination Setup')}</h3>
              <button type="button" onClick={() => setIsModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>

            {/* Scope Selector for Create Mode */}
            {!editingId && (
              <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-900/60 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-stone-800 dark:text-slate-200 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                    <span>{tr(lang, 'পরীক্ষার পরিধি (শ্রেণি নির্বাচন)', 'Target Class Scope')}</span>
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCreationScope('ALL_PLAY_TO_TEN')}
                      className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                        creationScope === 'ALL_PLAY_TO_TEN'
                          ? 'bg-[#145343] text-white'
                          : 'bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-300'
                      }`}
                    >
                      {tr(lang, `সকল শ্রেণি: Play থেকে Class 10 (${playToTenClasses.length}টি)`, `All Classes: Play to Ten (${playToTenClasses.length})`)}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreationScope('SINGLE')}
                      className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                        creationScope === 'SINGLE'
                          ? 'bg-[#145343] text-white'
                          : 'bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-300'
                      }`}
                    >
                      {tr(lang, 'একক শ্রেণি', 'Single Class')}
                    </button>
                  </div>
                </div>

                {creationScope === 'ALL_PLAY_TO_TEN' && (
                  <div className="space-y-2">
                    <div className="text-[11px] text-stone-600 dark:text-slate-300 leading-relaxed">
                      <span className="font-semibold">{tr(lang, 'অন্তর্ভুক্ত শ্রেণিসমূহ:', 'Included Classes:')}</span>{' '}
                      {playToTenClasses.map(c => c.name).join(' · ')}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px]">
                      <label className="flex items-center gap-1.5 cursor-pointer font-semibold">
                        <input
                          type="radio"
                          name="subjectDist"
                          checked={subjectDistributionMode === 'PER_CLASS_ROUTINE'}
                          onChange={() => setSubjectDistributionMode('PER_CLASS_ROUTINE')}
                        />
                        <span>{tr(lang, 'প্রতিটি শ্রেণির রুটিনের নিজস্ব বিষয় ব্যবহার করুন (সুপারিশকৃত)', "Auto-use each class's routine subjects (Recommended)")}</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer font-semibold">
                        <input
                          type="radio"
                          name="subjectDist"
                          checked={subjectDistributionMode === 'UNIFORM_LIST'}
                          onChange={() => setSubjectDistributionMode('UNIFORM_LIST')}
                        />
                        <span>{tr(lang, 'নিচের তালিকাভুক্ত বিষয়গুলো সকল শ্রেণিতে প্রয়োগ করুন', 'Apply the listed subjects below to all classes')}</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'পরীক্ষার ধরন', 'Exam Type')}</label>
                <select
                  value={examType}
                  onChange={e => {
                    const nextType = e.target.value as ExamType;
                    setExamType(nextType);
                    if (!editingId) {
                      setName(`${nextType} Examination ${academicYear}`);
                      setNameBn(
                        nextType === 'Annual'
                          ? `বার্ষিক পরীক্ষা ${academicYear}`
                          : nextType === 'Half-Yearly'
                            ? `অর্ধবার্ষিক পরীক্ষা ${academicYear}`
                            : `${nextType} ${academicYear}`
                      );
                      setExamSubjects(seedSubjectsFromClass(creationScope === 'SINGLE' ? className : 'Class 4', nextType));
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {EXAM_TYPES.map(t => (
                    <option key={t} value={t}>
                      {lang === 'bn' ? EXAM_TYPE_LABELS[t].bn : EXAM_TYPE_LABELS[t].en}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'পরীক্ষার নাম (ইংরেজি)', 'Exam Name (English)')}</label>
                <input type="text" required value={name} onChange={e => setName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'পরীক্ষার নাম (বাংলা)', 'Exam Name (Bangla)')}</label>
                <input type="text" value={nameBn} onChange={e => setNameBn(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>

              {(editingId || creationScope === 'SINGLE') && (
                <>
                  <div>
                    <label className="block font-semibold mb-1">{tr(lang, 'শ্রেণি', 'Class')}</label>
                    <select
                      value={className}
                      onChange={e => {
                        setClassName(e.target.value);
                        setSectionName('All');
                        if (!editingId) setExamSubjects(seedSubjectsFromClass(e.target.value, examType));
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {playToTenClasses.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{tr(lang, 'সেকশন', 'Section')}</label>
                    <select value={sectionName} onChange={e => setSectionName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                      <option value="All">All Sections</option>
                      {(classes.find(c => c.name === className)?.sections || []).map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
                    </select>
                  </div>
                </>
              )}

              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'গ্রেডিং নিয়ম', 'Grading Rule')}</label>
                <select value={gradingRuleId} onChange={e => setGradingRuleId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                  {gradingRules.filter(r => r.isApproved).map(r => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'পরীক্ষা শুরু', 'Start Date')}</label>
                <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'ফলাফল প্রকাশ', 'Publish Date')}</label>
                <input type="date" value={publishDate} onChange={e => setPublishDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
            </div>

            {/* Optional Excel Result Sheet Auto-Add Uploader inside Modal */}
            <div className="rounded-xl border border-dashed border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                  <span>{tr(lang, 'এক্সেল / CSV রেজাল্ট শিট যুক্ত করুন (ঐচ্ছিক অটো-ইমপোর্ট)', 'Attach Excel / CSV Sheet (Auto-Import Marks & Student Info)')}</span>
                </div>
                <div className="text-[11px] text-stone-600 dark:text-slate-300">
                  {attachedFile
                    ? tr(
                        lang,
                        `সংযুক্ত: "${attachedFile.fileName}" — ${attachedFile.preview.totalRows} জন শিক্ষার্থী ও নম্বর সেভ করার সাথেই স্বয়ংক্রিয়ভাবে যুক্ত হবে।`,
                        `Attached: "${attachedFile.fileName}" — ${attachedFile.preview.totalRows} student rows & marks will auto-import on save.`
                      )
                    : tr(
                        lang,
                        'যেকোনো রেজাল্ট শিট আপলোড করলে শিক্ষার্থীর আইডি, নাম, পিতা-মাতার নাম, সেকশন, বিষয় ও নম্বর স্বয়ংক্রিয়ভাবে ডাটাবেজে যোগ হয়ে যাবে।',
                        'Upload any Excel/CSV mark sheet to automatically add students, parent names, sections, subjects, and marks.'
                      )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {attachedFile && (
                  <button
                    type="button"
                    onClick={() => setAttachedFile(null)}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  >
                    {tr(lang, 'সরান', 'Clear')}
                  </button>
                )}
                <label className="px-3 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold cursor-pointer flex items-center gap-1.5">
                  {attachedFile ? <CheckCircle2 className="w-3.5 h-3.5" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
                  <span>{attachedFile ? tr(lang, 'ফাইল পরিবর্তন', 'Change Sheet') : tr(lang, 'শিট বেছে নিন', 'Choose Excel/CSV')}</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (f) void handleAttachModalExcel(f);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {weightedExamSelected && (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 px-3 py-2.5 text-[11px] text-emerald-900 dark:text-emerald-200">
                {tr(
                  lang,
                  'অর্ধবার্ষিক ও বার্ষিক পরীক্ষার ফরম্যাট সক্রিয়: মূল বিষয়সমূহে টার্ম ফাইনাল ৬৫% + মাসিক পরীক্ষা (৩০→২০) + ক্লাস টেস্ট (২০→১০) + উপস্থিতি (৫) = ১০০ এবং মূল্যায়ন বিষয়ে (ES & GK, Religion, Arts & Crafts) সরাসরি নম্বর ও পাস/ফেল প্রযোজ্য হবে।',
                  'Half-Yearly & Annual Weighted Format Active: Main subjects compute 65% Term Final + Monthly Test (30→20) + Class Test (20→10) + Attendance (5) = 100. Evaluation subjects (ES & GK, Religion, Arts & Crafts) use direct marks with GP/Grade/Status.'
                )}
              </div>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold">
                  {creationScope === 'ALL_PLAY_TO_TEN' && subjectDistributionMode === 'PER_CLASS_ROUTINE'
                    ? tr(lang, 'ফলব্যাক বিষয় তালিকা (যদি কোনো শ্রেণির রুটিনে বিষয় না থাকে)', 'Fallback Subject Template (Used when a class has no routine subjects)')
                    : tr(lang, 'বিষয় ও নম্বর বণ্টন', 'Subjects & Marks Distribution')}
                </span>
                <div className="flex flex-wrap gap-2">
                  {weightedExamSelected && (
                    <button
                      type="button"
                      onClick={() => {
                        setExamSubjects(WEIGHTED_SHEET_PRESET_SUBJECTS.map(s => ({ ...s })));
                        if (!editingId && creationScope === 'ALL_PLAY_TO_TEN') {
                          setSubjectDistributionMode('UNIFORM_LIST');
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-emerald-50 dark:bg-emerald-950/40 text-[#145343] dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold flex items-center gap-1"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>{tr(lang, 'রেজাল্ট শিট প্রিসেট (Bangla/Eng/Math + Eval)', 'Load Sheet Preset')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setExamSubjects(prev => [
                        ...prev,
                        {
                          id: `esub-${Date.now()}`,
                          subjectName: 'New Subject',
                          fullMarks: 100,
                          passMarks: 33,
                          subjectCategory: 'main',
                        },
                      ])
                    }
                    className="px-2.5 py-1 rounded bg-stone-100 dark:bg-slate-800 font-semibold"
                  >
                    + {tr(lang, 'বিষয় যোগ', 'Add Subject')}
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto">
                {examSubjects.map((sub, idx) => (
                  <div key={sub.id} className="grid grid-cols-12 gap-2 items-center bg-stone-50 dark:bg-slate-900 p-2 rounded-lg">
                    <input
                      type="text"
                      value={sub.subjectName}
                      onChange={e =>
                        setExamSubjects(prev => prev.map((x, i) => (i === idx ? { ...x, subjectName: e.target.value } : x)))
                      }
                      className={`${weightedExamSelected ? 'col-span-3' : 'col-span-4'} px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950`}
                    />
                    <div className="col-span-2">
                      <input
                        type="number"
                        title="Full Marks"
                        value={sub.fullMarks}
                        onChange={e =>
                          setExamSubjects(prev => prev.map((x, i) => (i === idx ? { ...x, fullMarks: Number(e.target.value) } : x)))
                        }
                        className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div className="col-span-2">
                      <input
                        type="number"
                        title="Pass Marks"
                        value={sub.passMarks}
                        onChange={e =>
                          setExamSubjects(prev => prev.map((x, i) => (i === idx ? { ...x, passMarks: Number(e.target.value) } : x)))
                        }
                        className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    {weightedExamSelected ? (
                      <div className="col-span-4">
                        <select
                          value={inferSubjectCategory(sub)}
                          onChange={e =>
                            setExamSubjects(prev =>
                              prev.map((x, i) =>
                                i === idx
                                  ? { ...x, subjectCategory: e.target.value as 'main' | 'evaluation' }
                                  : x
                              )
                            )
                          }
                          className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                        >
                          <option value="main">{tr(lang, 'মূল বিষয় (৬৫/২০/১০/৫)', 'Main (65/20/10/5)')}</option>
                          <option value="evaluation">{tr(lang, 'মূল্যায়ন (সরাসরি নম্বর)', 'Evaluation (Marks Only)')}</option>
                        </select>
                      </div>
                    ) : (
                      <label className="col-span-3 flex items-center gap-1 text-[11px]">
                        <input
                          type="checkbox"
                          checked={Boolean(sub.isOptional)}
                          onChange={e =>
                            setExamSubjects(prev => prev.map((x, i) => (i === idx ? { ...x, isOptional: e.target.checked } : x)))
                          }
                        />
                        <span>{tr(lang, 'ঐচ্ছিক (৪র্থ)', 'Optional')}</span>
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => setExamSubjects(prev => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-rose-600 flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 rounded-lg border border-stone-200 dark:border-slate-700">{tr(lang, 'বাতিল', 'Cancel')}</button>
              <button type="submit" disabled={savingExam} className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold disabled:opacity-50">
                {savingExam
                  ? tr(lang, 'সংরক্ষণ হচ্ছে...', 'Saving...')
                  : !editingId && creationScope === 'ALL_PLAY_TO_TEN'
                  ? tr(lang, `সকল শ্রেণিতে (${playToTenClasses.length}টি) তৈরি করুন`, `Create for All Classes (${playToTenClasses.length})`)
                  : tr(lang, 'পরীক্ষা সংরক্ষণ করুন', 'Save Examination')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
