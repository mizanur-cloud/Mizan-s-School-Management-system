import React, { useState } from 'react';
import { BookOpenCheck, Edit2, Plus, Trash2, X } from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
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

export const ExamManagementModule: React.FC<ExamManagementModuleProps> = ({
  lang,
  exams,
  classes,
  subjects,
  gradingRules,
  academicYear,
  currentUser,
  onChanged,
  onNotice,
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [nameBn, setNameBn] = useState('');
  const [examType, setExamType] = useState<ExamType>('Half-Yearly');
  const [className, setClassName] = useState(classes[0]?.name || 'Class 1');
  const [sectionName, setSectionName] = useState('All');
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [publishDate, setPublishDate] = useState(new Date().toISOString().slice(0, 10));
  const [gradingRuleId, setGradingRuleId] = useState(gradingRules[0]?.id || 'rule-bd-standard');
  const [examSubjects, setExamSubjects] = useState<ExamSubjectConfig[]>([]);

  const seedSubjectsFromClass = (clsName: string): ExamSubjectConfig[] => {
    const cls = classes.find(c => c.name === clsName);
    if (!cls || cls.subjectRequirements.length === 0) {
      return subjects.slice(0, 5).map(s => ({
        id: s.id,
        subjectName: s.name,
        fullMarks: 100,
        passMarks: 33,
      }));
    }
    return cls.subjectRequirements.map(req => {
      const sub = subjects.find(s => s.id === req.subjectId);
      return {
        id: req.subjectId,
        subjectName: sub?.name || req.subjectId,
        fullMarks: 100,
        passMarks: 33,
      };
    });
  };

  const openCreateModal = () => {
    setEditingId(null);
    const defaultCls = classes[0]?.name || 'Class 1';
    setName(`${examType} Examination ${academicYear}`);
    setNameBn(`অর্ধবার্ষিক পরীক্ষা ${academicYear}`);
    setClassName(defaultCls);
    setSectionName('All');
    setExamSubjects(seedSubjectsFromClass(defaultCls));
    setIsModalOpen(true);
  };

  const openEditModal = (ex: ExamRecord) => {
    setEditingId(ex.id);
    setName(ex.name);
    setNameBn(ex.nameBn);
    setExamType(ex.examType);
    setClassName(ex.className);
    setSectionName(ex.sectionName);
    setStartDate(ex.startDate);
    setPublishDate(ex.publishDate);
    setGradingRuleId(ex.gradingRuleId);
    setExamSubjects(ex.subjects);
    setIsModalOpen(true);
  };

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || examSubjects.length === 0) {
      onNotice(tr(lang, 'পরীক্ষার নাম এবং কমপক্ষে ১টি বিষয় যুক্ত করুন।', 'Enter exam name and at least 1 subject.'));
      return;
    }
    const now = new Date().toISOString();
    const record: ExamRecord = {
      id: editingId || `exm-${Date.now()}`,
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
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: editingId ? 'update' : 'create',
      module: 'Examinations',
      targetId: record.id,
      summary: `${editingId ? 'Updated' : 'Created'} exam ${record.name} (${record.className})`,
    });
    setIsModalOpen(false);
    onChanged();
    onNotice(tr(lang, 'পরীক্ষার তথ্য সংরক্ষিত হয়েছে।', 'Examination saved.'));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <BookOpenCheck className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'পরীক্ষা ব্যবস্থাপনা (শ্রেণিভিত্তিক বিষয় ও নম্বর)', 'Examination Management')}</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(lang, 'বার্ষিক, অর্ধবার্ষিক, টিউটোরিয়াল, মডেল টেস্ট ও কাস্টম পরীক্ষা তৈরি করুন', 'Configure Annual, Half-Yearly, Term, Model Test & Custom exams')}
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>{tr(lang, 'নতুন পরীক্ষা তৈরি করুন', 'Create Examination')}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {exams.map(ex => (
          <div key={ex.id} className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold text-sm text-stone-900 dark:text-white">{lang === 'bn' ? ex.nameBn : ex.name}</div>
                <div className="text-stone-500 dark:text-slate-400 mt-0.5">
                  {(lang === 'bn' ? EXAM_TYPE_LABELS[ex.examType]?.bn : EXAM_TYPE_LABELS[ex.examType]?.en) || ex.examType} · {ex.className} ({ex.sectionName}) · {ex.academicYear}
                </div>
              </div>
              <div className="flex gap-1">
                <button type="button" onClick={() => openEditModal(ex)} className="p-1.5 rounded hover:bg-stone-100 text-[#145343] dark:text-emerald-400">
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await erpDb.exams.delete(ex.id);
                    onChanged();
                  }}
                  className="p-1.5 rounded hover:bg-rose-50 text-rose-600"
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
        ))}
        {exams.length === 0 && (
          <div className="md:col-span-2 lg:col-span-3 rounded-xl border border-dashed border-stone-300 dark:border-slate-700 p-8 text-center text-xs text-stone-500">
            {tr(lang, 'এখনও কোনো পরীক্ষা তৈরি করা হয়নি। "নতুন পরীক্ষা তৈরি করুন" বাটনে ক্লিক করুন।', 'No examinations created yet. Click "Create Examination" to begin.')}
          </div>
        )}
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveExam} className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex justify-between items-center border-b border-stone-200 dark:border-slate-800 pb-2">
              <h3 className="text-base font-bold">{editingId ? tr(lang, 'পরীক্ষা সম্পাদনা', 'Edit Examination') : tr(lang, 'নতুন পরীক্ষা সেটআপ', 'New Examination Setup')}</h3>
              <button type="button" onClick={() => setIsModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'পরীক্ষার ধরন', 'Exam Type')}</label>
                <select value={examType} onChange={e => setExamType(e.target.value as ExamType)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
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
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'শ্রেণি', 'Class')}</label>
                <select
                  value={className}
                  onChange={e => {
                    setClassName(e.target.value);
                    setSectionName('All');
                    if (!editingId) setExamSubjects(seedSubjectsFromClass(e.target.value));
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {classes.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'সেকশন', 'Section')}</label>
                <select value={sectionName} onChange={e => setSectionName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                  <option value="All">All Sections</option>
                  {(classes.find(c => c.name === className)?.sections || []).map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
                </select>
              </div>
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

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold">{tr(lang, 'বিষয় ও নম্বর বণ্টন', 'Subjects & Marks Distribution')}</span>
                <button
                  type="button"
                  onClick={() =>
                    setExamSubjects(prev => [
                      ...prev,
                      { id: `esub-${Date.now()}`, subjectName: 'New Subject', fullMarks: 100, passMarks: 33 },
                    ])
                  }
                  className="px-2.5 py-1 rounded bg-stone-100 dark:bg-slate-800 font-semibold"
                >
                  + {tr(lang, 'বিষয় যোগ', 'Add Subject')}
                </button>
              </div>

              <div className="space-y-2 max-h-60 overflow-y-auto">
                {examSubjects.map((sub, idx) => (
                  <div key={sub.id} className="grid grid-cols-12 gap-2 items-center bg-stone-50 dark:bg-slate-900 p-2 rounded-lg">
                    <input
                      type="text"
                      value={sub.subjectName}
                      onChange={e =>
                        setExamSubjects(prev => prev.map((x, i) => (i === idx ? { ...x, subjectName: e.target.value } : x)))
                      }
                      className="col-span-4 px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950"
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
              <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 rounded-lg border border-stone-200">{tr(lang, 'বাতিল', 'Cancel')}</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#145343] text-white font-bold">{tr(lang, 'পরীক্ষা সংরক্ষণ করুন', 'Save Examination')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
