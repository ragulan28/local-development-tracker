import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  costEstimates,
  geographicUnits,
  priorityAssessments,
  projects,
  users,
  verificationDecisions,
} from '../../db/schema.ts';
import {
  ActiveRoleAssignment,
  canEditProject,
  canVerifyProject,
  canViewProjectInScope,
} from '../../lib/permissions/policy.ts';
import { recordAuditLog } from '../audit/audit.service.ts';

export async function listScopedProjects(actorAssignments: ActiveRoleAssignment[]) {
  try {
    const rows = await db
      .select({
        id: projects.id,
        title: projects.title,
        category: projects.category,
        projectType: projects.projectType,
        vaddaraId: projects.vaddaraId,
        locationDescription: projects.locationDescription,
        landmark: projects.landmark,
        existingProblem: projects.existingProblem,
        proposedSolution: projects.proposedSolution,
        beneficiaries: projects.beneficiaries,
        affectedHouseholds: projects.affectedHouseholds,
        technicalAttributes: projects.technicalAttributes,
        status: projects.status,
        submittedByUserId: projects.submittedByUserId,
        isDemo: projects.isDemo,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
        vaddaraNameEn: geographicUnits.nameEn,
        vaddaraNameTa: geographicUnits.nameTa,
        vaddaraNameSi: geographicUnits.nameSi,
        vaddaraLineagePath: geographicUnits.lineagePath,
        submitterName: users.fullName,
      })
      .from(projects)
      .innerJoin(geographicUnits, eq(projects.vaddaraId, geographicUnits.id))
      .innerJoin(users, eq(projects.submittedByUserId, users.id))
      .orderBy(desc(projects.createdAt));

    const scoped = rows.filter((row) =>
      canViewProjectInScope(actorAssignments, row.vaddaraLineagePath)
    );

    const priorityRows = await db
      .select()
      .from(priorityAssessments)
      .orderBy(desc(priorityAssessments.createdAt));
    const costRows = await db.select().from(costEstimates).orderBy(desc(costEstimates.createdAt));
    const decisionRows = await db
      .select({
        id: verificationDecisions.id,
        projectId: verificationDecisions.projectId,
        decision: verificationDecisions.decision,
        reason: verificationDecisions.reason,
        isAlternatePresident: verificationDecisions.isAlternatePresident,
        decidedAt: verificationDecisions.decidedAt,
        decidedByName: users.fullName,
      })
      .from(verificationDecisions)
      .innerJoin(users, eq(verificationDecisions.decidedByUserId, users.id))
      .orderBy(desc(verificationDecisions.decidedAt));

    return scoped.map((p) => ({
      ...p,
      latestPriority: priorityRows.find((pr) => pr.projectId === p.id) ?? null,
      latestCostEstimate: costRows.find((ce) => ce.projectId === p.id) ?? null,
      verificationHistory: decisionRows.filter((d) => d.projectId === p.id),
    }));
  } catch (error) {
    console.error('Failed to list scoped projects:', error);
    throw new Error('Could not load projects.', { cause: error });
  }
}

/**
 * Confirmed governance rule:
 * Vaddara President has EXACTLY two formal decisions: VERIFY or REJECT (reason mandatory).
 * No return-for-correction action exists for this role.
 * Super Admin cannot verify or reject projects without a separate Vaddara President appointment.
 */
export async function recordFormalVerificationDecision(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  decision: 'VERIFY' | 'REJECT';
  reason?: string;
  ipAddress: string | null;
}) {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, params.projectId))
    .limit(1);

  if (!project) {
    throw Object.assign(new Error('Project not found.'), { statusCode: 404 });
  }

  const authCheck = canVerifyProject(params.actorAssignments, project.vaddaraId);
  if (!authCheck.allowed) {
    throw Object.assign(new Error(authCheck.reason || 'Forbidden'), { statusCode: 403 });
  }

  if (params.decision === 'REJECT' && (!params.reason || params.reason.trim().length < 5)) {
    throw Object.assign(new Error('Rejection requires a clear formal reason.'), { statusCode: 400 });
  }

  const nextStatus = params.decision === 'VERIFY' ? 'VERIFIED' : 'REJECTED';

  return await db.transaction(async (tx) => {
    const [decisionRow] = await tx
      .insert(verificationDecisions)
      .values({
        projectId: project.id,
        decidedByUserId: params.actorUserId,
        isAlternatePresident: authCheck.isAlternatePresident,
        decision: params.decision,
        reason: params.reason?.trim() || null,
      })
      .returning();

    await tx
      .update(projects)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(projects.id, project.id));

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: params.decision === 'VERIFY' ? 'PROJECT_VERIFIED' : 'PROJECT_REJECTED',
        targetType: 'PROJECT',
        targetId: project.id,
        previousState: { status: project.status },
        newState: {
          status: nextStatus,
          verificationDecisionId: decisionRow.id,
          isAlternatePresident: authCheck.isAlternatePresident,
        },
        reason: params.reason?.trim() || null,
        ipAddress: params.ipAddress,
      },
      tx
    );

    return decisionRow;
  });
}

export async function updateProjectDetails(params: {
  actorUserId: string;
  actorAssignments: ActiveRoleAssignment[];
  projectId: string;
  patch: {
    title?: string;
    locationDescription?: string;
    existingProblem?: string;
    proposedSolution?: string;
    beneficiaries?: string;
    affectedHouseholds?: number | null;
  };
  ipAddress: string | null;
}) {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, params.projectId))
    .limit(1);

  if (!project) {
    throw Object.assign(new Error('Project not found.'), { statusCode: 404 });
  }

  const decision = canEditProject(params.actorUserId, params.actorAssignments, {
    vaddaraId: project.vaddaraId,
    submittedByUserId: project.submittedByUserId,
  });

  if (!decision.allowed) {
    throw Object.assign(new Error(decision.reason || 'Forbidden'), { statusCode: 403 });
  }

  return await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(projects)
      .set({
        ...(params.patch.title ? { title: params.patch.title } : {}),
        ...(params.patch.locationDescription
          ? { locationDescription: params.patch.locationDescription }
          : {}),
        ...(params.patch.existingProblem ? { existingProblem: params.patch.existingProblem } : {}),
        ...(params.patch.proposedSolution
          ? { proposedSolution: params.patch.proposedSolution }
          : {}),
        ...(params.patch.beneficiaries !== undefined
          ? { beneficiaries: params.patch.beneficiaries }
          : {}),
        ...(params.patch.affectedHouseholds !== undefined
          ? { affectedHouseholds: params.patch.affectedHouseholds }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(projects.id, project.id))
      .returning();

    await recordAuditLog(
      {
        actorUserId: params.actorUserId,
        action: 'PROJECT_UPDATED',
        targetType: 'PROJECT',
        targetId: project.id,
        previousState: {
          title: project.title,
          locationDescription: project.locationDescription,
        },
        newState: {
          title: updated.title,
          locationDescription: updated.locationDescription,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return updated;
  });
}
