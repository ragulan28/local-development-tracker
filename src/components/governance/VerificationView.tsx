import React, { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api-client.ts';
import { TRANSLATIONS } from '../../lib/i18n.ts';
import { LanguageCode, ProjectDTO, UserProfileDTO } from '../../types/app.ts';

interface VerificationViewProps {
  user: UserProfileDTO;
  language: LanguageCode;
  projects: ProjectDTO[];
  onRefresh: () => void;
}

export const VerificationView: React.FC<VerificationViewProps> = ({
  user,
  language,
  projects,
  onRefresh,
}) => {
  const t = TRANSLATIONS[language];
  const [selectedRejectId, setSelectedRejectId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(
    null
  );

  const presidentVaddaraIds = new Set(
    user.assignments
      .filter((a) => a.roleCode === 'VADDARA_PRESIDENT' && a.geographicUnitId)
      .map((a) => a.geographicUnitId!)
  );

  const eligibleProjects = projects.filter((p) => presidentVaddaraIds.has(p.vaddaraId));
  const pendingProjects = eligibleProjects.filter((p) => p.status === 'SUBMITTED');

  const submitDecision = async (projectId: string, decision: 'VERIFY' | 'REJECT') => {
    setBusyId(projectId);
    setFeedback(null);
    try {
      await apiFetch(`/api/projects/${projectId}/verify-decision`, {
        method: 'POST',
        body: {
          decision,
          reason: decision === 'REJECT' ? reason : undefined,
        },
      });
      setSelectedRejectId(null);
      setReason('');
      setFeedback({
        type: 'success',
        message:
          decision === 'VERIFY'
            ? 'Formal verification recorded and written to audit trail.'
            : 'Formal rejection with reason recorded in audit trail.',
      });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Decision could not be saved.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h1 className="text-lg font-semibold text-slate-900">{t.nav.verification}</h1>
        <p className="mt-1 text-sm text-slate-600">{t.governance.presidentRule}</p>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {pendingProjects.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          No submitted proposals awaiting formal Vaddara President verification.
        </div>
      ) : (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {pendingProjects.map((p) => (
            <div key={p.id} className="p-5 sm:p-6">
              <div className="flex flex-col gap-1">
                <h2 className="text-base font-semibold text-slate-900">{p.title}</h2>
                <div className="text-xs text-slate-500">
                  <span>{p.vaddaraNameEn}</span>
                  <span aria-hidden="true"> · </span>
                  <span>Submitted by {p.submitterName}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono tabular-nums">
                    {new Date(p.createdAt).toLocaleDateString()}
                  </span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                <div>
                  <span className="text-xs font-medium text-slate-500">Problem</span>
                  <p className="mt-1 text-slate-800">{p.existingProblem}</p>
                </div>
                <div>
                  <span className="text-xs font-medium text-slate-500">Proposed Solution</span>
                  <p className="mt-1 text-slate-800">{p.proposedSolution}</p>
                </div>
              </div>

              {/* Strictly TWO formal actions: Verify or Reject (with mandatory reason) */}
              <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  disabled={busyId === p.id}
                  onClick={() => submitDecision(p.id, 'VERIFY')}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {t.governance.verify}
                </button>

                <button
                  type="button"
                  disabled={busyId === p.id}
                  onClick={() => {
                    setSelectedRejectId(selectedRejectId === p.id ? null : p.id);
                    setReason('');
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-red-300 bg-white px-4 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  <XCircle className="h-4 w-4" />
                  {t.governance.reject}
                </button>
              </div>

              {selectedRejectId === p.id && (
                <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <label className="block text-xs font-semibold text-slate-800">
                    {t.governance.rejectReasonLabel}
                  </label>
                  <textarea
                    rows={3}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t.governance.rejectReasonPlaceholder}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900"
                  />
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedRejectId(null)}
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === p.id || reason.trim().length < 5}
                      onClick={() => submitDecision(p.id, 'REJECT')}
                      className="min-h-[40px] rounded-lg bg-red-700 px-4 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                    >
                      Confirm Formal Rejection
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
