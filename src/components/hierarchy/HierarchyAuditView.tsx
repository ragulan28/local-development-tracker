import React from 'react';
import { GEO_LEVEL_LABELS, getUnitName, TRANSLATIONS } from '../../lib/i18n.ts';
import { AuditLogDTO, GeographicUnitDTO, LanguageCode } from '../../types/app.ts';

interface HierarchyAuditViewProps {
  mode: 'hierarchy' | 'audit';
  language: LanguageCode;
  units: GeographicUnitDTO[];
  auditLogs: AuditLogDTO[];
}

const LEVEL_INDENT: Record<string, string> = {
  COUNTRY: 'pl-0',
  PROVINCE: 'pl-2.5 sm:pl-4',
  DISTRICT: 'pl-5 sm:pl-8',
  DIVISION: 'pl-7 sm:pl-12',
  VADDARA: 'pl-9 sm:pl-16',
};

export const HierarchyAuditView: React.FC<HierarchyAuditViewProps> = ({
  mode,
  language,
  units,
  auditLogs,
}) => {
  const t = TRANSLATIONS[language];

  if (mode === 'hierarchy') {
    return (
      <section className="rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white shadow-xs">
        <div className="border-b border-rose-100 px-4 py-3.5 sm:px-6 sm:py-4">
          <h1 className="text-base font-semibold text-slate-900">{t.hierarchy.title}</h1>
          <p className="mt-0.5 text-xs text-slate-600">{t.hierarchy.subtitle}</p>
        </div>

        <div className="divide-y divide-rose-100/80 px-4 py-2 sm:px-6">
          {units.map((u) => (
            <div
              key={u.id}
              className={`flex flex-wrap items-center justify-between gap-1.5 py-3 sm:gap-2 ${
                LEVEL_INDENT[u.level] || ''
              }`}
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900">
                  {getUnitName(u, language)}
                </div>
                <div className="text-xs text-slate-500">
                  <span>{GEO_LEVEL_LABELS[u.level]?.[language] || u.level}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono">{u.code}</span>
                  {u.isDemo && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>{t.common.demoTag}</span>
                    </>
                  )}
                </div>
              </div>
              <span className="max-w-full truncate font-mono text-[11px] text-slate-400 sm:text-xs">
                {u.lineagePath}
              </span>
            </div>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white shadow-xs">
      <div className="border-b border-rose-100 px-4 py-3.5 sm:px-6 sm:py-4">
        <h1 className="text-base font-semibold text-slate-900">{t.hierarchy.auditTitle}</h1>
        <p className="mt-0.5 text-xs text-slate-600">{t.hierarchy.auditSubtitle}</p>
      </div>

      {/* Mobile Audit Cards */}
      <div className="divide-y divide-rose-100/80 md:hidden">
        {auditLogs.map((log) => (
          <div key={log.id} className="space-y-1.5 p-4 text-xs">
            <div className="flex items-start justify-between gap-2">
              <span className="font-mono font-semibold text-slate-900 break-all">{log.action}</span>
              <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                {new Date(log.createdAt).toLocaleDateString()}
              </span>
            </div>
            <div className="text-slate-700">
              <span className="font-medium">{log.actorName || t.dashboard.systemActor}</span>
              {log.actorPhone && (
                <span className="font-mono text-[11px] text-slate-500"> · {log.actorPhone}</span>
              )}
            </div>
            <div className="text-[11px] text-slate-500">
              {log.targetType} / <span className="font-mono">{log.targetId.slice(0, 8)}</span>
              {' · '}
              <span className="font-mono tabular-nums">
                {new Date(log.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
            {(log.reason || log.newState) && (
              <div className="rounded-md bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700 break-words">
                {log.reason || JSON.stringify(log.newState)}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Desktop Table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-rose-200/80 bg-rose-50/60 font-medium text-rose-950">
            <tr>
              <th className="px-6 py-3">{t.hierarchy.colTimestamp}</th>
              <th className="px-4 py-3">{t.hierarchy.colActor}</th>
              <th className="px-4 py-3">{t.hierarchy.colAction}</th>
              <th className="px-4 py-3">{t.hierarchy.colTarget}</th>
              <th className="px-6 py-3">{t.hierarchy.colDetails}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {auditLogs.map((log) => (
              <tr key={log.id} className="hover:bg-slate-50/60">
                <td className="px-6 py-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                  {new Date(log.createdAt).toLocaleString()}
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-900">
                    {log.actorName || t.dashboard.systemActor}
                  </div>
                  {log.actorPhone && (
                    <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {log.actorPhone}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 font-mono text-slate-800">{log.action}</td>
                <td className="px-4 py-3 text-slate-600">
                  {log.targetType} / <span className="font-mono">{log.targetId.slice(0, 8)}</span>
                </td>
                <td className="px-6 py-3 text-slate-700">
                  {log.reason || (log.newState ? JSON.stringify(log.newState) : '—')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
