export type TTAVoiceAction =
  | "wait"
  | "ignore"
  | "dispatch"
  | "interrupt_and_replace"
  | "stop"
  | "undo"
  | "end_session";

export type TTAVoiceDecision = {
  action: TTAVoiceAction;
  confidence: number;
  probabilities?: Record<string, number>;
  readiness?: number;
  model?: string;
  latencyMs?: number;
};

export type TTAVoiceGatekeeperInput = {
  /** Unconsumed finalized transcript accumulated since the last dispatch/ignore */
  buffer: string;
  /** Milliseconds elapsed since speech last stopped */
  silenceMs: number;
  generation:
    | { status: "idle" }
    | { status: "generating"; prompt: string; elapsedMs: number };
  recentPrompts: string[];
  canvasLabels: string[];
  selectedLabels: string[];
  /** Optional trailing WAV audio clip (base64, no data URL prefix) */
  audioWavBase64?: string;
};

export interface TTAVoiceGatekeeper {
  decide(
    input: TTAVoiceGatekeeperInput,
    signal: AbortSignal,
  ): Promise<TTAVoiceDecision>;
}

export type TTAVoiceTranscriptEvent =
  | { type: "ready" }
  | { type: "interim"; text: string }
  | { type: "final"; text: string }
  /** Replaces the entire unconsumed finalized buffer (used by cumulative STT streams) */
  | { type: "replace"; text: string }
  | { type: "speech_start" }
  | { type: "speech_end" }
  | { type: "error"; message: string }
  | { type: "closed" };

export interface TTAVoiceTranscriberSession {
  sendAudio(pcm16: Int16Array): void;
  /** Signals a pause in mic audio so the server flushes buffered audio immediately */
  endAudioStream?(): void;
  /** Advances the transcriber's consumed cursor for cumulative STT sessions */
  consumeTurn?(consumedText: string): void;
  close(): void;
}

export interface TTAVoiceTranscriber {
  /**
   * Whether the transcriber needs PCM audio captured from the microphone.
   * False for browser-native SpeechRecognition or scripted mocks.
   */
  readonly needsAudioStream: boolean;
  connect(
    callbacks: {
      onEvent: (event: TTAVoiceTranscriptEvent) => void;
    },
    signal: AbortSignal,
    ownerWindow: Window,
  ): Promise<TTAVoiceTranscriberSession>;
}

export type TTAVoiceTimings = {
  /** Pause before evaluating buffer when TTA is idle (ms) */
  idlePauseMs: number;
  /** Second-chance pause after a `wait` decision when TTA is idle (ms) */
  secondChanceSilenceMs: number;
  /** Silence duration after which a stale `wait` buffer is discarded (ms) */
  staleBufferMs: number;
  /** Brief grace pulse before dispatching an idle turn; cancelled if speech resumes (ms) */
  commitGraceMs: number;
  /** Shorter pause before checking for an interrupt while TTA is generating (ms) */
  generatingPauseMs: number;
  /** Interval for checking continuous speech for interrupts while generating (ms) */
  generatingSpeechCheckMs: number;
};

export type TTAVoiceThresholds = {
  /** Min confidence for immediate idle dispatch at `idlePauseMs` */
  idleDispatchConfidence: number;
  /** Min confidence for idle dispatch on the second-chance pause (`secondChanceSilenceMs`) */
  secondChanceDispatchConfidence: number;
  /** Min confidence to abort + replace an in-flight TTA generation */
  interruptConfidence: number;
  /** Min confidence to stop an in-flight TTA generation */
  stopConfidence: number;
  /** Min confidence to undo the latest TTA turn */
  undoConfidence: number;
  /** Min confidence to discard buffered speech as chatter */
  ignoreConfidence: number;
  /** Min confidence to end the voice session */
  endSessionConfidence: number;
};

export type TTAVoiceConfig = {
  transcriber: TTAVoiceTranscriber;
  gatekeeper: TTAVoiceGatekeeper;
  timings?: Partial<TTAVoiceTimings>;
  thresholds?: Partial<TTAVoiceThresholds>;
  /** Attach trailing ~4s WAV audio to gatekeeper calls for prosody-aware decisions */
  includeAudioInGatekeeper?: boolean;
};

export type TTAVoiceStatus =
  | "off"
  | "connecting"
  | "listening"
  | "evaluating"
  | "committing"
  | "error";

export type TTAVoiceState = {
  status: TTAVoiceStatus;
  muted: boolean;
  speaking: boolean;
  /** Normalized mic energy 0..1 */
  audioLevel: number;
  /** Finalized, unconsumed transcript waiting in the staging buffer */
  buffer: string;
  /** Live partial transcript currently being spoken */
  interim: string;
  /** True when user has spoken additive follow-ups queued behind an active generation */
  queuedForNextTurn: boolean;
  lastDecision: {
    action: TTAVoiceAction;
    confidence: number;
    latencyMs?: number;
    at: number;
  } | null;
  /** Transient goodbye message shown while the stop animation dies down */
  goodbye: string | null;
  error: string | null;
};

export const DEFAULT_VOICE_TIMINGS: TTAVoiceTimings = {
  idlePauseMs: 450,
  secondChanceSilenceMs: 1300,
  staleBufferMs: 5_000,
  commitGraceMs: 250,
  generatingPauseMs: 350,
  generatingSpeechCheckMs: 1500,
};

export const DEFAULT_VOICE_THRESHOLDS: TTAVoiceThresholds = {
  idleDispatchConfidence: 0.62,
  secondChanceDispatchConfidence: 0.55,
  interruptConfidence: 0.8,
  stopConfidence: 0.8,
  undoConfidence: 0.82,
  ignoreConfidence: 0.65,
  endSessionConfidence: 0.72,
};
