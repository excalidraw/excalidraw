import { startAudioCapture } from "./audio";
import { DEFAULT_VOICE_THRESHOLDS, DEFAULT_VOICE_TIMINGS } from "./types";

import type { TTAController } from "../core/controller";
import type { AudioCaptureHandle } from "./audio";
import type {
  TTAVoiceAction,
  TTAVoiceConfig,
  TTAVoiceDecision,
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
  audioLevel: 0,
  buffer: "",
  interim: "",
  queuedForNextTurn: false,
  lastDecision: null,
  goodbye: null,
  error: null,
};

const GOODBYE_MESSAGES = [
  "See ya!",
  "Catch you later!",
  "Over and out!",
  "All done!",
  "Talk soon!",
  "Signing off!",
  "Bye for now!",
] as const;

const GOODBYE_DURATION_MS = 1250;

const pickGoodbye = () =>
  GOODBYE_MESSAGES[Math.floor(Math.random() * GOODBYE_MESSAGES.length)];

const HIGH_CONFIDENCE_IMMEDIATE_DISPATCH = 0.85;
/** Max ~10s (100 × 100ms) of PCM buffered if the user starts talking before WS handshake finishes */
const MAX_PRECONNECT_CHUNKS = 100;

const appendTranscript = (current: string, chunk: string) => {
  const cleaned = chunk.trim();
  if (!cleaned) {
    return current;
  }
  return current ? `${current} ${cleaned}` : cleaned;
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
  private config: TTAVoiceConfig;
  private timings: TTAVoiceTimings;
  private thresholds: TTAVoiceThresholds;

  private sessionAbort: AbortController | null = null;
  private session: TTAVoiceTranscriberSession | null = null;
  private audio: AudioCaptureHandle | null = null;
  private preConnectChunks: Int16Array[] = [];
  private preConnectStreamEnded = false;
  private evalAbort: AbortController | null = null;
  private unsubscribeTTA: (() => void) | null = null;
  private lastGeneration: { chatId: string; messageId: string } | null = null;
  /** True while voice mode itself aborts an in-flight turn in order to replace it */
  private isInterruptingForReplace = false;

  /**
   * Monotonic counter bumped ONLY when actual transcript text changes (never on
   * transient mic energy spikes), so ambient noise cannot discard a valid
   * gatekeeper decision or strand a buffered prompt.
   */
  private transcriptEpoch = 0;
  private lastActivityAt = 0;
  private hadSecondChance = false;
  /** True only while microphone VAD detects active speech (used for turn timing) */
  private vadSpeaking = false;
  private transcriptSpeaking = false;

  private pauseTimer: number | undefined;
  private secondChanceTimer: number | undefined;
  private staleTimer: number | undefined;
  private commitTimer: number | undefined;
  private speechCheckTimer: number | undefined;
  private speakingHoldTimer: number | undefined;
  private goodbyeTimer: number | undefined;

  constructor(private readonly tta: TTAController, config: TTAVoiceConfig) {
    this.config = config;
    this.timings = { ...DEFAULT_VOICE_TIMINGS, ...config.timings };
    this.thresholds = { ...DEFAULT_VOICE_THRESHOLDS, ...config.thresholds };
  }

  private get timers() {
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

  setConfig(config: TTAVoiceConfig) {
    this.config = config;
    this.timings = { ...DEFAULT_VOICE_TIMINGS, ...config.timings };
    this.thresholds = { ...DEFAULT_VOICE_THRESHOLDS, ...config.thresholds };
  }

  // ---------------------------------------------------------------------------
  // lifecycle

  toggle = () => {
    if (this.state.status === "off" || this.state.status === "error") {
      void this.start();
    } else {
      this.stop();
    }
  };

  async start() {
    if (
      this.state.status === "connecting" ||
      this.state.status === "listening" ||
      this.state.status === "evaluating" ||
      this.state.status === "committing"
    ) {
      return;
    }

    this.clearAllTimers();
    this.timers.clearTimeout(this.goodbyeTimer);
    this.goodbyeTimer = undefined;
    this.sessionAbort = new AbortController();
    const { signal } = this.sessionAbort;

    this.set({
      ...INITIAL_STATE,
      status: "connecting",
    });

    const currentGen = this.tta.getInflightInfo();
    this.lastGeneration = currentGen
      ? { chatId: currentGen.chatId, messageId: currentGen.messageId }
      : null;
    this.isInterruptingForReplace = false;
    this.unsubscribeTTA = this.tta.subscribe(() => this.onTTAStateChange());
    this.preConnectChunks = [];
    this.preConnectStreamEnded = false;

    try {
      // Start mic capture immediately in parallel with token + WebSocket
      // handshake so anything spoken before `setupComplete` is buffered and
      // flushed once the stream opens (zero lost opening words).
      const audioPromise = this.config.transcriber.needsAudioStream
        ? startAudioCapture(this.tta.ownerWindow, {
            onAudioChunk: (pcm16) => this.handleAudioChunk(pcm16),
            onVadChange: (speaking) => this.onVadChange(speaking),
            onLevel: (audioLevel) => {
              if (Math.abs(audioLevel - this.state.audioLevel) > 0.04) {
                this.set({ audioLevel });
              }
            },
          }).then((audio) => {
            if (signal.aborted) {
              audio.stop();
              return null;
            }
            this.audio = audio;
            return audio;
          })
        : Promise.resolve(null);

      const sessionPromise = this.config.transcriber
        .connect(
          { onEvent: (event) => this.onTranscriptEvent(event) },
          signal,
          this.tta.ownerWindow,
        )
        .then((session) => {
          if (signal.aborted) {
            session.close();
            return null;
          }
          this.session = session;
          this.flushPreConnectAudio();
          return session;
        });

      await Promise.all([audioPromise, sessionPromise]);
      if (signal.aborted) {
        return;
      }

      this.set({ status: "listening", error: null });
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      this.teardownResources();
      this.set({
        status: "error",
        speaking: false,
        audioLevel: 0,
        error:
          error instanceof Error ? error.message : "Could not start voice mode",
      });
    }
  }

  stop = (opts?: { silent?: boolean }) => {
    // Idempotent when already stopped (preserves any in-progress goodbye fade)
    if (this.state.status === "off" && !opts?.silent) {
      return;
    }
    const wasActive =
      this.state.status !== "off" && this.state.status !== "error";
    this.teardownResources();
    this.timers.clearTimeout(this.goodbyeTimer);
    this.goodbyeTimer = undefined;

    if (wasActive && !opts?.silent) {
      const goodbye = pickGoodbye();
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

  toggleMute = () => {
    if (this.state.status === "off") {
      return;
    }
    const nextMuted = !this.state.muted;
    this.audio?.setMuted(nextMuted);
    if (nextMuted) {
      this.session?.endAudioStream?.();
    }
    this.set({
      muted: nextMuted,
      speaking: nextMuted ? false : this.state.speaking,
      audioLevel: nextMuted ? 0 : this.state.audioLevel,
    });
  };

  clearBuffer = () => {
    const discarded = this.getPendingText();
    this.cancelPendingCommit();
    this.clearAllTimers();
    this.evalAbort?.abort();
    this.evalAbort = null;
    this.hadSecondChance = false;
    if (discarded) {
      this.session?.consumeTurn?.(discarded);
    }
    this.set({
      buffer: "",
      interim: "",
      queuedForNextTurn: false,
      status: this.state.status === "off" ? "off" : "listening",
    });
  };

  /** Manual escape hatch: immediately dispatch everything currently buffered */
  sendNow = async (): Promise<boolean> => {
    const text = this.getPendingText();
    if (!text) {
      return false;
    }
    this.clearBuffer();
    const inflight = this.tta.getInflightInfo();
    if (inflight) {
      const merged = buildInterruptedPrompt(inflight.prompt, text);
      this.isInterruptingForReplace = true;
      try {
        return await this.tta.interruptAndSend(merged, { displayText: text });
      } finally {
        this.isInterruptingForReplace = false;
      }
    }
    return this.tta.sendPrompt(text);
  };

  /**
   * Programmatic speech injection (useful for tests & `?tta-mock` demo controls
   * so the full gatekeeper + interrupt/bulk-queue flow works without a mic).
   */
  injectSpeech = (text: string, opts?: { isFinal?: boolean }) => {
    if (this.state.status === "off" || this.state.status === "error") {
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

  private handleAudioChunk(pcm16: Int16Array) {
    if (this.session) {
      this.session.sendAudio(pcm16);
      return;
    }
    this.preConnectStreamEnded = false;
    if (this.preConnectChunks.length >= MAX_PRECONNECT_CHUNKS) {
      this.preConnectChunks.shift();
    }
    this.preConnectChunks.push(pcm16);
  }

  private flushPreConnectAudio() {
    if (!this.session || !this.preConnectChunks.length) {
      this.preConnectStreamEnded = false;
      return;
    }
    const buffered = this.preConnectChunks;
    const endedWhileConnecting = this.preConnectStreamEnded;
    this.preConnectChunks = [];
    this.preConnectStreamEnded = false;

    for (const chunk of buffered) {
      this.session.sendAudio(chunk);
    }
    if (endedWhileConnecting && !this.state.speaking) {
      this.session.endAudioStream?.();
    }
  }

  private teardownResources() {
    this.clearAllTimers();
    this.evalAbort?.abort();
    this.evalAbort = null;
    this.sessionAbort?.abort();
    this.sessionAbort = null;
    this.preConnectChunks = [];
    this.preConnectStreamEnded = false;
    this.audio?.stop();
    this.audio = null;
    this.session?.close();
    this.session = null;
    this.unsubscribeTTA?.();
    this.unsubscribeTTA = null;
    this.hadSecondChance = false;
    this.vadSpeaking = false;
    this.transcriptSpeaking = false;
    this.lastGeneration = null;
    this.isInterruptingForReplace = false;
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
      if (this.state.status === "committing") {
        this.set({ status: "listening" });
      }
    }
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
      this.cancelPendingCommit();
      this.timers.clearTimeout(this.pauseTimer);
      this.timers.clearTimeout(this.secondChanceTimer);
      this.timers.clearTimeout(this.staleTimer);
    } else {
      if (wasSpeaking) {
        // Tell Gemini Live STT the speaker paused so it flushes buffered audio
        // immediately instead of hanging waiting for more chunks.
        if (this.session) {
          this.session.endAudioStream?.();
        } else if (this.preConnectChunks.length) {
          this.preConnectStreamEnded = true;
        }
      }
      this.lastActivityAt = Date.now();
      if (this.hasPendingSpeech()) {
        this.schedulePauseEvaluation();
      }
    }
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
        this.transcriptEpoch++;
        this.lastActivityAt = Date.now();
        this.hadSecondChance = false;
        this.cancelPendingCommit();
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
        const nextBuffer = event.text.trim();
        if (nextBuffer === this.state.buffer && !this.state.interim) {
          return;
        }
        this.transcriptEpoch++;
        this.lastActivityAt = Date.now();
        this.hadSecondChance = false;
        this.cancelPendingCommit();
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
        this.transcriptEpoch++;
        this.lastActivityAt = Date.now();
        this.hadSecondChance = false;
        this.cancelPendingCommit();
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
      case "error":
        this.teardownResources();
        this.set({
          status: "error",
          speaking: false,
          audioLevel: 0,
          error: event.message,
        });
        break;
      case "closed":
        if (this.state.status !== "error") {
          this.teardownResources();
          this.set(INITIAL_STATE);
        }
        break;
    }
  }

  /**
   * Watches TTA generation lifecycle:
   * - If a generation is stopped externally (e.g. composer Stop button), end
   *   voice mode cleanly unless we aborted it internally for `interrupt_and_replace`.
   * - When a generation finishes normally, bulk-evaluate any additive follow-ups
   *   accumulated in `buffer`.
   */
  private onTTAStateChange() {
    const current = this.tta.getInflightInfo();
    const prev = this.lastGeneration;

    if (prev && !current) {
      this.lastGeneration = null;
      this.timers.clearTimeout(this.speechCheckTimer);
      this.speechCheckTimer = undefined;

      const wasInternalInterrupt = this.isInterruptingForReplace;
      const finishedChat = this.tta.getLoadedChat?.(prev.chatId);
      const finishedMsg = finishedChat?.messages.find(
        (m) => m.role === "assistant" && m.id === prev.messageId,
      );
      const wasStopped =
        finishedMsg?.role === "assistant" &&
        finishedMsg.status.kind === "stopped";

      if (wasStopped && !wasInternalInterrupt) {
        this.stop();
        return;
      }

      if (
        this.state.buffer.trim() &&
        !this.vadSpeaking &&
        !this.state.interim
      ) {
        this.set({ queuedForNextTurn: false });
        void this.evaluate({ bulkFlushAfterGeneration: true });
      } else {
        this.set({ queuedForNextTurn: false });
        if (this.hasPendingSpeech()) {
          this.schedulePauseEvaluation();
        }
      }
      return;
    }

    this.lastGeneration = current
      ? { chatId: current.chatId, messageId: current.messageId }
      : null;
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
      const remaining = Math.max(
        250,
        this.timings.secondChanceSilenceMs - this.timings.idlePauseMs,
      );
      this.secondChanceTimer = this.timers.setTimeout(() => {
        this.secondChanceTimer = undefined;
        if (this.hasPendingSpeech() && !this.vadSpeaking) {
          this.hadSecondChance = true;
          void this.evaluate({
            bulkFlushAfterGeneration: false,
            isSecondChance: true,
          });
        }
      }, remaining);
    }

    if (!this.tta.isGenerating) {
      this.staleTimer = this.timers.setTimeout(() => {
        this.staleTimer = undefined;
        if (
          !this.tta.isGenerating &&
          !this.vadSpeaking &&
          this.hasPendingSpeech()
        ) {
          this.clearBuffer();
        }
      }, this.timings.staleBufferMs);
    }
  }

  // ---------------------------------------------------------------------------
  // gatekeeper evaluation

  private async evaluate(opts: {
    bulkFlushAfterGeneration: boolean;
    isSecondChance?: boolean;
  }) {
    if (this.state.status === "off" || this.state.status === "error") {
      return;
    }

    const hasInterimOnly =
      !this.state.buffer.trim() && Boolean(this.state.interim.trim());
    const snapshotText = this.getPendingText();
    if (!snapshotText) {
      return;
    }

    const snapshotBufferLen = this.state.buffer.length;
    const epoch = this.transcriptEpoch;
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

    const { recentPrompts, canvasLabels, selectedLabels } =
      this.tta.getVoiceContext();

    this.set({ status: "evaluating" });

    let decision: TTAVoiceDecision;
    try {
      decision = await this.config.gatekeeper.decide(
        {
          buffer: snapshotText,
          silenceMs,
          generation: inflight
            ? {
                status: "generating",
                prompt: inflight.prompt,
                elapsedMs: Math.max(0, Date.now() - inflight.startedAt),
              }
            : { status: "idle" },
          recentPrompts,
          canvasLabels,
          selectedLabels,
          ...(this.config.includeAudioInGatekeeper
            ? { audioWavBase64: this.audio?.getRecentWavBase64() }
            : {}),
        },
        abort.signal,
      );
    } catch (error) {
      if (abort.signal.aborted) {
        return;
      }
      // Don't kill voice mode on a transient gatekeeper hiccup — stay listening
      // and schedule a retry so the buffer isn't stranded.
      this.set({
        status: "listening",
        error:
          error instanceof Error
            ? error.message
            : "Gatekeeper evaluation failed",
      });
      this.scheduleSecondChanceAndExpiry();
      return;
    }

    if (abort.signal.aborted || this.getSnapshot().status === "off") {
      return;
    }
    this.evalAbort = null;

    this.set({
      error: null,
      lastDecision: {
        action: decision.action,
        confidence: decision.confidence,
        latencyMs: decision.latencyMs,
        at: Date.now(),
      },
    });

    const newTextArrived = this.transcriptEpoch !== epoch;
    const isSecondChance = Boolean(
      opts.isSecondChance || opts.bulkFlushAfterGeneration,
    );
    const action = this.applyConfidenceGates(decision, {
      isGenerating: Boolean(inflight),
      isSecondChance,
    });

    // If new transcript words arrived during evaluation, discard non-interrupt
    // dispatches and make sure a follow-up pause check is armed.
    if (
      newTextArrived &&
      action !== "stop" &&
      action !== "interrupt_and_replace"
    ) {
      this.set({ status: "listening" });
      if (!this.pauseTimer && this.hasPendingSpeech()) {
        this.schedulePauseEvaluation();
      }
      return;
    }

    const consumeSnapshot = () => {
      this.session?.consumeTurn?.(snapshotText);
      const remainingBuffer = hasInterimOnly
        ? this.state.buffer
        : this.state.buffer.slice(snapshotBufferLen).trimStart();
      this.set({
        buffer: remainingBuffer,
        interim: newTextArrived ? this.state.interim : "",
        queuedForNextTurn: this.tta.isGenerating && Boolean(remainingBuffer),
      });
    };

    switch (action) {
      case "wait": {
        this.set({
          status: "listening",
          queuedForNextTurn:
            this.tta.isGenerating && Boolean(this.state.buffer),
        });
        this.scheduleSecondChanceAndExpiry();
        break;
      }

      case "ignore": {
        consumeSnapshot();
        this.hadSecondChance = false;
        this.set({ status: "listening" });
        break;
      }

      case "stop": {
        consumeSnapshot();
        this.hadSecondChance = false;
        this.tta.stop();
        // Stopping a generation also ends voice mode
        this.stop();
        break;
      }

      case "undo": {
        consumeSnapshot();
        this.hadSecondChance = false;
        if (this.tta.isGenerating) {
          this.tta.stop();
        } else {
          this.tta.undoLatestTurn();
        }
        this.set({ status: "listening" });
        break;
      }

      case "end_session": {
        this.stop();
        break;
      }

      case "interrupt_and_replace": {
        if (newTextArrived && inflight) {
          // Stop the bad generation immediately while staying in voice mode,
          // then wait for the user to finish speaking their full correction.
          this.isInterruptingForReplace = true;
          this.tta.stop();
          this.set({ status: "listening", queuedForNextTurn: false });
          if (!this.pauseTimer && this.hasPendingSpeech()) {
            this.schedulePauseEvaluation();
          }
          return;
        }
        consumeSnapshot();
        this.hadSecondChance = false;
        this.set({ status: "listening", queuedForNextTurn: false });
        const prompt = inflight
          ? buildInterruptedPrompt(inflight.prompt, snapshotText)
          : snapshotText;
        this.isInterruptingForReplace = true;
        try {
          await this.tta.interruptAndSend(prompt, {
            displayText: snapshotText,
          });
        } finally {
          this.isInterruptingForReplace = false;
        }
        break;
      }

      case "dispatch": {
        if (this.tta.isGenerating) {
          this.set({ status: "listening", queuedForNextTurn: true });
          return;
        }

        const commitNow = () => {
          this.commitTimer = undefined;
          if (this.transcriptEpoch !== epoch || this.state.status === "off") {
            if (this.state.status === "committing") {
              this.set({ status: "listening" });
            }
            return;
          }
          consumeSnapshot();
          this.hadSecondChance = false;
          this.set({ status: "listening" });
          this.tta.sendPrompt(snapshotText);
        };

        const skipGrace =
          this.timings.commitGraceMs <= 0 ||
          opts.bulkFlushAfterGeneration ||
          opts.isSecondChance ||
          decision.confidence >= HIGH_CONFIDENCE_IMMEDIATE_DISPATCH;

        if (!skipGrace) {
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

  private applyConfidenceGates(
    decision: TTAVoiceDecision,
    ctx: { isGenerating: boolean; isSecondChance: boolean },
  ): TTAVoiceAction {
    const { action, confidence, probabilities, readiness } = decision;
    switch (action) {
      case "interrupt_and_replace":
        return confidence >= this.thresholds.interruptConfidence
          ? "interrupt_and_replace"
          : "wait";
      case "stop":
        return confidence >= this.thresholds.stopConfidence ? "stop" : "wait";
      case "undo":
        return confidence >= this.thresholds.undoConfidence ? "undo" : "wait";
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
              (typeof readiness === "number" && readiness >= 0.85))
          ) {
            return "dispatch";
          }
        }
        return "wait";
      }
    }
  }
}
