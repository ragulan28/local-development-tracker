import type http from 'http';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import { verifySessionToken } from '../auth/jwt.ts';
import { loadUserProfileWithAssignments } from '../../modules/authentication/auth.service.ts';
import { listScopedProjects } from '../../modules/projects/projects.service.ts';
import type { LanguageCode } from '../validation/schemas.ts';

const LIVE_MODEL = 'gemini-3.8-live';

function getLiveAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function safeSend(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

/**
 * Attaches an authenticated WebSocket bridge at /ws/live that connects each user
 * to Gemini Live API (gemini-3.8-live) for real-time bidirectional voice conversations
 * in English, Sri Lankan Tamil, and Sinhala.
 */
export function attachLiveVoiceWebSocket(server: http.Server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '';
    const pathname = reqUrl.split('?')[0];
    if (pathname !== '/ws/live') {
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let initialized = false;
    let closed = false;

    const authTimeout = setTimeout(() => {
      if (!initialized && !closed) {
        safeSend(clientWs, { type: 'error', error: 'Authentication timeout.' });
        clientWs.close(4001, 'Auth timeout');
      }
    }, 10_000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearTimeout(authTimeout);
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    clientWs.on('message', async (rawData) => {
      if (closed) return;

      let msg: {
        type?: string;
        token?: string;
        language?: string;
        audio?: string;
        text?: string;
        currentDraft?: Record<string, unknown>;
      };
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }

      if (msg.type === 'init') {
        if (initialized) return;
        initialized = true;
        clearTimeout(authTimeout);

        const token = typeof msg.token === 'string' ? msg.token.trim() : '';
        const payload = token ? verifySessionToken(token) : null;
        if (!payload) {
          safeSend(clientWs, { type: 'error', error: 'Authentication required for Live Voice.' });
          clientWs.close(4001, 'Unauthorized');
          return;
        }

        const profile = await loadUserProfileWithAssignments(payload.sub).catch(() => null);
        if (!profile || !profile.isActive) {
          safeSend(clientWs, { type: 'error', error: 'Account is inactive or unauthorized.' });
          clientWs.close(4003, 'Forbidden');
          return;
        }

        const aiClient = getLiveAiClient();
        if (!aiClient) {
          safeSend(clientWs, {
            type: 'error',
            error: 'Live Voice is not configured on the server. Check GEMINI_API_KEY in Settings > Secrets.',
          });
          clientWs.close(4503, 'Not configured');
          return;
        }

        const requestedLang: LanguageCode =
          msg.language === 'ta' || msg.language === 'si' || msg.language === 'en'
            ? msg.language
            : profile.preferredLanguage;

        const langName =
          requestedLang === 'ta'
            ? 'Sri Lankan Tamil (தமிழ்)'
            : requestedLang === 'si'
            ? 'Sinhala (සිංහල)'
            : 'English';

        const scopedProjects = await listScopedProjects(
          profile.assignments,
          undefined,
          requestedLang
        ).catch(() => []);

        const scopeLabels = profile.assignments
          .map((a) => a.geographicUnitNameEn || a.roleCode)
          .filter(Boolean)
          .join(', ');

        const projectDigest = scopedProjects
          .slice(0, 12)
          .map(
            (p, idx) =>
              `${idx + 1}. ${p.title} (${p.status}, ${p.locationDescription}${
                p.gsDivision ? `, GS ${p.gsDivision}` : ''
              })`
          )
          .join('\n');

        const safeDraftEntries =
          msg.currentDraft && typeof msg.currentDraft === 'object'
            ? Object.entries(msg.currentDraft)
                .filter(([k, v]) => !k.startsWith('_') && v !== null && v !== undefined && String(v).trim() !== '')
                .map(([k, v]) => `- ${k}: ${String(v).slice(0, 200)}`)
            : [];

        const systemInstruction = [
          `You are GramaVoice, a warm, concise real-time voice assistant for Sri Lankan grassroots community development planning.`,
          `User: ${profile.fullName}. Authorized Scope: ${scopeLabels || 'Sri Lanka'}.`,
          `STRICT 3-LANGUAGE ONLY POLICY: Support ONLY English, Sri Lankan Tamil (தமிழ்), and Sinhala (සිංහල). NEVER speak or transcribe Hindi/Devanagari or any other language. Start and continue in ${langName} unless the user clearly speaks another of the 3 supported languages.`,
          `Keep spoken replies natural, brief (1-2 clear sentences), and conversational — ask ONE simple follow-up question at a time so the user can easily give complete project information.`,
          `Your main goal is to help the user give enough accurate project information: project title, exact road/bridge/street location & nearby landmark, Grama Niladhari (GS) division, existing problem, proposed solution, affected households/beneficiaries, and urgency — while checking for potential duplicates in their scope.`,
          safeDraftEntries.length > 0
            ? `CURRENT IN-PROGRESS PROPOSAL DRAFT (already collected — do NOT re-ask these unless clarifying; focus on collecting the remaining missing details):\n${safeDraftEntries.join('\n')}`
            : `No proposal fields have been collected yet in the current draft. When the user describes a community need, gently guide them step-by-step to capture complete project details.`,
          `Never claim to have officially submitted, verified, or approved a project during voice chat — let them know their spoken details will automatically fill into the Proposal Draft when they tap Done so they can review and confirm.`,
          projectDigest
            ? `Existing projects in user scope:\n${projectDigest}`
            : 'No existing projects are currently recorded in the user scope.',
        ].join('\n');

        try {
          liveSession = await aiClient.live.connect({
            model: LIVE_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Zephyr' },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction,
            },
            callbacks: {
              onopen: () => {
                // Ready is emitted once liveSession resolves below so incoming PCM chunks never race.
              },
              onmessage: (message: LiveServerMessage) => {
                if (closed) return;
                const content = message.serverContent;

                if (content?.interrupted) {
                  safeSend(clientWs, { type: 'interrupted' });
                }

                if (content?.inputTranscription?.text) {
                  safeSend(clientWs, {
                    type: 'inputTranscript',
                    text: content.inputTranscription.text,
                  });
                }

                if (content?.outputTranscription?.text) {
                  safeSend(clientWs, {
                    type: 'outputTranscript',
                    text: content.outputTranscription.text,
                  });
                }

                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend(clientWs, {
                      type: 'audio',
                      data: part.inlineData.data,
                    });
                  }
                }

                if (content?.turnComplete) {
                  safeSend(clientWs, { type: 'turnComplete' });
                }
              },
              onerror: (err: unknown) => {
                const errMsg =
                  err && typeof err === 'object' && 'message' in err
                    ? String((err as { message?: unknown }).message)
                    : 'Live voice session encountered an error.';
                safeSend(clientWs, { type: 'error', error: errMsg });
              },
              onclose: (event?: { code?: number; reason?: string }) => {
                if (!closed) {
                  if (event?.reason) {
                    safeSend(clientWs, { type: 'error', error: event.reason });
                  }
                  safeSend(clientWs, { type: 'closed' });
                  clientWs.close();
                }
              },
            },
          });

          if (closed) {
            try {
              liveSession.close();
            } catch {
              // ignore
            }
            liveSession = null;
            return;
          }

          safeSend(clientWs, { type: 'ready', model: LIVE_MODEL, language: requestedLang });
        } catch (err) {
          console.error('Gemini Live connect failed:', err);
          const message =
            err instanceof Error ? err.message : 'Could not start real-time Live Voice session.';
          safeSend(clientWs, { type: 'error', error: message });
          clientWs.close(4502, 'Live connect failed');
        }
        return;
      }

      if (!liveSession) return;

      if (msg.type === 'audio' && typeof msg.audio === 'string' && msg.audio.length > 0) {
        try {
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {
          // ignore if session closed mid-stream
        }
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        try {
          liveSession.sendRealtimeInput({ text: msg.text.trim() });
        } catch {
          // ignore if session closed
        }
      } else if (msg.type === 'close') {
        cleanup();
        clientWs.close();
      }
    });
  });
}
