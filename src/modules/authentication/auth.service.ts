import { and, count, eq, gte } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  geographicUnits,
  loginAttempts,
  roles,
  userRoleAssignments,
  users,
} from '../../db/schema.ts';
import { verifyPassword } from '../../lib/auth/password.ts';
import { revokeSessionToken, signSessionToken } from '../../lib/auth/jwt.ts';
import { adminAuth } from '../../lib/firebase-admin.ts';
import {
  type ActiveRoleAssignment,
  type GeoLevel,
  getAuthorizedNavigation,
} from '../../lib/permissions/policy.ts';
import type { LanguageCode, RoleCode } from '../../lib/validation/schemas.ts';
import { recordAuditLog } from '../audit/audit.service.ts';

const MAX_FAILED_ATTEMPTS = 8;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export interface AuthenticatedUserProfile {
  id: string;
  phoneNumber: string;
  email: string | null;
  fullName: string;
  preferredLanguage: LanguageCode;
  isActive: boolean;
  isDemo: boolean;
  mustChangePassword: boolean;
  assignments: ActiveRoleAssignment[];
  authorizedNavigation: string[];
}

export async function loadUserProfileWithAssignments(
  userId: string
): Promise<AuthenticatedUserProfile | null> {
  try {
    const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!userRow) {
      return null;
    }

    const assignmentRows = await db
      .select({
        assignmentId: userRoleAssignments.id,
        isAlternateAppointment: userRoleAssignments.isAlternateAppointment,
        roleCode: roles.code,
        hierarchyRank: roles.hierarchyRank,
        isSystemAdmin: roles.isSystemAdmin,
        canVerifyProjects: roles.canVerifyProjects,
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
      .where(and(eq(userRoleAssignments.userId, userId), eq(userRoleAssignments.isActive, true)));

    const assignments: ActiveRoleAssignment[] = assignmentRows.map((row) => ({
      assignmentId: row.assignmentId,
      roleCode: row.roleCode as RoleCode,
      hierarchyRank: row.hierarchyRank,
      isSystemAdmin: row.isSystemAdmin,
      canVerifyProjects: row.canVerifyProjects,
      isAlternateAppointment: row.isAlternateAppointment,
      geographicUnitId: row.geographicUnitId ?? null,
      geographicUnitCode: row.geographicUnitCode ?? null,
      geographicUnitLevel: (row.geographicUnitLevel as GeoLevel | null) ?? null,
      geographicUnitNameEn: row.geographicUnitNameEn ?? null,
      geographicUnitNameTa: row.geographicUnitNameTa ?? null,
      geographicUnitNameSi: row.geographicUnitNameSi ?? null,
      lineagePath: row.lineagePath ?? null,
    }));

    return {
      id: userRow.id,
      phoneNumber: userRow.phoneNumber,
      email: userRow.email,
      fullName: userRow.fullName,
      preferredLanguage: (userRow.preferredLanguage as LanguageCode) || 'en',
      isActive: userRow.isActive,
      isDemo: userRow.isDemo,
      mustChangePassword: userRow.mustChangePassword,
      assignments,
      authorizedNavigation: getAuthorizedNavigation(assignments),
    };
  } catch (error) {
    console.error('Failed to load user profile:', error);
    throw new Error('Could not load user profile.', { cause: error });
  }
}

async function isRateLimited(identifier: string): Promise<boolean> {
  const windowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MS);
  const [result] = await db
    .select({ failedCount: count() })
    .from(loginAttempts)
    .where(
      and(
        eq(loginAttempts.identifier, identifier),
        eq(loginAttempts.succeeded, false),
        gte(loginAttempts.attemptedAt, windowStart)
      )
    );
  return Number(result?.failedCount ?? 0) >= MAX_FAILED_ATTEMPTS;
}

export async function loginWithPhoneAndPassword(
  phoneNumber: string,
  password: string,
  ipAddress: string | null
): Promise<{
  token: string;
  expiresAt: string;
  user: AuthenticatedUserProfile;
}> {
  if (await isRateLimited(phoneNumber)) {
    throw Object.assign(
      new Error('Too many failed login attempts. Please wait 15 minutes before trying again.'),
      { statusCode: 429 }
    );
  }

  const [userRow] = await db
    .select()
    .from(users)
    .where(eq(users.phoneNumber, phoneNumber))
    .limit(1);

  if (!userRow || !verifyPassword(password, userRow.passwordHash)) {
    await db.insert(loginAttempts).values({
      identifier: phoneNumber,
      ipAddress,
      succeeded: false,
    });
    throw Object.assign(new Error('Invalid phone number or password.'), { statusCode: 401 });
  }

  if (!userRow.isActive) {
    await db.insert(loginAttempts).values({
      identifier: phoneNumber,
      ipAddress,
      succeeded: false,
    });
    throw Object.assign(
      new Error('This account has been deactivated. Contact your authorized coordinator or administrator.'),
      { statusCode: 403 }
    );
  }

  await db.insert(loginAttempts).values({
    identifier: phoneNumber,
    ipAddress,
    succeeded: true,
  });

  await db
    .update(users)
    .set({ lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, userRow.id));

  await recordAuditLog({
    actorUserId: userRow.id,
    action: 'AUTH_LOGIN_CREDENTIALS',
    targetType: 'USER',
    targetId: userRow.id,
    newState: { phoneNumber: userRow.phoneNumber },
    ipAddress,
  });

  const profile = await loadUserProfileWithAssignments(userRow.id);
  if (!profile) {
    throw Object.assign(new Error('User profile could not be loaded.'), { statusCode: 500 });
  }

  const session = signSessionToken(userRow.id, 'CREDENTIALS');
  return {
    token: session.token,
    expiresAt: session.expiresAt,
    user: profile,
  };
}

/**
 * Verifies a Firebase Auth ID token (Phone OTP or Google Sign-In) from project gen-lang-client-0664451539
 * and maps ONLY to an existing pre-authorized NPP user account (never self-registers public accounts).
 */
export async function loginWithFirebaseToken(
  idToken: string,
  ipAddress: string | null
): Promise<{
  token: string;
  expiresAt: string;
  user: AuthenticatedUserProfile;
}> {
  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(idToken);
  } catch {
    throw Object.assign(new Error('Invalid or expired verification token. Please sign in again.'), {
      statusCode: 401,
    });
  }

  const signInProvider = decoded.firebase?.sign_in_provider || 'firebase';
  const verifiedPhone = typeof decoded.phone_number === 'string' ? decoded.phone_number.trim() : null;
  const verifiedEmail =
    typeof decoded.email === 'string' && decoded.email_verified
      ? decoded.email.trim().toLowerCase()
      : null;

  const rateLimitKey = verifiedPhone || verifiedEmail || decoded.uid;
  if (await isRateLimited(rateLimitKey)) {
    throw Object.assign(
      new Error('Too many failed sign-in attempts. Please wait 15 minutes before trying again.'),
      { statusCode: 429 }
    );
  }

  let [userRow] = await db
    .select()
    .from(users)
    .where(eq(users.firebaseUid, decoded.uid))
    .limit(1);

  if (!userRow && verifiedPhone) {
    [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.phoneNumber, verifiedPhone))
      .limit(1);

    if (userRow && !userRow.firebaseUid) {
      await db
        .update(users)
        .set({ firebaseUid: decoded.uid, updatedAt: new Date() })
        .where(eq(users.id, userRow.id));
    }
  }

  if (!userRow && verifiedEmail) {
    [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.email, verifiedEmail))
      .limit(1);

    if (userRow && !userRow.firebaseUid) {
      await db
        .update(users)
        .set({ firebaseUid: decoded.uid, updatedAt: new Date() })
        .where(eq(users.id, userRow.id));
    }
  }

  if (!userRow) {
    await db.insert(loginAttempts).values({
      identifier: rateLimitKey,
      ipAddress,
      succeeded: false,
    });
    const detail = verifiedPhone
      ? `No pre-authorized GramaVoice account is registered for ${verifiedPhone}. Public self-registration is disabled; contact your authorized coordinator.`
      : 'No pre-authorized GramaVoice account is linked to this credential. Public self-registration is disabled; contact your authorized coordinator.';
    throw Object.assign(new Error(detail), { statusCode: 403 });
  }

  if (!userRow.isActive) {
    await db.insert(loginAttempts).values({
      identifier: rateLimitKey,
      ipAddress,
      succeeded: false,
    });
    throw Object.assign(
      new Error('This account has been deactivated. Contact your authorized coordinator or administrator.'),
      { statusCode: 403 }
    );
  }

  await db.insert(loginAttempts).values({
    identifier: rateLimitKey,
    ipAddress,
    succeeded: true,
  });

  await db
    .update(users)
    .set({ lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, userRow.id));

  await recordAuditLog({
    actorUserId: userRow.id,
    action: verifiedPhone ? 'AUTH_LOGIN_FIREBASE_PHONE_OTP' : 'AUTH_LOGIN_FIREBASE_GOOGLE',
    targetType: 'USER',
    targetId: userRow.id,
    newState: {
      provider: signInProvider,
      phoneNumber: verifiedPhone ?? userRow.phoneNumber,
      email: verifiedEmail ?? null,
    },
    ipAddress,
  });

  const profile = await loadUserProfileWithAssignments(userRow.id);
  if (!profile) {
    throw Object.assign(new Error('User profile could not be loaded.'), { statusCode: 500 });
  }

  const session = signSessionToken(userRow.id, 'FIREBASE');
  return {
    token: session.token,
    expiresAt: session.expiresAt,
    user: profile,
  };
}

export async function logoutSession(
  userId: string,
  jti: string,
  expSeconds: number | undefined,
  ipAddress: string | null
): Promise<void> {
  revokeSessionToken(jti, expSeconds);
  await recordAuditLog({
    actorUserId: userId,
    action: 'AUTH_LOGOUT',
    targetType: 'USER',
    targetId: userId,
    ipAddress,
  });
}

export async function updateUserLanguage(userId: string, preferredLanguage: LanguageCode) {
  await db
    .update(users)
    .set({ preferredLanguage, updatedAt: new Date() })
    .where(eq(users.id, userId));
  return loadUserProfileWithAssignments(userId);
}

export async function updateOwnProfileCredentials(params: {
  userId: string;
  fullName?: string;
  phoneNumber?: string;
  newPasswordHash?: string;
  ipAddress: string | null;
}) {
  if (params.phoneNumber) {
    const [conflict] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.phoneNumber, params.phoneNumber))
      .limit(1);
    if (conflict && conflict.id !== params.userId) {
      throw Object.assign(new Error('This phone number is already assigned to another account.'), {
        statusCode: 409,
      });
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        ...(params.fullName ? { fullName: params.fullName } : {}),
        ...(params.phoneNumber ? { phoneNumber: params.phoneNumber } : {}),
        ...(params.newPasswordHash
          ? { passwordHash: params.newPasswordHash, mustChangePassword: false }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, params.userId));

    await recordAuditLog(
      {
        actorUserId: params.userId,
        action: 'AUTH_PROFILE_CREDENTIALS_UPDATED',
        targetType: 'USER',
        targetId: params.userId,
        newState: {
          updatedName: Boolean(params.fullName),
          updatedPhone: Boolean(params.phoneNumber),
          updatedPassword: Boolean(params.newPasswordHash),
        },
        ipAddress: params.ipAddress,
      },
      tx
    );
  });

  return loadUserProfileWithAssignments(params.userId);
}
