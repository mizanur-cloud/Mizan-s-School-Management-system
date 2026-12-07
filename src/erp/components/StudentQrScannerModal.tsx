import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clock,
  ImageUp,
  RefreshCw,
  ScanLine,
  Search,
  SwitchCamera,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AttendanceStatus, ErpLanguage, ErpUserRole, StudentRecord } from '../types';
import { formatNum, tr } from '../i18n';
import { markStudentAttendanceByQr, resolveStudentFromQrPayload } from '../../utils/studentQrUtils';

interface StudentQrScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: ErpLanguage;
  students: StudentRecord[];
  academicYear: string;
  currentUser: { username: string; role: ErpUserRole };
  initialDate?: string;
  onChanged: () => void;
  onNotice?: (msg: string) => void;
}

type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
};

interface ScannedLogItem {
  student: StudentRecord;
  status: AttendanceStatus;
  scannedAt: string;
  alreadyMarked: boolean;
}

function playBeepSound(toneHz: number) {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(toneHz, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.17);
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // Ignore audio context restrictions
  }
}

export const StudentQrScannerModal: React.FC<StudentQrScannerModalProps> = ({
  isOpen,
  onClose,
  lang,
  students,
  academicYear,
  currentUser,
  initialDate,
  onChanged,
  onNotice,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const cooldownMapRef = useRef<Map<string, number>>(new Map());
  const lastInvalidRef = useRef<{ value: string; at: number }>({ value: '', at: 0 });
  const processingRef = useRef(false);

  const [scanDate, setScanDate] = useState(
    () => initialDate || new Date().toISOString().slice(0, 10)
  );
  const [scanModeStatus, setScanModeStatus] = useState<'Present' | 'Late'>('Present');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'error'>('starting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [scanBanner, setScanBanner] = useState<{
    type: 'success' | 'info' | 'warn';
    text: string;
  } | null>(null);
  const [scannedLogs, setScannedLogs] = useState<ScannedLogItem[]>([]);
  const [manualInput, setManualInput] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (isOpen && initialDate) {
      setScanDate(initialDate);
    }
  }, [isOpen, initialDate]);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        try {
          track.stop();
        } catch {
          // Ignore stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    stopCamera();
    onClose();
  }, [stopCamera, onClose]);

  const processMatchedStudent = useCallback(
    async (student: StudentRecord, forceBypassCooldown = false) => {
      const nowMs = Date.now();
      const lastAt = cooldownMapRef.current.get(student.id) || 0;
      if (!forceBypassCooldown && nowMs - lastAt < 2500) {
        return;
      }
      cooldownMapRef.current.set(student.id, nowMs);

      if (processingRef.current) return;
      processingRef.current = true;
      try {
        const res = await markStudentAttendanceByQr({
          student,
          date: scanDate,
          status: scanModeStatus,
          academicYear,
          actor: currentUser,
        });

        const studentDisplay = lang === 'bn' ? student.nameBn || student.nameEn : student.nameEn;
        if (soundEnabled) {
          playBeepSound(res.alreadyMarkedSame ? 620 : 920);
        }

        if (res.alreadyMarkedSame) {
          setScanBanner({
            type: 'info',
            text: tr(
              lang,
              `${studentDisplay} (রোল ${student.rollNumber || '-'}) — ${scanDate} তারিখে ইতিমধ্যে ${res.newStatus} চিহ্নিত রয়েছে।`,
              `${studentDisplay} (Roll ${student.rollNumber || '-'}) is already marked ${res.newStatus} on ${scanDate}.`
            ),
          });
        } else {
          onChanged();
          const okText = tr(
            lang,
            `উপস্থিতি সংরক্ষিত: ${studentDisplay} (${student.className}-${student.sectionName}, রোল ${student.rollNumber || '-'}) → ${scanModeStatus}`,
            `Marked ${scanModeStatus}: ${studentDisplay} (${student.className}-${student.sectionName}, Roll ${student.rollNumber || '-'})`
          );
          setScanBanner({ type: 'success', text: okText });
          onNotice?.(okText);
        }

        const timeLabel = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setScannedLogs(prev => {
          const withoutSame = prev.filter(item => item.student.id !== student.id);
          return [
            {
              student,
              status: res.newStatus,
              scannedAt: timeLabel,
              alreadyMarked: res.alreadyMarkedSame,
            },
            ...withoutSame,
          ].slice(0, 60);
        });
      } catch (err) {
        setScanBanner({
          type: 'warn',
          text: err instanceof Error ? err.message : tr(lang, 'হাজিরা সংরক্ষণ করা যায়নি।', 'Failed to save attendance.'),
        });
      } finally {
        processingRef.current = false;
      }
    },
    [scanDate, scanModeStatus, academicYear, currentUser, lang, soundEnabled, onChanged, onNotice]
  );

  const handleDecodedPayload = useCallback(
    (rawPayload: string, fromManualOrUpload = false) => {
      const trimmed = rawPayload.trim();
      if (!trimmed) return;

      const matched = resolveStudentFromQrPayload(trimmed, students);
      if (matched) {
        void processMatchedStudent(matched, fromManualOrUpload);
        return;
      }

      const now = Date.now();
      if (
        fromManualOrUpload ||
        lastInvalidRef.current.value !== trimmed ||
        now - lastInvalidRef.current.at > 2000
      ) {
        lastInvalidRef.current = { value: trimmed, at: now };
        setScanBanner({
          type: 'warn',
          text: tr(
            lang,
            'QR কোড পাওয়া গেছে, কিন্তু ডাটাবেসের কোনো শিক্ষার্থীর সাথে মেলেনি।',
            'QR detected, but no matching student record was found.'
          ),
        });
      }
    },
    [students, processMatchedStudent, lang]
  );

  const handleQuickStatusOverride = async (student: StudentRecord, nextStatus: AttendanceStatus) => {
    try {
      await markStudentAttendanceByQr({
        student,
        date: scanDate,
        status: nextStatus,
        academicYear,
        actor: currentUser,
      });
      onChanged();
      setScannedLogs(prev =>
        prev.map(item =>
          item.student.id === student.id ? { ...item, status: nextStatus, alreadyMarked: false } : item
        )
      );
      setScanBanner({
        type: 'success',
        text: tr(
          lang,
          `${lang === 'bn' ? student.nameBn || student.nameEn : student.nameEn}-এর উপস্থিতি "${nextStatus}" করা হয়েছে।`,
          `Updated ${student.nameEn} to ${nextStatus}.`
        ),
      });
    } catch {
      // Ignore override errors
    }
  };

  // Start camera & continuous scan loop
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }

    let cancelled = false;
    setCameraState('starting');
    setErrorMessage(null);

    const startCameraAndLoop = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraState('error');
        setErrorMessage(
          tr(
            lang,
            'এই ব্রাউজার বা ডিভাইসে সরাসরি ক্যামেরা অ্যাক্সেস পাওয়া যাচ্ছে না। নিচে QR ছবি আপলোড করে বা আইডি লিখে উপস্থিতি নিন।',
            'Direct camera access is unavailable in this browser. Upload a QR photo or enter Student ID below.'
          )
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }

        video.srcObject = stream;
        await video.play();
        if (cancelled) {
          stopCamera();
          return;
        }

        setCameraState('active');

        let detector: BarcodeDetectorLike | null = null;
        if ('BarcodeDetector' in window) {
          try {
            const BD = (
              window as unknown as {
                BarcodeDetector: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
              }
            ).BarcodeDetector;
            detector = new BD({ formats: ['qr_code'] });
          } catch {
            detector = null;
          }
        }

        let lastScanAt = 0;
        let nativeBusy = false;

        const scanFrame = () => {
          if (cancelled) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) {
            rafRef.current = window.requestAnimationFrame(scanFrame);
            return;
          }

          const now = performance.now();
          if (now - lastScanAt >= 130) {
            lastScanAt = now;

            if (detector && !nativeBusy) {
              nativeBusy = true;
              detector
                .detect(v)
                .then(codes => {
                  nativeBusy = false;
                  if (cancelled) return;
                  const first = codes.find(c => Boolean(c.rawValue));
                  if (first?.rawValue) {
                    handleDecodedPayload(first.rawValue);
                  }
                })
                .catch(() => {
                  nativeBusy = false;
                });
            }

            let canvas = canvasRef.current;
            if (!canvas) {
              canvas = document.createElement('canvas');
              canvasRef.current = canvas;
            }
            const maxDim = 640;
            const scale = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight));
            const targetW = Math.max(1, Math.floor(v.videoWidth * scale));
            const targetH = Math.max(1, Math.floor(v.videoHeight * scale));
            if (canvas.width !== targetW || canvas.height !== targetH) {
              canvas.width = targetW;
              canvas.height = targetH;
            }
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, targetW, targetH);
              const imgData = ctx.getImageData(0, 0, targetW, targetH);
              const decoded = jsQR(imgData.data, targetW, targetH, {
                inversionAttempts: 'attemptBoth',
              });
              if (decoded?.data) {
                handleDecodedPayload(decoded.data);
              }
            }
          }

          if (!cancelled) {
            rafRef.current = window.requestAnimationFrame(scanFrame);
          }
        };

        rafRef.current = window.requestAnimationFrame(scanFrame);
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        setCameraState('error');
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMessage(
            tr(
              lang,
              'ক্যামেরা পারমিশন দেওয়া হয়নি। ব্রাউজারে ক্যামেরা অনুমতি দিন অথবা নিচ থেকে QR ছবি আপলোড করুন।',
              'Camera permission denied. Allow camera access or upload a QR image below.'
            )
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMessage(
            tr(
              lang,
              'কোনো ক্যামেরা পাওয়া যায়নি। নিচ থেকে QR কোডের ছবি আপলোড করে বা আইডি লিখে স্ক্যান করুন।',
              'No camera detected. Upload a QR image or type Student ID below.'
            )
          );
        } else {
          setErrorMessage(
            tr(
              lang,
              'ক্যামেরা চালু করা যায়নি। পুনরায় চেষ্টা করুন অথবা QR ছবি আপলোড করুন।',
              'Unable to start camera. Retry or upload a QR image.'
            )
          );
        }
      }
    };

    void startCameraAndLoop();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [isOpen, facingMode, retryNonce, stopCamera, handleDecodedPayload, lang]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleClose]);

  const handleUploadQrImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read-failed'));
        reader.readAsDataURL(file);
      });

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('img-failed'));
        image.src = dataUrl;
      });

      const maxSide = 1200;
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.floor(img.width * scale));
      const h = Math.max(1, Math.floor(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const result = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });

      if (result?.data) {
        handleDecodedPayload(result.data, true);
      } else {
        setScanBanner({
          type: 'warn',
          text: tr(
            lang,
            'আপলোড করা ছবিতে কোনো বৈধ QR কোড পাওয়া যায়নি।',
            'No valid QR code found in the uploaded image.'
          ),
        });
      }
    } catch {
      setScanBanner({
        type: 'warn',
        text: tr(lang, 'ছবিটি পড়া যায়নি। স্পষ্ট QR কোডের ছবি দিন।', 'Failed to read image file.'),
      });
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    handleDecodedPayload(manualInput, true);
    setManualInput('');
  };

  if (!isOpen) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-qr-scanner-title"
    >
      <div
        className="w-full max-w-3xl bg-white dark:bg-[#0c1420] border border-stone-200/90 dark:border-emerald-500/25 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-[#f7f5f0] dark:bg-slate-900/80 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#145343] text-white flex items-center justify-center shrink-0">
              <ScanLine className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3
                id="student-qr-scanner-title"
                className="text-sm font-bold text-slate-900 dark:text-white truncate"
              >
                {tr(lang, 'শিক্ষার্থী QR উপস্থিতি ক্যামেরা স্ক্যানার', 'Student QR Attendance Camera Scanner')}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {tr(
                  lang,
                  'শিক্ষার্থীর QR কোড ক্যামেরার সামনে ধরলে সাথে সাথে হাজিরা সংরক্ষিত হবে',
                  'Point camera at student QR passes to record daily attendance automatically'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled(s => !s)}
              title={soundEnabled ? tr(lang, 'সাউন্ড বন্ধ করুন', 'Mute beep') : tr(lang, 'সাউন্ড চালু করুন', 'Unmute beep')}
              className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-stone-200/70 dark:hover:bg-slate-800"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            </button>
            <button
              type="button"
              onClick={() => setFacingMode(prev => (prev === 'environment' ? 'user' : 'environment'))}
              title={tr(lang, 'ক্যামেরা পরিবর্তন করুন', 'Switch Camera')}
              aria-label="Switch camera"
              className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-stone-200/70 dark:hover:bg-slate-800"
            >
              <SwitchCamera className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close scanner"
              className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-stone-200/70 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Date & Mark Mode Bar */}
        <div className="px-4 py-2.5 border-b border-stone-200 dark:border-slate-800 bg-white dark:bg-[#0f1722] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <label className="font-semibold text-slate-600 dark:text-slate-300">
              {tr(lang, 'হাজিরার তারিখ:', 'Date:')}
            </label>
            <input
              type="date"
              value={scanDate}
              onChange={e => setScanDate(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
              {tr(lang, 'স্ক্যান মোড:', 'Mark as:')}
            </span>
            <button
              type="button"
              onClick={() => setScanModeStatus('Present')}
              className={`px-2.5 py-1 rounded-lg font-semibold border transition-colors ${
                scanModeStatus === 'Present'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {tr(lang, 'উপস্থিত (Present)', 'Present')}
            </button>
            <button
              type="button"
              onClick={() => setScanModeStatus('Late')}
              className={`px-2.5 py-1 rounded-lg font-semibold border transition-colors ${
                scanModeStatus === 'Late'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {tr(lang, 'বিলম্ব (Late)', 'Late')}
            </button>
          </div>
        </div>

        {/* Main 2-Column Content */}
        <div className="p-4 grid grid-cols-1 md:grid-cols-12 gap-4 overflow-y-auto">
          {/* Left: Camera & Manual Fallbacks */}
          <div className="md:col-span-7 space-y-3">
            <div className="relative w-full aspect-[4/3] rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={`w-full h-full object-cover ${cameraState === 'active' ? 'opacity-100' : 'opacity-20'}`}
              />

              {cameraState === 'active' && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="relative w-48 h-48 sm:w-56 sm:h-56">
                    <span className="absolute top-0 left-0 w-7 h-7 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                    <span className="absolute top-0 right-0 w-7 h-7 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                    <span className="absolute bottom-0 left-0 w-7 h-7 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                    <span className="absolute bottom-0 right-0 w-7 h-7 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />
                    <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-emerald-400/80 animate-pulse" />
                  </div>
                </div>
              )}

              {cameraState === 'starting' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/90 px-4 text-center">
                  <Camera className="w-8 h-8 text-emerald-400 animate-pulse" />
                  <div className="text-xs font-semibold">{tr(lang, 'ক্যামেরা চালু হচ্ছে...', 'Starting camera...')}</div>
                </div>
              )}

              {cameraState === 'error' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-5 text-center bg-slate-950/90">
                  <AlertCircle className="w-8 h-8 text-amber-400" />
                  <p className="text-xs text-slate-200 leading-relaxed max-w-xs">{errorMessage}</p>
                  <button
                    type="button"
                    onClick={() => setRetryNonce(n => n + 1)}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'আবার চেষ্টা করুন', 'Retry Camera')}</span>
                  </button>
                </div>
              )}
            </div>

            {scanBanner && (
              <div
                className={`px-3 py-2 rounded-xl border text-xs flex items-center gap-2 ${
                  scanBanner.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200'
                    : scanBanner.type === 'info'
                    ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800/70 text-sky-800 dark:text-sky-200'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200'
                }`}
              >
                {scanBanner.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="font-medium">{scanBanner.text}</span>
              </div>
            )}

            {/* Fallbacks: Upload QR Image & Manual ID Input */}
            <div className="space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={e => void handleUploadQrImage(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold bg-[#eef5f2] dark:bg-emerald-950/50 text-[#145343] dark:text-emerald-300 border border-[#bfd5cc] dark:border-emerald-800/70 hover:bg-[#dfece6] dark:hover:bg-emerald-950/80 flex items-center justify-center gap-2 transition-colors"
              >
                <ImageUp className="w-4 h-4" />
                <span>{tr(lang, 'গ্যালারি থেকে QR ছবি আপলোড করে স্ক্যান করুন', 'Upload QR Code Image to Scan')}</span>
              </button>

              <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={manualInput}
                    onChange={e => setManualInput(e.target.value)}
                    placeholder={tr(lang, 'অথবা Student ID / Admission No লিখে Enter দিন...', 'Or type Student ID / Adm No and press Enter...')}
                    className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs bg-[#f7f5f0] dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-[38px] px-3.5 rounded-xl bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 dark:hover:bg-slate-600 text-white text-xs font-semibold shrink-0"
                >
                  {tr(lang, 'উপস্থিতি দিন', 'Mark')}
                </button>
              </form>
            </div>
          </div>

          {/* Right: Live Session Scanned Log */}
          <div className="md:col-span-5 flex flex-col rounded-xl border border-stone-200 dark:border-slate-800 bg-[#f7f5f0]/60 dark:bg-slate-900/50 overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between text-xs bg-white/70 dark:bg-slate-900/80">
              <span className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
                <span>{tr(lang, 'আজকের স্ক্যান তালিকা', 'Scanned This Session')}</span>
              </span>
              <span className="px-2 py-0.5 rounded-full bg-[#145343] text-white font-mono text-[11px] font-bold tabular-nums">
                {formatNum(scannedLogs.length, lang)}
              </span>
            </div>

            <div className="flex-1 max-h-[340px] md:max-h-[410px] overflow-y-auto divide-y divide-stone-200/70 dark:divide-slate-800">
              {scannedLogs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1">
                  <ScanLine className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-600" />
                  <p>
                    {tr(
                      lang,
                      'এখনো কোনো শিক্ষার্থী স্ক্যান করা হয়নি। ক্যামেরার সামনে শিক্ষার্থীর QR কার্ড ধরুন।',
                      'No students scanned yet. Hold a student QR card in front of the camera.'
                    )}
                  </p>
                </div>
              ) : (
                scannedLogs.map(item => (
                  <div key={item.student.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-white truncate">
                        {lang === 'bn' ? item.student.nameBn || item.student.nameEn : item.student.nameEn}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {item.student.className}-{item.student.sectionName} · {tr(lang, 'রোল', 'Roll')} {formatNum(item.student.rollNumber || '-', lang)} · {item.scannedAt}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {(['Present', 'Late', 'Absent'] as AttendanceStatus[]).map(st => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => void handleQuickStatusOverride(item.student, st)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                            item.status === st
                              ? st === 'Present'
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : st === 'Late'
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-rose-600 text-white border-rose-600'
                              : 'border-stone-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {st[0]}
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
