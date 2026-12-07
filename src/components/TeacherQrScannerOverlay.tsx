import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  Camera,
  ImageUp,
  RefreshCw,
  ScanLine,
  Search,
  SwitchCamera,
  X,
} from 'lucide-react';
import { Teacher } from '../types';
import { resolveTeacherFromQrPayload } from '../utils/teacherQrUtils';

interface TeacherQrScannerOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  teachers: Teacher[];
  onTeacherMatched: (teacher: Teacher) => void;
}

type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
};

export const TeacherQrScannerOverlay: React.FC<TeacherQrScannerOverlayProps> = ({
  isOpen,
  onClose,
  teachers,
  onTeacherMatched,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastInvalidScanRef = useRef<{ value: string; at: number }>({ value: '', at: 0 });
  const isMatchedRef = useRef(false);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'error'>('starting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);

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
          // Ignore track stop errors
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

  const handleDecodedPayload = useCallback(
    (rawPayload: string) => {
      if (isMatchedRef.current) return;
      const trimmed = rawPayload.trim();
      if (!trimmed) return;

      const matched = resolveTeacherFromQrPayload(trimmed, teachers);
      if (matched) {
        isMatchedRef.current = true;
        stopCamera();
        onTeacherMatched(matched);
        onClose();
        return;
      }

      const now = Date.now();
      if (
        lastInvalidScanRef.current.value !== trimmed ||
        now - lastInvalidScanRef.current.at > 1800
      ) {
        lastInvalidScanRef.current = { value: trimmed, at: now };
        setScanFeedback(
          'QR কোড পাওয়া গেছে, কিন্তু এটি কোনো শিক্ষকের রুটিনের সাথে মেলেনি। আবার চেষ্টা করুন।'
        );
      }
    },
    [teachers, stopCamera, onTeacherMatched, onClose]
  );

  // Start camera & scan loop whenever overlay opens or camera facing changes
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }

    let cancelled = false;
    isMatchedRef.current = false;
    setCameraState('starting');
    setErrorMessage(null);
    setScanFeedback(null);

    const startCameraAndLoop = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraState('error');
        setErrorMessage(
          'এই ব্রাউজার বা ডিভাইসে সরাসরি ক্যামেরা অ্যাক্সেস পাওয়া যাচ্ছে না। নিচে QR ছবি আপলোড করে স্ক্যান করুন।'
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

        // Optional native BarcodeDetector fast-path on Chromium/Android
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
          if (cancelled || isMatchedRef.current) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) {
            rafRef.current = window.requestAnimationFrame(scanFrame);
            return;
          }

          const now = performance.now();
          if (now - lastScanAt >= 115) {
            lastScanAt = now;

            if (detector && !nativeBusy) {
              nativeBusy = true;
              detector
                .detect(v)
                .then(codes => {
                  nativeBusy = false;
                  if (cancelled || isMatchedRef.current) return;
                  const first = codes.find(c => Boolean(c.rawValue));
                  if (first?.rawValue) {
                    handleDecodedPayload(first.rawValue);
                  }
                })
                .catch(() => {
                  nativeBusy = false;
                });
            }

            // Universal jsQR frame decode (works across iOS Safari, Firefox, Chrome, Desktop)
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

          if (!cancelled && !isMatchedRef.current) {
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
            'ক্যামেরা পারমিশন দেওয়া হয়নি। অনুগ্রহ করে ব্রাউজারে ক্যামেরা অনুমতি দিন অথবা নিচ থেকে QR ছবি আপলোড করুন।'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMessage(
            'কোনো ক্যামেরা পাওয়া যায়নি। নিচ থেকে QR কোডের ছবি আপলোড করেও স্ক্যান করতে পারবেন।'
          );
        } else {
          setErrorMessage(
            'ক্যামেরা চালু করা যায়নি। পুনরায় চেষ্টা করুন অথবা QR ছবি আপলোড করুন।'
          );
        }
      }
    };

    void startCameraAndLoop();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [isOpen, facingMode, retryNonce, stopCamera, handleDecodedPayload]);

  // Close cleanly on Escape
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
    setScanFeedback(null);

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
        handleDecodedPayload(result.data);
      } else {
        setScanFeedback('আপলোড করা ছবিতে কোনো বৈধ QR কোড পাওয়া যায়নি।');
      }
    } catch {
      setScanFeedback('ছবিটি পড়া যায়নি। অনুগ্রহ করে স্পষ্ট QR কোডের ছবি দিন।');
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    handleDecodedPayload(manualInput);
  };

  if (!isOpen) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-title"
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#0c1420] border border-stone-200/90 dark:border-emerald-500/25 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-[#f7f5f0] dark:bg-slate-900/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#145343] text-white flex items-center justify-center shrink-0">
              <ScanLine className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3
                id="qr-scanner-title"
                className="text-sm font-bold text-slate-900 dark:text-white truncate"
              >
                শিক্ষকের QR কোড স্ক্যানার
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                ক্যামেরা QR কোডের দিকে ধরুন
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setFacingMode(prev => (prev === 'environment' ? 'user' : 'environment'))}
              title="ক্যামেরা পরিবর্তন করুন"
              aria-label="Switch camera"
              className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-stone-200/70 dark:hover:bg-slate-800 transition-colors"
            >
              <SwitchCamera className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close scanner"
              className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-stone-200/70 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Camera Viewfinder */}
        <div className="p-4 space-y-3 overflow-y-auto mobile-scroll-smooth">
          <div className="relative w-full aspect-[4/3] rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover ${cameraState === 'active' ? 'opacity-100' : 'opacity-20'}`}
            />

            {/* Reticle Framing Overlay */}
            {cameraState === 'active' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative w-52 h-52 sm:w-56 sm:h-56">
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
                <div className="text-xs font-semibold">ক্যামেরা চালু হচ্ছে...</div>
              </div>
            )}

            {cameraState === 'error' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-5 text-center bg-slate-950/90">
                <AlertCircle className="w-8 h-8 text-amber-400" />
                <p className="text-xs text-slate-200 leading-relaxed max-w-xs">{errorMessage}</p>
                <button
                  type="button"
                  onClick={() => setRetryNonce(n => n + 1)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>আবার চেষ্টা করুন</span>
                </button>
              </div>
            )}
          </div>

          {scanFeedback && (
            <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{scanFeedback}</span>
            </div>
          )}

          {/* Fallback Actions: Upload QR Image + Quick Manual Lookup */}
          <div className="space-y-2.5 pt-1">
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
              className="w-full min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold bg-[#eef5f2] dark:bg-emerald-950/50 text-[#145343] dark:text-emerald-300 border border-[#bfd5cc] dark:border-emerald-800/70 hover:bg-[#dfece6] dark:hover:bg-emerald-950/80 flex items-center justify-center gap-2 transition-colors"
            >
              <ImageUp className="w-4 h-4" />
              <span>গ্যালারি থেকে QR ছবি আপলোড করে স্ক্যান করুন</span>
            </button>

            <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={manualInput}
                  onChange={e => setManualInput(e.target.value)}
                  placeholder="অথবা শিক্ষকের শর্ট কোড / লিংক লিখুন..."
                  className="w-full min-h-[40px] pl-8 pr-3 py-1.5 text-xs bg-[#f7f5f0] dark:bg-slate-800 border border-stone-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-100 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="min-h-[40px] px-3.5 rounded-xl bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 dark:hover:bg-slate-600 text-white text-xs font-semibold shrink-0"
              >
                যান
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
