import { asc, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  conversationMessages,
  conversations,
  conversationSummaries,
  geographicUnits,
  priorityAssessments,
  projects,
  projectSubmissions,
} from '../../db/schema.ts';
import {
  type CompactProjectContext,
  processUniversalAssistantTurn,
} from '../../lib/ai/gemini-provider.ts';
import { translateFieldsToAllLanguages } from '../../lib/ai/translation.service.ts';
import {
  type ActiveRoleAssignment,
  canSubmitProposal,
} from '../../lib/permissions/policy.ts';
import type { LanguageCode } from '../../lib/validation/schemas.ts';
import { recordAuditLog } from '../audit/audit.service.ts';
import { generateStructuredDocument } from '../documents/documents.service.ts';
import {
  findPotentialDuplicateProjects,
  listScopedProjects,
  type ResolvedHierarchyAddress,
  resolveHierarchyFromLineage,
} from '../projects/projects.service.ts';
import { listScopedUsers } from '../users/users.service.ts';

async function resolveConversationUnit(assignments: ActiveRoleAssignment[]): Promise<{
  id: string;
  label: string;
  hierarchy: ResolvedHierarchyAddress;
}> {
  const allUnits = await db.select().from(geographicUnits);
  const unitByCode = new Map(allUnits.map((u) => [u.code, u]));
  const withUnit = assignments.find((a) => a.geographicUnitId !== null);
  if (withUnit && withUnit.geographicUnitId) {
    return {
      id: withUnit.geographicUnitId,
      label: withUnit.geographicUnitNameEn || 'Assigned Scope',
      hierarchy: resolveHierarchyFromLineage(withUnit.lineagePath, unitByCode),
    };
  }
  // Fallback for Super Admin (who holds no geographic unit) to root country record for conversation context only
  const countryUnit = allUnits.find((u) => u.code === 'LK');

  if (!countryUnit) {
    throw Object.assign(new Error('Geographic hierarchy is not initialized.'), { statusCode: 500 });
  }
  return {
    id: countryUnit.id,
    label: 'Sri Lanka (System Administration)',
    hierarchy: resolveHierarchyFromLineage(countryUnit.lineagePath, unitByCode),
  };
}

/**
 * Loads or initializes the active conversation for ANY authenticated user across all roles.
 */
export async function getOrCreateActiveConversation(
  userId: string,
  assignments: ActiveRoleAssignment[],
  preferredLanguage: LanguageCode
) {
  const scopeUnit = await resolveConversationUnit(assignments);
  const canPropose = canSubmitProposal(assignments);

  const [existing] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.updatedAt))
    .limit(1);

  if (existing && existing.status === 'ACTIVE') {
    const messages = await db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, existing.id))
      .orderBy(asc(conversationMessages.createdAt));

    const [summary] = await db
      .select()
      .from(conversationSummaries)
      .where(eq(conversationSummaries.conversationId, existing.id))
      .limit(1);

    return {
      conversation: existing,
      messages,
      summary: summary?.summaryText ?? '',
      canSubmitNewProposal: canPropose,
      scopeHierarchy: scopeUnit.hierarchy,
    };
  }

  const [created] = await db
    .insert(conversations)
    .values({
      userId,
      vaddaraId: scopeUnit.id,
      detectedLanguage: preferredLanguage,
      status: 'ACTIVE',
      draftPayload: {},
    })
    .returning();

  const welcomeByLang: Record<LanguageCode, string> = {
    en: canPropose
      ? `Welcome to GramaVoice (${scopeUnit.label}). You can describe a new community need, ask questions about projects in your Vaddara, or request a document in PDF, DOCX, or XLSX format.`
      : `Welcome to GramaVoice (${scopeUnit.label}). Ask questions about projects in your authorized scope, request formatted reports or official letters (PDF, DOCX, XLSX), or get guidance on your governance tasks.`,
    ta: canPropose
      ? `வணக்கம் (${scopeUnit.label}). புதிய சமூக அபிவிருத்தி தேவையை பதிவு செய்யலாம், வட்டார திட்டங்களைப் பற்றி கேள்வி கேட்கலாம், அல்லது PDF, DOCX, XLSX வடிவங்களில் ஆவணங்களை உருவாக்கலாம்.`
      : `வணக்கம் (${scopeUnit.label}). உங்கள் அதிகார வரம்பிலுள்ள திட்டங்களைப் பற்றி கேள்விகள் கேட்கலாம், PDF / DOCX / XLSX அறிக்கைகள் மற்றும் கடிதங்களை உருவாக்கலாம்.`,
    si: canPropose
      ? `ආයුබෝවන් (${scopeUnit.label}). නව ප්‍රජා සංවර්ධන අවශ්‍යතාවයක් සටහන් කිරීමට, වට්ටාරමේ ව්‍යාපෘති පිළිබඳ ප්‍රශ්න ඇසීමට හෝ PDF, DOCX, XLSX ලේඛන සකස් කිරීමට මට උදව් කළ හැක.`
      : `ආයුබෝවන් (${scopeUnit.label}). ඔබේ බලප්‍රදේශයේ ව්‍යාපෘති ගැන ප්‍රශ්න ඇසීමට සහ PDF, DOCX, XLSX වාර්තා හෝ නිල ලිපි සකස් කිරීමට මට උදව් කළ හැක.`,
  };

  const [welcomeMsg] = await db
    .insert(conversationMessages)
    .values({
      conversationId: created.id,
      sender: 'ASSISTANT',
      modality: 'TEXT',
      content: welcomeByLang[preferredLanguage],
    })
    .returning();

  return {
    conversation: created,
    messages: [welcomeMsg],
    summary: '',
    canSubmitNewProposal: canPropose,
    scopeHierarchy: scopeUnit.hierarchy,
  };
}

/**
 * Processes a chat turn for ANY role:
 * - Grounded Project Q&A (strictly scoped on the server)
 * - Document Generation in requested PDF / DOCX / XLSX format
 * - Proposal Intake (Board Member / Vaddara President only)
 * - Workflow Guidance (never executes formal governance actions autonomously)
 */
export async function sendConversationMessage(params: {
  userId: string;
  userFullName: string;
  assignments: ActiveRoleAssignment[];
  preferredLanguage: LanguageCode;
  conversationId: string;
  content: string;
  modality: 'TEXT' | 'VOICE' | 'LOCATION';
  ipAddress: string | null;
}) {
  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, params.conversationId))
    .limit(1);

  if (!conv || conv.userId !== params.userId) {
    throw Object.assign(new Error('Conversation not found.'), { statusCode: 404 });
  }

  if (conv.status !== 'ACTIVE') {
    throw Object.assign(new Error('This conversation has already been closed.'), { statusCode: 400 });
  }

  const scopeUnit = await resolveConversationUnit(params.assignments);
  const canPropose = canSubmitProposal(params.assignments);

  const [userMessage] = await db
    .insert(conversationMessages)
    .values({
      conversationId: conv.id,
      sender: 'USER',
      modality: params.modality,
      content: params.content,
    })
    .returning();

  const [recentMsgs, summaryRows, scopedProjects, scopedUsers] = await Promise.all([
    db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conv.id))
      .orderBy(desc(conversationMessages.createdAt))
      .limit(5),
    db
      .select()
      .from(conversationSummaries)
      .where(eq(conversationSummaries.conversationId, conv.id))
      .limit(1),
    listScopedProjects(params.assignments, undefined, params.preferredLanguage),
    listScopedUsers(params.assignments),
  ]);

  const compactProjects: CompactProjectContext[] = scopedProjects.slice(0, 20).map((p) => ({
    id: p.id,
    title: p.title,
    category: p.category,
    vaddara: p.vaddaraNameEn,
    gsDivision: p.gsDivision ?? null,
    dsDivision: p.dsDivisionNameEn ?? null,
    district: p.districtNameEn ?? null,
    province: p.provinceNameEn ?? null,
    location: p.locationDescription,
    status: p.status,
    submitter: p.submitterName,
    communityPriority: p.latestPriority?.communityPriority ?? null,
    proposalReadiness: p.latestPriority?.proposalReadiness ?? null,
    affectedHouseholds: p.affectedHouseholds,
    indicativeCostLkr: p.latestCostEstimate?.amountLkr ?? null,
    costType: p.latestCostEstimate?.estimateType ?? null,
    problemSummary: p.existingProblem.slice(0, 180),
    solutionSummary: p.proposedSolution.slice(0, 180),
    latestVerification:
      p.verificationHistory.length > 0
        ? `${p.verificationHistory[0].decision} by ${p.verificationHistory[0].decidedByName}`
        : null,
    pendingChangeRequests: p.changeRequests.filter((c) => c.status === 'PENDING').length,
    openDoubts: p.doubts.filter((d) => d.status === 'OPEN').length,
    fieldVisitsCount: p.fieldEvents.filter((e) => e.eventType === 'FIELD_VISIT').length,
    maintenanceCount: p.fieldEvents.filter((e) => e.eventType === 'MAINTENANCE').length,
    openDamageReports: p.fieldEvents.filter(
      (e) => e.eventType === 'DAMAGE_REPORT' && e.status !== 'RESOLVED'
    ).length,
    photosCount: p.attachments.length,
  }));

  const pickGeo = (en: string | null, ta: string | null, si: string | null) =>
    params.preferredLanguage === 'ta'
      ? ta || en
      : params.preferredLanguage === 'si'
      ? si || en
      : en;

  const localizedVaddaram = pickGeo(
    scopeUnit.hierarchy.vaddaraNameEn,
    scopeUnit.hierarchy.vaddaraNameTa,
    scopeUnit.hierarchy.vaddaraNameSi
  );
  const localizedDsDivision = pickGeo(
    scopeUnit.hierarchy.dsDivisionNameEn,
    scopeUnit.hierarchy.dsDivisionNameTa,
    scopeUnit.hierarchy.dsDivisionNameSi
  );
  const localizedDistrict = pickGeo(
    scopeUnit.hierarchy.districtNameEn,
    scopeUnit.hierarchy.districtNameTa,
    scopeUnit.hierarchy.districtNameSi
  );
  const localizedProvince = pickGeo(
    scopeUnit.hierarchy.provinceNameEn,
    scopeUnit.hierarchy.provinceNameTa,
    scopeUnit.hierarchy.provinceNameSi
  );

  const aiResult = await processUniversalAssistantTurn({
    userMessage: params.content,
    preferredLanguage: params.preferredLanguage,
    conversationLanguage: (conv.detectedLanguage as LanguageCode) || params.preferredLanguage,
    userRoles: params.assignments.map((a) => a.roleCode),
    canSubmitNewProposal: canPropose,
    scopeLabel: localizedVaddaram || localizedDsDivision || localizedDistrict || scopeUnit.label,
    scopeHierarchy: {
      vaddaram: localizedVaddaram,
      dsDivision: localizedDsDivision,
      district: localizedDistrict,
      province: localizedProvince,
    },
    compactSummary: summaryRows[0]?.summaryText ?? '',
    currentDraft: conv.draftPayload ?? {},
    recentMessages: recentMsgs
      .reverse()
      .map((m) => ({ sender: m.sender, content: m.content })),
    scopedProjects: compactProjects,
    workspaceStats: {
      totalProjects: scopedProjects.length,
      pendingVerification: scopedProjects.filter((p) => p.status === 'SUBMITTED').length,
      verifiedProjects: scopedProjects.filter((p) => p.status === 'VERIFIED').length,
      scopedUsersCount: scopedUsers.length,
    },
  });

  // Merge extracted proposal fields ONLY for users authorized to submit proposals
  const mergedDraft: Record<string, unknown> = { ...(conv.draftPayload ?? {}) };
  if (canPropose && aiResult.intent === 'PROPOSAL_INTAKE') {
    for (const [k, v] of Object.entries(aiResult.extractedFields ?? {})) {
      if (v !== null && v !== undefined && v !== '') {
        mergedDraft[k] = v;
      }
    }
  }

  // If intent is DOCUMENT_REQUEST, generate and persist the real versioned document immediately
  let generatedDocument = null;
  if (aiResult.intent === 'DOCUMENT_REQUEST' && aiResult.documentRequest) {
    const reqDoc = aiResult.documentRequest;
    const validTargetProjectId =
      reqDoc.targetProjectId && scopedProjects.some((p) => p.id === reqDoc.targetProjectId)
        ? reqDoc.targetProjectId
        : null;

    generatedDocument = await generateStructuredDocument({
      actorUserId: params.userId,
      actorName: params.userFullName,
      actorAssignments: params.assignments,
      templateKey: reqDoc.templateKey,
      format: reqDoc.format || 'PDF',
      language: reqDoc.language || aiResult.detectedLanguage || params.preferredLanguage,
      projectId: validTargetProjectId,
      filters: reqDoc.filters ?? null,
      recipientAuthority: reqDoc.recipientAuthority ?? null,
      customInstructions: reqDoc.customInstructions ?? null,
      ipAddress: params.ipAddress,
    });
  }

  const assistantMeta: Record<string, unknown> = {
    intent: aiResult.intent,
    recommendedTab: aiResult.recommendedTab ?? null,
    ...(generatedDocument
      ? {
          generatedDocument: {
            id: generatedDocument.id,
            title: generatedDocument.title,
            templateKey: generatedDocument.templateKey,
            format: generatedDocument.format,
            language: generatedDocument.language,
            version: generatedDocument.version,
            missingFields: generatedDocument.missingFields,
          },
        }
      : {}),
  };

  const [assistantMessage] = await db
    .insert(conversationMessages)
    .values({
      conversationId: conv.id,
      sender: 'ASSISTANT',
      modality: 'TEXT',
      content: aiResult.replyText,
      extractedDelta: assistantMeta,
    })
    .returning();

  await db
    .update(conversations)
    .set({
      detectedLanguage: aiResult.detectedLanguage,
      draftPayload: mergedDraft,
      updatedAt: new Date(),
    })
    .where(eq(conversations.id, conv.id));

  if (aiResult.compactSummary) {
    await db
      .insert(conversationSummaries)
      .values({
        conversationId: conv.id,
        summaryText: aiResult.compactSummary,
        messageCountSummarized: recentMsgs.length + 1,
      })
      .onConflictDoUpdate({
        target: conversationSummaries.conversationId,
        set: {
          summaryText: aiResult.compactSummary,
          messageCountSummarized: recentMsgs.length + 1,
          updatedAt: new Date(),
        },
      });
  }

  return {
    userMessage,
    assistantMessage,
    intent: aiResult.intent,
    recommendedTab: aiResult.recommendedTab ?? null,
    draftPayload: mergedDraft,
    suggestedReplies: aiResult.suggestedReplies,
    readyForConfirmation: canPropose ? aiResult.readyForConfirmation : false,
    detectedLanguage: aiResult.detectedLanguage,
    generatedDocument,
  };
}

/**
 * Explicit user confirmation step (strictly for authorized Board Members / Vaddara Presidents).
 */
export async function confirmDraftAsProject(params: {
  userId: string;
  assignments: ActiveRoleAssignment[];
  preferredLanguage?: LanguageCode;
  conversationId: string;
  overridePayload?: Record<string, unknown>;
  confirmNotDuplicate?: boolean;
  ipAddress: string | null;
}) {
  if (!canSubmitProposal(params.assignments)) {
    throw Object.assign(
      new Error('Only authorized Vaddara Sabai Board Members or Vaddara Presidents can submit proposals.'),
      { statusCode: 403 }
    );
  }

  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, params.conversationId))
    .limit(1);

  if (!conv || conv.userId !== params.userId) {
    throw Object.assign(new Error('Conversation not found.'), { statusCode: 404 });
  }

  const payload = { ...(conv.draftPayload ?? {}), ...(params.overridePayload ?? {}) };
  const title = String(payload.title || '').trim();
  const category = String(payload.category || 'OTHER').trim();
  const locationDescription = String(payload.locationDescription || '').trim();
  const existingProblem = String(payload.existingProblem || '').trim();
  const proposedSolution = String(payload.proposedSolution || '').trim();

  if (!title || !locationDescription || !existingProblem || !proposedSolution) {
    throw Object.assign(
      new Error(
        'Please ensure title, location, existing problem, and proposed solution are provided before confirming submission.'
      ),
      { statusCode: 400 }
    );
  }

  if (!params.confirmNotDuplicate) {
    const potentialDuplicates = await findPotentialDuplicateProjects({
      actorAssignments: params.assignments,
      language: params.preferredLanguage || (conv.detectedLanguage as LanguageCode) || 'en',
      vaddaraId: conv.vaddaraId,
      title,
      category,
      locationDescription,
      gsDivision: payload.gsDivision ? String(payload.gsDivision).trim() : null,
      landmark: payload.landmark ? String(payload.landmark).trim() : null,
      existingProblem,
    });

    if (potentialDuplicates.length > 0) {
      throw Object.assign(
        new Error('Similar project(s) already exist in the database. Please confirm whether this is a duplicate.'),
        {
          statusCode: 409,
          code: 'DUPLICATE_CONFIRMATION_REQUIRED',
          duplicates: potentialDuplicates,
        }
      );
    }
  }

  const { sourceLanguage, normalizedFields, translations } = await translateFieldsToAllLanguages(
    {
      title,
      projectType: payload.projectType ? String(payload.projectType) : null,
      gsDivision: payload.gsDivision ? String(payload.gsDivision).trim() : null,
      locationDescription,
      landmark: payload.landmark ? String(payload.landmark) : null,
      existingProblem,
      proposedSolution,
      beneficiaries: payload.beneficiaries ? String(payload.beneficiaries) : null,
    },
    (conv.detectedLanguage as LanguageCode) || 'en'
  );

  return await db.transaction(async (tx) => {
    const [createdProject] = await tx
      .insert(projects)
      .values({
        title: normalizedFields.title || title,
        category,
        projectType:
          normalizedFields.projectType || (payload.projectType ? String(payload.projectType) : null),
        vaddaraId: conv.vaddaraId,
        gsDivision:
          normalizedFields.gsDivision ||
          (payload.gsDivision ? String(payload.gsDivision).trim() : null),
        locationDescription: normalizedFields.locationDescription || locationDescription,
        landmark: normalizedFields.landmark || (payload.landmark ? String(payload.landmark) : null),
        existingProblem: normalizedFields.existingProblem || existingProblem,
        proposedSolution: normalizedFields.proposedSolution || proposedSolution,
        beneficiaries:
          normalizedFields.beneficiaries ||
          (payload.beneficiaries ? String(payload.beneficiaries) : null),
        affectedHouseholds:
          typeof payload.affectedHouseholds === 'number' ? payload.affectedHouseholds : null,
        sourceLanguage,
        translations,
        technicalAttributes: {},
        status: 'SUBMITTED',
        submittedByUserId: params.userId,
        isDemo: false,
      })
      .returning();

    await tx.insert(projectSubmissions).values({
      projectId: createdProject.id,
      conversationId: conv.id,
      submitterUserId: params.userId,
      originalPayload: payload,
    });

    const communityPriority =
      typeof payload.communityPriority === 'string' &&
      ['URGENT', 'HIGH', 'MEDIUM', 'LOW'].includes(payload.communityPriority)
        ? payload.communityPriority
        : 'HIGH';

    await tx.insert(priorityAssessments).values({
      projectId: createdProject.id,
      communityPriority,
      proposalReadiness: payload.affectedHouseholds ? 'PARTIAL' : 'NEEDS_TECHNICAL_DATA',
      isAiRecommendation: false,
      assessedByUserId: params.userId,
      rationale: 'Submitted by Board Member after reviewing proposal summary.',
    });

    await tx
      .update(conversations)
      .set({ status: 'CONFIRMED', updatedAt: new Date() })
      .where(eq(conversations.id, conv.id));

    await recordAuditLog(
      {
        actorUserId: params.userId,
        action: 'PROJECT_SUBMITTED_CONFIRMED',
        targetType: 'PROJECT',
        targetId: createdProject.id,
        newState: {
          title: createdProject.title,
          category: createdProject.category,
          vaddaraId: createdProject.vaddaraId,
          conversationId: conv.id,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return createdProject;
  });
}
