import React from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { ROLE_LABELS, TRANSLATIONS } from '../../lib/i18n.ts';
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
    <div className="space-y-6">
      {/* Header Summary */}
      <section className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-rose-800">
            {user.assignments.map((a) => ROLE_LABELS[a.roleCode][language]).join(' · ')}
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            {user.fullName}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            {isSuperAdminOnly
              ? t.governance.superAdminRule
              : 'All records below are filtered strictly on the server to your authorized organizational and geographic scope.'}
          </p>
        </div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        )}
      </section>

      {/* Single-elevation KPI Strip */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Scoped Accounts</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {loading && scopedUsers.length === 0 ? '—' : scopedUsers.length}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Geographic Units</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {loading && units.length === 0 ? '—' : units.length}
          </div>
        </div>
        {!isSuperAdminOnly ? (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-medium text-slate-500">Pending Verification</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
                {loading && projects.length === 0 ? '—' : submittedCount}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-medium text-slate-500">Verified Proposals</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
                {loading && projects.length === 0 ? '—' : verifiedCount}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-medium text-slate-500">Active Accounts</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
                {loading && scopedUsers.length === 0 ? '—' : activeAccountsCount}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-medium text-slate-500">Audit Events Logged</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {loading && auditLogs.length === 0 ? '—' : auditLogs.length}
              </div>
            </div>
          </>
        )}
      </section>

      {/* Authorized Next Actions & Recent Records */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-base font-semibold text-slate-900">
              {isSuperAdminOnly ? 'Recent Audit Activity' : 'Recent Proposals in Scope'}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate(isSuperAdminOnly ? 'audit' : 'projects')}
              className="inline-flex items-center gap-1 text-xs font-medium text-rose-800 hover:underline"
            >
              View all
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {isSuperAdminOnly ? (
            loading && auditLogs.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">Loading recent audit events...</p>
            ) : auditLogs.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">No audit events recorded yet.</p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 text-sm">
                {auditLogs.slice(0, 6).map((log) => (
                  <div key={log.id} className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <div className="font-mono text-xs font-medium text-slate-900">{log.action}</div>
                      <div className="text-xs text-slate-500">
                        {log.actorName || 'System'} · {log.targetType}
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
            <p className="mt-4 text-sm text-slate-500">Loading proposals in your scope...</p>
          ) : projects.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No proposals recorded yet in this scope.</p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100">
              {projects.slice(0, 5).map((p) => {
                const addressLine = [
                  p.vaddaraNameEn,
                  p.gsDivision ? `GS: ${p.gsDivision}` : null,
                  p.dsDivisionNameEn,
                  p.districtNameEn,
                  p.provinceNameEn,
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <div key={p.id} className="py-3">
                    <div className="text-sm font-medium text-slate-900">{p.title}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">{p.status}</span>
                      <span aria-hidden="true"> · </span>
                      <span>Priority: {p.latestPriority?.communityPriority ?? 'Unrated'}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">{addressLine}</div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
          <h2 className="border-b border-slate-100 pb-3 text-base font-semibold text-slate-900">
            {isSuperAdminOnly ? 'System Administration Summary' : 'Phase 1 Active Governance Scope'}
          </h2>
          <dl className="mt-4 space-y-3 text-sm">
            {isSuperAdminOnly ? (
              <>
                <div className="flex items-center justify-between">
                  <dt className="text-slate-600">Inactive Accounts</dt>
                  <dd className="font-mono font-medium text-slate-900 tabular-nums">
                    {inactiveAccountsCount}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-slate-600">Governance Role</dt>
                  <dd className="text-xs font-medium text-slate-700">Technical Admin Only</dd>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between">
                <dt className="text-slate-600">Rejected Proposals</dt>
                <dd className="font-mono font-medium text-slate-900 tabular-nums">{rejectedCount}</dd>
              </div>
            )}
            <div className="flex items-center justify-between">
              <dt className="text-slate-600">Government Boundary</dt>
              <dd className="text-xs font-medium text-slate-700">Submission Tracking Only</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-600">Public Registration</dt>
              <dd className="text-xs font-medium text-slate-700">Disabled (Delegated Only)</dd>
            </div>
          </dl>

          <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
            {user.authorizedNavigation.includes('verification') && (
              <button
                type="button"
                onClick={() => onNavigate('verification')}
                className="min-h-[44px] rounded-lg bg-rose-800 px-4 text-xs font-semibold text-white hover:bg-rose-900"
              >
                Open Verification Queue
              </button>
            )}
            {user.authorizedNavigation.includes('users') && (
              <button
                type="button"
                onClick={() => onNavigate('users')}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Manage Scoped Accounts
              </button>
            )}
            {user.authorizedNavigation.includes('hierarchy') && (
              <button
                type="button"
                onClick={() => onNavigate('hierarchy')}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Inspect Hierarchy
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
