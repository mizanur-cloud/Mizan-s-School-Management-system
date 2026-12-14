import * as XLSX from 'xlsx';
import { erpDb } from '../../db/erpDatabase';
import { SchoolClass, Subject } from '../../types';
import { generateSecureQrToken } from '../../utils/qrTokenGenerator';
import { recordErpAudit } from '../security';
import {
  ErpUserRole,
  ExamRecord,
  ExamSubjectConfig,
  ExamType,
  StudentMarkEntry,
  StudentRecord,
  SubjectMarkDetail,
} from '../types';
import { syncMarksBatchToCloud } from './markEntryCloudService';
import {
  computeWeightedSubjectDetail,
  inferSubjectCategory,
  isWeightedTermExam,
  round2,
} from './resultCalculator';
import {
  ParsedWeightedStudentRow,
  parseWeightedResultSheetBuffer,
} from './weightedResultSheetService';

export const PLAY_TO_TEN_CLASS_NAMES = [
  'Play',
  'Nursery',
  'KG',
  'Class 1',
  'Class 2',
  'Class 3',
  'Class 4',
  'Class 5',
  'Class 6',
  'Class 7',
  'Class 8',
  'Class 9',
  'Class 10',
] as const;

export const PREVIOUS_ANNUAL_2026_CSV_URL =
  '/assets/aistudio/2026_Annual_Exam_Result_sheet__1__3eb8b48f.csv';
export const PREVIOUS_ANNUAL_2026_FILE_NAME = '2026 Annual Exam Result sheet (1).csv';
export const PREVIOUS_ANNUAL_SEED_FLAG = 'erp_prev_annual_sheet_2026_seeded_v1';

export interface PlayToTenTargetClass {
  name: string;
  numericGrade: number;
  routineClass?: SchoolClass;
}

export function normalizeClassName(raw: string | undefined): string {
  const s = (raw || '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  const low = s.toLowerCase();
  if (low === 'play' || low === 'playgroup' || low === 'pg') return 'Play';
  if (low === 'nursery' || low === 'nur') return 'Nursery';
  if (low === 'kg' || low === 'k.g.' || low === 'kindergarten') return 'KG';
  const numMatch = low.match(/^(?:class|cls|grade)?\s*[-:]?\s*(\d{1,2})$/);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (n >= 1 && n <= 10) return `Class ${n}`;
  }
  const exactPlayToTen = PLAY_TO_TEN_CLASS_NAMES.find(c => c.toLowerCase() === low);
  return exactPlayToTen || s;
}

export function getPlayToTenTargetClasses(classes: SchoolClass[]): PlayToTenTargetClass[] {
  const byNormName = new Map<string, SchoolClass>();
  classes.forEach(c => {
    byNormName.set(normalizeClassName(c.name).toLowerCase(), c);
  });

  const ordered: PlayToTenTargetClass[] = PLAY_TO_TEN_CLASS_NAMES.map((stdName, idx) => {
    const matched = byNormName.get(stdName.toLowerCase());
    return {
      name: matched?.name || stdName,
      numericGrade: matched?.numericGrade ?? idx - 2,
      routineClass: matched,
    };
  });

  // Include any additional classes outside Play..10 if configured in routine
  classes
    .slice()
    .sort((a, b) => a.numericGrade - b.numericGrade)
    .forEach(c => {
      const norm = normalizeClassName(c.name).toLowerCase();
      if (!PLAY_TO_TEN_CLASS_NAMES.some(std => std.toLowerCase() === norm)) {
        ordered.push({
          name: c.name,
          numericGrade: c.numericGrade,
          routineClass: c,
        });
      }
    });

  return ordered;
}

export function buildSubjectsForClassName(params: {
  className: string;
  classes: SchoolClass[];
  subjects: Subject[];
  examType: ExamType;
  fallbackSubjects?: ExamSubjectConfig[];
}): ExamSubjectConfig[] {
  const { className, classes, subjects, examType, fallbackSubjects } = params;
  const weighted = isWeightedTermExam({ examType });
  const normTarget = normalizeClassName(className).toLowerCase();
  const cls = classes.find(c => normalizeClassName(c.name).toLowerCase() === normTarget);

  if (cls && cls.subjectRequirements.length > 0) {
    const seen = new Set<string>();
    const out: ExamSubjectConfig[] = [];
    cls.subjectRequirements.forEach(req => {
      const sub = subjects.find(s => s.id === req.subjectId);
      const sName = (sub?.name || req.subjectId).trim();
      const key = sName.toLowerCase();
      if (!sName || seen.has(key)) return;
      seen.add(key);
      out.push({
        id: req.subjectId,
        subjectName: sName,
        fullMarks: 100,
        passMarks: 33,
        subjectCategory: weighted ? inferSubjectCategory({ subjectName: sName }) : 'main',
      });
    });
    if (out.length > 0) return out;
  }

  if (fallbackSubjects && fallbackSubjects.length > 0) {
    return fallbackSubjects.map(s => ({
      ...s,
      subjectCategory: weighted ? inferSubjectCategory(s) : s.subjectCategory || 'main',
    }));
  }

  return subjects.slice(0, 6).map(s => ({
    id: s.id,
    subjectName: s.name,
    fullMarks: 100,
    passMarks: 33,
    subjectCategory: weighted ? inferSubjectCategory({ subjectName: s.name }) : 'main',
  }));
}

export interface AutoExtractedStudentRow {
  slNo: string;
  studentId: string;
  nameEn: string;
  nameBn?: string;
  className: string;
  sectionName: string;
  fatherName?: string;
  motherName?: string;
  guardianPhone?: string;
  gender?: 'Male' | 'Female' | 'Other';
  presentAddress?: string;
  workingDays?: number;
  presentDays?: number;
  comments?: string;
  // Weighted format marks (Half-Yearly / Annual)
  weightedMainMarks?: ParsedWeightedStudentRow['mainMarks'];
  weightedEvalMarks?: ParsedWeightedStudentRow['evalMarks'];
  // Flat format marks
  flatSubjectMarks?: Record<string, { total: number; isAbsent?: boolean }>;
}

export interface AutoExtractedSheetPayload {
  isWeightedFormat: boolean;
  inferredExamType: ExamType;
  mainSubjects: string[];
  evaluationSubjects: string[];
  flatSubjects: string[];
  groupsByClass: Array<{
    className: string;
    rows: AutoExtractedStudentRow[];
  }>;
  totalRows: number;
}

function normalizeGender(raw?: string): 'Male' | 'Female' | 'Other' | undefined {
  const low = (raw || '').trim().toLowerCase();
  if (!low) return undefined;
  if (low === 'm' || low === 'male' || low === 'boy' || low === 'ছাত্র') return 'Male';
  if (low === 'f' || low === 'female' || low === 'girl' || low === 'ছাত্রী') return 'Female';
  return 'Other';
}

function inferExamTypeFromFileName(fileName: string, isWeighted: boolean): ExamType {
  const low = fileName.toLowerCase();
  if (low.includes('annual') || low.includes('বার্ষিক')) return 'Annual';
  if (low.includes('half') || low.includes('অর্ধবার্ষিক')) return 'Half-Yearly';
  if (low.includes('first term') || low.includes('1st term')) return 'First Term';
  if (low.includes('second term') || low.includes('2nd term')) return 'Second Term';
  if (low.includes('model')) return 'Model Test';
  if (low.includes('class test') || /\bct\b/.test(low)) return 'Class Test';
  if (low.includes('pre-test') || low.includes('pretest')) return 'Pre-Test';
  return isWeighted ? 'Annual' : 'Custom';
}

const KNOWN_NON_SUBJECT_HEADER_PATTERNS: RegExp[] = [
  /^sl\.?\s*no$/i,
  /^sl$/i,
  /^serial/i,
  /^roll(\s*no)?$/i,
  /^রোল$/,
  /^(student\s*)?id$/i,
  /^sid$/i,
  /^admission/i,
  /^(student\s*)?name(\s*\(?(en|bn)\)?)?$/i,
  /^নাম$/,
  /^class(\s*name)?$/i,
  /^শ্রেণি$/,
  /^sec(tion)?$/i,
  /^সেকশন$/,
  /^father/i,
  /^পিতা/,
  /^mother/i,
  /^মাতা/,
  /^guardian/i,
  /^phone$/i,
  /^mobile$/i,
  /^contact/i,
  /^মোবাইল$/,
  /^gender$/i,
  /^লিঙ্গ$/,
  /^dob$/i,
  /^date\s*of\s*birth/i,
  /^address$/i,
  /^present\s*address$/i,
  /^permanent\s*address$/i,
  /^ঠিকানা$/,
  /^working\s*days?$/i,
  /^present\s*days?$/i,
  /^comments?$/i,
  /^remarks?$/i,
  /^total(\s*marks?)?$/i,
  /^grand\s*total$/i,
  /^obtained/i,
  /^percentage$/i,
  /^%$/,
  /^gpa$/i,
  /^(letter\s*)?grade$/i,
  /^grade\s*point$/i,
  /^merit(\s*position)?$/i,
  /^position$/i,
  /^possition$/i,
  /^rank$/i,
  /^result$/i,
  /^status$/i,
  /^column_\d+$/i,
];

function isNonSubjectHeader(header: string): boolean {
  const cleaned = header.trim().replace(/\s+/g, ' ');
  if (!cleaned) return true;
  return KNOWN_NON_SUBJECT_HEADER_PATTERNS.some(re => re.test(cleaned));
}

function findHeaderByAliases(headers: string[], aliases: string[]): string | undefined {
  const norm = (h: string) =>
    h
      .trim()
      .toLowerCase()
      .replace(/['’.]+/g, '')
      .replace(/[_()-]+/g, ' ')
      .replace(/\s+/g, ' ');
  for (const alias of aliases) {
    const exact = headers.find(h => norm(h) === alias);
    if (exact) return exact;
  }
  for (const alias of aliases) {
    const partial = headers.find(h => norm(h).includes(alias));
    if (partial) return partial;
  }
  return undefined;
}

function toOptionalNumeric(raw: unknown): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

export function extractAutoImportSheetData(
  buffer: ArrayBuffer,
  fileName: string,
  defaultClassName = 'Class 4'
): AutoExtractedSheetPayload {
  const weighted = parseWeightedResultSheetBuffer(buffer, fileName);

  if (weighted.isWeightedFormat && weighted.rows.length > 0) {
    const inferredExamType = inferExamTypeFromFileName(fileName, true);
    const sheetClassGuess = normalizeClassName(weighted.sheetName);
    const sheetMatchesStdClass = PLAY_TO_TEN_CLASS_NAMES.some(
      c => c.toLowerCase() === sheetClassGuess.toLowerCase()
    );
    const baseFallbackClass = sheetMatchesStdClass
      ? sheetClassGuess
      : normalizeClassName(defaultClassName) || 'Class 4';

    const byClass = new Map<string, AutoExtractedStudentRow[]>();
    weighted.rows.forEach((r, idx) => {
      const cls = normalizeClassName(r.className) || baseFallbackClass;
      const list = byClass.get(cls) || [];
      list.push({
        slNo: r.slNo || String(idx + 1),
        studentId: r.studentId,
        nameEn: r.name,
        nameBn: r.nameBn,
        className: cls,
        sectionName: r.section || 'A',
        fatherName: r.fatherName,
        motherName: r.motherName,
        guardianPhone: r.guardianPhone,
        gender: normalizeGender(r.gender),
        presentAddress: r.presentAddress,
        workingDays: r.workingDays,
        presentDays: r.presentDays,
        comments: r.comments,
        weightedMainMarks: r.mainMarks,
        weightedEvalMarks: r.evalMarks,
      });
      byClass.set(cls, list);
    });

    const groupsByClass = Array.from(byClass.entries()).map(([className, rows]) => ({
      className,
      rows,
    }));

    return {
      isWeightedFormat: true,
      inferredExamType,
      mainSubjects: weighted.mainSubjects,
      evaluationSubjects: weighted.evaluationSubjects,
      flatSubjects: [],
      groupsByClass,
      totalRows: weighted.rows.length,
    };
  }

  // Flat / Multi-sheet workbook parser
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const inferredExamType = inferExamTypeFromFileName(fileName, false);
  const byClass = new Map<string, AutoExtractedStudentRow[]>();
  const flatSubjectsSet = new Set<string>();
  let totalRows = 0;

  wb.SheetNames.forEach(sName => {
    const ws = wb.Sheets[sName];
    if (!ws) return;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      raw: false,
    });

    const headerRowIndex = matrix.findIndex(
      r => Array.isArray(r) && r.filter(c => String(c ?? '').trim() !== '').length >= 2
    );
    if (headerRowIndex < 0) return;

    const rawHeaders = (matrix[headerRowIndex] || []) as unknown[];
    const seen = new Map<string, number>();
    const headers = rawHeaders.map((h, i) => {
      const base = String(h || '').trim() || `Column_${i + 1}`;
      const count = seen.get(base) || 0;
      seen.set(base, count + 1);
      return count === 0 ? base : `${base} (${count + 1})`;
    });

    const idCol = findHeaderByAliases(headers, ['student id', 'sid', 'id', 'admission no']);
    const rollCol = findHeaderByAliases(headers, ['roll no', 'roll', 'sl no', 'sl']);
    const nameCol = findHeaderByAliases(headers, ['student name', 'name en', 'name']);
    const nameBnCol = findHeaderByAliases(headers, ['name bn', 'bangla name', 'নাম']);
    const classCol = findHeaderByAliases(headers, ['class name', 'class', 'শ্রেণি']);
    const sectionCol = findHeaderByAliases(headers, ['section', 'sec', 'সেকশন']);
    const fatherCol = findHeaderByAliases(headers, ['fathers name', 'father name', 'পিতার নাম']);
    const motherCol = findHeaderByAliases(headers, ['mothers name', 'mother name', 'মাতার নাম']);
    const phoneCol = findHeaderByAliases(headers, ['guardian phone', 'phone', 'mobile', 'contact', 'মোবাইল']);
    const genderCol = findHeaderByAliases(headers, ['gender', 'লিঙ্গ']);
    const addressCol = findHeaderByAliases(headers, ['present address', 'address', 'ঠিকানা']);
    const workingCol = findHeaderByAliases(headers, ['working days', 'working day']);
    const presentCol = findHeaderByAliases(headers, ['present days', 'present day']);
    const commentsCol = findHeaderByAliases(headers, ['comments', 'comment', 'remarks']);

    const sheetRows: Record<string, string>[] = [];
    for (let i = headerRowIndex + 1; i < matrix.length; i++) {
      const arr = matrix[i] as unknown[];
      if (!arr || arr.every(c => String(c ?? '').trim() === '')) continue;
      const obj: Record<string, string> = {};
      headers.forEach((h, cIdx) => {
        obj[h] = String(arr[cIdx] ?? '').trim();
      });
      sheetRows.push(obj);
    }

    // Subject columns = non-metadata columns with at least 1 numeric or AB value
    const candidateSubjectCols = headers.filter(h => !isNonSubjectHeader(h));
    const activeSubjectCols = candidateSubjectCols.filter(col =>
      sheetRows.some(r => {
        const v = (r[col] || '').trim();
        if (!v) return false;
        const up = v.toUpperCase();
        if (up === 'AB' || up === 'ABSENT') return true;
        return !Number.isNaN(Number(v));
      })
    );
    activeSubjectCols.forEach(s => flatSubjectsSet.add(s));

    const normSheetClass = normalizeClassName(sName);
    const sheetIsClass = PLAY_TO_TEN_CLASS_NAMES.some(
      c => c.toLowerCase() === normSheetClass.toLowerCase()
    );
    const fallbackCls = sheetIsClass
      ? normSheetClass
      : normalizeClassName(defaultClassName) || 'Class 4';

    sheetRows.forEach((r, idx) => {
      const nameVal = (nameCol ? r[nameCol] : '') || '';
      const idVal = (idCol ? r[idCol] : '') || '';
      const rollVal = (rollCol ? r[rollCol] : '') || '';
      if (!nameVal && !idVal && !rollVal) return;
      if (nameVal.trim().toLowerCase() === 'total') return;

      const rowClass = normalizeClassName(classCol ? r[classCol] : '') || fallbackCls;
      const flatSubjectMarks: Record<string, { total: number; isAbsent?: boolean }> = {};
      activeSubjectCols.forEach(subCol => {
        const raw = (r[subCol] || '').trim();
        if (!raw) return;
        const up = raw.toUpperCase();
        if (up === 'AB' || up === 'ABSENT') {
          flatSubjectMarks[subCol] = { total: 0, isAbsent: true };
        } else {
          const num = Number(raw);
          if (Number.isFinite(num)) {
            flatSubjectMarks[subCol] = { total: round2(num), isAbsent: false };
          }
        }
      });

      const list = byClass.get(rowClass) || [];
      list.push({
        slNo: rollVal || String(idx + 1),
        studentId: idVal || `AUTO-${rowClass.replace(/\s+/g, '')}-${rollVal || idx + 1}`,
        nameEn: nameVal || `Student ${rollVal || idx + 1}`,
        nameBn: nameBnCol ? r[nameBnCol] || undefined : undefined,
        className: rowClass,
        sectionName: (sectionCol ? r[sectionCol] : '') || 'A',
        fatherName: fatherCol ? r[fatherCol] || undefined : undefined,
        motherName: motherCol ? r[motherCol] || undefined : undefined,
        guardianPhone: phoneCol ? r[phoneCol] || undefined : undefined,
        gender: normalizeGender(genderCol ? r[genderCol] : undefined),
        presentAddress: addressCol ? r[addressCol] || undefined : undefined,
        workingDays: workingCol ? toOptionalNumeric(r[workingCol]) : undefined,
        presentDays: presentCol ? toOptionalNumeric(r[presentCol]) : undefined,
        comments: commentsCol ? r[commentsCol] || undefined : undefined,
        flatSubjectMarks,
      });
      byClass.set(rowClass, list);
      totalRows++;
    });
  });

  return {
    isWeightedFormat: false,
    inferredExamType,
    mainSubjects: [],
    evaluationSubjects: [],
    flatSubjects: Array.from(flatSubjectsSet),
    groupsByClass: Array.from(byClass.entries()).map(([className, rows]) => ({
      className,
      rows,
    })),
    totalRows,
  };
}

export interface AutoImportSummaryResult {
  examsAffected: number;
  studentsAdded: number;
  studentsUpdated: number;
  marksSaved: number;
  subjectsAdded: number;
  matchedClassNames: string[];
  primaryExamId?: string;
}

export async function importResultSheetAuto(params: {
  buffer: ArrayBuffer;
  fileName: string;
  academicYear: string;
  gradingRuleId: string;
  targetExam?: ExamRecord;
  defaultClassName?: string;
  preferredExamType?: ExamType;
  preferredExamName?: string;
  preferredExamNameBn?: string;
  actor: {
    username: string;
    role: ErpUserRole;
    cloudEmail?: string | null;
    cloudDisplayName?: string;
    cloudUid?: string | null;
    canCloudSync?: boolean;
  };
}): Promise<AutoImportSummaryResult> {
  const {
    buffer,
    fileName,
    academicYear,
    gradingRuleId,
    targetExam,
    defaultClassName,
    preferredExamType,
    preferredExamName,
    preferredExamNameBn,
    actor,
  } = params;

  const extracted = extractAutoImportSheetData(
    buffer,
    fileName,
    defaultClassName || targetExam?.className || 'Class 4'
  );

  if (extracted.totalRows === 0 || extracted.groupsByClass.length === 0) {
    throw new Error('No readable student rows or marks found in uploaded sheet.');
  }

  const now = new Date().toISOString();
  const [existingStudents, existingExams, existingMarks] = await Promise.all([
    erpDb.students.toArray(),
    erpDb.exams.toArray(),
    erpDb.marks.toArray(),
  ]);

  const studentsByDbId = new Map(existingStudents.map(s => [s.id, s]));
  const markMap = new Map(existingMarks.map(m => [m.id, m]));
  const studentsToSave = new Map<string, StudentRecord>();
  const examsToSave = new Map<string, ExamRecord>();
  const marksToSave = new Map<string, StudentMarkEntry>();

  let studentsAdded = 0;
  let studentsUpdated = 0;
  let subjectsAdded = 0;
  let primaryExamId: string | undefined = targetExam?.id;
  const matchedClassNames: string[] = [];

  const resolvedExamType: ExamType =
    preferredExamType || targetExam?.examType || extracted.inferredExamType;
  const weighted = extracted.isWeightedFormat || isWeightedTermExam({ examType: resolvedExamType });

  for (let gIdx = 0; gIdx < extracted.groupsByClass.length; gIdx++) {
    const group = extracted.groupsByClass[gIdx];
    const groupClassName = group.className;
    matchedClassNames.push(groupClassName);

    // 1. Resolve or auto-create ExamRecord for this class
    let exam: ExamRecord | undefined;
    if (
      targetExam &&
      (normalizeClassName(targetExam.className).toLowerCase() ===
        normalizeClassName(groupClassName).toLowerCase() ||
        extracted.groupsByClass.length === 1)
    ) {
      exam = { ...targetExam, subjects: [...targetExam.subjects] };
    } else {
      const existingMatch = existingExams.find(
        ex =>
          normalizeClassName(ex.className).toLowerCase() ===
            normalizeClassName(groupClassName).toLowerCase() &&
          ex.examType === resolvedExamType &&
          ex.academicYear === academicYear
      ) || existingExams.find(
        ex =>
          normalizeClassName(ex.className).toLowerCase() ===
            normalizeClassName(groupClassName).toLowerCase() &&
          ex.examType === resolvedExamType
      );

      if (existingMatch) {
        exam = { ...existingMatch, subjects: [...existingMatch.subjects] };
      } else {
        const baseName =
          preferredExamName?.trim() || `${resolvedExamType} Examination ${academicYear}`;
        const baseNameBn =
          preferredExamNameBn?.trim() ||
          (resolvedExamType === 'Annual'
            ? `বার্ষিক পরীক্ষা ${academicYear}`
            : resolvedExamType === 'Half-Yearly'
            ? `অর্ধবার্ষিক পরীক্ষা ${academicYear}`
            : baseName);
        exam = {
          id: `exm-${Date.now()}-${gIdx}-${groupClassName.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
          name: baseName,
          nameBn: baseNameBn,
          examType: resolvedExamType,
          academicYear,
          className: groupClassName,
          sectionName: 'All',
          startDate: now.slice(0, 10),
          publishDate: now.slice(0, 10),
          subjects: [],
          gradingRuleId,
          isPublished: false,
          createdAt: now,
          updatedAt: now,
        };
      }
    }

    if (!primaryExamId) primaryExamId = exam.id;

    // 2. Ensure all subjects present in this sheet exist on ExamRecord
    const ensureSubject = (
      subjectName: string,
      category: 'main' | 'evaluation'
    ): ExamSubjectConfig => {
      const norm = subjectName.trim().toLowerCase();
      const found = exam!.subjects.find(s => s.subjectName.trim().toLowerCase() === norm);
      if (found) {
        if (weighted && found.subjectCategory !== category) {
          found.subjectCategory = category;
        }
        return found;
      }
      const created: ExamSubjectConfig = {
        id: `esub-${Date.now()}-${subjectsAdded}-${norm.replace(/[^a-z0-9]/g, '').slice(0, 14) || 'sub'}`,
        subjectName: subjectName.trim(),
        fullMarks: 100,
        passMarks: 33,
        subjectCategory: category,
      };
      exam!.subjects.push(created);
      subjectsAdded++;
      return created;
    };

    if (extracted.isWeightedFormat) {
      extracted.mainSubjects.forEach(s => ensureSubject(s, 'main'));
      extracted.evaluationSubjects.forEach(s => ensureSubject(s, 'evaluation'));
    } else {
      extracted.flatSubjects.forEach(s => {
        ensureSubject(s, weighted ? inferSubjectCategory({ subjectName: s }) : 'main');
      });
    }

    exam.updatedAt = now;
    examsToSave.set(exam.id, exam);

    // 3. Auto-enroll missing students & enrich existing students, then map marks
    const workingStudentsList = Array.from(studentsByDbId.values());

    group.rows.forEach((row, rIdx) => {
      const effectiveClass = targetExam && extracted.groupsByClass.length === 1
        ? targetExam.className
        : groupClassName;

      let stu = workingStudentsList.find(s => {
        if (
          row.studentId &&
          (s.studentId.trim().toLowerCase() === row.studentId.trim().toLowerCase() ||
            s.admissionNo.trim().toLowerCase() === row.studentId.trim().toLowerCase())
        ) {
          return true;
        }
        const sameClass =
          normalizeClassName(s.className).toLowerCase() ===
          normalizeClassName(effectiveClass).toLowerCase();
        if (!sameClass) return false;
        if (row.nameEn && s.nameEn.trim().toLowerCase() === row.nameEn.trim().toLowerCase()) {
          return true;
        }
        if (
          row.slNo &&
          s.rollNumber === row.slNo &&
          (!row.sectionName || s.sectionName.toLowerCase() === row.sectionName.toLowerCase())
        ) {
          return true;
        }
        return false;
      });

      if (!stu) {
        const sid = row.studentId || `STU-${Date.now()}-${gIdx}-${rIdx + 1}`;
        const sec =
          row.sectionName ||
          (exam!.sectionName && exam!.sectionName !== 'All' ? exam!.sectionName : 'A');
        stu = {
          id: `stu-${sid.replace(/[^a-zA-Z0-9_-]/g, '')}-${Date.now()}-${rIdx}`,
          studentId: sid,
          admissionNo: sid,
          nameEn: row.nameEn || `Student ${rIdx + 1}`,
          nameBn: row.nameBn || row.nameEn || `শিক্ষার্থী ${rIdx + 1}`,
          className: effectiveClass,
          sectionName: sec,
          rollNumber: row.slNo || String(rIdx + 1),
          academicYear,
          gender: row.gender || 'Other',
          dob: '2015-01-01',
          fatherName: row.fatherName || '',
          motherName: row.motherName || '',
          guardianName: row.fatherName || row.motherName || '',
          guardianPhone: row.guardianPhone || '',
          guardianRelation: row.fatherName ? 'Father' : 'Guardian',
          presentAddress: row.presentAddress || '',
          permanentAddress: row.presentAddress || '',
          admissionDate: now.slice(0, 10),
          status: 'Active',
          qrToken: generateSecureQrToken(),
          qrTokenVersion: 1,
          qrTokenStatus: 'active',
          qrTokenGeneratedAt: now,
          createdAt: now,
          updatedAt: now,
        };
        studentsByDbId.set(stu.id, stu);
        workingStudentsList.push(stu);
        studentsToSave.set(stu.id, stu);
        studentsAdded++;
      } else {
        let dirtyStu = false;
        const patched = { ...stu };
        if (row.fatherName && !patched.fatherName) {
          patched.fatherName = row.fatherName;
          if (!patched.guardianName) patched.guardianName = row.fatherName;
          dirtyStu = true;
        }
        if (row.motherName && !patched.motherName) {
          patched.motherName = row.motherName;
          if (!patched.guardianName) patched.guardianName = row.motherName;
          dirtyStu = true;
        }
        if (row.guardianPhone && !patched.guardianPhone) {
          patched.guardianPhone = row.guardianPhone;
          dirtyStu = true;
        }
        if (row.sectionName && (!patched.sectionName || patched.sectionName === 'A' || patched.sectionName === 'Section A') && row.sectionName !== patched.sectionName) {
          patched.sectionName = row.sectionName;
          dirtyStu = true;
        }
        if (row.slNo && !patched.rollNumber) {
          patched.rollNumber = row.slNo;
          dirtyStu = true;
        }
        if (row.nameBn && (!patched.nameBn || patched.nameBn === patched.nameEn)) {
          patched.nameBn = row.nameBn;
          dirtyStu = true;
        }
        if (row.presentAddress && !patched.presentAddress) {
          patched.presentAddress = row.presentAddress;
          dirtyStu = true;
        }
        if (!patched.qrToken) {
          patched.qrToken = generateSecureQrToken();
          patched.qrTokenVersion = 1;
          patched.qrTokenStatus = 'active';
          patched.qrTokenGeneratedAt = now;
          dirtyStu = true;
        }
        if (dirtyStu) {
          patched.updatedAt = now;
          studentsByDbId.set(patched.id, patched);
          studentsToSave.set(patched.id, patched);
          studentsUpdated++;
        }
        stu = patched;
      }

      // 4. Build & merge StudentMarkEntry
      const entryId = `${exam!.id}__${stu.id}`;
      const existingEntry = marksToSave.get(entryId) || markMap.get(entryId);
      const subjectMarks: Record<string, SubjectMarkDetail> = {
        ...(existingEntry?.subjectMarks || {}),
      };

      if (extracted.isWeightedFormat) {
        exam!.subjects.forEach(sub => {
          const cat = inferSubjectCategory(sub);
          if (cat === 'main' && row.weightedMainMarks) {
            const matchedKey = Object.keys(row.weightedMainMarks).find(
              k => k.trim().toLowerCase() === sub.subjectName.trim().toLowerCase()
            );
            if (matchedKey) {
              const m = row.weightedMainMarks[matchedKey];
              const detail: SubjectMarkDetail = {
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
          } else if (row.weightedEvalMarks) {
            const matchedKey = Object.keys(row.weightedEvalMarks).find(
              k => k.trim().toLowerCase() === sub.subjectName.trim().toLowerCase()
            );
            if (matchedKey && row.weightedEvalMarks[matchedKey] !== undefined) {
              subjectMarks[sub.id] = {
                total: round2(Math.max(0, Number(row.weightedEvalMarks[matchedKey]) || 0)),
                isAbsent: false,
              };
            }
          }
        });
      } else if (row.flatSubjectMarks) {
        exam!.subjects.forEach(sub => {
          const matchedKey = Object.keys(row.flatSubjectMarks!).find(
            k =>
              k.trim().toLowerCase() === sub.subjectName.trim().toLowerCase() ||
              (sub.subjectNameBn && k.trim().toLowerCase() === sub.subjectNameBn.trim().toLowerCase())
          );
          if (matchedKey) {
            const m = row.flatSubjectMarks![matchedKey];
            subjectMarks[sub.id] = {
              total: m.isAbsent ? 0 : m.total,
              isAbsent: Boolean(m.isAbsent),
            };
          }
        });
      }

      const nextEntry: StudentMarkEntry = {
        id: entryId,
        examId: exam!.id,
        studentId: stu.id,
        className: stu.className,
        sectionName: stu.sectionName,
        subjectMarks,
        workingDays: row.workingDays ?? existingEntry?.workingDays,
        presentDays: row.presentDays ?? existingEntry?.presentDays,
        comments: row.comments ?? existingEntry?.comments,
        updatedAt: now,
        updatedBy: actor.username,
      };
      marksToSave.set(entryId, nextEntry);
    });
  }

  // Persist to IndexedDB
  if (studentsToSave.size > 0) {
    await erpDb.students.bulkPut(Array.from(studentsToSave.values()));
  }
  if (examsToSave.size > 0) {
    await erpDb.exams.bulkPut(Array.from(examsToSave.values()));
  }
  if (marksToSave.size > 0) {
    await erpDb.marks.bulkPut(Array.from(marksToSave.values()));
  }

  await recordErpAudit({
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'import',
    module: 'Excel Auto Import',
    targetId: primaryExamId,
    summary: `Auto-imported "${fileName}": ${marksToSave.size} marks, ${studentsAdded} new students, ${studentsUpdated} updated, ${examsToSave.size} exam(s)`,
  });

  // Optional non-blocking Cloud sync if authenticated
  if (actor.canCloudSync && actor.cloudEmail && actor.cloudUid) {
    const allMarksArr = Array.from(marksToSave.values());
    for (const ex of examsToSave.values()) {
      const exMarks = allMarksArr.filter(m => m.examId === ex.id);
      if (exMarks.length > 0) {
        await syncMarksBatchToCloud({
          exam: ex,
          entries: exMarks,
          studentsById: studentsByDbId,
          actor: {
            uid: actor.cloudUid,
            email: actor.cloudEmail,
            name: actor.cloudDisplayName || actor.username,
          },
        }).catch(() => {});
      }
    }
  }

  return {
    examsAffected: examsToSave.size,
    studentsAdded,
    studentsUpdated,
    marksSaved: marksToSave.size,
    subjectsAdded,
    matchedClassNames,
    primaryExamId,
  };
}

export async function importPreviousAnnual2026Sheet(params: {
  academicYear: string;
  gradingRuleId: string;
  defaultClassName?: string;
  targetExam?: ExamRecord;
  actor: {
    username: string;
    role: ErpUserRole;
    cloudEmail?: string | null;
    cloudDisplayName?: string;
    cloudUid?: string | null;
    canCloudSync?: boolean;
  };
}): Promise<AutoImportSummaryResult> {
  const res = await fetch(PREVIOUS_ANNUAL_2026_CSV_URL, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Unable to load previous result sheet (${res.status}).`);
  }
  const buffer = await res.arrayBuffer();
  const result = await importResultSheetAuto({
    buffer,
    fileName: PREVIOUS_ANNUAL_2026_FILE_NAME,
    academicYear: params.academicYear,
    gradingRuleId: params.gradingRuleId,
    defaultClassName: params.defaultClassName || 'Class 4',
    targetExam: params.targetExam,
    preferredExamType: 'Annual',
    preferredExamName: `Annual Examination ${params.academicYear}`,
    preferredExamNameBn: `বার্ষিক পরীক্ষা ${params.academicYear}`,
    actor: params.actor,
  });
  try {
    localStorage.setItem(PREVIOUS_ANNUAL_SEED_FLAG, 'true');
  } catch {
    // ignore storage errors
  }
  return result;
}

export async function ensurePreviousAnnual2026SheetSeeded(): Promise<boolean> {
  try {
    if (localStorage.getItem(PREVIOUS_ANNUAL_SEED_FLAG) === 'true') {
      return false;
    }
  } catch {
    // proceed with DB check
  }

  try {
    const [existingStudents, existingExams, existingSettings, existingRules] = await Promise.all([
      erpDb.students.toArray(),
      erpDb.exams.toArray(),
      erpDb.erpSettings.get('primary'),
      erpDb.gradingRules.toArray(),
    ]);

    const alreadyHasSheetStudent = existingStudents.some(s => s.studentId === '10120021');
    const alreadyHasAnnualMarks = existingExams.some(e => e.examType === 'Annual') &&
      (await erpDb.marks.count()) > 0;

    if (alreadyHasSheetStudent && alreadyHasAnnualMarks) {
      try {
        localStorage.setItem(PREVIOUS_ANNUAL_SEED_FLAG, 'true');
      } catch {
        // ignore
      }
      return false;
    }

    const res = await fetch(PREVIOUS_ANNUAL_2026_CSV_URL);
    if (!res.ok) return false;
    const buffer = await res.arrayBuffer();

    await importResultSheetAuto({
      buffer,
      fileName: PREVIOUS_ANNUAL_2026_FILE_NAME,
      academicYear: existingSettings?.academicYear || '2026-2027',
      gradingRuleId:
        existingRules.find(r => r.isDefault)?.id ||
        existingRules[0]?.id ||
        'rule-bd-standard',
      defaultClassName: 'Class 4',
      preferredExamType: 'Annual',
      preferredExamName: `Annual Examination ${existingSettings?.academicYear || '2026-2027'}`,
      preferredExamNameBn: `বার্ষিক পরীক্ষা ${existingSettings?.academicYear || '2026-2027'}`,
      actor: {
        username: 'System Seed',
        role: 'admin',
      },
    });

    try {
      localStorage.setItem(PREVIOUS_ANNUAL_SEED_FLAG, 'true');
    } catch {
      // ignore
    }
    return true;
  } catch {
    return false;
  }
}
