import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { LanguageCode, projectCategories, RoleCode } from '../validation/schemas.ts';

let _aiClient: GoogleGenAI | null = null;
let _aiBetaClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!_aiClient) {
    _aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return _aiClient;
}

function getAiBetaClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!_aiBetaClient) {
    _aiBetaClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return _aiBetaClient;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getAiClient());
}

const ASSISTANT_MODEL = 'gemini-4-hydrogen';
const LITE_MODEL = 'gemini-3.1-flash-lite';
const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';

function isQuotaError(err: unknown): boolean {
  const obj = err as { status?: number; code?: number; message?: string };
  if (obj?.status === 429 || obj?.code === 429) return true;
  const msg = String(obj?.message || err || '');
  return msg.includes('RESOURCE_EXHAUSTED') || msg.includes('"code":429') || msg.includes('quota');
}

export const documentTemplateKeys = [
  'DEVELOPMENT_PROPOSAL',
  'FUNDING_REQUEST',
  'DIVISIONAL_SECRETARY_LETTER',
  'VADDARA_SUMMARY',
  'DIVISIONAL_PLAN',
  'VERIFIED_PROJECTS_REPORT',
  'GENERAL_OFFICIAL_LETTER',
] as const;

export type DocumentTemplateKey = (typeof documentTemplateKeys)[number];
export const documentFormats = ['PDF', 'DOCX', 'XLSX', 'CSV'] as const;
export type DocumentFormat = (typeof documentFormats)[number];

export const universalAssistantOutputSchema = z.object({
  detectedLanguage: z.enum(['en', 'ta', 'si']),
  intent: z.enum(['PROPOSAL_INTAKE', 'PROJECT_QA', 'DOCUMENT_REQUEST', 'WORKFLOW_GUIDANCE']),
  replyText: z.string().min(1),
  suggestedReplies: z.array(z.string()).max(4).default([]),
  recommendedTab: z
    .enum(['dashboard', 'projects', 'verification', 'users', 'hierarchy', 'audit', 'plans', 'consolidation', 'reports'])
    .nullable()
    .optional(),
  extractedFields: z
    .object({
      title: z.string().nullable().optional(),
      category: z.enum(projectCategories).nullable().optional(),
      projectType: z.string().nullable().optional(),
      vaddaram: z.string().nullable().optional(),
      gsDivision: z.string().nullable().optional(),
      dsDivision: z.string().nullable().optional(),
      district: z.string().nullable().optional(),
      province: z.string().nullable().optional(),
      locationDescription: z.string().nullable().optional(),
      landmark: z.string().nullable().optional(),
      existingProblem: z.string().nullable().optional(),
      proposedSolution: z.string().nullable().optional(),
      beneficiaries: z.string().nullable().optional(),
      affectedHouseholds: z.number().int().nonnegative().nullable().optional(),
      communityPriority: z.enum(['URGENT', 'HIGH', 'MEDIUM', 'LOW']).nullable().optional(),
    })
    .default({}),
  documentRequest: z
    .object({
      templateKey: z.enum(documentTemplateKeys),
      format: z.enum(['PDF', 'DOCX', 'XLSX', 'CSV']).default('PDF'),
      language: z.enum(['en', 'ta', 'si']).optional(),
      targetProjectId: z.string().nullable().optional(),
      recipientAuthority: z.string().nullable().optional(),
      customInstructions: z.string().nullable().optional(),
      filters: z
        .object({
          status: z.string().nullable().optional(),
          category: z.string().nullable().optional(),
          priority: z.string().nullable().optional(),
          province: z.string().nullable().optional(),
          district: z.string().nullable().optional(),
          dsDivision: z.string().nullable().optional(),
          gsDivision: z.string().nullable().optional(),
          vaddaram: z.string().nullable().optional(),
          hasOpenDamage: z.boolean().nullable().optional(),
          hasPendingChange: z.boolean().nullable().optional(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  readyForConfirmation: z.boolean().default(false),
  compactSummary: z.string().default(''),
});

export type UniversalAssistantTurnResult = z.infer<typeof universalAssistantOutputSchema>;

export interface CompactProjectContext {
  id: string;
  title: string;
  category: string;
  vaddara: string;
  gsDivision: string | null;
  dsDivision: string | null;
  district: string | null;
  province: string | null;
  location: string;
  status: string;
  submitter: string;
  communityPriority: string | null;
  proposalReadiness: string | null;
  affectedHouseholds: number | null;
  indicativeCostLkr: number | null;
  costType: string | null;
  problemSummary: string;
  solutionSummary: string;
  latestVerification: string | null;
  pendingChangeRequests: number;
  openDoubts: number;
  fieldVisitsCount: number;
  maintenanceCount: number;
  openDamageReports: number;
  photosCount: number;
}

export interface UniversalAssistantInput {
  userMessage: string;
  preferredLanguage: LanguageCode;
  userRoles: RoleCode[];
  canSubmitNewProposal: boolean;
  scopeLabel: string;
  scopeHierarchy?: {
    vaddaram: string | null;
    dsDivision: string | null;
    district: string | null;
    province: string | null;
  };
  compactSummary: string;
  currentDraft: Record<string, unknown>;
  recentMessages: Array<{ sender: string; content: string }>;
  scopedProjects: CompactProjectContext[];
  workspaceStats: {
    totalProjects: number;
    pendingVerification: number;
    verifiedProjects: number;
    scopedUsersCount: number;
  };
}

/**
 * Deterministic greeting handler to avoid unnecessary Gemini calls on simple greetings.
 */
export function tryDeterministicGreeting(
  message: string,
  language: LanguageCode,
  scopeLabel: string,
  canSubmitNewProposal: boolean
): UniversalAssistantTurnResult | null {
  const trimmed = message.trim().toLowerCase();
  const greetings = ['hi', 'hello', 'vanakkam', 'வணக்கம்', 'ayubowan', 'ආයුබෝවන්', 'start'];
  if (!greetings.includes(trimmed)) {
    return null;
  }

  const replies: Record<LanguageCode, { reply: string; chips: string[] }> = {
    en: {
      reply: `Hello. I can help with your work for ${scopeLabel}. You can ask questions about projects in your scope, request an official document in PDF, DOCX, or XLSX format${
        canSubmitNewProposal ? ', or start drafting a new community development proposal' : ''
      }.`,
      chips: canSubmitNewProposal
        ? [
            'Start a new community proposal',
            'Show status of projects in my Vaddara',
            'Generate Vaddara summary as PDF',
            'Draft letter to Divisional Secretary (DOCX)',
          ]
        : [
            'Which projects are pending or urgent?',
            'Generate Verified Projects Report (XLSX)',
            'Prepare Divisional Plan summary (PDF)',
            'Draft Divisional Secretary letter (DOCX)',
          ],
    },
    ta: {
      reply: `வணக்கம். ${scopeLabel} பணிகளுக்கு நான் உதவத் தயாராக உள்ளேன். உங்கள் அதிகார வரம்பிலுள்ள திட்டங்களைப் பற்றி கேள்விகள் கேட்கலாம், PDF / DOCX / XLSX வடிவத்தில் ஆவணங்களைக் கோரலாம்${
        canSubmitNewProposal ? ', அல்லது புதிய சமூக அபிவிருத்தி முன்மொழிவைத் தொடங்கலாம்' : ''
      }.`,
      chips: canSubmitNewProposal
        ? [
            'புதிய சமூக திட்டத்தை பதிவு செய்',
            'எனது வட்டார திட்டங்களின் நிலை என்ன?',
            'வட்டார சுருக்கத்தை PDF ஆக உருவாக்கு',
            'பிரதேச செயலாளருக்கு கடிதம் (DOCX)',
          ]
        : [
            'அவசர மற்றும் நிலுவை திட்டங்கள் எவை?',
            'உறுதிப்படுத்தப்பட்ட திட்ட அறிக்கை (XLSX)',
            'அபிவிருத்தி திட்ட சுருக்கம் (PDF)',
            'அதிகாரபூர்வ கடிதம் உருவாக்கு (DOCX)',
          ],
    },
    si: {
      reply: `ආයුබෝවන්. ${scopeLabel} සඳහා ඔබේ කටයුතුවලට මට උදව් කළ හැක. ඔබේ බලප්‍රදේශයේ ව්‍යාපෘති පිළිබඳ ප්‍රශ්න ඇසීමට, PDF / DOCX / XLSX ලේඛන ඉල්ලා සිටීමට${
        canSubmitNewProposal ? ', හෝ නව ප්‍රජා සංවර්ධන යෝජනාවක් ආරම්භ කිරීමට' : ''
      } පුළුවන්.`,
      chips: canSubmitNewProposal
        ? [
            'නව ප්‍රජා යෝජනාවක් ආරම්භ කරන්න',
            'මගේ වට්ටාරමේ ව්‍යාපෘති තත්ත්වය කුමක්ද?',
            'වට්ටාරම් සාරාංශය PDF ලෙස සකසන්න',
            'ප්‍රාදේශීය ලේකම්ට ලිපියක් (DOCX)',
          ]
        : [
            'හදිසි හෝ පොරොත්තු ව්‍යාපෘති මොනවාද?',
            'තහවුරු කළ ව්‍යාපෘති වාර්තාව (XLSX)',
            'සංවර්ධන සැලසුම් සාරාංශය (PDF)',
            'නිල ලිපියක් සකසන්න (DOCX)',
          ],
    },
  };

  return {
    detectedLanguage: language,
    intent: 'WORKFLOW_GUIDANCE',
    replyText: replies[language].reply,
    suggestedReplies: replies[language].chips,
    recommendedTab: null,
    extractedFields: {},
    documentRequest: null,
    readyForConfirmation: false,
    compactSummary: `Greeted user in ${scopeLabel}.`,
  };
}

/**
 * Token-optimized, role-aware Gemini assistant supporting:
 * 1. PROPOSAL_INTAKE (Board Member / Vaddara President only)
 * 2. PROJECT_QA (Strictly grounded in authorized scopedProjects)
 * 3. DOCUMENT_REQUEST (PDF / DOCX / XLSX in Tamil, Sinhala, or English)
 * 4. WORKFLOW_GUIDANCE (Role-specific guidance; AI NEVER executes formal governance decisions)
 */
function runGroundedAssistantFallback(
  input: UniversalAssistantInput
): UniversalAssistantTurnResult {
  const lower = input.userMessage.toLowerCase();
  const lang = input.preferredLanguage;

  // Detect explicit document requests (PDF / DOCX / XLSX / CSV)
  const wantsDoc =
    /(document|report|letter|pdf|docx|word|xlsx|excel|csv|spreadsheet|export|proposal doc|funding request|plan summary|ஆவணம்|அறிக்கை|கடிதம்|ලේඛන|වාර්තාව|ලිපිය)/.test(
      lower
    );

  if (wantsDoc) {
    const format: DocumentFormat = /\bcsv\b/.test(lower)
      ? 'CSV'
      : /(xlsx|excel|spreadsheet|sheet|table)/.test(lower)
      ? 'XLSX'
      : /(docx|word|editable)/.test(lower)
      ? 'DOCX'
      : 'PDF';

    const templateKey: DocumentTemplateKey = /funding|grant|நிதி|අරමුදල්/.test(lower)
      ? 'FUNDING_REQUEST'
      : /divisional secretary|secretary|பிரதேச செயலாளர்|ප්‍රාදේශීය ලේකම්/.test(lower)
      ? 'DIVISIONAL_SECRETARY_LETTER'
      : /verified|உறுதிப்படுத்தப்பட்ட|තහවුරු/.test(lower)
      ? 'VERIFIED_PROJECTS_REPORT'
      : /divisional plan|consolidated|plan|ஒருங்கிணைந்த|සැලැස්ම/.test(lower)
      ? 'DIVISIONAL_PLAN'
      : /vaddara summary|வட்டார|වට්ටාරම්/.test(lower)
      ? 'VADDARA_SUMMARY'
      : /letter|brief|கடிதம்|ලිපිය/.test(lower)
      ? 'GENERAL_OFFICIAL_LETTER'
      : 'DEVELOPMENT_PROPOSAL';

    const matchedProject = input.scopedProjects.find(
      (p) =>
        lower.includes(p.title.toLowerCase().slice(0, 14)) ||
        lower.includes(p.vaddara.toLowerCase())
    );

    return {
      detectedLanguage: lang,
      intent: 'DOCUMENT_REQUEST',
      replyText: `I have prepared your ${templateKey.replace(/_/g, ' ').toLowerCase()} in ${format} format using authorized records from ${input.scopeLabel}. You can preview, edit, save a new version, or download it in PDF, DOCX, or XLSX below.`,
      suggestedReplies: [
        'Summarize all projects in my scope',
        'Generate Verified Projects Report in XLSX',
        'Draft a Divisional Secretary letter in DOCX',
      ],
      recommendedTab: null,
      extractedFields: {},
      documentRequest: {
        templateKey,
        format,
        language: lang,
        targetProjectId: matchedProject?.id ?? null,
        recipientAuthority: null,
        customInstructions: input.userMessage.slice(0, 400),
      },
      readyForConfirmation: false,
      compactSummary: `Generated ${templateKey} (${format}) for ${input.scopeLabel}.`,
    };
  }

  // Grounded Project Q&A directly from authorized scopedProjects
  const matched = input.scopedProjects.filter(
    (p) =>
      lower.includes(p.title.toLowerCase().slice(0, 12)) ||
      lower.includes(p.vaddara.toLowerCase()) ||
      lower.includes(p.category.toLowerCase().replace(/_/g, ' '))
  );
  const focusList = matched.length > 0 ? matched : input.scopedProjects.slice(0, 6);

  if (focusList.length === 0) {
    return {
      detectedLanguage: lang,
      intent: 'PROJECT_QA',
      replyText: `There are currently no projects recorded within your authorized scope (${input.scopeLabel}).`,
      suggestedReplies: input.canSubmitNewProposal
        ? ['Start a new community proposal', 'Generate Vaddara summary in PDF']
        : ['Generate Verified Projects Report in XLSX'],
      recommendedTab: 'projects',
      extractedFields: {},
      documentRequest: null,
      readyForConfirmation: false,
      compactSummary: `Reported zero projects in ${input.scopeLabel}.`,
    };
  }

  const lines = focusList.map((p, idx) => {
    const costNote = p.indicativeCostLkr
      ? `LKR ${p.indicativeCostLkr.toLocaleString()} (${
          p.costType === 'OFFICIAL_GOVERNMENT'
            ? 'Official Government Estimate'
            : 'Indicative AI estimate only — not an official engineering estimate'
        })`
      : 'No cost estimate recorded';
    const addrParts = [
      p.location,
      p.vaddara ? `Vaddaram: ${p.vaddara}` : null,
      p.gsDivision ? `GS Division: ${p.gsDivision}` : null,
      p.dsDivision ? `DS Division: ${p.dsDivision}` : null,
      p.district ? `District: ${p.district}` : null,
      p.province ? `Province: ${p.province}` : null,
    ].filter(Boolean);
    return `${idx + 1}. ${p.title}\n   Address: ${addrParts.join(' | ')}\n   Status: ${p.status} · Priority: ${
      p.communityPriority ?? 'Unassessed'
    } · Readiness: ${p.proposalReadiness ?? 'Pending'}\n   Cost: ${costNote}`;
  });

  return {
    detectedLanguage: lang,
    intent: 'PROJECT_QA',
    replyText: `Authorized projects in ${input.scopeLabel} (${input.workspaceStats.totalProjects} total, ${input.workspaceStats.verifiedProjects} verified, ${input.workspaceStats.pendingVerification} pending verification):\n\n${lines.join(
      '\n\n'
    )}`,
    suggestedReplies: [
      'Generate Verified Projects Report in XLSX',
      'Draft Funding Request Letter in DOCX',
      'Prepare Divisional Secretary letter in PDF',
    ],
    recommendedTab: 'projects',
    extractedFields: {},
    documentRequest: null,
    readyForConfirmation: false,
    compactSummary: `Answered project status Q&A for ${focusList.length} scoped projects.`,
  };
}

export async function processUniversalAssistantTurn(
  input: UniversalAssistantInput
): Promise<UniversalAssistantTurnResult> {
  const greeting = tryDeterministicGreeting(
    input.userMessage,
    input.preferredLanguage,
    input.scopeLabel,
    input.canSubmitNewProposal
  );
  if (greeting) {
    return greeting;
  }

  const aiClient = getAiClient();
  if (!aiClient) {
    return runGroundedAssistantFallback(input);
  }

  const systemInstruction = [
    'You are the NPP Development AI assistant for Sri Lanka grassroots development planning.',
    'Core Rules:',
    '1. Always reply in the user language (Tamil, Sinhala, or English). Default to preferredLanguage if unclear.',
    '2. Classify user intent accurately: PROPOSAL_INTAKE, PROJECT_QA, DOCUMENT_REQUEST, or WORKFLOW_GUIDANCE.',
    '3. PROJECT_QA: Answer strictly using ONLY the projects provided in scopedProjects. Users may ask doubts about a project, filter projects by status/category/priority/address (Vaddaram, GS Division, DS Division, District, Province), or ask about pending change approvals, open doubts, field visits, maintenance, damage reports, or uploaded photos. Cite exact project titles, full addresses, statuses, communityPriority (separate from proposalReadiness), and clearly state that any AI_INDICATIVE cost is an indicative estimate only and NOT an official engineering estimate. If no matching project is in scopedProjects, say so honestly.',
    '4. DOCUMENT_REQUEST: Whenever the user asks to prepare, filter-and-export, generate, or draft a proposal, funding request, letter to Divisional Secretary, Vaddara summary, divisional/consolidated plan, verified-projects report, or official letter, set intent="DOCUMENT_REQUEST" and populate documentRequest with templateKey, requested format (PDF, DOCX, XLSX, or CSV; default PDF if unstated, CSV when asked for CSV, XLSX for Excel/tables, DOCX for letters/editable proposals), language (en/ta/si), matching targetProjectId if referring to one project, and optional filters (status, category, priority, province, district, dsDivision, gsDivision, vaddaram, hasOpenDamage, hasPendingChange) whenever the user specifies filter conditions.',
    '5. PROPOSAL_INTAKE: Only collect proposal details if canSubmitNewProposal is true. Ask ONE simple question at a time. Never invent facts. Collect the complete project address including street/location (locationDescription), GS Division (gsDivision — Grama Niladhari / Grama Sevaka division), and confirm Vaddaram, DS Division, District, and Province (using scopeHierarchy defaults when assigned). Set readyForConfirmation=true only when title, locationDescription, gsDivision, existingProblem, and proposedSolution are stated (or if the user explicitly confirms they do not know GS Division yet). If canSubmitNewProposal is false and the user asks to submit a new community proposal, politely explain that only Vaddara Sabai Board Members submit community proposals.',
    '6. STRICT GOVERNANCE GUARDRAIL: Never verify a project, reject a project, approve a change request, appoint an official, change organizational roles, or submit a proposal without explicit human confirmation. Remind users that updating details on an existing project goes through Change Approval (in Projects / Verification), and completed projects support Field Visits, Maintenance, Damage Reports, Doubts Q&A, and Photo Uploads in the Projects tab.',
    '7. Keep replyText clear, concise, and accessible. Provide 2-4 short suggestedReplies in the same language. Keep compactSummary under 45 words.',
  ].join('\n');

  const compactContext = JSON.stringify({
    roles: input.userRoles,
    canSubmitNewProposal: input.canSubmitNewProposal,
    scope: input.scopeLabel,
    scopeHierarchy: input.scopeHierarchy ?? null,
    preferredLanguage: input.preferredLanguage,
    workspaceStats: input.workspaceStats,
    compactSummary: input.compactSummary || 'None yet',
    currentProposalDraft: input.canSubmitNewProposal ? input.currentDraft : {},
    scopedProjects: input.scopedProjects.slice(0, 20),
    recentMessages: input.recentMessages.slice(-4),
    latestUserMessage: input.userMessage,
  });

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      detectedLanguage: { type: Type.STRING, enum: ['en', 'ta', 'si'] },
      intent: {
        type: Type.STRING,
        enum: ['PROPOSAL_INTAKE', 'PROJECT_QA', 'DOCUMENT_REQUEST', 'WORKFLOW_GUIDANCE'],
      },
      replyText: { type: Type.STRING },
      suggestedReplies: { type: Type.ARRAY, items: { type: Type.STRING } },
      recommendedTab: { type: Type.STRING, nullable: true },
      extractedFields: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, nullable: true },
          category: { type: Type.STRING, nullable: true },
          projectType: { type: Type.STRING, nullable: true },
          vaddaram: { type: Type.STRING, nullable: true },
          gsDivision: { type: Type.STRING, nullable: true },
          dsDivision: { type: Type.STRING, nullable: true },
          district: { type: Type.STRING, nullable: true },
          province: { type: Type.STRING, nullable: true },
          locationDescription: { type: Type.STRING, nullable: true },
          landmark: { type: Type.STRING, nullable: true },
          existingProblem: { type: Type.STRING, nullable: true },
          proposedSolution: { type: Type.STRING, nullable: true },
          beneficiaries: { type: Type.STRING, nullable: true },
          affectedHouseholds: { type: Type.INTEGER, nullable: true },
          communityPriority: { type: Type.STRING, nullable: true },
        },
      },
      documentRequest: {
        type: Type.OBJECT,
        nullable: true,
        properties: {
          templateKey: { type: Type.STRING, enum: [...documentTemplateKeys] },
          format: { type: Type.STRING, enum: ['PDF', 'DOCX', 'XLSX', 'CSV'] },
          language: { type: Type.STRING, enum: ['en', 'ta', 'si'] },
          targetProjectId: { type: Type.STRING, nullable: true },
          recipientAuthority: { type: Type.STRING, nullable: true },
          customInstructions: { type: Type.STRING, nullable: true },
          filters: {
            type: Type.OBJECT,
            nullable: true,
            properties: {
              status: { type: Type.STRING, nullable: true },
              category: { type: Type.STRING, nullable: true },
              priority: { type: Type.STRING, nullable: true },
              province: { type: Type.STRING, nullable: true },
              district: { type: Type.STRING, nullable: true },
              dsDivision: { type: Type.STRING, nullable: true },
              gsDivision: { type: Type.STRING, nullable: true },
              vaddaram: { type: Type.STRING, nullable: true },
              hasOpenDamage: { type: Type.BOOLEAN, nullable: true },
              hasPendingChange: { type: Type.BOOLEAN, nullable: true },
            },
          },
        },
      },
      readyForConfirmation: { type: Type.BOOLEAN },
      compactSummary: { type: Type.STRING },
    },
    required: [
      'detectedLanguage',
      'intent',
      'replyText',
      'suggestedReplies',
      'readyForConfirmation',
      'compactSummary',
    ],
  };

  const callAssistantModel = async (model: string) => {
    const config: Record<string, unknown> = {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema,
    };
    if (model === ASSISTANT_MODEL) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
    const response = await aiClient.models.generateContent({
      model,
      contents: compactContext,
      config,
    });
    const rawText = (response.text ?? '').trim();
    const parsed = JSON.parse(rawText);
    return universalAssistantOutputSchema.parse(parsed);
  };

  try {
    return await callAssistantModel(ASSISTANT_MODEL);
  } catch (err) {
    if (isQuotaError(err)) {
      try {
        return await callAssistantModel(LITE_MODEL);
      } catch (liteErr) {
        if (isQuotaError(liteErr)) {
          throw Object.assign(
            new Error(
              'Daily Gemini free-tier quota has been reached. To increase your quota, select a billing-enabled API key in Settings > Secrets or retry later.'
            ),
            { statusCode: 429 }
          );
        }
        throw liteErr;
      }
    }
    console.warn('Gemini assistant fallback activated:', err);
    return runGroundedAssistantFallback(input);
  }
}

/**
 * Uses Gemini strictly for concise formal narrative drafting / translation to fill into
 * deterministic server-side templates — never asking Gemini to invent missing facts.
 */
export async function draftDocumentNarrative(params: {
  templateKey: DocumentTemplateKey;
  language: LanguageCode;
  scopeLabel: string;
  recipientAuthority: string | null;
  customInstructions: string | null;
  structuredFacts: Record<string, unknown>;
  missingFields: string[];
}): Promise<{ executiveNarrative: string; formalClosing: string }> {
  const aiClient = getAiClient();
  if (!aiClient) {
    return {
      executiveNarrative:
        'Prepared from verified structured records in NPP Development AI. Please review source facts and missing technical items prior to official submission.',
      formalClosing: 'Respectfully submitted for your kind review and consideration.',
    };
  }

  const narrativeSchema = {
    type: Type.OBJECT,
    properties: {
      executiveNarrative: { type: Type.STRING },
      formalClosing: { type: Type.STRING },
    },
    required: ['executiveNarrative', 'formalClosing'],
  };

  const narrativeInstruction = [
    'Draft ONLY two concise sections for an official Sri Lankan public development document in the requested language (en, ta, or si):',
    '1. executiveNarrative (2 short formal paragraphs summarizing ONLY the provided structuredFacts).',
    '2. formalClosing (1 polite official closing sentence).',
    'STRICT RULES: Never invent missing figures, engineering measurements, or approval statuses. If a cost estimate is AI_INDICATIVE, explicitly describe it as an indicative planning estimate and NOT an official government engineering estimate.',
  ].join('\n');

  const callNarrativeModel = async (model: string) => {
    const config: Record<string, unknown> = {
      systemInstruction: narrativeInstruction,
      responseMimeType: 'application/json',
      responseSchema: narrativeSchema,
    };
    if (model === ASSISTANT_MODEL) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
    const response = await aiClient.models.generateContent({
      model,
      contents: JSON.stringify(params),
      config,
    });
    const parsed = JSON.parse((response.text ?? '{}').trim());
    return z
      .object({
        executiveNarrative: z.string().min(1),
        formalClosing: z.string().min(1),
      })
      .parse(parsed);
  };

  try {
    return await callNarrativeModel(ASSISTANT_MODEL);
  } catch (err) {
    if (isQuotaError(err)) {
      return await callNarrativeModel(LITE_MODEL);
    }
    throw err;
  }
}

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'audio/x-m4a',
  'audio/aac',
]);

/**
 * Server-side multilingual audio transcription using gemini-3.5-transcribe
 * (supports English, Tamil, and Sinhala; works reliably inside preview iframes).
 */
export async function transcribeVoiceAudio(params: {
  audioBase64: string;
  mimeType: string;
  language: LanguageCode;
}): Promise<{ transcript: string }> {
  const aiClient = getAiBetaClient();
  if (!aiClient) {
    throw Object.assign(new Error('Server voice transcription is not configured.'), {
      statusCode: 503,
    });
  }

  const baseMime = params.mimeType.split(';')[0].trim().toLowerCase();
  const safeMimeType = ALLOWED_AUDIO_MIME_TYPES.has(baseMime) ? baseMime : 'audio/webm';
  const langName =
    params.language === 'ta' ? 'Tamil' : params.language === 'si' ? 'Sinhala' : 'English';

  const response = await aiClient.models.generateContent({
    model: TRANSCRIBE_MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: safeMimeType,
            data: params.audioBase64,
          },
        },
        {
          text: `Transcribe this spoken audio accurately in its original language (expected: ${langName}; may also be Tamil, Sinhala, or English). Output ONLY the spoken words with no extra commentary or quotation marks. If no intelligible speech is present, return an empty string.`,
        },
      ],
    },
  });

  const transcript = (response.text ?? '').trim();
  return { transcript };
}

/**
 * Server-side multilingual Text-to-Speech using gemini-3.8-flash-lite-tts on v1beta.
 * Returns a complete WAV file encoded in base64 (24kHz mono 16-bit).
 */
export async function synthesizeSpeechAudio(params: {
  text: string;
  language: LanguageCode;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const aiClient = getAiBetaClient();
  if (!aiClient) {
    throw Object.assign(new Error('Server speech synthesis is not configured.'), {
      statusCode: 503,
    });
  }

  const cleanText = params.text
    .replace(/[*_`#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);

  if (!cleanText) {
    throw Object.assign(new Error('No text provided to read aloud.'), { statusCode: 400 });
  }

  const response = await aiClient.models.generateContent({
    model: TTS_MODEL,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: {
              style: 'Clear, helpful, calm community planning assistant',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Kore' },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw Object.assign(new Error('Speech audio could not be generated.'), { statusCode: 502 });
  }

  return {
    audioBase64: base64Audio,
    mimeType: 'audio/wav',
  };
}
