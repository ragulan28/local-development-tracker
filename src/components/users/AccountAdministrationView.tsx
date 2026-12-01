import React, { useMemo, useState } from 'react';
import { KeyRound, ShieldAlert, UserCheck, UserPlus, UserX } from 'lucide-react';
import { apiFetch } from '../../lib/api-client.ts';
import { GEO_LEVEL_LABELS, getUnitName, ROLE_LABELS, TRANSLATIONS } from '../../lib/i18n.ts';
import {
  GeographicUnitDTO,
  GeoLevel,
  LanguageCode,
  RoleCode,
  ScopedUserDTO,
  UserProfileDTO,
} from '../../types/app.ts';

interface AccountAdministrationViewProps {
  user: UserProfileDTO;
  language: LanguageCode;
  scopedUsers: ScopedUserDTO[];
  units: GeographicUnitDTO[];
  onRefresh: () => void;
}

const DELEGATED_MAP: Record<RoleCode, RoleCode[]> = {
  SUPER_ADMIN: [
    'COUNTRY_COORDINATOR',
    'PROVINCIAL_COORDINATOR',
    'DISTRICT_COORDINATOR',
    'DIVISIONAL_COORDINATOR',
    'VADDARA_PRESIDENT',
    'BOARD_MEMBER',
    'SUPER_ADMIN',
  ],
  COUNTRY_COORDINATOR: ['PROVINCIAL_COORDINATOR'],
  PROVINCIAL_COORDINATOR: ['DISTRICT_COORDINATOR'],
  DISTRICT_COORDINATOR: ['DIVISIONAL_COORDINATOR'],
  DIVISIONAL_COORDINATOR: ['VADDARA_PRESIDENT'],
  VADDARA_PRESIDENT: ['BOARD_MEMBER'],
  BOARD_MEMBER: [],
};

const EXPECTED_LEVEL: Record<RoleCode, GeoLevel | null> = {
  SUPER_ADMIN: null,
  COUNTRY_COORDINATOR: 'COUNTRY',
  PROVINCIAL_COORDINATOR: 'PROVINCE',
  DISTRICT_COORDINATOR: 'DISTRICT',
  DIVISIONAL_COORDINATOR: 'DIVISION',
  VADDARA_PRESIDENT: 'VADDARA',
  BOARD_MEMBER: 'VADDARA',
};

export const AccountAdministrationView: React.FC<AccountAdministrationViewProps> = ({
  user,
  language,
  scopedUsers,
  units,
  onRefresh,
}) => {
  const t = TRANSLATIONS[language];

  const creatableRoles = useMemo(() => {
    const allowed = new Set<RoleCode>();
    for (const a of user.assignments) {
      for (const target of DELEGATED_MAP[a.roleCode] || []) {
        allowed.add(target);
      }
    }
    return Array.from(allowed);
  }, [user.assignments]);

  const isDistrictCoordinator = user.assignments.some((a) => a.roleCode === 'DISTRICT_COORDINATOR');
  const districtVaddaras = useMemo(
    () => units.filter((u) => u.level === 'VADDARA'),
    [units]
  );

  // Create Account State
  const [phoneNumber, setPhoneNumber] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState<LanguageCode>('ta');
  const [roleCode, setRoleCode] = useState<RoleCode>(creatableRoles[0] || 'BOARD_MEMBER');
  const [geographicUnitId, setGeographicUnitId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Alternate Vaddara President Appointment State (District Coordinator only)
  const [altUserId, setAltUserId] = useState('');
  const [altVaddaraId, setAltVaddaraId] = useState('');
  const [altReason, setAltReason] = useState('');

  // Status / Password Reset Modal State
  const [actionModal, setActionModal] = useState<{
    type: 'STATUS' | 'RESET';
    target: ScopedUserDTO;
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(
    null
  );

  const matchingUnitsForRole = useMemo(() => {
    const reqLevel = EXPECTED_LEVEL[roleCode];
    if (!reqLevel) return [];
    return units.filter((u) => u.level === reqLevel);
  }, [roleCode, units]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const reqLevel = EXPECTED_LEVEL[roleCode];
      const selectedUnitId = reqLevel ? geographicUnitId || matchingUnitsForRole[0]?.id || null : null;

      await apiFetch('/api/users', {
        method: 'POST',
        body: {
          phoneNumber,
          fullName,
          password,
          preferredLanguage,
          roleCode,
          geographicUnitId: selectedUnitId,
        },
      });
      setPhoneNumber('');
      setFullName('');
      setPassword('');
      setFeedback({
        type: 'success',
        message: t.users.createdToast,
      });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Account creation failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAppointAlternate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch('/api/hierarchy/alternate-president', {
        method: 'POST',
        body: {
          userId: altUserId,
          vaddaraId: altVaddaraId || districtVaddaras[0]?.id,
          reason: altReason,
        },
      });
      setAltUserId('');
      setAltReason('');
      setFeedback({
        type: 'success',
        message: t.users.altAppointedToast,
      });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Appointment failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmAccountAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      if (actionModal.type === 'STATUS') {
        await apiFetch(`/api/users/${actionModal.target.id}/status`, {
          method: 'PATCH',
          body: {
            isActive: !actionModal.target.isActive,
            reason: actionReason,
          },
        });
      } else {
        await apiFetch(`/api/users/${actionModal.target.id}/reset-password`, {
          method: 'POST',
          body: {
            newPassword,
            reason: actionReason,
          },
        });
      }
      setActionModal(null);
      setActionReason('');
      setNewPassword('');
      setFeedback({
        type: 'success',
        message: t.users.actionSavedToast,
      });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Action failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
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

      {/* Delegated Account Creation Form */}
      {creatableRoles.length > 0 && (
        <section className="rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white p-4 shadow-xs sm:p-6">
          <div className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-rose-800" />
            <h2 className="text-base font-semibold text-slate-900">{t.users.createHeading}</h2>
          </div>
          <p className="mt-1 text-xs text-slate-600">{t.users.createHint}</p>

          <form onSubmit={handleCreateUser} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.users.fullName}
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="K. Sivanesan"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.users.mobileNumber}
              </label>
              <input
                type="tel"
                required
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="0771234567"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.users.initialPassword}
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.users.role}
              </label>
              <select
                value={roleCode}
                onChange={(e) => {
                  setRoleCode(e.target.value as RoleCode);
                  setGeographicUnitId('');
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {creatableRoles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r][language]}
                  </option>
                ))}
              </select>
            </div>

            {EXPECTED_LEVEL[roleCode] && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.users.geographicUnit} (
                  {GEO_LEVEL_LABELS[EXPECTED_LEVEL[roleCode]!][language]})
                </label>
                <select
                  required
                  value={geographicUnitId || matchingUnitsForRole[0]?.id || ''}
                  onChange={(e) => setGeographicUnitId(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  {matchingUnitsForRole.map((u) => (
                    <option key={u.id} value={u.id}>
                      {getUnitName(u, language)} ({u.code})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.users.preferredLanguage}
              </label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value as LanguageCode)}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="ta">தமிழ் (Tamil)</option>
                <option value="si">සිංහල (Sinhala)</option>
                <option value="en">English</option>
              </select>
            </div>

            <div className="flex items-end sm:col-span-2 lg:col-span-3">
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[46px] w-full rounded-lg bg-rose-800 px-5 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-50 sm:min-h-[44px] sm:w-auto"
              >
                {submitting ? t.users.creating : t.users.createButton}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* District Coordinator Only: Alternate Vaddara President Appointment */}
      {isDistrictCoordinator && districtVaddaras.length > 0 && (
        <section className="rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white p-4 shadow-xs sm:p-6">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-amber-700" />
            <h2 className="text-base font-semibold text-slate-900">
              {t.users.appointAltHeading}
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-600">{t.users.appointAltHint}</p>

          <form onSubmit={handleAppointAlternate} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.users.selectUser}
              </label>
              <select
                required
                value={altUserId}
                onChange={(e) => setAltUserId(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">—</option>
                {scopedUsers
                  .filter((u) => u.isActive && u.id !== user.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} ({u.phoneNumber})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.users.selectVaddara}
              </label>
              <select
                required
                value={altVaddaraId || districtVaddaras[0]?.id || ''}
                onChange={(e) => setAltVaddaraId(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {districtVaddaras.map((v) => (
                  <option key={v.id} value={v.id}>
                    {getUnitName(v, language)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {t.users.appointmentReason}
              </label>
              <input
                type="text"
                required
                minLength={5}
                value={altReason}
                onChange={(e) => setAltReason(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>

            <div className="sm:col-span-3">
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[46px] w-full rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 sm:min-h-[44px] sm:w-auto"
              >
                {t.users.appointButton}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Scoped User Directory */}
      <section className="rounded-xl border border-rose-200/80 bg-white shadow-xs">
        <div className="border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4">
          <h2 className="text-base font-semibold text-slate-900">
            {t.users.directoryHeading} ({scopedUsers.length})
          </h2>
        </div>

        {/* Mobile Card List (replaces cramped horizontal table on phones) */}
        <div className="divide-y divide-slate-100 md:hidden">
          {scopedUsers.map((u) => (
            <div key={u.id} className="space-y-2.5 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900">{u.fullName}</div>
                  <div className="font-mono text-xs text-slate-500 tabular-nums">
                    {u.phoneNumber}
                  </div>
                </div>
                <span
                  className={`shrink-0 text-xs font-semibold ${
                    u.isActive ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {u.isActive ? t.common.active : t.common.inactive}
                </span>
              </div>

              <div className="space-y-0.5 text-xs text-slate-700">
                {u.assignments.map((a) => {
                  const geoName =
                    language === 'ta'
                      ? a.geographicUnitNameTa || a.geographicUnitNameEn
                      : language === 'si'
                      ? a.geographicUnitNameSi || a.geographicUnitNameEn
                      : a.geographicUnitNameEn;
                  return (
                    <div key={a.assignmentId}>
                      <span className="font-medium">{ROLE_LABELS[a.roleCode][language]}</span>
                      {a.isAlternateAppointment && ` ${t.profile.alternateAppointment}`}
                      {geoName && <span className="text-slate-500"> · {geoName}</span>}
                    </div>
                  );
                })}
              </div>

              {u.id !== user.id && (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActionModal({ type: 'RESET', target: u });
                      setActionReason('');
                      setNewPassword('');
                    }}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <KeyRound className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{t.users.resetPassword}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActionModal({ type: 'STATUS', target: u });
                      setActionReason('');
                    }}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {u.isActive ? (
                      <>
                        <UserX className="h-3.5 w-3.5 shrink-0 text-red-600" />
                        <span className="truncate">{t.users.deactivate}</span>
                      </>
                    ) : (
                      <>
                        <UserCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                        <span className="truncate">{t.users.activate}</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
              <tr>
                <th className="px-6 py-3">
                  {t.users.fullName} / {t.users.mobileNumber}
                </th>
                <th className="px-4 py-3">
                  {t.users.role} / {t.users.geographicUnit}
                </th>
                <th className="px-4 py-3">{t.common.active}</th>
                <th className="px-6 py-3 text-right">{t.users.confirmAction}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {scopedUsers.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/60">
                  <td className="px-6 py-3.5">
                    <div className="font-medium text-slate-900">{u.fullName}</div>
                    <div className="font-mono text-xs text-slate-500 tabular-nums">
                      {u.phoneNumber}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-xs text-slate-700">
                    {u.assignments.map((a) => {
                      const geoName =
                        language === 'ta'
                          ? a.geographicUnitNameTa || a.geographicUnitNameEn
                          : language === 'si'
                          ? a.geographicUnitNameSi || a.geographicUnitNameEn
                          : a.geographicUnitNameEn;
                      return (
                        <div key={a.assignmentId}>
                          <span className="font-medium">{ROLE_LABELS[a.roleCode][language]}</span>
                          {a.isAlternateAppointment && ` ${t.profile.alternateAppointment}`}
                          {geoName && <span className="text-slate-500"> · {geoName}</span>}
                        </div>
                      );
                    })}
                  </td>
                  <td className="px-4 py-3.5 text-xs">
                    <span className={u.isActive ? 'font-medium text-emerald-700' : 'font-medium text-red-700'}>
                      {u.isActive ? t.common.active : t.common.inactive}
                    </span>
                  </td>
                  <td className="px-6 py-3.5 text-right">
                    {u.id !== user.id && (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActionModal({ type: 'RESET', target: u });
                            setActionReason('');
                            setNewPassword('');
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          {t.users.resetPassword}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActionModal({ type: 'STATUS', target: u });
                            setActionReason('');
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          {u.isActive ? (
                            <>
                              <UserX className="h-3.5 w-3.5 text-red-600" />
                              {t.users.deactivate}
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5 text-emerald-700" />
                              {t.users.activate}
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Account Status / Password Reset Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4">
          <form
            onSubmit={handleConfirmAccountAction}
            className="w-full max-w-md rounded-t-3xl border border-rose-200/80 bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-xl sm:p-6"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 sm:hidden" />
            <h3 className="text-base font-semibold text-slate-900">
              {actionModal.type === 'RESET'
                ? `${t.users.resetPassword} — ${actionModal.target.fullName}`
                : `${actionModal.target.isActive ? t.users.deactivate : t.users.activate} — ${
                    actionModal.target.fullName
                  }`}
            </h3>

            <div className="mt-4 space-y-3">
              {actionModal.type === 'RESET' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.users.newPasswordLabel}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {t.users.actionReasonLabel}
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="min-h-[44px] flex-1 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700 sm:min-h-[40px] sm:flex-initial"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] flex-1 rounded-lg bg-rose-800 px-4 text-xs font-semibold text-white hover:bg-rose-900 sm:min-h-[40px] sm:flex-initial"
              >
                {t.users.confirmAction}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
