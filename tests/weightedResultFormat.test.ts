import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import {
  computeExamResults,
  computeWeightedSubjectDetail,
  isWeightedTermExam,
} from '../src/erp/services/resultCalculator';
import {
  extractAutoImportSheetData,
  getPlayToTenTargetClasses,
  PLAY_TO_TEN_CLASS_NAMES,
} from '../src/erp/services/examExcelAutoImportService';
import {
  buildWeightedTabulationWorkbook,
  parseWeightedResultSheetBuffer,
} from '../src/erp/services/weightedResultSheetService';
import {
  ExamRecord,
  GradingRuleConfig,
  StudentMarkEntry,
  StudentRecord,
} from '../src/erp/types';

const TEST_RULE: GradingRuleConfig = {
  id: 'rule-bd-standard',
  name: 'Bangladesh National Board Standard (GPA 5.0)',
  isDefault: true,
  isApproved: true,
  sourceType: 'builtin',
  passRule: 'all_subjects',
  optionalSubjectBonusThreshold: 2.0,
  roundingMode: 'round',
  absentPolicy: 'zero_fail',
  scale: [
    { minPercent: 80, maxPercent: 100, letter: 'A+', gpa: 5.0, remarks: 'Outstanding' },
    { minPercent: 70, maxPercent: 79.99, letter: 'A', gpa: 4.0, remarks: 'Excellent' },
    { minPercent: 60, maxPercent: 69.99, letter: 'A-', gpa: 3.5, remarks: 'Very Good' },
    { minPercent: 50, maxPercent: 59.99, letter: 'B', gpa: 3.0, remarks: 'Good' },
    { minPercent: 40, maxPercent: 49.99, letter: 'C', gpa: 2.0, remarks: 'Satisfactory' },
    { minPercent: 33, maxPercent: 39.99, letter: 'D', gpa: 1.0, remarks: 'Pass' },
    { minPercent: 0, maxPercent: 32.99, letter: 'F', gpa: 0.0, remarks: 'Fail' },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function makeExam(examType: ExamRecord['examType']): ExamRecord {
  return {
    id: `exm-${examType}`,
    name: `${examType} Exam 2026`,
    nameBn: examType,
    examType,
    academicYear: '2026',
    className: 'Class 4',
    sectionName: 'DAFFODIL',
    startDate: '2026-11-01',
    publishDate: '2026-12-01',
    gradingRuleId: TEST_RULE.id,
    isPublished: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    subjects: [
      { id: 'sub-bangla', subjectName: 'Bangla', fullMarks: 100, passMarks: 33, subjectCategory: 'main' },
      { id: 'sub-english', subjectName: 'English', fullMarks: 100, passMarks: 33, subjectCategory: 'main' },
      { id: 'sub-math', subjectName: 'Math', fullMarks: 100, passMarks: 33, subjectCategory: 'main' },
      { id: 'sub-esgk', subjectName: 'ES & GK', fullMarks: 100, passMarks: 33, subjectCategory: 'evaluation' },
      { id: 'sub-rel', subjectName: 'Religion', fullMarks: 100, passMarks: 33, subjectCategory: 'evaluation' },
      { id: 'sub-arts', subjectName: 'Arts & Crafts', fullMarks: 100, passMarks: 33, subjectCategory: 'evaluation' },
    ],
  };
}

async function runTests() {
  // 1. Strict ExamType Scope Check
  assert.equal(isWeightedTermExam(makeExam('Half-Yearly')), true);
  assert.equal(isWeightedTermExam(makeExam('Annual')), true);
  assert.equal(isWeightedTermExam(makeExam('First Term')), false);
  assert.equal(isWeightedTermExam(makeExam('Second Term')), false);
  assert.equal(isWeightedTermExam(makeExam('Class Test')), false);
  assert.equal(isWeightedTermExam(makeExam('Model Test')), false);
  assert.equal(isWeightedTermExam(makeExam('Pre-Test')), false);

  // 2. Component math verification
  const comp = computeWeightedSubjectDetail({
    termFinalRaw: 88,
    monthlyTestRaw: 28,
    classTestRaw: 18,
    attendanceMark: 0,
    total: 0,
  });
  assert.equal(comp.termFinal65, 57.2);
  assert.equal(comp.monthlyTest20, 18.67);
  assert.equal(comp.classTest10, 9);
  assert.equal(comp.total, 84.87);

  // 3. Parse user's real CSV file and verify every benchmark row
  const csvPath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/2026_Annual_Exam_Result_sheet__1__3eb8b48f.csv'
  );
  const rawBuffer = fs.readFileSync(csvPath);
  const arrayBuffer = rawBuffer.buffer.slice(
    rawBuffer.byteOffset,
    rawBuffer.byteOffset + rawBuffer.byteLength
  );

  const parsed = parseWeightedResultSheetBuffer(arrayBuffer, '2026_Annual_Exam_Result_sheet__1__3eb8b48f.csv');
  assert.equal(parsed.isWeightedFormat, true);
  assert.deepEqual(parsed.mainSubjects, ['Bangla', 'English', 'Math']);
  assert.deepEqual(parsed.evaluationSubjects, ['ES & GK', 'Religion', 'Arts & Crafts']);
  assert.equal(parsed.rows.length, 30);

  const annualExam = makeExam('Annual');
  const students: StudentRecord[] = parsed.rows.map((r, idx) => ({
    id: `stu-${r.studentId}`,
    studentId: r.studentId,
    admissionNo: r.studentId,
    nameEn: r.name,
    nameBn: r.name,
    className: 'Class 4',
    sectionName: r.section || 'DAFFODIL',
    rollNumber: r.slNo || String(idx + 1),
    academicYear: '2026',
    gender: 'Other',
    dob: '2015-01-01',
    fatherName: r.fatherName || '',
    motherName: r.motherName || '',
    guardianName: r.fatherName || '',
    guardianPhone: '',
    guardianRelation: 'Father',
    presentAddress: '',
    permanentAddress: '',
    admissionDate: '2026-01-01',
    status: 'Active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }));

  const marks: StudentMarkEntry[] = parsed.rows.map((r, idx) => {
    const stu = students[idx];
    const b = r.mainMarks['Bangla'];
    const e = r.mainMarks['English'];
    const m = r.mainMarks['Math'];
    return {
      id: `${annualExam.id}__${stu.id}`,
      examId: annualExam.id,
      studentId: stu.id,
      className: stu.className,
      sectionName: stu.sectionName,
      subjectMarks: {
        'sub-bangla': {
          termFinalRaw: b?.termFinalRaw,
          monthlyTestRaw: b?.monthlyTestRaw,
          classTestRaw: b?.classTestRaw,
          attendanceMark: b?.attendanceMark,
          total: 0,
        },
        'sub-english': {
          termFinalRaw: e?.termFinalRaw,
          monthlyTestRaw: e?.monthlyTestRaw,
          classTestRaw: e?.classTestRaw,
          attendanceMark: e?.attendanceMark,
          total: 0,
        },
        'sub-math': {
          termFinalRaw: m?.termFinalRaw,
          monthlyTestRaw: m?.monthlyTestRaw,
          classTestRaw: m?.classTestRaw,
          attendanceMark: m?.attendanceMark,
          total: 0,
        },
      },
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'tester',
    };
  });

  const computed = computeExamResults(annualExam, students, marks, TEST_RULE);
  assert.equal(computed.length, 30);

  // Row 1: MST. HUMAYRA (ID 10120021)
  const r1 = computed.find(r => r.student.studentId === '10120021')!;
  assert.equal(r1.mainSubjects[0].obtained, 17.33);
  assert.equal(r1.mainSubjects[1].obtained, 20);
  assert.equal(r1.mainSubjects[2].obtained, 84.87);
  assert.equal(r1.mainSubjects[2].gpa, 5);
  assert.equal(r1.mainSubjects[2].letter, 'A+');
  assert.equal(r1.totalObtained, 122.2);
  assert.equal(r1.passed, false);

  // Row 6: SHARON SAPTOSHI SARKER (ID 10210061) -> Math 80.43 -> 5 A+
  const r6 = computed.find(r => r.student.studentId === '10210061')!;
  assert.equal(r6.mainSubjects[2].obtained, 80.43);
  assert.equal(r6.mainSubjects[2].letter, 'A+');
  assert.equal(r6.totalObtained, 118.1);

  // Row 9: NASFIA NIRA (ID 10220007) -> Math 79.97 -> 4 A (NOT rounded up to 80!)
  const r9 = computed.find(r => r.student.studentId === '10220007')!;
  assert.equal(r9.mainSubjects[2].obtained, 79.97);
  assert.equal(r9.mainSubjects[2].gpa, 4);
  assert.equal(r9.mainSubjects[2].letter, 'A');
  assert.equal(r9.totalObtained, 117.3);

  // Row 22: RAFANA AYAN KHAN (ID 402007) -> Math 24.00 -> 0 F, Total 63.33
  const r22 = computed.find(r => r.student.studentId === '402007')!;
  assert.equal(r22.mainSubjects[2].obtained, 24);
  assert.equal(r22.mainSubjects[2].letter, 'F');
  assert.equal(r22.totalObtained, 63.33);

  // Row 26: MD. MUAZ (ID 402012) -> Math 60.55 -> 3.5 A-, Total 87.55
  const r26 = computed.find(r => r.student.studentId === '402012')!;
  assert.equal(r26.mainSubjects[2].obtained, 60.55);
  assert.equal(r26.mainSubjects[2].gpa, 3.5);
  assert.equal(r26.mainSubjects[2].letter, 'A-');
  assert.equal(r26.totalObtained, 87.55);

  // 4. Full Pass + Evaluation Subjects + Merit Ranking test (Half-Yearly exam)
  const halfYearly = makeExam('Half-Yearly');
  const sPass1: StudentRecord = { ...students[0], id: 'p1', studentId: 'P001', rollNumber: '1' };
  const sPass2: StudentRecord = { ...students[1], id: 'p2', studentId: 'P002', rollNumber: '2' };
  const sFail: StudentRecord = { ...students[2], id: 'f1', studentId: 'F001', rollNumber: '3' };
  const hyMarks: StudentMarkEntry[] = [
    {
      id: `${halfYearly.id}__p1`,
      examId: halfYearly.id,
      studentId: 'p1',
      className: 'Class 4',
      sectionName: 'DAFFODIL',
      workingDays: 60,
      presentDays: 60,
      comments: 'Excellent',
      subjectMarks: {
        'sub-bangla': { termFinalRaw: 90, monthlyTestRaw: 27, classTestRaw: 18, attendanceMark: 5, total: 0 }, // 58.5 + 18 + 9 + 5 = 90.5 (5.0 A+)
        'sub-english': { termFinalRaw: 80, monthlyTestRaw: 24, classTestRaw: 16, attendanceMark: 5, total: 0 }, // 52 + 16 + 8 + 5 = 81 (5.0 A+)
        'sub-math': { termFinalRaw: 70, monthlyTestRaw: 21, classTestRaw: 14, attendanceMark: 5, total: 0 }, // 45.5 + 14 + 7 + 5 = 71.5 (4.0 A)
        'sub-esgk': { total: 85 },
        'sub-rel': { total: 78 },
        'sub-arts': { total: 92 },
      },
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'tester',
    },
    {
      id: `${halfYearly.id}__p2`,
      examId: halfYearly.id,
      studentId: 'p2',
      className: 'Class 4',
      sectionName: 'DAFFODIL',
      subjectMarks: {
        'sub-bangla': { termFinalRaw: 95, monthlyTestRaw: 30, classTestRaw: 20, attendanceMark: 5, total: 0 }, // 96.75 (5.0 A+)
        'sub-english': { termFinalRaw: 90, monthlyTestRaw: 30, classTestRaw: 20, attendanceMark: 5, total: 0 }, // 93.5 (5.0 A+)
        'sub-math': { termFinalRaw: 90, monthlyTestRaw: 30, classTestRaw: 20, attendanceMark: 5, total: 0 }, // 93.5 (5.0 A+)
        'sub-esgk': { total: 25 }, // Evaluation fail does NOT alter core GPA total!
      },
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'tester',
    },
    {
      id: `${halfYearly.id}__f1`,
      examId: halfYearly.id,
      studentId: 'f1',
      className: 'Class 4',
      sectionName: 'DAFFODIL',
      subjectMarks: {
        'sub-bangla': { termFinalRaw: 90, monthlyTestRaw: 27, classTestRaw: 18, attendanceMark: 5, total: 0 },
        'sub-english': { termFinalRaw: 10, monthlyTestRaw: 5, classTestRaw: 4, attendanceMark: 0, total: 0 }, // Fail
        'sub-math': { termFinalRaw: 90, monthlyTestRaw: 27, classTestRaw: 18, attendanceMark: 5, total: 0 },
      },
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'tester',
    },
  ];

  const hyResults = computeExamResults(halfYearly, [sPass1, sPass2, sFail], hyMarks, TEST_RULE);
  const resP1 = hyResults.find(r => r.student.id === 'p1')!;
  const resP2 = hyResults.find(r => r.student.id === 'p2')!;
  const resF1 = hyResults.find(r => r.student.id === 'f1')!;

  assert.equal(resP1.totalObtained, 243);
  assert.equal(resP1.gpa, 4.67);
  assert.equal(resP1.letterGrade, 'A');
  assert.equal(resP1.meritPosition, 2);
  assert.equal(resP1.evaluationSubjects[0].evalStatus, 'Pass');

  assert.equal(resP2.gpa, 5);
  assert.equal(resP2.letterGrade, 'A+');
  assert.equal(resP2.meritPosition, 1);
  assert.equal(resP2.evaluationSubjects[0].evalStatus, 'Fail');

  assert.equal(resF1.passed, false);
  assert.equal(resF1.meritPosition, null);

  // 5. Non-weighted exam ('Class Test') uses direct total marks & roundingMode
  const ctExam = makeExam('Class Test');
  const ctMarks: StudentMarkEntry[] = [
    {
      id: `${ctExam.id}__p1`,
      examId: ctExam.id,
      studentId: 'p1',
      className: 'Class 4',
      sectionName: 'DAFFODIL',
      subjectMarks: {
        'sub-bangla': { total: 85 },
        'sub-english': { total: 78 },
        'sub-math': { total: 92 },
        'sub-esgk': { total: 80 },
        'sub-rel': { total: 80 },
        'sub-arts': { total: 80 },
      },
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'tester',
    },
  ];
  const ctResults = computeExamResults(ctExam, [sPass1], ctMarks, TEST_RULE);
  assert.equal(ctResults[0].isWeightedFormat, false);
  assert.equal(ctResults[0].totalObtained, 495); // All 6 subjects counted directly

  // 6. ExcelJS round-trip workbook generation & re-import check
  const xlsxBuffer = await buildWeightedTabulationWorkbook({
    exam: halfYearly,
    results: hyResults,
  });
  const reparsed = parseWeightedResultSheetBuffer(xlsxBuffer, 'Tabulation_RoundTrip.xlsx');
  assert.equal(reparsed.isWeightedFormat, true);
  assert.equal(reparsed.rows.length, 3);
  assert.equal(reparsed.rows[0].studentId, 'P001');
  assert.equal(reparsed.rows[0].mainMarks['Bangla']?.termFinalRaw, 90);
  assert.equal(reparsed.rows[0].evalMarks['ES & GK'], 85);

  // 7. Play-to-Ten All-Class Exam helper check
  const playToTen = getPlayToTenTargetClasses([]);
  assert.deepEqual(
    playToTen.map(c => c.name),
    [...PLAY_TO_TEN_CLASS_NAMES]
  );
  assert.equal(playToTen.length, 13);

  // 8. Auto-import extraction on the previous 2026 Annual CSV sheet
  const autoCsv = extractAutoImportSheetData(
    arrayBuffer,
    '2026 Annual Exam Result sheet (1).csv',
    'Class 4'
  );
  assert.equal(autoCsv.isWeightedFormat, true);
  assert.equal(autoCsv.inferredExamType, 'Annual');
  assert.equal(autoCsv.totalRows, 30);
  assert.equal(autoCsv.groupsByClass[0].className, 'Class 4');
  assert.equal(autoCsv.groupsByClass[0].rows[0].fatherName, 'MD. ABDUL HALIM');
  assert.equal(autoCsv.groupsByClass[0].rows[0].motherName, 'MST. MAHFUZA AKTER');
  assert.equal(autoCsv.groupsByClass[0].rows[0].sectionName, 'DAFFODIL');

  // 9. Auto-import extraction on flat multi-class Excel workbook with student details + marks
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet([
    {
      'Roll': '1',
      'Student ID': '90101',
      'Name': 'Ayman Rahman',
      'Class': 'Class 9',
      'Section': 'Science',
      "Father's Name": 'Kamal Rahman',
      "Mother's Name": 'Salma Begum',
      'Phone': '01711000001',
      'Bangla': 86,
      'English': 78,
      'Higher Math': 92,
      'Total': 256,
      'GPA': 5.0,
    },
    {
      'Roll': '2',
      'Student ID': '10101',
      'Name': 'Nadia Islam',
      'Class': 'Class 1',
      'Section': 'Rose',
      "Father's Name": 'Tariq Islam',
      "Mother's Name": 'Rina Akter',
      'Phone': '01711000002',
      'Bangla': 88,
      'English': 91,
      'Total': 179,
      'GPA': 5.0,
    },
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Result');
  const flatBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const flatExtracted = extractAutoImportSheetData(flatBuf, 'Class_Test_Marks.xlsx', 'Class 1');
  assert.equal(flatExtracted.isWeightedFormat, false);
  assert.equal(flatExtracted.totalRows, 2);
  assert.deepEqual(flatExtracted.flatSubjects, ['Bangla', 'English', 'Higher Math']);
  assert.equal(flatExtracted.groupsByClass.length, 2);
  assert.equal(flatExtracted.groupsByClass[0].className, 'Class 9');
  assert.equal(flatExtracted.groupsByClass[0].rows[0].fatherName, 'Kamal Rahman');
  assert.equal(flatExtracted.groupsByClass[0].rows[0].flatSubjectMarks?.['Higher Math']?.total, 92);

  console.log('ALL WEIGHTED RESULT FORMAT, PLAY-TO-TEN, AND EXCEL AUTO-IMPORT TESTS PASSED.');
}

void runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
