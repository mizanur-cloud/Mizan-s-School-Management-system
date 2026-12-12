import React, { useMemo, useState } from 'react';
import { saveAs } from 'file-saver';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  FileText,
  Pin,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  erpDb,
  exportCompleteErpBackup,
  FullErpBackupPayload,
  restoreCompleteErpBackup,
} from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import { autoMatchColumn, ExtractedDocumentResult, parseDocumentLocally, toAsciiDigits } from '../services/documentImportService';
import {
  exportRowsToCsv,
  exportRowsToExcel,
  exportRowsToPdf,
  exportRowsToWord,
} from '../services/erpExportService';
import { computeExamResults } from '../services/resultCalculator';
import { generateSecureQrToken } from '../../utils/qrTokenGenerator';
import { syncStudentsToServer } from '../services/qrAttendanceClient';
import {
  ErpGlobalSettings,
  ErpLanguage,
  ErpUserRole,
  ExamRecord,
  FeePaymentRecord,
  GradingRuleConfig,
  LearningEvaluationRecord,
  NoticeRecord,
  ScholarshipRecord,
  SchoolProfile,
  StaffRecord,
  StudentAttendanceRecord,
  StudentMarkEntry,
  StudentRecord,
  TeacherAttendanceRecord,
} from '../types';
import { SchoolClass } from '../../types';

/* ------------------------------------------------------------------ */
/* 1. NOTICE BOARD MODULE                                             */
/* ------------------------------------------------------------------ */
interface NoticeBoardModuleProps {
  lang: ErpLanguage;
  notices: NoticeRecord[];
  currentUsername: string;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const NoticeBoardModule: React.FC<NoticeBoardModuleProps> = ({
  lang,
  notices,
  currentUsername,
  onChanged,
  onNotice,
}) => {
  const [catFilter, setCatFilter] = useState('All');
  const [form, setForm] = useState<{
    title: string;
    titleBn: string;
    content: string;
    category: NoticeRecord['category'];
    targetAudience: NoticeRecord['targetAudience'];
    isPinned: boolean;
  }>({
    title: '',
    titleBn: '',
    content: '',
    category: 'General',
    targetAudience: 'All',
    isPinned: false,
  });

  const sortedNotices = useMemo(
    () =>
      [...notices]
        .filter(n => catFilter === 'All' || n.category === catFilter)
        .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || b.publishDate.localeCompare(a.publishDate)),
    [notices, catFilter]
  );

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.content.trim()) return;
    await erpDb.notices.put({
      id: `not-${Date.now()}`,
      title: form.title.trim(),
      titleBn: form.titleBn.trim() || form.title.trim(),
      content: form.content.trim(),
      category: form.category,
      targetAudience: form.targetAudience,
      publishDate: new Date().toISOString().slice(0, 10),
      isPinned: form.isPinned,
      createdBy: currentUsername,
      createdAt: new Date().toISOString(),
    });
    setForm({ title: '', titleBn: '', content: '', category: 'General', targetAudience: 'All', isPinned: false });
    onChanged();
    onNotice(tr(lang, 'নোটিশ প্রকাশিত হয়েছে।', 'Notice published.'));
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Bell className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'নোটিশ বোর্ড', 'Notice Board')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'পিন করা জরুরি ঘোষণা, পরীক্ষা ও ছুটির নোটিশ।', 'Pinned announcements, examination, holiday & fee notices.')}
          </p>
        </div>
        <select
          value={catFilter}
          onChange={e => setCatFilter(e.target.value)}
          className="px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          <option value="All">{tr(lang, 'সকল ক্যাটাগরি', 'All Categories')}</option>
          <option value="General">General</option>
          <option value="Exam">Exam</option>
          <option value="Holiday">Holiday</option>
          <option value="Fee">Fee</option>
          <option value="Urgent">Urgent</option>
        </select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handlePublish}
          className="lg:col-span-5 bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
        >
          <h3 className="text-sm font-bold text-stone-900 dark:text-white">
            {tr(lang, 'নতুন নোটিশ প্রকাশ', 'Publish Notice')}
          </h3>
          <input
            required
            value={form.title}
            onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
            placeholder="Title (English)"
            className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <input
            value={form.titleBn}
            onChange={e => setForm(f => ({ ...f, titleBn: e.target.value }))}
            placeholder="শিরোনাম (বাংলা)"
            className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <div className="grid grid-cols-2 gap-3">
            <select
              value={form.category}
              onChange={e => setForm(f => ({ ...f, category: e.target.value as NoticeRecord['category'] }))}
              className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="General">General</option>
              <option value="Exam">Exam</option>
              <option value="Holiday">Holiday</option>
              <option value="Fee">Fee</option>
              <option value="Urgent">Urgent</option>
            </select>
            <select
              value={form.targetAudience}
              onChange={e => setForm(f => ({ ...f, targetAudience: e.target.value as NoticeRecord['targetAudience'] }))}
              className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="All">All</option>
              <option value="Teachers">Teachers</option>
              <option value="Students & Guardians">Students & Guardians</option>
            </select>
          </div>
          <textarea
            required
            rows={4}
            value={form.content}
            onChange={e => setForm(f => ({ ...f, content: e.target.value }))}
            placeholder={tr(lang, 'নোটিশের বিস্তারিত...', 'Notice details...')}
            className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <label className="flex items-center gap-2 text-xs text-stone-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isPinned}
              onChange={e => setForm(f => ({ ...f, isPinned: e.target.checked }))}
              className="rounded text-emerald-700"
            />
            {tr(lang, 'শীর্ষে পিন করে রাখুন', 'Pin to top')}
          </label>
          <button
            type="submit"
            className="w-full py-2.5 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> {tr(lang, 'প্রকাশ করুন', 'Publish')}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-3">
          {sortedNotices.length === 0 ? (
            <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-stone-400">
              {tr(lang, 'কোনো নোটিশ পাওয়া যায়নি।', 'No notices posted yet.')}
            </div>
          ) : (
            sortedNotices.map(n => (
              <div
                key={n.id}
                className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-stone-500 flex items-center gap-2">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">{n.category}</span>
                      <span>·</span>
                      <span>{n.targetAudience}</span>
                      <span>·</span>
                      <span className="font-mono">{n.publishDate}</span>
                    </div>
                    <h4 className="font-bold text-stone-900 dark:text-white mt-0.5">
                      {lang === 'bn' ? n.titleBn || n.title : n.title}
                    </h4>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await erpDb.notices.update(n.id, { isPinned: !n.isPinned });
                        onChanged();
                      }}
                      className={`p-1.5 rounded-lg ${n.isPinned ? 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/30' : 'text-stone-400'}`}
                      title="Toggle Pin"
                    >
                      <Pin className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await erpDb.notices.delete(n.id);
                        onChanged();
                      }}
                      className="p-1.5 text-rose-600 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <p className="text-sm text-stone-600 dark:text-slate-300 whitespace-pre-line">{n.content}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 2. CENTRALIZED REPORT CENTER                                       */
/* ------------------------------------------------------------------ */
interface ReportCenterModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  students: StudentRecord[];
  staff: StaffRecord[];
  studentAttendance: StudentAttendanceRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  exams: ExamRecord[];
  marks: StudentMarkEntry[];
  gradingRules: GradingRuleConfig[];
  feePayments: FeePaymentRecord[];
  scholarships: ScholarshipRecord[];
  evaluations: LearningEvaluationRecord[];
}

type ReportKind =
  | 'students'
  | 'staff'
  | 'student_attendance'
  | 'teacher_attendance'
  | 'exam_results'
  | 'fees'
  | 'scholarships'
  | 'learning';

export const ReportCenterModule: React.FC<ReportCenterModuleProps> = ({
  lang,
  profile,
  students,
  staff,
  studentAttendance,
  teacherAttendance,
  exams,
  marks,
  gradingRules,
  feePayments,
  scholarships,
  evaluations,
}) => {
  const [kind, setKind] = useState<ReportKind>('students');
  const [classFilter, setClassFilter] = useState('All');
  const [selectedExamId, setSelectedExamId] = useState(exams[0]?.id || '');

  const classes = useMemo(() => Array.from(new Set(students.map(s => s.className))).sort(), [students]);

  const dataset = useMemo<{ title: string; headers: string[]; rows: (string | number)[][] }>(() => {
    if (kind === 'students') {
      const list = students.filter(s => classFilter === 'All' || s.className === classFilter);
      return {
        title: 'Student Information Report',
        headers: ['Student ID', 'Adm No', 'Name', 'Class', 'Section', 'Roll', 'Guardian Phone', 'Status'],
        rows: list.map(s => [s.studentId, s.admissionNo, s.nameEn, s.className, s.sectionName, s.rollNumber, s.guardianPhone, s.status]),
      };
    }
    if (kind === 'staff') {
      return {
        title: 'Teacher & Staff Report',
        headers: ['Employee ID', 'Name', 'Designation', 'Department', 'Subject', 'Mobile', 'Basic Salary', 'Status'],
        rows: staff.map(s => [s.employeeId, s.name, s.designation, s.department, s.subject, s.mobile, s.basicSalary, s.employmentStatus]),
      };
    }
    if (kind === 'student_attendance') {
      const list = studentAttendance.filter(a => classFilter === 'All' || a.className === classFilter);
      return {
        title: 'Student Attendance Summary',
        headers: ['Date', 'Class', 'Section', 'Total', 'Present', 'Late', 'Absent', 'Leave', 'Attendance %'],
        rows: list.map(a => {
          const vals = Object.values(a.records);
          const pres = vals.filter(v => v === 'Present').length;
          const late = vals.filter(v => v === 'Late').length;
          const abs = vals.filter(v => v === 'Absent').length;
          const lve = vals.filter(v => v === 'Leave').length;
          const pct = vals.length > 0 ? Math.round(((pres + late) / vals.length) * 100) : 0;
          return [a.date, a.className, a.sectionName, vals.length, pres, late, abs, lve, `${pct}%`];
        }),
      };
    }
    if (kind === 'teacher_attendance') {
      return {
        title: 'Staff Attendance Summary',
        headers: ['Date', 'Marked Count', 'Present / Late', 'Absent / Leave'],
        rows: teacherAttendance.map(a => {
          const vals = Object.values(a.records);
          const pres = vals.filter(v => v === 'Present' || v === 'Late').length;
          return [a.date, vals.length, pres, vals.length - pres];
        }),
      };
    }
    if (kind === 'exam_results') {
      const ex = exams.find(e => e.id === selectedExamId) || exams[0];
      const rule = gradingRules.find(r => r.id === ex?.gradingRuleId) || gradingRules[0];
      const computed = ex && rule ? computeExamResults(ex, students, marks, rule) : [];
      return {
        title: `Results & Merit List - ${ex?.name || 'Exam'}`,
        headers: ['Merit', 'Roll', 'Student', 'Class', 'Total', 'GPA', 'Grade', 'Status'],
        rows: computed.map(r => [r.meritPosition ?? '-', r.student.rollNumber, r.student.nameEn, r.student.className, r.totalObtained, r.gpa.toFixed(2), r.letterGrade, r.passed ? 'Pass' : 'Fail']),
      };
    }
    if (kind === 'fees') {
      return {
        title: 'Fee Collection & Due Report',
        headers: ['Receipt No', 'Date', 'Student', 'Class', 'Payable', 'Paid', 'Due', 'Method'],
        rows: feePayments.map(p => [p.receiptNo, p.paymentDate, p.studentName, p.className, p.totalPayable, p.totalPaid, p.dueAmount, p.paymentMethod]),
      };
    }
    if (kind === 'scholarships') {
      return {
        title: 'Scholarship Register Report',
        headers: ['Student', 'Class', 'Roll', 'Attendance %', 'GPA', 'Eligible', 'Amount', 'Status'],
        rows: scholarships.map(s => [s.studentName, s.className, s.rollNumber, s.attendancePercent, s.gpa, s.eligible ? 'Yes' : 'No', s.amount, s.status]),
      };
    }
    return {
      title: 'Learning Progress Report',
      headers: ['Academic Year', 'Term', 'Class', 'Student ID', 'Indicator ID', 'Grade'],
      rows: evaluations.map(e => [e.academicYear, e.term, e.className, e.studentId, e.indicatorId, e.grade]),
    };
  }, [kind, classFilter, selectedExamId, students, staff, studentAttendance, teacherAttendance, exams, marks, gradingRules, feePayments, scholarships, evaluations]);

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'কেন্দ্রীয় রিপোর্ট সেন্টার', 'Centralized Report Center')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'সব মডিউলের রিপোর্ট PDF, Word, Excel ও CSV ফরম্যাটে রপ্তানি করুন।', 'Export filtered reports across all modules in PDF, Word, Excel, and CSV.')}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => exportRowsToPdf({ fileName: dataset.title, title: `${profile.nameEn} - ${dataset.title}`, headers: dataset.headers, rows: dataset.rows, orientation: 'landscape' })}
            className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> PDF
          </button>
          <button
            type="button"
            onClick={() => exportRowsToWord({ fileName: dataset.title, title: `${profile.nameEn} - ${dataset.title}`, headers: dataset.headers, rows: dataset.rows })}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700"
          >
            Word
          </button>
          <button
            type="button"
            onClick={() => exportRowsToExcel(dataset.title, 'Report', dataset.headers, dataset.rows)}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700"
          >
            Excel
          </button>
          <button
            type="button"
            onClick={() => exportRowsToCsv(dataset.title, dataset.headers, dataset.rows)}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700"
          >
            CSV
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <select
          value={kind}
          onChange={e => setKind(e.target.value as ReportKind)}
          className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          <option value="students">{tr(lang, 'শিক্ষার্থী রিপোর্ট', 'Student Information')}</option>
          <option value="staff">{tr(lang, 'শিক্ষক ও স্টাফ রিপোর্ট', 'Teacher & Staff')}</option>
          <option value="student_attendance">{tr(lang, 'শিক্ষার্থী উপস্থিতি', 'Student Attendance')}</option>
          <option value="teacher_attendance">{tr(lang, 'শিক্ষক উপস্থিতি', 'Teacher Attendance')}</option>
          <option value="exam_results">{tr(lang, 'পরীক্ষার ফলাফল ও মেধাতালিকা', 'Results & Merit List')}</option>
          <option value="fees">{tr(lang, 'ফি ও বকেয়া রিপোর্ট', 'Fee & Dues')}</option>
          <option value="scholarships">{tr(lang, 'বৃত্তি রেজিস্টার', 'Scholarship Register')}</option>
          <option value="learning">{tr(lang, 'শিখন অগ্রগতি', 'Learning Progress')}</option>
        </select>

        {(kind === 'students' || kind === 'student_attendance') && (
          <select
            value={classFilter}
            onChange={e => setClassFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="All">{tr(lang, 'সকল শ্রেণি', 'All Classes')}</option>
            {classes.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        )}

        {kind === 'exam_results' && (
          <select
            value={selectedExamId}
            onChange={e => setSelectedExamId(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {exams.map(e => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>
        )}

        <span className="ml-auto text-xs text-stone-500 font-mono tabular-nums">
          {formatNum(dataset.rows.length, lang)} {tr(lang, 'টি সারি', 'rows')}
        </span>
      </div>

      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-stone-200 dark:border-slate-800 text-left uppercase text-stone-500">
              {dataset.headers.map(h => (
                <th key={h} className="py-2.5 px-3">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {dataset.rows.slice(0, 100).map((row, idx) => (
              <tr key={idx} className="border-b border-stone-100 dark:border-slate-800/70">
                {row.map((cell, cIdx) => (
                  <td key={cIdx} className="py-2 px-3">{String(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 3. DOCUMENT IMPORT CENTER (7-STEP LOCAL WORKFLOW)                  */
/* ------------------------------------------------------------------ */
interface DocumentCenterModuleProps {
  lang: ErpLanguage;
  academicYear: string;
  classes?: SchoolClass[];
  currentUsername: string;
  currentRole: ErpUserRole;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const DocumentCenterModule: React.FC<DocumentCenterModuleProps> = ({
  lang,
  academicYear,
  classes = [],
  currentUsername,
  currentRole,
  onChanged,
  onNotice,
}) => {
  const [extracted, setExtracted] = useState<ExtractedDocumentResult | null>(null);
  const [targetEntity, setTargetEntity] = useState<'students' | 'staff' | 'notices'>('students');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [fallbackClass, setFallbackClass] = useState<string>(() => {
    const classSix = classes.find(c => /class\s*6/i.test(c.name));
    return classSix?.name || classes[0]?.name || 'Class 6';
  });
  const [fallbackSection, setFallbackSection] = useState<string>('A');
  const [classRuleMode, setClassRuleMode] = useState<'fallback' | 'override_all'>('fallback');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);

  const classOptions = useMemo(() => {
    const names = classes.map(c => c.name);
    if (names.length > 0) return Array.from(new Set(names));
    return ['Play', 'Nursery', 'KG', 'Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5', 'Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10'];
  }, [classes]);

  const missingClassRowsCount = useMemo(() => {
    if (!extracted || targetEntity !== 'students') return 0;
    const classCol = mapping.className;
    if (!classCol) return extracted.rows.length;
    return extracted.rows.filter(r => !(r[classCol] || '').trim()).length;
  }, [extracted, targetEntity, mapping.className]);

  const targetFields = useMemo(() => {
    if (targetEntity === 'students') {
      return [
        { key: 'studentId', label: 'Student ID', required: false, hints: ['student id', 'studentid', 'id'] },
        { key: 'admissionNo', label: 'Admission No', required: false, hints: ['admission', 'adm'] },
        { key: 'nameEn', label: 'Student Name (EN)', required: true, hints: ['name', 'student', 'student name'] },
        { key: 'nameBn', label: 'Student Name (BN)', required: false, hints: ['bangla', 'নাম'] },
        { key: 'className', label: 'Class', required: true, hints: ['class', 'grade', 'শ্রেণি'] },
        { key: 'sectionName', label: 'Section', required: false, hints: ['section', 'sec', 'শাখা'] },
        { key: 'rollNumber', label: 'Roll', required: true, hints: ['roll', 'রোল'] },
        { key: 'fatherName', label: 'Father Name', required: false, hints: ['father', 'পিতা'] },
        { key: 'motherName', label: 'Mother Name', required: false, hints: ['mother', 'মাতা'] },
        { key: 'guardianPhone', label: 'Mobile', required: false, hints: ['phone', 'mobile', 'মোবাইল'] },
        { key: 'photoRef', label: 'Photo File / URL', required: false, hints: ['photo', 'picture', 'image', 'ছবি'] },
      ];
    }
    if (targetEntity === 'staff') {
      return [
        { key: 'name', label: 'Staff Name', required: true, hints: ['name', 'teacher', 'staff'] },
        { key: 'designation', label: 'Designation', required: false, hints: ['designation', 'post', 'role'] },
        { key: 'subject', label: 'Subject', required: false, hints: ['subject', 'বিষয়'] },
        { key: 'mobile', label: 'Mobile', required: false, hints: ['mobile', 'phone'] },
      ];
    }
    return [
      { key: 'title', label: 'Notice Title', required: true, hints: ['title', 'subject', 'extracted line'] },
      { key: 'content', label: 'Notice Content', required: true, hints: ['content', 'body', 'details', 'extracted line'] },
    ];
  }, [targetEntity]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await parseDocumentLocally(file);
      setExtracted(res);
      setConfirmed(false);

      const auto: Record<string, string> = {};
      targetFields.forEach(tf => {
        auto[tf.key] = autoMatchColumn(res.headers, tf.hints);
      });
      setMapping(auto);

      const errs: string[] = [];
      if (res.rows.length === 0) {
        errs.push(tr(lang, 'ফাইলে সরাসরি ইমপোর্টযোগ্য কোনো সারণি (Table) পাওয়া যায়নি।', 'No tabular rows extracted from this file.'));
      }
      setValidationErrors(errs);
    } catch (err) {
      onNotice((err as Error).message);
    }
  };

  const handleImportConfirmed = async () => {
    if (!extracted || !confirmed) return;
    const now = new Date().toISOString();

    if (targetEntity === 'students') {
      const records: StudentRecord[] = extracted.rows
        .filter(r => (mapping.nameEn ? r[mapping.nameEn] : ''))
        .map((r, idx) => {
          const photoVal = (mapping.photoRef && r[mapping.photoRef]?.trim()) || '';
          const isDirectImg = photoVal.startsWith('data:image/') || /^https?:\/\//i.test(photoVal);
          return {
            id: `stu-imp-${Date.now()}-${idx}`,
            studentId: (mapping.studentId && r[mapping.studentId]?.trim()) || `STU-${Date.now().toString().slice(-4)}-${idx + 1}`,
            admissionNo: (mapping.admissionNo && r[mapping.admissionNo]?.trim()) || `ADM-${Date.now().toString().slice(-4)}-${idx + 1}`,
            nameEn: r[mapping.nameEn] || 'Unnamed',
            nameBn: (mapping.nameBn && r[mapping.nameBn]) || r[mapping.nameEn] || 'নামহীন',
            fatherName: (mapping.fatherName && r[mapping.fatherName]) || '',
            motherName: (mapping.motherName && r[mapping.motherName]) || '',
            guardianName: (mapping.fatherName && r[mapping.fatherName]) || '',
            guardianPhone: toAsciiDigits((mapping.guardianPhone && r[mapping.guardianPhone]) || ''),
            guardianRelation: 'Father',
            dob: '',
            gender: 'Male',
            presentAddress: '',
            permanentAddress: '',
            className:
              classRuleMode === 'override_all'
                ? fallbackClass
                : (mapping.className && r[mapping.className]?.trim()) || fallbackClass,
            sectionName:
              classRuleMode === 'override_all'
                ? fallbackSection
                : (mapping.sectionName && r[mapping.sectionName]?.trim()) || fallbackSection,
            rollNumber: toAsciiDigits((mapping.rollNumber && r[mapping.rollNumber]) || String(idx + 1)),
            academicYear,
            admissionDate: now.slice(0, 10),
            status: 'Active',
            photoDataUrl: isDirectImg ? photoVal : undefined,
            photoFileName: !isDirectImg && photoVal ? photoVal : undefined,
            createdAt: now,
            updatedAt: now,
            qrToken: generateSecureQrToken(),
            qrTokenVersion: 1,
            qrTokenStatus: 'active',
            qrTokenGeneratedAt: now,
          };
        });
      await erpDb.students.bulkPut(records);
      void syncStudentsToServer(records);
      await recordErpAudit({
        actorUsername: currentUsername,
        actorRole: currentRole,
        action: 'import',
        module: 'document-center',
        summary: `Imported ${records.length} students with QR tokens from ${extracted.fileName}`,
      });
      onChanged();
      onNotice(tr(lang, `${records.length} জন শিক্ষার্থী ইমপোর্ট সম্পন্ন।`, `Imported ${records.length} student records.`));
    } else if (targetEntity === 'staff') {
      const records: StaffRecord[] = extracted.rows
        .filter(r => (mapping.name ? r[mapping.name] : ''))
        .map((r, idx) => ({
          id: `stf-imp-${Date.now()}-${idx}`,
          employeeId: `EMP-${Date.now().toString().slice(-4)}-${idx + 1}`,
          name: r[mapping.name] || 'Staff',
          designation: (mapping.designation && r[mapping.designation]) || 'Assistant Teacher',
          department: 'Academic',
          subject: (mapping.subject && r[mapping.subject]) || '',
          mobile: (mapping.mobile && r[mapping.mobile]) || '',
          joiningDate: now.slice(0, 10),
          address: '',
          qualification: '',
          employmentStatus: 'Active',
          basicSalary: 18000,
          createdAt: now,
          updatedAt: now,
        }));
      await erpDb.staff.bulkPut(records);
      onChanged();
      onNotice(tr(lang, `${records.length} জন শিক্ষক/স্টাফ ইমপোর্ট সম্পন্ন।`, `Imported ${records.length} staff records.`));
    } else {
      const records: NoticeRecord[] = extracted.rows.map((r, idx) => ({
        id: `not-imp-${Date.now()}-${idx}`,
        title: (mapping.title && r[mapping.title]) || extracted.fileName,
        titleBn: (mapping.title && r[mapping.title]) || extracted.fileName,
        content: (mapping.content && r[mapping.content]) || Object.values(r).join(' '),
        category: 'General',
        targetAudience: 'All',
        publishDate: now.slice(0, 10),
        isPinned: false,
        createdBy: currentUsername,
        createdAt: now,
      }));
      await erpDb.notices.bulkPut(records);
      onChanged();
      onNotice(tr(lang, `${records.length}টি নোটিশ ইমপোর্ট সম্পন্ন।`, `Imported ${records.length} notices.`));
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'ডকুমেন্ট ইমপোর্ট সেন্টার (১০০% অফলাইন)', 'Offline Document Import Center')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'Excel, CSV, Word (.docx), PDF এবং ছবি প্রিভিউ, বিশ্লেষণ, কলাম ম্যাপিং ও যাচাইকরণের পর ইমপোর্ট।', 'Upload Excel, CSV, Word, PDF, or Images: Preview → Extract → Map Columns → Validate → Confirm Import.')}
          </p>
        </div>

        <label className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer flex items-center gap-1.5">
          <Upload className="w-4 h-4" />
          {tr(lang, 'ফাইল নির্বাচন করুন', 'Upload File')}
          <input
            type="file"
            accept=".xlsx,.xls,.csv,.docx,.pdf,.jpg,.jpeg,.png,.webp"
            className="sr-only"
            onChange={handleFileUpload}
          />
        </label>
      </div>

      {extracted && (
        <div className="space-y-5">
          {/* Step 1 & 2: File Info & Preview */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-2 text-xs">
              <div className="text-sm font-bold text-stone-900 dark:text-white">
                {tr(lang, '১. ফাইলের তথ্য ও সতর্কতা', '1. File Information & Validation')}
              </div>
              <div><strong>File:</strong> {extracted.fileName}</div>
              <div><strong>Type:</strong> {extracted.fileType.toUpperCase()}</div>
              <div><strong>Size:</strong> {Math.round(extracted.fileSize / 1024)} KB</div>
              <div><strong>Rows Extracted:</strong> <span className="font-mono">{extracted.rows.length}</span></div>
              {[...extracted.warnings, ...validationErrors].map((w, i) => (
                <div key={i} className="p-2 rounded bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300">
                  {w}
                </div>
              ))}
            </div>

            <div className="lg:col-span-7 bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="text-sm font-bold text-stone-900 dark:text-white">
                {tr(lang, '২. কলাম ম্যাপিং ও গন্তব্য মডিউল', '2. Target Module & Column Mapping')}
              </div>
              <select
                value={targetEntity}
                onChange={e => setTargetEntity(e.target.value as 'students' | 'staff' | 'notices')}
                className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="students">{tr(lang, 'শিক্ষার্থী ডাটাবেস', 'Students Database')}</option>
                <option value="staff">{tr(lang, 'শিক্ষক ও স্টাফ', 'Staff Directory')}</option>
                <option value="notices">{tr(lang, 'নোটিশ বোর্ড', 'Notice Board')}</option>
              </select>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                {targetFields.map(tf => (
                  <label key={tf.key} className="block">
                    <span className="text-stone-500">
                      {tf.label} {tf.required ? '*' : ''}
                    </span>
                    <select
                      value={mapping[tf.key] || ''}
                      onChange={e => setMapping(m => ({ ...m, [tf.key]: e.target.value }))}
                      className="w-full mt-1 px-2.5 py-1.5 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="">-- {tr(lang, 'নির্বাচন করুন', 'Unmapped')} --</option>
                      {extracted.headers.map(h => (
                        <option key={h} value={h}>{h}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>

              {targetEntity === 'students' && (
                <div className="pt-3 border-t border-stone-200 dark:border-slate-800 space-y-2.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="block">
                      <span className="text-stone-500 font-semibold">
                        {tr(lang, 'গন্তব্য / ফলব্যাক শ্রেণি', 'Target / Fallback Class')}
                      </span>
                      <select
                        value={fallbackClass}
                        onChange={e => setFallbackClass(e.target.value)}
                        className="w-full mt-1 px-2.5 py-1.5 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                      >
                        {classOptions.map(c => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="text-stone-500 font-semibold">
                        {tr(lang, 'গন্তব্য / ফলব্যাক সেকশন', 'Target / Fallback Section')}
                      </span>
                      <select
                        value={fallbackSection}
                        onChange={e => setFallbackSection(e.target.value)}
                        className="w-full mt-1 px-2.5 py-1.5 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                      >
                        {['A', 'B', 'C', 'D'].map(sec => (
                          <option key={sec} value={sec}>{sec}</option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="text-stone-500 font-semibold">
                        {tr(lang, 'শ্রেণি প্রয়োগের নিয়ম', 'Class Rule')}
                      </span>
                      <select
                        value={classRuleMode}
                        onChange={e => setClassRuleMode(e.target.value as 'fallback' | 'override_all')}
                        className="w-full mt-1 px-2.5 py-1.5 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                      >
                        <option value="fallback">
                          {tr(lang, 'খালি থাকলে গন্তব্য শ্রেণি দিন', 'Use Target Class when blank')}
                        </option>
                        <option value="override_all">
                          {tr(lang, 'সব শিক্ষার্থীকে গন্তব্য শ্রেণিতে দিন', 'Force Target Class for all rows')}
                        </option>
                      </select>
                    </label>
                  </div>

                  {missingClassRowsCount > 0 && classRuleMode === 'fallback' && (
                    <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {tr(
                          lang,
                          `${formatNum(missingClassRowsCount, lang)}টি সারিতে "Class" পাওয়া যায়নি বা খালি আছে — সেগুলো "${fallbackClass}" (${fallbackSection}) শ্রেণিতে যোগ হবে। ইমপোর্টের আগে সঠিক গন্তব্য শ্রেণি নিশ্চিত করুন।`,
                          `${missingClassRowsCount} row(s) have missing/blank Class values and will be imported into "${fallbackClass}" (${fallbackSection}). Verify Target Class before importing.`
                        )}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Preview area */}
          {extracted.previewImageUrl && extracted.fileType === 'image' && (
            <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 text-center">
              <img src={extracted.previewImageUrl} alt={extracted.fileName} className="max-h-80 mx-auto rounded" />
            </div>
          )}

          {extracted.rows.length > 0 && (
            <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="text-sm font-bold text-stone-900 dark:text-white">
                {tr(lang, '৩. এক্সট্র্যাক্ট করা তথ্যের প্রিভিউ ও অনুমোদন', '3. Extracted Preview & Confirmation')}
              </div>
              <div className="overflow-x-auto max-h-60">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-left text-stone-500">
                      {extracted.headers.map(h => (
                        <th key={h} className="py-2 px-2">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {extracted.rows.slice(0, 15).map((r, idx) => (
                      <tr key={idx} className="border-b border-stone-100 dark:border-slate-800/70">
                        {extracted.headers.map(h => (
                          <td key={h} className="py-1.5 px-2">{r[h]}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-stone-200 dark:border-slate-800">
                <label className="flex items-center gap-2 text-xs text-stone-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={e => setConfirmed(e.target.checked)}
                    className="rounded text-emerald-700"
                  />
                  {tr(
                    lang,
                    'আমি প্রিভিউ ও কলাম ম্যাপিং যাচাই করেছি এবং ডাটাবেসে যোগ করতে সম্মত আছি।',
                    'I verified the preview & column mapping and confirm adding these records.'
                  )}
                </label>
                <button
                  type="button"
                  disabled={!confirmed || extracted.rows.length === 0}
                  onClick={handleImportConfirmed}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-40"
                >
                  {tr(lang, 'নিশ্চিত করে ইমপোর্ট করুন', 'Confirm & Import')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 4. BACKUP & RESTORE CENTER                                         */
/* ------------------------------------------------------------------ */
interface BackupRestoreModuleProps {
  lang: ErpLanguage;
  settings: ErpGlobalSettings | null;
  currentUsername: string;
  currentRole: ErpUserRole;
  onRestored: () => void;
  onNotice: (msg: string) => void;
}

export const BackupRestoreModule: React.FC<BackupRestoreModuleProps> = ({
  lang,
  settings,
  currentUsername,
  currentRole,
  onRestored,
  onNotice,
}) => {
  const [pendingBackup, setPendingBackup] = useState<FullErpBackupPayload | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);

  const handleDownloadBackup = async () => {
    const payload = await exportCompleteErpBackup();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const fileName = `IDSC_School_ERP_Full_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    saveAs(blob, fileName);
    await recordErpAudit({
      actorUsername: currentUsername,
      actorRole: currentRole,
      action: 'backup',
      module: 'backup',
      summary: `Exported complete offline JSON backup (${fileName})`,
    });
    onRestored();
    onNotice(tr(lang, 'সম্পূর্ণ ডাটাবেস ব্যাকআপ ডাউনলোড হয়েছে।', 'Complete offline backup downloaded.'));
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as FullErpBackupPayload;
      if (!parsed.indexedDb) {
        throw new Error(tr(lang, 'সঠিক ব্যাকআপ JSON ফাইল নয়।', 'Invalid backup JSON file.'));
      }
      setPendingBackup(parsed);
      setConfirmRestore(false);
    } catch (err) {
      onNotice((err as Error).message);
    }
  };

  const handleExecuteRestore = async () => {
    if (!pendingBackup || !confirmRestore) return;
    await restoreCompleteErpBackup(pendingBackup);
    await recordErpAudit({
      actorUsername: currentUsername,
      actorRole: currentRole,
      action: 'restore',
      module: 'backup',
      summary: `Restored complete ERP backup from ${pendingBackup.exportedAt}`,
    });
    setPendingBackup(null);
    setConfirmRestore(false);
    onRestored();
    onNotice(tr(lang, 'সম্পূর্ণ ডাটাবেস সফলভাবে রিস্টোর হয়েছে!', 'Complete ERP database restored successfully!'));
  };

  return (
    <div className="space-y-6">
      <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-5 flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
          <div className="font-bold text-sm">
            {tr(lang, 'গুরুত্বপূর্ণ অফলাইন ডেটা সুরক্ষা সতর্কতা', 'Important Local Storage & Backup Notice')}
          </div>
          <p>
            {tr(
              lang,
              'এই সফটওয়্যারের সকল তথ্য আপনার ব্রাউজারের অফলাইন ডাটাবেসে (IndexedDB) সংরক্ষিত থাকে। ব্রাউজার আনইনস্টল করলে অথবা ব্রাউজারের ডেটা/ক্যাশ মুছে ফেললে সংরক্ষিত তথ্য মুছে যেতে পারে, যদি না আপনি নিয়মিত ব্যাকআপ ফাইল সংরক্ষণ করেন।',
              'All school records are stored locally inside your browser (IndexedDB + LocalStorage) for 100% offline use. Uninstalling the browser or clearing browser site data may remove local data unless you keep a downloaded backup file.'
            )}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-base font-bold text-stone-900 dark:text-white">
            <DatabaseBackup className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'এক-ক্লিকে সম্পূর্ণ ব্যাকআপ', 'One-Click Complete Backup')}
          </div>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(
              lang,
              'শিক্ষার্থী, শিক্ষক, হাজিরা, পরীক্ষা, নম্বর, ফি, সনদপত্র, সেটিংস ও স্মার্ট রুটিন ম্যানেজমেন্টের সকল তথ্য একটি পোর্টেবল JSON ফাইলে ডাউনলোড করুন।',
              'Export all ERP IndexedDB tables plus Smart Routine Management data into one portable JSON file.'
            )}
          </p>
          <div className="text-xs text-stone-500 font-mono">
            {tr(lang, 'সর্বশেষ ব্যাকআপ:', 'Last Backup:')}{' '}
            {settings?.lastBackupAt ? new Date(settings.lastBackupAt).toLocaleString() : tr(lang, 'এখনো করা হয়নি', 'Never')}
          </div>
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="w-full py-2.5 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white flex items-center justify-center gap-2"
          >
            <Download className="w-4 h-4" />
            {tr(lang, 'সম্পূর্ণ ব্যাকআপ ডাউনলোড করুন (.json)', 'Download Full Backup (.json)')}
          </button>
        </div>

        <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-base font-bold text-stone-900 dark:text-white">
            <RotateCcw className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'ব্যাকআপ থেকে রিস্টোর', 'Restore from Backup')}
          </div>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(
              lang,
              'পূর্বে সংরক্ষিত JSON ব্যাকআপ ফাইল নির্বাচন করে তথ্য পুনরুদ্ধার করুন।',
              'Select a previously downloaded ERP JSON backup file to restore all records.'
            )}
          </p>

          <label className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg border border-stone-300 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer flex items-center justify-center gap-2">
            <Upload className="w-4 h-4" />
            {tr(lang, 'ব্যাকআপ JSON ফাইল নির্বাচন করুন', 'Choose Backup File (.json)')}
            <input type="file" accept=".json" className="sr-only" onChange={handleSelectRestoreFile} />
          </label>

          {pendingBackup && (
            <div className="p-3.5 rounded-lg bg-stone-50 dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-2.5 text-xs">
              <div className="font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {tr(lang, 'ব্যাকআপ ফাইল লোড হয়েছে:', 'Backup ready:')} {new Date(pendingBackup.exportedAt).toLocaleString()}
              </div>
              <div className="text-stone-600 dark:text-slate-300 font-mono">
                Students: {pendingBackup.indexedDb.students?.length || 0} · Staff: {pendingBackup.indexedDb.staff?.length || 0} · Payments: {pendingBackup.indexedDb.feePayments?.length || 0}
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmRestore}
                  onChange={e => setConfirmRestore(e.target.checked)}
                  className="rounded text-emerald-700"
                />
                {tr(lang, 'বর্তমান ডেটার উপর রিস্টোর করতে সম্মত আছি', 'Confirm replacing current local database')}
              </label>
              <button
                type="button"
                disabled={!confirmRestore}
                onClick={handleExecuteRestore}
                className="w-full py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white disabled:opacity-40"
              >
                {tr(lang, 'রিস্টোর সম্পন্ন করুন', 'Restore Now')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
