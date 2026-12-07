import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { saveAs } from 'file-saver';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Printer,
  QrCode,
  ScanLine,
  X,
} from 'lucide-react';
import { SchoolSettings, Teacher } from '../types';
import { SchoolCrestLogo, SCHOOL_LOGO_URL } from './SchoolCrestLogo';
import { buildTeacherRoutineUrl } from '../utils/teacherQrUtils';

interface TeacherQrModalProps {
  isOpen: boolean;
  onClose: () => void;
  teacher: Teacher | undefined;
  teachers: Teacher[];
  onSelectTeacher: (teacherId: string) => void;
  onOpenScanner?: () => void;
  settings?: SchoolSettings;
  weeklyPeriods: number;
  activeDays: number;
  totalWorkingDays: number;
}

export const TeacherQrModal: React.FC<TeacherQrModalProps> = ({
  isOpen,
  onClose,
  teacher,
  teachers,
  onSelectTeacher,
  onOpenScanner,
  settings,
  weeklyPeriods,
  activeDays,
  totalWorkingDays,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [downloadingPng, setDownloadingPng] = useState(false);

  const routineUrl = useMemo(() => {
    if (!teacher) return '';
    return buildTeacherRoutineUrl(teacher.id);
  }, [teacher]);

  useEffect(() => {
    if (!isOpen || !routineUrl) return;
    let cancelled = false;
    setQrError(null);

    QRCode.toDataURL(routineUrl, {
      width: 520,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then(url => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrError('QR কোড তৈরি করতে সমস্যা হয়েছে।');
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, routineUrl]);

  useEffect(() => {
    if (!isOpen) {
      setCopiedLink(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !teacher) return null;

  const schoolName = settings?.schoolName || 'Icon Dreams School and College';
  const academicYear = settings?.academicYear || '2026';
  const schoolEiin = settings?.schoolEiin?.trim() || '140715';
  const schoolCode = settings?.schoolCode?.trim() || '5333';

  const handleCopyUrl = async () => {
    if (!routineUrl) return;
    try {
      await navigator.clipboard.writeText(routineUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2400);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handlePrintQrCard = () => {
    if (typeof document === 'undefined') return;
    document.body.dataset.printQr = 'true';
    const cleanup = () => {
      delete document.body.dataset.printQr;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.setTimeout(() => {
      window.print();
      // Safety cleanup if browser does not fire afterprint reliably
      window.setTimeout(cleanup, 1200);
    }, 50);
  };

  const handleDownloadPngCard = async () => {
    if (!qrDataUrl || downloadingPng) return;
    setDownloadingPng(true);
    try {
      const width = 760;
      const height = 980;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Background card
      ctx.fillStyle = '#faf7ee';
      ctx.fillRect(0, 0, width, height);

      // Subtle outer card border
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(24, 24, width - 48, height - 48, 28);
      ctx.fill();
      ctx.stroke();

      // Deep emerald header band
      ctx.fillStyle = '#145343';
      ctx.beginPath();
      ctx.roundRect(24, 24, width - 48, 176, [28, 28, 0, 0]);
      ctx.fill();

      // Gold accent line under header
      ctx.fillStyle = '#c89226';
      ctx.fillRect(24, 196, width - 48, 5);

      const loadImg = (src: string) =>
        new Promise<HTMLImageElement | null>(resolve => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = src;
        });

      const [logoImg, qrImg] = await Promise.all([loadImg(SCHOOL_LOGO_URL), loadImg(qrDataUrl)]);

      if (logoImg) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.roundRect(56, 56, 88, 88, 16);
        ctx.fill();
        ctx.drawImage(logoImg, 62, 62, 76, 76);
      }

      // School details in header
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 26px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(schoolName, 164, 92, width - 210);

      ctx.fillStyle = '#d1fae5';
      ctx.font = '600 17px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`Academic Year ${academicYear} · Faculty Routine Pass`, 164, 124);
      ctx.fillText(`EIIN: ${schoolEiin}  |  School Code: ${schoolCode}`, 164, 152);

      // QR Code frame
      if (qrImg) {
        const qrBoxSize = 370;
        const qrX = (width - qrBoxSize) / 2;
        const qrY = 242;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(qrX, qrY, qrBoxSize, qrBoxSize, 22);
        ctx.fill();
        ctx.stroke();

        ctx.drawImage(qrImg, qrX + 20, qrY + 20, qrBoxSize - 40, qrBoxSize - 40);
      }

      // Teacher identity
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 34px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(teacher.name, width / 2, 676, width - 100);

      ctx.fillStyle = '#145343';
      ctx.font = 'bold 21px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${teacher.designation}  ·  ID: ${teacher.initials}`, width / 2, 718, width - 100);

      // Schedule metrics bar
      ctx.fillStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.roundRect(96, 748, width - 192, 66, 16);
      ctx.fill();

      ctx.fillStyle = '#334155';
      ctx.font = '600 19px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        `Weekly Periods: ${weeklyPeriods}   |   Active Days: ${activeDays}/${totalWorkingDays}`,
        width / 2,
        788
      );

      // Scan instruction
      ctx.fillStyle = '#475569';
      ctx.font = '500 17px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        'Scan QR code with any mobile camera or in-app scanner',
        width / 2,
        854
      );
      ctx.fillText(
        'to view live updated class periods & room schedule.',
        width / 2,
        880
      );

      // Footer attribution
      ctx.fillStyle = '#64748b';
      ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        'Generated by MizanSoftIT  ·  Prepared By: Md. Mizanur Rahman',
        width / 2,
        932
      );

      await new Promise<void>(resolve => {
        canvas.toBlob(blob => {
          if (blob) {
            const safeFile = `${teacher.initials}_${teacher.name}`
              .replace(/[^a-zA-Z0-9\u0980-\u09FF_-]+/g, '_')
              .replace(/^_+|_+$/g, '');
            saveAs(blob, `Teacher_Routine_QR_${safeFile || teacher.id}.png`);
          }
          resolve();
        }, 'image/png');
      });
    } finally {
      setDownloadingPng(false);
    }
  };

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-labelledby="teacher-qr-modal-title"
      >
        <div
          className="w-full max-w-md bg-white dark:bg-[#0c1420] border border-stone-200/90 dark:border-emerald-500/20 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
          onClick={e => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div className="px-4 py-3.5 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-[#f7f5f0] dark:bg-slate-900/70">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#145343] text-white flex items-center justify-center shrink-0">
                <QrCode className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="teacher-qr-modal-title"
                  className="text-sm font-bold text-slate-900 dark:text-white truncate"
                >
                  শিক্ষকের রুটিন QR কোড
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  স্ক্যান করে সরাসরি সাপ্তাহিক রুটিন দেখুন
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close QR modal"
              className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-stone-200/60 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="p-4 sm:p-5 space-y-4 overflow-y-auto mobile-scroll-smooth">
            {/* Quick Teacher Selector */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                শিক্ষক নির্বাচন করুন
              </label>
              <select
                value={teacher.id}
                onChange={e => onSelectTeacher(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 text-xs font-semibold bg-[#f7f5f0] dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:outline-none"
              >
                {teachers.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.initials}) — {t.designation}
                  </option>
                ))}
              </select>
            </div>

            {/* Scannable QR Badge Preview */}
            <div className="rounded-2xl border border-stone-200 dark:border-slate-700/80 bg-[#f7f5f0]/70 dark:bg-slate-900/60 p-4 flex flex-col items-center text-center space-y-3">
              <div className="flex items-center gap-2.5">
                <SchoolCrestLogo className="w-8 h-8 shrink-0" />
                <div className="text-left">
                  <div className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
                    {schoolName}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                    EIIN: {schoolEiin} · Code: {schoolCode} · {academicYear}
                  </div>
                </div>
              </div>

              {/* High-contrast pure white quiet zone for reliable scanning in any theme */}
              <div className="bg-white p-3.5 rounded-2xl border border-stone-200 shadow-xs">
                {qrError ? (
                  <div className="w-48 h-48 flex items-center justify-center text-xs text-rose-600 px-3">
                    {qrError}
                  </div>
                ) : qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`QR code for ${teacher.name}`}
                    className="w-48 h-48 sm:w-52 sm:h-52 block select-none"
                  />
                ) : (
                  <div className="w-48 h-48 flex items-center justify-center text-xs text-slate-400">
                    Generating QR...
                  </div>
                )}
              </div>

              <div className="space-y-0.5">
                <div className="text-base font-bold text-slate-900 dark:text-white">
                  {teacher.name}
                </div>
                <div className="text-xs font-medium text-[#145343] dark:text-emerald-300">
                  {teacher.designation} · {teacher.initials}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {weeklyPeriods} পিরিয়ড/সপ্তাহ · {activeDays}/{totalWorkingDays} কর্মদিবস
                </div>
              </div>
            </div>

            {/* Direct Link Box */}
            <div className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1" />
              <input
                type="text"
                readOnly
                value={routineUrl}
                aria-label="Direct teacher routine link"
                onClick={e => e.currentTarget.select()}
                className="flex-1 min-w-0 text-[11px] font-mono bg-transparent text-slate-600 dark:text-slate-300 focus:outline-none truncate"
              />
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-colors ${
                  copiedLink
                    ? 'bg-emerald-600 text-white'
                    : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                }`}
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'কপি!' : 'লিংক কপি'}</span>
              </button>
            </div>

            {/* Primary Actions */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleDownloadPngCard()}
                disabled={!qrDataUrl || downloadingPng}
                className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold bg-[#145343] hover:bg-[#0f4235] disabled:opacity-50 text-white flex items-center justify-center gap-1.5 transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>{downloadingPng ? 'তৈরি হচ্ছে...' : 'QR কার্ড PNG'}</span>
              </button>

              <button
                type="button"
                onClick={handlePrintQrCard}
                disabled={!qrDataUrl}
                className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold bg-stone-100 dark:bg-slate-800 hover:bg-stone-200 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-100 border border-stone-200 dark:border-slate-700 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>প্রিন্ট QR কার্ড</span>
              </button>
            </div>

            {onOpenScanner && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenScanner();
                }}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/50 border border-[#bfd5cc] dark:border-emerald-800/80 hover:bg-[#e1efe9] dark:hover:bg-emerald-950/80 flex items-center justify-center gap-1.5 transition-colors"
              >
                <ScanLine className="w-4 h-4" />
                <span>অন্য শিক্ষকের QR কোড স্ক্যান করুন</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Dedicated Print Sheet for Teacher QR Card (hidden on screen, shown only when data-print-qr="true") */}
      <div className="teacher-qr-print-sheet hidden fixed inset-0 bg-white text-slate-900 items-center justify-center p-8">
        <div className="w-[460px] border-2 border-[#145343] rounded-3xl overflow-hidden bg-white shadow-none">
          <div className="bg-[#145343] text-white px-6 py-5 flex items-center gap-4 border-b-4 border-[#c89226]">
            <SchoolCrestLogo className="w-14 h-14 shrink-0" />
            <div>
              <div className="text-lg font-bold leading-tight">{schoolName}</div>
              <div className="text-xs text-emerald-100 mt-1">
                Academic Year {academicYear} · Faculty Schedule QR Pass
              </div>
              <div className="text-[11px] text-emerald-100/90 font-mono mt-0.5">
                EIIN: {schoolEiin} | School Code: {schoolCode}
              </div>
            </div>
          </div>

          <div className="p-7 flex flex-col items-center text-center space-y-4">
            {qrDataUrl && (
              <div className="p-3 border border-slate-300 rounded-2xl bg-white">
                <img src={qrDataUrl} alt={`QR ${teacher.name}`} className="w-60 h-60 block" />
              </div>
            )}
            <div>
              <div className="text-2xl font-bold text-slate-900">{teacher.name}</div>
              <div className="text-sm font-semibold text-[#145343] mt-0.5">
                {teacher.designation} · {teacher.initials}
              </div>
              <div className="text-xs text-slate-600 font-mono mt-1">
                Weekly Periods: {weeklyPeriods} | Active Days: {activeDays}/{totalWorkingDays}
              </div>
            </div>
            <p className="text-xs text-slate-600 max-w-xs leading-relaxed">
              মোবাইল ক্যামেরা বা রুটিন অ্যাপের QR স্ক্যানার দিয়ে স্ক্যান করে সরাসরি সাপ্তাহিক ক্লাস রুটিন দেখুন।
            </p>
            <div className="w-full pt-3 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Prepared By: Md. Mizanur Rahman</span>
              <span>Generated by MizanSoftIT</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
