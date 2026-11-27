import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { type LanguageCode, projectCategories, type RoleCode } from '../validation/schemas.ts';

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

export const recommendedTabs = [
  'dashboard',
  'projects',
  'verification',
  'users',
  'hierarchy',
  'audit',
  'plans',
  'consolidation',
  'reports',
] as const;

export const universalAssistantOutputSchema = z.object({
  detectedLanguage: z.enum(['en', 'ta', 'si']),
  intent: z.enum(['PROPOSAL_INTAKE', 'PROJECT_QA', 'DOCUMENT_REQUEST', 'WORKFLOW_GUIDANCE']),
  replyText: z.string().min(1),
  suggestedReplies: z.array(z.string()).max(4).default([]),
  recommendedTab: z.enum(recommendedTabs).nullable().optional(),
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
  enrichmentPlan: z
    .object({
      mapsQuery: z.string().nullable().optional(),
      searchQuery: z.string().nullable().optional(),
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
  conversationLanguage?: LanguageCode;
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

const validProjectCategorySet = new Set<string>(projectCategories);
const validRecommendedTabSet = new Set<string>(recommendedTabs);
const validPrioritySet = new Set<string>(['URGENT', 'HIGH', 'MEDIUM', 'LOW']);
const validTemplateKeySet = new Set<string>(documentTemplateKeys);
const validFormatSet = new Set<string>(documentFormats);
const validLanguageSet = new Set<string>(['en', 'ta', 'si']);

function detectExplicitLanguageSwitch(
  text: string,
  currentConversationLang: LanguageCode
): LanguageCode | null {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0D80-\u0DFF]/.test(text)) return 'si';

  const trimmed = text.trim();
  if (!trimmed) return null;

  // Explicit request to switch to English
  if (/\benglish\b/i.test(trimmed)) return 'en';

  // Strip alphanumeric administrative codes (e.g. j42, J/42, 472C, GS 108),
  // numbers/measurements, and language-neutral short tokens.
  const withoutCodes = trimmed
    .replace(/\b(?:gs|gn|ds)\b/gi, ' ')
    .replace(/\b[A-Za-z]{1,3}\s*[-/]?\s*\d{1,4}[A-Za-z]?\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:km|m|ft|lkr|rs|%)?\b/gi, ' ')
    .replace(/\b(?:ok|okay|yes|no|na|pdf|docx|xlsx|csv)\b/gi, ' ');

  const latinWords = withoutCodes.match(/[A-Za-z]{2,}/g) ?? [];

  // In an ongoing Tamil or Sinhala conversation, short Latin codes or 1-2 word
  // proper nouns (e.g. "j42", "J/42 Karainagar") must NEVER switch the chat to English.
  if (currentConversationLang === 'ta' || currentConversationLang === 'si') {
    return latinWords.length >= 3 ? 'en' : null;
  }

  return latinWords.length >= 1 ? 'en' : null;
}

/**
 * AI-powered project category normalizer.
 * Fast-paths exact canonical category codes and uses Gemini semantic classification
 * for any unforeseen, future, free-text, or multilingual (Tamil/Sinhala/English) category values.
 */
export async function normalizeProjectCategoryWithAI(
  raw: unknown,
  context?: {
    title?: string | null;
    projectType?: string | null;
    existingProblem?: string | null;
    proposedSolution?: string | null;
  }
): Promise<(typeof projectCategories)[number] | null> {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const canonicalAttempt = trimmed.toUpperCase().replace(/[\s\-/]+/g, '_');
  if (validProjectCategorySet.has(canonicalAttempt)) {
    return canonicalAttempt as (typeof projectCategories)[number];
  }

  const aiClient = getAiClient();
  if (!aiClient) {
    return 'OTHER';
  }

  const schema = {
    type: Type.OBJECT,
    properties: {
      category: {
        type: Type.STRING,
        enum: [...projectCategories],
      },
    },
    required: ['category'],
  };

  const instruction = [
    'You classify Sri Lankan grassroots community development proposals into the closest canonical project category.',
    `Allowed categories: ${projectCategories.join(', ')}.`,
    'Choose the single semantically best-fitting category based on the rawCategory and any proposal context (English, Tamil, or Sinhala). Use OTHER only if none of the specific categories reasonably fit.',
  ].join('\n');

  const payload = JSON.stringify({
    rawCategory: trimmed,
    context: context ?? null,
  });

  const runClassify = async (model: string): Promise<(typeof projectCategories)[number]> => {
    const response = await aiClient.models.generateContent({
      model,
      contents: payload,
      config: {
        systemInstruction: instruction,
        responseMimeType: 'application/json',
        responseSchema: schema,
      },
    });
    const parsed = JSON.parse((response.text ?? '{}').trim()) as { category?: string };
    const candidate = typeof parsed.category === 'string' ? parsed.category.trim().toUpperCase() : '';
    return validProjectCategorySet.has(candidate)
      ? (candidate as (typeof projectCategories)[number])
      : 'OTHER';
  };

  try {
    return await runClassify(LITE_MODEL);
  } catch (err) {
    if (isQuotaError(err)) {
      try {
        return await runClassify(ASSISTANT_MODEL);
      } catch {
        return 'OTHER';
      }
    }
    return 'OTHER';
  }
}

async function normalizeRawAssistantPayload(
  raw: unknown,
  fallbackLanguage: LanguageCode
): Promise<Record<string, unknown>> {
  const obj = raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {};

  const rawLang = typeof obj.detectedLanguage === 'string' ? obj.detectedLanguage.trim().toLowerCase() : '';
  obj.detectedLanguage = validLanguageSet.has(rawLang) ? rawLang : fallbackLanguage;

  const rawIntent = typeof obj.intent === 'string' ? obj.intent.trim().toUpperCase() : '';
  if (!['PROPOSAL_INTAKE', 'PROJECT_QA', 'DOCUMENT_REQUEST', 'WORKFLOW_GUIDANCE'].includes(rawIntent)) {
    obj.intent = 'WORKFLOW_GUIDANCE';
  } else {
    obj.intent = rawIntent;
  }

  if (Array.isArray(obj.suggestedReplies)) {
    obj.suggestedReplies = obj.suggestedReplies
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .map((s) => s.trim())
      .slice(0, 4);
  } else {
    obj.suggestedReplies = [];
  }

  const rawTab = typeof obj.recommendedTab === 'string' ? obj.recommendedTab.trim().toLowerCase() : '';
  obj.recommendedTab = validRecommendedTabSet.has(rawTab) ? rawTab : null;

  if (obj.extractedFields && typeof obj.extractedFields === 'object') {
    const ef = { ...(obj.extractedFields as Record<string, unknown>) };
    ef.category = await normalizeProjectCategoryWithAI(ef.category, {
      title: typeof ef.title === 'string' ? ef.title : null,
      projectType: typeof ef.projectType === 'string' ? ef.projectType : null,
      existingProblem: typeof ef.existingProblem === 'string' ? ef.existingProblem : null,
      proposedSolution: typeof ef.proposedSolution === 'string' ? ef.proposedSolution : null,
    });
    const rawPriority = typeof ef.communityPriority === 'string' ? ef.communityPriority.trim().toUpperCase() : '';
    ef.communityPriority = validPrioritySet.has(rawPriority) ? rawPriority : null;

    if (typeof ef.affectedHouseholds === 'string') {
      const parsedInt = Number.parseInt(ef.affectedHouseholds.replace(/[^\d]/g, ''), 10);
      ef.affectedHouseholds = Number.isFinite(parsedInt) && parsedInt >= 0 ? parsedInt : null;
    } else if (typeof ef.affectedHouseholds === 'number') {
      ef.affectedHouseholds = Number.isFinite(ef.affectedHouseholds) && ef.affectedHouseholds >= 0
        ? Math.round(ef.affectedHouseholds)
        : null;
    } else {
      ef.affectedHouseholds = null;
    }

    for (const key of [
      'title',
      'projectType',
      'vaddaram',
      'gsDivision',
      'dsDivision',
      'district',
      'province',
      'locationDescription',
      'landmark',
      'existingProblem',
      'proposedSolution',
      'beneficiaries',
    ]) {
      const val = ef[key];
      ef[key] = typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
    }
    obj.extractedFields = ef;
  } else {
    obj.extractedFields = {};
  }

  if (obj.intent !== 'DOCUMENT_REQUEST' || !obj.documentRequest || typeof obj.documentRequest !== 'object') {
    obj.documentRequest = null;
  } else {
    const dr = { ...(obj.documentRequest as Record<string, unknown>) };
    const rawTpl = typeof dr.templateKey === 'string' ? dr.templateKey.trim().toUpperCase() : '';
    dr.templateKey = validTemplateKeySet.has(rawTpl) ? rawTpl : 'DEVELOPMENT_PROPOSAL';
    const rawFmt = typeof dr.format === 'string' ? dr.format.trim().toUpperCase() : '';
    dr.format = validFormatSet.has(rawFmt) ? rawFmt : 'PDF';
    const rawDocLang = typeof dr.language === 'string' ? dr.language.trim().toLowerCase() : '';
    dr.language = validLanguageSet.has(rawDocLang) ? rawDocLang : obj.detectedLanguage;
    obj.documentRequest = dr;
  }

  if (obj.enrichmentPlan && typeof obj.enrichmentPlan === 'object') {
    const ep = obj.enrichmentPlan as Record<string, unknown>;
    const mapsQuery = typeof ep.mapsQuery === 'string' && ep.mapsQuery.trim() ? ep.mapsQuery.trim() : null;
    const searchQuery =
      typeof ep.searchQuery === 'string' && ep.searchQuery.trim() ? ep.searchQuery.trim() : null;
    obj.enrichmentPlan = mapsQuery || searchQuery ? { mapsQuery, searchQuery } : null;
  } else {
    obj.enrichmentPlan = null;
  }

  obj.readyForConfirmation = Boolean(obj.readyForConfirmation);
  obj.compactSummary = typeof obj.compactSummary === 'string' ? obj.compactSummary : '';
  return obj;
}

const UNSUPPORTED_SCRIPT_REGEX =
  /[\u0900-\u097F\u0980-\u0AFF\u0C00-\u0D7F\u0E00-\u0EFF\u0600-\u06FF\u0400-\u04FF\u3040-\u9FFF\uAC00-\uD7AF]/;

function containsUnsupportedScript(text: string | null | undefined): boolean {
  if (!text) return false;
  return UNSUPPORTED_SCRIPT_REGEX.test(text);
}

/**
 * Generic structural normalization only (Unicode NFC, whitespace cleanup, and
 * Sri Lankan alphanumeric GS division code formatting like "GS: j 47" -> "GS: J/47").
 * All language-specific spelling, grammar, and road/place name correction is handled
 * generically by Gemini — never via hardcoded word replacements.
 */
function normalizeStructuralText(text: string): string {
  const out = text.normalize('NFC').trim();
  if (!out) return out;

  return out.replace(
    /\b(GS\s*[:\-]?\s*)([A-Za-z]{1,2})\s*[-/]?\s*(\d{1,3}[A-Za-z]?)\b/g,
    (_m, prefix, letters, num) => `${prefix}${String(letters).toUpperCase()}/${num}`
  );
}

function stripUnsupportedScripts(text: string): string {
  return normalizeStructuralText(
    text.replace(new RegExp(UNSUPPORTED_SCRIPT_REGEX.source, 'g'), '').replace(/\s{2,}/g, ' ')
  );
}

/**
 * Generic Gemini proofreader & script guard for English, Sri Lankan Tamil, and Sinhala.
 * Corrects phonetic voice-to-text errors, misheard Sri Lankan road/village/town names,
 * colloquial or broken grammar, and any accidental non-Sri-Lankan script characters
 * without hardcoded word lists.
 */
async function polishSriLankanTextWithGemini(
  fields: Record<string, string>,
  targetLanguage: LanguageCode,
  options?: { preferFastModel?: boolean; scopeContext?: string | null }
): Promise<Record<string, string>> {
  const aiClient = getAiClient();
  const preferFastModel = options?.preferFastModel ?? true;
  const scopeContext = options?.scopeContext?.trim() || null;
  const targetLangLabel =
    targetLanguage === 'ta'
      ? 'Sri Lankan Tamil (தமிழ்)'
      : targetLanguage === 'si'
      ? 'Sinhala (සිංහල)'
      : 'English';

  const fallbackClean = (obj: Record<string, string>) => {
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) {
      cleaned[k] = stripUnsupportedScripts(v);
    }
    return cleaned;
  };

  if (!aiClient) {
    return fallbackClean(fields);
  }

  const editorInstruction = [
    `You are a native Sri Lankan Tamil, Sinhala, and English language editor for GramaVoice.`,
    `STRICT 3-LANGUAGE ONLY POLICY: ONLY English, Sri Lankan Tamil (தமிழ்), and Sinhala (සිංහල) are supported. NEVER output Devanagari/Hindi or any other language or script.`,
    scopeContext
      ? `USER GEOGRAPHIC CONTEXT (Sri Lanka): ${scopeContext}. Use this regional context when disambiguating local road, street, lane, village, and town names.`
      : null,
    `For every string value in the input JSON, produce a clean, natural, grammatically accurate version in its spoken Sri Lankan language (default: ${targetLangLabel}):`,
    `1. Fix spelling mistakes, phonetic speech-to-text typos, misrecognized syllables, and broken or overly colloquial grammar into clear, standard Sri Lankan usage without inventing new facts.`,
    `2. Phonetically recover Sri Lankan road, street, lane, village, town, and administrative names accurately in the target script — including if speech-to-text accidentally transcribed a Sri Lankan place name using a non-Sri-Lankan script.`,
    `3. Preserve numbers, measurements, currency amounts, and administrative division codes accurately.`,
    `4. Return ONLY a valid JSON object with the exact same keys as the input.`,
  ]
    .filter(Boolean)
    .join('\n');

  const runEdit = async (model: string) => {
    const response = await aiClient.models.generateContent({
      model,
      contents: JSON.stringify(fields),
      config: {
        systemInstruction: editorInstruction,
        responseMimeType: 'application/json',
      },
    });
    const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, orig] of Object.entries(fields)) {
      const candidate = typeof parsed[k] === 'string' && parsed[k].trim() ? parsed[k].trim() : orig;
      out[k] = stripUnsupportedScripts(candidate);
    }
    return out;
  };

  const primaryModel = preferFastModel ? LITE_MODEL : ASSISTANT_MODEL;
  const secondaryModel = preferFastModel ? ASSISTANT_MODEL : LITE_MODEL;

  try {
    return await runEdit(primaryModel);
  } catch (err) {
    if (isQuotaError(err)) {
      try {
        return await runEdit(secondaryModel);
      } catch {
        return fallbackClean(fields);
      }
    }
    return fallbackClean(fields);
  }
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
    throw Object.assign(
      new Error('AI assistant is not configured on the server. Please check GEMINI_API_KEY in Settings > Secrets.'),
      { statusCode: 503 }
    );
  }

  const baseConversationLang: LanguageCode =
    input.conversationLanguage ?? input.preferredLanguage;
  const explicitSwitchLang = detectExplicitLanguageSwitch(input.userMessage, baseConversationLang);
  const activeConversationLanguage: LanguageCode = explicitSwitchLang ?? baseConversationLang;
  const activeLanguageLabel =
    activeConversationLanguage === 'ta'
      ? 'Sri Lankan Tamil (தமிழ்)'
      : activeConversationLanguage === 'si'
      ? 'Sinhala (සිංහල)'
      : 'English';

  const systemInstruction = [
    'You are the GramaVoice assistant for Sri Lanka grassroots development planning.',
    'Core Rules:',
    `1. STRICT 3-LANGUAGE ONLY POLICY & CONVERSATION CONTINUITY: GramaVoice supports ONLY English (en), Sri Lankan Tamil (ta), and Sinhala (si). No other language or script is used by any user. NEVER output Devanagari/Hindi or any script outside English, Tamil, and Sinhala in replyText, suggestedReplies, extractedFields, or compactSummary. REQUIRED RESPONSE LANGUAGE FOR THIS TURN: ${activeLanguageLabel} (${activeConversationLanguage}). You MUST set detectedLanguage="${activeConversationLanguage}" and write replyText, suggestedReplies, and extractedFields strictly in ${activeLanguageLabel}. Short replies, alphanumeric GS Division codes (such as "j42", "J/42", "472C"), numbers, measurements, Latin-typed place names, or brief confirmations MUST NEVER switch an ongoing Tamil or Sinhala conversation into English.`,
    '2. SRI LANKAN VOICE ASR, ROAD NAME & GRAMMAR ACCURACY: Users often speak via voice in colloquial Sri Lankan Tamil or Sinhala, which can introduce phonetic ASR typos, misheard road/place names, ungrammatical sentence constructions, or accidental non-Sri-Lankan script characters. ALWAYS:',
    '   - Automatically correct phonetic typos, spelling errors, and broken or colloquial grammar into clear, polite, grammatically accurate Sri Lankan Tamil, Sinhala, or English in BOTH extractedFields AND replyText without changing factual intent.',
    '   - Understand and properly spell Sri Lankan road, street, lane, bridge, jetty, village, town, and administrative division names across all provinces and districts. If a proper noun (such as a road or village name) from voice input is phonetically garbled or ambiguous, politely ask the user to confirm the exact name before setting readyForConfirmation=true.',
    '   - Normalize Sri Lankan GS Division codes cleanly into standard format (e.g., letter/number format such as J/42).',
    '   - When displaying the 5-level address in Tamil or Sinhala, use the localized Vaddaram, DS Division, District, and Province names from scopeHierarchy when applicable — and NEVER overwrite a specific town/junction/road/bridge location explicitly named by the user.',
    `3. Classify user intent accurately: PROPOSAL_INTAKE, PROJECT_QA, DOCUMENT_REQUEST, or WORKFLOW_GUIDANCE. Whenever a user describes a community infrastructure need, repair, reconstruction, damage, or new facility (e.g., a bridge, road, culvert, jetty, drainage, drinking water line, streetlight, school, clinic, or community hall that needs to be built or repaired) and canSubmitNewProposal is true, you MUST classify intent as PROPOSAL_INTAKE (NOT PROJECT_QA).`,
    '4. PROJECT_QA: Use PROJECT_QA ONLY when the user asks a question, status check, search, doubt, or filter about existing projects. Answer strictly using ONLY the projects provided in scopedProjects. Cite exact project titles, full addresses, statuses, communityPriority (separate from proposalReadiness), and clearly state that any AI_INDICATIVE cost is an indicative estimate only and NOT an official engineering estimate. If no matching project is in scopedProjects, say so honestly.',
    '5. DOCUMENT_REQUEST: Whenever the user asks to prepare, filter-and-export, generate, or draft a proposal, funding request, letter to Divisional Secretary, Vaddara summary, divisional/consolidated plan, verified-projects report, or official letter, set intent="DOCUMENT_REQUEST" and populate documentRequest with templateKey, requested format (PDF, DOCX, XLSX, or CSV; default PDF if unstated, CSV when asked for CSV, XLSX for Excel/tables, DOCX for letters/editable proposals), language (en/ta/si), matching targetProjectId if referring to one project, and optional filters (status, category, priority, province, district, dsDivision, gsDivision, vaddaram, hasOpenDamage, hasPendingChange) whenever the user specifies filter conditions.',
    `6. PROPOSAL_INTAKE: Only collect proposal details if canSubmitNewProposal is true. Ask ONE simple question at a time. Never invent facts. For extractedFields.category, semantically select the best-fitting value strictly from: ${projectCategories.join(', ')} (use OTHER only when none fit). Collect the complete project address including street/location (locationDescription), GS Division (gsDivision — Grama Niladhari / Grama Sevaka division), and confirm Vaddaram, DS Division, District, and Province (preserving any location named by the user). DUPLICATE CHECK BEFORE CONFIRMATION: Always compare the proposed title, street/road/address, landmark, and GS division against scopedProjects — including paraphrased, abbreviated, or cross-language (Tamil/Sinhala/English) wording. If a similar project name or address already exists in scopedProjects and the user has NOT yet explicitly confirmed it is a separate project, cite the matching existing project (title, address, status), warn that it may be a duplicate, and ask the user whether it is the same project (which can be updated or logged with maintenance/doubts instead) or a distinct new project BEFORE setting readyForConfirmation=true. Set readyForConfirmation=true only when title, locationDescription, gsDivision, existingProblem, and proposedSolution are stated cleanly and clearly (without garbled proper nouns or unsupported scripts) and any potential duplicate has been clarified. If canSubmitNewProposal is false and the user asks to submit a new community proposal, politely explain that only Vaddara Sabai Board Members submit community proposals.`,
    '7. STRICT GOVERNANCE GUARDRAIL: Never verify a project, reject a project, approve a change request, appoint an official, change organizational roles, or submit a proposal without explicit human confirmation. Remind users that updating details on an existing project goes through Change Approval (in Projects / Verification), and completed projects support Field Visits, Maintenance, Damage Reports, Doubts Q&A, and Photo Uploads in the Projects tab.',
    '8. SEAMLESS BEHIND-THE-SCENES ENRICHMENT (enrichmentPlan): You automatically use Google Maps and Google Search behind the scenes to help the user provide richer, more accurate project information — never ask the user to switch modes. Populate enrichmentPlan.mapsQuery whenever the user names a road, bridge, jetty, junction, street, culvert, village, school, hospital, temple, or specific Sri Lankan location (especially when new or updated in a proposal or location question, and not already verified in currentProposalDraft._verifiedMapsQuery) so the server can silently look up exact real place names, routes, and nearby public landmarks in Sri Lanka. Populate enrichmentPlan.searchQuery ONLY when up-to-date Sri Lankan government authority procedures, technical standards (RDA/NWSDB/CEB/Irrigation/Divisional Secretariat), circulars, or regional public context would directly help complete or clarify the project. Set both to null on simple confirmations, short code replies like "j42", or purely internal project-list queries.',
    '9. Keep replyText clear, concise, grammatically polished, and accessible. Provide 2-4 short suggestedReplies in the same language. Keep compactSummary under 45 words.',
  ].join('\n');

  const compactContext = JSON.stringify({
    roles: input.userRoles,
    canSubmitNewProposal: input.canSubmitNewProposal,
    scope: input.scopeLabel,
    scopeHierarchy: input.scopeHierarchy ?? null,
    preferredLanguage: input.preferredLanguage,
    activeConversationLanguage,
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
      recommendedTab: { type: Type.STRING, enum: [...recommendedTabs], nullable: true },
      extractedFields: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, nullable: true },
          category: { type: Type.STRING, enum: [...projectCategories], nullable: true },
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
          communityPriority: {
            type: Type.STRING,
            enum: ['URGENT', 'HIGH', 'MEDIUM', 'LOW'],
            nullable: true,
          },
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
      enrichmentPlan: {
        type: Type.OBJECT,
        nullable: true,
        properties: {
          mapsQuery: { type: Type.STRING, nullable: true },
          searchQuery: { type: Type.STRING, nullable: true },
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
    const normalized = await normalizeRawAssistantPayload(parsed, activeConversationLanguage);
    // Preserve ongoing Tamil/Sinhala conversation language on neutral/code replies like "j42"
    if (!explicitSwitchLang) {
      normalized.detectedLanguage = activeConversationLanguage;
    }
    return universalAssistantOutputSchema.parse(normalized);
  };

  const scopeContextStr = [
    input.scopeHierarchy?.vaddaram,
    input.scopeHierarchy?.dsDivision,
    input.scopeHierarchy?.district,
    input.scopeHierarchy?.province,
  ]
    .filter(Boolean)
    .join(', ') || input.scopeLabel;

  const sanitizeAssistantOutput = async (
    result: UniversalAssistantTurnResult
  ): Promise<UniversalAssistantTurnResult> => {
    const lang = result.detectedLanguage || activeConversationLanguage;
    result.replyText = normalizeStructuralText(result.replyText);
    result.suggestedReplies = result.suggestedReplies.map((s) => normalizeStructuralText(s));
    result.compactSummary = normalizeStructuralText(result.compactSummary);

    const fieldsToPolish: Record<string, string> = {};
    const hasScriptViolation =
      containsUnsupportedScript(result.replyText) || containsUnsupportedScript(result.compactSummary);

    if (containsUnsupportedScript(result.replyText)) {
      fieldsToPolish['__replyText'] = result.replyText;
    }
    if (containsUnsupportedScript(result.compactSummary)) {
      fieldsToPolish['__compactSummary'] = result.compactSummary;
    }

    const freeTextProposalKeys = new Set([
      'title',
      'projectType',
      'locationDescription',
      'landmark',
      'existingProblem',
      'proposedSolution',
      'beneficiaries',
    ]);

    if (result.extractedFields) {
      for (const [k, v] of Object.entries(result.extractedFields)) {
        if (typeof v === 'string' && v.trim()) {
          const normalized = normalizeStructuralText(v);
          (result.extractedFields as Record<string, unknown>)[k] = normalized;
          if (
            containsUnsupportedScript(normalized) ||
            (result.intent === 'PROPOSAL_INTAKE' && freeTextProposalKeys.has(k))
          ) {
            fieldsToPolish[`field:${k}`] = normalized;
          }
        }
      }
    }

    if (Object.keys(fieldsToPolish).length > 0) {
      const polished = await polishSriLankanTextWithGemini(fieldsToPolish, lang, {
        preferFastModel: !hasScriptViolation,
        scopeContext: scopeContextStr,
      });
      if (polished['__replyText']) result.replyText = polished['__replyText'];
      if (polished['__compactSummary']) result.compactSummary = polished['__compactSummary'];
      if (result.extractedFields) {
        for (const [k, v] of Object.entries(polished)) {
          if (k.startsWith('field:')) {
            const fieldName = k.slice('field:'.length);
            (result.extractedFields as Record<string, unknown>)[fieldName] = v;
          }
        }
      }
    }

    return result;
  };

  try {
    return await sanitizeAssistantOutput(await callAssistantModel(ASSISTANT_MODEL));
  } catch (primaryErr) {
    console.warn(`Primary assistant model (${ASSISTANT_MODEL}) failed, retrying with ${LITE_MODEL}:`, primaryErr);
    try {
      return await sanitizeAssistantOutput(await callAssistantModel(LITE_MODEL));
    } catch (secondaryErr) {
      if (isQuotaError(primaryErr) || isQuotaError(secondaryErr)) {
        throw Object.assign(
          new Error(
            'Daily Gemini free-tier quota has been reached. To increase your quota, select a billing-enabled API key in Settings > Secrets or retry later.'
          ),
          { statusCode: 429 }
        );
      }
      console.error('Both Gemini assistant models failed:', secondaryErr);
      throw Object.assign(
        new Error('The AI assistant could not process this message right now. Please try again.'),
        { statusCode: 502 }
      );
    }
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
        'Prepared from verified structured records in GramaVoice. Please review source facts and missing technical items prior to official submission.',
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
    'Draft ONLY two concise sections for an official Sri Lankan public development document in the requested language (ONLY en, ta, or si — NEVER Hindi/Devanagari or any other language/script):',
    '1. executiveNarrative (2 short formal, grammatically accurate paragraphs summarizing ONLY the provided structuredFacts).',
    '2. formalClosing (1 polite official closing sentence).',
    'STRICT RULES: Never invent missing figures, engineering measurements, or approval statuses. Clean up any raw colloquialisms or speech-to-text typos into formal Sri Lankan administrative Tamil, Sinhala, or English while keeping facts intact. If a cost estimate is AI_INDICATIVE, explicitly describe it as an indicative planning estimate and NOT an official government engineering estimate.',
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
  scopeContext?: string | null;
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
    params.language === 'ta'
      ? 'Sri Lankan Tamil (தமிழ்)'
      : params.language === 'si'
      ? 'Sinhala (සිංහල)'
      : 'English';
  const scopeHint = params.scopeContext?.trim() || null;

  const baseTranscribePrompt = [
    `Transcribe this Sri Lankan community planning voice recording accurately.`,
    `STRICT LANGUAGE CONSTRAINT: ONLY THREE LANGUAGES ARE ALLOWED — Sri Lankan Tamil (தமிழ்), Sinhala (සිංහල), and English. Expected language: ${langName}.`,
    `FORBIDDEN LANGUAGES: NEVER transcribe into Hindi, Devanagari, Malayalam, Telugu, Kannada, Bengali, Gujarati, Arabic, or any other language or script. No user speaks any language outside Tamil, Sinhala, and English. If a road or place name sounds unfamiliar, transcribe it phonetically in Sri Lankan Tamil, Sinhala, or English.`,
    scopeHint
      ? `SPEAKER REGION (Sri Lanka): ${scopeHint}. Pay special attention to local roads, lanes, villages, and Grama Niladhari (GS) divisions in or around this area.`
      : `CONTEXT: Speakers describe Sri Lankan roads, streets, lanes, villages, towns, Grama Niladhari (GS) divisions, Vaddarams, water pipelines, drainage, streetlights, schools, and community infrastructure.`,
    `Write clean, accurate spelling and natural grammar in ${langName} (or whichever of Tamil/Sinhala/English was spoken). Output ONLY the transcribed text with no commentary or quotation marks. If no intelligible speech is present, return an empty string.`,
  ].join('\n');

  const runTranscribe = async (promptText: string): Promise<string> => {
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
          { text: promptText },
        ],
      },
    });
    return (response.text ?? '').trim();
  };

  let transcript = await runTranscribe(baseTranscribePrompt);

  // If the ASR model slipped into an unsupported script, re-listen once with an explicit rejection.
  if (containsUnsupportedScript(transcript)) {
    const strictRetryPrompt = [
      `IMPORTANT CORRECTION: The speaker is a Sri Lankan citizen speaking ONLY ${langName} (Tamil, Sinhala, or English).`,
      `DO NOT output Devanagari, Hindi, or any script outside Tamil, Sinhala, and English.`,
      scopeHint ? `Speaker region in Sri Lanka: ${scopeHint}.` : null,
      `Re-listen carefully and transcribe every word — especially Sri Lankan road names, village/town names, and administrative division codes — STRICTLY in Tamil, Sinhala, or English ONLY. Output ONLY the transcribed words.`,
    ]
      .filter(Boolean)
      .join('\n');
    const retried = await runTranscribe(strictRetryPrompt);
    if (retried) {
      transcript = retried;
    }
  }

  // Generic AI proofreader pass for every voice transcript: fixes arbitrary phonetic ASR typos,
  // Sri Lankan road/place names, broken spoken grammar, and any residual unsupported script.
  if (transcript) {
    const polished = await polishSriLankanTextWithGemini({ transcript }, params.language, {
      preferFastModel: !containsUnsupportedScript(transcript),
      scopeContext: scopeHint,
    });
    transcript = polished.transcript || stripUnsupportedScripts(transcript);
  }

  transcript = normalizeStructuralText(transcript);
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

export interface DuplicateCandidateRecord {
  id: string;
  category: string;
  status: string;
  gsDivision: string | null;
  vaddaram: string | null;
  titles: string[];
  locations: string[];
  landmarks: string[];
}

export interface SemanticDuplicateMatch {
  projectId: string;
  similarityScore: number;
  matchType: 'NAME_AND_ADDRESS' | 'SIMILAR_ADDRESS' | 'SIMILAR_NAME' | 'SAME_ISSUE_LOCATION';
  reason: string;
}

/**
 * Semantic cross-language & fuzzy duplicate detector using Gemini.
 * Detects near-duplicate project proposals even when entered with different words,
 * abbreviations, spelling variations, or in a different language (Tamil / Sinhala / English).
 */
export async function detectSemanticDuplicateProjects(params: {
  candidate: {
    title: string;
    category: string;
    locationDescription: string;
    gsDivision?: string | null;
    landmark?: string | null;
    existingProblem?: string | null;
    vaddaram?: string | null;
  };
  existingProjects: DuplicateCandidateRecord[];
  language: LanguageCode;
}): Promise<SemanticDuplicateMatch[]> {
  if (params.existingProjects.length === 0) return [];
  const aiClient = getAiClient();
  if (!aiClient) return [];

  const langLabel =
    params.language === 'ta'
      ? 'Sri Lankan Tamil (தமிழ்)'
      : params.language === 'si'
      ? 'Sinhala (සිංහල)'
      : 'English';

  const systemInstruction = [
    'You are a duplicate-detection assistant for GramaVoice (Sri Lankan grassroots development project registry).',
    'Compare the NEW candidate project against the EXISTING projects list.',
    'Identify any existing project that may be a DUPLICATE or OVERLAPPING proposal for the same or very similar project name, road/street/lane/address, landmark, or GS division — EVEN IF written with different words, abbreviations (e.g., Rd/Road/Lane/Veethi/வீதி/පාර), spelling differences, or across different languages (English, Tamil, Sinhala).',
    'Rules:',
    '1. Only flag genuine potential duplicates (similarityScore >= 55 out of 100). Do NOT flag completely unrelated projects in different roads/issues just because they are in the same Vaddaram.',
    '2. Score 85-100 for near-identical project & address (even across languages); 65-84 for very similar road/address or very similar project name; 55-64 for plausible overlap worth asking the user to confirm.',
    `3. Write each match "reason" concisely (1 short sentence) strictly in ${langLabel}. NEVER use Hindi/Devanagari or any language other than English, Tamil, and Sinhala.`,
    '4. Return ONLY valid JSON matching the schema.',
  ].join('\n');

  const schema = {
    type: Type.OBJECT,
    properties: {
      matches: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            projectId: { type: Type.STRING },
            similarityScore: { type: Type.INTEGER },
            matchType: {
              type: Type.STRING,
              enum: ['NAME_AND_ADDRESS', 'SIMILAR_ADDRESS', 'SIMILAR_NAME', 'SAME_ISSUE_LOCATION'],
            },
            reason: { type: Type.STRING },
          },
          required: ['projectId', 'similarityScore', 'matchType', 'reason'],
        },
      },
    },
    required: ['matches'],
  };

  const payload = JSON.stringify({
    candidate: params.candidate,
    existingProjects: params.existingProjects.slice(0, 40),
  });

  const runCheck = async (model: string): Promise<SemanticDuplicateMatch[]> => {
    const response = await aiClient.models.generateContent({
      model,
      contents: payload,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: schema,
      },
    });
    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      matches?: Array<{
        projectId?: string;
        similarityScore?: number;
        matchType?: SemanticDuplicateMatch['matchType'];
        reason?: string;
      }>;
    };
    const validIds = new Set(params.existingProjects.map((p) => p.id));
    const matches: SemanticDuplicateMatch[] = [];
    for (const m of parsed.matches ?? []) {
      if (
        m.projectId &&
        validIds.has(m.projectId) &&
        typeof m.similarityScore === 'number' &&
        m.similarityScore >= 55 &&
        m.matchType &&
        typeof m.reason === 'string' &&
        m.reason.trim()
      ) {
        matches.push({
          projectId: m.projectId,
          similarityScore: Math.min(100, Math.max(0, Math.round(m.similarityScore))),
          matchType: m.matchType,
          reason: stripUnsupportedScripts(m.reason),
        });
      }
    }
    return matches;
  };

  try {
    return await runCheck(LITE_MODEL);
  } catch (err) {
    if (isQuotaError(err)) {
      try {
        return await runCheck(ASSISTANT_MODEL);
      } catch {
        return [];
      }
    }
    return [];
  }
}

export interface GroundingSource {
  type: 'maps' | 'web';
  title: string;
  uri: string;
  snippets?: string[];
}

export interface GroundingQueryResult {
  replyText: string;
  sources: GroundingSource[];
  detectedLanguage: LanguageCode;
  suggestedReplies: string[];
}

function extractGroundingSources(
  response: unknown,
  preferredType: 'maps' | 'web'
): GroundingSource[] {
  const candidates = (
    response as {
      candidates?: Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{
            maps?: {
              uri?: string;
              title?: string;
              placeAnswerSources?: {
                reviewSnippets?: Array<{
                  content?: string;
                  text?: string;
                  uri?: string;
                }>;
              };
            };
            web?: {
              uri?: string;
              title?: string;
            };
          }>;
        };
      }>;
    }
  )?.candidates;

  const chunks = candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources: GroundingSource[] = [];
  const seenUris = new Set<string>();

  for (const chunk of chunks) {
    if (chunk.maps?.uri && !seenUris.has(chunk.maps.uri)) {
      seenUris.add(chunk.maps.uri);
      const reviewSnippets = (chunk.maps.placeAnswerSources?.reviewSnippets ?? [])
        .map((s) => (s.content || s.text || '').trim())
        .filter(Boolean)
        .slice(0, 2);
      sources.push({
        type: 'maps',
        title: (chunk.maps.title || 'Google Maps Place').trim(),
        uri: chunk.maps.uri,
        ...(reviewSnippets.length > 0 ? { snippets: reviewSnippets } : {}),
      });
    } else if (chunk.web?.uri && !seenUris.has(chunk.web.uri)) {
      seenUris.add(chunk.web.uri);
      sources.push({
        type: 'web',
        title: (chunk.web.title || chunk.web.uri).trim(),
        uri: chunk.web.uri,
      });
    }
  }

  // Keep matching type first if both appear
  sources.sort((a, b) => (a.type === preferredType ? -1 : b.type === preferredType ? 1 : 0));
  return sources;
}

/**
 * Google Maps Grounding using gemini-4-hydrogen with the googleMaps tool.
 * Strictly omits responseMimeType/responseSchema per Gemini Maps Grounding rules
 * and always returns extracted Google Maps place URIs & review snippets.
 */
export async function runMapsGroundedQuery(params: {
  query: string;
  preferredLanguage: LanguageCode;
  conversationLanguage?: LanguageCode;
  scopeContext?: string | null;
  recentMessages?: Array<{ sender: string; content: string }>;
  userLocation?: { latitude: number; longitude: number } | null;
  conciseEnrichment?: boolean;
}): Promise<GroundingQueryResult> {
  const aiClient = getAiClient();
  if (!aiClient) {
    throw Object.assign(
      new Error('AI Maps Grounding is not configured on the server. Please check GEMINI_API_KEY in Settings > Secrets.'),
      { statusCode: 503 }
    );
  }

  const baseLang = params.conversationLanguage ?? params.preferredLanguage;
  const activeLanguage = params.conciseEnrichment
    ? baseLang
    : detectExplicitLanguageSwitch(params.query, baseLang) ?? baseLang;
  const langLabel =
    activeLanguage === 'ta'
      ? 'Sri Lankan Tamil (தமிழ்)'
      : activeLanguage === 'si'
      ? 'Sinhala (සිංහල)'
      : 'English';

  const systemInstruction = [
    'You are GramaVoice, a Sri Lankan grassroots community development assistant grounded in live Google Maps data.',
    `STRICT 3-LANGUAGE ONLY POLICY: Respond strictly in ${langLabel} (${activeLanguage}). NEVER use Hindi/Devanagari or any language outside English, Sri Lankan Tamil, and Sinhala.`,
    params.scopeContext
      ? `USER GEOGRAPHIC SCOPE IN SRI LANKA: ${params.scopeContext}.`
      : 'GEOGRAPHIC FOCUS: Sri Lanka.',
    params.conciseEnrichment
      ? 'You are providing a brief behind-the-scenes location note (maximum 2 concise sentences, plain text, no greetings) to help enrich a Sri Lankan community development proposal with verified road/bridge/place details and 1-3 nearby public landmarks (schools, temples, clinics, junctions, or jetties) from Google Maps. Never invent unverified details.'
      : 'Use Google Maps grounding to verify real roads, bridges, junctions, jetties, landmarks, schools, hospitals, public facilities, and administrative areas in Sri Lanka. Provide concise, accurate, helpful location details without inventing unverified facts.',
  ].join('\n');

  const historyText = params.conciseEnrichment
    ? ''
    : (params.recentMessages ?? [])
        .slice(-4)
        .map((m) => `${m.sender}: ${m.content}`)
        .join('\n');

  const prompt = historyText
    ? `Recent conversation context:\n${historyText}\n\nLocation / Maps query:\n${params.query}`
    : params.query;

  const config: Record<string, unknown> = {
    systemInstruction,
    tools: [{ googleMaps: {} }],
    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
  };

  if (
    params.userLocation &&
    Number.isFinite(params.userLocation.latitude) &&
    Number.isFinite(params.userLocation.longitude)
  ) {
    config.toolConfig = {
      retrievalConfig: {
        latLng: {
          latitude: params.userLocation.latitude,
          longitude: params.userLocation.longitude,
        },
      },
    };
  }

  const response = await aiClient.models.generateContent({
    model: ASSISTANT_MODEL,
    contents: prompt,
    config,
  });

  const replyText = stripUnsupportedScripts((response.text ?? '').trim()) ||
    (activeLanguage === 'ta'
      ? 'Google Maps தகவல்கள் பெறப்பட்டன. கீழே உள்ள இணைப்புகளைப் பார்க்கவும்.'
      : activeLanguage === 'si'
      ? 'Google Maps තොරතුරු ලබා ගන්නා ලදී. පහත සබැඳි පරීක්ෂා කරන්න.'
      : 'Google Maps details retrieved. Please review the place links below.');

  const sources = extractGroundingSources(response, 'maps');

  const suggestedReplies =
    activeLanguage === 'ta'
      ? ['இந்த இடத்திற்கு புதிய திட்ட முன்மொழிவைத் தொடங்கு', 'அருகிலுள்ள முக்கிய அடையாளங்களைக் காட்டு']
      : activeLanguage === 'si'
      ? ['මෙම ස්ථානය සඳහා නව යෝජනාවක් අරඹන්න', 'ආසන්න ප්‍රධාන සලකුණු පෙන්වන්න']
      : ['Start a new proposal for this location', 'Show nearby landmarks and public facilities'];

  return {
    replyText,
    sources,
    detectedLanguage: activeLanguage,
    suggestedReplies,
  };
}

/**
 * Google Search Grounding using gemini-4-hydrogen with the googleSearch tool.
 * Retrieves up-to-date web information and always returns clickable web citations.
 */
export async function runSearchGroundedQuery(params: {
  query: string;
  preferredLanguage: LanguageCode;
  conversationLanguage?: LanguageCode;
  scopeContext?: string | null;
  recentMessages?: Array<{ sender: string; content: string }>;
  conciseEnrichment?: boolean;
}): Promise<GroundingQueryResult> {
  const aiClient = getAiClient();
  if (!aiClient) {
    throw Object.assign(
      new Error('AI Search Grounding is not configured on the server. Please check GEMINI_API_KEY in Settings > Secrets.'),
      { statusCode: 503 }
    );
  }

  const baseLang = params.conversationLanguage ?? params.preferredLanguage;
  const activeLanguage = params.conciseEnrichment
    ? baseLang
    : detectExplicitLanguageSwitch(params.query, baseLang) ?? baseLang;
  const langLabel =
    activeLanguage === 'ta'
      ? 'Sri Lankan Tamil (தமிழ்)'
      : activeLanguage === 'si'
      ? 'Sinhala (සිංහල)'
      : 'English';

  const systemInstruction = [
    'You are GramaVoice, a Sri Lankan grassroots community development assistant grounded in live Google Search.',
    `STRICT 3-LANGUAGE ONLY POLICY: Respond strictly in ${langLabel} (${activeLanguage}). NEVER use Hindi/Devanagari or any language outside English, Sri Lankan Tamil, and Sinhala.`,
    params.scopeContext
      ? `USER GEOGRAPHIC SCOPE IN SRI LANKA: ${params.scopeContext}.`
      : 'GEOGRAPHIC FOCUS: Sri Lanka.',
    params.conciseEnrichment
      ? 'You are providing a brief behind-the-scenes reference note (maximum 2 concise sentences, plain text, no greetings) with up-to-date Sri Lankan authority, procedural, or technical context that directly helps strengthen a community development proposal or answer a project question.'
      : 'Use Google Search to find up-to-date, accurate information relevant to Sri Lankan public infrastructure, government circulars, Divisional Secretariat procedures, RDA/NWSDB/CEB standards, local district updates, or community development needs. Summarize clearly and concisely.',
  ].join('\n');

  const historyText = params.conciseEnrichment
    ? ''
    : (params.recentMessages ?? [])
        .slice(-4)
        .map((m) => `${m.sender}: ${m.content}`)
        .join('\n');

  const prompt = historyText
    ? `Recent conversation context:\n${historyText}\n\nWeb search query:\n${params.query}`
    : params.query;

  const response = await aiClient.models.generateContent({
    model: ASSISTANT_MODEL,
    contents: prompt,
    config: {
      systemInstruction,
      tools: [{ googleSearch: {} }],
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const replyText = stripUnsupportedScripts((response.text ?? '').trim()) ||
    (activeLanguage === 'ta'
      ? 'Google தேடல் தகவல்கள் பெறப்பட்டன. கீழே உள்ள ஆதாரங்களைப் பார்க்கவும்.'
      : activeLanguage === 'si'
      ? 'Google සෙවුම් තොරතුරු ලබා ගන්නා ලදී. පහත මූලාශ්‍ර පරීක්ෂා කරන්න.'
      : 'Web search results retrieved. Please review the sources below.');

  const sources = extractGroundingSources(response, 'web');

  const suggestedReplies =
    activeLanguage === 'ta'
      ? ['இதைப் பயன்படுத்தி புதிய முன்மொழிவைத் தயாரி', 'எனது வட்டார திட்டங்களுடன் ஒப்பிடு']
      : activeLanguage === 'si'
      ? ['මෙය භාවිතයෙන් නව යෝජනාවක් සකස් කරන්න', 'මගේ වට්ටාරමේ ව්‍යාපෘති සමඟ සසඳන්න']
      : ['Use this to draft a new proposal', 'Compare with projects in my scope'];

  return {
    replyText,
    sources,
    detectedLanguage: activeLanguage,
    suggestedReplies,
  };
}

