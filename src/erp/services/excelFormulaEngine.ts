import * as XLSX from 'xlsx';
import { GradeBand, GradingRuleConfig, ImportedExcelFormulaMeta } from '../types';
import { DEFAULT_BANGLADESH_GRADING_RULE } from '../../db/erpDatabase';

export interface ExcelSheetAnalysis {
  fileName: string;
  sheetNames: string[];
  selectedSheet: string;
  headers: string[];
  rows: Record<string, { value: unknown; formula?: string; formatted?: string }>[];
  detectedColumns: {
    studentIdCol?: string;
    rollCol?: string;
    nameCol?: string;
    totalCol?: string;
    gpaCol?: string;
    gradeCol?: string;
    meritCol?: string;
    subjectCols: string[];
  };
  detectedFormulas: { cell: string; columnHeader: string; formula: string; sampleValue: string }[];
  unparsedCells: { cell: string; columnHeader: string; formula: string; reason: string }[];
  inferredRule: GradingRuleConfig;
  duplicateStudentIds: string[];
  missingValueCount: number;
}

function normalizeHeader(h: string): string {
  return String(h || '').trim().toLowerCase();
}

export function extractGradeBandsFromFormula(formula: string): GradeBand[] | null {
  if (!formula) return null;
  const f = formula.toUpperCase();
  // Match patterns like >=80,"A+" or >=80,5 or >=80,5.0
  const thresholdMatches = [...f.matchAll(/>=\s*(\d+(?:\.\d+)?)\s*,\s*(?:"([A-F][+-]?)"|(\d+(?:\.\d+)?))/g)];
  if (thresholdMatches.length < 3) return null;

  const mapByMin = new Map<number, { letter?: string; gpa?: number }>();
  thresholdMatches.forEach(m => {
    const min = Number(m[1]);
    const letter = m[2];
    const gpa = m[3] !== undefined ? Number(m[3]) : undefined;
    const prev = mapByMin.get(min) || {};
    mapByMin.set(min, {
      letter: letter || prev.letter,
      gpa: gpa !== undefined ? gpa : prev.gpa,
    });
  });

  const sortedMins = Array.from(mapByMin.keys()).sort((a, b) => b - a);
  const bands: GradeBand[] = [];
  let prevMin = 100;

  sortedMins.forEach((min, idx) => {
    const info = mapByMin.get(min)!;
    const max = idx === 0 ? 100 : Math.round((prevMin - 0.01) * 100) / 100;
    const defaultGpaMap: Record<string, number> = {
      'A+': 5.0, 'A': 4.0, 'A-': 3.5, 'B': 3.0, 'C': 2.0, 'D': 1.0, 'F': 0.0,
    };
    const defaultLetterMap: Record<number, string> = {
      5: 'A+', 4: 'A', 3.5: 'A-', 3: 'B', 2: 'C', 1: 'D', 0: 'F',
    };
    const letter = info.letter || (info.gpa !== undefined ? defaultLetterMap[info.gpa] || 'P' : 'P');
    const gpa = info.gpa !== undefined ? info.gpa : (defaultGpaMap[letter] ?? 0);
    bands.push({ minPercent: min, maxPercent: max, letter, gpa });
    prevMin = min;
  });

  if (prevMin > 0) {
    bands.push({ minPercent: 0, maxPercent: Math.round((prevMin - 0.01) * 100) / 100, letter: 'F', gpa: 0.0 });
  }
  return bands;
}

export async function analyzeExcelWorkbook(
  buffer: ArrayBuffer,
  fileName: string,
  targetSheetName?: string
): Promise<ExcelSheetAnalysis> {
  const wb = XLSX.read(buffer, { type: 'array', cellFormula: true, cellNF: true });
  const sheetNames = wb.SheetNames;
  const selectedSheet = targetSheetName && sheetNames.includes(targetSheetName)
    ? targetSheetName
    : sheetNames[0];
  const ws = wb.Sheets[selectedSheet];
  const ref = ws['!ref'] || 'A1:A1';
  const range = XLSX.utils.decode_range(ref);

  // Locate header row (first row with >= 3 non-empty cells)
  let headerRowIdx = range.s.r;
  for (let r = range.s.r; r <= Math.min(range.s.r + 8, range.e.r); r++) {
    let nonEmpty = 0;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.v !== undefined && String(cell.v).trim() !== '') nonEmpty++;
    }
    if (nonEmpty >= 3) {
      headerRowIdx = r;
      break;
    }
  }

  const headers: string[] = [];
  for (let c = range.s.c; c <= range.e.c; c++) {
    const cell = ws[XLSX.utils.encode_cell({ r: headerRowIdx, c })];
    const h = cell && cell.v !== undefined ? String(cell.v).trim() : `Column_${c + 1}`;
    headers.push(h || `Column_${c + 1}`);
  }

  const rows: Record<string, { value: unknown; formula?: string; formatted?: string }>[] = [];
  const detectedFormulas: { cell: string; columnHeader: string; formula: string; sampleValue: string }[] = [];
  const unparsedCells: { cell: string; columnHeader: string; formula: string; reason: string }[] = [];
  const seenFormulaCols = new Set<string>();
  let missingValueCount = 0;

  for (let r = headerRowIdx + 1; r <= range.e.r; r++) {
    const rowObj: Record<string, { value: unknown; formula?: string; formatted?: string }> = {};
    let hasAnyValue = false;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      const header = headers[c - range.s.c];
      const val = cell ? cell.v : undefined;
      if (val !== undefined && String(val).trim() !== '') hasAnyValue = true;
      rowObj[header] = {
        value: val,
        formula: cell?.f,
        formatted: cell?.w,
      };
      if (cell?.f && !seenFormulaCols.has(header)) {
        seenFormulaCols.add(header);
        const fUpper = cell.f.toUpperCase();
        detectedFormulas.push({
          cell: addr,
          columnHeader: header,
          formula: `=${cell.f}`,
          sampleValue: cell.w ?? String(cell.v ?? ''),
        });
        if (/VLOOKUP|INDEX|MATCH|INDIRECT|OFFSET|XLOOKUP/.test(fUpper)) {
          unparsedCells.push({
            cell: addr,
            columnHeader: header,
            formula: `=${cell.f}`,
            reason: 'External lookup / cross-sheet reference detected — please verify mapping manually.',
          });
        }
      }
    }
    if (hasAnyValue) {
      headers.forEach(h => {
        if (rowObj[h]?.value === undefined || String(rowObj[h]?.value).trim() === '') {
          missingValueCount++;
        }
      });
      rows.push(rowObj);
    }
  }

  // Identify column roles
  let studentIdCol: string | undefined;
  let rollCol: string | undefined;
  let nameCol: string | undefined;
  let totalCol: string | undefined;
  let gpaCol: string | undefined;
  let gradeCol: string | undefined;
  let meritCol: string | undefined;
  const subjectCols: string[] = [];

  headers.forEach(h => {
    const n = normalizeHeader(h);
    if (!studentIdCol && /(student\s*id|id\b|আইডি)/.test(n)) studentIdCol = h;
    else if (!rollCol && /(roll|রোল)/.test(n)) rollCol = h;
    else if (!nameCol && /(student\s*name|name|নাম)/.test(n)) nameCol = h;
    else if (!totalCol && /(total|grand\s*total|মোট)/.test(n)) totalCol = h;
    else if (!gpaCol && /(gpa|gp|জিপিএ)/.test(n)) gpaCol = h;
    else if (!gradeCol && /(grade|letter|গ্রেড)/.test(n)) gradeCol = h;
    else if (!meritCol && /(merit|position|rank|মেধাক্রম)/.test(n)) meritCol = h;
    else if (!/(sl|serial|remarks|status|মন্তব্য|ক্রমিক)/.test(n)) {
      subjectCols.push(h);
    }
  });

  // Duplicate student IDs or Rolls
  const idKey = studentIdCol || rollCol;
  const seenIds = new Set<string>();
  const duplicateStudentIds: string[] = [];
  if (idKey) {
    rows.forEach(r => {
      const idVal = String(r[idKey]?.value ?? '').trim();
      if (idVal) {
        if (seenIds.has(idVal)) duplicateStudentIds.push(idVal);
        seenIds.add(idVal);
      }
    });
  }

  // Infer grading bands from detected formulas
  let inferredScale = DEFAULT_BANGLADESH_GRADING_RULE.scale;
  let roundingMode: GradingRuleConfig['roundingMode'] = 'round';
  let optionalBonus = 2.0;

  for (const df of detectedFormulas) {
    const fUpper = df.formula.toUpperCase();
    if (fUpper.includes('ROUNDUP')) roundingMode = 'ceil';
    else if (fUpper.includes('ROUNDDOWN')) roundingMode = 'floor';
    else if (fUpper.includes('ROUND')) roundingMode = 'round';

    const optMatch = fUpper.match(/-\s*(\d+(?:\.\d+)?)/);
    if (optMatch && Number(optMatch[1]) > 0 && Number(optMatch[1]) <= 3 && df.columnHeader.toLowerCase().includes('gpa')) {
      optionalBonus = Number(optMatch[1]);
    }

    const extracted = extractGradeBandsFromFormula(df.formula);
    if (extracted && extracted.length >= 3) {
      inferredScale = extracted;
    }
  }

  const now = new Date().toISOString();
  const inferredRule: GradingRuleConfig = {
    id: `rule-excel-${Date.now()}`,
    name: `Imported: ${fileName} (${selectedSheet})`,
    isDefault: false,
    isApproved: false, // Must be explicitly approved by Administrator!
    sourceType: 'excel_import',
    scale: inferredScale,
    passRule: 'all_subjects',
    optionalSubjectBonusThreshold: optionalBonus,
    roundingMode,
    absentPolicy: 'zero_fail',
    createdAt: now,
    updatedAt: now,
  };

  return {
    fileName,
    sheetNames,
    selectedSheet,
    headers,
    rows,
    detectedColumns: {
      studentIdCol,
      rollCol,
      nameCol,
      totalCol,
      gpaCol,
      gradeCol,
      meritCol,
      subjectCols,
    },
    detectedFormulas,
    unparsedCells,
    inferredRule,
    duplicateStudentIds,
    missingValueCount,
  };
}

export function runExcelComparisonReport(
  analysis: ExcelSheetAnalysis,
  mapping: {
    nameCol: string;
    totalCol: string;
    gpaCol: string;
    gradeCol: string;
    subjectCols: string[];
    subjectFullMarks: number;
    subjectPassMarks: number;
  },
  rule: GradingRuleConfig
): ImportedExcelFormulaMeta {
  const sampleComparisons: ImportedExcelFormulaMeta['sampleComparisons'] = [];
  let matches = 0;

  analysis.rows.slice(0, 50).forEach((row, idx) => {
    const studentName = String(row[mapping.nameCol]?.value ?? `Student #${idx + 1}`);
    const excelTotalRaw = row[mapping.totalCol]?.value;
    const excelGpaRaw = row[mapping.gpaCol]?.value;
    const excelGradeRaw = row[mapping.gradeCol]?.value;

    let softwareTotal = 0;
    let passedAll = true;
    const gpas: number[] = [];

    mapping.subjectCols.forEach(col => {
      const raw = row[col]?.value;
      const str = String(raw ?? '').trim().toUpperCase();
      if (str === 'AB' || str === 'ABSENT' || str === '') {
        passedAll = false;
        gpas.push(0);
        return;
      }
      const num = Number(raw);
      if (Number.isNaN(num)) {
        passedAll = false;
        gpas.push(0);
        return;
      }
      softwareTotal += num;
      if (num < mapping.subjectPassMarks) {
        passedAll = false;
        gpas.push(0);
      } else {
        const pct = mapping.subjectFullMarks > 0 ? (num / mapping.subjectFullMarks) * 100 : 0;
        const sorted = [...rule.scale].sort((a, b) => b.minPercent - a.minPercent);
        const band = sorted.find(b => pct >= b.minPercent) || { gpa: 0 };
        gpas.push(band.gpa);
      }
    });

    const softwareGpa =
      passedAll && gpas.length > 0
        ? Math.round((gpas.reduce((a, b) => a + b, 0) / gpas.length) * 100) / 100
        : 0;
    const sorted = [...rule.scale].sort((a, b) => b.gpa - a.gpa);
    const softwareGrade = passedAll
      ? sorted.find(b => softwareGpa >= b.gpa - 0.001)?.letter || 'F'
      : 'F';

    const excelTotalNum = Number(excelTotalRaw);
    const excelGpaNum = Number(excelGpaRaw);
    const totalMatch =
      !mapping.totalCol || Number.isNaN(excelTotalNum) || Math.abs(excelTotalNum - softwareTotal) <= 1;
    const gpaMatch =
      !mapping.gpaCol || Number.isNaN(excelGpaNum) || Math.abs(excelGpaNum - softwareGpa) <= 0.05;
    const isMatch = totalMatch && gpaMatch;
    if (isMatch) matches++;

    sampleComparisons.push({
      studentName,
      excelTotal: excelTotalRaw !== undefined ? String(excelTotalRaw) : '-',
      softwareTotal: Math.round(softwareTotal * 100) / 100,
      excelGpa: excelGpaRaw !== undefined ? String(excelGpaRaw) : '-',
      softwareGpa,
      excelGrade: excelGradeRaw !== undefined ? String(excelGradeRaw) : '-',
      softwareGrade,
      isMatch,
    });
  });

  const matchPercentage =
    sampleComparisons.length > 0
      ? Math.round((matches / sampleComparisons.length) * 100)
      : 0;

  return {
    fileName: analysis.fileName,
    sheetName: analysis.selectedSheet,
    detectedFormulas: analysis.detectedFormulas,
    unparsedCells: analysis.unparsedCells,
    columnMappings: {
      nameCol: mapping.nameCol,
      totalCol: mapping.totalCol,
      gpaCol: mapping.gpaCol,
      gradeCol: mapping.gradeCol,
    },
    matchPercentage,
    sampleComparisons,
    analyzedAt: new Date().toISOString(),
  };
}
