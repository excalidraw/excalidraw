import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as audioModule from "./audio";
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
  /** prompts taken out of the chat by `replaceLatestTurn` */
  const replacedPrompts: string[] = [];
  const assistantStatuses = new Map<string, "streaming" | "done" | "stopped">();

  const tta = {
    ownerWindow: window,
    get isGenerating() {
      return inflight !== null;
    },
    getInflightInfo: () => inflight,
    getSnapshot: () => ({ activeChatId: null as string | null }),
    saveUnsentPrompt: vi.fn((_text: string, _opts: unknown) => "chat-1"),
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
    // like the real one, this only aborts: the generation ends a tick later
    stop: vi.fn(() => {
      stopCalls.push(Date.now());
      const stopping = inflight;
      void Promise.resolve().then(() => {
        if (stopping && inflight === stopping) {
          assistantStatuses.set(stopping.messageId, "stopped");
          inflight = null;
          notify();
        }
      });
    }),
    undoTurn: vi.fn((messageId: string) => {
      if (!inflight) {
        undoCalls.push(Date.now());
        assistantStatuses.delete(messageId);
      }
    }),
    undoLatestTurn: vi.fn(() => {
      if (inflight) {
        return false;
      }
      undoCalls.push(Date.now());
      return true;
    }),
    /** stops what runs, takes the latest turn out of the chat, sends */
    replaceLatestTurn: vi.fn(async (prompt: string) => {
      if (inflight) {
        stopCalls.push(Date.now());
        assistantStatuses.set(inflight.messageId, "stopped");
        inflight = null;
        notify();
      }
      replacedPrompts.push(sentPrompts.pop()!);
      sentPrompts.push(prompt);
      const messageId = `msg-${sentPrompts.length}-${replacedPrompts.length}`;
      assistantStatuses.set(messageId, "streaming");
      inflight = { chatId: "chat-1", messageId, prompt, startedAt: Date.now() };
      notify();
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
    replacedPrompts,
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
    vi.unstubAllEnvs();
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

  describe("speech that is the rest of the prompt just sent", () => {
    /** the gatekeeper: the whole sentence is finished once it ends in "." */
    const setup = () => {
      const fake = createFakeTTA();
      const stt = createFakeTranscriber();
      const decide = vi.fn(
        async (input: TTAVoiceGatekeeperInput): Promise<TTAVoiceDecision> =>
          input.buffer.startsWith("Make")
            ? { action: "dispatch", confidence: 0.99 }
            : {
                action: "continue",
                confidence: 0.94,
                sentenceReadiness: input.buffer.endsWith(".") ? 0.9 : 0.1,
              },
      );
      const voice = new TTAVoiceController(
        fake.tta as unknown as TTAController,
        {
          transcriber: stt.transcriber,
          gatekeeper: { decide },
          timings: { idlePauseMs: 300, generatingPauseMs: 300 },
        },
      );
      return { fake, stt, decide, voice };
    };
    const say = async (
      stt: ReturnType<typeof createFakeTranscriber>,
      text: string,
    ) => {
      stt.emit({ type: "final", text });
      await vi.advanceTimersByTimeAsync(300);
    };

    it("sends the whole sentence in place of the running turn", async () => {
      const { fake, stt, voice } = setup();
      await voice.start();
      await say(stt, "Make the user interviews green");
      expect(fake.sentPrompts).toEqual(["Make the user interviews green"]);

      await say(stt, "background.");
      expect(fake.tta.replaceLatestTurn).toHaveBeenCalledTimes(1);
      expect(fake.replacedPrompts).toEqual(["Make the user interviews green"]);
      expect(fake.sentPrompts).toEqual([
        "Make the user interviews green background.",
      ]);
      expect(voice.getSnapshot().buffer).toBe("");
      voice.stop();
    });

    it("stops the running turn at once, but sends only when the sentence is finished", async () => {
      const { fake, stt, voice } = setup();
      await voice.start();
      await say(stt, "Make four boxes coming out of the label");
      await say(stt, "node with");
      // the first part is going to be replaced: no need to finish it
      expect(fake.tta.stop).toHaveBeenCalledTimes(1);
      expect(fake.tta.replaceLatestTurn).not.toHaveBeenCalled();

      await say(stt, "arrows connected to it.");
      expect(fake.tta.replaceLatestTurn).toHaveBeenCalledTimes(1);
      expect(fake.sentPrompts).toEqual([
        "Make four boxes coming out of the label node with arrows connected to it.",
      ]);
      voice.stop();
    });

    describe("once it stopped the turn for the rest of the sentence", () => {
      const setupWith = (decideFor: (buffer: string) => TTAVoiceDecision) => {
        const fake = createFakeTTA();
        const stt = createFakeTranscriber();
        const decide = vi.fn(async (input: TTAVoiceGatekeeperInput) =>
          input.buffer.startsWith("Can you")
            ? ({ action: "dispatch", confidence: 0.99 } as const)
            : decideFor(input.buffer),
        );
        const voice = new TTAVoiceController(
          fake.tta as unknown as TTAController,
          {
            transcriber: stt.transcriber,
            gatekeeper: { decide },
            timings: { idlePauseMs: 300, generatingPauseMs: 300 },
          },
        );
        return { fake, stt, voice };
      };

      it("sends the whole sentence also when the gatekeeper is less sure the second time", async () => {
        // rzewnBxN-F5t6p6Bar56K: "continue" at 0.71 stopped the turn, then
        // 0.68 and 0.60 (under the bar) left it stopped until the rest expired
        const { fake, stt, voice } = setupWith((buffer) =>
          buffer.endsWith(".")
            ? { action: "continue", confidence: 0.68, sentenceReadiness: 0.85 }
            : { action: "continue", confidence: 0.71, sentenceReadiness: 0.1 },
        );
        await voice.start();
        await say(stt, "Can you make a hexagon");
        await say(stt, "with a");
        expect(fake.tta.stop).toHaveBeenCalledTimes(1);
        expect(fake.tta.replaceLatestTurn).not.toHaveBeenCalled();

        await say(stt, "red outline.");
        expect(fake.sentPrompts).toEqual([
          "Can you make a hexagon with a red outline.",
        ]);
        voice.stop();
      });

      it("sends it when the user stops talking, whatever the gatekeeper makes of the rest", async () => {
        const { fake, stt, voice } = setupWith((buffer) =>
          buffer === "with, uh"
            ? { action: "continue", confidence: 0.8, sentenceReadiness: 0.2 }
            : { action: "ignore", confidence: 0.9 },
        );
        await voice.start();
        await say(stt, "Can you make a hexagon");
        await say(stt, "with, uh");
        expect(fake.tta.stop).toHaveBeenCalledTimes(1);

        // the rest is gatekept as chatter: the turn isn't left stopped, it
        // goes out once the user is quiet
        await say(stt, "hmm");
        expect(fake.tta.replaceLatestTurn).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(6000);
        expect(fake.sentPrompts).toEqual([
          "Can you make a hexagon with, uh hmm",
        ]);
        voice.stop();
      });
    });

    it("sends an unfinished-sounding sentence once the user stays quiet", async () => {
      const { fake, stt, voice } = setup();
      await voice.start();
      await say(stt, "Make four boxes coming out of the label");
      await say(stt, "node with");
      expect(fake.tta.replaceLatestTurn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1500);
      expect(fake.sentPrompts).toEqual([
        "Make four boxes coming out of the label node with",
      ]);
      voice.stop();
    });

    it("replaces the finished turn when the rest comes right after it", async () => {
      const { fake, stt, decide, voice } = setup();
      await voice.start();
      await say(stt, "Make the user interviews green");
      fake.tta.finishGeneration();

      await say(stt, "background.");
      expect(decide.mock.calls.at(-1)![0].generation).toMatchObject({
        status: "idle",
        lastPrompt: "Make the user interviews green",
      });
      expect(fake.replacedPrompts).toEqual(["Make the user interviews green"]);
      expect(fake.sentPrompts).toEqual([
        "Make the user interviews green background.",
      ]);
      voice.stop();
    });

    it("isn't offered for speech that begins long after the prompt", async () => {
      const { fake, stt, decide, voice } = setup();
      await voice.start();
      await say(stt, "Make the user interviews green");
      fake.tta.finishGeneration();
      await vi.advanceTimersByTimeAsync(10_000);

      await say(stt, "background.");
      expect(decide.mock.calls.at(-1)![0].generation).toEqual({
        status: "idle",
      });
      voice.stop();
    });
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

  it("handles ignore and undo, and a spoken stop ends the generation but not voice mode", async () => {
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

    // 3) spoken "stop" while generating aborts the generation only
    nextDecision = { action: "stop", confidence: 0.95 };
    fake.tta.sendPrompt("Draw something");
    stt.emit({ type: "final", text: "stop" });
    await vi.advanceTimersByTimeAsync(300);
    expect(fake.tta.stop).toHaveBeenCalledTimes(1);
    expect(fake.tta.isGenerating).toBe(false);
    expect(voice.getSnapshot().status).toBe("listening");
    expect(voice.getSnapshot().buffer).toBe("");

    voice.stop({ silent: true });
  });

  it("undoes the drawing being generated when undo is said mid-generation, staying in voice mode", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: {
        decide: async () => ({ action: "undo", confidence: 0.95 }),
      },
      timings: { generatingPauseMs: 300 },
    });

    await voice.start();
    fake.tta.sendPrompt("Draw a flowchart");
    stt.emit({ type: "final", text: "undo that" });
    await vi.advanceTimersByTimeAsync(300);

    expect(fake.tta.stop).toHaveBeenCalledTimes(1);
    // that turn is taken back once it has stopped (not while it ran, and not
    // whatever turn is latest in the chat shown)
    expect(fake.tta.undoTurn).toHaveBeenCalledWith("msg-1", { select: false });
    expect(fake.undoCalls).toHaveLength(1);
    expect(fake.tta.undoLatestTurn).not.toHaveBeenCalled();
    expect(voice.getSnapshot().status).toBe("listening");

    voice.stop({ silent: true });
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
    await Promise.resolve();
    expect(voice.getSnapshot().status).toBe("off");
    expect(voice.getSnapshot().goodbye).not.toBeNull();
  });

  it("stays on when a generation is stopped to start over with what the user typed", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: {
        decide: async () => ({ action: "wait", confidence: 0.9 }),
      },
    });

    await voice.start();
    fake.tta.sendPrompt("Draw a flowchart");
    // the controller stops the turn itself, to send it again as a whole
    Object.assign(fake.tta, { isBeingReplaced: () => true });
    fake.tta.stop();
    await Promise.resolve();
    expect(voice.getSnapshot().status).toBe("listening");

    voice.stop({ silent: true });
  });

  it("tells the gatekeeper what goes along with the next prompt", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const attached = {
      images: 1,
      data: [{ name: "sales.csv", chars: 120, preview: "region,total" }],
    };
    const getContext = fake.tta.getVoiceContext;
    Object.assign(fake.tta, {
      getVoiceContext: () => ({ ...getContext(), attached }),
    });
    const decide = vi.fn(
      async (): Promise<TTAVoiceDecision> => ({
        action: "dispatch",
        confidence: 0.95,
      }),
    );
    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 300 },
    });

    await voice.start();
    stt.emit({ type: "final", text: "make a table from this" });
    await vi.advanceTimersByTimeAsync(300);
    expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({ attached }),
      expect.anything(),
    );

    voice.stop({ silent: true });
  });

  it("interrupts a generation while the user is still talking, then sends the correction with the prompt it corrects", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    let nextDecision: TTAVoiceDecision = {
      action: "interrupt_and_replace",
      confidence: 0.94,
    };
    let release!: () => void;
    const decide = vi.fn(async () => {
      const decision = nextDecision;
      if (decision.action === "interrupt_and_replace") {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return decision;
    });

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 300, generatingPauseMs: 300, commitGraceMs: 0 },
    });

    await voice.start();
    fake.tta.sendPrompt("Draw an OAuth2 login flow");

    stt.emit({ type: "replace", text: "wait no" });
    await vi.advanceTimersByTimeAsync(300);
    // the user keeps talking while the gatekeeper decides
    stt.emit({ type: "replace", text: "wait no make it" });
    nextDecision = { action: "wait", confidence: 0.9 };
    release();
    await vi.advanceTimersByTimeAsync(10);

    // the generation is stopped at once, voice mode stays on
    expect(fake.tta.stop).toHaveBeenCalledTimes(1);
    expect(fake.tta.isGenerating).toBe(false);
    expect(voice.getSnapshot().status).not.toBe("off");

    nextDecision = { action: "dispatch", confidence: 0.95 };
    stt.emit({ type: "replace", text: "wait no make it vertical" });
    await vi.advanceTimersByTimeAsync(300);

    expect(fake.tta.sendPrompt).toHaveBeenLastCalledWith(
      expect.stringMatching(/Draw an OAuth2 login flow[^]*make it vertical/),
      { displayText: "wait no make it vertical", inputSource: "voice" },
    );

    // the interrupt is over: the Stop button ends voice mode again
    fake.tta.stop();
    await Promise.resolve();
    expect(voice.getSnapshot().status).toBe("off");
  });

  it("keeps the speech when TTA refuses the prompt", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    fake.tta.sendPrompt.mockReturnValueOnce(false);

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: {
        decide: async () => ({ action: "dispatch", confidence: 0.95 }),
      },
      timings: { idlePauseMs: 300 },
    });

    await voice.start();
    stt.emit({ type: "replace", text: "add a database" });
    await vi.advanceTimersByTimeAsync(300);

    expect(voice.getSnapshot().buffer).toBe("add a database");
    expect(voice.getSnapshot().error?.code).toBe("send_failed");

    // the user sends it by hand
    await voice.sendNow();
    expect(fake.sentPrompts).toEqual(["add a database"]);
    expect(voice.getSnapshot().buffer).toBe("");
    expect(voice.getSnapshot().error).toBeNull();

    voice.stop({ silent: true });
  });

  it("keeps the speech when TTA refuses what is sent by hand", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    fake.tta.sendPrompt.mockReturnValueOnce(false);

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: {
        decide: async () => ({ action: "wait", confidence: 0.9 }),
      },
      timings: { idlePauseMs: 300 },
    });

    await voice.start();
    stt.emit({ type: "final", text: "add a database" });
    expect(await voice.sendNow()).toBe(false);
    expect(voice.getSnapshot().buffer).toBe("add a database");
    expect(voice.getSnapshot().error?.code).toBe("send_failed");

    // what is said next goes after it
    stt.emit({ type: "final", text: "and a cache" });
    expect(await voice.sendNow()).toBe(true);
    expect(fake.sentPrompts).toEqual(["add a database and a cache"]);

    voice.stop({ silent: true });
  });

  it("keeps a correction TTA refuses, still to be sent with the prompt it corrects", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    let nextDecision: TTAVoiceDecision = {
      action: "interrupt_and_replace",
      confidence: 0.94,
    };
    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide: async () => nextDecision },
      timings: { idlePauseMs: 300, generatingPauseMs: 300, commitGraceMs: 0 },
    });

    await voice.start();
    fake.tta.sendPrompt("Draw an OAuth2 login flow");
    // the generation is stopped, but the replacement is refused (quota)
    fake.tta.interruptAndSend.mockImplementationOnce(async () => {
      fake.tta.stop();
      await Promise.resolve();
      return false;
    });
    stt.emit({ type: "final", text: "make it vertical" });
    await vi.advanceTimersByTimeAsync(300);

    expect(fake.tta.isGenerating).toBe(false);
    expect(voice.getSnapshot().status).toBe("listening");
    expect(voice.getSnapshot().buffer).toBe("make it vertical");
    expect(voice.getSnapshot().error?.code).toBe("send_failed");

    nextDecision = { action: "dispatch", confidence: 0.95 };
    stt.emit({ type: "final", text: "please" });
    await vi.advanceTimersByTimeAsync(300);
    expect(fake.tta.sendPrompt).toHaveBeenLastCalledWith(
      expect.stringMatching(
        /Draw an OAuth2 login flow[^]*make it vertical please/,
      ),
      { displayText: "make it vertical please", inputSource: "voice" },
    );

    voice.stop({ silent: true });
  });

  it("keeps the speech and retries when the gatekeeper fails", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const decide = vi
      .fn<() => Promise<TTAVoiceDecision>>()
      .mockRejectedValueOnce(new Error("HTTP 429"))
      .mockResolvedValue({ action: "dispatch", confidence: 0.95 });

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 300, staleBufferMs: 1000 },
    });

    await voice.start();
    stt.emit({ type: "replace", text: "add a database" });
    await vi.advanceTimersByTimeAsync(300);
    expect(voice.getSnapshot().error?.code).toBe("gatekeeper");

    // longer than the stale timeout: a failed call doesn't expire the speech
    await vi.advanceTimersByTimeAsync(1200);
    expect(voice.getSnapshot().buffer).toBe("add a database");

    await vi.advanceTimersByTimeAsync(300);
    expect(fake.sentPrompts).toEqual(["add a database"]);
    expect(voice.getSnapshot().error).toBeNull();

    voice.stop({ silent: true });
  });

  it("keeps speech that waited too long for the rest in the chat", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: {
        decide: async () => ({ action: "wait", confidence: 0.9 }),
      },
      timings: {
        idlePauseMs: 300,
        secondChanceSilenceMs: 600,
        staleBufferMs: 2000,
      },
    });

    await voice.start();
    stt.emit({ type: "replace", text: "make the boxes" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(voice.getSnapshot().buffer).toBe("");
    expect(fake.sentPrompts).toHaveLength(0);
    expect(fake.tta.saveUnsentPrompt).toHaveBeenCalledWith("make the boxes", {
      reason: "expired",
      voice: { slug: "v1" },
    });

    voice.stop({ silent: true });
  });

  it("reconnects when the transcription connection drops, keeping the pending speech", async () => {
    const fake = createFakeTTA();
    const emitters: ((event: TTAVoiceTranscriptEvent) => void)[] = [];
    const transcriber: TTAVoiceTranscriber = {
      needsAudioStream: false,
      async connect({ onEvent }) {
        emitters.push(onEvent);
        return { sendAudio() {}, close() {} };
      },
    };

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber,
      gatekeeper: {
        decide: async () => ({ action: "wait", confidence: 0.9 }),
      },
      timings: { idlePauseMs: 300 },
    });

    await voice.start();
    emitters[0]({ type: "replace", text: "add a box" });
    emitters[0]({ type: "interim", text: "and then" });
    emitters[0]({ type: "error", message: "disconnected (1006)" });
    emitters[0]({ type: "closed" });
    await vi.advanceTimersByTimeAsync(0);

    expect(emitters).toHaveLength(2);
    expect(voice.getSnapshot().status).not.toBe("error");
    expect(voice.getSnapshot().reconnecting).toBe(false);
    expect(voice.getSnapshot().buffer).toBe("add a box and then");

    // the new session only knows what it heard itself; the old one is ignored
    emitters[0]({ type: "replace", text: "stale" });
    emitters[1]({ type: "replace", text: "connect it to the API" });
    expect(voice.getSnapshot().buffer).toBe(
      "add a box and then connect it to the API",
    );

    voice.stop({ silent: true });
  });

  it("says the sentence in progress again to the new session when the connection drops mid-sentence", async () => {
    const fake = createFakeTTA();
    let captureCallbacks!: audioModule.AudioCaptureCallbacks;
    const audioSpy = vi
      .spyOn(audioModule, "startAudioCapture")
      .mockImplementation(async (_win, callbacks) => {
        captureCallbacks = callbacks;
        return {
          setMuted: vi.fn(),
          getRecentWavBase64: () => undefined,
          stop: vi.fn(),
        };
      });
    const sessions: {
      emit: (event: TTAVoiceTranscriptEvent) => void;
      chunks: Int16Array[];
    }[] = [];
    const transcriber: TTAVoiceTranscriber = {
      needsAudioStream: true,
      async connect({ onEvent }) {
        const chunks: Int16Array[] = [];
        sessions.push({ emit: onEvent, chunks });
        return { sendAudio: (pcm) => chunks.push(pcm), close() {} };
      },
    };

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber,
      gatekeeper: {
        decide: async () => ({ action: "wait", confidence: 0.9 }),
      },
    });
    await voice.start();

    const chunk1 = new Int16Array([1]);
    const chunk2 = new Int16Array([2]);
    captureCallbacks.onVadChange(true);
    captureCallbacks.onAudioChunk(chunk1);
    captureCallbacks.onAudioChunk(chunk2);
    sessions[0].emit({ type: "interim", text: "add a" });
    sessions[0].emit({ type: "closed" });
    await vi.advanceTimersByTimeAsync(0);

    // heard again from the start, so the half-heard words aren't kept too
    expect(sessions[1].chunks).toEqual([chunk1, chunk2]);
    expect(voice.getSnapshot().interim).toBe("");
    expect(voice.getSnapshot().buffer).toBe("");

    voice.stop({ silent: true });
    audioSpy.mockRestore();
  });

  it("gives up with an error when the connection can't be re-established", async () => {
    const fake = createFakeTTA();
    let emit!: (event: TTAVoiceTranscriptEvent) => void;
    let attempts = 0;
    const transcriber: TTAVoiceTranscriber = {
      needsAudioStream: false,
      async connect({ onEvent }) {
        if (attempts++) {
          throw new Error("offline");
        }
        emit = onEvent;
        return { sendAudio() {}, close() {} };
      },
    };

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber,
      gatekeeper: {
        decide: async () => ({ action: "wait", confidence: 0.9 }),
      },
    });

    await voice.start();
    emit({ type: "closed" });
    await vi.advanceTimersByTimeAsync(5000);

    expect(attempts).toBe(4);
    expect(voice.getSnapshot().status).toBe("error");
    expect(voice.getSnapshot().error?.code).toBe("connection");
  });

  it("ends voice mode after the idle timeout, but not mid-generation", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: {
        decide: async () => ({ action: "wait", confidence: 0.9 }),
      },
      timings: { idleTimeoutMs: 10_000 },
    });

    await voice.start();
    fake.tta.sendPrompt("Draw something slow");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(voice.getSnapshot().status).toBe("listening");

    fake.tta.finishGeneration();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(voice.getSnapshot().status).toBe("listening");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(voice.getSnapshot().status).toBe("off");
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
    // not sent, but kept in the chat
    expect(fake.tta.saveUnsentPrompt).toHaveBeenCalledWith("um yeah okay", {
      reason: "ignored",
      voice: { slug: "v1" },
    });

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

  it("sends what may be an undo as a request when the gatekeeper stays unsure", async () => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    // (the decision a "Change it back." got: undo, under its bar both times)
    const decide = vi.fn(
      async (): Promise<TTAVoiceDecision> => ({
        action: "undo",
        confidence: 0.7,
        probabilities: { undo: 0.7, dispatch: 0.27, ignore: 0.01 },
        readiness: 0.8,
      }),
    );

    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: stt.transcriber,
      gatekeeper: { decide },
      timings: { idlePauseMs: 400, secondChanceSilenceMs: 1200 },
    });

    await voice.start();
    stt.emit({ type: "replace", text: "Change it back." });

    await vi.advanceTimersByTimeAsync(400);
    expect(fake.sentPrompts).toHaveLength(0);
    expect(fake.tta.undoLatestTurn).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(800);
    expect(fake.sentPrompts).toEqual(["Change it back."]);
    expect(fake.tta.undoLatestTurn).not.toHaveBeenCalled();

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
      { displayText: "actually make it vertical", inputSource: "voice" },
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
    expect(voice.getSnapshot().goodbye).not.toBeNull();
    expect(fake.sentPrompts).toHaveLength(0);

    // Goodbye clears automatically after the die-down animation finishes
    await vi.advanceTimersByTimeAsync(1700);
    expect(voice.getSnapshot().goodbye).toBeNull();
  });

  /** a session the server named, a chat that is open, a turn it numbered */
  const startNamedSession = async (
    decide: (input: TTAVoiceGatekeeperInput) => Promise<TTAVoiceDecision>,
  ) => {
    const fake = createFakeTTA();
    const stt = createFakeTranscriber();
    const getContext = fake.tta.getVoiceContext;
    Object.assign(fake.tta, {
      getSnapshot: () => ({ activeChatId: "chat-1" }),
      getVoiceContext: () => ({ ...getContext(), chatId: "chat-1" }),
      getLoadedChat: () => ({
        id: "chat-1",
        messages: [
          { role: "user", id: "prompt-1" },
          { role: "assistant", id: "msg-1", turn: 12 },
        ],
      }),
    });
    const voice = new TTAVoiceController(fake.tta as unknown as TTAController, {
      transcriber: {
        needsAudioStream: false,
        connect: async (...args) => ({
          ...(await stt.transcriber.connect(...args)),
          sessionId: "session-1",
        }),
      },
      gatekeeper: { decide },
      timings: { idlePauseMs: 500, secondChanceSilenceMs: 2000 },
    });
    await voice.start();
    return { voice, stt, fake };
  };

  const waitThenDispatch = () => {
    const calls: TTAVoiceGatekeeperInput[] = [];
    const decide = async (
      input: TTAVoiceGatekeeperInput,
    ): Promise<TTAVoiceDecision> => {
      calls.push(input);
      return calls.length === 1
        ? { action: "wait", confidence: 0.85, latencyMs: 90 }
        : { action: "dispatch", confidence: 0.7, readiness: 0.9 };
    };
    return { calls, decide };
  };

  it("names each utterance for the gatekeeper, without logging it in production", async () => {
    const { calls, decide } = waitThenDispatch();
    const { voice, stt } = await startNamedSession(decide);

    stt.emit({ type: "final", text: "Add a Redis cache" });
    await vi.advanceTimersByTimeAsync(2000);
    stt.emit({ type: "final", text: "and a queue" });
    await vi.advanceTimersByTimeAsync(500);

    // the same speech evaluated again keeps its name; the next gets its own
    expect(calls.map((call) => call.ref)).toEqual([
      { chatId: "chat-1", sessionId: "session-1", slug: "v1" },
      { chatId: "chat-1", sessionId: "session-1", slug: "v1" },
      { chatId: "chat-1", sessionId: "session-1", slug: "v2" },
    ]);
    expect(voice.getLog()).toEqual([]);

    voice.stop();
  });

  it("logs, in development, what became of an utterance: one entry across its evaluations", async () => {
    vi.stubEnv("MODE", "development");
    const { decide } = waitThenDispatch();
    const { voice, stt } = await startNamedSession(decide);

    stt.emit({ type: "final", text: "Add a Redis cache" });
    await vi.advanceTimersByTimeAsync(500);
    expect(voice.getLog()).toMatchObject([
      { slug: "v1", outcome: "waiting", earlier: [] },
    ]);

    await vi.advanceTimersByTimeAsync(1500);
    expect(voice.getLog()).toEqual([
      {
        slug: "v1",
        at: expect.any(Number),
        chatId: "chat-1",
        sessionId: "session-1",
        text: "Add a Redis cache",
        earlier: [
          {
            action: "wait",
            confidence: 0.85,
            readiness: undefined,
            latencyMs: 90,
          },
        ],
        decision: {
          action: "dispatch",
          confidence: 0.7,
          readiness: 0.9,
          latencyMs: undefined,
        },
        outcome: "dispatched",
        turn: 12,
      },
    ]);

    // what is said next is another utterance; a new session keeps the log
    // and goes on counting
    voice.clearBuffer();
    stt.emit({ type: "final", text: "never mind" });
    voice.clearBuffer();
    expect(voice.getLog()[1]).toMatchObject({ slug: "v2", outcome: "cleared" });
    voice.stop();
    await voice.start();
    stt.emit({ type: "final", text: "scratch that" });
    voice.clearBuffer();
    expect(voice.getLog().map((entry) => entry.slug)).toEqual([
      "v1",
      "v2",
      "v3",
    ]);

    voice.stop();
  });
});
