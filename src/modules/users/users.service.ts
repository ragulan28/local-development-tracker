import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { geographicUnits, roles, userRoleAssignments, users } from '../../db/schema.ts';
import { hashPassword } from '../../lib/auth/password.ts';
import {
  type ActiveRoleAssignment,
  canCreateOrAssignRole,
  canManageUserAccount,
  type GeoLevel,
  isWithinGeographicScope,
} from '../../lib/permissions/policy.ts';
import type { LanguageCode, RoleCode } from '../../lib/validation/schemas.ts';
import { recordAuditLog } from '../audit/audit.service.ts';
import { loadUserProfileWithAssignments } from '../authentication/auth.service.ts';

export async function listScopedUsers(actorAssignments: ActiveRoleAssignment[]) {
  try {
    const isSuperAdmin = actorAssignments.some((a) => a.roleCode === 'SUPER_ADMIN');

    const userRows = await db.select().from(users).orderBy(desc(users.createdAt));
    const assignRows = await db
      .select({
        assignmentId: userRoleAssignments.id,
        userId: userRoleAssignments.userId,
        isAlternateAppointment: userRoleAssignments.isAlternateAppointment,
        appointmentReason: userRoleAssignments.appointmentReason,
        isActive: userRoleAssignments.isActive,
        roleCode: roles.code,
        hierarchyRank: roles.hierarchyRank,
        isSystemAdmin: roles.isSystemAdmin,
        canVerifyProjects: roles.canVerifyProjects,
        roleLabelEn: roles.labelEn,
        roleLabelTa: roles.labelTa,
        roleLabelSi: roles.labelSi,
        geographicUnitId: geographicUnits.id,
        geographicUnitCode: geographicUnits.code,
        geographicUnitLevel: geographicUnits.level,
        geographicUnitNameEn: geographicUnits.nameEn,
        geographicUnitNameTa: geographicUnits.nameTa,
        geographicUnitNameSi: geographicUnits.nameSi,
        lineagePath: geographicUnits.lineagePath,
      })
      .from(userRoleAssignments)
      .innerJoin(roles, eq(userRoleAssignments.roleId, roles.id))
      .leftJoin(geographicUnits, eq(userRoleAssignments.geographicUnitId, geographicUnits.id))
      .where(eq(userRoleAssignments.isActive, true));

    const byUser = new Map<string, typeof assignRows>();
    for (const row of assignRows) {
      const list = byUser.get(row.userId) ?? [];
      list.push(row);
      byUser.set(row.userId, list);
    }

    const hydrated = userRows.map((u) => ({
      id: u.id,
      phoneNumber: u.phoneNumber,
      email: u.email,
      fullName: u.fullName,
      preferredLanguage: u.preferredLanguage,
      isActive: u.isActive,
      isDemo: u.isDemo,
      mustChangePassword: u.mustChangePassword,
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
      assignments: (byUser.get(u.id) ?? []).map((a) => ({
        assignmentId: a.assignmentId,
        roleCode: a.roleCode as RoleCode,
        hierarchyRank: a.hierarchyRank,
        isSystemAdmin: a.isSystemAdmin,
        canVerifyProjects: a.canVerifyProjects,
        isAlternateAppointment: a.isAlternateAppointment,
        appointmentReason: a.appointmentReason,
        roleLabelEn: a.roleLabelEn,
        roleLabelTa: a.roleLabelTa,
        roleLabelSi: a.roleLabelSi,
        geographicUnitId: a.geographicUnitId ?? null,
        geographicUnitCode: a.geographicUnitCode ?? null,
        geographicUnitLevel: (a.geographicUnitLevel as GeoLevel | null) ?? null,
        geographicUnitNameEn: a.geographicUnitNameEn ?? null,
        geographicUnitNameTa: a.geographicUnitNameTa ?? null,
        geographicUnitNameSi: a.geographicUnitNameSi ?? null,
        lineagePath: a.lineagePath ?? null,
      })),
    }));

    if (isSuperAdmin) {
      return hydrated;
    }

    return hydrated.filter((u) =>
      u.assignments.some((targetAssign) =>
        actorAssignments.some((actorAssign) =>
          isWithinGeographicScope(actorAssign.lineagePath, targetAssign.lineagePath)
        )
      )
    );
  } catch (error) {
    console.error('Failed to list scoped users:', error);
    throw new Error('Could not retrieve users.', { cause: error });
  }
}

export async function createDelegatedUser(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  phoneNumber: string;
  fullName: string;
  password: string;
  preferredLanguage: LanguageCode;
  roleCode: RoleCode;
  geographicUnitId: string | null;
  ipAddress: string | null;
}) {
  let targetUnit: { id: string; level: GeoLevel; lineagePath: string; nameEn: string } | null = null;
  if (params.geographicUnitId) {
    const [unit] = await db
      .select()
      .from(geographicUnits)
      .where(eq(geographicUnits.id, params.geographicUnitId))
      .limit(1);
    if (!unit) {
      throw Object.assign(new Error('Selected geographic unit does not exist.'), { statusCode: 404 });
    }
    targetUnit = {
      id: unit.id,
      level: unit.level as GeoLevel,
      lineagePath: unit.lineagePath,
      nameEn: unit.nameEn,
    };
  }

  const decision = canCreateOrAssignRole(params.actorAssignments, params.roleCode, targetUnit);
  if (!decision.allowed) {
    throw Object.assign(new Error(decision.reason || 'Forbidden'), { statusCode: 403 });
  }

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.phoneNumber, params.phoneNumber))
    .limit(1);

  if (existing) {
    throw Object.assign(new Error('A user with this phone number already exists.'), { statusCode: 409 });
  }

  const [roleRow] = await db
    .select()
    .from(roles)
    .where(eq(roles.code, params.roleCode))
    .limit(1);

  if (!roleRow) {
    throw Object.assign(new Error('Role not found.'), { statusCode: 400 });
  }

  const passwordHash = hashPassword(params.password);

  return await db.transaction(async (tx) => {
    const [createdUser] = await tx
      .insert(users)
      .values({
        phoneNumber: params.phoneNumber,
        fullName: params.fullName,
        passwordHash,
        preferredLanguage: params.preferredLanguage,
        isActive: true,
        isDemo: false,
        mustChangePassword: true,
        createdByUserId: params.actorUserId,
      })
      .returning();

    const [createdAssign] = await tx
      .insert(userRoleAssignments)
      .values({
        userId: createdUser.id,
        roleId: roleRow.id,
        geographicUnitId: targetUnit ? targetUnit.id : null,
        isAlternateAppointment: false,
        assignedByUserId: params.actorUserId,
        isActive: true,
      })
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'CREATE_USER_ACCOUNT',
        targetType: 'USER',
        targetId: createdUser.id,
        newState: {
          phoneNumber: createdUser.phoneNumber,
          fullName: createdUser.fullName,
          roleCode: params.roleCode,
          geographicUnit: targetUnit?.nameEn ?? 'SYSTEM_WIDE',
          assignmentId: createdAssign.id,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return {
      id: createdUser.id,
      phoneNumber: createdUser.phoneNumber,
      fullName: createdUser.fullName,
      roleCode: params.roleCode,
      geographicUnitId: targetUnit?.id ?? null,
    };
  });
}

export async function assignAdditionalRoleToUser(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  targetUserId: string;
  roleCode: RoleCode;
  geographicUnitId: string | null;
  reason: string;
  ipAddress: string | null;
}) {
  if (params.actorUserId === params.targetUserId) {
    throw Object.assign(new Error('Users cannot assign roles to themselves.'), { statusCode: 403 });
  }

  let targetUnit: { id: string; level: GeoLevel; lineagePath: string; nameEn: string } | null = null;
  if (params.geographicUnitId) {
    const [unit] = await db
      .select()
      .from(geographicUnits)
      .where(eq(geographicUnits.id, params.geographicUnitId))
      .limit(1);
    if (!unit) {
      throw Object.assign(new Error('Selected geographic unit does not exist.'), { statusCode: 404 });
    }
    targetUnit = {
      id: unit.id,
      level: unit.level as GeoLevel,
      lineagePath: unit.lineagePath,
      nameEn: unit.nameEn,
    };
  }

  const decision = canCreateOrAssignRole(params.actorAssignments, params.roleCode, targetUnit);
  if (!decision.allowed) {
    throw Object.assign(new Error(decision.reason || 'Forbidden'), { statusCode: 403 });
  }

  const [roleRow] = await db.select().from(roles).where(eq(roles.code, params.roleCode)).limit(1);
  if (!roleRow) {
    throw Object.assign(new Error('Role not found.'), { statusCode: 400 });
  }

  return await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(userRoleAssignments)
      .values({
        userId: params.targetUserId,
        roleId: roleRow.id,
        geographicUnitId: targetUnit ? targetUnit.id : null,
        isAlternateAppointment: false,
        appointmentReason: params.reason,
        assignedByUserId: params.actorUserId,
        isActive: true,
      })
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'ASSIGN_ADDITIONAL_ROLE',
        targetType: 'USER_ROLE_ASSIGNMENT',
        targetId: created.id,
        newState: {
          targetUserId: params.targetUserId,
          roleCode: params.roleCode,
          geographicUnit: targetUnit?.nameEn ?? 'SYSTEM_WIDE',
        },
        reason: params.reason,
        ipAddress: params.ipAddress,
      },
      tx
    );

    return created;
  });
}

export async function toggleUserActiveStatus(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  targetUserId: string;
  isActive: boolean;
  reason: string;
  ipAddress: string | null;
}) {
  const targetProfile = await loadUserProfileWithAssignments(params.targetUserId);
  if (!targetProfile) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }

  const decision = canManageUserAccount(
    params.actorUserId,
    params.actorAssignments,
    params.targetUserId,
    targetProfile.assignments
  );
  if (!decision.allowed) {
    throw Object.assign(new Error(decision.reason || 'Forbidden'), { statusCode: 403 });
  }

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ isActive: params.isActive, updatedAt: new Date() })
      .where(eq(users.id, params.targetUserId));

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: params.isActive ? 'ACTIVATE_USER_ACCOUNT' : 'DEACTIVATE_USER_ACCOUNT',
        targetType: 'USER',
        targetId: params.targetUserId,
        previousState: { isActive: targetProfile.isActive },
        newState: { isActive: params.isActive },
        reason: params.reason,
        ipAddress: params.ipAddress,
      },
      tx
    );
  });

  return { id: params.targetUserId, isActive: params.isActive };
}

export async function adminResetUserPassword(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  targetUserId: string;
  newPassword: string;
  reason: string;
  ipAddress: string | null;
}) {
  const targetProfile = await loadUserProfileWithAssignments(params.targetUserId);
  if (!targetProfile) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404 });
  }

  const decision = canManageUserAccount(
    params.actorUserId,
    params.actorAssignments,
    params.targetUserId,
    targetProfile.assignments
  );
  if (!decision.allowed) {
    throw Object.assign(new Error(decision.reason || 'Forbidden'), { statusCode: 403 });
  }

  const passwordHash = hashPassword(params.newPassword);

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash, mustChangePassword: true, updatedAt: new Date() })
      .where(and(eq(users.id, params.targetUserId)));

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'ADMIN_RESET_PASSWORD',
        targetType: 'USER',
        targetId: params.targetUserId,
        newState: { mustChangePassword: true },
        reason: params.reason,
        ipAddress: params.ipAddress,
      },
      tx
    );
  });

  return { success: true };
}
