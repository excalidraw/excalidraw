import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as audioModule from "./audio";
import {
  CumulativeTranscriptTracker,
  sliceCumulativeTranscript,
} from "./geminiTranscriber";
import { TTAVoiceController } from "./voiceController";

import type { TTAController } from "../core/controller";
import type {
  TTAVoiceDecision,
  TTAVoiceGatekeeperInput,
  TTAVoiceTranscriber,
  TTAVoiceTranscriptEvent,
} from "./types";

const createFakeTTA = () => {
  let inflight: {
    chatId: string;
    messageId: string;
    prompt: string;
    startedAt: number;
  } | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((fn) => fn());

  const sentPrompts: string[] = [];
  const interruptedPrompts: string[] = [];
  const stopCalls: number[] = [];
  const undoCalls: number[] = [];
  const assistantStatuses = new Map<string, "streaming" | "done" | "stopped">();

  const tta = {
    ownerWindow: window,
    get isGenerating() {
      return inflight !== null;
    },
    getInflightInfo: () => inflight,
    getLoadedChat: (chatId: string | null | undefined) =>
      chatId === "chat-1"
        ? {
            id: "chat-1",
            messages: [...assistantStatuses.entries()].map(([id, kind]) => ({
              role: "assistant" as const,
              id,
              status: { kind },
            })),
          }
        : null,
    getVoiceContext: () => ({
      recentPrompts: [...sentPrompts].slice(-3),
      canvasLabels: ["API Gateway", "Postgres"],
      selectedLabels: [] as string[],
    }),
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    sendPrompt: vi.fn((prompt: string) => {
      if (inflight) {
        return false;
      }
      sentPrompts.push(prompt);
      const messageId = `msg-${sentPrompts.length}`;
      assistantStatuses.set(messageId, "streaming");
      inflight = {
        chatId: "chat-1",
        messageId,
        prompt,
        startedAt: Date.now(),
      };
      notify();
      return true;
    }),
    interruptAndSend: vi.fn(async (prompt: string) => {
      if (inflight) {
        stopCalls.push(Date.now());
        assistantStatuses.set(inflight.messageId, "stopped");
        inflight = null;
        notify();
      }
      interruptedPrompts.push(prompt);
      sentPrompts.push(prompt);
      const messageId = `msg-${sentPrompts.length}`;
      assistantStatuses.set(messageId, "streaming");
      inflight = {
        chatId: "chat-1",
        messageId,
        prompt,
        startedAt: Date.now(),
      };
      notify();
      return true;
    }),
    stop: vi.fn(() => {
      stopCalls.push(Date.now());
      if (inflight) {
        assistantStatuses.set(inflight.messageId, "stopped");
      }
      inflight = null;
      notify();
    }),
    undoLatestTurn: vi.fn(() => {
      if (inflight) {
        return false;
      }
      undoCalls.push(Date.now());
      return true;
    }),
    finishGeneration: () => {
      if (inflight) {
        assistantStatuses.set(inflight.messageId, "done");
      }
      inflight = null;
      notify();
    },
  };

  return {
    tta,
    sentPrompts,
    interruptedPrompts,
    stopCalls,
    undoCalls,
  };
};

const createFakeTranscriber = () => {
  let emit: ((event: TTAVoiceTranscriptEvent) => void) | null = null;
  const transcriber: TTAVoiceTranscriber = {
    needsAudioStream: false,
    async connect({ onEvent }) {
      emit = onEvent;
      onEvent({ type: "ready" });
      return {
        sendAudio() {},
        close() {
          emit = null;
        },
      };
    },
  };
  return {
    transcriber,
    emit: (event: TTAVoiceTranscriptEvent) => emit?.(event),
  };
};

describe("TTAVoiceController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits on incomplete thought, then dispatches on second-chance silence", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const calls: TTAVoiceGatekeeperInput[] = [];
    const decide = vi.fn(
      async (input: TTAVoiceGatekeeperInput): Promise<TTAVoiceDecision> => {
        calls.push(input);
        if (calls.length === 1) {
          return { action: "wait", confidence: 0.85 };
        }
        return { action: "dispatch", confidence: 0.7 };
      },
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: {
        idlePauseMs: 500,
        secondChanceSilenceMs: 2000,
        commitGraceMs: 400,
      },
    });

    await voice.start();
    stt.emit({ type: "final", text: "Add a Redis cache" });

    // First pause -> gatekeeper says "wait"
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveLength(1);
    expect(fake.sentPrompts).toHaveLength(0);
    expect(voice.getSnapshot().buffer).toBe("Add a Redis cache");

    // Second-chance pause -> gatekeeper says "dispatch" (0.7 >= 0.55 second-chance bar)
    await vi.advanceTimersByTimeAsync(1500);
    expect(calls).toHaveLength(2);
    expect(fake.sentPrompts).toEqual(["Add a Redis cache"]);
    expect(voice.getSnapshot().buffer).toBe("");

    voice.stop();
  });

  it("cancels commit grace pulse when the user resumes speaking", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const decide = vi.fn(
      async (): Promise<TTAVoiceDecision> => ({
        action: "dispatch",
        // Medium confidence triggers the commit grace window (high >= 0.85 fires immediately)
        confidence: 0.75,
      }),
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 500, commitGraceMs: 500 },
    });

    await voice.start();
    stt.emit({ type: "final", text: "Draw an auth flow" });
    await vi.advanceTimersByTimeAsync(500);
    expect(voice.getSnapshot().status).toBe("committing");

    // User resumes talking 200ms into the 500ms commit window
    await vi.advanceTimersByTimeAsync(200);
    stt.emit({ type: "final", text: "with OAuth2 and PKCE" });
    expect(voice.getSnapshot().status).toBe("listening");
    expect(fake.sentPrompts).toHaveLength(0);

    // Wait for next pause + commit grace -> sends the combined prompt once
    await vi.advanceTimersByTimeAsync(1000);
    expect(fake.sentPrompts).toEqual([
      "Draw an auth flow with OAuth2 and PKCE",
    ]);

    voice.stop();
  });

  it("queues additive follow-ups while generating and bulk-dispatches when Turn 1 finishes", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const decide = vi.fn(
      async (input: TTAVoiceGatekeeperInput): Promise<TTAVoiceDecision> => {
        if (input.generation.status === "generating") {
          return { action: "wait", confidence: 0.9 };
        }
        return { action: "dispatch", confidence: 0.92 };
      },
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: {
        idlePauseMs: 500,
        generatingPauseMs: 300,
        commitGraceMs: 0,
      },
    });

    await voice.start();
    // Start Turn 1
    fake.tta.sendPrompt("Draw a microservices architecture");
    expect(fake.tta.isGenerating).toBe(true);

    // User adds two additive follow-ups while Turn 1 is still streaming
    stt.emit({ type: "final", text: "also add a Redis cache" });
    await vi.advanceTimersByTimeAsync(300);
    stt.emit({ type: "final", text: "and connect the worker to it" });
    await vi.advanceTimersByTimeAsync(300);

    expect(fake.stopCalls).toHaveLength(0);
    expect(voice.getSnapshot().queuedForNextTurn).toBe(true);
    expect(fake.sentPrompts).toEqual(["Draw a microservices architecture"]);

    // Turn 1 completes -> bulk-dispatches everything accumulated as Turn 2
    fake.tta.finishGeneration();
    await vi.advanceTimersByTimeAsync(50);

    expect(fake.sentPrompts).toEqual([
      "Draw a microservices architecture",
      "also add a Redis cache and connect the worker to it",
    ]);
    expect(voice.getSnapshot().buffer).toBe("");

    voice.stop();
  });

  it("interrupts and merges in-flight prompt + correction on high-confidence interrupt", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const decide = vi.fn(
      async (): Promise<TTAVoiceDecision> => ({
        action: "interrupt_and_replace",
        confidence: 0.91,
      }),
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { generatingPauseMs: 300 },
    });

    await voice.start();
    fake.tta.sendPrompt("Draw an OAuth2 login flow");

    stt.emit({ type: "final", text: "wait no, make it vertical instead" });
    await vi.advanceTimersByTimeAsync(300);

    expect(fake.tta.interruptAndSend).toHaveBeenCalledTimes(1);
    expect(fake.interruptedPrompts[0]).toContain("Draw an OAuth2 login flow");
    expect(fake.interruptedPrompts[0]).toContain(
      "wait no, make it vertical instead",
    );

    voice.stop();
  });

  it("ignores low-confidence interrupt and falls back to waiting", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const decide = vi.fn(
      async (): Promise<TTAVoiceDecision> => ({
        action: "interrupt_and_replace",
        confidence: 0.55, // below default 0.80 threshold
      }),
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { generatingPauseMs: 300 },
    });

    await voice.start();
    fake.tta.sendPrompt("Draw an OAuth2 login flow");

    stt.emit({ type: "final", text: "maybe make it taller" });
    await vi.advanceTimersByTimeAsync(300);

    expect(fake.tta.interruptAndSend).not.toHaveBeenCalled();
    expect(fake.tta.stop).not.toHaveBeenCalled();
    expect(voice.getSnapshot().buffer).toBe("maybe make it taller");

    voice.stop();
  });

  it("handles ignore, undo, and stop (which also ends voice mode)", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    let nextDecision: TTAVoiceDecision = { action: "ignore", confidence: 0.92 };
    const decide = vi.fn(async () => nextDecision);

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 300, generatingPauseMs: 300 },
    });

    await voice.start();

    // 1) ignore chatter while idle
    stt.emit({ type: "final", text: "hmm let me think" });
    await vi.advanceTimersByTimeAsync(300);
    expect(voice.getSnapshot().buffer).toBe("");
    expect(fake.sentPrompts).toHaveLength(0);

    // 2) undo while idle
    nextDecision = { action: "undo", confidence: 0.95 };
    stt.emit({ type: "final", text: "undo that" });
    await vi.advanceTimersByTimeAsync(300);
    expect(fake.tta.undoLatestTurn).toHaveBeenCalledTimes(1);
    expect(voice.getSnapshot().buffer).toBe("");

    // 3) spoken "stop" while generating aborts generation AND ends voice mode
    nextDecision = { action: "stop", confidence: 0.95 };
    fake.tta.sendPrompt("Draw something");
    stt.emit({ type: "final", text: "stop" });
    await vi.advanceTimersByTimeAsync(300);
    expect(fake.tta.stop).toHaveBeenCalledTimes(1);
    expect(voice.getSnapshot().status).toBe("off");
    expect(voice.getSnapshot().goodbye).toBeTruthy();
  });

  it("ends voice mode when the generation is stopped externally (e.g. Stop button), but NOT on interrupt_and_replace", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const decide = vi.fn(
      async (): Promise<TTAVoiceDecision> => ({
        action: "interrupt_and_replace",
        confidence: 0.94,
      }),
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { generatingPauseMs: 300 },
    });

    await voice.start();
    fake.tta.sendPrompt("Draw a flowchart");

    // Interrupt-and-replace aborts Turn 1 internally -> voice mode MUST stay on
    stt.emit({ type: "replace", text: "make it a sequence diagram instead" });
    await vi.advanceTimersByTimeAsync(300);
    expect(voice.getSnapshot().status).toBe("listening");

    // Clicking the Stop button stops Turn 2 externally -> voice mode MUST end
    fake.tta.stop();
    expect(voice.getSnapshot().status).toBe("off");
    expect(voice.getSnapshot().goodbye).toBeTruthy();
  });

  it("resolves ambiguous second-chance chatter decisively by ignoring instead of stranding it", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const decide = vi.fn(
      async (): Promise<TTAVoiceDecision> => ({
        action: "ignore",
        confidence: 0.52, // below first-pass 0.65 threshold
        probabilities: { ignore: 0.52, wait: 0.35, dispatch: 0.13 },
      }),
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 400, secondChanceSilenceMs: 1200 },
    });

    await voice.start();
    stt.emit({ type: "replace", text: "um yeah okay" });

    // First pass waits
    await vi.advanceTimersByTimeAsync(400);
    expect(voice.getSnapshot().buffer).toBe("um yeah okay");

    // Second pass clears decisively instead of stranding
    await vi.advanceTimersByTimeAsync(800);
    expect(voice.getSnapshot().buffer).toBe("");
    expect(fake.sentPrompts).toHaveLength(0);

    voice.stop({ silent: true });
  });

  it("discards stale idle dispatch if user speaks during gatekeeper round-trip", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    let resolveDecide!: (decision: TTAVoiceDecision) => void;
    const decide = vi.fn(
      () =>
        new Promise<TTAVoiceDecision>((resolve) => {
          resolveDecide = resolve;
        }),
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 300, commitGraceMs: 0 },
    });

    await voice.start();
    stt.emit({ type: "final", text: "Add a database" });
    await vi.advanceTimersByTimeAsync(300);
    expect(decide).toHaveBeenCalledTimes(1);

    // User resumes talking while the first gatekeeper call is still in-flight
    stt.emit({ type: "final", text: "and replicate it across two regions" });
    resolveDecide({ action: "dispatch", confidence: 0.95 });
    await Promise.resolve();

    // First stale decision must NOT dispatch!
    expect(fake.sentPrompts).toHaveLength(0);
    expect(voice.getSnapshot().buffer).toBe(
      "Add a database and replicate it across two regions",
    );

    voice.stop();
  });

  it("second-chance fallback dispatches actionable text instead of stranding it", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const decide = vi.fn(
      async (): Promise<TTAVoiceDecision> => ({
        action: "wait",
        confidence: 0.55,
        probabilities: { wait: 0.55, dispatch: 0.4, ignore: 0.05 },
        readiness: 1.3,
      }),
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 400, secondChanceSilenceMs: 1200 },
    });

    await voice.start();
    stt.emit({ type: "replace", text: "Make it red." });

    // First pause -> wait
    await vi.advanceTimersByTimeAsync(400);
    expect(fake.sentPrompts).toHaveLength(0);

    // Second-chance pause -> fallback dispatches because readiness >= 1.0 & not chatter
    await vi.advanceTimersByTimeAsync(800);
    expect(fake.sentPrompts).toEqual(["Make it red."]);

    voice.stop();
  });

  it("passes clean spoken displayText on interrupt without metadata in chat bubbles", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const decide = vi.fn(
      async (): Promise<TTAVoiceDecision> => ({
        action: "interrupt_and_replace",
        confidence: 0.94,
      }),
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { generatingPauseMs: 300 },
    });

    await voice.start();
    fake.tta.sendPrompt("Draw an OAuth2 login flow");
    stt.emit({ type: "replace", text: "actually make it vertical" });
    await vi.advanceTimersByTimeAsync(300);

    expect(fake.tta.interruptAndSend).toHaveBeenCalledWith(
      expect.stringContaining("Draw an OAuth2 login flow"),
      { displayText: "actually make it vertical" },
    );

    voice.stop();
  });

  it("starts recording immediately and flushes pre-connect audio + endAudioStream once handshake completes", async () => {
    const fake = createFakeTTA();
    let captureCallbacks!: audioModule.AudioCaptureCallbacks;
    const stopAudio = vi.fn();
    const audioSpy = vi
      .spyOn(audioModule, "startAudioCapture")
      .mockImplementation(async (_win, callbacks) => {
        captureCallbacks = callbacks;
        return {
          setMuted: vi.fn(),
          getRecentWavBase64: () => undefined,
          stop: stopAudio,
        };
      });

    let resolveConnect!: (session: {
      sendAudio: (pcm: Int16Array) => void;
      endAudioStream: () => void;
      close: () => void;
    }) => void;
    const sentChunks: Int16Array[] = [];
    const endAudioStream = vi.fn();

    const slowTranscriber: TTAVoiceTranscriber = {
      needsAudioStream: true,
      connect: () =>
        new Promise((resolve) => {
          resolveConnect = resolve;
        }),
    };

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: slowTranscriber,
      gatekeeper: {
        decide: async () => ({ action: "wait", confidence: 0.9 }),
      },
    });

    const startPromise = voice.start();
    // Let startAudioCapture resolve while transcriber.connect is still pending
    await Promise.resolve();
    expect(audioSpy).toHaveBeenCalledTimes(1);

    // User speaks and finishes before the WebSocket handshake completes!
    const chunk1 = new Int16Array([100, 200]);
    const chunk2 = new Int16Array([300, 400]);
    captureCallbacks.onVadChange(true);
    captureCallbacks.onAudioChunk(chunk1);
    captureCallbacks.onAudioChunk(chunk2);
    captureCallbacks.onVadChange(false);

    // Now the WebSocket handshake finishes
    resolveConnect({
      sendAudio: (pcm) => sentChunks.push(pcm),
      endAudioStream,
      close: vi.fn(),
    });
    await startPromise;

    expect(sentChunks).toEqual([chunk1, chunk2]);
    expect(endAudioStream).toHaveBeenCalledTimes(1);

    voice.stop();
    expect(stopAudio).toHaveBeenCalledTimes(1);
    audioSpy.mockRestore();
  });

  it("ends the voice session on high-confidence end_session and ignores low-confidence ones", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    let nextDecision: TTAVoiceDecision = {
      action: "end_session",
      confidence: 0.6, // below 0.82 threshold
    };
    const decide = vi.fn(async () => nextDecision);

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 300 },
    });

    await voice.start();
    stt.emit({ type: "replace", text: "maybe stop listening" });
    await vi.advanceTimersByTimeAsync(300);
    expect(voice.getSnapshot().status).toBe("listening");

    nextDecision = { action: "end_session", confidence: 0.96 };
    stt.emit({ type: "replace", text: "turn off voice mode" });
    await vi.advanceTimersByTimeAsync(300);
    expect(voice.getSnapshot().status).toBe("off");
    expect(voice.getSnapshot().goodbye).toBeTruthy();
    expect(fake.sentPrompts).toHaveLength(0);

    // Goodbye clears automatically after the die-down animation finishes
    await vi.advanceTimersByTimeAsync(1700);
    expect(voice.getSnapshot().goodbye).toBeNull();
  });
});

describe("sliceCumulativeTranscript", () => {
  it("strips prior turns and suppresses retroactive edits without ghost turns", () => {
    // Turn 1: "Make it red."
    const t1 = sliceCumulativeTranscript("Make it red.", []);
    expect(t1).toEqual({ text: "Make it red.", reset: false });

    // Turn 2: cumulative transcript includes Turn 1 + Turn 2
    const consumed1 = ["make", "it", "red"];
    const t2 = sliceCumulativeTranscript(
      "Make it red. Remove background from the rows and keep the headings.",
      consumed1,
    );
    expect(t2).toEqual({
      text: "Remove background from the rows and keep the headings.",
      reset: false,
    });

    // Turn 3: Gemini retroactively tweaks "red" -> "right" with no new words
    const consumed2 = [
      ...consumed1,
      "remove",
      "background",
      "from",
      "the",
      "rows",
      "and",
      "keep",
      "the",
      "headings",
    ];
    const t3 = sliceCumulativeTranscript(
      "Make it right. Remove background from the rows and keep the headings.",
      consumed2,
    );
    expect(t3).toEqual({ text: "", reset: false });

    // Turn 4: New sentence appended after the retroactively edited prefix
    const t4 = sliceCumulativeTranscript(
      "Make it right. Remove background from the rows and keep the headings. Add a footer row.",
      consumed2,
    );
    expect(t4).toEqual({ text: "Add a footer row.", reset: false });

    // Fresh utterance if server resets its cumulative transcript
    const tFresh = sliceCumulativeTranscript(
      "Draw a cloud diagram.",
      consumed2,
    );
    expect(tFresh).toEqual({ text: "Draw a cloud diagram.", reset: true });
  });
});

describe("CumulativeTranscriptTracker", () => {
  it("accumulates multiple sentences across pauses within the same voice message (server resets after audioStreamEnd)", () => {
    const tracker = new CumulativeTranscriptTracker();

    // Sentence 1
    expect(tracker.onFinal("Draw a microservices diagram.")).toEqual({
      type: "replace",
      text: "Draw a microservices diagram.",
    });
    tracker.onTurnComplete();

    // Pause -> gatekeeper waited -> Sentence 2 arrives as a fresh server segment
    expect(tracker.onInterim("Add a Redis cache")).toEqual({
      type: "interim",
      text: "Add a Redis cache",
    });
    expect(tracker.onFinal("Add a Redis cache next to Postgres.")).toEqual({
      type: "replace",
      text: "Draw a microservices diagram. Add a Redis cache next to Postgres.",
    });
    tracker.onTurnComplete();

    // Sentence 3 even without an intervening turnComplete
    expect(tracker.onFinal("Make the arrows blue.")).toEqual({
      type: "replace",
      text: "Draw a microservices diagram. Add a Redis cache next to Postgres. Make the arrows blue.",
    });

    // Now the message is dispatched -> next message starts clean!
    tracker.consumeTurn(
      "Draw a microservices diagram. Add a Redis cache next to Postgres. Make the arrows blue.",
    );
    expect(tracker.onFinal("Actually make the boxes green.")).toEqual({
      type: "replace",
      text: "Actually make the boxes green.",
    });
  });

  it("accumulates across pauses WITHOUT duplicating when server stays cumulative, and strips across messages", () => {
    const tracker = new CumulativeTranscriptTracker();

    // Sentence 1
    expect(tracker.onFinal("Make it red.")).toEqual({
      type: "replace",
      text: "Make it red.",
    });
    tracker.onTurnComplete();

    // Message 1 dispatched
    tracker.consumeTurn("Make it red.");

    // Message 2 arrives cumulatively containing Message 1 + Message 2 sentence 1
    expect(
      tracker.onFinal("Make it red. Remove background from the rows."),
    ).toEqual({
      type: "replace",
      text: "Remove background from the rows.",
    });
    tracker.onTurnComplete();

    // User pauses, then adds Message 2 sentence 2 (server still cumulative)
    expect(
      tracker.onFinal(
        "Make it red. Remove background from the rows. Keep the headings.",
      ),
    ).toEqual({
      type: "replace",
      text: "Remove background from the rows. Keep the headings.",
    });
    tracker.onTurnComplete();

    // Message 2 dispatched
    tracker.consumeTurn("Remove background from the rows. Keep the headings.");

    // Server sends retroactive tweak ("red" -> "right") with no new speech -> suppressed!
    expect(
      tracker.onFinal(
        "Make it right. Remove background from the rows. Keep the headings.",
      ),
    ).toBeNull();
  });

  it("preserves prior sentence even when server resets without turnComplete", () => {
    const tracker = new CumulativeTranscriptTracker();

    expect(tracker.onFinal("Draw a login form")).toEqual({
      type: "replace",
      text: "Draw a login form",
    });
    // Server refines same segment cumulatively -> replaces in-place (no duplication)
    expect(tracker.onFinal("Draw a login form with email")).toEqual({
      type: "replace",
      text: "Draw a login form with email",
    });
    // Server resets directly to a fresh second sentence without turnComplete -> accumulates!
    expect(tracker.onFinal("and add a forgot password link.")).toEqual({
      type: "replace",
      text: "Draw a login form with email and add a forgot password link.",
    });
  });
});
