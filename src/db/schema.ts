import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// 1. Geographic & Organizational Hierarchy (Country -> Province -> District -> Division -> Vaddara)
export const geographicUnits = pgTable(
  'geographic_units',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull().unique(),
    level: text('level').notNull(), // COUNTRY | PROVINCE | DISTRICT | DIVISION | VADDARA
    nameEn: text('name_en').notNull(),
    nameTa: text('name_ta').notNull(),
    nameSi: text('name_si').notNull(),
    parentId: uuid('parent_id'),
    lineagePath: text('lineage_path').notNull(), // e.g. /LK/LK-NP/LK-NP-JA/LK-NP-JA-NL/LK-NP-JA-NL-V01/
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_geo_units_parent').on(table.parentId),
    index('idx_geo_units_level').on(table.level),
    index('idx_geo_units_lineage').on(table.lineagePath),
  ]
);

// 2. Organizational Roles (Super Admin separated from political/verification roles)
export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // SUPER_ADMIN | COUNTRY_COORDINATOR | PROVINCIAL_COORDINATOR | DISTRICT_COORDINATOR | DIVISIONAL_COORDINATOR | VADDARA_PRESIDENT | BOARD_MEMBER
  hierarchyRank: integer('hierarchy_rank').notNull(),
  isSystemAdmin: boolean('is_system_admin').notNull().default(false),
  canVerifyProjects: boolean('can_verify_projects').notNull().default(false),
  labelEn: text('label_en').notNull(),
  labelTa: text('label_ta').notNull(),
  labelSi: text('label_si').notNull(),
});

// 3. Users (Phone + Password primary credentials; Firebase UID linked for platform auth)
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    firebaseUid: text('firebase_uid').unique(),
    phoneNumber: text('phone_number').notNull().unique(),
    email: text('email').unique(),
    passwordHash: text('password_hash').notNull(),
    fullName: text('full_name').notNull(),
    preferredLanguage: text('preferred_language').notNull().default('en'), // ta | si | en
    isActive: boolean('is_active').notNull().default(true),
    isDemo: boolean('is_demo').notNull().default(false),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    createdByUserId: uuid('created_by_user_id'),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_users_phone').on(table.phoneNumber),
    index('idx_users_active').on(table.isActive),
  ]
);

// 4. Multi-Role & Geographic Scope Assignments
export const userRoleAssignments = pgTable(
  'user_role_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: integer('role_id')
      .notNull()
      .references(() => roles.id),
    geographicUnitId: uuid('geographic_unit_id').references(() => geographicUnits.id),
    isAlternateAppointment: boolean('is_alternate_appointment').notNull().default(false),
    appointmentReason: text('appointment_reason'),
    assignedByUserId: uuid('assigned_by_user_id').references(() => users.id),
    isActive: boolean('is_active').notNull().default(true),
    activeFrom: timestamp('active_from').defaultNow().notNull(),
    activeTo: timestamp('active_to'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_role_assign_user').on(table.userId),
    index('idx_role_assign_unit').on(table.geographicUnitId),
  ]
);

// 5. Conversations & Token-Optimized History
export const conversations = pgTable('conversations', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  vaddaraId: uuid('vaddara_id')
    .notNull()
    .references(() => geographicUnits.id),
  detectedLanguage: text('detected_language').notNull().default('en'),
  status: text('status').notNull().default('ACTIVE'), // ACTIVE | CONFIRMED | ARCHIVED
  draftPayload: jsonb('draft_payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const conversationMessages = pgTable('conversation_messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  conversationId: uuid('conversation_id')
    .notNull()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  sender: text('sender').notNull(), // USER | ASSISTANT | SYSTEM
  modality: text('modality').notNull().default('TEXT'), // TEXT | VOICE | PHOTO | DOCUMENT | LOCATION
  content: text('content').notNull(),
  extractedDelta: jsonb('extracted_delta').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const conversationSummaries = pgTable('conversation_summaries', {
  id: uuid('id').defaultRandom().primaryKey(),
  conversationId: uuid('conversation_id')
    .notNull()
    .unique()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  summaryText: text('summary_text').notNull(),
  messageCountSummarized: integer('message_count_summarized').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 6. Projects, Dynamic Technical Attributes (JSONB), and Original Submissions
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: text('title').notNull(),
    category: text('category').notNull(),
    projectType: text('project_type'),
    vaddaraId: uuid('vaddara_id')
      .notNull()
      .references(() => geographicUnits.id),
    gsDivision: text('gs_division'),
    locationDescription: text('location_description').notNull(),
    landmark: text('landmark'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    existingProblem: text('existing_problem').notNull(),
    proposedSolution: text('proposed_solution').notNull(),
    beneficiaries: text('beneficiaries'),
    affectedHouseholds: integer('affected_households'),
    technicalAttributes: jsonb('technical_attributes')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text('status').notNull().default('SUBMITTED'), // DRAFT | SUBMITTED | VERIFIED | IN_PROGRESS | COMPLETED | REJECTED | APPEALED | CONSOLIDATED
    completedAt: timestamp('completed_at'),
    sourceLanguage: text('source_language').notNull().default('en'),
    translations: jsonb('translations')
      .$type<Partial<Record<'en' | 'ta' | 'si', Record<string, string>>>>()
      .notNull()
      .default({}),
    submittedByUserId: uuid('submitted_by_user_id')
      .notNull()
      .references(() => users.id),
    embeddingModel: text('embedding_model'),
    embeddingVersion: text('embedding_version'),
    embeddingJson: jsonb('embedding_json').$type<number[]>(),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_projects_vaddara').on(table.vaddaraId),
    index('idx_projects_status').on(table.status),
  ]
);

export const projectSubmissions = pgTable('project_submissions', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  conversationId: uuid('conversation_id').references(() => conversations.id),
  submitterUserId: uuid('submitter_user_id')
    .notNull()
    .references(() => users.id),
  originalPayload: jsonb('original_payload').$type<Record<string, unknown>>().notNull(),
  submittedAt: timestamp('submitted_at').defaultNow().notNull(),
});

export const projectRelationships = pgTable('project_relationships', {
  id: uuid('id').defaultRandom().primaryKey(),
  parentProjectId: uuid('parent_project_id')
    .notNull()
    .references(() => projects.id),
  childSubmissionId: uuid('child_submission_id')
    .notNull()
    .references(() => projectSubmissions.id),
  relationshipType: text('relationship_type').notNull(), // CONSOLIDATED_DUPLICATE | RELATED_NEED
  conflictNotes: jsonb('conflict_notes').$type<Record<string, unknown>>(),
  createdByUserId: uuid('created_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const duplicateMatches = pgTable('duplicate_matches', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectAId: uuid('project_a_id')
    .notNull()
    .references(() => projects.id),
  projectBId: uuid('project_b_id')
    .notNull()
    .references(() => projects.id),
  structuredScore: doublePrecision('structured_score'),
  geoDistanceMeters: doublePrecision('geo_distance_meters'),
  semanticScore: doublePrecision('semantic_score'),
  confidenceLevel: text('confidence_level').notNull(), // HIGH | MEDIUM | LOW
  conflictingFields: jsonb('conflicting_fields').$type<Record<string, unknown>>(),
  status: text('status').notNull().default('PENDING_REVIEW'), // PENDING_REVIEW | AUTO_LINKED | CONFIRMED_DUPLICATE | SEPARATE_PROJECTS
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 7. Community Validation, Formal Verification, and Appeals
export const communityValidations = pgTable('community_validations', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  boardMemberUserId: uuid('board_member_user_id')
    .notNull()
    .references(() => users.id),
  position: text('position').notNull(), // SUPPORT | CONCERN | NOTE (individual views preserved; no invented voting rules)
  comment: text('comment'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const verificationDecisions = pgTable('verification_decisions', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  decidedByUserId: uuid('decided_by_user_id')
    .notNull()
    .references(() => users.id),
  isAlternatePresident: boolean('is_alternate_president').notNull().default(false),
  decision: text('decision').notNull(), // VERIFY | REJECT (never return-for-correction)
  reason: text('reason'), // Mandatory for REJECT
  translations: jsonb('translations')
    .$type<Partial<Record<'en' | 'ta' | 'si', Record<string, string>>>>()
    .notNull()
    .default({}),
  decidedAt: timestamp('decided_at').defaultNow().notNull(),
});

export const appeals = pgTable('appeals', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  verificationDecisionId: uuid('verification_decision_id')
    .notNull()
    .references(() => verificationDecisions.id),
  filedByUserId: uuid('filed_by_user_id')
    .notNull()
    .references(() => users.id),
  appealReason: text('appeal_reason').notNull(),
  status: text('status').notNull().default('OPEN'), // OPEN | UNDER_REVIEW | RESOLVED
  reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id),
  resolutionNotes: text('resolution_notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  resolvedAt: timestamp('resolved_at'),
});

// 8. Multi-Tier Plan Consolidation, Priority/Readiness & Indicative Costing
export const consolidatedPlans = pgTable('consolidated_plans', {
  id: uuid('id').defaultRandom().primaryKey(),
  level: text('level').notNull(), // VADDARA | DIVISION | DISTRICT | PROVINCE | COUNTRY
  geographicUnitId: uuid('geographic_unit_id')
    .notNull()
    .references(() => geographicUnits.id),
  title: text('title').notNull(),
  status: text('status').notNull().default('DRAFT'), // DRAFT | SUBMITTED | CLARIFICATION_REQUESTED | CONSOLIDATED
  clarificationNotes: jsonb('clarification_notes').$type<Array<Record<string, unknown>>>().notNull().default([]),
  createdByUserId: uuid('created_by_user_id')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const consolidatedPlanItems = pgTable('consolidated_plan_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  planId: uuid('plan_id')
    .notNull()
    .references(() => consolidatedPlans.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  notes: text('notes'),
  addedAt: timestamp('added_at').defaultNow().notNull(),
});

export const priorityAssessments = pgTable('priority_assessments', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  communityPriority: text('community_priority').notNull(), // URGENT | HIGH | MEDIUM | LOW
  proposalReadiness: text('proposal_readiness').notNull(), // COMPLETE | PARTIAL | NEEDS_TECHNICAL_DATA
  isAiRecommendation: boolean('is_ai_recommendation').notNull().default(false),
  assessedByUserId: uuid('assessed_by_user_id').references(() => users.id),
  rationale: text('rationale'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const costEstimates = pgTable('cost_estimates', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  estimateType: text('estimate_type').notNull(), // AI_INDICATIVE | OFFICIAL_GOVERNMENT
  amountLkr: doublePrecision('amount_lkr').notNull(),
  assumptions: text('assumptions').notNull(),
  calculationExplanation: text('calculation_explanation'),
  missingInformation: text('missing_information'),
  unitCostSource: text('unit_cost_source'),
  createdByUserId: uuid('created_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. Attachments, Generated Documents & Government Submission Boundary
export const attachments = pgTable('attachments', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id').references(() => projects.id),
  fieldEventId: uuid('field_event_id'),
  conversationId: uuid('conversation_id').references(() => conversations.id),
  uploadedByUserId: uuid('uploaded_by_user_id')
    .notNull()
    .references(() => users.id),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  caption: text('caption'),
  translations: jsonb('translations')
    .$type<Partial<Record<'en' | 'ta' | 'si', Record<string, string>>>>()
    .notNull()
    .default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9b. Project Change Approval Requests, Doubts/Q&A, and Post-Completion Field Visits / Maintenance / Damage
export const projectChangeRequests = pgTable(
  'project_change_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id),
    proposedChanges: jsonb('proposed_changes').$type<Record<string, unknown>>().notNull(),
    previousSnapshot: jsonb('previous_snapshot').$type<Record<string, unknown>>().notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('PENDING'), // PENDING | APPROVED | REJECTED
    reviewedByUserId: uuid('reviewed_by_user_id').references(() => users.id),
    reviewNotes: text('review_notes'),
    translations: jsonb('translations')
      .$type<Partial<Record<'en' | 'ta' | 'si', Record<string, string>>>>()
      .notNull()
      .default({}),
    reviewedAt: timestamp('reviewed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_change_req_project').on(table.projectId),
    index('idx_change_req_status').on(table.status),
  ]
);

export const projectDoubts = pgTable(
  'project_doubts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    askedByUserId: uuid('asked_by_user_id')
      .notNull()
      .references(() => users.id),
    question: text('question').notNull(),
    answer: text('answer'),
    answeredByUserId: uuid('answered_by_user_id').references(() => users.id),
    status: text('status').notNull().default('OPEN'), // OPEN | ANSWERED
    translations: jsonb('translations')
      .$type<Partial<Record<'en' | 'ta' | 'si', Record<string, string>>>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    answeredAt: timestamp('answered_at'),
  },
  (table) => [index('idx_project_doubts_project').on(table.projectId)]
);

export const projectFieldEvents = pgTable(
  'project_field_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(), // FIELD_VISIT | MAINTENANCE | DAMAGE_REPORT
    title: text('title').notNull(),
    notes: text('notes').notNull(),
    severity: text('severity'), // LOW | MEDIUM | HIGH | CRITICAL
    status: text('status').notNull().default('OPEN'), // RECORDED | OPEN | IN_PROGRESS | RESOLVED
    eventDate: timestamp('event_date').defaultNow().notNull(),
    locationNote: text('location_note'),
    translations: jsonb('translations')
      .$type<Partial<Record<'en' | 'ta' | 'si', Record<string, string>>>>()
      .notNull()
      .default({}),
    recordedByUserId: uuid('recorded_by_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_field_events_project').on(table.projectId),
    index('idx_field_events_type').on(table.eventType),
  ]
);

export const generatedDocuments = pgTable('generated_documents', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id').references(() => projects.id),
  planId: uuid('plan_id').references(() => consolidatedPlans.id),
  templateKey: text('template_key').notNull(),
  format: text('format').notNull(), // PDF | DOCX | XLSX
  language: text('language').notNull(), // ta | si | en
  version: integer('version').notNull().default(1),
  title: text('title').notNull(),
  contentSnapshot: text('content_snapshot').notNull(),
  missingFields: jsonb('missing_fields').$type<string[]>().notNull().default([]),
  generatedByUserId: uuid('generated_by_user_id')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const governmentSubmissions = pgTable('government_submissions', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id').references(() => projects.id),
  planId: uuid('plan_id').references(() => consolidatedPlans.id),
  receivingAuthority: text('receiving_authority').notNull(),
  referenceNumber: text('reference_number'),
  submittedDate: timestamp('submitted_date').notNull(),
  status: text('status').notNull().default('SUBMITTED'), // SUBMITTED | ACKNOWLEDGED | UNDER_AUTHORITY_REVIEW | RESPONDED
  governmentResponse: text('government_response'),
  recordedByUserId: uuid('recorded_by_user_id')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 10. Immutable Audit Logs & Login Rate Limiting
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    previousState: jsonb('previous_state').$type<Record<string, unknown>>(),
    newState: jsonb('new_state').$type<Record<string, unknown>>(),
    reason: text('reason'),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_actor').on(table.actorUserId),
    index('idx_audit_target').on(table.targetType, table.targetId),
    index('idx_audit_created').on(table.createdAt),
  ]
);

export const loginAttempts = pgTable(
  'login_attempts',
  {
    id: serial('id').primaryKey(),
    identifier: text('identifier').notNull(),
    ipAddress: text('ip_address'),
    succeeded: boolean('succeeded').notNull(),
    attemptedAt: timestamp('attempted_at').defaultNow().notNull(),
  },
  (table) => [index('idx_login_attempts_identifier').on(table.identifier, table.attemptedAt)]
);

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  roleAssignments: many(userRoleAssignments),
  projects: many(projects),
  auditLogs: many(auditLogs),
}));

export const userRoleAssignmentsRelations = relations(userRoleAssignments, ({ one }) => ({
  user: one(users, {
    fields: [userRoleAssignments.userId],
    references: [users.id],
  }),
  role: one(roles, {
    fields: [userRoleAssignments.roleId],
    references: [roles.id],
  }),
  geographicUnit: one(geographicUnits, {
    fields: [userRoleAssignments.geographicUnitId],
    references: [geographicUnits.id],
  }),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  vaddara: one(geographicUnits, {
    fields: [projects.vaddaraId],
    references: [geographicUnits.id],
  }),
  submitter: one(users, {
    fields: [projects.submittedByUserId],
    references: [users.id],
  }),
  submissions: many(projectSubmissions),
  verifications: many(verificationDecisions),
  priorityAssessments: many(priorityAssessments),
  costEstimates: many(costEstimates),
}));
