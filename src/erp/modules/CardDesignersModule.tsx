import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { CreditCard, Download, FileBadge, Printer, Save } from 'lucide-react';
import { DEFAULT_ADMIT_TEMPLATE, DEFAULT_ID_TEMPLATE, erpDb } from '../../db/erpDatabase';
import { tr } from '../i18n';
import { exportElementsToPdf } from '../services/erpExportService';
import { buildStudentQrPayload, ensureStudentsHaveQrTokens } from '../../utils/studentQrUtils';
import {
  DesignerElement,
  DesignTemplateRecord,
  ErpLanguage,
  ExamRecord,
  SchoolProfile,
  StaffRecord,
  StudentRecord,
} from '../types';

/* ------------------------------------------------------------------ */
/* 1. ADMIT CARD DESIGNER (2-UP A4 & BULK PDF)                        */
/* ------------------------------------------------------------------ */
interface AdmitCardDesignerModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  templates: DesignTemplateRecord[];
  exams: ExamRecord[];
  students: StudentRecord[];
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const AdmitCardDesignerModule: React.FC<AdmitCardDesignerModuleProps> = ({
  lang,
  profile,
  templates,
  exams,
  students,
  onChanged,
  onNotice,
}) => {
  const admitTemplates = useMemo(() => templates.filter(t => t.type === 'admit_card'), [templates]);
  const [tpl, setTpl] = useState<DesignTemplateRecord>(() => admitTemplates[0] || DEFAULT_ADMIT_TEMPLATE);
  const [selectedExamId, setSelectedExamId] = useState(exams[0]?.id || '');
  const [classFilter, setClassFilter] = useState('All');
  const [examCentre, setExamCentre] = useState(profile.nameEn);
  const [instructions, setInstructions] = useState(
    '1. Bring this Admit Card to the exam hall.\n2. Enter 15 minutes before exam starts.\n3. Electronic gadgets are strictly prohibited.'
  );
  const [selectedElId, setSelectedElId] = useState<string | null>(tpl.elements[0]?.id || null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const bulkPageRefs = useRef<(HTMLDivElement | null)[]>([]);

  const activeExam = exams.find(e => e.id === selectedExamId) || exams[0];
  const filteredStudents = useMemo(
    () =>
      students.filter(
        s => s.status === 'Active' && (classFilter === 'All' || s.className === classFilter)
      ),
    [students, classFilter]
  );

  const classes = useMemo(
    () => Array.from(new Set(students.map(s => s.className))).sort(),
    [students]
  );

  // Pair students 2 per A4 page
  const studentPairs = useMemo(() => {
    const pairs: StudentRecord[][] = [];
    for (let i = 0; i < filteredStudents.length; i += 2) {
      pairs.push(filteredStudents.slice(i, i + 2));
    }
    return pairs;
  }, [filteredStudents]);

  const selectedEl = tpl.elements.find(el => el.id === selectedElId);

  const handleDragStart = (e: React.MouseEvent, el: DesignerElement) => {
    e.stopPropagation();
    setSelectedElId(el.id);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = el.x;
    const origY = el.y;

    const onMove = (mv: MouseEvent) => {
      const dxPct = ((mv.clientX - startX) / rect.width) * 100;
      const dyPct = ((mv.clientY - startY) / rect.height) * 100;
      setTpl(prev => ({
        ...prev,
        elements: prev.elements.map(item =>
          item.id === el.id
            ? {
                ...item,
                x: Math.max(0, Math.min(95, Math.round((origX + dxPct) * 10) / 10)),
                y: Math.max(0, Math.min(95, Math.round((origY + dyPct) * 10) / 10)),
              }
            : item
        ),
      }));
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleSaveTemplate = async () => {
    await erpDb.designTemplates.put({ ...tpl, updatedAt: new Date().toISOString() });
    onChanged();
    onNotice(tr(lang, 'এডমিট কার্ড টেমপ্লেট সংরক্ষিত হয়েছে।', 'Admit card template saved.'));
  };

  const handleBulkExportPdf = async () => {
    const valid = bulkPageRefs.current.filter((x): x is HTMLDivElement => Boolean(x));
    if (valid.length === 0) {
      onNotice(tr(lang, 'রপ্তানির জন্য কোনো শিক্ষার্থী পাওয়া যায়নি।', 'No students to export.'));
      return;
    }
    await exportElementsToPdf(valid, `Admit_Cards_${activeExam?.name || 'Exam'}`);
    onNotice(tr(lang, 'বাল্ক এডমিট কার্ড PDF ডাউনলোড হয়েছে।', 'Bulk Admit Cards PDF exported.'));
  };

  const renderAdmitCard = (st?: StudentRecord) => {
    const borderCss =
      tpl.borderStyle === 'double'
        ? `4px double ${tpl.borderColor}`
        : tpl.borderStyle === 'classic'
        ? `2px solid ${tpl.borderColor}`
        : tpl.borderStyle === 'minimal'
        ? `1px solid ${tpl.borderColor}`
        : 'none';

    return (
      <div
        className="relative w-full overflow-hidden bg-white text-slate-900"
        style={{
          aspectRatio: `${tpl.widthMm} / ${tpl.heightMm}`,
          border: borderCss,
          backgroundColor: tpl.backgroundColor,
        }}
      >
        {(tpl.watermarkDataUrl || profile.watermarkDataUrl || profile.logoDataUrl) && (
          <img
            src={tpl.watermarkDataUrl || profile.watermarkDataUrl || profile.logoDataUrl}
            alt=""
            className="absolute inset-0 m-auto w-1/3 h-1/3 object-contain pointer-events-none"
            style={{ opacity: tpl.watermarkOpacity }}
          />
        )}

        {tpl.elements
          .filter(el => el.visible)
          .map(el => (
            <div
              key={el.id}
              style={{
                position: 'absolute',
                left: `${el.x}%`,
                top: `${el.y}%`,
                width: `${el.width}%`,
                height: `${el.height}%`,
                fontSize: `${el.fontSize}px`,
                fontWeight: el.fontWeight,
                textAlign: el.align,
                color: el.color,
              }}
              className="overflow-hidden"
            >
              {el.kind === 'logo' && profile.logoDataUrl && (
                <img src={profile.logoDataUrl} alt="Logo" className="w-full h-full object-contain" />
              )}
              {el.kind === 'school_header' && (
                <div>
                  <div className="font-bold leading-tight">
                    {lang === 'bn' ? profile.nameBn : profile.nameEn}
                  </div>
                  <div className="text-[10px] font-normal text-slate-600">
                    {lang === 'bn' ? profile.addressBn : profile.addressEn}
                  </div>
                </div>
              )}
              {el.kind === 'student_photo' && (
                <div className="w-full h-full border border-slate-300 bg-slate-50 flex items-center justify-center overflow-hidden">
                  {st?.photoDataUrl ? (
                    <img src={st.photoDataUrl} alt={st.nameEn} className="w-full h-full object-cover object-top" />
                  ) : (
                    <span className="text-[9px] text-slate-400">Photo</span>
                  )}
                </div>
              )}
              {el.kind === 'exam_title' && (
                <div className="uppercase tracking-wide border-y border-slate-300 py-0.5">
                  {tr(lang, 'প্রবেশপত্র', 'ADMIT CARD')} · {activeExam?.name || 'Examination'}
                </div>
              )}
              {el.kind === 'admit_details' && (
                <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] leading-snug">
                  <div><strong>Name:</strong> {st ? (lang === 'bn' ? st.nameBn || st.nameEn : st.nameEn) : 'Sample Student'}</div>
                  <div><strong>Roll:</strong> <span className="font-mono font-bold">{st?.rollNumber || '01'}</span></div>
                  <div><strong>Class / Sec:</strong> {st ? `${st.className} (${st.sectionName})` : 'Class 6 (A)'}</div>
                  <div><strong>Reg / ID:</strong> {st?.registrationNo || st?.studentId || 'STU-1001'}</div>
                  <div><strong>Father:</strong> {st?.fatherName || 'Guardian Name'}</div>
                  <div><strong>Centre:</strong> {examCentre}</div>
                </div>
              )}
              {el.kind === 'admit_instructions' && (
                <div className="text-[9px] whitespace-pre-line leading-tight text-slate-600">
                  {instructions}
                </div>
              )}
              {el.kind === 'principal_signature' && (
                <div className="flex flex-col items-center justify-end h-full">
                  {profile.signatureDataUrl && (
                    <img src={profile.signatureDataUrl} alt="Sign" className="h-6 object-contain" />
                  )}
                  <div className="border-t border-slate-700 w-full pt-0.5 text-[9px]">
                    {tr(lang, 'অধ্যক্ষ / পরীক্ষা নিয়ন্ত্রক', 'Principal / Controller')}
                  </div>
                </div>
              )}
            </div>
          ))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <FileBadge className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'প্রবেশপত্র (এডমিট কার্ড) ডিজাইনার', 'Admit Card Designer (2 per A4)')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'ড্র্যাগ অ্যান্ড ড্রপ লেআউট, প্রতি A4 পাতায় ২টি এডমিট কার্ড ও এক-ক্লিক বাল্ক PDF।', 'Drag-and-drop layout, 2 admit cards per A4 page, and bulk PDF export.')}
            {filteredStudents.length > 0 && (
              <span className="ml-2 font-semibold text-emerald-700 dark:text-emerald-400">
                ({tr(lang, 'ছবি সংযুক্ত:', 'Photos:')}{' '}
                {filteredStudents.filter(s => Boolean(s.photoDataUrl)).length}/{filteredStudents.length})
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeExam?.id || ''}
            onChange={e => setSelectedExamId(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {exams.length === 0 && <option value="">{tr(lang, 'সাধারণ পরীক্ষা', 'General Exam')}</option>}
            {exams.map(ex => (
              <option key={ex.id} value={ex.id}>{ex.name}</option>
            ))}
          </select>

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

          <button
            type="button"
            onClick={handleSaveTemplate}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" /> {tr(lang, 'টেমপ্লেট সেভ', 'Save Template')}
          </button>

          <button
            type="button"
            onClick={handleBulkExportPdf}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> {tr(lang, `বাল্ক PDF (${filteredStudents.length})`, `Bulk PDF (${filteredStudents.length})`)}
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

      {/* Interactive Designer + Properties */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 print:hidden">
        <div className="lg:col-span-4 bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-stone-900 dark:text-white">
            {tr(lang, 'কেন্দ্র ও নির্দেশনা', 'Centre & Instructions')}
          </h3>
          <div>
            <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'পরীক্ষা কেন্দ্র', 'Exam Centre')}</label>
            <input
              value={examCentre}
              onChange={e => setExamCentre(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'নির্দেশনা', 'Instructions')}</label>
            <textarea
              rows={3}
              value={instructions}
              onChange={e => setInstructions(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          {selectedEl && (
            <div className="pt-3 border-t border-stone-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                {tr(lang, 'নির্বাচিত এলিমেন্ট:', 'Selected Element:')} {selectedEl.label}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label>
                  X (%)
                  <input
                    type="number"
                    value={selectedEl.x}
                    onChange={e =>
                      setTpl(p => ({
                        ...p,
                        elements: p.elements.map(x => (x.id === selectedEl.id ? { ...x, x: Number(e.target.value) } : x)),
                      }))
                    }
                    className="w-full px-2 py-1 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </label>
                <label>
                  Y (%)
                  <input
                    type="number"
                    value={selectedEl.y}
                    onChange={e =>
                      setTpl(p => ({
                        ...p,
                        elements: p.elements.map(x => (x.id === selectedEl.id ? { ...x, y: Number(e.target.value) } : x)),
                      }))
                    }
                    className="w-full px-2 py-1 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </label>
                <label>
                  Width (%)
                  <input
                    type="number"
                    value={selectedEl.width}
                    onChange={e =>
                      setTpl(p => ({
                        ...p,
                        elements: p.elements.map(x => (x.id === selectedEl.id ? { ...x, width: Number(e.target.value) } : x)),
                      }))
                    }
                    className="w-full px-2 py-1 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </label>
                <label>
                  Font (px)
                  <input
                    type="number"
                    value={selectedEl.fontSize}
                    onChange={e =>
                      setTpl(p => ({
                        ...p,
                        elements: p.elements.map(x => (x.id === selectedEl.id ? { ...x, fontSize: Number(e.target.value) } : x)),
                      }))
                    }
                    className="w-full px-2 py-1 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Interactive Drag Canvas */}
        <div className="lg:col-span-8 bg-stone-100 dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-stone-500 mb-2">
            {tr(lang, 'যেকোনো অংশ ড্র্যাগ করে অবস্থান পরিবর্তন করুন:', 'Drag elements to reposition:')}
          </div>
          <div
            ref={canvasRef}
            className="relative w-full bg-white text-slate-900 shadow-sm overflow-hidden select-none"
            style={{
              aspectRatio: `${tpl.widthMm} / ${tpl.heightMm}`,
              border: `3px double ${tpl.borderColor}`,
            }}
          >
            {tpl.elements
              .filter(el => el.visible)
              .map(el => (
                <div
                  key={el.id}
                  onMouseDown={e => handleDragStart(e, el)}
                  style={{
                    position: 'absolute',
                    left: `${el.x}%`,
                    top: `${el.y}%`,
                    width: `${el.width}%`,
                    height: `${el.height}%`,
                    fontSize: `${el.fontSize}px`,
                    fontWeight: el.fontWeight,
                    textAlign: el.align,
                    color: el.color,
                  }}
                  className={`cursor-move border ${
                    selectedElId === el.id
                      ? 'border-emerald-600 bg-emerald-50/30'
                      : 'border-dashed border-stone-300'
                  } p-1 overflow-hidden`}
                >
                  <span className="text-[10px] font-semibold text-stone-700">{el.label}</span>
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* 2-up Printable A4 Preview */}
      <div className="space-y-6">
        {(studentPairs.length > 0 ? studentPairs : [[undefined] as unknown as StudentRecord[]]).map(
          (pair, pageIdx) => (
            <div
              key={pageIdx}
              ref={el => {
                bulkPageRefs.current[pageIdx] = el;
              }}
              className="bg-white p-6 border border-stone-200 rounded-xl space-y-6 max-w-[794px] mx-auto"
            >
              {pair.map((st, cardIdx) => (
                <div key={st?.id || cardIdx}>{renderAdmitCard(st)}</div>
              ))}
            </div>
          )
        )}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 2. STUDENT & TEACHER ID CARD DESIGNER (FRONT/BACK + QR CODE)       */
/* ------------------------------------------------------------------ */
interface IdCardDesignerModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  templates: DesignTemplateRecord[];
  students: StudentRecord[];
  staff: StaffRecord[];
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const IdCardDesignerModule: React.FC<IdCardDesignerModuleProps> = ({
  lang,
  profile,
  templates,
  students,
  staff,
  onChanged,
  onNotice,
}) => {
  const idTemplates = useMemo(() => templates.filter(t => t.type === 'id_card'), [templates]);
  const [tpl, setTpl] = useState<DesignTemplateRecord>(() => idTemplates[0] || DEFAULT_ID_TEMPLATE);
  const [targetType, setTargetType] = useState<'student' | 'staff'>('student');
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape' | 'custom'>('portrait');
  const [customW, setCustomW] = useState(54);
  const [customH, setCustomH] = useState(86);
  const [classFilter, setClassFilter] = useState('All');
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  const gridRef = useRef<HTMLDivElement>(null);

  const widthMm = orientation === 'portrait' ? 54 : orientation === 'landscape' ? 86 : customW;
  const heightMm = orientation === 'portrait' ? 86 : orientation === 'landscape' ? 54 : customH;

  const people = useMemo(() => {
    if (targetType === 'student') {
      return students
        .filter(s => s.status === 'Active' && (classFilter === 'All' || s.className === classFilter))
        .map(s => ({
          id: s.id,
          code: s.studentId,
          name: lang === 'bn' ? s.nameBn || s.nameEn : s.nameEn,
          subline: `${s.className} (${s.sectionName}) · Roll ${s.rollNumber}`,
          guardianOrDept: `${tr(lang, 'পিতা:', 'Father:')} ${s.fatherName}`,
          phone: s.guardianPhone,
          blood: s.bloodGroup || 'N/A',
          address: s.presentAddress,
          photo: s.photoDataUrl,
        }));
    }
    return staff
      .filter(s => s.employmentStatus === 'Active')
      .map(s => ({
        id: s.id,
        code: s.employeeId,
        name: lang === 'bn' ? s.nameBn || s.name : s.name,
        subline: `${s.designation} · ${s.department}`,
        guardianOrDept: `${tr(lang, 'বিষয়:', 'Subject:')} ${s.subject}`,
        phone: s.mobile,
        blood: 'Staff ID',
        address: s.address,
        photo: s.photoDataUrl,
      }));
  }, [targetType, students, staff, classFilter, lang]);

  useEffect(() => {
    let cancelled = false;
    async function genQrs() {
      const next: Record<string, string> = {};
      if (targetType === 'student') {
        const activeTargetStudents = students.filter(
          s => s.status === 'Active' && (classFilter === 'All' || s.className === classFilter)
        );
        const provisioned = await ensureStudentsHaveQrTokens(activeTargetStudents);
        if (cancelled) return;
        for (const stu of provisioned) {
          const payload = buildStudentQrPayload(stu);
          if (!payload) continue;
          next[stu.id] = await QRCode.toDataURL(payload, { width: 160, margin: 1 });
        }
      } else {
        for (const p of people) {
          const payload = `idsc-staff:${p.code}`;
          next[p.id] = await QRCode.toDataURL(payload, { width: 160, margin: 1 });
        }
      }
      if (!cancelled) setQrMap(next);
    }
    void genQrs();
    return () => {
      cancelled = true;
    };
  }, [targetType, students, classFilter, people]);

  const classes = useMemo(() => Array.from(new Set(students.map(s => s.className))).sort(), [students]);

  const handleSaveTemplate = async () => {
    await erpDb.designTemplates.put({
      ...tpl,
      widthMm,
      heightMm,
      updatedAt: new Date().toISOString(),
    });
    onChanged();
    onNotice(tr(lang, 'আইডি কার্ড টেমপ্লেট সংরক্ষিত হয়েছে।', 'ID Card template saved.'));
  };

  const handleExportPdf = async () => {
    if (!gridRef.current) return;
    await exportElementsToPdf([gridRef.current], `ID_Cards_${targetType}_${side}`);
    onNotice(tr(lang, 'আইডি কার্ড PDF ডাউনলোড হয়েছে।', 'ID Cards PDF exported.'));
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'আইডি কার্ড ডিজাইনার (QR কোডসহ)', 'Student & Staff ID Card Designer')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'ফ্রন্ট/ব্যাক সাইড, পোর্ট্রেট/ল্যান্ডস্কেপ/কাস্টম মাপ এবং মাল্টি-কার্ড A4 শিট।', 'Front/back view, portrait/landscape/custom size, QR verification & multi-card A4 print.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTargetType('student')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
              targetType === 'student'
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'border-stone-200 dark:border-slate-700'
            }`}
          >
            {tr(lang, 'শিক্ষার্থী', 'Students')}
          </button>
          <button
            type="button"
            onClick={() => setTargetType('staff')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
              targetType === 'staff'
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'border-stone-200 dark:border-slate-700'
            }`}
          >
            {tr(lang, 'শিক্ষক ও স্টাফ', 'Teachers & Staff')}
          </button>

          <button
            type="button"
            onClick={() => setSide(s => (s === 'front' ? 'back' : 'front'))}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700"
          >
            {side === 'front' ? tr(lang, 'সামনের অংশ (Front)', 'Front Side') : tr(lang, 'পিছনের অংশ (Back)', 'Back Side')}
          </button>

          <select
            value={orientation}
            onChange={e => setOrientation(e.target.value as 'portrait' | 'landscape' | 'custom')}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="portrait">CR80 Portrait (54×86mm)</option>
            <option value="landscape">CR80 Landscape (86×54mm)</option>
            <option value="custom">{tr(lang, 'কাস্টম মাপ', 'Custom mm')}</option>
          </select>

          {targetType === 'student' && (
            <select
              value={classFilter}
              onChange={e => setClassFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="All">{tr(lang, 'সকল শ্রেণি', 'All Classes')}</option>
              {classes.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={handleSaveTemplate}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> {tr(lang, 'সেভ', 'Save')}
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> PDF
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1"
          >
            <Printer className="w-3.5 h-3.5" /> {tr(lang, 'প্রিন্ট', 'Print')}
          </button>
        </div>
      </div>

      {orientation === 'custom' && (
        <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 flex items-center gap-4 text-xs print:hidden">
          <label className="flex items-center gap-2">
            Width (mm)
            <input
              type="number"
              value={customW}
              onChange={e => setCustomW(Math.max(40, Number(e.target.value)))}
              className="w-20 px-2 py-1 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </label>
          <label className="flex items-center gap-2">
            Height (mm)
            <input
              type="number"
              value={customH}
              onChange={e => setCustomH(Math.max(40, Number(e.target.value)))}
              className="w-20 px-2 py-1 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </label>
        </div>
      )}

      {/* Multi-card A4 Grid */}
      <div
        ref={gridRef}
        className="bg-white p-6 rounded-xl border border-stone-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 justify-items-center"
      >
        {people.length === 0 ? (
          <div className="col-span-full py-10 text-sm text-stone-400">
            {tr(lang, 'কার্ড তৈরির জন্য কোনো রেকর্ড পাওয়া যায়নি।', 'No active records found for ID card generation.')}
          </div>
        ) : (
          people.map(person => (
            <div
              key={person.id}
              className="relative bg-white text-slate-900 border-2 rounded-lg overflow-hidden shadow-xs flex flex-col justify-between p-3"
              style={{
                width: orientation === 'landscape' ? '320px' : '220px',
                height: orientation === 'landscape' ? '205px' : '340px',
                borderColor: tpl.borderColor,
              }}
            >
              {side === 'front' ? (
                <>
                  <div className="flex items-center gap-2 border-b border-stone-200 pb-2">
                    {profile.logoDataUrl && (
                      <img src={profile.logoDataUrl} alt="Logo" className="w-8 h-8 object-contain" />
                    )}
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold leading-tight text-emerald-900 truncate">
                        {lang === 'bn' ? profile.nameBn : profile.nameEn}
                      </div>
                      <div className="text-[9px] text-slate-500 uppercase tracking-wider">
                        {targetType === 'student' ? tr(lang, 'শিক্ষার্থী পরিচয়পত্র', 'Student ID Card') : tr(lang, 'স্টাফ পরিচয়পত্র', 'Staff ID Card')}
                      </div>
                    </div>
                  </div>

                  <div className={`flex ${orientation === 'landscape' ? 'flex-row items-center gap-3' : 'flex-col items-center text-center gap-1.5'} my-auto`}>
                    <div className="w-16 h-20 rounded border border-stone-300 bg-stone-50 overflow-hidden shrink-0 flex items-center justify-center">
                      {person.photo ? (
                        <img src={person.photo} alt={person.name} className="w-full h-full object-cover object-top" />
                      ) : (
                        <span className="text-[10px] text-stone-400">Photo</span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{person.name}</div>
                      <div className="text-[10px] text-emerald-800 font-semibold">{person.subline}</div>
                      <div className="text-[10px] text-slate-600 font-mono">ID: {person.code}</div>
                      <div className="text-[9.5px] text-slate-500 truncate">{person.guardianOrDept}</div>
                      <div className="text-[9.5px] text-slate-500 font-mono">{person.phone}</div>
                    </div>
                  </div>

                  <div className="flex items-end justify-between pt-1.5 border-t border-stone-200">
                    {qrMap[person.id] ? (
                      <img src={qrMap[person.id]} alt="QR" className="w-9 h-9" />
                    ) : (
                      <div className="w-9 h-9 bg-stone-100" />
                    )}
                    <div className="text-right">
                      {profile.signatureDataUrl && (
                        <img src={profile.signatureDataUrl} alt="Sign" className="h-4 ml-auto object-contain" />
                      )}
                      <div className="text-[8.5px] border-t border-slate-500 pt-0.5 font-semibold">
                        {tr(lang, 'অধ্যক্ষ', 'Principal')}
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex flex-col justify-between h-full text-[10px] text-slate-700">
                  <div>
                    <div className="font-bold text-emerald-900 border-b border-stone-200 pb-1 mb-2">
                      {tr(lang, 'জরুরি তথ্য', 'Emergency Information')}
                    </div>
                    <p><strong>ID:</strong> <span className="font-mono">{person.code}</span></p>
                    <p><strong>{tr(lang, 'রক্তের গ্রুপ:', 'Blood Group:')}</strong> {person.blood}</p>
                    <p><strong>{tr(lang, 'মোবাইল:', 'Phone:')}</strong> <span className="font-mono">{person.phone || '—'}</span></p>
                    <p className="mt-1"><strong>{tr(lang, 'ঠিকানা:', 'Address:')}</strong> {person.address || profile.addressEn}</p>
                  </div>
                  <div className="flex items-center justify-between border-t border-stone-200 pt-2">
                    <div className="text-[8.5px] leading-tight text-slate-500 max-w-[130px]">
                      {tr(
                        lang,
                        'কার্ডটি পাওয়া গেলে অনুগ্রহ করে বিদ্যালয় অফিসে জমা দিন।',
                        'If found, please return to the school office.'
                      )}
                      <div className="font-semibold text-slate-700 mt-0.5">{profile.phone || profile.website}</div>
                    </div>
                    {qrMap[person.id] && <img src={qrMap[person.id]} alt="QR" className="w-11 h-11" />}
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
