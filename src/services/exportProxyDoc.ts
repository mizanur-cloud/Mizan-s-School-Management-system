import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { saveAs } from 'file-saver';
import ExcelJS from 'exceljs';
import { ProxyPlanResult } from './proxyGenerator';
import { ProxyLogEntry, SchoolSettings, Teacher } from '../types';
import { loadSchoolLogoBytes, loadSchoolLogoDataUrl, loadSchoolLogoImage } from './logoAsset';
import { addWorksheetFromRecords, sanitizeSpreadsheetCell } from './exportExcel';

const BENGALI_REGEX = /[\u0980-\u09FF]/;
const CANVAS_FONT_STACK = `'Plus Jakarta Sans', 'SutonnyMJ-Universal', 'Noto Serif Bengali', 'Noto Sans Bengali', sans-serif`;

const DOC_FONT_CONFIG = {
  ascii: 'Calibri',
  hAnsi: 'Calibri',
  cs: 'SutonnyMJ',
  eastAsia: 'Noto Serif Bengali',
};

const safeFilenamePrefix = (name: string | undefined) =>
  (name || 'School').replace(/[^a-zA-Z0-9_-]+/g, '_');

const BORDER_STYLE = {
  style: BorderStyle.SINGLE,
  size: 1,
  color: 'CCCCCC',
};

const CELL_BORDERS = {
  top: BORDER_STYLE,
  bottom: BORDER_STYLE,
  left: BORDER_STYLE,
  right: BORDER_STYLE,
};

function wrapCanvasLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  if (!text) return [];
  const words = text.trim().split(/\s+/);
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

function drawFittedCanvasLine(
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

function drawClippedTableCell(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  w: number,
  h: number,
  font: string,
  lineHeight: number,
  color: string,
  align: CanvasTextAlign = 'left'
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 2, y + 2, Math.max(0, w - 4), Math.max(0, h - 4));
  ctx.clip();

  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';

  const padX = 10;
  const maxW = Math.max(16, w - padX * 2);
  const totalH = lines.length * lineHeight;
  const startY = y + Math.max(4, (h - totalH) / 2) + lineHeight / 2;
  const drawX = align === 'center' ? x + w / 2 : align === 'right' ? x + w - padX : x + padX;

  lines.forEach((line, idx) => {
    ctx.fillText(line, drawX, startY + idx * lineHeight, maxW);
  });

  ctx.restore();
}

function renderCanvasProxyPdf(
  doc: jsPDF,
  plan: ProxyPlanResult,
  settings: SchoolSettings,
  absentNames: string,
  logoImg: HTMLImageElement | null
) {
  const W = 1654;
  const H = 2339; // Exact A4 Portrait 210:297 ratio
  const marginX = 77;
  const tableW = W - marginX * 2; // 1500px
  const colWidths = [150, 175, 220, 235, 235, 235, 250];
  const headers = ['Period', 'Time', 'Class & Sec', 'Subject', 'Absent Teacher', 'Assigned Proxy Teacher', 'Match Note'];
  const headerH = 56;
  const footerReserve = 120;

  const rowsData = plan.assignments.map(a => [
    a.periodLabel,
    a.periodTime,
    `${a.className} (${a.sectionName})`,
    a.subjectName,
    a.absentTeacherName,
    a.substituteTeacherName || '— Unassigned —',
    a.matchReason || '',
  ]);

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = W;
  measureCanvas.height = H;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return;

  const datePrefix = plan.date ? `Date: ${plan.date} (${plan.day})` : `Day: ${plan.day}`;
  mctx.font = `500 22px ${CANVAS_FONT_STACK}`;
  const absentWrapped = wrapCanvasLines(
    mctx,
    `${datePrefix}   |   Absent Faculty: ${absentNames || 'None'}`,
    tableW
  );
  const statsLine = `Total Affected Classes: ${plan.totalAbsentClasses}   |   Assigned: ${plan.assignedCount}   |   Unassigned: ${plan.unassignedCount}`;

  // Pre-measure every row height with wrapped text
  const cellFont = `500 19px ${CANVAS_FONT_STACK}`;
  const lineH = 26;
  mctx.font = cellFont;
  const measuredRows = rowsData.map(cols => {
    const wrappedCols = cols.map((text, cIdx) =>
      wrapCanvasLines(mctx, text, Math.max(30, colWidths[cIdx] - 20))
    );
    const maxLines = Math.max(1, ...wrappedCols.map(l => l.length));
    const rowH = Math.max(54, maxLines * lineH + 22);
    return { wrappedCols, rowH };
  });

  // Paginate cleanly
  const headerBottomY = 260 + absentWrapped.length * 30 + 36;
  const pages: { rows: typeof measuredRows; showHeader: boolean }[] = [];
  let currentRows: typeof measuredRows = [];
  let cursorY = headerBottomY + headerH;

  measuredRows.forEach(row => {
    const isFirstPage = pages.length === 0;
    const limitY = H - footerReserve;
    if (currentRows.length > 0 && cursorY + row.rowH > limitY) {
      pages.push({ rows: currentRows, showHeader: isFirstPage });
      currentRows = [row];
      cursorY = 120 + headerH + row.rowH;
    } else {
      currentRows.push(row);
      cursorY += row.rowH;
    }
  });
  if (currentRows.length > 0 || pages.length === 0) {
    pages.push({ rows: currentRows, showHeader: pages.length === 0 });
  }

  pages.forEach((page, pIdx) => {
    if (pIdx > 0) doc.addPage();
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    let y = 72;
    if (page.showHeader) {
      if (logoImg) {
        ctx.drawImage(logoImg, marginX, 64, 128, 128);
      }
      const headerMaxW = W - 440;
      drawFittedCanvasLine(ctx, settings.schoolName.toUpperCase(), W / 2, 92, headerMaxW, '700', 36, 22, '#1E3A8A', 'center');
      const eiinCodeParts = [
        settings.schoolEiin ? `EIIN: ${settings.schoolEiin}` : '',
        settings.schoolCode ? `School Code: ${settings.schoolCode}` : '',
      ].filter(Boolean);
      const subHeaderLine = [
        `Academic Year: ${settings.academicYear}`,
        settings.schoolAddress,
        ...eiinCodeParts,
      ]
        .filter(Boolean)
        .join(' • ');

      drawFittedCanvasLine(
        ctx,
        subHeaderLine,
        W / 2,
        134,
        headerMaxW,
        '500',
        20,
        13,
        '#475569',
        'center'
      );
      drawFittedCanvasLine(
        ctx,
        'DAILY PROXY & SUBSTITUTE CLASS ROUTINE',
        W / 2,
        178,
        headerMaxW,
        '700',
        28,
        18,
        '#B91C1C',
        'center'
      );

      let metaY = 232;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#0F172A';
      ctx.font = `500 21px ${CANVAS_FONT_STACK}`;
      absentWrapped.forEach(line => {
        ctx.fillText(line, marginX, metaY, tableW);
        metaY += 30;
      });
      ctx.fillText(statsLine, marginX, metaY, tableW);
      metaY += 22;

      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(marginX, metaY);
      ctx.lineTo(W - marginX, metaY);
      ctx.stroke();

      y = metaY + 22;
    } else {
      drawFittedCanvasLine(
        ctx,
        `${settings.schoolName} — Proxy Routine (Cont.)`,
        marginX,
        78,
        tableW,
        '700',
        22,
        16,
        '#1E3A8A',
        'left'
      );
      y = 116;
    }

    // Draw Table Header
    let cx = marginX;
    headers.forEach((hText, cIdx) => {
      const cw = colWidths[cIdx];
      ctx.fillStyle = '#1E3A8A';
      ctx.fillRect(cx, y, cw, headerH);
      ctx.strokeStyle = '#1E3A8A';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx, y, cw, headerH);
      drawFittedCanvasLine(ctx, hText, cx + cw / 2, y + headerH / 2, cw - 12, '700', 19, 13, '#FFFFFF', 'center');
      cx += cw;
    });
    y += headerH;

    // Draw Table Rows
    page.rows.forEach((row, rIdx) => {
      const bg = rIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      let rx = marginX;
      row.wrappedCols.forEach((lines, cIdx) => {
        const cw = colWidths[cIdx];
        ctx.fillStyle = bg;
        ctx.fillRect(rx, y, cw, row.rowH);
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(rx, y, cw, row.rowH);

        const align: CanvasTextAlign = cIdx <= 2 ? 'center' : 'left';
        const color = cIdx === 4 ? '#991B1B' : cIdx === 5 ? '#1E3A8A' : '#0F172A';
        const weight = cIdx === 0 || cIdx === 5 ? '700' : '500';
        drawClippedTableCell(
          ctx,
          lines,
          rx,
          y,
          cw,
          row.rowH,
          `${weight} 19px ${CANVAS_FONT_STACK}`,
          lineH,
          color,
          align
        );
        rx += cw;
      });
      y += row.rowH;
    });

    // Signatures on last page if space remains
    const isLastPage = pIdx === pages.length - 1;
    if (isLastPage) {
      if (y > H - 240) {
        // Render footer first on this page, then add clean signature page
        drawFittedCanvasLine(
          ctx,
          `Generated by MizanSoftIT · Prepared By: Md. Mizanur Rahman · Page ${pIdx + 1}`,
          marginX,
          H - 54,
          tableW,
          '500',
          16,
          12,
          '#64748B',
          'left'
        );
        doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297);

        doc.addPage();
        const sigCanvas = document.createElement('canvas');
        sigCanvas.width = W;
        sigCanvas.height = H;
        const sctx = sigCanvas.getContext('2d');
        if (sctx) {
          sctx.fillStyle = '#FFFFFF';
          sctx.fillRect(0, 0, W, H);
          drawProxySignaturesCanvas(sctx, settings, marginX, W - marginX, 180, H);
          doc.addImage(sigCanvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297);
        }
        return;
      }
      drawProxySignaturesCanvas(ctx, settings, marginX, W - marginX, y + 110, H, pIdx + 1, pages.length);
    } else {
      drawFittedCanvasLine(
        ctx,
        `Generated by MizanSoftIT · Prepared By: Md. Mizanur Rahman · Page ${pIdx + 1} of ${pages.length}`,
        marginX,
        H - 54,
        tableW,
        '500',
        16,
        12,
        '#64748B',
        'left'
      );
    }

    doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297);
  });
}

function drawProxySignaturesCanvas(
  ctx: CanvasRenderingContext2D,
  settings: SchoolSettings,
  leftX: number,
  rightX: number,
  sigY: number,
  H: number,
  pageNum?: number,
  totalPages?: number
) {
  drawFittedCanvasLine(ctx, 'Prepared By:', leftX, sigY, 500, '600', 20, 14, '#334155', 'left');
  drawFittedCanvasLine(ctx, 'Md. Mizanur Rahman', leftX, sigY + 34, 500, '700', 20, 14, '#0F172A', 'left');

  drawFittedCanvasLine(ctx, 'Approved By:', rightX, sigY, 640, '600', 20, 14, '#334155', 'right');
  drawFittedCanvasLine(
    ctx,
    settings.principalName || 'Principal',
    rightX,
    sigY + 34,
    640,
    '700',
    20,
    14,
    '#0F172A',
    'right'
  );
  drawFittedCanvasLine(ctx, settings.schoolName, rightX, sigY + 66, 640, '500', 18, 13, '#475569', 'right');

  const pageLabel =
    pageNum && totalPages ? ` · Page ${pageNum} of ${totalPages}` : '';
  drawFittedCanvasLine(
    ctx,
    `Generated by MizanSoftIT · Official Notice${pageLabel}`,
    leftX,
    H - 54,
    rightX - leftX,
    '600',
    16,
    12,
    '#64748B',
    'left'
  );
}

// 1. Export Proxy Routine in PDF
export async function exportProxyPdf(plan: ProxyPlanResult, settings: SchoolSettings, teachers: Teacher[]) {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly
    }
  }

  const teacherMap = new Map(teachers.map(t => [t.id, t]));
  const absentNames = plan.absentTeacherIds
    .map(id => teacherMap.get(id)?.name || id)
    .join(', ');

  const allText = [
    settings.schoolName,
    settings.schoolAddress,
    settings.principalName || '',
    plan.date || '',
    plan.day,
    absentNames,
    ...plan.assignments.flatMap(a => [
      a.periodLabel,
      a.periodTime,
      a.className,
      a.sectionName,
      a.subjectName,
      a.absentTeacherName,
      a.substituteTeacherName || '',
      a.matchReason || '',
    ]),
  ];

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  if (allText.some(t => BENGALI_REGEX.test(t))) {
    const logoImg = await loadSchoolLogoImage();
    renderCanvasProxyPdf(doc, plan, settings, absentNames, logoImg);
    doc.save(`${safeFilenamePrefix(settings.schoolName)}_Proxy_Routine_${safeFilenamePrefix(plan.date || plan.day)}.pdf`);
    return;
  }

  const logoDataUrl = await loadSchoolLogoDataUrl();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const printableW = pageWidth - marginX * 2; // 186mm on A4 Portrait
  const headerMaxW = pageWidth - 68; // Symmetric clearance from left logo

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'JPEG', marginX, 8, 17, 17);
  }

  let cursorY = 13;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(30, 58, 138);
  const schoolLines = doc.splitTextToSize(settings.schoolName.toUpperCase(), headerMaxW) as string[];
  doc.text(schoolLines.slice(0, 2), pageWidth / 2, cursorY, { align: 'center' });
  cursorY += schoolLines.slice(0, 2).length * 5.2;

  const vecEiinCode = [
    settings.schoolEiin ? `EIIN: ${settings.schoolEiin}` : '',
    settings.schoolCode ? `School Code: ${settings.schoolCode}` : '',
  ].filter(Boolean);
  const vecSubLine = [
    `Academic Year: ${settings.academicYear}`,
    settings.schoolAddress,
    ...vecEiinCode,
  ]
    .filter(Boolean)
    .join(' • ');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(71, 85, 105);
  const addressLines = doc.splitTextToSize(vecSubLine, headerMaxW) as string[];
  doc.text(addressLines.slice(0, 2), pageWidth / 2, cursorY, { align: 'center' });
  cursorY += addressLines.slice(0, 2).length * 4.5 + 1;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(185, 28, 28);
  doc.text('DAILY PROXY & SUBSTITUTE CLASS ROUTINE', pageWidth / 2, cursorY, {
    align: 'center',
    maxWidth: headerMaxW,
  });
  cursorY += 6.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  const datePrefix = plan.date ? `Date: ${plan.date} (${plan.day})` : `Day: ${plan.day}`;
  const absentLines = doc.splitTextToSize(
    `${datePrefix}   |   Absent Faculty: ${absentNames || 'None'}`,
    printableW
  ) as string[];
  doc.text(absentLines, marginX, cursorY);
  cursorY += absentLines.length * 4.2;

  const statsLines = doc.splitTextToSize(
    `Total Affected Classes: ${plan.totalAbsentClasses}   |   Assigned: ${plan.assignedCount}   |   Unassigned: ${plan.unassignedCount}`,
    printableW
  ) as string[];
  doc.text(statsLines, marginX, cursorY);
  cursorY += statsLines.length * 4.2;

  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  const startTableY = cursorY + 3;

  // Table (7 columns strictly totaling 186mm)
  const head = [['Period', 'Time', 'Class & Sec', 'Subject', 'Absent Teacher', 'Assigned Proxy Teacher', 'Match Note']];
  const body = plan.assignments.map(a => [
    a.periodLabel,
    a.periodTime,
    `${a.className} (${a.sectionName})`,
    a.subjectName,
    a.absentTeacherName,
    a.substituteTeacherName || '— Unassigned —',
    a.matchReason,
  ]);

  autoTable(doc, {
    startY: startTableY,
    margin: { top: 14, right: marginX, bottom: 18, left: marginX },
    tableWidth: printableW,
    head,
    body,
    theme: 'grid',
    styles: {
      overflow: 'linebreak',
      cellWidth: 'wrap',
    },
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: 255,
      fontStyle: 'bold',
      fontSize: 8,
      cellPadding: 2.3,
    },
    bodyStyles: {
      fontSize: 7.8,
      cellPadding: 2.3,
      valign: 'middle',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 18, halign: 'center' },
      1: { cellWidth: 23, halign: 'center' },
      2: { cellWidth: 26, halign: 'center' },
      3: { cellWidth: 28 },
      4: { cellWidth: 29 },
      5: { cellWidth: 30 },
      6: { cellWidth: 32 },
    },
  });

  // Principal Signature Block at bottom
  let finalY = (doc as any).lastAutoTable?.finalY || 180;
  if (finalY > pageHeight - 44) {
    doc.addPage();
    finalY = 20;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);

  doc.text('Prepared By:', marginX + 2, finalY + 20);
  doc.setFont('helvetica', 'bold');
  doc.text('Md. Mizanur Rahman', marginX + 2, finalY + 25);
  doc.setFont('helvetica', 'normal');

  doc.text('Approved By:', pageWidth - marginX, finalY + 20, { align: 'right', maxWidth: 82 });
  doc.text(`${settings.principalName || 'Principal'}`, pageWidth - marginX, finalY + 25, {
    align: 'right',
    maxWidth: 82,
  });
  doc.text(settings.schoolName, pageWidth - marginX, finalY + 29.5, {
    align: 'right',
    maxWidth: 82,
  });

  // Footer
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Generated by MizanSoftIT • Official Notice', marginX, pageHeight - 8, {
    maxWidth: printableW,
  });

  doc.save(`${safeFilenamePrefix(settings.schoolName)}_Proxy_Routine_${safeFilenamePrefix(plan.date || plan.day)}.pdf`);
}

// 2. Export Proxy Routine in Word (.docx)
export async function exportProxyDocx(plan: ProxyPlanResult, settings: SchoolSettings, teachers: Teacher[]) {
  const logoBytes = await loadSchoolLogoBytes();
  const teacherMap = new Map(teachers.map(t => [t.id, t]));
  const absentNames = plan.absentTeacherIds
    .map(id => teacherMap.get(id)?.name || id)
    .join(', ');

  const headerParagraphs: Paragraph[] = [
    ...(logoBytes
      ? [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 50 },
            children: [
              new ImageRun({
                type: 'jpg',
                data: logoBytes,
                transformation: { width: 52, height: 52 },
                altText: {
                  name: 'SchoolLogo',
                  description: 'Icon Dreams School & College Logo',
                  title: 'Icon Dreams School & College Logo',
                },
              }),
            ],
          }),
        ]
      : []),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: settings.schoolName.toUpperCase(),
          bold: true,
          size: 30,
          color: '1E3A8A',
          font: DOC_FONT_CONFIG,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: [
            `ACADEMIC YEAR: ${settings.academicYear}`,
            settings.schoolAddress,
            settings.schoolEiin ? `EIIN: ${settings.schoolEiin}` : '',
            settings.schoolCode ? `School Code: ${settings.schoolCode}` : '',
          ]
            .filter(Boolean)
            .join(' • '),
          bold: false,
          size: 18,
          color: '475569',
          font: DOC_FONT_CONFIG,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: `DAILY PROXY & SUBSTITUTE CLASS ROUTINE (${plan.date ? `${plan.date} - ` : ''}${plan.day.toUpperCase()})`,
          bold: true,
          size: 22,
          color: 'B91C1C',
          font: DOC_FONT_CONFIG,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 120 },
      children: [
        ...(plan.date
          ? [
              new TextRun({ text: 'Date: ', bold: true, size: 19, font: DOC_FONT_CONFIG }),
              new TextRun({ text: `${plan.date}  |  `, size: 19, font: DOC_FONT_CONFIG }),
            ]
          : []),
        new TextRun({ text: 'Day: ', bold: true, size: 19, font: DOC_FONT_CONFIG }),
        new TextRun({ text: `${plan.day}  |  `, size: 19, font: DOC_FONT_CONFIG }),
        new TextRun({ text: 'Absent Teacher(s): ', bold: true, size: 19, font: DOC_FONT_CONFIG }),
        new TextRun({ text: `${absentNames || 'None'}  |  `, size: 19, font: DOC_FONT_CONFIG }),
        new TextRun({ text: 'Assigned: ', bold: true, size: 19, font: DOC_FONT_CONFIG }),
        new TextRun({ text: `${plan.assignedCount}/${plan.totalAbsentClasses} classes`, size: 19, font: DOC_FONT_CONFIG }),
      ],
    }),
  ];

  // A4 Portrait (11906 DXA) with 640px margins => 10626 DXA printable; total widths = 10400 DXA
  const colWidths = [1200, 1450, 1650, 1950, 1950, 2200];

  const headerRow = new TableRow({
    tableHeader: true,
    children: [
      new TableCell({
        width: { size: colWidths[0], type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        shading: { type: ShadingType.CLEAR, fill: '1E3A8A' },
        borders: CELL_BORDERS,
        children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'PERIOD', bold: true, color: 'FFFFFF', size: 16, font: DOC_FONT_CONFIG })] })],
      }),
      new TableCell({
        width: { size: colWidths[1], type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        shading: { type: ShadingType.CLEAR, fill: '1E3A8A' },
        borders: CELL_BORDERS,
        children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'TIME', bold: true, color: 'FFFFFF', size: 16, font: DOC_FONT_CONFIG })] })],
      }),
      new TableCell({
        width: { size: colWidths[2], type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        shading: { type: ShadingType.CLEAR, fill: '1E3A8A' },
        borders: CELL_BORDERS,
        children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'CLASS & SEC', bold: true, color: 'FFFFFF', size: 16, font: DOC_FONT_CONFIG })] })],
      }),
      new TableCell({
        width: { size: colWidths[3], type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        shading: { type: ShadingType.CLEAR, fill: '1E3A8A' },
        borders: CELL_BORDERS,
        children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'SUBJECT', bold: true, color: 'FFFFFF', size: 16, font: DOC_FONT_CONFIG })] })],
      }),
      new TableCell({
        width: { size: colWidths[4], type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        shading: { type: ShadingType.CLEAR, fill: '1E3A8A' },
        borders: CELL_BORDERS,
        children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'ABSENT TEACHER', bold: true, color: 'FFFFFF', size: 16, font: DOC_FONT_CONFIG })] })],
      }),
      new TableCell({
        width: { size: colWidths[5], type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        shading: { type: ShadingType.CLEAR, fill: '1E3A8A' },
        borders: CELL_BORDERS,
        children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'PROXY TEACHER', bold: true, color: 'FFFFFF', size: 16, font: DOC_FONT_CONFIG })] })],
      }),
    ],
  });

  const dataRows = plan.assignments.map((a, idx) => {
    const rowBg = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
    return new TableRow({
      children: [
        new TableCell({
          width: { size: colWidths[0], type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: rowBg },
          borders: CELL_BORDERS,
          children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: a.periodLabel, bold: true, size: 16, font: DOC_FONT_CONFIG })] })],
        }),
        new TableCell({
          width: { size: colWidths[1], type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: rowBg },
          borders: CELL_BORDERS,
          children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: a.periodTime, size: 15, font: DOC_FONT_CONFIG })] })],
        }),
        new TableCell({
          width: { size: colWidths[2], type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: rowBg },
          borders: CELL_BORDERS,
          children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${a.className} (${a.sectionName})`, bold: true, size: 16, font: DOC_FONT_CONFIG })] })],
        }),
        new TableCell({
          width: { size: colWidths[3], type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: rowBg },
          borders: CELL_BORDERS,
          children: [new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: a.subjectName, size: 16, font: DOC_FONT_CONFIG })] })],
        }),
        new TableCell({
          width: { size: colWidths[4], type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: rowBg },
          borders: CELL_BORDERS,
          children: [new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: a.absentTeacherName, size: 16, color: '991B1B', font: DOC_FONT_CONFIG })] })],
        }),
        new TableCell({
          width: { size: colWidths[5], type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: { type: ShadingType.CLEAR, fill: rowBg },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.LEFT,
              children: [
                new TextRun({ text: a.substituteTeacherName || 'Unassigned', bold: true, size: 16, color: '1E3A8A', font: DOC_FONT_CONFIG }),
              ],
            }),
            new Paragraph({
              alignment: AlignmentType.LEFT,
              children: [new TextRun({ text: `(${a.matchReason})`, size: 13, color: '64748B', font: DOC_FONT_CONFIG })],
            }),
          ],
        }),
      ],
    });
  });

  const table = new Table({
    layout: TableLayoutType.FIXED,
    columnWidths: colWidths,
    width: { size: colWidths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    rows: [headerRow, ...dataRows],
  });

  const footerParagraphs: Paragraph[] = [
    new Paragraph({ spacing: { before: 180, after: 40 } }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { after: 40 },
      children: [
        new TextRun({
          text: `Approved By: ${settings.principalName || 'Principal'} · ${settings.schoolName}`,
          bold: true,
          size: 18,
          color: '334155',
          font: DOC_FONT_CONFIG,
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.LEFT,
      children: [
        new TextRun({
          text: 'Prepared By: Md. Mizanur Rahman',
          bold: true,
          size: 17,
          color: '334155',
          font: DOC_FONT_CONFIG,
        }),
        new TextRun({
          text: '   |   Generated by MizanSoftIT',
          bold: true,
          size: 17,
          color: '145343',
          font: DOC_FONT_CONFIG,
        }),
      ],
    }),
  ];

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906,
              height: 16838,
              orientation: PageOrientation.PORTRAIT,
            },
            margin: {
              top: 640,
              bottom: 640,
              left: 640,
              right: 640,
            },
          },
        },
        children: [...headerParagraphs, table, ...footerParagraphs],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, `${safeFilenamePrefix(settings.schoolName)}_Proxy_Routine_${safeFilenamePrefix(plan.date || plan.day)}.docx`);
}

export interface ProxyTeacherReportSummaryRow {
  teacherId: string;
  teacherName: string;
  initials: string;
  totalProxyCount: number;
  completedCount: number;
  cancelledCount: number;
  datesCount: number;
}

function renderCanvasProxyReportPdf(
  doc: jsPDF,
  params: {
    logs: ProxyLogEntry[];
    teacherSummaryRows: ProxyTeacherReportSummaryRow[];
    filterLabel: string;
    settings: SchoolSettings;
    kpis: {
      totalProxy: number;
      todayProxy: number;
      mostActiveName: string;
      teachersInvolved: number;
    };
  },
  logoImg: HTMLImageElement | null
) {
  const { logs, teacherSummaryRows, filterLabel, settings, kpis } = params;
  const W = 2400;
  const H = 1697; // Exact A4 Landscape 297:210
  const marginX = 80;
  const tableW = W - marginX * 2; // 2240px

  const logColWidths = [165, 135, 250, 250, 280, 300, 300, 170, 390]; // sum = 2240
  const logHeaders = ['Date', 'Day', 'Period & Time', 'Class & Section', 'Subject', 'Absent Teacher', 'Proxy Teacher', 'Status', 'Assigned By'];

  const sumColWidths = [680, 240, 340, 320, 320, 340]; // sum = 2240
  const sumHeaders = ['Teacher Name', 'Initials', 'Active/Assigned Proxy', 'Completed', 'Cancelled', 'Distinct Dates'];

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = W;
  measureCanvas.height = H;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return;

  mctx.font = `500 20px ${CANVAS_FONT_STACK}`;
  const filterWrapped = wrapCanvasLines(
    mctx,
    `Filter: ${filterLabel}   |   Total Proxy: ${kpis.totalProxy}   |   Today: ${kpis.todayProxy}   |   Teachers Involved: ${kpis.teachersInvolved}   |   Most Active: ${kpis.mostActiveName}`,
    tableW
  );

  const cellFont = `500 18px ${CANVAS_FONT_STACK}`;
  const lineH = 24;
  mctx.font = cellFont;

  const measuredLogRows = logs.map(l => {
    const vals = [
      l.date,
      l.day,
      `${l.periodLabel} (${l.periodTime})`,
      `${l.className} (${l.sectionName})`,
      l.subjectName,
      l.absentTeacherName,
      l.proxyTeacherName,
      l.status.toUpperCase(),
      l.assignedByName,
    ];
    const wrappedCols = vals.map((v, idx) =>
      wrapCanvasLines(mctx, v, Math.max(30, logColWidths[idx] - 18))
    );
    const maxLines = Math.max(1, ...wrappedCols.map(x => x.length));
    return { wrappedCols, rowH: Math.max(46, maxLines * lineH + 18) };
  });

  const measuredSumRows = teacherSummaryRows.map(r => {
    const vals = [
      r.teacherName,
      r.initials,
      String(r.totalProxyCount),
      String(r.completedCount),
      String(r.cancelledCount),
      String(r.datesCount),
    ];
    const wrappedCols = vals.map((v, idx) =>
      wrapCanvasLines(mctx, v, Math.max(30, sumColWidths[idx] - 18))
    );
    const maxLines = Math.max(1, ...wrappedCols.map(x => x.length));
    return { wrappedCols, rowH: Math.max(44, maxLines * lineH + 16) };
  });

  // Render pages cleanly
  type BlockAction =
    | { kind: 'logHeader'; y: number }
    | { kind: 'logRow'; row: (typeof measuredLogRows)[number]; rIdx: number; y: number }
    | { kind: 'sumTitle'; y: number }
    | { kind: 'sumHeader'; y: number }
    | { kind: 'sumRow'; row: (typeof measuredSumRows)[number]; rIdx: number; y: number };

  const pages: { actions: BlockAction[]; showMainBanner: boolean }[] = [];
  const headerH = 50;
  const firstPageStartY = 230 + filterWrapped.length * 28 + 20;
  const nextPageStartY = 115;
  const bottomLimit = H - 86;

  let currentActions: BlockAction[] = [];
  let y = firstPageStartY;
  let isFirst = true;

  const flushPage = () => {
    pages.push({ actions: currentActions, showMainBanner: isFirst });
    currentActions = [];
    isFirst = false;
    y = nextPageStartY;
  };

  if (measuredLogRows.length > 0) {
    currentActions.push({ kind: 'logHeader', y });
    y += headerH;
    measuredLogRows.forEach((row, rIdx) => {
      if (y + row.rowH > bottomLimit) {
        flushPage();
        currentActions.push({ kind: 'logHeader', y });
        y += headerH;
      }
      currentActions.push({ kind: 'logRow', row, rIdx, y });
      y += row.rowH;
    });
  }

  if (measuredSumRows.length > 0) {
    y += 36;
    if (y + 40 + headerH + measuredSumRows[0].rowH > bottomLimit) {
      flushPage();
    }
    currentActions.push({ kind: 'sumTitle', y });
    y += 36;
    currentActions.push({ kind: 'sumHeader', y });
    y += headerH;
    measuredSumRows.forEach((row, rIdx) => {
      if (y + row.rowH > bottomLimit) {
        flushPage();
        currentActions.push({ kind: 'sumHeader', y });
        y += headerH;
      }
      currentActions.push({ kind: 'sumRow', row, rIdx, y });
      y += row.rowH;
    });
  }

  if (currentActions.length > 0 || pages.length === 0) {
    pages.push({ actions: currentActions, showMainBanner: isFirst });
  }

  pages.forEach((page, pIdx) => {
    if (pIdx > 0) doc.addPage();
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    if (page.showMainBanner) {
      if (logoImg) ctx.drawImage(logoImg, marginX, 60, 120, 120);
      const maxHW = W - 520;
      drawFittedCanvasLine(ctx, settings.schoolName.toUpperCase(), W / 2, 86, maxHW, '700', 36, 22, '#145343', 'center');
      const reportSubLine = [
        `Academic Year: ${settings.academicYear}`,
        settings.schoolAddress,
        settings.schoolEiin ? `EIIN: ${settings.schoolEiin}` : '',
        settings.schoolCode ? `School Code: ${settings.schoolCode}` : '',
      ]
        .filter(Boolean)
        .join('  |  ');

      drawFittedCanvasLine(
        ctx,
        reportSubLine,
        W / 2,
        126,
        maxHW,
        '500',
        20,
        13,
        '#475569',
        'center'
      );
      drawFittedCanvasLine(ctx, 'PROXY CLASS LOG & ANALYTICS REPORT', W / 2, 168, maxHW, '700', 27, 18, '#B91C1C', 'center');

      let my = 216;
      ctx.font = `500 20px ${CANVAS_FONT_STACK}`;
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      filterWrapped.forEach(line => {
        ctx.fillText(line, marginX, my, tableW);
        my += 28;
      });
    } else {
      drawFittedCanvasLine(
        ctx,
        `${settings.schoolName} — Proxy Log & Analytics Report (Cont.)`,
        marginX,
        74,
        tableW,
        '700',
        22,
        15,
        '#145343',
        'left'
      );
    }

    page.actions.forEach(act => {
      if (act.kind === 'logHeader') {
        let cx = marginX;
        logHeaders.forEach((txt, idx) => {
          const cw = logColWidths[idx];
          ctx.fillStyle = '#145343';
          ctx.fillRect(cx, act.y, cw, headerH);
          ctx.strokeStyle = '#0F3F33';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(cx, act.y, cw, headerH);
          drawFittedCanvasLine(ctx, txt, cx + cw / 2, act.y + headerH / 2, cw - 12, '700', 18, 12, '#FFFFFF', 'center');
          cx += cw;
        });
      } else if (act.kind === 'logRow') {
        let cx = marginX;
        const bg = act.rIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
        act.row.wrappedCols.forEach((lines, idx) => {
          const cw = logColWidths[idx];
          ctx.fillStyle = bg;
          ctx.fillRect(cx, act.y, cw, act.row.rowH);
          ctx.strokeStyle = '#CBD5E1';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(cx, act.y, cw, act.row.rowH);
          const align: CanvasTextAlign = idx === 0 || idx === 1 || idx === 7 ? 'center' : 'left';
          drawClippedTableCell(ctx, lines, cx, act.y, cw, act.row.rowH, cellFont, lineH, '#0F172A', align);
          cx += cw;
        });
      } else if (act.kind === 'sumTitle') {
        drawFittedCanvasLine(ctx, 'TEACHER-WISE PROXY SUMMARY', marginX, act.y + 14, tableW, '700', 22, 16, '#0F172A', 'left');
      } else if (act.kind === 'sumHeader') {
        let cx = marginX;
        sumHeaders.forEach((txt, idx) => {
          const cw = sumColWidths[idx];
          ctx.fillStyle = '#1E3A8A';
          ctx.fillRect(cx, act.y, cw, headerH);
          ctx.strokeStyle = '#1E3A8A';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(cx, act.y, cw, headerH);
          drawFittedCanvasLine(ctx, txt, cx + cw / 2, act.y + headerH / 2, cw - 12, '700', 18, 12, '#FFFFFF', 'center');
          cx += cw;
        });
      } else if (act.kind === 'sumRow') {
        let cx = marginX;
        const bg = act.rIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
        act.row.wrappedCols.forEach((lines, idx) => {
          const cw = sumColWidths[idx];
          ctx.fillStyle = bg;
          ctx.fillRect(cx, act.y, cw, act.row.rowH);
          ctx.strokeStyle = '#CBD5E1';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(cx, act.y, cw, act.row.rowH);
          const align: CanvasTextAlign = idx === 0 ? 'left' : 'center';
          drawClippedTableCell(ctx, lines, cx, act.y, cw, act.row.rowH, cellFont, lineH, '#0F172A', align);
          cx += cw;
        });
      }
    });

    drawFittedCanvasLine(
      ctx,
      `Generated by MizanSoftIT · Prepared By: Md. Mizanur Rahman · ${settings.schoolName} · Page ${pIdx + 1} of ${pages.length}`,
      marginX,
      H - 42,
      tableW,
      '600',
      17,
      12,
      '#64748B',
      'left'
    );

    doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 297, 210);
  });
}

// 3. Export Filtered Proxy Log & Report as Print / PDF
export async function exportProxyReportPdf(params: {
  logs: ProxyLogEntry[];
  teacherSummaryRows: ProxyTeacherReportSummaryRow[];
  filterLabel: string;
  settings: SchoolSettings;
  kpis: {
    totalProxy: number;
    todayProxy: number;
    mostActiveName: string;
    teachersInvolved: number;
  };
}) {
  const { logs, teacherSummaryRows, filterLabel, settings, kpis } = params;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly
    }
  }

  const allText = [
    settings.schoolName,
    settings.schoolAddress,
    filterLabel,
    kpis.mostActiveName,
    ...logs.flatMap(l => [
      l.periodLabel,
      l.className,
      l.sectionName,
      l.subjectName,
      l.absentTeacherName,
      l.proxyTeacherName,
      l.assignedByName,
    ]),
    ...teacherSummaryRows.map(r => r.teacherName),
  ];

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  if (allText.some(t => BENGALI_REGEX.test(t))) {
    const logoImg = await loadSchoolLogoImage();
    renderCanvasProxyReportPdf(doc, params, logoImg);
    doc.save(`${safeFilenamePrefix(settings.schoolName)}_Proxy_Report.pdf`);
    return;
  }

  const logoDataUrl = await loadSchoolLogoDataUrl();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const printableW = pageWidth - marginX * 2; // 273mm on A4 Landscape
  const headerMaxW = pageWidth - 72;

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'JPEG', marginX, 8, 16, 16);
  }

  let cursorY = 12.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(20, 83, 67);
  const schoolLines = doc.splitTextToSize(settings.schoolName.toUpperCase(), headerMaxW) as string[];
  doc.text(schoolLines.slice(0, 2), pageWidth / 2, cursorY, { align: 'center' });
  cursorY += schoolLines.slice(0, 2).length * 5.2;

  const vecReportSub = [
    `Academic Year: ${settings.academicYear}`,
    settings.schoolAddress,
    settings.schoolEiin ? `EIIN: ${settings.schoolEiin}` : '',
    settings.schoolCode ? `School Code: ${settings.schoolCode}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(71, 85, 105);
  const addrLines = doc.splitTextToSize(vecReportSub, headerMaxW) as string[];
  doc.text(addrLines.slice(0, 2), pageWidth / 2, cursorY, { align: 'center' });
  cursorY += addrLines.slice(0, 2).length * 4.5 + 1;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(185, 28, 28);
  doc.text('PROXY CLASS LOG & ANALYTICS REPORT', pageWidth / 2, cursorY, {
    align: 'center',
    maxWidth: headerMaxW,
  });
  cursorY += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  const filterLines = doc.splitTextToSize(
    `Filter: ${filterLabel}   |   Total Proxy: ${kpis.totalProxy}   |   Today: ${kpis.todayProxy}   |   Teachers Involved: ${kpis.teachersInvolved}   |   Most Active: ${kpis.mostActiveName}`,
    printableW
  ) as string[];
  doc.text(filterLines, marginX, cursorY);
  cursorY += filterLines.length * 4 + 2;

  autoTable(doc, {
    startY: cursorY,
    margin: { top: 14, right: marginX, bottom: 14, left: marginX },
    tableWidth: printableW,
    head: [['Date', 'Day', 'Period & Time', 'Class & Section', 'Subject', 'Absent Teacher', 'Proxy Teacher', 'Status', 'Assigned By']],
    body: logs.map(l => [
      l.date,
      l.day,
      `${l.periodLabel} (${l.periodTime})`,
      `${l.className} (${l.sectionName})`,
      l.subjectName,
      l.absentTeacherName,
      l.proxyTeacherName,
      l.status.toUpperCase(),
      l.assignedByName,
    ]),
    theme: 'grid',
    styles: {
      overflow: 'linebreak',
      cellWidth: 'wrap',
    },
    headStyles: { fillColor: [20, 83, 67], textColor: 255, fontStyle: 'bold', fontSize: 7.8, cellPadding: 2.1 },
    bodyStyles: { fontSize: 7.4, cellPadding: 2.1, valign: 'middle' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 21, halign: 'center' },
      1: { cellWidth: 18, halign: 'center' },
      2: { cellWidth: 31 },
      3: { cellWidth: 30 },
      4: { cellWidth: 33 },
      5: { cellWidth: 36 },
      6: { cellWidth: 36 },
      7: { cellWidth: 22, halign: 'center' },
      8: { cellWidth: 46 },
    },
  });

  if (teacherSummaryRows.length > 0) {
    const prevY = ((doc as any).lastAutoTable?.finalY || 120) + 8;
    if (prevY > pageHeight - 40) doc.addPage();
    const startSummaryY = prevY > pageHeight - 40 ? 16 : prevY;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('TEACHER-WISE PROXY SUMMARY', marginX, startSummaryY);

    autoTable(doc, {
      startY: startSummaryY + 3,
      margin: { top: 14, right: marginX, bottom: 14, left: marginX },
      tableWidth: printableW,
      head: [['Teacher Name', 'Initials', 'Active/Assigned Proxy', 'Completed', 'Cancelled', 'Distinct Dates']],
      body: teacherSummaryRows.map(r => [
        r.teacherName,
        r.initials,
        String(r.totalProxyCount),
        String(r.completedCount),
        String(r.cancelledCount),
        String(r.datesCount),
      ]),
      theme: 'grid',
      styles: {
        overflow: 'linebreak',
        cellWidth: 'wrap',
      },
      headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold', fontSize: 8, cellPadding: 2.2 },
      bodyStyles: { fontSize: 7.8, cellPadding: 2.2, valign: 'middle' },
      columnStyles: {
        0: { cellWidth: 85 },
        1: { cellWidth: 28, halign: 'center' },
        2: { cellWidth: 42, halign: 'center' },
        3: { cellWidth: 38, halign: 'center' },
        4: { cellWidth: 38, halign: 'center' },
        5: { cellWidth: 42, halign: 'center' },
      },
    });
  }

  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Generated by MizanSoftIT · Prepared By: Md. Mizanur Rahman · ${settings.schoolName}`,
    marginX,
    pageHeight - 7,
    { maxWidth: printableW }
  );
  doc.save(`${safeFilenamePrefix(settings.schoolName)}_Proxy_Report.pdf`);
}

// 4. Export Filtered Proxy Log & Summary Report as Excel (.xlsx)
export async function exportProxyReportExcel(params: {
  logs: ProxyLogEntry[];
  teacherSummaryRows: ProxyTeacherReportSummaryRow[];
  filterLabel: string;
  settings: SchoolSettings;
  kpis: {
    totalProxy: number;
    todayProxy: number;
    mostActiveName: string;
    teachersInvolved: number;
  };
}): Promise<void> {
  const { logs, teacherSummaryRows, filterLabel, settings, kpis } = params;
  const wb = new ExcelJS.Workbook();
  wb.creator = settings.schoolName || 'Smart Routine Management System';
  wb.created = new Date();

  const wsKpi = wb.addWorksheet('Summary KPIs');
  wsKpi.columns = [
    { header: 'Metric', key: 'metric', width: 28 },
    { header: 'Value', key: 'value', width: 38 },
  ];
  wsKpi.getRow(1).font = { bold: true };
  [
    ['School Name', sanitizeSpreadsheetCell(settings.schoolName)],
    ['Academic Year', sanitizeSpreadsheetCell(settings.academicYear)],
    ['Report Filter', sanitizeSpreadsheetCell(filterLabel)],
    ['Total Proxy Classes', kpis.totalProxy],
    ["Today's Proxy Classes", kpis.todayProxy],
    ['Most Active Proxy Teacher', sanitizeSpreadsheetCell(kpis.mostActiveName)],
    ['Total Teachers Involved', kpis.teachersInvolved],
  ].forEach(([metric, value]) => wsKpi.addRow({ metric, value }));

  const logSheetData: Record<string, string | number>[] = logs.map(l => ({
    Date: sanitizeSpreadsheetCell(l.date),
    Day: sanitizeSpreadsheetCell(l.day),
    Period: sanitizeSpreadsheetCell(l.periodLabel),
    Time: sanitizeSpreadsheetCell(l.periodTime),
    Class: sanitizeSpreadsheetCell(l.className),
    Section: sanitizeSpreadsheetCell(l.sectionName),
    Room: sanitizeSpreadsheetCell(l.room || ''),
    Subject: sanitizeSpreadsheetCell(l.subjectName),
    'Absent Teacher': sanitizeSpreadsheetCell(l.absentTeacherName),
    'Proxy Teacher': sanitizeSpreadsheetCell(l.proxyTeacherName),
    Status: sanitizeSpreadsheetCell(l.status),
    'Assigned By': sanitizeSpreadsheetCell(`${l.assignedByName} (${l.assignedByEmail})`),
    Note: sanitizeSpreadsheetCell(l.overriddenWarning || l.matchReason || ''),
  }));
  addWorksheetFromRecords(
    wb,
    'Date-wise Proxy Log',
    logSheetData.length > 0 ? logSheetData : [{ Note: 'No proxy logs match filter' }]
  );

  const summarySheetData: Record<string, string | number>[] = teacherSummaryRows.map(r => ({
    'Teacher Name': sanitizeSpreadsheetCell(r.teacherName),
    Initials: sanitizeSpreadsheetCell(r.initials),
    'Total Active Proxy': r.totalProxyCount,
    Completed: r.completedCount,
    Cancelled: r.cancelledCount,
    'Dates Covered': r.datesCount,
  }));
  addWorksheetFromRecords(
    wb,
    'Teacher Proxy Summary',
    summarySheetData.length > 0 ? summarySheetData : [{ Note: 'No teacher proxy summary data' }]
  );

  const buffer = await wb.xlsx.writeBuffer();
  saveAs(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    `${safeFilenamePrefix(settings.schoolName)}_Proxy_Report.xlsx`
  );
}
