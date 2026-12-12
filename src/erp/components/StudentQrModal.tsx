import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import jsPDF from 'jspdf';
import { saveAs } from 'file-saver';
import {
  Check,
  Copy,
  Download,
  FileDown,
  Grid2x2,
  Printer,
  QrCode,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { ErpLanguage, ErpUserRole, SchoolProfile, StudentRecord } from '../types';
import { formatNum, tr } from '../i18n';
import { SCHOOL_LOGO_URL, SchoolCrestLogo } from '../../components/SchoolCrestLogo';
import {
  buildStudentQrPayload,
  ensureStudentQrToken,
  ensureStudentsHaveQrTokens,
} from '../../utils/studentQrUtils';
import { revokeAndRegenerateStudentQr } from '../services/qrAttendanceClient';

interface StudentQrModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: ErpLanguage;
  profile?: SchoolProfile | null;
  academicYear: string;
  students: StudentRecord[];
  initialStudent?: StudentRecord | null;
  batchStudents?: StudentRecord[];
  initialMode?: 'single' | 'batch';
  currentUser?: { username: string; role: ErpUserRole };
  qrRegenAllowedRoles?: ErpUserRole[];
  onStudentUpdated?: () => void;
  onNotice?: (msg: string) => void;
  onOpenScanner?: () => void;
}

export const StudentQrModal: React.FC<StudentQrModalProps> = ({
  isOpen,
  onClose,
  lang,
  profile,
  academicYear,
  students,
  initialStudent,
  batchStudents,
  initialMode = 'single',
  currentUser = { username: 'Administrator', role: 'admin' },
  qrRegenAllowedRoles = ['admin'],
  onStudentUpdated,
  onNotice,
  onOpenScanner,
}) => {
  const [viewMode, setViewMode] = useState<'single' | 'batch'>(initialMode);
  const [selectedId, setSelectedId] = useState<string>(
    () => initialStudent?.id || batchStudents?.[0]?.id || students[0]?.id || ''
  );
  const [localOverrideMap, setLocalOverrideMap] = useState<Record<string, StudentRecord>>({});
  const [singleQrUrl, setSingleQrUrl] = useState<string>('');
  const [batchQrMap, setBatchQrMap] = useState<Record<string, string>>({});
  const [qrError, setQrError] = useState<string | null>(null);
  const [copiedPayload, setCopiedPayload] = useState(false);
  const [downloadingPng, setDownloadingPng] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const mergedStudents = useMemo(
    () => students.map(s => localOverrideMap[s.id] || s),
    [students, localOverrideMap]
  );

  const effectiveBatchList = useMemo(() => {
    const rawList = batchStudents && batchStudents.length > 0 ? batchStudents : students;
    return rawList.slice(0, 90).map(s => localOverrideMap[s.id] || s);
  }, [batchStudents, students, localOverrideMap]);

  const activeStudent = useMemo(() => {
    return (
      mergedStudents.find(s => s.id === selectedId) ||
      (initialStudent ? localOverrideMap[initialStudent.id] || initialStudent : null) ||
      effectiveBatchList[0] ||
      mergedStudents[0] ||
      null
    );
  }, [mergedStudents, selectedId, initialStudent, localOverrideMap, effectiveBatchList]);

  useEffect(() => {
    if (!isOpen) return;
    setViewMode(initialMode);
    if (initialStudent?.id) {
      setSelectedId(initialStudent.id);
    } else if (batchStudents?.[0]?.id) {
      setSelectedId(batchStudents[0].id);
    } else if (students[0]?.id) {
      setSelectedId(students[0].id);
    }
    setCopiedPayload(false);
    setConfirmRevoke(false);
    setActionMsg(null);
    setQrError(null);
  }, [isOpen, initialMode, initialStudent, batchStudents, students]);

  // Auto-provision cryptographic QR tokens for students missing one
  useEffect(() => {
    if (!isOpen) return;
    const candidates = viewMode === 'batch' ? effectiveBatchList : activeStudent ? [activeStudent] : [];
    const missing = candidates.filter(s => !s.qrToken || s.qrToken.trim().length < 16);
    if (missing.length === 0) return;

    let cancelled = false;
    (async () => {
      const provisioned = await ensureStudentsHaveQrTokens(missing);
      if (cancelled) return;
      setLocalOverrideMap(prev => {
        const next = { ...prev };
        provisioned.forEach(p => {
          next[p.id] = p;
        });
        return next;
      });
      onStudentUpdated?.();
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, viewMode, effectiveBatchList, activeStudent, onStudentUpdated]);

  const singlePayload = useMemo(
    () => (activeStudent ? buildStudentQrPayload(activeStudent) : ''),
    [activeStudent]
  );

  // Generate high-res QR code for single pass
  useEffect(() => {
    if (!isOpen || !singlePayload) {
      setSingleQrUrl('');
      return;
    }
    let cancelled = false;
    setQrError(null);
    QRCode.toDataURL(singlePayload, {
      width: 520,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(url => {
        if (!cancelled) setSingleQrUrl(url);
      })
      .catch(() => {
        if (!cancelled) {
          setQrError(tr(lang, 'QR কোড তৈরি করতে সমস্যা হয়েছে।', 'Failed to generate QR code.'));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, singlePayload, lang]);

  // Generate QR codes for batch sheet view when needed
  useEffect(() => {
    if (!isOpen || viewMode !== 'batch' || effectiveBatchList.length === 0) return;
    let cancelled = false;

    async function generateBatch() {
      const next: Record<string, string> = {};
      for (const stu of effectiveBatchList) {
        if (cancelled) return;
        const payload = buildStudentQrPayload(stu);
        if (!payload) continue;
        next[stu.id] = await QRCode.toDataURL(payload, {
          width: 260,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#0f172a', light: '#ffffff' },
        });
      }
      if (!cancelled) setBatchQrMap(next);
    }

    void generateBatch();
    return () => {
      cancelled = true;
    };
  }, [isOpen, viewMode, effectiveBatchList]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const schoolName =
    (lang === 'bn' ? profile?.nameBn || profile?.nameEn : profile?.nameEn || profile?.nameBn) ||
    'Icon Dreams School and College';
  const schoolNameEn = profile?.nameEn?.trim() || 'Icon Dreams School and College';
  const schoolEiin = profile?.eiin?.trim() || '140715';
  const schoolCode = profile?.schoolCode?.trim() || '5333';
  const logoSrc = profile?.logoDataUrl || SCHOOL_LOGO_URL;
  const canRegenQr = qrRegenAllowedRoles.includes(currentUser.role);

  const handleCopyPayload = async () => {
    if (!singlePayload) return;
    try {
      await navigator.clipboard.writeText(singlePayload);
      setCopiedPayload(true);
      window.setTimeout(() => setCopiedPayload(false), 2200);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  const handleRevokeAndRegenerate = async () => {
    if (!activeStudent || revoking) return;
    if (!canRegenQr) {
      const errMsg = tr(
        lang,
        'শুধুমাত্র অনুমোদিত অ্যাডমিন QR কোড বাতিল ও পুনঃতৈরি করতে পারবেন।',
        'Only authorized Administrator roles can revoke and regenerate QR codes.'
      );
      setActionMsg({ type: 'err', text: errMsg });
      return;
    }
    setRevoking(true);
    setActionMsg(null);
    try {
      const ensured = await ensureStudentQrToken(activeStudent);
      const res = await revokeAndRegenerateStudentQr({
        student: ensured,
        actor: currentUser,
      });
      if (!res.ok || !res.updatedStudent) {
        setActionMsg({ type: 'err', text: res.error || 'Failed to regenerate QR code.' });
        return;
      }
      setLocalOverrideMap(prev => ({
        ...prev,
        [res.updatedStudent!.id]: res.updatedStudent!,
      }));
      setConfirmRevoke(false);
      const okMsg = tr(
        lang,
        `পূর্বের QR বাতিল করে নতুন v${res.updatedStudent.qrTokenVersion} QR তৈরি হয়েছে।`,
        `Previous QR revoked. New QR v${res.updatedStudent.qrTokenVersion} issued.`
      );
      setActionMsg({ type: 'ok', text: okMsg });
      onNotice?.(okMsg);
      onStudentUpdated?.();
    } finally {
      setRevoking(false);
    }
  };

  const handlePrintQr = () => {
    if (typeof document === 'undefined') return;
    document.body.dataset.printStudentQr = 'true';
    const cleanup = () => {
      delete document.body.dataset.printStudentQr;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.setTimeout(() => {
      window.print();
      window.setTimeout(cleanup, 1200);
    }, 60);
  };

  const handleDownloadPngCard = async () => {
    if (!activeStudent || !singleQrUrl || downloadingPng) return;
    setDownloadingPng(true);
    try {
      const width = 760;
      const height = 980;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#faf7ee';
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(24, 24, width - 48, height - 48, 28);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#145343';
      ctx.beginPath();
      ctx.roundRect(24, 24, width - 48, 176, [28, 28, 0, 0]);
      ctx.fill();

      ctx.fillStyle = '#c89226';
      ctx.fillRect(24, 196, width - 48, 5);

      const loadImg = (src?: string) =>
        new Promise<HTMLImageElement | null>(resolve => {
          if (!src) {
            resolve(null);
            return;
          }
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = src;
        });

      const [logoImg, qrImg] = await Promise.all([loadImg(logoSrc), loadImg(singleQrUrl)]);

      if (logoImg) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.roundRect(56, 56, 88, 88, 16);
        ctx.fill();
        ctx.drawImage(logoImg, 62, 62, 76, 76);
      }

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 26px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(schoolNameEn, 164, 92, width - 210);

      ctx.fillStyle = '#d1fae5';
      ctx.font = '600 17px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        `Academic Year ${activeStudent.academicYear || academicYear} · Pass v${activeStudent.qrTokenVersion || 1}`,
        164,
        124
      );
      ctx.fillText(`EIIN: ${schoolEiin}  |  School Code: ${schoolCode}`, 164, 152);

      if (qrImg) {
        const qrBoxSize = 370;
        const qrX = (width - qrBoxSize) / 2;
        const qrY = 238;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(qrX, qrY, qrBoxSize, qrBoxSize, 22);
        ctx.fill();
        ctx.stroke();

        ctx.drawImage(qrImg, qrX + 20, qrY + 20, qrBoxSize - 40, qrBoxSize - 40);
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 34px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(activeStudent.nameEn || activeStudent.nameBn, width / 2, 672, width - 100);

      if (activeStudent.nameBn && activeStudent.nameBn !== activeStudent.nameEn) {
        ctx.fillStyle = '#475569';
        ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(activeStudent.nameBn, width / 2, 706, width - 100);
      }

      ctx.fillStyle = '#145343';
      ctx.font = 'bold 21px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        `${activeStudent.className} (${activeStudent.sectionName})  ·  Roll: ${activeStudent.rollNumber || '-'}`,
        width / 2,
        746,
        width - 100
      );

      ctx.fillStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.roundRect(80, 774, width - 160, 64, 16);
      ctx.fill();

      ctx.fillStyle = '#334155';
      ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        `Student ID: ${activeStudent.studentId}   |   Adm No: ${activeStudent.admissionNo}`,
        width / 2,
        813,
        width - 180
      );

      ctx.fillStyle = '#475569';
      ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        'Scan this encrypted attendance pass with the Smart QR Scanner.',
        width / 2,
        880
      );

      ctx.fillStyle = '#64748b';
      ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${schoolNameEn} · Token v${activeStudent.qrTokenVersion || 1}`, width / 2, 932);

      await new Promise<void>(resolve => {
        canvas.toBlob(blob => {
          if (blob) {
            const safeName = `${activeStudent.studentId}_${activeStudent.rollNumber || activeStudent.nameEn}`
              .replace(/[^a-zA-Z0-9\u0980-\u09FF_-]+/g, '_')
              .replace(/^_+|_+$/g, '');
            saveAs(blob, `Student_QR_${safeName || activeStudent.id}.png`);
          }
          resolve();
        }, 'image/png');
      });
    } finally {
      setDownloadingPng(false);
    }
  };

  const handleDownloadSinglePdf = async () => {
    if (!activeStudent || !singleQrUrl || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
      const pageW = pdf.internal.pageSize.getWidth();
      // Header bar
      pdf.setFillColor(20, 83, 67);
      pdf.rect(10, 10, pageW - 20, 28, 'F');
      pdf.setFillColor(200, 146, 38);
      pdf.rect(10, 38, pageW - 20, 1.5, 'F');

      pdf.setTextColor(255, 255, 255);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(13);
      pdf.text(schoolNameEn, pageW / 2, 21, { align: 'center' });
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.5);
      pdf.text(
        `EIIN: ${schoolEiin} | Code: ${schoolCode} | Academic Year: ${activeStudent.academicYear || academicYear}`,
        pageW / 2,
        29,
        { align: 'center' }
      );
      pdf.text('STUDENT SMART ATTENDANCE QR PASS', pageW / 2, 35, { align: 'center' });

      // Outer Card Border
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.5);
      pdf.rect(10, 10, pageW - 20, 185);

      // QR image
      const qrSize = 72;
      const qrX = (pageW - qrSize) / 2;
      pdf.setDrawColor(226, 232, 240);
      pdf.rect(qrX - 3, 48, qrSize + 6, qrSize + 6);
      pdf.addImage(singleQrUrl, 'PNG', qrX, 51, qrSize, qrSize);

      // Student Details (No sensitive PII inside QR, printed safely for staff inspection)
      pdf.setTextColor(15, 23, 42);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(14);
      pdf.text(activeStudent.nameEn || activeStudent.nameBn, pageW / 2, 138, { align: 'center' });

      pdf.setTextColor(20, 83, 67);
      pdf.setFontSize(11);
      pdf.text(
        `${activeStudent.className} (${activeStudent.sectionName}) · Roll: ${activeStudent.rollNumber || '-'}`,
        pageW / 2,
        147,
        { align: 'center' }
      );

      pdf.setFillColor(241, 245, 249);
      pdf.roundedRect(22, 155, pageW - 44, 16, 2, 2, 'F');
      pdf.setTextColor(51, 65, 85);
      pdf.setFont('courier', 'bold');
      pdf.setFontSize(9.5);
      pdf.text(
        `Student ID: ${activeStudent.studentId}  |  Adm: ${activeStudent.admissionNo}`,
        pageW / 2,
        164.5,
        { align: 'center' }
      );

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `Cryptographic Pass Version v${activeStudent.qrTokenVersion || 1} (${activeStudent.qrTokenStatus || 'active'})`,
        pageW / 2,
        180,
        { align: 'center' }
      );
      pdf.text('Present this pass to the school Smart QR Scanner at arrival.', pageW / 2, 186, {
        align: 'center',
      });

      pdf.save(`Student_QR_${activeStudent.studentId}_v${activeStudent.qrTokenVersion || 1}.pdf`);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadBatchPdf = async () => {
    if (effectiveBatchList.length === 0 || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const cols = 3;
      const rowsPerPage = 3;
      const perPage = cols * rowsPerPage;
      const marginX = 12;
      const marginY = 14;
      const cardW = 58;
      const cardH = 84;
      const gapX = 6;
      const gapY = 6;

      for (let i = 0; i < effectiveBatchList.length; i++) {
        const stu = effectiveBatchList[i];
        const slot = i % perPage;
        if (i > 0 && slot === 0) {
          pdf.addPage();
        }
        const col = slot % cols;
        const row = Math.floor(slot / cols);
        const x = marginX + col * (cardW + gapX);
        const y = marginY + row * (cardH + gapY);

        pdf.setDrawColor(203, 213, 225);
        pdf.setLineWidth(0.4);
        pdf.roundedRect(x, y, cardW, cardH, 2.5, 2.5);

        pdf.setFillColor(20, 83, 67);
        pdf.rect(x, y, cardW, 12, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7);
        pdf.text(schoolNameEn.slice(0, 32), x + cardW / 2, y + 5.5, { align: 'center' });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(5.8);
        pdf.text(`QR PASS v${stu.qrTokenVersion || 1} · ${stu.academicYear || academicYear}`, x + cardW / 2, y + 9.5, {
          align: 'center',
        });

        let qrImg = batchQrMap[stu.id];
        if (!qrImg) {
          const payload = buildStudentQrPayload(stu);
          if (payload) {
            qrImg = await QRCode.toDataURL(payload, { width: 220, margin: 1 });
          }
        }
        if (qrImg) {
          pdf.addImage(qrImg, 'PNG', x + 9, y + 15, 40, 40);
        }

        pdf.setTextColor(15, 23, 42);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8.2);
        pdf.text((stu.nameEn || stu.nameBn).slice(0, 26), x + cardW / 2, y + 62, { align: 'center' });

        pdf.setTextColor(20, 83, 67);
        pdf.setFontSize(7.5);
        pdf.text(`${stu.className} (${stu.sectionName}) · Roll ${stu.rollNumber || '-'}`, x + cardW / 2, y + 68, {
          align: 'center',
        });

        pdf.setTextColor(100, 116, 139);
        pdf.setFont('courier', 'normal');
        pdf.setFontSize(7);
        pdf.text(`ID: ${stu.studentId}`, x + cardW / 2, y + 74, { align: 'center' });
        pdf.text(`Adm: ${stu.admissionNo}`, x + cardW / 2, y + 79, { align: 'center' });
      }

      pdf.save(`Student_QR_Passes_Batch_${effectiveBatchList.length}.pdf`);
      onNotice?.(tr(lang, 'ব্যাচ QR PDF ডাউনলোড হয়েছে।', 'Batch QR PDF downloaded.'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-labelledby="student-qr-modal-title"
      >
        <div
          className={`w-full ${
            viewMode === 'batch' ? 'max-w-4xl' : 'max-w-md'
          } bg-white dark:bg-[#0c1420] border border-stone-200/90 dark:border-emerald-500/20 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col transition-all`}
          onClick={e => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div className="px-4 py-3.5 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-[#f7f5f0] dark:bg-slate-900/70 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#145343] text-white flex items-center justify-center shrink-0">
                <QrCode className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="student-qr-modal-title"
                  className="text-sm font-bold text-slate-900 dark:text-white truncate"
                >
                  {tr(lang, 'এনক্রিপ্টেড শিক্ষার্থী QR কার্ড', 'Cryptographic Student QR Pass')}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {tr(lang, 'ব্যক্তিগত তথ্য ছাড়াই নিরাপদ র‍্যান্ডম টোকেন ভিত্তিক QR পাস', 'Random opaque non-guessable token with zero PII in QR')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {effectiveBatchList.length > 1 && (
                <div className="flex items-center bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-lg p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setViewMode('single')}
                    className={`px-2 py-1 rounded-md flex items-center gap-1 ${
                      viewMode === 'single'
                        ? 'bg-[#145343] text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <User className="w-3 h-3" />
                    <span className="hidden sm:inline">{tr(lang, 'একক', 'Single')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('batch')}
                    className={`px-2 py-1 rounded-md flex items-center gap-1 ${
                      viewMode === 'batch'
                        ? 'bg-[#145343] text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Grid2x2 className="w-3 h-3" />
                    <span className="hidden sm:inline">
                      {tr(lang, `সব (${formatNum(effectiveBatchList.length, lang)})`, `Batch (${effectiveBatchList.length})`)}
                    </span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close Student QR modal"
                className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-stone-200/60 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Modal Body */}
          {viewMode === 'single' ? (
            <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
              {mergedStudents.length > 0 && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    {tr(lang, 'শিক্ষার্থী নির্বাচন করুন', 'Select Student')}
                  </label>
                  <select
                    value={activeStudent?.id || ''}
                    onChange={e => {
                      setSelectedId(e.target.value);
                      setConfirmRevoke(false);
                      setActionMsg(null);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 text-xs font-semibold bg-[#f7f5f0] dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:outline-none"
                  >
                    {mergedStudents.map(s => (
                      <option key={s.id} value={s.id}>
                        #{s.rollNumber || '-'} · {lang === 'bn' ? s.nameBn || s.nameEn : s.nameEn} ({s.className}-{s.sectionName}) · {s.studentId}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {activeStudent ? (
                <>
                  {/* Scannable Card Preview */}
                  <div className="rounded-2xl border border-stone-200 dark:border-slate-700/80 bg-[#f7f5f0]/75 dark:bg-slate-900/60 p-4 flex flex-col items-center text-center space-y-3">
                    <div className="flex items-center justify-between w-full gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {profile?.logoDataUrl ? (
                          <img src={profile.logoDataUrl} alt="" className="w-8 h-8 rounded object-contain shrink-0" />
                        ) : (
                          <SchoolCrestLogo className="w-8 h-8 shrink-0" />
                        )}
                        <div className="text-left min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-white leading-tight truncate">
                            {schoolName}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                            EIIN: {schoolEiin} · {activeStudent.academicYear || academicYear}
                          </div>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0">
                        <ShieldCheck className="w-3 h-3" />
                        v{activeStudent.qrTokenVersion || 1}
                      </span>
                    </div>

                    {/* White Quiet Zone */}
                    <div className="bg-white p-3.5 rounded-2xl border border-stone-200 shadow-xs">
                      {qrError ? (
                        <div className="w-44 h-44 flex items-center justify-center text-xs text-rose-600 px-3">
                          {qrError}
                        </div>
                      ) : singleQrUrl ? (
                        <img
                          src={singleQrUrl}
                          alt={`QR code for ${activeStudent.nameEn}`}
                          className="w-44 h-44 sm:w-48 sm:h-48 block select-none"
                        />
                      ) : (
                        <div className="w-44 h-44 flex items-center justify-center text-xs text-slate-400">
                          {tr(lang, 'QR তৈরি হচ্ছে...', 'Generating QR...')}
                        </div>
                      )}
                    </div>

                    <div className="space-y-0.5">
                      <div className="text-base font-bold text-slate-900 dark:text-white">
                        {lang === 'bn' ? activeStudent.nameBn || activeStudent.nameEn : activeStudent.nameEn}
                      </div>
                      <div className="text-xs font-semibold text-[#145343] dark:text-emerald-300">
                        {activeStudent.className} ({activeStudent.sectionName}) · {tr(lang, 'রোল', 'Roll')}:{' '}
                        <span className="tabular-nums">{formatNum(activeStudent.rollNumber || '-', lang)}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        ID: {activeStudent.studentId} · Adm: {activeStudent.admissionNo}
                      </div>
                    </div>
                  </div>

                  {actionMsg && (
                    <div
                      className={`px-3 py-2 rounded-xl text-xs font-medium border ${
                        actionMsg.type === 'ok'
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                          : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                      }`}
                    >
                      {actionMsg.text}
                    </div>
                  )}

                  {/* Opaque Token Payload Copy */}
                  <div className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <QrCode className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1" />
                    <input
                      type="text"
                      readOnly
                      value={singlePayload}
                      aria-label="Student opaque QR token payload"
                      onClick={e => e.currentTarget.select()}
                      className="flex-1 min-w-0 text-[11px] font-mono bg-transparent text-slate-600 dark:text-slate-300 focus:outline-none truncate"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyPayload()}
                      className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-colors ${
                        copiedPayload
                          ? 'bg-emerald-600 text-white'
                          : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {copiedPayload ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedPayload ? tr(lang, 'কপি!', 'Copied') : tr(lang, 'কপি', 'Copy')}</span>
                    </button>
                  </div>

                  {/* Download PNG / PDF & Print Actions */}
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDownloadPngCard()}
                      disabled={!singleQrUrl || downloadingPng}
                      className="min-h-[40px] px-2.5 py-2 rounded-xl text-xs font-semibold bg-[#145343] hover:bg-[#0f4235] disabled:opacity-50 text-white flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      <span>{downloadingPng ? '...' : 'PNG'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDownloadSinglePdf()}
                      disabled={!singleQrUrl || downloadingPdf}
                      className="min-h-[40px] px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-emerald-700 hover:bg-slate-800 dark:hover:bg-emerald-600 disabled:opacity-50 text-white flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <FileDown className="w-3.5 h-3.5 shrink-0" />
                      <span>{downloadingPdf ? '...' : 'PDF'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handlePrintQr}
                      disabled={!singleQrUrl}
                      className="min-h-[40px] px-2.5 py-2 rounded-xl text-xs font-semibold bg-stone-100 dark:bg-slate-800 hover:bg-stone-200 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-100 border border-stone-200 dark:border-slate-700 flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5 shrink-0" />
                      <span>{tr(lang, 'প্রিন্ট', 'Print')}</span>
                    </button>
                  </div>

                  {/* Admin Revoke & Regenerate QR Token */}
                  {canRegenQr && (
                    <div className="pt-1 border-t border-stone-100 dark:border-slate-800">
                      {!confirmRevoke ? (
                        <button
                          type="button"
                          onClick={() => setConfirmRevoke(true)}
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 hover:bg-amber-100 dark:hover:bg-amber-950/70 flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{tr(lang, 'পুরাতন QR বাতিল ও নতুন তৈরি (Revoke & Regenerate)', 'Revoke & Regenerate QR Code')}</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={revoking}
                            onClick={() => void handleRevokeAndRegenerate()}
                            className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white"
                          >
                            {revoking
                              ? tr(lang, 'বাতিল হচ্ছে...', 'Revoking...')
                              : tr(lang, 'নিশ্চিত: পুরাতন QR বাতিল করুন', 'Confirm Revoke & Issue New')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevoke(false)}
                            className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold border border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                          >
                            {tr(lang, 'বাতিল', 'Cancel')}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="py-10 text-center text-xs text-slate-500">
                  {tr(lang, 'কোনো সক্রিয় শিক্ষার্থী পাওয়া যায়নি।', 'No students available.')}
                </div>
              )}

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
                  <span>{tr(lang, 'স্মার্ট QR ক্যামেরা স্ক্যানার খুলুন', 'Open Smart QR Attendance Scanner')}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 dark:text-slate-300 font-medium">
                  {tr(
                    lang,
                    `মোট ${formatNum(effectiveBatchList.length, lang)}টি এনক্রিপ্টেড QR পাস প্রস্তুত`,
                    `${effectiveBatchList.length} cryptographic QR passes ready`
                  )}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {onOpenScanner && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenScanner();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#bfd5cc] dark:border-emerald-800 bg-[#eef5f2] dark:bg-emerald-950/50 text-[#145343] dark:text-emerald-300 font-semibold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ScanLine className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'স্মার্ট স্ক্যানার', 'Scanner')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={downloadingPdf}
                    onClick={() => void handleDownloadBatchPdf()}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-700 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>{downloadingPdf ? '...' : tr(lang, 'বাল্ক PDF ডাউনলোড', 'Download Batch PDF')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintQr}
                    className="px-3.5 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'সব QR প্রিন্ট', 'Print All')}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {effectiveBatchList.map(stu => (
                  <div
                    key={stu.id}
                    className="rounded-xl border border-stone-200 dark:border-slate-800 bg-[#faf8f3] dark:bg-slate-900/70 p-3 flex items-center gap-3"
                  >
                    <div className="bg-white p-1.5 rounded-lg border border-stone-200 shrink-0">
                      {batchQrMap[stu.id] ? (
                        <img src={batchQrMap[stu.id]} alt={stu.nameEn} className="w-16 h-16 block" />
                      ) : (
                        <div className="w-16 h-16 flex items-center justify-center text-[10px] text-slate-400">...</div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {lang === 'bn' ? stu.nameBn || stu.nameEn : stu.nameEn}
                      </div>
                      <div className="text-[11px] font-semibold text-[#145343] dark:text-emerald-400">
                        {stu.className}-{stu.sectionName} · {tr(lang, 'রোল', 'Roll')} {formatNum(stu.rollNumber || '-', lang)}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 truncate">
                        {stu.studentId} · v{stu.qrTokenVersion || 1}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(stu.id);
                          setViewMode('single');
                        }}
                        className="mt-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        {tr(lang, 'বড় কার্ড / PDF / বাতিল', 'Card / PDF / Revoke')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Dedicated A4 Print Sheet for Student QR Cards (shown only when data-print-student-qr="true") */}
      <div className="student-qr-print-sheet hidden fixed inset-0 bg-white text-slate-900 p-6 overflow-visible">
        {viewMode === 'single' && activeStudent && singleQrUrl ? (
          <div className="w-full h-full flex items-center justify-center">
            <div className="w-[440px] border-2 border-[#145343] rounded-3xl overflow-hidden bg-white">
              <div className="bg-[#145343] text-white px-6 py-4 flex items-center gap-3.5 border-b-4 border-[#c89226]">
                {profile?.logoDataUrl ? (
                  <img src={profile.logoDataUrl} alt="" className="w-12 h-12 rounded bg-white p-1 object-contain shrink-0" />
                ) : (
                  <SchoolCrestLogo className="w-12 h-12 shrink-0" />
                )}
                <div>
                  <div className="text-base font-bold leading-tight">{schoolName}</div>
                  <div className="text-[11px] text-emerald-100 mt-0.5">
                    Academic Year {activeStudent.academicYear || academicYear} · Pass v{activeStudent.qrTokenVersion || 1}
                  </div>
                  <div className="text-[10px] text-emerald-100/90 font-mono">
                    EIIN: {schoolEiin} | Code: {schoolCode}
                  </div>
                </div>
              </div>
              <div className="p-6 flex flex-col items-center text-center space-y-3">
                <div className="p-3 border border-slate-300 rounded-2xl bg-white">
                  <img src={singleQrUrl} alt={activeStudent.nameEn} className="w-56 h-56 block" />
                </div>
                <div>
                  <div className="text-xl font-bold text-slate-900">
                    {activeStudent.nameEn}
                    {activeStudent.nameBn && activeStudent.nameBn !== activeStudent.nameEn
                      ? ` (${activeStudent.nameBn})`
                      : ''}
                  </div>
                  <div className="text-sm font-semibold text-[#145343] mt-0.5">
                    {activeStudent.className} ({activeStudent.sectionName}) · Roll: {activeStudent.rollNumber || '-'}
                  </div>
                  <div className="text-xs text-slate-600 font-mono mt-1">
                    ID: {activeStudent.studentId} | Adm No: {activeStudent.admissionNo}
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 max-w-xs">
                  Scan this QR pass using the School ERP Smart Attendance Scanner for instant daily attendance.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-3 w-full">
            {effectiveBatchList.map(stu => (
              <div
                key={stu.id}
                className="border border-slate-400 rounded-xl p-2.5 flex flex-col items-center text-center bg-white break-inside-avoid"
              >
                <div className="text-[10px] font-bold text-[#145343] truncate w-full">{schoolName}</div>
                <div className="my-1.5 p-1 border border-slate-200 rounded bg-white">
                  {batchQrMap[stu.id] && (
                    <img src={batchQrMap[stu.id]} alt={stu.nameEn} className="w-28 h-28 block" />
                  )}
                </div>
                <div className="text-xs font-bold text-slate-900 truncate w-full">{stu.nameEn}</div>
                <div className="text-[10px] font-semibold text-slate-700">
                  {stu.className}-{stu.sectionName} · Roll {stu.rollNumber || '-'}
                </div>
                <div className="text-[9px] font-mono text-slate-500">
                  {stu.studentId} · v{stu.qrTokenVersion || 1}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
};
