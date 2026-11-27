import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { geographicUnits, roles, userRoleAssignments, users } from '../../db/schema.ts';
import {
  type ActiveRoleAssignment,
  canAppointAlternatePresident,
  type GeoLevel,
  isWithinGeographicScope,
} from '../../lib/permissions/policy.ts';
import { recordAuditLog } from '../audit/audit.service.ts';

export async function listScopedGeographicUnits(actorAssignments: ActiveRoleAssignment[]) {
  try {
    const allUnits = await db
      .select()
      .from(geographicUnits)
      .orderBy(asc(geographicUnits.lineagePath));

    const isSuperAdmin = actorAssignments.some((a) => a.roleCode === 'SUPER_ADMIN');
    if (isSuperAdmin) {
      return allUnits;
    }

    return allUnits.filter((unit) =>
      actorAssignments.some((a) => isWithinGeographicScope(a.lineagePath, unit.lineagePath))
    );
  } catch (error) {
    console.error('Failed to list geographic units:', error);
    throw new Error('Could not load organizational hierarchy.', { cause: error });
  }
}

export async function listRolesCatalog() {
  try {
    return await db.select().from(roles).orderBy(asc(roles.hierarchyRank));
  } catch (error) {
    console.error('Failed to load roles catalog:', error);
    throw new Error('Could not load organizational roles.', { cause: error });
  }
}

/**
 * Confirmed governance rule:
 * Only a District Coordinator can appoint an Alternate Vaddara President
 * for a Vaddara within their District.
 * Executed transactionally with complete audit logging.
 */
export async function appointAlternateVaddaraPresident(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  targetUserId: string;
  vaddaraId: string;
  reason: string;
  ipAddress: string | null;
}) {
  const [targetVaddara] = await db
    .select()
    .from(geographicUnits)
    .where(eq(geographicUnits.id, params.vaddaraId))
    .limit(1);

  if (!targetVaddara) {
    throw Object.assign(new Error('Target Vaddara was not found.'), { statusCode: 404 });
  }

  const decision = canAppointAlternatePresident(params.actorAssignments, {
    level: targetVaddara.level as GeoLevel,
    lineagePath: targetVaddara.lineagePath,
  });

  if (!decision.allowed) {
    throw Object.assign(new Error(decision.reason || 'Forbidden'), { statusCode: 403 });
  }

  const [targetUser] = await db
    .select()
    .from(users)
    .where(eq(users.id, params.targetUserId))
    .limit(1);

  if (!targetUser || !targetUser.isActive) {
    throw Object.assign(new Error('Target user must be an active account.'), { statusCode: 400 });
  }

  const [presidentRole] = await db
    .select()
    .from(roles)
    .where(eq(roles.code, 'VADDARA_PRESIDENT'))
    .limit(1);

  if (!presidentRole) {
    throw new Error('VADDARA_PRESIDENT role is not configured.');
  }

  return await db.transaction(async (tx) => {
    // Check if user already holds an active president appointment for this Vaddara
    const [existing] = await tx
      .select()
      .from(userRoleAssignments)
      .where(
        and(
          eq(userRoleAssignments.userId, params.targetUserId),
          eq(userRoleAssignments.roleId, presidentRole.id),
          eq(userRoleAssignments.geographicUnitId, params.vaddaraId),
          eq(userRoleAssignments.isActive, true)
        )
      )
      .limit(1);

    if (existing) {
      throw Object.assign(
        new Error('This user already holds an active Vaddara President role for the selected Vaddara.'),
        { statusCode: 409 }
      );
    }

    const [created] = await tx
      .insert(userRoleAssignments)
      .values({
        userId: params.targetUserId,
        roleId: presidentRole.id,
        geographicUnitId: params.vaddaraId,
        isAlternateAppointment: true,
        appointmentReason: params.reason,
        assignedByUserId: params.actorUserId,
        isActive: true,
      })
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'APPOINT_ALTERNATE_VADDARA_PRESIDENT',
        targetType: 'USER_ROLE_ASSIGNMENT',
        targetId: created.id,
        newState: {
          appointedUserId: params.targetUserId,
          appointedUserName: targetUser.fullName,
          vaddaraId: targetVaddara.id,
          vaddaraName: targetVaddara.nameEn,
          isAlternateAppointment: true,
        },
        reason: params.reason,
        ipAddress: params.ipAddress,
      },
      tx
    );

    return created;
  });
}
