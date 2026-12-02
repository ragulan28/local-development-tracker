import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  appointAlternatePresidentSchema,
  assignAdditionalRoleSchema,
  createUserSchema,
  languageSchema,
  loginSchema,
  phoneSchema,
  projectCategories,
  resetPasswordSchema,
  updateUserStatusSchema,
  verificationDecisionSchema,
} from '../lib/validation/schemas.ts';
import { hashPassword } from '../lib/auth/password.ts';
import { type AuthRequest, getClientIp, requireAuth } from '../middleware/auth.ts';
import { listRecentAuditLogs } from '../modules/audit/audit.service.ts';
import {
  loginWithFirebaseToken,
  loginWithPhoneAndPassword,
  logoutSession,
  updateOwnProfileCredentials,
  updateUserLanguage,
} from '../modules/authentication/auth.service.ts';
import {
  confirmDraftAsProject,
  getOrCreateActiveConversation,
  sendConversationMessage,
} from '../modules/conversations/conversations.service.ts';
import {
  documentFormats,
  documentTemplateKeys,
  isGeminiConfigured,
  runMapsGroundedQuery,
  runSearchGroundedQuery,
  synthesizeSpeechAudio,
  transcribeVoiceAudio,
} from '../lib/ai/gemini-provider.ts';
import {
  exportDocumentBinary,
  generateStructuredDocument,
  listUserDocuments,
  reviseGeneratedDocument,
} from '../modules/documents/documents.service.ts';
import {
  appointAlternateVaddaraPresident,
  listRolesCatalog,
  listScopedGeographicUnits,
} from '../modules/organizational-hierarchy/hierarchy.service.ts';
import {
  answerProjectDoubt,
  askProjectDoubt,
  createDirectProject,
  createProjectFieldEvent,
  findPotentialDuplicateProjects,
  getAuthorizedAttachmentFile,
  listScopedProjects,
  recordFormalVerificationDecision,
  reviewProjectChangeRequest,
  submitProjectChangeRequest,
  updateFieldEventStatus,
  updateProjectDetails,
  updateProjectLifecycleStatus,
  uploadProjectImage,
} from '../modules/projects/projects.service.ts';
import {
  adminResetUserPassword,
  assignAdditionalRoleToUser,
  createDelegatedUser,
  listScopedUsers,
  toggleUserActiveStatus,
} from '../modules/users/users.service.ts';
import { DEMO_ACCOUNTS_METADATA, ensureDemoDataSeeded, getEffectiveDemoPassword } from '../db/seed.ts';

export const apiRouter = Router();

function sendError(res: Response, error: unknown, fallback = 'Request failed.') {
  if (error instanceof z.ZodError) {
    return res.status(400).json({
      error: error.issues[0]?.message || 'Validation error.',
      issues: error.issues,
    });
  }
  const errObj = error as {
    statusCode?: number;
    message?: string;
    code?: string;
    duplicates?: unknown[];
  };
  const status = typeof errObj?.statusCode === 'number' ? errObj.statusCode : 500;
  const message = status < 500 ? errObj.message || fallback : fallback;
  if (status >= 500) {
    console.error('API route error:', error);
  }
  const body: Record<string, unknown> = { error: message };
  if (status < 500 && typeof errObj?.code === 'string') {
    body.code = errObj.code;
  }
  if (status < 500 && Array.isArray(errObj?.duplicates)) {
    body.duplicates = errObj.duplicates;
  }
  return res.status(status).json(body);
}

// Ensure demo dataset exists on first API call (no eager startup probes)
apiRouter.use(async (_req, res, next) => {
  try {
    await ensureDemoDataSeeded();
    next();
  } catch (error) {
    sendError(res, error, 'Database is currently unavailable. Please try again shortly.');
  }
});

// Public demo account directory (clearly labelled development demo accounts, no secrets returned)
apiRouter.get('/auth/demo-directory', (_req: Request, res: Response) => {
  res.json({
    isDemoEnvironment: true,
    demoPasswordHint: getEffectiveDemoPassword(),
    accounts: DEMO_ACCOUNTS_METADATA,
  });
});

// Phone + Password Login (No public registration)
apiRouter.post('/auth/login', async (req: Request, res: Response) => {
  try {
    const parsed = loginSchema.parse(req.body);
    const result = await loginWithPhoneAndPassword(
      parsed.phoneNumber,
      parsed.password,
      getClientIp(req)
    );
    res.json(result);
  } catch (error) {
    sendError(res, error, 'Sign-in failed.');
  }
});

// Optional Firebase Google Sign-In bridge (maps ONLY to pre-authorized accounts)
apiRouter.post('/auth/firebase-login', async (req: Request, res: Response) => {
  try {
    const { idToken } = z.object({ idToken: z.string().min(10) }).parse(req.body);
    const result = await loginWithFirebaseToken(idToken, getClientIp(req));
    res.json(result);
  } catch (error) {
    sendError(res, error, 'Google sign-in failed.');
  }
});

apiRouter.post('/auth/logout', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (req.authUser && req.tokenJti) {
      await logoutSession(req.authUser.id, req.tokenJti, req.tokenExp, getClientIp(req));
    }
    res.json({ success: true });
  } catch (error) {
    sendError(res, error, 'Logout failed.');
  }
});

apiRouter.get('/auth/me', requireAuth, (req: AuthRequest, res: Response) => {
  res.json({ user: req.authUser });
});

apiRouter.patch('/auth/language', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { preferredLanguage } = z.object({ preferredLanguage: languageSchema }).parse(req.body);
    const updated = await updateUserLanguage(req.authUser!.id, preferredLanguage);
    res.json({ user: updated });
  } catch (error) {
    sendError(res, error, 'Could not update preferred language.');
  }
});

apiRouter.patch('/auth/profile', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        fullName: z.string().trim().min(2).max(120).optional(),
        phoneNumber: phoneSchema.optional(),
        newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128).optional(),
      })
      .parse(req.body);

    const updated = await updateOwnProfileCredentials({
      userId: req.authUser!.id,
      fullName: parsed.fullName,
      phoneNumber: parsed.phoneNumber,
      newPasswordHash: parsed.newPassword ? hashPassword(parsed.newPassword) : undefined,
      ipAddress: getClientIp(req),
    });
    res.json({ user: updated });
  } catch (error) {
    sendError(res, error, 'Could not update profile credentials.');
  }
});

// Organizational Hierarchy & Roles
apiRouter.get('/hierarchy/units', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const [units, rolesCatalog] = await Promise.all([
      listScopedGeographicUnits(req.authUser!.assignments),
      listRolesCatalog(),
    ]);
    res.json({ units, roles: rolesCatalog });
  } catch (error) {
    sendError(res, error, 'Failed to load organizational hierarchy.');
  }
});

apiRouter.post(
  '/hierarchy/alternate-president',
  requireAuth,
  async (req: AuthRequest, res: Response) => {
    try {
      const parsed = appointAlternatePresidentSchema.parse(req.body);
      const appointment = await appointAlternateVaddaraPresident({
        actorUserId: req.authUser!.id,
        actorAssignments: req.authUser!.assignments,
        targetUserId: parsed.userId,
        vaddaraId: parsed.vaddaraId,
        reason: parsed.reason,
        ipAddress: getClientIp(req),
      });
      res.status(201).json({ appointment });
    } catch (error) {
      sendError(res, error, 'Could not appoint Alternate Vaddara President.');
    }
  }
);

// Delegated User Administration
apiRouter.get('/users', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const usersList = await listScopedUsers(req.authUser!.assignments);
    res.json({ users: usersList });
  } catch (error) {
    sendError(res, error, 'Failed to load users.');
  }
});

apiRouter.post('/users', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = createUserSchema.parse(req.body);
    const created = await createDelegatedUser({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      phoneNumber: parsed.phoneNumber,
      fullName: parsed.fullName,
      password: parsed.password,
      preferredLanguage: parsed.preferredLanguage,
      roleCode: parsed.roleCode,
      geographicUnitId: parsed.geographicUnitId,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ user: created });
  } catch (error) {
    sendError(res, error, 'Could not create user account.');
  }
});

apiRouter.patch('/users/:id/status', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const targetUserId = z.string().uuid().parse(req.params.id);
    const parsed = updateUserStatusSchema.parse(req.body);
    const result = await toggleUserActiveStatus({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      targetUserId,
      isActive: parsed.isActive,
      reason: parsed.reason,
      ipAddress: getClientIp(req),
    });
    res.json(result);
  } catch (error) {
    sendError(res, error, 'Could not update account status.');
  }
});

apiRouter.post('/users/:id/reset-password', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const targetUserId = z.string().uuid().parse(req.params.id);
    const parsed = resetPasswordSchema.parse(req.body);
    const result = await adminResetUserPassword({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      targetUserId,
      newPassword: parsed.newPassword,
      reason: parsed.reason,
      ipAddress: getClientIp(req),
    });
    res.json(result);
  } catch (error) {
    sendError(res, error, 'Could not reset password.');
  }
});

apiRouter.post('/users/:id/roles', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const targetUserId = z.string().uuid().parse(req.params.id);
    const parsed = assignAdditionalRoleSchema.parse(req.body);
    const assignment = await assignAdditionalRoleToUser({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      targetUserId,
      roleCode: parsed.roleCode,
      geographicUnitId: parsed.geographicUnitId,
      reason: parsed.reason,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ assignment });
  } catch (error) {
    sendError(res, error, 'Could not assign role.');
  }
});

// Scoped Projects, Multi-Condition Filtering, Change Approvals, Doubts, Lifecycle Events & Photos
const projectFilterSchema = z.object({
  status: z.string().trim().max(40).nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  priority: z.string().trim().max(30).nullable().optional(),
  province: z.string().trim().max(120).nullable().optional(),
  district: z.string().trim().max(120).nullable().optional(),
  dsDivision: z.string().trim().max(120).nullable().optional(),
  gsDivision: z.string().trim().max(160).nullable().optional(),
  vaddaram: z.string().trim().max(120).nullable().optional(),
  search: z.string().trim().max(200).nullable().optional(),
  hasOpenDamage: z.boolean().nullable().optional(),
  hasPendingChange: z.boolean().nullable().optional(),
});

apiRouter.get('/projects', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const q = req.query;
    const filters = {
      status: typeof q.status === 'string' ? q.status : undefined,
      category: typeof q.category === 'string' ? q.category : undefined,
      priority: typeof q.priority === 'string' ? q.priority : undefined,
      province: typeof q.province === 'string' ? q.province : undefined,
      district: typeof q.district === 'string' ? q.district : undefined,
      dsDivision: typeof q.dsDivision === 'string' ? q.dsDivision : undefined,
      gsDivision: typeof q.gsDivision === 'string' ? q.gsDivision : undefined,
      vaddaram: typeof q.vaddaram === 'string' ? q.vaddaram : undefined,
      search: typeof q.search === 'string' ? q.search : undefined,
      hasOpenDamage: q.hasOpenDamage === 'true' ? true : undefined,
      hasPendingChange: q.hasPendingChange === 'true' ? true : undefined,
    };
    const requestedLang =
      typeof q.lang === 'string' && ['en', 'ta', 'si'].includes(q.lang)
        ? (q.lang as 'en' | 'ta' | 'si')
        : req.authUser!.preferredLanguage;
    const items = await listScopedProjects(req.authUser!.assignments, filters, requestedLang);
    res.json({ projects: items, language: requestedLang });
  } catch (error) {
    sendError(res, error, 'Failed to load projects.');
  }
});

apiRouter.post('/projects/check-duplicates', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        vaddaraId: z.string().uuid().nullable().optional(),
        title: z.string().trim().min(2).max(200),
        category: z.enum(projectCategories).default('OTHER'),
        gsDivision: z.string().trim().max(160).nullable().optional(),
        locationDescription: z.string().trim().min(2).max(300),
        landmark: z.string().trim().max(200).nullable().optional(),
        existingProblem: z.string().trim().max(2500).nullable().optional(),
        language: languageSchema.optional(),
      })
      .parse(req.body);

    const duplicates = await findPotentialDuplicateProjects({
      actorAssignments: req.authUser!.assignments,
      language: parsed.language ?? req.authUser!.preferredLanguage,
      vaddaraId: parsed.vaddaraId ?? null,
      title: parsed.title,
      category: parsed.category,
      locationDescription: parsed.locationDescription,
      gsDivision: parsed.gsDivision ?? null,
      landmark: parsed.landmark ?? null,
      existingProblem: parsed.existingProblem ?? null,
    });
    res.json({ duplicates });
  } catch (error) {
    sendError(res, error, 'Could not check duplicate projects.');
  }
});

apiRouter.post('/projects', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        vaddaraId: z.string().uuid().nullable().optional(),
        title: z.string().trim().min(3).max(200),
        category: z.enum(projectCategories),
        projectType: z.string().trim().max(120).nullable().optional(),
        gsDivision: z.string().trim().max(160).nullable().optional(),
        locationDescription: z.string().trim().min(3).max(300),
        landmark: z.string().trim().max(200).nullable().optional(),
        existingProblem: z.string().trim().min(5).max(2500),
        proposedSolution: z.string().trim().min(5).max(2500),
        beneficiaries: z.string().trim().max(300).nullable().optional(),
        affectedHouseholds: z.number().int().nonnegative().nullable().optional(),
        communityPriority: z.enum(['URGENT', 'HIGH', 'MEDIUM', 'LOW']).optional(),
        confirmNotDuplicate: z.boolean().optional(),
      })
      .parse(req.body);

    const project = await createDirectProject({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      preferredLanguage: req.authUser!.preferredLanguage,
      vaddaraId: parsed.vaddaraId ?? null,
      title: parsed.title,
      category: parsed.category,
      projectType: parsed.projectType ?? null,
      gsDivision: parsed.gsDivision ?? null,
      locationDescription: parsed.locationDescription,
      landmark: parsed.landmark ?? null,
      existingProblem: parsed.existingProblem,
      proposedSolution: parsed.proposedSolution,
      beneficiaries: parsed.beneficiaries ?? null,
      affectedHouseholds: parsed.affectedHouseholds ?? null,
      communityPriority: parsed.communityPriority,
      confirmNotDuplicate: parsed.confirmNotDuplicate ?? false,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ project });
  } catch (error) {
    sendError(res, error, 'Could not create project.');
  }
});

apiRouter.post('/projects/export', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        format: z.enum(documentFormats).default('PDF'),
        language: languageSchema.optional(),
        templateKey: z.enum(documentTemplateKeys).default('DIVISIONAL_PLAN'),
        filters: projectFilterSchema.nullable().optional(),
      })
      .parse(req.body);

    const doc = await generateStructuredDocument({
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      actorAssignments: req.authUser!.assignments,
      templateKey: parsed.templateKey,
      format: parsed.format,
      language: parsed.language || req.authUser!.preferredLanguage,
      projectId: null,
      filters: parsed.filters ?? null,
      recipientAuthority: null,
      customInstructions: null,
      ipAddress: getClientIp(req),
    });

    const exported = await exportDocumentBinary({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      documentId: doc.id,
      requestedFormat: parsed.format,
      filters: parsed.filters ?? null,
    });

    res.setHeader('Content-Type', exported.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
    res.send(exported.buffer);
  } catch (error) {
    sendError(res, error, 'Could not export filtered projects.');
  }
});

apiRouter.patch('/projects/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const projectId = z.string().uuid().parse(req.params.id);
    const patch = z
      .object({
        title: z.string().trim().min(3).max(200).optional(),
        gsDivision: z.string().trim().max(160).nullable().optional(),
        locationDescription: z.string().trim().min(3).max(300).optional(),
        landmark: z.string().trim().max(200).nullable().optional(),
        existingProblem: z.string().trim().min(5).max(2000).optional(),
        proposedSolution: z.string().trim().min(5).max(2000).optional(),
        beneficiaries: z.string().trim().max(300).optional(),
        affectedHouseholds: z.number().int().nonnegative().nullable().optional(),
      })
      .parse(req.body);

    const updated = await updateProjectDetails({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      projectId,
      patch,
      ipAddress: getClientIp(req),
    });
    res.json({ project: updated });
  } catch (error) {
    sendError(res, error, 'Could not update project.');
  }
});

apiRouter.post('/projects/:id/change-requests', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const projectId = z.string().uuid().parse(req.params.id);
    const parsed = z
      .object({
        reason: z.string().trim().min(5).max(600),
        proposedChanges: z.object({
          title: z.string().trim().min(3).max(200).optional(),
          gsDivision: z.string().trim().max(160).nullable().optional(),
          locationDescription: z.string().trim().min(3).max(300).optional(),
          landmark: z.string().trim().max(200).nullable().optional(),
          existingProblem: z.string().trim().min(5).max(2000).optional(),
          proposedSolution: z.string().trim().min(5).max(2000).optional(),
          beneficiaries: z.string().trim().max(300).nullable().optional(),
          affectedHouseholds: z.number().int().nonnegative().nullable().optional(),
        }),
      })
      .parse(req.body);

    const changeRequest = await submitProjectChangeRequest({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      projectId,
      proposedChanges: parsed.proposedChanges,
      reason: parsed.reason,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ changeRequest });
  } catch (error) {
    sendError(res, error, 'Could not submit change approval request.');
  }
});

apiRouter.post(
  '/projects/:id/change-requests/:requestId/review',
  requireAuth,
  async (req: AuthRequest, res: Response) => {
    try {
      const projectId = z.string().uuid().parse(req.params.id);
      const requestId = z.string().uuid().parse(req.params.requestId);
      const parsed = z
        .object({
          decision: z.enum(['APPROVE', 'REJECT']),
          reviewNotes: z.string().trim().max(600).optional(),
        })
        .parse(req.body);

      const changeRequest = await reviewProjectChangeRequest({
        actorUserId: req.authUser!.id,
        actorAssignments: req.authUser!.assignments,
        projectId,
        requestId,
        decision: parsed.decision,
        reviewNotes: parsed.reviewNotes,
        ipAddress: getClientIp(req),
      });
      res.json({ changeRequest });
    } catch (error) {
      sendError(res, error, 'Could not review change request.');
    }
  }
);

apiRouter.post('/projects/:id/lifecycle-status', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const projectId = z.string().uuid().parse(req.params.id);
    const parsed = z
      .object({
        status: z.enum(['IN_PROGRESS', 'COMPLETED']),
        note: z.string().trim().max(400).optional(),
      })
      .parse(req.body);

    const project = await updateProjectLifecycleStatus({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      projectId,
      status: parsed.status,
      note: parsed.note,
      ipAddress: getClientIp(req),
    });
    res.json({ project });
  } catch (error) {
    sendError(res, error, 'Could not update project lifecycle status.');
  }
});

apiRouter.post('/projects/:id/doubts', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const projectId = z.string().uuid().parse(req.params.id);
    const parsed = z.object({ question: z.string().trim().min(5).max(1000) }).parse(req.body);
    const doubt = await askProjectDoubt({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      projectId,
      question: parsed.question,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ doubt });
  } catch (error) {
    sendError(res, error, 'Could not submit project doubt.');
  }
});

apiRouter.post(
  '/projects/:id/doubts/:doubtId/answer',
  requireAuth,
  async (req: AuthRequest, res: Response) => {
    try {
      const projectId = z.string().uuid().parse(req.params.id);
      const doubtId = z.string().uuid().parse(req.params.doubtId);
      const parsed = z.object({ answer: z.string().trim().min(3).max(1500) }).parse(req.body);
      const doubt = await answerProjectDoubt({
        actorUserId: req.authUser!.id,
        actorAssignments: req.authUser!.assignments,
        projectId,
        doubtId,
        answer: parsed.answer,
        ipAddress: getClientIp(req),
      });
      res.json({ doubt });
    } catch (error) {
      sendError(res, error, 'Could not post answer to project doubt.');
    }
  }
);

const imageUploadPayloadSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  base64Data: z.string().min(16).max(8_000_000),
  caption: z.string().trim().max(240).nullable().optional(),
});

apiRouter.post('/projects/:id/field-events', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const projectId = z.string().uuid().parse(req.params.id);
    const parsed = z
      .object({
        eventType: z.enum(['FIELD_VISIT', 'MAINTENANCE', 'DAMAGE_REPORT']),
        title: z.string().trim().min(3).max(200),
        notes: z.string().trim().min(5).max(2000),
        severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).nullable().optional(),
        locationNote: z.string().trim().max(240).nullable().optional(),
        eventDate: z.string().trim().max(40).nullable().optional(),
        photo: imageUploadPayloadSchema.nullable().optional(),
      })
      .parse(req.body);

    const fieldEvent = await createProjectFieldEvent({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      projectId,
      eventType: parsed.eventType,
      title: parsed.title,
      notes: parsed.notes,
      severity: parsed.severity ?? null,
      locationNote: parsed.locationNote ?? null,
      eventDate: parsed.eventDate ?? null,
      photo: parsed.photo ?? null,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ fieldEvent });
  } catch (error) {
    sendError(res, error, 'Could not record field visit, maintenance, or damage report.');
  }
});

apiRouter.patch(
  '/projects/:id/field-events/:eventId',
  requireAuth,
  async (req: AuthRequest, res: Response) => {
    try {
      const projectId = z.string().uuid().parse(req.params.id);
      const eventId = z.string().uuid().parse(req.params.eventId);
      const parsed = z
        .object({
          status: z.enum(['RECORDED', 'OPEN', 'IN_PROGRESS', 'RESOLVED']),
        })
        .parse(req.body);

      const fieldEvent = await updateFieldEventStatus({
        actorUserId: req.authUser!.id,
        actorAssignments: req.authUser!.assignments,
        projectId,
        eventId,
        status: parsed.status,
        ipAddress: getClientIp(req),
      });
      res.json({ fieldEvent });
    } catch (error) {
      sendError(res, error, 'Could not update field event status.');
    }
  }
);

apiRouter.post('/projects/:id/attachments', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const projectId = z.string().uuid().parse(req.params.id);
    const parsed = imageUploadPayloadSchema
      .extend({
        fieldEventId: z.string().uuid().nullable().optional(),
      })
      .parse(req.body);

    const attachment = await uploadProjectImage({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      projectId,
      fieldEventId: parsed.fieldEventId ?? null,
      fileName: parsed.fileName,
      mimeType: parsed.mimeType,
      base64Data: parsed.base64Data,
      caption: parsed.caption ?? null,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ attachment });
  } catch (error) {
    sendError(res, error, 'Could not upload photo.');
  }
});

apiRouter.get('/attachments/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const attachmentId = z.string().uuid().parse(req.params.id);
    const file = await getAuthorizedAttachmentFile({
      actorAssignments: req.authUser!.assignments,
      attachmentId,
    });
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
    res.send(file.buffer);
  } catch (error) {
    sendError(res, error, 'Could not retrieve attachment.');
  }
});

apiRouter.post('/projects/:id/verify-decision', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const projectId = z.string().uuid().parse(req.params.id);
    const parsed = verificationDecisionSchema.parse(req.body);
    const record = await recordFormalVerificationDecision({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      projectId,
      decision: parsed.decision,
      reason: parsed.reason,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ verificationDecision: record });
  } catch (error) {
    sendError(res, error, 'Could not record verification decision.');
  }
});

// Universal Role-Aware AI Chat (Project Q&A, Document Requests, Workflow Guidance & Proposal Intake)
apiRouter.get('/conversations/active', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = await getOrCreateActiveConversation(
      req.authUser!.id,
      req.authUser!.assignments,
      req.authUser!.preferredLanguage
    );
    res.json(data);
  } catch (error) {
    sendError(res, error, 'Could not load conversation.');
  }
});

apiRouter.post('/conversations/:id/messages', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const conversationId = z.string().uuid().parse(req.params.id);
    const parsed = z
      .object({
        content: z.string().trim().min(1).max(2000),
        modality: z.enum(['TEXT', 'VOICE', 'LOCATION']).default('TEXT'),
        groundingMode: z.enum(['auto', 'maps', 'search']).default('auto'),
        userLocation: z
          .object({
            latitude: z.number().min(-90).max(90),
            longitude: z.number().min(-180).max(180),
          })
          .nullable()
          .optional(),
      })
      .parse(req.body);

    const result = await sendConversationMessage({
      userId: req.authUser!.id,
      userFullName: req.authUser!.fullName,
      assignments: req.authUser!.assignments,
      preferredLanguage: req.authUser!.preferredLanguage,
      conversationId,
      content: parsed.content,
      modality: parsed.modality,
      groundingMode: parsed.groundingMode,
      userLocation: parsed.userLocation ?? null,
      ipAddress: getClientIp(req),
    });
    res.json(result);
  } catch (error) {
    sendError(res, error, 'AI assistant could not process your message. Please try again.');
  }
});

// Direct Google Maps & Google Search Grounding endpoints (e.g., verifying project addresses on Maps)
apiRouter.post('/grounding/maps', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        query: z.string().trim().min(2).max(1000),
        language: languageSchema.optional(),
        scopeContext: z.string().trim().max(300).nullable().optional(),
        userLocation: z
          .object({
            latitude: z.number().min(-90).max(90),
            longitude: z.number().min(-180).max(180),
          })
          .nullable()
          .optional(),
      })
      .parse(req.body);

    const result = await runMapsGroundedQuery({
      query: parsed.query,
      preferredLanguage: parsed.language ?? req.authUser!.preferredLanguage,
      conversationLanguage: parsed.language ?? req.authUser!.preferredLanguage,
      scopeContext: parsed.scopeContext ?? null,
      userLocation: parsed.userLocation ?? null,
    });
    res.json(result);
  } catch (error) {
    sendError(res, error, 'Could not verify location with Google Maps.');
  }
});

apiRouter.post('/grounding/search', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        query: z.string().trim().min(2).max(1000),
        language: languageSchema.optional(),
        scopeContext: z.string().trim().max(300).nullable().optional(),
      })
      .parse(req.body);

    const result = await runSearchGroundedQuery({
      query: parsed.query,
      preferredLanguage: parsed.language ?? req.authUser!.preferredLanguage,
      conversationLanguage: parsed.language ?? req.authUser!.preferredLanguage,
      scopeContext: parsed.scopeContext ?? null,
    });
    res.json(result);
  } catch (error) {
    sendError(res, error, 'Could not retrieve Google Search grounded information.');
  }
});

apiRouter.post('/conversations/:id/confirm', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const conversationId = z.string().uuid().parse(req.params.id);
    const overridePayload = z.record(z.string(), z.unknown()).optional().parse(req.body?.overridePayload);
    const confirmNotDuplicate = z.boolean().optional().parse(req.body?.confirmNotDuplicate);
    const project = await confirmDraftAsProject({
      userId: req.authUser!.id,
      assignments: req.authUser!.assignments,
      preferredLanguage: req.authUser!.preferredLanguage,
      conversationId,
      overridePayload,
      confirmNotDuplicate: confirmNotDuplicate ?? false,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ project });
  } catch (error) {
    sendError(res, error, 'Could not confirm and submit proposal.');
  }
});

// Structured Document Generation, Versioning & Authentic Binary Export (PDF / DOCX / XLSX)
apiRouter.get('/documents', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const documents = await listUserDocuments(req.authUser!.id);
    res.json({ documents });
  } catch (error) {
    sendError(res, error, 'Could not load generated documents.');
  }
});

apiRouter.post('/documents/generate', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        templateKey: z.enum(documentTemplateKeys),
        format: z.enum(documentFormats).default('PDF'),
        language: languageSchema.optional(),
        projectId: z.string().uuid().nullable().optional(),
        filters: projectFilterSchema.nullable().optional(),
        recipientAuthority: z.string().trim().max(200).nullable().optional(),
        customInstructions: z.string().trim().max(1000).nullable().optional(),
      })
      .parse(req.body);

    const document = await generateStructuredDocument({
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      actorAssignments: req.authUser!.assignments,
      templateKey: parsed.templateKey,
      format: parsed.format,
      language: parsed.language || req.authUser!.preferredLanguage,
      projectId: parsed.projectId ?? null,
      filters: parsed.filters ?? null,
      recipientAuthority: parsed.recipientAuthority ?? null,
      customInstructions: parsed.customInstructions ?? null,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ document });
  } catch (error) {
    sendError(res, error, 'Could not generate document.');
  }
});

apiRouter.post('/documents/:id/revise', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const sourceDocumentId = z.string().uuid().parse(req.params.id);
    const parsed = z
      .object({
        title: z.string().trim().min(3).max(240),
        contentSnapshot: z.string().trim().min(10).max(50000),
        format: z.enum(documentFormats).optional(),
      })
      .parse(req.body);

    const document = await reviseGeneratedDocument({
      actorUserId: req.authUser!.id,
      sourceDocumentId,
      title: parsed.title,
      contentSnapshot: parsed.contentSnapshot,
      format: parsed.format,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ document });
  } catch (error) {
    sendError(res, error, 'Could not save revised document version.');
  }
});

apiRouter.get('/documents/:id/download', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const documentId = z.string().uuid().parse(req.params.id);
    const requestedFormat = req.query.format
      ? z.enum(documentFormats).parse(String(req.query.format).toUpperCase())
      : undefined;

    const exported = await exportDocumentBinary({
      actorUserId: req.authUser!.id,
      actorAssignments: req.authUser!.assignments,
      documentId,
      requestedFormat,
    });

    res.setHeader('Content-Type', exported.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(exported.buffer);
  } catch (error) {
    sendError(res, error, 'Could not export document.');
  }
});

// Voice Chat (Speech-to-Text via gemini-3.5-transcribe) & Read Aloud (TTS via gemini-3.8-flash-lite-tts)
apiRouter.get('/voice/status', requireAuth, (_req: AuthRequest, res: Response) => {
  res.json({ geminiVoiceEnabled: isGeminiConfigured() });
});

const voiceTranscribeSchema = z.object({
  audioBase64: z.string().min(16).max(6_500_000),
  mimeType: z.string().min(3).max(80),
  language: z.enum(['en', 'ta', 'si']).default('en'),
});

apiRouter.post('/voice/transcribe', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = voiceTranscribeSchema.parse(req.body);
    const scopeParts = Array.from(
      new Set(
        req.authUser!.assignments
          .map((a) => a.geographicUnitNameEn)
          .filter((v): v is string => Boolean(v))
      )
    );
    const result = await transcribeVoiceAudio({
      audioBase64: parsed.audioBase64,
      mimeType: parsed.mimeType,
      language: parsed.language,
      scopeContext: scopeParts.length > 0 ? scopeParts.join(', ') : null,
    });
    res.json(result);
  } catch (error) {
    sendError(res, error, 'Could not transcribe voice audio.');
  }
});

const voiceSpeakSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  language: z.enum(['en', 'ta', 'si']).default('en'),
});

apiRouter.post('/voice/speak', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = voiceSpeakSchema.parse(req.body);
    const result = await synthesizeSpeechAudio({
      text: parsed.text,
      language: parsed.language,
    });
    res.json(result);
  } catch (error) {
    sendError(res, error, 'Could not generate speech audio.');
  }
});

// Audit Logs (Super Admin & Coordinators)
apiRouter.get('/audit-logs', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const canViewAudit = req.authUser!.assignments.some((a) =>
      [
        'SUPER_ADMIN',
        'COUNTRY_COORDINATOR',
        'PROVINCIAL_COORDINATOR',
        'DISTRICT_COORDINATOR',
        'DIVISIONAL_COORDINATOR',
        'VADDARA_PRESIDENT',
      ].includes(a.roleCode)
    );
    if (!canViewAudit) {
      return res.status(403).json({ error: 'Not authorized to view audit logs.' });
    }
    const logs = await listRecentAuditLogs(60);
    res.json({ logs });
  } catch (error) {
    sendError(res, error, 'Could not load audit trail.');
  }
});
