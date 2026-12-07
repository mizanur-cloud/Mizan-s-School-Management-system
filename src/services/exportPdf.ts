import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { AppState } from './storage';
import { PeriodTiming, SchoolClass, Subject, Teacher, TimetableEntry } from '../types';
import { loadSchoolLogoDataUrl, loadSchoolLogoImage } from './logoAsset';

const BRAND_RGB: [number, number, number] = [20, 83, 67]; // Heritage Forest Emerald #145343
const BENGALI_REGEX = /[\u0980-\u09FF]/;
const CANVAS_FONT_STACK = `'Plus Jakarta Sans', 'SutonnyMJ-Universal', 'Noto Serif Bengali', 'Noto Sans Bengali', sans-serif`;

interface GridSheetData {
  schoolName: string;
  schoolEiin?: string;
  schoolCode?: string;
  academicYear: string;
  principalName?: string;
  title: string;
  subtitle: string;
  metaLine?: string;
  activePeriods: PeriodTiming[];
  rows: {
    day: string;
    cells: {
      primary: string;
      secondary?: string;
      tertiary?: string;
    }[][];
  }[];
}

function sheetContainsBengali(sheet: GridSheetData): boolean {
  const texts = [
    sheet.schoolName,
    sheet.academicYear,
    sheet.principalName || '',
    sheet.title,
    sheet.subtitle,
    sheet.metaLine || '',
    ...sheet.activePeriods.map(p => p.label),
    ...sheet.rows.flatMap(r => [
      r.day,
      ...r.cells.flatMap(cellItems =>
        cellItems.flatMap(item => [item.primary, item.secondary || '', item.tertiary || ''])
      ),
    ]),
  ];
  return texts.some(t => BENGALI_REGEX.test(t));
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  if (!text) return [];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (ctx.measureText(word).width <= maxWidth) {
        current = word;
      } else {
        // Hard break very long tokens
        let chunk = '';
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawFittedLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  weight: string,
  startPx: number,
  minPx: number,
  color: string,
  align: CanvasTextAlign = 'center'
) {
  let size = startPx;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;

  while (size > minPx) {
    ctx.font = `${weight} ${size}px ${CANVAS_FONT_STACK}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 1;
  }
  ctx.font = `${weight} ${size}px ${CANVAS_FONT_STACK}`;

  let output = text;
  if (ctx.measureText(output).width > maxWidth) {
    while (output.length > 1 && ctx.measureText(`${output}…`).width > maxWidth) {
      output = output.slice(0, -1);
    }
    output = `${output}…`;
  }
  ctx.fillText(output, x, y, maxWidth);
}

/**
 * Renders a high-DPI A4 Landscape Grid page via browser's HarfBuzz text shaper so SutonnyMJ / Bengali conjuncts
 * render identically to on-screen typography inside downloaded PDFs.
 */
function renderCanvasGridSheetToPdf(
  doc: jsPDF,
  sheet: GridSheetData,
  pageIndex: number,
  totalPages: number,
  logoImg: HTMLImageElement | null
) {
  const W = 2400;
  const H = 1697; // Exact A4 Landscape ratio (297:210)
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // White paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // Subtle top institutional accent band
  ctx.fillStyle = '#145343';
  ctx.fillRect(88, 64, W - 176, 8);

  // Official school crest on letterhead left
  if (logoImg) {
    ctx.drawImage(logoImg, 108, 86, 144, 144);
  }

  // Letterhead (constrained to avoid overlapping logo & outer margins)
  const maxHeaderW = W - 580;
  drawFittedLine(ctx, sheet.schoolName.toUpperCase(), W / 2, 118, maxHeaderW, '700', 44, 24, '#145343', 'center');
  const eiinCodeParts = [
    sheet.schoolEiin ? `EIIN: ${sheet.schoolEiin}` : '',
    sheet.schoolCode ? `School Code: ${sheet.schoolCode}` : '',
  ].filter(Boolean);
  const sessionInfoLine = [
    `Academic Session: ${sheet.academicYear}`,
    ...eiinCodeParts,
  ].join('  ·  ');

  drawFittedLine(
    ctx,
    sessionInfoLine,
    W / 2,
    162,
    maxHeaderW,
    '500',
    24,
    15,
    '#475569',
    'center'
  );
  drawFittedLine(
    ctx,
    sheet.subtitle ? `${sheet.title}  —  ${sheet.subtitle}` : sheet.title,
    W / 2,
    202,
    maxHeaderW,
    '700',
    32,
    18,
    '#0F172A',
    'center'
  );

  if (sheet.metaLine) {
    drawFittedLine(ctx, sheet.metaLine, W / 2, 236, maxHeaderW, '600', 22, 14, '#145343', 'center');
  }

  // Hairline divider
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(88, 256);
  ctx.lineTo(W - 88, 256);
  ctx.stroke();

  // Grid Geometry
  const tableX = 88;
  const tableY = 278;
  const tableW = W - 176;
  const tableH = H - 410;
  const dayColW = 240;
  const pCount = Math.max(1, sheet.activePeriods.length);
  const colW = (tableW - dayColW) / pCount;
  const headerH = 92;
  const rowCount = Math.max(1, sheet.rows.length);
  const rowH = (tableH - headerH) / rowCount;

  // Table Header
  ctx.fillStyle = '#145343';
  ctx.fillRect(tableX, tableY, tableW, headerH);

  ctx.strokeStyle = '#0F3F33';
  ctx.lineWidth = 2;
  ctx.strokeRect(tableX, tableY, tableW, headerH);

  drawFittedLine(ctx, 'DAY / PERIOD', tableX + dayColW / 2, tableY + headerH / 2, dayColW - 18, '700', 22, 14, '#FFFFFF', 'center');

  sheet.activePeriods.forEach((p, idx) => {
    const cx = tableX + dayColW + idx * colW;
    ctx.beginPath();
    ctx.moveTo(cx, tableY);
    ctx.lineTo(cx, tableY + headerH);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.stroke();

    drawFittedLine(ctx, p.label, cx + colW / 2, tableY + 34, colW - 14, '700', 21, 12, '#FFFFFF', 'center');
    drawFittedLine(ctx, `${p.startTime}–${p.endTime}`, cx + colW / 2, tableY + 66, colW - 14, '500', 17, 11, '#D1FAE5', 'center');
  });

  // Grid Body Rows
  sheet.rows.forEach((row, rIdx) => {
    const ry = tableY + headerH + rIdx * rowH;
    const isAlt = rIdx % 2 === 1;

    // Day Column
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(tableX, ry, dayColW, rowH);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(tableX, ry, dayColW, rowH);

    drawFittedLine(ctx, row.day, tableX + dayColW / 2, ry + rowH / 2, dayColW - 18, '700', 22, 14, '#0F172A', 'center');

    // Period Cells
    row.cells.forEach((cellItems, cIdx) => {
      const cx = tableX + dayColW + cIdx * colW;
      ctx.fillStyle = cellItems.length === 0 ? '#FAFAF9' : isAlt ? '#F8FAFC' : '#FFFFFF';
      ctx.fillRect(cx, ry, colW, rowH);
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx, ry, colW, rowH);

      if (cellItems.length === 0) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = `500 22px ${CANVAS_FONT_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('—', cx + colW / 2, ry + rowH / 2);
        return;
      }

      const buildBlocks = (scale: number) => {
        const blocks: { text: string; font: string; color: string; h: number }[] = [];
        const padWidth = Math.max(40, colW - 22);
        const pSize = Math.max(12, Math.round(19 * scale));
        const sSize = Math.max(11, Math.round(16 * scale));
        const tSize = Math.max(10, Math.round(14 * scale));

        cellItems.forEach((item, itemIdx) => {
          if (itemIdx > 0) {
            blocks.push({
              text: '──────',
              font: `400 12px ${CANVAS_FONT_STACK}`,
              color: '#CBD5E1',
              h: Math.round(13 * scale),
            });
          }
          ctx.font = `700 ${pSize}px ${CANVAS_FONT_STACK}`;
          for (const line of wrapLines(ctx, item.primary, padWidth).slice(0, 2)) {
            blocks.push({
              text: line,
              font: `700 ${pSize}px ${CANVAS_FONT_STACK}`,
              color: '#0F172A',
              h: Math.round(pSize * 1.24),
            });
          }
          if (item.secondary) {
            ctx.font = `600 ${sSize}px ${CANVAS_FONT_STACK}`;
            for (const line of wrapLines(ctx, item.secondary, padWidth).slice(0, 2)) {
              blocks.push({
                text: line,
                font: `600 ${sSize}px ${CANVAS_FONT_STACK}`,
                color: '#145343',
                h: Math.round(sSize * 1.24),
              });
            }
          }
          if (item.tertiary) {
            ctx.font = `500 ${tSize}px ${CANVAS_FONT_STACK}`;
            for (const line of wrapLines(ctx, item.tertiary, padWidth).slice(0, 1)) {
              blocks.push({
                text: line,
                font: `500 ${tSize}px ${CANVAS_FONT_STACK}`,
                color: '#64748B',
                h: Math.round(tSize * 1.25),
              });
            }
          }
        });
        return blocks;
      };

      const scales = cellItems.length > 1 ? [0.84, 0.72, 0.64] : [1.0, 0.88, 0.76];
      let renderedBlocks = buildBlocks(scales[0]);
      for (const sc of scales) {
        const candidate = buildBlocks(sc);
        const totalH = candidate.reduce((acc, b) => acc + b.h, 0);
        renderedBlocks = candidate;
        if (totalH <= rowH - 12) break;
      }

      const totalBlockH = renderedBlocks.reduce((acc, b) => acc + b.h, 0);
      let cursorY = ry + Math.max(6, (rowH - totalBlockH) / 2);

      // Clip strictly inside cell boundary so zero text ever spills out
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx + 3, ry + 3, Math.max(0, colW - 6), Math.max(0, rowH - 6));
      ctx.clip();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const block of renderedBlocks) {
        if (cursorY + block.h > ry + rowH - 4) break;
        ctx.font = block.font;
        ctx.fillStyle = block.color;
        ctx.fillText(block.text, cx + colW / 2, cursorY + block.h / 2, Math.max(20, colW - 14));
        cursorY += block.h;
      }
      ctx.restore();
    });
  });

  // Footer & Signature Line
  const footerY = H - 72;
  drawFittedLine(
    ctx,
    `Generated by MizanSoftIT · ${sheet.schoolName} · Page ${pageIndex + 1} of ${totalPages}`,
    88,
    footerY,
    880,
    '500',
    19,
    12,
    '#64748B',
    'left'
  );

  drawFittedLine(
    ctx,
    'Prepared By: Md. Mizanur Rahman',
    1280,
    footerY,
    520,
    '600',
    19,
    12,
    '#334155',
    'center'
  );

  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(W - 440, footerY - 26);
  ctx.lineTo(W - 88, footerY - 26);
  ctx.stroke();

  drawFittedLine(
    ctx,
    sheet.principalName ? `${sheet.principalName} · Principal` : 'Head of Institution / Principal',
    W - 88,
    footerY,
    460,
    '600',
    19,
    12,
    '#1E293B',
    'right'
  );

  const imgData = canvas.toDataURL('image/png');
  doc.addImage(imgData, 'PNG', 0, 0, 297, 210);
}

function renderVectorGridSheetToPdf(
  doc: jsPDF,
  sheet: GridSheetData,
  pageIndex: number,
  totalPages: number,
  logoDataUrl: string | null
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const printableW = pageWidth - marginX * 2;
  const headerMaxW = pageWidth - 76; // Clears logo on left & symmetric right margin

  // Official school crest on letterhead left
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'JPEG', marginX, 7, 18, 18);
  }

  let cursorY = 12.5;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...BRAND_RGB);
  const schoolLines = doc.splitTextToSize(sheet.schoolName.toUpperCase(), headerMaxW) as string[];
  doc.text(schoolLines.slice(0, 2), pageWidth / 2, cursorY, { align: 'center' });
  cursorY += schoolLines.slice(0, 2).length * 5.2;

  const vecEiinCode = [
    sheet.schoolEiin ? `EIIN: ${sheet.schoolEiin}` : '',
    sheet.schoolCode ? `School Code: ${sheet.schoolCode}` : '',
  ].filter(Boolean);
  const vecSessionLine = [
    `Academic Session: ${sheet.academicYear}`,
    ...vecEiinCode,
  ].join(' · ');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(vecSessionLine, pageWidth / 2, cursorY, {
    align: 'center',
    maxWidth: headerMaxW,
  });
  cursorY += 5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  const fullTitle = sheet.subtitle ? `${sheet.title} — ${sheet.subtitle}` : sheet.title;
  const titleLines = doc.splitTextToSize(fullTitle, headerMaxW) as string[];
  doc.text(titleLines.slice(0, 2), pageWidth / 2, cursorY, { align: 'center' });
  cursorY += titleLines.slice(0, 2).length * 4.6;

  if (sheet.metaLine) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...BRAND_RGB);
    const metaLines = doc.splitTextToSize(sheet.metaLine, headerMaxW) as string[];
    doc.text(metaLines.slice(0, 2), pageWidth / 2, cursorY, { align: 'center' });
    cursorY += metaLines.slice(0, 2).length * 4.2;
  }

  const dividerY = Math.max(28, cursorY);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.5);
  doc.line(marginX, dividerY, pageWidth - marginX, dividerY);

  const head = [
    [
      'Day / Period',
      ...sheet.activePeriods.map(p => `${p.label}\n${p.startTime}-${p.endTime}`),
    ],
  ];

  const body = sheet.rows.map(r => [
    r.day,
    ...r.cells.map(cellItems => {
      if (cellItems.length === 0) return '—';
      return cellItems
        .map(item =>
          [item.primary, item.secondary, item.tertiary].filter(Boolean).join('\n')
        )
        .join('\n—\n');
    }),
  ]);

  const dayColW = 24;
  const pCount = Math.max(1, sheet.activePeriods.length);
  const periodColW = (printableW - dayColW) / pCount;
  const denseGrid = pCount >= 8 || sheet.rows.length >= 6;

  const columnStyles: Record<number, { cellWidth: number; fontStyle?: 'bold'; fillColor?: [number, number, number] }> = {
    0: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: dayColW },
  };
  for (let i = 1; i <= pCount; i++) {
    columnStyles[i] = { cellWidth: periodColW };
  }

  autoTable(doc, {
    startY: dividerY + 3,
    margin: { top: dividerY + 3, right: marginX, bottom: 15, left: marginX },
    tableWidth: printableW,
    head,
    body,
    theme: 'grid',
    styles: {
      overflow: 'linebreak',
      cellWidth: 'wrap',
    },
    headStyles: {
      fillColor: BRAND_RGB,
      textColor: 255,
      fontStyle: 'bold',
      halign: 'center',
      valign: 'middle',
      fontSize: denseGrid ? 7.5 : 8.5,
      cellPadding: denseGrid ? 2 : 2.8,
    },
    bodyStyles: {
      halign: 'center',
      valign: 'middle',
      fontSize: denseGrid ? 7.2 : 8,
      cellPadding: denseGrid ? 2.2 : 3,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Generated by MizanSoftIT · Page ${pageIndex + 1} of ${totalPages}`,
    marginX,
    pageHeight - 7,
    { maxWidth: 105 }
  );
  doc.setTextColor(51, 65, 85);
  doc.text(
    'Prepared By: Md. Mizanur Rahman',
    pageWidth / 2 + 6,
    pageHeight - 7,
    { align: 'center', maxWidth: 74 }
  );
  doc.text(
    sheet.principalName ? `${sheet.principalName} · Principal` : 'Head of Institution / Principal',
    pageWidth - marginX,
    pageHeight - 7,
    { align: 'right', maxWidth: 80 }
  );
}

async function emitGridPdfDocument(sheets: GridSheetData[], fileName: string) {
  if (sheets.length === 0) return;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly
    }
  }

  const [logoImg, logoDataUrl] = await Promise.all([
    loadSchoolLogoImage(),
    loadSchoolLogoDataUrl(),
  ]);

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  sheets.forEach((sheet, idx) => {
    if (idx > 0) doc.addPage();
    if (sheetContainsBengali(sheet)) {
      renderCanvasGridSheetToPdf(doc, sheet, idx, sheets.length, logoImg);
    } else {
      renderVectorGridSheetToPdf(doc, sheet, idx, sheets.length, logoDataUrl);
    }
  });

  doc.save(fileName);
}

function buildClassSectionSheet(
  cls: SchoolClass,
  secName: string,
  roomNumber: string | undefined,
  classTeacherId: string | undefined,
  secEntries: TimetableEntry[],
  state: AppState,
  title: string,
  subjectMap: Map<string, Subject>,
  teacherMap: Map<string, Teacher>
): GridSheetData {
  const activePeriods = state.settings.periodTimings.filter(p => !p.isBreak);
  const ct = classTeacherId ? teacherMap.get(classTeacherId) : undefined;
  return {
    schoolName: state.settings.schoolName,
    schoolEiin: state.settings.schoolEiin,
    schoolCode: state.settings.schoolCode,
    academicYear: state.settings.academicYear,
    principalName: state.settings.principalName,
    title,
    subtitle: `${cls.name} — ${secName}${roomNumber ? ` (${roomNumber})` : ''}`,
    metaLine: ct ? `Class Teacher: ${ct.name} (${ct.initials})` : undefined,
    activePeriods,
    rows: state.settings.workingDays.map(day => ({
      day,
      cells: activePeriods.map(p => {
        const matches = secEntries.filter(e => e.day === day && e.periodIndex === p.periodIndex);
        return matches.map(m => {
          const sub = subjectMap.get(m.subjectId);
          const tch = teacherMap.get(m.teacherId);
          return {
            primary: sub?.name || 'Class',
            secondary: tch?.name || tch?.initials || 'TBA',
            tertiary: m.room ? m.room : undefined,
          };
        });
      }),
    })),
  };
}

function buildTeacherGridSheet(
  teacher: Teacher,
  state: AppState,
  title: string,
  classMap: Map<string, SchoolClass>,
  subjectMap: Map<string, Subject>
): GridSheetData {
  const activePeriods = state.settings.periodTimings.filter(p => !p.isBreak);
  const teacherEntries = state.entries.filter(e => e.teacherId === teacher.id);

  return {
    schoolName: state.settings.schoolName,
    schoolEiin: state.settings.schoolEiin,
    schoolCode: state.settings.schoolCode,
    academicYear: state.settings.academicYear,
    principalName: state.settings.principalName,
    title,
    subtitle: `${teacher.name} (${teacher.initials}) · ${teacher.designation}`,
    activePeriods,
    rows: state.settings.workingDays.map(day => ({
      day,
      cells: activePeriods.map(p => {
        const matches = teacherEntries.filter(e => e.day === day && e.periodIndex === p.periodIndex);
        return matches.map(m => {
          const cls = classMap.get(m.classId);
          const sec = cls?.sections.find(s => s.id === m.sectionId);
          const sub = subjectMap.get(m.subjectId);
          const room = m.room || sec?.roomNumber;
          return {
            primary: sub?.name || 'Subject',
            secondary: `${cls?.name || 'Class'} (${sec?.name || 'Sec'})`,
            tertiary: room ? room : undefined,
          };
        });
      }),
    })),
  };
}

// 1. Export Complete School Routine PDF (Grid View)
export async function exportCompleteSchoolPdf(state: AppState) {
  const subjectMap = new Map(state.subjects.map(s => [s.id, s]));
  const teacherMap = new Map(state.teachers.map(t => [t.id, t]));
  const sheets: GridSheetData[] = [];

  state.classes.forEach(cls => {
    cls.sections.forEach(sec => {
      const secEntries = state.entries.filter(e => e.classId === cls.id && e.sectionId === sec.id);
      sheets.push(
        buildClassSectionSheet(
          cls,
          sec.name,
          sec.roomNumber,
          sec.classTeacherId,
          secEntries,
          state,
          'MASTER CLASS TIMETABLE (GRID VIEW)',
          subjectMap,
          teacherMap
        )
      );
    });
  });

  await emitGridPdfDocument(
    sheets,
    `${state.settings.schoolName.replace(/\s+/g, '_')}_Complete_School_Routine.pdf`
  );
}

// 2. Export Individual Class Routine PDF (Grid View)
export async function exportClassPdf(classId: string, state: AppState) {
  const cls = state.classes.find(c => c.id === classId);
  if (!cls) return;

  const subjectMap = new Map(state.subjects.map(s => [s.id, s]));
  const teacherMap = new Map(state.teachers.map(t => [t.id, t]));

  const sheets: GridSheetData[] = cls.sections.map(sec => {
    const secEntries = state.entries.filter(e => e.classId === cls.id && e.sectionId === sec.id);
    return buildClassSectionSheet(
      cls,
      sec.name,
      sec.roomNumber,
      sec.classTeacherId,
      secEntries,
      state,
      `WEEKLY ROUTINE — ${cls.name.toUpperCase()}`,
      subjectMap,
      teacherMap
    );
  });

  await emitGridPdfDocument(sheets, `${cls.name.replace(/\s+/g, '_')}_Weekly_Routine.pdf`);
}

// 3. Export Individual Section Routine PDF (Grid View)
export async function exportSectionPdf(classId: string, sectionId: string, state: AppState) {
  const cls = state.classes.find(c => c.id === classId);
  const sec = cls?.sections.find(s => s.id === sectionId);
  if (!cls || !sec) return;

  const subjectMap = new Map(state.subjects.map(s => [s.id, s]));
  const teacherMap = new Map(state.teachers.map(t => [t.id, t]));
  const secEntries = state.entries.filter(e => e.classId === cls.id && e.sectionId === sec.id);

  const sheet = buildClassSectionSheet(
    cls,
    sec.name,
    sec.roomNumber,
    sec.classTeacherId,
    secEntries,
    state,
    'WEEKLY CLASS TIMETABLE',
    subjectMap,
    teacherMap
  );

  await emitGridPdfDocument(
    [sheet],
    `${cls.name.replace(/\s+/g, '_')}_${sec.name.replace(/\s+/g, '_')}_Routine.pdf`
  );
}

// 4. Export Individual Teacher Routine PDF (Landscape Grid View)
export async function exportTeacherPdf(teacherId: string, state: AppState) {
  const teacher = state.teachers.find(t => t.id === teacherId);
  if (!teacher) return;

  const classMap = new Map(state.classes.map(c => [c.id, c]));
  const subjectMap = new Map(state.subjects.map(s => [s.id, s]));

  const sheet = buildTeacherGridSheet(
    teacher,
    state,
    'TEACHER WEEKLY TIMETABLE (GRID VIEW)',
    classMap,
    subjectMap
  );

  await emitGridPdfDocument([sheet], `${teacher.name.replace(/\s+/g, '_')}_Grid_Routine.pdf`);
}

// 5. Export All Teachers' Combined Routine PDF (Landscape Grid View per teacher)
export async function exportAllTeachersPdf(state: AppState) {
  const classMap = new Map(state.classes.map(c => [c.id, c]));
  const subjectMap = new Map(state.subjects.map(s => [s.id, s]));

  const sheets: GridSheetData[] = state.teachers.map(teacher =>
    buildTeacherGridSheet(
      teacher,
      state,
      'FACULTY WEEKLY TEACHING GRID',
      classMap,
      subjectMap
    )
  );

  await emitGridPdfDocument(
    sheets,
    `${state.settings.schoolName.replace(/\s+/g, '_')}_All_Teachers_Grid_Routine.pdf`
  );
}
