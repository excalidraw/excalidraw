export type TTAVoiceAction =
  | "wait"
  | "ignore"
  | "dispatch"
  | "interrupt_and_replace"
  /** the speech is the rest of the prompt that was just sent */
  | "continue"
  | "stop"
  | "undo"
  | "end_session";

export type TTAVoiceClientAction =
  | TTAVoiceAction
  | "expired"
  | "superseded"
  | "cleared"
  | "manual_dispatch";

export type TTAVoiceSessionUsage = {
  sessionId: string;
  audioMs: number;
  tokensIn: number;
  tokensOut: number;
  estimatedTokens: boolean;
  status: "closed" | "connection_error";
  actions: Partial<Record<TTAVoiceClientAction, number>>;
};

export type TTAVoiceDecision = {
  action: TTAVoiceAction;
  confidence: number;
  probabilities?: Record<string, number>;
  /** how complete and actionable the speech is, 0 (unfinished) to 1 (ready) */
  readiness?: number;
  /**
   * When the speech may continue a prompt (one running, or just sent): how
   * finished that prompt and the speech are, read as one sentence, 0..1
   */
  sentenceReadiness?: number;
  /**
   * Which model the speech is for, should it be sent: the edit model (a
   * patch) or the generator. Given when the request said what is on the
   * canvas (`canvasCounts`); passed on with the prompt, so the server asks
   * no router of its own.
   */
  route?: { route: "patch" | "generate"; generate: number };
  model?: string;
  latencyMs?: number;
};

export type TTAVoiceGatekeeperInput = {
  /** Unconsumed finalized transcript accumulated since the last dispatch/ignore */
  buffer: string;
  /** Milliseconds elapsed since speech last stopped */
  silenceMs: number;
  generation:
    | {
        status: "idle";
        /** the prompt sent a moment ago, when the speech began right after
         * it: it may be the rest of that sentence */
        lastPrompt?: string;
        lastPromptAgoMs?: number;
      }
    | { status: "generating"; prompt: string; elapsedMs: number };
  recentPrompts: string[];
  /** what came of the last of them, when it wasn't a change to the canvas:
   * nothing needed changing, or it failed */
  lastResult?: "unchanged" | "failed";
  /** the text in the active chat's drawing (labels of shapes, text elements) */
  canvasLabels: string[];
  /** how much is in that drawing, and what of it is selected: with these the
   * decision also says which model the speech is for (`route`) */
  canvasCounts?: {
    shapes: number;
    arrows: number;
    texts: number;
    frames: number;
    others: number;
  };
  selectedLabels?: string[];
  /** what goes along with the next prompt (images in the input, the start
   * of the data attached to the chat): the speech may refer to it */
  attached?: {
    images?: number;
    data?: { name?: string; chars: number; preview: string }[];
  };
  /** Optional trailing WAV audio clip (base64, no data URL prefix) */
  audioWavBase64?: string;
  /**
   * Names the decision, so the server can log it under the name the client
   * shows: the active chat, the transcription session and the utterance
   * (`v<n>`, see `TTAVoiceLogEntry`). Not content.
   */
  ref?: { chatId?: string; sessionId?: string; slug?: string };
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
  /** the server is about to end the session (the controller reconnects) */
  | { type: "expiring" }
  | { type: "error"; message: string }
  | { type: "closed" };

export interface TTAVoiceTranscriberSession {
  /** the server's id of the session (the one its usage is reported under) */
  readonly sessionId?: string;
  recordAction?(action: TTAVoiceClientAction): void;
  sendAudio(pcm16: Int16Array): void;
  /** Signals a pause in mic audio so the server flushes buffered audio immediately */
  endAudioStream?(): void;
  /**
   * The controller acted on (or discarded) the leading `consumedText` of what
   * the session reported. A session that tracks the unconsumed speech itself
   * returns what is left of it.
   */
  consumeTurn?(
    consumedText: string,
  ): { buffer: string; interim: string } | void;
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
  /** Voice mode ends after this long without speech or a generation (ms; 0 = never) */
  idleTimeoutMs: number;
  /** Speech that begins within this long of a prompt being sent may be the rest of it (ms) */
  continuationWindowMs: number;
};

export type TTAVoiceThresholds = {
  /** Min confidence for immediate idle dispatch at `idlePauseMs` */
  idleDispatchConfidence: number;
  /** Min confidence for idle dispatch on the second-chance pause (`secondChanceSilenceMs`) */
  secondChanceDispatchConfidence: number;
  /** Min confidence to abort + replace an in-flight TTA generation */
  interruptConfidence: number;
  /** Min confidence to send the speech together with the prompt it continues */
  continueConfidence: number;
  /** Min `sentenceReadiness` (0..1) to send a continued sentence before the second-chance pause */
  sentenceReadyToContinue: number;
  /** Min confidence to stop an in-flight TTA generation */
  stopConfidence: number;
  /** Min confidence to undo the latest TTA turn */
  undoConfidence: number;
  /** Min confidence to discard buffered speech as chatter */
  ignoreConfidence: number;
  /** Min confidence to end the voice session */
  endSessionConfidence: number;
  /** Min `readiness` (0..1) for the second-chance pause to send speech the gatekeeper would still wait on */
  readyToDispatch: number;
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

export type TTAVoiceErrorCode =
  /** the user or the browser refused the microphone */
  | "mic_denied"
  /** no usable microphone, or the browser can't capture one */
  | "mic_unavailable"
  /** the microphone went away mid-session (unplugged, permission revoked) */
  | "mic_lost"
  /** the transcription connection failed and reconnecting didn't help */
  | "connection"
  /** the gatekeeper can't be reached; the speech stays in the buffer */
  | "gatekeeper"
  /** TTA refused the prompt (quota, a chat still loading…); the speech stays in the buffer */
  | "send_failed";

export type TTAVoiceError = {
  code: TTAVoiceErrorCode;
  /** the underlying message, for logs and dev builds (not localized) */
  detail?: string;
};

/** how many `tta.voice.goodbye.*` lines there are to pick from */
export const VOICE_GOODBYE_COUNT = 7;

export type TTAVoiceState = {
  status: TTAVoiceStatus;
  muted: boolean;
  speaking: boolean;
  /** the transcription connection dropped and is being re-established */
  reconnecting: boolean;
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
  /** Which goodbye line (0-based, of `VOICE_GOODBYE_COUNT`) shows while the stop animation dies down */
  goodbye: number | null;
  error: TTAVoiceError | null;
};

/** what became of an utterance, or is happening to it (development log) */
export type TTAVoiceLogOutcome =
  // still in the buffer
  /** the gatekeeper is being asked */
  | "evaluating"
  /** kept for more speech, or for the second-chance pause */
  | "waiting"
  /** kept behind the generation that is running */
  | "queued"
  /** about to be sent (the commit grace) */
  | "committing"
  /** the decision was dropped: more speech arrived meanwhile */
  | "superseded"
  /** the running generation was stopped for it; the rest of the correction
   * is awaited */
  | "interrupted"
  | "gatekeeper_error"
  | "send_failed"
  // gone from the buffer
  | "dispatched"
  /** sent in place of the generation it interrupted */
  | "replaced"
  | "manual_dispatch"
  | "ignored"
  | "stopped"
  | "undo"
  | "ended"
  | "expired"
  | "cleared";

export type TTAVoiceLogDecision = Pick<
  TTAVoiceDecision,
  "action" | "confidence" | "readiness" | "latencyMs"
>;

/**
 * One utterance in the development log: the speech pending in the buffer,
 * from its first evaluation until it leaves the buffer. Evaluated again
 * (after a `wait`, or once more was said), it stays the same entry.
 */
export type TTAVoiceLogEntry = {
  /** `v<n>`, counted in this browser; the gatekeeper gets it as `ref.slug` */
  slug: string;
  /** when the utterance was first evaluated */
  at: number;
  /** the chat it was said in; null while the chat doesn't exist yet (its
   * first prompt creates it) */
  chatId: string | null;
  /** the voice session it was said in */
  sessionId?: string;
  /** the speech as it was last evaluated (the buffer the gatekeeper got) */
  text: string;
  /** the gatekeeper's latest decision about it */
  decision?: TTAVoiceLogDecision;
  /** its decisions before that one, oldest first */
  earlier: readonly TTAVoiceLogDecision[];
  /** what the client did with it */
  outcome: TTAVoiceLogOutcome;
  /** the turn it became, once sent (`t<n>` within its chat) */
  turn?: number;
  /** of a failure */
  detail?: string;
};

export const DEFAULT_VOICE_TIMINGS: TTAVoiceTimings = {
  idlePauseMs: 450,
  secondChanceSilenceMs: 1300,
  staleBufferMs: 5_000,
  commitGraceMs: 250,
  generatingPauseMs: 350,
  generatingSpeechCheckMs: 1500,
  idleTimeoutMs: 5 * 60_000,
  continuationWindowMs: 4000,
};

export const DEFAULT_VOICE_THRESHOLDS: TTAVoiceThresholds = {
  idleDispatchConfidence: 0.62,
  secondChanceDispatchConfidence: 0.55,
  interruptConfidence: 0.8,
  continueConfidence: 0.7,
  sentenceReadyToContinue: 0.7,
  stopConfidence: 0.8,
  undoConfidence: 0.82,
  ignoreConfidence: 0.65,
  endSessionConfidence: 0.72,
  readyToDispatch: 0.85,
};
