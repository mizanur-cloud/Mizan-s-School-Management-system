import React, { useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  ClipboardList,
  Download,
  FileCheck2,
  GraduationCap,
  Plus,
  Printer,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { exportElementsToPdf, exportRowsToExcel, exportRowsToPdf, exportRowsToWord } from '../services/erpExportService';
import { computeExamResults } from '../services/resultCalculator';
import {
  CertificateRecord,
  CertificateType,
  ErpGlobalSettings,
  ErpLanguage,
  ExamRecord,
  GradingRuleConfig,
  HomeworkRecord,
  LearningEvaluationRecord,
  LearningGrade,
  LearningIndicatorRecord,
  ScholarshipRecord,
  SchoolProfile,
  StudentAttendanceRecord,
  StudentMarkEntry,
  StudentRecord,
} from '../types';

/* ------------------------------------------------------------------ */
/* 1. CERTIFICATE GENERATOR                                           */
/* ------------------------------------------------------------------ */
interface CertificateModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  students: StudentRecord[];
  certificates: CertificateRecord[];
  currentUsername: string;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

const DEFAULT_CERT_BODIES: Record<CertificateType, string> = {
  Testimonial:
    'This is to certify that {NAME}, son/daughter of {FATHER} and {MOTHER}, bearing Roll No. {ROLL}, Class {CLASS} ({SECTION}), is a bonafide student of this institution. To the best of our knowledge, he/she bears a good moral character.',
  TC:
    'This Transfer Certificate is issued to {NAME}, child of {FATHER} & {MOTHER}, Roll No. {ROLL}, Class {CLASS} ({SECTION}), as all school dues have been cleared. We wish them success in future studies.',
  Character:
    'Certified that {NAME}, child of {FATHER}, Roll No. {ROLL}, Class {CLASS}, is well known to the institution and maintains exemplary discipline and good moral character.',
  Study:
    'This is to certify that {NAME}, child of {FATHER}, Admission No. {ADM}, is currently studying in Class {CLASS} ({SECTION}) for the current academic session.',
  Appreciation:
    'Awarded to {NAME} of Class {CLASS} ({SECTION}) in recognition of outstanding academic dedication, attendance, and commendable conduct.',
  Custom:
    'Certified that {NAME} (Class {CLASS}, Roll {ROLL}) has fulfilled all institutional requirements.',
};

export const CertificateModule: React.FC<CertificateModuleProps> = ({
  lang,
  profile,
  students,
  certificates,
  currentUsername,
  onChanged,
  onNotice,
}) => {
  const [certType, setCertType] = useState<CertificateType>('Testimonial');
  const [studentId, setStudentId] = useState(students[0]?.id || '');
  const [customTitle, setCustomTitle] = useState('MERIT & APPRECIATION CERTIFICATE');
  const [bodyTemplate, setBodyTemplate] = useState(DEFAULT_CERT_BODIES.Testimonial);
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [includePhoto, setIncludePhoto] = useState(true);

  const certRef = useRef<HTMLDivElement>(null);
  const activeStudent = students.find(s => s.id === studentId) || students[0];

  const resolvedBody = useMemo(() => {
    if (!activeStudent) return bodyTemplate;
    return bodyTemplate
      .replace(/\{NAME\}/g, activeStudent.nameEn || activeStudent.nameBn)
      .replace(/\{FATHER\}/g, activeStudent.fatherName || 'Guardian')
      .replace(/\{MOTHER\}/g, activeStudent.motherName || 'Guardian')
      .replace(/\{ROLL\}/g, activeStudent.rollNumber || 'N/A')
      .replace(/\{CLASS\}/g, activeStudent.className)
      .replace(/\{SECTION\}/g, activeStudent.sectionName)
      .replace(/\{ADM\}/g, activeStudent.admissionNo);
  }, [bodyTemplate, activeStudent]);

  const titleText = certType === 'Custom' ? customTitle : `${certType.toUpperCase()} CERTIFICATE`;
  const certNo = `CERT-${new Date().getFullYear()}-${String(certificates.length + 101)}`;

  const handleSaveCertificate = async () => {
    if (!activeStudent) return;
    await erpDb.certificates.put({
      id: `cert-${Date.now()}`,
      certificateNo: certNo,
      type: certType,
      studentId: activeStudent.id,
      studentName: activeStudent.nameEn,
      className: activeStudent.className,
      sectionName: activeStudent.sectionName,
      rollNumber: activeStudent.rollNumber,
      issueDate,
      customTitle: titleText,
      customBody: resolvedBody,
      issuedBy: currentUsername,
      createdAt: new Date().toISOString(),
    });
    onChanged();
    onNotice(tr(lang, `সনদপত্র সংরক্ষিত হয়েছে (${certNo})।`, `Certificate issued & saved (${certNo}).`));
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'সনদপত্র (সার্টিফিকেট) জেনারেটর', 'Certificate Generator')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'প্রশংসাপত্র, ছাড়পত্র (TC), চারিত্রিক, অধ্যয়ন ও কাস্টম সনদ তৈরি ও প্রিন্ট।', 'Testimonial, TC, Character, Study, Appreciation & Custom certificates.')}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleSaveCertificate}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white"
          >
            {tr(lang, 'ইস্যু ও সংরক্ষণ', 'Issue & Save')}
          </button>
          <button
            type="button"
            onClick={async () => {
              if (certRef.current) await exportElementsToPdf([certRef.current], `${certType}_${activeStudent?.nameEn || 'Certificate'}`, 'landscape');
            }}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> PDF
          </button>
          <button
            type="button"
            onClick={() =>
              exportRowsToWord({
                fileName: `${certType}_${activeStudent?.nameEn || 'Certificate'}`,
                title: `${profile.nameEn} - ${titleText}`,
                subtitle: `Certificate No: ${certNo} | Date: ${issueDate}`,
                headers: ['Student', 'Class', 'Roll', 'Certificate Content'],
                rows: [[activeStudent?.nameEn || '', activeStudent?.className || '', activeStudent?.rollNumber || '', resolvedBody]],
              })
            }
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1.5"
          >
            Word
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" /> {tr(lang, 'প্রিন্ট', 'Print')}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3 print:hidden">
          <div>
            <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'সনদের ধরন', 'Certificate Type')}</label>
            <select
              value={certType}
              onChange={e => {
                const t = e.target.value as CertificateType;
                setCertType(t);
                setBodyTemplate(DEFAULT_CERT_BODIES[t]);
              }}
              className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="Testimonial">Testimonial (প্রশংসাপত্র)</option>
              <option value="TC">Transfer Certificate (ছাড়পত্র)</option>
              <option value="Character">Character Certificate (চারিত্রিক সনদ)</option>
              <option value="Study">Study Certificate (অধ্যয়ন সনদ)</option>
              <option value="Appreciation">Appreciation Certificate</option>
              <option value="Custom">Custom Certificate</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'শিক্ষার্থী', 'Student')}</label>
            <select
              value={activeStudent?.id || ''}
              onChange={e => setStudentId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {students.map(st => (
                <option key={st.id} value={st.id}>
                  {st.nameEn} · {st.className} (Roll {st.rollNumber})
                </option>
              ))}
            </select>
          </div>
          {certType === 'Custom' && (
            <div>
              <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'শিরোনাম', 'Custom Title')}</label>
              <input
                value={customTitle}
                onChange={e => setCustomTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          )}
          <div>
            <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'ইস্যু তারিখ', 'Issue Date')}</label>
            <input
              type="date"
              value={issueDate}
              onChange={e => setIssueDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'সনদের বক্তব্য', 'Certificate Text')}</label>
            <textarea
              rows={5}
              value={bodyTemplate}
              onChange={e => setBodyTemplate(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-stone-700 dark:text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={includePhoto}
              onChange={e => setIncludePhoto(e.target.checked)}
              className="rounded text-emerald-700"
            />
            {tr(lang, 'সনদে শিক্ষার্থীর ছবি প্রদর্শন করুন', 'Show Student Photograph on Certificate')}
          </label>
        </div>

        {/* Certificate Preview */}
        <div className="lg:col-span-8">
          <div
            ref={certRef}
            className="relative bg-white text-slate-900 p-10 border-8 border-double border-emerald-900 rounded-lg shadow-sm overflow-hidden"
          >
            {(profile.watermarkDataUrl || profile.logoDataUrl) && (
              <img
                src={profile.watermarkDataUrl || profile.logoDataUrl}
                alt=""
                className="absolute inset-0 m-auto w-64 h-64 object-contain opacity-[0.07] pointer-events-none"
              />
            )}

            <div className="relative z-10 space-y-6">
              <div className="flex items-center justify-between border-b-2 border-emerald-900/30 pb-4">
                {profile.logoDataUrl && <img src={profile.logoDataUrl} alt="Logo" className="w-16 h-16 object-contain" />}
                <div className="text-center flex-1 px-4">
                  <h3 className="text-2xl font-bold text-emerald-950">{profile.nameEn}</h3>
                  <p className="text-xs text-slate-600">{profile.nameBn} · {profile.addressEn}</p>
                  {profile.eiin && <p className="text-[11px] text-slate-500 font-mono">EIIN: {profile.eiin}</p>}
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right text-xs font-mono text-slate-600">
                    <div>No: {certNo}</div>
                    <div>Date: {issueDate}</div>
                  </div>
                  {includePhoto && activeStudent?.photoDataUrl && (
                    <img
                      src={activeStudent.photoDataUrl}
                      alt={activeStudent.nameEn}
                      className="w-16 h-20 object-cover object-top border border-emerald-900/40 rounded"
                    />
                  )}
                </div>
              </div>

              <div className="text-center">
                <span className="inline-block px-6 py-1.5 border-y-2 border-emerald-900 text-lg font-bold tracking-widest text-emerald-950">
                  {titleText}
                </span>
              </div>

              <p className="text-base leading-8 text-justify font-serif text-slate-800 px-2">
                {resolvedBody}
              </p>

              <div className="flex items-end justify-between pt-10 px-4">
                <div className="text-center">
                  {profile.sealDataUrl && (
                    <img src={profile.sealDataUrl} alt="Seal" className="h-12 mx-auto object-contain opacity-85" />
                  )}
                  <div className="text-xs text-slate-500 mt-1">{tr(lang, 'প্রতিষ্ঠানের সীল', 'Official Seal')}</div>
                </div>
                <div className="text-center">
                  {profile.signatureDataUrl && (
                    <img src={profile.signatureDataUrl} alt="Signature" className="h-10 mx-auto object-contain" />
                  )}
                  <div className="border-t border-slate-700 px-8 pt-1 text-xs font-bold">
                    {profile.principalNameEn}
                  </div>
                  <div className="text-[11px] text-slate-500">{tr(lang, 'অধ্যক্ষ / প্রধান শিক্ষক', 'Principal / Headmaster')}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 2. HOMEWORK MANAGEMENT MODULE                                      */
/* ------------------------------------------------------------------ */
interface HomeworkModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  homeworks: HomeworkRecord[];
  classes: string[];
  teachers: string[];
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const HomeworkModule: React.FC<HomeworkModuleProps> = ({
  lang,
  profile,
  homeworks,
  classes,
  teachers,
  onChanged,
  onNotice,
}) => {
  const [dateFilter, setDateFilter] = useState(() => new Date().toISOString().slice(0, 10));
  const [classFilter, setClassFilter] = useState('All');
  const [form, setForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    className: classes[0] || 'Class 6',
    sectionName: 'A',
    subjectName: 'Bangla',
    teacherName: teachers[0] || 'Class Teacher',
    title: '',
    description: '',
  });
  const sheetRef = useRef<HTMLDivElement>(null);

  const visibleHomeworks = useMemo(
    () =>
      homeworks.filter(
        h => (!dateFilter || h.date === dateFilter) && (classFilter === 'All' || h.className === classFilter)
      ),
    [homeworks, dateFilter, classFilter]
  );

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    await erpDb.homeworks.put({
      id: `hw-${Date.now()}`,
      ...form,
      createdAt: new Date().toISOString(),
    });
    setForm(f => ({ ...f, title: '', description: '' }));
    onChanged();
    onNotice(tr(lang, 'বাড়ির কাজ যুক্ত হয়েছে।', 'Homework assigned.'));
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'বাড়ির কাজ (হোমওয়ার্ক) ব্যবস্থাপনা', 'Homework Management')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'শ্রেণি, শাখা ও বিষয়ভিত্তিক হোমওয়ার্ক এবং সম্মিলিত প্রিন্টযোগ্য A4 শিট।', 'Daily homework tracking & combined printable A4 sheet for all classes.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateFilter}
            onChange={e => setDateFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <select
            value={classFilter}
            onChange={e => setClassFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="All">{tr(lang, 'সকল শ্রেণি', 'All Classes')}</option>
            {classes.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={async () => {
              if (sheetRef.current) await exportElementsToPdf([sheetRef.current], `Homework_Sheet_${dateFilter}`);
            }}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white flex items-center gap-1"
          >
            <Printer className="w-3.5 h-3.5" /> {tr(lang, 'সম্মিলিত প্রিন্ট', 'Print Combined A4')}
          </button>
        </div>
      </div>

      <form
        onSubmit={handleAdd}
        className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 print:hidden"
      >
        <input
          value={form.className}
          onChange={e => setForm(f => ({ ...f, className: e.target.value }))}
          placeholder="Class"
          className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <input
          value={form.sectionName}
          onChange={e => setForm(f => ({ ...f, sectionName: e.target.value }))}
          placeholder="Section"
          className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <input
          value={form.subjectName}
          onChange={e => setForm(f => ({ ...f, subjectName: e.target.value }))}
          placeholder="Subject"
          className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <input
          value={form.teacherName}
          onChange={e => setForm(f => ({ ...f, teacherName: e.target.value }))}
          placeholder="Teacher"
          className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <input
          required
          value={form.title}
          onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
          placeholder={tr(lang, 'হোমওয়ার্ক শিরোনাম', 'Homework Title')}
          className="sm:col-span-2 px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <input
          value={form.description}
          onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
          placeholder={tr(lang, 'বিস্তারিত নির্দেশনা...', 'Details / Page numbers...')}
          className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <button
          type="submit"
          className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> {tr(lang, 'যুক্ত করুন', 'Assign')}
        </button>
      </form>

      <div ref={sheetRef} className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-6">
        <div className="text-center pb-3 border-b border-stone-200 dark:border-slate-800 mb-4">
          <h3 className="font-bold text-stone-900 dark:text-white">{lang === 'bn' ? profile.nameBn : profile.nameEn}</h3>
          <p className="text-xs text-stone-500">
            {tr(lang, 'দৈনিক সম্মিলিত বাড়ির কাজ (Homework Sheet)', 'Combined Daily Homework Sheet')} · {dateFilter}
          </p>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-stone-200 dark:border-slate-800 text-left text-xs uppercase text-stone-500">
              <th className="py-2 px-3">{tr(lang, 'শ্রেণি ও শাখা', 'Class')}</th>
              <th className="py-2 px-3">{tr(lang, 'বিষয়', 'Subject')}</th>
              <th className="py-2 px-3">{tr(lang, 'বাড়ির কাজ', 'Homework')}</th>
              <th className="py-2 px-3">{tr(lang, 'শিক্ষক', 'Teacher')}</th>
              <th className="py-2 px-3 text-right print:hidden">{tr(lang, 'মুছুন', 'Del')}</th>
            </tr>
          </thead>
          <tbody>
            {visibleHomeworks.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-stone-400">
                  {tr(lang, 'এই তারিখে কোনো বাড়ির কাজ নেই।', 'No homework assigned for selected filter.')}
                </td>
              </tr>
            ) : (
              visibleHomeworks.map(hw => (
                <tr key={hw.id} className="border-b border-stone-100 dark:border-slate-800/70">
                  <td className="py-2.5 px-3 font-semibold">{hw.className} ({hw.sectionName})</td>
                  <td className="py-2.5 px-3">{hw.subjectName}</td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-stone-900 dark:text-white">{hw.title}</div>
                    {hw.description && <div className="text-xs text-stone-500">{hw.description}</div>}
                  </td>
                  <td className="py-2.5 px-3 text-xs text-stone-500">{hw.teacherName}</td>
                  <td className="py-2.5 px-3 text-right print:hidden">
                    <button
                      type="button"
                      onClick={async () => {
                        await erpDb.homeworks.delete(hw.id);
                        onChanged();
                      }}
                      className="text-rose-600 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 3. STUDENT LEARNING TRACKER (A/B/C/D INDICATORS)                   */
/* ------------------------------------------------------------------ */
interface LearningTrackerModuleProps {
  lang: ErpLanguage;
  students: StudentRecord[];
  indicators: LearningIndicatorRecord[];
  evaluations: LearningEvaluationRecord[];
  academicYear: string;
  currentUsername: string;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const LearningTrackerModule: React.FC<LearningTrackerModuleProps> = ({
  lang,
  students,
  indicators,
  evaluations,
  academicYear,
  currentUsername,
  onChanged,
  onNotice,
}) => {
  const classes = useMemo(() => Array.from(new Set(students.map(s => s.className))).sort(), [students]);
  const [selectedClass, setSelectedClass] = useState(classes[0] || 'Class 6');
  const [term, setTerm] = useState('Term 1');
  const [newTitle, setNewTitle] = useState('');
  const [newSubject, setNewSubject] = useState('General');

  const classStudents = useMemo(
    () => students.filter(s => s.status === 'Active' && s.className === selectedClass),
    [students, selectedClass]
  );
  const classIndicators = useMemo(
    () => indicators.filter(i => i.className === selectedClass || i.className === 'All'),
    [indicators, selectedClass]
  );

  const handleAddIndicator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await erpDb.learningIndicators.put({
      id: `ind-${Date.now()}`,
      className: selectedClass,
      subjectName: newSubject,
      title: newTitle.trim(),
      titleBn: newTitle.trim(),
      description: '',
    });
    setNewTitle('');
    onChanged();
    onNotice(tr(lang, 'শিখন সূচক যুক্ত হয়েছে।', 'Learning indicator added.'));
  };

  const setGrade = async (st: StudentRecord, indId: string, grade: LearningGrade) => {
    const id = `${academicYear}__${term}__${st.id}__${indId}`;
    await erpDb.learningEvaluations.put({
      id,
      academicYear,
      term,
      studentId: st.id,
      className: st.className,
      sectionName: st.sectionName,
      indicatorId: indId,
      grade,
      evaluatedBy: currentUsername,
      updatedAt: new Date().toISOString(),
    });
    onChanged();
  };

  const summary = useMemo(() => {
    const counts: Record<LearningGrade, number> = { A: 0, B: 0, C: 0, D: 0 };
    evaluations
      .filter(ev => ev.className === selectedClass && ev.term === term)
      .forEach(ev => {
        counts[ev.grade] = (counts[ev.grade] || 0) + 1;
      });
    return counts;
  }, [evaluations, selectedClass, term]);

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'শিক্ষার্থী শিখন অগ্রগতি ট্র্যাকার', 'Student Learning Tracker (A / B / C / D)')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'A = অতি উত্তম, B = উত্তম, C = উন্নয়নশীল, D = আরও সহায়তা প্রয়োজন', 'A = Excellent, B = Good, C = Developing, D = Needs Improvement')}
          </p>
        </div>

        <div className="flex gap-2">
          <select
            value={selectedClass}
            onChange={e => setSelectedClass(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {classes.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select
            value={term}
            onChange={e => setTerm(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="Term 1">Term 1</option>
            <option value="Term 2">Term 2</option>
            <option value="Annual">Annual</option>
          </select>
        </div>
      </div>

      {/* Indicator Distribution Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {(['A', 'B', 'C', 'D'] as LearningGrade[]).map(g => (
          <div key={g} className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4">
            <div className="text-xs text-stone-500">Grade {g}</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white mt-1">
              {formatNum(summary[g], lang)}
            </div>
          </div>
        ))}
      </div>

      <form
        onSubmit={handleAddIndicator}
        className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap gap-3"
      >
        <input
          value={newSubject}
          onChange={e => setNewSubject(e.target.value)}
          placeholder="Subject"
          className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <input
          required
          value={newTitle}
          onChange={e => setNewTitle(e.target.value)}
          placeholder={tr(lang, 'নতুন মূল্যায়ন সূচক লিখুন (যেমন: পঠন দক্ষতা)...', 'New indicator (e.g. Reading Fluency)...')}
          className="flex-1 min-w-[240px] px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white">
          {tr(lang, 'সূচক যোগ করুন', 'Add Indicator')}
        </button>
      </form>

      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-stone-200 dark:border-slate-800 text-left text-xs text-stone-500">
              <th className="py-2.5 px-4">{tr(lang, 'রোল ও নাম', 'Roll & Student')}</th>
              {classIndicators.map(ind => (
                <th key={ind.id} className="py-2.5 px-3 text-center">
                  {ind.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {classStudents.length === 0 || classIndicators.length === 0 ? (
              <tr>
                <td colSpan={Math.max(2, classIndicators.length + 1)} className="py-8 text-center text-stone-400">
                  {tr(lang, 'শিক্ষার্থী ও শিখন সূচক থাকলে এখানে মূল্যায়ন তালিকা দেখাবে।', 'Add indicators and students to evaluate learning progress.')}
                </td>
              </tr>
            ) : (
              classStudents.map(st => (
                <tr key={st.id} className="border-b border-stone-100 dark:border-slate-800/70">
                  <td className="py-2.5 px-4 font-medium">
                    <span className="font-mono text-xs text-stone-500 mr-2">{st.rollNumber}</span>
                    {lang === 'bn' ? st.nameBn || st.nameEn : st.nameEn}
                  </td>
                  {classIndicators.map(ind => {
                    const current = evaluations.find(
                      ev => ev.studentId === st.id && ev.indicatorId === ind.id && ev.term === term
                    )?.grade;
                    return (
                      <td key={ind.id} className="py-2 px-3 text-center">
                        <div className="inline-flex gap-1">
                          {(['A', 'B', 'C', 'D'] as LearningGrade[]).map(g => (
                            <button
                              key={g}
                              type="button"
                              onClick={() => setGrade(st, ind.id, g)}
                              className={`w-7 h-7 text-xs font-bold rounded border ${
                                current === g
                                  ? 'bg-emerald-700 text-white border-emerald-700'
                                  : 'border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300'
                              }`}
                            >
                              {g}
                            </button>
                          ))}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 4. ADMISSION REGISTER MODULE                                       */
/* ------------------------------------------------------------------ */
interface AdmissionRegisterModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  students: StudentRecord[];
}

export const AdmissionRegisterModule: React.FC<AdmissionRegisterModuleProps> = ({
  lang,
  profile,
  students,
}) => {
  const [search, setSearch] = useState('');
  const [yearFilter, setYearFilter] = useState('All');

  const years = useMemo(() => Array.from(new Set(students.map(s => s.academicYear))).sort(), [students]);
  const rows = useMemo(
    () =>
      students.filter(
        s =>
          (yearFilter === 'All' || s.academicYear === yearFilter) &&
          (!search.trim() ||
            s.nameEn.toLowerCase().includes(search.toLowerCase()) ||
            s.nameBn.toLowerCase().includes(search.toLowerCase()) ||
            s.admissionNo.toLowerCase().includes(search.toLowerCase()))
      ),
    [students, yearFilter, search]
  );

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'ভর্তি রেজিস্টার', 'Admission Register')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'ছবিসহ পূর্ণাঙ্গ প্রিন্টযোগ্য ও এক্সপোর্টযোগ্য ভর্তি খাতা।', 'Full printable A4 Admission Register with photographs.')}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={tr(lang, 'নাম / ভর্তি নং...', 'Search name / admission no...')}
            className="px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <select
            value={yearFilter}
            onChange={e => setYearFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="All">{tr(lang, 'সকল শিক্ষাবর্ষ', 'All Years')}</option>
            {years.map(y => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() =>
              exportRowsToExcel(
                'Admission_Register',
                'Admissions',
                ['Adm No', 'Name', 'Father', 'Class', 'Section', 'Roll', 'Adm Date', 'Mobile'],
                rows.map(r => [r.admissionNo, r.nameEn, r.fatherName, r.className, r.sectionName, r.rollNumber, r.admissionDate, r.guardianPhone])
              )
            }
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700"
          >
            Excel
          </button>
          <button
            type="button"
            onClick={() =>
              exportRowsToPdf({
                fileName: 'Admission_Register',
                title: `${profile.nameEn} - Admission Register`,
                headers: ['Adm No', 'Name', 'Father', 'Class', 'Roll', 'Date', 'Phone'],
                rows: rows.map(r => [r.admissionNo, r.nameEn, r.fatherName, `${r.className} (${r.sectionName})`, r.rollNumber, r.admissionDate, r.guardianPhone]),
                orientation: 'landscape',
              })
            }
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700"
          >
            PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white flex items-center gap-1"
          >
            <Printer className="w-3.5 h-3.5" /> {tr(lang, 'প্রিন্ট', 'Print')}
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 overflow-x-auto">
        <div className="text-center pb-3 border-b border-stone-200 dark:border-slate-800 mb-3">
          <h3 className="font-bold text-stone-900 dark:text-white">{lang === 'bn' ? profile.nameBn : profile.nameEn}</h3>
          <p className="text-xs text-stone-500">{tr(lang, 'শিক্ষার্থী ভর্তি রেজিস্টার', 'Official Student Admission Register')}</p>
        </div>
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-stone-200 dark:border-slate-800 text-left uppercase text-stone-500">
              <th className="py-2 px-2">Photo</th>
              <th className="py-2 px-2">{tr(lang, 'ভর্তি নং', 'Adm No')}</th>
              <th className="py-2 px-2">{tr(lang, 'শিক্ষার্থীর নাম', 'Name')}</th>
              <th className="py-2 px-2">{tr(lang, 'পিতা ও মাতা', 'Parents')}</th>
              <th className="py-2 px-2">{tr(lang, 'শ্রেণি ও রোল', 'Class & Roll')}</th>
              <th className="py-2 px-2">{tr(lang, 'ভর্তির তারিখ', 'Adm Date')}</th>
              <th className="py-2 px-2">{tr(lang, 'ঠিকানা ও ফোন', 'Address & Phone')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(s => (
              <tr key={s.id} className="border-b border-stone-100 dark:border-slate-800/70">
                <td className="py-2 px-2">
                  <div className="w-8 h-9 rounded border border-stone-200 overflow-hidden bg-stone-50 flex items-center justify-center">
                    {s.photoDataUrl ? (
                      <img src={s.photoDataUrl} alt={s.nameEn} className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-[9px] text-stone-400">N/A</span>
                    )}
                  </div>
                </td>
                <td className="py-2 px-2 font-mono font-semibold">{s.admissionNo}</td>
                <td className="py-2 px-2">
                  <div className="font-semibold text-stone-900 dark:text-white">{s.nameBn}</div>
                  <div className="text-stone-500">{s.nameEn}</div>
                </td>
                <td className="py-2 px-2">
                  <div>{s.fatherName}</div>
                  <div className="text-stone-500">{s.motherName}</div>
                </td>
                <td className="py-2 px-2 font-mono">{s.className} ({s.sectionName}) · {s.rollNumber}</td>
                <td className="py-2 px-2 font-mono">{s.admissionDate}</td>
                <td className="py-2 px-2">
                  <div>{s.presentAddress}</div>
                  <div className="font-mono text-stone-500">{s.guardianPhone}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 5. SCHOLARSHIP REGISTER MODULE                                     */
/* ------------------------------------------------------------------ */
interface ScholarshipRegisterModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  settings: ErpGlobalSettings;
  students: StudentRecord[];
  attendance: StudentAttendanceRecord[];
  exams: ExamRecord[];
  marks: StudentMarkEntry[];
  gradingRules: GradingRuleConfig[];
  scholarships: ScholarshipRecord[];
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const ScholarshipRegisterModule: React.FC<ScholarshipRegisterModuleProps> = ({
  lang,
  profile,
  settings,
  students,
  attendance,
  exams,
  marks,
  gradingRules,
  scholarships,
  onChanged,
  onNotice,
}) => {
  const [selectedExamId, setSelectedExamId] = useState(exams[0]?.id || '');
  const [minAtt, setMinAtt] = useState(settings.minScholarshipAttendance || 85);
  const [scholarshipName, setScholarshipName] = useState('Merit & Attendance Stipend');
  const [defaultAmount, setDefaultAmount] = useState(1500);

  const activeExam = exams.find(e => e.id === selectedExamId) || exams[0];
  const rule = gradingRules.find(r => r.id === activeExam?.gradingRuleId) || gradingRules[0];

  const handleCalculateEligibility = async () => {
    const examResults = activeExam && rule ? computeExamResults(activeExam, students, marks, rule) : [];
    const generated: ScholarshipRecord[] = [];

    for (const st of students.filter(s => s.status === 'Active')) {
      let totalDays = 0;
      let presentDays = 0;
      attendance.forEach(a => {
        const status = a.records[st.id];
        if (status) {
          totalDays++;
          if (status === 'Present' || status === 'Late') presentDays++;
        }
      });
      const attPct = totalDays > 0 ? Math.round((presentDays / totalDays) * 100) : 100;
      const res = examResults.find(r => r.student.id === st.id);
      const gpa = res?.gpa ?? 0;
      const pct = res?.percentage ?? 0;
      const eligible = attPct >= minAtt && (res ? res.passed && gpa >= 4.0 : true);

      generated.push({
        id: `sch-${settings.academicYear}-${st.id}`,
        academicYear: settings.academicYear,
        studentId: st.id,
        studentName: lang === 'bn' ? st.nameBn || st.nameEn : st.nameEn,
        className: st.className,
        sectionName: st.sectionName,
        rollNumber: st.rollNumber,
        attendancePercent: attPct,
        examPercent: pct,
        gpa,
        eligible,
        scholarshipName,
        amount: eligible ? defaultAmount : 0,
        status: eligible ? 'Approved' : 'Pending',
        minAttendanceRule: minAtt,
        updatedAt: new Date().toISOString(),
      });
    }

    await erpDb.scholarships.bulkPut(generated);
    onChanged();
    onNotice(
      tr(
        lang,
        `${generated.filter(g => g.eligible).length} জন যোগ্য বৃত্তি শিক্ষার্থী শনাক্ত হয়েছে।`,
        `Evaluated ${generated.length} students (${generated.filter(g => g.eligible).length} eligible).`
      )
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'বৃত্তি রেজিস্টার', 'Scholarship Register')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, `ন্যূনতম ${minAtt}% উপস্থিতি ও পরীক্ষার ফলাফলের ভিত্তিতে বৃত্তি যোগ্যতা যাচাই।`, `Eligibility evaluated by min ${minAtt}% attendance + exam performance.`)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeExam?.id || ''}
            onChange={e => setSelectedExamId(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {exams.length === 0 && <option value="">{tr(lang, 'পরীক্ষা ছাড়াই উপস্থিতি যাচাই', 'Attendance Only')}</option>}
            {exams.map(e => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>
          <input
            type="number"
            min={50}
            max={100}
            value={minAtt}
            onChange={e => setMinAtt(Number(e.target.value))}
            className="w-20 px-2 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
            title="Min Attendance %"
          />
          <button
            type="button"
            onClick={handleCalculateEligibility}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white"
          >
            {tr(lang, 'যোগ্যতা নির্ণয় করুন', 'Evaluate Eligibility')}
          </button>
          <button
            type="button"
            onClick={() =>
              exportRowsToPdf({
                fileName: `Scholarship_Register_${settings.academicYear}`,
                title: `${profile.nameEn} - Scholarship Register`,
                headers: ['Student', 'Class', 'Roll', 'Attendance %', 'GPA', 'Eligible', 'Amount', 'Status'],
                rows: scholarships.map(s => [s.studentName, s.className, s.rollNumber, `${s.attendancePercent}%`, s.gpa, s.eligible ? 'Yes' : 'No', s.amount, s.status]),
              })
            }
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700"
          >
            PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1"
          >
            <Printer className="w-3.5 h-3.5" /> {tr(lang, 'প্রিন্ট', 'Print')}
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 print:hidden">
        <input
          value={scholarshipName}
          onChange={e => setScholarshipName(e.target.value)}
          placeholder="Scholarship Title"
          className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <input
          type="number"
          value={defaultAmount}
          onChange={e => setDefaultAmount(Number(e.target.value))}
          placeholder="Amount (BDT)"
          className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
        />
      </div>

      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-stone-200 dark:border-slate-800 text-left text-xs uppercase text-stone-500">
              <th className="py-2.5 px-4">{tr(lang, 'শিক্ষার্থী', 'Student')}</th>
              <th className="py-2.5 px-4">{tr(lang, 'শ্রেণি ও রোল', 'Class & Roll')}</th>
              <th className="py-2.5 px-4 text-right">{tr(lang, 'উপস্থিতি %', 'Attendance')}</th>
              <th className="py-2.5 px-4 text-right">GPA</th>
              <th className="py-2.5 px-4">{tr(lang, 'যোগ্যতা', 'Eligibility')}</th>
              <th className="py-2.5 px-4 text-right">{tr(lang, 'বৃত্তির পরিমাণ', 'Amount')}</th>
              <th className="py-2.5 px-4">{tr(lang, 'অবস্থা', 'Status')}</th>
            </tr>
          </thead>
          <tbody>
            {scholarships.map(sc => (
              <tr key={sc.id} className="border-b border-stone-100 dark:border-slate-800/70">
                <td className="py-2.5 px-4 font-semibold">{sc.studentName}</td>
                <td className="py-2.5 px-4 font-mono text-xs">{sc.className} ({sc.sectionName}) · {sc.rollNumber}</td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums">{sc.attendancePercent}%</td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums">{sc.gpa.toFixed(2)}</td>
                <td className="py-2.5 px-4">
                  <span className={sc.eligible ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-stone-400'}>
                    {sc.eligible ? tr(lang, 'যোগ্য', 'Eligible') : tr(lang, 'অযোগ্য', 'Not Eligible')}
                  </span>
                </td>
                <td className="py-2.5 px-4 text-right font-mono tabular-nums">৳ {sc.amount}</td>
                <td className="py-2.5 px-4">
                  <select
                    value={sc.status}
                    onChange={async e => {
                      await erpDb.scholarships.update(sc.id, { status: e.target.value as ScholarshipRecord['status'] });
                      onChanged();
                    }}
                    className="px-2 py-1 text-xs rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Approved">Approved</option>
                    <option value="Disbursed">Disbursed</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
