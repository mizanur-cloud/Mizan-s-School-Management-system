import { saveAs } from 'file-saver';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType, AlignmentType } from 'docx';
import html2canvas from 'html2canvas';

export function exportRowsToCsv(fileName: string, headers: string[], rows: (string | number)[][]): void {
  const escape = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.map(escape).join(','), ...rows.map(r => r.map(escape).join(','))].join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  saveAs(blob, fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
}

export function exportRowsToExcel(
  fileName: string,
  sheetName: string,
  headers: string[],
  rows: (string | number)[][]
): void {
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31) || 'Report');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  saveAs(
    new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`
  );
}

export function exportRowsToPdf(params: {
  fileName: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  orientation?: 'portrait' | 'landscape';
}): void {
  const doc = new jsPDF({ orientation: params.orientation || 'portrait', unit: 'mm', format: 'a4' });
  doc.setFontSize(14);
  doc.text(params.title, 14, 15);
  if (params.subtitle) {
    doc.setFontSize(9.5);
    doc.setTextColor(90);
    doc.text(params.subtitle, 14, 21);
  }
  autoTable(doc, {
    startY: params.subtitle ? 26 : 21,
    head: [params.headers],
    body: params.rows.map(r => r.map(v => String(v ?? ''))),
    styles: { fontSize: 8.5, cellPadding: 2.2 },
    headStyles: { fillColor: [20, 83, 67] },
  });
  doc.save(params.fileName.endsWith('.pdf') ? params.fileName : `${params.fileName}.pdf`);
}

export async function exportRowsToWord(params: {
  fileName: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
}): Promise<void> {
  const headerRow = new TableRow({
    children: params.headers.map(
      h =>
        new TableCell({
          children: [new Paragraph({ children: [new TextRun({ text: h, bold: true, size: 20 })] })],
        })
    ),
  });

  const bodyRows = params.rows.map(
    r =>
      new TableRow({
        children: r.map(
          cell =>
            new TableCell({
              children: [new Paragraph({ children: [new TextRun({ text: String(cell ?? ''), size: 19 })] })],
            })
        ),
      })
  );

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: params.title, bold: true, size: 28 })],
          }),
          ...(params.subtitle
            ? [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 200 },
                  children: [new TextRun({ text: params.subtitle, size: 20, color: '555555' })],
                }),
              ]
            : []),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [headerRow, ...bodyRows],
          }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, params.fileName.endsWith('.docx') ? params.fileName : `${params.fileName}.docx`);
}

export async function exportElementsToPdf(
  elements: HTMLElement[],
  fileName: string,
  orientation: 'portrait' | 'landscape' = 'portrait'
): Promise<void> {
  if (elements.length === 0) return;
  const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();

  for (let i = 0; i < elements.length; i++) {
    if (i > 0) pdf.addPage();
    const canvas = await html2canvas(elements[i], {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
    });
    const imgData = canvas.toDataURL('image/png');
    const ratio = Math.min(pageW / canvas.width, pageH / canvas.height);
    const w = canvas.width * ratio;
    const h = canvas.height * ratio;
    const x = (pageW - w) / 2;
    const y = (pageH - h) / 2;
    pdf.addImage(imgData, 'PNG', x, y, w, h);
  }

  pdf.save(fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
}
