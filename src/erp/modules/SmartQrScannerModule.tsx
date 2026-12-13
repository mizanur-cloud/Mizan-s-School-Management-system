import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  CalendarClock,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  CloudOff,
  Download,
  Edit3,
  FileSpreadsheet,
  ImageUp,
  Lock,
  LogIn,
  LogOut,
  Printer,
  RefreshCw,
  ScanLine,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  UserX,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { DEFAULT_QR_ATTENDANCE_SETTINGS, erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import {
  AttendanceStatus,
  ErpAuditLog,
  ErpLanguage,
  ErpUserRole,
  QrAttendanceLogRecord,
  QrAttendanceMode,
  QrAttendanceSessionRecord,
  QrAttendanceSessionType,
  QrAttendanceSettings,
  QrOfflineQueueItem,
  SchoolProfile,
  StudentAttendanceRecord,
  StudentLeaveRecord,
  StudentRecord,
} from '../types';
import { PeriodTiming, SchoolClass } from '../../types';
import {
  buildOpaqueQrPayload,
  buildSessionKey,
  getBangladeshDateTime,
} from '../../utils/qrTokenGenerator';
import {
  ensureStudentsHaveQrTokens,
  resolveStudentByManualLookup,
} from '../../utils/studentQrUtils';
import {
  bootstrapServerOperator,
  checkServerHealth,
  clearStoredOperatorSession,
  closeQrSessionAndMarkAbsent,
  correctQrAttendanceRecord,
  fetchAndSyncQrSettings,
  fetchLiveSessionState,
  flushOfflineQrQueue,
  getStoredOperatorSession,
  loginServerOperator,
  QrScanOutcome,
  resolveAuthBearerToken,
  saveQrAttendanceSettings,
  submitQrScan,
  syncLeavesToServer,
  syncOperatorsToServer,
  syncStudentsToServer,
} from '../services/qrAttendanceClient';
import { exportRowsToCsv, exportRowsToExcel, exportRowsToPdf } from '../services/erpExportService';
import { recordErpAudit } from '../security';

interface SmartQrScannerModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile | null;
  students: StudentRecord[];
  classes: SchoolClass[];
  periodTimings: PeriodTiming[];
  academicYear: string;
  currentUser: { username: string; role: ErpUserRole };
  cloudCanEdit: boolean;
  studentAttendance: StudentAttendanceRecord[];
  onOpenCloudLogin: () => void;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
};

type ScannerSubTab = 'scanner' | 'settings' | 'leaves' | 'reports';
type CameraPermState = 'stopped' | 'starting' | 'active' | 'denied' | 'unavailable' | 'error';
type ReportType =
  | 'daily_session'
  | 'monthly_summary'
  | 'class_section'
  | 'student_history'
  | 'absent_list'
  | 'late_list'
  | 'audit_trail';

const SESSION_TYPES: QrAttendanceSessionType[] = [
  'Morning Assembly',
  'Daily Roll Call',
  'Period-wise Class',
  'Afternoon Session',
];

const ALL_ROLES: ErpUserRole[] = ['admin', 'teacher', 'accountant', 'exam_controller'];

function playScanChime(toneHz: number) {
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
    // Ignore audio context restriction
  }
}

export const SmartQrScannerModule: React.FC<SmartQrScannerModuleProps> = ({
  lang,
  profile,
  students,
  classes,
  periodTimings,
  academicYear,
  currentUser,
  cloudCanEdit,
  studentAttendance,
  onOpenCloudLogin,
  onChanged,
  onNotice,
}) => {
  const [subTab, setSubTab] = useState<ScannerSubTab>('scanner');

  // Bangladesh Live Clock
  const [dhakaClock, setDhakaClock] = useState(() => getBangladeshDateTime());
  useEffect(() => {
    const timer = window.setInterval(() => setDhakaClock(getBangladeshDateTime()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Context selectors
  const [selectedYear, setSelectedYear] = useState(academicYear);
  const [selectedClass, setSelectedClass] = useState(classes[0]?.name || 'Class 6');
  const [selectedSection, setSelectedSection] = useState(classes[0]?.sections[0]?.name || 'A');
  const [sessionType, setSessionType] = useState<QrAttendanceSessionType>('Morning Assembly');
  const [selectedPeriod, setSelectedPeriod] = useState<number>(() => {
    const firstTeaching = periodTimings.find(p => !p.isBreak);
    return firstTeaching?.periodIndex || 1;
  });
  const [scanDate, setScanDate] = useState(() => getBangladeshDateTime().dateIso);

  const teachingPeriods = useMemo(
    () => periodTimings.filter(p => !p.isBreak),
    [periodTimings]
  );

  const academicYearsList = useMemo(() => {
    const set = new Set<string>([academicYear]);
    students.forEach(s => {
      if (s.academicYear) set.add(s.academicYear);
    });
    return Array.from(set).sort();
  }, [academicYear, students]);

  const activeClassObj = useMemo(
    () => classes.find(c => c.name === selectedClass),
    [classes, selectedClass]
  );

  // Smart default Class/Section: if selected class has 0 Active students, pick the first class/section with Active students
  const hasAutoPickedClassRef = useRef(false);
  useEffect(() => {
    if (hasAutoPickedClassRef.current || students.length === 0) return;
    const activeStudents = students.filter(s => s.status === 'Active');
    if (activeStudents.length === 0) return;
    const hasMatch = activeStudents.some(
      s => s.className === selectedClass && s.sectionName === selectedSection
    );
    hasAutoPickedClassRef.current = true;
    if (!hasMatch) {
      const first = activeStudents[0];
      setSelectedClass(first.className);
      setSelectedSection(first.sectionName || 'A');
      if (first.academicYear) {
        setSelectedYear(first.academicYear);
      }
    }
  }, [students, selectedClass, selectedSection]);

  // Settings, Leaves, Queue, Session State & Logs
  const [qrSettings, setQrSettings] = useState<QrAttendanceSettings>(DEFAULT_QR_ATTENDANCE_SETTINGS);
  const [settingsDraft, setSettingsDraft] = useState<QrAttendanceSettings>(DEFAULT_QR_ATTENDANCE_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);

  const [sessionRecord, setSessionRecord] = useState<QrAttendanceSessionRecord | null>(null);
  const [sessionLogs, setSessionLogs] = useState<QrAttendanceLogRecord[]>([]);
  const [allQrLogs, setAllQrLogs] = useState<QrAttendanceLogRecord[]>([]);
  const [leaves, setLeaves] = useState<StudentLeaveRecord[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<QrOfflineQueueItem[]>([]);
  const [auditEntries, setAuditEntries] = useState<ErpAuditLog[]>([]);

  // Connectivity & Server Operator Auth state
  const [serverOnline, setServerOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [serverHasOperators, setServerHasOperators] = useState<boolean>(false);
  const [hasAuthToken, setHasAuthToken] = useState<boolean>(false);
  const [operatorSession, setOperatorSession] = useState(() => getStoredOperatorSession());
  const [authUsername, setAuthUsername] = useState('admin');
  const [authFullName, setAuthFullName] = useState('School Administrator');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [syncingQueue, setSyncingQueue] = useState(false);

  // Camera Scanner state & refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cooldownRef = useRef<Map<string, number>>(new Map());
  const invalidCooldownRef = useRef<{ payload: string; at: number }>({ payload: '', at: 0 });
  const scanBusyRef = useRef(false);

  const [scannerRunning, setScannerRunning] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<CameraPermState>('stopped');
  const [cameraErrorMsg, setCameraErrorMsg] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(
    () => DEFAULT_QR_ATTENDANCE_SETTINGS.scanAudioChimeEnabled !== false
  );
  const [manualQuery, setManualQuery] = useState('');

  useEffect(() => {
    setSoundEnabled(qrSettings.scanAudioChimeEnabled !== false);
  }, [qrSettings.scanAudioChimeEnabled]);

  // Latest Student Verification Popup Card
  const [verificationPopup, setVerificationPopup] = useState<{
    outcome: QrScanOutcome;
    timestampMs: number;
  } | null>(null);

  // Dashboard Search, Filter, Close Confirmation & Correction Modal
  const [tableSearch, setTableSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | AttendanceStatus | 'Pending'>('All');
  const [confirmCloseSession, setConfirmCloseSession] = useState(false);
  const [closingSession, setClosingSession] = useState(false);
  const [correctionTarget, setCorrectionTarget] = useState<{
    student: StudentRecord;
    existingRecord?: QrAttendanceLogRecord;
    nextStatus: AttendanceStatus;
    reason: string;
  } | null>(null);

  // Leave Application Form
  const [leaveForm, setLeaveForm] = useState({
    studentDbId: students[0]?.id || '',
    leaveType: 'Medical',
    startDate: getBangladeshDateTime().dateIso,
    endDate: getBangladeshDateTime().dateIso,
    reason: '',
    autoApprove: true,
  });

  // Reports State
  const [reportType, setReportType] = useState<ReportType>('daily_session');
  const [reportDate, setReportDate] = useState(() => getBangladeshDateTime().dateIso);
  const [reportMonth, setReportMonth] = useState(() => getBangladeshDateTime().dateIso.slice(0, 7));
  const [reportClass, setReportClass] = useState('All');
  const [reportSection, setReportSection] = useState('All');
  const [reportStudentId, setReportStudentId] = useState('');

  const isPeriodActive =
    sessionType === 'Period-wise Class' || qrSettings.attendanceMode === 'period_wise';
  const activePeriodIndex = isPeriodActive ? selectedPeriod : undefined;

  const effectiveActor = useMemo(() => {
    if (operatorSession?.operator) {
      return {
        username: operatorSession.operator.username,
        role: operatorSession.operator.role,
      };
    }
    return currentUser;
  }, [operatorSession, currentUser]);

  const reloadLocalRecords = useCallback(async () => {
    const [allLvs, qItems, allLogs, aud] = await Promise.all([
      erpDb.studentLeaves.toArray(),
      erpDb.qrOfflineQueue.toArray(),
      erpDb.qrAttendanceLogs.toArray(),
      erpDb.erpAuditLogs.orderBy('timestamp').reverse().limit(150).toArray(),
    ]);
    setLeaves(allLvs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    setOfflineQueue(qItems);
    setAllQrLogs(allLogs.sort((a, b) => b.scannedAtIso.localeCompare(a.scannedAtIso)));
    setAuditEntries(aud);
  }, []);

  const refreshLiveSession = useCallback(async () => {
    const res = await fetchLiveSessionState({
      date: scanDate,
      academicYear: selectedYear,
      className: selectedClass,
      sectionName: selectedSection,
      sessionType,
      periodIndex: activePeriodIndex,
    });
    setSessionRecord(res.session);
    setSessionLogs(res.logs);
    await reloadLocalRecords();
  }, [scanDate, selectedYear, selectedClass, selectedSection, sessionType, activePeriodIndex, reloadLocalRecords]);

  // Initial load: settings, backfill tokens, check server health, sync students/leaves if authed
  useEffect(() => {
    let active = true;
    (async () => {
      const upgraded = await ensureStudentsHaveQrTokens(students);
      if (!active) return;

      const loadedSettings = await fetchAndSyncQrSettings();
      if (!active) return;
      setQrSettings(loadedSettings);
      setSettingsDraft(loadedSettings);

      const health = await checkServerHealth();
      if (!active) return;
      setServerOnline(health.online);
      setServerHasOperators(Boolean(health.hasOperators));

      const token = await resolveAuthBearerToken();
      if (!active) return;
      setHasAuthToken(Boolean(token));

      if (health.online && token) {
        await syncStudentsToServer(upgraded);
        const allLeaves = await erpDb.studentLeaves.toArray();
        await syncLeavesToServer(allLeaves);
      }
      await refreshLiveSession();
    })();
    return () => {
      active = false;
    };
  }, [students, refreshLiveSession]);

  // Periodic health & network listener + auto queue flush when online
  useEffect(() => {
    const probeAndSync = async () => {
      const health = await checkServerHealth();
      setServerOnline(health.online);
      setServerHasOperators(Boolean(health.hasOperators));
      const token = await resolveAuthBearerToken();
      setHasAuthToken(Boolean(token));
      if (health.online && token) {
        const pendingCount = await erpDb.qrOfflineQueue.where('status').equals('pending').count();
        if (pendingCount > 0) {
          const flushed = await flushOfflineQrQueue();
          if (flushed.synced > 0 || flushed.duplicates > 0) {
            await refreshLiveSession();
            onChanged();
          }
        }
      }
    };

    const onOnline = () => void probeAndSync();
    const onOffline = () => setServerOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const interval = window.setInterval(() => void probeAndSync(), 15000);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.clearInterval(interval);
    };
  }, [refreshLiveSession, onChanged]);

  // Stop camera helper
  const stopCameraStream = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setScannerRunning(false);
    setCameraStatus(prev =>
      prev === 'denied' || prev === 'unavailable' ? prev : 'stopped'
    );
  }, []);

  // Process a decoded raw QR payload continuously without dismissing UI or stopping camera
  const handleQrPayload = useCallback(
    async (rawPayload: string, bypassCooldown = false) => {
      const clean = rawPayload.trim();
      if (!clean) return;

      const nowMs = Date.now();
      const prevAt = cooldownRef.current.get(clean) || 0;
      if (!bypassCooldown && nowMs - prevAt < 2500) {
        return;
      }

      if (scanBusyRef.current) return;
      scanBusyRef.current = true;
      cooldownRef.current.set(clean, nowMs);

      try {
        const outcome = await submitQrScan({
          rawPayload: clean,
          date: scanDate,
          academicYear: selectedYear,
          className: selectedClass,
          sectionName: selectedSection,
          sessionType,
          periodIndex: activePeriodIndex,
          students,
          leaves,
          settings: qrSettings,
          actor: effectiveActor,
        });

        setVerificationPopup({ outcome, timestampMs: Date.now() });

        if (outcome.ok) {
          if (soundEnabled) playScanChime(940);
          await refreshLiveSession();
          onChanged();
        } else if (outcome.duplicate) {
          if (soundEnabled) playScanChime(580);
          await refreshLiveSession();
          if (outcome.record) {
            onChanged();
          }
        } else {
          if (
            bypassCooldown ||
            invalidCooldownRef.current.payload !== clean ||
            nowMs - invalidCooldownRef.current.at > 2000
          ) {
            invalidCooldownRef.current = { payload: clean, at: nowMs };
            if (soundEnabled) playScanChime(280);
          }
        }
      } finally {
        scanBusyRef.current = false;
      }
    },
    [
      scanDate,
      selectedYear,
      selectedClass,
      selectedSection,
      sessionType,
      activePeriodIndex,
      students,
      leaves,
      qrSettings,
      effectiveActor,
      soundEnabled,
      refreshLiveSession,
      onChanged,
    ]
  );

  // Camera loop effect controlled explicitly by `scannerRunning`
  useEffect(() => {
    if (!scannerRunning) {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => {
          try {
            t.stop();
          } catch {
            // ignore
          }
        });
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      return;
    }

    let cancelled = false;
    setCameraStatus('starting');
    setCameraErrorMsg(null);

    const start = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraStatus('unavailable');
        setCameraErrorMsg(
          tr(
            lang,
            'এই ব্রাউজারে সরাসরি ক্যামেরা এপিআই পাওয়া যাচ্ছে না। নিচে QR ছবি আপলোড বা ম্যানুয়াল আইডি ব্যবহার করুন।',
            'Camera API unavailable in this browser/context. Use QR Image Upload or Manual Entry below.'
          )
        );
        setScannerRunning(false);
        return;
      }

      try {
        const videoConstraints: MediaTrackConstraints = selectedDeviceId
          ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }

        // Handle camera hardware disconnect while active
        stream.getVideoTracks().forEach(track => {
          track.onended = () => {
            if (!cancelled) {
              setCameraStatus('error');
              setCameraErrorMsg(
                tr(
                  lang,
                  'ক্যামেরা সংযোগ বিচ্ছিন্ন হয়েছে। পুনরায় Start Scanner চাপুন বা ছবি আপলোড করুন।',
                  'Camera disconnected mid-session. Click Start Scanner again or upload a QR image.'
                )
              );
              setScannerRunning(false);
            }
          };
        });

        streamRef.current = stream;

        // Enumerate devices once permission granted
        try {
          const allDevs = await navigator.mediaDevices.enumerateDevices();
          setVideoDevices(allDevs.filter(d => d.kind === 'videoinput'));
        } catch {
          // ignore enumeration restriction
        }

        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }

        setCameraStatus('active');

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

        const scanLoop = () => {
          if (cancelled) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) {
            rafRef.current = window.requestAnimationFrame(scanLoop);
            return;
          }

          const now = performance.now();
          if (now - lastScanAt >= 120) {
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
                    void handleQrPayload(first.rawValue);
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
                void handleQrPayload(decoded.data);
              }
            }
          }

          if (!cancelled) {
            rafRef.current = window.requestAnimationFrame(scanLoop);
          }
        };

        rafRef.current = window.requestAnimationFrame(scanLoop);
      } catch (err) {
        if (cancelled) return;
        const errName = err instanceof Error ? err.name : '';
        setScannerRunning(false);
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraStatus('denied');
          setCameraErrorMsg(
            tr(
              lang,
              'ক্যামেরা পারমিশন প্রত্যাখ্যাত হয়েছে। ব্রাউজার সেটিংস থেকে অনুমতি দিন অথবা ছবি আপলোড ব্যবহার করুন।',
              'Camera permission denied. Allow browser camera access or use QR image upload below.'
            )
          );
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setCameraStatus('unavailable');
          setCameraErrorMsg(
            tr(
              lang,
              'কোনো ক্যামেরা ডিভাইস পাওয়া যায়নি। ছবি আপলোড বা ম্যানুয়াল আইডি ব্যবহার করুন।',
              'No camera hardware detected. Upload a QR image or enter Student ID below.'
            )
          );
        } else {
          setCameraStatus('error');
          setCameraErrorMsg(
            tr(
              lang,
              'ক্যামেরা চালু করা যায়নি। পুনরায় চেষ্টা করুন।',
              'Unable to initialize camera stream. Please retry.'
            )
          );
        }
      }
    };

    void start();
    return () => {
      cancelled = true;
    };
  }, [scannerRunning, facingMode, selectedDeviceId, handleQrPayload, lang]);

  // Stop camera on unmount
  useEffect(() => stopCameraStream, [stopCameraStream]);

  // Active students in the selected context
  const sectionStudents = useMemo(() => {
    return students
      .filter(
        s =>
          s.status === 'Active' &&
          s.className === selectedClass &&
          s.sectionName === selectedSection &&
          (!selectedYear || !s.academicYear || s.academicYear === selectedYear)
      )
      .sort((a, b) => Number(a.rollNumber || 9999) - Number(b.rollNumber || 9999));
  }, [students, selectedClass, selectedSection, selectedYear]);

  // Merge logs + pending students for live dashboard table (newest scans first!)
  const liveRows = useMemo(() => {
    const logByStudent = new Map<string, QrAttendanceLogRecord>();
    sessionLogs.forEach(log => logByStudent.set(log.studentDbId, log));

    const scannedItems: Array<{
      student: StudentRecord;
      log?: QrAttendanceLogRecord;
      displayStatus: AttendanceStatus | 'Pending';
      scanTime: string;
      sortOrder: string;
    }> = [];

    const unscannedItems: Array<{
      student: StudentRecord;
      log?: QrAttendanceLogRecord;
      displayStatus: AttendanceStatus | 'Pending';
      scanTime: string;
      sortOrder: string;
    }> = [];

    // Also include any log whose student record might have moved class/section later
    const seenStudentIds = new Set<string>();
    sessionLogs.forEach(log => {
      const stu = students.find(s => s.id === log.studentDbId) || ({
        id: log.studentDbId,
        studentId: log.studentId,
        admissionNo: log.studentId,
        rollNumber: log.rollNumber,
        nameEn: log.studentNameEn,
        nameBn: log.studentNameBn,
        className: log.className,
        sectionName: log.sectionName,
        academicYear: log.academicYear,
        photoDataUrl: log.photoDataUrl,
        status: 'Active',
      } as StudentRecord);
      seenStudentIds.add(stu.id);
      scannedItems.push({
        student: stu,
        log,
        displayStatus: log.status,
        scanTime: log.scanTime,
        sortOrder: log.scannedAtIso,
      });
    });

    sectionStudents.forEach(stu => {
      if (seenStudentIds.has(stu.id)) return;
      const approvedLeave = leaves.find(
        l =>
          l.studentDbId === stu.id &&
          l.status === 'Approved' &&
          l.startDate <= scanDate &&
          scanDate <= l.endDate
      );
      unscannedItems.push({
        student: stu,
        displayStatus: approvedLeave ? 'Leave' : 'Pending',
        scanTime: approvedLeave ? 'Approved Leave' : '—',
        sortOrder: String(stu.rollNumber || '').padStart(5, '0'),
      });
    });

    scannedItems.sort((a, b) => b.sortOrder.localeCompare(a.sortOrder));
    const combined = [...scannedItems, ...unscannedItems];

    const q = tableSearch.trim().toLowerCase();
    return combined.filter(row => {
      if (statusFilter !== 'All' && row.displayStatus !== statusFilter) return false;
      if (!q) return true;
      return `${row.student.nameEn} ${row.student.nameBn} ${row.student.studentId} ${row.student.rollNumber}`
        .toLowerCase()
        .includes(q);
    });
  }, [sessionLogs, sectionStudents, students, leaves, scanDate, tableSearch, statusFilter]);

  const qrContextKey = `${scanDate}__${selectedClass}__${selectedSection}__${sessionType}`;
  const prevQrContextRef = useRef<string | null>(null);
  const prevQrStatusRef = useRef<Record<string, AttendanceStatus | 'Pending'>>({});
  const qrMarkSeqRef = useRef<Record<string, number>>({});
  const [qrBadgeSeqByStudent, setQrBadgeSeqByStudent] = useState<Record<string, number>>({});
  const [qrActiveRowEntryByStudent, setQrActiveRowEntryByStudent] = useState<Record<string, number>>({});

  useLayoutEffect(() => {
    const nextMap: Record<string, AttendanceStatus | 'Pending'> = {};
    liveRows.forEach(r => {
      nextMap[r.student.id] = r.displayStatus;
    });

    if (prevQrContextRef.current !== qrContextKey) {
      prevQrContextRef.current = qrContextKey;
      prevQrStatusRef.current = nextMap;
      setQrBadgeSeqByStudent({});
      setQrActiveRowEntryByStudent({});
      return;
    }

    const prevMap = prevQrStatusRef.current;
    const newlyMarked: string[] = [];
    for (const [stuId, st] of Object.entries(nextMap)) {
      const prevSt = prevMap[stuId];
      if (prevSt !== undefined && prevSt !== st && (st === 'Present' || st === 'Absent')) {
        newlyMarked.push(stuId);
      } else if (prevSt === undefined && (st === 'Present' || st === 'Absent')) {
        newlyMarked.push(stuId);
      }
    }

    prevQrStatusRef.current = nextMap;
    if (newlyMarked.length === 0) return;

    const updates: Record<string, number> = {};
    newlyMarked.forEach(id => {
      const seq = (qrMarkSeqRef.current[id] || 0) + 1;
      qrMarkSeqRef.current[id] = seq;
      updates[id] = seq;
    });

    setQrBadgeSeqByStudent(prev => ({ ...prev, ...updates }));
    setQrActiveRowEntryByStudent(prev => ({ ...prev, ...updates }));

    const timer = window.setTimeout(() => {
      setQrActiveRowEntryByStudent(prev => {
        const next = { ...prev };
        let changed = false;
        newlyMarked.forEach(id => {
          if (next[id] === updates[id]) {
            delete next[id];
            changed = true;
          }
        });
        return changed ? next : prev;
      });
    }, 240);

    return () => window.clearTimeout(timer);
  }, [qrContextKey, liveRows]);

  // KPI Counters
  const kpiStats = useMemo(() => {
    const logMap = new Map<string, QrAttendanceLogRecord>();
    sessionLogs.forEach(l => logMap.set(l.studentDbId, l));
    let present = 0;
    let late = 0;
    let absent = 0;
    let leave = 0;
    let pending = 0;

    const universeIds = new Set<string>([
      ...sectionStudents.map(s => s.id),
      ...sessionLogs.map(l => l.studentDbId),
    ]);

    universeIds.forEach(sid => {
      const log = logMap.get(sid);
      if (log) {
        if (log.status === 'Present') present++;
        else if (log.status === 'Late') late++;
        else if (log.status === 'Absent') absent++;
        else if (log.status === 'Leave') leave++;
      } else {
        const hasLeave = leaves.some(
          l =>
            l.studentDbId === sid &&
            l.status === 'Approved' &&
            l.startDate <= scanDate &&
            scanDate <= l.endDate
        );
        if (hasLeave) leave++;
        else pending++;
      }
    });

    const total = universeIds.size;
    const attended = present + late;
    const pct = total > 0 ? Math.round((attended / total) * 100) : 0;
    return { total, present, absent, late, leave, pending, pct };
  }, [sectionStudents, sessionLogs, leaves, scanDate]);

  const pendingQueueCount = useMemo(
    () => offlineQueue.filter(q => q.status === 'pending').length,
    [offlineQueue]
  );

  // Handlers
  const handleOperatorLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      const res = !serverHasOperators
        ? await bootstrapServerOperator({
            username: authUsername.trim(),
            fullName: authFullName.trim(),
            password: authPassword,
          })
        : await loginServerOperator({
            username: authUsername.trim(),
            password: authPassword,
          });
      if (!res.ok) {
        setAuthError(res.error || 'Authentication failed.');
        return;
      }
      setOperatorSession(getStoredOperatorSession());
      setHasAuthToken(true);
      setAuthPassword('');
      const upgraded = await ensureStudentsHaveQrTokens(students);
      await syncStudentsToServer(upgraded);
      await syncLeavesToServer(leaves);
      const freshSettings = await fetchAndSyncQrSettings();
      setQrSettings(freshSettings);
      setSettingsDraft(freshSettings);
      await refreshLiveSession();
      onNotice(tr(lang, `স্ক্যানার স্টেশন লগইন সম্পন্ন (${res.operator?.username})।`, `Signed in to Scanner Station (${res.operator?.username}).`));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleOperatorLogout = () => {
    clearStoredOperatorSession();
    setOperatorSession(null);
    void resolveAuthBearerToken().then(t => setHasAuthToken(Boolean(t)));
    onNotice(tr(lang, 'অপারেটর সেশন লগআউট হয়েছে।', 'Operator session signed out.'));
  };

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
      const maxDim = 1200;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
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
        await handleQrPayload(result.data, true);
      } else {
        if (soundEnabled) playScanChime(280);
        setVerificationPopup({
          timestampMs: Date.now(),
          outcome: {
            ok: false,
            code: 'INVALID_QR',
            message: 'INVALID QR CODE — Student verification failed.',
            detail: tr(lang, 'আপলোড করা ছবিতে কোনো QR কোড পাওয়া যায়নি।', 'No QR code detected inside uploaded image.'),
          },
        });
      }
    } catch {
      onNotice(tr(lang, 'QR ছবি পড়া যায়নি।', 'Unable to decode uploaded image.'));
    }
  };

  const handleManualEntrySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = manualQuery.trim();
    if (!q) return;
    setManualQuery('');
    if (q.startsWith('idsc2:')) {
      await handleQrPayload(q, true);
      return;
    }
    const found = resolveStudentByManualLookup(q, students, selectedClass, selectedSection);
    if (!found) {
      if (soundEnabled) playScanChime(280);
      setVerificationPopup({
        timestampMs: Date.now(),
        outcome: {
          ok: false,
          code: 'INVALID_QR',
          message: 'INVALID QR CODE — Student verification failed.',
          detail: tr(lang, 'এই আইডি বা রোল নম্বরের শিক্ষার্থী পাওয়া যায়নি।', 'No student found matching that ID / Admission No / Roll.'),
        },
      });
      return;
    }
    const ensured = found.qrToken ? found : (await ensureStudentsHaveQrTokens([found]))[0];
    if (ensured?.qrToken) {
      await handleQrPayload(buildOpaqueQrPayload(ensured.qrToken), true);
    }
  };

  const handleSyncQueueNow = async () => {
    if (syncingQueue) return;
    setSyncingQueue(true);
    try {
      const res = await flushOfflineQrQueue();
      if (res.error) {
        onNotice(res.error);
      } else {
        onNotice(
          tr(
            lang,
            `অফলাইন কিউ সিঙ্ক: ${res.synced}টি যুক্ত, ${res.duplicates}টি ডুপ্লিকেট, ${res.rejected}টি বাতিল।`,
            `Queue synced: ${res.synced} recorded, ${res.duplicates} duplicate, ${res.rejected} rejected.`
          )
        );
      }
      await refreshLiveSession();
      onChanged();
    } finally {
      setSyncingQueue(false);
    }
  };

  const handleCloseSession = async () => {
    if (closingSession) return;
    setClosingSession(true);
    try {
      const res = await closeQrSessionAndMarkAbsent({
        date: scanDate,
        academicYear: selectedYear,
        className: selectedClass,
        sectionName: selectedSection,
        sessionType,
        periodIndex: activePeriodIndex,
        students,
        leaves,
        actor: effectiveActor,
      });
      setConfirmCloseSession(false);
      if (!res.ok) {
        onNotice(res.error || 'Failed to close session.');
        return;
      }
      await refreshLiveSession();
      onChanged();
      onNotice(
        tr(
          lang,
          `সেশন ক্লোজ সম্পন্ন: ${formatNum(res.markedAbsent, lang)} জন অনুপস্থিত ও ${formatNum(res.markedLeave, lang)} জন অনুমোদিত ছুটি।`,
          `Session closed: ${res.markedAbsent} marked Absent, ${res.markedLeave} marked Approved Leave.`
        )
      );
    } finally {
      setClosingSession(false);
    }
  };

  const handleCommitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctionTarget) return;
    const res = await correctQrAttendanceRecord({
      existingRecord: correctionTarget.existingRecord,
      student: correctionTarget.student,
      date: scanDate,
      academicYear: selectedYear,
      className: selectedClass,
      sectionName: selectedSection,
      sessionType,
      periodIndex: activePeriodIndex,
      nextStatus: correctionTarget.nextStatus,
      reason: correctionTarget.reason,
      actor: effectiveActor,
    });
    if (!res.ok) {
      onNotice(res.error || 'Correction failed.');
      return;
    }
    setCorrectionTarget(null);
    await refreshLiveSession();
    onChanged();
    onNotice(tr(lang, 'উপস্থিতি সংশোধন ও অডিট লগ সংরক্ষিত হয়েছে।', 'Attendance correction & audit trail saved.'));
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSettings) return;
    setSavingSettings(true);
    try {
      const res = await saveQrAttendanceSettings(settingsDraft, effectiveActor);
      if (!res.ok) {
        onNotice(res.error || 'Permission denied.');
        return;
      }
      setQrSettings(res.settings);
      setSettingsDraft(res.settings);
      onNotice(tr(lang, 'স্মার্ট উপস্থিতি সেটিংস সংরক্ষিত হয়েছে।', 'Smart QR attendance settings saved.'));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleSound = async () => {
    const nextEnabled = !soundEnabled;
    setSoundEnabled(nextEnabled);
    const nextSettings: QrAttendanceSettings = {
      ...qrSettings,
      scanAudioChimeEnabled: nextEnabled,
      updatedAt: new Date().toISOString(),
    };
    setQrSettings(nextSettings);
    setSettingsDraft(prev => ({ ...prev, scanAudioChimeEnabled: nextEnabled }));
    try {
      if (isAdminActor) {
        const res = await saveQrAttendanceSettings(nextSettings, effectiveActor);
        if (res.ok) {
          setQrSettings(res.settings);
          setSettingsDraft(res.settings);
        }
      } else {
        await erpDb.qrAttendanceSettings.put(nextSettings);
      }
    } catch {
      // Keep responsive local state even if offline
    }
  };

  const handleCreateLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = students.find(s => s.id === leaveForm.studentDbId);
    if (!stu || !leaveForm.reason.trim()) return;
    const now = new Date().toISOString();
    const rec: StudentLeaveRecord = {
      id: `stulv-${Date.now()}`,
      studentDbId: stu.id,
      studentId: stu.studentId,
      studentName: stu.nameEn || stu.nameBn,
      className: stu.className,
      sectionName: stu.sectionName,
      leaveType: leaveForm.leaveType as StudentLeaveRecord['leaveType'],
      startDate: leaveForm.startDate,
      endDate: leaveForm.endDate,
      reason: leaveForm.reason.trim(),
      status: leaveForm.autoApprove ? 'Approved' : 'Pending',
      approvedBy: leaveForm.autoApprove ? effectiveActor.username : undefined,
      createdAt: now,
      updatedAt: now,
    };
    await erpDb.studentLeaves.put(rec);
    const updated = await erpDb.studentLeaves.toArray();
    await syncLeavesToServer(updated);
    await recordErpAudit({
      actorUsername: effectiveActor.username,
      actorRole: effectiveActor.role,
      action: 'create',
      module: 'StudentLeaves',
      targetId: rec.id,
      summary: `${rec.status} leave for ${stu.nameEn} (${rec.startDate} to ${rec.endDate})`,
    });
    setLeaveForm(prev => ({ ...prev, reason: '' }));
    await reloadLocalRecords();
    onNotice(tr(lang, 'শিক্ষার্থীর ছুটির রেকর্ড সংরক্ষিত হয়েছে।', 'Student leave saved.'));
  };

  const handleUpdateLeaveStatus = async (leave: StudentLeaveRecord, status: 'Approved' | 'Rejected') => {
    const now = new Date().toISOString();
    await erpDb.studentLeaves.update(leave.id, {
      status,
      approvedBy: effectiveActor.username,
      updatedAt: now,
    });
    const updated = await erpDb.studentLeaves.toArray();
    await syncLeavesToServer(updated);
    await recordErpAudit({
      actorUsername: effectiveActor.username,
      actorRole: effectiveActor.role,
      action: 'update',
      module: 'StudentLeaves',
      targetId: leave.id,
      summary: `Marked leave ${status} for ${leave.studentName} (${leave.startDate}..${leave.endDate})`,
    });
    await reloadLocalRecords();
    onNotice(tr(lang, `ছুটি ${status} করা হয়েছে।`, `Leave marked ${status}.`));
  };

  // Report Dataset Computation
  const reportDataset = useMemo<{
    title: string;
    headers: string[];
    rows: (string | number)[][];
  }>(() => {
    const matchFilter = (c: string, sec: string) =>
      (reportClass === 'All' || c === reportClass) &&
      (reportSection === 'All' || sec === reportSection);

    if (reportType === 'daily_session') {
      const logs = allQrLogs.filter(
        l => l.date === reportDate && matchFilter(l.className, l.sectionName)
      );
      return {
        title: `Daily QR Attendance Report (${reportDate})`,
        headers: ['Student ID', 'Roll', 'Student Name', 'Class', 'Section', 'Session', 'Scan Time (BD)', 'Status', 'Operator'],
        rows: logs.map(l => [
          l.studentId,
          l.rollNumber,
          l.studentNameEn,
          l.className,
          l.sectionName,
          l.periodIndex ? `${l.sessionType} (P${l.periodIndex})` : l.sessionType,
          l.scanTime,
          l.status,
          l.operatorUsername,
        ]),
      };
    }

    if (reportType === 'absent_list') {
      const dayLogs = allQrLogs.filter(
        l => l.date === reportDate && matchFilter(l.className, l.sectionName) && l.status === 'Absent'
      );
      return {
        title: `Absent Students Report (${reportDate})`,
        headers: ['Student ID', 'Roll', 'Student Name', 'Class', 'Section', 'Guardian Phone', 'Remarks'],
        rows: dayLogs.map(l => {
          const st = students.find(s => s.id === l.studentDbId);
          return [
            l.studentId,
            l.rollNumber,
            l.studentNameEn,
            l.className,
            l.sectionName,
            st?.guardianPhone || '—',
            l.correctionReason || 'Absent',
          ];
        }),
      };
    }

    if (reportType === 'late_list') {
      const lateLogs = allQrLogs.filter(
        l => l.date.startsWith(reportMonth) && matchFilter(l.className, l.sectionName) && l.status === 'Late'
      );
      return {
        title: `Late Arrivals Report (${reportMonth})`,
        headers: ['Date', 'Student ID', 'Roll', 'Student Name', 'Class', 'Section', 'Arrival Time (BD)', 'Session'],
        rows: lateLogs.map(l => [
          l.date,
          l.studentId,
          l.rollNumber,
          l.studentNameEn,
          l.className,
          l.sectionName,
          l.scanTime,
          l.sessionType,
        ]),
      };
    }

    if (reportType === 'class_section') {
      const filteredDaily = studentAttendance.filter(
        a => a.date.startsWith(reportMonth) && matchFilter(a.className, a.sectionName)
      );
      const map = new Map<string, { cls: string; sec: string; present: number; late: number; absent: number; leave: number }>();
      filteredDaily.forEach(doc => {
        const key = `${doc.className}__${doc.sectionName}`;
        const cur = map.get(key) || { cls: doc.className, sec: doc.sectionName, present: 0, late: 0, absent: 0, leave: 0 };
        Object.values(doc.records).forEach(st => {
          if (st === 'Present') cur.present++;
          else if (st === 'Late') cur.late++;
          else if (st === 'Absent') cur.absent++;
          else if (st === 'Leave') cur.leave++;
        });
        map.set(key, cur);
      });
      return {
        title: `Class & Section Attendance Percentage (${reportMonth})`,
        headers: ['Class', 'Section', 'Present', 'Late', 'Absent', 'Leave', 'Total Records', 'Attendance %'],
        rows: Array.from(map.values()).map(r => {
          const total = r.present + r.late + r.absent + r.leave;
          const pct = total > 0 ? Math.round(((r.present + r.late) / total) * 100) : 0;
          return [r.cls, r.sec, r.present, r.late, r.absent, r.leave, total, `${pct}%`];
        }),
      };
    }

    if (reportType === 'student_history') {
      const targetLogs = allQrLogs.filter(l => !reportStudentId || l.studentDbId === reportStudentId);
      return {
        title: 'Student-wise QR Attendance History',
        headers: ['Date', 'Student ID', 'Name', 'Class-Sec', 'Session', 'Scan Time (BD)', 'Status', 'Sync'],
        rows: targetLogs.map(l => [
          l.date,
          l.studentId,
          l.studentNameEn,
          `${l.className}-${l.sectionName}`,
          l.sessionType,
          l.scanTime,
          l.status,
          l.syncStatus,
        ]),
      };
    }

    if (reportType === 'audit_trail') {
      const qrAudits = auditEntries.filter(a =>
        a.module.toLowerCase().includes('qr') || a.module === 'Attendance' || a.module === 'StudentLeaves'
      );
      return {
        title: 'QR Security & Audit Trail',
        headers: ['Timestamp', 'Operator', 'Role', 'Action', 'Module', 'Summary'],
        rows: qrAudits.map(a => [
          a.timestamp.replace('T', ' ').slice(0, 19),
          a.actorUsername,
          a.actorRole,
          a.action,
          a.module,
          a.summary,
        ]),
      };
    }

    // Monthly Summary per student
    const monthDocs = studentAttendance.filter(
      a => a.date.startsWith(reportMonth) && matchFilter(a.className, a.sectionName)
    );
    const activeSubset = students.filter(
      s => s.status === 'Active' && matchFilter(s.className, s.sectionName)
    );
    return {
      title: `Monthly Attendance Percentage Summary (${reportMonth})`,
      headers: ['Student ID', 'Roll', 'Student Name', 'Class', 'Section', 'Present', 'Late', 'Absent', 'Leave', 'Attendance %'],
      rows: activeSubset.map(stu => {
        let present = 0, late = 0, absent = 0, leave = 0;
        monthDocs.forEach(d => {
          const st = d.records[stu.id];
          if (st === 'Present') present++;
          else if (st === 'Late') late++;
          else if (st === 'Absent') absent++;
          else if (st === 'Leave') leave++;
        });
        const total = present + late + absent + leave;
        const pct = total > 0 ? Math.round(((present + late) / total) * 100) : 0;
        return [stu.studentId, stu.rollNumber, stu.nameEn, stu.className, stu.sectionName, present, late, absent, leave, `${pct}%`];
      }),
    };
  }, [reportType, reportDate, reportMonth, reportClass, reportSection, reportStudentId, allQrLogs, studentAttendance, students, auditEntries]);

  const canCorrect = qrSettings.correctionAllowedRoles.includes(effectiveActor.role);
  const canUseScanner = qrSettings.scannerAllowedRoles.includes(effectiveActor.role);
  const isAdminActor = effectiveActor.role === 'admin' || cloudCanEdit;

  return (
    <div className="space-y-5">
      {/* Page Title, Live Bangladesh Clock & Navigation Tabs */}
      <div className="bg-white/90 dark:bg-[#0c1420]/90 border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-[#145343] text-white flex items-center justify-center shrink-0">
              <ScanLine className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-stone-900 dark:text-white leading-tight">
                {tr(lang, 'স্মার্ট QR উপস্থিতি স্ক্যানার ও লাইভ ড্যাশবোর্ড', 'Smart QR Attendance Scanner & Live Console')}
              </h2>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                {tr(
                  lang,
                  'রিয়েল-টাইম এনক্রিপ্টেড QR যাচাইকরণ, অফলাইন কিউ সিঙ্ক এবং লাইভ হাজিরা নিবন্ধন',
                  'Real-time cryptographic QR verification, Bangladesh Standard Time tracking & offline sync queue'
                )}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Live Bangladesh Clock */}
          <div className="px-3.5 py-2 rounded-xl bg-[#f7f5f0] dark:bg-slate-900 border border-stone-200 dark:border-slate-800 flex items-center gap-2.5 text-xs">
            <Clock className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
            <div className="leading-tight">
              <div className="font-mono font-bold text-stone-900 dark:text-white tabular-nums">
                {dhakaClock.displayTime} <span className="text-[10px] font-sans text-stone-500">BST (Asia/Dhaka)</span>
              </div>
              <div className="text-[11px] font-mono text-stone-500 dark:text-slate-400 tabular-nums">
                {dhakaClock.displayDate} · {dhakaClock.dateIso}
              </div>
            </div>
          </div>

          {/* Sub-Tabs */}
          <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-stone-100 dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-semibold">
            {([
              ['scanner', tr(lang, 'স্ক্যানার ও ড্যাশবোর্ড', 'Scanner'), ScanLine],
              ['leaves', tr(lang, 'শিক্ষার্থী ছুটি', 'Leaves'), CalendarClock],
              ['reports', tr(lang, 'রিপোর্ট ও অডিট', 'Reports'), FileSpreadsheet],
              ['settings', tr(lang, 'সেটিংস', 'Settings'), Settings],
            ] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSubTab(key)}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  subTab === key
                    ? 'bg-[#145343] text-white'
                    : 'text-stone-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Honest Network / Auth / Offline Queue Banner */}
      <div
        className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
          !serverOnline
            ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
            : hasAuthToken
            ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
            : 'bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {!serverOnline ? (
            <CloudOff className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
          ) : hasAuthToken ? (
            <Wifi className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          ) : (
            <Lock className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
          )}
          <div>
            {!serverOnline ? (
              <span className="font-semibold">
                {tr(
                  lang,
                  `অফলাইন মোড সক্রিয় — স্ক্যানগুলো স্থানীয় নিরাপদ কিউতে (${formatNum(pendingQueueCount, lang)}টি পেন্ডিং) সংরক্ষিত হচ্ছে। সার্ভার সংযোগ পেলে সিঙ্ক হবে।`,
                  `Offline Mode — Scans are saved in local verification queue (${pendingQueueCount} pending server sync; not saved to server yet).`
                )}
              </span>
            ) : hasAuthToken ? (
              <span>
                <strong className="font-semibold">
                  {tr(lang, 'সার্ভার ভেরিফাইড অনলাইন', 'Online & Server Verified')}
                </strong>
                {' · '}
                {tr(lang, 'অপারেটর:', 'Operator:')} <strong>{effectiveActor.username}</strong> ({effectiveActor.role})
                {pendingQueueCount > 0 && ` · ${pendingQueueCount} pending queue items`}
              </span>
            ) : (
              <span>
                {tr(
                  lang,
                  'সার্ভারে রিয়েল-টাইম ভেরিফিকেশনের জন্য নিচে স্টাফ অপারেটর বা Google Admin সাইন ইন করুন (অন্যথায় স্থানীয় অফলাইন কিউ ব্যবহার হবে)।',
                  'Sign in below as Authorized Staff / Google Admin for live server verification (otherwise scans remain local offline queue).'
                )}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {pendingQueueCount > 0 && serverOnline && hasAuthToken && (
            <button
              type="button"
              disabled={syncingQueue}
              onClick={() => void handleSyncQueueNow()}
              className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
              <span>
                {syncingQueue
                  ? tr(lang, 'সিঙ্ক হচ্ছে...', 'Syncing...')
                  : tr(lang, `পেন্ডিং কিউ সিঙ্ক (${formatNum(pendingQueueCount, lang)})`, `Sync Queue (${pendingQueueCount})`)}
              </span>
            </button>
          )}
          {operatorSession && (
            <button
              type="button"
              onClick={handleOperatorLogout}
              className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-stone-700 dark:text-slate-200 font-semibold flex items-center gap-1 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{tr(lang, 'অপারেটর লগআউট', 'Sign Out Station')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Operator / Admin Auth Guard Card (when online & unauthenticated) */}
      {serverOnline && !hasAuthToken && (
        <div className="bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1 max-w-xl">
              <div className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                {!serverHasOperators
                  ? tr(lang, 'সার্ভার স্ক্যানার স্টেশন সেটআপ (প্রথমবার)', 'Initialize Server Scanner Station Admin')
                  : tr(lang, 'স্ক্যানার স্টেশন প্রমাণীকরণ (Operator Auth)', 'Scanner Station Authentication')}
              </div>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                {!serverHasOperators
                  ? tr(
                      lang,
                      'প্রথমবার ব্যবহারের জন্য একটি সার্ভার অপারেটর পাসওয়ার্ড তৈরি করুন অথবা Google Admin দিয়ে সাইন ইন করুন।',
                      'Create the initial server operator credential for QR attendance verification, or sign in with Google Admin.'
                    )
                  : tr(
                      lang,
                      'অননুমোদিত স্ক্যান প্রতিরোধে অনুমোদিত স্টাফ অ্যাকাউন্ট অথবা Google Admin দিয়ে লগইন করুন।',
                      'Sign in with a registered Staff Operator password or Google Admin account to verify scans against the server.'
                    )}
              </p>
            </div>

            <form onSubmit={handleOperatorLogin} className="flex flex-wrap items-center gap-2 text-xs">
              {!serverHasOperators && (
                <input
                  type="text"
                  value={authFullName}
                  onChange={e => setAuthFullName(e.target.value)}
                  placeholder={tr(lang, 'পূর্ণ নাম', 'Full Name')}
                  className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 w-36"
                />
              )}
              <input
                type="text"
                required
                value={authUsername}
                onChange={e => setAuthUsername(e.target.value)}
                placeholder={tr(lang, 'ইউজারনেম', 'Username')}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 w-32"
              />
              <input
                type="password"
                required
                value={authPassword}
                onChange={e => setAuthPassword(e.target.value)}
                placeholder={tr(lang, 'পাসওয়ার্ড', 'Password')}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 w-36"
              />
              <button
                type="submit"
                disabled={authLoading}
                className="px-3.5 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>
                  {!serverHasOperators
                    ? tr(lang, 'সেটআপ ও চালু', 'Initialize')
                    : tr(lang, 'সাইন ইন', 'Sign In')}
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenCloudLogin}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-800 dark:text-slate-100 font-semibold whitespace-nowrap"
              >
                {tr(lang, 'Google Admin লগইন', 'Google Admin')}
              </button>
            </form>
          </div>
          {authError && <div className="mt-2 text-xs text-rose-600 font-medium">{authError}</div>}
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 1: SMART SCANNER + VERIFICATION POPUP + LIVE DASHBOARD   */}
      {/* ============================================================ */}
      {subTab === 'scanner' && (
        <div className="space-y-5">
          {/* Context Selection Bar */}
          <div className="bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-stone-500 dark:text-slate-400 mb-1">
                {tr(lang, 'শিক্ষাবর্ষ', 'Academic Year')}
              </label>
              <select
                value={selectedYear}
                onChange={e => setSelectedYear(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900 font-mono font-semibold"
              >
                {academicYearsList.map(yr => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 dark:text-slate-400 mb-1">
                {tr(lang, 'শ্রেণি', 'Class')}
              </label>
              <select
                value={selectedClass}
                onChange={e => {
                  const cls = classes.find(c => c.name === e.target.value);
                  setSelectedClass(e.target.value);
                  setSelectedSection(cls?.sections[0]?.name || 'A');
                }}
                className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900 font-semibold"
              >
                {classes.map(c => (
                  <option key={c.id} value={c.name}>{c.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 dark:text-slate-400 mb-1">
                {tr(lang, 'সেকশন', 'Section')}
              </label>
              <select
                value={selectedSection}
                onChange={e => setSelectedSection(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900 font-semibold"
              >
                {(activeClassObj?.sections || [{ id: 'a', name: 'A' }]).map(sec => (
                  <option key={sec.id} value={sec.name}>{sec.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 dark:text-slate-400 mb-1">
                {tr(lang, 'সেশন', 'Session')}
              </label>
              <select
                value={sessionType}
                onChange={e => setSessionType(e.target.value as QrAttendanceSessionType)}
                className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900 font-semibold"
              >
                {SESSION_TYPES.map(st => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </div>

            {isPeriodActive ? (
              <div>
                <label className="block text-[11px] font-semibold text-stone-500 dark:text-slate-400 mb-1">
                  {tr(lang, 'পিরিয়ড', 'Period')}
                </label>
                <select
                  value={selectedPeriod}
                  onChange={e => setSelectedPeriod(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900 font-semibold"
                >
                  {(teachingPeriods.length > 0
                    ? teachingPeriods
                    : [{ periodIndex: 1, label: '1st Period', startTime: '08:00', endTime: '08:45' }]
                  ).map(p => (
                    <option key={p.periodIndex} value={p.periodIndex}>
                      {p.label} ({p.startTime})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold text-stone-500 dark:text-slate-400 mb-1">
                  {tr(lang, 'বিলম্ব কাটঅফ', 'Late Cutoff (BD)')}
                </label>
                <div className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-800 bg-stone-50 dark:bg-slate-900/60 font-mono text-stone-700 dark:text-slate-300 tabular-nums">
                  {qrSettings.lateCutoffTime} ({qrSettings.attendanceMode})
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 dark:text-slate-400 mb-1">
                {tr(lang, 'তারিখ', 'Date')}
              </label>
              <input
                type="date"
                value={scanDate}
                onChange={e => setScanDate(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900 font-mono font-semibold"
              />
            </div>
          </div>

          {/* Role restriction notice if actor cannot scan */}
          {!canUseScanner && (
            <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 font-semibold">
              {tr(
                lang,
                `অ্যাক্সেস সীমিত: "${effectiveActor.role}" রোল দিয়ে QR স্ক্যান করার অনুমতি নেই।`,
                `Role "${effectiveActor.role}" is not permitted to record QR scans in settings.`
              )}
            </div>
          )}

          {/* Main 12-Col Grid: Scanner & Verification Card (Left 5 cols) + Live Dashboard (Right 7 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* LEFT 5 COLS: Camera Controls, Video Frame, Image Upload & Verification Popup */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                {/* Camera Header + Permission Badge */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-stone-900 dark:text-white">
                    <Camera className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                    <span>{tr(lang, 'ক্যামেরা স্ক্যানার', 'Live Camera Feed')}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-md font-semibold text-[11px] border ${
                        cameraStatus === 'active'
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : cameraStatus === 'denied' || cameraStatus === 'unavailable' || cameraStatus === 'error'
                          ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                          : 'bg-stone-100 dark:bg-slate-800 text-stone-600 dark:text-slate-300 border-stone-200 dark:border-slate-700'
                      }`}
                    >
                      {cameraStatus === 'active'
                        ? tr(lang, 'অনুমতি: চালু', 'Permission: Granted')
                        : cameraStatus === 'starting'
                        ? tr(lang, 'চালু হচ্ছে...', 'Starting...')
                        : cameraStatus === 'denied'
                        ? tr(lang, 'ক্যামেরা অনুমতি নেই', 'Permission Denied')
                        : cameraStatus === 'unavailable'
                        ? tr(lang, 'ক্যামেরা পাওয়া যায়নি', 'No Camera')
                        : cameraStatus === 'error'
                        ? tr(lang, 'ক্যামেরা ত্রুটি', 'Camera Error')
                        : tr(lang, 'স্টপড', 'Stopped')}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleToggleSound()}
                      className="p-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800"
                      title={soundEnabled ? 'Mute sound' : 'Unmute sound'}
                    >
                      {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Start / Stop / Camera Switch Buttons */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {!scannerRunning ? (
                    <button
                      type="button"
                      disabled={!canUseScanner}
                      onClick={() => setScannerRunning(true)}
                      className="flex-1 min-h-[38px] px-3.5 py-2 rounded-xl bg-[#145343] hover:bg-[#0f3f33] disabled:opacity-50 text-white font-bold flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Camera className="w-4 h-4 shrink-0" />
                      <span>{tr(lang, 'স্ক্যানার চালু করুন (Start)', 'Start Scanner')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopCameraStream}
                      className="flex-1 min-h-[38px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <CameraOff className="w-4 h-4 shrink-0" />
                      <span>{tr(lang, 'স্ক্যানার বন্ধ (Stop)', 'Stop Scanner')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDeviceId('');
                      setFacingMode(m => (m === 'environment' ? 'user' : 'environment'));
                    }}
                    className="min-h-[38px] px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 text-stone-700 dark:text-slate-200 font-semibold whitespace-nowrap"
                  >
                    {facingMode === 'environment' ? tr(lang, 'পিছনের ক্যামেরা', 'Rear') : tr(lang, 'সামনের ক্যামেরা', 'Front')}
                  </button>

                  {videoDevices.length > 1 && (
                    <select
                      value={selectedDeviceId}
                      onChange={e => setSelectedDeviceId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="">{tr(lang, 'স্বয়ংক্রিয় ক্যামেরা নির্বাচন', 'Auto Select Camera')}</option>
                      {videoDevices.map((dev, i) => (
                        <option key={dev.deviceId} value={dev.deviceId}>
                          {dev.label || `Camera ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Live Video Frame */}
                <div className="relative w-full aspect-[4/3] rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className={`w-full h-full object-cover ${cameraStatus === 'active' ? 'opacity-100' : 'opacity-20'}`}
                  />

                  {cameraStatus === 'active' && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="relative w-48 h-48 sm:w-52 sm:h-52">
                        <span className="absolute top-0 left-0 w-7 h-7 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                        <span className="absolute top-0 right-0 w-7 h-7 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                        <span className="absolute bottom-0 left-0 w-7 h-7 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                        <span className="absolute bottom-0 right-0 w-7 h-7 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />
                        <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-emerald-400/80" />
                      </div>
                    </div>
                  )}

                  {!scannerRunning && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-5 text-center text-slate-300">
                      <ScanLine className="w-8 h-8 text-emerald-400" />
                      <div className="text-xs font-medium max-w-xs">
                        {cameraErrorMsg ||
                          tr(
                            lang,
                            'বিরতিহীন উপস্থিতি স্ক্যানিং শুরু করতে "Start Scanner" বাটনে ক্লিক করুন।',
                            'Click "Start Scanner" for continuous live QR verification.'
                          )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Upload QR Image & Manual ID Entry */}
                <div className="space-y-2 pt-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={e => void handleUploadQrImage(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={!canUseScanner}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl text-xs font-semibold bg-[#eef5f2] dark:bg-emerald-950/50 text-[#145343] dark:text-emerald-300 border border-[#bfd5cc] dark:border-emerald-800 hover:bg-[#dfece6] disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <ImageUp className="w-4 h-4" />
                    <span>{tr(lang, 'QR কোডের ছবি আপলোড করে স্ক্যান করুন', 'Upload QR Image Fallback')}</span>
                  </button>

                  <form onSubmit={handleManualEntrySubmit} className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={manualQuery}
                        onChange={e => setManualQuery(e.target.value)}
                        placeholder={tr(lang, 'Student ID / রোল / Admission No লিখুন...', 'Enter Student ID / Roll / Adm No...')}
                        className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs rounded-xl border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!canUseScanner}
                      className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                    >
                      {tr(lang, 'হাজিরা দিন', 'Mark')}
                    </button>
                  </form>
                </div>
              </div>

              {/* STUDENT VERIFICATION POPUP / CARD (Continuous, never closes camera) */}
              {verificationPopup && (
                <div
                  key={verificationPopup.timestampMs}
                  className={`rounded-2xl border-2 p-4 space-y-3 transition-all ${
                    verificationPopup.outcome.ok
                      ? 'bg-emerald-50 dark:bg-emerald-950/45 border-emerald-500 text-emerald-950 dark:text-emerald-100'
                      : verificationPopup.outcome.duplicate
                      ? 'bg-amber-50 dark:bg-amber-950/45 border-amber-500 text-amber-950 dark:text-amber-100'
                      : 'bg-rose-50 dark:bg-rose-950/45 border-rose-500 text-rose-950 dark:text-rose-100'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {verificationPopup.outcome.ok ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <AlertCircle
                          className={`w-5 h-5 shrink-0 ${
                            verificationPopup.outcome.duplicate
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        />
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="text-xs font-extrabold tracking-wide uppercase">
                            {verificationPopup.outcome.message}
                          </div>
                          {(() => {
                            const out = verificationPopup.outcome;
                            const st = out.record?.status || (out.code === 'APPROVED_LEAVE' ? 'Leave' : 'Present');
                            if (out.ok && st) {
                              const cls =
                                st === 'Present'
                                  ? 'bg-emerald-600 text-white'
                                  : st === 'Late'
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'bg-sky-600 text-white';
                              return (
                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${cls}`}>
                                  {st} ✓
                                </span>
                              );
                            }
                            if (out.duplicate) {
                              return (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-600 text-white uppercase">
                                  ALREADY {out.record?.status?.toUpperCase() || 'PRESENT'}
                                </span>
                              );
                            }
                            return (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-600 text-white uppercase">
                                NOT RECORDED
                              </span>
                            );
                          })()}
                        </div>
                        {verificationPopup.outcome.detail && (
                          <div className="text-[11px] opacity-90 mt-0.5">
                            {verificationPopup.outcome.detail}
                          </div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setVerificationPopup(null)}
                      aria-label="Dismiss verification card"
                      className="p-1 rounded-lg hover:bg-black/10"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {verificationPopup.outcome.student && (
                    <div className="rounded-xl bg-white/90 dark:bg-slate-900/90 border border-stone-200 dark:border-slate-700 p-3 flex items-center gap-3">
                      {verificationPopup.outcome.student.photoDataUrl ? (
                        <img
                          src={verificationPopup.outcome.student.photoDataUrl}
                          alt={verificationPopup.outcome.student.nameEn}
                          className="w-14 h-14 rounded-xl object-cover border border-stone-200 shrink-0"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-xl bg-[#145343] text-white flex items-center justify-center text-lg font-bold shrink-0">
                          {(verificationPopup.outcome.student.nameEn || 'S')[0]}
                        </div>
                      )}
                      <div className="min-w-0 flex-1 text-xs space-y-0.5">
                        <div className="font-bold text-stone-900 dark:text-white text-sm truncate">
                          {lang === 'bn'
                            ? verificationPopup.outcome.student.nameBn || verificationPopup.outcome.student.nameEn
                            : verificationPopup.outcome.student.nameEn}
                        </div>
                        <div className="text-stone-600 dark:text-slate-300 font-semibold">
                          {verificationPopup.outcome.student.className} ({verificationPopup.outcome.student.sectionName}) · Roll{' '}
                          <span className="font-mono tabular-nums">
                            {verificationPopup.outcome.student.rollNumber || '-'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-stone-500 dark:text-slate-400 font-mono">
                          <span>ID: {verificationPopup.outcome.student.studentId}</span>
                          {verificationPopup.outcome.record && (
                            <>
                              <span>Time: {verificationPopup.outcome.record.scanTime}</span>
                              <span className="font-sans font-bold text-[#145343] dark:text-emerald-400">
                                {verificationPopup.outcome.record.status}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* RIGHT 7 COLS: Live Attendance Counters, Close Session & Real-time Register */}
            <div className="lg:col-span-7 space-y-4">
              {/* 6 Live KPI Cards */}
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                {[
                  { label: tr(lang, 'মোট শিক্ষার্থী', 'Total'), val: kpiStats.total, cls: 'text-stone-900 dark:text-white' },
                  { label: tr(lang, 'উপস্থিত', 'Present'), val: kpiStats.present, cls: 'text-emerald-700 dark:text-emerald-400' },
                  { label: tr(lang, 'বিলম্ব', 'Late'), val: kpiStats.late, cls: 'text-amber-600 dark:text-amber-400' },
                  { label: tr(lang, 'অনুপস্থিত', 'Absent'), val: kpiStats.absent, cls: 'text-rose-600 dark:text-rose-400' },
                  { label: tr(lang, 'পেন্ডিং/ছুটি', 'Pending'), val: kpiStats.pending + kpiStats.leave, cls: 'text-sky-700 dark:text-sky-400' },
                  { label: tr(lang, 'উপস্থিতি %', 'Attendance %'), val: `${kpiStats.pct}%`, cls: 'text-[#145343] dark:text-emerald-300' },
                ].map(kpi => (
                  <div
                    key={kpi.label}
                    className="bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-xl p-3"
                  >
                    <div className="text-[11px] text-stone-500 dark:text-slate-400 truncate">{kpi.label}</div>
                    <div className={`text-xl font-bold font-mono tabular-nums mt-0.5 ${kpi.cls}`}>
                      {typeof kpi.val === 'number' ? formatNum(kpi.val, lang) : kpi.val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Session Controls + Close Session Button */}
              <div className="bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-stone-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                      <span>
                        {selectedClass} ({selectedSection}) · {sessionType}
                      </span>
                      {sessionRecord?.status === 'closed' && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                          {tr(lang, 'সেশন ক্লোজড', 'CLOSED')}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                      {tr(lang, 'নতুন স্ক্যান সবার উপরে প্রদর্শিত হবে।', 'Newest scans appear at the top immediately.')}
                    </div>
                  </div>

                  {sessionRecord?.status !== 'closed' && (
                    !confirmCloseSession ? (
                      <button
                        type="button"
                        disabled={!canUseScanner || sectionStudents.length === 0}
                        onClick={() => setConfirmCloseSession(true)}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'সেশন শেষ করুন (বাকি অনুপস্থিত)', 'Close Session (Mark Absent)')}</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          disabled={closingSession}
                          onClick={() => void handleCloseSession()}
                          className="px-3 py-1.5 rounded-lg bg-rose-700 text-white font-bold whitespace-nowrap"
                        >
                          {closingSession
                            ? tr(lang, 'ক্লোজ হচ্ছে...', 'Closing...')
                            : tr(lang, `নিশ্চিত (${formatNum(kpiStats.pending, lang)} জন অনুপস্থিত)`, `Confirm (${kpiStats.pending} Absent)`)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCloseSession(false)}
                          className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700"
                        >
                          {tr(lang, 'বাতিল', 'Cancel')}
                        </button>
                      </div>
                    )
                  )}
                </div>

                {/* Search & Status Filter */}
                <div className="px-4 py-2.5 border-b border-stone-200 dark:border-slate-800 bg-[#f7f5f0]/70 dark:bg-slate-900/60 flex flex-wrap items-center gap-2 text-xs">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={tableSearch}
                      onChange={e => setTableSearch(e.target.value)}
                      placeholder={tr(lang, 'নাম, রোল বা আইডি খুঁজুন...', 'Filter by name, roll, ID...')}
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value as typeof statusFilter)}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  >
                    <option value="All">{tr(lang, 'সকল অবস্থা', 'All Status')}</option>
                    <option value="Present">Present</option>
                    <option value="Late">Late</option>
                    <option value="Pending">Pending</option>
                    <option value="Absent">Absent</option>
                    <option value="Leave">Leave</option>
                  </select>
                </div>

                {/* Live Attendance Table */}
                <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 bg-stone-50 dark:bg-slate-900 border-b border-stone-200 dark:border-slate-800 text-stone-500 dark:text-slate-400 z-10">
                      <tr>
                        <th className="p-2.5">{tr(lang, 'শিক্ষার্থী', 'Student')}</th>
                        <th className="p-2.5">{tr(lang, 'রোল / আইডি', 'Roll / ID')}</th>
                        <th className="p-2.5">{tr(lang, 'শ্রেণি', 'Class')}</th>
                        <th className="p-2.5">{tr(lang, 'স্ক্যান সময়', 'Scan Time')}</th>
                        <th className="p-2.5">{tr(lang, 'অবস্থা', 'Status')}</th>
                        {canCorrect && <th className="p-2.5 text-right">{tr(lang, 'সংশোধন', 'Edit')}</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                      {liveRows.map(row => {
                        const rowSeq = qrActiveRowEntryByStudent[row.student.id];
                        const badgeSeq = qrBadgeSeqByStudent[row.student.id] || 0;
                        const isPresentOrAbsent =
                          row.displayStatus === 'Present' || row.displayStatus === 'Absent';
                        const rowEntryCls =
                          rowSeq && isPresentOrAbsent
                            ? rowSeq % 2 === 0
                              ? 'animate-attendance-record-entry-a'
                              : 'animate-attendance-record-entry-b'
                            : '';
                        return (
                        <tr key={row.student.id} className={`hover:bg-stone-50/70 dark:hover:bg-slate-800/40 transition-colors duration-150 ${rowEntryCls}`}>
                          <td className="p-2.5">
                            <div className="flex items-center gap-2">
                              {row.student.photoDataUrl ? (
                                <img
                                  src={row.student.photoDataUrl}
                                  alt={row.student.nameEn}
                                  className="w-7 h-7 rounded-full object-cover border border-stone-200 shrink-0"
                                />
                              ) : (
                                <div className="w-7 h-7 rounded-full bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-300 flex items-center justify-center font-bold shrink-0">
                                  {(row.student.nameEn || row.student.nameBn || 'S')[0]}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-semibold text-stone-900 dark:text-white truncate max-w-[160px]">
                                  {lang === 'bn' ? row.student.nameBn || row.student.nameEn : row.student.nameEn}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="p-2.5 font-mono tabular-nums">
                            <div className="font-bold text-stone-900 dark:text-white">#{row.student.rollNumber || '-'}</div>
                            <div className="text-[10px] text-stone-500">{row.student.studentId}</div>
                          </td>
                          <td className="p-2.5 text-stone-700 dark:text-slate-300">
                            {row.student.className}-{row.student.sectionName}
                          </td>
                          <td className="p-2.5 font-mono tabular-nums text-stone-600 dark:text-slate-300">
                            {row.scanTime}
                            {row.log?.syncStatus === 'pending' && (
                              <span className="ml-1 text-[10px] text-amber-600 dark:text-amber-400 font-sans">(Queued)</span>
                            )}
                          </td>
                          <td className="p-2.5">
                            <span
                              key={
                                badgeSeq > 0 && isPresentOrAbsent
                                  ? `${row.student.id}-${badgeSeq}`
                                  : row.student.id
                              }
                              className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                row.displayStatus === 'Present'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                  : row.displayStatus === 'Late'
                                  ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                  : row.displayStatus === 'Absent'
                                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                  : row.displayStatus === 'Leave'
                                  ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                  : 'bg-stone-100 dark:bg-slate-800 text-stone-600 dark:text-slate-300 border-stone-200 dark:border-slate-700'
                              } ${badgeSeq > 0 && isPresentOrAbsent ? 'animate-attendance-entry' : ''}`}
                            >
                              {row.displayStatus}
                            </span>
                          </td>
                          {canCorrect && (
                            <td className="p-2.5 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setCorrectionTarget({
                                    student: row.student,
                                    existingRecord: row.log,
                                    nextStatus: row.displayStatus === 'Pending' ? 'Present' : row.displayStatus,
                                    reason: '',
                                  })
                                }
                                className="p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-600 dark:text-slate-300"
                                title={tr(lang, 'হাজিরা সংশোধন করুন', 'Correct Attendance')}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                        );
                      })}
                      {liveRows.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-8 text-center text-stone-500 dark:text-slate-400">
                            {tr(
                              lang,
                              'এই শ্রেণি/সেকশনে কোনো শিক্ষার্থী বা স্ক্যান রেকর্ড নেই।',
                              'No students or scan records found for this selection.'
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 2: ADMIN ATTENDANCE SETTINGS                             */}
      {/* ============================================================ */}
      {subTab === 'settings' && (
        <div className="bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                <span>{tr(lang, 'স্মার্ট উপস্থিতি সময় ও নিরাপত্তা সেটিংস', 'Smart Attendance Timings & RBAC Settings')}</span>
              </h3>
              <p className="text-stone-500 dark:text-slate-400 mt-0.5">
                {tr(
                  lang,
                  'বাংলাদেশ সময় অনুযায়ী দেরিতে উপস্থিতি (Late Cutoff), সময়সীমা এবং ভূমিকা ভিত্তিক অনুমতি কনফিগার করুন।',
                  'Configure attendance window, Bangladesh Standard Time late cutoff, duplicate handling, and role permissions.'
                )}
              </p>
            </div>
            {serverOnline && hasAuthToken && isAdminActor && (
              <button
                type="button"
                onClick={async () => {
                  await syncOperatorsToServer();
                  onNotice(tr(lang, 'স্টাফ অ্যাকাউন্ট সার্ভারে সিঙ্ক হয়েছে।', 'Local ERP staff accounts synced to Scanner server.'));
                }}
                className="px-3.5 py-2 rounded-xl border border-[#bfd5cc] dark:border-emerald-800 bg-[#eef5f2] dark:bg-emerald-950/50 text-[#145343] dark:text-emerald-300 font-semibold"
              >
                {tr(lang, 'স্টাফ অপারেটর সিঙ্ক করুন', 'Sync Staff Operators to Server')}
              </button>
            )}
          </div>

          <form onSubmit={handleSaveSettings} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-300 mb-1">
                  {tr(lang, 'উপস্থিতি শুরুর সময় (Opening Time)', 'Opening Time (BD)')}
                </label>
                <input
                  type="time"
                  value={settingsDraft.openingTime}
                  onChange={e => setSettingsDraft(p => ({ ...p, openingTime: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-300 mb-1">
                  {tr(lang, 'বিলম্ব কাটঅফ (Late Cutoff)', 'Late Arrival Cutoff (BD)')}
                </label>
                <input
                  type="time"
                  value={settingsDraft.lateCutoffTime}
                  onChange={e => setSettingsDraft(p => ({ ...p, lateCutoffTime: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-300 mb-1">
                  {tr(lang, 'উপস্থিতি শেষের সময় (Closing Time)', 'Closing Time (BD)')}
                </label>
                <input
                  type="time"
                  value={settingsDraft.closingTime}
                  onChange={e => setSettingsDraft(p => ({ ...p, closingTime: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-300 mb-1">
                  {tr(lang, 'উপস্থিতি মোড', 'Attendance Mode')}
                </label>
                <select
                  value={settingsDraft.attendanceMode}
                  onChange={e => setSettingsDraft(p => ({ ...p, attendanceMode: e.target.value as QrAttendanceMode }))}
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="daily">{tr(lang, 'দৈনিক একবার (Daily)', 'Daily Attendance')}</option>
                  <option value="period_wise">{tr(lang, 'পিরিয়ড ভিত্তিক (Period-wise)', 'Period-wise Attendance')}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-300 mb-1">
                  {tr(lang, 'ডুপ্লিকেট স্ক্যান আচরণ', 'Duplicate Scan Behavior')}
                </label>
                <select
                  value={settingsDraft.duplicateScanBehavior}
                  onChange={e =>
                    setSettingsDraft(p => ({ ...p, duplicateScanBehavior: e.target.value as 'reject' | 'info_only' }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="reject">{tr(lang, 'ডুপ্লিকেট ব্লক ও সতর্কবার্তা', 'Reject Duplicate & Alert')}</option>
                  <option value="info_only">{tr(lang, 'শুধু তথ্য প্রদর্শন (Info Only)', 'Info Only Alert')}</option>
                </select>
              </div>
              <div className="flex flex-col justify-end gap-2 pb-1">
                <label className="flex items-center gap-2 cursor-pointer font-semibold text-stone-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={settingsDraft.enforceTimeWindow}
                    onChange={e => setSettingsDraft(p => ({ ...p, enforceTimeWindow: e.target.checked }))}
                    className="rounded text-[#145343]"
                  />
                  <span>{tr(lang, 'শুধুমাত্র নির্ধারিত সময়সীমার মধ্যে স্ক্যান অনুমোদন করুন', 'Strictly enforce Opening–Closing window')}</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-semibold text-stone-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={settingsDraft.scanAudioChimeEnabled !== false}
                    onChange={e => setSettingsDraft(p => ({ ...p, scanAudioChimeEnabled: e.target.checked }))}
                    className="rounded text-[#145343]"
                  />
                  <span>
                    {tr(
                      lang,
                      'সফল QR ও OCR স্ক্যানের সময় অডিও কনফার্মেশন শব্দ (Chime) চালু রাখুন',
                      'Play audio confirmation chime on successful QR/OCR scans'
                    )}
                  </span>
                </label>
              </div>
            </div>

            {/* Role Permissions Matrix */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-stone-200 dark:border-slate-800">
              {([
                ['scannerAllowedRoles', tr(lang, 'QR স্ক্যানার ব্যবহারের অনুমতি', 'Scanner Access Roles')],
                ['qrRegenAllowedRoles', tr(lang, 'QR বাতিল ও পুনঃতৈরির অনুমতি', 'QR Revoke & Regenerate Roles')],
                ['correctionAllowedRoles', tr(lang, 'ম্যানুয়াল সংশোধনের অনুমতি', 'Manual Correction Roles')],
              ] as const).map(([field, title]) => (
                <div key={field} className="p-3.5 rounded-xl bg-[#f7f5f0] dark:bg-slate-900 border border-stone-200 dark:border-slate-800 space-y-2">
                  <div className="font-bold text-stone-800 dark:text-slate-100">{title}</div>
                  {ALL_ROLES.map(r => {
                    const checked = settingsDraft[field].includes(r);
                    return (
                      <label key={r} className="flex items-center gap-2 cursor-pointer text-stone-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={e => {
                            const cur = new Set(settingsDraft[field]);
                            if (e.target.checked) cur.add(r);
                            else if (cur.size > 1) cur.delete(r);
                            setSettingsDraft(p => ({ ...p, [field]: Array.from(cur) }));
                          }}
                          className="rounded text-[#145343]"
                        />
                        <span className="uppercase font-mono text-[11px]">{r}</span>
                      </label>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSettings || !isAdminActor}
                className="px-5 py-2.5 rounded-xl bg-[#145343] hover:bg-[#0f3f33] disabled:opacity-50 text-white font-bold"
              >
                {savingSettings ? tr(lang, 'সংরক্ষিত হচ্ছে...', 'Saving...') : tr(lang, 'সেটিংস সংরক্ষণ করুন', 'Save Attendance Settings')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 3: STUDENT LEAVES                                        */}
      {/* ============================================================ */}
      {subTab === 'leaves' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          <form
            onSubmit={handleCreateLeave}
            className="lg:col-span-4 bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 space-y-3"
          >
            <h3 className="text-sm font-bold text-stone-900 dark:text-white">
              {tr(lang, 'শিক্ষার্থীর ছুটির আবেদন / অনুমোদন', 'Record Student Leave')}
            </h3>
            <div>
              <label className="block font-semibold mb-1">{tr(lang, 'শিক্ষার্থী', 'Student')}</label>
              <select
                value={leaveForm.studentDbId}
                onChange={e => setLeaveForm(p => ({ ...p, studentDbId: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {students.filter(s => s.status === 'Active').map(s => (
                  <option key={s.id} value={s.id}>
                    #{s.rollNumber || '-'} · {s.nameEn} ({s.className}-{s.sectionName})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'শুরুর তারিখ', 'From')}</label>
                <input
                  type="date"
                  required
                  value={leaveForm.startDate}
                  onChange={e => setLeaveForm(p => ({ ...p, startDate: e.target.value }))}
                  className="w-full px-2.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'শেষের তারিখ', 'To')}</label>
                <input
                  type="date"
                  required
                  value={leaveForm.endDate}
                  onChange={e => setLeaveForm(p => ({ ...p, endDate: e.target.value }))}
                  className="w-full px-2.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">{tr(lang, 'কারণ', 'Reason')}</label>
              <textarea
                rows={3}
                required
                value={leaveForm.reason}
                onChange={e => setLeaveForm(p => ({ ...p, reason: e.target.value }))}
                placeholder={tr(lang, 'অসুস্থতা বা পারিবারিক কারণ...', 'Medical / family reason...')}
                className="w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={leaveForm.autoApprove}
                onChange={e => setLeaveForm(p => ({ ...p, autoApprove: e.target.checked }))}
                className="rounded text-[#145343]"
              />
              <span>{tr(lang, 'সরাসরি অনুমোদিত (Approved) হিসেবে সংরক্ষণ করুন', 'Save immediately as Approved Leave')}</span>
            </label>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#145343] hover:bg-[#0f3f33] text-white font-bold"
            >
              {tr(lang, 'ছুটি সংরক্ষণ করুন', 'Save Student Leave')}
            </button>
          </form>

          <div className="lg:col-span-8 bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-stone-200 dark:border-slate-800 font-bold text-stone-900 dark:text-white">
              {tr(lang, 'ছুটির তালিকা (অনুমোদিত ছুটি অনুপস্থিত হবে না)', 'Student Leave Register (Approved leaves protected from Absent)')}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-stone-50 dark:bg-slate-900 border-b border-stone-200 dark:border-slate-800 text-stone-500">
                    <th className="p-3">{tr(lang, 'শিক্ষার্থী', 'Student')}</th>
                    <th className="p-3">{tr(lang, 'তারিখ', 'Dates')}</th>
                    <th className="p-3">{tr(lang, 'কারণ', 'Reason')}</th>
                    <th className="p-3">{tr(lang, 'অবস্থা', 'Status')}</th>
                    <th className="p-3 text-right">{tr(lang, 'সিদ্ধান্ত', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                  {leaves.map(lv => (
                    <tr key={lv.id}>
                      <td className="p-3">
                        <div className="font-semibold text-stone-900 dark:text-white">{lv.studentName}</div>
                        <div className="text-[11px] text-stone-500">{lv.className}-{lv.sectionName} · {lv.studentId}</div>
                      </td>
                      <td className="p-3 font-mono tabular-nums">{lv.startDate} → {lv.endDate}</td>
                      <td className="p-3 text-stone-600 dark:text-slate-300">{lv.reason}</td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-md font-bold text-[11px] ${
                            lv.status === 'Approved'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : lv.status === 'Rejected'
                              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {lv.status}
                        </span>
                      </td>
                      <td className="p-3 text-right space-x-1 whitespace-nowrap">
                        {lv.status !== 'Approved' && (
                          <button
                            type="button"
                            onClick={() => void handleUpdateLeaveStatus(lv, 'Approved')}
                            className="px-2 py-1 rounded bg-emerald-700 text-white font-semibold"
                          >
                            Approve
                          </button>
                        )}
                        {lv.status !== 'Rejected' && (
                          <button
                            type="button"
                            onClick={() => void handleUpdateLeaveStatus(lv, 'Rejected')}
                            className="px-2 py-1 rounded bg-rose-600 text-white font-semibold"
                          >
                            Reject
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {leaves.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-stone-400">
                        {tr(lang, 'কোনো ছুটির রেকর্ড নেই।', 'No student leave applications recorded.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* TAB 4: GRANULAR ATTENDANCE & AUDIT REPORTS                   */}
      {/* ============================================================ */}
      {subTab === 'reports' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={reportType}
                onChange={e => setReportType(e.target.value as ReportType)}
                className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900 font-semibold"
              >
                <option value="daily_session">{tr(lang, 'দৈনিক QR হাজিরা রিপোর্ট', 'Daily QR Attendance Report')}</option>
                <option value="monthly_summary">{tr(lang, 'মাসিক শিক্ষার্থী % সারাংশ', 'Monthly Student Summary %')}</option>
                <option value="class_section">{tr(lang, 'শ্রেণি ও সেকশন ভিত্তিক %', 'Class & Section Breakdown')}</option>
                <option value="student_history">{tr(lang, 'শিক্ষার্থী-ভিত্তিক ইতিহাস', 'Student-wise History')}</option>
                <option value="absent_list">{tr(lang, 'অনুপস্থিত শিক্ষার্থীর তালিকা', 'Absent Students List')}</option>
                <option value="late_list">{tr(lang, 'বিলম্বিত আগমন (Late)', 'Late Arrivals Report')}</option>
                <option value="audit_trail">{tr(lang, 'QR নিরাপত্তা অডিট লগ', 'QR Audit Trail')}</option>
              </select>

              {(reportType === 'daily_session' || reportType === 'absent_list') ? (
                <input
                  type="date"
                  value={reportDate}
                  onChange={e => setReportDate(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              ) : reportType === 'student_history' ? (
                <select
                  value={reportStudentId}
                  onChange={e => setReportStudentId(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="">{tr(lang, 'সকল শিক্ষার্থী', 'All Students')}</option>
                  {students.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.nameEn} ({s.className}-{s.sectionName}, {s.studentId})
                    </option>
                  ))}
                </select>
              ) : reportType !== 'audit_trail' ? (
                <input
                  type="month"
                  value={reportMonth}
                  onChange={e => setReportMonth(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              ) : null}

              {reportType !== 'student_history' && reportType !== 'audit_trail' && (
                <>
                  <select
                    value={reportClass}
                    onChange={e => {
                      setReportClass(e.target.value);
                      setReportSection('All');
                    }}
                    className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="All">{tr(lang, 'সকল শ্রেণি', 'All Classes')}</option>
                    {classes.map(c => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                  <select
                    value={reportSection}
                    onChange={e => setReportSection(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="All">{tr(lang, 'সকল সেকশন', 'All Sections')}</option>
                    {(classes.find(c => c.name === reportClass)?.sections || []).map(sec => (
                      <option key={sec.id} value={sec.name}>{sec.name}</option>
                    ))}
                  </select>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 no-print">
              <button
                type="button"
                onClick={() =>
                  exportRowsToPdf({
                    fileName: reportDataset.title.replace(/\s+/g, '_'),
                    title: `${profile?.nameEn || 'Icon Dreams School and College'} — ${reportDataset.title}`,
                    headers: reportDataset.headers,
                    rows: reportDataset.rows,
                    orientation: 'landscape',
                  })
                }
                className="px-3 py-2 rounded-xl bg-[#145343] text-white font-semibold flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    reportDataset.title.replace(/\s+/g, '_'),
                    'QR_Report',
                    reportDataset.headers,
                    reportDataset.rows
                  )
                }
                className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 font-semibold"
              >
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    reportDataset.title.replace(/\s+/g, '_'),
                    reportDataset.headers,
                    reportDataset.rows
                  )
                }
                className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 font-semibold"
              >
                CSV
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1"
              >
                <Printer className="w-3.5 h-3.5" /> {tr(lang, 'প্রিন্ট', 'Print')}
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-stone-50 dark:bg-slate-900 border-b border-stone-200 dark:border-slate-800 text-stone-500">
                  {reportDataset.headers.map(h => (
                    <th key={h} className="p-3">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                {reportDataset.rows.slice(0, 150).map((row, idx) => (
                  <tr key={idx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="p-3 font-mono-safe">{String(cell)}</td>
                    ))}
                  </tr>
                ))}
                {reportDataset.rows.length === 0 && (
                  <tr>
                    <td colSpan={reportDataset.headers.length} className="p-8 text-center text-stone-400">
                      {tr(lang, 'নির্বাচিত ফিল্টারে কোনো তথ্য পাওয়া যায়নি।', 'No matching attendance report rows found.')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Manual Correction Modal (Audited) */}
      {correctionTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setCorrectionTarget(null)}
        >
          <form
            onSubmit={handleCommitCorrection}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-[#0c1420] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-stone-200 dark:border-slate-800 pb-3">
              <div className="font-bold text-sm text-stone-900 dark:text-white">
                {tr(lang, 'হাজিরা সংশোধন (অডিট লগসহ)', 'Manual Attendance Correction')}
              </div>
              <button type="button" onClick={() => setCorrectionTarget(null)} className="p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-[#f7f5f0] dark:bg-slate-900 border border-stone-200 dark:border-slate-800">
              <div className="font-bold text-stone-900 dark:text-white">{correctionTarget.student.nameEn}</div>
              <div className="text-stone-500">
                {correctionTarget.student.className}-{correctionTarget.student.sectionName} · Roll {correctionTarget.student.rollNumber} · {correctionTarget.student.studentId}
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">{tr(lang, 'নতুন অবস্থা', 'New Status')}</label>
              <select
                value={correctionTarget.nextStatus}
                onChange={e =>
                  setCorrectionTarget(p => (p ? { ...p, nextStatus: e.target.value as AttendanceStatus } : p))
                }
                className="w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
              >
                <option value="Present">Present</option>
                <option value="Late">Late</option>
                <option value="Absent">Absent</option>
                <option value="Leave">Leave</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">
                {tr(lang, 'সংশোধনের কারণ * (অডিটের জন্য বাধ্যতামূলক)', 'Correction Reason * (Logged in Audit Trail)')}
              </label>
              <textarea
                rows={3}
                required
                value={correctionTarget.reason}
                onChange={e => setCorrectionTarget(p => (p ? { ...p, reason: e.target.value } : p))}
                placeholder={tr(lang, 'কারণ লিখুন...', 'Enter reason for manual status correction...')}
                className="w-full px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCorrectionTarget(null)}
                className="px-4 py-2 rounded-xl border border-stone-200 dark:border-slate-700 font-semibold"
              >
                {tr(lang, 'বাতিল', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#145343] text-white font-bold"
              >
                {tr(lang, 'সংশোধন সংরক্ষণ করুন', 'Save Correction')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
