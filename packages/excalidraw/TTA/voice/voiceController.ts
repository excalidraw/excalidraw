import { getTurnNumber } from "../core/controller";

import { startAudioCapture } from "./audio";
import {
  DEFAULT_VOICE_THRESHOLDS,
  DEFAULT_VOICE_TIMINGS,
  VOICE_GOODBYE_COUNT,
} from "./types";
import { TTAVoiceLog } from "./voiceLog";

import type { TTAController } from "../core/controller";
import type { TTAUnsentReason } from "../core/types";
import type { AudioCaptureHandle } from "./audio";
import type {
  TTAVoiceAction,
  TTAVoiceClientAction,
  TTAVoiceConfig,
  TTAVoiceDecision,
  TTAVoiceError,
  TTAVoiceState,
  TTAVoiceThresholds,
  TTAVoiceTimings,
  TTAVoiceTranscriberSession,
  TTAVoiceTranscriptEvent,
} from "./types";

const INITIAL_STATE: TTAVoiceState = {
  status: "off",
  muted: false,
  speaking: false,
  reconnecting: false,
  buffer: "",
  interim: "",
  queuedForNextTurn: false,
  lastDecision: null,
  goodbye: null,
  error: null,
};

const GOODBYE_DURATION_MS = 1250;

const HIGH_CONFIDENCE_IMMEDIATE_DISPATCH = 0.85;
/** Max ~10s (100 × 100ms) of PCM buffered while there is no session to send it to */
const MAX_PRECONNECT_CHUNKS = 100;

/** waits before each attempt to get the transcription connection back */
const RECONNECT_BACKOFF_MS = [0, 1000, 3000];
/** a connection that needs re-establishing this often isn't worth keeping */
const MAX_RECONNECTS = 3;
const RECONNECT_WINDOW_MS = 60_000;

/** waits before a failed gatekeeper call is retried for the same speech */
const GATEKEEPER_RETRY_DELAYS_MS = [1500, 4000];

/**
 * The mic's voice detection counts as "the user is speaking" only this long
 * without any new transcript: past it, it is hearing noise, and nothing may
 * wait on it any longer.
 */
const VAD_TRUST_MS = 4000;
const SPEAKING_RECHECK_MS = 500;

const appendTranscript = (current: string, chunk: string) => {
  const cleaned = chunk.trim();
  if (!cleaned) {
    return current;
  }
  return current ? `${current} ${cleaned}` : cleaned;
};

const getErrorDetail = (error: unknown) =>
  error instanceof Error ? error.message : undefined;

const toStartError = (error: unknown): TTAVoiceError => {
  const name = (error as { name?: string } | null)?.name;
  const detail = getErrorDetail(error);
  if (name === "NotAllowedError" || name === "SecurityError") {
    return { code: "mic_denied", detail };
  }
  if (
    name === "NotFoundError" ||
    name === "NotReadableError" ||
    name === "OverconstrainedError" ||
    name === "MicUnavailableError"
  ) {
    return { code: "mic_unavailable", detail };
  }
  return { code: "connection", detail };
};

/**
 * Merges an interrupted in-flight prompt with the user's spoken correction.
 * Necessary because `TTAController.stop()` rolls the follow-up base back to the
 * last finished drawing (`getUnfinishedBase`), so sending only "make it vertical"
 * would lose the interrupted turn's subject.
 */
export const buildInterruptedPrompt = (
  inFlightPrompt: string,
  correction: string,
): string =>
  `Original request (interrupted): ${inFlightPrompt.trim()}\nUser correction: ${correction.trim()}`;

/** the pending speech an evaluation decides about, as it was when it started */
type Snapshot = {
  text: string;
  bufferLength: number;
  interimOnly: boolean;
  /** the part of `text` carried over from an earlier connection */
  carry: string;
  connection: number;
  epoch: number;
};

/**
 * Headless state machine for TTA Voice Mode.
 *
 * Streams microphone audio to a live STT session, buffers unconsumed speech,
 * and consults a fast decision gatekeeper (`gemini-decision-1`) on pauses to
 * decide when to wait, discard chatter, dispatch, undo, or interrupt-and-replace
 * an in-flight TTA generation.
 */
export class TTAVoiceController {
  private state: TTAVoiceState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();
  private level = 0;
  private readonly levelListeners = new Set<(level: number) => void>();
  private config: TTAVoiceConfig;
  private timings: TTAVoiceTimings;
  private thresholds: TTAVoiceThresholds;

  private sessionAbort: AbortController | null = null;
  private session: TTAVoiceTranscriberSession | null = null;
  /** bumped whenever the session changes hands, so a connection that was
   * replaced can't report into the one that replaced it */
  private connection = 0;
  private reconnecting = false;
  private reconnectedAt: number[] = [];
  /** speech still pending from before the connection was replaced (the new
   * session knows nothing of it); always the start of `state.buffer` */
  private carry = "";
  private audio: AudioCaptureHandle | null = null;
  private preConnectChunks: Int16Array[] = [];
  /** the audio of what is being said right now, to say again to a new
   * session should the connection drop mid-sentence (null: too long to) */
  private utteranceChunks: Int16Array[] | null = [];
  private evalAbort: AbortController | null = null;
  private unsubscribeTTA: (() => void) | null = null;
  private lastGeneration: { chatId: string; messageId: string } | null = null;
  /** generations voice mode stopped itself (to replace, undo or just stop
   * them): their end doesn't end voice mode the way the Stop button does */
  private ownStops = new Set<string>();
  /** the generation to take back once it has stopped ("undo" said mid-way) */
  private undoWhenStopped: string | null = null;
  /** the prompt of a generation interrupted while the user was still saying
   * what to do instead; the correction is sent together with it */
  private interruptedPrompt: string | null = null;
  /**
   * The prompt whose generation voice stopped because the user was still
   * saying the rest of it (`continue`). That turn must not stay stopped: what
   * the user says next is sent together with it once they finish, whatever
   * the gatekeeper makes of it — unless it's a command.
   */
  private awaitingRest: { prompt: string; text: string; at: number } | null =
    null;
  /**
   * The prompt voice sent last: what went to the model, and what the user
   * said. Speech that begins right after it may be the rest of the sentence
   * (the gatekeeper's `continue`), and is then sent together with it.
   */
  private lastSent: { prompt: string; text: string; at: number } | null = null;
  /** when the speech now pending began (null: none pending) */
  private pendingSince: number | null = null;
  private gatekeeperFailures = { epoch: -1, count: 0 };
  /** muted because the tab went to the background, not by the user */
  private autoMuted = false;
  /** names the utterances (`v<n>`); in development, what became of each */
  private readonly log = new TTAVoiceLog(() => ({
    chatId: this.tta.getSnapshot().activeChatId,
    sessionId: this.session?.sessionId,
  }));

  /**
   * Monotonic counter bumped ONLY when actual transcript text changes (never on
   * transient mic energy spikes), so ambient noise cannot discard a valid
   * gatekeeper decision or strand a buffered prompt.
   */
  private transcriptEpoch = 0;
  private lastActivityAt = 0;
  private lastTranscriptAt = 0;
  private hadSecondChance = false;
  /** True only while microphone VAD detects active speech (used for turn timing) */
  private vadSpeaking = false;
  private vadStartedAt = 0;
  private transcriptSpeaking = false;

  private pauseTimer: number | undefined;
  private secondChanceTimer: number | undefined;
  private staleTimer: number | undefined;
  private commitTimer: number | undefined;
  private speechCheckTimer: number | undefined;
  private speakingHoldTimer: number | undefined;
  private goodbyeTimer: number | undefined;
  private idleTimer: number | undefined;

  constructor(private readonly tta: TTAController, config: TTAVoiceConfig) {
    this.config = config;
    this.timings = { ...DEFAULT_VOICE_TIMINGS, ...config.timings };
    this.thresholds = { ...DEFAULT_VOICE_THRESHOLDS, ...config.thresholds };
  }

  private get timers() {
    return this.tta.ownerWindow;
  }

  /** of the window the editor lives in, which need not be the global one */
  get ownerWindow() {
    return this.tta.ownerWindow;
  }

  // ---------------------------------------------------------------------------
  // store plumbing

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<TTAVoiceState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  /**
   * The mic level (0..1) changes ten times a second, so it stays out of the
   * state: whoever draws it listens here and updates the DOM directly.
   */
  subscribeLevel = (listener: (level: number) => void) => {
    this.levelListeners.add(listener);
    listener(this.level);
    return () => {
      this.levelListeners.delete(listener);
    };
  };

  /** development only: what became of each utterance, in all chats, kept
   * across sessions and reloads (empty in production) */
  subscribeLog = (listener: () => void) => this.log.subscribe(listener);

  getLog = () => this.log.getSnapshot();

  private setLevel(level: number) {
    if (level !== this.level) {
      this.level = level;
      this.levelListeners.forEach((listener) => listener(level));
    }
  }

  setConfig(config: TTAVoiceConfig) {
    this.config = config;
    this.timings = { ...DEFAULT_VOICE_TIMINGS, ...config.timings };
    this.thresholds = { ...DEFAULT_VOICE_THRESHOLDS, ...config.thresholds };
  }

  private get isActive() {
    return this.state.status !== "off" && this.state.status !== "error";
  }

  // ---------------------------------------------------------------------------
  // lifecycle

  toggle = () => {
    if (this.isActive) {
      this.stop();
    } else {
      void this.start();
    }
  };

  async start() {
    if (this.isActive) {
      return;
    }

    this.clearAllTimers();
    this.timers.clearTimeout(this.goodbyeTimer);
    this.goodbyeTimer = undefined;
    this.sessionAbort = new AbortController();
    const { signal } = this.sessionAbort;
    this.log.reset();

    this.set({
      ...INITIAL_STATE,
      status: "connecting",
    });

    const currentGen = this.tta.getInflightInfo();
    this.lastGeneration = currentGen
      ? { chatId: currentGen.chatId, messageId: currentGen.messageId }
      : null;
    this.unsubscribeTTA = this.tta.subscribe(() => this.onTTAStateChange());
    this.tta.ownerWindow.document.addEventListener(
      "visibilitychange",
      this.onVisibilityChange,
    );

    try {
      // Start mic capture immediately in parallel with token + WebSocket
      // handshake so anything spoken before `setupComplete` is buffered and
      // flushed once the stream opens (zero lost opening words).
      const audioPromise = this.config.transcriber.needsAudioStream
        ? startAudioCapture(this.tta.ownerWindow, {
            onAudioChunk: (pcm16) => this.handleAudioChunk(pcm16),
            onVadChange: (speaking) => this.onVadChange(speaking),
            onLevel: (level) => this.setLevel(level),
            onEnded: () => this.fail({ code: "mic_lost" }),
          }).then((audio) => {
            if (signal.aborted) {
              audio.stop();
              return null;
            }
            this.audio = audio;
            return audio;
          })
        : Promise.resolve(null);

      // numbering goes on after the utterances logged on earlier pages
      await Promise.all([audioPromise, this.connect(signal), this.log.load()]);
      if (signal.aborted) {
        return;
      }

      this.set({ status: "listening", error: null });
      this.touchIdle();
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      this.fail(toStartError(error));
    }
  }

  /** opens a transcription session and makes it the current one */
  private async connect(signal: AbortSignal) {
    const connection = ++this.connection;
    const session = await this.config.transcriber.connect(
      {
        onEvent: (event) => {
          if (connection === this.connection) {
            this.onTranscriptEvent(event);
          }
        },
      },
      signal,
      this.tta.ownerWindow,
    );
    if (signal.aborted || connection !== this.connection) {
      session.close();
      return;
    }
    this.session = session;
    this.flushPreConnectAudio();
  }

  /**
   * Replaces a transcription session that dropped, or that the server is
   * about to end. Voice mode stays on throughout: the mic keeps recording
   * (into the pre-connect buffer), and the speech still pending is kept.
   */
  private async reconnect(detail?: string) {
    const signal = this.sessionAbort?.signal;
    if (!signal || !this.isActive || this.reconnecting) {
      return;
    }
    const now = Date.now();
    this.reconnectedAt = this.reconnectedAt.filter(
      (at) => now - at < RECONNECT_WINDOW_MS,
    );
    if (this.reconnectedAt.length >= MAX_RECONNECTS) {
      this.fail({ code: "connection", detail });
      return;
    }
    this.reconnectedAt.push(now);

    this.reconnecting = true;
    // nothing the old session still says counts
    this.connection++;
    this.session?.close();
    this.session = null;
    if (this.vadSpeaking && this.utteranceChunks) {
      // mid-sentence: the new session hears the sentence from its start, so
      // what the old one made of it so far isn't kept
      this.preConnectChunks = [...this.utteranceChunks];
      this.carry = this.state.buffer;
    } else {
      this.carry = this.getPendingText();
    }
    this.set({ buffer: this.carry, interim: "", reconnecting: true });

    let failure: unknown;
    for (const delay of RECONNECT_BACKOFF_MS) {
      if (delay) {
        await new Promise<void>((resolve) => {
          this.timers.setTimeout(resolve, delay);
        });
      }
      if (signal.aborted) {
        return;
      }
      try {
        await this.connect(signal);
        break;
      } catch (error) {
        failure = error;
      }
    }
    if (signal.aborted) {
      return;
    }
    this.reconnecting = false;
    if (!this.session) {
      this.fail({
        code: "connection",
        detail: getErrorDetail(failure) ?? detail,
      });
      return;
    }
    this.set({ reconnecting: false });
  }

  stop = (opts?: { silent?: boolean }) => {
    // Idempotent when already stopped (preserves any in-progress goodbye fade)
    if (this.state.status === "off" && !opts?.silent) {
      return;
    }
    const wasActive = this.isActive;
    this.teardownResources();
    this.timers.clearTimeout(this.goodbyeTimer);
    this.goodbyeTimer = undefined;

    if (wasActive && !opts?.silent) {
      const goodbye = Math.floor(Math.random() * VOICE_GOODBYE_COUNT);
      this.set({ ...INITIAL_STATE, goodbye });
      this.goodbyeTimer = this.timers.setTimeout(() => {
        this.goodbyeTimer = undefined;
        if (this.state.status === "off" && this.state.goodbye === goodbye) {
          this.set({ goodbye: null });
        }
      }, GOODBYE_DURATION_MS);
    } else {
      this.set(INITIAL_STATE);
    }
  };

  /** ends voice mode over something it can't recover from; the speech still
   * pending stays in the buffer for the user to send or clear */
  private fail(error: TTAVoiceError) {
    if (this.state.status === "off") {
      return;
    }
    this.teardownResources();
    this.set({
      status: "error",
      speaking: false,
      muted: false,
      reconnecting: false,
      queuedForNextTurn: false,
      error,
    });
  }

  toggleMute = () => {
    if (!this.isActive) {
      return;
    }
    this.autoMuted = false;
    this.setMuted(!this.state.muted);
  };

  private setMuted(muted: boolean) {
    this.audio?.setMuted(muted);
    if (muted) {
      this.session?.endAudioStream?.();
      this.setLevel(0);
    } else {
      this.touchIdle();
    }
    this.set({
      muted,
      speaking: muted ? false : this.state.speaking,
    });
  }

  /**
   * A tab in the background is one the user isn't drawing in: whatever they
   * say meanwhile (on a call in another tab, say) isn't meant for the canvas.
   * The mic is muted until they come back.
   */
  private onVisibilityChange = () => {
    if (!this.isActive) {
      return;
    }
    const hidden = this.tta.ownerWindow.document.visibilityState === "hidden";
    if (hidden && !this.state.muted) {
      this.autoMuted = true;
      this.setMuted(true);
    } else if (!hidden && this.autoMuted) {
      this.autoMuted = false;
      if (this.state.muted) {
        this.setMuted(false);
      }
    }
  };

  clearBuffer = () => this.discardBuffer("cleared");

  /** returns the name of the speech discarded (see `TTAVoiceLog`) */
  private discardBuffer(reason: "cleared" | "expired" | "manual_dispatch") {
    const discarded = this.takeSnapshot();
    let slug: string | null = null;
    this.cancelPendingCommit();
    this.clearAllTimers();
    this.evalAbort?.abort();
    this.evalAbort = null;
    this.hadSecondChance = false;
    if (reason !== "manual_dispatch") {
      this.interruptedPrompt = null;
    }
    if (discarded.text) {
      this.record(reason);
      slug = this.log.track(discarded.text, reason);
      if (reason === "expired") {
        this.keepUnsent(discarded.text, "expired", slug);
      }
      this.consume(discarded);
    }
    this.pendingSince = null;
    this.set({
      buffer: "",
      interim: "",
      queuedForNextTurn: false,
      ...(this.isActive ? { status: "listening", error: null } : {}),
    });
    return slug;
  }

  /** Manual escape hatch: immediately dispatch everything currently buffered */
  sendNow = async (): Promise<boolean> => {
    const text = this.getPendingText();
    if (!text) {
      return false;
    }
    const slug = this.discardBuffer("manual_dispatch");
    const inflight = this.tta.getInflightInfo();
    const original = inflight?.prompt ?? this.interruptedPrompt;
    const { prompt, displayText } = this.toPrompt(text, inflight?.prompt);
    this.interruptedPrompt = null;
    let sent: boolean;
    if (inflight) {
      this.ownStops.add(inflight.messageId);
      sent = await this.tta.interruptAndSend(prompt, {
        displayText,
        inputSource: "voice",
      });
    } else {
      sent = this.tta.sendPrompt(prompt, {
        ...(displayText ? { displayText } : {}),
        inputSource: "voice",
      });
    }
    if (!sent) {
      this.restoreUnsent(text, original, slug);
    } else {
      this.noteSent(prompt, text);
      if (slug) {
        this.logSent(slug);
      }
    }
    return sent;
  };

  /**
   * Puts speech TTA refused (quota, a chat still loading…) back in front of
   * the buffer: it was consumed before sending, so the session no longer
   * knows of it, and it is carried like speech from before a reconnect.
   */
  private restoreUnsent(
    text: string,
    interruptedPrompt: string | null,
    slug: string | null,
  ) {
    if (this.state.status === "off") {
      return;
    }
    if (slug) {
      this.log.unsent(slug);
    }
    this.interruptedPrompt = interruptedPrompt;
    this.carry = appendTranscript(text, this.carry);
    this.set({
      buffer: appendTranscript(text, this.state.buffer),
      queuedForNextTurn: false,
      error: { code: "send_failed" },
      ...(this.isActive ? { status: "listening" } : {}),
    });
  }

  /**
   * Programmatic speech injection (useful for tests & `?tta-mock` demo controls
   * so the full gatekeeper + interrupt/bulk-queue flow works without a mic).
   */
  injectSpeech = (text: string, opts?: { isFinal?: boolean }) => {
    if (!this.isActive) {
      return;
    }
    const isFinal = opts?.isFinal ?? true;
    this.onTranscriptEvent(
      isFinal ? { type: "final", text } : { type: "interim", text },
    );
  };

  private getPendingText() {
    return appendTranscript(this.state.buffer, this.state.interim);
  }

  /** what the user said, to be sent on its own or, when it corrects a
   * generation that was interrupted for it, together with that one's prompt */
  private toPrompt(text: string, inflightPrompt?: string) {
    const original = inflightPrompt ?? this.interruptedPrompt;
    return original
      ? { prompt: buildInterruptedPrompt(original, text), displayText: text }
      : { prompt: text, displayText: undefined };
  }

  private takeSnapshot(): Snapshot {
    return {
      text: this.getPendingText(),
      bufferLength: this.state.buffer.length,
      interimOnly:
        !this.state.buffer.trim() && Boolean(this.state.interim.trim()),
      carry: this.carry,
      connection: this.connection,
      epoch: this.transcriptEpoch,
    };
  }

  /**
   * Takes the speech of `snapshot` out of the buffer (it was acted on, or
   * discarded), keeping what arrived since.
   */
  private consume(snapshot: Snapshot) {
    let { buffer, interim } = this.state;
    // whatever became of the speech, the stopped turn's rest is settled
    this.awaitingRest = null;

    if (snapshot.connection !== this.connection) {
      // the connection was replaced since: the session that heard this speech
      // is gone, and all of it is at the start of what was carried over
      const rest = (text: string) =>
        text.startsWith(snapshot.text)
          ? text.slice(snapshot.text.length).trimStart()
          : "";
      this.carry = rest(this.carry);
      buffer = rest(buffer);
    } else {
      this.carry = "";
      const left = this.session?.consumeTurn?.(
        snapshot.text.slice(snapshot.carry.length).trim(),
      );
      if (left) {
        // the session keeps track of what's unconsumed itself
        ({ buffer, interim } = left);
      } else {
        if (!snapshot.interimOnly) {
          buffer = buffer.slice(snapshot.bufferLength).trimStart();
        }
        if (this.transcriptEpoch === snapshot.epoch) {
          interim = "";
        }
      }
    }

    this.set({
      buffer,
      interim,
      queuedForNextTurn: this.tta.isGenerating && Boolean(buffer),
    });
    // what is left began about now, as far as a continuation is concerned
    this.pendingSince = buffer.trim() || interim.trim() ? Date.now() : null;
  }

  /** a prompt of voice's was sent: speech right after it may continue it */
  private noteSent(prompt: string, text: string) {
    this.lastSent = { prompt, text, at: Date.now() };
  }

  /**
   * The prompt the pending speech may be the rest of: sent a moment before
   * the speech began, and still the chat's latest.
   */
  private getContinuable() {
    const { lastSent, pendingSince } = this;
    if (
      !lastSent ||
      pendingSince === null ||
      pendingSince - lastSent.at > this.timings.continuationWindowMs
    ) {
      return null;
    }
    return this.tta.getVoiceContext().recentPrompts.at(-1) === lastSent.text
      ? lastSent
      : null;
  }

  private handleAudioChunk(pcm16: Int16Array) {
    if (this.utteranceChunks) {
      this.utteranceChunks.push(pcm16);
      if (this.utteranceChunks.length > MAX_PRECONNECT_CHUNKS) {
        this.utteranceChunks = null;
      }
    }
    if (this.session) {
      this.session.sendAudio(pcm16);
      return;
    }
    if (this.preConnectChunks.length >= MAX_PRECONNECT_CHUNKS) {
      this.preConnectChunks.shift();
    }
    this.preConnectChunks.push(pcm16);
  }

  private flushPreConnectAudio() {
    if (!this.session || !this.preConnectChunks.length) {
      return;
    }
    const buffered = this.preConnectChunks;
    this.preConnectChunks = [];
    for (const chunk of buffered) {
      this.session.sendAudio(chunk);
    }
    // speech that ended while there was no session to tell: the server
    // flushes its transcript only on hearing that it did
    if (!this.vadSpeaking) {
      this.session.endAudioStream?.();
    }
  }

  private teardownResources() {
    this.clearAllTimers();
    this.timers.clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.evalAbort?.abort();
    this.evalAbort = null;
    this.sessionAbort?.abort();
    this.sessionAbort = null;
    this.connection++;
    this.reconnecting = false;
    this.reconnectedAt = [];
    this.carry = "";
    this.preConnectChunks = [];
    this.utteranceChunks = [];
    this.audio?.stop();
    this.audio = null;
    this.session?.close();
    this.session = null;
    this.unsubscribeTTA?.();
    this.unsubscribeTTA = null;
    this.tta.ownerWindow.document.removeEventListener(
      "visibilitychange",
      this.onVisibilityChange,
    );
    this.hadSecondChance = false;
    this.vadSpeaking = false;
    this.transcriptSpeaking = false;
    this.autoMuted = false;
    this.lastGeneration = null;
    this.ownStops.clear();
    this.undoWhenStopped = null;
    this.interruptedPrompt = null;
    this.awaitingRest = null;
    this.gatekeeperFailures = { epoch: -1, count: 0 };
    this.setLevel(0);
  }

  private clearAllTimers() {
    this.timers.clearTimeout(this.pauseTimer);
    this.timers.clearTimeout(this.secondChanceTimer);
    this.timers.clearTimeout(this.staleTimer);
    this.timers.clearTimeout(this.commitTimer);
    this.timers.clearTimeout(this.speechCheckTimer);
    this.timers.clearTimeout(this.speakingHoldTimer);
    this.pauseTimer = undefined;
    this.secondChanceTimer = undefined;
    this.staleTimer = undefined;
    this.commitTimer = undefined;
    this.speechCheckTimer = undefined;
    this.speakingHoldTimer = undefined;
  }

  /**
   * (Re)starts the countdown to voice mode ending on its own: a mic nobody
   * has talked into for this long was most likely forgotten.
   */
  private touchIdle() {
    this.timers.clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (this.timings.idleTimeoutMs <= 0) {
      return;
    }
    this.idleTimer = this.timers.setTimeout(() => {
      this.idleTimer = undefined;
      if (!this.isActive) {
        return;
      }
      if (this.tta.isGenerating || this.hasPendingSpeech()) {
        this.touchIdle();
      } else {
        this.stop();
      }
    }, this.timings.idleTimeoutMs);
  }

  /**
   * Briefly marks the UI `speaking` indicator active when live transcript words
   * stream in, without affecting VAD-driven silence/bulk-flush timing.
   */
  private pulseSpeakingFromTranscript() {
    this.timers.clearTimeout(this.speakingHoldTimer);
    this.transcriptSpeaking = true;
    if (!this.state.speaking) {
      this.set({ speaking: true });
    }
    this.speakingHoldTimer = this.timers.setTimeout(() => {
      this.speakingHoldTimer = undefined;
      this.transcriptSpeaking = false;
      if (!this.vadSpeaking && this.state.speaking) {
        this.set({ speaking: false });
      }
    }, 650);
  }

  private cancelPendingCommit() {
    if (this.commitTimer !== undefined) {
      this.timers.clearTimeout(this.commitTimer);
      this.commitTimer = undefined;
      this.record("superseded");
      this.log.outcome(this.log.current, "superseded");
      if (this.state.status === "committing") {
        this.set({ status: "listening" });
      }
    }
  }

  /**
   * Whether the user is mid-speech as far as the mic can tell. The mic's
   * detection is believed only while transcripts keep coming: in a noisy room
   * it can stay on for as long as the noise lasts.
   */
  private isUserSpeaking() {
    return (
      this.vadSpeaking &&
      Date.now() - Math.max(this.vadStartedAt, this.lastTranscriptAt) <
        VAD_TRUST_MS
    );
  }

  /** keeps what was said, unsent, in the chat (see `saveUnsentPrompt`) */
  private keepUnsent(text: string, reason: TTAUnsentReason, slug: string) {
    const sessionId = this.session?.sessionId;
    const chatId = this.tta.saveUnsentPrompt(text, {
      reason,
      voice: { ...(sessionId ? { sessionId } : {}), slug },
    });
    if (chatId) {
      this.log.inChat(chatId);
    }
  }

  private record(action: TTAVoiceClientAction) {
    this.session?.recordAction?.(action);
  }

  /** log: the utterance was sent, as the generation now in flight */
  private logSent(slug: string) {
    const inflight = this.tta.getInflightInfo();
    if (inflight) {
      this.log.sentAs(slug, inflight);
      this.resolveLogTurns();
    }
  }

  private resolveLogTurns() {
    this.log.resolveTurns(
      ({ chatId, messageId }) => {
        const messages = this.tta.getLoadedChat?.(chatId)?.messages;
        return messages ? getTurnNumber(messages, messageId) : null;
      },
      ({ messageId }) => this.tta.getInflightInfo()?.messageId === messageId,
    );
  }

  // ---------------------------------------------------------------------------
  // events

  private onVadChange(speaking: boolean) {
    if (this.state.status === "off") {
      return;
    }
    const wasSpeaking = this.vadSpeaking;
    this.vadSpeaking = speaking;
    this.set({ speaking: speaking || this.transcriptSpeaking });
    if (speaking) {
      this.lastActivityAt = Date.now();
      if (!wasSpeaking) {
        this.vadStartedAt = this.lastActivityAt;
        this.utteranceChunks = [];
      }
      this.cancelPendingCommit();
      this.timers.clearTimeout(this.pauseTimer);
      this.timers.clearTimeout(this.secondChanceTimer);
      this.timers.clearTimeout(this.staleTimer);
    } else {
      if (wasSpeaking) {
        // Tell Gemini Live STT the speaker paused so it flushes buffered audio
        // immediately instead of hanging waiting for more chunks.
        // (without a session, flushPreConnectAudio() does once there is one)
        this.session?.endAudioStream?.();
      }
      this.lastActivityAt = Date.now();
      if (this.hasPendingSpeech()) {
        this.schedulePauseEvaluation();
      }
    }
  }

  /** new words arrived: what was decided or timed for the old ones is off */
  private onTranscriptChange() {
    this.transcriptEpoch++;
    this.lastActivityAt = this.lastTranscriptAt = Date.now();
    this.pendingSince ??= this.lastActivityAt;
    this.hadSecondChance = false;
    this.cancelPendingCommit();
    this.touchIdle();
  }

  private onTranscriptEvent(event: TTAVoiceTranscriptEvent) {
    if (this.state.status === "off") {
      return;
    }
    switch (event.type) {
      case "ready":
        break;
      case "speech_start":
        this.onVadChange(true);
        break;
      case "speech_end":
        this.set({ speaking: false });
        if (this.hasPendingSpeech()) {
          this.schedulePauseEvaluation();
        }
        break;
      case "interim": {
        if (this.state.muted) {
          return;
        }
        const cleaned = event.text.trim();
        if (cleaned === this.state.interim) {
          return;
        }
        this.onTranscriptChange();
        this.set({ interim: cleaned });
        if (cleaned) {
          this.pulseSpeakingFromTranscript();
        }
        if (cleaned || this.state.buffer) {
          this.schedulePauseEvaluation();
          this.maybeScheduleGeneratingSpeechCheck();
        }
        break;
      }
      case "replace": {
        if (this.state.muted) {
          return;
        }
        const nextBuffer = appendTranscript(this.carry, event.text);
        if (nextBuffer === this.state.buffer && !this.state.interim) {
          return;
        }
        this.onTranscriptChange();
        this.set({
          buffer: nextBuffer,
          interim: "",
          queuedForNextTurn: this.tta.isGenerating && Boolean(nextBuffer),
        });
        if (nextBuffer) {
          this.pulseSpeakingFromTranscript();
          this.schedulePauseEvaluation();
          this.maybeScheduleGeneratingSpeechCheck();
        }
        break;
      }
      case "final": {
        if (this.state.muted) {
          return;
        }
        const nextBuffer = appendTranscript(this.state.buffer, event.text);
        if (nextBuffer === this.state.buffer && !this.state.interim) {
          return;
        }
        this.onTranscriptChange();
        this.set({
          buffer: nextBuffer,
          interim: "",
          queuedForNextTurn: this.tta.isGenerating && Boolean(nextBuffer),
        });
        this.pulseSpeakingFromTranscript();
        this.schedulePauseEvaluation();
        this.maybeScheduleGeneratingSpeechCheck();
        break;
      }
      case "expiring":
        void this.reconnect();
        break;
      case "error":
        void this.reconnect(event.message);
        break;
      case "closed":
        void this.reconnect();
        break;
    }
  }

  /**
   * Watches TTA generation lifecycle:
   * - If a generation is stopped from outside voice mode (e.g. the composer's
   *   Stop button), end voice mode: the user took over by hand. A generation
   *   voice mode stopped itself (`ownStops`) doesn't count.
   * - When a generation finishes normally, bulk-evaluate any additive follow-ups
   *   accumulated in `buffer`.
   */
  private onTTAStateChange() {
    this.resolveLogTurns();
    const current = this.tta.getInflightInfo();
    const prev = this.lastGeneration;
    this.lastGeneration = current
      ? { chatId: current.chatId, messageId: current.messageId }
      : null;
    if (!prev || prev.messageId === current?.messageId) {
      return;
    }

    this.timers.clearTimeout(this.speechCheckTimer);
    this.speechCheckTimer = undefined;

    const ownStop =
      this.ownStops.delete(prev.messageId) ||
      // stopped to start over with something the user typed: not a stop
      Boolean(this.tta.isBeingReplaced?.(prev.messageId));
    const finishedMsg = this.tta
      .getLoadedChat?.(prev.chatId)
      ?.messages.find((m) => m.role === "assistant" && m.id === prev.messageId);
    const wasStopped =
      finishedMsg?.role === "assistant" &&
      finishedMsg.status.kind === "stopped";

    if (wasStopped && !ownStop) {
      this.stop();
      return;
    }
    this.touchIdle();

    if (this.undoWhenStopped === prev.messageId) {
      this.undoWhenStopped = null;
      if (wasStopped) {
        // (once TTA is done telling everyone the generation is over)
        void Promise.resolve().then(() => {
          if (this.isActive && !this.tta.isGenerating) {
            // that turn, in its own chat (not necessarily the one shown)
            this.tta.undoTurn(prev.messageId, { select: false });
          }
        });
      }
    }

    if (current) {
      // replaced right away (an interrupt): the next generation is running
      return;
    }

    this.set({ queuedForNextTurn: false });
    if (
      this.state.buffer.trim() &&
      !this.isUserSpeaking() &&
      !this.state.interim
    ) {
      void this.evaluate({ bulkFlushAfterGeneration: true });
    } else if (this.hasPendingSpeech()) {
      this.schedulePauseEvaluation();
    }
  }

  /** stops the generation in flight without that ending voice mode */
  private stopOwnGeneration() {
    const inflight = this.tta.getInflightInfo();
    if (inflight) {
      this.ownStops.add(inflight.messageId);
      this.tta.stop();
    }
    return inflight;
  }

  private hasPendingSpeech() {
    return Boolean(this.state.buffer.trim() || this.state.interim.trim());
  }

  private schedulePauseEvaluation() {
    this.timers.clearTimeout(this.pauseTimer);
    this.timers.clearTimeout(this.secondChanceTimer);
    this.timers.clearTimeout(this.staleTimer);
    const delay = this.tta.isGenerating
      ? this.timings.generatingPauseMs
      : this.timings.idlePauseMs;
    this.pauseTimer = this.timers.setTimeout(() => {
      this.pauseTimer = undefined;
      void this.evaluate({ bulkFlushAfterGeneration: false });
    }, delay);
  }

  /**
   * While generating, if the user speaks continuously without pausing (e.g.
   * rambling a correction), run a fast interrupt check so we don't wait until
   * they finish a 5-second sentence to stop a bad generation.
   */
  private maybeScheduleGeneratingSpeechCheck() {
    if (!this.tta.isGenerating || this.speechCheckTimer !== undefined) {
      return;
    }
    this.speechCheckTimer = this.timers.setTimeout(() => {
      this.speechCheckTimer = undefined;
      if (this.tta.isGenerating && this.hasPendingSpeech()) {
        void this.evaluate({ bulkFlushAfterGeneration: false });
      }
    }, this.timings.generatingSpeechCheckMs);
  }

  private scheduleSecondChanceAndExpiry() {
    this.timers.clearTimeout(this.secondChanceTimer);
    this.timers.clearTimeout(this.staleTimer);

    if (!this.hadSecondChance && !this.tta.isGenerating) {
      const secondChance = () => {
        this.secondChanceTimer = undefined;
        if (!this.hasPendingSpeech() || this.tta.isGenerating) {
          return;
        }
        if (this.isUserSpeaking()) {
          // not a pause yet
          this.secondChanceTimer = this.timers.setTimeout(
            secondChance,
            SPEAKING_RECHECK_MS,
          );
          return;
        }
        this.hadSecondChance = true;
        void this.evaluate({
          bulkFlushAfterGeneration: false,
          isSecondChance: true,
        });
      };
      this.secondChanceTimer = this.timers.setTimeout(
        secondChance,
        Math.max(
          250,
          this.timings.secondChanceSilenceMs - this.timings.idlePauseMs,
        ),
      );
    }

    if (!this.tta.isGenerating) {
      const expire = () => {
        this.staleTimer = undefined;
        if (this.tta.isGenerating || !this.hasPendingSpeech()) {
          return;
        }
        if (this.isUserSpeaking()) {
          this.staleTimer = this.timers.setTimeout(expire, SPEAKING_RECHECK_MS);
          return;
        }
        if (this.awaitingRest) {
          // the rest of a stopped turn's sentence doesn't expire: it is sent
          void this.evaluate({
            bulkFlushAfterGeneration: false,
            isSecondChance: true,
          });
          return;
        }
        this.discardBuffer("expired");
      };
      this.staleTimer = this.timers.setTimeout(
        expire,
        this.timings.staleBufferMs,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // gatekeeper evaluation

  private async evaluate(opts: {
    bulkFlushAfterGeneration: boolean;
    isSecondChance?: boolean;
  }) {
    if (!this.isActive) {
      return;
    }

    const snapshot = this.takeSnapshot();
    if (!snapshot.text) {
      return;
    }

    const inflight = this.tta.getInflightInfo();
    const rawSilence = Math.max(0, Date.now() - this.lastActivityAt);
    const silenceMs = opts.isSecondChance
      ? Math.max(this.timings.secondChanceSilenceMs, rawSilence)
      : opts.bulkFlushAfterGeneration
      ? Math.max(this.timings.idlePauseMs, rawSilence)
      : Math.max(
          inflight ? this.timings.generatingPauseMs : this.timings.idlePauseMs,
          rawSilence,
        );

    // Abort any older in-flight evaluation so only the freshest decision wins
    this.evalAbort?.abort();
    const abort = new AbortController();
    this.evalAbort = abort;

    const {
      chatId,
      recentPrompts,
      lastResult,
      canvasLabels,
      canvasCounts,
      selectedLabels,
      attached,
    } = this.tta.getVoiceContext();
    const continuable = inflight
      ? null
      : this.awaitingRest ?? this.getContinuable();
    const sessionId = this.session?.sessionId;
    const slug = this.log.track(snapshot.text, "evaluating");

    this.set({ status: "evaluating" });

    let decision: TTAVoiceDecision;
    try {
      decision = await this.config.gatekeeper.decide(
        {
          buffer: snapshot.text,
          silenceMs,
          generation: inflight
            ? {
                status: "generating",
                prompt: inflight.prompt,
                elapsedMs: Math.max(0, Date.now() - inflight.startedAt),
              }
            : {
                status: "idle",
                ...(continuable
                  ? {
                      lastPrompt: continuable.text,
                      lastPromptAgoMs: Date.now() - continuable.at,
                    }
                  : {}),
              },
          recentPrompts,
          ...(lastResult ? { lastResult } : {}),
          canvasLabels,
          ...(canvasCounts ? { canvasCounts } : {}),
          ...(selectedLabels ? { selectedLabels } : {}),
          ...(attached ? { attached } : {}),
          ...(this.config.includeAudioInGatekeeper
            ? { audioWavBase64: this.audio?.getRecentWavBase64() }
            : {}),
          ref: {
            ...(chatId ? { chatId } : {}),
            ...(sessionId ? { sessionId } : {}),
            slug,
          },
        },
        abort.signal,
      );
    } catch (error) {
      if (abort.signal.aborted) {
        return;
      }
      this.evalAbort = null;
      this.onGatekeeperFailure(snapshot.epoch, error, slug);
      return;
    }

    if (abort.signal.aborted || !this.isActive) {
      return;
    }
    this.evalAbort = null;
    this.gatekeeperFailures = { epoch: -1, count: 0 };
    this.log.decided(slug, decision);

    this.set({
      error: null,
      lastDecision: {
        action: decision.action,
        confidence: decision.confidence,
        latencyMs: decision.latencyMs,
        at: Date.now(),
      },
    });

    const newTextArrived = this.transcriptEpoch !== snapshot.epoch;
    const isSecondChance = Boolean(
      opts.isSecondChance || opts.bulkFlushAfterGeneration,
    );
    const action = this.applyConfidenceGates(decision, {
      isGenerating: Boolean(inflight),
      isSecondChance,
      awaitingRest: Boolean(this.awaitingRest),
      // a pause, not the re-check when a generation ends (our own stop)
      userQuiet: Boolean(opts.isSecondChance),
    });

    // If new transcript words arrived during evaluation, discard non-interrupt
    // dispatches and make sure a follow-up pause check is armed.
    if (
      newTextArrived &&
      action !== "stop" &&
      action !== "interrupt_and_replace" &&
      action !== "continue"
    ) {
      this.record("superseded");
      this.log.outcome(slug, "superseded");
      this.set({ status: "listening" });
      if (!this.pauseTimer && this.hasPendingSpeech()) {
        this.schedulePauseEvaluation();
      }
      return;
    }

    if (action !== "dispatch") {
      this.record(action);
    }
    switch (action) {
      case "wait": {
        this.log.outcome(slug, this.tta.isGenerating ? "queued" : "waiting");
        this.set({
          status: "listening",
          queuedForNextTurn:
            this.tta.isGenerating && Boolean(this.state.buffer),
        });
        this.scheduleSecondChanceAndExpiry();
        break;
      }

      case "ignore": {
        this.log.outcome(slug, "ignored");
        this.keepUnsent(snapshot.text, "ignored", slug);
        this.consume(snapshot);
        this.hadSecondChance = false;
        this.interruptedPrompt = null;
        this.set({ status: "listening" });
        break;
      }

      case "stop": {
        // only the generation stops: the user is still talking to the canvas
        this.log.outcome(slug, "stopped");
        this.consume(snapshot);
        this.hadSecondChance = false;
        this.interruptedPrompt = null;
        this.stopOwnGeneration();
        this.set({ status: "listening" });
        break;
      }

      case "undo": {
        this.log.outcome(slug, "undo");
        this.consume(snapshot);
        this.hadSecondChance = false;
        this.interruptedPrompt = null;
        // mid-generation, "undo" is about the drawing being made: it is
        // stopped, then taken back once it has
        const stopped = this.stopOwnGeneration();
        if (stopped) {
          this.undoWhenStopped = stopped.messageId;
        } else {
          this.tta.undoLatestTurn({ select: false });
        }
        this.set({ status: "listening" });
        break;
      }

      case "end_session": {
        this.log.outcome(slug, "ended");
        this.stop();
        break;
      }

      case "interrupt_and_replace": {
        if (newTextArrived && inflight) {
          // Stop the bad generation immediately while staying in voice mode,
          // then wait for the user to finish speaking their full correction,
          // which is sent together with the prompt it corrects.
          if (this.stopOwnGeneration()) {
            this.interruptedPrompt = inflight.prompt;
          }
          this.log.outcome(slug, "interrupted");
          this.set({ status: "listening", queuedForNextTurn: false });
          if (!this.pauseTimer && this.hasPendingSpeech()) {
            this.schedulePauseEvaluation();
          }
          return;
        }
        const running = this.tta.getInflightInfo();
        const original = running?.prompt ?? this.interruptedPrompt;
        const { prompt } = this.toPrompt(snapshot.text, running?.prompt);
        this.log.outcome(slug, original ? "replaced" : "dispatched");
        this.consume(snapshot);
        this.hadSecondChance = false;
        this.interruptedPrompt = null;
        this.set({ status: "listening", queuedForNextTurn: false });
        if (running) {
          this.ownStops.add(running.messageId);
        }
        const sent = await this.tta.interruptAndSend(prompt, {
          displayText: snapshot.text,
          inputSource: "voice",
        });
        if (!sent) {
          this.restoreUnsent(snapshot.text, original, slug);
        } else {
          this.noteSent(prompt, snapshot.text);
          this.logSent(slug);
        }
        break;
      }

      case "continue": {
        // The prompt went out before the user had finished the sentence. The
        // whole sentence is sent in its place, once it is finished: the
        // generation running for the first part is stopped right away (it is
        // going to be replaced either way), and the turn leaves the chat.
        const running = this.tta.getInflightInfo();
        const base = running
          ? this.lastSent?.prompt === running.prompt
            ? this.lastSent
            : {
                prompt: running.prompt,
                text: running.prompt,
                at: running.startedAt,
              }
          : continuable;
        const finished =
          (decision.sentenceReadiness ?? 1) >=
            this.thresholds.sentenceReadyToContinue ||
          // the user stopped talking: the sentence is as finished as it gets
          Boolean(opts.isSecondChance) ||
          rawSilence >= this.timings.secondChanceSilenceMs;
        if (!base || newTextArrived || !finished) {
          if (base && running) {
            this.stopOwnGeneration();
            this.awaitingRest = base;
            this.log.outcome(slug, "interrupted");
          } else {
            this.log.outcome(slug, "waiting");
          }
          this.set({ status: "listening", queuedForNextTurn: false });
          if (!newTextArrived) {
            this.scheduleSecondChanceAndExpiry();
          } else if (!this.pauseTimer && this.hasPendingSpeech()) {
            this.schedulePauseEvaluation();
          }
          break;
        }
        const text = appendTranscript(base.text, snapshot.text);
        const prompt =
          base.prompt === base.text
            ? text
            : appendTranscript(base.prompt, snapshot.text);
        this.log.outcome(slug, "replaced");
        this.consume(snapshot);
        this.hadSecondChance = false;
        this.interruptedPrompt = null;
        this.set({ status: "listening", queuedForNextTurn: false });
        if (running) {
          this.ownStops.add(running.messageId);
        }
        const sent = await this.tta.replaceLatestTurn(prompt, {
          ...(prompt === text ? {} : { displayText: text }),
          inputSource: "voice",
        });
        if (!sent) {
          // the first part left the chat with its turn: all of it goes back
          this.restoreUnsent(text, null, slug);
        } else {
          this.noteSent(prompt, text);
          this.logSent(slug);
        }
        break;
      }

      case "dispatch": {
        if (this.tta.isGenerating) {
          this.record("wait");
          this.log.outcome(slug, "queued");
          this.set({ status: "listening", queuedForNextTurn: true });
          return;
        }

        const commitNow = () => {
          this.commitTimer = undefined;
          if (this.transcriptEpoch !== snapshot.epoch || !this.isActive) {
            this.log.outcome(slug, "superseded");
            if (this.state.status === "committing") {
              this.set({ status: "listening" });
            }
            return;
          }
          const { prompt, displayText } = this.toPrompt(snapshot.text);
          const sent = this.tta.sendPrompt(prompt, {
            ...(displayText ? { displayText } : {}),
            inputSource: "voice",
            // the decision said which model this is for
            ...(decision.route ? { route: decision.route.route } : {}),
          });
          if (!sent) {
            // the speech stays where it is: behind the generation that got
            // in first, or for the user to send by hand
            const queued = this.tta.isGenerating;
            this.log.outcome(slug, queued ? "queued" : "send_failed");
            this.set({
              status: "listening",
              queuedForNextTurn: queued,
              error: queued ? null : { code: "send_failed" },
            });
            return;
          }
          this.record("dispatch");
          this.log.outcome(slug, "dispatched");
          this.noteSent(prompt, displayText ?? prompt);
          this.logSent(slug);
          this.interruptedPrompt = null;
          this.consume(snapshot);
          this.hadSecondChance = false;
          this.set({ status: "listening" });
        };

        const skipGrace =
          this.timings.commitGraceMs <= 0 ||
          opts.bulkFlushAfterGeneration ||
          opts.isSecondChance ||
          decision.confidence >= HIGH_CONFIDENCE_IMMEDIATE_DISPATCH;

        if (!skipGrace) {
          this.log.outcome(slug, "committing");
          this.set({ status: "committing" });
          this.commitTimer = this.timers.setTimeout(
            commitNow,
            this.timings.commitGraceMs,
          );
        } else {
          commitNow();
        }
        break;
      }
    }
  }

  /**
   * The gatekeeper couldn't be asked. The speech isn't lost over that: it
   * stays in the buffer without expiring, the call is retried a couple of
   * times, and the user can send or clear it by hand.
   */
  private onGatekeeperFailure(epoch: number, error: unknown, slug: string) {
    this.log.outcome(slug, "gatekeeper_error", getErrorDetail(error));
    this.timers.clearTimeout(this.secondChanceTimer);
    this.timers.clearTimeout(this.staleTimer);
    if (this.gatekeeperFailures.epoch !== epoch) {
      this.gatekeeperFailures = { epoch, count: 0 };
    }
    const delay = GATEKEEPER_RETRY_DELAYS_MS[this.gatekeeperFailures.count++];
    this.set({
      status: "listening",
      error: { code: "gatekeeper", detail: getErrorDetail(error) },
    });
    if (delay !== undefined && this.pauseTimer === undefined) {
      this.pauseTimer = this.timers.setTimeout(() => {
        this.pauseTimer = undefined;
        void this.evaluate({ bulkFlushAfterGeneration: false });
      }, delay);
    }
  }

  private applyConfidenceGates(
    decision: TTAVoiceDecision,
    ctx: {
      isGenerating: boolean;
      isSecondChance: boolean;
      awaitingRest: boolean;
      userQuiet: boolean;
    },
  ): TTAVoiceAction {
    const { action, confidence, probabilities, readiness } = decision;
    if (ctx.awaitingRest && !ctx.isGenerating) {
      // the turn was stopped for the rest of its sentence: anything but a
      // command is that rest, sent with it once the user is done talking
      switch (action) {
        case "continue":
        case "dispatch":
          return "continue";
        case "wait":
        case "ignore":
          return ctx.userQuiet ? "continue" : "wait";
      }
    }
    switch (action) {
      case "interrupt_and_replace":
        return confidence >= this.thresholds.interruptConfidence
          ? "interrupt_and_replace"
          : "wait";
      case "continue":
        return confidence >= this.thresholds.continueConfidence
          ? "continue"
          : "wait";
      case "stop":
        return confidence >= this.thresholds.stopConfidence ? "stop" : "wait";
      case "undo":
        if (confidence >= this.thresholds.undoConfidence) {
          return "undo";
        }
        // Not sure enough to take a turn back ("change it back": undo, or a
        // request?). On the second pause it goes out as a request rather than
        // being left to expire: the model that answers reads it with what the
        // last turn changed.
        return ctx.isSecondChance && !ctx.isGenerating ? "dispatch" : "wait";
      case "ignore": {
        if (ctx.isSecondChance && !ctx.isGenerating) {
          // Decisive on second-chance pause: clear chatter instead of leaving it stranded
          return "ignore";
        }
        return confidence >= this.thresholds.ignoreConfidence
          ? "ignore"
          : "wait";
      }
      case "end_session": {
        const bar = ctx.isSecondChance
          ? Math.min(this.thresholds.endSessionConfidence, 0.6)
          : this.thresholds.endSessionConfidence;
        return confidence >= bar ? "end_session" : "wait";
      }
      case "dispatch": {
        if (ctx.isGenerating) {
          return "wait";
        }
        const ignoreProb = probabilities?.ignore ?? 0;
        const endProb = probabilities?.end_session ?? 0;
        const nonActionProb = ignoreProb + endProb;
        if (ctx.isSecondChance) {
          // Be decisive on second-chance silence: either dispatch if it beats
          // non-actions, or discard as ignore/end_session so text never stalls.
          if (endProb >= 0.45 && endProb >= confidence) {
            return "end_session";
          }
          if (nonActionProb >= 0.45 && nonActionProb >= confidence) {
            return "ignore";
          }
          return confidence >= this.thresholds.secondChanceDispatchConfidence ||
            confidence > nonActionProb
            ? "dispatch"
            : "ignore";
        }
        if (nonActionProb >= 0.35) {
          return "wait";
        }
        return confidence >= this.thresholds.idleDispatchConfidence
          ? "dispatch"
          : "wait";
      }
      case "wait":
      default: {
        // Second-chance fallback: resolve decisively once the user has stayed
        // quiet so transcripts don't sit idle in the staging buffer.
        if (ctx.isSecondChance && !ctx.isGenerating) {
          const dispatchProb = probabilities?.dispatch ?? 0;
          const ignoreProb = probabilities?.ignore ?? 0;
          const endProb = probabilities?.end_session ?? 0;
          const nonActionProb = ignoreProb + endProb;
          if (endProb >= 0.45) {
            return "end_session";
          }
          if (ignoreProb >= 0.4 && dispatchProb < 0.35) {
            return "ignore";
          }
          if (
            nonActionProb < 0.4 &&
            (dispatchProb >= 0.25 ||
              (typeof readiness === "number" &&
                readiness >= this.thresholds.readyToDispatch))
          ) {
            return "dispatch";
          }
        }
        return "wait";
      }
    }
  }
}
