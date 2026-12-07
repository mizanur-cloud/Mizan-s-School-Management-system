import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AnnualTopicItem } from '../types';
import { arrayBufferToBase64, MAX_ANNUAL_CLASSES, MAX_TOPICS_PER_PLAN } from './annualPlanUtils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedAnnualTopicSlot {
  classNumber: number;
  topic: string;
  date?: string;
  notes?: string;
}

export interface AnnualPlanFileParseResult {
  items: ParsedAnnualTopicSlot[];
  source: 'excel' | 'csv' | 'word' | 'pdf' | 'ai';
  warnings: string[];
  rawPreviewText?: string;
}

const BENGALI_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeBengaliDigits(input: string): string {
  return input.replace(/[০-৯]/g, ch => BENGALI_DIGITS[ch] ?? ch);
}

export function extractClassNumberFromToken(raw: string): number | null {
  const cleaned = normalizeBengaliDigits(raw || '').trim();
  if (!cleaned) return null;

  // Reject pure 4-digit years or dates (e.g., 2026 or 2026-01-12)
  if (/^\d{4}([-/]\d{1,2}[-/]\d{1,2})?$/.test(cleaned)) {
    return null;
  }

  const directMatch = cleaned.match(/^#?\s*(\d{1,3})\s*[.)।:-]?$/);
  if (directMatch) {
    const n = Number(directMatch[1]);
    return n >= 1 && n <= MAX_ANNUAL_CLASSES ? n : null;
  }

  const labeledMatch = cleaned.match(
    /^(?:class|cls|lesson|les|period|day|lecture|lec|unit|sl\.?|serial|no\.?|ক্লাস|পাঠ|লেসন|পিরিয়ড|শ্রেণি|দিন|নং|ক্রম|ক্রমিক)\s*(?:no\.?|number|নং|#|:|-)?\s*(\d{1,3})\b/i
  );
  if (labeledMatch) {
    const n = Number(labeledMatch[1]);
    return n >= 1 && n <= MAX_ANNUAL_CLASSES ? n : null;
  }

  return null;
}

function normalizeDateToken(raw: string): string | undefined {
  const cleaned = normalizeBengaliDigits(raw || '').trim();
  if (!cleaned) return undefined;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = cleaned.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return undefined;
}

function deduplicateAndSortSlots(items: ParsedAnnualTopicSlot[]): ParsedAnnualTopicSlot[] {
  const byNumber = new Map<number, ParsedAnnualTopicSlot>();
  for (const item of items) {
    const num = Math.round(item.classNumber);
    const topic = item.topic.replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!Number.isFinite(num) || num < 1 || num > MAX_ANNUAL_CLASSES || !topic) continue;

    const existing = byNumber.get(num);
    if (!existing) {
      byNumber.set(num, {
        classNumber: num,
        topic,
        ...(item.date ? { date: item.date } : {}),
        ...(item.notes ? { notes: item.notes.replace(/\s+/g, ' ').trim().slice(0, 400) } : {}),
      });
    } else {
      // Combine if same classNumber appears in split cells/lines
      const combinedTopic = existing.topic.includes(topic)
        ? existing.topic
        : `${existing.topic} — ${topic}`.slice(0, 300);
      byNumber.set(num, {
        classNumber: num,
        topic: combinedTopic,
        date: existing.date || item.date,
        notes: existing.notes || item.notes,
      });
    }
  }

  return Array.from(byNumber.values())
    .sort((a, b) => a.classNumber - b.classNumber)
    .slice(0, MAX_TOPICS_PER_PLAN);
}

const NUMBER_HEADER_RE =
  /^(class\s*(no|number|#)?|lesson\s*(no|number|#)?|sl\.?\s*(no\.?)?|s\.?l\.?|no\.?|serial|period|day|ক্লাস(\s*নং|\s*সংখ্যা)?|শ্রেণি(\s*নং)?|লেসন(\s*নং)?|পাঠ(\s*নং)?|ক্রম(িক)?(\s*নং)?|নং|পিরিয়ড)$/i;
const TOPIC_HEADER_RE =
  /(topic|class\s*topic|lesson\s*(title|name|topic)?|chapter|title|content|syllabus|subject\s*matter|description|টপিক|পাঠ্য\s*বিষয়|পাঠের\s*বিষয়|পাঠ\s*শিরোনাম|বিষয়বস্তু|অধ্যায়|আলোচ্য\s*বিষয়|ক্লাস\s*টপিক|শিরোনাম)/i;
const DATE_HEADER_RE = /^(date|class\s*date|scheduled\s*date|তারিখ|সম্ভাব্য\s*তারিখ)$/i;
const NOTES_HEADER_RE =
  /(note|notes|remark|remarks|activity|activities|homework|hw|detail|details|নোট|মন্তব্য|বাড়ির\s*কাজ|কার্যক্রম|বিবরণ)/i;

export function extractTopicsFromTableRows(rows: string[][]): ParsedAnnualTopicSlot[] {
  const nonEmptyRows = rows
    .map(r => r.map(c => (c || '').replace(/\s+/g, ' ').trim()))
    .filter(r => r.some(c => c.length > 0));

  if (nonEmptyRows.length === 0) return [];

  // 1. Scan top 6 rows for an explicit header row
  let headerIdx = -1;
  let numCol = -1;
  let topicCol = -1;
  let dateCol = -1;
  let notesCol = -1;

  for (let r = 0; r < Math.min(6, nonEmptyRows.length); r++) {
    const row = nonEmptyRows[r];
    let foundNum = -1;
    let foundTopic = -1;
    let foundDate = -1;
    let foundNotes = -1;

    row.forEach((cell, idx) => {
      const clean = normalizeBengaliDigits(cell).trim();
      if (!clean) return;
      if (foundNum === -1 && (NUMBER_HEADER_RE.test(clean) || /class\s*no|lesson\s*no|ক্লাস\s*নং|পাঠ\s*নং|লেসন\s*নং/i.test(clean))) {
        foundNum = idx;
      } else if (foundTopic === -1 && TOPIC_HEADER_RE.test(clean)) {
        foundTopic = idx;
      } else if (foundDate === -1 && DATE_HEADER_RE.test(clean)) {
        foundDate = idx;
      } else if (foundNotes === -1 && NOTES_HEADER_RE.test(clean)) {
        foundNotes = idx;
      }
    });

    if (foundNum !== -1 && foundTopic !== -1) {
      headerIdx = r;
      numCol = foundNum;
      topicCol = foundTopic;
      dateCol = foundDate;
      notesCol = foundNotes;
      break;
    }

    // Fallback: if topic header found without explicit number header, check column 0
    if (foundTopic !== -1 && foundNum === -1 && row.length >= 2) {
      const candidateCol = foundTopic === 0 ? 1 : 0;
      const probeRows = nonEmptyRows.slice(r + 1, r + 6);
      const numericHits = probeRows.filter(
        pr => extractClassNumberFromToken(pr[candidateCol] || '') !== null
      ).length;
      if (numericHits >= 1) {
        headerIdx = r;
        numCol = candidateCol;
        topicCol = foundTopic;
        dateCol = foundDate;
        notesCol = foundNotes;
        break;
      }
    }
  }

  const parsed: ParsedAnnualTopicSlot[] = [];

  if (headerIdx !== -1 && numCol !== -1 && topicCol !== -1) {
    for (let r = headerIdx + 1; r < nonEmptyRows.length; r++) {
      const row = nonEmptyRows[r];
      const num = extractClassNumberFromToken(row[numCol] || '');
      let topic = (row[topicCol] || '').trim();
      const date = dateCol !== -1 ? normalizeDateToken(row[dateCol] || '') : undefined;
      let notes = notesCol !== -1 ? (row[notesCol] || '').trim() : undefined;

      // Also concatenate extra descriptive text if notes column wasn't identified and row has extra non-date column
      if (!notes && row.length > 2) {
        const extras = row
          .map((val, idx) => ({ val, idx }))
          .filter(
            x =>
              x.idx !== numCol &&
              x.idx !== topicCol &&
              x.idx !== dateCol &&
              x.val &&
              !normalizeDateToken(x.val)
          )
          .map(x => x.val);
        if (extras.length > 0 && topic) {
          notes = extras.join(' · ').slice(0, 400);
        }
      }

      if (num !== null && topic) {
        parsed.push({
          classNumber: num,
          topic,
          ...(date ? { date } : {}),
          ...(notes ? { notes } : {}),
        });
      } else if (num === null && topic && parsed.length > 0 && !extractClassNumberFromToken(row[0] || '')) {
        // Check if row might be a topic with missing number when sequential? Skip totals/footer rows.
        if (/^(total|মোট|সর্বমোট|prepared by|principal)/i.test(topic)) continue;
      }
    }
    if (parsed.length > 0) return deduplicateAndSortSlots(parsed);
  }

  // 2. Headerless table heuristic: col 0 (or col 1) is class/lesson number, next text cell is topic
  for (const row of nonEmptyRows) {
    if (row.length < 2) continue;
    let num = extractClassNumberFromToken(row[0] || '');
    let numIdx = 0;
    if (num === null && row.length >= 3) {
      num = extractClassNumberFromToken(row[1] || '');
      numIdx = 1;
    }
    if (num === null) continue;

    let date: string | undefined;
    const textCells: string[] = [];
    for (let c = 0; c < row.length; c++) {
      if (c === numIdx) continue;
      const val = (row[c] || '').trim();
      if (!val) continue;
      const maybeDate = !date ? normalizeDateToken(val) : undefined;
      if (maybeDate) {
        date = maybeDate;
      } else {
        textCells.push(val);
      }
    }

    if (textCells.length > 0) {
      const [topic, ...rest] = textCells;
      parsed.push({
        classNumber: num,
        topic,
        ...(date ? { date } : {}),
        ...(rest.length > 0 ? { notes: rest.join(' · ') } : {}),
      });
    }
  }

  return deduplicateAndSortSlots(parsed);
}

export function extractTopicsFromLines(rawLines: string[]): ParsedAnnualTopicSlot[] {
  const parsed: ParsedAnnualTopicSlot[] = [];

  for (const rawLine of rawLines) {
    const line = rawLine.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line || line.length < 3) continue;

    // Skip obvious document metadata / page footers
    if (/^(page|পৃষ্ঠা|total|মোট)\s*[0-9০-৯]+/i.test(line)) continue;

    const normalizedLine = normalizeBengaliDigits(line);

    // Pattern 1: Explicit keyword ("Class 1: ...", "Lesson 02 - ...", "ক্লাস ১: ...", "পাঠ ৩। ...")
    const kwMatch = normalizedLine.match(
      /^(?:class|cls|lesson|les|period|day|lecture|lec|unit|ক্লাস|পাঠ|লেসন|পিরিয়ড|শ্রেণি|দিন)\s*(?:no\.?|number|নং|#|:|-)?\s*(\d{1,3})\s*(?:[.)।:\-–—]+|\s+)\s*(.+)$/i
    );
    if (kwMatch) {
      const classNumber = Number(kwMatch[1]);
      let rest = kwMatch[2].trim();
      let date: string | undefined;
      // Extract leading date if present: "Class 1 | 2026-01-12 | Topic" or "Class 1 (2026-01-12): Topic"
      const dateLead = rest.match(/^\(?(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})\)?\s*[-–—:|]?\s*(.+)$/);
      if (dateLead) {
        date = normalizeDateToken(dateLead[1]);
        rest = dateLead[2].trim();
      }
      if (classNumber >= 1 && classNumber <= MAX_ANNUAL_CLASSES && rest.length >= 2) {
        parsed.push({ classNumber, topic: rest, ...(date ? { date } : {}) });
        continue;
      }
    }

    // Pattern 2: Numbered list line ("1. Topic", "1) Topic", "১। টপিক", "1: Topic", "1 - Topic", "[1] Topic")
    const numMatch = normalizedLine.match(
      /^(?:\[?\s*(\d{1,3})\s*\]?\s*[.)।:\-–—]|\((\d{1,3})\))\s*(.+)$/
    );
    if (numMatch) {
      const classNumber = Number(numMatch[1] || numMatch[2]);
      let rest = (numMatch[3] || '').trim();
      let date: string | undefined;
      const dateLead = rest.match(/^\(?(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})\)?\s*[-–—:|]?\s*(.+)$/);
      if (dateLead) {
        date = normalizeDateToken(dateLead[1]);
        rest = dateLead[2].trim();
      }
      if (classNumber >= 1 && classNumber <= MAX_ANNUAL_CLASSES && rest.length >= 2) {
        parsed.push({ classNumber, topic: rest, ...(date ? { date } : {}) });
        continue;
      }
    }

    // Pattern 3: Tab or multi-space columns on raw line (preserve original spacing)
    if (/\t|\s{3,}/.test(rawLine)) {
      const cols = rawLine
        .split(/\t|\s{3,}/)
        .map(c => c.trim())
        .filter(Boolean);
      if (cols.length >= 2) {
        const classNumber = extractClassNumberFromToken(cols[0]);
        if (classNumber !== null) {
          let date: string | undefined;
          const texts: string[] = [];
          for (let i = 1; i < cols.length; i++) {
            const d = !date ? normalizeDateToken(cols[i]) : undefined;
            if (d) date = d;
            else texts.push(cols[i]);
          }
          if (texts.length > 0) {
            parsed.push({
              classNumber,
              topic: texts[0],
              ...(date ? { date } : {}),
              ...(texts.length > 1 ? { notes: texts.slice(1).join(' · ') } : {}),
            });
          }
        }
      }
    }
  }

  return deduplicateAndSortSlots(parsed);
}

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map(part => part.text || '').join('');
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return cellValueToString(val.result as ExcelJS.CellValue);
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text;
    }
    if ('hyperlink' in val && typeof (val as any).text === 'string') {
      return (val as any).text;
    }
  }
  return String(val);
}

function parseCsvGrid(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];
    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        currentField += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') i++;
      currentRow.push(currentField.trim());
      if (currentRow.some(c => c.length > 0)) rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += char;
    }
  }
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some(c => c.length > 0)) rows.push(currentRow);
  }
  return rows;
}

async function parseExcelBuffer(buffer: ArrayBuffer): Promise<{
  items: ParsedAnnualTopicSlot[];
  rawText: string;
}> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  let bestItems: ParsedAnnualTopicSlot[] = [];
  const rawLines: string[] = [];

  for (const worksheet of workbook.worksheets) {
    const grid: string[][] = [];
    worksheet.eachRow({ includeEmpty: false }, row => {
      const rowValues: string[] = [];
      const maxCols = Math.max(row.cellCount, row.actualCellCount, 1);
      for (let col = 1; col <= maxCols; col++) {
        const cell = row.getCell(col);
        const text = (cell.text && cell.text.trim()) || cellValueToString(cell.value).trim();
        rowValues.push(text);
      }
      if (rowValues.some(v => v.length > 0)) {
        grid.push(rowValues);
        rawLines.push(rowValues.filter(Boolean).join('\t'));
      }
    });

    const extracted = extractTopicsFromTableRows(grid);
    if (extracted.length > bestItems.length) {
      bestItems = extracted;
    }
  }

  return {
    items: bestItems,
    rawText: rawLines.join('\n'),
  };
}

async function parseWordDocxBuffer(buffer: ArrayBuffer): Promise<{
  items: ParsedAnnualTopicSlot[];
  rawText: string;
}> {
  const [htmlRes, textRes] = await Promise.all([
    mammoth.convertToHtml({ arrayBuffer: buffer }),
    mammoth.extractRawText({ arrayBuffer: buffer }),
  ]);

  const rawText = (textRes.value || '').trim();
  const collected: ParsedAnnualTopicSlot[] = [];

  if (typeof DOMParser !== 'undefined' && htmlRes.value) {
    const doc = new DOMParser().parseFromString(htmlRes.value, 'text/html');

    // 1. Parse every HTML table extracted from Word
    const tables = Array.from(doc.querySelectorAll('table'));
    for (const table of tables) {
      const grid: string[][] = [];
      const trs = Array.from(table.querySelectorAll('tr'));
      for (const tr of trs) {
        const cells = Array.from(tr.querySelectorAll('th, td')).map(
          td => (td.textContent || '').replace(/\s+/g, ' ').trim()
        );
        if (cells.some(c => c.length > 0)) {
          grid.push(cells);
        }
      }
      collected.push(...extractTopicsFromTableRows(grid));
    }

    // 2. Parse ordered lists (<ol><li>)
    const orderedLists = Array.from(doc.querySelectorAll('ol'));
    for (const ol of orderedLists) {
      const lis = Array.from(ol.children).filter(el => el.tagName === 'LI');
      let seq = 1;
      for (const li of lis) {
        const txt = (li.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt) continue;
        const explicit = extractTopicsFromLines([txt]);
        if (explicit.length > 0) {
          collected.push(...explicit);
          seq = explicit[0].classNumber + 1;
        } else {
          collected.push({ classNumber: seq, topic: txt });
          seq++;
        }
      }
    }
  }

  // 3. Parse raw text lines (catches paragraphs, bullet lists, numbered lines)
  const lineItems = extractTopicsFromLines(rawText.split(/\r?\n/));
  collected.push(...lineItems);

  return {
    items: deduplicateAndSortSlots(collected),
    rawText,
  };
}

async function parsePdfBuffer(buffer: ArrayBuffer): Promise<{
  items: ParsedAnnualTopicSlot[];
  rawText: string;
}> {
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  const allLines: string[] = [];
  const allRows: string[][] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();

    interface PositionedText {
      x: number;
      y: number;
      width: number;
      str: string;
    }

    const tokens: PositionedText[] = [];
    for (const item of content.items) {
      if (!('str' in item) || !item.str || !item.str.trim()) continue;
      const transform = (item as any).transform as number[] | undefined;
      const x = transform ? Number(transform[4]) || 0 : 0;
      const y = transform ? Number(transform[5]) || 0 : 0;
      const width = Number((item as any).width) || item.str.length * 4;
      tokens.push({ x, y, width, str: item.str.trim() });
    }

    // Sort top-to-bottom (descending PDF y), then left-to-right (ascending x)
    tokens.sort((a, b) => {
      if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
      return a.x - b.x;
    });

    const groupedLines: PositionedText[][] = [];
    for (const tok of tokens) {
      const lastLine = groupedLines[groupedLines.length - 1];
      if (!lastLine || Math.abs(lastLine[0].y - tok.y) > 3.5) {
        groupedLines.push([tok]);
      } else {
        lastLine.push(tok);
      }
    }

    for (const lineTokens of groupedLines) {
      lineTokens.sort((a, b) => a.x - b.x);
      const cells: string[] = [];
      let currentCell = '';
      let prevEndX: number | null = null;

      for (const tok of lineTokens) {
        if (prevEndX === null) {
          currentCell = tok.str;
        } else {
          const gap = tok.x - prevEndX;
          if (gap > 16) {
            cells.push(currentCell.trim());
            currentCell = tok.str;
          } else {
            currentCell += (gap > 2 ? ' ' : '') + tok.str;
          }
        }
        prevEndX = tok.x + tok.width;
      }
      if (currentCell.trim()) cells.push(currentCell.trim());

      if (cells.length > 0) {
        allRows.push(cells);
        allLines.push(cells.join('\t'));
      }
    }
  }

  const fromTables = extractTopicsFromTableRows(allRows);
  const fromLines = extractTopicsFromLines(allLines);
  const merged = deduplicateAndSortSlots([...fromTables, ...fromLines]);

  return {
    items: merged,
    rawText: allLines.join('\n').trim(),
  };
}

async function parseWithServerAiFallback(params: {
  idToken: string;
  fileName: string;
  mimeType: string;
  className: string;
  subjectName: string;
  rawText?: string;
  base64Data?: string;
}): Promise<ParsedAnnualTopicSlot[]> {
  const res = await fetch('/api/parse-annual-plan-file', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      fileName: params.fileName,
      mimeType: params.mimeType,
      className: params.className,
      subjectName: params.subjectName,
      ...(params.rawText ? { rawText: params.rawText } : {}),
      ...(params.base64Data ? { base64Data: params.base64Data } : {}),
    }),
  });

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson.error || `সার্ভার রেসপন্স ত্রুটি (${res.status})`);
  }

  const json = (await res.json()) as { success?: boolean; items?: ParsedAnnualTopicSlot[] };
  return deduplicateAndSortSlots(Array.isArray(json.items) ? json.items : []);
}

export async function parseAnnualPlanFile(
  file: File,
  context: {
    className: string;
    subjectName: string;
    idToken?: string | null;
  }
): Promise<AnnualPlanFileParseResult> {
  const ext = file.name.trim().split('.').pop()?.toLowerCase() || '';
  const warnings: string[] = [];

  if (ext === 'csv') {
    const text = await file.text();
    const grid = parseCsvGrid(text);
    const items = extractTopicsFromTableRows(grid);
    if (items.length > 0) {
      return { items, source: 'csv', warnings, rawPreviewText: text.slice(0, 600) };
    }
    const lineItems = extractTopicsFromLines(text.split(/\r?\n/));
    return { items: lineItems, source: 'csv', warnings, rawPreviewText: text.slice(0, 600) };
  }

  const buffer = await file.arrayBuffer();

  if (ext === 'xlsx' || ext === 'xlsm') {
    const { items, rawText } = await parseExcelBuffer(buffer);
    if (items.length > 0) {
      return { items, source: 'excel', warnings, rawPreviewText: rawText.slice(0, 600) };
    }
    if (rawText && context.idToken) {
      try {
        const aiItems = await parseWithServerAiFallback({
          idToken: context.idToken,
          fileName: file.name,
          mimeType: 'text/plain',
          className: context.className,
          subjectName: context.subjectName,
          rawText,
        });
        if (aiItems.length > 0) {
          return { items: aiItems, source: 'ai', warnings, rawPreviewText: rawText.slice(0, 600) };
        }
      } catch (err: any) {
        warnings.push(err?.message || 'AI পার্সার চালু করা যায়নি।');
      }
    }
    return {
      items: [],
      source: 'excel',
      warnings: [
        ...warnings,
        'Excel শিটে ক্লাস নং/লেসন নং ও টপিক কলাম পাওয়া যায়নি। কলাম শিরোনাম হিসেবে "Class No" এবং "Topic" ব্যবহার করুন।',
      ],
      rawPreviewText: rawText.slice(0, 600),
    };
  }

  if (ext === 'xls') {
    warnings.push(
      'পুরোনো .xls ফরম্যাট ব্রাউজারে সরাসরি পড়া যায় না — Excel থেকে .xlsx বা .csv হিসেবে সেভ করে আপলোড করলে নির্ভুলভাবে ঘর পূরণ হবে।'
    );
    return { items: [], source: 'excel', warnings };
  }

  if (ext === 'docx') {
    const { items, rawText } = await parseWordDocxBuffer(buffer);
    if (items.length > 0) {
      return { items, source: 'word', warnings, rawPreviewText: rawText.slice(0, 600) };
    }
    if (rawText && context.idToken) {
      try {
        const aiItems = await parseWithServerAiFallback({
          idToken: context.idToken,
          fileName: file.name,
          mimeType: 'text/plain',
          className: context.className,
          subjectName: context.subjectName,
          rawText,
        });
        if (aiItems.length > 0) {
          return { items: aiItems, source: 'ai', warnings, rawPreviewText: rawText.slice(0, 600) };
        }
      } catch (err: any) {
        warnings.push(err?.message || 'AI পার্সার ব্যর্থ হয়েছে।');
      }
    }
    return {
      items: [],
      source: 'word',
      warnings: [
        ...warnings,
        'Word ফাইলে সংখ্যা-ভিত্তিক (যেমন: 1. ... / Class 1: ... / টেবিল) টপিক পাওয়া যায়নি।',
      ],
      rawPreviewText: rawText.slice(0, 600),
    };
  }

  if (ext === 'doc') {
    if (context.idToken) {
      try {
        const aiItems = await parseWithServerAiFallback({
          idToken: context.idToken,
          fileName: file.name,
          mimeType: file.type || 'application/msword',
          className: context.className,
          subjectName: context.subjectName,
          base64Data: arrayBufferToBase64(buffer),
        });
        return { items: aiItems, source: 'ai', warnings };
      } catch (err: any) {
        warnings.push(err?.message || '.doc ফাইল AI দিয়ে পার্স করা যায়নি। অনুগ্রহ করে .docx ফরম্যাটে সেভ করে চেষ্টা করুন।');
      }
    } else {
      warnings.push('পুরোনো .doc ফাইল সরাসরি পার্স করতে .docx হিসেবে সেভ করুন অথবা Admin লগইন নিশ্চিত করুন।');
    }
    return { items: [], source: 'word', warnings };
  }

  if (ext === 'pdf') {
    let rawText = '';
    try {
      const pdfResult = await parsePdfBuffer(buffer);
      rawText = pdfResult.rawText;
      if (pdfResult.items.length > 0) {
        return {
          items: pdfResult.items,
          source: 'pdf',
          warnings,
          rawPreviewText: rawText.slice(0, 600),
        };
      }
    } catch {
      // Fall through to server AI PDF parser
    }

    if (context.idToken) {
      try {
        const aiItems = await parseWithServerAiFallback({
          idToken: context.idToken,
          fileName: file.name,
          mimeType: 'application/pdf',
          className: context.className,
          subjectName: context.subjectName,
          ...(rawText.length > 40 ? { rawText } : { base64Data: arrayBufferToBase64(buffer) }),
        });
        if (aiItems.length > 0) {
          return {
            items: aiItems,
            source: 'ai',
            warnings,
            rawPreviewText: rawText.slice(0, 600),
          };
        }
      } catch (err: any) {
        warnings.push(err?.message || 'PDF ফাইল AI দিয়ে বিশ্লেষণ করা যায়নি।');
      }
    }

    return {
      items: [],
      source: 'pdf',
      warnings: [
        ...warnings,
        'PDF ফাইলের লেখা থেকে সংখ্যা অনুযায়ী টপিক আলাদা করা যায়নি। স্ক্যান করা PDF হলে সক্রিয় ইন্টারনেটসহ আবার চেষ্টা করুন।',
      ],
      rawPreviewText: rawText.slice(0, 600),
    };
  }

  warnings.push('সমর্থিত ফরম্যাট: Word (.docx, .doc), PDF (.pdf), Excel (.xlsx, .xls, .csv)।');
  return { items: [], source: 'word', warnings };
}

export function mergeParsedTopicsIntoPlan(
  existingTopics: AnnualTopicItem[],
  parsedItems: ParsedAnnualTopicSlot[],
  mode: 'merge' | 'replace'
): AnnualTopicItem[] {
  const existingMap = new Map<number, AnnualTopicItem>();
  if (mode === 'merge') {
    for (const item of existingTopics) {
      const num = Math.max(1, Math.round(Number(item.classNumber) || 0));
      if (num >= 1) existingMap.set(num, item);
    }
  }

  const stamp = Date.now().toString(36);
  parsedItems.forEach((parsed, idx) => {
    const num = Math.max(1, Math.min(MAX_ANNUAL_CLASSES, Math.round(parsed.classNumber)));
    const prev = existingMap.get(num);
    existingMap.set(num, {
      id: prev?.id || `top-${stamp}-${num}-${idx}`,
      classNumber: num,
      topic: parsed.topic.trim().slice(0, 300),
      isCompleted: prev?.isCompleted ?? false,
      ...(parsed.date ? { date: parsed.date } : prev?.date ? { date: prev.date } : {}),
      ...(parsed.notes ? { notes: parsed.notes.trim().slice(0, 400) } : prev?.notes ? { notes: prev.notes } : {}),
    });
  });

  return Array.from(existingMap.values())
    .sort((a, b) => a.classNumber - b.classNumber)
    .slice(0, MAX_TOPICS_PER_PLAN);
}
