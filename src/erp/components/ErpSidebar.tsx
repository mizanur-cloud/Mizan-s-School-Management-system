import React from 'react';
import {
  AlertTriangle,
  Award,
  Banknote,
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  DatabaseBackup,
  FileBadge,
  FileCheck2,
  FileSpreadsheet,
  GraduationCap,
  Grid,
  LayoutDashboard,
  LayoutTemplate,
  Lock,
  LogIn,
  LogOut,
  PenLine,
  Radio,
  ScanFace,
  Settings,
  Shield,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';
import { SIDEBAR_LABELS, tr } from '../i18n';
import { hasModuleAccess } from '../security';
import { ErpLanguage, ErpModuleId, ErpUserRole, SchoolProfile } from '../types';
import { AdminStatus, UserRole } from '../../types';

interface ErpSidebarProps {
  lang: ErpLanguage;
  profile: SchoolProfile | null;
  activeModule: ErpModuleId;
  collapsed: boolean;
  mobileOpen: boolean;
  isMobileView?: boolean;
  currentRole: ErpUserRole;
  cloudRole: UserRole;
  cloudAdminStatus: AdminStatus | null;
  cloudCanEdit: boolean;
  isCloudAuthenticated: boolean;
  cloudEmail: string | null;
  auditErrorCount: number;
  auditWarningCount: number;
  onSelectModule: (mod: ErpModuleId) => void;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onOpenCloudLogin: () => void;
  onCloudLogout: () => void;
}

type SidebarItem = { id: ErpModuleId; icon: React.ComponentType<{ className?: string }> };

const SIDEBAR_GROUPS: {
  key: string;
  labelBn: string;
  labelEn: string;
  items: SidebarItem[];
}[] = [
  {
    key: 'core',
    labelBn: 'ড্যাশবোর্ড ও রুটিন',
    labelEn: 'Core & Routine',
    items: [
      { id: 'dashboard', icon: LayoutDashboard },
      { id: 'smart-management', icon: Sparkles },
      { id: 'class-routine', icon: Calendar },
      { id: 'live-routine', icon: Radio },
    ],
  },
  {
    key: 'academic',
    labelBn: 'শিক্ষার্থী ও একাডেমিক',
    labelEn: 'Students & Academic',
    items: [
      { id: 'students', icon: Users },
      { id: 'admission-register', icon: ClipboardList },
      { id: 'attendance', icon: ClipboardCheck },
      { id: 'face-scanner', icon: ScanFace },
      { id: 'homework', icon: BookOpen },
      { id: 'learning-tracker', icon: TrendingUp },
    ],
  },
  {
    key: 'exams',
    labelBn: 'পরীক্ষা, ফলাফল ও সনদ',
    labelEn: 'Exams, Results & Certs',
    items: [
      { id: 'exams', icon: Award },
      { id: 'exam-routine', icon: Calendar },
      { id: 'seat-plan', icon: Grid },
      { id: 'admit-card', icon: FileBadge },
      { id: 'mark-entry', icon: PenLine },
      { id: 'results', icon: BarChart3 },
      { id: 'result-designer', icon: LayoutTemplate },
      { id: 'certificates', icon: FileCheck2 },
      { id: 'scholarship-register', icon: GraduationCap },
    ],
  },
  {
    key: 'hr_accounts',
    labelBn: 'শিক্ষক, হিসাব ও আইডি',
    labelEn: 'HR, Accounts & IDs',
    items: [
      { id: 'staff', icon: UserCheck },
      { id: 'fees', icon: Banknote },
      { id: 'id-card', icon: CreditCard },
    ],
  },
  {
    key: 'admin',
    labelBn: 'অ্যাডমিন, নিরাপত্তা ও ডাটা সুরক্ষা',
    labelEn: 'Admin, Security & Data',
    items: [
      { id: 'control-panel', icon: Shield },
      { id: 'security-audit', icon: ShieldCheck },
      { id: 'notices', icon: Bell },
      { id: 'reports', icon: FileSpreadsheet },
      { id: 'document-center', icon: FileSpreadsheet },
      { id: 'settings', icon: Settings },
      { id: 'backup', icon: DatabaseBackup },
    ],
  },
];

export const ErpSidebar: React.FC<ErpSidebarProps> = ({
  lang,
  profile,
  activeModule,
  collapsed,
  mobileOpen,
  isMobileView = false,
  currentRole,
  cloudRole,
  cloudAdminStatus,
  cloudCanEdit,
  isCloudAuthenticated,
  cloudEmail,
  auditErrorCount,
  auditWarningCount,
  onSelectModule,
  onToggleCollapse,
  onCloseMobile,
  onOpenCloudLogin,
  onCloudLogout,
}) => {
  const visibleGroups = SIDEBAR_GROUPS.map(group => ({
    ...group,
    items: group.items.filter(item => hasModuleAccess(currentRole, item.id)),
  })).filter(group => group.items.length > 0);

  const cloudRoleStatus = (() => {
    if (cloudRole === 'super_admin') {
      return {
        label: 'Super Admin',
        cls: 'text-[#145343] dark:text-emerald-400',
      };
    }
    if (cloudRole === 'admin' && cloudAdminStatus === 'active') {
      return {
        label: 'Active Admin',
        cls: 'text-emerald-700 dark:text-emerald-400',
      };
    }
    if (cloudRole === 'admin' && cloudAdminStatus === 'paused') {
      return {
        label: 'Paused Admin',
        cls: 'text-amber-700 dark:text-amber-400',
      };
    }
    if (cloudRole === 'admin' && cloudAdminStatus === 'blocked') {
      return {
        label: 'Blocked',
        cls: 'text-rose-700 dark:text-rose-400',
      };
    }
    return {
      label: tr(lang, 'ভিউয়ার (Read-Only)', 'Viewer (Read-Only)'),
      cls: 'text-stone-500 dark:text-slate-400',
    };
  })();

  const totalAuditIssues = auditErrorCount + auditWarningCount;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white/92 dark:bg-[#0c1420]/94 backdrop-blur-md border-r border-stone-200/85 dark:border-emerald-500/15">
      <div className="h-14 px-3 flex items-center justify-between border-b border-stone-200/85 dark:border-slate-800 shrink-0">
        {!collapsed && (
          <div className="flex items-center gap-2 min-w-0">
            {profile?.logoDataUrl ? (
              <img src={profile.logoDataUrl} alt="Logo" className="w-7 h-7 rounded object-contain shrink-0" />
            ) : null}
            <span className="text-xs font-bold text-stone-900 dark:text-white truncate">
              {tr(lang, 'স্মার্ট স্কুল পোর্টাল', 'Smart School ERP')}
            </span>
          </div>
        )}
        {!isMobileView && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="hidden lg:flex p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-500"
            aria-label="Toggle Sidebar"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        )}
      </div>

      {/* Cloud Admin / Role & Login-Logout Block moved into ERP Menu Bar */}
      <div className="p-2 border-b border-stone-200/80 dark:border-slate-800 shrink-0 space-y-1.5">
        {!collapsed ? (
          <>
            <div className="px-2.5 py-2 rounded-lg bg-[#f7f5f0]/90 dark:bg-[#09111c]/85 border border-stone-200/90 dark:border-slate-800 space-y-1">
              <div className={`flex items-center gap-1.5 text-xs font-bold ${cloudRoleStatus.cls}`}>
                {!cloudCanEdit ? (
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{cloudRoleStatus.label}</span>
              </div>
              {cloudEmail ? (
                <div className="text-[11px] text-stone-600 dark:text-slate-400 truncate" title={cloudEmail}>
                  {cloudEmail}
                </div>
              ) : (
                <div className="text-[11px] text-stone-500 dark:text-slate-400">
                  {tr(lang, 'ক্লাউড এডিটের জন্য লগইন করুন', 'Sign in for cloud admin sync')}
                </div>
              )}
            </div>
            {isCloudAuthenticated ? (
              <button
                type="button"
                onClick={() => {
                  onCloudLogout();
                  onCloseMobile();
                }}
                className="w-full px-2.5 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50/80 dark:bg-rose-950/35 hover:bg-rose-100 dark:hover:bg-rose-950/60 border border-rose-200 dark:border-rose-900/60 rounded-lg transition-colors flex items-center gap-2 text-left"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{tr(lang, 'লগআউট (Logout)', 'Logout')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onOpenCloudLogin();
                  onCloseMobile();
                }}
                className="w-full px-2.5 py-1.5 text-xs font-bold text-white bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg transition-colors flex items-center gap-2 text-left"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{tr(lang, 'অ্যাডমিন লগইন (Login)', 'Admin Login')}</span>
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            onClick={isCloudAuthenticated ? onCloudLogout : onOpenCloudLogin}
            title={isCloudAuthenticated ? tr(lang, 'লগআউট', 'Logout') : tr(lang, 'অ্যাডমিন লগইন', 'Admin Login')}
            className={`w-full flex items-center justify-center p-2 rounded-lg text-xs transition ${
              isCloudAuthenticated
                ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                : 'bg-[#145343] text-white hover:bg-[#0f3f33]'
            }`}
          >
            {isCloudAuthenticated ? <LogOut className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto p-2 space-y-2">
        {visibleGroups.map(group => (
          <div key={group.key} className="space-y-0.5">
            {!collapsed && (
              <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-stone-400 dark:text-slate-500 truncate">
                {lang === 'bn' ? group.labelBn : group.labelEn}
              </div>
            )}
            {group.items.map(item => {
              const Icon = item.icon;
              const active = activeModule === item.id;
              const label = lang === 'bn' ? SIDEBAR_LABELS[item.id]?.bn : SIDEBAR_LABELS[item.id]?.en;
              const isAuditWithIssues = item.id === 'security-audit' && totalAuditIssues > 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectModule(item.id);
                    onCloseMobile();
                  }}
                  title={label}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition ${
                    active
                      ? 'bg-[#145343] dark:bg-emerald-700 text-white'
                      : isAuditWithIssues
                      ? 'text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/80 dark:hover:bg-amber-950/50'
                      : 'text-stone-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800/80'
                  } ${collapsed ? 'justify-center' : ''}`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    {isAuditWithIssues && !active ? (
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <Icon className="w-4 h-4 shrink-0" />
                    )}
                    {!collapsed && <span className="truncate text-left">{label}</span>}
                  </span>
                  {!collapsed && isAuditWithIssues && (
                    <span
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded tabular-nums shrink-0 ${
                        active
                          ? 'bg-white/20 text-white'
                          : auditErrorCount > 0
                          ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-200'
                          : 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200'
                      }`}
                    >
                      {totalAuditIssues}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      {!isMobileView && (
        <aside className={`hidden lg:block shrink-0 transition-all duration-200 ${collapsed ? 'w-16' : 'w-64'}`}>
          {sidebarContent}
        </aside>
      )}

      {/* Mobile / Compact View Drawer */}
      {mobileOpen && (
        <div className={`fixed inset-0 z-50 ${isMobileView ? 'flex' : 'lg:hidden flex'}`}>
          <div className="fixed inset-0 bg-black/45 backdrop-blur-xs" onClick={onCloseMobile} />
          <div className="relative w-72 max-w-[82vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}
    </>
  );
};
