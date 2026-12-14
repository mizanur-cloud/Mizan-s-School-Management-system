import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Lock, LogIn, ShieldAlert, X } from 'lucide-react';
import { erpDb, initializeErpDatabase } from './db/erpDatabase';
import { AppState, loadStoredData, saveStoredData } from './services/storage';
import { detectAllConflicts } from './services/conflictDetector';
import { autoFixRoutine } from './services/routineGenerator';
import { syncTeacherAssignmentsToClasses } from './services/teacherSubjectSync';
import {
  saveRoutineToCloud,
  subscribeAllAdmins,
  subscribeAuditLogs,
  subscribeProxyLogs,
} from './services/rbacService';
import {
  AdminAccount,
  AuditLogEntry,
  ProxyLogEntry,
  Teacher,
  ThemeMood,
} from './types';
import { useAuth } from './context/AuthContext';
import { useViewMode } from './context/ViewModeContext';
import { WorkspaceTab } from './components/Navbar';
import { AmbientCrestBackground } from './components/AmbientCrestBackground';
import { OfflineIndicator } from './components/OfflineIndicator';
import { SmartManagementWorkspace } from './components/SmartManagementWorkspace';
import { ControlPanelView } from './components/ControlPanelView';
import { ComplianceAuditPanel } from './components/ComplianceAuditPanel';
import { LoginModal } from './components/LoginModal';
import { ErpSidebar } from './erp/components/ErpSidebar';
import { ErpTopBar } from './erp/components/ErpTopBar';
import { ErpAuthModal } from './erp/components/ErpAuthModal';
import { tr } from './erp/i18n';
import { hasModuleAccess } from './erp/security';
import {
  CertificateRecord,
  DesignTemplateRecord,
  ErpAuditLog,
  ErpGlobalSettings,
  ErpLanguage,
  ErpModuleId,
  ErpUserAccount,
  ErpUserRole,
  ExamRecord,
  ExamRoutineRecord,
  FeeCategoryRecord,
  FeePaymentRecord,
  GradingRuleConfig,
  HomeworkRecord,
  LearningEvaluationRecord,
  LearningIndicatorRecord,
  LeaveRequestRecord,
  NoticeRecord,
  QrAttendanceLogRecord,
  SalaryRecord,
  ScholarshipRecord,
  SchoolProfile,
  SeatPlanRecord,
  StaffRecord,
  StudentAttendanceRecord,
  StudentMarkEntry,
  StudentRecord,
  TeacherAttendanceRecord,
} from './erp/types';
import {
  syncAllLogsToDailyRegisters,
  syncServerAttendanceToLocal,
  syncStudentsToServer,
} from './erp/services/qrAttendanceClient';
import { ensurePreviousAnnual2026SheetSeeded } from './erp/services/examExcelAutoImportService';

// ERP Modules
import { DashboardModule } from './erp/modules/DashboardModule';
import { SchoolSettingsModule } from './erp/modules/SchoolSettingsModule';
import { StudentManagementModule } from './erp/modules/StudentManagementModule';
import { StaffManagementModule } from './erp/modules/StaffManagementModule';
import {
  AttendanceHubTab,
  AttendanceModule,
  ScannerEngineMode,
} from './erp/modules/AttendanceModule';
import { ExamManagementModule } from './erp/modules/ExamManagementModule';
import { TeacherMarkEntryPortal } from './erp/modules/TeacherMarkEntryPortal';
import { ResultsAndExcelWizardModule } from './erp/modules/ResultsAndExcelWizardModule';
import { ResultCardDesignerModule } from './erp/modules/ResultCardDesignerModule';
import {
  ExamRoutineModule,
  LiveRoutineModule,
  SeatPlanModule,
} from './erp/modules/ExamOperationsModule';
import {
  AdmitCardDesignerModule,
  IdCardDesignerModule,
} from './erp/modules/CardDesignersModule';
import { FeeManagementModule } from './erp/modules/FeeManagementModule';
import {
  AdmissionRegisterModule,
  CertificateModule,
  HomeworkModule,
  LearningTrackerModule,
  ScholarshipRegisterModule,
} from './erp/modules/AcademicRecordsModule';
import {
  BackupRestoreModule,
  DocumentCenterModule,
  NoticeBoardModule,
  ReportCenterModule,
} from './erp/modules/NoticesReportsImportBackupModule';

function getInitialRouteFromUrl(): { module?: ErpModuleId; tab?: WorkspaceTab } {
  if (typeof window === 'undefined') return {};
  const pathname = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const hash = window.location.hash.toLowerCase();
  if (
    pathname === '/control-panel' ||
    pathname === '/admin' ||
    hash === '#control-panel' ||
    hash === '#admin'
  ) {
    return { module: 'control-panel' };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const teacherId = (params.get('teacherId') || params.get('teacher') || '').trim();
    const rawTab = (params.get('tab') || '').trim();
    if (teacherId) {
      return { module: 'smart-management', tab: 'teachers' };
    }
    if (
      rawTab === 'live' ||
      rawTab === 'classes' ||
      rawTab === 'teachers' ||
      rawTab === 'master' ||
      rawTab === 'annual-plan' ||
      rawTab === 'academic-calendar'
    ) {
      return { module: 'smart-management', tab: rawTab };
    }
  } catch {
    // Ignore malformed query strings
  }
  return {};
}

export default function App() {
  const initialRoute = getInitialRouteFromUrl();
  const {
    firebaseUser,
    authReady,
    role: cloudRole,
    adminStatus: cloudAdminStatus,
    canEdit: cloudCanEdit,
    isSuperAdmin,
    displayName: cloudDisplayName,
    email: cloudEmail,
    statusAlert,
    dismissStatusAlert,
    logout: cloudLogout,
  } = useAuth();
  const { isMobileView } = useViewMode();

  const [ready, setReady] = useState(false);
  const [activeModule, setActiveModule] = useState<ErpModuleId>(() =>
    initialRoute.module || 'dashboard'
  );
  const [smartInitialTab, setSmartInitialTab] = useState<WorkspaceTab | undefined>(
    initialRoute.tab
  );
  const [attendanceInitialTab, setAttendanceInitialTab] = useState<AttendanceHubTab>('daily');
  const [attendanceScannerMode, setAttendanceScannerMode] = useState<ScannerEngineMode>('qr');
  const [attendanceNavNonce, setAttendanceNavNonce] = useState(0);
  const lastSyncedRosterSigRef = useRef<string>('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [cloudLoginOpen, setCloudLoginOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [themeMood, setThemeMood] = useState<ThemeMood>(() => {
    try {
      const savedMood = localStorage.getItem('idsc_theme_mood');
      if (savedMood === 'night' || savedMood === 'icon' || savedMood === 'classic') {
        return savedMood;
      }
      return localStorage.getItem('idsc_theme') === 'dark' ? 'night' : 'icon';
    } catch {
      return 'icon';
    }
  });

  const [currentUser, setCurrentUser] = useState<{ username: string; role: ErpUserRole }>({
    username: 'Administrator',
    role: 'admin',
  });

  // Cloud Admin & Security Audit state hosted inside ERP shell
  const [cloudAdmins, setCloudAdmins] = useState<AdminAccount[]>([]);
  const [cloudAuditLogs, setCloudAuditLogs] = useState<AuditLogEntry[]>([]);
  const [cloudProxyLogs, setCloudProxyLogs] = useState<ProxyLogEntry[]>([]);

  // Legacy routine state synced with SmartManagementWorkspace
  const [routineState, setRoutineState] = useState<AppState>(() => loadStoredData());

  // IndexedDB ERP State
  const [profile, setProfile] = useState<SchoolProfile | null>(null);
  const [settings, setSettings] = useState<ErpGlobalSettings | null>(null);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [studentAttendance, setStudentAttendance] = useState<StudentAttendanceRecord[]>([]);
  const [qrAttendanceLogs, setQrAttendanceLogs] = useState<QrAttendanceLogRecord[]>([]);
  const [teacherAttendance, setTeacherAttendance] = useState<TeacherAttendanceRecord[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestRecord[]>([]);
  const [salaryRecords, setSalaryRecords] = useState<SalaryRecord[]>([]);
  const [exams, setExams] = useState<ExamRecord[]>([]);
  const [marks, setMarks] = useState<StudentMarkEntry[]>([]);
  const [gradingRules, setGradingRules] = useState<GradingRuleConfig[]>([]);
  const [templates, setTemplates] = useState<DesignTemplateRecord[]>([]);
  const [examRoutines, setExamRoutines] = useState<ExamRoutineRecord[]>([]);
  const [seatPlans, setSeatPlans] = useState<SeatPlanRecord[]>([]);
  const [feeCategories, setFeeCategories] = useState<FeeCategoryRecord[]>([]);
  const [feePayments, setFeePayments] = useState<FeePaymentRecord[]>([]);
  const [certificates, setCertificates] = useState<CertificateRecord[]>([]);
  const [homeworks, setHomeworks] = useState<HomeworkRecord[]>([]);
  const [learningIndicators, setLearningIndicators] = useState<LearningIndicatorRecord[]>([]);
  const [learningEvaluations, setLearningEvaluations] = useState<LearningEvaluationRecord[]>([]);
  const [scholarships, setScholarships] = useState<ScholarshipRecord[]>([]);
  const [notices, setNotices] = useState<NoticeRecord[]>([]);
  const [erpUsers, setErpUsers] = useState<ErpUserAccount[]>([]);
  const [auditLogs, setAuditLogs] = useState<ErpAuditLog[]>([]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', themeMood === 'night');
    document.documentElement.dataset.themeMood = themeMood;
    try {
      localStorage.setItem('idsc_theme_mood', themeMood);
      localStorage.setItem('idsc_theme', themeMood === 'night' ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [themeMood]);

  useEffect(() => {
    if (!authReady) return;
    const unsubAdmins = subscribeAllAdmins(isSuperAdmin, setCloudAdmins);
    const unsubLogs = subscribeAuditLogs(isSuperAdmin, setCloudAuditLogs);
    const unsubProxies = subscribeProxyLogs(cloudCanEdit, setCloudProxyLogs);
    return () => {
      unsubAdmins();
      unsubLogs();
      unsubProxies();
    };
  }, [authReady, isSuperAdmin, cloudCanEdit]);

  const routineActivePeriods = useMemo(
    () => routineState.settings.periodTimings.filter(p => !p.isBreak).map(p => p.periodIndex),
    [routineState.settings.periodTimings]
  );

  const routineConflicts = useMemo(
    () =>
      detectAllConflicts(
        routineState.entries,
        routineState.teachers,
        routineState.classes,
        routineState.settings.workingDays,
        routineActivePeriods,
        routineState.subjects,
        routineState.settings
      ),
    [routineState, routineActivePeriods]
  );

  const auditErrorCount = useMemo(
    () => routineConflicts.filter(c => c.severity === 'error').length,
    [routineConflicts]
  );

  const auditWarningCount = useMemo(
    () => routineConflicts.filter(c => c.severity === 'warning').length,
    [routineConflicts]
  );

  const showNotice = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 4000);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  const reloadErpData = useCallback(async () => {
    await syncAllLogsToDailyRegisters().catch(() => 0);

    const [
      prof,
      setDoc,
      studs,
      stf,
      sAtt,
      qrAttLogs,
      tAtt,
      leaves,
      sals,
      exms,
      mrks,
      rules,
      tpls,
      exRoutines,
      sPlans,
      fCats,
      fPays,
      certs,
      hws,
      lInds,
      lEvals,
      schols,
      nots,
      usrs,
      logs,
    ] = await Promise.all([
      erpDb.schoolProfile.get('primary'),
      erpDb.erpSettings.get('primary'),
      erpDb.students.toArray(),
      erpDb.staff.toArray(),
      erpDb.studentAttendance.toArray(),
      erpDb.qrAttendanceLogs.toArray(),
      erpDb.teacherAttendance.toArray(),
      erpDb.leaveRequests.toArray(),
      erpDb.salaryRecords.toArray(),
      erpDb.exams.toArray(),
      erpDb.marks.toArray(),
      erpDb.gradingRules.toArray(),
      erpDb.designTemplates.toArray(),
      erpDb.examRoutines.toArray(),
      erpDb.seatPlans.toArray(),
      erpDb.feeCategories.toArray(),
      erpDb.feePayments.toArray(),
      erpDb.certificates.toArray(),
      erpDb.homeworks.toArray(),
      erpDb.learningIndicators.toArray(),
      erpDb.learningEvaluations.toArray(),
      erpDb.scholarships.toArray(),
      erpDb.notices.toArray(),
      erpDb.erpUsers.toArray(),
      erpDb.erpAuditLogs.orderBy('timestamp').reverse().limit(150).toArray(),
    ]);

    setProfile(prof || null);
    setSettings(setDoc || null);
    setStudents(studs);
    setStaff(stf);
    setStudentAttendance(sAtt);
    setQrAttendanceLogs(qrAttLogs);
    setTeacherAttendance(tAtt);
    setLeaveRequests(leaves);
    setSalaryRecords(sals);
    setExams(exms);
    setMarks(mrks);
    setGradingRules(rules);
    setTemplates(tpls);
    setExamRoutines(exRoutines);
    setSeatPlans(sPlans);
    setFeeCategories(fCats);
    setFeePayments(fPays);
    setCertificates(certs);
    setHomeworks(hws);
    setLearningIndicators(lInds);
    setLearningEvaluations(lEvals);
    setScholarships(schols);
    setNotices(nots);
    setErpUsers(usrs);
    setAuditLogs(logs);
    setRoutineState(loadStoredData());
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      await initializeErpDatabase();
      if (!mounted) return;
      await ensurePreviousAnnual2026SheetSeeded().catch(() => false);
      if (!mounted) return;
      await syncServerAttendanceToLocal().catch(() => false);
      if (!mounted) return;
      await reloadErpData();
      if (mounted) setReady(true);
    })();
    return () => {
      mounted = false;
    };
  }, [reloadErpData]);

  // Keep Dashboard, Students & Attendance synchronized with server students + QR/OCR scans across devices
  useEffect(() => {
    if (!ready) return;
    if (activeModule !== 'dashboard' && activeModule !== 'attendance' && activeModule !== 'students') {
      return;
    }
    let active = true;
    void syncServerAttendanceToLocal()
      .then(changed => {
        if (active && changed) {
          void reloadErpData();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [ready, activeModule, firebaseUser?.uid, reloadErpData]);

  // Automatically push local student roster to server when authenticated so other devices (e.g. Mobile) get it
  useEffect(() => {
    if (!ready || !authReady || !firebaseUser?.uid || students.length === 0) return;
    const latestUpdate = students.reduce((max, s) => (s.updatedAt > max ? s.updatedAt : max), '');
    const sig = `${firebaseUser.uid}::${students.length}::${latestUpdate}`;
    if (lastSyncedRosterSigRef.current === sig) return;
    lastSyncedRosterSigRef.current = sig;
    void syncStudentsToServer(students);
  }, [ready, authReady, firebaseUser?.uid, students]);

  const lang: ErpLanguage = settings?.language || 'bn';
  const academicYear = settings?.academicYear || '2026-2027';

  const handleToggleLanguage = async () => {
    const next: ErpLanguage = lang === 'bn' ? 'en' : 'bn';
    await erpDb.erpSettings.update('primary', { language: next });
    await reloadErpData();
  };

  const handleChangeAcademicYear = async (year: string) => {
    await erpDb.erpSettings.update('primary', { academicYear: year });
    await reloadErpData();
  };

  const handleNavigateModule = (mod: ErpModuleId) => {
    if (!hasModuleAccess(currentUser.role, mod)) {
      showNotice(tr(lang, 'এই মডিউলে আপনার প্রবেশাধিকার নেই।', 'Access restricted for current role.'));
      return;
    }
    if (mod === 'class-routine') {
      setSmartInitialTab('classes');
      setActiveModule('smart-management');
      return;
    }
    if (mod === 'qr-scanner') {
      setAttendanceInitialTab('scanner');
      setAttendanceScannerMode('qr');
      setAttendanceNavNonce(n => n + 1);
      setActiveModule('attendance');
      return;
    }
    if (mod === 'ocr-scanner') {
      setAttendanceInitialTab('scanner');
      setAttendanceScannerMode('ocr');
      setAttendanceNavNonce(n => n + 1);
      setActiveModule('attendance');
      return;
    }
    if (mod === 'face-scanner') {
      setAttendanceInitialTab('scanner');
      setAttendanceScannerMode('face');
      setAttendanceNavNonce(n => n + 1);
      setActiveModule('attendance');
      return;
    }
    if (mod === 'attendance') {
      setAttendanceInitialTab('daily');
      setAttendanceNavNonce(n => n + 1);
      setActiveModule('attendance');
      return;
    }
    if (mod === 'smart-management') {
      setSmartInitialTab(undefined);
    }
    setActiveModule(mod);
  };

  const handleLaunchSmartManagement = (tab?: WorkspaceTab) => {
    setSmartInitialTab(tab);
    setActiveModule('smart-management');
  };

  const handleAutoFixRoutineFromAudit = () => {
    if (!cloudCanEdit || !cloudEmail) {
      showNotice(tr(lang, 'অটো-ফিক্স করার জন্য Active Admin লগইন প্রয়োজন।', 'Sign in as an Active Admin to auto-fix routine.'));
      setCloudLoginOpen(true);
      return;
    }
    const result = autoFixRoutine(
      routineState.classes,
      routineState.teachers,
      routineState.settings.workingDays,
      routineState.settings.periodTimings,
      routineState.entries,
      routineState.settings,
      routineState.subjects
    );
    const nextState: AppState = { ...routineState, entries: result.entries };
    setRoutineState(nextState);
    saveStoredData(nextState);
    const actorRole: 'super_admin' | 'admin' = isSuperAdmin ? 'super_admin' : 'admin';
    void saveRoutineToCloud({
      state: nextState,
      actorEmail: cloudEmail,
      actorName: cloudDisplayName,
      actorRole,
      auditAction: 'routine_generate',
      auditSummary: 'ERP Security Audit থেকে রুটিন অটো-ফিক্স সম্পন্ন হয়েছে',
    }).catch(err => console.error('Audit auto-fix sync error:', err));
    showNotice(result.message || tr(lang, 'রুটিন অটো-ফিক্স সম্পন্ন হয়েছে।', 'Routine auto-fix complete.'));
    return result;
  };

  const handleUpdateRoutineTeachersFromAudit = (updatedTeachers: Teacher[]) => {
    if (!cloudCanEdit || !cloudEmail) {
      showNotice(tr(lang, 'পরিবর্তন সংরক্ষণের জন্য Active Admin লগইন প্রয়োজন।', 'Sign in as an Active Admin to update teachers.'));
      setCloudLoginOpen(true);
      return;
    }
    const syncedClasses = syncTeacherAssignmentsToClasses(
      routineState.classes,
      updatedTeachers,
      routineState.subjects,
      routineState.teachers
    );
    const nextState: AppState = {
      ...routineState,
      teachers: updatedTeachers,
      classes: syncedClasses,
    };
    setRoutineState(nextState);
    saveStoredData(nextState);
    const actorRole: 'super_admin' | 'admin' = isSuperAdmin ? 'super_admin' : 'admin';
    void saveRoutineToCloud({
      state: nextState,
      actorEmail: cloudEmail,
      actorName: cloudDisplayName,
      actorRole,
      auditAction: 'teacher_update',
      auditSummary: 'ERP Security Audit থেকে শিক্ষক তালিকা ও বরাদ্দ আপডেট',
    }).catch(err => console.error('Audit teacher update sync error:', err));
    showNotice(tr(lang, 'শিক্ষকের তথ্য ও বরাদ্দ আপডেট হয়েছে।', 'Teachers and assignments updated.'));
  };

  const handleOpenTeacherRoutineFromAudit = (teacherId: string) => {
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('tab', 'teachers');
        url.searchParams.set('teacherId', teacherId);
        window.history.replaceState(null, '', `${url.pathname}?${url.searchParams.toString()}${url.hash}`);
      } catch {
        // Ignore URL errors
      }
    }
    handleLaunchSmartManagement('teachers');
  };

  if (!ready || !profile || !settings) {
    return (
      <div className="min-h-screen bg-[#f5f7f6] dark:bg-[#0b0e12] flex items-center justify-center text-sm text-stone-600 dark:text-slate-300">
        {tr('bn', 'অফলাইন স্কুল ইআরপি চালু হচ্ছে...', 'Loading Offline School ERP...')}
      </div>
    );
  }

  // Preserved original Smart Routine Management System mounted inside the "Smart Routine Management" option
  if (activeModule === 'smart-management') {
    return (
      <SmartManagementWorkspace
        onExitToErp={() => {
          if (typeof window !== 'undefined') {
            try {
              const url = new URL(window.location.href);
              if (
                url.searchParams.has('tab') ||
                url.searchParams.has('teacherId') ||
                url.searchParams.has('teacher')
              ) {
                url.searchParams.delete('tab');
                url.searchParams.delete('teacherId');
                url.searchParams.delete('teacher');
                const qs = url.searchParams.toString();
                window.history.replaceState(null, '', `${url.pathname}${qs ? `?${qs}` : ''}${url.hash}`);
              }
            } catch {
              // Ignore history sync errors
            }
          }
          setRoutineState(loadStoredData());
          setActiveModule('dashboard');
        }}
        onOpenErpModule={mod => {
          setRoutineState(loadStoredData());
          setActiveModule(mod);
        }}
        initialTab={smartInitialTab}
        externalThemeMood={themeMood}
        onRoutineDataChange={setRoutineState}
        erpLanguage={lang}
      />
    );
  }

  const mobileOuterBgClass =
    themeMood === 'night'
      ? 'relative min-h-screen bg-[#050810] md:bg-[#04070d] md:py-4 md:px-4 font-sans transition-colors'
      : themeMood === 'classic'
      ? 'relative min-h-screen bg-[#e2e8f0] md:bg-slate-200/90 md:py-4 md:px-4 font-sans transition-colors'
      : 'relative min-h-screen bg-[#ede6d4] md:bg-[#e5decb] md:py-4 md:px-4 font-sans transition-colors';

  return (
    <div
      className={
        isMobileView
          ? `erp-app-shell ${mobileOuterBgClass}`
          : 'erp-app-shell relative min-h-screen flex text-stone-900 dark:text-slate-100 transition-colors'
      }
    >
      <AmbientCrestBackground contained={isMobileView} mood={themeMood} />

      <div
        className={
          isMobileView
            ? 'relative z-10 w-full md:max-w-[430px] md:mx-auto min-h-screen md:min-h-[calc(100vh-2rem)] flex flex-col text-stone-900 dark:text-slate-100 md:rounded-[2rem] md:border md:border-stone-200/90 md:dark:border-emerald-500/20 md:shadow-2xl overflow-x-clip'
            : 'relative z-10 flex-1 flex min-w-0'
        }
      >
        <ErpSidebar
          lang={lang}
          profile={profile}
          activeModule={activeModule}
          collapsed={sidebarCollapsed}
          mobileOpen={mobileMenuOpen}
          isMobileView={isMobileView}
          currentRole={currentUser.role}
          cloudRole={cloudRole}
          cloudAdminStatus={cloudAdminStatus}
          cloudCanEdit={cloudCanEdit}
          isCloudAuthenticated={Boolean(firebaseUser)}
          cloudEmail={cloudEmail}
          auditErrorCount={auditErrorCount}
          auditWarningCount={auditWarningCount}
          onSelectModule={handleNavigateModule}
          onToggleCollapse={() => setSidebarCollapsed(c => !c)}
          onCloseMobile={() => setMobileMenuOpen(false)}
          onOpenCloudLogin={() => setCloudLoginOpen(true)}
          onCloudLogout={() => {
            void cloudLogout().then(() => {
              showNotice(tr(lang, 'ক্লাউড সেশন থেকে লগআউট সম্পন্ন হয়েছে।', 'Signed out from cloud session.'));
            });
          }}
        />

        <div className="flex-1 flex flex-col min-w-0">
          <ErpTopBar
            lang={lang}
            themeMood={themeMood}
            profile={profile}
            settings={settings}
            notices={notices}
            currentUsername={currentUser.username}
            currentRole={currentUser.role}
            onToggleLanguage={handleToggleLanguage}
            onChangeThemeMood={setThemeMood}
            onChangeAcademicYear={handleChangeAcademicYear}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onNavigateModule={handleNavigateModule}
          />

          {statusAlert && (
            <div
              className={`border-b px-4 py-3 print:hidden ${
                statusAlert.type === 'blocked' || statusAlert.type === 'removed'
                  ? 'bg-rose-600 text-white border-rose-700'
                  : 'bg-amber-500 text-slate-950 border-amber-600'
              }`}
            >
              <div className="max-w-7xl mx-auto flex items-start sm:items-center justify-between gap-4 text-xs">
                <div className="flex items-start sm:items-center gap-2.5">
                  <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" />
                  <div>
                    <div className="font-bold">{statusAlert.title}</div>
                    <div className="opacity-95 mt-0.5">
                      {statusAlert.message}
                      {statusAlert.reason ? ` (${tr(lang, 'কারণ', 'Reason')}: ${statusAlert.reason})` : ''}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={dismissStatusAlert}
                  className="p-1 rounded-lg hover:bg-black/15 shrink-0"
                  aria-label="Close status notice"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <main className={`flex-1 overflow-y-auto ${isMobileView ? 'p-3' : 'p-4 sm:p-6'}`}>
            <div className="max-w-7xl mx-auto">
            {activeModule === 'dashboard' && (
              <DashboardModule
                lang={lang}
                profile={profile}
                settings={settings}
                students={students}
                staff={staff}
                attendance={studentAttendance}
                qrLogs={qrAttendanceLogs}
                feePayments={feePayments}
                exams={exams}
                notices={notices}
                routineState={routineState}
                academicYear={academicYear}
                currentUser={currentUser}
                onChanged={reloadErpData}
                onNotice={showNotice}
                onNavigateModule={handleNavigateModule}
                onLaunchSmartManagement={handleLaunchSmartManagement}
              />
            )}

            {activeModule === 'students' && (
              <StudentManagementModule
                lang={lang}
                profile={profile}
                students={students}
                classes={routineState.classes}
                academicYear={academicYear}
                currentUser={currentUser}
                onChanged={reloadErpData}
                onNotice={showNotice}
                onOpenSmartQrScanner={() => handleNavigateModule('qr-scanner')}
              />
            )}

            {activeModule === 'staff' && (
              <StaffManagementModule
                lang={lang}
                staff={staff}
                leaveRequests={leaveRequests}
                salaryRecords={salaryRecords}
                routineEntries={routineState.entries}
                currentUser={currentUser}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'attendance' && (
              <AttendanceModule
                lang={lang}
                profile={profile}
                students={students}
                staff={staff}
                classes={routineState.classes}
                periodTimings={routineState.settings.periodTimings}
                studentAttendance={studentAttendance}
                qrLogs={qrAttendanceLogs}
                teacherAttendance={teacherAttendance}
                academicYear={academicYear}
                currentUser={currentUser}
                cloudCanEdit={cloudCanEdit}
                initialTab={attendanceInitialTab}
                initialScannerMode={attendanceScannerMode}
                navigationNonce={attendanceNavNonce}
                onOpenCloudLogin={() => setCloudLoginOpen(true)}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'exams' && (
              <ExamManagementModule
                lang={lang}
                exams={exams}
                classes={routineState.classes}
                subjects={routineState.subjects}
                gradingRules={gradingRules}
                academicYear={academicYear}
                currentUser={currentUser}
                cloudCanEdit={cloudCanEdit}
                cloudEmail={cloudEmail}
                cloudDisplayName={cloudDisplayName}
                cloudUid={firebaseUser?.uid || null}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'mark-entry' && (
              <TeacherMarkEntryPortal
                lang={lang}
                exams={exams}
                students={students}
                marks={marks}
                gradingRules={gradingRules}
                routineState={routineState}
                academicYear={academicYear}
                currentUser={currentUser}
                cloudCanEdit={cloudCanEdit}
                cloudEmail={cloudEmail}
                cloudDisplayName={cloudDisplayName}
                cloudUid={firebaseUser?.uid || null}
                onChanged={reloadErpData}
                onNotice={showNotice}
                onOpenCloudLogin={() => setCloudLoginOpen(true)}
                onOpenFullResults={() => setActiveModule('results')}
              />
            )}

            {activeModule === 'results' && (
              <ResultsAndExcelWizardModule
                lang={lang}
                profile={profile}
                exams={exams}
                students={students}
                marks={marks}
                gradingRules={gradingRules}
                academicYear={academicYear}
                currentUser={currentUser}
                cloudCanEdit={cloudCanEdit}
                cloudEmail={cloudEmail}
                cloudDisplayName={cloudDisplayName}
                cloudUid={firebaseUser?.uid || null}
                onChanged={reloadErpData}
                onNotice={showNotice}
                onOpenMarkEntry={() => setActiveModule('mark-entry')}
              />
            )}

            {activeModule === 'result-designer' && (
              <ResultCardDesignerModule
                lang={lang}
                profile={profile}
                templates={templates}
                exams={exams}
                students={students}
                marks={marks}
                gradingRules={gradingRules}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'live-routine' && (
              <LiveRoutineModule
                lang={lang}
                profile={profile}
                routineState={routineState}
                onOpenFullTimetable={() => handleLaunchSmartManagement('live')}
              />
            )}

            {activeModule === 'exam-routine' && (
              <ExamRoutineModule
                lang={lang}
                profile={profile}
                exams={exams}
                examRoutines={examRoutines}
                academicYear={academicYear}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'seat-plan' && (
              <SeatPlanModule
                lang={lang}
                profile={profile}
                exams={exams}
                students={students}
                seatPlans={seatPlans}
                academicYear={academicYear}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'admit-card' && (
              <AdmitCardDesignerModule
                lang={lang}
                profile={profile}
                templates={templates}
                exams={exams}
                students={students}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'id-card' && (
              <IdCardDesignerModule
                lang={lang}
                profile={profile}
                templates={templates}
                students={students}
                staff={staff}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'fees' && (
              <FeeManagementModule
                lang={lang}
                profile={profile}
                students={students}
                feeCategories={feeCategories}
                feePayments={feePayments}
                academicYear={academicYear}
                currentUsername={currentUser.username}
                currentRole={currentUser.role}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'certificates' && (
              <CertificateModule
                lang={lang}
                profile={profile}
                students={students}
                certificates={certificates}
                currentUsername={currentUser.username}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'homework' && (
              <HomeworkModule
                lang={lang}
                profile={profile}
                homeworks={homeworks}
                classes={routineState.classes.map(c => c.name)}
                teachers={routineState.teachers.map(t => t.name)}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'learning-tracker' && (
              <LearningTrackerModule
                lang={lang}
                students={students}
                indicators={learningIndicators}
                evaluations={learningEvaluations}
                academicYear={academicYear}
                currentUsername={currentUser.username}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'admission-register' && (
              <AdmissionRegisterModule lang={lang} profile={profile} students={students} />
            )}

            {activeModule === 'scholarship-register' && (
              <ScholarshipRegisterModule
                lang={lang}
                profile={profile}
                settings={settings}
                students={students}
                attendance={studentAttendance}
                exams={exams}
                marks={marks}
                gradingRules={gradingRules}
                scholarships={scholarships}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'notices' && (
              <NoticeBoardModule
                lang={lang}
                notices={notices}
                currentUsername={currentUser.username}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'reports' && (
              <ReportCenterModule
                lang={lang}
                profile={profile}
                students={students}
                staff={staff}
                studentAttendance={studentAttendance}
                teacherAttendance={teacherAttendance}
                exams={exams}
                marks={marks}
                gradingRules={gradingRules}
                feePayments={feePayments}
                scholarships={scholarships}
                evaluations={learningEvaluations}
              />
            )}

            {activeModule === 'document-center' && (
              <DocumentCenterModule
                lang={lang}
                academicYear={academicYear}
                classes={routineState.classes}
                currentUsername={currentUser.username}
                currentRole={currentUser.role}
                onChanged={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'settings' && (
              <SchoolSettingsModule
                lang={lang}
                profile={profile}
                settings={settings}
                users={erpUsers}
                auditLogs={auditLogs}
                currentUser={currentUser}
                onSaved={reloadErpData}
                onNotice={showNotice}
              />
            )}

            {activeModule === 'control-panel' && (
              isSuperAdmin && cloudEmail ? (
                <ControlPanelView
                  admins={cloudAdmins}
                  auditLogs={cloudAuditLogs}
                  actorEmail={cloudEmail}
                  actorName={cloudDisplayName}
                  onNotice={showNotice}
                />
              ) : (
                <div className="max-w-xl mx-auto my-8 bg-white/92 dark:bg-[#0c1420]/90 backdrop-blur-md border border-stone-200 dark:border-slate-800 rounded-2xl p-7 text-center shadow-sm space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-[#145343]/10 dark:bg-emerald-950/60 border border-[#145343]/20 dark:border-emerald-700/40 flex items-center justify-center text-[#145343] dark:text-emerald-400">
                    <Lock className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-lg font-bold text-stone-900 dark:text-white">
                      {tr(lang, 'সুপার অ্যাডমিন কন্ট্রোল প্যানেল', 'Super Admin Control Panel')}
                    </h2>
                    <p className="text-xs text-stone-600 dark:text-slate-400 leading-relaxed">
                      {firebaseUser
                        ? tr(
                            lang,
                            `বর্তমানে "${cloudEmail || cloudDisplayName}" অ্যাকাউন্টে সাইন ইন করা আছে। অ্যাডমিন অ্যাক্সেস ও ক্লাউড অডিট লগ পরিচালনা করতে Super Admin অ্যাকাউন্ট দিয়ে লগইন করুন।`,
                            `Signed in as "${cloudEmail || cloudDisplayName}". Sign in with the Super Admin account to manage cloud admin permissions and audit logs.`
                          )
                        : tr(
                            lang,
                            'অ্যাডমিন অ্যাকাউন্ট অনুমোদন, অ্যাক্সেস কন্ট্রোল এবং ক্লাউড অডিট লগ দেখতে Super Admin লগইন করুন।',
                            'Sign in as Super Admin to manage admin accounts, access control, and cloud audit logs.'
                          )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setCloudLoginOpen(true)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white transition-colors"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>{tr(lang, 'অ্যাডমিন / Super Admin লগইন', 'Admin / Super Admin Login')}</span>
                    </button>
                  </div>
                </div>
              )
            )}

            {activeModule === 'security-audit' && (
              <div className="space-y-4">
                {!cloudCanEdit && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
                    <span>
                      {tr(
                        lang,
                        'নিরাপত্তা ও অডিট রিপোর্ট পড়া যাচ্ছে; অটো-ফিক্স বা রুটিন পরিবর্তনের জন্য Active Admin লগইন করুন।',
                        'Audit report is read-only. Sign in as Active Admin to apply auto-fixes.'
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCloudLoginOpen(true)}
                      className="px-3 py-1.5 rounded-lg font-bold bg-[#145343] text-white hover:bg-[#0f3f33] inline-flex items-center gap-1.5"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'অ্যাডমিন লগইন', 'Admin Login')}</span>
                    </button>
                  </div>
                )}
                <ComplianceAuditPanel
                  classes={routineState.classes}
                  teachers={routineState.teachers}
                  subjects={routineState.subjects}
                  entries={routineState.entries}
                  proxyLogs={cloudProxyLogs}
                  conflicts={routineConflicts}
                  workingDays={routineState.settings.workingDays}
                  periodTimings={routineState.settings.periodTimings}
                  settings={routineState.settings}
                  onOpenAutoGenerate={() => handleLaunchSmartManagement('classes')}
                  onAutoFixRoutine={cloudCanEdit ? handleAutoFixRoutineFromAudit : undefined}
                  onUpdateTeachers={cloudCanEdit ? handleUpdateRoutineTeachersFromAudit : undefined}
                  onSelectTeacher={handleOpenTeacherRoutineFromAudit}
                  onSelectClassSection={() => handleLaunchSmartManagement('classes')}
                />
              </div>
            )}

            {activeModule === 'backup' && (
              <BackupRestoreModule
                lang={lang}
                settings={settings}
                currentUsername={currentUser.username}
                currentRole={currentUser.role}
                onRestored={reloadErpData}
                onNotice={showNotice}
              />
            )}
          </div>
        </main>
        </div>
      </div>

      {authModalOpen && (
        <ErpAuthModal
          lang={lang}
          users={erpUsers}
          currentUsername={currentUser.username}
          currentRole={currentUser.role}
          onLoginSuccess={(username, role) => {
            setCurrentUser({ username, role });
            showNotice(tr(lang, `${username} হিসেবে সাইন ইন সফল হয়েছে।`, `Signed in as ${username}.`));
          }}
          onUsersUpdated={reloadErpData}
          onClose={() => setAuthModalOpen(false)}
        />
      )}

      <LoginModal
        isOpen={cloudLoginOpen}
        onClose={() => setCloudLoginOpen(false)}
      />

      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 bg-stone-900 dark:bg-slate-800 text-white px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-2.5 text-xs print:hidden">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
          <button type="button" onClick={() => setToastMsg(null)} className="text-stone-400 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
