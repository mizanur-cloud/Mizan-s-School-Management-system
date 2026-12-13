import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Gauge,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  ScanFace,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { DEFAULT_QR_ATTENDANCE_SETTINGS, erpDb } from '../../db/erpDatabase';
import { SchoolClass } from '../../types';
import { getBangladeshDateTime } from '../../utils/qrTokenGenerator';
import { formatNum, tr } from '../i18n';
import {
  AttendanceStatus,
  ErpLanguage,
  ErpUserRole,
  FaceAttendanceRecord,
  FaceBiometricAuditEntry,
  FaceEnrollmentSummary,
  FaceFailureLogEntry,
  FacePersonCategory,
  FaceSystemSettings,
  QrAttendanceSettings,
  SchoolProfile,
  StaffRecord,
  StudentRecord,
} from '../types';
import { exportRowsToExcel, exportRowsToPdf } from '../services/erpExportService';
import {
  fetchAndSyncQrSettings,
  loginServerOperator,
  resolveAuthBearerToken,
  saveQrAttendanceSettings,
  syncStudentsToServer,
} from '../services/qrAttendanceClient';
import {
  checkInWithFace,
  checkOutWithFace,
  classifyStaffCategory,
  enrollFaceBiometric,
  fetchFaceAttendanceReports,
  fetchFaceBiometricAudit,
  fetchFaceRosterStatus,
  fetchTodayFaceAttendance,
  manualCorrectFaceAttendance,
  runFaceServerBenchmark,
  saveFaceSystemSettings,
  syncStaffRosterToFaceServer,
  TodayAttendanceStats,
  updateFaceConsent,
  withdrawFaceBiometric,
} from '../services/faceAttendanceClient';
import {
  ensureFaceModelsLoaded,
  FrameAnalysisResult,
  LiveFaceSessionTracker,
  playFaceAttendanceTone,
} from '../services/faceRecognitionEngine';

interface SmartFaceAttendanceModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile | null;
  students: StudentRecord[];
  staff: StaffRecord[];
  classes: SchoolClass[];
  academicYear: string;
  currentUser: { username: string; role: ErpUserRole };
  cloudCanEdit: boolean;
  onOpenCloudLogin: () => void;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

type FaceSubTab = 'kiosk' | 'enroll' | 'admin';
type KioskVisualState = 'BLUE' | 'YELLOW' | 'GREEN' | 'RED';
type CameraState = 'stopped' | 'starting' | 'active' | 'denied' | 'disconnected' | 'error';

export const SmartFaceAttendanceModule: React.FC<SmartFaceAttendanceModuleProps> = ({
  lang,
  students,
  staff,
  classes,
  academicYear,
  currentUser,
  cloudCanEdit,
  onOpenCloudLogin,
  onChanged,
  onNotice,
}) => {
  const [subTab, setSubTab] = useState<FaceSubTab>('kiosk');
  const [hasServerToken, setHasServerToken] = useState(false);

  // Quick operator sign-in state when Firebase admin isn't signed in
  const [opUsername, setOpUsername] = useState('');
  const [opPassword, setOpPassword] = useState('');
  const [opAuthBusy, setOpAuthBusy] = useState(false);

  // Audio chime synced with Attendance settings
  const [qrSettings, setQrSettings] = useState<QrAttendanceSettings>(DEFAULT_QR_ATTENDANCE_SETTINGS);
  const chimeEnabled = qrSettings.scanAudioChimeEnabled !== false;

  // ML model readiness
  const [modelLoaded, setModelLoaded] = useState(false);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelBackend, setModelBackend] = useState('initializing');
  const [modelError, setModelError] = useState<string | null>(null);

  // Camera & Kiosk state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackerRef = useRef<LiveFaceSessionTracker>(new LiveFaceSessionTracker());
  const scanLoopTimerRef = useRef<number | null>(null);
  const frameBusyRef = useRef(false);
  const lastSubmissionTsRef = useRef(0);

  const [cameraState, setCameraState] = useState<CameraState>('stopped');
  const [cameraErrorMsg, setCameraErrorMsg] = useState('');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [autoScanEnabled, setAutoScanEnabled] = useState(true);
  const [attendanceAction, setAttendanceAction] = useState<'check_in' | 'check_out'>('check_in');
  const [categoryFilter, setCategoryFilter] = useState<FacePersonCategory | 'Auto'>('Auto');

  const [visualState, setVisualState] = useState<KioskVisualState>('BLUE');
  const [statusHeadline, setStatusHeadline] = useState(
    tr(lang, 'ক্যামেরা প্রস্তুত — শুরু করতে স্টার্ট চাপুন', 'Camera Ready — Press Start Camera')
  );
  const [lastFrameInfo, setLastFrameInfo] = useState<FrameAnalysisResult | null>(null);
  const [verifiedSuccessCard, setVerifiedSuccessCard] = useState<{
    record: FaceAttendanceRecord;
    action: 'check_in' | 'check_out';
    metrics?: { detectMs?: number | null; embedMs?: number | null; matchMs?: number; totalMs?: number };
  } | null>(null);
  const [failureBanner, setFailureBanner] = useState<string | null>(null);

  // Server biometric roster & stats
  const [enrollments, setEnrollments] = useState<Record<string, FaceEnrollmentSummary>>({});
  const [indexedTemplatesCount, setIndexedTemplatesCount] = useState(0);
  const [faceSettings, setFaceSettings] = useState<FaceSystemSettings | null>(null);
  const [todayStats, setTodayStats] = useState<TodayAttendanceStats | null>(null);
  const [todayRecords, setTodayRecords] = useState<FaceAttendanceRecord[]>([]);
  const [failureLogs, setFailureLogs] = useState<FaceFailureLogEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<FaceBiometricAuditEntry[]>([]);

  // Manual fallback state
  const [manualFallbackOpen, setManualFallbackOpen] = useState(false);
  const [manualCat, setManualCat] = useState<FacePersonCategory>('Student');
  const [manualSearch, setManualSearch] = useState('');
  const [manualReason, setManualReason] = useState('Camera/lighting fallback');
  const [manualBusy, setManualBusy] = useState(false);

  // Enrollment tab state
  const [enrollCategory, setEnrollCategory] = useState<FacePersonCategory>('Student');
  const [enrollSearch, setEnrollSearch] = useState('');
  const [selectedEnrollPersonId, setSelectedEnrollPersonId] = useState('');
  const [guardianConsentChecked, setGuardianConsentChecked] = useState(false);
  const [guardianNameInput, setGuardianNameInput] = useState('');
  const [capturedSamples, setCapturedSamples] = useState<number[][]>([]);
  const [enrollBusy, setEnrollBusy] = useState(false);
  const enrollVideoRef = useRef<HTMLVideoElement | null>(null);
  const enrollTrackerRef = useRef<LiveFaceSessionTracker>(new LiveFaceSessionTracker());
  const [enrollCamActive, setEnrollCamActive] = useState(false);
  const [enrollFrameInfo, setEnrollFrameInfo] = useState<FrameAnalysisResult | null>(null);

  // Admin & Reports tab state
  const [adminView, setAdminView] = useState<'live' | 'reports' | 'failures' | 'audit' | 'settings'>('live');
  const [reportPeriod, setReportPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [reportDate, setReportDate] = useState(() => getBangladeshDateTime().dateIso);
  const [reportMonth, setReportMonth] = useState(() => getBangladeshDateTime().dateIso.slice(0, 7));
  const [reportCat, setReportCat] = useState<'All' | FacePersonCategory>('All');
  const [reportClass, setReportClass] = useState('');
  const [reportSection, setReportSection] = useState('');
  const [reportSearch, setReportSearch] = useState('');
  const [reportRecords, setReportRecords] = useState<FaceAttendanceRecord[]>([]);
  const [reportSummary, setReportSummary] = useState<{
    totalRecords: number;
    present: number;
    late: number;
    absent: number;
    leave: number;
    checkedOut: number;
    failureCount: number;
  } | null>(null);
  const [benchmarkResult, setBenchmarkResult] = useState<{
    templateCount: number;
    runs: number;
    avgMatchMs: number;
    matchedCorrectTarget: boolean;
    liveEnrolledTemplates: number;
  } | null>(null);
  const [benchmarkBusy, setBenchmarkBusy] = useState(false);

  // Manual correction modal
  const [correctModalRecord, setCorrectModalRecord] = useState<FaceAttendanceRecord | null>(null);
  const [correctStatus, setCorrectStatus] = useState<AttendanceStatus>('Present');
  const [correctReason, setCorrectReason] = useState('');

  // Load settings & initial auth state
  const refreshServerState = useCallback(async () => {
    const token = await resolveAuthBearerToken();
    setHasServerToken(Boolean(token));

    const localQrSet = await erpDb.qrAttendanceSettings.get('primary');
    if (localQrSet) setQrSettings(localQrSet);

    if (!token) return;

    await Promise.all([
      syncStudentsToServer(students).catch(() => false),
      syncStaffRosterToFaceServer(staff).catch(() => {}),
      fetchAndSyncQrSettings().then(s => {
        if (s) setQrSettings(s);
      }).catch(() => {}),
    ]);

    const [rosterRes, todayRes] = await Promise.all([
      fetchFaceRosterStatus(),
      fetchTodayFaceAttendance(),
    ]);
    if (rosterRes.ok) {
      setEnrollments(rosterRes.enrollments);
      setIndexedTemplatesCount(rosterRes.indexedTemplatesCount);
      if (rosterRes.settings) setFaceSettings(rosterRes.settings);
    }
    if (todayRes.ok) {
      if (todayRes.stats) setTodayStats(todayRes.stats);
      setTodayRecords(todayRes.records);
      setFailureLogs(todayRes.recentFailures);
    }
  }, [students, staff]);

  useEffect(() => {
    void refreshServerState();
  }, [refreshServerState, cloudCanEdit]);

  // Load local face models eagerly on mount
  useEffect(() => {
    let active = true;
    setModelLoading(true);
    ensureFaceModelsLoaded()
      .then(st => {
        if (!active) return;
        setModelLoaded(st.loaded);
        setModelBackend(st.backend);
        setModelLoading(false);
        setModelError(null);
      })
      .catch(err => {
        if (!active) return;
        setModelLoading(false);
        setModelError(err instanceof Error ? err.message : 'Model load error');
      });
    return () => {
      active = false;
    };
  }, []);

  // Load reports or audit when admin tab switches
  const loadReports = useCallback(async () => {
    if (!hasServerToken) return;
    const res = await fetchFaceAttendanceReports({
      period: reportPeriod,
      date: reportDate,
      month: reportMonth,
      category: reportCat,
      className: reportClass,
      sectionName: reportSection,
      search: reportSearch,
    });
    if (res.ok) {
      setReportRecords(res.records);
      if (res.summary) setReportSummary(res.summary);
    }
  }, [hasServerToken, reportPeriod, reportDate, reportMonth, reportCat, reportClass, reportSection, reportSearch]);

  useEffect(() => {
    if (subTab === 'admin' && adminView === 'reports') {
      void loadReports();
    } else if (subTab === 'admin' && adminView === 'audit' && hasServerToken) {
      void fetchFaceBiometricAudit().then(setAuditLogs);
    }
  }, [subTab, adminView, hasServerToken, loadReports]);

  // Stop all camera streams cleanly on unmount or tab switch
  const stopCamera = useCallback(() => {
    if (scanLoopTimerRef.current !== null) {
      window.clearTimeout(scanLoopTimerRef.current);
      scanLoopTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (enrollVideoRef.current) {
      enrollVideoRef.current.srcObject = null;
    }
    trackerRef.current.reset();
    enrollTrackerRef.current.reset();
    setCameraState('stopped');
    setEnrollCamActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const startKioskCamera = useCallback(
    async (modeOverride?: 'user' | 'environment') => {
      stopCamera();
      setCameraErrorMsg('');
      setFailureBanner(null);
      setCameraState('starting');
      setVisualState('BLUE');
      setStatusHeadline(tr(lang, 'ক্যামেরা চালু হচ্ছে…', 'Starting camera…'));

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraState('error');
        setVisualState('RED');
        setCameraErrorMsg(tr(lang, 'এই ব্রাউজারে ক্যামেরা সাপোর্ট পাওয়া যায়নি।', 'Camera API unavailable in this browser.'));
        return;
      }

      try {
        await ensureFaceModelsLoaded();
        const targetFacing = modeOverride || facingMode;
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: targetFacing,
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });
        streamRef.current = stream;

        // Monitor hardware disconnect
        stream.getVideoTracks().forEach(track => {
          track.onended = () => {
            setCameraState('disconnected');
            setVisualState('RED');
            setCameraErrorMsg(
              tr(
                lang,
                'ক্যামেরা সংযোগ বিচ্ছিন্ন হয়েছে। স্বয়ংক্রিয়ভাবে পুনরুদ্ধারের চেষ্টা করা হচ্ছে…',
                'Camera disconnected. Attempting automatic recovery…'
              )
            );
          };
        });

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        trackerRef.current.reset();
        setCameraState('active');
        setVisualState('BLUE');
        setStatusHeadline(tr(lang, 'ক্যামেরা প্রস্তুত — গাইডের ভেতর মুখ ধরুন', 'Camera Ready — Position face inside oval'));
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraState('denied');
          setCameraErrorMsg(
            tr(
              lang,
              'ক্যামেরা পারমিশন বাতিল করা হয়েছে। ব্রাউজার সেটিংস থেকে ক্যামেরা অনুমতি দিন অথবা ম্যানুয়াল হাজিরা ব্যবহার করুন।',
              'Camera permission denied. Allow camera access or use Safe Manual Fallback.'
            )
          );
        } else {
          setCameraState('error');
          setCameraErrorMsg(
            err instanceof Error
              ? err.message
              : tr(lang, 'ক্যামেরা চালু করা যায়নি।', 'Unable to start camera.')
          );
        }
        setVisualState('RED');
      }
    },
    [facingMode, lang, stopCamera]
  );

  // Automatic camera recovery if track disconnects unexpectedly
  useEffect(() => {
    if (cameraState !== 'disconnected' || subTab !== 'kiosk') return;
    const t = window.setTimeout(() => {
      void startKioskCamera();
    }, 2500);
    return () => window.clearTimeout(t);
  }, [cameraState, subTab, startKioskCamera]);

  const submitLiveEmbedding = useCallback(
    async (frameResult: FrameAnalysisResult) => {
      if (!frameResult.embedding) return;
      const cooldown = faceSettings?.cooldownMs ?? 3500;
      const now = Date.now();
      if (now - lastSubmissionTsRef.current < cooldown) return;
      lastSubmissionTsRef.current = now;

      setVisualState('YELLOW');
      setStatusHeadline(tr(lang, 'বায়োমেট্রিক যাচাই ও হাজিরা রেকর্ড হচ্ছে…', 'Verifying identity & recording attendance…'));

      const response =
        attendanceAction === 'check_out'
          ? await checkOutWithFace({
              embedding: frameResult.embedding,
              liveness: frameResult.liveness,
              categoryFilter,
            })
          : await checkInWithFace({
              embedding: frameResult.embedding,
              liveness: frameResult.liveness,
              categoryFilter,
              academicYear,
            });

      if (response.ok && response.record) {
        setVisualState('GREEN');
        setFailureBanner(null);
        setVerifiedSuccessCard({
          record: response.record,
          action: attendanceAction,
          metrics: response.metrics,
        });
        setStatusHeadline(
          tr(
            lang,
            `হাজিরা সফল — ${response.record.nameEn}`,
            `ATTENDANCE SUCCESSFUL — ${response.record.nameEn}`
          )
        );
        playFaceAttendanceTone('success', chimeEnabled);
        trackerRef.current.reset();
        await refreshServerState();
        onChanged();
      } else if (response.duplicate) {
        setVisualState('RED');
        setFailureBanner(response.message);
        setStatusHeadline(tr(lang, 'ডুপ্লিকেট এন্ট্রি প্রতিহত করা হয়েছে', 'Duplicate Entry Prevented'));
        playFaceAttendanceTone('duplicate', chimeEnabled);
        if (response.record) {
          setVerifiedSuccessCard({
            record: response.record,
            action: attendanceAction,
            metrics: response.metrics,
          });
        }
      } else {
        setVisualState('RED');
        setFailureBanner(response.message);
        setStatusHeadline(tr(lang, 'শনাক্তকরণ ব্যর্থ — অনুগ্রহ করে পুনরায় চেষ্টা করুন', 'Recognition Failed'));
        playFaceAttendanceTone('error', chimeEnabled);
        await refreshServerState();
      }
    },
    [attendanceAction, categoryFilter, academicYear, chimeEnabled, faceSettings, lang, onChanged, refreshServerState]
  );

  // Non-blocking continuous AI frame loop
  useEffect(() => {
    if (subTab !== 'kiosk' || cameraState !== 'active' || !autoScanEnabled || !modelLoaded) {
      return;
    }
    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      if (!frameBusyRef.current && videoRef.current) {
        frameBusyRef.current = true;
        try {
          const analysis = await trackerRef.current.analyzeLiveVideoFrame(videoRef.current);
          if (cancelled) return;
          setLastFrameInfo(analysis);

          if (analysis.status === 'READY_NO_FACE') {
            setVisualState(prev => (prev === 'GREEN' ? 'GREEN' : 'BLUE'));
            setStatusHeadline(tr(lang, 'ক্যামেরা প্রস্তুত — গাইডের ভেতর মুখ রাখুন', 'Camera Ready — Position face inside oval'));
          } else if (
            analysis.status === 'MULTIPLE_FACES' ||
            analysis.status === 'POOR_LIGHTING' ||
            analysis.status === 'SPOOF_SUSPECTED'
          ) {
            setVisualState('RED');
            setStatusHeadline(analysis.message);
            setFailureBanner(analysis.message);
          } else if (analysis.status === 'FACE_OUT_OF_GUIDE' || analysis.status === 'LIVENESS_PENDING') {
            setVisualState('YELLOW');
            setStatusHeadline(analysis.message);
            setFailureBanner(null);
          } else if (analysis.status === 'FACE_VERIFIED_READY' && analysis.embedding) {
            const cooldown = faceSettings?.cooldownMs ?? 3500;
            if (Date.now() - lastSubmissionTsRef.current >= cooldown) {
              await submitLiveEmbedding(analysis);
            }
          }
        } catch {
          // Keep camera resilient on transient canvas/ML glitches
        } finally {
          frameBusyRef.current = false;
        }
      }
      if (!cancelled) {
        scanLoopTimerRef.current = window.setTimeout(() => void tick(), 220);
      }
    };

    scanLoopTimerRef.current = window.setTimeout(() => void tick(), 180);
    return () => {
      cancelled = true;
      if (scanLoopTimerRef.current !== null) {
        window.clearTimeout(scanLoopTimerRef.current);
        scanLoopTimerRef.current = null;
      }
    };
  }, [subTab, cameraState, autoScanEnabled, modelLoaded, lang, faceSettings, submitLiveEmbedding]);

  const handleManualSnapshotScan = async () => {
    if (!videoRef.current || cameraState !== 'active') return;
    if (frameBusyRef.current) return;
    frameBusyRef.current = true;
    try {
      setVisualState('YELLOW');
      const analysis = await trackerRef.current.analyzeLiveVideoFrame(videoRef.current);
      setLastFrameInfo(analysis);
      if (analysis.status === 'FACE_VERIFIED_READY' && analysis.embedding) {
        lastSubmissionTsRef.current = 0; // allow immediate explicit capture
        await submitLiveEmbedding(analysis);
      } else {
        setVisualState('RED');
        setFailureBanner(analysis.message);
        setStatusHeadline(analysis.message);
      }
    } finally {
      frameBusyRef.current = false;
    }
  };

  const handleToggleChime = async () => {
    const nextVal = !chimeEnabled;
    const next = { ...qrSettings, scanAudioChimeEnabled: nextVal, updatedAt: new Date().toISOString() };
    setQrSettings(next);
    await erpDb.qrAttendanceSettings.put(next);
    await saveQrAttendanceSettings(next, currentUser).catch(() => {});
    onNotice(
      nextVal
        ? tr(lang, 'সাউন্ড অ্যালার্ট চালু করা হয়েছে।', 'Attendance chime enabled.')
        : tr(lang, 'সাউন্ড অ্যালার্ট মিউট করা হয়েছে।', 'Attendance chime muted.')
    );
  };

  const handleOperatorLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setOpAuthBusy(true);
    try {
      const res = await loginServerOperator({ username: opUsername.trim(), password: opPassword });
      if (!res.ok) {
        onNotice(res.error || 'Operator login failed');
        return;
      }
      setOpPassword('');
      onNotice(tr(lang, 'অপারেটর লগইন সফল হয়েছে।', 'Operator signed in.'));
      await refreshServerState();
    } finally {
      setOpAuthBusy(false);
    }
  };

  // Manual fallback person search list
  const manualCandidates = useMemo(() => {
    const q = manualSearch.trim().toLowerCase();
    if (manualCat === 'Student') {
      return students
        .filter(s => s.status === 'Active')
        .filter(
          s =>
            !q ||
            s.nameEn.toLowerCase().includes(q) ||
            (s.nameBn || '').toLowerCase().includes(q) ||
            s.studentId.toLowerCase().includes(q) ||
            (s.rollNumber || '').toLowerCase().includes(q)
        )
        .slice(0, 16)
        .map(s => ({
          personDbId: s.id,
          personId: s.studentId,
          name: s.nameEn,
          sub: `${s.className} (${s.sectionName}) · Roll #${s.rollNumber}`,
        }));
    }
    return staff
      .filter(stf => stf.employmentStatus !== 'Resigned' && classifyStaffCategory(stf) === manualCat)
      .filter(
        stf =>
          !q ||
          stf.name.toLowerCase().includes(q) ||
          stf.employeeId.toLowerCase().includes(q) ||
          stf.designation.toLowerCase().includes(q)
      )
      .slice(0, 16)
      .map(stf => ({
        personDbId: stf.id,
        personId: stf.employeeId,
        name: stf.name,
        sub: `${stf.designation} · ${stf.department}`,
      }));
  }, [manualCat, manualSearch, students, staff]);

  const handleManualFallbackMark = async (personDbId: string) => {
    setManualBusy(true);
    try {
      const res = await checkInWithFace({
        method: 'manual',
        manualCategory: manualCat,
        manualPersonDbId: personDbId,
        manualReason: manualReason.trim() || 'Safe manual fallback',
        academicYear,
      });
      if (res.ok && res.record) {
        setVerifiedSuccessCard({ record: res.record, action: 'check_in' });
        setVisualState('GREEN');
        setFailureBanner(null);
        playFaceAttendanceTone('success', chimeEnabled);
        onNotice(res.message);
        await refreshServerState();
        onChanged();
      } else {
        onNotice(res.message);
      }
    } finally {
      setManualBusy(false);
    }
  };

  // Enrollment person pool
  const enrollCandidates = useMemo(() => {
    const q = enrollSearch.trim().toLowerCase();
    if (enrollCategory === 'Student') {
      return students
        .filter(s => s.status === 'Active')
        .filter(
          s =>
            !q ||
            s.nameEn.toLowerCase().includes(q) ||
            (s.nameBn || '').toLowerCase().includes(q) ||
            s.studentId.toLowerCase().includes(q) ||
            (s.rollNumber || '').toLowerCase().includes(q)
        )
        .slice(0, 60)
        .map(s => ({
          personDbId: s.id,
          personId: s.studentId,
          name: s.nameEn,
          sub: `${s.className} · ${s.sectionName} · Roll #${s.rollNumber}`,
          photoDataUrl: s.photoDataUrl,
        }));
    }
    return staff
      .filter(s => s.employmentStatus !== 'Resigned' && classifyStaffCategory(s) === enrollCategory)
      .filter(
        s =>
          !q ||
          s.name.toLowerCase().includes(q) ||
          s.employeeId.toLowerCase().includes(q) ||
          s.designation.toLowerCase().includes(q)
      )
      .map(s => ({
        personDbId: s.id,
        personId: s.employeeId,
        name: s.name,
        sub: `${s.designation} · ${s.department}`,
        photoDataUrl: s.photoDataUrl,
      }));
  }, [enrollCategory, enrollSearch, students, staff]);

  const selectedEnrollCandidate = useMemo(
    () => enrollCandidates.find(c => c.personDbId === selectedEnrollPersonId) || enrollCandidates[0] || null,
    [enrollCandidates, selectedEnrollPersonId]
  );

  const selectedEnrollmentSummary = useMemo(() => {
    if (!selectedEnrollCandidate) return undefined;
    return enrollments[`${enrollCategory}:${selectedEnrollCandidate.personDbId}`];
  }, [enrollments, enrollCategory, selectedEnrollCandidate]);

  const startEnrollmentCamera = async () => {
    stopCamera();
    try {
      await ensureFaceModelsLoaded();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (enrollVideoRef.current) {
        enrollVideoRef.current.srcObject = stream;
        await enrollVideoRef.current.play();
      }
      enrollTrackerRef.current.reset();
      setEnrollCamActive(true);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to start enrollment camera.');
    }
  };

  const captureEnrollmentSample = async () => {
    if (!enrollVideoRef.current || !enrollCamActive) return;
    // Capture a live multi-frame descriptor sample
    let latest: FrameAnalysisResult | null = null;
    for (let i = 0; i < 3; i++) {
      latest = await enrollTrackerRef.current.analyzeLiveVideoFrame(enrollVideoRef.current);
      if (latest.embedding) break;
      await new Promise(r => setTimeout(r, 120));
    }
    if (!latest) return;
    setEnrollFrameInfo(latest);
    if (!latest.embedding) {
      onNotice(latest.message || tr(lang, 'মুখ স্পষ্টভাবে ক্যামেরার সামনে ধরুন।', 'Center face clearly before capturing sample.'));
      return;
    }
    setCapturedSamples(prev => [...prev.slice(-4), latest!.embedding!]);
    playFaceAttendanceTone('success', chimeEnabled);
  };

  const handleSaveEnrollment = async () => {
    if (!selectedEnrollCandidate) return;
    if (enrollCategory === 'Student' && !guardianConsentChecked) {
      onNotice(
        tr(
          lang,
          'অপ্রাপ্তবয়স্ক শিক্ষার্থীর জন্য অভিভাবকের সম্মতি (Consent) বাধ্যতামূলক।',
          'Parental/guardian consent is mandatory for minor student enrollment.'
        )
      );
      return;
    }
    if (capturedSamples.length === 0) {
      onNotice(tr(lang, 'অন্তত ১-৩টি লাইভ ফেস স্যাম্পল ক্যাপচার করুন।', 'Capture 1 to 3 live face samples first.'));
      return;
    }
    setEnrollBusy(true);
    try {
      const res = await enrollFaceBiometric({
        category: enrollCategory,
        personDbId: selectedEnrollCandidate.personDbId,
        embeddings: capturedSamples,
        guardianConsentGranted: enrollCategory === 'Student' ? guardianConsentChecked : true,
        guardianConsentBy: guardianNameInput.trim() || currentUser.username,
        qualityScore: 90,
      });
      if (res.ok) {
        onNotice(
          tr(
            lang,
            `${selectedEnrollCandidate.name} এর এনক্রিপ্টেড বায়োমেট্রিক টেমপ্লেট সংরক্ষিত হয়েছে।`,
            `Encrypted biometric template enrolled for ${selectedEnrollCandidate.name}.`
          )
        );
        setCapturedSamples([]);
        await refreshServerState();
      } else {
        onNotice(res.error || 'Enrollment failed.');
      }
    } finally {
      setEnrollBusy(false);
    }
  };

  const handleWithdrawBiometric = async () => {
    if (!selectedEnrollCandidate) return;
    const res = await withdrawFaceBiometric({
      category: enrollCategory,
      personDbId: selectedEnrollCandidate.personDbId,
      reason: 'Withdrawn from privacy console',
    });
    if (res.ok) {
      onNotice(tr(lang, 'বায়োমেট্রিক ডাটা স্থায়ীভাবে মুছে ফেলা হয়েছে।', 'Biometric data permanently deleted.'));
      await refreshServerState();
    } else {
      onNotice(res.error || 'Delete failed.');
    }
  };

  const handleOptOutAlternative = async (alt: 'qr' | 'manual' | 'none') => {
    if (!selectedEnrollCandidate) return;
    const res = await updateFaceConsent({
      category: enrollCategory,
      personDbId: selectedEnrollCandidate.personDbId,
      guardianConsentGranted: alt === 'none' ? guardianConsentChecked : false,
      guardianConsentBy: guardianNameInput.trim() || currentUser.username,
      nonBiometricAlternative: alt,
    });
    if (res.ok) {
      onNotice(
        alt === 'none'
          ? tr(lang, 'সম্মতি আপডেট হয়েছে।', 'Consent preference updated.')
          : tr(lang, `বিকল্প হাজিরা (${alt.toUpperCase()}) সক্রিয় ও বায়োমেট্রিক বাতিল হয়েছে।`, `Opted into ${alt.toUpperCase()} alternative.`)
      );
      await refreshServerState();
    } else {
      onNotice(res.error || 'Consent update failed.');
    }
  };

  const handleSaveManualCorrection = async () => {
    if (!correctModalRecord || correctReason.trim().length < 3) {
      onNotice(tr(lang, 'সংশোধনের কারণ লিখুন (কমপক্ষে ৩ অক্ষর)।', 'Enter correction reason (min 3 chars).'));
      return;
    }
    const res = await manualCorrectFaceAttendance({
      date: correctModalRecord.date,
      category: correctModalRecord.category,
      personDbId: correctModalRecord.personDbId,
      status: correctStatus,
      reason: correctReason.trim(),
    });
    if (res.ok) {
      onNotice(tr(lang, 'হাজিরা সংশোধন ও অডিট লগ সংরক্ষিত হয়েছে।', 'Attendance correction saved & audited.'));
      setCorrectModalRecord(null);
      setCorrectReason('');
      await refreshServerState();
      if (adminView === 'reports') await loadReports();
      onChanged();
    } else {
      onNotice(res.error || 'Correction failed.');
    }
  };

  const kioskFrameClasses =
    visualState === 'GREEN'
      ? 'border-emerald-500 ring-2 ring-emerald-500/30'
      : visualState === 'YELLOW'
      ? 'border-amber-400 ring-2 ring-amber-400/25'
      : visualState === 'RED'
      ? 'border-rose-500 ring-2 ring-rose-500/30'
      : 'border-sky-500 ring-2 ring-sky-500/25';

  const statusBannerClasses =
    visualState === 'GREEN'
      ? 'bg-emerald-600 text-white border-emerald-700'
      : visualState === 'YELLOW'
      ? 'bg-amber-500 text-slate-950 border-amber-600'
      : visualState === 'RED'
      ? 'bg-rose-600 text-white border-rose-700'
      : 'bg-sky-600 text-white border-sky-700';

  return (
    <div className="space-y-4">
      {/* Header + Sub-tabs */}
      <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#145343]/10 dark:bg-emerald-950/60 border border-[#145343]/20 dark:border-emerald-700/40 flex items-center justify-center text-[#145343] dark:text-emerald-400 shrink-0">
            <ScanFace className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <span>{tr(lang, 'IDSC AI ফেস রিকগনিশন হাজিরা সিস্টেম', 'IDSC AI Face Recognition Attendance')}</span>
            </h3>
            <p className="text-xs text-stone-500 dark:text-slate-400">
              {tr(
                lang,
                `লোকাল নিউরাল মডেল (${modelLoaded ? modelBackend.toUpperCase() : modelLoading ? 'Loading…' : 'Ready'}) · এনক্রিপ্টেড টেমপ্লেট: ${formatNum(indexedTemplatesCount, lang)}টি`,
                `Local Neural Engine (${modelLoaded ? modelBackend.toUpperCase() : modelLoading ? 'Loading…' : 'Ready'}) · Encrypted Templates: ${indexedTemplatesCount}`
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-xs">
            {([
              ['kiosk', Camera, tr(lang, 'লাইভ কিয়স্ক', 'Live Kiosk')],
              ['enroll', UserPlus, tr(lang, 'এনরোলমেন্ট ও সম্মতি', 'Enrollment & Privacy')],
              ['admin', BarChart3, tr(lang, 'অ্যাডমিন ও রিপোর্ট', 'Admin & Reports')],
            ] as const).map(([key, Icon, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  if (key !== 'kiosk') stopCamera();
                  setSubTab(key);
                }}
                className={`px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 whitespace-nowrap transition ${
                  subTab === key
                    ? 'bg-[#145343] text-white'
                    : 'text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleToggleChime()}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${
              chimeEnabled
                ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                : 'border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 text-stone-500'
            }`}
            title={tr(lang, 'সাউন্ড অ্যালার্ট টগল', 'Toggle confirmation chime')}
          >
            {chimeEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{chimeEnabled ? tr(lang, 'সাউন্ড চালু', 'Chime On') : tr(lang, 'মিউট', 'Muted')}</span>
          </button>
        </div>
      </div>

      {/* Authorization Gate Banner if not authenticated on backend */}
      {!hasServerToken && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/30 p-3.5 text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-semibold">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                {tr(
                  lang,
                  'বায়োমেট্রিক টেমপ্লেট সুরক্ষিত রাখতে অ্যাডমিন বা অনুমোদিত অপারেটর সেশন প্রয়োজন।',
                  'Server-side RBAC session required before enrolling or recording biometric attendance.'
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenCloudLogin}
              className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-bold flex items-center gap-1.5"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{tr(lang, 'অ্যাডমিন ক্লাউড লগইন', 'Cloud Admin Login')}</span>
            </button>
          </div>
          <form onSubmit={e => void handleOperatorLogin(e)} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={opUsername}
              onChange={e => setOpUsername(e.target.value)}
              placeholder={tr(lang, 'অপারেটর ইউজারনেম', 'Operator username')}
              className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <input
              type="password"
              value={opPassword}
              onChange={e => setOpPassword(e.target.value)}
              placeholder={tr(lang, 'পাসওয়ার্ড', 'Password')}
              className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <button
              type="submit"
              disabled={opAuthBusy || !opUsername.trim() || !opPassword}
              className="px-3 py-1.5 rounded-lg bg-stone-900 dark:bg-slate-700 text-white font-semibold disabled:opacity-50 flex items-center gap-1"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{tr(lang, 'স্টেশন লগইন', 'Operator Sign In')}</span>
            </button>
          </form>
        </div>
      )}

      {modelError && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{modelError}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: LIVE FACE RECOGNITION KIOSK                                    */}
      {/* ===================================================================== */}
      {subTab === 'kiosk' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Left: Large Camera Preview + Face Guide + Visual State Strip */}
          <div className="lg:col-span-7 flex flex-col gap-3">
            {/* Color-coded State Indicator Bar (BLUE / YELLOW / GREEN / RED) */}
            <div className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-bold transition-colors ${statusBannerClasses}`}>
              <div className="flex items-center gap-2 min-w-0">
                {visualState === 'GREEN' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : visualState === 'RED' ? (
                  <XCircle className="w-4 h-4 shrink-0" />
                ) : visualState === 'YELLOW' ? (
                  <Activity className="w-4 h-4 shrink-0" />
                ) : (
                  <Camera className="w-4 h-4 shrink-0" />
                )}
                <span className="truncate">{statusHeadline}</span>
              </div>
              <span className="font-mono text-[11px] uppercase px-2 py-0.5 rounded bg-black/20 shrink-0">
                {visualState === 'GREEN'
                  ? 'SUCCESS'
                  : visualState === 'YELLOW'
                  ? 'PROCESSING'
                  : visualState === 'RED'
                  ? 'FAILED'
                  : 'READY'}
              </span>
            </div>

            {/* Camera Controls Strip */}
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                {cameraState !== 'active' ? (
                  <button
                    type="button"
                    onClick={() => void startKioskCamera()}
                    className="px-3 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'ক্যামেরা চালু করুন', 'Start Camera')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5"
                  >
                    <CameraOff className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'বন্ধ করুন', 'Stop')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const next = facingMode === 'user' ? 'environment' : 'user';
                    setFacingMode(next);
                    if (cameraState === 'active') void startKioskCamera(next);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 font-semibold flex items-center gap-1"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{facingMode === 'user' ? tr(lang, 'ফ্রন্ট', 'Front') : tr(lang, 'ব্যাক', 'Rear')}</span>
                </button>

                {cameraState === 'active' && !autoScanEnabled && (
                  <button
                    type="button"
                    onClick={() => void handleManualSnapshotScan()}
                    className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold flex items-center gap-1"
                  >
                    <ScanFace className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'এখনই যাচাই করুন', 'Capture & Verify')}</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={categoryFilter}
                  onChange={e => setCategoryFilter(e.target.value as FacePersonCategory | 'Auto')}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                >
                  <option value="Auto">{tr(lang, 'সব ক্যাটাগরি (Auto)', 'All Categories (Auto)')}</option>
                  <option value="Student">{tr(lang, 'শিক্ষার্থী', 'Student')}</option>
                  <option value="Teacher">{tr(lang, 'শিক্ষক', 'Teacher')}</option>
                  <option value="Staff">{tr(lang, 'স্টাফ', 'Staff')}</option>
                </select>

                <div className="flex items-center p-0.5 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setAttendanceAction('check_in')}
                    className={`px-2 py-1 rounded text-[11px] font-bold ${
                      attendanceAction === 'check_in' ? 'bg-[#145343] text-white' : 'text-stone-600 dark:text-slate-300'
                    }`}
                  >
                    {tr(lang, 'চেক-ইন', 'Check-In')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttendanceAction('check_out')}
                    className={`px-2 py-1 rounded text-[11px] font-bold ${
                      attendanceAction === 'check_out' ? 'bg-amber-600 text-white' : 'text-stone-600 dark:text-slate-300'
                    }`}
                  >
                    {tr(lang, 'চেক-আউট', 'Check-Out')}
                  </button>
                </div>

                <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-600 dark:text-slate-300 px-1.5">
                  <input
                    type="checkbox"
                    checked={autoScanEnabled}
                    onChange={e => setAutoScanEnabled(e.target.checked)}
                    className="rounded border-stone-300"
                  />
                  <span>{tr(lang, 'অটো স্ক্যান', 'Auto')}</span>
                </label>
              </div>
            </div>

            {/* Responsive Camera Viewport + Face Positioning Oval + Bounding Box */}
            <div className={`relative rounded-2xl overflow-hidden border-2 bg-slate-950 aspect-[4/3] w-full transition-colors ${kioskFrameClasses}`}>
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover ${facingMode === 'user' ? 'scale-x-[-1]' : ''}`}
              />

              {/* Face Positioning Guide Oval */}
              {cameraState === 'active' && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div
                    className={`w-48 h-60 sm:w-56 sm:h-72 rounded-[999px] border-2 border-dashed transition-colors ${
                      visualState === 'GREEN'
                        ? 'border-emerald-400'
                        : visualState === 'RED'
                        ? 'border-rose-400'
                        : visualState === 'YELLOW'
                        ? 'border-amber-300'
                        : 'border-sky-300/80'
                    }`}
                  />
                </div>
              )}

              {/* Live Detected Face Bounding Box */}
              {cameraState === 'active' && lastFrameInfo?.box && (
                <div
                  className={`pointer-events-none absolute border-2 rounded-lg transition-all duration-100 ${
                    visualState === 'GREEN'
                      ? 'border-emerald-400'
                      : visualState === 'RED'
                      ? 'border-rose-400'
                      : 'border-amber-300'
                  }`}
                  style={{
                    left: `${(facingMode === 'user' ? 1 - lastFrameInfo.box.x - lastFrameInfo.box.width : lastFrameInfo.box.x) * 100}%`,
                    top: `${lastFrameInfo.box.y * 100}%`,
                    width: `${lastFrameInfo.box.width * 100}%`,
                    height: `${lastFrameInfo.box.height * 100}%`,
                  }}
                />
              )}

              {cameraState !== 'active' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white bg-slate-950/90 space-y-3">
                  <ScanFace className="w-12 h-12 text-sky-400" />
                  <div className="text-sm font-bold">
                    {cameraState === 'starting'
                      ? tr(lang, 'ক্যামেরা ও বায়োমেট্রিক ইঞ্জিন প্রস্তুত হচ্ছে…', 'Initializing camera & neural engine…')
                      : cameraErrorMsg || tr(lang, 'লাইভ ফেস হাজিরার জন্য ক্যামেরা চালু করুন', 'Start camera for live facial attendance')}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void startKioskCamera()}
                      className="px-4 py-2 rounded-xl bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Camera className="w-4 h-4" />
                      <span>{tr(lang, 'ক্যামেরা চালু করুন', 'Activate Camera')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualFallbackOpen(true)}
                      className="px-4 py-2 rounded-xl border border-slate-600 text-slate-200 hover:bg-slate-800 text-xs font-semibold"
                    >
                      {tr(lang, 'ম্যানুয়াল হাজিরা দিন', 'Safe Manual Fallback')}
                    </button>
                  </div>
                </div>
              )}

              {/* Bottom Telemetry Strip */}
              {cameraState === 'active' && lastFrameInfo && (
                <div className="absolute bottom-0 inset-x-0 bg-slate-950/80 backdrop-blur-xs text-slate-100 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                  <div className="flex items-center gap-3">
                    <span>Detect: {lastFrameInfo.liveness.detectMs}ms</span>
                    {lastFrameInfo.liveness.embedMs > 0 && <span>Embed: {lastFrameInfo.liveness.embedMs}ms</span>}
                    <span>Light: {lastFrameInfo.liveness.brightnessScore}</span>
                    <span>
                      Liveness: {(lastFrameInfo.liveness.livenessScore * 100).toFixed(0)}%{' '}
                      {lastFrameInfo.liveness.blinkDetected ? '(Blink OK)' : ''}
                    </span>
                  </div>
                  <span>{lastFrameInfo.liveness.hint}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right: Recognition Result Card + Error / Manual Fallback + Quick Stats */}
          <div className="lg:col-span-5 flex flex-col gap-3">
            {/* Large Attendance Success Notification Card */}
            {verifiedSuccessCard ? (
              <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-50/90 dark:bg-emerald-950/40 p-4 space-y-3 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-bold text-sm">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>
                      {verifiedSuccessCard.action === 'check_out'
                        ? tr(lang, 'চেক-আউট সফল', 'CHECK-OUT SUCCESSFUL')
                        : tr(lang, 'উপস্থিতি সফল (ATTENDANCE SUCCESSFUL)', 'ATTENDANCE SUCCESSFUL')}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-bold uppercase font-mono">
                    {verifiedSuccessCard.record.status}
                  </span>
                </div>

                <div className="flex items-start gap-3.5 bg-white dark:bg-[#141a20] rounded-xl p-3 border border-emerald-200 dark:border-emerald-800/60">
                  {verifiedSuccessCard.record.photoDataUrl ? (
                    <img
                      src={verifiedSuccessCard.record.photoDataUrl}
                      alt={verifiedSuccessCard.record.nameEn}
                      className="w-16 h-20 rounded-xl object-cover object-top border border-emerald-200 dark:border-emerald-700 shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-20 rounded-xl bg-[#145343] text-white flex items-center justify-center text-xl font-bold shrink-0">
                      {(verifiedSuccessCard.record.nameEn || 'U')[0]}
                    </div>
                  )}

                  <div className="flex-1 min-w-0 text-xs space-y-1">
                    <div className="text-base font-bold text-stone-900 dark:text-white truncate">
                      {verifiedSuccessCard.record.nameEn}
                    </div>
                    {verifiedSuccessCard.record.nameBn && (
                      <div className="text-stone-500 dark:text-slate-400 truncate">
                        {verifiedSuccessCard.record.nameBn}
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 text-[11px]">
                      <div>
                        <span className="text-stone-400">ID:</span>{' '}
                        <strong className="font-mono">{verifiedSuccessCard.record.personId}</strong>
                      </div>
                      <div>
                        <span className="text-stone-400">Category:</span>{' '}
                        <strong>{verifiedSuccessCard.record.category}</strong>
                      </div>
                      {verifiedSuccessCard.record.className && (
                        <div>
                          <span className="text-stone-400">Class:</span>{' '}
                          <strong>{verifiedSuccessCard.record.className}</strong>
                        </div>
                      )}
                      {verifiedSuccessCard.record.sectionName && (
                        <div>
                          <span className="text-stone-400">Section:</span>{' '}
                          <strong>{verifiedSuccessCard.record.sectionName}</strong>
                        </div>
                      )}
                      {verifiedSuccessCard.record.rollNumber && (
                        <div>
                          <span className="text-stone-400">Roll:</span>{' '}
                          <strong className="font-mono">#{verifiedSuccessCard.record.rollNumber}</strong>
                        </div>
                      )}
                      {verifiedSuccessCard.record.designation && (
                        <div className="col-span-2 truncate">
                          <span className="text-stone-400">Designation:</span>{' '}
                          <strong>{verifiedSuccessCard.record.designation}</strong>
                        </div>
                      )}
                      <div>
                        <span className="text-stone-400">Date:</span>{' '}
                        <strong className="font-mono tabular-nums">{verifiedSuccessCard.record.date}</strong>
                      </div>
                      <div>
                        <span className="text-stone-400">Time:</span>{' '}
                        <strong className="font-mono tabular-nums">{verifiedSuccessCard.record.checkInTime}</strong>
                      </div>
                    </div>
                  </div>
                </div>

                {verifiedSuccessCard.metrics && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-emerald-900 dark:text-emerald-200 px-1">
                    <span>
                      Confidence: {verifiedSuccessCard.record.confidencePct ?? '-'}%
                    </span>
                    <span>
                      Match: {verifiedSuccessCard.metrics.matchMs ?? '-'}ms · API: {verifiedSuccessCard.metrics.totalMs ?? '-'}ms
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 text-center space-y-2">
                <UserCheck className="w-8 h-8 text-[#145343] dark:text-emerald-400 mx-auto" />
                <div className="text-xs font-bold text-stone-800 dark:text-white">
                  {tr(lang, 'স্বয়ংক্রিয় ফেস ভেরিফিকেশন কার্ড', 'Automatic Verification Result')}
                </div>
                <p className="text-[11px] text-stone-500 dark:text-slate-400">
                  {tr(
                    lang,
                    'নিবন্ধিত শিক্ষার্থী, শিক্ষক বা স্টাফ ক্যামেরার সামনে দাঁড়ালে নাম, আইডি, শ্রেণি, রোল, ছবি এবং চেক-ইন সময়সহ ফলাফল এখানে প্রদর্শিত হবে।',
                    'Verified Student, Teacher, or Staff identity details and check-in time will appear here instantly.'
                  )}
                </p>
              </div>
            )}

            {/* Recognition Failure Notification */}
            {failureBanner && (
              <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="font-bold">{tr(lang, 'শনাক্তকরণ সতর্কতা', 'Verification Alert')}</div>
                  <div className="mt-0.5">{failureBanner}</div>
                </div>
              </div>
            )}

            {/* Today's Quick Attendance Snapshot */}
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-stone-900 dark:text-white">
                  {tr(lang, 'আজকের লাইভ সারাংশ', "Today's Live Summary")}
                </span>
                <button
                  type="button"
                  onClick={() => setManualFallbackOpen(o => !o)}
                  className="text-[11px] font-bold text-[#145343] dark:text-emerald-400 hover:underline"
                >
                  {manualFallbackOpen
                    ? tr(lang, 'ম্যানুয়াল লুকান', 'Hide Manual')
                    : tr(lang, 'ম্যানুয়াল বিকল্প', 'Manual Fallback')}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-2">
                  <div className="text-[10px] font-sans text-emerald-700 dark:text-emerald-300 font-semibold">
                    {tr(lang, 'উপস্থিত', 'Present')}
                  </div>
                  <div className="text-base font-bold text-emerald-800 dark:text-emerald-200">
                    {formatNum(todayStats?.totals.present ?? 0, lang)}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-2">
                  <div className="text-[10px] font-sans text-amber-700 dark:text-amber-300 font-semibold">
                    {tr(lang, 'বিলম্ব', 'Late')}
                  </div>
                  <div className="text-base font-bold text-amber-800 dark:text-amber-200">
                    {formatNum(todayStats?.totals.late ?? 0, lang)}
                  </div>
                </div>
                <div className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 p-2">
                  <div className="text-[10px] font-sans text-sky-700 dark:text-sky-300 font-semibold">
                    {tr(lang, 'শিক্ষার্থী %', 'Students %')}
                  </div>
                  <div className="text-base font-bold text-sky-800 dark:text-sky-200">
                    {formatNum(todayStats?.students.percentage ?? 0, lang)}%
                  </div>
                </div>
              </div>
            </div>

            {/* Safe Manual Attendance Fallback Drawer */}
            {manualFallbackOpen && (
              <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3.5 space-y-2.5 text-xs">
                <div className="font-bold text-stone-900 dark:text-white flex items-center justify-between">
                  <span>{tr(lang, 'নিরাপদ ম্যানুয়াল হাজিরা বিকল্প', 'Safe Manual Attendance Fallback')}</span>
                  <select
                    value={manualCat}
                    onChange={e => setManualCat(e.target.value as FacePersonCategory)}
                    className="px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-900"
                  >
                    <option value="Student">Student</option>
                    <option value="Teacher">Teacher</option>
                    <option value="Staff">Staff</option>
                  </select>
                </div>

                <input
                  type="text"
                  value={manualSearch}
                  onChange={e => setManualSearch(e.target.value)}
                  placeholder={tr(lang, 'নাম, আইডি বা রোল দিয়ে খুঁজুন…', 'Search by name, ID or roll…')}
                  className="w-full px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-900"
                />
                <input
                  type="text"
                  value={manualReason}
                  onChange={e => setManualReason(e.target.value)}
                  placeholder={tr(lang, 'বিকল্প কারণ…', 'Fallback reason…')}
                  className="w-full px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-900"
                />

                <div className="max-h-48 overflow-y-auto divide-y divide-stone-100 dark:divide-slate-800">
                  {manualCandidates.map(cand => (
                    <div key={cand.personDbId} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-stone-900 dark:text-white truncate">{cand.name}</div>
                        <div className="text-[11px] text-stone-500 truncate">
                          ID: {cand.personId} · {cand.sub}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={manualBusy}
                        onClick={() => void handleManualFallbackMark(cand.personDbId)}
                        className="px-2.5 py-1 rounded-md bg-[#145343] text-white font-semibold shrink-0 disabled:opacity-50"
                      >
                        {tr(lang, 'মার্ক', 'Mark')}
                      </button>
                    </div>
                  ))}
                  {manualCandidates.length === 0 && (
                    <div className="py-4 text-center text-stone-400">
                      {tr(lang, 'কোনো মিল পাওয়া যায়নি।', 'No matching person found.')}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: BIOMETRIC ENROLLMENT & GUARDIAN PRIVACY CONSENT                */}
      {/* ===================================================================== */}
      {subTab === 'enroll' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Left: Search & Select Student / Teacher / Staff */}
          <div className="lg:col-span-5 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="font-bold text-stone-900 dark:text-white">
                {tr(lang, 'সদস্য নির্বাচন ও বায়োমেট্রিক অবস্থা', 'Select Person & Biometric Status')}
              </div>
              <div className="flex items-center p-0.5 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
                {(['Student', 'Teacher', 'Staff'] as FacePersonCategory[]).map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setEnrollCategory(cat);
                      setSelectedEnrollPersonId('');
                      setCapturedSamples([]);
                    }}
                    className={`px-2.5 py-1 rounded font-semibold ${
                      enrollCategory === cat ? 'bg-[#145343] text-white' : 'text-stone-600 dark:text-slate-300'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={enrollSearch}
                onChange={e => setEnrollSearch(e.target.value)}
                placeholder={tr(lang, 'নাম, ID বা রোল খুঁজুন…', 'Search by name, ID or roll…')}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-900"
              />
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-stone-100 dark:divide-slate-800">
              {enrollCandidates.map(person => {
                const summary = enrollments[`${enrollCategory}:${person.personDbId}`];
                const isSelected = selectedEnrollCandidate?.personDbId === person.personDbId;
                return (
                  <button
                    key={person.personDbId}
                    type="button"
                    onClick={() => {
                      setSelectedEnrollPersonId(person.personDbId);
                      setCapturedSamples([]);
                      setGuardianConsentChecked(Boolean(summary?.guardianConsentGranted));
                      setGuardianNameInput(summary?.guardianConsentBy || '');
                    }}
                    className={`w-full text-left py-2.5 px-2.5 rounded-lg flex items-center justify-between gap-2 transition ${
                      isSelected
                        ? 'bg-[#eef5f2] dark:bg-emerald-950/40 border border-[#145343]/30'
                        : 'hover:bg-stone-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {person.photoDataUrl ? (
                        <img
                          src={person.photoDataUrl}
                          alt={person.name}
                          className="w-9 h-9 rounded-full object-cover object-top border border-stone-200 dark:border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-stone-200 dark:bg-slate-800 flex items-center justify-center font-bold shrink-0">
                          {(person.name || 'U')[0]}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-bold text-stone-900 dark:text-white truncate">{person.name}</div>
                        <div className="text-[11px] text-stone-500 truncate">
                          ID: {person.personId} · {person.sub}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                        summary?.status === 'enrolled'
                          ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                          : summary?.status === 'opted_out'
                          ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
                          : 'bg-stone-100 dark:bg-slate-800 text-stone-500'
                      }`}
                    >
                      {summary?.status === 'enrolled'
                        ? 'Enrolled'
                        : summary?.status === 'opted_out'
                        ? 'Opted Out'
                        : 'Not Enrolled'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Live Camera Multi-Angle Enrollment + Privacy / Consent Controls */}
          <div className="lg:col-span-7 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-4 text-xs">
            <div className="rounded-xl border border-sky-200 dark:border-sky-800/60 bg-sky-50/70 dark:bg-sky-950/30 p-3 text-sky-950 dark:text-sky-200 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>{tr(lang, 'বায়োমেট্রিক গোপনীয়তা ও সুরক্ষা নীতি', 'Privacy-First Biometric Protection')}</span>
              </div>
              <p className="text-[11px] opacity-90 leading-relaxed">
                {tr(
                  lang,
                  'ফেসিয়াল এনরোলমেন্ট সম্পূর্ণ ঐচ্ছিক। অপ্রাপ্তবয়স্ক শিক্ষার্থীর জন্য অভিভাবকের সম্মতি বাধ্যতামূলক। সার্ভারে মূল ছবি সংরক্ষণ না করে শুধু AES-256-GCM এনক্রিপ্টেড গাণিতিক টেমপ্লেট রাখা হয় এবং যেকোনো সময় সম্পূর্ণ মুছে ফেলা যায়।',
                  'Facial enrollment is strictly optional. Parental consent is mandatory for minor students. Only AES-256-GCM encrypted mathematical templates are stored on the server, never raw photos inside templates, with instant withdrawal deletion.'
                )}
              </p>
            </div>

            {selectedEnrollCandidate ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-100 dark:border-slate-800">
                  <div>
                    <div className="text-sm font-bold text-stone-900 dark:text-white">
                      {selectedEnrollCandidate.name}
                    </div>
                    <div className="text-[11px] text-stone-500 font-mono">
                      {enrollCategory} · ID: {selectedEnrollCandidate.personId} · {selectedEnrollCandidate.sub}
                    </div>
                  </div>

                  {selectedEnrollmentSummary?.status === 'enrolled' && (
                    <button
                      type="button"
                      onClick={() => void handleWithdrawBiometric()}
                      className="px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-bold flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'বায়োমেট্রিক মুছে ফেলুন', 'Withdraw & Wipe Data')}</span>
                    </button>
                  )}
                </div>

                {/* Guardian Consent & Non-Biometric Alternative */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3 space-y-2">
                    <label className="flex items-start gap-2 font-semibold text-stone-800 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={guardianConsentChecked}
                        onChange={e => setGuardianConsentChecked(e.target.checked)}
                        className="mt-0.5 rounded border-stone-300"
                      />
                      <span>
                        {enrollCategory === 'Student'
                          ? tr(lang, 'অভিভাবকের সম্মতি প্রাপ্ত (বাধ্যতামূলক)', 'Parental / Guardian Consent Verified (Mandatory)')
                          : tr(lang, 'ব্যক্তিগত বায়োমেট্রিক সম্মতি প্রাপ্ত', 'Staff Biometric Consent Verified')}
                      </span>
                    </label>
                    <input
                      type="text"
                      value={guardianNameInput}
                      onChange={e => setGuardianNameInput(e.target.value)}
                      placeholder={tr(lang, 'সম্মতিদানকারীর নাম / স্বাক্ষর রেফারেন্স', 'Consenting guardian / staff name')}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-900"
                    />
                  </div>

                  <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3 space-y-2">
                    <div className="font-semibold text-stone-700 dark:text-slate-300">
                      {tr(lang, 'নন-বায়োমেট্রিক বিকল্প পদ্ধতি', 'Non-Biometric Alternative')}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(['none', 'qr', 'manual'] as const).map(alt => (
                        <button
                          key={alt}
                          type="button"
                          onClick={() => void handleOptOutAlternative(alt)}
                          className={`px-2.5 py-1 rounded-md border font-semibold ${
                            (selectedEnrollmentSummary?.nonBiometricAlternative || 'none') === alt
                              ? 'bg-[#145343] text-white border-[#145343]'
                              : 'border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 text-stone-600 dark:text-slate-300'
                          }`}
                        >
                          {alt === 'none'
                            ? tr(lang, 'ফেস সক্রিয়', 'Face Active')
                            : alt === 'qr'
                            ? 'QR Card Only'
                            : 'Manual Only'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Live Enrollment Camera Capture */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                  <div className="relative rounded-xl overflow-hidden border border-stone-300 dark:border-slate-700 bg-slate-950 aspect-[4/3]">
                    <video ref={enrollVideoRef} playsInline muted className="w-full h-full object-cover scale-x-[-1]" />
                    {!enrollCamActive && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-white text-center space-y-2">
                        <Camera className="w-8 h-8 text-sky-400" />
                        <button
                          type="button"
                          onClick={() => void startEnrollmentCamera()}
                          className="px-3.5 py-1.5 rounded-lg bg-[#145343] text-white font-bold"
                        >
                          {tr(lang, 'এনরোলমেন্ট ক্যামেরা চালু করুন', 'Start Enrollment Camera')}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="space-y-3">
                    <div className="text-[11px] text-stone-600 dark:text-slate-300 leading-relaxed">
                      {tr(
                        lang,
                        'উচ্চ নির্ভুলতার জন্য লাইভ ক্যামেরা থেকে ১-৩টি ভিন্ন অ্যাঙ্গেলের ফেস ফিচার স্যাম্পল ক্যাপচার করুন (সরাসরি ছবি আপলোড করে এনরোল করা অনুমোদিত নয়)।',
                        'Capture 1–3 live camera feature samples (front & slight angles) for accurate multi-angle matching. Static file uploads are blocked.'
                      )}
                    </div>

                    {enrollFrameInfo && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-stone-100 dark:bg-slate-800 text-[11px]">
                        {enrollFrameInfo.message}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={!enrollCamActive}
                        onClick={() => void captureEnrollmentSample()}
                        className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold disabled:opacity-50 flex items-center gap-1.5"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>
                          {tr(
                            lang,
                            `লাইভ স্যাম্পল ক্যাপচার (${formatNum(capturedSamples.length, lang)}/3)`,
                            `Capture Sample (${capturedSamples.length}/3)`
                          )}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={enrollBusy || capturedSamples.length === 0}
                        onClick={() => void handleSaveEnrollment()}
                        className="px-3.5 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold disabled:opacity-50 flex items-center gap-1.5"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{enrollBusy ? tr(lang, 'সংরক্ষণ হচ্ছে…', 'Saving…') : tr(lang, 'এনরোল সেভ করুন', 'Save Encrypted Template')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-stone-400">
                {tr(lang, 'বাম তালিকা থেকে একজন সদস্য নির্বাচন করুন।', 'Select a member from the left list.')}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: ADMIN CONTROL PANEL, REPORTS, FAILURES & AUDIT                 */}
      {/* ===================================================================== */}
      {subTab === 'admin' && (
        <div className="space-y-4 text-xs">
          {/* Today's KPI Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 font-mono tabular-nums">
            {[
              { lbl: tr(lang, 'আজ উপস্থিত', 'Present Today'), val: formatNum(todayStats?.totals.present ?? 0, lang), cls: 'text-emerald-700 dark:text-emerald-400' },
              { lbl: tr(lang, 'বিলম্ব (Late)', 'Late Today'), val: formatNum(todayStats?.totals.late ?? 0, lang), cls: 'text-amber-600 dark:text-amber-400' },
              { lbl: tr(lang, 'অনুপস্থিত', 'Absent Count'), val: formatNum(todayStats?.totals.absent ?? 0, lang), cls: 'text-rose-600 dark:text-rose-400' },
              { lbl: tr(lang, 'চেক-আউট', 'Checked Out'), val: formatNum(todayStats?.totals.checkedOut ?? 0, lang), cls: 'text-sky-700 dark:text-sky-400' },
              { lbl: tr(lang, 'শিক্ষার্থী %', 'Student %'), val: `${formatNum(todayStats?.students.percentage ?? 0, lang)}%`, cls: 'text-[#145343] dark:text-emerald-300' },
              { lbl: tr(lang, 'শিক্ষক %', 'Teacher %'), val: `${formatNum(todayStats?.teachers.percentage ?? 0, lang)}%`, cls: 'text-[#145343] dark:text-emerald-300' },
              { lbl: tr(lang, 'ব্যর্থ লগ', 'Failure Logs'), val: formatNum(failureLogs.length, lang), cls: 'text-rose-600 dark:text-rose-400' },
            ].map(item => (
              <div key={item.lbl} className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] px-3 py-2.5">
                <div className="font-sans text-[11px] font-medium text-stone-500 dark:text-slate-400 truncate">{item.lbl}</div>
                <div className={`text-lg font-bold mt-0.5 ${item.cls}`}>{item.val}</div>
              </div>
            ))}
          </div>

          {/* Admin View Switcher */}
          <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 w-fit">
            {([
              ['live', Clock, tr(lang, 'লাইভ মনিটরিং', 'Live Feed')],
              ['reports', FileSpreadsheet, tr(lang, 'রিপোর্ট ও এক্সপোর্ট', 'Reports & Export')],
              ['failures', AlertTriangle, tr(lang, 'ব্যর্থতার লগ', 'Failure Logs')],
              ['audit', Lock, tr(lang, 'বায়োমেট্রিক অডিট', 'Audit Logs')],
              ['settings', SlidersHorizontal, tr(lang, 'ইঞ্জিন সেটিংস ও বেঞ্চমার্ক', 'Settings & Benchmark')],
            ] as const).map(([key, Icon, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setAdminView(key)}
                className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 ${
                  adminView === key
                    ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                    : 'text-stone-600 dark:text-slate-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/* LIVE MONITORING */}
          {adminView === 'live' && (
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-stone-900 dark:text-white">
                  {tr(lang, 'আজকের লাইভ ফেস হাজিরা ফিড', "Today's Live Face Attendance Feed")}
                </span>
                <button
                  type="button"
                  onClick={() => void refreshServerState()}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'রিফ্রেশ', 'Refresh')}</span>
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="p-2">Category</th>
                      <th className="p-2">ID</th>
                      <th className="p-2">Name</th>
                      <th className="p-2">Class / Role</th>
                      <th className="p-2">Status</th>
                      <th className="p-2">Check-In</th>
                      <th className="p-2">Check-Out</th>
                      <th className="p-2 text-right">Match / Conf</th>
                      <th className="p-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {todayRecords.map(rec => (
                      <tr key={rec.id}>
                        <td className="p-2 font-semibold">{rec.category}</td>
                        <td className="p-2 font-mono">{rec.personId}</td>
                        <td className="p-2 font-semibold">{rec.nameEn}</td>
                        <td className="p-2 text-stone-500">
                          {rec.className ? `${rec.className} (${rec.sectionName})` : rec.designation || rec.department}
                        </td>
                        <td className="p-2">
                          <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold">
                            {rec.status}
                          </span>
                        </td>
                        <td className="p-2 font-mono tabular-nums">{rec.checkInTime}</td>
                        <td className="p-2 font-mono tabular-nums">{rec.checkOutTime || '-'}</td>
                        <td className="p-2 text-right font-mono tabular-nums">
                          {rec.confidencePct ? `${rec.confidencePct}%` : 'Manual'}
                          {rec.matchMs !== undefined ? ` · ${rec.matchMs}ms` : ''}
                        </td>
                        <td className="p-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setCorrectModalRecord(rec);
                              setCorrectStatus(rec.status);
                            }}
                            className="px-2 py-1 rounded border border-stone-200 dark:border-slate-700 inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>{tr(lang, 'সংশোধন', 'Edit')}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                    {todayRecords.length === 0 && (
                      <tr>
                        <td colSpan={9} className="p-6 text-center text-stone-400">
                          {tr(lang, 'আজ এখনো কোনো ফেস চেক-ইন রেকর্ড হয়নি।', 'No biometric check-ins recorded yet today.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* REPORTS & EXPORT */}
          {adminView === 'reports' && (
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={reportPeriod}
                    onChange={e => setReportPeriod(e.target.value as 'daily' | 'weekly' | 'monthly')}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  >
                    <option value="daily">{tr(lang, 'দৈনিক', 'Daily')}</option>
                    <option value="weekly">{tr(lang, 'সাপ্তাহিক', 'Weekly')}</option>
                    <option value="monthly">{tr(lang, 'মাসিক', 'Monthly')}</option>
                  </select>
                  {reportPeriod === 'monthly' ? (
                    <input
                      type="month"
                      value={reportMonth}
                      onChange={e => setReportMonth(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  ) : (
                    <input
                      type="date"
                      value={reportDate}
                      onChange={e => setReportDate(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  )}
                  <select
                    value={reportCat}
                    onChange={e => setReportCat(e.target.value as 'All' | FacePersonCategory)}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="All">All Categories</option>
                    <option value="Student">Student</option>
                    <option value="Teacher">Teacher</option>
                    <option value="Staff">Staff</option>
                  </select>
                  <select
                    value={reportClass}
                    onChange={e => setReportClass(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="">All Classes</option>
                    {classes.map(c => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={reportSearch}
                    onChange={e => setReportSearch(e.target.value)}
                    placeholder="ID / Name / Section…"
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => void loadReports()}
                    className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold"
                  >
                    {tr(lang, 'লোড', 'Apply')}
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToExcel(
                        `Face_Attendance_${reportPeriod}_${reportPeriod === 'monthly' ? reportMonth : reportDate}`,
                        'FaceAttendance',
                        ['Date', 'Category', 'ID', 'Name', 'Class/Role', 'Section', 'Status', 'Check-In', 'Check-Out', 'Method', 'Confidence %'],
                        reportRecords.map(r => [
                          r.date,
                          r.category,
                          r.personId,
                          r.nameEn,
                          r.className || r.designation || '-',
                          r.sectionName || r.department || '-',
                          r.status,
                          r.checkInTime,
                          r.checkOutTime || '-',
                          r.captureMethod,
                          r.confidencePct ?? '-',
                        ])
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> Excel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportRowsToPdf({
                        fileName: `Face_Attendance_${reportPeriod}`,
                        title: `IDSC Face Attendance Report (${reportPeriod.toUpperCase()})`,
                        subtitle: `Records: ${reportRecords.length} · Present: ${reportSummary?.present ?? 0} · Late: ${reportSummary?.late ?? 0}`,
                        headers: ['Date', 'Cat', 'ID', 'Name', 'Class/Role', 'Status', 'In', 'Out'],
                        rows: reportRecords.map(r => [
                          r.date,
                          r.category,
                          r.personId,
                          r.nameEn,
                          r.className ? `${r.className}-${r.sectionName}` : r.designation || '-',
                          r.status,
                          r.checkInTime,
                          r.checkOutTime || '-',
                        ]),
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-[#145343] text-white font-semibold flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> PDF
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[380px]">
                <table className="w-full text-left">
                  <thead className="sticky top-0 bg-stone-50 dark:bg-slate-900">
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="p-2">Date</th>
                      <th className="p-2">Cat</th>
                      <th className="p-2">ID</th>
                      <th className="p-2">Name</th>
                      <th className="p-2">Class/Role</th>
                      <th className="p-2">Status</th>
                      <th className="p-2">In</th>
                      <th className="p-2">Out</th>
                      <th className="p-2">Confidence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {reportRecords.map(r => (
                      <tr key={r.id}>
                        <td className="p-2 font-mono tabular-nums">{r.date}</td>
                        <td className="p-2">{r.category}</td>
                        <td className="p-2 font-mono">{r.personId}</td>
                        <td className="p-2 font-semibold">{r.nameEn}</td>
                        <td className="p-2 text-stone-500">
                          {r.className ? `${r.className} (${r.sectionName})` : r.designation || '-'}
                        </td>
                        <td className="p-2 font-bold">{r.status}</td>
                        <td className="p-2 font-mono tabular-nums">{r.checkInTime}</td>
                        <td className="p-2 font-mono tabular-nums">{r.checkOutTime || '-'}</td>
                        <td className="p-2 font-mono tabular-nums">{r.confidencePct ? `${r.confidencePct}%` : 'Manual'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* FAILURE LOGS */}
          {adminView === 'failures' && (
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-2.5">
              <div className="font-bold text-stone-900 dark:text-white">
                {tr(lang, 'শনাক্তকরণ ব্যর্থতা ও অ্যান্টি-স্পুফিং লগ', 'Recognition Failures & Anti-Spoofing Logs')}
              </div>
              <div className="overflow-x-auto max-h-[380px]">
                <table className="w-full text-left">
                  <thead className="sticky top-0 bg-stone-50 dark:bg-slate-900">
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="p-2">Time</th>
                      <th className="p-2">Reason</th>
                      <th className="p-2">Message</th>
                      <th className="p-2">Metrics</th>
                      <th className="p-2">Operator</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {failureLogs.map(f => (
                      <tr key={f.id}>
                        <td className="p-2 font-mono tabular-nums whitespace-nowrap">{f.timestamp.slice(11, 19)}</td>
                        <td className="p-2 font-mono font-bold text-rose-600 dark:text-rose-400">{f.reason}</td>
                        <td className="p-2">{f.message}</td>
                        <td className="p-2 font-mono text-[11px] text-stone-500">
                          {f.confidencePct !== undefined ? `Conf:${f.confidencePct}% ` : ''}
                          {f.spoofRiskScore !== undefined ? `Spoof:${f.spoofRiskScore}` : ''}
                        </td>
                        <td className="p-2 font-mono">{f.actor}</td>
                      </tr>
                    ))}
                    {failureLogs.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-stone-400">
                          {tr(lang, 'কোনো ব্যর্থতার লগ নেই।', 'No failure logs recorded today.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* BIOMETRIC AUDIT LOGS */}
          {adminView === 'audit' && (
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-2.5">
              <div className="font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                <Eye className="w-4 h-4 text-[#145343]" />
                <span>{tr(lang, 'বায়োমেট্রিক ডেটা অ্যাক্সেস অডিট ট্রেইল', 'Biometric Access & Consent Audit Trail')}</span>
              </div>
              <div className="overflow-x-auto max-h-[380px]">
                <table className="w-full text-left">
                  <thead className="sticky top-0 bg-stone-50 dark:bg-slate-900">
                    <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="p-2">Timestamp</th>
                      <th className="p-2">Actor</th>
                      <th className="p-2">Action</th>
                      <th className="p-2">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {auditLogs.map(a => (
                      <tr key={a.id}>
                        <td className="p-2 font-mono tabular-nums whitespace-nowrap">{a.timestamp.slice(0, 19).replace('T', ' ')}</td>
                        <td className="p-2 font-mono">{a.actor} ({a.role})</td>
                        <td className="p-2 font-mono font-semibold">{a.action}</td>
                        <td className="p-2">{a.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SETTINGS & SERVER BENCHMARK */}
          {adminView === 'settings' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {faceSettings && (
                <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
                  <div className="font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                    <Settings className="w-4 h-4 text-[#145343]" />
                    <span>{tr(lang, 'বায়োমেট্রিক থ্রেশহোল্ড ও সুরক্ষা সেটিংস', 'Biometric Thresholds & Retention Policy')}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-stone-500 font-semibold">Euclidean Threshold (0.40–0.65)</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0.40"
                        max="0.65"
                        value={faceSettings.euclideanThreshold}
                        onChange={e =>
                          setFaceSettings({ ...faceSettings, euclideanThreshold: Number(e.target.value) })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-stone-500 font-semibold">Retention Days (30–1825)</span>
                      <input
                        type="number"
                        min="30"
                        max="1825"
                        value={faceSettings.retentionDays}
                        onChange={e =>
                          setFaceSettings({ ...faceSettings, retentionDays: Number(e.target.value) })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-stone-500 font-semibold">Scan Cooldown (ms)</span>
                      <input
                        type="number"
                        min="1500"
                        max="15000"
                        step="500"
                        value={faceSettings.cooldownMs}
                        onChange={e =>
                          setFaceSettings({ ...faceSettings, cooldownMs: Number(e.target.value) })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                    </label>
                    <label className="flex items-center gap-2 pt-4 font-semibold">
                      <input
                        type="checkbox"
                        checked={faceSettings.requireLiveness}
                        onChange={e =>
                          setFaceSettings({ ...faceSettings, requireLiveness: e.target.checked })
                        }
                      />
                      <span>Require Live Anti-Spoofing</span>
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await saveFaceSystemSettings(faceSettings);
                      onNotice(res.ok ? 'Biometric settings saved.' : res.error || 'Save failed.');
                    }}
                    className="px-4 py-2 rounded-lg bg-[#145343] text-white font-bold"
                  >
                    {tr(lang, 'সেটিংস সংরক্ষণ করুন', 'Save Biometric Policy')}
                  </button>
                </div>
              )}

              <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
                <div className="font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                  <Gauge className="w-4 h-4 text-[#145343]" />
                  <span>{tr(lang, 'লাইভ পারফরম্যান্স বেঞ্চমার্ক', 'Live Matching Latency Benchmark')}</span>
                </div>
                <p className="text-[11px] text-stone-500 dark:text-slate-400">
                  {tr(
                    lang,
                    '২,৫০০টি এনক্রিপ্টেড-ডিকোডেড ১২৮-ডাইমেনশন ভেক্টর ইনডেক্সে প্রকৃত সার্ভার ম্যাচিং স্পিড পরিমাপ করুন।',
                    'Measure actual server-side Float32Array vector index lookup speed across 2,500 registered 128-D templates.'
                  )}
                </p>
                <button
                  type="button"
                  disabled={benchmarkBusy}
                  onClick={async () => {
                    setBenchmarkBusy(true);
                    const res = await runFaceServerBenchmark(2500);
                    setBenchmarkBusy(false);
                    if (res.ok && res.benchmark) setBenchmarkResult(res.benchmark);
                    else onNotice(res.error || 'Benchmark failed');
                  }}
                  className="px-3.5 py-2 rounded-lg bg-stone-900 dark:bg-slate-700 text-white font-bold disabled:opacity-50"
                >
                  {benchmarkBusy ? 'Running 2,500-Template Benchmark…' : 'Run 2,500-Template Benchmark'}
                </button>
                {benchmarkResult && (
                  <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 font-mono text-[11px] space-y-1">
                    <div>Templates Scanned: {benchmarkResult.templateCount}</div>
                    <div>Average Vector Match Time: {benchmarkResult.avgMatchMs} ms</div>
                    <div>Target Verified: {benchmarkResult.matchedCorrectTarget ? 'YES' : 'NO'}</div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Manual Correction Modal */}
      {correctModalRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-700 p-5 space-y-3 text-xs">
            <div className="font-bold text-sm text-stone-900 dark:text-white">
              {tr(lang, 'হাজিরা সংশোধন (অডিটসহ)', 'Authorized Attendance Correction')}
            </div>
            <div className="text-stone-500">
              {correctModalRecord.nameEn} ({correctModalRecord.personId}) · {correctModalRecord.date}
            </div>
            <select
              value={correctStatus}
              onChange={e => setCorrectStatus(e.target.value as AttendanceStatus)}
              className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
            >
              <option value="Present">Present</option>
              <option value="Late">Late</option>
              <option value="Absent">Absent</option>
              <option value="Leave">Leave</option>
            </select>
            <input
              type="text"
              value={correctReason}
              onChange={e => setCorrectReason(e.target.value)}
              placeholder={tr(lang, 'সংশোধনের কারণ লিখুন…', 'Reason for correction…')}
              className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-900"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCorrectModalRecord(null)}
                className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700"
              >
                {tr(lang, 'বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleSaveManualCorrection()}
                className="px-3.5 py-1.5 rounded-lg bg-[#145343] text-white font-bold"
              >
                {tr(lang, 'সেভ করুন', 'Save Correction')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
