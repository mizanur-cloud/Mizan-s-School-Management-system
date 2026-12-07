import * as XLSX from 'xlsx';
import mammoth from 'mammoth';

export interface ExtractedDocumentResult {
  fileName: string;
  fileType: 'excel' | 'csv' | 'word' | 'pdf' | 'image';
  fileSize: number;
  sheetNames?: string[];
  headers: string[];
  rows: Record<string, string>[];
  rawText?: string;
  previewImageUrl?: string;
  warnings: string[];
}

export async function parseDocumentLocally(file: File, selectedSheet?: string): Promise<ExtractedDocumentResult> {
  const lower = file.name.toLowerCase();
  const warnings: string[] = [];

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: 'array', cellFormula: true });
    const sheetNames = wb.SheetNames;
    const sheetName = selectedSheet && sheetNames.includes(selectedSheet) ? selectedSheet : sheetNames[0];
    const ws = wb.Sheets[sheetName];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });

    const headerRowIndex = matrix.findIndex(r => Array.isArray(r) && r.filter(c => String(c).trim() !== '').length >= 2);
    const actualIdx = headerRowIndex >= 0 ? headerRowIndex : 0;
    const rawHeaders = (matrix[actualIdx] || []) as unknown[];
    const headers = rawHeaders.map((h, i) => String(h || '').trim() || `Column_${i + 1}`);

    const rows: Record<string, string>[] = [];
    for (let i = actualIdx + 1; i < matrix.length; i++) {
      const arr = matrix[i] as unknown[];
      if (!arr || arr.every(c => String(c ?? '').trim() === '')) continue;
      const obj: Record<string, string> = {};
      headers.forEach((h, colIdx) => {
        obj[h] = String(arr[colIdx] ?? '').trim();
      });
      rows.push(obj);
    }

    return {
      fileName: file.name,
      fileType: lower.endsWith('.csv') ? 'csv' : 'excel',
      fileSize: file.size,
      sheetNames,
      headers,
      rows,
      warnings,
    };
  }

  if (lower.endsWith('.docx') || lower.endsWith('.doc')) {
    const buffer = await file.arrayBuffer();
    const htmlRes = await mammoth.convertToHtml({ arrayBuffer: buffer });
    const textRes = await mammoth.extractRawText({ arrayBuffer: buffer });

    // Extract HTML tables if present
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlRes.value, 'text/html');
    const tables = Array.from(doc.querySelectorAll('table'));
    const headers: string[] = [];
    const rows: Record<string, string>[] = [];

    if (tables.length > 0) {
      const trs = Array.from(tables[0].querySelectorAll('tr'));
      if (trs.length > 0) {
        const hdrCells = Array.from(trs[0].querySelectorAll('th,td'));
        hdrCells.forEach((c, idx) => headers.push(c.textContent?.trim() || `Column_${idx + 1}`));
        for (let i = 1; i < trs.length; i++) {
          const cells = Array.from(trs[i].querySelectorAll('td,th'));
          const obj: Record<string, string> = {};
          headers.forEach((h, cIdx) => {
            obj[h] = cells[cIdx]?.textContent?.trim() || '';
          });
          if (Object.values(obj).some(v => v !== '')) rows.push(obj);
        }
      }
    } else {
      warnings.push('No structured table found inside Word file; extracted raw paragraphs instead.');
    }

    return {
      fileName: file.name,
      fileType: 'word',
      fileSize: file.size,
      headers,
      rows,
      rawText: textRes.value,
      warnings,
    };
  }

  if (lower.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const decoded = new TextDecoder('latin1').decode(bytes);
    // Extract readable ASCII/UTF text segments inside PDF streams locally
    const textMatches = [...decoded.matchAll(/\(([^()]{2,200})\)\s*Tj/g)].map(m => m[1]);
    const rawText = textMatches.join(' ').replace(/\\n/g, '\n').trim();
    const blobUrl = URL.createObjectURL(file);

    if (!rawText) {
      warnings.push('Scanned or image-based PDF detected. You can preview the PDF and enter or paste tabular data below.');
    }

    return {
      fileName: file.name,
      fileType: 'pdf',
      fileSize: file.size,
      headers: rawText ? ['Extracted Line'] : [],
      rows: rawText ? rawText.split(/\r?\n/).filter(Boolean).map(line => ({ 'Extracted Line': line })) : [],
      rawText,
      previewImageUrl: blobUrl,
      warnings,
    };
  }

  // Image files (.jpg, .jpeg, .png, .webp)
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  warnings.push('Image loaded locally. Review preview or paste/attach CSV rows if importing tabular records.');

  return {
    fileName: file.name,
    fileType: 'image',
    fileSize: file.size,
    headers: [],
    rows: [],
    previewImageUrl: dataUrl,
    warnings,
  };
}

export function autoMatchColumn(headers: string[], candidates: string[]): string {
  const lowerHeaders = headers.map(h => ({ original: h, norm: h.toLowerCase().trim() }));
  for (const cand of candidates) {
    const found = lowerHeaders.find(h => h.norm === cand || h.norm.includes(cand));
    if (found) return found.original;
  }
  return '';
}
