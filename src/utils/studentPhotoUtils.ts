import { StudentRecord } from '../erp/types';
import { toAsciiDigits } from '../erp/services/documentImportService';

export interface PhotoMatchCandidate {
  studentId: string; // StudentRecord.id (Dexie PK)
  reason: string;
  confidence: 'exact' | 'roll' | 'name' | 'none';
}

export function stripFileExtension(fileName: string): string {
  return (fileName || '').replace(/\.[^/.]+$/, '').trim();
}

export function normalizePhotoKey(raw: string): string {
  return toAsciiDigits(stripFileExtension(raw))
    .toLowerCase()
    .replace(/[\s_.\-/\\]+/g, '')
    .trim();
}

/**
 * Normalizes common school date formats (YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, MM/DD/YY) to YYYY-MM-DD.
 */
export function normalizeImportedDate(raw: string): string {
  const clean = toAsciiDigits(raw || '').trim();
  if (!clean) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = clean.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    let y = Number(dmy[3]);
    if (y < 100) y += y >= 50 ? 1900 : 2000;
    // Assume DD/MM/YYYY unless second token > 12 (then MM/DD/YYYY)
    const day = b > 12 ? b : a;
    const month = b > 12 ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(y).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return clean;
}

/**
 * Resizes and compresses a student/guardian image locally using Canvas so that
 * hundreds of student photos fit comfortably in IndexedDB and render fast in Admit/Result Card PDFs.
 */
export async function processStudentPhotoFile(
  file: File,
  maxWidth = 380,
  maxHeight = 460
): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read image: ${file.name}`));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }

  return new Promise<string>(resolve => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) {
        resolve(dataUrl);
        return;
      }

      const scale = Math.min(1, maxWidth / w, maxHeight / h);
      const targetW = Math.max(60, Math.round(w * scale));
      const targetH = Math.max(60, Math.round(h * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }

      // Fill pure white background so transparent PNGs print cleanly on Admit Cards & ID Cards
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Matches a photo filename (e.g., "2026001.jpg", "STU-101.png", "Class6_A_05.jpg", "05.jpg", "Arafat.jpg")
 * against student records cleanly without false positives.
 */
export function matchPhotoFileNameToStudents(
  fileName: string,
  students: StudentRecord[],
  scopeClass = 'All',
  scopeSection = 'All'
): PhotoMatchCandidate {
  const scoped = students.filter(
    s =>
      (scopeClass === 'All' || s.className === scopeClass) &&
      (scopeSection === 'All' || s.sectionName === scopeSection)
  );
  const pool = scoped.length > 0 ? scoped : students;
  if (pool.length === 0) {
    return { studentId: '', reason: 'No students available', confidence: 'none' };
  }

  const baseRaw = stripFileExtension(fileName);
  const key = normalizePhotoKey(fileName);
  const lowerFile = fileName.trim().toLowerCase();

  // 1. Exact photoFileName reference from Excel import
  const byPhotoRef = pool.find(
    s =>
      s.photoFileName &&
      (s.photoFileName.trim().toLowerCase() === lowerFile ||
        normalizePhotoKey(s.photoFileName) === key)
  );
  if (byPhotoRef) {
    return {
      studentId: byPhotoRef.id,
      reason: `Matched Excel Photo Ref (${byPhotoRef.photoFileName})`,
      confidence: 'exact',
    };
  }

  // 2. Exact Student ID match (e.g. "2026001.jpg" or "STU-101.png")
  const byStudentId = pool.find(s => s.studentId && normalizePhotoKey(s.studentId) === key);
  if (byStudentId) {
    return {
      studentId: byStudentId.id,
      reason: `Student ID: ${byStudentId.studentId}`,
      confidence: 'exact',
    };
  }

  // 3. Exact Admission No or Registration No match
  const byAdm = pool.find(
    s =>
      (s.admissionNo && normalizePhotoKey(s.admissionNo) === key) ||
      (s.registrationNo && normalizePhotoKey(s.registrationNo) === key) ||
      (s.birthRegNo && normalizePhotoKey(s.birthRegNo) === key)
  );
  if (byAdm) {
    return {
      studentId: byAdm.id,
      reason: `Adm/Reg No: ${byAdm.admissionNo}`,
      confidence: 'exact',
    };
  }

  // 4. Class + Roll or Class + Section + Roll encoded in filename (e.g. "class6_a_01.jpg", "6-A-12.png")
  const asciiBase = toAsciiDigits(baseRaw).toLowerCase();
  for (const s of pool) {
    const clsTokens = toAsciiDigits(s.className).toLowerCase().replace(/[^a-z0-9]/g, '');
    const clsNumMatch = toAsciiDigits(s.className).match(/\d+/);
    const rollNum = toAsciiDigits(s.rollNumber).trim().replace(/^0+/, '') || '0';
    if (!rollNum || rollNum === '0') continue;

    const parts = asciiBase.split(/[\s_\-.]+/).filter(Boolean);
    const hasRoll = parts.some(p => p.replace(/^0+/, '') === rollNum || p === `roll${rollNum}`);
    const hasClass =
      parts.some(p => p.replace(/[^a-z0-9]/g, '') === clsTokens) ||
      (clsNumMatch ? parts.includes(clsNumMatch[0]) : false);
    const hasSec = parts.includes(s.sectionName.toLowerCase());

    if (hasClass && hasSec && hasRoll) {
      return {
        studentId: s.id,
        reason: `${s.className} (${s.sectionName}) · Roll ${s.rollNumber}`,
        confidence: 'roll',
      };
    }
  }

  // 5. Numeric-only Roll match (e.g. "01.jpg", "roll_5.jpg") when unique or within scoped class/section
  const rollOnlyMatch = asciiBase.match(/^(?:roll[\s_-]*)?0*(\d{1,5})$/i);
  if (rollOnlyMatch) {
    const rollTarget = rollOnlyMatch[1];
    const rollHits = pool.filter(
      s => (toAsciiDigits(s.rollNumber).trim().replace(/^0+/, '') || '') === rollTarget
    );
    if (rollHits.length === 1) {
      return {
        studentId: rollHits[0].id,
        reason: `Roll ${rollHits[0].rollNumber} (${rollHits[0].className}-${rollHits[0].sectionName})`,
        confidence: 'roll',
      };
    }
  }

  // 6. Unique Student ID substring inside filename (length >= 4 to avoid tiny numeric false positives)
  const idContainedHits = pool.filter(s => {
    const k = normalizePhotoKey(s.studentId);
    return k.length >= 4 && key.includes(k);
  });
  if (idContainedHits.length === 1) {
    return {
      studentId: idContainedHits[0].id,
      reason: `Filename contains ID ${idContainedHits[0].studentId}`,
      confidence: 'exact',
    };
  }

  // 7. Full student name match
  const byName = pool.filter(s => {
    const en = normalizePhotoKey(s.nameEn);
    const bn = normalizePhotoKey(s.nameBn);
    return (en.length >= 4 && (key === en || key.includes(en))) || (bn.length >= 3 && key.includes(bn));
  });
  if (byName.length === 1) {
    return {
      studentId: byName[0].id,
      reason: `Name match: ${byName[0].nameEn}`,
      confidence: 'name',
    };
  }

  return { studentId: '', reason: 'Unmatched — select student manually', confidence: 'none' };
}
