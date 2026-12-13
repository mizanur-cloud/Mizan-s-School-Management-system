import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  Camera,
  CameraOff,
  CheckCircle2,
  CloudOff,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  ImageUp,
  Lock,
  LogIn,
  LogOut,
  Printer,
  RefreshCw,
  ScanText,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  Volume2,
  VolumeX,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { DEFAULT_QR_ATTENDANCE_SETTINGS, erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import {
  AttendanceStatus,
  ErpAuditLog,
  ErpLanguage,
  ErpUserRole,
  OcrEnginePreference,
  OcrOfflineQueueItem,
  QrAttendanceLogRecord,
  QrAttendanceMode,
  QrAttendanceSessionRecord,
  QrAttendanceSessionType,
  QrAttendanceSettings,
  SchoolProfile,
  StudentAttendanceRecord,
  StudentRecord,
} from '../types';
import { PeriodTiming, SchoolClass } from '../../types';
import { buildSessionKey, getBangladeshDateTime } from '../../utils/qrTokenGenerator';
import {
  DEFAULT_OCR_ROI_RATIO,
  ImageQualityMetrics,
  preprocessSourceFrameForOcr,
} from '../../utils/ocrImageProcessor';
import { recognizeStudentIdLocally, terminateLocalOcrWorker } from '../../utils/localOcrEngine';
import {
  bootstrapServerOperator,
  clearStoredOperatorSession,
  closeQrSessionAndMarkAbsent,
  correctQrAttendanceRecord,
  fetchAndSyncQrSettings,
  getStoredOperatorSession,
  loginServerOperator,
  resolveAuthBearerToken,
  saveQrAttendanceSettings,
  syncOperatorsToServer,
  syncStudentsToServer,
} from '../services/qrAttendanceClient';
import {
  checkOcrServerHealth,
  fetchOcrSessionSummary,
  flushOfflineOcrQueue,
  OcrSessionStats,
  OcrVerificationOutcome,
  recognizeWithServerVision,
  recordManualOcrBackup,
  searchStudentsOnServer,
  ServerStudentSearchItem,
  verifyAndRecordOcrAttendance,
} from '../services/ocrAttendanceClient';
import { exportRowsToCsv, exportRowsToExcel, exportRowsToPdf } from '../services/erpExportService';
import { recordErpAudit } from '../security';

interface SmartOcrScannerModuleProps {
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

type OcrSubTab = 'scanner' | 'settings' | 'reports';
type CameraPermState = 'stopped' | 'starting' | 'active' | 'denied' | 'disconnected' | 'unavailable' | 'error';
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

function playOcrTone(toneHz: number) {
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
    // Ignore audio context block
  }
}

export const SmartOcrScannerModule: React.FC<SmartOcrScannerModuleProps> = ({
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
  const [subTab, setSubTab] = useState<OcrSubTab>('scanner');

  // Bangladesh Live Clock (Asia/Dhaka)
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
    const first = periodTimings.find(p => !p.isBreak);
    return first?.periodIndex || 1;
  });
  const [scanDate, setScanDate] = useState(() => getBangladeshDateTime().dateIso);

  const teachingPeriods = useMemo(() => periodTimings.filter(p => !p.isBreak), [periodTimings]);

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

  const [autoMatchClass, setAutoMatchClass] = useState<boolean>(true);
  const [scanBanner, setScanBanner] = useState<{
    tone: 'present' | 'late' | 'leave' | 'already' | 'offline' | 'error';
    title: string;
    subtitle: string;
  } | null>(null);
  const scanBannerTimerRef = useRef<number | null>(null);

  const triggerScanBanner = useCallback(
    (
      tone: 'present' | 'late' | 'leave' | 'already' | 'offline' | 'error',
      title: string,
      subtitle: string
    ) => {
      if (scanBannerTimerRef.current !== null) {
        window.clearTimeout(scanBannerTimerRef.current);
      }
      setScanBanner({ tone, title, subtitle });
      scanBannerTimerRef.current = window.setTimeout(() => {
        setScanBanner(null);
      }, 4500);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (scanBannerTimerRef.current !== null) {
        window.clearTimeout(scanBannerTimerRef.current);
      }
    };
  }, []);

  // Local settings & session data
  const [settings, setSettings] = useState<QrAttendanceSettings>(DEFAULT_QR_ATTENDANCE_SETTINGS);
  const [settingsDraft, setSettingsDraft] = useState<QrAttendanceSettings>(DEFAULT_QR_ATTENDANCE_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);

  const [sessionRecord, setSessionRecord] = useState<QrAttendanceSessionRecord | null>(null);
  const [sessionStats, setSessionStats] = useState<OcrSessionStats>({
    totalStudents: 0,
    presentCount: 0,
    lateCount: 0,
    absentCount: 0,
    leaveCount: 0,
    pendingCount: 0,
    attendancePct: 0,
  });
  const [sessionLogs, setSessionLogs] = useState<QrAttendanceLogRecord[]>([]);
  const [allLogs, setAllLogs] = useState<QrAttendanceLogRecord[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<OcrOfflineQueueItem[]>([]);
  const [auditEntries, setAuditEntries] = useState<ErpAuditLog[]>([]);

  // Connectivity & Auth
  const [serverOnline, setServerOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(false);
  const [serverHasOperators, setServerHasOperators] = useState<boolean>(false);
  const [hasAuthToken, setHasAuthToken] = useState<boolean>(false);
  const [operatorSession, setOperatorSession] = useState(() => getStoredOperatorSession());
  const [authUsername, setAuthUsername] = useState('admin');
  const [authFullName, setAuthFullName] = useState('School Administrator');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const effectiveActor = useMemo(() => {
    if (cloudCanEdit) {
      return { username: currentUser.username || 'Cloud Admin', role: 'admin' as ErpUserRole };
    }
    if (operatorSession) {
      return { username: operatorSession.operator.username, role: operatorSession.operator.role };
    }
    return currentUser;
  }, [cloudCanEdit, operatorSession, currentUser]);

  const canOperateScanner =
    hasAuthToken && settings.scannerAllowedRoles.includes(effectiveActor.role);
  const canEditSettings = hasAuthToken && effectiveActor.role === 'admin';
  const canCorrectRecords =
    hasAuthToken && settings.correctionAllowedRoles.includes(effectiveActor.role);

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const scanningActiveRef = useRef<boolean>(false);
  const busyRecognizeRef = useRef<boolean>(false);

  // Paper disappearance & cooldown guards
  const lockedPaperIdRef = useRef<string | null>(null);
  const emptyFrameCountRef = useRef<number>(0);
  const lastProcessedAtMapRef = useRef<Map<string, number>>(new Map());
  const cloudVisionCooldownUntilRef = useRef<number>(0);
  const lastCloudVisionAtRef = useRef<number>(0);

  const [cameraState, setCameraState] = useState<CameraPermState>('stopped');
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('environment');
  const [cameraErrorMsg, setCameraErrorMsg] = useState<string | null>(null);
  const [cloudQuotaNotice, setCloudQuotaNotice] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(
    () => DEFAULT_QR_ATTENDANCE_SETTINGS.scanAudioChimeEnabled !== false
  );
  const [showPreprocessedPreview, setShowPreprocessedPreview] = useState<boolean>(false);

  useEffect(() => {
    setSoundEnabled(settings.scanAudioChimeEnabled !== false);
  }, [settings.scanAudioChimeEnabled]);

  // Recognition telemetry & verification popup
  const [liveQuality, setLiveQuality] = useState<ImageQualityMetrics | null>(null);
  const [roiPreviewUrl, setRoiPreviewUrl] = useState<string | null>(null);
  const [liveHint, setLiveHint] = useState<string>(
    'Write Your Student ID on a White Paper and Hold It Inside the Scanning Area.'
  );
  const [verificationResult, setVerificationResult] = useState<OcrVerificationOutcome | null>(null);
  const [pendingConfirmState, setPendingConfirmState] = useState<{
    outcome: OcrVerificationOutcome;
    recognizedId: string;
    confidence: number;
    ocrEngine: 'gemini_vision' | 'tesseract_local' | 'hybrid';
    roiSnapshotUrl: string;
  } | null>(null);
  const [recognizingNow, setRecognizingNow] = useState<boolean>(false);
  const [closingSession, setClosingSession] = useState<boolean>(false);
  const [syncingQueue, setSyncingQueue] = useState<boolean>(false);

  // Scoped server-side Manual Search Backup
  const [manualQuery, setManualQuery] = useState('');
  const [manualResults, setManualResults] = useState<ServerStudentSearchItem[]>([]);
  const [manualSearching, setManualSearching] = useState(false);
  const [manualSearchError, setManualSearchError] = useState<string | null>(null);
  const [manualReason, setManualReason] = useState('');

  // Dashboard table filter + correction modal
  const [statusFilter, setStatusFilter] = useState<'All' | AttendanceStatus>('All');
  const [tableSearch, setTableSearch] = useState('');
  const [editingLog, setEditingLog] = useState<QrAttendanceLogRecord | null>(null);
  const [editStatus, setEditStatus] = useState<AttendanceStatus>('Present');
  const [editReason, setEditReason] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Report controls
  const [reportType, setReportType] = useState<ReportType>('daily_session');
  const [reportDate, setReportDate] = useState(() => getBangladeshDateTime().dateIso);
  const [reportMonth, setReportMonth] = useState(() => getBangladeshDateTime().dateIso.slice(0, 7));
  const [reportClass, setReportClass] = useState<string>('All');
  const [reportSection, setReportSection] = useState<string>('All');
  const [reportStudentQuery, setReportStudentQuery] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectivePeriodIndex = useMemo(
    () => (sessionType === 'Period-wise Class' ? selectedPeriod : undefined),
    [sessionType, selectedPeriod]
  );

  const fallbackClassCount = useMemo(
    () =>
      students.filter(
        s =>
          s.status === 'Active' &&
          s.className === selectedClass &&
          s.sectionName === selectedSection &&
          (!selectedYear || !s.academicYear || s.academicYear === selectedYear)
      ).length,
    [students, selectedClass, selectedSection, selectedYear]
  );

  // Load local records & session summary
  const reloadSessionData = useCallback(async () => {
    const [summary, logsAll, queueRows, audits] = await Promise.all([
      fetchOcrSessionSummary({
        date: scanDate,
        academicYear: selectedYear,
        className: selectedClass,
        sectionName: selectedSection,
        sessionType,
        periodIndex: effectivePeriodIndex,
        fallbackClassCount,
      }),
      erpDb.qrAttendanceLogs.toArray(),
      erpDb.ocrOfflineQueue.orderBy('createdAt').reverse().toArray(),
      erpDb.erpAuditLogs.orderBy('timestamp').reverse().limit(150).toArray(),
    ]);

    setSessionRecord(summary.session);
    setSessionStats(summary.stats);
    setSessionLogs(summary.logs);
    if (summary.settings) {
      setSettings(summary.settings);
      setSettingsDraft(summary.settings);
    }
    setAllLogs(logsAll.sort((a, b) => b.scannedAtIso.localeCompare(a.scannedAtIso)));
    setOfflineQueue(queueRows);
    setAuditEntries(audits);
  }, [scanDate, selectedYear, selectedClass, selectedSection, sessionType, effectivePeriodIndex, fallbackClassCount]);

  // Health & Auth probe + initial sync
  const refreshConnectionAndAuth = useCallback(async () => {
    const [health, token, cfg] = await Promise.all([
      checkOcrServerHealth(),
      resolveAuthBearerToken(),
      fetchAndSyncQrSettings(),
    ]);
    setServerOnline(health.online);
    const visionReady = Boolean(health.cloudVisionAvailable ?? health.geminiConfigured);
    setGeminiConfigured(visionReady);
    if (health.geminiConfigured && health.cloudVisionAvailable === false) {
      cloudVisionCooldownUntilRef.current = Math.max(
        cloudVisionCooldownUntilRef.current,
        Date.now() + 5 * 60 * 1000
      );
      setCloudQuotaNotice(
        tr(
          lang,
          'ক্লাউড AI OCR কোটা শেষ হয়েছে — এখন অফলাইন লোকাল OCR চালু আছে। বেশি কোটার জন্য Settings > Secrets থেকে পেইড API কী ব্যবহার করুন।',
          'Cloud AI OCR free-tier quota reached — running with Local Offline OCR automatically. Select a billing-enabled API key in Settings > Secrets to increase cloud quota.'
        )
      );
    } else if (visionReady) {
      cloudVisionCooldownUntilRef.current = 0;
      setCloudQuotaNotice(null);
    }
    setServerHasOperators(Boolean(health.hasOperators));
    setHasAuthToken(Boolean(token));
    setSettings(cfg);
    setSettingsDraft(cfg);

    if (health.online && token) {
      // Keep server student directory synced for any authenticated scanner operator
      if (students.length > 0) {
        await syncStudentsToServer(students);
      }
      if (cloudCanEdit || operatorSession?.operator.role === 'admin') {
        await syncOperatorsToServer();
      }
      const pendingCount = await erpDb.ocrOfflineQueue.where('status').equals('pending').count();
      if (pendingCount > 0) {
        const res = await flushOfflineOcrQueue();
        if (res.synced + res.duplicates > 0) {
          onNotice(
            tr(
              lang,
              `অফলাইন OCR কিউ সিঙ্ক হয়েছে (${res.synced}টি নতুন, ${res.duplicates}টি ডুপ্লিকেট)।`,
              `Synced offline OCR queue (${res.synced} new, ${res.duplicates} duplicates).`
            )
          );
          onChanged();
        }
      }
    }
  }, [cloudCanEdit, operatorSession, students, lang, onChanged, onNotice]);

  useEffect(() => {
    void refreshConnectionAndAuth().then(() => reloadSessionData());
  }, [refreshConnectionAndAuth, reloadSessionData]);

  useEffect(() => {
    const onOnline = () => {
      void refreshConnectionAndAuth().then(() => reloadSessionData());
    };
    const onOffline = () => setServerOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshConnectionAndAuth, reloadSessionData]);

  // Camera Stop & Cleanup
  const stopScanner = useCallback(() => {
    scanningActiveRef.current = false;
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    lockedPaperIdRef.current = null;
    emptyFrameCountRef.current = 0;
    setCameraState(prev => (prev === 'disconnected' ? 'disconnected' : 'stopped'));
  }, []);

  useEffect(() => {
    return () => {
      stopScanner();
      void terminateLocalOcrWorker();
    };
  }, [stopScanner]);

  // Process a single preprocessed ROI canvas/image through OCR + Server Verification
  const runOcrPipelineOnSource = useCallback(
    async (
      source: HTMLVideoElement | HTMLImageElement,
      options: { isUploadedImage?: boolean; manualTrigger?: boolean } = {}
    ) => {
      if (busyRecognizeRef.current) return;
      if (pendingConfirmState && !options.manualTrigger) return;
      if (!canOperateScanner) return;

      const pre = preprocessSourceFrameForOcr(
        source,
        DEFAULT_OCR_ROI_RATIO,
        Boolean(options.isUploadedImage)
      );
      if (!pre) return;

      setLiveQuality(pre.quality);
      setRoiPreviewUrl(pre.enhancedDataUrl);

      // Paper disappearance detection
      if (!pre.quality.paperDetected) {
        emptyFrameCountRef.current += 1;
        if (emptyFrameCountRef.current >= 1) {
          lockedPaperIdRef.current = null;
        }
        setLiveHint(
          'Write Your Student ID on a White Paper and Hold It Inside the Scanning Area.'
        );
        return;
      }
      emptyFrameCountRef.current = 0;

      // Reject blurry or underexposed frames before OCR/save
      if (pre.quality.isLowLight || pre.quality.isBlurry) {
        const msg = 'ID NOT CLEAR — PLEASE HOLD THE PAPER STEADY.';
        setLiveHint(
          pre.quality.isLowLight
            ? `${msg} (Low lighting detected — add more light)`
            : `${msg} (Blurry frame — hold steady)`
        );
        if (options.isUploadedImage || options.manualTrigger) {
          setVerificationResult({
            ok: false,
            code: 'LOW_CONFIDENCE',
            message: msg,
            detail: pre.quality.isLowLight
              ? 'Insufficient lighting on white paper inside scanning box.'
              : 'Image focus is blurry; keep paper flat and steady.',
          });
        }
        return;
      }

      busyRecognizeRef.current = true;
      setRecognizingNow(true);

      try {
        const minConf = settings.ocrConfidenceThreshold ?? 75;
        const enginePref: OcrEnginePreference = settings.ocrEnginePreference || 'hybrid';

        let primaryId: string | null = null;
        let detectedIds: string[] = [];
        let multipleIdsDetected = false;
        let confidence = 0;
        let usedEngine: 'gemini_vision' | 'tesseract_local' | 'hybrid' = 'tesseract_local';
        let aiSaidUnclear = false;
        let aiReason = '';

        // 1. Choose OCR execution path: local-first in hybrid mode to preserve cloud API quota
        const nowTick = Date.now();
        const cloudCooldownActive = cloudVisionCooldownUntilRef.current > nowTick;
        const canEscalateCloud =
          serverOnline &&
          geminiConfigured &&
          !cloudCooldownActive &&
          (options.isUploadedImage ||
            options.manualTrigger ||
            nowTick - lastCloudVisionAtRef.current >= 3500);

        const applyCloudQuotaCooldown = (retrySec?: number) => {
          const waitMs = Math.min(Math.max(retrySec ?? 600, 60), 3600) * 1000;
          cloudVisionCooldownUntilRef.current = Date.now() + waitMs;
          setGeminiConfigured(false);
          setCloudQuotaNotice(
            tr(
              lang,
              'ক্লাউড AI OCR কোটা শেষ হয়েছে — স্বয়ংক্রিয়ভাবে লোকাল অফলাইন OCR ব্যবহৃত হচ্ছে। বেশি কোটার জন্য Settings > Secrets থেকে পেইড API কী ব্যবহার করুন।',
              'Cloud AI OCR quota reached — using Local Offline OCR automatically. Select a billing-enabled API key in Settings > Secrets to increase cloud quota.'
            )
          );
        };

        if (enginePref === 'tesseract_local') {
          const localRes = await recognizeStudentIdLocally(pre.binaryCanvas);
          primaryId = localRes.primaryId;
          detectedIds = localRes.detectedIds;
          multipleIdsDetected = localRes.multipleIdsDetected;
          confidence = localRes.confidence;
          usedEngine = 'tesseract_local';
        } else if (enginePref === 'hybrid') {
          // Run instant, unlimited offline Tesseract OCR first
          const localRes = await recognizeStudentIdLocally(pre.binaryCanvas);
          primaryId = localRes.primaryId;
          detectedIds = localRes.detectedIds;
          multipleIdsDetected = localRes.multipleIdsDetected;
          confidence = localRes.confidence;
          usedEngine = 'tesseract_local';

          const localMatchedCleanly =
            localRes.multipleIdsDetected ||
            (Boolean(localRes.primaryId) && localRes.confidence >= minConf);

          // Escalate to Cloud Vision only when local OCR cannot read handwriting confidently
          if (!localMatchedCleanly && canEscalateCloud) {
            lastCloudVisionAtRef.current = nowTick;
            const vision = await recognizeWithServerVision(pre.enhancedDataUrl);
            if (vision.ok) {
              primaryId = vision.primaryId;
              detectedIds = vision.detectedIds;
              multipleIdsDetected = vision.multipleIdsDetected || vision.status === 'MULTIPLE_IDS';
              confidence = vision.confidence;
              usedEngine = 'hybrid';
              setCloudQuotaNotice(null);
              if (vision.status === 'UNCLEAR' || vision.isBlurry || vision.isLowLight) {
                aiSaidUnclear = true;
                aiReason = vision.reason || '';
              }
            } else if (vision.code === 'QUOTA_EXCEEDED') {
              applyCloudQuotaCooldown(vision.retryAfterSeconds);
            }
          }
        } else {
          // Explicit 'gemini_vision' mode: rate-limit cloud calls and fall back gracefully on quota limits
          if (serverOnline && geminiConfigured && !cloudCooldownActive) {
            if (
              !options.isUploadedImage &&
              !options.manualTrigger &&
              nowTick - lastCloudVisionAtRef.current < 2500
            ) {
              return;
            }
            lastCloudVisionAtRef.current = nowTick;
            const vision = await recognizeWithServerVision(pre.enhancedDataUrl);
            if (vision.ok) {
              primaryId = vision.primaryId;
              detectedIds = vision.detectedIds;
              multipleIdsDetected = vision.multipleIdsDetected || vision.status === 'MULTIPLE_IDS';
              confidence = vision.confidence;
              usedEngine = 'gemini_vision';
              setCloudQuotaNotice(null);
              if (vision.status === 'UNCLEAR' || vision.isBlurry || vision.isLowLight) {
                aiSaidUnclear = true;
                aiReason = vision.reason || '';
              }
            } else {
              if (vision.code === 'QUOTA_EXCEEDED') {
                applyCloudQuotaCooldown(vision.retryAfterSeconds);
              }
              const localRes = await recognizeStudentIdLocally(pre.binaryCanvas);
              primaryId = localRes.primaryId;
              detectedIds = localRes.detectedIds;
              multipleIdsDetected = localRes.multipleIdsDetected;
              confidence = localRes.confidence;
              usedEngine = 'tesseract_local';
            }
          } else {
            const localRes = await recognizeStudentIdLocally(pre.binaryCanvas);
            primaryId = localRes.primaryId;
            detectedIds = localRes.detectedIds;
            multipleIdsDetected = localRes.multipleIdsDetected;
            confidence = localRes.confidence;
            usedEngine = 'tesseract_local';
          }
        }

        // Reject multiple numbers detected in frame
        if (multipleIdsDetected || detectedIds.length > 1) {
          if (soundEnabled) playOcrTone(260);
          const detail = `Multiple numbers detected (${detectedIds.join(', ')}). Show only ONE Student ID at a time.`;
          setLiveHint(detail);
          setVerificationResult({
            ok: false,
            code: 'LOW_CONFIDENCE',
            message: 'ID NOT CLEAR — PLEASE HOLD THE PAPER STEADY.',
            detail,
          });
          return;
        }

        // Reject uncertain or blank OCR output
        if (aiSaidUnclear || !primaryId || confidence < minConf) {
          const msg = 'ID NOT CLEAR — PLEASE HOLD THE PAPER STEADY.';
          const detail = aiReason
            ? aiReason
            : primaryId
            ? `Recognized "${primaryId}" with only ${confidence}% confidence (minimum ${minConf}% required).`
            : 'No readable numeric Student ID found inside the white paper guide.';
          setLiveHint(msg);
          if (options.isUploadedImage || options.manualTrigger || primaryId) {
            setVerificationResult({
              ok: false,
              code: 'LOW_CONFIDENCE',
              message: msg,
              detail,
              confidence,
            });
          }
          return;
        }

        // Paper disappearance & cooldown check (unless explicitly triggered by uploaded image / manual capture)
        const nowMs = Date.now();
        const cooldownMs = settings.ocrCooldownMs ?? 3000;
        const lastSeenMs = lastProcessedAtMapRef.current.get(primaryId) || 0;

        if (!options.isUploadedImage && !options.manualTrigger) {
          if (lockedPaperIdRef.current === primaryId) {
            setLiveHint(
              tr(
                lang,
                `ID ${primaryId} প্রক্রিয়াজাত হয়েছে — পরবর্তী শিক্ষার্থীর জন্য কাগজটি সরান।`,
                `ID ${primaryId} processed — remove paper to scan next student.`
              )
            );
            return;
          }
          if (nowMs - lastSeenMs < cooldownMs) {
            return;
          }
        }

        lastProcessedAtMapRef.current.set(primaryId, nowMs);

        const requireConfirm = Boolean(settings.ocrRequireConfirmation) && !options.isUploadedImage;

        let targetYear = selectedYear;
        let targetClass = selectedClass;
        let targetSection = selectedSection;

        let outcome = await verifyAndRecordOcrAttendance({
          recognizedId: primaryId,
          confidence,
          ocrEngine: usedEngine,
          date: scanDate,
          academicYear: targetYear,
          className: targetClass,
          sectionName: targetSection,
          sessionType,
          periodIndex: effectivePeriodIndex,
          previewOnly: requireConfirm,
          actor: effectiveActor,
        });

        // If student belongs to a different Class/Section and Auto-Match is ON, switch & record immediately
        if (outcome.code === 'CLASS_SECTION_MISMATCH' && outcome.student && autoMatchClass) {
          targetClass = outcome.student.className;
          targetSection = outcome.student.sectionName;
          targetYear = outcome.student.academicYear || selectedYear;
          setSelectedClass(targetClass);
          setSelectedSection(targetSection);
          if (outcome.student.academicYear) {
            setSelectedYear(outcome.student.academicYear);
          }
          outcome = await verifyAndRecordOcrAttendance({
            recognizedId: primaryId,
            confidence,
            ocrEngine: usedEngine,
            date: scanDate,
            academicYear: targetYear,
            className: targetClass,
            sectionName: targetSection,
            sessionType,
            periodIndex: effectivePeriodIndex,
            previewOnly: requireConfirm,
            actor: effectiveActor,
          });
        }

        if (requireConfirm && outcome.ok && outcome.previewOnly) {
          if (soundEnabled) playOcrTone(660);
          setPendingConfirmState({
            outcome,
            recognizedId: primaryId,
            confidence,
            ocrEngine: usedEngine,
            roiSnapshotUrl: pre.enhancedDataUrl,
          });
          setVerificationResult(outcome);
          triggerScanBanner(
            'already',
            tr(lang, 'নিশ্চিতকরণ অপেক্ষমাণ', 'CONFIRMATION REQUIRED'),
            `${outcome.student?.nameEn || primaryId} (${primaryId}) — ${tr(lang, 'হাজিরা সেভ করতে ডানপাশে Confirm চাপুন', 'Click Confirm & Record on the right')}`
          );
          return;
        }

        lockedPaperIdRef.current = primaryId;
        setVerificationResult(outcome);

        if (outcome.ok && outcome.code === 'RECORDED') {
          if (soundEnabled) playOcrTone(880);
          const statusLabel = outcome.record?.status || outcome.computedStatus || 'Present';
          setLiveHint('ATTENDANCE SUCCESSFULLY RECORDED!');
          triggerScanBanner(
            statusLabel === 'Late' ? 'late' : 'present',
            statusLabel === 'Late'
              ? tr(lang, 'LATE ✓ হাজিরা গৃহীত হয়েছে', 'LATE ✓ ATTENDANCE RECORDED')
              : tr(lang, 'PRESENT ✓ হাজিরা সফলভাবে গৃহীত হয়েছে', 'PRESENT ✓ ATTENDANCE RECORDED'),
            `${outcome.student?.nameEn || primaryId} (ID: ${primaryId}) · ${targetClass} (${targetSection}) · ${outcome.record?.scanTime || ''}`
          );
          await reloadSessionData();
          onChanged();
        } else if (outcome.ok && outcome.code === 'APPROVED_LEAVE') {
          if (soundEnabled) playOcrTone(720);
          setLiveHint('APPROVED LEAVE RECORDED.');
          triggerScanBanner(
            'leave',
            tr(lang, 'APPROVED LEAVE ✓ অনুমোদিত ছুটি', 'APPROVED LEAVE ✓'),
            `${outcome.student?.nameEn || primaryId} (ID: ${primaryId}) · ${targetClass} (${targetSection})`
          );
          await reloadSessionData();
          onChanged();
        } else if (outcome.code === 'ALREADY_PRESENT') {
          if (soundEnabled) playOcrTone(520);
          setLiveHint('ALREADY PRESENT — ATTENDANCE HAS BEEN RECORDED.');
          triggerScanBanner(
            'already',
            tr(lang, `ALREADY ${outcome.record?.status?.toUpperCase() || 'PRESENT'}`, `ALREADY ${outcome.record?.status?.toUpperCase() || 'PRESENT'}`),
            `${outcome.student?.nameEn || primaryId} (ID: ${primaryId}) · ${outcome.detail || ''}`
          );
        } else if (outcome.offlineQueued) {
          if (soundEnabled) playOcrTone(620);
          setLiveHint(outcome.message);
          triggerScanBanner(
            'offline',
            tr(lang, 'অফলাইনে সংরক্ষিত ✓', 'SAVED OFFLINE ✓'),
            `ID: ${primaryId} · ${outcome.detail || ''}`
          );
          await reloadSessionData();
          onChanged();
        } else {
          if (soundEnabled) playOcrTone(260);
          setLiveHint(outcome.message);
          triggerScanBanner(
            'error',
            outcome.code === 'CLASS_SECTION_MISMATCH'
              ? tr(lang, 'শ্রেণি/সেকশন মেলেনি — হাজিরা হয়নি', 'NOT RECORDED — CLASS MISMATCH')
              : tr(lang, 'হাজিরা রেকর্ড হয়নি', 'NOT RECORDED'),
            outcome.detail || outcome.message
          );
        }
      } finally {
        busyRecognizeRef.current = false;
        setRecognizingNow(false);
      }
    },
    [
      pendingConfirmState,
      canOperateScanner,
      settings.ocrConfidenceThreshold,
      settings.ocrEnginePreference,
      settings.ocrCooldownMs,
      settings.ocrRequireConfirmation,
      autoMatchClass,
      serverOnline,
      geminiConfigured,
      soundEnabled,
      lang,
      scanDate,
      selectedYear,
      selectedClass,
      selectedSection,
      sessionType,
      effectivePeriodIndex,
      effectiveActor,
      triggerScanBanner,
      reloadSessionData,
      onChanged,
    ]
  );

  // Start Camera & Continuous Monitoring Loop
  const startScanner = useCallback(async () => {
    if (!canOperateScanner) {
      setAuthError(
        tr(lang, 'স্ক্যানার চালু করতে অনুমোদিত শিক্ষক বা অ্যাডমিন হিসেবে সাইন ইন করুন।', 'Sign in as an authorized teacher or admin to start scanner.')
      );
      return;
    }

    stopScanner();
    setCameraErrorMsg(null);
    setCameraState('starting');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('unavailable');
      setCameraErrorMsg(
        tr(
          lang,
          'এই ব্রাউজারে ক্যামেরা API পাওয়া যায়নি (HTTPS বা localhost প্রয়োজন)।',
          'Camera API unavailable in this browser (requires HTTPS or localhost).'
        )
      );
      return;
    }

    try {
      const videoConstraint: MediaTrackConstraints =
        selectedDeviceId === 'environment' || selectedDeviceId === 'user'
          ? {
              facingMode: { ideal: selectedDeviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            }
          : {
              deviceId: { exact: selectedDeviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            };

      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraint,
        audio: false,
      });

      streamRef.current = stream;

      // Monitor hardware camera disconnection
      stream.getVideoTracks().forEach(track => {
        track.addEventListener('ended', () => {
          setCameraState('disconnected');
          setCameraErrorMsg(
            tr(lang, 'ক্যামেরা সংযোগ বিচ্ছিন্ন হয়েছে।', 'Camera disconnected unexpectedly.')
          );
          stopScanner();
        });
      });

      if (navigator.mediaDevices.enumerateDevices) {
        const devs = await navigator.mediaDevices.enumerateDevices();
        setCameraDevices(devs.filter(d => d.kind === 'videoinput'));
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      scanningActiveRef.current = true;
      setCameraState('active');
      setLiveHint('Write Your Student ID on a White Paper and Hold It Inside the Scanning Area.');

      const scheduleLoop = () => {
        if (!scanningActiveRef.current) return;
        scanTimerRef.current = window.setTimeout(async () => {
          if (
            scanningActiveRef.current &&
            videoRef.current &&
            videoRef.current.readyState >= 2
          ) {
            await runOcrPipelineOnSource(videoRef.current);
          }
          scheduleLoop();
        }, 1050);
      };
      scheduleLoop();
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraState('denied');
        setCameraErrorMsg(
          tr(
            lang,
            'ক্যামেরার অনুমতি (Permission) প্রত্যাখ্যান করা হয়েছে। ব্রাউজার সেটিংস থেকে ক্যামেরা অনুমতি দিন অথবা ম্যানুয়াল সার্চ / ছবি আপলোড ব্যবহার করুন।',
            'Camera permission denied. Allow camera access in browser settings or use photo upload / manual lookup.'
          )
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraState('unavailable');
        setCameraErrorMsg(
          tr(
            lang,
            'কোনো সক্রিয় ক্যামেরা পাওয়া যায়নি।',
            'No camera device found on this computer or phone.'
          )
        );
      } else {
        setCameraState('error');
        setCameraErrorMsg(err instanceof Error ? err.message : 'Unable to initialize camera');
      }
    }
  }, [canOperateScanner, selectedDeviceId, stopScanner, lang, runOcrPipelineOnSource]);

  // Upload Paper Image Fallback / Testing Tool
  const handleUploadPaperImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!canOperateScanner) {
      onNotice(tr(lang, 'প্রথমে অনুমোদিত অ্যাকাউন্ট দিয়ে সাইন ইন করুন।', 'Sign in first.'));
      return;
    }

    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Image load error'));
      });
      await runOcrPipelineOnSource(img, { isUploadedImage: true, manualTrigger: true });
    } catch {
      onNotice(tr(lang, 'ছবিটি পড়া যায়নি।', 'Unable to read uploaded paper image.'));
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  // Confirm pending human-in-the-loop verification
  const handleConfirmPendingOcr = async () => {
    if (!pendingConfirmState) return;
    const { recognizedId, confidence, ocrEngine } = pendingConfirmState;
    const outcome = await verifyAndRecordOcrAttendance({
      recognizedId,
      confidence,
      ocrEngine,
      date: scanDate,
      academicYear: selectedYear,
      className: selectedClass,
      sectionName: selectedSection,
      sessionType,
      periodIndex: effectivePeriodIndex,
      previewOnly: false,
      actor: effectiveActor,
    });
    lockedPaperIdRef.current = recognizedId;
    setPendingConfirmState(null);
    setVerificationResult(outcome);

    if (outcome.ok && (outcome.code === 'RECORDED' || outcome.code === 'APPROVED_LEAVE')) {
      if (soundEnabled) playOcrTone(880);
      setLiveHint('ATTENDANCE SUCCESSFULLY RECORDED!');
      const statusLabel = outcome.record?.status || outcome.computedStatus || 'Present';
      triggerScanBanner(
        outcome.code === 'APPROVED_LEAVE' ? 'leave' : statusLabel === 'Late' ? 'late' : 'present',
        statusLabel === 'Late'
          ? tr(lang, 'LATE ✓ হাজিরা গৃহীত হয়েছে', 'LATE ✓ ATTENDANCE RECORDED')
          : outcome.code === 'APPROVED_LEAVE'
          ? tr(lang, 'APPROVED LEAVE ✓', 'APPROVED LEAVE ✓')
          : tr(lang, 'PRESENT ✓ হাজিরা সফলভাবে গৃহীত হয়েছে', 'PRESENT ✓ ATTENDANCE RECORDED'),
        `${outcome.student?.nameEn || recognizedId} (ID: ${recognizedId})`
      );
      await reloadSessionData();
      onChanged();
    } else if (outcome.code === 'ALREADY_PRESENT') {
      if (soundEnabled) playOcrTone(520);
      triggerScanBanner(
        'already',
        tr(lang, 'ALREADY PRESENT', 'ALREADY PRESENT'),
        `${outcome.student?.nameEn || recognizedId} (ID: ${recognizedId})`
      );
    } else {
      if (soundEnabled) playOcrTone(260);
      triggerScanBanner('error', tr(lang, 'হাজিরা রেকর্ড হয়নি', 'NOT RECORDED'), outcome.detail || outcome.message);
    }
  };

  // Switch scanner class/section to match scanned student & immediately record attendance
  const handleSwitchClassAndRecord = async (stu: NonNullable<OcrVerificationOutcome['student']>) => {
    const nextClass = stu.className;
    const nextSection = stu.sectionName;
    const nextYear = stu.academicYear || selectedYear;
    setSelectedClass(nextClass);
    setSelectedSection(nextSection);
    if (stu.academicYear) setSelectedYear(stu.academicYear);

    const out = await verifyAndRecordOcrAttendance({
      recognizedId: stu.studentId,
      confidence: verificationResult?.confidence ?? 98,
      ocrEngine: 'tesseract_local',
      date: scanDate,
      academicYear: nextYear,
      className: nextClass,
      sectionName: nextSection,
      sessionType,
      periodIndex: effectivePeriodIndex,
      previewOnly: false,
      actor: effectiveActor,
    });
    setVerificationResult(out);
    if (out.ok) {
      if (soundEnabled) playOcrTone(880);
      const statusLabel = out.record?.status || out.computedStatus || 'Present';
      triggerScanBanner(
        statusLabel === 'Late' ? 'late' : 'present',
        statusLabel === 'Late' ? 'LATE ✓ ATTENDANCE RECORDED' : 'PRESENT ✓ ATTENDANCE RECORDED',
        `${stu.nameEn} (ID: ${stu.studentId}) · ${nextClass} (${nextSection})`
      );
      await reloadSessionData();
      onChanged();
    } else {
      if (soundEnabled) playOcrTone(260);
      triggerScanBanner('error', tr(lang, 'হাজিরা রেকর্ড হয়নি', 'NOT RECORDED'), out.detail || out.message);
    }
  };

  const handleToggleInstantAutoRecord = async () => {
    const nextSettings: QrAttendanceSettings = {
      ...settings,
      ocrRequireConfirmation: !settings.ocrRequireConfirmation,
    };
    setSettings(nextSettings);
    setSettingsDraft(nextSettings);
    await erpDb.qrAttendanceSettings.put(nextSettings);
    if (canEditSettings) {
      const res = await saveQrAttendanceSettings(nextSettings, effectiveActor);
      if (res.ok) {
        setSettings(res.settings);
        setSettingsDraft(res.settings);
      }
    }
    onNotice(
      !nextSettings.ocrRequireConfirmation
        ? tr(lang, 'স্ক্যান করার সাথে সাথে অটো হাজিরা (Instant Present) চালু হয়েছে।', 'Instant Auto-Record on scan enabled.')
        : tr(lang, 'শিক্ষকের কনফার্মেশন মোড চালু হয়েছে।', 'Teacher confirmation mode enabled.')
    );
  };

  // Scoped Server-Side Manual Search Handler
  const handleManualSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setManualSearchError(null);
    const q = manualQuery.trim();
    if (q.length < 2) {
      setManualResults([]);
      setManualSearchError(
        tr(lang, 'খুঁজতে অন্তত ২টি অক্ষর বা সংখ্যা লিখুন।', 'Type at least 2 characters to search.')
      );
      return;
    }
    setManualSearching(true);
    try {
      const res = await searchStudentsOnServer({
        query: q,
        className: selectedClass,
        sectionName: selectedSection,
        academicYear: selectedYear,
      });
      if (!res.ok) {
        setManualSearchError(res.error || 'Search unavailable');
        setManualResults([]);
      } else {
        setManualResults(res.results);
      }
    } finally {
      setManualSearching(false);
    }
  };

  const handleManualRecordStudent = async (stu: ServerStudentSearchItem) => {
    const out = await recordManualOcrBackup({
      studentId: stu.studentId,
      date: scanDate,
      academicYear: selectedYear,
      className: selectedClass,
      sectionName: selectedSection,
      sessionType,
      periodIndex: effectivePeriodIndex,
      reason: manualReason.trim() || 'Manual handwriting backup entry',
      actor: effectiveActor,
    });

    setVerificationResult(out);
    if (out.ok) {
      if (soundEnabled) playOcrTone(880);
      const statusLabel = out.record?.status || out.computedStatus || 'Present';
      triggerScanBanner(
        statusLabel === 'Late' ? 'late' : 'present',
        statusLabel === 'Late' ? 'LATE ✓ ATTENDANCE RECORDED' : 'PRESENT ✓ ATTENDANCE RECORDED',
        `${stu.nameEn} (ID: ${stu.studentId}) · ${out.record?.scanTime || ''}`
      );
      await reloadSessionData();
      onChanged();
    } else if (out.code === 'ALREADY_PRESENT') {
      if (soundEnabled) playOcrTone(520);
      triggerScanBanner('already', 'ALREADY PRESENT', `${stu.nameEn} (ID: ${stu.studentId})`);
    } else if (out.offlineQueued) {
      if (soundEnabled) playOcrTone(620);
      triggerScanBanner('offline', 'SAVED OFFLINE ✓', `ID: ${stu.studentId}`);
      await reloadSessionData();
    } else {
      if (soundEnabled) playOcrTone(260);
      triggerScanBanner('error', 'NOT RECORDED', out.detail || out.message);
    }
  };

  // Close Session & Mark Remaining Absent
  const handleCloseSession = async () => {
    setClosingSession(true);
    try {
      const res = await closeQrSessionAndMarkAbsent({
        date: scanDate,
        academicYear: selectedYear,
        className: selectedClass,
        sectionName: selectedSection,
        sessionType,
        periodIndex: effectivePeriodIndex,
        students,
        leaves: [],
        actor: effectiveActor,
      });
      if (!res.ok) {
        onNotice(res.error || 'Could not close session.');
        return;
      }
      await reloadSessionData();
      onChanged();
      onNotice(
        tr(
          lang,
          `সেশন সমাপ্ত হয়েছে: ${res.markedAbsent} জন অনুপস্থিত ও ${res.markedLeave} জন অনুমোদিত ছুটিতে চিহ্নিত।`,
          `Session closed: ${res.markedAbsent} marked Absent, ${res.markedLeave} on Approved Leave.`
        )
      );
    } finally {
      setClosingSession(false);
    }
  };

  // Save Correction
  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLog) return;
    setSavingEdit(true);
    try {
      const matchedStudent: StudentRecord = students.find(s => s.id === editingLog.studentDbId) || {
        id: editingLog.studentDbId,
        studentId: editingLog.studentId,
        admissionNo: editingLog.studentId,
        rollNumber: editingLog.rollNumber,
        nameEn: editingLog.studentNameEn,
        nameBn: editingLog.studentNameBn,
        className: editingLog.className,
        sectionName: editingLog.sectionName,
        academicYear: editingLog.academicYear,
        gender: 'Other',
        dob: '',
        religion: 'Islam',
        fatherName: '',
        motherName: '',
        guardianName: '',
        guardianPhone: '',
        guardianRelation: '',
        presentAddress: '',
        permanentAddress: '',
        admissionDate: editingLog.date,
        status: 'Active',
        photoDataUrl: editingLog.photoDataUrl,
        createdAt: editingLog.scannedAtIso,
        updatedAt: editingLog.scannedAtIso,
      };
      const res = await correctQrAttendanceRecord({
        existingRecord: editingLog,
        student: matchedStudent,
        date: editingLog.date,
        academicYear: editingLog.academicYear,
        className: editingLog.className,
        sectionName: editingLog.sectionName,
        sessionType: editingLog.sessionType,
        periodIndex: editingLog.periodIndex,
        nextStatus: editStatus,
        reason: editReason,
        actor: effectiveActor,
      });
      if (!res.ok) {
        onNotice(res.error || 'Correction failed.');
        return;
      }
      setEditingLog(null);
      setEditReason('');
      await reloadSessionData();
      onChanged();
      onNotice(tr(lang, 'উপস্থিতি সংশোধন ও অডিট সংরক্ষিত হয়েছে।', 'Attendance correction saved & audited.'));
    } finally {
      setSavingEdit(false);
    }
  };

  // Operator Auth handlers
  const handleOperatorLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = serverHasOperators
        ? await loginServerOperator({ username: authUsername, password: authPassword })
        : await bootstrapServerOperator({
            username: authUsername,
            fullName: authFullName,
            password: authPassword,
          });
      if (!res.ok || !res.operator) {
        setAuthError(res.error || 'Authentication failed.');
        return;
      }
      setOperatorSession({
        token: getStoredOperatorSession()?.token || '',
        operator: res.operator,
      });
      setAuthPassword('');
      await refreshConnectionAndAuth();
      await reloadSessionData();
      onNotice(
        tr(lang, `${res.operator.fullName} হিসেবে সাইন ইন সম্পন্ন।`, `Signed in as ${res.operator.fullName}.`)
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleOperatorLogout = () => {
    stopScanner();
    clearStoredOperatorSession();
    setOperatorSession(null);
    void refreshConnectionAndAuth();
  };

  // Save Settings
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await saveQrAttendanceSettings(settingsDraft, effectiveActor);
      if (!res.ok) {
        onNotice(res.error || 'Permission denied.');
        return;
      }
      setSettings(res.settings);
      setSettingsDraft(res.settings);
      await reloadSessionData();
      onNotice(tr(lang, 'OCR উপস্থিতি সেটিংস সংরক্ষিত হয়েছে।', 'Smart OCR attendance settings saved.'));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleSound = async () => {
    const nextEnabled = !soundEnabled;
    setSoundEnabled(nextEnabled);
    const nextSettings: QrAttendanceSettings = {
      ...settings,
      scanAudioChimeEnabled: nextEnabled,
      updatedAt: new Date().toISOString(),
    };
    setSettings(nextSettings);
    setSettingsDraft(prev => ({ ...prev, scanAudioChimeEnabled: nextEnabled }));
    try {
      if (canEditSettings) {
        const res = await saveQrAttendanceSettings(nextSettings, effectiveActor);
        if (res.ok) {
          setSettings(res.settings);
          setSettingsDraft(res.settings);
        }
      } else {
        await erpDb.qrAttendanceSettings.put(nextSettings);
      }
    } catch {
      // Keep local toggle responsive
    }
  };

  // Sync offline queue manually
  const handleFlushQueue = async () => {
    setSyncingQueue(true);
    try {
      const res = await flushOfflineOcrQueue();
      await reloadSessionData();
      onChanged();
      onNotice(
        tr(
          lang,
          `সিঙ্ক সম্পন্ন: ${res.synced}টি নতুন, ${res.duplicates}টি ডুপ্লিকেট, ${res.rejected}টি বাতিল।`,
          `Queue synced: ${res.synced} saved, ${res.duplicates} duplicates, ${res.rejected} rejected.`
        )
      );
    } finally {
      setSyncingQueue(false);
    }
  };

  const filteredSessionLogs = useMemo(() => {
    return sessionLogs.filter(l => {
      if (statusFilter !== 'All' && l.status !== statusFilter) return false;
      if (tableSearch.trim()) {
        const q = tableSearch.trim().toLowerCase();
        const hit =
          l.studentId.toLowerCase().includes(q) ||
          l.studentNameEn.toLowerCase().includes(q) ||
          l.studentNameBn.toLowerCase().includes(q) ||
          l.rollNumber.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [sessionLogs, statusFilter, tableSearch]);

  const ocrContextKey = `${scanDate}__${selectedClass}__${selectedSection}__${sessionType}`;
  const prevOcrContextRef = useRef<string | null>(null);
  const prevOcrStatusByLogRef = useRef<Record<string, AttendanceStatus>>({});
  const ocrMarkSeqRef = useRef<Record<string, number>>({});
  const [ocrBadgeSeqByLog, setOcrBadgeSeqByLog] = useState<Record<string, number>>({});
  const [ocrActiveRowEntryByLog, setOcrActiveRowEntryByLog] = useState<Record<string, number>>({});

  useLayoutEffect(() => {
    const nextMap: Record<string, AttendanceStatus> = {};
    sessionLogs.forEach(l => {
      nextMap[l.id] = l.status;
    });

    if (prevOcrContextRef.current !== ocrContextKey) {
      prevOcrContextRef.current = ocrContextKey;
      prevOcrStatusByLogRef.current = nextMap;
      setOcrBadgeSeqByLog({});
      setOcrActiveRowEntryByLog({});
      return;
    }

    const prevMap = prevOcrStatusByLogRef.current;
    const newlyMarked: string[] = [];
    for (const [logId, st] of Object.entries(nextMap)) {
      const prevSt = prevMap[logId];
      if (prevSt !== st && (st === 'Present' || st === 'Absent')) {
        newlyMarked.push(logId);
      }
    }

    prevOcrStatusByLogRef.current = nextMap;
    if (newlyMarked.length === 0) return;

    const updates: Record<string, number> = {};
    newlyMarked.forEach(id => {
      const seq = (ocrMarkSeqRef.current[id] || 0) + 1;
      ocrMarkSeqRef.current[id] = seq;
      updates[id] = seq;
    });

    setOcrBadgeSeqByLog(prev => ({ ...prev, ...updates }));
    setOcrActiveRowEntryByLog(prev => ({ ...prev, ...updates }));

    const timer = window.setTimeout(() => {
      setOcrActiveRowEntryByLog(prev => {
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
  }, [ocrContextKey, sessionLogs]);

  // Report Dataset (shared attendance history)
  const reportDataset = useMemo<{
    title: string;
    headers: string[];
    rows: (string | number)[][];
  }>(() => {
    const matchFilter = (c: string, sec: string) =>
      (reportClass === 'All' || c === reportClass) &&
      (reportSection === 'All' || sec === reportSection);

    if (reportType === 'daily_session') {
      const logs = allLogs.filter(
        l => l.date === reportDate && matchFilter(l.className, l.sectionName)
      );
      return {
        title: `Daily Attendance Report (${reportDate})`,
        headers: ['Student ID', 'Name', 'Class', 'Section', 'Session', 'Time (BD)', 'Status', 'Method'],
        rows: logs.map(l => [
          l.studentId,
          l.studentNameEn,
          l.className,
          l.sectionName,
          l.periodIndex ? `${l.sessionType} (P${l.periodIndex})` : l.sessionType,
          l.scanTime,
          l.status,
          l.captureMethod ? l.captureMethod.toUpperCase() : 'QR',
        ]),
      };
    }

    if (reportType === 'monthly_summary') {
      const monthLogs = allLogs.filter(
        l => l.date.startsWith(reportMonth) && matchFilter(l.className, l.sectionName)
      );
      const byStu = new Map<
        string,
        { id: string; name: string; cls: string; sec: string; p: number; l: number; a: number; lv: number }
      >();
      monthLogs.forEach(log => {
        const cur = byStu.get(log.studentDbId) || {
          id: log.studentId,
          name: log.studentNameEn,
          cls: log.className,
          sec: log.sectionName,
          p: 0,
          l: 0,
          a: 0,
          lv: 0,
        };
        if (log.status === 'Present') cur.p++;
        else if (log.status === 'Late') cur.l++;
        else if (log.status === 'Absent') cur.a++;
        else if (log.status === 'Leave') cur.lv++;
        byStu.set(log.studentDbId, cur);
      });
      return {
        title: `Monthly Attendance Summary (${reportMonth})`,
        headers: ['Student ID', 'Name', 'Class', 'Section', 'Present', 'Late', 'Absent', 'Leave', 'Attendance %'],
        rows: Array.from(byStu.values()).map(r => {
          const tot = r.p + r.l + r.a + r.lv;
          const pct = tot > 0 ? Math.round(((r.p + r.l) / tot) * 100) : 0;
          return [r.id, r.name, r.cls, r.sec, r.p, r.l, r.a, r.lv, `${pct}%`];
        }),
      };
    }

    if (reportType === 'class_section') {
      const logs = allLogs.filter(l => l.date === reportDate && matchFilter(l.className, l.sectionName));
      const bySec = new Map<string, { cls: string; sec: string; p: number; l: number; a: number; lv: number }>();
      logs.forEach(log => {
        const k = `${log.className}__${log.sectionName}`;
        const cur = bySec.get(k) || { cls: log.className, sec: log.sectionName, p: 0, l: 0, a: 0, lv: 0 };
        if (log.status === 'Present') cur.p++;
        else if (log.status === 'Late') cur.l++;
        else if (log.status === 'Absent') cur.a++;
        else if (log.status === 'Leave') cur.lv++;
        bySec.set(k, cur);
      });
      return {
        title: `Class & Section Breakdown (${reportDate})`,
        headers: ['Class', 'Section', 'Present', 'Late', 'Absent', 'Leave', 'Total Recorded', 'Present %'],
        rows: Array.from(bySec.values()).map(r => {
          const tot = r.p + r.l + r.a + r.lv;
          const pct = tot > 0 ? Math.round(((r.p + r.l) / tot) * 100) : 0;
          return [r.cls, r.sec, r.p, r.l, r.a, r.lv, tot, `${pct}%`];
        }),
      };
    }

    if (reportType === 'student_history') {
      const q = reportStudentQuery.trim().toLowerCase();
      const logs = allLogs.filter(l => {
        if (!matchFilter(l.className, l.sectionName)) return false;
        if (!q) return true;
        return (
          l.studentId.toLowerCase().includes(q) ||
          l.studentNameEn.toLowerCase().includes(q) ||
          l.studentNameBn.toLowerCase().includes(q)
        );
      });
      return {
        title: 'Individual Student Attendance History',
        headers: ['Date', 'Student ID', 'Name', 'Class-Sec', 'Session', 'Time', 'Status', 'Method'],
        rows: logs.slice(0, 300).map(l => [
          l.date,
          l.studentId,
          l.studentNameEn,
          `${l.className}-${l.sectionName}`,
          l.periodIndex ? `${l.sessionType} P${l.periodIndex}` : l.sessionType,
          l.scanTime,
          l.status,
          l.captureMethod ? l.captureMethod.toUpperCase() : 'QR',
        ]),
      };
    }

    if (reportType === 'absent_list') {
      const logs = allLogs.filter(
        l => l.date === reportDate && l.status === 'Absent' && matchFilter(l.className, l.sectionName)
      );
      return {
        title: `Absent Students Report (${reportDate})`,
        headers: ['Student ID', 'Roll', 'Name', 'Class', 'Section', 'Session', 'Marked By'],
        rows: logs.map(l => [
          l.studentId,
          l.rollNumber,
          l.studentNameEn,
          l.className,
          l.sectionName,
          l.sessionType,
          l.operatorUsername,
        ]),
      };
    }

    if (reportType === 'late_list') {
      const logs = allLogs.filter(
        l => l.date === reportDate && l.status === 'Late' && matchFilter(l.className, l.sectionName)
      );
      return {
        title: `Late Arrivals Report (${reportDate})`,
        headers: ['Student ID', 'Roll', 'Name', 'Class', 'Section', 'Scan Time (BD)', 'Method'],
        rows: logs.map(l => [
          l.studentId,
          l.rollNumber,
          l.studentNameEn,
          l.className,
          l.sectionName,
          l.scanTime,
          l.captureMethod ? l.captureMethod.toUpperCase() : 'OCR',
        ]),
      };
    }

    return {
      title: 'Attendance & OCR Security Audit Trail',
      headers: ['Timestamp', 'Actor', 'Role', 'Module', 'Action', 'Summary'],
      rows: auditEntries.map(a => [
        a.timestamp.slice(0, 19).replace('T', ' '),
        a.actorUsername,
        a.actorRole,
        a.module,
        a.action,
        a.summary,
      ]),
    };
  }, [
    reportType,
    reportDate,
    reportMonth,
    reportClass,
    reportSection,
    reportStudentQuery,
    allLogs,
    auditEntries,
  ]);

  // Unused daily register warning suppressor while linking legacy module
  void studentAttendance;

  const pendingQueueCount = offlineQueue.filter(q => q.status === 'pending').length;

  return (
    <div className="space-y-5">
      {/* Top Workspace Header */}
      <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-slate-400">
            <span>{profile?.nameEn || 'IDSC School ERP'}</span>
            <span aria-hidden="true">·</span>
            <span>{tr(lang, 'শিক্ষার্থী উপস্থিতি', 'Student Attendance')}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {dhakaClock.dateIso} · {dhakaClock.displayTime} (Asia/Dhaka)
            </span>
          </div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <ScanText className="w-5 h-5 text-[#145343] dark:text-emerald-400 shrink-0" />
            <span>
              {tr(lang, 'স্মার্ট ID ক্যামেরা স্ক্যানার (হাতে লেখা / প্রিন্টেড আইডি)', 'Smart ID Camera Scanner (Handwritten & Printed IDs)')}
            </span>
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-xs text-stone-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1 font-medium">
              {serverOnline ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <CloudOff className="w-3.5 h-3.5 text-amber-600" />
              )}
              <span>
                {serverOnline
                  ? geminiConfigured
                    ? tr(lang, 'অনলাইন · হাইব্রিড AI + লোকাল OCR সক্রিয়', 'Online · Hybrid AI + Local OCR Ready')
                    : tr(lang, 'অনলাইন · লোকাল OCR ইঞ্জিন সক্রিয়', 'Online · Local Tesseract OCR Active')
                  : tr(lang, 'অফলাইন মোড · লোকাল OCR + কিউ সক্রিয়', 'Offline Mode · Local OCR + Sync Queue')}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {tr(lang, 'দায়িত্বপ্রাপ্ত:', 'Operator:')}{' '}
              <strong className="text-stone-900 dark:text-white">{effectiveActor.username}</strong>{' '}
              ({effectiveActor.role})
            </span>
            {pendingQueueCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={handleFlushQueue}
                  disabled={!serverOnline || syncingQueue}
                  className="text-amber-700 dark:text-amber-400 font-semibold underline disabled:opacity-50 tabular-nums"
                >
                  {syncingQueue
                    ? tr(lang, 'সিঙ্ক হচ্ছে...', 'Syncing...')
                    : tr(lang, `${pendingQueueCount}টি অফলাইন স্ক্যান সিঙ্ক করুন`, `Sync ${pendingQueueCount} offline scan(s)`)}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-xs">
            {(
              [
                ['scanner', tr(lang, 'লাইভ ID স্ক্যানার', 'Live ID Scanner'), Camera],
                ['settings', tr(lang, 'সেটিংস ও থ্রেশহোল্ড', 'Settings'), Settings],
                ['reports', tr(lang, 'রিপোর্ট ও অডিট', 'Reports'), FileSpreadsheet],
              ] as const
            ).map(([k, lbl, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSubTab(k)}
                className={`px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  subTab === k
                    ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300'
                    : 'text-stone-600 dark:text-slate-300 hover:text-stone-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{lbl}</span>
              </button>
            ))}
          </div>

          {operatorSession && (
            <button
              type="button"
              onClick={handleOperatorLogout}
              className="px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{tr(lang, 'স্টেশন লগআউট', 'Sign Out')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Authorized Operator Gate */}
      {!canOperateScanner && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-6 max-w-2xl mx-auto space-y-4">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-base font-bold text-stone-900 dark:text-white">
                {tr(
                  lang,
                  'অনুমোদিত শিক্ষক বা অ্যাডমিন সাইন ইন প্রয়োজন',
                  'Authorized Teacher or Administrator Sign-In Required'
                )}
              </h3>
              <p className="text-xs text-stone-600 dark:text-slate-400">
                {tr(
                  lang,
                  'স্মার্ট ID ক্যামেরা স্ক্যানার সর্বজনীন নয়। শিক্ষার্থী ডাটাবেস সুরক্ষিত রাখতে প্রথমে অ্যাডমিন বা শিক্ষক অ্যাকাউন্ট দিয়ে যাচাই করুন।',
                  'This scanner is restricted to authorized staff. All Student ID checks run on the server without exposing the full student database.'
                )}
              </p>
            </div>
          </div>

          {authError && (
            <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200">
              {authError}
            </div>
          )}

          <form onSubmit={handleOperatorLogin} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold mb-1 text-stone-700 dark:text-slate-300">
                {tr(lang, 'ইউজারনেম', 'Username')}
              </label>
              <input
                type="text"
                required
                value={authUsername}
                onChange={e => setAuthUsername(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>

            {!serverHasOperators && (
              <div>
                <label className="block font-semibold mb-1 text-stone-700 dark:text-slate-300">
                  {tr(lang, 'পূর্ণ নাম', 'Full Name')}
                </label>
                <input
                  type="text"
                  required
                  value={authFullName}
                  onChange={e => setAuthFullName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            )}

            <div className={serverHasOperators ? '' : 'sm:col-span-2'}>
              <label className="block font-semibold mb-1 text-stone-700 dark:text-slate-300">
                {tr(lang, 'পাসওয়ার্ড', 'Password')}
              </label>
              <input
                type="password"
                required
                value={authPassword}
                onChange={e => setAuthPassword(e.target.value)}
                placeholder={serverHasOperators ? 'Enter staff password' : 'Set initial admin password (min 4 chars)'}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>

            <div className="sm:col-span-2 flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={authBusy}
                className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" />
                <span>
                  {authBusy
                    ? tr(lang, 'যাচাই হচ্ছে...', 'Signing in...')
                    : serverHasOperators
                    ? tr(lang, 'স্টেশন লগইন', 'Sign In to Scanner')
                    : tr(lang, 'প্রথম অ্যাডমিন তৈরি ও সাইন ইন', 'Initialize Admin & Sign In')}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenCloudLogin}
                className="px-4 py-2 rounded-lg border border-stone-300 dark:border-slate-700 font-semibold text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800"
              >
                {tr(lang, 'Google Cloud Admin লগইন', 'Use Google Admin Login')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MAIN SCANNER WORKSPACE */}
      {canOperateScanner && subTab === 'scanner' && (
        <>
          {/* Context Selection Strip */}
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                {tr(lang, 'তারিখ', 'Date')}
              </label>
              <input
                type="date"
                value={scanDate}
                onChange={e => setScanDate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                {tr(lang, 'শিক্ষাবর্ষ', 'Academic Year')}
              </label>
              <select
                value={selectedYear}
                onChange={e => setSelectedYear(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {academicYearsList.map(y => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                {tr(lang, 'শ্রেণি', 'Class')}
              </label>
              <select
                value={selectedClass}
                onChange={e => {
                  const cls = classes.find(c => c.name === e.target.value);
                  setSelectedClass(e.target.value);
                  setSelectedSection(cls?.sections[0]?.name || 'A');
                }}
                className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {classes.map(c => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                {tr(lang, 'সেকশন', 'Section')}
              </label>
              <select
                value={selectedSection}
                onChange={e => setSelectedSection(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {(activeClassObj?.sections || [{ id: 'a', name: 'A' }]).map(sec => (
                  <option key={sec.id} value={sec.name}>
                    {sec.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                {tr(lang, 'সেশন', 'Session')}
              </label>
              <select
                value={sessionType}
                onChange={e => setSessionType(e.target.value as QrAttendanceSessionType)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {SESSION_TYPES.map(st => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                {sessionType === 'Period-wise Class'
                  ? tr(lang, 'পিরিয়ড', 'Period')
                  : tr(lang, 'ক্যামেরা নির্বাচন', 'Camera Source')}
              </label>
              {sessionType === 'Period-wise Class' ? (
                <select
                  value={selectedPeriod}
                  onChange={e => setSelectedPeriod(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {teachingPeriods.map(p => (
                    <option key={p.periodIndex} value={p.periodIndex}>
                      P{p.periodIndex} ({p.startTime})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={selectedDeviceId}
                  onChange={e => setSelectedDeviceId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="environment">Rear / Main Camera</option>
                  <option value="user">Front Camera</option>
                  {cameraDevices.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${i + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Quick Scanner Behavior Bar: Instant Auto-Record + Auto-Match Class */}
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/90 dark:bg-[#141a20] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleInstantAutoRecord}
                className={`px-3 py-1.5 rounded-lg font-semibold border flex items-center gap-1.5 transition-colors ${
                  !settings.ocrRequireConfirmation
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                <span>
                  {!settings.ocrRequireConfirmation
                    ? tr(lang, 'স্ক্যানে সরাসরি উপস্থিতি: চালু', 'Instant Auto-Record: ON')
                    : tr(lang, 'কনফার্মেশন মোড: চালু', 'Confirmation Mode: ON')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setAutoMatchClass(v => !v)}
                className={`px-3 py-1.5 rounded-lg font-semibold border flex items-center gap-1.5 transition-colors ${
                  autoMatchClass
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                    : 'bg-white dark:bg-slate-900 border-stone-300 dark:border-slate-700 text-stone-700 dark:text-slate-300'
                }`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>
                  {autoMatchClass
                    ? tr(lang, 'অটো শ্রেণি ম্যাচ: চালু', 'Auto-Match Class: ON')
                    : tr(lang, 'অটো শ্রেণি ম্যাচ: বন্ধ', 'Auto-Match Class: OFF')}
                </span>
              </button>
            </div>

            <div className="text-[11px] text-stone-600 dark:text-slate-400 font-medium">
              {tr(lang, 'নির্বাচিত শ্রেণিতে সক্রিয় শিক্ষার্থী:', 'Active students in class:')}{' '}
              <strong className="font-mono tabular-nums text-stone-900 dark:text-white">
                {formatNum(fallbackClassCount, lang)}
              </strong>
            </div>
          </div>

          {/* 6 KPI Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              {
                label: tr(lang, 'মোট শিক্ষার্থী', 'Total Students'),
                value: formatNum(sessionStats.totalStudents, lang),
                cls: 'text-stone-900 dark:text-white',
              },
              {
                label: tr(lang, 'উপস্থিত (Present)', 'Present'),
                value: formatNum(sessionStats.presentCount, lang),
                cls: 'text-emerald-700 dark:text-emerald-400',
              },
              {
                label: tr(lang, 'বিলম্ব (Late)', 'Late'),
                value: formatNum(sessionStats.lateCount, lang),
                cls: 'text-amber-700 dark:text-amber-400',
              },
              {
                label: tr(lang, 'অনুপস্থিত (Absent)', 'Absent'),
                value: formatNum(sessionStats.absentCount, lang),
                cls: 'text-rose-700 dark:text-rose-400',
              },
              {
                label: tr(lang, 'বাকি / ছুটি (Pending)', 'Pending'),
                value: formatNum(sessionStats.pendingCount + sessionStats.leaveCount, lang),
                cls: 'text-sky-700 dark:text-sky-400',
              },
              {
                label: tr(lang, 'উপস্থিতির হার', 'Attendance %'),
                value: `${formatNum(sessionStats.attendancePct, lang)}%`,
                cls: 'text-[#145343] dark:text-emerald-300',
              },
            ].map(kpi => (
              <div
                key={kpi.label}
                className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] px-4 py-3"
              >
                <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
                  {kpi.label}
                </div>
                <div className={`text-2xl font-bold font-mono tabular-nums mt-0.5 ${kpi.cls}`}>
                  {kpi.value}
                </div>
              </div>
            ))}
          </div>

          {cloudQuotaNotice && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 px-4 py-2.5 flex items-start justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span>{cloudQuotaNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setCloudQuotaNotice(null)}
                className="p-0.5 rounded hover:bg-amber-200/50 dark:hover:bg-amber-900/50 shrink-0"
                title={tr(lang, 'বন্ধ করুন', 'Dismiss')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 2-Column Main Scanner + Verification/Manual Panel */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Large Live Camera Viewport with Rectangular Scanning Guide */}
            <div className="lg:col-span-7 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-stone-800 dark:text-slate-200">
                  <span>
                    {tr(lang, 'ক্যামেরা স্ট্যাটাস:', 'Camera Permission:')}{' '}
                    <span
                      className={
                        cameraState === 'active'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : cameraState === 'denied' || cameraState === 'disconnected' || cameraState === 'error'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-stone-600 dark:text-slate-400'
                      }
                    >
                      {cameraState === 'active'
                        ? 'Active'
                        : cameraState === 'starting'
                        ? 'Starting...'
                        : cameraState === 'denied'
                        ? 'Permission Denied'
                        : cameraState === 'disconnected'
                        ? 'Disconnected'
                        : cameraState === 'unavailable'
                        ? 'No Camera'
                        : cameraState === 'error'
                        ? 'Error'
                        : 'Stopped'}
                    </span>
                  </span>
                  {recognizingNow && (
                    <span className="text-sky-700 dark:text-sky-400 font-medium">
                      · {tr(lang, 'আইডি পড়া হচ্ছে...', 'Reading ID...')}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleSound()}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 flex items-center gap-1"
                    title={soundEnabled ? 'Mute sound' : 'Unmute sound'}
                  >
                    {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowPreprocessedPreview(v => !v)}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 flex items-center gap-1"
                    title="Inspect OCR ROI preprocessing"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'ROI প্রিভিউ', 'ROI View')}</span>
                  </button>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleUploadPaperImage}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 hover:bg-stone-50 dark:hover:bg-slate-800"
                  >
                    <ImageUp className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'কাগজের ছবি দিন', 'Upload Paper Photo')}</span>
                  </button>

                  {cameraState !== 'active' ? (
                    <button
                      type="button"
                      onClick={startScanner}
                      className="px-4 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'স্ক্যানার চালু করুন', 'Start Scanner')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopScanner}
                      className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <CameraOff className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'স্ক্যানার বন্ধ করুন', 'Stop Scanner')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Camera Selector when Period-wise also visible cleanly */}
              {sessionType === 'Period-wise Class' && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-stone-500">{tr(lang, 'ক্যামেরা:', 'Camera:')}</span>
                  <select
                    value={selectedDeviceId}
                    onChange={e => setSelectedDeviceId(e.target.value)}
                    className="px-2.5 py-1 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="environment">Rear / Main Camera</option>
                    <option value="user">Front Camera</option>
                    {cameraDevices.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Large Video Preview Container with Rectangular Scanning Guide */}
              <div className="relative w-full aspect-[16/10] rounded-xl overflow-hidden bg-slate-950 border border-stone-300 dark:border-slate-700">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`w-full h-full object-cover ${cameraState === 'active' ? 'opacity-100' : 'opacity-25'}`}
                />

                {/* Rectangular Scanning Overlay Guide (only reads inside this area) */}
                <div className="absolute inset-0 pointer-events-none">
                  {/* Darkened surround outside ROI box */}
                  <div
                    className="absolute border-2 rounded-lg transition-colors"
                    style={{
                      left: `${DEFAULT_OCR_ROI_RATIO.x * 100}%`,
                      top: `${DEFAULT_OCR_ROI_RATIO.y * 100}%`,
                      width: `${DEFAULT_OCR_ROI_RATIO.w * 100}%`,
                      height: `${DEFAULT_OCR_ROI_RATIO.h * 100}%`,
                      boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.52)',
                      borderColor: liveQuality?.paperDetected ? '#10b981' : '#f8fafc',
                    }}
                  >
                    <div className="absolute -top-6 left-0 right-0 text-center text-[11px] font-semibold text-white">
                      {liveQuality?.paperDetected
                        ? tr(lang, 'সাদা কাগজ শনাক্ত হয়েছে — স্থির রাখুন', 'White Paper Detected — Reading ID Zone')
                        : tr(lang, 'ID স্ক্যানিং এরিয়া', 'Student ID Scanning Box')}
                    </div>
                  </div>
                </div>

                {/* Live Scan Confirmation Floating Banner */}
                {scanBanner && (
                  <div
                    className={`absolute top-3 inset-x-3 z-20 rounded-xl border-2 px-4 py-2.5 shadow-lg flex items-center justify-between gap-3 ${
                      scanBanner.tone === 'present'
                        ? 'bg-emerald-600/95 border-emerald-200 text-white'
                        : scanBanner.tone === 'late'
                        ? 'bg-amber-500/95 border-amber-100 text-slate-950'
                        : scanBanner.tone === 'leave' || scanBanner.tone === 'offline'
                        ? 'bg-sky-600/95 border-sky-200 text-white'
                        : scanBanner.tone === 'already'
                        ? 'bg-amber-600/95 border-amber-200 text-white'
                        : 'bg-rose-600/95 border-rose-200 text-white'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {scanBanner.tone === 'error' ? (
                        <AlertCircle className="w-5 h-5 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-5 h-5 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-extrabold tracking-wide uppercase">
                          {scanBanner.title}
                        </div>
                        <div className="text-[11px] font-medium opacity-95 truncate">
                          {scanBanner.subtitle}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setScanBanner(null)}
                      className="p-1 rounded-lg hover:bg-black/15 shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Bottom Instruction Overlay */}
                <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-4 py-3 text-white">
                  <div className="text-xs sm:text-sm font-semibold">
                    Write Your Student ID on a White Paper and Hold It Inside the Scanning Area.
                  </div>
                  <div className="text-[11px] text-slate-200 mt-0.5">{liveHint}</div>
                </div>

                {/* Stopped / Error Center Overlay */}
                {cameraState !== 'active' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white bg-slate-950/60">
                    <Camera className="w-10 h-10 text-emerald-400 mb-2" />
                    <div className="text-sm font-bold">
                      {cameraErrorMsg ||
                        tr(
                          lang,
                          'ক্যামেরা দিয়ে হাতে লেখা বা প্রিন্টেড Student ID পড়তে "Start Scanner" চাপুন',
                          'Press "Start Scanner" to read handwritten or printed Student IDs'
                        )}
                    </div>
                    <button
                      type="button"
                      onClick={startScanner}
                      className="mt-3 px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-xs font-bold"
                    >
                      {tr(lang, 'স্ক্যানার চালু করুন', 'Start Scanner')}
                    </button>
                  </div>
                )}
              </div>

              {/* Manual Capture Button + Frame Quality & Preprocessed ROI Debug */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                  <span>
                    Light: {liveQuality ? (liveQuality.isLowLight ? 'LOW' : `${liveQuality.meanLuminance}`) : '--'}
                  </span>
                  <span>
                    Focus: {liveQuality ? (liveQuality.isBlurry ? 'BLURRY' : `${liveQuality.sharpnessScore}`) : '--'}
                  </span>
                  <span>
                    Confidence Min: {settings.ocrConfidenceThreshold ?? 75}%
                  </span>
                </div>

                {cameraState === 'active' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (videoRef.current && videoRef.current.readyState >= 2) {
                        void runOcrPipelineOnSource(videoRef.current, { manualTrigger: true });
                      }
                    }}
                    disabled={recognizingNow}
                    className="px-3 py-1.5 rounded-lg border border-[#145343] text-[#145343] dark:text-emerald-300 dark:border-emerald-600 font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
                  >
                    {tr(lang, 'এখনই ফ্রেম ক্যাপচার করুন', 'Capture & Verify Now')}
                  </button>
                )}
              </div>

              {showPreprocessedPreview && roiPreviewUrl && (
                <div className="pt-2 border-t border-stone-200 dark:border-slate-800 space-y-1.5">
                  <div className="text-[11px] font-semibold text-stone-500">
                    {tr(lang, 'প্রিপ্রসেসড গ্রেস্কেল ও কনট্রাস্ট এনহ্যান্সড ROI:', 'Preprocessed Contrast-Enhanced ROI:')}
                  </div>
                  <img
                    src={roiPreviewUrl}
                    alt="Preprocessed ROI preview"
                    className="max-h-36 rounded-lg border border-stone-300 dark:border-slate-700 object-contain bg-white"
                  />
                </div>
              )}
            </div>

            {/* Right: Verification Card + Confirmation Mode + Manual Search Backup */}
            <div className="lg:col-span-5 space-y-4">
              {/* Pending Teacher Confirmation Card (when Confirmation Mode is enabled) */}
              {pendingConfirmState && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                        {tr(lang, 'শিক্ষকের অনুমোদন অপেক্ষমাণ', 'Teacher Confirmation Required')}
                      </div>
                      <div className="text-[11px] text-amber-800 dark:text-amber-300 font-mono tabular-nums mt-0.5">
                        Recognized ID: {pendingConfirmState.recognizedId} · Confidence:{' '}
                        {pendingConfirmState.confidence}%
                      </div>
                    </div>
                  </div>

                  {pendingConfirmState.outcome.student && (
                    <div className="flex items-center gap-3 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800">
                      {pendingConfirmState.outcome.student.photoDataUrl ? (
                        <img
                          src={pendingConfirmState.outcome.student.photoDataUrl}
                          alt={pendingConfirmState.outcome.student.nameEn}
                          className="w-12 h-12 rounded-lg object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-stone-200 dark:bg-slate-800 flex items-center justify-center font-bold text-sm shrink-0">
                          {pendingConfirmState.outcome.student.nameEn.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 text-xs">
                        <div className="font-bold text-stone-900 dark:text-white truncate">
                          {pendingConfirmState.outcome.student.nameEn}
                        </div>
                        <div className="font-mono tabular-nums text-stone-600 dark:text-slate-400">
                          ID: {pendingConfirmState.outcome.student.studentId} · Roll:{' '}
                          {pendingConfirmState.outcome.student.rollNumber}
                        </div>
                        <div className="text-stone-600 dark:text-slate-400">
                          {pendingConfirmState.outcome.student.className} · Section{' '}
                          {pendingConfirmState.outcome.student.sectionName} · Status:{' '}
                          <strong>{pendingConfirmState.outcome.computedStatus}</strong>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={handleConfirmPendingOcr}
                      className="flex-1 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold"
                    >
                      {tr(lang, 'নিশ্চিত ও সংরক্ষণ করুন', 'Confirm & Record')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingConfirmState(null);
                        setVerificationResult(null);
                      }}
                      className="px-4 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                    >
                      {tr(lang, 'পুনরায় স্ক্যান', 'Reject & Rescan')}
                    </button>
                  </div>
                </div>
              )}

              {/* Live Student Verification Result Card */}
              <div
                className={`rounded-xl border p-4 space-y-3 ${
                  !verificationResult
                    ? 'border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20]'
                    : verificationResult.ok &&
                      (verificationResult.code === 'RECORDED' || verificationResult.code === 'APPROVED_LEAVE')
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25'
                    : verificationResult.code === 'ALREADY_PRESENT'
                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/25'
                    : verificationResult.offlineQueued
                    ? 'border-sky-300 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/25'
                    : 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/25'
                }`}
              >
                <div className="text-xs font-bold uppercase tracking-wide text-stone-500 dark:text-slate-400">
                  {tr(lang, 'শিক্ষার্থী যাচাইকরণ ফলাফল', 'Student Verification Result')}
                </div>

                {!verificationResult ? (
                  <div className="py-6 text-center text-xs text-stone-500 dark:text-slate-400 space-y-1">
                    <ScanText className="w-8 h-8 mx-auto text-stone-400" />
                    <p>
                      {tr(
                        lang,
                        'স্ক্যানিং বক্সের সামনে কাগজে লেখা Student ID ধরুন।',
                        'Hold a white paper with a Student ID in front of the scanning box.'
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        {verificationResult.ok ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle
                            className={`w-5 h-5 shrink-0 mt-0.5 ${
                              verificationResult.code === 'ALREADY_PRESENT'
                                ? 'text-amber-600'
                                : verificationResult.offlineQueued
                                ? 'text-sky-600'
                                : 'text-rose-600'
                            }`}
                          />
                        )}
                        <div>
                          <div className="text-sm font-bold text-stone-900 dark:text-white">
                            {verificationResult.message}
                          </div>
                          {verificationResult.detail && (
                            <div className="text-xs text-stone-600 dark:text-slate-300 mt-0.5">
                              {verificationResult.detail}
                            </div>
                          )}
                        </div>
                      </div>

                      {(() => {
                        const statusVal =
                          verificationResult.record?.status || verificationResult.computedStatus;
                        if (verificationResult.previewOnly) {
                          return (
                            <span className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-amber-500 text-slate-950 uppercase">
                              PENDING CONFIRM
                            </span>
                          );
                        }
                        if (verificationResult.ok && statusVal) {
                          const cls =
                            statusVal === 'Present'
                              ? 'bg-emerald-600 text-white'
                              : statusVal === 'Late'
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-sky-600 text-white';
                          return (
                            <span className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-extrabold uppercase ${cls}`}>
                              {statusVal} ✓
                            </span>
                          );
                        }
                        if (verificationResult.code === 'ALREADY_PRESENT') {
                          return (
                            <span className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-amber-600 text-white uppercase">
                              ALREADY {verificationResult.record?.status?.toUpperCase() || 'PRESENT'}
                            </span>
                          );
                        }
                        if (verificationResult.offlineQueued) {
                          return (
                            <span className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-sky-600 text-white uppercase">
                              QUEUED OFFLINE
                            </span>
                          );
                        }
                        return (
                          <span className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-rose-600 text-white uppercase">
                            NOT RECORDED
                          </span>
                        );
                      })()}
                    </div>

                    {verificationResult.student && (
                      <div className="flex items-center gap-3 p-3 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800">
                        {verificationResult.student.photoDataUrl ? (
                          <img
                            src={verificationResult.student.photoDataUrl}
                            alt={verificationResult.student.nameEn}
                            className="w-14 h-14 rounded-lg object-cover border border-stone-200 shrink-0"
                          />
                        ) : (
                          <div className="w-14 h-14 rounded-lg bg-stone-100 dark:bg-slate-800 flex items-center justify-center font-bold text-stone-700 dark:text-slate-300 shrink-0">
                            {verificationResult.student.nameEn.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1 text-xs space-y-0.5">
                          <div className="text-sm font-bold text-stone-900 dark:text-white truncate">
                            {verificationResult.student.nameEn}
                          </div>
                          <div className="font-mono tabular-nums text-stone-600 dark:text-slate-400">
                            ID: <strong>{verificationResult.student.studentId}</strong> · Roll:{' '}
                            {verificationResult.student.rollNumber || '-'}
                          </div>
                          <div className="text-stone-600 dark:text-slate-400">
                            {verificationResult.student.className} · Section{' '}
                            {verificationResult.student.sectionName}
                            {verificationResult.record?.scanTime
                              ? ` · ${verificationResult.record.scanTime}`
                              : ''}
                          </div>
                        </div>
                      </div>
                    )}

                    {verificationResult.code === 'CLASS_SECTION_MISMATCH' && verificationResult.student && (
                      <button
                        type="button"
                        onClick={() => handleSwitchClassAndRecord(verificationResult.student!)}
                        className="w-full py-2 px-3 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        <span>
                          {tr(
                            lang,
                            `${verificationResult.student.className} (${verificationResult.student.sectionName}) এ পরিবর্তন করে হাজিরা দিন`,
                            `Switch to ${verificationResult.student.className} (${verificationResult.student.sectionName}) & Record Present`
                          )}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Scoped Server-Side Manual Backup Search */}
              <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                    <UserCheck className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                    <span>{tr(lang, 'ম্যানুয়াল ব্যাকআপ অনুসন্ধান', 'Manual Backup Search')}</span>
                  </h3>
                  <span className="text-[11px] text-stone-500">
                    {tr(lang, 'হাতের লেখা না পড়লে', 'When handwriting unclear')}
                  </span>
                </div>

                <form onSubmit={handleManualSearch} className="flex gap-2 text-xs">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={manualQuery}
                      onChange={e => setManualQuery(e.target.value)}
                      placeholder={tr(lang, 'Student ID বা নাম লিখুন...', 'Search Student ID or Name...')}
                      className="w-full pl-8 pr-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={manualSearching}
                    className="px-3.5 py-2 rounded-lg bg-stone-900 dark:bg-slate-700 text-white font-semibold shrink-0 disabled:opacity-50"
                  >
                    {manualSearching ? '...' : tr(lang, 'খুঁজুন', 'Search')}
                  </button>
                </form>

                <input
                  type="text"
                  value={manualReason}
                  onChange={e => setManualReason(e.target.value)}
                  placeholder={tr(lang, 'ঐচ্ছিক নোট (যেমন: অস্পষ্ট কাগজ)', 'Optional audit note (e.g., paper smudge)')}
                  className="w-full px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 text-xs"
                />

                {manualSearchError && (
                  <div className="text-xs text-rose-600 dark:text-rose-400">{manualSearchError}</div>
                )}

                {manualResults.length > 0 && (
                  <div className="divide-y divide-stone-100 dark:divide-slate-800 border border-stone-200 dark:border-slate-800 rounded-lg max-h-56 overflow-y-auto">
                    {manualResults.map(stu => (
                      <div
                        key={stu.studentDbId}
                        className="p-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-stone-900 dark:text-white truncate">
                            {stu.nameEn}
                          </div>
                          <div className="font-mono tabular-nums text-[11px] text-stone-500">
                            ID: {stu.studentId} · {stu.className}-{stu.sectionName} · Roll {stu.rollNumber}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleManualRecordStudent(stu)}
                          className="px-3 py-1.5 rounded-md bg-[#145343] hover:bg-[#0f3f33] text-white font-semibold shrink-0"
                        >
                          {tr(lang, 'উপস্থিত দিন', 'Record')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Live Real-Time Attendance Table */}
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-stone-900 dark:text-white">
                  {tr(lang, 'লাইভ উপস্থিতি তালিকা (সর্বশেষ স্ক্যান উপরে)', 'Live Attendance Table (Newest First)')}
                </h3>
                <div className="text-xs text-stone-500">
                  {selectedClass} · Section {selectedSection} · {scanDate} · {sessionType}
                  {effectivePeriodIndex ? ` (P${effectivePeriodIndex})` : ''}
                  {sessionRecord?.status === 'closed' ? ' · CLOSED' : ''}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="text"
                  value={tableSearch}
                  onChange={e => setTableSearch(e.target.value)}
                  placeholder={tr(lang, 'তালিকায় খুঁজুন...', 'Filter table...')}
                  className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <select
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value as 'All' | AttendanceStatus)}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="All">All Statuses</option>
                  <option value="Present">Present</option>
                  <option value="Late">Late</option>
                  <option value="Absent">Absent</option>
                  <option value="Leave">Leave</option>
                </select>
                <button
                  type="button"
                  onClick={() => reloadSessionData()}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'রিফ্রেশ', 'Refresh')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCloseSession}
                  disabled={closingSession}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50"
                >
                  {closingSession
                    ? tr(lang, 'বন্ধ হচ্ছে...', 'Closing...')
                    : tr(lang, 'সেশন শেষ করুন (বাকিদের অনুপস্থিত)', 'Close Session (Mark Absent)')}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                    <th className="p-2">{tr(lang, 'ছবি', 'Photo')}</th>
                    <th className="p-2">{tr(lang, 'শিক্ষার্থীর নাম', 'Student Name')}</th>
                    <th className="p-2">{tr(lang, 'Student ID', 'Student ID')}</th>
                    <th className="p-2">{tr(lang, 'শ্রেণি', 'Class')}</th>
                    <th className="p-2">{tr(lang, 'সেকশন', 'Section')}</th>
                    <th className="p-2">{tr(lang, 'সময়', 'Time')}</th>
                    <th className="p-2">{tr(lang, 'অবস্থা', 'Status')}</th>
                    <th className="p-2">{tr(lang, 'পদ্ধতি', 'Capture')}</th>
                    {canCorrectRecords && <th className="p-2 text-right">{tr(lang, 'সংশোধন', 'Action')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                  {filteredSessionLogs.map(log => {
                    const rowSeq = ocrActiveRowEntryByLog[log.id];
                    const badgeSeq = ocrBadgeSeqByLog[log.id] || 0;
                    const isPresentOrAbsent = log.status === 'Present' || log.status === 'Absent';
                    const rowEntryCls =
                      rowSeq && isPresentOrAbsent
                        ? rowSeq % 2 === 0
                          ? 'animate-attendance-record-entry-a'
                          : 'animate-attendance-record-entry-b'
                        : '';
                    return (
                    <tr key={log.id} className={`hover:bg-stone-50 dark:hover:bg-slate-800/40 transition-colors duration-150 ${rowEntryCls}`}>
                      <td className="p-2">
                        {log.photoDataUrl ? (
                          <img
                            src={log.photoDataUrl}
                            alt={log.studentNameEn}
                            className="w-8 h-8 rounded object-cover"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded bg-stone-100 dark:bg-slate-800 flex items-center justify-center text-[10px] font-bold">
                            {log.studentNameEn.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                      </td>
                      <td className="p-2 font-semibold text-stone-900 dark:text-white">
                        {lang === 'bn' ? log.studentNameBn || log.studentNameEn : log.studentNameEn}
                      </td>
                      <td className="p-2 font-mono tabular-nums">{log.studentId}</td>
                      <td className="p-2">{log.className}</td>
                      <td className="p-2">{log.sectionName}</td>
                      <td className="p-2 font-mono tabular-nums">{log.scanTime}</td>
                      <td className="p-2 font-semibold">
                        <span
                          key={badgeSeq > 0 && isPresentOrAbsent ? `${log.id}-${badgeSeq}` : log.id}
                          className={`inline-block ${
                            log.status === 'Present'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : log.status === 'Late'
                              ? 'text-amber-700 dark:text-amber-400'
                              : log.status === 'Leave'
                              ? 'text-sky-700 dark:text-sky-400'
                              : 'text-rose-700 dark:text-rose-400'
                          } ${badgeSeq > 0 && isPresentOrAbsent ? 'animate-attendance-entry' : ''}`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="p-2 text-[11px] font-mono tabular-nums text-stone-500">
                        {log.captureMethod === 'ocr'
                          ? `OCR (${log.ocrConfidence ?? '--'}%)`
                          : log.captureMethod === 'manual'
                          ? 'MANUAL'
                          : 'QR'}
                      </td>
                      {canCorrectRecords && (
                        <td className="p-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingLog(log);
                              setEditStatus(log.status);
                              setEditReason('');
                            }}
                            className="p-1 rounded hover:bg-stone-200 dark:hover:bg-slate-700 text-stone-600 dark:text-slate-300"
                            title="Correct attendance status"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                    );
                  })}
                  {filteredSessionLogs.length === 0 && (
                    <tr>
                      <td
                        colSpan={canCorrectRecords ? 9 : 8}
                        className="p-6 text-center text-stone-400"
                      >
                        {tr(
                          lang,
                          'এই সেশনে এখনো কোনো উপস্থিতি রেকর্ড হয়নি।',
                          'No attendance records recorded for this session yet.'
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* SETTINGS SUB-TAB */}
      {canOperateScanner && subTab === 'settings' && (
        <form
          onSubmit={handleSaveSettings}
          className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-5 max-w-4xl"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'স্মার্ট OCR ও উপস্থিতি নীতিমালা সেটিংস', 'Smart OCR & Attendance Policy Settings')}</span>
            </h3>
            {!canEditSettings && (
              <span className="text-xs text-amber-600 font-semibold">
                {tr(lang, 'শুধু অ্যাডমিন পরিবর্তন করতে পারবেন', 'Admin-only settings (Read Only)')}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">
                {tr(lang, 'শুরু হওয়ার সময় (Opening Time)', 'Opening Time')}
              </label>
              <input
                type="time"
                disabled={!canEditSettings}
                value={settingsDraft.openingTime}
                onChange={e => setSettingsDraft(prev => ({ ...prev, openingTime: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">
                {tr(lang, 'বিলম্ব সীমা (Late Cutoff)', 'Late Cutoff Time')}
              </label>
              <input
                type="time"
                disabled={!canEditSettings}
                value={settingsDraft.lateCutoffTime}
                onChange={e => setSettingsDraft(prev => ({ ...prev, lateCutoffTime: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">
                {tr(lang, 'শেষ হওয়ার সময় (Closing Time)', 'Closing Time')}
              </label>
              <input
                type="time"
                disabled={!canEditSettings}
                value={settingsDraft.closingTime}
                onChange={e => setSettingsDraft(prev => ({ ...prev, closingTime: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">
                {tr(lang, 'ন্যূনতম OCR কনফিডেন্স (%)', 'Minimum OCR Confidence (%)')}
              </label>
              <input
                type="number"
                min={50}
                max={98}
                disabled={!canEditSettings}
                value={settingsDraft.ocrConfidenceThreshold ?? 75}
                onChange={e =>
                  setSettingsDraft(prev => ({
                    ...prev,
                    ocrConfidenceThreshold: Number(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">
                {tr(lang, 'স্ক্যান কুলডাউন (মিলিসেকেন্ড)', 'Duplicate Cooldown (ms)')}
              </label>
              <input
                type="number"
                min={1000}
                max={15000}
                step={500}
                disabled={!canEditSettings}
                value={settingsDraft.ocrCooldownMs ?? 3000}
                onChange={e =>
                  setSettingsDraft(prev => ({ ...prev, ocrCooldownMs: Number(e.target.value) }))
                }
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">
                {tr(lang, 'OCR ইঞ্জিন মোড', 'OCR Engine Preference')}
              </label>
              <select
                disabled={!canEditSettings}
                value={settingsDraft.ocrEnginePreference || 'hybrid'}
                onChange={e =>
                  setSettingsDraft(prev => ({
                    ...prev,
                    ocrEnginePreference: e.target.value as OcrEnginePreference,
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="hybrid">Hybrid (AI Vision + Local Tesseract Fallback)</option>
                <option value="gemini_vision">Cloud AI Handwriting OCR Only</option>
                <option value="tesseract_local">Offline Local Tesseract OCR Only</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold mb-1">
                {tr(lang, 'উপস্থিতি মোড', 'Attendance Mode')}
              </label>
              <select
                disabled={!canEditSettings}
                value={settingsDraft.attendanceMode}
                onChange={e =>
                  setSettingsDraft(prev => ({
                    ...prev,
                    attendanceMode: e.target.value as QrAttendanceMode,
                  }))
                }
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="daily">Daily Attendance</option>
                <option value="period_wise">Period-wise Attendance</option>
              </select>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditSettings}
                checked={Boolean(settingsDraft.ocrRequireConfirmation)}
                onChange={e =>
                  setSettingsDraft(prev => ({ ...prev, ocrRequireConfirmation: e.target.checked }))
                }
              />
              <span className="font-semibold">
                {tr(
                  lang,
                  'সংরক্ষণের আগে শিক্ষকের অনুমোদন নিন (Teacher Confirmation Mode)',
                  'Require Teacher Confirmation Before Recording OCR Match'
                )}
              </span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditSettings}
                checked={settingsDraft.enforceTimeWindow}
                onChange={e =>
                  setSettingsDraft(prev => ({ ...prev, enforceTimeWindow: e.target.checked }))
                }
              />
              <span className="font-semibold">
                {tr(
                  lang,
                  'নির্ধারিত সময়ের বাইরে স্ক্যান বন্ধ রাখুন',
                  'Strictly enforce opening & closing time window'
                )}
              </span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditSettings}
                checked={settingsDraft.scanAudioChimeEnabled !== false}
                onChange={e =>
                  setSettingsDraft(prev => ({ ...prev, scanAudioChimeEnabled: e.target.checked }))
                }
              />
              <span className="font-semibold">
                {tr(
                  lang,
                  'সফল QR ও OCR স্ক্যানের সময় অডিও কনফার্মেশন শব্দ (Chime) চালু রাখুন',
                  'Play audio confirmation chime on successful QR/OCR scans'
                )}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-stone-200 dark:border-slate-800 text-xs">
            <div>
              <div className="font-semibold mb-1.5">
                {tr(lang, 'স্ক্যানার ব্যবহারকারী ভূমিকা', 'Scanner Allowed Roles')}
              </div>
              <div className="flex flex-wrap gap-2">
                {ALL_ROLES.map(r => {
                  const checked = settingsDraft.scannerAllowedRoles.includes(r);
                  return (
                    <label key={r} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        disabled={!canEditSettings}
                        checked={checked}
                        onChange={() =>
                          setSettingsDraft(prev => ({
                            ...prev,
                            scannerAllowedRoles: checked
                              ? prev.scannerAllowedRoles.filter(x => x !== r)
                              : [...prev.scannerAllowedRoles, r],
                          }))
                        }
                      />
                      <span>{r}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="font-semibold mb-1.5">
                {tr(lang, 'সংশোধন অনুমতি', 'Correction Allowed Roles')}
              </div>
              <div className="flex flex-wrap gap-2">
                {ALL_ROLES.map(r => {
                  const checked = settingsDraft.correctionAllowedRoles.includes(r);
                  return (
                    <label key={r} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        disabled={!canEditSettings}
                        checked={checked}
                        onChange={() =>
                          setSettingsDraft(prev => ({
                            ...prev,
                            correctionAllowedRoles: checked
                              ? prev.correctionAllowedRoles.filter(x => x !== r)
                              : [...prev.correctionAllowedRoles, r],
                          }))
                        }
                      />
                      <span>{r}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          {canEditSettings && (
            <button
              type="submit"
              disabled={savingSettings}
              className="px-5 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold disabled:opacity-50"
            >
              {savingSettings ? tr(lang, 'সংরক্ষণ হচ্ছে...', 'Saving...') : tr(lang, 'সেটিংস সংরক্ষণ করুন', 'Save Settings')}
            </button>
          )}
        </form>
      )}

      {/* REPORTS SUB-TAB */}
      {canOperateScanner && subTab === 'reports' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={reportType}
                onChange={e => setReportType(e.target.value as ReportType)}
                className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
              >
                <option value="daily_session">Daily Session Report</option>
                <option value="monthly_summary">Monthly Attendance Summary</option>
                <option value="class_section">Class & Section Breakdown</option>
                <option value="student_history">Individual Student History</option>
                <option value="absent_list">Absent Students List</option>
                <option value="late_list">Late Arrivals List</option>
                <option value="audit_trail">OCR & Security Audit Trail</option>
              </select>

              {reportType === 'monthly_summary' ? (
                <input
                  type="month"
                  value={reportMonth}
                  onChange={e => setReportMonth(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              ) : reportType !== 'student_history' && reportType !== 'audit_trail' ? (
                <input
                  type="date"
                  value={reportDate}
                  onChange={e => setReportDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              ) : null}

              {reportType === 'student_history' && (
                <input
                  type="text"
                  value={reportStudentQuery}
                  onChange={e => setReportStudentQuery(e.target.value)}
                  placeholder="Student ID / Name..."
                  className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              )}

              <select
                value={reportClass}
                onChange={e => {
                  setReportClass(e.target.value);
                  setReportSection('All');
                }}
                className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="All">All Classes</option>
                {classes.map(c => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>

              {reportClass !== 'All' && (
                <select
                  value={reportSection}
                  onChange={e => setReportSection(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="All">All Sections</option>
                  {(classes.find(c => c.name === reportClass)?.sections || []).map(sec => (
                    <option key={sec.id} value={sec.name}>
                      {sec.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `OCR_${reportType}`,
                    'Attendance',
                    reportDataset.headers,
                    reportDataset.rows
                  )
                }
                className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 font-semibold flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(`OCR_${reportType}`, reportDataset.headers, reportDataset.rows)
                }
                className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 font-semibold flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToPdf({
                    fileName: `OCR_${reportType}`,
                    title: reportDataset.title,
                    subtitle: profile?.nameEn || 'IDSC School Management ERP',
                    headers: reportDataset.headers,
                    rows: reportDataset.rows,
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> PDF
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 font-semibold flex items-center gap-1"
              >
                <Printer className="w-3.5 h-3.5" /> Print
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                  {reportDataset.headers.map(h => (
                    <th key={h} className="p-2">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                {reportDataset.rows.map((row, idx) => (
                  <tr key={idx}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="p-2 font-mono tabular-nums">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
                {reportDataset.rows.length === 0 && (
                  <tr>
                    <td
                      colSpan={reportDataset.headers.length}
                      className="p-6 text-center text-stone-400"
                    >
                      No records matched your selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Attendance Correction Modal */}
      {editingLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#141a20] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-stone-900 dark:text-white flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#145343]" />
                <span>{tr(lang, 'উপস্থিতি সংশোধন (অডিটসহ)', 'Correct Attendance Record')}</span>
              </h4>
              <button type="button" onClick={() => setEditingLog(null)}>
                <X className="w-4 h-4 text-stone-500" />
              </button>
            </div>

            <div className="text-xs text-stone-600 dark:text-slate-300">
              <strong>{editingLog.studentNameEn}</strong> · ID: {editingLog.studentId} (
              {editingLog.className}-{editingLog.sectionName})
            </div>

            <form onSubmit={handleSaveCorrection} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'নতুন অবস্থা', 'New Status')}</label>
                <select
                  value={editStatus}
                  onChange={e => setEditStatus(e.target.value as AttendanceStatus)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Present">Present</option>
                  <option value="Late">Late</option>
                  <option value="Absent">Absent</option>
                  <option value="Leave">Leave</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">
                  {tr(lang, 'সংশোধনের কারণ (আবশ্যক)', 'Reason for Audit Trail (Required)')}
                </label>
                <textarea
                  required
                  rows={2}
                  value={editReason}
                  onChange={e => setEditReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingLog(null)}
                  className="px-4 py-2 rounded-lg border border-stone-300 dark:border-slate-700"
                >
                  {tr(lang, 'বাতিল', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-lg bg-[#145343] text-white font-bold disabled:opacity-50"
                >
                  {savingEdit ? '...' : tr(lang, 'সংরক্ষণ', 'Save Correction')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
