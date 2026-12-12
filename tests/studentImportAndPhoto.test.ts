import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  autoMatchColumn,
  parseExcelBufferSheet,
  toAsciiDigits,
} from '../src/erp/services/documentImportService';
import {
  matchPhotoFileNameToStudents,
  normalizeImportedDate,
} from '../src/utils/studentPhotoUtils';
import { StudentRecord } from '../src/erp/types';

function makeStudent(overrides: Partial<StudentRecord>): StudentRecord {
  const now = new Date().toISOString();
  return {
    id: 'stu-default',
    studentId: '2026001',
    admissionNo: 'ADM-2026-001',
    nameBn: 'আরাফাত রহমান',
    nameEn: 'Arafat Rahman',
    fatherName: 'Mizanur Rahman',
    motherName: 'Fatema Begum',
    guardianName: 'Mizanur Rahman',
    guardianPhone: '01711000001',
    guardianRelation: 'Father',
    dob: '2014-05-12',
    gender: 'Male',
    presentAddress: '',
    permanentAddress: '',
    className: 'Class 6',
    sectionName: 'A',
    rollNumber: '1',
    academicYear: '2026-2027',
    admissionDate: '2026-01-01',
    status: 'Active',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function runTests() {
  // 1. Test Excel multi-sheet workbook parsing + Bangla headers + dates
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([
    ['Student ID', 'নাম', 'শ্রেণি', 'শাখা', 'রোল', 'Date of Birth', 'Photo File'],
    ['2026001', 'আরাফাত রহমান', 'Class 6', 'A', '১', '12/05/2014', 'arafat_01.jpg'],
    ['2026002', 'নুসরাত জাহান', 'Class 6', 'A', '2', '2014-08-20', '2026002.jpg'],
  ]);
  const ws2 = XLSX.utils.aoa_to_sheet([
    ['Student ID', 'Name (English)', 'Class', 'Section', 'Roll', 'Mobile'],
    ['2026003', 'Tahmid Hasan', 'Class 7', 'B', '5', '01711000003'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws1, 'Class 6');
  XLSX.utils.book_append_sheet(wb, ws2, 'Class 7');

  const rawBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const sheet1Parsed = await parseExcelBufferSheet(rawBuf, 'students.xlsx', 1024, 'Class 6');
  assert.deepEqual(sheet1Parsed.sheetNames, ['Class 6', 'Class 7']);
  assert.equal(sheet1Parsed.rows.length, 2);
  assert.equal(toAsciiDigits(sheet1Parsed.rows[0]['রোল']), '1');
  assert.equal(autoMatchColumn(sheet1Parsed.headers, ['name bn', 'নাম']), 'নাম');
  assert.equal(autoMatchColumn(sheet1Parsed.headers, ['photo', 'ছবি']), 'Photo File');

  const allSheetsParsed = await parseExcelBufferSheet(rawBuf, 'students.xlsx', 1024, '__ALL_SHEETS__');
  assert.equal(allSheetsParsed.rows.length, 3);
  assert.equal(allSheetsParsed.rows[2]['Sheet Class'], 'Class 7');
  console.log('✓ Test 1 passed: Multi-sheet Excel parsing & Bangla/English autoMatchColumn verified');

  // 2. Test date normalization (DD/MM/YYYY, YYYY-MM-DD, Bangla digits)
  assert.equal(normalizeImportedDate('12/05/2014'), '2014-05-12');
  assert.equal(normalizeImportedDate('2014-08-20'), '2014-08-20');
  assert.equal(normalizeImportedDate('১২-০৫-২০১৪'), '2014-05-12');
  console.log('✓ Test 2 passed: Excel & Bangla date normalization verified');

  // 3. Test smart bulk photo matching across Student ID, Adm No, Excel Photo Ref, Roll, and Name
  const students: StudentRecord[] = [
    makeStudent({
      id: 's1',
      studentId: '2026001',
      admissionNo: 'ADM-2026-001',
      nameEn: 'Arafat Rahman',
      className: 'Class 6',
      sectionName: 'A',
      rollNumber: '1',
      photoFileName: 'arafat_01.jpg',
    }),
    makeStudent({
      id: 's2',
      studentId: '2026002',
      admissionNo: 'ADM-2026-002',
      nameEn: 'Nusrat Jahan',
      nameBn: 'নুসরাত জাহান',
      className: 'Class 6',
      sectionName: 'A',
      rollNumber: '2',
    }),
    makeStudent({
      id: 's3',
      studentId: '2026003',
      admissionNo: 'ADM-2026-003',
      nameEn: 'Tahmid Hasan',
      className: 'Class 7',
      sectionName: 'B',
      rollNumber: '2',
    }),
  ];

  // Match by Excel photoFileName
  const mRef = matchPhotoFileNameToStudents('arafat_01.jpg', students);
  assert.equal(mRef.studentId, 's1');
  assert.equal(mRef.confidence, 'exact');

  // Match by Student ID
  const mId = matchPhotoFileNameToStudents('2026002.PNG', students);
  assert.equal(mId.studentId, 's2');
  assert.equal(mId.confidence, 'exact');

  // Match by Admission No
  const mAdm = matchPhotoFileNameToStudents('ADM-2026-003.jpg', students);
  assert.equal(mAdm.studentId, 's3');
  assert.equal(mAdm.confidence, 'exact');

  // Match by Class + Section + Roll encoded in filename
  const mClsRoll = matchPhotoFileNameToStudents('Class6_A_01.jpg', students);
  assert.equal(mClsRoll.studentId, 's1');
  assert.equal(mClsRoll.confidence, 'roll');

  // Match by Roll number inside scoped Class + Section (disambiguates Roll 2 in Class 6-A vs 7-B)
  const mScopedRoll = matchPhotoFileNameToStudents('02.jpg', students, 'Class 6', 'A');
  assert.equal(mScopedRoll.studentId, 's2');
  assert.equal(mScopedRoll.confidence, 'roll');

  // Ambiguous roll without class filter should NOT guess wrongly
  const mAmbigRoll = matchPhotoFileNameToStudents('02.jpg', students, 'All', 'All');
  assert.equal(mAmbigRoll.studentId, '');
  assert.equal(mAmbigRoll.confidence, 'none');

  // Match by Student Name
  const mName = matchPhotoFileNameToStudents('Nusrat_Jahan.webp', students);
  assert.equal(mName.studentId, 's2');
  assert.equal(mName.confidence, 'name');

  // Unmatched file stays unmatched safely
  const mUnknown = matchPhotoFileNameToStudents('random_img_99.jpg', students);
  assert.equal(mUnknown.studentId, '');
  assert.equal(mUnknown.confidence, 'none');

  console.log('✓ Test 3 passed: Bulk photo matching across ID, Adm No, Excel Photo Ref, Class/Roll & Name verified');
}

runTests().catch(err => {
  console.error('Student Excel & Photo test failed:', err);
  process.exit(1);
});
