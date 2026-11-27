import type { RoleCode } from '../validation/schemas.ts';

export type GeoLevel = 'COUNTRY' | 'PROVINCE' | 'DISTRICT' | 'DIVISION' | 'VADDARA';

export interface ActiveRoleAssignment {
  assignmentId: string;
  roleCode: RoleCode;
  hierarchyRank: number;
  isSystemAdmin: boolean;
  canVerifyProjects: boolean;
  isAlternateAppointment: boolean;
  geographicUnitId: string | null;
  geographicUnitCode: string | null;
  geographicUnitLevel: GeoLevel | null;
  geographicUnitNameEn: string | null;
  geographicUnitNameTa: string | null;
  geographicUnitNameSi: string | null;
  lineagePath: string | null;
}

export interface PolicyDecision {
  allowed: boolean;
  reason?: string;
}

/**
 * Confirmed NPP organizational hierarchy rank and geographic level requirements.
 * Super Admin is strictly system administration and holds no automatic political or verification authority.
 */
export const ROLE_EXPECTED_GEO_LEVEL: Record<RoleCode, GeoLevel | null> = {
  SUPER_ADMIN: null,
  COUNTRY_COORDINATOR: 'COUNTRY',
  PROVINCIAL_COORDINATOR: 'PROVINCE',
  DISTRICT_COORDINATOR: 'DISTRICT',
  DIVISIONAL_COORDINATOR: 'DIVISION',
  VADDARA_PRESIDENT: 'VADDARA',
  BOARD_MEMBER: 'VADDARA',
};

/**
 * Confirmed delegated account creation authority:
 * - Super Admin: manages accounts system-wide
 * - Country Coordinator -> Provincial Coordinator
 * - Provincial Coordinator -> District Coordinator (within province)
 * - District Coordinator -> Divisional Coordinator (within district)
 * - Divisional Coordinator -> Vaddara President (within division)
 * - Vaddara President -> Board Member (within Vaddara)
 */
export const DELEGATED_CREATION_TARGETS: Record<RoleCode, RoleCode[]> = {
  SUPER_ADMIN: [
    'SUPER_ADMIN',
    'COUNTRY_COORDINATOR',
    'PROVINCIAL_COORDINATOR',
    'DISTRICT_COORDINATOR',
    'DIVISIONAL_COORDINATOR',
    'VADDARA_PRESIDENT',
    'BOARD_MEMBER',
  ],
  COUNTRY_COORDINATOR: ['PROVINCIAL_COORDINATOR'],
  PROVINCIAL_COORDINATOR: ['DISTRICT_COORDINATOR'],
  DISTRICT_COORDINATOR: ['DIVISIONAL_COORDINATOR'],
  DIVISIONAL_COORDINATOR: ['VADDARA_PRESIDENT'],
  VADDARA_PRESIDENT: ['BOARD_MEMBER'],
  BOARD_MEMBER: [],
};

/**
 * Checks whether targetLineagePath falls within actorLineagePath subtree.
 * Uses materialized slash-delimited lineage paths (e.g. /LK/LK-NP/ matches /LK/LK-NP/LK-NP-JA/).
 */
export function isWithinGeographicScope(
  actorLineagePath: string | null,
  targetLineagePath: string | null
): boolean {
  if (!actorLineagePath || !targetLineagePath) {
    return false;
  }
  const normalizedActor = actorLineagePath.endsWith('/') ? actorLineagePath : `${actorLineagePath}/`;
  const normalizedTarget = targetLineagePath.endsWith('/') ? targetLineagePath : `${targetLineagePath}/`;
  return normalizedTarget.startsWith(normalizedActor);
}

/**
 * Server-side authorization for delegated user creation or role assignment.
 * Enforces:
 * 1. Cannot create at own level or above (except Super Admin managing system accounts).
 * 2. Target geographic unit level must match the target role's required level.
 * 3. Target geographic unit must lie inside the actor's authorized geographic subtree.
 */
export function canCreateOrAssignRole(
  actorAssignments: ActiveRoleAssignment[],
  targetRoleCode: RoleCode,
  targetUnit: { id: string; level: GeoLevel; lineagePath: string } | null
): PolicyDecision {
  if (actorAssignments.length === 0) {
    return { allowed: false, reason: 'Actor has no active role assignments.' };
  }

  const expectedLevel = ROLE_EXPECTED_GEO_LEVEL[targetRoleCode];
  if (expectedLevel === null) {
    if (targetUnit !== null) {
      return { allowed: false, reason: 'SUPER_ADMIN must not be bound to a geographic unit.' };
    }
  } else {
    if (!targetUnit) {
      return {
        allowed: false,
        reason: `Role ${targetRoleCode} requires a geographic unit of level ${expectedLevel}.`,
      };
    }
    if (targetUnit.level !== expectedLevel) {
      return {
        allowed: false,
        reason: `Role ${targetRoleCode} requires level ${expectedLevel}, received ${targetUnit.level}.`,
      };
    }
  }

  for (const assignment of actorAssignments) {
    const allowedTargets = DELEGATED_CREATION_TARGETS[assignment.roleCode] ?? [];
    if (!allowedTargets.includes(targetRoleCode)) {
      continue;
    }

    if (assignment.roleCode === 'SUPER_ADMIN') {
      return { allowed: true };
    }

    if (targetUnit && isWithinGeographicScope(assignment.lineagePath, targetUnit.lineagePath)) {
      return { allowed: true };
    }
  }

  return {
    allowed: false,
    reason:
      'You are not authorized to assign this role or manage users outside your geographic scope.',
  };
}

/**
 * Confirmed rule: Only a District Coordinator can appoint an Alternate Vaddara President
 * for a Vaddara within their District.
 */
export function canAppointAlternatePresident(
  actorAssignments: ActiveRoleAssignment[],
  targetVaddara: { level: GeoLevel; lineagePath: string }
): PolicyDecision {
  if (targetVaddara.level !== 'VADDARA') {
    return { allowed: false, reason: 'Alternate President appointments must target a Vaddara.' };
  }

  const authorized = actorAssignments.some(
    (a) =>
      a.roleCode === 'DISTRICT_COORDINATOR' &&
      isWithinGeographicScope(a.lineagePath, targetVaddara.lineagePath)
  );

  if (!authorized) {
    return {
      allowed: false,
      reason: 'Only the authorized District Coordinator for this district can appoint an Alternate Vaddara President.',
    };
  }

  return { allowed: true };
}

/**
 * Confirmed rule: Only a Vaddara President (or appointed Alternate Vaddara President)
 * for that exact Vaddara can formally Verify or Reject a project.
 * Super Admin does NOT automatically receive project verification authority.
 */
export function canVerifyProject(
  actorAssignments: ActiveRoleAssignment[],
  projectVaddaraId: string
): { allowed: boolean; isAlternatePresident: boolean; reason?: string } {
  const presidentAssignment = actorAssignments.find(
    (a) => a.roleCode === 'VADDARA_PRESIDENT' && a.geographicUnitId === projectVaddaraId
  );

  if (!presidentAssignment) {
    return {
      allowed: false,
      isAlternatePresident: false,
      reason:
        'Formal project verification or rejection is restricted strictly to the authorized Vaddara President for this Vaddara.',
    };
  }

  return {
    allowed: true,
    isAlternatePresident: presidentAssignment.isAlternateAppointment,
  };
}

/**
 * Confirmed rule:
 * - Board Members can edit ONLY their own submitted project within their Vaddara.
 * - Vaddara President can edit all projects within their Vaddara.
 * - Super Admin has no automatic political/project editing authority unless also holding a Vaddara role.
 */
export function canEditProject(
  actorUserId: string,
  actorAssignments: ActiveRoleAssignment[],
  project: { vaddaraId: string; submittedByUserId: string }
): PolicyDecision {
  const isVaddaraPresident = actorAssignments.some(
    (a) => a.roleCode === 'VADDARA_PRESIDENT' && a.geographicUnitId === project.vaddaraId
  );
  if (isVaddaraPresident) {
    return { allowed: true };
  }

  const isOwnBoardMember = actorAssignments.some(
    (a) =>
      a.roleCode === 'BOARD_MEMBER' &&
      a.geographicUnitId === project.vaddaraId &&
      project.submittedByUserId === actorUserId
  );
  if (isOwnBoardMember) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'You may only edit your own submitted proposals, or all proposals if you are the Vaddara President.',
  };
}

/**
 * Change approval & lifecycle governance rule:
 * - Vaddara President for the exact Vaddara OR a Coordinator whose geographic subtree covers the project
 *   may approve/reject detail change requests and update project completion/maintenance statuses.
 * - Super Admin has no automatic political approval authority unless holding a separate political role.
 */
export function canApproveProjectChange(
  actorAssignments: ActiveRoleAssignment[],
  projectVaddaraId: string,
  projectVaddaraLineagePath: string
): PolicyDecision {
  const isVaddaraPresident = actorAssignments.some(
    (a) => a.roleCode === 'VADDARA_PRESIDENT' && a.geographicUnitId === projectVaddaraId
  );
  if (isVaddaraPresident) {
    return { allowed: true };
  }

  const isInScopeCoordinator = actorAssignments.some(
    (a) =>
      !a.isSystemAdmin &&
      (a.roleCode === 'DIVISIONAL_COORDINATOR' ||
        a.roleCode === 'DISTRICT_COORDINATOR' ||
        a.roleCode === 'PROVINCIAL_COORDINATOR' ||
        a.roleCode === 'COUNTRY_COORDINATOR') &&
      isWithinGeographicScope(a.lineagePath, projectVaddaraLineagePath)
  );
  if (isInScopeCoordinator) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason:
      'Only the authorized Vaddara President or an in-scope Coordinator may approve or reject project detail changes.',
  };
}

/**
 * Confirmed rule:
 * - Board Members can view all projects within their same Vaddara.
 * - Vaddara President can view all projects within their Vaddara.
 * - Coordinators can view projects within their geographic subtree.
 */
export function canViewProjectInScope(
  actorAssignments: ActiveRoleAssignment[],
  projectVaddaraLineagePath: string
): boolean {
  return actorAssignments.some(
    (a) => !a.isSystemAdmin && isWithinGeographicScope(a.lineagePath, projectVaddaraLineagePath)
  );
}

/**
 * Confirmed rule: Divisional Coordinator can request clarification on consolidated Vaddara plans
 * within their division without modifying the President's original verification decision.
 */
export function canRequestPlanClarification(
  actorAssignments: ActiveRoleAssignment[],
  targetUnitLineagePath: string
): PolicyDecision {
  const allowed = actorAssignments.some(
    (a) =>
      a.roleCode === 'DIVISIONAL_COORDINATOR' &&
      isWithinGeographicScope(a.lineagePath, targetUnitLineagePath)
  );
  if (!allowed) {
    return {
      allowed: false,
      reason: 'Only the Divisional Coordinator for this division may return a consolidated plan for clarification.',
    };
  }
  return { allowed: true };
}

/**
 * Confirmed rule: District Coordinator handles appeals against Vaddara President decisions.
 */
export function canHandleAppeal(
  actorAssignments: ActiveRoleAssignment[],
  projectVaddaraLineagePath: string
): PolicyDecision {
  const allowed = actorAssignments.some(
    (a) =>
      a.roleCode === 'DISTRICT_COORDINATOR' &&
      isWithinGeographicScope(a.lineagePath, projectVaddaraLineagePath)
  );
  if (!allowed) {
    return {
      allowed: false,
      reason: 'Only the District Coordinator for this district can handle appeals against Vaddara President decisions.',
    };
  }
  return { allowed: true };
}

/**
 * Checks whether an actor can manage (deactivate/reset password) a target user's account.
 */
export function canManageUserAccount(
  actorUserId: string,
  actorAssignments: ActiveRoleAssignment[],
  targetUserId: string,
  targetAssignments: ActiveRoleAssignment[]
): PolicyDecision {
  if (actorUserId === targetUserId) {
    return { allowed: false, reason: 'Users cannot modify their own account status or escalate privileges.' };
  }

  const isSuperAdmin = actorAssignments.some((a) => a.roleCode === 'SUPER_ADMIN');
  if (isSuperAdmin) {
    return { allowed: true };
  }

  if (targetAssignments.length === 0) {
    return { allowed: false, reason: 'Target user has no scoped organizational assignments.' };
  }

  // Non-admin actor may manage a target user only if every active role of the target is strictly subordinate
  // and within the actor's geographic subtree.
  const allTargetRolesSubordinate = targetAssignments.every((targetAssign) =>
    actorAssignments.some((actorAssign) => {
      const allowedTargets = DELEGATED_CREATION_TARGETS[actorAssign.roleCode] ?? [];
      return (
        allowedTargets.includes(targetAssign.roleCode) &&
        isWithinGeographicScope(actorAssign.lineagePath, targetAssign.lineagePath)
      );
    })
  );

  if (!allTargetRolesSubordinate) {
    return {
      allowed: false,
      reason: 'You can only manage accounts strictly below your organizational level and within your geographic scope.',
    };
  }

  return { allowed: true };
}

export function canSubmitProposal(assignments: ActiveRoleAssignment[]): boolean {
  return assignments.some(
    (a) =>
      (a.roleCode === 'BOARD_MEMBER' || a.roleCode === 'VADDARA_PRESIDENT') &&
      a.geographicUnitId !== null
  );
}

/**
 * Returns the authorized navigation view keys for the user's combined active roles.
 * Every authenticated user has access to the role-aware AI Chat assistant (for project Q&A,
 * document generation in PDF/DOCX/XLSX, and authorized workflow guidance).
 */
export function getAuthorizedNavigation(assignments: ActiveRoleAssignment[]): string[] {
  const nav = new Set<string>(['chat']);
  const codes = new Set(assignments.map((a) => a.roleCode));

  if (codes.has('BOARD_MEMBER')) {
    nav.add('projects');
  }
  if (codes.has('VADDARA_PRESIDENT')) {
    nav.add('dashboard');
    nav.add('projects');
    nav.add('verification');
    nav.add('users');
  }
  if (
    codes.has('DIVISIONAL_COORDINATOR') ||
    codes.has('DISTRICT_COORDINATOR') ||
    codes.has('PROVINCIAL_COORDINATOR') ||
    codes.has('COUNTRY_COORDINATOR')
  ) {
    nav.add('dashboard');
    nav.add('plans');
    nav.add('consolidation');
    nav.add('reports');
    nav.add('users');
    nav.add('hierarchy');
  }
  if (codes.has('SUPER_ADMIN')) {
    nav.add('dashboard');
    nav.add('users');
    nav.add('hierarchy');
    nav.add('audit');
  }

  nav.add('profile');
  return Array.from(nav);
}
