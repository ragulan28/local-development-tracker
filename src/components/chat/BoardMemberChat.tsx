import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  AudioLines,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Globe,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ApiError, apiDownloadFile, apiFetch } from '../../lib/api-client.ts';
import {
  CATEGORY_LABELS,
  DOCUMENT_TEMPLATES_UI,
  labelOf,
  PRIORITY_LABELS,
  ROLE_LABELS,
  STATUS_LABELS,
  TRANSLATIONS,
} from '../../lib/i18n.ts';
import {
  ActiveConversationDTO,
  DocumentFormat,
  DocumentTemplateKey,
  GeneratedDocumentDTO,
  GroundingSourceDTO,
  LanguageCode,
  PotentialDuplicateDTO,
  ProjectDTO,
  UserProfileDTO,
} from '../../types/app.ts';
import { DocumentPreviewModal } from '../documents/DocumentPreviewModal.tsx';
import { LiveVoicePanel } from './LiveVoicePanel.tsx';

interface BoardMemberChatProps {
  user: UserProfileDTO;
  language: LanguageCode;
  projects: ProjectDTO[];
  onNavigate: (tab: string) => void;
  onProposalSubmitted: () => void;
}

type SidePanelTab = 'documents' | 'projects' | 'draft';
type MobilePane = 'chat' | SidePanelTab;

export const BoardMemberChat: React.FC<BoardMemberChatProps> = ({
  user,
  language,
  projects,
  onNavigate,
  onProposalSubmitted,
}) => {
  const t = TRANSLATIONS[language];
  const [active, setActive] = useState<ActiveConversationDTO | null>(null);
  const [documents, setDocuments] = useState<GeneratedDocumentDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const canSubmitNewProposal = useMemo(() => {
    if (active?.canSubmitNewProposal !== undefined) return active.canSubmitNewProposal;
    return user.assignments.some(
      (a) =>
        (a.roleCode === 'BOARD_MEMBER' || a.roleCode === 'VADDARA_PRESIDENT') &&
        a.geographicUnitId !== null
    );
  }, [active?.canSubmitNewProposal, user.assignments]);

  const roleStarterPrompts = useMemo(() => {
    if (canSubmitNewProposal) {
      return language === 'ta'
        ? [
            'எனது வட்டாரத்திலுள்ள திட்டங்களின் நிலையை சுருக்கமாகக் கூறுக',
            'நிதி உதவி கோரிக்கை கடிதத்தை DOCX வடிவில் உருவாக்குக',
            'புதிய வீதி / வடிகால் திட்ட முன்மொழிவை பதிவு செய்க',
          ]
        : language === 'si'
        ? [
            'මගේ වට්ටාරමේ ව්‍යාපෘතිවල තත්ත්වය සාරාංශ කරන්න',
            'අරමුදල් ඉල්ලීම් ලිපියක් DOCX ආකෘතියෙන් සකස් කරන්න',
            'නව මාර්ග හෝ ජල ව්‍යාපෘති යෝජනාවක් සටහන් කරන්න',
          ]
        : [
            'Summarize the status and readiness of projects in my Vaddara',
            'Generate a Funding Request Letter in DOCX format',
            'Start a new community development proposal',
          ];
    }

    return language === 'ta'
      ? [
          'எனது அதிகார வரம்பில் எத்தனை திட்டங்கள் சரிபார்ப்புக்கு காத்திருக்கின்றன?',
          'உறுதிப்படுத்தப்பட்ட திட்டங்களின் அறிக்கையை XLSX வடிவில் உருவாக்குக',
          'பிரதேச செயலாளருக்கான உத்தியோகபூர்வ கடிதத்தை PDF வடிவில் உருவாக்குக',
        ]
      : language === 'si'
      ? [
          'මගේ බලප්‍රදේශයේ තහවුරු කිරීම සඳහා පොරොත්තු ව්‍යාපෘති මොනවාද?',
          'තහවුරු කළ ව්‍යාපෘති වාර්තාව XLSX ආකෘතියෙන් සකසන්න',
          'ප්‍රාදේශීය ලේකම් වෙත නිල ලිපියක් PDF ආකෘතියෙන් සකසන්න',
        ]
      : [
          'Which projects in my scope are pending verification or need data?',
          'Generate a Verified Projects Report in XLSX format',
          'Draft an official Divisional Secretary letter in PDF format',
        ];
  }, [canSubmitNewProposal, language]);

  const [suggestedReplies, setSuggestedReplies] = useState<string[]>(roleStarterPrompts);
  const [readyForConfirmation, setReadyForConfirmation] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmSuccess, setConfirmSuccess] = useState<string | null>(null);
  const [duplicateMatches, setDuplicateMatches] = useState<PotentialDuplicateDTO[]>([]);
  const [listening, setListening] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingTtsId, setLoadingTtsId] = useState<string | null>(null);
  const [geminiVoiceEnabled, setGeminiVoiceEnabled] = useState(false);
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);

  // Side panel & mobile pane state
  const [sideTab, setSideTab] = useState<SidePanelTab>('documents');
  const [mobilePane, setMobilePane] = useState<MobilePane>('chat');

  const selectMobilePane = useCallback((pane: MobilePane) => {
    setMobilePane(pane);
    if (pane !== 'chat') {
      setSideTab(pane);
    }
  }, []);

  // Document request drawer inside chat
  const [showDocPanel, setShowDocPanel] = useState(false);
  const [docTemplate, setDocTemplate] = useState<DocumentTemplateKey>(
    canSubmitNewProposal ? 'DEVELOPMENT_PROPOSAL' : 'VERIFIED_PROJECTS_REPORT'
  );
  const [docFormat, setDocFormat] = useState<DocumentFormat>('PDF');
  const [docLang, setDocLang] = useState<LanguageCode>(language);
  const [docProjectId, setDocProjectId] = useState<string>('');
  const [docRecipient, setDocRecipient] = useState('');
  const [docInstructions, setDocInstructions] = useState('');
  const [generatingDoc, setGeneratingDoc] = useState(false);

  // Document preview modal
  const [previewDoc, setPreviewDoc] = useState<GeneratedDocumentDTO | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const speechRecognitionRef = useRef<{ stop: () => void; abort?: () => void } | null>(null);

  useEffect(() => {
    setDocLang(language);
  }, [language]);

  useEffect(() => {
    setSuggestedReplies(roleStarterPrompts);
  }, [roleStarterPrompts]);

  const stopAllPlayback = useCallback(() => {
    if (audioPlayerRef.current) {
      try {
        audioPlayerRef.current.pause();
        audioPlayerRef.current.src = '';
      } catch {
        // Ignore cleanup errors
      }
      audioPlayerRef.current = null;
    }
    if (audioObjectUrlRef.current) {
      URL.revokeObjectURL(audioObjectUrlRef.current);
      audioObjectUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
    utteranceRef.current = null;
    setSpeakingMessageId(null);
    setLoadingTtsId(null);
  }, []);

  const stopRecordingTracks = useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setRecordingSeconds(0);
  }, []);

  useEffect(() => {
    return () => {
      stopAllPlayback();
      stopRecordingTracks();
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch {
          // Ignore stop errors
        }
        speechRecognitionRef.current = null;
      }
    };
  }, [stopAllPlayback, stopRecordingTracks]);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [convData, docsData, voiceStatus] = await Promise.all([
        apiFetch<ActiveConversationDTO>('/api/conversations/active'),
        apiFetch<{ documents: GeneratedDocumentDTO[] }>('/api/documents'),
        apiFetch<{ geminiVoiceEnabled: boolean }>('/api/voice/status').catch(() => ({
          geminiVoiceEnabled: false,
        })),
      ]);
      setActive(convData);
      setDocuments(docsData.documents || []);
      setGeminiVoiceEnabled(Boolean(voiceStatus.geminiVoiceEnabled));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load assistant workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [active?.messages.length]);

  const speakWithBrowserTts = useCallback(
    (messageId: string, text: string, lang: LanguageCode) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setError('Read Aloud is not supported in this browser.');
        setSpeakingMessageId(null);
        return;
      }

      const cleanText = text
        .replace(/[*_`#]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleanText) return;

      const synth = window.speechSynthesis;
      synth.cancel();
      synth.resume();

      const voices = synth.getVoices();
      const targetPrefixes =
        lang === 'ta'
          ? ['ta-lk', 'ta-in', 'ta', 'en-gb', 'en']
          : lang === 'si'
          ? ['si-lk', 'si', 'en-gb', 'en']
          : ['en-gb', 'en-us', 'en'];

      let matchedVoice: SpeechSynthesisVoice | undefined;
      for (const prefix of targetPrefixes) {
        matchedVoice = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
        if (matchedVoice) break;
      }

      const utterance = new SpeechSynthesisUtterance(cleanText);
      if (matchedVoice) {
        utterance.voice = matchedVoice;
        utterance.lang = matchedVoice.lang;
      } else {
        utterance.lang = lang === 'ta' ? 'ta-IN' : lang === 'si' ? 'si-LK' : 'en-GB';
      }
      utterance.rate = 0.98;
      utterance.onstart = () => setSpeakingMessageId(messageId);
      utterance.onend = () => {
        utteranceRef.current = null;
        setSpeakingMessageId((prev) => (prev === messageId ? null : prev));
      };
      utterance.onerror = () => {
        utteranceRef.current = null;
        setSpeakingMessageId((prev) => (prev === messageId ? null : prev));
      };

      utteranceRef.current = utterance;
      setSpeakingMessageId(messageId);
      synth.speak(utterance);
    },
    []
  );

  const speakMessage = useCallback(
    async (messageId: string, text: string, lang: LanguageCode) => {
      // Toggle off if the user clicked Stop on the currently playing message
      if (speakingMessageId === messageId || loadingTtsId === messageId) {
        stopAllPlayback();
        return;
      }

      stopAllPlayback();
      setError(null);

      if (geminiVoiceEnabled) {
        setLoadingTtsId(messageId);
        try {
          const res = await apiFetch<{ audioBase64: string; mimeType: string }>(
            '/api/voice/speak',
            {
              method: 'POST',
              body: { text: text.slice(0, 1500), language: lang },
            }
          );

          const binary = window.atob(res.audioBase64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          const blob = new Blob([bytes], { type: res.mimeType || 'audio/wav' });
          const objectUrl = URL.createObjectURL(blob);
          audioObjectUrlRef.current = objectUrl;

          const audio = new Audio(objectUrl);
          audioPlayerRef.current = audio;
          audio.onended = () => {
            stopAllPlayback();
          };
          audio.onerror = () => {
            stopAllPlayback();
            speakWithBrowserTts(messageId, text, lang);
          };

          setLoadingTtsId(null);
          setSpeakingMessageId(messageId);
          await audio.play();
          return;
        } catch {
          setLoadingTtsId(null);
          // Fall back cleanly to browser TTS if server TTS or autoplay fails
        }
      }

      speakWithBrowserTts(messageId, text, lang);
    },
    [geminiVoiceEnabled, loadingTtsId, speakingMessageId, speakWithBrowserTts, stopAllPlayback]
  );

  const handleToggleAutoRead = () => {
    if (ttsEnabled) {
      setTtsEnabled(false);
      stopAllPlayback();
      return;
    }
    setTtsEnabled(true);
    // Immediately read the latest assistant message when user enables Read Aloud
    const latestAssistant = [...(active?.messages || [])]
      .reverse()
      .find((m) => m.sender !== 'USER');
    if (latestAssistant) {
      void speakMessage(
        latestAssistant.id,
        latestAssistant.content,
        active?.conversation.detectedLanguage || language
      );
    }
  };

  const getSilentBrowserLocation = async (): Promise<{
    latitude: number;
    longitude: number;
  } | null> => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return null;
    try {
      if (navigator.permissions?.query) {
        const perm = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
        if (perm.state !== 'granted') return null;
      } else {
        return null;
      }
    } catch {
      return null;
    }
    return await new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          }),
        () => resolve(null),
        { timeout: 2500, maximumAge: 180_000 }
      );
    });
  };

  const handleSend = async (
    textToSend?: string,
    modality: 'TEXT' | 'VOICE' | 'LOCATION' = 'TEXT',
    explicitLocation?: { latitude: number; longitude: number } | null
  ) => {
    const content = (textToSend ?? input).trim();
    if (!content || !active || sending) return;

    setSending(true);
    setError(null);
    setConfirmSuccess(null);
    if (!textToSend) setInput('');

    try {
      const userLocation = explicitLocation ?? (await getSilentBrowserLocation());
      const res = await apiFetch<{
        userMessage: ActiveConversationDTO['messages'][number];
        assistantMessage: ActiveConversationDTO['messages'][number];
        draftPayload: Record<string, unknown>;
        suggestedReplies: string[];
        readyForConfirmation: boolean;
        detectedLanguage: LanguageCode;
        generatedDocument?: GeneratedDocumentDTO | null;
      }>(`/api/conversations/${active.conversation.id}/messages`, {
        method: 'POST',
        body: {
          content,
          modality,
          groundingMode: 'auto',
          ...(userLocation ? { userLocation } : {}),
        },
      });

      setActive((prev) =>
        prev
          ? {
              ...prev,
              conversation: {
                ...prev.conversation,
                draftPayload: res.draftPayload,
                detectedLanguage: res.detectedLanguage,
              },
              messages: [...prev.messages, res.userMessage, res.assistantMessage],
            }
          : prev
      );

      if (res.generatedDocument) {
        const newDoc = res.generatedDocument;
        setDocuments((prev) => [newDoc, ...prev.filter((d) => d.id !== newDoc.id)]);
        setSideTab('documents');
      } else if (
        canSubmitNewProposal &&
        Object.keys(res.draftPayload || {}).length > 0 &&
        res.readyForConfirmation
      ) {
        setSideTab('draft');
      }

      if (res.suggestedReplies?.length) {
        setSuggestedReplies(res.suggestedReplies);
      }
      setReadyForConfirmation(res.readyForConfirmation);
      if (ttsEnabled) {
        void speakMessage(res.assistantMessage.id, res.assistantMessage.content, res.detectedLanguage);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  };

  const handleGenerateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generatingDoc) return;
    setGeneratingDoc(true);
    setError(null);
    try {
      const res = await apiFetch<{ document: GeneratedDocumentDTO }>('/api/documents/generate', {
        method: 'POST',
        body: {
          templateKey: docTemplate,
          format: docFormat,
          language: docLang,
          projectId: docProjectId || null,
          recipientAuthority: docRecipient.trim() || null,
          customInstructions: docInstructions.trim() || null,
        },
      });
      setDocuments((prev) => [res.document, ...prev]);
      setShowDocPanel(false);
      setSideTab('documents');
      setPreviewDoc(res.document);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate document.');
    } finally {
      setGeneratingDoc(false);
    }
  };

  const handleDownloadDoc = async (docId: string, format: DocumentFormat, version: number) => {
    const key = `${docId}-${format}`;
    setDownloadingKey(key);
    setError(null);
    try {
      await apiDownloadFile(
        `/api/documents/${docId}/download?format=${format}`,
        `GramaVoice_Document_v${version}.${format.toLowerCase()}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not download ${format} file.`);
    } finally {
      setDownloadingKey(null);
    }
  };

  const openDocumentById = (docId: string) => {
    const found = documents.find((d) => d.id === docId);
    if (found) {
      setPreviewDoc(found);
      return;
    }
    // Refresh list if not loaded yet
    apiFetch<{ documents: GeneratedDocumentDTO[] }>('/api/documents')
      .then((res) => {
        setDocuments(res.documents || []);
        const matched = (res.documents || []).find((d) => d.id === docId);
        if (matched) setPreviewDoc(matched);
      })
      .catch(() => {
        setError('Could not open document preview.');
      });
  };

  const startBrowserSpeechRecognition = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setError('Voice recognition is not supported in this browser. Please type your message.');
      return;
    }

    const recognition = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      continuous: boolean;
      onstart: () => void;
      onend: () => void;
      onerror: (event: { error?: string }) => void;
      onresult: (event: {
        results: ArrayLike<{ isFinal?: boolean; 0: { transcript: string } }>;
      }) => void;
      start: () => void;
      stop: () => void;
    };

    speechRecognitionRef.current = recognition;
    recognition.lang = language === 'ta' ? 'ta-LK' : language === 'si' ? 'si-LK' : 'en-GB';
    recognition.interimResults = true;
    recognition.continuous = false;

    let finalTranscript = '';
    recognition.onstart = () => {
      setError(null);
      setListening(true);
    };
    recognition.onend = () => {
      speechRecognitionRef.current = null;
      setListening(false);
      if (finalTranscript.trim()) {
        void handleSend(finalTranscript.trim(), 'VOICE');
      }
    };
    recognition.onerror = (event) => {
      speechRecognitionRef.current = null;
      setListening(false);
      const code = event?.error || '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setError('Microphone permission was blocked by the browser. Allow microphone access in the address bar and try again.');
      } else if (code === 'no-speech') {
        setError('No speech was detected. Tap the microphone and speak clearly.');
      } else if (code === 'audio-capture') {
        setError('No microphone was found on this device. Please connect a microphone or type your message.');
      } else if (code === 'network') {
        setError('Browser speech service could not connect inside this preview. Please try again or type your message.');
      } else {
        setError('Could not capture voice audio. Please try again or type your message.');
      }
    };
    recognition.onresult = (event) => {
      let interim = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const part = res?.[0]?.transcript || '';
        if (res?.isFinal) {
          finalTranscript += `${part} `;
        } else {
          interim += part;
        }
      }
      const preview = `${finalTranscript}${interim}`.trim();
      if (preview) {
        setInput(preview);
      }
    };

    try {
      recognition.start();
    } catch {
      speechRecognitionRef.current = null;
      setListening(false);
      setError('Could not start voice capture. Please try again.');
    }
  };

  const handleVoiceInput = async () => {
    setError(null);

    // If currently recording via MediaRecorder, stop and transcribe now
    if (listening && mediaRecorderRef.current) {
      if (mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      return;
    }

    // If currently listening via browser SpeechRecognition, stop cleanly
    if (listening && speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      return;
    }

    if (transcribingVoice || sending) return;

    // Prefer MediaRecorder + server Gemini transcription (works in iframes + English/Tamil/Sinhala)
    if (
      geminiVoiceEnabled &&
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== 'undefined'
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;

        const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';

        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        mediaRecorderRef.current = recorder;
        recordedChunksRef.current = [];

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
          const chunks = recordedChunksRef.current;
          mediaRecorderRef.current = null;
          setListening(false);
          stopRecordingTracks();

          const blob = new Blob(chunks, { type: mimeType });
          if (blob.size < 400) {
            setError('Recording was too short. Tap the microphone, speak your message, then tap again to send.');
            return;
          }

          setTranscribingVoice(true);
          try {
            const base64Audio = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                const raw = typeof reader.result === 'string' ? reader.result : '';
                const commaIdx = raw.indexOf(',');
                resolve(commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw);
              };
              reader.onerror = () => reject(new Error('Could not read recorded audio.'));
              reader.readAsDataURL(blob);
            });

            const res = await apiFetch<{ transcript: string }>('/api/voice/transcribe', {
              method: 'POST',
              body: { audioBase64: base64Audio, mimeType, language },
            });

            const transcript = (res.transcript || '').trim();
            if (!transcript) {
              setError('No clear speech detected in the recording. Please speak closer to the microphone and try again.');
              return;
            }
            setInput(transcript);
            await handleSend(transcript, 'VOICE');
          } catch (err) {
            setError(
              err instanceof Error
                ? err.message
                : 'Could not transcribe voice recording. Please try again or type your message.'
            );
          } finally {
            setTranscribingVoice(false);
          }
        };

        recorder.start(250);
        setListening(true);
        setRecordingSeconds(0);
        recordingTimerRef.current = window.setInterval(() => {
          setRecordingSeconds((sec) => {
            if (sec >= 44 && mediaRecorderRef.current?.state === 'recording') {
              mediaRecorderRef.current.stop();
            }
            return sec + 1;
          });
        }, 1000);
        return;
      } catch (err) {
        stopRecordingTracks();
        const errName = (err as { name?: string })?.name || '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setError('Microphone permission was denied. Please allow microphone access in your browser bar and try again.');
          return;
        }
        if (errName === 'NotFoundError') {
          setError('No microphone detected on this device. Please type your message instead.');
          return;
        }
        // Fallback to browser SpeechRecognition if MediaRecorder fails for another reason
      }
    }

    startBrowserSpeechRecognition();
  };

  const handleShareLocation = () => {
    if (!navigator.geolocation) {
      setError('Location services are unavailable on this device.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(5);
        const lng = pos.coords.longitude.toFixed(5);
        void handleSend(`Shared GPS coordinates: ${lat}, ${lng}`, 'LOCATION', {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
      },
      () => {
        setError('Unable to access GPS location. You can type the street name or landmark instead.');
      },
      { timeout: 10000 }
    );
  };

  const handleConfirmSubmission = async (confirmNotDuplicate = false) => {
    if (!active || confirming) return;
    setConfirming(true);
    setError(null);
    try {
      const res = await apiFetch<{ project: { title: string } }>(
        `/api/conversations/${active.conversation.id}/confirm`,
        { method: 'POST', body: { confirmNotDuplicate } }
      );
      setDuplicateMatches([]);
      setConfirmSuccess(`Proposal "${res.project.title}" has been formally submitted to your Vaddara.`);
      setReadyForConfirmation(false);
      onProposalSubmitted();
      await loadWorkspace();
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        err.code === 'DUPLICATE_CONFIRMATION_REQUIRED' &&
        Array.isArray(err.data?.duplicates)
      ) {
        setDuplicateMatches(err.data.duplicates as PotentialDuplicateDTO[]);
        setSideTab('draft');
        setMobilePane('draft');
      } else {
        setError(err instanceof Error ? err.message : 'Could not confirm submission.');
      }
    } finally {
      setConfirming(false);
    }
  };

  const primaryRoleLabel = user.assignments[0]
    ? ROLE_LABELS[user.assignments[0].roleCode][language]
    : '';
  const scopeLabel =
    user.assignments
      .map((a) =>
        language === 'ta'
          ? a.geographicUnitNameTa || a.geographicUnitNameEn
          : language === 'si'
          ? a.geographicUnitNameSi || a.geographicUnitNameEn
          : a.geographicUnitNameEn
      )
      .filter(Boolean)
      .join(', ') || t.profile.systemWideAdminOnly;

  const draft = active?.conversation.draftPayload ?? {};
  const draftEntries = Object.entries(draft).filter(
    ([key, val]) => !key.startsWith('_') && val !== null && val !== undefined && val !== ''
  );
  const draftVerifiedPlaces = Array.isArray(draft._verifiedMapsSources)
    ? (draft._verifiedMapsSources as GroundingSourceDTO[])
    : [];
  const canConfirmManually =
    Boolean(draft.title) &&
    Boolean(draft.locationDescription) &&
    Boolean(draft.existingProblem) &&
    Boolean(draft.proposedSolution);

  if (loading) {
    return (
      <div className="rounded-xl border border-rose-200/80 bg-white p-6 text-sm text-slate-600 shadow-xs">
        {t.common.loading}
      </div>
    );
  }

  return (
    <>
      {/* Mobile Pane Switcher (keeps Chat full-height without scrolling past composer to reach Draft/Docs/Projects) */}
      <div className="mb-2 lg:hidden">
        <div
          className={`grid gap-1 rounded-xl bg-rose-100/70 p-1 ${
            canSubmitNewProposal ? 'grid-cols-4' : 'grid-cols-3'
          }`}
          role="tablist"
          aria-label="Workspace Views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'chat'}
            onClick={() => selectMobilePane('chat')}
            className={`min-h-[38px] truncate rounded-lg px-2 text-xs font-semibold transition-colors ${
              mobilePane === 'chat'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            {language === 'ta' ? 'உரையாடல்' : language === 'si' ? 'කතාබහ' : 'Chat'}
          </button>
          {canSubmitNewProposal && (
            <button
              type="button"
              role="tab"
              aria-selected={mobilePane === 'draft'}
              onClick={() => selectMobilePane('draft')}
              className={`min-h-[38px] truncate rounded-lg px-2 text-xs font-semibold transition-colors ${
                mobilePane === 'draft'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : readyForConfirmation || canConfirmManually
                  ? 'text-rose-800'
                  : 'text-slate-600'
              }`}
            >
              {t.chat.tabDraft}
              {draftEntries.length > 0 ? ` (${draftEntries.length})` : ''}
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'documents'}
            onClick={() => selectMobilePane('documents')}
            className={`min-h-[38px] truncate rounded-lg px-2 text-xs font-semibold transition-colors ${
              mobilePane === 'documents'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            {t.chat.tabDocuments} ({documents.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'projects'}
            onClick={() => selectMobilePane('projects')}
            className={`min-h-[38px] truncate rounded-lg px-2 text-xs font-semibold transition-colors ${
              mobilePane === 'projects'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            {t.chat.tabProjects} ({projects.length})
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6">
        {/* Main Universal Chat Workspace */}
        <section
          className={`${
            mobilePane === 'chat' ? 'flex' : 'hidden lg:flex'
          } h-[calc(100dvh-176px)] min-h-[420px] flex-col overflow-hidden rounded-xl border border-rose-200/80 border-t-4 border-t-rose-800 bg-white shadow-xs sm:h-[calc(100dvh-204px)] lg:col-span-8 lg:h-auto`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5 sm:px-6 sm:py-3.5">
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-slate-900 sm:text-base">
                {t.chat.heading}
              </h1>
              <p className="mt-0.5 truncate text-[11px] text-slate-500 sm:text-xs">
                {primaryRoleLabel} · {scopeLabel}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setShowDocPanel((v) => !v)}
                className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 sm:min-h-[40px] sm:gap-1.5 sm:px-3 ${
                  showDocPanel
                    ? 'border-rose-700 bg-rose-800 text-white'
                    : 'border-rose-200 bg-rose-50 text-rose-900 hover:bg-rose-100'
                }`}
              >
                <FileText className="h-4 w-4 shrink-0" />
                <span className="max-w-[96px] truncate sm:max-w-none">{t.chat.requestDocButton}</span>
                {showDocPanel ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
              </button>

              <button
                type="button"
                onClick={handleToggleAutoRead}
                aria-label={speakingMessageId ? 'Stop Reading' : t.chat.readAloud}
                className={`inline-flex min-h-[38px] min-w-[38px] items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:min-h-[40px] sm:px-3 ${
                  ttsEnabled || speakingMessageId
                    ? 'border-rose-300 bg-rose-50 text-rose-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {ttsEnabled || speakingMessageId ? (
                  <Volume2 className="h-4 w-4" />
                ) : (
                  <VolumeX className="h-4 w-4" />
                )}
                <span className="hidden sm:inline">
                  {speakingMessageId ? 'Stop Reading' : t.chat.readAloud}
                </span>
              </button>
            </div>
          </div>

          {/* Toggleable Structured Document Request Builder */}
          {showDocPanel && (
            <form
              onSubmit={handleGenerateDocument}
              className="space-y-3 border-b border-slate-200 bg-slate-50 px-4 py-4 sm:px-6"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.chat.templateLabel}
                  </label>
                  <select
                    value={docTemplate}
                    onChange={(e) => setDocTemplate(e.target.value as DocumentTemplateKey)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    {DOCUMENT_TEMPLATES_UI.map((tpl) => (
                      <option key={tpl.key} value={tpl.key}>
                        {tpl.labels[language]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.chat.formatLabel}
                  </label>
                  <div className="grid grid-cols-4 gap-1 rounded-lg border border-slate-300 bg-white p-1">
                    {(['PDF', 'DOCX', 'XLSX', 'CSV'] as DocumentFormat[]).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setDocFormat(fmt)}
                        className={`min-h-[34px] rounded-md text-xs font-semibold transition-colors ${
                          docFormat === fmt
                            ? 'bg-rose-800 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.chat.projectScopeLabel}
                  </label>
                  <select
                    value={docProjectId}
                    onChange={(e) => setDocProjectId(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="">{t.chat.allScopedProjects} ({projects.length})</option>
                    {projects.map((p) => {
                      const vName =
                        language === 'ta'
                          ? p.vaddaraNameTa || p.vaddaraNameEn
                          : language === 'si'
                          ? p.vaddaraNameSi || p.vaddaraNameEn
                          : p.vaddaraNameEn;
                      return (
                        <option key={p.id} value={p.id}>
                          {p.title} — {vName} ({labelOf(STATUS_LABELS, p.status, language)})
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.chat.docLangLabel}
                  </label>
                  <select
                    value={docLang}
                    onChange={(e) => setDocLang(e.target.value as LanguageCode)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  >
                    <option value="en">English</option>
                    <option value="ta">தமிழ் (Tamil)</option>
                    <option value="si">සිංහල (Sinhala)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.chat.recipientLabel}
                  </label>
                  <input
                    type="text"
                    value={docRecipient}
                    onChange={(e) => setDocRecipient(e.target.value)}
                    placeholder={t.chat.recipientPlaceholder}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {t.chat.instructionsLabel}
                  </label>
                  <input
                    type="text"
                    value={docInstructions}
                    onChange={(e) => setDocInstructions(e.target.value)}
                    placeholder={t.chat.instructionsPlaceholder}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs text-slate-500">
                  Generated strictly from authorized database records. Missing fields are always disclosed.
                </span>
                <button
                  type="submit"
                  disabled={generatingDoc}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-rose-800 px-4 text-xs font-semibold text-white hover:bg-rose-900 disabled:opacity-50"
                >
                  <FileText className="h-4 w-4" />
                  {generatingDoc ? t.chat.generatingDoc : `${t.chat.generateDoc} (${docFormat})`}
                </button>
              </div>
            </form>
          )}

          {/* Message Thread */}
          <div className="flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-3 py-4 sm:space-y-4 sm:px-6 sm:py-5 lg:max-h-[56vh] lg:min-h-[320px]">
            {active?.messages.map((msg) => {
              const isUser = msg.sender === 'USER';
              const inlineDoc = msg.extractedDelta?.generatedDocument;
              const recTab = msg.extractedDelta?.recommendedTab;
              const canOpenRecTab =
                typeof recTab === 'string' && user.authorizedNavigation.includes(recTab);

              return (
                <div key={msg.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[78%] ${
                      isUser
                        ? 'bg-rose-800 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-900'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.content}</p>

                    {/* Inline Generated Document Card inside assistant turn */}
                    {!isUser && inlineDoc && (
                      <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3.5 text-slate-900">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900">
                              {inlineDoc.title}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                              v{inlineDoc.version} · {inlineDoc.format} ·{' '}
                              {inlineDoc.language.toUpperCase()}
                              {inlineDoc.missingFields?.length
                                ? ` · ${inlineDoc.missingFields.length} missing item${
                                    inlineDoc.missingFields.length === 1 ? '' : 's'
                                  } noted`
                                : ''}
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDocumentById(inlineDoc.id)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-md bg-slate-900 px-2.5 text-xs font-medium text-white hover:bg-slate-800"
                          >
                            {t.chat.previewEdit}
                          </button>
                          {(['PDF', 'DOCX', 'XLSX'] as DocumentFormat[]).map((fmt) => {
                            const isPrimary = inlineDoc.format === fmt;
                            const dlKey = `${inlineDoc.id}-${fmt}`;
                            return (
                              <button
                                key={fmt}
                                type="button"
                                disabled={downloadingKey !== null}
                                onClick={() =>
                                  handleDownloadDoc(inlineDoc.id, fmt, inlineDoc.version)
                                }
                                className={`inline-flex min-h-[36px] items-center gap-1 rounded-md border px-2.5 text-xs font-semibold transition-colors ${
                                  isPrimary
                                    ? 'border-rose-700 bg-rose-800 text-white hover:bg-rose-900'
                                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                <Download className="h-3 w-3" />
                                {downloadingKey === dlKey ? '...' : fmt}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Seamless Verified Place & Reference Links from behind-the-scenes Maps/Search grounding */}
                    {!isUser &&
                      Array.isArray(msg.extractedDelta?.groundingSources) &&
                      msg.extractedDelta.groundingSources.length > 0 && (() => {
                        const sources = msg.extractedDelta.groundingSources as GroundingSourceDTO[];
                        const hasMaps = sources.some((s) => s.type === 'maps');
                        const hasWeb = sources.some((s) => s.type === 'web');
                        const heading =
                          hasMaps && hasWeb
                            ? language === 'ta'
                              ? 'சரிபார்க்கப்பட்ட இடங்கள் & ஆதாரங்கள்'
                              : language === 'si'
                              ? 'තහවුරු කළ ස්ථාන සහ මූලාශ්‍ර'
                              : 'Verified Places & References'
                            : hasMaps
                            ? language === 'ta'
                              ? 'Google Maps இட இணைப்புகள்'
                              : language === 'si'
                              ? 'Google Maps ස්ථාන සබැඳි'
                              : 'Google Maps Verified Places'
                            : language === 'ta'
                            ? 'தொடர்புடைய இணைய ஆதாரங்கள்'
                            : language === 'si'
                            ? 'අදාළ වෙබ් මූලාශ්‍ර'
                            : 'Reference Sources';

                        return (
                          <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                              {hasMaps ? (
                                <MapPin className="h-3.5 w-3.5 text-rose-700" />
                              ) : (
                                <Globe className="h-3.5 w-3.5 text-sky-700" />
                              )}
                              <span>{heading}</span>
                            </div>
                            <ul className="space-y-1.5">
                              {sources.map((src) => (
                                <li
                                  key={src.uri}
                                  className="rounded-md border border-slate-100 bg-slate-50/70 px-2.5 py-1.5"
                                >
                                  <a
                                    href={src.uri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 font-medium text-rose-800 hover:text-rose-950 hover:underline"
                                  >
                                    {src.type === 'maps' ? (
                                      <MapPin className="h-3 w-3 shrink-0" />
                                    ) : (
                                      <Globe className="h-3 w-3 shrink-0" />
                                    )}
                                    <span>{src.title}</span>
                                    <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
                                  </a>
                                  {src.snippets && src.snippets.length > 0 && (
                                    <div className="mt-1 space-y-0.5 pl-4 text-[11px] text-slate-600">
                                      {src.snippets.map((sn, i) => (
                                        <p key={i} className="italic">
                                          “{sn}”
                                        </p>
                                      ))}
                                    </div>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        );
                      })()}

                    {/* Optional direct navigation link when AI guides user to an authorized governance screen */}
                    {!isUser && canOpenRecTab && recTab !== 'chat' && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          onClick={() => onNavigate(recTab)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:border-rose-300 hover:text-rose-900"
                        >
                          <span>
                            Open{' '}
                            {t.nav[recTab as keyof typeof t.nav] || recTab}
                          </span>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    <div
                      className={`mt-2 flex items-center justify-between gap-3 font-mono text-[11px] tabular-nums ${
                        isUser ? 'text-rose-100' : 'text-slate-400'
                      }`}
                    >
                      <span>
                        {new Date(msg.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {!isUser && (
                        <button
                          type="button"
                          onClick={() =>
                            void speakMessage(
                              msg.id,
                              msg.content,
                              active?.conversation.detectedLanguage || language
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[11px] font-medium transition-colors ${
                            speakingMessageId === msg.id
                              ? 'bg-rose-100 text-rose-900'
                              : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900'
                          }`}
                        >
                          {speakingMessageId === msg.id ? (
                            <>
                              <Square className="h-3 w-3 fill-current" />
                              <span>Stop</span>
                            </>
                          ) : loadingTtsId === msg.id ? (
                            <span>Loading audio...</span>
                          ) : (
                            <>
                              <Volume2 className="h-3.5 w-3.5" />
                              <span>Read</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {sending && (
              <div className="flex justify-start">
                <div className="rounded-2xl border border-rose-200/70 bg-rose-50/40 px-4 py-3 text-sm text-slate-500">
                  Reviewing authorized records...
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {error && (
            <div className="mx-4 mb-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800 sm:mx-6">
              {error}
            </div>
          )}
          {confirmSuccess && (
            <div className="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900 sm:mx-6">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
              <span>{confirmSuccess}</span>
            </div>
          )}

          {/* Mobile Thumb-Zone Ready-to-Review Draft Banner */}
          {canSubmitNewProposal && (readyForConfirmation || canConfirmManually) && (
            <div className="flex items-center justify-between gap-2 border-t border-emerald-200 bg-emerald-50 px-3 py-2 lg:hidden">
              <div className="min-w-0 text-xs font-medium text-emerald-950">
                <span className="truncate block">
                  {language === 'ta'
                    ? 'திட்ட வரைவு சமர்ப்பிக்கத் தயார்'
                    : language === 'si'
                    ? 'යෝජනා කෙටුම්පත ඉදිරිපත් කිරීමට සූදානම්'
                    : 'Proposal draft ready to review'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => selectMobilePane('draft')}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white"
              >
                <span>{t.chat.tabDraft}</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Quick Suggested Prompts (horizontal scroll strip on mobile, wrapped on sm+) */}
          {suggestedReplies.length > 0 && (
            <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto border-t border-slate-100 px-3 py-2 sm:flex-wrap sm:gap-2 sm:px-6 sm:py-2.5">
              {suggestedReplies.map((reply) => (
                <button
                  key={reply}
                  type="button"
                  disabled={sending}
                  onClick={() => handleSend(reply)}
                  className="min-h-[36px] max-w-[260px] shrink-0 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-900 sm:min-h-[38px] sm:max-w-none sm:whitespace-normal"
                >
                  {reply}
                </button>
              ))}
            </div>
          )}

          {/* Unified Composer (Voice, Live Conversation, GPS Location, Text) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex items-center gap-1.5 border-t border-slate-200 p-2.5 sm:gap-2 sm:px-6 sm:py-4"
          >
            <button
              type="button"
              onClick={() => void handleVoiceInput()}
              disabled={transcribingVoice || sending}
              aria-label={listening ? 'Stop recording' : t.chat.voice}
              title={listening ? 'Tap to stop recording and send' : t.chat.voice}
              className={`flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 rounded-lg border px-2 transition-colors disabled:opacity-50 sm:px-2.5 ${
                listening
                  ? 'border-rose-600 bg-rose-800 text-white'
                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              {listening && recordingSeconds > 0 && (
                <span className="font-mono text-xs tabular-nums">
                  0:{String(recordingSeconds).padStart(2, '0')}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                stopAllPlayback();
                setLiveVoiceOpen(true);
              }}
              disabled={sending}
              aria-label={
                language === 'ta'
                  ? 'நேரடி குரல் உரையாடல்'
                  : language === 'si'
                  ? 'සජීවී හඬ සංවාදය'
                  : 'Live voice conversation'
              }
              title={
                language === 'ta'
                  ? 'இயல்பான குரல் உரையாடல் மூலம் திட்ட விவரங்களைச் சொல்லுங்கள்'
                  : language === 'si'
                  ? 'සජීවී හඬ සංවාදයෙන් ව්‍යාපෘති විස්තර කියන්න'
                  : 'Speak naturally in real time to fill project details'
              }
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-emerald-700 transition-colors hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-50"
            >
              <AudioLines className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={handleShareLocation}
              aria-label={t.chat.shareLocation}
              title={t.chat.shareLocation}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 transition-colors hover:bg-slate-50"
            >
              <MapPin className="h-5 w-5" />
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                transcribingVoice
                  ? 'Transcribing voice...'
                  : listening
                  ? 'Recording... tap mic to send'
                  : t.chat.placeholder
              }
              className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-700/20 sm:px-3.5"
            />

            <button
              type="submit"
              disabled={sending || transcribingVoice || !input.trim()}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-800 px-3 text-sm font-medium text-white transition-colors hover:bg-rose-900 disabled:opacity-50 whitespace-nowrap sm:px-4"
            >
              <Send className="h-4 w-4" />
              <span className="hidden sm:inline">{t.chat.send}</span>
            </button>
          </form>

          <div className="border-t border-slate-100 px-3 py-1.5 text-[10px] text-slate-500 sm:px-6 sm:py-2 sm:text-[11px]">
            {t.chat.aiNotice}
          </div>
        </section>

        {/* Right Companion Panel: Generated Documents, Projects in Scope, and Proposal Draft */}
        <aside
          className={`${
            mobilePane !== 'chat' ? 'flex' : 'hidden lg:flex'
          } flex-col rounded-xl border border-rose-200/80 bg-white shadow-xs lg:col-span-4`}
        >
          <div className="hidden border-b border-slate-200 p-3 lg:block">
            <div
              className={`grid gap-1 rounded-lg bg-slate-100 p-1 ${
                canSubmitNewProposal ? 'grid-cols-3' : 'grid-cols-2'
              }`}
            >
              <button
                type="button"
                onClick={() => setSideTab('documents')}
                className={`min-h-[38px] rounded-md px-2 text-xs font-semibold transition-colors ${
                  sideTab === 'documents'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.chat.tabDocuments} ({documents.length})
              </button>
              <button
                type="button"
                onClick={() => setSideTab('projects')}
                className={`min-h-[38px] rounded-md px-2 text-xs font-semibold transition-colors ${
                  sideTab === 'projects'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.chat.tabProjects} ({projects.length})
              </button>
              {canSubmitNewProposal && (
                <button
                  type="button"
                  onClick={() => setSideTab('draft')}
                  className={`min-h-[38px] rounded-md px-2 text-xs font-semibold transition-colors ${
                    sideTab === 'draft'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.chat.tabDraft}
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain p-3.5 sm:p-4 lg:max-h-[64vh]">
            {/* TAB 1: GENERATED DOCUMENTS */}
            {sideTab === 'documents' && (
              <div className="space-y-3">
                {documents.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
                    {t.chat.noDocumentsYet}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {documents.map((doc) => (
                      <div key={doc.id} className="py-3 first:pt-0">
                        <div className="text-sm font-medium text-slate-900">{doc.title}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                          v{doc.version} · {doc.format} · {doc.language.toUpperCase()} ·{' '}
                          {new Date(doc.createdAt).toLocaleDateString()}
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(doc)}
                            className="inline-flex min-h-[34px] items-center rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                          >
                            {t.chat.previewEdit}
                          </button>
                          <button
                            type="button"
                            disabled={downloadingKey !== null}
                            onClick={() => handleDownloadDoc(doc.id, 'PDF', doc.version)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 hover:border-rose-300 hover:text-rose-900"
                          >
                            <Download className="h-3 w-3" />
                            PDF
                          </button>
                          <button
                            type="button"
                            disabled={downloadingKey !== null}
                            onClick={() => handleDownloadDoc(doc.id, 'DOCX', doc.version)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 hover:border-blue-300 hover:text-blue-900"
                          >
                            <FileText className="h-3 w-3" />
                            DOCX
                          </button>
                          <button
                            type="button"
                            disabled={downloadingKey !== null}
                            onClick={() => handleDownloadDoc(doc.id, 'XLSX', doc.version)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 hover:border-emerald-300 hover:text-emerald-900"
                          >
                            <FileSpreadsheet className="h-3 w-3" />
                            XLSX
                          </button>
                          <button
                            type="button"
                            disabled={downloadingKey !== null}
                            onClick={() => handleDownloadDoc(doc.id, 'CSV', doc.version)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 hover:border-slate-400 hover:text-slate-900"
                          >
                            <FileSpreadsheet className="h-3 w-3" />
                            CSV
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: AUTHORIZED PROJECTS IN SCOPE (1-CLICK ASK AI OR REQUEST DOC) */}
            {sideTab === 'projects' && (
              <div className="space-y-2">
                {projects.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                    {t.dashboard.noProposals}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {projects.map((p) => {
                      const pickGeoName = (
                        en: string | null | undefined,
                        ta: string | null | undefined,
                        si: string | null | undefined
                      ) => (language === 'ta' ? ta || en : language === 'si' ? si || en : en);
                      const vaddaraDisplay = pickGeoName(
                        p.vaddaraNameEn,
                        p.vaddaraNameTa,
                        p.vaddaraNameSi
                      );
                      const addrSummary = [
                        vaddaraDisplay,
                        p.gsDivision ? `${t.address.gsDivision}: ${p.gsDivision}` : null,
                        pickGeoName(p.dsDivisionNameEn, p.dsDivisionNameTa, p.dsDivisionNameSi),
                        pickGeoName(p.districtNameEn, p.districtNameTa, p.districtNameSi),
                        pickGeoName(p.provinceNameEn, p.provinceNameTa, p.provinceNameSi),
                      ]
                        .filter(Boolean)
                        .join(' · ');

                      const askPrompt =
                        language === 'ta'
                          ? `"${p.title}" (${vaddaraDisplay}) திட்டத்தின் தற்போதைய நிலை, முகவரி விவரங்கள், சமூக முன்னுரிமை, தயார்நிலை மற்றும் அனுமான செலவு விவரங்களை விளக்கவும்.`
                          : language === 'si'
                          ? `"${p.title}" (${vaddaraDisplay}) ව්‍යාපෘතියේ වත්මන් තත්ත්වය, ලිපින විස්තර, ප්‍රමුඛතාවය, සූදානම සහ ඇස්තමේන්තු විස්තර පැහැදිලි කරන්න.`
                          : `Explain the current status, address details, community priority, proposal readiness, and indicative cost details for "${p.title}" in ${vaddaraDisplay}.`;

                      return (
                        <div key={p.id} className="py-3 first:pt-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-900">{p.title}</div>
                              <div className="mt-0.5 text-xs text-slate-500">
                                {labelOf(STATUS_LABELS, p.status, language)}
                                {p.latestPriority
                                  ? ` · ${labelOf(
                                      PRIORITY_LABELS,
                                      p.latestPriority.communityPriority,
                                      language
                                    )}`
                                  : ''}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500">{addrSummary}</div>
                            </div>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={sending}
                              onClick={() => {
                                setMobilePane('chat');
                                void handleSend(askPrompt);
                              }}
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-900"
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
                              {t.chat.askAboutProject}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDocProjectId(p.id);
                                setDocTemplate('DEVELOPMENT_PROPOSAL');
                                setShowDocPanel(true);
                                setMobilePane('chat');
                              }}
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              <FolderKanban className="h-3.5 w-3.5" />
                              {t.chat.tabDocuments}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: PROPOSAL DRAFT (BOARD MEMBER / VADDARA PRESIDENT ONLY) */}
            {sideTab === 'draft' && canSubmitNewProposal && (
              <div>
                <h2 className="text-sm font-semibold text-slate-900">{t.chat.draftTitle}</h2>
                <p className="mt-1 text-xs text-slate-500">{t.chat.draftEmpty}</p>

                {/* Auto-linked Administrative Address Hierarchy */}
                {active?.scopeHierarchy && (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      {t.address.heading}
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                      <div>
                        <dt className="text-[11px] text-slate-500">{t.address.vaddaram}</dt>
                        <dd className="font-medium text-slate-900">
                          {(language === 'ta'
                            ? active.scopeHierarchy.vaddaraNameTa || active.scopeHierarchy.vaddaraNameEn
                            : language === 'si'
                            ? active.scopeHierarchy.vaddaraNameSi || active.scopeHierarchy.vaddaraNameEn
                            : active.scopeHierarchy.vaddaraNameEn) || t.address.notSpecified}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500">{t.address.gsDivision}</dt>
                        <dd className="font-medium text-slate-900">
                          {active.conversation.draftPayload?.gsDivision
                            ? String(active.conversation.draftPayload.gsDivision)
                            : t.address.notSpecified}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500">{t.address.dsDivision}</dt>
                        <dd className="font-medium text-slate-900">
                          {(language === 'ta'
                            ? active.scopeHierarchy.dsDivisionNameTa || active.scopeHierarchy.dsDivisionNameEn
                            : language === 'si'
                            ? active.scopeHierarchy.dsDivisionNameSi || active.scopeHierarchy.dsDivisionNameEn
                            : active.scopeHierarchy.dsDivisionNameEn) || t.address.notSpecified}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500">{t.address.district}</dt>
                        <dd className="font-medium text-slate-900">
                          {(language === 'ta'
                            ? active.scopeHierarchy.districtNameTa || active.scopeHierarchy.districtNameEn
                            : language === 'si'
                            ? active.scopeHierarchy.districtNameSi || active.scopeHierarchy.districtNameEn
                            : active.scopeHierarchy.districtNameEn) || t.address.notSpecified}
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-[11px] text-slate-500">{t.address.province}</dt>
                        <dd className="font-medium text-slate-900">
                          {(language === 'ta'
                            ? active.scopeHierarchy.provinceNameTa || active.scopeHierarchy.provinceNameEn
                            : language === 'si'
                            ? active.scopeHierarchy.provinceNameSi || active.scopeHierarchy.provinceNameEn
                            : active.scopeHierarchy.provinceNameEn) || t.address.notSpecified}
                        </dd>
                      </div>
                    </dl>
                    {draftVerifiedPlaces.length > 0 && (
                      <div className="mt-2.5 border-t border-slate-200/80 pt-2">
                        <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                          <MapPin className="h-3 w-3 text-rose-700" />
                          <span>
                            {language === 'ta'
                              ? 'Google Maps இட இணைப்புகள்'
                              : language === 'si'
                              ? 'Google Maps ස්ථාන සබැඳි'
                              : 'Verified Map References'}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {draftVerifiedPlaces.slice(0, 4).map((src) => (
                            <a
                              key={src.uri}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-900 hover:bg-rose-50"
                            >
                              <span>{src.title}</span>
                              <ExternalLink className="h-2.5 w-2.5 opacity-70" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {draftEntries.length === 0 ? (
                  <div className="mt-4 rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
                    {t.chat.draftEmpty}
                  </div>
                ) : (
                  <dl className="mt-4 divide-y divide-slate-100 text-sm">
                    {draftEntries.map(([key, value]) => {
                      const labelMap: Record<string, string> = {
                        title: t.projects.projectTitleLabel,
                        category: t.projects.categoryLabel,
                        projectType: t.projects.projectTypeLabel,
                        vaddaram: t.address.vaddaram,
                        gsDivision: t.address.gsDivision,
                        dsDivision: t.address.dsDivision,
                        district: t.address.district,
                        province: t.address.province,
                        locationDescription: t.address.streetLocation,
                        landmark: t.address.landmark,
                        existingProblem: t.projects.existingProblem,
                        proposedSolution: t.projects.proposedSolution,
                        beneficiaries: t.projects.beneficiaries,
                        affectedHouseholds: t.projects.householdsLabel,
                        communityPriority: t.projects.priorityLabel,
                      };
                      const displayVal =
                        key === 'category'
                          ? labelOf(CATEGORY_LABELS, String(value), language)
                          : key === 'communityPriority'
                          ? labelOf(PRIORITY_LABELS, String(value), language)
                          : String(value);
                      return (
                        <div key={key} className="py-2">
                          <dt className="text-xs font-medium text-slate-500">
                            {labelMap[key] || key}
                          </dt>
                          <dd className="mt-0.5 text-slate-900">{displayVal}</dd>
                        </div>
                      );
                    })}
                  </dl>
                )}

                {duplicateMatches.length > 0 && (
                  <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <div>
                        <h4 className="text-xs font-semibold text-amber-950">
                          {t.duplicateCheck.heading}
                        </h4>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900">
                          {t.duplicateCheck.subtitle}
                        </p>
                      </div>
                    </div>
                    <div className="space-y-2">
                      {duplicateMatches.map((m) => (
                        <div
                          key={m.id}
                          className="rounded-lg border border-amber-200 bg-white p-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-semibold text-slate-900">{m.title}</span>
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                              {m.similarityScore}
                              {t.duplicateCheck.similaritySuffix}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-600">
                            {m.locationDescription}
                            {m.gsDivision ? ` · ${t.address.gsDivision}: ${m.gsDivision}` : ''}
                          </p>
                          <p className="mt-1 text-[11px] text-amber-900">{m.reason}</p>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-col gap-2 pt-1">
                      <button
                        type="button"
                        disabled={confirming}
                        onClick={() => handleConfirmSubmission(true)}
                        className="min-h-[42px] w-full rounded-lg bg-amber-700 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                      >
                        {confirming ? t.duplicateCheck.submitting : t.duplicateCheck.confirmSeparate}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDuplicateMatches([]);
                          onNavigate('projects');
                        }}
                        className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {t.duplicateCheck.viewInProjects}
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-5 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    disabled={confirming || (!readyForConfirmation && !canConfirmManually)}
                    onClick={() => handleConfirmSubmission(false)}
                    className="min-h-[46px] w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                  >
                    {confirming ? t.projects.submittingChange : t.chat.confirmSubmit}
                  </button>
                  <p className="mt-2 text-xs text-slate-500">
                    Requires title, location, existing problem, and proposed solution before submission.
                  </p>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {previewDoc && (
        <DocumentPreviewModal
          document={previewDoc}
          language={language}
          onClose={() => setPreviewDoc(null)}
          onRevised={(revisedDoc) => {
            setDocuments((prev) => [revisedDoc, ...prev]);
            setPreviewDoc(revisedDoc);
          }}
        />
      )}

      {liveVoiceOpen && (
        <LiveVoicePanel
          language={active?.conversation.detectedLanguage || language}
          scopeLabel={scopeLabel}
          currentDraft={draft}
          onClose={() => setLiveVoiceOpen(false)}
          onSendTranscriptToChat={(summaryText) => {
            void handleSend(summaryText, 'VOICE');
          }}
        />
      )}
    </>
  );
};
