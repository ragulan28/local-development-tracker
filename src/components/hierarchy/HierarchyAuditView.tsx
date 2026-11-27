import React from 'react';
import { getUnitName } from '../../lib/i18n.ts';
import { AuditLogDTO, GeographicUnitDTO, LanguageCode } from '../../types/app.ts';

interface HierarchyAuditViewProps {
  mode: 'hierarchy' | 'audit';
  language: LanguageCode;
  units: GeographicUnitDTO[];
  auditLogs: AuditLogDTO[];
}

const LEVEL_INDENT: Record<string, string> = {
  COUNTRY: 'pl-0',
  PROVINCE: 'pl-4',
  DISTRICT: 'pl-8',
  DIVISION: 'pl-12',
  VADDARA: 'pl-16',
};

export const HierarchyAuditView: React.FC<HierarchyAuditViewProps> = ({
  mode,
  language,
  units,
  auditLogs,
}) => {
  if (mode === 'hierarchy') {
    return (
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h1 className="text-base font-semibold text-slate-900">
            Organizational &amp; Geographic Hierarchy
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Country → Province → District → Division → Vaddara lineage within your authorized scope.
          </p>
        </div>

        <div className="divide-y divide-slate-100 px-6 py-2">
          {units.map((u) => (
            <div
              key={u.id}
              className={`flex flex-wrap items-center justify-between gap-2 py-3 ${
                LEVEL_INDENT[u.level] || ''
              }`}
            >
              <div>
                <div className="text-sm font-medium text-slate-900">
                  {getUnitName(u, language)}
                </div>
                <div className="text-xs text-slate-500">
                  <span>{u.level}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono">{u.code}</span>
                  {u.isDemo && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>Demo</span>
                    </>
                  )}
                </div>
              </div>
              <span className="font-mono text-xs text-slate-400">{u.lineagePath}</span>
            </div>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-6 py-4">
        <h1 className="text-base font-semibold text-slate-900">Immutable Governance Audit Trail</h1>
        <p className="mt-0.5 text-xs text-slate-600">
          Records every authentication event, account administration change, alternate appointment, and formal governance decision.
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
            <tr>
              <th className="px-6 py-3">Timestamp</th>
              <th className="px-4 py-3">Actor</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Target</th>
              <th className="px-6 py-3">Reason / Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {auditLogs.map((log) => (
              <tr key={log.id} className="hover:bg-slate-50/60">
                <td className="px-6 py-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                  {new Date(log.createdAt).toLocaleString()}
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-900">{log.actorName || 'System'}</div>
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
