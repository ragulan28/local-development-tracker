import assert from 'node:assert/strict';
import {
  ActiveRoleAssignment,
  canAppointAlternatePresident,
  canCreateOrAssignRole,
  canEditProject,
  canManageUserAccount,
  canSubmitProposal,
  canVerifyProject,
  getAuthorizedNavigation,
  isWithinGeographicScope,
} from '../src/lib/permissions/policy.ts';
import { hashPassword, verifyPassword } from '../src/lib/auth/password.ts';
import { normalizeSriLankanPhone } from '../src/lib/validation/schemas.ts';

const unit = (id: string, level: 'COUNTRY' | 'PROVINCE' | 'DISTRICT' | 'DIVISION' | 'VADDARA', path: string) => ({
  id,
  level,
  lineagePath: path,
});

const assignment = (
  roleCode: ActiveRoleAssignment['roleCode'],
  unitId: string | null,
  level: ActiveRoleAssignment['geographicUnitLevel'],
  lineagePath: string | null,
  extra?: Partial<ActiveRoleAssignment>
): ActiveRoleAssignment => ({
  assignmentId: `a-${roleCode}`,
  roleCode,
  hierarchyRank: 10,
  isSystemAdmin: roleCode === 'SUPER_ADMIN',
  canVerifyProjects: roleCode === 'VADDARA_PRESIDENT',
  isAlternateAppointment: false,
  geographicUnitId: unitId,
  geographicUnitCode: unitId,
  geographicUnitLevel: level,
  geographicUnitNameEn: unitId,
  geographicUnitNameTa: unitId,
  geographicUnitNameSi: unitId,
  lineagePath,
  ...extra,
});

// 1. Phone normalization & scrypt password verification
assert.equal(normalizeSriLankanPhone('077 123-4567'), '+94771234567');
assert.equal(normalizeSriLankanPhone('+94771234567'), '+94771234567');
const hashed = hashPassword('SecurePass!2026');
assert.equal(verifyPassword('SecurePass!2026', hashed), true);
assert.equal(verifyPassword('WrongPass!2026', hashed), false);

// 2. Geographic subtree scope enforcement
assert.equal(isWithinGeographicScope('/LK/LK-NP/', '/LK/LK-NP/LK-NP-JA/'), true);
assert.equal(isWithinGeographicScope('/LK/LK-NP/', '/LK/LK-WP/LK-WP-CO/'), false);

// 3. Delegated user creation rules
const divCoord = [assignment('DIVISIONAL_COORDINATOR', 'div-kr', 'DIVISION', '/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/')];
const karainagarV1 = unit('vad-1', 'VADDARA', '/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/LK-NP-JA-KR-V01/');
const malabeV1 = unit('vad-2', 'VADDARA', '/LK/LK-WP/LK-WP-CO/LK-WP-CO-KD/LK-WP-CO-KD-V01/');

assert.equal(canCreateOrAssignRole(divCoord, 'VADDARA_PRESIDENT', karainagarV1).allowed, true);
assert.equal(canCreateOrAssignRole(divCoord, 'VADDARA_PRESIDENT', malabeV1).allowed, false);
assert.equal(canCreateOrAssignRole(divCoord, 'DIVISIONAL_COORDINATOR', unit('div-kr', 'DIVISION', '/LK/LK-NP/LK-NP-JA/LK-NP-JA-KR/')).allowed, false);
assert.equal(canCreateOrAssignRole(divCoord, 'BOARD_MEMBER', karainagarV1).allowed, false);

// 4. Super Admin separation from project verification
const superAdmin = [assignment('SUPER_ADMIN', null, null, null)];
assert.equal(canVerifyProject(superAdmin, 'vad-1').allowed, false);
assert.equal(getAuthorizedNavigation(superAdmin).includes('verification'), false);

// 5. Vaddara President verification & edit rules
const president = [assignment('VADDARA_PRESIDENT', 'vad-1', 'VADDARA', karainagarV1.lineagePath)];
assert.equal(canVerifyProject(president, 'vad-1').allowed, true);
assert.equal(canVerifyProject(president, 'vad-2').allowed, false);
assert.equal(canEditProject('pres-1', president, { vaddaraId: 'vad-1', submittedByUserId: 'bm-1' }).allowed, true);

// 6. Board Member edit ownership rule (own project only)
const boardMember = [assignment('BOARD_MEMBER', 'vad-1', 'VADDARA', karainagarV1.lineagePath)];
assert.equal(canEditProject('bm-1', boardMember, { vaddaraId: 'vad-1', submittedByUserId: 'bm-1' }).allowed, true);
assert.equal(canEditProject('bm-1', boardMember, { vaddaraId: 'vad-1', submittedByUserId: 'bm-2' }).allowed, false);
assert.equal(canVerifyProject(boardMember, 'vad-1').allowed, false);

// 7. Alternate Vaddara President appointment restricted to District Coordinator within district
const jaffnaDistrictCoord = [assignment('DISTRICT_COORDINATOR', 'dist-ja', 'DISTRICT', '/LK/LK-NP/LK-NP-JA/')];
assert.equal(canAppointAlternatePresident(jaffnaDistrictCoord, karainagarV1).allowed, true);
assert.equal(canAppointAlternatePresident(jaffnaDistrictCoord, malabeV1).allowed, false);
assert.equal(canAppointAlternatePresident(divCoord, karainagarV1).allowed, false);
assert.equal(canAppointAlternatePresident(superAdmin, karainagarV1).allowed, false);

// 8. Cannot deactivate self or escalate privileges
assert.equal(canManageUserAccount('u1', president, 'u1', president).allowed, false);
assert.equal(canManageUserAccount('u1', president, 'u2', boardMember).allowed, true);
assert.equal(canManageUserAccount('u1', boardMember, 'u2', president).allowed, false);

// 9. Every role has universal AI chat access, while proposal submission remains restricted
assert.equal(getAuthorizedNavigation(boardMember).includes('chat'), true);
assert.equal(getAuthorizedNavigation(president).includes('chat'), true);
assert.equal(getAuthorizedNavigation(divCoord).includes('chat'), true);
assert.equal(getAuthorizedNavigation(jaffnaDistrictCoord).includes('chat'), true);
assert.equal(getAuthorizedNavigation(superAdmin).includes('chat'), true);
assert.equal(canSubmitProposal(boardMember), true);
assert.equal(canSubmitProposal(president), true);
assert.equal(canSubmitProposal(jaffnaDistrictCoord), false);
assert.equal(canSubmitProposal(superAdmin), false);

console.log('All 27 NPP Development AI authorization and governance policy assertions passed.');

