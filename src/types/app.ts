export type LanguageCode = 'en' | 'ta' | 'si';

export type RoleCode =
  | 'SUPER_ADMIN'
  | 'COUNTRY_COORDINATOR'
  | 'PROVINCIAL_COORDINATOR'
  | 'DISTRICT_COORDINATOR'
  | 'DIVISIONAL_COORDINATOR'
  | 'VADDARA_PRESIDENT'
  | 'BOARD_MEMBER';

export type GeoLevel = 'COUNTRY' | 'PROVINCE' | 'DISTRICT' | 'DIVISION' | 'VADDARA';

export interface RoleAssignmentDTO {
  assignmentId: string;
  roleCode: RoleCode;
  hierarchyRank: number;
  isSystemAdmin: boolean;
  canVerifyProjects: boolean;
  isAlternateAppointment: boolean;
  appointmentReason?: string | null;
  roleLabelEn?: string;
  roleLabelTa?: string;
  roleLabelSi?: string;
  geographicUnitId: string | null;
  geographicUnitCode: string | null;
  geographicUnitLevel: GeoLevel | null;
  geographicUnitNameEn: string | null;
  geographicUnitNameTa: string | null;
  geographicUnitNameSi: string | null;
  lineagePath: string | null;
}

export interface UserProfileDTO {
  id: string;
  phoneNumber: string;
  email: string | null;
  fullName: string;
  preferredLanguage: LanguageCode;
  isActive: boolean;
  isDemo: boolean;
  mustChangePassword: boolean;
  assignments: RoleAssignmentDTO[];
  authorizedNavigation: string[];
}

export interface GeographicUnitDTO {
  id: string;
  code: string;
  level: GeoLevel;
  nameEn: string;
  nameTa: string;
  nameSi: string;
  parentId: string | null;
  lineagePath: string;
  isDemo: boolean;
}

export interface RoleCatalogDTO {
  id: number;
  code: RoleCode;
  hierarchyRank: number;
  isSystemAdmin: boolean;
  canVerifyProjects: boolean;
  labelEn: string;
  labelTa: string;
  labelSi: string;
}

export interface ScopedUserDTO {
  id: string;
  phoneNumber: string;
  email: string | null;
  fullName: string;
  preferredLanguage: LanguageCode;
  isActive: boolean;
  isDemo: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  assignments: RoleAssignmentDTO[];
}

export interface ProjectDTO {
  id: string;
  title: string;
  originalTitle?: string;
  sourceLanguage?: LanguageCode;
  category: string;
  projectType: string | null;
  vaddaraId: string;
  gsDivision: string | null;
  locationDescription: string;
  landmark: string | null;
  existingProblem: string;
  proposedSolution: string;
  beneficiaries: string | null;
  affectedHouseholds: number | null;
  technicalAttributes: Record<string, unknown>;
  status: string;
  completedAt: string | null;
  submittedByUserId: string;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  vaddaraNameEn: string;
  vaddaraNameTa: string;
  vaddaraNameSi: string;
  dsDivisionNameEn: string | null;
  dsDivisionNameTa: string | null;
  dsDivisionNameSi: string | null;
  districtNameEn: string | null;
  districtNameTa: string | null;
  districtNameSi: string | null;
  provinceNameEn: string | null;
  provinceNameTa: string | null;
  provinceNameSi: string | null;
  vaddaraLineagePath: string;
  submitterName: string;
  latestPriority: {
    communityPriority: string;
    proposalReadiness: string;
    isAiRecommendation: boolean;
    rationale: string | null;
  } | null;
  latestCostEstimate: {
    estimateType: 'AI_INDICATIVE' | 'OFFICIAL_GOVERNMENT';
    amountLkr: number;
    assumptions: string;
    calculationExplanation: string | null;
    missingInformation: string | null;
    unitCostSource: string | null;
  } | null;
  verificationHistory: Array<{
    id: string;
    decision: 'VERIFY' | 'REJECT';
    reason: string | null;
    isAlternatePresident: boolean;
    decidedAt: string;
    decidedByName: string;
  }>;
  changeRequests: ProjectChangeRequestDTO[];
  doubts: ProjectDoubtDTO[];
  fieldEvents: ProjectFieldEventDTO[];
  attachments: ProjectAttachmentDTO[];
}

export interface PotentialDuplicateDTO {
  id: string;
  title: string;
  status: string;
  category: string;
  locationDescription: string;
  gsDivision: string | null;
  landmark: string | null;
  vaddaraName: string;
  similarityScore: number;
  matchType: 'NAME_AND_ADDRESS' | 'SIMILAR_ADDRESS' | 'SIMILAR_NAME' | 'SAME_ISSUE_LOCATION';
  reason: string;
  createdAt: string;
}

export interface ProjectAttachmentDTO {
  id: string;
  projectId: string | null;
  fieldEventId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  caption: string | null;
  uploadedByName: string;
  createdAt: string;
}

export interface ProjectChangeRequestDTO {
  id: string;
  projectId: string;
  requestedByUserId: string;
  requestedByName: string;
  proposedChanges: Record<string, unknown>;
  previousSnapshot: Record<string, unknown>;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewedByName: string | null;
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface ProjectDoubtDTO {
  id: string;
  projectId: string;
  askedByUserId: string;
  askedByName: string;
  question: string;
  answer: string | null;
  answeredByName: string | null;
  status: 'OPEN' | 'ANSWERED';
  createdAt: string;
  answeredAt: string | null;
}

export interface ProjectFieldEventDTO {
  id: string;
  projectId: string;
  eventType: 'FIELD_VISIT' | 'MAINTENANCE' | 'DAMAGE_REPORT';
  title: string;
  notes: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null;
  status: 'RECORDED' | 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
  eventDate: string;
  locationNote: string | null;
  recordedByName: string;
  createdAt: string;
  photos: ProjectAttachmentDTO[];
}

export interface AuditLogDTO {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  previousState: Record<string, unknown> | null;
  newState: Record<string, unknown> | null;
  reason: string | null;
  ipAddress: string | null;
  createdAt: string;
  actorUserId: string | null;
  actorName: string | null;
  actorPhone: string | null;
}

export type DocumentTemplateKey =
  | 'DEVELOPMENT_PROPOSAL'
  | 'FUNDING_REQUEST'
  | 'DIVISIONAL_SECRETARY_LETTER'
  | 'VADDARA_SUMMARY'
  | 'DIVISIONAL_PLAN'
  | 'VERIFIED_PROJECTS_REPORT'
  | 'GENERAL_OFFICIAL_LETTER';

export type DocumentFormat = 'PDF' | 'DOCX' | 'XLSX' | 'CSV';

export interface GeneratedDocumentSummaryDTO {
  id: string;
  title: string;
  templateKey: DocumentTemplateKey;
  format: DocumentFormat;
  language: LanguageCode;
  version: number;
  missingFields: string[];
}

export interface GeneratedDocumentDTO extends GeneratedDocumentSummaryDTO {
  projectId: string | null;
  planId: string | null;
  contentSnapshot: string;
  generatedByUserId: string;
  createdAt: string;
}

export type GroundingMode = 'auto' | 'maps' | 'search';

export interface GroundingSourceDTO {
  type: 'maps' | 'web';
  title: string;
  uri: string;
  snippets?: string[];
}

export interface ConversationMessageDTO {
  id: string;
  sender: 'USER' | 'ASSISTANT' | 'SYSTEM';
  modality: string;
  content: string;
  extractedDelta?: {
    intent?: string;
    recommendedTab?: string | null;
    generatedDocument?: GeneratedDocumentSummaryDTO;
    groundingMode?: GroundingMode;
    groundingSources?: GroundingSourceDTO[];
    [key: string]: unknown;
  } | null;
  createdAt: string;
}

export interface ActiveConversationDTO {
  conversation: {
    id: string;
    vaddaraId: string;
    detectedLanguage: LanguageCode;
    status: string;
    draftPayload: Record<string, unknown>;
  };
  messages: ConversationMessageDTO[];
  summary: string;
  canSubmitNewProposal?: boolean;
  scopeHierarchy?: {
    vaddaraNameEn: string | null;
    vaddaraNameTa: string | null;
    vaddaraNameSi: string | null;
    dsDivisionNameEn: string | null;
    dsDivisionNameTa: string | null;
    dsDivisionNameSi: string | null;
    districtNameEn: string | null;
    districtNameTa: string | null;
    districtNameSi: string | null;
    provinceNameEn: string | null;
    provinceNameTa: string | null;
    provinceNameSi: string | null;
  };
}

export interface DemoAccountHint {
  phoneNumber: string;
  fullName: string;
  roleCode: RoleCode;
  unitCode: string | null;
  preferredLanguage: LanguageCode;
  description: string;
}
