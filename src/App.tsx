import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  FileText,
  FolderKanban,
  GitBranch,
  Layers,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  ScrollText,
  User,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { LoginView } from './components/auth/LoginView.tsx';
import { BoardMemberChat } from './components/chat/BoardMemberChat.tsx';
import { DashboardOverview } from './components/dashboard/DashboardOverview.tsx';
import { VerificationView } from './components/governance/VerificationView.tsx';
import { HierarchyAuditView } from './components/hierarchy/HierarchyAuditView.tsx';
import { PWAInstallButton } from './components/navigation/PWAInstallButton.tsx';
import { ProjectsView } from './components/projects/ProjectsView.tsx';
import { AccountAdministrationView } from './components/users/AccountAdministrationView.tsx';
import { useOnlineStatus } from './hooks/usePWAInstall.ts';
import { apiFetch, setInMemoryToken } from './lib/api-client.ts';
import { GEO_LEVEL_LABELS, ROLE_LABELS, TRANSLATIONS } from './lib/i18n.ts';
import {
  AuditLogDTO,
  GeographicUnitDTO,
  LanguageCode,
  ProjectDTO,
  ScopedUserDTO,
  UserProfileDTO,
} from './types/app.ts';

interface NavItem {
  key: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export default function App() {
  const isOnline = useOnlineStatus();
  const [language, setLanguage] = useState<LanguageCode>('en');
  const [user, setUser] = useState<UserProfileDTO | null>(null);
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const [projects, setProjects] = useState<ProjectDTO[]>([]);
  const [scopedUsers, setScopedUsers] = useState<ScopedUserDTO[]>([]);
  const [units, setUnits] = useState<GeographicUnitDTO[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDTO[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [translatingProjects, setTranslatingProjects] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const t = TRANSLATIONS[language];

  const isBoardMemberPrimary = useMemo(() => {
    if (!user) return false;
    return (
      user.assignments.length > 0 &&
      user.assignments.every((a) => a.roleCode === 'BOARD_MEMBER')
    );
  }, [user]);

  const isPresidentPrimary = useMemo(() => {
    if (!user) return false;
    return user.assignments.some((a) => a.roleCode === 'VADDARA_PRESIDENT');
  }, [user]);

  const navItems: NavItem[] = useMemo(() => {
    if (!user) return [];
    const allowed = new Set(user.authorizedNavigation);
    const items: NavItem[] = [];

    if (allowed.has('chat')) {
      items.push({ key: 'chat', label: t.nav.chat, icon: MessageSquare });
    }
    if (allowed.has('dashboard')) {
      items.push({ key: 'dashboard', label: t.nav.dashboard, icon: LayoutDashboard });
    }
    if (allowed.has('projects')) {
      items.push({
        key: 'projects',
        label: isBoardMemberPrimary ? t.nav.myProjects : t.nav.projects,
        icon: FolderKanban,
      });
    }
    if (allowed.has('verification')) {
      items.push({ key: 'verification', label: t.nav.verification, icon: CheckSquare });
    }
    if (allowed.has('plans')) {
      items.push({ key: 'plans', label: t.nav.plans, icon: FileText });
    }
    if (allowed.has('consolidation')) {
      items.push({ key: 'consolidation', label: t.nav.consolidation, icon: Layers });
    }
    if (allowed.has('reports')) {
      items.push({ key: 'reports', label: t.nav.reports, icon: ScrollText });
    }
    if (allowed.has('users')) {
      items.push({
        key: 'users',
        label: isPresidentPrimary ? t.nav.boardMembers : t.nav.users,
        icon: Users,
      });
    }
    if (allowed.has('hierarchy')) {
      items.push({ key: 'hierarchy', label: t.nav.hierarchy, icon: GitBranch });
    }
    if (allowed.has('audit')) {
      items.push({ key: 'audit', label: t.nav.audit, icon: ScrollText });
    }
    items.push({ key: 'profile', label: t.nav.profile, icon: User });
    return items;
  }, [user, t, isBoardMemberPrimary, isPresidentPrimary]);

  const refreshWorkspaceData = useCallback(
    async (currentUser: UserProfileDTO, langOverride?: LanguageCode) => {
      const effectiveLang = langOverride ?? currentUser.preferredLanguage ?? 'en';
      setLoadingData(true);
      setDataError(null);
      try {
        const canAudit = currentUser.assignments.some((a) =>
          [
            'SUPER_ADMIN',
            'COUNTRY_COORDINATOR',
            'PROVINCIAL_COORDINATOR',
            'DISTRICT_COORDINATOR',
            'DIVISIONAL_COORDINATOR',
            'VADDARA_PRESIDENT',
          ].includes(a.roleCode)
        );

        const [projResult, usersResult, hierResult, auditResult] = await Promise.allSettled([
          apiFetch<{ projects: ProjectDTO[] }>(`/api/projects?lang=${encodeURIComponent(effectiveLang)}`),
          apiFetch<{ users: ScopedUserDTO[] }>('/api/users'),
          apiFetch<{ units: GeographicUnitDTO[] }>('/api/hierarchy/units'),
          canAudit
            ? apiFetch<{ logs: AuditLogDTO[] }>('/api/audit-logs')
            : Promise.resolve({ logs: [] as AuditLogDTO[] }),
        ]);

        const errors: string[] = [];

        if (projResult.status === 'fulfilled') {
          setProjects(projResult.value.projects || []);
        } else {
          errors.push(projResult.reason instanceof Error ? projResult.reason.message : 'Projects failed to load.');
        }

        if (usersResult.status === 'fulfilled') {
          setScopedUsers(usersResult.value.users || []);
        } else {
          errors.push(usersResult.reason instanceof Error ? usersResult.reason.message : 'Users failed to load.');
        }

        if (hierResult.status === 'fulfilled') {
          setUnits(hierResult.value.units || []);
        } else {
          errors.push(hierResult.reason instanceof Error ? hierResult.reason.message : 'Hierarchy failed to load.');
        }

        if (auditResult.status === 'fulfilled') {
          setAuditLogs(auditResult.value.logs || []);
        } else if (canAudit) {
          errors.push(auditResult.reason instanceof Error ? auditResult.reason.message : 'Audit logs failed to load.');
        }

        if (errors.length > 0) {
          setDataError(errors[0]);
        }
      } catch (err) {
        setDataError(err instanceof Error ? err.message : 'Failed to load workspace data.');
      } finally {
        setLoadingData(false);
      }
    },
    []
  );

  const handleAuthenticated = (profile: UserProfileDTO) => {
    if (!profile) {
      return;
    }
    const nextLang = profile.preferredLanguage || 'en';
    setUser(profile);
    setLanguage(nextLang);
    const nav = Array.isArray(profile.authorizedNavigation) ? profile.authorizedNavigation : [];
    const defaultTab = nav.includes('chat') ? 'chat' : nav[0] || 'profile';
    setActiveTab(defaultTab);
    refreshWorkspaceData(profile, nextLang);
  };

  const handleLanguageChange = async (nextLang: LanguageCode) => {
    setLanguage(nextLang);
    if (user) {
      setTranslatingProjects(true);
      try {
        const [langRes, projRes] = await Promise.allSettled([
          apiFetch<{ user: UserProfileDTO }>('/api/auth/language', {
            method: 'PATCH',
            body: { preferredLanguage: nextLang },
          }),
          apiFetch<{ projects: ProjectDTO[] }>(
            `/api/projects?lang=${encodeURIComponent(nextLang)}`
          ),
        ]);
        if (langRes.status === 'fulfilled' && langRes.value?.user) {
          setUser(langRes.value.user);
        }
        if (projRes.status === 'fulfilled' && Array.isArray(projRes.value?.projects)) {
          setProjects(projRes.value.projects);
        }
      } catch {
        // Keep UI switched even if network hiccups
      } finally {
        setTranslatingProjects(false);
      }
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    setInMemoryToken(null);
    setUser(null);
    setProjects([]);
    setScopedUsers([]);
    setUnits([]);
    setAuditLogs([]);
  };

  useEffect(() => {
    if (user && !navItems.some((item) => item.key === activeTab)) {
      setActiveTab(navItems[0]?.key || 'profile');
    }
  }, [user, navItems, activeTab]);

  if (!user) {
    return (
      <>
        <LoginView
          language={language}
          onLanguageChange={setLanguage}
          onAuthenticated={handleAuthenticated}
        />
        {!isOnline && (
          <div className="fixed bottom-4 left-4 right-4 z-50 flex items-center gap-2 rounded-lg bg-amber-800 px-4 py-2.5 text-xs font-medium text-white sm:left-4 sm:right-auto">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>{t.common.offline}</span>
          </div>
        )}
      </>
    );
  }

  // Mobile bottom navigation capped to max 5 ergonomic thumb targets;
  // when more than 5 items exist, place overflow items (including Profile & Sign Out) in a "More" bottom sheet
  const hasMobileOverflow = navItems.length > 5;
  const mobileBottomItems = hasMobileOverflow ? navItems.slice(0, 4) : navItems;
  const mobileOverflowItems = hasMobileOverflow ? navItems.slice(4) : [];
  const isOverflowActive = mobileOverflowItems.some((item) => item.key === activeTab);
  const moreLabel = language === 'ta' ? 'மேலும்' : language === 'si' ? 'තවත්' : 'More';
  const currentTabLabel = navItems.find((i) => i.key === activeTab)?.label || t.appName;

  return (
    <div className="flex min-h-[100dvh] bg-[#FAF6F7] text-slate-900">
      {/* Desktop Sidebar (256px) */}
      <aside className="hidden w-64 shrink-0 flex-col npp-brand-gradient text-white shadow-md lg:flex">
        <div className="flex items-center gap-3 border-b border-white/15 px-5 py-4">
          <img
            src="/npp-logo.png"
            alt="NPP Sri Lanka"
            className="h-9 w-9 rounded-lg object-cover ring-1 ring-white/25 shrink-0"
          />
          <div className="min-w-0">
            <div className="font-display text-base font-bold tracking-tight text-white truncate">
              {t.appName}
            </div>
            <div className="mt-1 truncate text-xs text-rose-300">{user.fullName}</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Primary">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-white text-rose-900 shadow-xs'
                    : 'text-rose-100/90 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-rose-800' : 'text-rose-300'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/15 p-3">
          <button
            type="button"
            onClick={handleLogout}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3.5 text-sm font-medium text-rose-100/90 transition-colors hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-4 w-4 text-rose-300" />
            <span>{t.signOut}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Sticky Top Bar (52px on mobile to respect 15% sticky cap) */}
        <header className="sticky top-0 z-30 flex h-[52px] items-center justify-between gap-2 border-b border-rose-200/70 bg-white/95 px-3 backdrop-blur-sm sm:h-[56px] sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-1.5 text-sm sm:gap-2">
            <img
              src="/npp-logo.png"
              alt="NPP Sri Lanka"
              className="h-6 w-6 rounded-md object-cover lg:hidden shrink-0"
            />
            <span className="font-display font-bold text-rose-900 lg:hidden">{t.appName}</span>
            <span className="hidden text-slate-400 lg:inline">{t.appName}</span>
            <span aria-hidden="true" className="text-slate-300">/</span>
            <span className="truncate font-semibold text-slate-900">{currentTabLabel}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0 sm:gap-2.5">
            <div className="flex items-center rounded-lg bg-rose-50/80 p-0.5 ring-1 ring-rose-200/70">
              {(['en', 'ta', 'si'] as LanguageCode[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleLanguageChange(code)}
                  className={`min-h-[34px] rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    language === code
                      ? 'bg-white text-rose-900 shadow-xs'
                      : 'text-slate-600 hover:text-rose-900'
                  }`}
                >
                  {code === 'en' ? 'EN' : code === 'ta' ? 'தமிழ்' : 'සිං'}
                </button>
              ))}
            </div>
            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>
          </div>
        </header>

        <main
          className={`mx-auto w-full max-w-6xl flex-1 lg:pb-8 ${
            activeTab === 'chat'
              ? 'px-2 pt-2 pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-6'
              : 'px-3 py-4 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-6'
          }`}
        >
          {translatingProjects && (
            <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900">
              {t.projects.translatingBanner}
            </div>
          )}

          {dataError && (
            <div className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <span>{dataError}</span>
              <button
                type="button"
                onClick={() => refreshWorkspaceData(user, language)}
                className="font-semibold underline"
              >
                {t.common.retry}
              </button>
            </div>
          )}

          {activeTab === 'chat' && (
            <BoardMemberChat
              user={user}
              language={language}
              projects={projects}
              onNavigate={setActiveTab}
              onProposalSubmitted={() => refreshWorkspaceData(user, language)}
            />
          )}

          {activeTab === 'dashboard' && (
            <DashboardOverview
              user={user}
              language={language}
              projects={projects}
              scopedUsers={scopedUsers}
              units={units}
              auditLogs={auditLogs}
              loading={loadingData}
              onRefresh={() => refreshWorkspaceData(user, language)}
              onNavigate={setActiveTab}
            />
          )}

          {(activeTab === 'projects' ||
            activeTab === 'plans' ||
            activeTab === 'consolidation') && (
            <div className="space-y-4">
              {(activeTab === 'plans' || activeTab === 'consolidation') && (
                <div className="rounded-xl border border-rose-200/80 bg-white p-5 shadow-xs">
                  <h1 className="text-base font-semibold text-slate-900">
                    {activeTab === 'plans'
                      ? t.plansBanner.plansTitle
                      : t.plansBanner.consolidationTitle}
                  </h1>
                  <p className="mt-1 text-xs text-slate-600">{t.plansBanner.description}</p>
                </div>
              )}
              <ProjectsView
                user={user}
                language={language}
                projects={projects}
                loading={loadingData}
                onRefresh={() => refreshWorkspaceData(user, language)}
              />
            </div>
          )}

          {activeTab === 'verification' && (
            <VerificationView
              user={user}
              language={language}
              projects={projects}
              onRefresh={() => refreshWorkspaceData(user, language)}
            />
          )}

          {activeTab === 'users' && (
            <AccountAdministrationView
              user={user}
              language={language}
              scopedUsers={scopedUsers}
              units={units}
              onRefresh={() => refreshWorkspaceData(user, language)}
            />
          )}

          {activeTab === 'hierarchy' && (
            <HierarchyAuditView
              mode="hierarchy"
              language={language}
              units={units}
              auditLogs={auditLogs}
            />
          )}

          {(activeTab === 'audit' || activeTab === 'reports') && (
            <HierarchyAuditView
              mode="audit"
              language={language}
              units={units}
              auditLogs={auditLogs}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileSettingsPanel
              user={user}
              language={language}
              onUpdated={(updated) => setUser(updated)}
              onLogout={handleLogout}
            />
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation (56px height + safe-area inset) */}
      <nav
        aria-label="Mobile Navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-rose-200/70 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm lg:hidden"
      >
        <div
          className="grid h-14 items-center"
          style={{
            gridTemplateColumns: `repeat(${
              mobileBottomItems.length + (hasMobileOverflow ? 1 : 0)
            }, minmax(0, 1fr))`,
          }}
        >
          {mobileBottomItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.key && !mobileMoreOpen;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveTab(item.key);
                  setMobileMoreOpen(false);
                }}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 px-1 transition-colors ${
                  isActive ? 'text-rose-800' : 'text-slate-500'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="max-w-full truncate text-[10px] font-medium">{item.label}</span>
              </button>
            );
          })}

          {hasMobileOverflow && (
            <button
              type="button"
              onClick={() => setMobileMoreOpen((v) => !v)}
              aria-expanded={mobileMoreOpen}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 px-1 transition-colors ${
                mobileMoreOpen || isOverflowActive ? 'text-rose-800' : 'text-slate-500'
              }`}
            >
              <MoreHorizontal className="h-5 w-5" />
              <span className="max-w-full truncate text-[10px] font-medium">{moreLabel}</span>
            </button>
          )}
        </div>
      </nav>

      {/* Mobile "More" Bottom Sheet for Overflow Navigation Items */}
      {mobileMoreOpen && hasMobileOverflow && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-slate-900/50 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMoreOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={moreLabel}
        >
          <div
            className="w-full rounded-t-3xl border-t border-rose-200/80 bg-white pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto my-2.5 h-1 w-10 rounded-full bg-rose-200" />
            <div className="flex items-center justify-between border-b border-rose-100 px-5 pb-3 pt-1">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900">{user.fullName}</div>
                <div className="truncate font-mono text-xs text-slate-500 tabular-nums">
                  {user.phoneNumber}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label="Close menu"
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[60dvh] space-y-1 overflow-y-auto p-3">
              {mobileOverflowItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.key);
                      setMobileMoreOpen(false);
                    }}
                    className={`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-4 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-rose-50 text-rose-900'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-rose-800' : 'text-slate-500'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 pt-3">
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  void handleLogout();
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-4 w-4" />
                <span>{t.signOut}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-Intrusive Offline Connectivity Banner */}
      {!isOnline && (
        <div className="fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-3 right-3 z-50 flex items-center gap-2 rounded-lg bg-amber-800 px-4 py-2.5 text-xs font-medium text-white lg:bottom-4 lg:left-auto lg:right-4">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>{t.common.offline}</span>
        </div>
      )}
    </div>
  );
}

const ProfileSettingsPanel: React.FC<{
  user: UserProfileDTO;
  language: LanguageCode;
  onUpdated: (user: UserProfileDTO) => void;
  onLogout: () => void;
}> = ({ user, language, onUpdated, onLogout }) => {
  const t = TRANSLATIONS[language];
  const [fullName, setFullName] = useState(user.fullName);
  const [phoneNumber, setPhoneNumber] = useState(
    user.phoneNumber === '+94000000001' ? '' : user.phoneNumber
  );
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const body: Record<string, string> = {};
      if (fullName.trim() && fullName.trim() !== user.fullName) body.fullName = fullName.trim();
      if (phoneNumber.trim() && phoneNumber.trim() !== user.phoneNumber) {
        body.phoneNumber = phoneNumber.trim();
      }
      if (newPassword.trim()) body.newPassword = newPassword.trim();

      if (Object.keys(body).length === 0) {
        setMessage({ type: 'success', text: t.profile.noChanges });
        setSaving(false);
        return;
      }

      const res = await apiFetch<{ user: UserProfileDTO }>('/api/auth/profile', {
        method: 'PATCH',
        body,
      });
      onUpdated(res.user);
      setNewPassword('');
      setMessage({ type: 'success', text: t.profile.updatedToast });
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not update profile.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-4 sm:space-y-6">
      <section className="rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white p-4 shadow-xs sm:p-6">
        <h1 className="text-lg font-semibold text-slate-900">{user.fullName}</h1>
        <div className="mt-1 font-mono text-sm text-slate-600 tabular-nums">
          {user.phoneNumber}
          {user.email ? ` · ${user.email}` : ''}
          {user.isDemo ? ` · ${t.common.demoTag}` : ''}
        </div>

        <div className="mt-6 border-t border-rose-100 pt-5">
          <h2 className="text-xs font-semibold text-slate-500">
            {t.profile.activeAssignments}
          </h2>
          <div className="mt-3 divide-y divide-rose-100">
            {user.assignments.map((a) => {
              const unitName =
                language === 'ta'
                  ? a.geographicUnitNameTa || a.geographicUnitNameEn
                  : language === 'si'
                  ? a.geographicUnitNameSi || a.geographicUnitNameEn
                  : a.geographicUnitNameEn;
              const levelLabel = a.geographicUnitLevel
                ? GEO_LEVEL_LABELS[a.geographicUnitLevel][language]
                : null;
              return (
                <div key={a.assignmentId} className="py-2.5 text-sm">
                  <div className="font-medium text-slate-900">
                    {ROLE_LABELS[a.roleCode][language]}
                    {a.isAlternateAppointment ? ` ${t.profile.alternateAppointment}` : ''}
                  </div>
                  <div className="text-xs text-slate-500">
                    {unitName
                      ? `${unitName}${levelLabel ? ` (${levelLabel})` : ''}`
                      : t.profile.systemWideAdminOnly}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-rose-100 pt-5">
          <PWAInstallButton />
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-rose-200 bg-white px-4 text-sm font-medium text-rose-900 hover:bg-rose-50"
          >
            <LogOut className="h-4 w-4" />
            {t.signOut}
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-rose-200/80 bg-white p-4 shadow-xs sm:p-6">
        <h2 className="text-base font-semibold text-slate-900">{t.profile.credentialsHeading}</h2>
        <p className="mt-1 text-xs text-slate-600">{t.profile.credentialsHint}</p>

        {message && (
          <div
            className={`mt-4 rounded-lg border px-4 py-2.5 text-sm ${
              message.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-900'
            }`}
          >
            {message.text}
          </div>
        )}

        <form onSubmit={handleSave} className="mt-4 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              {t.profile.fullName}
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              {t.profile.mobileLabel}
            </label>
            <input
              type="tel"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              placeholder="0771234567"
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              {t.profile.newPasswordLabel}
            </label>
            <input
              type="password"
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t.profile.newPasswordPlaceholder}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[46px] w-full rounded-lg bg-rose-800 px-5 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-50 sm:min-h-[44px] sm:w-auto"
          >
            {saving ? t.profile.saving : t.common.save}
          </button>
        </form>
      </section>
    </div>
  );
};
