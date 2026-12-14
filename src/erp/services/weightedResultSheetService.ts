import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { ExamRecord, ExamSubjectConfig, SchoolProfile } from '../types';
import { ComputedStudentResult, inferSubjectCategory } from './resultCalculator';

export interface ParsedWeightedMainSubjectBlock {
  subjectName: string;
  tfRawCol: number;
  tf65Col: number;
  mtRawCol: number;
  ctRawCol: number;
  attCol: number;
}

export interface ParsedWeightedEvalSubjectBlock {
  subjectName: string;
  marksCol: number;
}

export interface ParsedWeightedStudentRow {
  slNo: string;
  studentId: string;
  name: string;
  nameBn?: string;
  className?: string;
  section: string;
  guardianPhone?: string;
  gender?: string;
  presentAddress?: string;
  workingDays?: number;
  presentDays?: number;
  comments?: string;
  fatherName?: string;
  motherName?: string;
  mainMarks: Record<
    string,
    {
      termFinalRaw?: number;
      monthlyTestRaw?: number;
      classTestRaw?: number;
      attendanceMark?: number;
    }
  >;
  evalMarks: Record<string, number | undefined>;
}

export interface ParsedWeightedSheetResult {
  isWeightedFormat: boolean;
  sheetName: string;
  mainSubjects: string[];
  evaluationSubjects: string[];
  rows: ParsedWeightedStudentRow[];
}

function normCell(v: unknown): string {
  return String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function cleanSubjectTitle(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  const low = cleaned.toLowerCase();
  if (low === 'engliish' || low === 'english') return 'English';
  if (low === 'bangla') return 'Bangla';
  if (low === 'math' || low === 'mathematics') return 'Math';
  if (/^es\s*(&|and)\s*gk$/i.test(cleaned)) return 'ES & GK';
  if (low === 'religion') return 'Religion';
  if (/^arts?\s*(&|and)\s*crafts?$/i.test(cleaned)) return 'Arts & Crafts';
  return cleaned
    .split(' ')
    .map(w => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}

function toOptionalNum(v: unknown): number | undefined {
  if (v === null || v === undefined) return undefined;
  const s = String(v).trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function colLetter(index1Based: number): string {
  let n = index1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * Parses a 2-row grouped CSV or Excel result sheet matching the school's
 * Half-Yearly / Annual tabulation template.
 */
export function parseWeightedResultSheetBuffer(
  buffer: ArrayBuffer,
  _fileName: string
): ParsedWeightedSheetResult {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetName = workbook.SheetNames[0] || 'Sheet1';
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });

  // Locate the subheader row within the first 8 rows
  let subHeaderIdx = -1;
  for (let r = 0; r < Math.min(matrix.length, 8); r++) {
    const cells = (matrix[r] || []).map(normCell);
    const hasIdentity = cells.some(c => c === 'id' || c === 'student id' || c === 'sid') && cells.some(c => c === 'name' || c === 'student name');
    const hasWeightedCols = cells.some(c => c.includes('tf 65') || c === 'monthly test' || c === 'class test');
    if (hasIdentity && hasWeightedCols) {
      subHeaderIdx = r;
      break;
    }
  }

  if (subHeaderIdx === -1) {
    return {
      isWeightedFormat: false,
      sheetName,
      mainSubjects: [],
      evaluationSubjects: [],
      rows: [],
    };
  }

  const subRow = matrix[subHeaderIdx] || [];
  const groupRow = subHeaderIdx > 0 ? matrix[subHeaderIdx - 1] || [] : [];

  const findExactCol = (candidates: string[]): number =>
    subRow.findIndex(c => candidates.includes(normCell(c)));

  const slCol = findExactCol(['sl. no', 'sl no', 'sl', 'roll', 'roll no']);
  const idCol = findExactCol(['id', 'student id', 'sid', 'student_id', 'admission no']);
  const nameCol = findExactCol(['name', 'student name', 'name (en)']);
  const nameBnCol = findExactCol(['name bn', 'name (bn)', 'bangla name', 'নাম']);
  const classCol = findExactCol(['class', 'class name', 'শ্রেণি']);
  const sectionCol = findExactCol(['section', 'sec', 'সেকশন']);
  const phoneCol = findExactCol(['phone', 'mobile', 'guardian phone', 'contact', 'মোবাইল']);
  const genderCol = findExactCol(['gender', 'লিঙ্গ']);
  const addressCol = findExactCol(['address', 'present address', 'ঠিকানা']);
  const workingDayCol = findExactCol(['working day', 'working days']);
  const presentDayCol = findExactCol(['present day', 'present days']);
  const commentsCol = findExactCol(['comments', 'comment', 'remarks']);
  const fatherCol = findExactCol(['fathers name', "father's name", 'father name', 'পিতার নাম']);
  const motherCol = findExactCol(['mothers name', "mother's name", 'mother name', 'মাতার নাম']);

  const mainBlocks: ParsedWeightedMainSubjectBlock[] = [];
  const evalBlocks: ParsedWeightedEvalSubjectBlock[] = [];
  const consumedCols = new Set<number>();

  // 1. Detect Main Subject 10-column blocks (`<Raw>`, `TF 65%`, `Monthly Test`, `MT Out of 20`, `Class Test`, `CT Out of 10`, `Attendance`, `Total`, `Grade Point`, `Grade`)
  for (let c = 0; c < subRow.length - 1; c++) {
    const nextNorm = normCell(subRow[c + 1]);
    if (nextNorm.includes('tf 65') || nextNorm === 'tf65%') {
      let mtRawCol = -1;
      let ctRawCol = -1;
      let attCol = -1;
      let endCol = Math.min(subRow.length - 1, c + 9);

      for (let k = c + 2; k <= Math.min(subRow.length - 1, c + 10); k++) {
        const kn = normCell(subRow[k]);
        if (kn.includes('monthly test') && !kn.includes('out of')) mtRawCol = k;
        else if (kn.includes('class test') && !kn.includes('out of')) ctRawCol = k;
        else if (kn === 'attendance' || kn.startsWith('att')) attCol = k;
        else if (kn === 'grade' && !kn.includes('point') && !kn.includes('letter')) {
          endCol = k;
          break;
        }
      }

      const rawGroup = String(groupRow[c] ?? '').trim();
      const rawSub = String(subRow[c] ?? '').trim();
      const subjectName = cleanSubjectTitle(rawGroup || rawSub || `Subject ${mainBlocks.length + 1}`);

      mainBlocks.push({
        subjectName,
        tfRawCol: c,
        tf65Col: c + 1,
        mtRawCol,
        ctRawCol,
        attCol,
      });

      for (let k = c; k <= endCol; k++) consumedCols.add(k);
      c = endCol;
    }
  }

  // 2. Detect Evaluation Subject blocks (`<Name> MARKS` or `MARKS` paired with `Grade Point`, `Grade`, `STATUS/SATUS`)
  for (let c = 0; c < subRow.length; c++) {
    if (consumedCols.has(c)) continue;
    const cn = normCell(subRow[c]);
    if (
      (cn === 'marks' || cn.endsWith(' marks')) &&
      !cn.includes('total mark')
    ) {
      const next1 = normCell(subRow[c + 1]);
      if (next1.includes('grade point') || next1 === 'gp' || normCell(subRow[c + 2]) === 'grade') {
        const rawGroup = String(groupRow[c] ?? '').trim();
        const rawSubStripped = String(subRow[c] ?? '').replace(/marks/i, '').trim();
        const subjectName = cleanSubjectTitle(rawGroup || rawSubStripped || `Evaluation ${evalBlocks.length + 1}`);
        evalBlocks.push({
          subjectName,
          marksCol: c,
        });
        for (let k = c; k <= Math.min(subRow.length - 1, c + 3); k++) consumedCols.add(k);
      }
    }
  }

  const parsedRows: ParsedWeightedStudentRow[] = [];
  for (let r = subHeaderIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const studentId = idCol >= 0 ? String(row[idCol] ?? '').trim() : '';
    const name = nameCol >= 0 ? String(row[nameCol] ?? '').trim() : '';
    const slNo = slCol >= 0 ? String(row[slCol] ?? '').trim() : '';

    if (!studentId && !name) continue;
    if (normCell(name) === 'total' || normCell(slNo) === 'total') continue;

    const mainMarks: ParsedWeightedStudentRow['mainMarks'] = {};
    for (const mb of mainBlocks) {
      mainMarks[mb.subjectName] = {
        termFinalRaw: toOptionalNum(row[mb.tfRawCol]),
        monthlyTestRaw: mb.mtRawCol >= 0 ? toOptionalNum(row[mb.mtRawCol]) : undefined,
        classTestRaw: mb.ctRawCol >= 0 ? toOptionalNum(row[mb.ctRawCol]) : undefined,
        attendanceMark: mb.attCol >= 0 ? toOptionalNum(row[mb.attCol]) : undefined,
      };
    }

    const evalMarks: ParsedWeightedStudentRow['evalMarks'] = {};
    for (const eb of evalBlocks) {
      evalMarks[eb.subjectName] = toOptionalNum(row[eb.marksCol]);
    }

    parsedRows.push({
      slNo,
      studentId,
      name,
      nameBn: nameBnCol >= 0 ? String(row[nameBnCol] ?? '').trim() || undefined : undefined,
      className: classCol >= 0 ? String(row[classCol] ?? '').trim() || undefined : undefined,
      section: sectionCol >= 0 ? String(row[sectionCol] ?? '').trim() : '',
      guardianPhone: phoneCol >= 0 ? String(row[phoneCol] ?? '').trim() || undefined : undefined,
      gender: genderCol >= 0 ? String(row[genderCol] ?? '').trim() || undefined : undefined,
      presentAddress: addressCol >= 0 ? String(row[addressCol] ?? '').trim() || undefined : undefined,
      workingDays: workingDayCol >= 0 ? toOptionalNum(row[workingDayCol]) : undefined,
      presentDays: presentDayCol >= 0 ? toOptionalNum(row[presentDayCol]) : undefined,
      comments: commentsCol >= 0 ? String(row[commentsCol] ?? '').trim() : undefined,
      fatherName: fatherCol >= 0 ? String(row[fatherCol] ?? '').trim() : undefined,
      motherName: motherCol >= 0 ? String(row[motherCol] ?? '').trim() : undefined,
      mainMarks,
      evalMarks,
    });
  }

  return {
    isWeightedFormat: mainBlocks.length > 0,
    sheetName,
    mainSubjects: mainBlocks.map(b => b.subjectName),
    evaluationSubjects: evalBlocks.map(b => b.subjectName),
    rows: parsedRows,
  };
}

export async function parseWeightedResultSheetFile(file: File): Promise<ParsedWeightedSheetResult> {
  const buf = await file.arrayBuffer();
  return parseWeightedResultSheetBuffer(buf, file.name);
}

/**
 * Generates an Excel workbook buffer matching the 2-row grouped sheet layout
 * with real Excel formulas for TF 65%, MT/20, CT/10, Total, GP, Grade, TOTAL MARK, GPA, Letter Grade & Position.
 */
export async function buildWeightedTabulationWorkbook(params: {
  exam: ExamRecord;
  results: ComputedStudentResult[];
  schoolProfile?: SchoolProfile;
  blankTemplateOnly?: boolean;
}): Promise<ArrayBuffer> {
  const { exam, results, blankTemplateOnly = false } = params;
  const mainConfigs: ExamSubjectConfig[] = exam.subjects.filter(s => inferSubjectCategory(s) === 'main');
  const evalConfigs: ExamSubjectConfig[] = exam.subjects.filter(s => inferSubjectCategory(s) === 'evaluation');

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'IDSC Smart School Management';
  const sheet = workbook.addWorksheet(`${exam.examType} Result`.slice(0, 31));

  // Build Row 1 (Group Banner) & Row 2 (Column Headers)
  const row1Values: string[] = ['', '', '', ''];
  const row2Values: string[] = ['Sl. No', 'ID', 'Name', 'SECTION'];
  const merges: Array<{ startCol: number; endCol: number; title: string; color: string }> = [];

  interface MainColRefs {
    subject: ExamSubjectConfig;
    tfRawCol: number;
    tf65Col: number;
    mtRawCol: number;
    mt20Col: number;
    ctRawCol: number;
    ct10Col: number;
    attCol: number;
    totalCol: number;
    gpCol: number;
    gradeCol: number;
  }

  const mainColRefs: MainColRefs[] = [];
  mainConfigs.forEach(sub => {
    const startCol = row2Values.length + 1; // 1-based
    row1Values.push(sub.subjectName.toUpperCase(), '', '', '', '', '', '', '', '', '');
    row2Values.push(
      sub.subjectName,
      'TF 65%',
      'Monthly Test',
      'MT Out of 20',
      'Class Test',
      'CT Out of 10',
      'Attendance',
      'Total',
      'Grade Point',
      'Grade'
    );
    merges.push({ startCol, endCol: startCol + 9, title: sub.subjectName.toUpperCase(), color: 'FF145343' });
    mainColRefs.push({
      subject: sub,
      tfRawCol: startCol,
      tf65Col: startCol + 1,
      mtRawCol: startCol + 2,
      mt20Col: startCol + 3,
      ctRawCol: startCol + 4,
      ct10Col: startCol + 5,
      attCol: startCol + 6,
      totalCol: startCol + 7,
      gpCol: startCol + 8,
      gradeCol: startCol + 9,
    });
  });

  const totalMarkCol = row2Values.length + 1;
  const gpaCol = totalMarkCol + 1;
  const letterGradeCol = totalMarkCol + 2;
  const positionCol = totalMarkCol + 3;
  const workingDayCol = totalMarkCol + 4;
  const presentDayCol = totalMarkCol + 5;

  row1Values.push('', '', '', '', '', '');
  row2Values.push('TOTAL MARK', 'GPA', 'Letter Grade', 'Position', 'WORKING DAY', 'PRESENT DAY');

  interface EvalColRefs {
    subject: ExamSubjectConfig;
    marksCol: number;
    gpCol: number;
    gradeCol: number;
    statusCol: number;
  }

  const evalColRefs: EvalColRefs[] = [];
  evalConfigs.forEach(sub => {
    const startCol = row2Values.length + 1;
    row1Values.push(sub.subjectName, '', '', '');
    row2Values.push(`${sub.subjectName} MARKS`, 'Grade Point', 'Grade', `${sub.subjectName} STATUS`);
    merges.push({ startCol, endCol: startCol + 3, title: sub.subjectName, color: 'FF334155' });
    evalColRefs.push({
      subject: sub,
      marksCol: startCol,
      gpCol: startCol + 1,
      gradeCol: startCol + 2,
      statusCol: startCol + 3,
    });
  });

  row1Values.push('', '', '');
  row2Values.push('COMMENTS', 'FATHERS NAME', 'MOTHERS NAME');

  const r1 = sheet.addRow(row1Values);
  const r2 = sheet.addRow(row2Values);

  r1.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  r1.alignment = { horizontal: 'center', vertical: 'middle' };
  r1.height = 22;

  merges.forEach(m => {
    sheet.mergeCells(1, m.startCol, 1, m.endCol);
    for (let c = m.startCol; c <= m.endCol; c++) {
      const cell = r1.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: m.color } };
    }
  });

  r2.font = { bold: true, color: { argb: 'FF0F172A' }, size: 10 };
  r2.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  r2.height = 28;
  r2.eachCell(cell => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  const firstDataRow = 3;
  const lastDataRow = Math.max(firstDataRow, firstDataRow + results.length - 1);

  results.forEach((res, idx) => {
    const excelRowNum = firstDataRow + idx;
    const row = sheet.getRow(excelRowNum);

    row.getCell(1).value = res.student.rollNumber || idx + 1;
    row.getCell(2).value = res.student.studentId;
    row.getCell(3).value = res.student.nameEn;
    row.getCell(4).value = res.student.sectionName;

    mainColRefs.forEach(mc => {
      const subRes = res.mainSubjects.find(s => s.subjectId === mc.subject.id);
      const tfCell = `${colLetter(mc.tfRawCol)}${excelRowNum}`;
      const tf65Cell = `${colLetter(mc.tf65Col)}${excelRowNum}`;
      const mtCell = `${colLetter(mc.mtRawCol)}${excelRowNum}`;
      const mt20Cell = `${colLetter(mc.mt20Col)}${excelRowNum}`;
      const ctCell = `${colLetter(mc.ctRawCol)}${excelRowNum}`;
      const ct10Cell = `${colLetter(mc.ct10Col)}${excelRowNum}`;
      const attCell = `${colLetter(mc.attCol)}${excelRowNum}`;
      const totCell = `${colLetter(mc.totalCol)}${excelRowNum}`;

      if (!blankTemplateOnly && subRes && !subRes.isAbsent) {
        if (subRes.termFinalRaw !== undefined && subRes.termFinalRaw > 0) row.getCell(mc.tfRawCol).value = subRes.termFinalRaw;
        if (subRes.monthlyTestRaw !== undefined && subRes.monthlyTestRaw > 0) row.getCell(mc.mtRawCol).value = subRes.monthlyTestRaw;
        if (subRes.classTestRaw !== undefined && subRes.classTestRaw > 0) row.getCell(mc.ctRawCol).value = subRes.classTestRaw;
        if (subRes.attendanceMark !== undefined && subRes.attendanceMark > 0) row.getCell(mc.attCol).value = subRes.attendanceMark;
      }

      row.getCell(mc.tf65Col).value = {
        formula: `ROUND(${tfCell}*0.65,2)`,
        result: blankTemplateOnly ? 0 : (subRes?.termFinal65 ?? 0),
      };
      row.getCell(mc.mt20Col).value = {
        formula: `ROUND((${mtCell}/30)*20,2)`,
        result: blankTemplateOnly ? 0 : (subRes?.monthlyTest20 ?? 0),
      };
      row.getCell(mc.ct10Col).value = {
        formula: `ROUND((${ctCell}/20)*10,2)`,
        result: blankTemplateOnly ? 0 : (subRes?.classTest10 ?? 0),
      };
      row.getCell(mc.totalCol).value = {
        formula: `ROUND(${tf65Cell}+${mt20Cell}+${ct10Cell}+${attCell},2)`,
        result: blankTemplateOnly ? 0 : (subRes?.obtained ?? 0),
      };
      row.getCell(mc.gpCol).value = {
        formula: `IF(${totCell}>=80,5,IF(${totCell}>=70,4,IF(${totCell}>=60,3.5,IF(${totCell}>=50,3,IF(${totCell}>=40,2,IF(${totCell}>=33,1,0))))))`,
        result: blankTemplateOnly ? 0 : (subRes?.gpa ?? 0),
      };
      row.getCell(mc.gradeCol).value = {
        formula: `IF(${totCell}>=80,"A+",IF(${totCell}>=70,"A",IF(${totCell}>=60,"A-",IF(${totCell}>=50,"B",IF(${totCell}>=40,"C",IF(${totCell}>=33,"D","F"))))))`,
        result: blankTemplateOnly ? 'F' : (subRes?.letter ?? 'F'),
      };
      if (!blankTemplateOnly && subRes?.letter === 'F') {
        row.getCell(mc.gradeCol).font = { color: { argb: 'FFDC2626' }, bold: true };
      }
    });

    if (mainColRefs.length > 0) {
      const totalCells = mainColRefs.map(m => `${colLetter(m.totalCol)}${excelRowNum}`);
      const gpCells = mainColRefs.map(m => `${colLetter(m.gpCol)}${excelRowNum}`);
      const gradeCells = mainColRefs.map(m => `${colLetter(m.gradeCol)}${excelRowNum}="F"`);
      const gpaCellRef = `${colLetter(gpaCol)}${excelRowNum}`;

      row.getCell(totalMarkCol).value = {
        formula: `ROUND(${totalCells.join('+')},2)`,
        result: blankTemplateOnly ? 0 : res.totalObtained,
      };
      row.getCell(gpaCol).value = {
        formula: `IF(OR(${gradeCells.join(',')}),"Fail",ROUND(AVERAGE(${gpCells.join(',')}),2))`,
        result: blankTemplateOnly ? 'Fail' : (res.passed ? res.gpa : 'Fail'),
      };
      row.getCell(letterGradeCol).value = {
        formula: `IF(${gpaCellRef}="Fail","Fail",IF(${gpaCellRef}>=5,"A+",IF(${gpaCellRef}>=4,"A",IF(${gpaCellRef}>=3.5,"A-",IF(${gpaCellRef}>=3,"B",IF(${gpaCellRef}>=2,"C","D"))))))`,
        result: blankTemplateOnly ? 'Fail' : (res.passed ? res.letterGrade : 'Fail'),
      };

      const totalMarkRange = `$${colLetter(totalMarkCol)}$${firstDataRow}:$${colLetter(totalMarkCol)}$${lastDataRow}`;
      const gpaRange = `$${colLetter(gpaCol)}$${firstDataRow}:$${colLetter(gpaCol)}$${lastDataRow}`;
      const totalMarkSelf = `${colLetter(totalMarkCol)}${excelRowNum}`;
      row.getCell(positionCol).value = {
        formula: `IF(${gpaCellRef}="Fail"," (Fail)",COUNTIFS(${gpaRange},"<>Fail",${gpaRange},">"&${gpaCellRef})+COUNTIFS(${gpaRange},${gpaCellRef},${totalMarkRange},">"&${totalMarkSelf})+1)`,
        result: blankTemplateOnly ? ' (Fail)' : (res.passed ? (res.meritPosition ?? ' (Fail)') : ' (Fail)'),
      };
    }

    if (!blankTemplateOnly) {
      if (res.workingDays !== undefined) row.getCell(workingDayCol).value = res.workingDays;
      if (res.presentDays !== undefined) row.getCell(presentDayCol).value = res.presentDays;
    }

    evalColRefs.forEach(ec => {
      const evRes = res.evaluationSubjects.find(s => s.subjectId === ec.subject.id);
      const mCell = `${colLetter(ec.marksCol)}${excelRowNum}`;
      const passMark = ec.subject.passMarks || 33;
      if (!blankTemplateOnly && evRes && evRes.hasExplicitMark && !evRes.isAbsent) {
        row.getCell(ec.marksCol).value = evRes.obtained;
      }
      row.getCell(ec.gpCol).value = {
        formula: `IF(${mCell}="",0,IF(${mCell}>=80,5,IF(${mCell}>=70,4,IF(${mCell}>=60,3.5,IF(${mCell}>=50,3,IF(${mCell}>=40,2,IF(${mCell}>=${passMark},1,0)))))))`,
        result: blankTemplateOnly ? 0 : (evRes?.gpa ?? 0),
      };
      row.getCell(ec.gradeCol).value = {
        formula: `IF(${mCell}="","F",IF(${mCell}>=80,"A+",IF(${mCell}>=70,"A",IF(${mCell}>=60,"A-",IF(${mCell}>=50,"B",IF(${mCell}>=40,"C",IF(${mCell}>=${passMark},"D","F")))))))`,
        result: blankTemplateOnly ? 'F' : (evRes?.letter ?? 'F'),
      };
      row.getCell(ec.statusCol).value = {
        formula: `IF(${mCell}="","",IF(${mCell}>=${passMark},"Pass","Fail"))`,
        result: blankTemplateOnly ? '' : (evRes?.evalStatus ?? ''),
      };
    });

    const commentsIdx = workingDayCol + 2 + evalColRefs.length * 4;
    if (!blankTemplateOnly && res.comments) {
      row.getCell(commentsIdx).value = res.comments;
    }
    row.getCell(commentsIdx + 1).value = res.student.fatherName || '';
    row.getCell(commentsIdx + 2).value = res.student.motherName || '';

    row.eachCell(cell => {
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
  });

  // Set readable column widths
  sheet.columns.forEach((col, i) => {
    if (i === 0) col.width = 7;
    else if (i === 1) col.width = 12;
    else if (i === 2) col.width = 26;
    else if (i === 3) col.width = 12;
    else if (i >= row2Values.length - 3) col.width = 24;
    else col.width = 10.5;
  });

  sheet.views = [{ state: 'frozen', xSplit: 4, ySplit: 2 }];

  const outBuffer = await workbook.xlsx.writeBuffer();
  return outBuffer instanceof ArrayBuffer ? outBuffer : (outBuffer as Uint8Array).buffer as ArrayBuffer;
}

export async function exportWeightedTabulationExcel(params: {
  exam: ExamRecord;
  results: ComputedStudentResult[];
  schoolProfile?: SchoolProfile;
  fileName: string;
  blankTemplateOnly?: boolean;
}): Promise<void> {
  const buf = await buildWeightedTabulationWorkbook(params);
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = params.fileName.endsWith('.xlsx') ? params.fileName : `${params.fileName}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportWeightedTabulationPdf(params: {
  exam: ExamRecord;
  results: ComputedStudentResult[];
  schoolProfile: SchoolProfile;
  fileName: string;
}): void {
  const { exam, results, schoolProfile, fileName } = params;
  const mainConfigs = exam.subjects.filter(s => inferSubjectCategory(s) === 'main');
  const evalConfigs = exam.subjects.filter(s => inferSubjectCategory(s) === 'evaluation');

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3' });
  doc.setFontSize(13);
  doc.text(`${schoolProfile.nameEn} — ${exam.name}`, 12, 13);
  doc.setFontSize(9);
  doc.setTextColor(80);
  doc.text(
    `Class: ${exam.className} | Section: ${exam.sectionName} | Format: 65% Term Final + 20 MT + 10 CT + 5 Attendance`,
    12,
    18.5
  );

  const headRow1: Array<{ content: string; colSpan?: number; rowSpan?: number; styles?: Record<string, unknown> }> = [
    { content: 'Sl.', rowSpan: 2 },
    { content: 'ID', rowSpan: 2 },
    { content: 'Student Name', rowSpan: 2 },
    { content: 'Sec', rowSpan: 2 },
  ];
  const headRow2: string[] = [];

  mainConfigs.forEach(sub => {
    headRow1.push({ content: sub.subjectName.toUpperCase(), colSpan: 7, styles: { halign: 'center' } });
    headRow2.push('TF', '65%', 'MT', '/20', 'CT', '/10', 'Att', 'Tot(Gr)');
    // adjust colSpan to 8 to include Att + Tot(Gr)
    headRow1[headRow1.length - 1].colSpan = 8;
  });

  headRow1.push(
    { content: 'TOTAL', rowSpan: 2 },
    { content: 'GPA', rowSpan: 2 },
    { content: 'Grade', rowSpan: 2 },
    { content: 'Pos', rowSpan: 2 },
    { content: 'WD/PD', rowSpan: 2 }
  );

  evalConfigs.forEach(sub => {
    headRow1.push({ content: sub.subjectName, colSpan: 2, styles: { halign: 'center' } });
    headRow2.push('Marks', 'Grade/St');
  });

  const body = results.map((res, idx) => {
    const row: string[] = [
      String(res.student.rollNumber || idx + 1),
      res.student.studentId,
      res.student.nameEn,
      res.student.sectionName,
    ];

    mainConfigs.forEach(sub => {
      const s = res.mainSubjects.find(x => x.subjectId === sub.id);
      if (!s || s.isAbsent) {
        row.push('-', '0', '-', '0', '-', '0', '0', 'AB');
      } else {
        row.push(
          s.termFinalRaw ? String(s.termFinalRaw) : '-',
          s.termFinal65 ? s.termFinal65.toFixed(2) : '0',
          s.monthlyTestRaw ? String(s.monthlyTestRaw) : '-',
          s.monthlyTest20 ? s.monthlyTest20.toFixed(2) : '0',
          s.classTestRaw ? String(s.classTestRaw) : '-',
          s.classTest10 ? s.classTest10.toFixed(2) : '0',
          s.attendanceMark ? String(s.attendanceMark) : '0',
          `${s.obtained.toFixed(2)} (${s.letter})`
        );
      }
    });

    row.push(
      res.totalObtained.toFixed(2),
      res.passed ? res.gpa.toFixed(2) : 'Fail',
      res.passed ? res.letterGrade : 'Fail',
      res.passed ? String(res.meritPosition ?? '-') : '(Fail)',
      res.workingDays !== undefined || res.presentDays !== undefined
        ? `${res.presentDays ?? 0}/${res.workingDays ?? 0}`
        : '-'
    );

    evalConfigs.forEach(sub => {
      const ev = res.evaluationSubjects.find(x => x.subjectId === sub.id);
      row.push(
        ev && ev.hasExplicitMark && !ev.isAbsent ? String(ev.obtained) : '-',
        ev ? `${ev.letter}${ev.evalStatus ? ` (${ev.evalStatus})` : ''}` : 'F'
      );
    });

    return row;
  });

  autoTable(doc, {
    startY: 22,
    head: [headRow1 as any, headRow2],
    body,
    styles: { fontSize: 6.5, cellPadding: 1.3 },
    headStyles: { fillColor: [20, 83, 67], textColor: 255, fontStyle: 'bold' },
  });

  doc.save(fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
}
