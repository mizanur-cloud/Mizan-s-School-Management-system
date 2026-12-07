import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import { LessonPlanEntry, LessonPlanStatus, SchoolClass } from '../types';

export const STANDARD_LESSON_PLAN_CLASSES: string[] = [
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
];

export const LESSON_PLAN_STATUSES: LessonPlanStatus[] = ['Completed', 'Ongoing', 'Upcoming'];

export function buildClassOptionsForLessonPlan(classes: SchoolClass[], entries: LessonPlanEntry[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const pushUnique = (name: string) => {
    const clean = (name || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    ordered.push(clean);
  };

  classes.forEach(c => pushUnique(c.name));
  STANDARD_LESSON_PLAN_CLASSES.forEach(pushUnique);
  entries.forEach(e => pushUnique(e.className));

  return ordered;
}

export function validateSafeResourceUrl(
  rawUrl: string | undefined | null
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: true, url: '' };
  }
  if (trimmed.length > 500) {
    return {
      ok: false,
      error: 'রিসোর্স লিংক সর্বোচ্চ ৫০০ অক্ষরের মধ্যে হতে হবে।',
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        ok: false,
        error: 'নিরাপত্তার জন্য শুধুমাত্র https:// অথবা http:// লিংক ব্যবহার করা যাবে।',
      };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return {
      ok: false,
      error: 'সঠিক URL দিন (যেমন: https://example.com/worksheet.pdf)।',
    };
  }
}

export function normalizeLessonPlanStatus(raw: unknown): LessonPlanStatus {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'completed' || val === 'complete' || val === 'done' || val === 'সম্পন্ন') {
    return 'Completed';
  }
  if (val === 'ongoing' || val === 'in progress' || val === 'in-progress' || val === 'active' || val === 'চলমান') {
    return 'Ongoing';
  }
  return 'Upcoming';
}

export function generateLessonPlanId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `lp_${ts}_${rand}`;
}

export interface LessonPlanDraftInput {
  id?: string;
  academicYear: string;
  className: string;
  subject: string;
  monthOrTerm: string;
  sortOrder: number;
  chapterTitle: string;
  topics: string;
  activities: string;
  plannedClasses: number;
  status: LessonPlanStatus;
  resourceUrl?: string;
}

export function sanitizeLessonPlanDraft(
  input: LessonPlanDraftInput,
  actorUid: string,
  actorName: string
): { ok: true; entry: LessonPlanEntry } | { ok: false; error: string } {
  const academicYear = String(input.academicYear || '').trim().slice(0, 40);
  const className = String(input.className || '').trim().slice(0, 80);
  const subject = String(input.subject || '').trim().slice(0, 120);
  const monthOrTerm = String(input.monthOrTerm || '').trim().slice(0, 80);
  const chapterTitle = String(input.chapterTitle || '').trim().slice(0, 200);
  const topics = String(input.topics || '').trim().slice(0, 1500);
  const activities = String(input.activities || '').trim().slice(0, 1000);
  const sortOrderNum = Math.max(0, Math.min(10000, Math.round(Number(input.sortOrder) || 0)));
  const plannedClassesNum = Math.max(1, Math.min(500, Math.round(Number(input.plannedClasses) || 1)));
  const status = normalizeLessonPlanStatus(input.status);

  if (!academicYear) return { ok: false, error: 'Academic Year লিখুন।' };
  if (!className) return { ok: false, error: 'Class নির্বাচন করুন।' };
  if (!subject) return { ok: false, error: 'Subject লিখুন বা নির্বাচন করুন।' };
  if (!monthOrTerm) return { ok: false, error: 'Month / Term লিখুন।' };
  if (!chapterTitle) return { ok: false, error: 'Unit / Chapter Title লিখুন।' };

  const urlCheck = validateSafeResourceUrl(input.resourceUrl);
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }

  const rawId = (input.id || generateLessonPlanId()).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 160);
  const cleanUid = (actorUid || 'admin').slice(0, 128);
  const cleanActorName = (actorName.trim() || 'Admin').slice(0, 100);

  const entry: LessonPlanEntry = {
    id: rawId || generateLessonPlanId(),
    academicYear,
    className,
    subject,
    monthOrTerm,
    sortOrder: sortOrderNum,
    chapterTitle,
    topics,
    activities,
    plannedClasses: plannedClassesNum,
    status,
    ...(urlCheck.url ? { resourceUrl: urlCheck.url } : {}),
    updatedAt: new Date().toISOString(),
    updatedByUid: cleanUid,
    updatedByName: cleanActorName,
  };

  return { ok: true, entry };
}

export function computeLessonPlanSummary(entries: LessonPlanEntry[]): {
  totalUnits: number;
  totalPlannedClasses: number;
  completedUnits: number;
  ongoingUnits: number;
  upcomingUnits: number;
  completedPlannedClasses: number;
  completionPercentage: number;
} {
  let totalPlannedClasses = 0;
  let completedUnits = 0;
  let ongoingUnits = 0;
  let upcomingUnits = 0;
  let completedPlannedClasses = 0;

  entries.forEach(item => {
    const clsCount = Math.max(0, Number(item.plannedClasses) || 0);
    totalPlannedClasses += clsCount;
    if (item.status === 'Completed') {
      completedUnits += 1;
      completedPlannedClasses += clsCount;
    } else if (item.status === 'Ongoing') {
      ongoingUnits += 1;
    } else {
      upcomingUnits += 1;
    }
  });

  const totalUnits = entries.length;
  const completionPercentage =
    totalUnits > 0 ? Math.min(100, Math.round((completedUnits / totalUnits) * 100)) : 0;

  return {
    totalUnits,
    totalPlannedClasses,
    completedUnits,
    ongoingUnits,
    upcomingUnits,
    completedPlannedClasses,
    completionPercentage,
  };
}

// Parse RFC-4180 CSV text safely (handles UTF-8 BOM, quoted fields, multiline cells)
export function parseCsvRows(csvText: string): string[][] {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(current.trim());
      current = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(current.trim());
      if (row.some(cell => cell.length > 0)) rows.push(row);
      row = [];
      current = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(current.trim());
      if (row.some(cell => cell.length > 0)) rows.push(row);
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }

  row.push(current.trim());
  if (row.some(cell => cell.length > 0)) rows.push(row);

  return rows;
}

type ImportFieldKey =
  | 'academicYear'
  | 'className'
  | 'subject'
  | 'monthOrTerm'
  | 'sortOrder'
  | 'chapterTitle'
  | 'topics'
  | 'activities'
  | 'plannedClasses'
  | 'status'
  | 'resourceUrl';

const HEADER_ALIASES: Record<string, ImportFieldKey> = {
  academicyear: 'academicYear',
  year: 'academicYear',
  session: 'academicYear',
  classname: 'className',
  class: 'className',
  grade: 'className',
  subject: 'subject',
  subjectname: 'subject',
  monthorterm: 'monthOrTerm',
  month: 'monthOrTerm',
  term: 'monthOrTerm',
  monthterm: 'monthOrTerm',
  sortorder: 'sortOrder',
  order: 'sortOrder',
  sl: 'sortOrder',
  serial: 'sortOrder',
  chaptertitle: 'chapterTitle',
  chapter: 'chapterTitle',
  unit: 'chapterTitle',
  unitchapter: 'chapterTitle',
  topics: 'topics',
  keytopics: 'topics',
  topic: 'topics',
  activities: 'activities',
  teachingaids: 'activities',
  teachingaidsactivities: 'activities',
  aids: 'activities',
  plannedclasses: 'plannedClasses',
  classes: 'plannedClasses',
  totalclasses: 'plannedClasses',
  status: 'status',
  resourceurl: 'resourceUrl',
  worksheeturl: 'resourceUrl',
  url: 'resourceUrl',
  link: 'resourceUrl',
};

function normalizeHeaderKey(raw: string): ImportFieldKey | null {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  return HEADER_ALIASES[cleaned] || null;
}

export interface ParsedLessonPlanImportResult {
  validEntries: LessonPlanEntry[];
  errors: string[];
  totalRowsRead: number;
}

function mapTableRowsToLessonPlans(
  rawRows: string[][],
  defaultYear: string,
  defaultClass: string,
  defaultSubject: string,
  actorUid: string,
  actorName: string
): ParsedLessonPlanImportResult {
  if (rawRows.length < 2) {
    return {
      validEntries: [],
      errors: ['ফাইলে হেডার সহ কমপক্ষে একটি ডাটা সারি থাকতে হবে।'],
      totalRowsRead: 0,
    };
  }

  const headerRow = rawRows[0];
  const colMapping: (ImportFieldKey | null)[] = headerRow.map(h => normalizeHeaderKey(h));
  const hasChapterCol = colMapping.includes('chapterTitle');

  if (!hasChapterCol) {
    return {
      validEntries: [],
      errors: [
        'ফাইলের প্রথম সারিতে "Unit / Chapter" বা "chapterTitle" কলাম পাওয়া যায়নি। অনুগ্রহ করে টেমপ্লেট অনুযায়ী কলাম সাজান।',
      ],
      totalRowsRead: 0,
    };
  }

  const validEntries: LessonPlanEntry[] = [];
  const errors: string[] = [];
  const dataRows = rawRows.slice(1).slice(0, 400);

  dataRows.forEach((cells, idx) => {
    const rowNumber = idx + 2;
    const record: Partial<LessonPlanDraftInput> = {};
    colMapping.forEach((field, colIdx) => {
      if (!field) return;
      const val = cells[colIdx] ?? '';
      if (field === 'sortOrder' || field === 'plannedClasses') {
        record[field] = Number(val);
      } else if (field === 'status') {
        record.status = normalizeLessonPlanStatus(val);
      } else {
        (record as any)[field] = val;
      }
    });

    const sanitized = sanitizeLessonPlanDraft(
      {
        academicYear: record.academicYear || defaultYear,
        className: record.className || defaultClass,
        subject: record.subject || defaultSubject,
        monthOrTerm: record.monthOrTerm || 'Term 1',
        sortOrder: Number.isFinite(record.sortOrder) && (record.sortOrder || 0) > 0 ? Number(record.sortOrder) : idx + 1,
        chapterTitle: record.chapterTitle || '',
        topics: record.topics || '',
        activities: record.activities || '',
        plannedClasses: Number.isFinite(record.plannedClasses) && (record.plannedClasses || 0) > 0 ? Number(record.plannedClasses) : 4,
        status: record.status || 'Upcoming',
        resourceUrl: record.resourceUrl || '',
      },
      actorUid,
      actorName
    );

    if (!sanitized.ok) {
      errors.push(`Row ${rowNumber}: ${sanitized.error}`);
    } else {
      validEntries.push(sanitized.entry);
    }
  });

  return {
    validEntries,
    errors,
    totalRowsRead: dataRows.length,
  };
}

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('text' in val && typeof val.text === 'string') return val.text.trim();
    if ('hyperlink' in val && typeof val.hyperlink === 'string') return val.hyperlink.trim();
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map(rt => rt.text).join('').trim();
    }
    if ('result' in val && val.result !== undefined) return String(val.result).trim();
  }
  return '';
}

export async function parseLessonPlanImportFile(params: {
  file: File;
  defaultYear: string;
  defaultClass: string;
  defaultSubject: string;
  actorUid: string;
  actorName: string;
}): Promise<ParsedLessonPlanImportResult> {
  const { file, defaultYear, defaultClass, defaultSubject, actorUid, actorName } = params;
  const lowerName = file.name.toLowerCase();

  if (file.size > 3 * 1024 * 1024) {
    return {
      validEntries: [],
      errors: ['ইম্পোর্ট ফাইলের সাইজ ৩ MB-এর কম হতে হবে।'],
      totalRowsRead: 0,
    };
  }

  if (lowerName.endsWith('.csv') || file.type === 'text/csv') {
    const text = await file.text();
    const rows = parseCsvRows(text);
    return mapTableRowsToLessonPlans(rows, defaultYear, defaultClass, defaultSubject, actorUid, actorName);
  }

  if (lowerName.endsWith('.xlsx')) {
    const buffer = await file.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const sheet = wb.worksheets[0];
    if (!sheet) {
      return {
        validEntries: [],
        errors: ['Excel ফাইলে কোনো ওয়ার্কশিট পাওয়া যায়নি।'],
        totalRowsRead: 0,
      };
    }

    const rows: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, row => {
      const vals: string[] = [];
      for (let c = 1; c <= row.cellCount; c++) {
        vals.push(cellValueToString(row.getCell(c).value));
      }
      if (vals.some(v => v.length > 0)) {
        rows.push(vals);
      }
    });

    return mapTableRowsToLessonPlans(rows, defaultYear, defaultClass, defaultSubject, actorUid, actorName);
  }

  return {
    validEntries: [],
    errors: ['শুধুমাত্র .csv অথবা .xlsx ফাইল ইম্পোর্ট করা যাবে।'],
    totalRowsRead: 0,
  };
}

export async function downloadLessonPlanTemplateExcel(
  defaultYear: string,
  defaultClass: string,
  defaultSubject: string
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Annual Lesson Plan');

  ws.columns = [
    { header: 'Academic Year', key: 'academicYear', width: 15 },
    { header: 'Class', key: 'className', width: 14 },
    { header: 'Subject', key: 'subject', width: 22 },
    { header: 'Month / Term', key: 'monthOrTerm', width: 18 },
    { header: 'Sort Order', key: 'sortOrder', width: 12 },
    { header: 'Unit / Chapter', key: 'chapterTitle', width: 28 },
    { header: 'Key Topics', key: 'topics', width: 38 },
    { header: 'Teaching Aids / Activities', key: 'activities', width: 32 },
    { header: 'Planned Classes', key: 'plannedClasses', width: 16 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Resource URL', key: 'resourceUrl', width: 32 },
  ];

  ws.getRow(1).font = { bold: true };
  ws.addRow({
    academicYear: defaultYear || '2026',
    className: defaultClass || 'Class 6',
    subject: defaultSubject || 'Mathematics',
    monthOrTerm: 'January / Term 1',
    sortOrder: 1,
    chapterTitle: 'Chapter 1: Whole Numbers & Patterns',
    topics: 'Place value, number patterns, prime factorization',
    activities: 'Number cards, whiteboard practice, group quiz',
    plannedClasses: 8,
    status: 'Completed',
    resourceUrl: '',
  });
  ws.addRow({
    academicYear: defaultYear || '2026',
    className: defaultClass || 'Class 6',
    subject: defaultSubject || 'Mathematics',
    monthOrTerm: 'February / Term 1',
    sortOrder: 2,
    chapterTitle: 'Chapter 2: Fractions & Decimals',
    topics: 'Equivalent fractions, decimal conversion, word problems',
    activities: 'Fraction strips, worksheet exercise',
    plannedClasses: 10,
    status: 'Ongoing',
    resourceUrl: '',
  });

  const buffer = await wb.xlsx.writeBuffer();
  saveAs(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    `Annual_Lesson_Plan_Template_${defaultYear || '2026'}.xlsx`
  );
}
