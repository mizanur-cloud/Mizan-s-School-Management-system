import jsPDF from 'jspdf';
import {
  ACADEMIC_CALENDAR_2026_DAYS,
  ACADEMIC_CALENDAR_2026_MONTHS,
  AcademicCalendarDaySeed,
  CALENDAR_LEGEND_ITEMS,
  resolveEffectiveCalendarDay,
} from '../data/academicCalendar2026';
import { AcademicCalendarDoc, CalendarTrackColor } from '../types';
import { loadSchoolLogoImage } from './logoAsset';

const CANVAS_FONT_STACK = `'Plus Jakarta Sans', 'SutonnyMJ-Universal', 'Noto Serif Bengali', 'Noto Sans Bengali', sans-serif`;

const TRACK_COLORS: Record<CalendarTrackColor, { bg: string; text: string }> = {
  blue: { bg: '#00A6EB', text: '#061826' },
  olive: { bg: '#4F5D2F', text: '#FFFFFF' },
  red: { bg: '#DC2626', text: '#FFFFFF' },
  yellow: { bg: '#FFF200', text: '#0C0A09' },
  purple: { bg: '#B91C8F', text: '#FFFFFF' },
  green: { bg: '#16A34A', text: '#FFFFFF' },
  lavender: { bg: '#C7D3EC', text: '#0F172A' },
  neutral: { bg: '#FFFFFF', text: '#0F172A' },
};

const COMPACT_LEGEND_LABELS: Record<CalendarTrackColor, string> = {
  blue: 'Regular Academic Class',
  olive: 'Monthly / Model Test / Exam',
  red: 'Weekly / Govt. Holiday',
  yellow: 'Long Vacation',
  purple: 'Co-Curricular / Sports',
  green: 'National / Religious Day',
  lavender: 'Council / GB / Parents Meeting',
  neutral: 'General',
};

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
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

function drawFittedSingleLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  weight: string,
  startPx: number,
  minPx: number,
  color: string,
  align: CanvasTextAlign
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

function drawCellWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
) {
  if (!text.trim()) return;

  const padX = 7;
  const maxW = Math.max(20, w - padX * 2);
  const maxH = Math.max(12, h - 5);

  const sizes = [14.5, 13, 11.5, 10.5, 9.5];
  let chosenSize = 9.5;
  let chosenLines: string[] = [];

  for (const s of sizes) {
    ctx.font = `600 ${s}px ${CANVAS_FONT_STACK}`;
    const wrapped = wrapTextLines(ctx, text, maxW);
    const lineH = s * 1.16;
    if (wrapped.length * lineH <= maxH) {
      chosenSize = s;
      chosenLines = wrapped;
      break;
    }
    chosenLines = wrapped;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
  ctx.clip();

  ctx.font = `600 ${chosenSize}px ${CANVAS_FONT_STACK}`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lineH = chosenSize * 1.16;
  const maxLines = Math.max(1, Math.floor(maxH / lineH));
  const finalLines = chosenLines.slice(0, maxLines);

  if (chosenLines.length > maxLines && finalLines.length > 0) {
    let last = finalLines[finalLines.length - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxW) {
      last = last.slice(0, -1);
    }
    finalLines[finalLines.length - 1] = `${last}…`;
  }

  const totalTextH = finalLines.length * lineH;
  const startY = y + (h - totalTextH) / 2 + lineH / 2;

  finalLines.forEach((line, idx) => {
    ctx.fillText(line, x + w / 2, startY + idx * lineH, maxW);
  });

  ctx.restore();
}

export async function exportAcademicCalendarPdf(params: {
  calendar: AcademicCalendarDoc;
  quarters?: (1 | 2 | 3 | 4)[];
  institutionTitle?: string;
  academicYear?: string;
  schoolEiin?: string;
  schoolCode?: string;
  principalName?: string;
}) {
  const {
    calendar,
    quarters = [1, 2, 3, 4],
    institutionTitle = calendar.institutionTitle || 'Icon Dreams School & College, Rangpur',
    academicYear = calendar.academicYear || '2026',
    schoolEiin = '140715',
    schoolCode = '5333',
    principalName,
  } = params;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Continue with fallback fonts
    }
  }

  const logoImg = await loadSchoolLogoImage();
  const offSet = new Set(calendar.offDates || []);

  // Build effective day lookup map
  const effectiveByMonth = new Map<number, Map<number, AcademicCalendarDaySeed>>();
  for (let m = 1; m <= 12; m++) {
    effectiveByMonth.set(m, new Map());
  }
  for (const seed of ACADEMIC_CALENDAR_2026_DAYS) {
    const eff = resolveEffectiveCalendarDay(seed, calendar.customOverrides?.[seed.dateKey]);
    effectiveByMonth.get(seed.month)?.set(seed.dayOfMonth, eff);
  }

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = 2480;
  const H = 1754; // Exact A4 Landscape 297:210 aspect ratio

  const marginX = 68;
  const tableW = W - marginX * 2; // 2344px
  const monthW = tableW / 3;
  const dateColW = 46;
  const dayColW = 54;
  const offColW = 56;
  const eventColW = monthW - dateColW - dayColW - offColW;

  const tableX = marginX;
  const tableY = 148;
  const footerReserve = 104;
  const tableH = H - tableY - footerReserve; // 1502px
  const monthHeadH = 40;
  const subHeadH = 30;
  const rowH = (tableH - monthHeadH - subHeadH) / 31;

  quarters.forEach((quarterNum, qIdx) => {
    if (qIdx > 0) doc.addPage();

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const quarterMonths = ACADEMIC_CALENDAR_2026_MONTHS.filter(m => m.quarter === quarterNum);

    // Quarter counts for header badge
    let qDays = 0;
    let qOff = 0;
    quarterMonths.forEach(mm => {
      for (let d = 1; d <= mm.daysInMonth; d++) {
        const seed = effectiveByMonth.get(mm.month)?.get(d);
        if (!seed) continue;
        qDays++;
        if (offSet.has(seed.dateKey)) qOff++;
      }
    });

    // Pure white A4 sheet
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // Top Institutional Accent Line
    ctx.fillStyle = '#145343';
    ctx.fillRect(marginX, 42, tableW, 6);

    // Crest Logo (Top-Left, strictly bounded inside margins)
    if (logoImg) {
      ctx.drawImage(logoImg, marginX + 4, 56, 76, 76);
    }

    // Centered Institution Header (strictly cleared from left logo & right stats)
    drawFittedSingleLine(
      ctx,
      institutionTitle.toUpperCase(),
      W / 2,
      78,
      W - 760,
      '800',
      34,
      20,
      '#0F172A',
      'center'
    );

    const monthSpanLabel = quarterMonths.map(m => m.title).join('  ·  ');
    const eiinCodeLabel = [
      schoolEiin ? `EIIN: ${schoolEiin}` : '',
      schoolCode ? `Code: ${schoolCode}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    drawFittedSingleLine(
      ctx,
      `ACADEMIC CALENDAR ${academicYear}${eiinCodeLabel ? ` (${eiinCodeLabel})` : ''}  —  QUARTER ${quarterNum} (${monthSpanLabel})`,
      W / 2,
      116,
      W - 760,
      '700',
      20,
      13,
      '#145343',
      'center'
    );

    // Right-side Quarter Stats
    drawFittedSingleLine(
      ctx,
      `Total: ${qDays}d  |  Off: ${qOff}d  |  Active: ${qDays - qOff}d`,
      W - marginX,
      116,
      300,
      '600',
      17,
      12,
      '#475569',
      'right'
    );

    // Table Row 1: 3 Month Titles
    quarterMonths.forEach((monthMeta, mIdx) => {
      const mx = tableX + mIdx * monthW;
      ctx.fillStyle = '#F1F5F9';
      ctx.fillRect(mx, tableY, monthW, monthHeadH);

      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2;
      ctx.strokeRect(mx, tableY, monthW, monthHeadH);

      drawFittedSingleLine(
        ctx,
        monthMeta.title,
        mx + monthW / 2,
        tableY + monthHeadH / 2,
        monthW - 20,
        '800',
        21,
        15,
        '#0F172A',
        'center'
      );

      // Row 2: Sub-headers Date | Day | OFF | Program
      const sy = tableY + monthHeadH;
      const cols = [
        { x: mx, w: dateColW, label: 'Date', color: '#334155' },
        { x: mx + dateColW, w: dayColW, label: 'Day', color: '#334155' },
        { x: mx + dateColW + dayColW, w: offColW, label: 'OFF', color: '#B91C1C' },
        {
          x: mx + dateColW + dayColW + offColW,
          w: eventColW,
          label: 'Academic Program / Holiday',
          color: '#1E293B',
        },
      ];

      cols.forEach(c => {
        ctx.fillStyle = '#F7F5F0';
        ctx.fillRect(c.x, sy, c.w, subHeadH);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1;
        ctx.strokeRect(c.x, sy, c.w, subHeadH);
        drawFittedSingleLine(
          ctx,
          c.label,
          c.x + c.w / 2,
          sy + subHeadH / 2,
          c.w - 6,
          '700',
          13,
          9,
          c.color,
          'center'
        );
      });
    });

    // Body: 31 Day Rows
    for (let dayNum = 1; dayNum <= 31; dayNum++) {
      const ry = tableY + monthHeadH + subHeadH + (dayNum - 1) * rowH;

      quarterMonths.forEach((monthMeta, mIdx) => {
        const mx = tableX + mIdx * monthW;
        const day = effectiveByMonth.get(monthMeta.month)?.get(dayNum);

        if (!day) {
          // Empty trailing row for <31-day months
          ctx.fillStyle = '#F8FAFC';
          ctx.fillRect(mx, ry, monthW, rowH);
          ctx.strokeStyle = '#94A3B8';
          ctx.lineWidth = 1;
          ctx.strokeRect(mx, ry, dateColW, rowH);
          ctx.strokeRect(mx + dateColW, ry, dayColW, rowH);
          ctx.strokeRect(mx + dateColW + dayColW, ry, offColW, rowH);
          ctx.strokeRect(mx + dateColW + dayColW + offColW, ry, eventColW, rowH);
          return;
        }

        const isOff = offSet.has(day.dateKey);

        // 1. Date Cell
        const dateX = mx;
        ctx.fillStyle = day.dateCellRed ? '#DC2626' : '#FFFFFF';
        ctx.fillRect(dateX, ry, dateColW, rowH);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1;
        ctx.strokeRect(dateX, ry, dateColW, rowH);
        drawFittedSingleLine(
          ctx,
          String(day.dayOfMonth),
          dateX + dateColW / 2,
          ry + rowH / 2,
          dateColW - 6,
          '700',
          14.5,
          10,
          day.dateCellRed ? '#FFFFFF' : '#0F172A',
          'center'
        );

        // 2. Day Cell
        const dayX = mx + dateColW;
        ctx.fillStyle = day.dateCellRed ? '#DC2626' : '#FFFFFF';
        ctx.fillRect(dayX, ry, dayColW, rowH);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1;
        ctx.strokeRect(dayX, ry, dayColW, rowH);
        drawFittedSingleLine(
          ctx,
          day.weekdayShort,
          dayX + dayColW / 2,
          ry + rowH / 2,
          dayColW - 6,
          '600',
          14,
          10,
          day.dateCellRed ? '#FFFFFF' : '#1E293B',
          'center'
        );

        // 3. SELECT / OFF Checkbox Cell
        const offX = mx + dateColW + dayColW;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(offX, ry, offColW, rowH);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1;
        ctx.strokeRect(offX, ry, offColW, rowH);

        if (isOff) {
          const pad = 5;
          ctx.fillStyle = '#E11D48';
          ctx.fillRect(offX + pad, ry + pad, offColW - pad * 2, rowH - pad * 2);
          drawFittedSingleLine(
            ctx,
            'OFF',
            offX + offColW / 2,
            ry + rowH / 2,
            offColW - 12,
            '700',
            12,
            9,
            '#FFFFFF',
            'center'
          );
        } else {
          const boxSize = 14;
          ctx.strokeStyle = '#94A3B8';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(
            offX + (offColW - boxSize) / 2,
            ry + (rowH - boxSize) / 2,
            boxSize,
            boxSize
          );
        }

        // 4. Program / Event Cell (Single or Split Track)
        const evX = mx + dateColW + dayColW + offColW;
        const showOffBadge =
          isOff &&
          day.primary.color !== 'red' &&
          day.primary.color !== 'yellow' &&
          day.primary.color !== 'green';

        if (day.secondary) {
          const halfW = eventColW / 2;
          const leftStyle = TRACK_COLORS[day.primary.color];
          const rightStyle = TRACK_COLORS[day.secondary.color];

          ctx.fillStyle = leftStyle.bg;
          ctx.fillRect(evX, ry, halfW, rowH);
          ctx.fillStyle = rightStyle.bg;
          ctx.fillRect(evX + halfW, ry, halfW, rowH);

          ctx.strokeStyle = '#1E293B';
          ctx.lineWidth = 1;
          ctx.strokeRect(evX, ry, halfW, rowH);
          ctx.strokeRect(evX + halfW, ry, halfW, rowH);

          if (day.primary.label) {
            drawCellWrappedText(ctx, day.primary.label, evX, ry, halfW, rowH, leftStyle.text);
          }
          if (day.secondary.label) {
            drawCellWrappedText(
              ctx,
              day.secondary.label,
              evX + halfW,
              ry,
              halfW,
              rowH,
              rightStyle.text
            );
          }
        } else {
          const trackStyle = TRACK_COLORS[day.primary.color];
          ctx.fillStyle = trackStyle.bg;
          ctx.fillRect(evX, ry, eventColW, rowH);
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 1;
          ctx.strokeRect(evX, ry, eventColW, rowH);

          const textAreaW = showOffBadge ? eventColW - 44 : eventColW;
          if (day.primary.label) {
            drawCellWrappedText(
              ctx,
              day.primary.label,
              evX,
              ry,
              textAreaW,
              rowH,
              trackStyle.text
            );
          }

          if (showOffBadge) {
            ctx.fillStyle = '#BE123C';
            ctx.fillRect(evX + eventColW - 40, ry + 7, 34, rowH - 14);
            drawFittedSingleLine(
              ctx,
              'OFF',
              evX + eventColW - 23,
              ry + rowH / 2,
              30,
              '700',
              10.5,
              8,
              '#FFFFFF',
              'center'
            );
          }
        }
      });
    }

    // Thick Vertical Separators Between Months & Outer Border
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3;
    ctx.strokeRect(tableX, tableY, tableW, tableH);
    for (let mIdx = 1; mIdx < 3; mIdx++) {
      const sepX = tableX + mIdx * monthW;
      ctx.beginPath();
      ctx.moveTo(sepX, tableY);
      ctx.lineTo(sepX, tableY + tableH);
      ctx.stroke();
    }

    // Compact Color Legend Row (strictly inside marginX..W-marginX)
    const legendY = tableY + tableH + 22;
    const legendItems = CALENDAR_LEGEND_ITEMS;
    const legendSlotW = tableW / legendItems.length;

    legendItems.forEach((item, lIdx) => {
      const lx = marginX + lIdx * legendSlotW;
      const swatch = TRACK_COLORS[item.color];
      ctx.fillStyle = swatch.bg;
      ctx.fillRect(lx, legendY - 8, 16, 16);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.strokeRect(lx, legendY - 8, 16, 16);

      drawFittedSingleLine(
        ctx,
        COMPACT_LEGEND_LABELS[item.color] || item.label,
        lx + 22,
        legendY,
        legendSlotW - 28,
        '600',
        14,
        10,
        '#334155',
        'left'
      );
    });

    // Bottom Page Footer
    const footerY = H - 40;
    drawFittedSingleLine(
      ctx,
      `Generated by MizanSoftIT · ${institutionTitle}`,
      marginX,
      footerY,
      860,
      '600',
      15,
      11,
      '#475569',
      'left'
    );
    drawFittedSingleLine(
      ctx,
      'Prepared By: Md. Mizanur Rahman',
      W / 2 + 100,
      footerY,
      540,
      '600',
      15,
      11,
      '#0F172A',
      'center'
    );
    drawFittedSingleLine(
      ctx,
      `${principalName ? `${principalName} · ` : ''}Quarter ${quarterNum} · Page ${qIdx + 1} of ${quarters.length}`,
      W - marginX,
      footerY,
      560,
      '600',
      15,
      11,
      '#145343',
      'right'
    );

    const imgData = canvas.toDataURL('image/png');
    doc.addImage(imgData, 'PNG', 0, 0, 297, 210);
  });

  const quarterSuffix =
    quarters.length === 4 ? 'Full_Year_2026' : quarters.map(q => `Q${q}`).join('_');
  doc.save(
    `${institutionTitle.replace(/[^a-zA-Z0-9]+/g, '_')}_Academic_Calendar_${quarterSuffix}_A4.pdf`
  );
}
