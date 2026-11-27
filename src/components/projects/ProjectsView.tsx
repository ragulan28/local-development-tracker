import React, { useState } from 'react';
import { Edit3, Search, X } from 'lucide-react';
import { apiFetch } from '../../lib/api-client.ts';
import { TRANSLATIONS } from '../../lib/i18n.ts';
import { LanguageCode, ProjectDTO, UserProfileDTO } from '../../types/app.ts';

interface ProjectsViewProps {
  user: UserProfileDTO;
  language: LanguageCode;
  projects: ProjectDTO[];
  loading: boolean;
  onRefresh: () => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  user,
  language,
  projects,
  loading,
  onRefresh,
}) => {
  const t = TRANSLATIONS[language];
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [editingProject, setEditingProject] = useState<ProjectDTO | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editProblem, setEditProblem] = useState('');
  const [editSolution, setEditSolution] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canEdit = (p: ProjectDTO) => {
    const isPresident = user.assignments.some(
      (a) => a.roleCode === 'VADDARA_PRESIDENT' && a.geographicUnitId === p.vaddaraId
    );
    if (isPresident) return true;
    const isOwnBoardMember = user.assignments.some(
      (a) =>
        a.roleCode === 'BOARD_MEMBER' &&
        a.geographicUnitId === p.vaddaraId &&
        p.submittedByUserId === user.id
    );
    return isOwnBoardMember;
  };

  const openEdit = (p: ProjectDTO) => {
    setEditingProject(p);
    setEditTitle(p.title);
    setEditLocation(p.locationDescription);
    setEditProblem(p.existingProblem);
    setEditSolution(p.proposedSolution);
    setError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProject) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/projects/${editingProject.id}`, {
        method: 'PATCH',
        body: {
          title: editTitle,
          locationDescription: editLocation,
          existingProblem: editProblem,
          proposedSolution: editSolution,
        },
      });
      setEditingProject(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update proposal.');
    } finally {
      setSaving(false);
    }
  };

  const filtered = projects.filter((p) => {
    const matchesStatus = statusFilter === 'ALL' || p.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      p.title.toLowerCase().includes(q) ||
      p.locationDescription.toLowerCase().includes(q) ||
      p.vaddaraNameEn.toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  const statusTone = (status: string) => {
    if (status === 'VERIFIED') return 'text-emerald-700 font-semibold';
    if (status === 'REJECTED') return 'text-red-700 font-semibold';
    if (status === 'SUBMITTED') return 'text-amber-700 font-semibold';
    return 'text-slate-700 font-medium';
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        {t.common.loading}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title, Vaddara, or location..."
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white pl-10 pr-4 text-sm text-slate-900 focus:border-rose-700 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {['ALL', 'SUBMITTED', 'VERIFIED', 'REJECTED'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'ALL' ? 'All' : st.charAt(0) + st.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm font-medium text-slate-800">No proposals found in your geographic scope.</p>
          <p className="mt-1 text-xs text-slate-500">
            Proposals submitted by authorized Vaddara Sabai Board Members appear here.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {filtered.map((p) => {
            const vaddaraName =
              language === 'ta'
                ? p.vaddaraNameTa
                : language === 'si'
                ? p.vaddaraNameSi
                : p.vaddaraNameEn;

            return (
              <article key={p.id} className="p-5 sm:p-6">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">{p.title}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className={statusTone(p.status)}>{p.status}</span>
                      <span aria-hidden="true">·</span>
                      <span>{vaddaraName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{p.category.replace(/_/g, ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span>Submitted by {p.submitterName}</span>
                      {p.isDemo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500">{t.common.demoTag}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {canEdit(p) && (
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <div className="text-xs font-medium text-slate-500">Existing Problem</div>
                    <p className="mt-1 leading-relaxed text-slate-800">{p.existingProblem}</p>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-slate-500">Proposed Solution</div>
                    <p className="mt-1 leading-relaxed text-slate-800">{p.proposedSolution}</p>
                  </div>
                </div>

                {/* Separated Priority, Readiness, and Indicative Costing */}
                <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-slate-500">Community Priority</span>
                    <div className="mt-0.5 font-semibold text-slate-900">
                      {p.latestPriority?.communityPriority ?? 'Not assessed'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">Proposal Readiness</span>
                    <div className="mt-0.5 font-semibold text-slate-900">
                      {p.latestPriority?.proposalReadiness?.replace(/_/g, ' ') ?? 'Pending review'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">
                      {p.latestCostEstimate?.estimateType === 'OFFICIAL_GOVERNMENT'
                        ? 'Official Government Estimate'
                        : 'Indicative Estimate'}
                    </span>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {p.latestCostEstimate
                        ? `LKR ${p.latestCostEstimate.amountLkr.toLocaleString()}`
                        : 'Not estimated'}
                    </div>
                    {p.latestCostEstimate?.estimateType === 'AI_INDICATIVE' && (
                      <p className="mt-0.5 text-[11px] text-amber-800">
                        {t.governance.indicativeCostWarning}
                      </p>
                    )}
                  </div>
                </div>

                {p.verificationHistory.length > 0 && (
                  <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-600">
                    <span className="font-medium text-slate-800">Verification Record: </span>
                    {p.verificationHistory[0].decision} by {p.verificationHistory[0].decidedByName}
                    {p.verificationHistory[0].isAlternatePresident ? ' (Alternate President)' : ''}
                    {p.verificationHistory[0].reason ? ` — ${p.verificationHistory[0].reason}` : ''}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Edit Modal (strictly for own Board Member proposal or Vaddara President) */}
      {editingProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-semibold text-slate-900">Edit Proposal Details</h3>
              <button
                type="button"
                onClick={() => setEditingProject(null)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                {error}
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Title</label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Location</label>
                <input
                  type="text"
                  required
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Existing Problem</label>
                <textarea
                  rows={3}
                  required
                  value={editProblem}
                  onChange={(e) => setEditProblem(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Proposed Solution</label>
                <textarea
                  rows={3}
                  required
                  value={editSolution}
                  onChange={(e) => setEditSolution(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-3 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingProject(null)}
                  className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] rounded-lg bg-rose-800 px-5 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
