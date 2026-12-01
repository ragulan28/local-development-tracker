import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AudioLines, Mic, MicOff, PhoneOff, Send, Volume2, X } from 'lucide-react';
import { getInMemoryToken } from '../../lib/api-client.ts';
import type { LanguageCode } from '../../types/app.ts';

interface LiveVoicePanelProps {
  language: LanguageCode;
  scopeLabel: string;
  currentDraft?: Record<string, unknown>;
  onClose: () => void;
  onSendTranscriptToChat?: (summaryText: string) => void;
}

interface TranscriptEntry {
  id: string;
  sender: 'USER' | 'ASSISTANT';
  text: string;
}

const LABELS: Record<
  LanguageCode,
  {
    title: string;
    subtitle: string;
    connecting: string;
    listening: string;
    speaking: string;
    muted: string;
    disconnected: string;
    mute: string;
    unmute: string;
    endCall: string;
    sendToChat: string;
    emptyHint: string;
    youLabel: string;
    aiLabel: string;
    micDenied: string;
  }
> = {
  en: {
    title: 'GramaVoice Live Conversation',
    subtitle: 'Real-time voice conversation in English, Tamil, or Sinhala',
    connecting: 'Connecting microphone and Live Voice...',
    listening: 'Listening — speak naturally in English, Tamil, or Sinhala',
    speaking: 'GramaVoice is speaking... (speak anytime to interrupt)',
    muted: 'Microphone muted',
    disconnected: 'Live voice session ended',
    mute: 'Mute Mic',
    unmute: 'Unmute Mic',
    endCall: 'Done & Apply to Proposal',
    sendToChat: 'Done & Apply',
    emptyHint:
      'Speak naturally about the project location, problem, and needed solution. Your details will automatically fill into the proposal draft when you finish.',
    youLabel: 'You',
    aiLabel: 'GramaVoice',
    micDenied:
      'Microphone access is required for Live Voice. Please allow microphone permission in your browser and try again.',
  },
  ta: {
    title: 'குரல் வழியாக திட்ட விவரங்கள்',
    subtitle: 'தமிழ், சிங்களம் அல்லது ஆங்கிலத்தில் இயல்பாகப் பேசுங்கள்',
    connecting: 'ஒலிவாங்கி இணைக்கப்படுகிறது...',
    listening: 'கேட்கிறது — தமிழ், சிங்களம் அல்லது ஆங்கிலத்தில் இயல்பாகப் பேசுங்கள்',
    speaking: 'GramaVoice பேசுகிறது... (எப்போது வேண்டுமானாலும் பேசலாம்)',
    muted: 'ஒலிவாங்கி நிறுத்தப்பட்டுள்ளது',
    disconnected: 'குரல் உரையாடல் முடிந்தது',
    mute: 'ஒலிவாங்கி நிறுத்து',
    unmute: 'ஒலிவாங்கி இயக்கு',
    endCall: 'முடித்து முன்மொழிவில் சேர்',
    sendToChat: 'முன்மொழிவில் சேர்',
    emptyHint:
      'திட்டத்தின் இடம், பிரச்சினை மற்றும் தீர்வைப் பற்றி இயல்பாகப் பேசுங்கள். முடித்தவுடன் விவரங்கள் தானாக முன்மொழிவு வரைவில் நிரப்பப்படும்.',
    youLabel: 'நீங்கள்',
    aiLabel: 'GramaVoice',
    micDenied:
      'குரல் உரையாடலுக்கு ஒலிவாங்கி அனுமதி தேவை. உலாவியில் ஒலிவாங்கி அனுமதியை வழங்கி மீண்டும் முயற்சிக்கவும்.',
  },
  si: {
    title: 'හඬ මගින් ව්‍යාපෘති විස්තර',
    subtitle: 'සිංහල, දෙමළ හෝ ඉංග්‍රීසි භාෂාවෙන් ස්වාභාවිකව කතා කරන්න',
    connecting: 'මයික්‍රොෆෝනය සම්බන්ධ වෙමින්...',
    listening: 'සවන් දෙමින් — සිංහල, දෙමළ හෝ ඉංග්‍රීසි භාෂාවෙන් කතා කරන්න',
    speaking: 'GramaVoice කතා කරමින්... (ඕනෑම වේලාවක කතා කළ හැක)',
    muted: 'මයික්‍රොෆෝනය නිශ්ශබ්ද කර ඇත',
    disconnected: 'හඬ සංවාදය අවසන් විය',
    mute: 'නිශ්ශබ්ද කරන්න',
    unmute: 'හඬ සක්‍රිය කරන්න',
    endCall: 'අවසන් කර යෝජනාවට එක් කරන්න',
    sendToChat: 'යෝජනාවට එක් කරන්න',
    emptyHint:
      'ව්‍යාපෘතියේ ස්ථානය, ගැටලුව සහ විසඳුම ගැන ස්වාභාවිකව කතා කරන්න. අවසන් කළ විට විස්තර ස්වයංක්‍රීයව යෝජනා කෙටුම්පතට පුරවනු ලැබේ.',
    youLabel: 'ඔබ',
    aiLabel: 'GramaVoice',
    micDenied:
      'හඬ සංවාදය සඳහා මයික්‍රොෆෝන අවසරය අවශ්‍ය වේ. කරුණාකර බ්‍රවුසරයේ අවසරය ලබා දී නැවත උත්සාහ කරන්න.',
  },
};

function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return window.btoa(binary);
}

function pcm16Base64ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = window.atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(byteLen / 2);
  const view = new DataView(bytes.buffer);
  const floats = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i += 1) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

export const LiveVoicePanel: React.FC<LiveVoicePanelProps> = ({
  language,
  scopeLabel,
  currentDraft,
  onClose,
  onSendTranscriptToChat,
}) => {
  const t = LABELS[language];
  const [status, setStatus] = useState<'connecting' | 'listening' | 'speaking' | 'closed' | 'error'>(
    'connecting'
  );
  const [muted, setMuted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);

  // Refs prevent stale closures inside ScriptProcessor onaudioprocess & WebSocket callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const isMutedRef = useRef<boolean>(false);
  const isReadyRef = useRef<boolean>(false);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const currentDraftRef = useRef<Record<string, unknown> | undefined>(currentDraft);

  useEffect(() => {
    currentDraftRef.current = currentDraft;
  }, [currentDraft]);

  useEffect(() => {
    isMutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries]);

  const stopScheduledAudio = useCallback(() => {
    for (const node of activeSourcesRef.current) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
  }, []);

  const playPcm24kChunk = useCallback((base64Pcm: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const floatData = pcm16Base64ToFloat32(base64Pcm);
    if (floatData.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, floatData.length, 24000);
    audioBuffer.copyToChannel(floatData, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + audioBuffer.duration;

    activeSourcesRef.current.add(src);
    setStatus('speaking');

    src.onended = () => {
      activeSourcesRef.current.delete(src);
      if (activeSourcesRef.current.size === 0 && isReadyRef.current) {
        setStatus('listening');
      }
    };

    src.start(startAt);
  }, []);

  const cleanupAll = useCallback(() => {
    isReadyRef.current = false;
    stopScheduledAudio();

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }

    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      mediaStreamRef.current = null;
    }

    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }

    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }

    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'close' }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  }, [stopScheduledAudio]);

  const appendTranscript = useCallback((sender: 'USER' | 'ASSISTANT', text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setEntries((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.sender === sender) {
        const merged = `${last.text} ${clean}`.replace(/\s+/g, ' ').trim();
        return [...prev.slice(0, -1), { ...last, text: merged }];
      }
      return [...prev, { id: `${Date.now()}-${Math.random()}`, sender, text: clean }];
    });
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function startLiveSession() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        mediaStreamRef.current = stream;

        // Input: 16kHz AudioContext for mic capture (per Gemini Live API spec)
        const inputCtx = new AudioContext({ sampleRate: 16000 });
        inputCtxRef.current = inputCtx;

        // Output: 24kHz AudioContext for gapless model audio playback
        const outputCtx = new AudioContext({ sampleRate: 24000 });
        outputCtxRef.current = outputCtx;
        nextStartTimeRef.current = outputCtx.currentTime;

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) return;
          ws.send(
            JSON.stringify({
              type: 'init',
              token: getInMemoryToken(),
              language,
              currentDraft: currentDraftRef.current ?? {},
            })
          );
        };

        ws.onmessage = (event) => {
          if (cancelled) return;
          let msg: { type?: string; data?: string; text?: string; error?: string };
          try {
            msg = JSON.parse(event.data);
          } catch {
            return;
          }

          if (msg.type === 'ready') {
            isReadyRef.current = true;
            setStatus('listening');

            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            sourceNodeRef.current = source;
            processorRef.current = processor;

            processor.onaudioprocess = (e) => {
              if (!isReadyRef.current || isMutedRef.current) return;
              const socket = wsRef.current;
              if (!socket || socket.readyState !== WebSocket.OPEN) return;
              const channelData = e.inputBuffer.getChannelData(0);
              const base64Audio = float32ToPcm16Base64(channelData);
              socket.send(JSON.stringify({ type: 'audio', audio: base64Audio }));
            };

            source.connect(processor);
            processor.connect(inputCtx.destination);
          } else if (msg.type === 'audio' && msg.data) {
            playPcm24kChunk(msg.data);
          } else if (msg.type === 'interrupted') {
            stopScheduledAudio();
            if (isReadyRef.current) setStatus('listening');
          } else if (msg.type === 'inputTranscript' && msg.text) {
            appendTranscript('USER', msg.text);
          } else if (msg.type === 'outputTranscript' && msg.text) {
            appendTranscript('ASSISTANT', msg.text);
          } else if (msg.type === 'error') {
            setErrorMsg(msg.error || 'Live Voice connection failed.');
            setStatus('error');
          } else if (msg.type === 'closed') {
            isReadyRef.current = false;
            setStatus('closed');
          }
        };

        ws.onerror = () => {
          if (!cancelled) {
            setErrorMsg('Live Voice WebSocket connection failed. Please try again.');
            setStatus('error');
          }
        };

        ws.onclose = () => {
          if (!cancelled) {
            isReadyRef.current = false;
            setStatus((prev) => (prev === 'error' ? prev : 'closed'));
          }
        };
      } catch (err) {
        if (!cancelled) {
          const name = (err as { name?: string })?.name || '';
          setErrorMsg(
            name === 'NotAllowedError' || name === 'PermissionDeniedError'
              ? t.micDenied
              : err instanceof Error
              ? err.message
              : 'Could not start Live Voice session.'
          );
          setStatus('error');
        }
      }
    }

    void startLiveSession();

    return () => {
      cancelled = true;
      cleanupAll();
    };
  }, [appendTranscript, cleanupAll, language, playPcm24kChunk, stopScheduledAudio, t.micDenied]);

  const handleEndAndClose = () => {
    cleanupAll();
    onClose();
  };

  const handleFinishAndApply = () => {
    cleanupAll();
    if (onSendTranscriptToChat && entries.length > 0) {
      const userLines = entries
        .filter((e) => e.sender === 'USER')
        .map((e) => e.text.trim())
        .filter(Boolean);
      const summary = (
        userLines.length > 0
          ? userLines.join(' ')
          : entries.map((e) => e.text.trim()).filter(Boolean).join(' ')
      ).slice(0, 1800);
      if (summary) {
        onSendTranscriptToChat(summary);
      }
    }
    onClose();
  };

  const statusText =
    status === 'connecting'
      ? t.connecting
      : status === 'speaking'
      ? t.speaking
      : status === 'listening'
      ? muted
        ? t.muted
        : t.listening
      : t.disconnected;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t.title}
    >
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white shadow-2xl sm:max-h-[88vh] sm:rounded-2xl">
        {/* Header */}
        <div className="border-b border-slate-200 bg-slate-900 px-4 pb-3.5 pt-2.5 text-white sm:px-5 sm:py-4">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-600 sm:hidden" />
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  status === 'speaking'
                    ? 'bg-emerald-500 text-white'
                    : status === 'listening' && !muted
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-700 text-slate-300'
                }`}
              >
                {status === 'speaking' ? (
                  <Volume2 className="h-5 w-5" />
                ) : (
                  <AudioLines className="h-5 w-5" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold">{t.title}</h2>
                <p className="truncate text-xs text-slate-300">{scopeLabel}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleEndAndClose}
              aria-label="Close"
              className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Live Status Banner */}
        <div
          className={`flex items-center justify-between gap-3 border-b px-4 py-2.5 text-xs font-medium sm:px-5 sm:py-3 ${
            status === 'speaking'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : status === 'listening' && !muted
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : status === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                status === 'speaking'
                  ? 'bg-emerald-600'
                  : status === 'listening' && !muted
                  ? 'bg-rose-600'
                  : status === 'connecting'
                  ? 'bg-amber-500'
                  : 'bg-slate-400'
              }`}
            />
            <span className="line-clamp-2 sm:truncate">{errorMsg || statusText}</span>
          </div>
        </div>

        {/* Live Transcript Feed */}
        <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5" style={{ minHeight: '220px' }}>
          {entries.length === 0 ? (
            <div className="flex h-full min-h-[180px] flex-col items-center justify-center text-center text-sm text-slate-500">
              <AudioLines className="mb-2 h-8 w-8 text-slate-300" />
              <p className="max-w-sm text-xs leading-relaxed">{t.emptyHint}</p>
            </div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.id}
                className={`flex ${entry.sender === 'USER' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed sm:max-w-[85%] ${
                    entry.sender === 'USER'
                      ? 'bg-rose-800 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-900'
                  }`}
                >
                  <div
                    className={`mb-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      entry.sender === 'USER' ? 'text-rose-200' : 'text-slate-500'
                    }`}
                  >
                    {entry.sender === 'USER' ? t.youLabel : t.aiLabel}
                  </div>
                  <p className="whitespace-pre-wrap">{entry.text}</p>
                </div>
              </div>
            ))
          )}
          <div ref={scrollRef} />
        </div>

        {/* Controls Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-3.5">
          <button
            type="button"
            disabled={status !== 'listening' && status !== 'speaking'}
            onClick={() => setMuted((m) => !m)}
            className={`inline-flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors disabled:opacity-50 sm:min-h-[42px] sm:flex-initial sm:rounded-lg ${
              muted
                ? 'border-amber-400 bg-amber-100 text-amber-950'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
            }`}
          >
            {muted ? <MicOff className="h-4 w-4 shrink-0" /> : <Mic className="h-4 w-4 shrink-0" />}
            <span className="truncate">{muted ? t.unmute : t.mute}</span>
          </button>

          <button
            type="button"
            onClick={entries.length > 0 && onSendTranscriptToChat ? handleFinishAndApply : handleEndAndClose}
            className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-800 px-4 text-xs font-semibold text-white hover:bg-rose-900 sm:min-h-[42px] sm:flex-initial sm:rounded-lg"
          >
            {entries.length > 0 && onSendTranscriptToChat ? (
              <>
                <Send className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t.endCall}</span>
              </>
            ) : (
              <>
                <PhoneOff className="h-4 w-4 shrink-0" />
                <span>{language === 'ta' ? 'மூடு' : language === 'si' ? 'වසන්න' : 'Close'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
