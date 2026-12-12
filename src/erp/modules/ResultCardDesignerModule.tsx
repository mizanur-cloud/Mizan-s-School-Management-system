import React, { useMemo, useRef, useState } from 'react';
import { Download, Eye, Layers, Move, Plus, Printer, Save, Upload } from 'lucide-react';
import { DEFAULT_RESULT_TEMPLATE, erpDb } from '../../db/erpDatabase';
import { tr } from '../i18n';
import { exportElementsToPdf } from '../services/erpExportService';
import { computeExamResults } from '../services/resultCalculator';
import {
  DesignerElement,
  DesignTemplateRecord,
  ErpLanguage,
  ExamRecord,
  GradingRuleConfig,
  SchoolProfile,
  StudentMarkEntry,
  StudentRecord,
} from '../types';

interface ResultCardDesignerModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  templates: DesignTemplateRecord[];
  exams: ExamRecord[];
  students: StudentRecord[];
  marks: StudentMarkEntry[];
  gradingRules: GradingRuleConfig[];
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const ResultCardDesignerModule: React.FC<ResultCardDesignerModuleProps> = ({
  lang,
  profile,
  templates,
  exams,
  students,
  marks,
  gradingRules,
  onChanged,
  onNotice,
}) => {
  const resultTemplates = useMemo(
    () => templates.filter(t => t.type === 'result_card'),
    [templates]
  );

  const [activeTpl, setActiveTpl] = useState<DesignTemplateRecord>(
    () => resultTemplates[0] || DEFAULT_RESULT_TEMPLATE
  );
  const [selectedElId, setSelectedElId] = useState<string | null>(activeTpl.elements[0]?.id || null);
  const [selectedExamId, setSelectedExamId] = useState(exams[0]?.id || '');
  const [selectedStudentId, setSelectedStudentId] = useState(students[0]?.id || '');
  const [teacherComments, setTeacherComments] = useState('Promising progress. Keep up consistent study habits.');

  const canvasRef = useRef<HTMLDivElement>(null);
  const bulkRefs = useRef<(HTMLDivElement | null)[]>([]);

  const selectedExam = exams.find(e => e.id === selectedExamId) || exams[0];
  const rule =
    gradingRules.find(r => r.id === selectedExam?.gradingRuleId) ||
    gradingRules[0];

  const examResults = useMemo(() => {
    if (!selectedExam || !rule) return [];
    return computeExamResults(selectedExam, students, marks, rule);
  }, [selectedExam, students, marks, rule]);

  const previewResult =
    examResults.find(r => r.student.id === selectedStudentId) || examResults[0];

  const selectedEl = activeTpl.elements.find(el => el.id === selectedElId);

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
      setActiveTpl(prev => ({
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
    const saved: DesignTemplateRecord = { ...activeTpl, updatedAt: new Date().toISOString() };
    await erpDb.designTemplates.put(saved);
    onChanged();
    onNotice(tr(lang, 'রেজাল্ট কার্ড টেমপ্লেট সংরক্ষিত হয়েছে।', 'Result Card template saved.'));
  };

  const renderElementContent = (el: DesignerElement, res = previewResult) => {
    if (el.kind === 'logo') {
      return profile.logoDataUrl ? (
        <img src={profile.logoDataUrl} alt="Logo" className="w-full h-full object-contain" />
      ) : null;
    }
    if (el.kind === 'school_header') {
      return (
        <div className="leading-tight">
          <div className="font-bold" style={{ fontSize: `${el.fontSize}px`, color: el.color }}>
            {lang === 'bn' ? profile.nameBn : profile.nameEn}
          </div>
          <div className="text-[10px] text-stone-600">{lang === 'bn' ? profile.addressBn : profile.addressEn}</div>
        </div>
      );
    }
    if (el.kind === 'student_photo') {
      return res?.student.photoDataUrl ? (
        <img src={res.student.photoDataUrl} alt="Student" className="w-full h-full object-cover object-top border border-stone-300" />
      ) : (
        <div className="w-full h-full border border-dashed border-stone-400 flex items-center justify-center text-[9px] text-stone-400">
          Photo
        </div>
      );
    }
    if (el.kind === 'exam_title') {
      return (
        <div className="underline underline-offset-4" style={{ fontSize: `${el.fontSize}px`, color: el.color }}>
          {selectedExam ? (lang === 'bn' ? selectedExam.nameBn : selectedExam.name) : tr(lang, 'একাডেমিক ট্রান্সক্রিপ্ট / নম্বরপত্র', 'ACADEMIC TRANSCRIPT')}
        </div>
      );
    }
    if (el.kind === 'student_info') {
      const st = res?.student;
      return (
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px] leading-snug">
          <div><strong>Name:</strong> {st ? (lang === 'bn' ? st.nameBn : st.nameEn) : 'Sample Student'}</div>
          <div><strong>Roll:</strong> <span className="font-mono">{st?.rollNumber || '01'}</span></div>
          <div><strong>Class:</strong> {st?.className || 'Class 6'} ({st?.sectionName || 'A'})</div>
          <div><strong>Student ID:</strong> <span className="font-mono">{st?.studentId || 'STU-001'}</span></div>
          <div><strong>Father:</strong> {st?.fatherName || '-'}</div>
          <div><strong>Year:</strong> {st?.academicYear || '2026-2027'}</div>
        </div>
      );
    }
    if (el.kind === 'marks_table') {
      const subs = res?.subjects || [];
      return (
        <table className="w-full text-[10px] border-collapse border border-stone-400">
          <thead>
            <tr className="bg-stone-100">
              <th className="border border-stone-400 p-1 text-left">Subject</th>
              <th className="border border-stone-400 p-1 text-right">Full</th>
              <th className="border border-stone-400 p-1 text-right">Obtained</th>
              <th className="border border-stone-400 p-1 text-center">Grade</th>
              <th className="border border-stone-400 p-1 text-right">GPA</th>
            </tr>
          </thead>
          <tbody>
            {subs.slice(0, 10).map(s => (
              <tr key={s.subjectId}>
                <td className="border border-stone-400 p-1">{s.subjectName}</td>
                <td className="border border-stone-400 p-1 text-right font-mono">{s.fullMarks}</td>
                <td className="border border-stone-400 p-1 text-right font-mono">{s.isAbsent ? 'AB' : s.obtained}</td>
                <td className="border border-stone-400 p-1 text-center font-bold">{s.letter}</td>
                <td className="border border-stone-400 p-1 text-right font-mono">{s.gpa.toFixed(2)}</td>
              </tr>
            ))}
            {subs.length === 0 && (
              <tr><td colSpan={5} className="border border-stone-400 p-2 text-center text-stone-400">Select an Exam with marks to preview</td></tr>
            )}
          </tbody>
        </table>
      );
    }
    if (el.kind === 'gpa_summary') {
      return (
        <div className="border border-stone-300 p-1.5 rounded text-[11px]">
          <strong>Total:</strong> {res?.totalObtained ?? 0}/{res?.totalFullMarks ?? 0} · <strong>GPA:</strong> {res?.gpa?.toFixed(2) ?? '0.00'} · <strong>Grade:</strong> {res?.letterGrade ?? '-'}
        </div>
      );
    }
    if (el.kind === 'merit_position') {
      return (
        <div className="border border-stone-300 p-1.5 rounded text-[11px]">
          <strong>Merit Position:</strong> {res?.meritPosition ? `#${res.meritPosition}` : '-'}
        </div>
      );
    }
    if (el.kind === 'teacher_comments') {
      return <div className="text-[10px] italic">Remarks: {teacherComments}</div>;
    }
    if (el.kind === 'class_teacher_signature') {
      return (
        <div className="border-t border-stone-600 pt-1 text-[10px]">
          {tr(lang, 'শ্রেণি শিক্ষকের স্বাক্ষর', 'Class Teacher Signature')}
        </div>
      );
    }
    if (el.kind === 'principal_signature') {
      return (
        <div className="flex flex-col items-center">
          {profile.signatureDataUrl && <img src={profile.signatureDataUrl} alt="Sign" className="h-6 object-contain mb-0.5" />}
          <div className="border-t border-stone-600 pt-1 text-[10px] w-full">
            {tr(lang, 'অধ্যক্ষের স্বাক্ষর', 'Principal Signature')}
          </div>
        </div>
      );
    }
    return <div>{el.customText || el.label}</div>;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'ড্র্যাগ-অ্যান্ড-ড্রপ রেজাল্ট কার্ড ডিজাইনার', 'Drag-and-Drop Result Card Designer')}</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(lang, 'উপাদান টেনে সাজান, সাইজ পরিবর্তন করুন এবং এক ক্লিকে সকল শিক্ষার্থীর PDF তৈরি করুন', 'Drag and resize elements, customize fonts/borders, and export individual or bulk PDFs')}
          </p>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <button type="button" onClick={handleSaveTemplate} className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold flex items-center gap-1.5">
            <Save className="w-3.5 h-3.5" /> {tr(lang, 'টেমপ্লেট সেভ', 'Save Template')}
          </button>
          <button
            type="button"
            onClick={() => canvasRef.current && void exportElementsToPdf([canvasRef.current], `ResultCard_${previewResult?.student.nameEn || 'Preview'}`, activeTpl.pageSize === 'A4_LANDSCAPE' ? 'landscape' : 'portrait')}
            className="px-3 py-2 rounded-lg bg-[#145343] text-white font-bold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> {tr(lang, 'একক PDF', 'Single PDF')}
          </button>
          <button
            type="button"
            onClick={() => {
              const els = bulkRefs.current.filter((x): x is HTMLDivElement => x !== null);
              void exportElementsToPdf(els, `Bulk_ResultCards_${selectedExam?.name || 'Exam'}`, activeTpl.pageSize === 'A4_LANDSCAPE' ? 'landscape' : 'portrait');
            }}
            className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> {tr(lang, 'সকল শিক্ষার্থীর বাল্ক PDF', 'Bulk All PDF')}
          </button>
          <button type="button" onClick={() => window.print()} className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1">
            <Printer className="w-3.5 h-3.5" /> Print
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Properties Inspector */}
        <div className="no-print lg:col-span-4 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-4 text-xs">
          <div className="space-y-2">
            <label className="block font-bold">{tr(lang, 'টেমপ্লেট ও পেজ সাইজ', 'Template & Page Size')}</label>
            <select
              value={activeTpl.id}
              onChange={e => {
                const found = resultTemplates.find(t => t.id === e.target.value);
                if (found) setActiveTpl(found);
              }}
              className="w-full px-2.5 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {resultTemplates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={activeTpl.pageSize}
                onChange={e => {
                  const ps = e.target.value as DesignTemplateRecord['pageSize'];
                  setActiveTpl(prev => ({
                    ...prev,
                    pageSize: ps,
                    widthMm: ps === 'A4_LANDSCAPE' ? 297 : 210,
                    heightMm: ps === 'A4_LANDSCAPE' ? 210 : ps === 'TWO_PAGE' ? 594 : 297,
                  }));
                }}
                className="px-2 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="A4_PORTRAIT">A4 Portrait (1-Page)</option>
                <option value="A4_LANDSCAPE">A4 Landscape</option>
                <option value="TWO_PAGE">Two-Page Transcript</option>
                <option value="CUSTOM">Custom Size</option>
              </select>
              <select
                value={activeTpl.borderStyle}
                onChange={e => setActiveTpl(prev => ({ ...prev, borderStyle: e.target.value as any }))}
                className="px-2 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="double">Double Border</option>
                <option value="classic">Classic Solid</option>
                <option value="minimal">Minimal</option>
                <option value="none">No Border</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span>Border Color</span>
                <input type="color" value={activeTpl.borderColor} onChange={e => setActiveTpl(prev => ({ ...prev, borderColor: e.target.value }))} className="w-full h-7 rounded cursor-pointer" />
              </label>
              <label className="block">
                <span>Background Upload</span>
                <label className="mt-0.5 flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-stone-300 dark:border-slate-700 cursor-pointer">
                  <Upload className="w-3 h-3" /> BG Image
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const reader = new FileReader();
                      reader.onload = () => setActiveTpl(prev => ({ ...prev, backgroundDataUrl: String(reader.result || '') }));
                      reader.readAsDataURL(f);
                    }}
                  />
                </label>
              </label>
            </div>
          </div>

          <div className="border-t border-stone-200 dark:border-slate-800 pt-3 space-y-2">
            <div className="font-bold flex items-center gap-1"><Eye className="w-3.5 h-3.5" /> {tr(lang, 'লাইভ প্রিভিউ ডেটা', 'Live Data Preview')}</div>
            <select value={selectedExam?.id || ''} onChange={e => setSelectedExamId(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
              {exams.map(ex => <option key={ex.id} value={ex.id}>{ex.name}</option>)}
            </select>
            <select value={previewResult?.student.id || ''} onChange={e => setSelectedStudentId(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
              {examResults.map(r => <option key={r.student.id} value={r.student.id}>Roll {r.student.rollNumber} — {r.student.nameEn}</option>)}
            </select>
            <input type="text" value={teacherComments} onChange={e => setTeacherComments(e.target.value)} placeholder="Teacher remarks..." className="w-full px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
          </div>

          {selectedEl && (
            <div className="border-t border-stone-200 dark:border-slate-800 pt-3 space-y-2">
              <div className="font-bold flex items-center justify-between">
                <span>Selected: {selectedEl.label}</span>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={selectedEl.visible}
                    onChange={e =>
                      setActiveTpl(prev => ({
                        ...prev,
                        elements: prev.elements.map(x => (x.id === selectedEl.id ? { ...x, visible: e.target.checked } : x)),
                      }))
                    }
                  />
                  Visible
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label>W%: <input type="number" value={selectedEl.width} onChange={e => setActiveTpl(prev => ({ ...prev, elements: prev.elements.map(x => (x.id === selectedEl.id ? { ...x, width: Number(e.target.value) } : x)) }))} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" /></label>
                <label>H%: <input type="number" value={selectedEl.height} onChange={e => setActiveTpl(prev => ({ ...prev, elements: prev.elements.map(x => (x.id === selectedEl.id ? { ...x, height: Number(e.target.value) } : x)) }))} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" /></label>
                <label>Font px: <input type="number" value={selectedEl.fontSize} onChange={e => setActiveTpl(prev => ({ ...prev, elements: prev.elements.map(x => (x.id === selectedEl.id ? { ...x, fontSize: Number(e.target.value) } : x)) }))} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" /></label>
                <label>Align:
                  <select value={selectedEl.align} onChange={e => setActiveTpl(prev => ({ ...prev, elements: prev.elements.map(x => (x.id === selectedEl.id ? { ...x, align: e.target.value as any } : x)) }))} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                    <option value="left">Left</option>
                    <option value="center">Center</option>
                    <option value="right">Right</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              const id = `el-custom-${Date.now()}`;
              setActiveTpl(prev => ({
                ...prev,
                elements: [
                  ...prev.elements,
                  { id, kind: 'custom_text', label: 'Custom Note', x: 10, y: 80, width: 40, height: 6, fontSize: 11, fontWeight: 'normal', align: 'left', color: '#0f172a', visible: true, customText: 'Custom Text Block' },
                ],
              }));
              setSelectedElId(id);
            }}
            className="w-full py-1.5 rounded-lg border border-dashed border-stone-300 font-semibold flex items-center justify-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add Custom Text Block
          </button>
        </div>

        {/* Interactive Drag-and-Drop Canvas */}
        <div className="lg:col-span-8 flex justify-center overflow-x-auto bg-stone-100 dark:bg-slate-900/60 p-4 rounded-xl border border-stone-200 dark:border-slate-800">
          <div
            ref={canvasRef}
            className="relative bg-white text-stone-900 shadow-sm shrink-0 overflow-hidden"
            style={{
              width: activeTpl.pageSize === 'A4_LANDSCAPE' ? '820px' : '600px',
              height: activeTpl.pageSize === 'A4_LANDSCAPE' ? '580px' : activeTpl.pageSize === 'TWO_PAGE' ? '1100px' : '848px',
              backgroundColor: activeTpl.backgroundColor,
              backgroundImage: activeTpl.backgroundDataUrl ? `url(${activeTpl.backgroundDataUrl})` : undefined,
              backgroundSize: 'cover',
              border: activeTpl.borderStyle === 'none' ? 'none' : activeTpl.borderStyle === 'double' ? `6px double ${activeTpl.borderColor}` : `2px solid ${activeTpl.borderColor}`,
            }}
          >
            {profile.watermarkDataUrl && (
              <img
                src={profile.watermarkDataUrl}
                alt="Watermark"
                className="absolute inset-0 m-auto w-64 h-64 object-contain pointer-events-none"
                style={{ opacity: activeTpl.watermarkOpacity }}
              />
            )}

            {activeTpl.elements.filter(el => el.visible).map(el => (
              <div
                key={el.id}
                onMouseDown={e => handleDragStart(e, el)}
                className={`absolute cursor-move select-none p-1 transition-shadow ${
                  selectedElId === el.id ? 'ring-2 ring-[#145343] bg-emerald-50/20' : 'hover:ring-1 hover:ring-stone-300'
                }`}
                style={{
                  left: `${el.x}%`,
                  top: `${el.y}%`,
                  width: `${el.width}%`,
                  minHeight: `${el.height}%`,
                  textAlign: el.align,
                  fontWeight: el.fontWeight,
                  color: el.color,
                }}
              >
                {selectedElId === el.id && (
                  <span className="no-print absolute -top-4 left-0 bg-[#145343] text-white text-[9px] px-1.5 py-0.5 rounded flex items-center gap-0.5">
                    <Move className="w-2.5 h-2.5" /> {el.label}
                  </span>
                )}
                {renderElementContent(el, previewResult)}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Offscreen Bulk Render Targets for Multi-Student Bulk PDF */}
      <div className="fixed -left-[9999px] top-0 pointer-events-none" aria-hidden="true">
        {examResults.map((res, idx) => (
          <div
            key={res.student.id}
            ref={el => { bulkRefs.current[idx] = el; }}
            className="relative bg-white text-stone-900 overflow-hidden"
            style={{
              width: activeTpl.pageSize === 'A4_LANDSCAPE' ? '820px' : '600px',
              height: activeTpl.pageSize === 'A4_LANDSCAPE' ? '580px' : activeTpl.pageSize === 'TWO_PAGE' ? '1100px' : '848px',
              backgroundColor: activeTpl.backgroundColor,
              backgroundImage: activeTpl.backgroundDataUrl ? `url(${activeTpl.backgroundDataUrl})` : undefined,
              backgroundSize: 'cover',
              border: activeTpl.borderStyle === 'none' ? 'none' : activeTpl.borderStyle === 'double' ? `6px double ${activeTpl.borderColor}` : `2px solid ${activeTpl.borderColor}`,
            }}
          >
            {profile.watermarkDataUrl && (
              <img
                src={profile.watermarkDataUrl}
                alt=""
                className="absolute inset-0 m-auto w-64 h-64 object-contain pointer-events-none"
                style={{ opacity: activeTpl.watermarkOpacity }}
              />
            )}
            {activeTpl.elements.filter(el => el.visible).map(el => (
              <div
                key={el.id}
                className="absolute p-1"
                style={{ left: `${el.x}%`, top: `${el.y}%`, width: `${el.width}%`, minHeight: `${el.height}%`, textAlign: el.align, fontWeight: el.fontWeight, color: el.color }}
              >
                {renderElementContent(el, res)}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
};
