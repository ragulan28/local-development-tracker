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

const UNSUPPORTED_SCRIPT_REGEX =
  /[\u0900-\u097F\u0980-\u0AFF\u0C00-\u0D7F\u0E00-\u0EFF\u0600-\u06FF\u0400-\u04FF\u3040-\u9FFF\uAC00-\uD7AF]/;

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

function cleanNonEmptyFields(fields: Record<string, string | null | undefined>): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [key, val] of Object.entries(fields)) {
    if (typeof val === 'string' && val.trim().length > 0) {
      cleaned[key] = normalizeStructuralText(val);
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
 * Proofreads (generic spelling, grammar, and Sri Lankan place/road name normalization)
 * in the detected source language AND translates into all three supported languages
 * ('en', 'ta', 'si') in a single batched Gemini call.
 */
export async function translateFieldsToAllLanguages(
  fields: Record<string, string | null | undefined>,
  explicitSourceLanguage?: LanguageCode,
  geographicContext?: string | null
): Promise<{
  sourceLanguage: LanguageCode;
  normalizedFields: Record<string, string>;
  translations: MultilingualTranslations;
}> {
  const cleaned = cleanNonEmptyFields(fields);
  const sourceLanguage = detectFieldsLanguage(cleaned, explicitSourceLanguage ?? 'en');
  const normalizedFields: Record<string, string> = { ...cleaned };
  const translations: MultilingualTranslations = {
    [sourceLanguage]: { ...cleaned },
  };

  const keys = Object.keys(cleaned);
  if (keys.length === 0) {
    return { sourceLanguage, normalizedFields, translations };
  }

  const allLangs: LanguageCode[] = ['en', 'ta', 'si'];
  const systemInstruction = [
    'You are an official Sri Lankan public-administration editor and translator fluent ONLY in English (en), Sri Lankan Tamil (ta), and Sinhala (si).',
    'Process every key-value pair in the input JSON in ONE pass for ALL THREE languages ("en", "ta", "si"):',
    '1. STRICT 3-LANGUAGE ONLY POLICY: Output ONLY English (en), Sri Lankan Tamil (ta), and Sinhala (si). NEVER output Hindi, Devanagari, Malayalam, Telugu, Kannada, or any other language or script.',
    '2. GENERIC SPELLING, GRAMMAR & PLACE-NAME NORMALIZATION: For the source language, proofread and normalize every value — fixing spelling errors, phonetic speech-to-text typos, broken or overly colloquial grammar, and Sri Lankan road/street/village/division names (using geographicContext when provided) into clean, natural, formal Sri Lankan administrative language without inventing or dropping any facts.',
    '3. TRANSLATION: Translate those proofread, grammatically accurate values faithfully into the other two languages ("en", "ta", "si").',
    '4. Return ONLY a valid JSON object whose top-level keys are "en", "ta", and "si", each mapping to an object with the EXACT same field keys as the input.',
    '5. Preserve alphanumeric administrative codes (e.g. GS division codes), numbers, LKR amounts, dates, and measurements accurately.',
  ].join('\n');

  const parsed = await generateJsonWithFailover(
    systemInstruction,
    JSON.stringify({
      sourceLanguage,
      targetLanguages: allLangs,
      geographicContext: geographicContext || undefined,
      fields: cleaned,
    })
  );

  if (parsed) {
    for (const lang of allLangs) {
      const langObj = parsed[lang];
      if (langObj && typeof langObj === 'object') {
        const mapped: Record<string, string> = {};
        for (const k of keys) {
          const val = (langObj as Record<string, unknown>)[k];
          if (typeof val === 'string' && val.trim().length > 0) {
            const safeVal = stripUnsupportedScripts(val);
            if (safeVal) {
              mapped[k] = safeVal;
            }
          }
        }
        if (Object.keys(mapped).length > 0) {
          translations[lang] = {
            ...(translations[lang] ?? {}),
            ...mapped,
          };
          if (lang === sourceLanguage) {
            for (const [k, v] of Object.entries(mapped)) {
              normalizedFields[k] = v;
            }
          }
        }
      }
    }
  } else {
    // Hard fallback if Gemini is unavailable: ensure zero unsupported-script characters remain
    for (const k of keys) {
      normalizedFields[k] = stripUnsupportedScripts(cleaned[k]);
    }
    translations[sourceLanguage] = { ...normalizedFields };
  }

  return { sourceLanguage, normalizedFields, translations };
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
        `Translate every string value in the JSON object into natural, grammatically accurate, formal Sri Lankan administrative ${targetName}.`,
        'STRICT 3-LANGUAGE ONLY POLICY: Output ONLY English, Tamil, or Sinhala (matching the requested target language). NEVER output Hindi, Devanagari, or any other language/script.',
        'Clean up any voice-to-text typos or broken colloquial phrasing into proper formal grammar while preserving exact facts.',
        'Return ONLY a JSON object with the EXACT same keys and translated string values.',
        'Preserve alphanumeric administrative codes, numbers, and LKR amounts accurately.',
        'If a value is already clearly in the target language, return it cleanly with proper grammar and spelling.',
      ].join('\n');

      const parsed = await generateJsonWithFailover(systemInstruction, JSON.stringify(chunkPayload));
      if (parsed) {
        for (const k of chunkKeys) {
          const v = parsed[k];
          if (typeof v === 'string' && v.trim().length > 0) {
            const safeVal = stripUnsupportedScripts(v);
            if (safeVal) {
              result[k] = safeVal;
            }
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
