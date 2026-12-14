import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  PenLine,
  Save,
  Search,
  Upload,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import { ExamAnalyticsCharts } from '../components/ExamAnalyticsCharts';
import {
  analyzeExcelWorkbook,
  ExcelSheetAnalysis,
  runExcelComparisonReport,
} from '../services/excelFormulaEngine';
import {
  importPreviousAnnual2026Sheet,
  importResultSheetAuto,
} from '../services/examExcelAutoImportService';
import { exportRowsToExcel, exportRowsToPdf, exportRowsToWord } from '../services/erpExportService';
import {
  computeExamResults,
  computeWeightedSubjectDetail,
  inferSubjectCategory,
  isWeightedTermExam,
  round2,
} from '../services/resultCalculator';
import {
  exportWeightedTabulationExcel,
  exportWeightedTabulationPdf,
  ParsedWeightedStudentRow,
} from '../services/weightedResultSheetService';
import { generateSecureQrToken } from '../../utils/qrTokenGenerator';
import {
  handleGridArrowKeyDown,
  WeightedComponentField,
  WeightedMarksEntryGrid,
  WeightedTabulationTable,
} from './WeightedTermSheetViews';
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
  academicYear?: string;
  currentUser: { username: string; role: ErpUserRole };
  cloudCanEdit?: boolean;
  cloudEmail?: string | null;
  cloudDisplayName?: string;
  cloudUid?: string | null;
  onChanged: () => void;
  onNotice: (msg: string) => void;
  onOpenMarkEntry?: () => void;
}

export const ResultsAndExcelWizardModule: React.FC<ResultsAndExcelWizardModuleProps> = ({
  lang,
  profile,
  exams,
  students,
  marks,
  gradingRules,
  academicYear = '2026-2027',
  currentUser,
  cloudCanEdit = false,
  cloudEmail = null,
  cloudDisplayName = '',
  cloudUid = null,
  onChanged,
  onNotice,
  onOpenMarkEntry,
}) => {
  const [subTab, setSubTab] = useState<'marks' | 'excel_wizard' | 'rules' | 'reports'>('marks');
  const [selectedClassFilter, setSelectedClassFilter] = useState<string>('All');
  const [selectedSectionFilter, setSelectedSectionFilter] = useState<string>('All');
  const [selectedExamId, setSelectedExamId] = useState(exams[0]?.id || '');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(exams[0]?.subjects[0]?.id || 'all');
  const [studentSearch, setStudentSearch] = useState('');
  const [draftMarks, setDraftMarks] = useState<Record<string, StudentMarkEntry>>({});
  const [unmatchedImportRows, setUnmatchedImportRows] = useState<ParsedWeightedStudentRow[]>([]);
  const [syncingAttendance, setSyncingAttendance] = useState(false);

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

  const availableClasses = useMemo(
    () => Array.from(new Set(exams.map(e => e.className))),
    [exams]
  );

  const filteredExams = useMemo(
    () =>
      selectedClassFilter === 'All'
        ? exams
        : exams.filter(e => e.className === selectedClassFilter),
    [exams, selectedClassFilter]
  );

  const selectedExam = useMemo(
    () =>
      filteredExams.find(e => e.id === selectedExamId) ||
      filteredExams[0] ||
      exams.find(e => e.id === selectedExamId) ||
      exams[0],
    [filteredExams, exams, selectedExamId]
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

  const availableSections = useMemo(
    () => Array.from(new Set(examStudents.map(s => s.sectionName).filter(Boolean))),
    [examStudents]
  );

  const effectiveSectionFilter =
    selectedSectionFilter === 'All' || availableSections.includes(selectedSectionFilter)
      ? selectedSectionFilter
      : 'All';

  const effectiveSubjectId = useMemo(() => {
    if (!selectedExam) return 'all';
    if (selectedSubjectId === 'all') return 'all';
    if (selectedExam.subjects.some(s => s.id === selectedSubjectId)) return selectedSubjectId;
    return selectedExam.subjects[0]?.id || 'all';
  }, [selectedExam, selectedSubjectId]);

  const filteredExamStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return examStudents.filter(s => {
      if (effectiveSectionFilter !== 'All' && s.sectionName !== effectiveSectionFilter) return false;
      if (!q) return true;
      return (
        s.studentId.toLowerCase().includes(q) ||
        s.admissionNo.toLowerCase().includes(q) ||
        s.nameEn.toLowerCase().includes(q) ||
        (s.nameBn || '').toLowerCase().includes(q) ||
        s.rollNumber.toLowerCase().includes(q)
      );
    });
  }, [examStudents, effectiveSectionFilter, studentSearch]);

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

  const isWeightedExam = useMemo(() => isWeightedTermExam(selectedExam), [selectedExam]);

  const handleMarkChange = (
    student: StudentRecord,
    subjectId: string,
    field: 'theory' | 'practical' | 'mcq' | 'total' | 'isAbsent',
    val: number | boolean | undefined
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

    const nextSubjectMarks = { ...existing.subjectMarks };
    if (field === 'total' && val === undefined) {
      delete nextSubjectMarks[subjectId];
    } else {
      const prevSub = nextSubjectMarks[subjectId] || { total: 0 };
      const nextSub = { ...prevSub, [field]: val };
      if (field === 'theory' || field === 'practical' || field === 'mcq') {
        nextSub.total = (nextSub.theory || 0) + (nextSub.practical || 0) + (nextSub.mcq || 0);
      }
      nextSubjectMarks[subjectId] = nextSub;
    }

    setDraftMarks(prev => ({
      ...prev,
      [id]: {
        ...existing,
        subjectMarks: nextSubjectMarks,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      },
    }));
  };

  const handleWeightedComponentChange = (
    student: StudentRecord,
    subjectId: string,
    field: WeightedComponentField,
    val: number | undefined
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
    const updatedRaw = { ...prevSub, [field]: val, isAbsent: false };
    const calc = computeWeightedSubjectDetail(updatedRaw);

    setDraftMarks(prev => ({
      ...prev,
      [id]: {
        ...existing,
        subjectMarks: {
          ...existing.subjectMarks,
          [subjectId]: {
            ...updatedRaw,
            termFinal65: calc.termFinal65,
            monthlyTest20: calc.monthlyTest20,
            classTest10: calc.classTest10,
            total: calc.total,
          },
        },
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      },
    }));
  };

  const handleEvalMarkChange = (
    student: StudentRecord,
    subjectId: string,
    val: number | undefined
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

    const nextMarks = { ...existing.subjectMarks };
    if (val === undefined) {
      delete nextMarks[subjectId];
    } else {
      nextMarks[subjectId] = { total: round2(Math.max(0, val)), isAbsent: false };
    }

    setDraftMarks(prev => ({
      ...prev,
      [id]: {
        ...existing,
        subjectMarks: nextMarks,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      },
    }));
  };

  const handleStudentMetaChange = (
    student: StudentRecord,
    patch: { workingDays?: number; presentDays?: number; comments?: string }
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
    setDraftMarks(prev => ({
      ...prev,
      [id]: {
        ...existing,
        ...patch,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      },
    }));
  };

  const handleSyncAttendanceMarks = async () => {
    if (!selectedExam || examStudents.length === 0) return;
    setSyncingAttendance(true);
    try {
      const [attRecords, qrLogs] = await Promise.all([
        erpDb.studentAttendance.where('className').equals(selectedExam.className).toArray(),
        erpDb.qrAttendanceLogs.where('className').equals(selectedExam.className).toArray(),
      ]);

      const mainSubjects = selectedExam.subjects.filter(s => inferSubjectCategory(s) === 'main');
      const nextDrafts = { ...draftMarks };
      let updatedCount = 0;

      examStudents.forEach(stu => {
        const dateStatus = new Map<string, 'Present' | 'Late' | 'Absent' | 'Leave'>();
        attRecords
          .filter(r => r.sectionName === stu.sectionName)
          .forEach(r => {
            const st = r.records?.[stu.id];
            if (st) dateStatus.set(r.date, st);
          });
        qrLogs
          .filter(l => l.studentDbId === stu.id || l.studentId === stu.studentId)
          .forEach(l => {
            if (l.status === 'Present' || l.status === 'Late' || l.status === 'Absent' || l.status === 'Leave') {
              dateStatus.set(l.date, l.status);
            }
          });

        if (dateStatus.size === 0) return;

        const workingDays = dateStatus.size;
        const presentDays = Array.from(dateStatus.values()).filter(
          st => st === 'Present' || st === 'Late'
        ).length;
        const attMark = round2(Math.min(5, (presentDays / workingDays) * 5));

        const id = `${selectedExam.id}__${stu.id}`;
        const existing = nextDrafts[id] || marks.find(m => m.id === id) || {
          id,
          examId: selectedExam.id,
          studentId: stu.id,
          className: stu.className,
          sectionName: stu.sectionName,
          subjectMarks: {},
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser.username,
        };

        const nextSubMarks = { ...existing.subjectMarks };
        mainSubjects.forEach(sub => {
          const prev = nextSubMarks[sub.id] || { total: 0 };
          const updatedSub = { ...prev, attendanceMark: attMark, isAbsent: false };
          const calc = computeWeightedSubjectDetail(updatedSub);
          nextSubMarks[sub.id] = {
            ...updatedSub,
            termFinal65: calc.termFinal65,
            monthlyTest20: calc.monthlyTest20,
            classTest10: calc.classTest10,
            total: calc.total,
          };
        });

        nextDrafts[id] = {
          ...existing,
          workingDays,
          presentDays,
          subjectMarks: nextSubMarks,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser.username,
        };
        updatedCount++;
      });

      setDraftMarks(nextDrafts);
      onNotice(
        updatedCount > 0
          ? tr(lang, `${updatedCount} জন শিক্ষার্থীর উপস্থিতি নম্বর সিঙ্ক হয়েছে (সেভ করুন)।`, `Synced attendance marks for ${updatedCount} students (click Save Marks).`)
          : tr(lang, 'এই শ্রেণির কোনো সংরক্ষিত হাজিরা রেকর্ড পাওয়া যায়নি।', 'No saved attendance records found for this class.')
      );
    } finally {
      setSyncingAttendance(false);
    }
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


  const buildEntryFromParsedWeightedRow = (
    exam: ExamRecord,
    stu: StudentRecord,
    row: ParsedWeightedStudentRow
  ): StudentMarkEntry => {
    const subjectMarks: StudentMarkEntry['subjectMarks'] = {};

    exam.subjects.forEach(sub => {
      const cat = inferSubjectCategory(sub);
      if (cat === 'main') {
        const matchedKey = Object.keys(row.mainMarks).find(
          k => k.trim().toLowerCase() === sub.subjectName.trim().toLowerCase()
        );
        if (matchedKey) {
          const m = row.mainMarks[matchedKey];
          const detail = {
            termFinalRaw: m.termFinalRaw,
            monthlyTestRaw: m.monthlyTestRaw,
            classTestRaw: m.classTestRaw,
            attendanceMark: m.attendanceMark,
            isAbsent: false,
            total: 0,
          };
          const calc = computeWeightedSubjectDetail(detail);
          subjectMarks[sub.id] = {
            ...detail,
            termFinal65: calc.termFinal65,
            monthlyTest20: calc.monthlyTest20,
            classTest10: calc.classTest10,
            total: calc.total,
          };
        }
      } else {
        const matchedKey = Object.keys(row.evalMarks).find(
          k => k.trim().toLowerCase() === sub.subjectName.trim().toLowerCase()
        );
        if (matchedKey && row.evalMarks[matchedKey] !== undefined) {
          subjectMarks[sub.id] = {
            total: round2(Math.max(0, Number(row.evalMarks[matchedKey]) || 0)),
            isAbsent: false,
          };
        }
      }
    });

    return {
      id: `${exam.id}__${stu.id}`,
      examId: exam.id,
      studentId: stu.id,
      className: stu.className,
      sectionName: stu.sectionName,
      subjectMarks,
      workingDays: row.workingDays,
      presentDays: row.presentDays,
      comments: row.comments,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser.username,
    };
  };

  const handleImportMarksExcel = async (file: File) => {
    try {
      const buffer = await file.arrayBuffer();
      const res = await importResultSheetAuto({
        buffer,
        fileName: file.name,
        academicYear: selectedExam?.academicYear || academicYear,
        gradingRuleId: selectedExam?.gradingRuleId || activeRule?.id || 'rule-bd-standard',
        targetExam: selectedExam,
        defaultClassName:
          selectedExam?.className ||
          (selectedClassFilter !== 'All' ? selectedClassFilter : 'Class 4'),
        actor: {
          username: currentUser.username,
          role: currentUser.role,
          cloudEmail,
          cloudDisplayName,
          cloudUid,
          canCloudSync: cloudCanEdit,
        },
      });
      setUnmatchedImportRows([]);
      if (res.primaryExamId) {
        setSelectedExamId(res.primaryExamId);
      }
      onChanged();
      onNotice(
        tr(
          lang,
          `শিট থেকে ${res.marksSaved} জন শিক্ষার্থীর নম্বর ও তথ্য স্বয়ংক্রিয়ভাবে যুক্ত হয়েছে${res.studentsAdded > 0 ? ` (${res.studentsAdded} জন নতুন শিক্ষার্থী ভর্তি যুক্ত)` : ''}।`,
          `Auto-imported ${res.marksSaved} mark record(s)${res.studentsAdded > 0 ? ` and enrolled ${res.studentsAdded} new student(s)` : ''}${res.subjectsAdded > 0 ? ` (+${res.subjectsAdded} subject(s))` : ''}.`
        )
      );
    } catch (err) {
      onNotice(
        err instanceof Error
          ? err.message
          : tr(lang, 'এক্সেল শিট ইমপোর্ট ব্যর্থ হয়েছে।', 'Failed to import Excel sheet.')
      );
    }
  };

  const handleLoadPrevious2026Sheet = async () => {
    try {
      const res = await importPreviousAnnual2026Sheet({
        academicYear: selectedExam?.academicYear || academicYear,
        gradingRuleId: selectedExam?.gradingRuleId || activeRule?.id || 'rule-bd-standard',
        targetExam: selectedExam && selectedExam.examType === 'Annual' ? selectedExam : undefined,
        defaultClassName:
          selectedExam?.className ||
          (selectedClassFilter !== 'All' ? selectedClassFilter : 'Class 4'),
        actor: {
          username: currentUser.username,
          role: currentUser.role,
          cloudEmail,
          cloudDisplayName,
          cloudUid,
          canCloudSync: cloudCanEdit,
        },
      });
      if (res.primaryExamId) {
        setSelectedExamId(res.primaryExamId);
      }
      onChanged();
      onNotice(
        tr(
          lang,
          `পূর্বের ২০২৬ বার্ষিক শিট থেকে ${res.marksSaved} জন শিক্ষার্থী ও নম্বর যুক্ত হয়েছে।`,
          `Loaded ${res.marksSaved} student records from previous 2026 Annual sheet.`
        )
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : tr(lang, 'শিট লোড করা যায়নি।', 'Failed to load previous sheet.'));
    }
  };

  const handleEnrollUnmatchedStudents = async () => {
    if (!selectedExam || unmatchedImportRows.length === 0) return;
    const now = new Date().toISOString();
    const newStudents: StudentRecord[] = [];
    const newMarks: StudentMarkEntry[] = [];

    unmatchedImportRows.forEach((row, idx) => {
      const sid = row.studentId || `STU-${Date.now()}-${idx + 1}`;
      const sec = row.section || (selectedExam.sectionName !== 'All' ? selectedExam.sectionName : 'A');
      const stu: StudentRecord = {
        id: `stu-${sid}-${Date.now()}-${idx}`,
        studentId: sid,
        admissionNo: sid,
        nameEn: row.name || `Student ${idx + 1}`,
        nameBn: row.name || `শিক্ষার্থী ${idx + 1}`,
        className: selectedExam.className,
        sectionName: sec,
        rollNumber: row.slNo || String(examStudents.length + idx + 1),
        academicYear: selectedExam.academicYear,
        gender: 'Other',
        dob: '2015-01-01',
        fatherName: row.fatherName || '',
        motherName: row.motherName || '',
        guardianName: row.fatherName || row.motherName || '',
        guardianPhone: '',
        guardianRelation: 'Father',
        presentAddress: '',
        permanentAddress: '',
        admissionDate: now.slice(0, 10),
        status: 'Active',
        qrToken: generateSecureQrToken(),
        qrTokenVersion: 1,
        qrTokenStatus: 'active',
        qrTokenGeneratedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      newStudents.push(stu);
      newMarks.push(buildEntryFromParsedWeightedRow(selectedExam, stu, row));
    });

    await erpDb.students.bulkPut(newStudents);
    await erpDb.marks.bulkPut(newMarks);
    setUnmatchedImportRows([]);
    onChanged();
    onNotice(
      tr(
        lang,
        `${newStudents.length} জন শিক্ষার্থী ${selectedExam.className}-এ যুক্ত ও নম্বর ইমপোর্ট সম্পন্ন হয়েছে।`,
        `Enrolled and imported marks for ${newStudents.length} students in ${selectedExam.className}.`
      )
    );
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

  const getGradingNote = () =>
    tr(
      lang,
      'সক্রিয় নিয়ম অনুযায়ী গ্রেড ও জিপিএ নির্ধারিত হচ্ছে।',
      'Grades and GPA follow the active grading rule.'
    );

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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleLoadPrevious2026Sheet()}
            className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>{tr(lang, '২০২৬ বার্ষিক শিট লোড (৩০ জন)', 'Load 2026 Sheet (30)')}</span>
          </button>
          {onOpenMarkEntry && (
            <button
              type="button"
              onClick={onOpenMarkEntry}
              className="px-3 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <PenLine className="w-3.5 h-3.5" />
              <span>{tr(lang, 'শিক্ষক নম্বর এন্ট্রি পোর্টাল', 'Teacher Mark Entry Portal')}</span>
            </button>
          )}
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
      </div>

      {/* Class, Section, Exam Selector */}
      {subTab !== 'excel_wizard' && subTab !== 'rules' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-stone-600 dark:text-slate-300">{tr(lang, 'শ্রেণি:', 'Class:')}</span>
              <select
                value={selectedClassFilter}
                onChange={e => {
                  const nextCls = e.target.value;
                  setSelectedClassFilter(nextCls);
                  setSelectedSectionFilter('All');
                  const firstMatch =
                    nextCls === 'All' ? exams[0] : exams.find(ex => ex.className === nextCls);
                  if (firstMatch) {
                    setSelectedExamId(firstMatch.id);
                    setSelectedSubjectId(firstMatch.subjects[0]?.id || 'all');
                  }
                  setDraftMarks({});
                  setUnmatchedImportRows([]);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              >
                <option value="All">{tr(lang, 'সকল শ্রেণি', 'All Classes')}</option>
                {availableClasses.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-stone-600 dark:text-slate-300">{tr(lang, 'সেকশন:', 'Section:')}</span>
              <select
                value={effectiveSectionFilter}
                onChange={e => setSelectedSectionFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              >
                <option value="All">{tr(lang, 'সকল সেকশন', 'All Sections')}</option>
                {availableSections.map(sec => (
                  <option key={sec} value={sec}>{sec}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-stone-600 dark:text-slate-300">{tr(lang, 'পরীক্ষা:', 'Exam:')}</span>
              <select
                value={selectedExam?.id || ''}
                onChange={e => {
                  const nextEx = exams.find(ex => ex.id === e.target.value);
                  setSelectedExamId(e.target.value);
                  if (nextEx) {
                    setSelectedSubjectId(nextEx.subjects[0]?.id || 'all');
                  }
                  setDraftMarks({});
                  setUnmatchedImportRows([]);
                }}
                className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              >
                {filteredExams.map(ex => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name} ({ex.className})
                  </option>
                ))}
              </select>
            </div>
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
            <div className="p-8 text-center text-xs text-stone-500 space-y-3">
              <div>
                {tr(lang, 'প্রথমে Examination মডিউল থেকে পরীক্ষা তৈরি করুন অথবা সরাসরি নিচের বাটন থেকে রেজাল্ট শিট আপলোড করুন।', 'Create an examination first or upload an Excel/CSV result sheet right here to auto-create it.')}
              </div>
              <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{tr(lang, 'এক্সেল/CSV শিট আপলোড (অটো-অ্যাড)', 'Upload Result Sheet (Auto-Add)')}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={e => e.target.files?.[0] && void handleImportMarksExcel(e.target.files[0])}
                />
              </label>
            </div>
          ) : (
            <>
              {/* Subject Switcher & Student ID/Name Search Bar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-stone-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-semibold text-stone-600 dark:text-slate-300 mr-1">
                    {tr(lang, 'বিষয় নির্বাচন:', 'Subject:')}
                  </span>
                  {selectedExam.subjects.map(sub => {
                    const active = effectiveSubjectId === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setSelectedSubjectId(sub.id)}
                        className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#145343] text-white'
                            : 'bg-stone-100 dark:bg-slate-800 text-stone-700 dark:text-slate-200 hover:bg-stone-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {sub.subjectName}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setSelectedSubjectId('all')}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                      effectiveSubjectId === 'all'
                        ? 'bg-stone-900 dark:bg-slate-200 text-white dark:text-stone-900'
                        : 'bg-stone-100 dark:bg-slate-800 text-stone-700 dark:text-slate-200 hover:bg-stone-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {tr(lang, 'সকল বিষয় (ফুল শিট)', 'All Subjects')}
                  </button>
                </div>

                <div className="relative w-full lg:w-72 text-xs">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={e => setStudentSearch(e.target.value)}
                    placeholder={tr(lang, 'শিক্ষার্থী খুঁজুন (ID, নাম বা রোল)...', 'Search Student (ID, Name or Roll)...')}
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#145343]"
                  />
                </div>
              </div>

              {isWeightedExam ? (
                <WeightedMarksEntryGrid
                  lang={lang}
                  exam={selectedExam}
                  students={filteredExamStudents}
                  marks={marks}
                  draftMarks={draftMarks}
                  computedResults={computedResults}
                  selectedSubjectId={effectiveSubjectId}
                  unmatchedImportRows={unmatchedImportRows}
                  syncingAttendance={syncingAttendance}
                  onComponentChange={handleWeightedComponentChange}
                  onEvalMarkChange={handleEvalMarkChange}
                  onToggleAbsent={(stu, subId, isAb) => handleMarkChange(stu, subId, 'isAbsent', isAb)}
                  onStudentMetaChange={handleStudentMetaChange}
                  onSyncAttendance={() => void handleSyncAttendanceMarks()}
                  onSaveMarks={() => void handleSaveMarks()}
                  onImportSheet={f => void handleImportMarksExcel(f)}
                  onDownloadBlankTemplate={() =>
                    void exportWeightedTabulationExcel({
                      exam: selectedExam,
                      results: computedResults,
                      schoolProfile: profile,
                      fileName: `ResultSheet_Template_${selectedExam.name}`,
                      blankTemplateOnly: true,
                    })
                  }
                  onEnrollUnmatchedStudents={() => void handleEnrollUnmatchedStudents()}
                  onDismissUnmatched={() => setUnmatchedImportRows([])}
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-bold text-stone-900 dark:text-white">
                        {selectedExam.name} · {selectedExam.className}
                        {effectiveSubjectId !== 'all'
                          ? ` · ${selectedExam.subjects.find(s => s.id === effectiveSubjectId)?.subjectName || ''}`
                          : ''}
                      </span>
                      <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                        {tr(lang, 'নম্বর লিখে Enter বা ↓ চাপলে পরের শিক্ষার্থীতে যাবে।', 'Type marks and press Enter or ↓ to move to the next student.')}
                      </div>
                    </div>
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
                            filteredExamStudents.map(stu => [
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
                        {Object.keys(draftMarks).length > 0 ? ` (${Object.keys(draftMarks).length})` : ''}
                      </button>
                    </div>
                  </div>

                  {(() => {
                    const focusedSub =
                      effectiveSubjectId !== 'all'
                        ? selectedExam.subjects.find(s => s.id === effectiveSubjectId)
                        : undefined;
                    const resMap = new Map(computedResults.map(r => [r.student.id, r]));

                    if (filteredExamStudents.length === 0) {
                      return (
                        <div className="rounded-xl border border-dashed border-stone-300 dark:border-slate-700 p-8 text-center text-xs text-stone-500">
                          {tr(lang, 'নির্বাচিত ফিল্টারে কোনো শিক্ষার্থী পাওয়া যায়নি।', 'No matching students found for this filter.')}
                        </div>
                      );
                    }

                    if (focusedSub) {
                      return (
                        <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-xl">
                          <table className="w-full text-xs text-left border-collapse">
                            <thead>
                              <tr className="bg-[#145343] text-white border-b border-emerald-900">
                                <th className="px-3 py-2.5 w-14">{tr(lang, 'রোল', 'Roll')}</th>
                                <th className="px-3 py-2.5 w-28">{tr(lang, 'আইডি', 'Student ID')}</th>
                                <th className="px-3 py-2.5 min-w-[200px]">{tr(lang, 'শিক্ষার্থীর নাম ও সেকশন', 'Student Name & Section')}</th>
                                <th className="px-3 py-2.5 text-center">
                                  {focusedSub.subjectName} ({focusedSub.fullMarks}/{focusedSub.passMarks})
                                </th>
                                <th className="px-3 py-2.5 text-center">{tr(lang, 'জিপিএ', 'GP')}</th>
                                <th className="px-3 py-2.5 text-center">{tr(lang, 'গ্রেড', 'Grade')}</th>
                                <th className="px-3 py-2.5 text-center">{tr(lang, 'অবস্থা', 'Status')}</th>
                                <th className="px-3 py-2.5 text-center">{tr(lang, 'অনুপস্থিত', 'Absent')}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-stone-200 dark:divide-slate-800">
                              {filteredExamStudents.map((stu, idx) => {
                                const id = `${selectedExam.id}__${stu.id}`;
                                const entry = draftMarks[id] || marks.find(m => m.id === id);
                                const sm = entry?.subjectMarks[focusedSub.id];
                                const subRes = resMap.get(stu.id)?.subjects.find(x => x.subjectId === focusedSub.id);
                                return (
                                  <tr key={stu.id} className="bg-white dark:bg-[#141a20] hover:bg-stone-50 dark:hover:bg-slate-900/60">
                                    <td className="px-3 py-2 font-mono tabular-nums font-bold">{stu.rollNumber || idx + 1}</td>
                                    <td className="px-3 py-2 font-mono tabular-nums font-semibold text-[#145343] dark:text-emerald-400">
                                      {stu.studentId}
                                    </td>
                                    <td className="px-3 py-2">
                                      <div className="font-semibold text-stone-900 dark:text-white">{stu.nameEn}</div>
                                      <div className="text-[11px] text-stone-500 dark:text-slate-400">{stu.sectionName}</div>
                                    </td>
                                    <td className="px-3 py-2 text-center">
                                      <input
                                        type="number"
                                        min={0}
                                        max={focusedSub.fullMarks}
                                        step="0.5"
                                        data-mark-nav={`std-single::${idx}`}
                                        disabled={Boolean(sm?.isAbsent)}
                                        value={sm?.isAbsent ? '' : sm?.total ?? ''}
                                        onKeyDown={e => handleGridArrowKeyDown(e, idx, 'std-single', filteredExamStudents.length)}
                                        onChange={e =>
                                          handleMarkChange(
                                            stu,
                                            focusedSub.id,
                                            'total',
                                            e.target.value === '' ? undefined : Number(e.target.value)
                                          )
                                        }
                                        className="w-24 px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center focus:outline-none focus:ring-2 focus:ring-[#145343]"
                                      />
                                    </td>
                                    <td className="px-3 py-2 text-center font-mono tabular-nums font-bold">
                                      {subRes ? subRes.gpa.toFixed(2) : '-'}
                                    </td>
                                    <td className={`px-3 py-2 text-center font-bold ${subRes?.letter === 'F' ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}`}>
                                      {subRes?.letter ?? '-'}
                                    </td>
                                    <td className={`px-3 py-2 text-center font-semibold ${subRes?.passed ? 'text-emerald-700' : 'text-rose-600'}`}>
                                      {sm?.isAbsent ? 'Absent' : sm?.total !== undefined ? (subRes?.passed ? 'Pass' : 'Fail') : '-'}
                                    </td>
                                    <td className="px-3 py-2 text-center">
                                      <label className="inline-flex items-center gap-1 text-rose-600 cursor-pointer font-semibold">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(sm?.isAbsent)}
                                          onChange={e => handleMarkChange(stu, focusedSub.id, 'isAbsent', e.target.checked)}
                                        />
                                        AB
                                      </label>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      );
                    }

                    return (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left border-collapse">
                          <thead>
                            <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                              <th className="p-2">Roll</th>
                              <th className="p-2">ID</th>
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
                            {filteredExamStudents.map((stu, idx) => {
                              const id = `${selectedExam.id}__${stu.id}`;
                              const entry = draftMarks[id] || marks.find(m => m.id === id);
                              return (
                                <tr key={stu.id}>
                                  <td className="p-2 font-mono tabular-nums font-bold">{stu.rollNumber}</td>
                                  <td className="p-2 font-mono tabular-nums text-[#145343] dark:text-emerald-400">{stu.studentId}</td>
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
                                            data-mark-nav={`std-all-${sub.id}::${idx}`}
                                            disabled={Boolean(sm?.isAbsent)}
                                            value={sm?.isAbsent ? '' : sm?.total ?? ''}
                                            onKeyDown={e => handleGridArrowKeyDown(e, idx, `std-all-${sub.id}`, filteredExamStudents.length)}
                                            onChange={e =>
                                              handleMarkChange(
                                                stu,
                                                sub.id,
                                                'total',
                                                e.target.value === '' ? undefined : Number(e.target.value)
                                              )
                                            }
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
                    );
                  })()}
                </>
              )}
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
          <ExamAnalyticsCharts
            lang={lang}
            exam={selectedExam}
            results={computedResults}
          />
          <div className="sr-only">{getGradingNote()}</div>

          {/* Class Tabulation Sheet & Merit List */}
          {isWeightedExam ? (
            <WeightedTabulationTable
              lang={lang}
              exam={selectedExam}
              profile={profile}
              results={computedResults}
              onExportExcel={() =>
                void exportWeightedTabulationExcel({
                  exam: selectedExam,
                  results: computedResults,
                  schoolProfile: profile,
                  fileName: `Tabulation_${selectedExam.name}`,
                })
              }
              onExportWord={() =>
                void exportRowsToWord({
                  fileName: `Tabulation_${selectedExam.name}`,
                  title: `${profile.nameEn} — ${selectedExam.name}`,
                  subtitle: `Class: ${selectedExam.className} | Half-Yearly/Annual Merit & Tabulation Sheet`,
                  headers: ['Sl. No', 'ID', 'Name', 'Section', 'TOTAL MARK', 'GPA', 'Letter Grade', 'Position'],
                  rows: computedResults.map((r, idx) => [
                    r.student.rollNumber || idx + 1,
                    r.student.studentId,
                    r.student.nameEn,
                    r.student.sectionName,
                    r.totalObtained.toFixed(2),
                    r.passed ? r.gpa.toFixed(2) : 'Fail',
                    r.passed ? r.letterGrade : 'Fail',
                    r.passed ? (r.meritPosition ?? '-') : '(Fail)',
                  ]),
                })
              }
              onExportPdf={() =>
                exportWeightedTabulationPdf({
                  exam: selectedExam,
                  results: computedResults,
                  schoolProfile: profile,
                  fileName: `Tabulation_${selectedExam.name}`,
                })
              }
            />
          ) : (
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
          )}
        </div>
      )}
    </div>
  );
};
