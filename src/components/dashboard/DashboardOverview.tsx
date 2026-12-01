import React from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import {
  labelOf,
  PRIORITY_LABELS,
  ROLE_LABELS,
  STATUS_LABELS,
  TRANSLATIONS,
} from '../../lib/i18n.ts';
import {
  AuditLogDTO,
  GeographicUnitDTO,
  LanguageCode,
  ProjectDTO,
  ScopedUserDTO,
  UserProfileDTO,
} from '../../types/app.ts';

interface DashboardOverviewProps {
  user: UserProfileDTO;
  language: LanguageCode;
  projects: ProjectDTO[];
  scopedUsers: ScopedUserDTO[];
  units: GeographicUnitDTO[];
  auditLogs: AuditLogDTO[];
  loading?: boolean;
  onRefresh?: () => void;
  onNavigate: (tab: string) => void;
}

function pickGeo(
  en: string | null | undefined,
  ta: string | null | undefined,
  si: string | null | undefined,
  language: LanguageCode
): string | null {
  if (language === 'ta') return ta || en || null;
  if (language === 'si') return si || en || null;
  return en || null;
}

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  user,
  language,
  projects,
  scopedUsers,
  units,
  auditLogs,
  loading = false,
  onRefresh,
  onNavigate,
}) => {
  const t = TRANSLATIONS[language];
  const isSuperAdminOnly =
    user.assignments.length > 0 && user.assignments.every((a) => a.roleCode === 'SUPER_ADMIN');

  const submittedCount = projects.filter((p) => p.status === 'SUBMITTED').length;
  const verifiedCount = projects.filter((p) => p.status === 'VERIFIED').length;
  const rejectedCount = projects.filter((p) => p.status === 'REJECTED').length;
  const activeAccountsCount = scopedUsers.filter((u) => u.isActive).length;
  const inactiveAccountsCount = scopedUsers.length - activeAccountsCount;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header Summary */}
      <section className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white p-4 shadow-xs sm:gap-4 sm:p-6">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-rose-800">
            {user.assignments.map((a) => ROLE_LABELS[a.roleCode][language]).join(' · ')}
          </div>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            {user.fullName}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            {isSuperAdminOnly ? t.governance.superAdminRule : t.dashboard.scopeNotice}
          </p>
        </div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border border-rose-200 bg-white px-3.5 text-xs font-medium text-rose-900 hover:bg-rose-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? t.dashboard.refreshing : t.dashboard.refresh}</span>
          </button>
        )}
      </section>

      {/* Single-elevation KPI Strip */}
      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-rose-200/75 bg-white p-4 shadow-xs sm:p-5">
          <div className="text-xs font-medium text-slate-500">{t.dashboard.scopedAccounts}</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums sm:mt-2">
            {loading && scopedUsers.length === 0 ? '—' : scopedUsers.length}
          </div>
        </div>
        <div className="rounded-xl border border-rose-200/75 bg-white p-4 shadow-xs sm:p-5">
          <div className="text-xs font-medium text-slate-500">{t.dashboard.geographicUnits}</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums sm:mt-2">
            {loading && units.length === 0 ? '—' : units.length}
          </div>
        </div>
        {!isSuperAdminOnly ? (
          <>
            <div className="rounded-xl border border-rose-200/75 bg-white p-4 shadow-xs sm:p-5">
              <div className="text-xs font-medium text-slate-500">
                {t.dashboard.pendingVerification}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-amber-700 tabular-nums sm:mt-2">
                {loading && projects.length === 0 ? '—' : submittedCount}
              </div>
            </div>
            <div className="rounded-xl border border-rose-200/75 bg-white p-4 shadow-xs sm:p-5">
              <div className="text-xs font-medium text-slate-500">
                {t.dashboard.verifiedProposals}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-emerald-700 tabular-nums sm:mt-2">
                {loading && projects.length === 0 ? '—' : verifiedCount}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-xl border border-rose-200/75 bg-white p-4 shadow-xs sm:p-5">
              <div className="text-xs font-medium text-slate-500">{t.dashboard.activeAccounts}</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-emerald-700 tabular-nums sm:mt-2">
                {loading && scopedUsers.length === 0 ? '—' : activeAccountsCount}
              </div>
            </div>
            <div className="rounded-xl border border-rose-200/75 bg-white p-4 shadow-xs sm:p-5">
              <div className="text-xs font-medium text-slate-500">
                {t.dashboard.auditEventsLogged}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums sm:mt-2">
                {loading && auditLogs.length === 0 ? '—' : auditLogs.length}
              </div>
            </div>
          </>
        )}
      </section>

      {/* Authorized Next Actions & Recent Records */}
      <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-rose-200/80 bg-white p-4 shadow-xs sm:p-6 lg:col-span-7">
          <div className="flex items-center justify-between border-b border-rose-100 pb-3">
            <h2 className="text-base font-semibold text-slate-900">
              {isSuperAdminOnly ? t.dashboard.recentAudit : t.dashboard.recentProposals}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate(isSuperAdminOnly ? 'audit' : 'projects')}
              className="inline-flex items-center gap-1 text-xs font-medium text-rose-800 hover:underline"
            >
              {t.dashboard.viewAll}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {isSuperAdminOnly ? (
            loading && auditLogs.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">{t.dashboard.loadingAudit}</p>
            ) : auditLogs.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">{t.dashboard.noAudit}</p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 text-sm">
                {auditLogs.slice(0, 6).map((log) => (
                  <div key={log.id} className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <div className="font-mono text-xs font-medium text-slate-900">{log.action}</div>
                      <div className="text-xs text-slate-500">
                        {log.actorName || t.dashboard.systemActor} · {log.targetType}
                      </div>
                    </div>
                    <div className="font-mono text-xs text-slate-400 tabular-nums">
                      {new Date(log.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : loading && projects.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">{t.dashboard.loadingProposals}</p>
          ) : projects.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">{t.dashboard.noProposals}</p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100">
              {projects.slice(0, 5).map((p) => {
                const addressLine = [
                  pickGeo(p.vaddaraNameEn, p.vaddaraNameTa, p.vaddaraNameSi, language),
                  p.gsDivision ? `${t.address.gsDivision}: ${p.gsDivision}` : null,
                  pickGeo(p.dsDivisionNameEn, p.dsDivisionNameTa, p.dsDivisionNameSi, language),
                  pickGeo(p.districtNameEn, p.districtNameTa, p.districtNameSi, language),
                  pickGeo(p.provinceNameEn, p.provinceNameTa, p.provinceNameSi, language),
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <div key={p.id} className="py-3">
                    <div className="text-sm font-medium text-slate-900">{p.title}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        {labelOf(STATUS_LABELS, p.status, language)}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        {t.projects.priority}:{' '}
                        {p.latestPriority?.communityPriority
                          ? labelOf(PRIORITY_LABELS, p.latestPriority.communityPriority, language)
                          : t.projects.unrated}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">{addressLine}</div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-rose-200/80 bg-white p-4 shadow-xs sm:p-6 lg:col-span-5">
          <h2 className="border-b border-rose-100 pb-3 text-base font-semibold text-slate-900">
            {isSuperAdminOnly ? t.dashboard.sysAdminSummary : t.dashboard.governanceScopeSummary}
          </h2>
          <dl className="mt-4 space-y-3 text-sm">
            {isSuperAdminOnly ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">{t.dashboard.inactiveAccounts}</dt>
                  <dd className="font-mono font-medium text-slate-900 tabular-nums">
                    {inactiveAccountsCount}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">{t.dashboard.governanceRole}</dt>
                  <dd className="text-right text-xs font-medium text-slate-700">
                    {t.dashboard.technicalAdminOnly}
                  </dd>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-600">{t.dashboard.rejectedProposals}</dt>
                <dd className="font-mono font-medium text-slate-900 tabular-nums">{rejectedCount}</dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-600">{t.dashboard.governmentBoundary}</dt>
              <dd className="text-right text-xs font-medium text-slate-700">
                {t.dashboard.submissionTrackingOnly}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-600">{t.dashboard.publicRegistration}</dt>
              <dd className="text-right text-xs font-medium text-slate-700">
                {t.dashboard.disabledDelegatedOnly}
              </dd>
            </div>
          </dl>

          <div className="mt-5 flex flex-col gap-2 border-t border-rose-100 pt-4 sm:flex-row sm:flex-wrap">
            {user.authorizedNavigation.includes('verification') && (
              <button
                type="button"
                onClick={() => onNavigate('verification')}
                className="min-h-[44px] w-full rounded-lg bg-rose-800 px-4 text-xs font-semibold text-white hover:bg-rose-900 sm:w-auto"
              >
                {t.dashboard.openVerificationQueue}
              </button>
            )}
            {user.authorizedNavigation.includes('users') && (
              <button
                type="button"
                onClick={() => onNavigate('users')}
                className="min-h-[44px] w-full rounded-lg border border-rose-200 bg-white px-4 text-xs font-semibold text-rose-900 hover:bg-rose-50 sm:w-auto"
              >
                {t.dashboard.manageScopedAccounts}
              </button>
            )}
            {user.authorizedNavigation.includes('hierarchy') && (
              <button
                type="button"
                onClick={() => onNavigate('hierarchy')}
                className="min-h-[44px] w-full rounded-lg border border-rose-200 bg-white px-4 text-xs font-semibold text-rose-900 hover:bg-rose-50 sm:w-auto"
              >
                {t.dashboard.inspectHierarchy}
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
