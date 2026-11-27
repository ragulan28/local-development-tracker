import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { auditLogs, users } from '../../db/schema.ts';

export interface AuditEntryInput {
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  reason?: string | null;
  ipAddress?: string | null;
}

type DbExecutor = Pick<typeof db, 'insert'>;

export async function recordAuditLog(
  entry: AuditEntryInput,
  executor: DbExecutor = db
): Promise<void> {
  try {
    await executor.insert(auditLogs).values({
      actorUserId: entry.actorUserId,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      previousState: entry.previousState ?? null,
      newState: entry.newState ?? null,
      reason: entry.reason ?? null,
      ipAddress: entry.ipAddress ?? null,
    });
  } catch (error) {
    console.error('Failed to write audit log:', error);
    throw new Error('Audit logging failed.', { cause: error });
  }
}

export async function listRecentAuditLogs(limit = 50) {
  try {
    const safeLimit = Math.min(Math.max(limit, 1), 200);
    return await db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        targetType: auditLogs.targetType,
        targetId: auditLogs.targetId,
        previousState: auditLogs.previousState,
        newState: auditLogs.newState,
        reason: auditLogs.reason,
        ipAddress: auditLogs.ipAddress,
        createdAt: auditLogs.createdAt,
        actorUserId: auditLogs.actorUserId,
        actorName: users.fullName,
        actorPhone: users.phoneNumber,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(safeLimit);
  } catch (error) {
    console.error('Failed to list audit logs:', error);
    throw new Error('Could not load audit records.', { cause: error });
  }
}
