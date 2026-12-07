import React, { useMemo } from 'react';
import {
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  DatabaseBackup,
  Edit2,
  FileBadge,
  FileCheck2,
  FileSpreadsheet,
  GraduationCap,
  Grid,
  MapPin,
  Phone,
  Radio,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import { formatNum, tr } from '../i18n';
import {
  ErpGlobalSettings,
  ErpLanguage,
  ErpModuleId,
  ExamRecord,
  FeePaymentRecord,
  NoticeRecord,
  SchoolProfile,
  StaffRecord,
  StudentAttendanceRecord,
  StudentRecord,
} from '../types';
import { AppState } from '../../services/storage';
import { WorkspaceTab } from '../../components/Navbar';
import { LiveDashboardView } from '../../components/LiveDashboardView';
import { SchoolCrestLogo } from '../../components/SchoolCrestLogo';
import { useViewMode } from '../../context/ViewModeContext';

interface DashboardModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile | null;
  settings: ErpGlobalSettings | null;
  students: StudentRecord[];
  staff: StaffRecord[];
  attendance: StudentAttendanceRecord[];
  feePayments: FeePaymentRecord[];
  exams: ExamRecord[];
  notices: NoticeRecord[];
  routineState: AppState;
  onNavigateModule: (mod: ErpModuleId) => void;
  onLaunchSmartManagement: (tab?: WorkspaceTab) => void;
}

export const DashboardModule: React.FC<DashboardModuleProps> = ({
  lang,
  profile,
  settings,
  students,
  staff,
  attendance,
  feePayments,
  exams,
  notices,
  routineState,
  onNavigateModule,
  onLaunchSmartManagement,
}) => {
  const { isMobileView } = useViewMode();
  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);

  const activeStudents = useMemo(
    () => students.filter(s => s.status === 'Active'),
    [students]
  );

  const activeStaff = useMemo(
    () => staff.filter(s => s.employmentStatus === 'Active'),
    [staff]
  );

  const todayAttendanceStats = useMemo(() => {
    const todaysRecords = attendance.filter(a => a.date === today);
    let present = 0;
    let total = 0;
    todaysRecords.forEach(rec => {
      Object.values(rec.records).forEach(st => {
        total++;
        if (st === 'Present' || st === 'Late') present++;
      });
    });
    const pct = total > 0 ? Math.round((present / total) * 100) : 0;
    return { present, total, pct };
  }, [attendance, today]);

  const monthlyCollection = useMemo(() => {
    return feePayments
      .filter(p => p.paymentDate.startsWith(currentMonth))
      .reduce((sum, p) => sum + p.totalPaid, 0);
  }, [feePayments, currentMonth]);

  const classDistribution = useMemo(() => {
    const map = new Map<string, number>();
    routineState.classes.forEach(c => map.set(c.name, 0));
    activeStudents.forEach(s => {
      map.set(s.className, (map.get(s.className) || 0) + 1);
    });
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [activeStudents, routineState.classes]);

  const maxClassCount = Math.max(1, ...classDistribution.map(c => c.count));

  const backupOverdue = useMemo(() => {
    if (!settings?.lastBackupAt) return true;
    const last = new Date(settings.lastBackupAt).getTime();
    const diffDays = (Date.now() - last) / (1000 * 60 * 60 * 24);
    return diffDays >= (settings.backupReminderDays || 7);
  }, [settings]);

  return (
    <div className="space-y-6">
      {/* Backup Safety Reminder */}
      {backupOverdue && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-amber-900 dark:text-amber-200">
            <span className="font-bold">
              {tr(lang, 'অফলাইন ব্যাকআপ সতর্কতা: ', 'Offline Backup Reminder: ')}
            </span>
            {tr(
              lang,
              'সকল তথ্য আপনার ব্রাউজারের লোকাল ডেটাবেসে সংরক্ষিত আছে। অ্যাপ আনইনস্টল বা ব্রাউজার ডেটা ক্লিয়ার করলে তথ্য মুছে যেতে পারে — নিয়মিত ব্যাকআপ ডাউনলোড করুন।',
              'All records are stored locally in your browser database. Uninstalling or clearing browser data removes local data unless you download a backup.'
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigateModule('backup')}
            className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <DatabaseBackup className="w-3.5 h-3.5" />
            <span>{tr(lang, 'এখনই ব্যাকআপ নিন', 'Backup Now')}</span>
          </button>
        </div>
      )}

      {/* Primary Institutional Header: School Name, EIIN, School Code & Quick Portal */}
      <section className="rounded-2xl border border-[#bfd5cc] dark:border-emerald-500/20 bg-white/86 dark:bg-[#0c1420]/84 backdrop-blur-md p-4 sm:p-6 shadow-[0_8px_28px_-18px_rgba(15,23,42,0.12)]">
        <div className={`flex ${isMobileView ? 'flex-col gap-4' : 'flex-col lg:flex-row lg:items-center justify-between gap-5'}`}>
          <div className="flex items-start gap-4 min-w-0">
            {profile?.logoDataUrl ? (
              <img
                src={profile.logoDataUrl}
                alt={profile.nameEn || 'School Logo'}
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-contain border border-stone-200 dark:border-slate-700 bg-white p-1 shrink-0"
              />
            ) : (
              <SchoolCrestLogo className="w-16 h-16 sm:w-20 sm:h-20 shrink-0" />
            )}

            <div className="space-y-2 min-w-0 flex-1">
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-white tracking-tight truncate">
                  {lang === 'bn'
                    ? profile?.nameBn || profile?.nameEn || 'আইকন ড্রিমস স্কুল অ্যান্ড কলেজ'
                    : profile?.nameEn || profile?.nameBn || 'Icon Dreams School and College'}
                </h2>
                <div className="text-xs sm:text-sm font-medium text-[#145343] dark:text-emerald-400 truncate mt-0.5">
                  {lang === 'bn'
                    ? profile?.nameEn
                    : profile?.nameBn}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-600 dark:text-slate-300">
                {(lang === 'bn' ? profile?.addressBn : profile?.addressEn) && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    <span>{lang === 'bn' ? profile?.addressBn : profile?.addressEn}</span>
                  </span>
                )}
                {profile?.phone && (
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    <span>{profile.phone}</span>
                  </span>
                )}
                {profile?.principalNameEn && (
                  <span className="inline-flex items-center gap-1">
                    <Building2 className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    <span>
                      {tr(lang, 'অধ্যক্ষ:', 'Principal:')}{' '}
                      <strong className="text-stone-800 dark:text-slate-100">
                        {lang === 'bn' ? profile.principalNameBn || profile.principalNameEn : profile.principalNameEn}
                      </strong>
                    </span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-x-5 gap-y-2 pt-2 border-t border-stone-100 dark:border-slate-800 text-xs">
                <div>
                  <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'EIIN নং:', 'EIIN:')} </span>
                  <strong className="font-mono tabular-nums text-stone-900 dark:text-white">
                    {profile?.eiin || tr(lang, 'নির্ধারিত নয়', 'Not Set')}
                  </strong>
                </div>
                <div>
                  <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'স্কুল কোড:', 'School Code:')} </span>
                  <strong className="font-mono tabular-nums text-stone-900 dark:text-white">
                    {profile?.schoolCode || tr(lang, 'নির্ধারিত নয়', 'Not Set')}
                  </strong>
                </div>
                {profile?.mpoCode && (
                  <div>
                    <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'এমপিও কোড:', 'MPO Code:')} </span>
                    <strong className="font-mono tabular-nums text-stone-900 dark:text-white">{profile.mpoCode}</strong>
                  </div>
                )}
                <div>
                  <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'বোর্ড:', 'Board:')} </span>
                  <strong className="text-stone-900 dark:text-white">{profile?.educationBoard || 'Dhaka'}</strong>
                </div>
                <div>
                  <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'স্থাপিত:', 'Est:')} </span>
                  <strong className="font-mono tabular-nums text-stone-900 dark:text-white">
                    {profile?.establishedYear || '2018'}
                  </strong>
                </div>
                {profile?.mediumVersion && (
                  <div>
                    <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'মাধ্যম:', 'Version:')} </span>
                    <strong className="text-stone-900 dark:text-white">{profile.mediumVersion}</strong>
                  </div>
                )}
                {profile?.shiftMode && (
                  <div>
                    <span className="text-stone-500 dark:text-slate-400">{tr(lang, 'শিফট:', 'Shift:')} </span>
                    <strong className="text-stone-900 dark:text-white">{profile.shiftMode}</strong>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onLaunchSmartManagement('classes')}
              className="px-4 py-2.5 rounded-xl bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs sm:text-sm font-bold flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>{tr(lang, 'স্মার্ট রুটিন ম্যানেজমেন্ট', 'Smart Routine Management')}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onLaunchSmartManagement('proxy')}
              className="px-3.5 py-2.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-800 hover:bg-stone-200/70 dark:hover:bg-slate-700 text-stone-800 dark:text-slate-100 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Users className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              <span>{tr(lang, 'প্রক্সি (বদলি)', 'Proxy Manager')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('settings')}
              className="px-3 py-2.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              title={tr(lang, 'প্রতিষ্ঠানের তথ্য সম্পাদনা করুন', 'Edit School Info')}
            >
              <Edit2 className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'তথ্য আপডেট', 'Edit Info')}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Key Operational Metrics (Tabular Numerals) */}
      <div className={`grid ${isMobileView ? 'grid-cols-2 gap-3' : 'grid-cols-2 lg:grid-cols-4 gap-4'}`}>
        <button
          type="button"
          onClick={() => onNavigateModule('students')}
          className="text-left rounded-xl border border-stone-200/85 dark:border-emerald-500/15 bg-white/86 dark:bg-[#0c1420]/84 backdrop-blur-md p-4 hover:border-[#145343]/50 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-stone-500 dark:text-slate-400">
            <span>{tr(lang, 'সক্রিয় শিক্ষার্থী', 'Active Students')}</span>
            <GraduationCap className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
            {formatNum(activeStudents.length, lang)}
          </div>
          <div className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            {tr(lang, `মোট নিবন্ধিত: ${formatNum(students.length, lang)}`, `Total enrolled: ${students.length}`)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateModule('staff')}
          className="text-left rounded-xl border border-stone-200/85 dark:border-emerald-500/15 bg-white/86 dark:bg-[#0c1420]/84 backdrop-blur-md p-4 hover:border-[#145343]/50 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-stone-500 dark:text-slate-400">
            <span>{tr(lang, 'শিক্ষক ও কর্মচারী', 'Teachers & Staff')}</span>
            <Users className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
            {formatNum(activeStaff.length, lang)}
          </div>
          <div className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            {tr(lang, `মোট স্টাফ: ${formatNum(staff.length, lang)}`, `Total staff: ${staff.length}`)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateModule('attendance')}
          className="text-left rounded-xl border border-stone-200/85 dark:border-emerald-500/15 bg-white/86 dark:bg-[#0c1420]/84 backdrop-blur-md p-4 hover:border-[#145343]/50 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-stone-500 dark:text-slate-400">
            <span>{tr(lang, 'আজকের উপস্থিতি', "Today's Attendance")}</span>
            <ClipboardCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
            {formatNum(todayAttendanceStats.pct, lang)}%
          </div>
          <div className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            {todayAttendanceStats.total > 0
              ? tr(
                  lang,
                  `${formatNum(todayAttendanceStats.present, lang)} / ${formatNum(todayAttendanceStats.total, lang)} উপস্থিত`,
                  `${todayAttendanceStats.present} / ${todayAttendanceStats.total} present`
                )
              : tr(lang, 'আজকের হাজিরা এখনও নেওয়া হয়নি', 'Not marked yet today')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateModule('fees')}
          className="text-left rounded-xl border border-stone-200/85 dark:border-emerald-500/15 bg-white/86 dark:bg-[#0c1420]/84 backdrop-blur-md p-4 hover:border-[#145343]/50 transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-stone-500 dark:text-slate-400">
            <span>{tr(lang, 'চলতি মাসের ফি আদায়', 'Monthly Fee Collection')}</span>
            <CreditCard className="w-4 h-4 text-amber-700 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
            ৳{formatNum(monthlyCollection.toLocaleString(), lang)}
          </div>
          <div className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            {tr(lang, `মোট রশিদ: ${formatNum(feePayments.length, lang)}টি`, `Total receipts: ${feePayments.length}`)}
          </div>
        </button>
      </div>

      {/* Embedded Live Routine Dashboard */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
          <div>
            <h3 className="text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'লাইভ রুটিন ড্যাশবোর্ড (রিয়েল-টাইম ক্যাম্পাস মনিটর)', 'Live Routine Dashboard (Campus Monitor)')}</span>
            </h3>
            <p className="text-xs text-stone-500 dark:text-slate-400">
              {tr(
                lang,
                'বর্তমান চলমান পিরিয়ড, শ্রেণি-ভিত্তিক ক্লাস রুটিন ও শিক্ষকদের রিয়েল-টাইম অবস্থান',
                'Real-time active periods, class sections, and teacher status'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onLaunchSmartManagement('live')}
            className="px-3.5 py-2 rounded-lg border border-[#bfd5cc] dark:border-emerald-800 bg-[#eef5f2] dark:bg-emerald-950/50 hover:bg-[#dfece6] text-[#145343] dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap"
          >
            <span>{tr(lang, 'পূর্ণ রুটিন ওয়ার্কস্পেস', 'Full Routine Workspace')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <LiveDashboardView
          classes={routineState.classes}
          teachers={routineState.teachers}
          subjects={routineState.subjects}
          workingDays={routineState.settings.workingDays}
          periodTimings={routineState.settings.periodTimings}
          entries={routineState.entries}
          settings={{
            ...routineState.settings,
            schoolName:
              lang === 'bn'
                ? profile?.nameBn || profile?.nameEn || routineState.settings.schoolName
                : profile?.nameEn || profile?.nameBn || routineState.settings.schoolName,
          }}
          onSelectClassSection={() => onLaunchSmartManagement('classes')}
          onSelectTeacher={() => onLaunchSmartManagement('teachers')}
        />
      </section>

      {/* Quick Actions & Institution Info */}
      <div className={`grid ${isMobileView ? 'grid-cols-1 gap-4' : 'grid-cols-1 lg:grid-cols-3 gap-6'}`}>
        {/* Class-wise Enrollment Distribution Chart */}
        <div className={`${isMobileView ? '' : 'lg:col-span-2'} rounded-xl border border-stone-200/85 dark:border-emerald-500/15 bg-white/86 dark:bg-[#0c1420]/84 backdrop-blur-md p-5 space-y-4`}>
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-stone-900 dark:text-white">
                {tr(lang, 'শ্রেণিভিত্তিক শিক্ষার্থী পরিসংখ্যান', 'Class-wise Student Distribution')}
              </h3>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                {tr(lang, 'প্লে থেকে দশম শ্রেণি পর্যন্ত সক্রিয় শিক্ষার্থী', 'Active enrollment across Play to Class 10')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateModule('students')}
              className="text-xs font-semibold text-[#145343] dark:text-emerald-400 hover:underline flex items-center gap-1"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{tr(lang, 'নতুন ভর্তি', 'New Admission')}</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {classDistribution.map(item => (
              <div key={item.name} className="flex items-center gap-3 text-xs">
                <div className="w-20 shrink-0 font-medium text-stone-700 dark:text-slate-300 truncate">
                  {item.name}
                </div>
                <div className="flex-1 h-5 rounded-md bg-stone-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-[#145343] dark:bg-emerald-600 rounded-md transition-all duration-300"
                    style={{ width: `${Math.max(item.count > 0 ? 4 : 0, (item.count / maxClassCount) * 100)}%` }}
                  />
                </div>
                <div className="w-10 text-right font-mono tabular-nums font-semibold text-stone-800 dark:text-slate-200">
                  {formatNum(item.count, lang)}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Quick Operations & Notice Feed */}
        <div className="space-y-4">
          <div className="rounded-xl border border-stone-200/85 dark:border-emerald-500/15 bg-white/86 dark:bg-[#0c1420]/84 backdrop-blur-md p-5 space-y-3">
            <h3 className="text-sm font-bold text-stone-900 dark:text-white">
              {tr(lang, 'দ্রুত সেবা (Quick Portal)', 'Quick Operations')}
            </h3>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => onNavigateModule('attendance')}
                className="p-2.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
              >
                <ClipboardCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span className="truncate">{tr(lang, 'দৈনিক হাজিরা', 'Attendance')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateModule('results')}
                className="p-2.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
                <span className="truncate">{tr(lang, 'ফলাফল ও ট্যাবুলেশন', 'Result Sheet')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateModule('admit-card')}
                className="p-2.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
              >
                <FileBadge className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="truncate">{tr(lang, 'প্রবেশপত্র', 'Admit Card')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateModule('seat-plan')}
                className="p-2.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
              >
                <Grid className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span className="truncate">{tr(lang, 'আসন বিন্যাস', 'Seat Plan')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateModule('fees')}
                className="p-2.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
              >
                <CreditCard className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span className="truncate">{tr(lang, 'বেতন ও ফি রশিদ', 'Fee Receipt')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateModule('certificates')}
                className="p-2.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
              >
                <FileCheck2 className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <span className="truncate">{tr(lang, 'প্রশংসাপত্র / TC', 'Certificates')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateModule('id-card')}
                className="p-2.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
              >
                <Award className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span className="truncate">{tr(lang, 'ডিজিটাল আইডি', 'Digital ID')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateModule('document-center')}
                className="p-2.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/40 text-left font-medium text-stone-700 dark:text-slate-200 flex items-center gap-2"
              >
                <BookOpen className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
                <span className="truncate">{tr(lang, 'ডকুমেন্ট ইমপোর্ট', 'Doc Import')}</span>
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-stone-200/85 dark:border-emerald-500/15 bg-white/86 dark:bg-[#0c1420]/84 backdrop-blur-md p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                <span>{tr(lang, 'সাম্প্রতিক নোটিশ', 'Recent Notices')}</span>
              </h3>
              <button
                type="button"
                onClick={() => onNavigateModule('notices')}
                className="text-xs text-[#145343] dark:text-emerald-400 hover:underline font-semibold"
              >
                {tr(lang, 'সব দেখুন', 'View All')}
              </button>
            </div>
            {notices.length === 0 ? (
              <p className="text-xs text-stone-500 dark:text-slate-400 py-2">
                {tr(lang, 'কোনো নোটিশ প্রকাশ করা হয়নি।', 'No notices published yet.')}
              </p>
            ) : (
              <ul className="divide-y divide-stone-100 dark:divide-slate-800">
                {notices.slice(0, 4).map(n => (
                  <li key={n.id} className="py-2 text-xs">
                    <div className="font-semibold text-stone-800 dark:text-slate-100 truncate">
                      {lang === 'bn' ? n.titleBn || n.title : n.title}
                    </div>
                    <div className="text-stone-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                      <span>{n.category}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{n.publishDate}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Institutional Metadata Footer Card */}
      <div className="rounded-xl border border-stone-200/85 dark:border-emerald-500/15 bg-white/86 dark:bg-[#0c1420]/84 backdrop-blur-md p-4 flex flex-wrap items-center justify-between gap-4 text-xs text-stone-600 dark:text-slate-300">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold text-stone-900 dark:text-white">
            {lang === 'bn' ? profile?.nameBn : profile?.nameEn}
          </span>
          <span>·</span>
          <span>{tr(lang, `স্থাপিত: ${profile?.establishedYear || '2018'}`, `Est: ${profile?.establishedYear || '2018'}`)}</span>
          {profile?.eiin && (
            <>
              <span>·</span>
              <span>EIIN: <span className="font-mono tabular-nums">{profile.eiin}</span></span>
            </>
          )}
          {profile?.schoolCode && (
            <>
              <span>·</span>
              <span>{tr(lang, 'কোড:', 'Code:')} <span className="font-mono tabular-nums">{profile.schoolCode}</span></span>
            </>
          )}
          {profile?.educationBoard && (
            <>
              <span>·</span>
              <span>{tr(lang, `শিক্ষাবোর্ড: ${profile.educationBoard}`, `Board: ${profile.educationBoard}`)}</span>
            </>
          )}
          {profile?.mediumVersion && (
            <>
              <span>·</span>
              <span>{profile.mediumVersion}</span>
            </>
          )}
          {profile?.shiftMode && (
            <>
              <span>·</span>
              <span>{profile.shiftMode}</span>
            </>
          )}
          <span>·</span>
          <span>{tr(lang, `পরীক্ষা: ${formatNum(exams.length, lang)}টি`, `Exams: ${exams.length}`)}</span>
        </div>
        <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-medium">
          <ShieldCheck className="w-4 h-4" />
          <span>{tr(lang, '১০০% অফলাইন ও লোকাল ডেটাবেস সক্রিয়', '100% Offline Local Database Ready')}</span>
          <CheckCircle2 className="w-3.5 h-3.5" />
        </div>
      </div>
    </div>
  );
};
