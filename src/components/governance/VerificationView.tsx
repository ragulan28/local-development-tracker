import React, { useState } from 'react';
import { CheckCircle2, MapPin, XCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api-client.ts';
import { CHANGE_FIELD_LABELS_I18N, labelOf, TRANSLATIONS } from '../../lib/i18n.ts';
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
  const [selectedRejectChangeId, setSelectedRejectChangeId] = useState<string | null>(null);
  const [changeRejectReason, setChangeRejectReason] = useState('');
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
  const pendingChangeItems = eligibleProjects.flatMap((p) =>
    (p.changeRequests || [])
      .filter((cr) => cr.status === 'PENDING')
      .map((cr) => ({ project: p, request: cr }))
  );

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
          decision === 'VERIFY' ? t.governance.verifiedToast : t.governance.rejectedToast,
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

  const reviewChangeRequest = async (
    projectId: string,
    requestId: string,
    decision: 'APPROVE' | 'REJECT'
  ) => {
    setBusyId(requestId);
    setFeedback(null);
    try {
      await apiFetch(`/api/projects/${projectId}/change-requests/${requestId}/review`, {
        method: 'POST',
        body: {
          decision,
          reviewNotes: decision === 'REJECT' ? changeRejectReason : undefined,
        },
      });
      setSelectedRejectChangeId(null);
      setChangeRejectReason('');
      setFeedback({
        type: 'success',
        message:
          decision === 'APPROVE'
            ? t.governance.changeApprovedToast
            : t.governance.changeRejectedToast,
      });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Change review could not be saved.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white p-4 shadow-xs sm:p-5">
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

      {/* Section 1: Pending Project Detail Change Approvals */}
      {pendingChangeItems.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-white overflow-hidden">
          <div className="border-b border-amber-200 bg-amber-50 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-amber-950">
              {t.governance.pendingChangeApprovals} ({pendingChangeItems.length})
            </h2>
            <p className="mt-0.5 text-xs text-amber-900/80">
              {t.governance.pendingChangeApprovalsHint}
            </p>
          </div>
          <div className="divide-y divide-slate-200">
            {pendingChangeItems.map(({ project, request }) => (
              <div key={request.id} className="p-5 space-y-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">{project.title}</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {t.governance.requestedBy} {request.requestedByName} ·{' '}
                    {new Date(request.createdAt).toLocaleString()}
                  </div>
                  <div className="mt-1.5 text-xs text-slate-800">
                    <span className="font-medium text-slate-600">
                      {t.governance.changeReason}:{' '}
                    </span>
                    {request.reason}
                  </div>
                </div>

                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/70 text-xs">
                  {Object.entries(request.proposedChanges).map(([field, nextVal]) => (
                    <div key={field} className="grid grid-cols-1 gap-1 px-3 py-2 sm:grid-cols-3">
                      <div className="font-medium text-slate-600">
                        {labelOf(CHANGE_FIELD_LABELS_I18N, field, language, field)}
                      </div>
                      <div className="text-slate-500 line-through">
                        {String(request.previousSnapshot[field] ?? '—')}
                      </div>
                      <div className="font-semibold text-emerald-800">→ {String(nextVal ?? '—')}</div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2 sm:flex-wrap sm:gap-2.5">
                  <button
                    type="button"
                    disabled={busyId === request.id}
                    onClick={() => reviewChangeRequest(project.id, request.id, 'APPROVE')}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 sm:min-h-[40px] sm:flex-initial sm:px-4"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span className="truncate">{t.governance.approveApplyChange}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === request.id}
                    onClick={() => {
                      setSelectedRejectChangeId(
                        selectedRejectChangeId === request.id ? null : request.id
                      );
                      setChangeRejectReason('');
                    }}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 sm:min-h-[40px] sm:flex-initial sm:px-4"
                  >
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span className="truncate">{t.governance.rejectChange}</span>
                  </button>
                </div>

                {selectedRejectChangeId === request.id && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                    <textarea
                      rows={2}
                      value={changeRejectReason}
                      onChange={(e) => setChangeRejectReason(e.target.value)}
                      placeholder={t.governance.rejectChangePlaceholder}
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedRejectChangeId(null)}
                        className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
                      >
                        {t.common.cancel}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === request.id || changeRejectReason.trim().length < 5}
                        onClick={() => reviewChangeRequest(project.id, request.id, 'REJECT')}
                        className="min-h-[36px] rounded-lg bg-red-700 px-3.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                      >
                        {t.governance.confirmRejectChange}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Section 2: Formal Proposal Verification Queue */}
      {pendingProjects.length === 0 ? (
        <div className="rounded-xl border border-rose-200/80 bg-white p-8 text-center text-sm text-slate-600 shadow-xs">
          {t.governance.noPendingProposals}
        </div>
      ) : (
        <div className="divide-y divide-rose-100 rounded-xl border border-rose-200/80 bg-white shadow-xs">
          {pendingProjects.map((p) => {
            const vaddaramName =
              language === 'ta'
                ? p.vaddaraNameTa
                : language === 'si'
                ? p.vaddaraNameSi
                : p.vaddaraNameEn;
            const dsDivisionName =
              language === 'ta'
                ? p.dsDivisionNameTa || p.dsDivisionNameEn
                : language === 'si'
                ? p.dsDivisionNameSi || p.dsDivisionNameEn
                : p.dsDivisionNameEn;
            const districtName =
              language === 'ta'
                ? p.districtNameTa || p.districtNameEn
                : language === 'si'
                ? p.districtNameSi || p.districtNameEn
                : p.districtNameEn;
            const provinceName =
              language === 'ta'
                ? p.provinceNameTa || p.provinceNameEn
                : language === 'si'
                ? p.provinceNameSi || p.provinceNameEn
                : p.provinceNameEn;

            return (
              <div key={p.id} className="p-4 sm:p-6">
                <div className="flex flex-col gap-1">
                  <h2 className="text-base font-semibold text-slate-900">{p.title}</h2>
                  <div className="text-xs text-slate-500">
                    <span>
                      {t.governance.submittedBy} {p.submitterName}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">
                      {new Date(p.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>

                {/* Structured 5-Level Address */}
                <div className="mt-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="flex items-start gap-2 text-xs text-slate-700">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-700" />
                    <div>
                      <span className="font-semibold text-slate-900">{p.locationDescription}</span>
                      {p.landmark && <span className="text-slate-500"> · {p.landmark}</span>}
                    </div>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-slate-200/70 pt-2 text-xs sm:grid-cols-5">
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.vaddaram}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">{vaddaramName}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.gsDivision}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {p.gsDivision || t.address.notSpecified}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.dsDivision}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {dsDivisionName || t.address.notSpecified}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.district}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {districtName || t.address.notSpecified}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-slate-500">{t.address.province}</dt>
                      <dd className="mt-0.5 font-medium text-slate-900">
                        {provinceName || t.address.notSpecified}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <span className="text-xs font-medium text-slate-500">
                      {t.governance.problem}
                    </span>
                    <p className="mt-1 text-slate-800">{p.existingProblem}</p>
                  </div>
                  <div>
                    <span className="text-xs font-medium text-slate-500">
                      {t.governance.proposedSolution}
                    </span>
                    <p className="mt-1 text-slate-800">{p.proposedSolution}</p>
                  </div>
                </div>

                {/* Strictly TWO formal actions: Verify or Reject (with mandatory reason) */}
                <div className="mt-5 flex items-center gap-2.5 border-t border-slate-100 pt-4 sm:flex-wrap sm:gap-3">
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => submitDecision(p.id, 'VERIFY')}
                    className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 sm:min-h-[44px] sm:flex-initial"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{t.governance.verify}</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => {
                      setSelectedRejectId(selectedRejectId === p.id ? null : p.id);
                      setReason('');
                    }}
                    className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-lg border border-red-300 bg-white px-4 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 sm:min-h-[44px] sm:flex-initial"
                  >
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span>{t.governance.reject}</span>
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
                        {t.governance.confirmFormalReject}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
