import React, { useEffect, useState } from 'react';
import { Bell, Globe, Menu, Monitor, Moon, Smartphone, Sun, UserCircle2 } from 'lucide-react';
import { tr } from '../i18n';
import { ErpGlobalSettings, ErpLanguage, ErpModuleId, ErpUserRole, NoticeRecord, SchoolProfile } from '../types';
import { ThemeMood } from '../../types';
import { SCHOOL_LOGO_URL } from '../../services/logoAsset';
import { useViewMode } from '../../context/ViewModeContext';

interface ErpTopBarProps {
  lang: ErpLanguage;
  themeMood: ThemeMood;
  profile: SchoolProfile | null;
  settings: ErpGlobalSettings | null;
  notices: NoticeRecord[];
  currentUsername: string;
  currentRole: ErpUserRole;
  onToggleLanguage: () => void;
  onChangeThemeMood: (mood: ThemeMood) => void;
  onChangeAcademicYear: (year: string) => void;
  onOpenMobileMenu: () => void;
  onOpenAuthModal: () => void;
  onNavigateModule: (mod: ErpModuleId) => void;
}

export const ErpTopBar: React.FC<ErpTopBarProps> = ({
  lang,
  themeMood,
  profile,
  settings,
  notices,
  currentUsername,
  currentRole,
  onToggleLanguage,
  onChangeThemeMood,
  onChangeAcademicYear,
  onOpenMobileMenu,
  onOpenAuthModal,
  onNavigateModule,
}) => {
  const { isMobileView, isDesktopView, setViewMode } = useViewMode();
  const [now, setNow] = useState(() => new Date());
  const [showBell, setShowBell] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const urgentCount = notices.filter(n => n.category === 'Urgent' || n.isPinned).length;

  return (
    <header className="sticky top-0 z-30 h-14 bg-white/88 dark:bg-[#0c1420]/90 backdrop-blur-xl border-b border-stone-200/85 dark:border-emerald-500/15 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-3 shrink-0 print:hidden">
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className={`${isMobileView ? 'flex' : 'lg:hidden flex'} p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-600 dark:text-slate-300 shrink-0`}
          aria-label="Open Navigation"
        >
          <Menu className="w-5 h-5" />
        </button>

        {profile?.logoDataUrl && (
          <img
            src={profile.logoDataUrl}
            alt="School Logo"
            className={`${isMobileView ? 'w-7 h-7' : 'w-8 h-8'} rounded object-contain shrink-0`}
          />
        )}
        <div className="min-w-0">
          <div className={`${isMobileView ? 'text-xs max-w-[130px]' : 'text-sm'} font-bold text-stone-900 dark:text-white truncate`}>
            {lang === 'bn' ? profile?.nameBn || profile?.nameEn : profile?.nameEn || profile?.nameBn}
          </div>
          {!isMobileView && (
            <div className="hidden sm:block text-[11px] text-stone-500 dark:text-slate-400 truncate">
              {lang === 'bn' ? profile?.addressBn : profile?.addressEn}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Academic Year */}
        {!isMobileView && (
          <select
            value={settings?.academicYear || '2026-2027'}
            onChange={e => onChangeAcademicYear(e.target.value)}
            className="hidden sm:block px-2 py-1.5 text-xs font-mono rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-800 dark:text-slate-200"
            aria-label="Academic Year"
          >
            <option value="2025">2025</option>
            <option value="2026">2026</option>
            <option value="2026-2027">2026-2027</option>
            <option value="2027">2027</option>
          </select>
        )}

        {/* Live Date & Clock */}
        {!isMobileView && (
          <div className="hidden xl:flex flex-col items-end text-[11px] leading-tight text-stone-500 dark:text-slate-400 font-mono tabular-nums mr-1">
            <span className="font-semibold text-stone-800 dark:text-slate-200">
              {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
            <span>{now.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB')}</span>
          </div>
        )}

        {/* Dual View Switcher: Desktop View vs Mobile View */}
        <div
          role="group"
          aria-label={tr(lang, 'ডিসপ্লে ভিউ মোড', 'Display View Mode')}
          className="flex items-center border border-stone-200 dark:border-slate-700 rounded-lg bg-[#f7f5f0] dark:bg-slate-800/70 p-0.5 shrink-0"
        >
          <button
            type="button"
            onClick={() => setViewMode('desktop')}
            title={tr(lang, 'ডেক্সটপ ভিউ (Desktop View)', 'Desktop View')}
            className={`px-1.5 sm:px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
              isDesktopView
                ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                : 'text-stone-500 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <Monitor className="w-3.5 h-3.5 shrink-0" />
            <span className={isMobileView ? 'hidden' : 'hidden md:inline'}>
              {tr(lang, 'ডেক্সটপ', 'Desktop')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('mobile')}
            title={tr(lang, 'মোবাইল ভিউ (Mobile View)', 'Mobile View')}
            className={`px-1.5 sm:px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
              isMobileView
                ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                : 'text-stone-500 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span className={isMobileView ? 'hidden' : 'hidden md:inline'}>
              {tr(lang, 'মোবাইল', 'Mobile')}
            </span>
          </button>
        </div>

        {/* 3-Mood Theme Selector */}
        <div
          role="group"
          aria-label={tr(lang, 'থিম মুড', 'Theme Mood')}
          className="flex items-center border border-stone-200 dark:border-slate-700 rounded-lg bg-[#f7f5f0] dark:bg-slate-800/70 p-0.5 shrink-0"
        >
          <button
            type="button"
            onClick={() => onChangeThemeMood('night')}
            title="Night Mood (প্রিমিয়াম নাইট থিম)"
            aria-pressed={themeMood === 'night'}
            className={`px-1.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
              themeMood === 'night'
                ? 'bg-[#0c1420] text-amber-300 shadow-2xs ring-1 ring-emerald-500/40'
                : 'text-stone-500 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <Moon className="w-3.5 h-3.5 shrink-0" />
            <span className={isMobileView ? 'hidden' : 'hidden lg:inline'}>Night</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeThemeMood('icon')}
            title="Icon Logo Mood (আইকন লোগো থিম)"
            aria-pressed={themeMood === 'icon'}
            className={`px-1.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
              themeMood === 'icon'
                ? 'bg-white text-[#145343] shadow-2xs ring-1 ring-[#145343]/30'
                : 'text-stone-500 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <img
              src={SCHOOL_LOGO_URL}
              alt=""
              className="w-3.5 h-3.5 rounded-xs object-contain shrink-0"
            />
            <span className={isMobileView ? 'hidden' : 'hidden lg:inline'}>Icon</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeThemeMood('classic')}
            title="Classic Mood (ক্ল্যাসিক ডে-লাইট থিম)"
            aria-pressed={themeMood === 'classic'}
            className={`px-1.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
              themeMood === 'classic'
                ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-300'
                : 'text-stone-500 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <Sun className="w-3.5 h-3.5 shrink-0 text-amber-500" />
            <span className={isMobileView ? 'hidden' : 'hidden lg:inline'}>Classic</span>
          </button>
        </div>

        {/* Language Switcher */}
        <button
          type="button"
          onClick={onToggleLanguage}
          title={tr(lang, 'ভাষা পরিবর্তন করুন', 'Switch Language')}
          className="px-2 py-1.5 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 flex items-center gap-1 shrink-0"
        >
          <Globe className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <span className={isMobileView ? 'hidden' : 'hidden sm:inline'}>
            {lang === 'bn' ? 'বাংলা / EN' : 'EN / বাংলা'}
          </span>
        </button>

        {/* Notification Center */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setShowBell(s => !s)}
            className="relative p-1.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200"
            aria-label="Notifications"
          >
            <Bell className="w-4 h-4" />
            {urgentCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] flex items-center justify-center font-mono">
                {urgentCount}
              </span>
            )}
          </button>

          {showBell && (
            <div className="absolute right-0 mt-2 w-72 bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl shadow-lg p-3 z-50 space-y-2 text-xs">
              <div className="font-bold text-stone-900 dark:text-white flex items-center justify-between">
                <span>{tr(lang, 'নোটিফিকেশন সেন্টার', 'Notification Center')}</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowBell(false);
                    onNavigateModule('notices');
                  }}
                  className="text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  {tr(lang, 'সব দেখুন', 'View all')}
                </button>
              </div>
              {notices.slice(0, 4).map(n => (
                <div key={n.id} className="p-2 rounded bg-stone-50 dark:bg-slate-900 border border-stone-100 dark:border-slate-800">
                  <div className="font-semibold text-stone-800 dark:text-slate-200 truncate">
                    {lang === 'bn' ? n.titleBn || n.title : n.title}
                  </div>
                  <div className="text-[11px] text-stone-500">{n.publishDate} · {n.category}</div>
                </div>
              ))}
              {!settings?.lastBackupAt && (
                <button
                  type="button"
                  onClick={() => {
                    setShowBell(false);
                    onNavigateModule('backup');
                  }}
                  className="w-full text-left p-2 rounded bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
                >
                  {tr(lang, 'ব্যাকআপ নেওয়া হয়নি — এখনই ব্যাকআপ নিন।', 'Backup recommended — open Backup Center.')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* User Profile / Local Role Switcher */}
        {!isMobileView && (
          <button
            type="button"
            onClick={onOpenAuthModal}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 text-xs shrink-0"
          >
            <UserCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span className="hidden sm:inline font-semibold text-stone-800 dark:text-slate-200">
              {currentUsername}
            </span>
            <span className="hidden xl:inline text-[10px] text-stone-500 uppercase">· {currentRole.replace('_', ' ')}</span>
          </button>
        )}
      </div>
    </header>
  );
};
