import React, { useState } from 'react';
import {
  BookOpen,
  UserCheck,
  Layers,
  Settings as SettingsIcon,
  UploadCloud,
  Printer,
  Globe,
  Check,
  HelpCircle,
  Radio,
  ClipboardList,
  CalendarDays,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface WorkspaceSidebarProps {
  totalClasses: number;
  totalTeachers: number;
  totalEntries: number;
  canEdit: boolean;
  onOpenLiveDashboard: () => void;
  onOpenAnnualPlan: () => void;
  onOpenAcademicCalendar: () => void;
  onOpenClassMgmt: () => void;
  onOpenTeacherMgmt: () => void;
  onOpenSubjectMgmt: () => void;
  onOpenSettings: () => void;
  onOpenSmartImport: () => void;
  onOpenHelpAndInstall: () => void;
}

export const WorkspaceSidebar: React.FC<WorkspaceSidebarProps> = ({
  totalClasses,
  totalTeachers,
  totalEntries,
  canEdit,
  onOpenLiveDashboard,
  onOpenAnnualPlan,
  onOpenAcademicCalendar,
  onOpenClassMgmt,
  onOpenTeacherMgmt,
  onOpenSubjectMgmt,
  onOpenSettings,
  onOpenSmartImport,
  onOpenHelpAndInstall,
}) => {
  const [copiedShareLink, setCopiedShareLink] = useState(false);

  const PUBLIC_DOMAIN_URL = 'https://ais-pre-24ugampdbbfry7osz7xs3e-734890175875.asia-southeast1.run.app';

  const handleCopyShareLink = () => {
    const urlToCopy =
      typeof window !== 'undefined' && window.location.origin.includes('.run.app')
        ? window.location.origin
        : PUBLIC_DOMAIN_URL;
    navigator.clipboard.writeText(urlToCopy);
    setCopiedShareLink(true);
    setTimeout(() => setCopiedShareLink(false), 2500);
  };

  return (
    <aside className="no-print w-full lg:w-60 shrink-0 space-y-4">
      <div className="bg-white/85 dark:bg-[#0c1420]/84 backdrop-blur-md rounded-2xl border border-stone-200/85 dark:border-emerald-500/15 p-3 space-y-4 shadow-[0_8px_28px_-18px_rgba(15,23,42,0.12)] dark:shadow-[0_14px_36px_-18px_rgba(0,0,0,0.65)]">
        {/* Live Campus Monitor, Annual Plan & Academic Calendar Quick Shortcuts */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={onOpenLiveDashboard}
            className="w-full px-2.5 py-2 text-xs font-bold text-[#145343] dark:text-emerald-300 bg-[#eef5f2]/90 dark:bg-emerald-950/55 hover:bg-[#dfece6] dark:hover:bg-emerald-900/60 border border-[#bfd5cc] dark:border-emerald-500/30 rounded-xl transition-colors flex items-center justify-between gap-2 text-left whitespace-nowrap"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Radio className="w-4 h-4 shrink-0" />
              <span className="truncate">স্মার্ট লাইভ ড্যাশবোর্ড</span>
            </span>
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenAnnualPlan}
            className="w-full px-2.5 py-2 text-xs font-bold text-stone-800 dark:text-slate-100 bg-[#f7f5f0]/85 dark:bg-[#09111c]/80 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/45 hover:text-[#145343] dark:hover:text-emerald-300 border border-stone-200/90 dark:border-slate-800 rounded-xl transition-colors flex items-center gap-2.5 text-left whitespace-nowrap"
          >
            <ClipboardList className="w-4 h-4 text-[#145343] dark:text-[#e5b95c] shrink-0" />
            <span className="truncate">বার্ষিক সিলেবাস ও প্ল্যান</span>
          </button>

          <button
            type="button"
            onClick={onOpenAcademicCalendar}
            className="w-full px-2.5 py-2 text-xs font-bold text-stone-800 dark:text-slate-100 bg-[#f7f5f0]/85 dark:bg-[#09111c]/80 hover:bg-[#eef5f2] dark:hover:bg-emerald-950/45 hover:text-[#145343] dark:hover:text-emerald-300 border border-stone-200/90 dark:border-slate-800 rounded-xl transition-colors flex items-center gap-2.5 text-left whitespace-nowrap"
          >
            <CalendarDays className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span className="truncate">Academic Calendar</span>
          </button>
        </div>

        <div className="border-t border-stone-100 dark:border-slate-800" />

        {/* Academic Setup (Editors only) */}
        {canEdit && (
          <>
            <div>
              <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-stone-500 dark:text-slate-400">
                Academic Setup
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-1 gap-1">
                <button
                  type="button"
                  onClick={onOpenClassMgmt}
                  className="w-full px-2.5 py-2 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800/80 rounded-lg transition-colors flex items-center gap-2.5 text-left whitespace-nowrap"
                >
                  <BookOpen className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
                  <span className="truncate">Classes (Play–10)</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenTeacherMgmt}
                  className="w-full px-2.5 py-2 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800/80 rounded-lg transition-colors flex items-center gap-2.5 text-left whitespace-nowrap"
                >
                  <UserCheck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                  <span className="truncate">Faculty & Teachers</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenSubjectMgmt}
                  className="w-full px-2.5 py-2 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800/80 rounded-lg transition-colors flex items-center gap-2.5 text-left whitespace-nowrap"
                >
                  <Layers className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span className="truncate">Subjects & Quotas</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="w-full px-2.5 py-2 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800/80 rounded-lg transition-colors flex items-center gap-2.5 text-left whitespace-nowrap"
                >
                  <SettingsIcon className="w-4 h-4 text-stone-500 dark:text-slate-400 shrink-0" />
                  <span className="truncate">Bell & Backup Settings</span>
                </button>
              </div>
            </div>

            <div className="border-t border-stone-100 dark:border-slate-800" />
          </>
        )}

        {/* Data, Sharing & Print */}
        <div>
          <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-stone-500 dark:text-slate-400">
            Tools & Distribution
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-1 gap-1">
            {canEdit && (
              <button
                type="button"
                onClick={onOpenSmartImport}
                className="w-full px-2.5 py-2 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800/80 rounded-lg transition-colors flex items-center gap-2.5 text-left whitespace-nowrap"
              >
                <UploadCloud className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <span className="truncate">Import File / Photo</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => window.print()}
              className="w-full px-2.5 py-2 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800/80 rounded-lg transition-colors flex items-center gap-2.5 text-left whitespace-nowrap"
            >
              <Printer className="w-4 h-4 text-stone-600 dark:text-slate-400 shrink-0" />
              <span className="truncate">Print Active View</span>
            </button>

            <button
              type="button"
              onClick={handleCopyShareLink}
              className={`w-full px-2.5 py-2 text-xs font-medium rounded-lg transition-colors flex items-center gap-2.5 text-left whitespace-nowrap ${
                copiedShareLink
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold'
                  : 'text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800/80'
              }`}
            >
              {copiedShareLink ? (
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <Globe className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
              )}
              <span className="truncate">{copiedShareLink ? 'লিংক কপি হয়েছে!' : 'Copy Share Link'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenHelpAndInstall}
              className="w-full px-2.5 py-2 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800/80 rounded-lg transition-colors flex items-center gap-2.5 text-left whitespace-nowrap"
            >
              <HelpCircle className="w-4 h-4 text-stone-500 dark:text-slate-400 shrink-0" />
              <span className="truncate">User Guide & App Install</span>
            </button>
          </div>

          <div className="mt-2 px-1 hidden lg:block">
            <PWAInstallButton onOpenHelp={onOpenHelpAndInstall} />
          </div>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 hidden lg:block" />

        {/* Live Institution Snapshot */}
        <div className="hidden lg:block px-2.5 space-y-2.5">
          <div className="text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">
            Schedule Summary
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
              <span>Classes Active</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                {totalClasses}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
              <span>Faculty Members</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                {totalTeachers}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
              <span>Scheduled Slots</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                {totalEntries}
              </span>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};
