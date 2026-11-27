import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { LanguageCode } from '../validation/schemas.ts';

export type MultilingualTranslations = Partial<Record<LanguageCode, Record<string, string>>>;

const PRIMARY_TRANSLATION_MODEL = 'gemini-4-hydrogen';
const LITE_TRANSLATION_MODEL = 'gemini-3.1-flash-lite';

let _aiClient: GoogleGenAI | null = null;

function getTranslationAiClient(): GoogleGenAI | null {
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

function isQuotaError(err: unknown): boolean {
  const obj = err as { status?: number; code?: number; message?: string };
  if (obj?.status === 429 || obj?.code === 429) return true;
  const msg = String(obj?.message || err || '');
  return msg.includes('RESOURCE_EXHAUSTED') || msg.includes('"code":429') || msg.includes('quota');
}

/**
 * Deterministically detects whether text is predominantly Tamil, Sinhala, or English.
 */
export function detectTextLanguage(text: string | null | undefined, fallback: LanguageCode = 'en'): LanguageCode {
  if (!text) return fallback;
  const tamilChars = (text.match(/[\u0B80-\u0BFF]/g) || []).length;
  const sinhalaChars = (text.match(/[\u0D80-\u0DFF]/g) || []).length;
  if (tamilChars > sinhalaChars && tamilChars >= 2) return 'ta';
  if (sinhalaChars > tamilChars && sinhalaChars >= 2) return 'si';
  const latinChars = (text.match(/[A-Za-z]/g) || []).length;
  if (latinChars >= 2) return 'en';
  return fallback;
}

export function detectFieldsLanguage(
  fields: Record<string, string | null | undefined>,
  fallback: LanguageCode = 'en'
): LanguageCode {
  const combined = Object.values(fields)
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ');
  return detectTextLanguage(combined, fallback);
}

function cleanNonEmptyFields(fields: Record<string, string | null | undefined>): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [key, val] of Object.entries(fields)) {
    if (typeof val === 'string' && val.trim().length > 0) {
      cleaned[key] = val.trim();
    }
  }
  return cleaned;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed = JSON.parse(fenced);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    const start = fenced.indexOf('{');
    const end = fenced.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(fenced.slice(start, end + 1));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function generateJsonWithFailover(
  systemInstruction: string,
  payloadJson: string
): Promise<Record<string, unknown> | null> {
  const aiClient = getTranslationAiClient();
  if (!aiClient) return null;

  const callModel = async (model: string) => {
    const config: Record<string, unknown> = {
      systemInstruction,
      responseMimeType: 'application/json',
    };
    if (model === PRIMARY_TRANSLATION_MODEL) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
    const response = await aiClient.models.generateContent({
      model,
      contents: payloadJson,
      config,
    });
    return extractJsonObject(response.text ?? '');
  };

  try {
    return await callModel(PRIMARY_TRANSLATION_MODEL);
  } catch (err) {
    if (isQuotaError(err)) {
      try {
        return await callModel(LITE_TRANSLATION_MODEL);
      } catch (liteErr) {
        console.warn('Translation lite fallback failed:', liteErr);
        return null;
      }
    }
    console.warn('Translation Gemini call failed:', err);
    return null;
  }
}

/**
 * Translates a dictionary of fields from any language (Tamil, Sinhala, or English)
 * into all three supported languages ('en', 'ta', 'si') in a single batched Gemini call.
 * Always preserves the exact original values under the detected sourceLanguage.
 */
export async function translateFieldsToAllLanguages(
  fields: Record<string, string | null | undefined>,
  explicitSourceLanguage?: LanguageCode
): Promise<{ sourceLanguage: LanguageCode; translations: MultilingualTranslations }> {
  const cleaned = cleanNonEmptyFields(fields);
  const sourceLanguage = detectFieldsLanguage(cleaned, explicitSourceLanguage ?? 'en');
  const translations: MultilingualTranslations = {
    [sourceLanguage]: { ...cleaned },
  };

  const keys = Object.keys(cleaned);
  if (keys.length === 0) {
    return { sourceLanguage, translations };
  }

  const targetLangs = (['en', 'ta', 'si'] as LanguageCode[]).filter((l) => l !== sourceLanguage);
  const systemInstruction = [
    'You are an official Sri Lankan public-administration translator fluent in English (en), Tamil (ta), and Sinhala (si).',
    'Translate every key-value pair in the input JSON accurately and naturally into each requested target language.',
    'Rules:',
    '1. Return ONLY a valid JSON object whose top-level keys are the target language codes (e.g. "en", "ta", "si"), each mapping to an object with the EXACT same field keys as the input.',
    '2. Preserve administrative codes (e.g., "J/109", "472C"), numbers, LKR amounts, dates, and measurements accurately while translating descriptive place/division names naturally into the target script.',
    '3. Keep translations concise, formal, and faithful to the original meaning without adding or omitting facts.',
  ].join('\n');

  const parsed = await generateJsonWithFailover(
    systemInstruction,
    JSON.stringify({
      sourceLanguage,
      targetLanguages: targetLangs,
      fields: cleaned,
    })
  );

  if (parsed) {
    for (const lang of targetLangs) {
      const langObj = parsed[lang];
      if (langObj && typeof langObj === 'object') {
        const mapped: Record<string, string> = {};
        for (const k of keys) {
          const val = (langObj as Record<string, unknown>)[k];
          if (typeof val === 'string' && val.trim().length > 0) {
            mapped[k] = val.trim();
          }
        }
        if (Object.keys(mapped).length > 0) {
          translations[lang] = mapped;
        }
      }
    }
  }

  return { sourceLanguage, translations };
}

/**
 * Translates a flat map of missing strings (id -> source text) into ONE target language
 * in a single batched Gemini call. Used for lazy translation + DB caching of existing records.
 */
const inFlightBatchMap = new Map<string, Promise<Record<string, string>>>();

export async function translateFlatMapToLanguage(
  entries: Record<string, string>,
  targetLanguage: LanguageCode
): Promise<Record<string, string>> {
  const keys = Object.keys(entries).filter((k) => entries[k]?.trim().length > 0);
  if (keys.length === 0) return {};

  const dedupeKey = `${targetLanguage}:${keys.sort().join('|')}`;
  const existingPromise = inFlightBatchMap.get(dedupeKey);
  if (existingPromise) {
    return existingPromise;
  }

  const targetName =
    targetLanguage === 'ta'
      ? 'Tamil (தமிழ்)'
      : targetLanguage === 'si'
      ? 'Sinhala (සිංහල)'
      : 'English';

  const run = (async () => {
    // Chunk up to 45 entries per request to stay compact & reliable
    const result: Record<string, string> = {};
    const chunkSize = 45;
    for (let i = 0; i < keys.length; i += chunkSize) {
      const chunkKeys = keys.slice(i, i + chunkSize);
      const chunkPayload: Record<string, string> = {};
      for (const k of chunkKeys) {
        chunkPayload[k] = entries[k].trim();
      }

      const systemInstruction = [
        `Translate every string value in the JSON object into natural, formal Sri Lankan administrative ${targetName}.`,
        'Return ONLY a JSON object with the EXACT same keys and translated string values.',
        'Preserve alphanumeric administrative codes (such as J/109, 472C), numbers, and LKR amounts accurately.',
        'If a value is already clearly in the target language, return it cleanly in that language.',
      ].join('\n');

      const parsed = await generateJsonWithFailover(systemInstruction, JSON.stringify(chunkPayload));
      if (parsed) {
        for (const k of chunkKeys) {
          const v = parsed[k];
          if (typeof v === 'string' && v.trim().length > 0) {
            result[k] = v.trim();
          }
        }
      }
    }
    return result;
  })();

  inFlightBatchMap.set(dedupeKey, run);
  try {
    return await run;
  } finally {
    inFlightBatchMap.delete(dedupeKey);
  }
}

/**
 * Picks the localized value for a field from stored translations, falling back to original text.
 */
export function pickLocalizedText(
  original: string | null | undefined,
  translations: MultilingualTranslations | null | undefined,
  fieldKey: string,
  targetLang: LanguageCode
): string | null {
  const translated = translations?.[targetLang]?.[fieldKey];
  if (typeof translated === 'string' && translated.trim().length > 0) {
    return translated;
  }
  return original ?? null;
}

/**
 * Merges newly translated fields into an existing MultilingualTranslations object immutably.
 */
export function mergeLanguageTranslations(
  existing: MultilingualTranslations | null | undefined,
  lang: LanguageCode,
  updates: Record<string, string>
): MultilingualTranslations {
  const next: MultilingualTranslations = {
    ...(existing ?? {}),
    [lang]: {
      ...(existing?.[lang] ?? {}),
      ...updates,
    },
  };
  return next;
}
