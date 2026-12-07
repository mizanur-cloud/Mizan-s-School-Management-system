import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Save,
  Upload,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import {
  analyzeExcelWorkbook,
  ExcelSheetAnalysis,
  runExcelComparisonReport,
} from '../services/excelFormulaEngine';
import { parseDocumentLocally } from '../services/documentImportService';
import { exportRowsToExcel, exportRowsToPdf, exportRowsToWord } from '../services/erpExportService';
import { computeExamResults } from '../services/resultCalculator';
import {
  ErpLanguage,
  ErpUserRole,
  ExamRecord,
  GradingRuleConfig,
  ImportedExcelFormulaMeta,
  SchoolProfile,
  StudentMarkEntry,
  StudentRecord,
} from '../types';

interface ResultsAndExcelWizardModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  exams: ExamRecord[];
  students: StudentRecord[];
  marks: StudentMarkEntry[];
  gradingRules: GradingRuleConfig[];
  currentUser: { username: string; role: ErpUserRole };
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const ResultsAndExcelWizardModule: React.FC<ResultsAndExcelWizardModuleProps> = ({
  lang,
  profile,
  exams,
  students,
  marks,
  gradingRules,
  currentUser,
  onChanged,
  onNotice,
}) => {
  const [subTab, setSubTab] = useState<'marks' | 'excel_wizard' | 'rules' | 'reports'>('marks');
  const [selectedExamId, setSelectedExamId] = useState(exams[0]?.id || '');
  const [draftMarks, setDraftMarks] = useState<Record<string, StudentMarkEntry>>({});

  // Excel Formula Import Wizard state
  const [excelBuffer, setExcelBuffer] = useState<ArrayBuffer | null>(null);
  const [excelAnalysis, setExcelAnalysis] = useState<ExcelSheetAnalysis | null>(null);
  const [wizardNameCol, setWizardNameCol] = useState('');
  const [wizardTotalCol, setWizardTotalCol] = useState('');
  const [wizardGpaCol, setWizardGpaCol] = useState('');
  const [wizardGradeCol, setWizardGradeCol] = useState('');
  const [wizardSubjectCols, setWizardSubjectCols] = useState<string[]>([]);
  const [wizardFullMarks, setWizardFullMarks] = useState(100);
  const [wizardPassMarks, setWizardPassMarks] = useState(33);
  const [comparisonMeta, setComparisonMeta] = useState<ImportedExcelFormulaMeta | null>(null);

  // Grading Rule editor
  const [selectedRuleId, setSelectedRuleId] = useState(gradingRules[0]?.id || 'rule-bd-standard');

  const selectedExam = useMemo(
    () => exams.find(e => e.id === selectedExamId) || exams[0],
    [exams, selectedExamId]
  );

  const activeRule = useMemo(
    () =>
      gradingRules.find(r => r.id === selectedExam?.gradingRuleId) ||
      gradingRules.find(r => r.isDefault) ||
      gradingRules[0],
    [gradingRules, selectedExam]
  );

  const examStudents = useMemo(() => {
    if (!selectedExam) return [];
    return students
      .filter(
        s =>
          s.status === 'Active' &&
          s.className === selectedExam.className &&
          (selectedExam.sectionName === 'All' || !selectedExam.sectionName || s.sectionName === selectedExam.sectionName)
      )
      .sort((a, b) => Number(a.rollNumber || 9999) - Number(b.rollNumber || 9999));
  }, [selectedExam, students]);

  const computedResults = useMemo(() => {
    if (!selectedExam || !activeRule) return [];
    const mergedMarks = [...marks];
    Object.values(draftMarks).forEach(dm => {
      const idx = mergedMarks.findIndex(m => m.id === dm.id);
      if (idx >= 0) mergedMarks[idx] = dm;
      else mergedMarks.push(dm);
    });
    return computeExamResults(selectedExam, students, mergedMarks, activeRule);
  }, [selectedExam, students, marks, draftMarks, activeRule]);

  const handleMarkChange = (
    student: StudentRecord,
    subjectId: string,
    field: 'theory' | 'practical' | 'mcq' | 'total' | 'isAbsent',
    val: number | boolean
  ) => {
    if (!selectedExam) return;
    const id = `${selectedExam.id}__${student.id}`;
    const existing = draftMarks[id] || marks.find(m => m.id === id) || {
      id,
      examId: selectedExam.id,
      studentId: student.id,
      className: student.className,
      sectionName: student.sectionName,
      subjectMarks: {},
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser.username,
    };

    const prevSub = existing.subjectMarks[subjectId] || { total: 0 };
    const nextSub = { ...prevSub, [field]: val };
    if (field === 'theory' || field === 'practical' || field === 'mcq') {
      nextSub.total = (nextSub.theory || 0) + (nextSub.practical || 0) + (nextSub.mcq || 0);
    }

    setDraftMarks(prev => ({
      ...prev,
      [id]: {
        ...existing,
        subjectMarks: { ...existing.subjectMarks, [subjectId]: nextSub },
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      },
    }));
  };

  const handleSaveMarks = async () => {
    const entries = Object.values(draftMarks);
    if (entries.length === 0) return;
    await erpDb.marks.bulkPut(entries);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'Marks',
      targetId: selectedExam?.id,
      summary: `Saved marks for ${entries.length} students in ${selectedExam?.name}`,
    });
    setDraftMarks({});
    onChanged();
    onNotice(tr(lang, 'নম্বরসমূহ সংরক্ষিত হয়েছে।', 'Student marks saved.'));
  };

  const handleImportMarksExcel = async (file: File) => {
    if (!selectedExam) return;
    const parsed = await parseDocumentLocally(file);
    let count = 0;
    const batch: StudentMarkEntry[] = [];
    parsed.rows.forEach(row => {
      const roll = String(row['Roll'] || row['roll'] || row['রোল'] || '').trim();
      const stu = examStudents.find(s => s.rollNumber === roll || s.studentId === String(row['Student ID'] || '').trim());
      if (!stu) return;
      const id = `${selectedExam.id}__${stu.id}`;
      const subjectMarks: StudentMarkEntry['subjectMarks'] = {};
      selectedExam.subjects.forEach(sub => {
        const raw = row[sub.subjectName] ?? row[sub.subjectNameBn || ''];
        if (raw !== undefined && String(raw).trim() !== '') {
          const upper = String(raw).trim().toUpperCase();
          if (upper === 'AB' || upper === 'ABSENT') {
            subjectMarks[sub.id] = { total: 0, isAbsent: true };
          } else {
            const num = Number(raw);
            if (!Number.isNaN(num)) subjectMarks[sub.id] = { total: num };
          }
        }
      });
      batch.push({
        id,
        examId: selectedExam.id,
        studentId: stu.id,
        className: stu.className,
        sectionName: stu.sectionName,
        subjectMarks,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      });
      count++;
    });
    if (batch.length > 0) {
      await erpDb.marks.bulkPut(batch);
      onChanged();
    }
    onNotice(tr(lang, `${count} জন শিক্ষার্থীর নম্বর Excel থেকে ইমপোর্ট হয়েছে।`, `Imported marks for ${count} students.`));
  };

  // Excel Template Import Wizard Handlers
  const handleUploadWizardExcel = async (file: File, sheetName?: string) => {
    const buffer = await file.arrayBuffer();
    setExcelBuffer(buffer);
    const analysis = await analyzeExcelWorkbook(buffer, file.name, sheetName);
    setExcelAnalysis(analysis);
    setWizardNameCol(analysis.detectedColumns.nameCol || analysis.headers[0] || '');
    setWizardTotalCol(analysis.detectedColumns.totalCol || '');
    setWizardGpaCol(analysis.detectedColumns.gpaCol || '');
    setWizardGradeCol(analysis.detectedColumns.gradeCol || '');
    setWizardSubjectCols(analysis.detectedColumns.subjectCols);
    const meta = runExcelComparisonReport(
      analysis,
      {
        nameCol: analysis.detectedColumns.nameCol || analysis.headers[0] || '',
        totalCol: analysis.detectedColumns.totalCol || '',
        gpaCol: analysis.detectedColumns.gpaCol || '',
        gradeCol: analysis.detectedColumns.gradeCol || '',
        subjectCols: analysis.detectedColumns.subjectCols,
        subjectFullMarks: wizardFullMarks,
        subjectPassMarks: wizardPassMarks,
      },
      analysis.inferredRule
    );
    setComparisonMeta(meta);
  };

  const handleRerunComparison = () => {
    if (!excelAnalysis) return;
    const meta = runExcelComparisonReport(
      excelAnalysis,
      {
        nameCol: wizardNameCol,
        totalCol: wizardTotalCol,
        gpaCol: wizardGpaCol,
        gradeCol: wizardGradeCol,
        subjectCols: wizardSubjectCols,
        subjectFullMarks: wizardFullMarks,
        subjectPassMarks: wizardPassMarks,
      },
      excelAnalysis.inferredRule
    );
    setComparisonMeta(meta);
  };

  const handleApproveWizardEngine = async () => {
    if (!excelAnalysis || !comparisonMeta) return;
    const approvedRule: GradingRuleConfig = {
      ...excelAnalysis.inferredRule,
      isApproved: true,
      importedFormulaMeta: comparisonMeta,
      updatedAt: new Date().toISOString(),
    };
    await erpDb.gradingRules.put(approvedRule);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'approve',
      module: 'ExcelFormulaWizard',
      targetId: approvedRule.id,
      summary: `Approved Excel formula rule "${approvedRule.name}" (${comparisonMeta.matchPercentage}% sample match)`,
    });
    onChanged();
    onNotice(tr(lang, 'এক্সেল ফর্মুলা ইঞ্জিন অনুমোদিত ও সংরক্ষিত হয়েছে!', 'Excel formula calculation engine approved and saved!'));
  };

  // Result Summary Stats
  const summaryStats = useMemo(() => {
    const total = computedResults.length;
    const passed = computedResults.filter(r => r.passed).length;
    const failed = total - passed;
    const absent = computedResults.filter(r => r.absentSubjectsCount > 0).length;
    const dist: Record<string, number> = { 'A+': 0, A: 0, 'A-': 0, B: 0, C: 0, D: 0, F: 0 };
    computedResults.forEach(r => {
      dist[r.letterGrade] = (dist[r.letterGrade] || 0) + 1;
    });
    return { total, passed, failed, absent, dist };
  }, [computedResults]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Award className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'ফলাফল প্রক্রিয়াকরণ ও এক্সেল ফর্মুলা উইজার্ড', 'Results Engine & Excel Formula Wizard')}</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(
              lang,
              'নম্বর এন্ট্রি, বিদ্যমান স্কুলের এক্সেল ফর্মুলা বিশ্লেষণ, ট্যাবুলেশন শিট, মেধাতালিকা ও বিশ্লেষণ চার্ট',
              'Marks entry, existing Excel formula analysis wizard, tabulation sheets, merit lists, and charts'
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-xs">
          {([
            ['marks', tr(lang, 'নম্বর এন্ট্রি', 'Marks Entry')],
            ['excel_wizard', tr(lang, 'এক্সেল ফর্মুলা উইজার্ড', 'Excel Formula Wizard')],
            ['rules', tr(lang, 'গ্রেডিং নিয়ম', 'Grading Rules')],
            ['reports', tr(lang, 'মেধাতালিকা ও ট্যাবুলেশন', 'Merit & Tabulation')],
          ] as const).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSubTab(k)}
              className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap ${
                subTab === k ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs' : 'text-stone-600 dark:text-slate-300'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {/* Exam Selector */}
      {subTab !== 'excel_wizard' && subTab !== 'rules' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{tr(lang, 'পরীক্ষা নির্বাচন:', 'Select Exam:')}</span>
            <select
              value={selectedExam?.id || ''}
              onChange={e => setSelectedExamId(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {exams.map(ex => (
                <option key={ex.id} value={ex.id}>
                  {ex.name} ({ex.className})
                </option>
              ))}
            </select>
          </div>
          {activeRule && (
            <span className="text-stone-500">
              {tr(lang, 'সক্রিয় নিয়ম:', 'Active Engine:')} <strong className="text-[#145343] dark:text-emerald-400">{activeRule.name}</strong>
            </span>
          )}
        </div>
      )}

      {/* SUBTAB 1: MARKS ENTRY */}
      {subTab === 'marks' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-4">
          {!selectedExam ? (
            <div className="p-6 text-center text-xs text-stone-500">
              {tr(lang, 'প্রথমে Examination মডিউল থেকে একটি পরীক্ষা তৈরি করুন।', 'Create an examination first in the Examination module.')}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold">{selectedExam.name} — {selectedExam.className}</span>
                <div className="flex flex-wrap gap-2">
                  <label className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 cursor-pointer font-semibold flex items-center gap-1">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'Excel নম্বর ইমপোর্ট', 'Import Marks Excel')}</span>
                    <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => e.target.files?.[0] && void handleImportMarksExcel(e.target.files[0])} />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToExcel(
                        `MarksTemplate_${selectedExam.name}`,
                        'Marks',
                        ['Student ID', 'Roll', 'Name', ...selectedExam.subjects.map(s => s.subjectName)],
                        examStudents.map(stu => [
                          stu.studentId,
                          stu.rollNumber,
                          stu.nameEn,
                          ...selectedExam.subjects.map(sub => {
                            const m = marks.find(x => x.examId === selectedExam.id && x.studentId === stu.id);
                            return m?.subjectMarks[sub.id]?.isAbsent ? 'AB' : m?.subjectMarks[sub.id]?.total ?? '';
                          }),
                        ])
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> {tr(lang, 'Excel এক্সপোর্ট', 'Export Marks')}
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveMarks}
                    className="px-4 py-1.5 rounded-lg bg-[#145343] text-white font-bold flex items-center gap-1"
                  >
                    <Save className="w-3.5 h-3.5" /> {tr(lang, 'নম্বর সংরক্ষণ করুন', 'Save Marks')}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="p-2">Roll</th>
                      <th className="p-2">Student</th>
                      {selectedExam.subjects.map(sub => (
                        <th key={sub.id} className="p-2 text-center">
                          {sub.subjectName}
                          <div className="text-[10px] font-normal">({sub.fullMarks}/{sub.passMarks})</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {examStudents.map(stu => {
                      const id = `${selectedExam.id}__${stu.id}`;
                      const entry = draftMarks[id] || marks.find(m => m.id === id);
                      return (
                        <tr key={stu.id}>
                          <td className="p-2 font-mono font-bold">{stu.rollNumber}</td>
                          <td className="p-2 font-semibold">{stu.nameEn}</td>
                          {selectedExam.subjects.map(sub => {
                            const sm = entry?.subjectMarks[sub.id];
                            return (
                              <td key={sub.id} className="p-1.5 text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <input
                                    type="number"
                                    min={0}
                                    max={sub.fullMarks}
                                    disabled={Boolean(sm?.isAbsent)}
                                    value={sm?.isAbsent ? '' : sm?.total ?? ''}
                                    onChange={e => handleMarkChange(stu, sub.id, 'total', Number(e.target.value))}
                                    className="w-16 px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-center"
                                  />
                                  <label className="text-[10px] flex items-center gap-0.5 text-rose-600 cursor-pointer" title="Absent">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(sm?.isAbsent)}
                                      onChange={e => handleMarkChange(stu, sub.id, 'isAbsent', e.target.checked)}
                                    />
                                    AB
                                  </label>
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* SUBTAB 2: EXCEL TEMPLATE IMPORT WIZARD (CRITICAL SECTION 9) */}
      {subTab === 'excel_wizard' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#145343]" />
                  <span>{tr(lang, 'বিদ্যমান এক্সেল রেজাল্ট ওয়ার্কবুক বিশ্লেষণ উইজার্ড', 'Existing School Excel Formula Import Wizard')}</span>
                </h3>
                <p className="text-stone-500 dark:text-slate-400 mt-0.5">
                  {tr(
                    lang,
                    'আপনার স্কুলের বিদ্যমান Excel রেজাল্ট শিট আপলোড করুন — সফটওয়্যার তার ফর্মুলা (=IF, =SUM, =ROUND, GPA, গ্রেড, মেধাক্রম) পড়ে তুলনামূলক রিপোর্ট তৈরি করবে।',
                    'Upload your school Excel result sheet. The wizard extracts formulas, grading rules, optional subject logic, and compares Excel vs Software results before approval.'
                  )}
                </p>
              </div>
              <label className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold cursor-pointer flex items-center gap-2 shrink-0">
                <Upload className="w-4 h-4" />
                <span>{tr(lang, 'Excel ফাইল আপলোড (.xlsx/.xls)', 'Upload Excel Workbook')}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  className="hidden"
                  onChange={e => e.target.files?.[0] && void handleUploadWizardExcel(e.target.files[0])}
                />
              </label>
            </div>

            {excelAnalysis && (
              <div className="space-y-4 border-t border-stone-200 dark:border-slate-800 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="font-semibold">{tr(lang, 'ওয়ার্কশিট:', 'Worksheet:')}</span>
                    <select
                      value={excelAnalysis.selectedSheet}
                      onChange={async e => {
                        if (excelBuffer) {
                          const a = await analyzeExcelWorkbook(excelBuffer, excelAnalysis.fileName, e.target.value);
                          setExcelAnalysis(a);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {excelAnalysis.sheetNames.map(sn => <option key={sn} value={sn}>{sn}</option>)}
                    </select>
                  </div>
                  <div className="flex flex-wrap gap-4 text-stone-600 dark:text-slate-300">
                    <span>{tr(lang, 'সারি:', 'Rows:')} <strong className="font-mono">{excelAnalysis.rows.length}</strong></span>
                    <span>{tr(lang, 'ফর্মুলা কলাম:', 'Formula Cols:')} <strong className="font-mono">{excelAnalysis.detectedFormulas.length}</strong></span>
                    <span>{tr(lang, 'ডুপ্লিকেট ID:', 'Duplicate IDs:')} <strong className="font-mono text-rose-600">{excelAnalysis.duplicateStudentIds.length}</strong></span>
                    <span>{tr(lang, 'ফাঁকা ঘর:', 'Missing Values:')} <strong className="font-mono text-amber-600">{excelAnalysis.missingValueCount}</strong></span>
                  </div>
                </div>

                {/* Detected Formulas */}
                <div className="rounded-lg border border-stone-200 dark:border-slate-800 p-3 space-y-2">
                  <div className="font-bold">{tr(lang, 'শনাক্তকৃত এক্সেল ফর্মুলাসমূহ', 'Detected Excel Formulas')}</div>
                  {excelAnalysis.detectedFormulas.length === 0 ? (
                    <div className="text-amber-700">
                      {tr(lang, 'এই শিটে কোনো ফর্মুলা সেল পাওয়া যায়নি (শুধুমাত্র স্ট্যাটিক ভ্যালু রয়েছে)।', 'No Excel formula cells detected in this sheet (values only).')}
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-40 overflow-y-auto font-mono text-[11px]">
                      {excelAnalysis.detectedFormulas.map((df, i) => (
                        <div key={i} className="flex items-start justify-between gap-2 bg-stone-50 dark:bg-slate-900 px-2.5 py-1.5 rounded">
                          <div>
                            <strong className="text-[#145343] dark:text-emerald-400">{df.columnHeader}</strong> ({df.cell}):{' '}
                            <span className="text-stone-700 dark:text-slate-300 break-all">{df.formula}</span>
                          </div>
                          <span className="shrink-0 text-stone-500">→ {df.sampleValue}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {excelAnalysis.unparsedCells.length > 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 space-y-1">
                    <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4" />
                      <span>{tr(lang, 'জটিল ফর্মুলা সেল — ম্যানুয়ালি যাচাই প্রয়োজন', 'Complex Formula Cells Requiring Verification')}</span>
                    </div>
                    {excelAnalysis.unparsedCells.map((u, i) => (
                      <div key={i} className="text-[11px] font-mono text-amber-800 dark:text-amber-300">
                        {u.cell} ({u.columnHeader}): {u.formula} — {u.reason}
                      </div>
                    ))}
                  </div>
                )}

                {/* Manual Column Mapping Override */}
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-stone-50 dark:bg-slate-900 p-3 rounded-lg">
                  <div>
                    <label className="block font-semibold mb-1">Student Name Col</label>
                    <select value={wizardNameCol} onChange={e => setWizardNameCol(e.target.value)} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                      <option value="">--</option>
                      {excelAnalysis.headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Total Col</label>
                    <select value={wizardTotalCol} onChange={e => setWizardTotalCol(e.target.value)} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                      <option value="">--</option>
                      {excelAnalysis.headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">GPA Col</label>
                    <select value={wizardGpaCol} onChange={e => setWizardGpaCol(e.target.value)} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                      <option value="">--</option>
                      {excelAnalysis.headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Grade Col</label>
                    <select value={wizardGradeCol} onChange={e => setWizardGradeCol(e.target.value)} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950">
                      <option value="">--</option>
                      {excelAnalysis.headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Subject Full</label>
                    <input type="number" value={wizardFullMarks} onChange={e => setWizardFullMarks(Number(e.target.value))} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Subject Pass</label>
                    <input type="number" value={wizardPassMarks} onChange={e => setWizardPassMarks(Number(e.target.value))} className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                  </div>
                </div>

                {/* Comparison Report */}
                {comparisonMeta && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold flex items-center gap-2">
                        <span>{tr(lang, 'এক্সেল বনাম সফটওয়্যার তুলনামূলক রিপোর্ট', 'Excel vs Software Comparison Report')}</span>
                        <span className={`font-mono ${comparisonMeta.matchPercentage >= 95 ? 'text-emerald-700' : 'text-amber-700'}`}>
                          ({comparisonMeta.matchPercentage}% Match)
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button type="button" onClick={handleRerunComparison} className="px-3 py-1.5 rounded-lg border border-stone-300 font-semibold">
                          {tr(lang, 'পুনরায় যাচাই করুন', 'Re-run Comparison')}
                        </button>
                        <button type="button" onClick={handleApproveWizardEngine} className="px-4 py-1.5 rounded-lg bg-[#145343] text-white font-bold flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{tr(lang, 'ফর্মুলা ইঞ্জিন অনুমোদন করুন', 'Approve Calculation Engine')}</span>
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-60 border border-stone-200 dark:border-slate-800 rounded-lg">
                      <table className="w-full text-[11px] text-left">
                        <thead className="bg-stone-50 dark:bg-slate-900">
                          <tr>
                            <th className="p-2">Student</th>
                            <th className="p-2 text-right">Excel Total</th>
                            <th className="p-2 text-right">Software Total</th>
                            <th className="p-2 text-right">Excel GPA</th>
                            <th className="p-2 text-right">Software GPA</th>
                            <th className="p-2">Excel Grade</th>
                            <th className="p-2">Software Grade</th>
                            <th className="p-2">Match</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                          {comparisonMeta.sampleComparisons.map((c, idx) => (
                            <tr key={idx}>
                              <td className="p-2 font-semibold">{c.studentName}</td>
                              <td className="p-2 text-right font-mono">{c.excelTotal}</td>
                              <td className="p-2 text-right font-mono">{c.softwareTotal}</td>
                              <td className="p-2 text-right font-mono">{c.excelGpa}</td>
                              <td className="p-2 text-right font-mono">{c.softwareGpa}</td>
                              <td className="p-2 font-mono">{c.excelGrade}</td>
                              <td className="p-2 font-mono">{c.softwareGrade}</td>
                              <td className="p-2 font-semibold">{c.isMatch ? 'Match' : 'Diff'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 3: GRADING RULES */}
      {subTab === 'rules' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              value={selectedRuleId}
              onChange={e => setSelectedRuleId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
            >
              {gradingRules.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name} {r.isApproved ? '(Approved)' : '(Pending Approval)'}
                </option>
              ))}
            </select>
          </div>
          {(() => {
            const rule = gradingRules.find(r => r.id === selectedRuleId) || gradingRules[0];
            if (!rule) return null;
            return (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-stone-50 dark:bg-slate-900 p-3 rounded-lg">
                  <div>Pass Rule: <strong>{rule.passRule}</strong></div>
                  <div>Optional Threshold: <strong className="font-mono">{rule.optionalSubjectBonusThreshold}</strong></div>
                  <div>Rounding: <strong>{rule.roundingMode}</strong></div>
                  <div>Absent Policy: <strong>{rule.absentPolicy}</strong></div>
                </div>
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="p-2">Min %</th>
                      <th className="p-2">Max %</th>
                      <th className="p-2">Letter Grade</th>
                      <th className="p-2">GPA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {rule.scale.map((b, i) => (
                      <tr key={i}>
                        <td className="p-2 font-mono">{b.minPercent}</td>
                        <td className="p-2 font-mono">{b.maxPercent}</td>
                        <td className="p-2 font-bold">{b.letter}</td>
                        <td className="p-2 font-mono">{b.gpa.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>
      )}

      {/* SUBTAB 4: MERIT LIST, TABULATION & ANALYTICS */}
      {subTab === 'reports' && selectedExam && (
        <div className="space-y-5">
          {/* Summary Bar + Grade Distribution Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="text-stone-500">{tr(lang, 'মোট পরীক্ষার্থী', 'Examinees')}</div>
                <div className="text-xl font-bold font-mono tabular-nums">{formatNum(summaryStats.total, lang)}</div>
              </div>
              <div>
                <div className="text-stone-500">{tr(lang, 'উত্তীর্ণ (Pass)', 'Passed')}</div>
                <div className="text-xl font-bold font-mono tabular-nums text-emerald-700">{formatNum(summaryStats.passed, lang)}</div>
              </div>
              <div>
                <div className="text-stone-500">{tr(lang, 'অকৃতকার্য (Fail)', 'Failed')}</div>
                <div className="text-xl font-bold font-mono tabular-nums text-rose-600">{formatNum(summaryStats.failed, lang)}</div>
              </div>
              <div>
                <div className="text-stone-500">{tr(lang, 'অনুপস্থিত', 'With Absent')}</div>
                <div className="text-xl font-bold font-mono tabular-nums text-amber-600">{formatNum(summaryStats.absent, lang)}</div>
              </div>
            </div>

            <div className="lg:col-span-2 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-2 text-xs">
              <div className="font-bold">{tr(lang, 'গ্রেড বিতরণ বিশ্লেষণ (Grade Distribution)', 'Grade Distribution Chart')}</div>
              <div className="flex items-end gap-3 h-24 pt-2">
                {Object.entries(summaryStats.dist).map(([grade, count]) => {
                  const maxG = Math.max(1, ...Object.values(summaryStats.dist));
                  const hPct = Math.round((count / maxG) * 100);
                  return (
                    <div key={grade} className="flex-1 flex flex-col items-center gap-1">
                      <span className="font-mono text-[11px] tabular-nums">{count}</span>
                      <div className="w-full bg-stone-100 dark:bg-slate-800 rounded-t h-14 flex items-end">
                        <div className="w-full bg-[#145343] dark:bg-emerald-600 rounded-t" style={{ height: `${Math.max(count > 0 ? 8 : 0, hPct)}%` }} />
                      </div>
                      <span className="font-bold">{grade}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Class Tabulation Sheet & Merit List */}
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-bold">
                {profile.nameEn} — {selectedExam.name} ({tr(lang, 'ট্যাবুলেশন ও মেধাতালিকা', 'Tabulation & Merit List')})
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(
                      `Tabulation_${selectedExam.name}`,
                      'Tabulation',
                      ['Roll', 'Name', 'Section', ...selectedExam.subjects.map(s => s.subjectName), 'Total', 'GPA', 'Grade', 'Merit', 'Status'],
                      computedResults.map(r => [
                        r.student.rollNumber,
                        r.student.nameEn,
                        r.student.sectionName,
                        ...r.subjects.map(s => (s.isAbsent ? 'AB' : s.obtained)),
                        r.totalObtained,
                        r.gpa,
                        r.letterGrade,
                        r.meritPosition ?? '-',
                        r.passed ? 'Pass' : 'Fail',
                      ])
                    )
                  }
                  className="px-3 py-1.5 rounded-lg border border-stone-200 font-semibold flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> Excel
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToWord({
                      fileName: `Tabulation_${selectedExam.name}`,
                      title: `${profile.nameEn} — ${selectedExam.name}`,
                      subtitle: `Class: ${selectedExam.className} | Merit & Tabulation Sheet`,
                      headers: ['Roll', 'Name', 'Total', 'GPA', 'Grade', 'Merit', 'Status'],
                      rows: computedResults.map(r => [
                        r.student.rollNumber,
                        r.student.nameEn,
                        r.totalObtained,
                        r.gpa.toFixed(2),
                        r.letterGrade,
                        r.meritPosition ?? '-',
                        r.passed ? 'Pass' : 'Fail',
                      ]),
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-stone-200 font-semibold flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> Word
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToPdf({
                      fileName: `Tabulation_${selectedExam.name}`,
                      title: `${profile.nameEn} — ${selectedExam.name}`,
                      subtitle: `Class: ${selectedExam.className} | Tabulation Sheet`,
                      orientation: 'landscape',
                      headers: ['Roll', 'Name', ...selectedExam.subjects.map(s => s.subjectName.slice(0, 8)), 'Total', 'GPA', 'Grade', 'Merit'],
                      rows: computedResults.map(r => [
                        r.student.rollNumber,
                        r.student.nameEn,
                        ...r.subjects.map(s => (s.isAbsent ? 'AB' : `${s.obtained}(${s.letter})`)),
                        r.totalObtained,
                        r.gpa.toFixed(2),
                        r.letterGrade,
                        r.meritPosition ?? '-',
                      ]),
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                    <th className="p-2">Roll</th>
                    <th className="p-2">Student Name</th>
                    {selectedExam.subjects.map(s => (
                      <th key={s.id} className="p-2 text-right">{s.subjectName}</th>
                    ))}
                    <th className="p-2 text-right">Total</th>
                    <th className="p-2 text-right">GPA</th>
                    <th className="p-2">Grade</th>
                    <th className="p-2 text-right">Merit</th>
                    <th className="p-2">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                  {computedResults.map(r => (
                    <tr key={r.student.id}>
                      <td className="p-2 font-mono font-bold">{r.student.rollNumber}</td>
                      <td className="p-2 font-semibold">{r.student.nameEn}</td>
                      {r.subjects.map(s => (
                        <td key={s.subjectId} className={`p-2 text-right font-mono tabular-nums ${!s.passed ? 'text-rose-600 font-bold' : ''}`}>
                          {s.isAbsent ? 'AB' : `${s.obtained} (${s.letter})`}
                        </td>
                      ))}
                      <td className="p-2 text-right font-mono tabular-nums font-bold">{r.totalObtained}</td>
                      <td className="p-2 text-right font-mono tabular-nums font-bold">{r.gpa.toFixed(2)}</td>
                      <td className="p-2 font-bold">{r.letterGrade}</td>
                      <td className="p-2 text-right font-mono tabular-nums font-bold">{r.meritPosition ?? '-'}</td>
                      <td className={`p-2 font-bold ${r.passed ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {r.passed ? 'Pass' : `Fail (${r.failedSubjectsCount})`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
