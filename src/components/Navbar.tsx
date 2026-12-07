import React from 'react';
import {
  Calendar,
  CalendarDays,
  Users,
  Grid3X3,
  Wand2,
  Download,
  UserMinus,
  Edit,
  Undo2,
  Redo2,
  Radio,
  BookOpen,
} from 'lucide-react';
import { SchoolCrestLogo } from './SchoolCrestLogo';
import { useViewMode } from '../context/ViewModeContext';

export type WorkspaceTab =
  | 'live'
  | 'classes'
  | 'teachers'
  | 'master'
  | 'annual-plan'
  | 'academic-calendar'
  | 'proxy'
  | 'conflicts'
  | 'control-panel';

interface NavbarProps {
  activeTab: WorkspaceTab;
  setActiveTab: (tab: WorkspaceTab) => void;
  schoolName: string;
  academicYear: string;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenAutoGenerate: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
  canEdit: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  schoolName,
  academicYear,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenAutoGenerate,
  onOpenExport,
  onOpenSettings,
  canEdit,
}) => {
  const { isMobileView, isDesktopView } = useViewMode();

  return (
    <header className="no-print sticky top-0 z-40 bg-white/84 dark:bg-[#08101b]/86 backdrop-blur-xl border-b border-stone-200/85 dark:border-emerald-500/15 transition-colors">
      <div className={isMobileView ? 'px-3.5' : 'max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8'}>
        <div className={`flex items-center justify-between gap-2 ${isMobileView ? 'h-14' : 'h-16 gap-3'}`}>
          {/* Zone 1: Custom Engraved Crest Emblem & Institution Title */}
          <button
            type="button"
            onClick={() => {
              if (canEdit) onOpenSettings();
            }}
            title={canEdit ? 'Click to edit school name and institutional details' : schoolName}
            className={`flex items-center gap-2.5 text-left group min-w-0 flex-1 ${
              canEdit ? 'cursor-pointer' : 'cursor-default'
            }`}
          >
            <SchoolCrestLogo
              className={`${isMobileView ? 'w-8 h-8' : 'w-10 h-10'} shrink-0 transition-transform group-hover:scale-[1.03]`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span
                  className={`font-bold text-stone-900 dark:text-white tracking-tight leading-none group-hover:text-[#145343] dark:group-hover:text-emerald-400 transition-colors truncate ${
                    isMobileView ? 'text-[13px] max-w-[195px]' : 'text-sm sm:text-base max-w-[165px] sm:max-w-[240px]'
                  }`}
                >
                  {schoolName}
                </span>
                {canEdit && !isMobileView && (
                  <Edit className="w-3 h-3 text-stone-400 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                )}
              </div>
              <div className="text-[10px] sm:text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 truncate">
                {isMobileView ? `সেশন ${academicYear}` : `একাডেমিক রুটিন ও টাইমটেবিল · ${academicYear}`}
              </div>
            </div>
          </button>

          {/* Zone 2: Clean Editorial Underline Tabs (Desktop View Only) */}
          {isDesktopView && (
          <nav className="hidden md:flex items-center gap-0.5 h-16 text-xs font-medium overflow-x-auto scrollbar-none">
            <button
              type="button"
              onClick={() => setActiveTab('live')}
              className={`h-full flex items-center gap-1.5 px-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'live'
                  ? 'border-[#145343] text-[#145343] dark:border-emerald-400 dark:text-emerald-400 font-bold'
                  : 'border-transparent text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <Radio className="w-3.5 h-3.5 shrink-0" />
              <span>Live Dashboard</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('classes')}
              className={`h-full flex items-center gap-1.5 px-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'classes'
                  ? 'border-[#145343] text-[#145343] dark:border-emerald-400 dark:text-emerald-400 font-bold'
                  : 'border-transparent text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span>Class Routines</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('teachers')}
              className={`h-full flex items-center gap-1.5 px-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'teachers'
                  ? 'border-[#145343] text-[#145343] dark:border-emerald-400 dark:text-emerald-400 font-bold'
                  : 'border-transparent text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Teacher Routines</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('master')}
              className={`h-full flex items-center gap-1.5 px-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'master'
                  ? 'border-[#145343] text-[#145343] dark:border-emerald-400 dark:text-emerald-400 font-bold'
                  : 'border-transparent text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5 shrink-0" />
              <span>Master Matrix</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('annual-plan')}
              className={`h-full flex items-center gap-1.5 px-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'annual-plan'
                  ? 'border-[#145343] text-[#145343] dark:border-emerald-400 dark:text-emerald-400 font-bold'
                  : 'border-transparent text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span>Annual Plan</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('academic-calendar')}
              className={`h-full flex items-center gap-1.5 px-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'academic-calendar'
                  ? 'border-[#145343] text-[#145343] dark:border-emerald-400 dark:text-emerald-400 font-bold'
                  : 'border-transparent text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5 shrink-0" />
              <span>Academic Calendar</span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={() => setActiveTab('proxy')}
                className={`h-full flex items-center gap-1.5 px-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'proxy'
                    ? 'border-rose-600 text-rose-700 dark:border-rose-400 dark:text-rose-300 font-bold'
                    : 'border-transparent text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
                }`}
              >
                <UserMinus className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>Proxy (বদলি)</span>
              </button>
            )}
          </nav>
          )}

          {/* Zone 3: Safety Controls + Primary Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            {canEdit && (
              <div className="hidden sm:flex items-center border border-stone-200 dark:border-slate-700 rounded-lg bg-[#f7f5f0] dark:bg-slate-800/70 p-0.5">
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={!canUndo}
                  title="Undo last change (Ctrl+Z)"
                  className={`p-1.5 rounded-md transition-colors ${
                    canUndo
                      ? 'text-stone-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
                      : 'text-stone-300 dark:text-slate-600 cursor-not-allowed'
                  }`}
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onRedo}
                  disabled={!canRedo}
                  title="Redo change (Ctrl+Y)"
                  className={`p-1.5 rounded-md transition-colors ${
                    canRedo
                      ? 'text-stone-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
                      : 'text-stone-300 dark:text-slate-600 cursor-not-allowed'
                  }`}
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {!isMobileView && canEdit && (
              <button
                type="button"
                onClick={onOpenAutoGenerate}
                className="px-2.5 py-1.5 text-xs font-semibold text-[#145343] dark:text-emerald-300 bg-[#eef5f2] dark:bg-emerald-950/60 hover:bg-[#dfece6] dark:hover:bg-emerald-900/60 border border-[#bfd5cc] dark:border-emerald-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Auto-Fill</span>
              </button>
            )}

            {!isMobileView && (
              <button
                type="button"
                onClick={onOpenExport}
                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Export</span>
              </button>
            )}
          </div>
        </div>

        {/* Desktop Secondary Tabs for Narrow Physical Screens (Mobile View uses Fixed Bottom Thumb Dock instead) */}
        {isDesktopView && (
        <div className="flex md:hidden border-t border-stone-200 dark:border-slate-800 py-2 gap-1 overflow-x-auto scrollbar-none">
          <button
            type="button"
            onClick={() => setActiveTab('live')}
            className={`px-3 py-1.5 text-xs rounded-lg whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'live'
                ? 'bg-[#145343] text-white font-semibold'
                : 'text-stone-600 dark:text-slate-300'
            }`}
          >
            <Radio className="w-3 h-3 shrink-0" />
            <span>Live Dashboard</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('classes')}
            className={`px-3 py-1.5 text-xs rounded-lg whitespace-nowrap ${
              activeTab === 'classes'
                ? 'bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-200 font-semibold'
                : 'text-stone-600 dark:text-slate-300'
            }`}
          >
            Class Routines
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('teachers')}
            className={`px-3 py-1.5 text-xs rounded-lg whitespace-nowrap ${
              activeTab === 'teachers'
                ? 'bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-200 font-semibold'
                : 'text-stone-600 dark:text-slate-300'
            }`}
          >
            Teacher Routines
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('master')}
            className={`px-3 py-1.5 text-xs rounded-lg whitespace-nowrap ${
              activeTab === 'master'
                ? 'bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-200 font-semibold'
                : 'text-stone-600 dark:text-slate-300'
            }`}
          >
            Master Matrix
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('annual-plan')}
            className={`px-3 py-1.5 text-xs rounded-lg whitespace-nowrap flex items-center gap-1 ${
              activeTab === 'annual-plan'
                ? 'bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-200 font-semibold'
                : 'text-stone-600 dark:text-slate-300'
            }`}
          >
            <BookOpen className="w-3 h-3" />
            <span>Annual Plan</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('academic-calendar')}
            className={`px-3 py-1.5 text-xs rounded-lg whitespace-nowrap flex items-center gap-1 ${
              activeTab === 'academic-calendar'
                ? 'bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-200 font-semibold'
                : 'text-stone-600 dark:text-slate-300'
            }`}
          >
            <CalendarDays className="w-3 h-3" />
            <span>Academic Calendar</span>
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => setActiveTab('proxy')}
              className={`px-3 py-1.5 text-xs rounded-lg whitespace-nowrap ${
                activeTab === 'proxy'
                  ? 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200 font-semibold'
                  : 'text-stone-600 dark:text-slate-300'
              }`}
            >
              Proxy (বদলি)
            </button>
          )}
        </div>
        )}
      </div>
    </header>
  );
};
