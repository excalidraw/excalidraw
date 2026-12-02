import { LiveTranscriptionUsage } from "./liveTranscriptionUsage";
import { int16ToBase64 } from "./audio";
import { SegmentTranscriptTracker } from "./transcriptTracker";

import type {
  TTAVoiceSessionUsage,
  TTAVoiceTranscriber,
  TTAVoiceTranscriberSession,
  TTAVoiceTranscriptEvent,
} from "./types";

export type GeminiVoiceTokenPayload = {
  token: string;
  wsUrl: string;
  model: string;
  expiresAt?: string;
  sessionId?: string;
};

export type GeminiLiveTranscriberOptions =
  | {
      /** Server endpoint returning a short-lived constrained Live API token */
      reportUsage?: (usage: TTAVoiceSessionUsage) => Promise<void>;
      fetchToken: (signal: AbortSignal) => Promise<GeminiVoiceTokenPayload>;
    }
  | {
      /** Direct Gemini API key (dev / local prototyping only) */
      apiKey: string;
      model?: string;
    };

const DEFAULT_MODEL = "gemini-3.5-transcribe-live";
const MAX_QUEUED_CHUNKS = 40;

/** the frames `gemini-3.5-transcribe-live` sends (see transcriptTracker.ts
 * for the order they come in) */
export type LiveServerMessage = {
  usageMetadata?: { promptTokenCount?: number; responseTokenCount?: number };
  setupComplete?: Record<string, unknown>;
  voiceActivity?: { type?: "ACTIVITY_START" | "ACTIVITY_END" };
  serverContent?: {
    interimInputTranscription?: { text?: string };
    inputTranscription?: { text?: string };
    generationComplete?: boolean;
    turnComplete?: boolean;
  };
  goAway?: { timeLeft?: string };
};

/**
 * Synchronous, so frames are handled in the order they arrive (the tracker
 * depends on it). The socket delivers binary frames as ArrayBuffers, of the
 * window it was made in: no `instanceof` here.
 */
const parseFrame = (data: unknown): LiveServerMessage | null => {
  try {
    return JSON.parse(
      typeof data === "string"
        ? data
        : new TextDecoder().decode(data as ArrayBuffer),
    ) as LiveServerMessage;
  } catch {
    // ignore malformed frame
  }
  return null;
};

/** what a server frame changes about the speech not consumed yet */
export const readTranscriptFrame = (
  tracker: SegmentTranscriptTracker,
  msg: LiveServerMessage,
): TTAVoiceTranscriptEvent[] => {
  const events: TTAVoiceTranscriptEvent[] = [];
  if (msg.voiceActivity?.type === "ACTIVITY_START") {
    events.push(...tracker.onSegmentStart());
  }
  const content = msg.serverContent;
  if (content?.interimInputTranscription?.text) {
    events.push(...tracker.onInterim(content.interimInputTranscription.text));
  }
  if (content?.inputTranscription?.text) {
    events.push(...tracker.onFinal(content.inputTranscription.text));
  }
  if (content?.generationComplete || content?.turnComplete) {
    events.push(...tracker.onSegmentEnd());
  }
  return events;
};

/**
 * Streaming STT client for `gemini-3.5-transcribe-live` over the Gemini Live
 * API WebSocket. Reports the speech the controller hasn't consumed yet,
 * across however many pauses it took to say.
 */
export const createGeminiLiveTranscriber = (
  options: GeminiLiveTranscriberOptions,
): TTAVoiceTranscriber => ({
  needsAudioStream: true,

  async connect({ onEvent }, signal, ownerWindow) {
    let wsUrl: string;
    let model = DEFAULT_MODEL;
    let isConstrained = false;
    let sessionId: string | undefined;

    if ("fetchToken" in options) {
      const auth = await options.fetchToken(signal);
      sessionId = auth.sessionId;
      wsUrl = auth.wsUrl;
      model = auth.model || DEFAULT_MODEL;
      isConstrained = true;
    } else {
      model = options.model || DEFAULT_MODEL;
      wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
        options.apiKey,
      )}`;
    }

    if (signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const WebSocketCtor =
      (ownerWindow as Window & typeof globalThis).WebSocket ?? WebSocket;
    const ws: WebSocket = new WebSocketCtor(wsUrl);
    ws.binaryType = "arraybuffer";
    const pendingChunks: Int16Array[] = [];
    const usage = new LiveTranscriptionUsage();
    const actions: TTAVoiceSessionUsage["actions"] = {};
    let socketError = false;
    const tracker = new SegmentTranscriptTracker();
    let ready = false;
    let closed = false;

    const sendChunk = (pcm16: Int16Array) => {
      if (ws.readyState !== WebSocketCtor.OPEN) {
        return;
      }
      ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              mimeType: "audio/pcm;rate=16000",
              data: int16ToBase64(pcm16),
            },
          },
        }),
      );
      usage.sentSamples(pcm16.length);
    };

    const flushPending = () => {
      while (pendingChunks.length && ready && !closed) {
        const next = pendingChunks.shift()!;
        sendChunk(next);
      }
    };

    const fullModel = model.startsWith("models/") ? model : `models/${model}`;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finishResolve = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const finishReject = (error: Error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };

      const onAbort = () => {
        closed = true;
        ws.close();
        finishReject(new DOMException("Aborted", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });

      ws.onopen = () => {
        const setupPayload = isConstrained
          ? { setup: { model: fullModel } }
          : {
              setup: {
                model: fullModel,
                generationConfig: {
                  responseModalities: ["TEXT"],
                },
              },
            };
        ws.send(JSON.stringify(setupPayload));
      };

      ws.onmessage = (event) => {
        const msg = parseFrame(event.data);
        if (!msg || closed) {
          return;
        }
        if (msg.setupComplete) {
          ready = true;
          onEvent({ type: "ready" });
          flushPending();
          finishResolve();
          return;
        }

        if (msg.usageMetadata) {
          usage.update(msg.usageMetadata);
        }
        if (msg.goAway) {
          onEvent({ type: "expiring" });
        }

        const content = msg.serverContent;
        if (content?.generationComplete || content?.turnComplete) {
          usage.finishTurn();
        }
        readTranscriptFrame(tracker, msg).forEach(onEvent);
      };

      ws.onerror = () => {
        socketError = true;
        const message = "Voice transcription WebSocket error";
        if (!settled) {
          finishReject(new Error(message));
        } else if (!closed) {
          onEvent({ type: "error", message });
        }
      };

      ws.onclose = (event) => {
        signal.removeEventListener("abort", onAbort);
        if (sessionId && "fetchToken" in options && options.reportUsage) {
          const status =
            socketError || (!closed && !event.wasClean)
              ? "connection_error"
              : "closed";
          void options
            .reportUsage({ sessionId, status, actions, ...usage.totals() })
            .catch(() => {
              // Telemetry delivery must never affect the voice session.
            });
        }
        const wasClosed = closed;
        closed = true;
        if (!settled) {
          finishReject(
            new Error(
              event.reason ||
                `Voice transcription connection closed (${event.code})`,
            ),
          );
          return;
        }
        if (!wasClosed) {
          if (event.code !== 1000 && event.code !== 1005) {
            onEvent({
              type: "error",
              message:
                event.reason ||
                `Transcription stream disconnected (${event.code})`,
            });
          }
          onEvent({ type: "closed" });
        }
      };
    });

    const session: TTAVoiceTranscriberSession = {
      sessionId,
      recordAction(action) {
        actions[action] = (actions[action] ?? 0) + 1;
      },
      sendAudio(pcm16) {
        if (closed) {
          return;
        }
        if (!ready) {
          if (pendingChunks.length >= MAX_QUEUED_CHUNKS) {
            pendingChunks.shift();
          }
          pendingChunks.push(pcm16);
          return;
        }
        sendChunk(pcm16);
      },
      endAudioStream() {
        if (closed || !ready || ws.readyState !== WebSocketCtor.OPEN) {
          return;
        }
        ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      },
      consumeTurn(consumedText) {
        return tracker.consume(consumedText);
      },
      close() {
        if (closed) {
          return;
        }
        closed = true;
        pendingChunks.length = 0;
        try {
          ws.close(1000, "voice mode stopped");
        } catch {
          // ignore
        }
      },
    };

    return session;
  },
});

export type { TTAVoiceTranscriptEvent };
