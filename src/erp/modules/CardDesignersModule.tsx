import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { CreditCard, Download, FileBadge, Printer, QrCode, Save, Search } from 'lucide-react';
import { DEFAULT_ADMIT_TEMPLATE, DEFAULT_ID_TEMPLATE, erpDb } from '../../db/erpDatabase';
import { tr } from '../i18n';
import { exportElementsToPdf } from '../services/erpExportService';
import { SCHOOL_LOGO_URL } from '../../services/logoAsset';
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
  const [cardStyle, setCardStyle] = useState<'official_wave' | 'classic_erp'>('official_wave');
  const [showFrontQr, setShowFrontQr] = useState(false);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape' | 'custom'>('portrait');
  const [customW, setCustomW] = useState(54);
  const [customH, setCustomH] = useState(86);
  const [classFilter, setClassFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  const gridRef = useRef<HTMLDivElement>(null);

  const widthMm = orientation === 'portrait' ? 54 : orientation === 'landscape' ? 86 : customW;
  const heightMm = orientation === 'portrait' ? 86 : orientation === 'landscape' ? 54 : customH;
  const logoSrc = profile.logoDataUrl || SCHOOL_LOGO_URL;

  const people = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (targetType === 'student') {
      return students
        .filter(s => s.status === 'Active' && (classFilter === 'All' || s.className === classFilter))
        .filter(s => {
          if (!q) return true;
          return (
            s.nameEn.toLowerCase().includes(q) ||
            (s.nameBn || '').toLowerCase().includes(q) ||
            s.studentId.toLowerCase().includes(q) ||
            String(s.rollNumber || '').toLowerCase().includes(q)
          );
        })
        .map(s => ({
          id: s.id,
          code: s.studentId,
          name: lang === 'bn' ? s.nameBn || s.nameEn : s.nameEn,
          className: s.className,
          sectionName: s.sectionName || '—',
          rollNumber: s.rollNumber || '—',
          subline: `${s.className} (${s.sectionName}) · Roll ${s.rollNumber}`,
          guardianOrDept: `${tr(lang, 'পিতা:', 'Father:')} ${s.fatherName || '—'}`,
          phone: s.guardianPhone,
          blood: s.bloodGroup || 'N/A',
          address: s.presentAddress,
          photo: s.photoDataUrl,
        }));
    }
    return staff
      .filter(s => s.employmentStatus === 'Active')
      .filter(s => {
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          (s.nameBn || '').toLowerCase().includes(q) ||
          s.employeeId.toLowerCase().includes(q) ||
          s.designation.toLowerCase().includes(q)
        );
      })
      .map(s => ({
        id: s.id,
        code: s.employeeId,
        name: lang === 'bn' ? s.nameBn || s.name : s.name,
        className: s.designation || 'Staff',
        sectionName: s.department || 'General',
        rollNumber: s.employeeId,
        subline: `${s.designation} · ${s.department}`,
        guardianOrDept: `${tr(lang, 'বিষয়:', 'Subject:')} ${s.subject || '—'}`,
        phone: s.mobile,
        blood: 'Staff ID',
        address: s.address,
        photo: s.photoDataUrl,
      }));
  }, [targetType, students, staff, classFilter, searchQuery, lang]);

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
            {tr(lang, 'রেড-ব্ল্যাক অফিশিয়াল ওয়েভ ডিজাইন, ফ্রন্ট/ব্যাক সাইড ও প্রিন্ট/PDF।', 'Official wave design, front/back view, QR verification & multi-card A4 print.')}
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
            value={cardStyle}
            onChange={e => setCardStyle(e.target.value as 'official_wave' | 'classic_erp')}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="official_wave">{tr(lang, 'অফিশিয়াল ওয়েভ (রেড-ব্ল্যাক)', 'Official Wave (Red & Black)')}</option>
            <option value="classic_erp">{tr(lang, 'ক্লাসিক ইআরপি', 'Classic ERP')}</option>
          </select>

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

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={tr(lang, 'নাম / ID খুঁজুন...', 'Search name or ID...')}
              className="pl-7 pr-2.5 py-1.5 text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 w-36 sm:w-44"
            />
          </div>

          {side === 'front' && cardStyle === 'official_wave' && (
            <button
              type="button"
              onClick={() => setShowFrontQr(v => !v)}
              className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1 ${
                showFrontQr
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700'
                  : 'border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300'
              }`}
              title={tr(lang, 'কার্ডের সামনের দিকে QR কোড দেখান/লুকান', 'Show/hide compact QR code on front side')}
            >
              <QrCode className="w-3.5 h-3.5" />
              {showFrontQr ? tr(lang, 'Front QR: চালু', 'Front QR: On') : tr(lang, 'Front QR: বন্ধ', 'Front QR: Off')}
            </button>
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

      {/* Multi-card A4 Grid — explicit hex colors so html2canvas PDF export renders without oklch issues */}
      <div
        ref={gridRef}
        className="p-6 rounded-xl border grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 justify-items-center print:border-0 print:p-0"
        style={{
          backgroundColor: '#ffffff',
          borderColor: '#e7e5e4',
          color: '#0f172a',
        }}
      >
        {people.length === 0 ? (
          <div className="col-span-full py-10 text-sm" style={{ color: '#94a3b8' }}>
            {tr(lang, 'কার্ড তৈরির জন্য কোনো রেকর্ড পাওয়া যায়নি।', 'No active records found for ID card generation.')}
          </div>
        ) : (
          people.map(person => {
            const isLandscape = orientation === 'landscape';
            const cardW = isLandscape ? 320 : 220;
            const cardH = isLandscape ? 205 : 340;

            if (cardStyle === 'official_wave') {
              return (
                <div
                  key={person.id}
                  style={{
                    position: 'relative',
                    width: `${cardW}px`,
                    height: `${cardH}px`,
                    backgroundColor: '#ffffff',
                    color: '#0f172a',
                    border: '1px solid #cbd5e1',
                    borderRadius: '2px',
                    overflow: 'hidden',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.08)',
                    WebkitPrintColorAdjust: 'exact',
                    printColorAdjust: 'exact',
                    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                  }}
                >
                  {side === 'front' ? (
                    isLandscape ? (
                      /* ---------- OFFICIAL WAVE: LANDSCAPE FRONT (320×205) ---------- */
                      <>
                        <svg
                          width={320}
                          height={205}
                          viewBox="0 0 320 205"
                          style={{ position: 'absolute', inset: 0, display: 'block', pointerEvents: 'none' }}
                        >
                          {/* Upper-left black canopy */}
                          <path
                            d="M 0 12 L 170 0 L 146 155 C 134 182, 118 198, 92 205 L 0 205 Z"
                            fill="#000000"
                          />
                          {/* Royal blue hairline along black edge */}
                          <path
                            d="M 170 0 L 146 155 C 134 182, 118 198, 92 205"
                            fill="none"
                            stroke="#1e4b96"
                            strokeWidth="2"
                          />
                          {/* Left crimson wave + circular photo halo */}
                          <path
                            d="M 0 0 L 36 0 C 48 36, 62 56, 76 62 A 46 46 0 1 1 76 154 C 50 154, 24 166, 16 186 L 16 205 L 0 205 Z"
                            fill="#e31b1b"
                          />
                        </svg>

                        {/* Top-left crest */}
                        <div
                          style={{
                            position: 'absolute',
                            top: '8px',
                            left: '116px',
                            width: '42px',
                            height: '42px',
                            borderRadius: '9999px',
                            backgroundColor: '#ffffff',
                            border: '2px solid #1e4b96',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            overflow: 'hidden',
                            padding: '2px',
                          }}
                        >
                          <img
                            src={logoSrc}
                            alt="School Crest"
                            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                          />
                        </div>

                        {/* Circular Photo */}
                        <div
                          style={{
                            position: 'absolute',
                            top: '68px',
                            left: '36px',
                            width: '80px',
                            height: '80px',
                            borderRadius: '9999px',
                            backgroundColor: '#e5e7eb',
                            border: '2.5px solid #1e4b96',
                            overflow: 'hidden',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {person.photo ? (
                            <img
                              src={person.photo}
                              alt={person.name}
                              style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }}
                            />
                          ) : (
                            <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>Photo</span>
                          )}
                        </div>

                        {/* Right White Info Block */}
                        <div
                          style={{
                            position: 'absolute',
                            top: '18px',
                            left: '164px',
                            right: '12px',
                            bottom: '10px',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'center',
                          }}
                        >
                          <div
                            style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              color: '#1e4b96',
                              textAlign: 'center',
                              textTransform: 'uppercase',
                              letterSpacing: '0.03em',
                              marginBottom: '6px',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {lang === 'bn' ? profile.nameBn : profile.nameEn}
                          </div>

                          <div
                            style={{
                              fontSize: '13px',
                              fontWeight: 700,
                              color: '#0f172a',
                              textAlign: 'center',
                              lineHeight: 1.2,
                            }}
                          >
                            {person.name}
                          </div>

                          <div
                            style={{
                              height: '1.5px',
                              backgroundColor: '#1e4b96',
                              marginTop: '6px',
                              marginBottom: '8px',
                              width: '100%',
                            }}
                          />

                          <div style={{ fontSize: '10.5px', lineHeight: 1.45, color: '#0f172a', paddingRight: showFrontQr ? '40px' : '0px' }}>
                            <div style={{ display: 'flex' }}>
                              <span style={{ width: '50px', flexShrink: 0 }}>
                                {targetType === 'student' ? 'Class' : 'Desig.'}
                              </span>
                              <span style={{ width: '8px', flexShrink: 0 }}>:</span>
                              <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {person.className}
                              </span>
                            </div>
                            <div style={{ display: 'flex' }}>
                              <span style={{ width: '50px', flexShrink: 0 }}>
                                {targetType === 'student' ? 'SID' : 'ID'}
                              </span>
                              <span style={{ width: '8px', flexShrink: 0 }}>:</span>
                              <span style={{ fontWeight: 600, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
                                {person.code}
                              </span>
                            </div>
                            <div style={{ display: 'flex' }}>
                              <span style={{ width: '50px', flexShrink: 0 }}>
                                {targetType === 'student' ? 'SECTION' : 'DEPT'}
                              </span>
                              <span style={{ width: '8px', flexShrink: 0 }}>:</span>
                              <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {person.sectionName}
                              </span>
                            </div>
                          </div>

                          {showFrontQr && qrMap[person.id] && (
                            <img
                              src={qrMap[person.id]}
                              alt="QR"
                              style={{
                                position: 'absolute',
                                right: '0px',
                                bottom: '0px',
                                width: '36px',
                                height: '36px',
                                backgroundColor: '#ffffff',
                                border: '1px solid #e2e8f0',
                                padding: '1px',
                              }}
                            />
                          )}
                        </div>
                      </>
                    ) : (
                      /* ---------- OFFICIAL WAVE: PORTRAIT FRONT (220×340 — EXACT SCREENSHOT LAYOUT) ---------- */
                      <>
                        <svg
                          width={220}
                          height={340}
                          viewBox="0 0 220 340"
                          style={{ position: 'absolute', inset: 0, display: 'block', pointerEvents: 'none' }}
                        >
                          {/* Upper-right black canopy */}
                          <path
                            d="M 10 0 L 220 0 L 220 173 C 204 194, 178 208, 144 213 L 10 180 Z"
                            fill="#000000"
                          />
                          {/* Crisp royal-blue border curve under lower-right black area */}
                          <path
                            d="M 220 173 C 204 194, 178 208, 144 213"
                            fill="none"
                            stroke="#1e4b96"
                            strokeWidth="1.8"
                          />
                          {/* Left crimson ribbon, wave under crest, circular photo halo & vertical left bar */}
                          <path
                            d="M 0 0 L 11 0 C 18 56, 62 88, 114 88 A 62 62 0 1 1 114 212 C 78 212, 54 206, 36 209 C 24 211, 18 217, 18 228 L 18 340 L 0 340 Z"
                            fill="#e31b1b"
                          />
                        </svg>

                        {/* Centered Top School Crest Circle */}
                        <div
                          style={{
                            position: 'absolute',
                            top: '15px',
                            left: '83px',
                            width: '62px',
                            height: '62px',
                            borderRadius: '9999px',
                            backgroundColor: '#ffffff',
                            border: '2.5px solid #1e4b96',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            overflow: 'hidden',
                            padding: '3px',
                          }}
                        >
                          <img
                            src={logoSrc}
                            alt="School Crest"
                            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                          />
                        </div>

                        {/* Centered Student / Staff Circular Photo Frame */}
                        <div
                          style={{
                            position: 'absolute',
                            top: '95px',
                            left: '59px',
                            width: '110px',
                            height: '110px',
                            borderRadius: '9999px',
                            backgroundColor: '#e5e7eb',
                            border: '2.5px solid #1e4b96',
                            overflow: 'hidden',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {person.photo ? (
                            <img
                              src={person.photo}
                              alt={person.name}
                              style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }}
                            />
                          ) : (
                            <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>Photo</span>
                          )}
                        </div>

                        {/* White Info Block Below Wave */}
                        <div
                          style={{
                            position: 'absolute',
                            top: '223px',
                            left: '24px',
                            right: '10px',
                            bottom: '8px',
                            display: 'flex',
                            flexDirection: 'column',
                          }}
                        >
                          {/* Centered Name */}
                          <div
                            style={{
                              fontSize: '12px',
                              fontWeight: 700,
                              color: '#0f172a',
                              textAlign: 'center',
                              lineHeight: 1.2,
                              minHeight: '16px',
                              paddingLeft: '4px',
                              paddingRight: '4px',
                              overflow: 'hidden',
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                            }}
                          >
                            {person.name}
                          </div>

                          {/* Horizontal Royal-Blue Divider */}
                          <div
                            style={{
                              height: '1.5px',
                              backgroundColor: '#1e4b96',
                              width: '94%',
                              marginLeft: 'auto',
                              marginRight: 'auto',
                              marginTop: '6px',
                              marginBottom: '8px',
                            }}
                          />

                          {/* Aligned Class / SID / SECTION Rows */}
                          <div
                            style={{
                              fontSize: '10.5px',
                              lineHeight: 1.5,
                              color: '#0f172a',
                              paddingLeft: '4px',
                              paddingRight: showFrontQr ? '40px' : '4px',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'baseline' }}>
                              <span style={{ width: '52px', flexShrink: 0, fontWeight: 500 }}>
                                {targetType === 'student' ? 'Class' : 'Desig.'}
                              </span>
                              <span style={{ width: '10px', flexShrink: 0 }}>:</span>
                              <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {person.className}
                              </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'baseline' }}>
                              <span style={{ width: '52px', flexShrink: 0, fontWeight: 500 }}>
                                {targetType === 'student' ? 'SID' : 'ID'}
                              </span>
                              <span style={{ width: '10px', flexShrink: 0 }}>:</span>
                              <span style={{ fontWeight: 600, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
                                {person.code}
                              </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'baseline' }}>
                              <span style={{ width: '52px', flexShrink: 0, fontWeight: 500 }}>
                                {targetType === 'student' ? 'SECTION' : 'DEPT'}
                              </span>
                              <span style={{ width: '10px', flexShrink: 0 }}>:</span>
                              <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {person.sectionName}
                              </span>
                            </div>
                          </div>

                          {showFrontQr && qrMap[person.id] && (
                            <img
                              src={qrMap[person.id]}
                              alt="QR"
                              style={{
                                position: 'absolute',
                                right: '0px',
                                bottom: '0px',
                                width: '36px',
                                height: '36px',
                                backgroundColor: '#ffffff',
                                border: '1px solid #e2e8f0',
                                padding: '1px',
                              }}
                            />
                          )}
                        </div>
                      </>
                    )
                  ) : (
                    /* ---------- OFFICIAL WAVE: BACK SIDE (PORTRAIT & LANDSCAPE) ---------- */
                    <>
                      <svg
                        width={cardW}
                        height={cardH}
                        viewBox={`0 0 ${cardW} ${cardH}`}
                        style={{ position: 'absolute', inset: 0, display: 'block', pointerEvents: 'none' }}
                      >
                        <path
                          d={`M 0 0 L ${cardW} 0 L ${cardW} 46 Q ${cardW * 0.55} 64 14 44 L 14 ${cardH} L 0 ${cardH} Z`}
                          fill="#000000"
                        />
                        <path
                          d={`M 0 0 L 14 0 L 14 ${cardH} L 0 ${cardH} Z`}
                          fill="#e31b1b"
                        />
                        <path
                          d={`M 14 44 Q ${cardW * 0.55} 64 ${cardW} 46`}
                          fill="none"
                          stroke="#1e4b96"
                          strokeWidth="2"
                        />
                      </svg>

                      <div
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          height: '100%',
                          paddingLeft: '22px',
                          paddingRight: '12px',
                          paddingTop: '10px',
                          paddingBottom: '10px',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                        }}
                      >
                        {/* Top School Title on black band */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '34px' }}>
                          <div
                            style={{
                              width: '28px',
                              height: '28px',
                              borderRadius: '9999px',
                              backgroundColor: '#ffffff',
                              border: '1.5px solid #1e4b96',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              overflow: 'hidden',
                              padding: '2px',
                              flexShrink: 0,
                            }}
                          >
                            <img src={logoSrc} alt="Crest" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: '9.5px',
                                fontWeight: 700,
                                color: '#ffffff',
                                lineHeight: 1.2,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {lang === 'bn' ? profile.nameBn : profile.nameEn}
                            </div>
                            <div style={{ fontSize: '8px', color: '#cbd5e1' }}>
                              {tr(lang, 'জরুরি তথ্য ও যাচাইকরণ', 'Emergency & Verification')}
                            </div>
                          </div>
                        </div>

                        {/* Middle Emergency Details */}
                        <div
                          style={{
                            fontSize: isLandscape ? '9.5px' : '10px',
                            lineHeight: 1.45,
                            color: '#0f172a',
                            marginTop: '12px',
                            marginBottom: 'auto',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div>
                                <strong>{targetType === 'student' ? 'SID:' : 'ID:'}</strong>{' '}
                                <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{person.code}</span>
                              </div>
                              <div>
                                <strong>{tr(lang, 'রক্তের গ্রুপ:', 'Blood Group:')}</strong> {person.blood}
                              </div>
                              <div>
                                <strong>{tr(lang, 'মোবাইল:', 'Phone:')}</strong>{' '}
                                <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{person.phone || '—'}</span>
                              </div>
                              <div style={{ marginTop: '2px' }}>
                                <strong>{tr(lang, 'অভিভাবক:', 'Guardian:')}</strong> {person.guardianOrDept}
                              </div>
                              <div style={{ marginTop: '2px' }}>
                                <strong>{tr(lang, 'ঠিকানা:', 'Address:')}</strong> {person.address || profile.addressEn}
                              </div>
                            </div>
                            {isLandscape && qrMap[person.id] && (
                              <img
                                src={qrMap[person.id]}
                                alt="QR"
                                style={{ width: '58px', height: '58px', flexShrink: 0, border: '1px solid #e2e8f0' }}
                              />
                            )}
                          </div>
                        </div>

                        {/* Bottom QR + Signature */}
                        <div
                          style={{
                            borderTop: '1.5px solid #1e4b96',
                            paddingTop: '6px',
                            display: 'flex',
                            alignItems: 'flex-end',
                            justifyContent: 'space-between',
                            gap: '8px',
                          }}
                        >
                          {!isLandscape && qrMap[person.id] ? (
                            <img
                              src={qrMap[person.id]}
                              alt="QR"
                              style={{ width: '52px', height: '52px', border: '1px solid #e2e8f0', flexShrink: 0 }}
                            />
                          ) : (
                            <div style={{ fontSize: '8px', color: '#475569', maxWidth: '150px', lineHeight: 1.25 }}>
                              {tr(lang, 'কার্ডটি পাওয়া গেলে বিদ্যালয় অফিসে জমা দিন।', 'If found, please return to the school office.')}
                              <div style={{ fontWeight: 700, color: '#0f172a', marginTop: '1px' }}>
                                {profile.phone || profile.website}
                              </div>
                            </div>
                          )}

                          <div style={{ textAlign: 'right', flex: 1 }}>
                            {!isLandscape && (
                              <div style={{ fontSize: '7.5px', color: '#475569', lineHeight: 1.2, marginBottom: '4px' }}>
                                {tr(lang, 'কার্ডটি পাওয়া গেলে বিদ্যালয় অফিসে জমা দিন।', 'If found, return to school office.')}
                                <div style={{ fontWeight: 700, color: '#0f172a' }}>{profile.phone || profile.website}</div>
                              </div>
                            )}
                            {profile.signatureDataUrl && (
                              <img
                                src={profile.signatureDataUrl}
                                alt="Sign"
                                style={{ height: '16px', marginLeft: 'auto', objectFit: 'contain', display: 'block' }}
                              />
                            )}
                            <div
                              style={{
                                fontSize: '8.5px',
                                borderTop: '1px solid #475569',
                                paddingTop: '2px',
                                fontWeight: 700,
                                display: 'inline-block',
                                minWidth: '58px',
                              }}
                            >
                              {tr(lang, 'অধ্যক্ষ', 'Principal')}
                            </div>
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            }

            /* ---------- CLASSIC ERP FALLBACK STYLE ---------- */
            return (
              <div
                key={person.id}
                style={{
                  position: 'relative',
                  width: `${cardW}px`,
                  height: `${cardH}px`,
                  backgroundColor: '#ffffff',
                  color: '#0f172a',
                  border: `2px solid ${tpl.borderColor || '#047857'}`,
                  borderRadius: '8px',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  padding: '12px',
                  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
                  WebkitPrintColorAdjust: 'exact',
                  printColorAdjust: 'exact',
                }}
              >
                {side === 'front' ? (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        borderBottom: '1px solid #e7e5e4',
                        paddingBottom: '8px',
                      }}
                    >
                      <img src={logoSrc} alt="Logo" style={{ width: '32px', height: '32px', objectFit: 'contain' }} />
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            lineHeight: 1.2,
                            color: '#064e3b',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {lang === 'bn' ? profile.nameBn : profile.nameEn}
                        </div>
                        <div style={{ fontSize: '9px', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          {targetType === 'student' ? tr(lang, 'শিক্ষার্থী পরিচয়পত্র', 'Student ID Card') : tr(lang, 'স্টাফ পরিচয়পত্র', 'Staff ID Card')}
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        flexDirection: isLandscape ? 'row' : 'column',
                        alignItems: 'center',
                        textAlign: isLandscape ? 'left' : 'center',
                        gap: isLandscape ? '12px' : '6px',
                        marginTop: 'auto',
                        marginBottom: 'auto',
                      }}
                    >
                      <div
                        style={{
                          width: '64px',
                          height: '80px',
                          borderRadius: '4px',
                          border: '1px solid #d6d3d1',
                          backgroundColor: '#fafaf9',
                          overflow: 'hidden',
                          flexShrink: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {person.photo ? (
                          <img src={person.photo} alt={person.name} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top' }} />
                        ) : (
                          <span style={{ fontSize: '10px', color: '#a8a29e' }}>Photo</span>
                        )}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {person.name}
                        </div>
                        <div style={{ fontSize: '10px', color: '#065f46', fontWeight: 600 }}>{person.subline}</div>
                        <div style={{ fontSize: '10px', color: '#475569', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
                          ID: {person.code}
                        </div>
                        <div style={{ fontSize: '9.5px', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {person.guardianOrDept}
                        </div>
                        <div style={{ fontSize: '9.5px', color: '#64748b', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
                          {person.phone}
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-end',
                        justifyContent: 'space-between',
                        paddingTop: '6px',
                        borderTop: '1px solid #e7e5e4',
                      }}
                    >
                      {qrMap[person.id] ? (
                        <img src={qrMap[person.id]} alt="QR" style={{ width: '36px', height: '36px' }} />
                      ) : (
                        <div style={{ width: '36px', height: '36px', backgroundColor: '#f5f5f4' }} />
                      )}
                      <div style={{ textAlign: 'right' }}>
                        {profile.signatureDataUrl && (
                          <img src={profile.signatureDataUrl} alt="Sign" style={{ height: '16px', marginLeft: 'auto', objectFit: 'contain' }} />
                        )}
                        <div style={{ fontSize: '8.5px', borderTop: '1px solid #64748b', paddingTop: '2px', fontWeight: 600 }}>
                          {tr(lang, 'অধ্যক্ষ', 'Principal')}
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', fontSize: '10px', color: '#334155' }}>
                    <div>
                      <div style={{ fontWeight: 700, color: '#064e3b', borderBottom: '1px solid #e7e5e4', paddingBottom: '4px', marginBottom: '8px' }}>
                        {tr(lang, 'জরুরি তথ্য', 'Emergency Information')}
                      </div>
                      <p><strong>ID:</strong> <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{person.code}</span></p>
                      <p><strong>{tr(lang, 'রক্তের গ্রুপ:', 'Blood Group:')}</strong> {person.blood}</p>
                      <p><strong>{tr(lang, 'মোবাইল:', 'Phone:')}</strong> <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{person.phone || '—'}</span></p>
                      <p style={{ marginTop: '4px' }}><strong>{tr(lang, 'ঠিকানা:', 'Address:')}</strong> {person.address || profile.addressEn}</p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid #e7e5e4', paddingTop: '8px' }}>
                      <div style={{ fontSize: '8.5px', lineHeight: 1.25, color: '#64748b', maxWidth: '130px' }}>
                        {tr(
                          lang,
                          'কার্ডটি পাওয়া গেলে অনুগ্রহ করে বিদ্যালয় অফিসে জমা দিন।',
                          'If found, please return to the school office.'
                        )}
                        <div style={{ fontWeight: 600, color: '#334155', marginTop: '2px' }}>{profile.phone || profile.website}</div>
                      </div>
                      {qrMap[person.id] && <img src={qrMap[person.id]} alt="QR" style={{ width: '44px', height: '44px' }} />}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
