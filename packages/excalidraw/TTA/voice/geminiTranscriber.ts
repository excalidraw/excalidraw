import { int16ToBase64 } from "./audio";

import type {
  TTAVoiceTranscriber,
  TTAVoiceTranscriberSession,
  TTAVoiceTranscriptEvent,
} from "./types";

export type GeminiVoiceTokenPayload = {
  token: string;
  wsUrl: string;
  model: string;
  expiresAt?: string;
};

export type GeminiLiveTranscriberOptions =
  | {
      /** Server endpoint returning a short-lived constrained Live API token */
      fetchToken: (signal: AbortSignal) => Promise<GeminiVoiceTokenPayload>;
    }
  | {
      /** Direct Gemini API key (dev / local prototyping only) */
      apiKey: string;
      model?: string;
    };

const DEFAULT_MODEL = "gemini-3.5-transcribe-live";
const MAX_QUEUED_CHUNKS = 40;

type TokenSpan = { norm: string; end: number };

const tokenize = (text: string): TokenSpan[] => {
  const tokens: TokenSpan[] = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const norm = match[0]
      .toLowerCase()
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (norm) {
      tokens.push({ norm, end: match.index + match[0].length });
    }
  }
  return tokens;
};

const joinParts = (...parts: string[]) =>
  parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");

/**
 * Extracts only the newly spoken suffix after `prefixWords` from a potentially
 * cumulative transcript string.
 *
 * Returns `{ text, reset }`:
 * - `reset: false` when `fullText` continues/revises `prefixWords` (cumulative).
 * - `reset: true` when `fullText` is disjoint from `prefixWords` (server started
 *   a brand-new segment, e.g. after `audioStreamEnd`).
 */
export const sliceCumulativeTranscript = (
  fullText: string,
  prefixWords: readonly string[],
): { text: string; reset: boolean } => {
  const trimmed = fullText.trim();
  if (!trimmed || prefixWords.length === 0) {
    return { text: trimmed, reset: false };
  }

  const words = tokenize(trimmed);
  if (!words.length) {
    return { text: "", reset: false };
  }

  const targetEnd = prefixWords.length - 1;
  const maxAnchor = Math.min(3, prefixWords.length);

  // 1) Tail-anchor match near the expected boundary
  for (let anchorLen = maxAnchor; anchorLen >= 1; anchorLen--) {
    const searchRadius = anchorLen === 1 ? 2 : 5;
    const minEnd = Math.max(anchorLen - 1, targetEnd - searchRadius);
    const maxEnd = Math.min(words.length - 1, targetEnd + searchRadius);

    let bestEnd = -1;
    let bestDist = Infinity;

    for (let endIdx = minEnd; endIdx <= maxEnd; endIdx++) {
      let matches = true;
      for (let k = 0; k < anchorLen; k++) {
        if (
          words[endIdx - k].norm !== prefixWords[prefixWords.length - 1 - k]
        ) {
          matches = false;
          break;
        }
      }
      if (matches) {
        const dist = Math.abs(endIdx - targetEnd);
        if (dist < bestDist) {
          bestDist = dist;
          bestEnd = endIdx;
        }
      }
    }

    if (bestEnd !== -1) {
      if (anchorLen === 1 && prefixWords.length >= 2) {
        let overlap = 0;
        const compareLen = Math.min(bestEnd + 1, prefixWords.length);
        for (let i = 0; i < compareLen; i++) {
          if (words[i]?.norm === prefixWords[i]) {
            overlap++;
          }
        }
        if (overlap / compareLen < 0.5) {
          continue;
        }
      }
      return {
        text: trimmed.slice(words[bestEnd].end).trim(),
        reset: false,
      };
    }
  }

  // 2) Prefix similarity fallback (handles retroactive edits to the final word,
  // e.g. "Make it red." -> "Make it right.")
  const prefixLen = Math.min(words.length, prefixWords.length);
  let matched = 0;
  for (let i = 0; i < prefixLen; i++) {
    if (words[i].norm === prefixWords[i]) {
      matched++;
    }
  }
  const similarity = matched / Math.max(1, prefixWords.length);
  const minSimilarity = prefixWords.length <= 3 ? 0.65 : 0.5;
  if (similarity >= minSimilarity) {
    if (words.length <= prefixWords.length) {
      return { text: "", reset: false };
    }
    return {
      text: trimmed.slice(words[prefixWords.length - 1].end).trim(),
      reset: false,
    };
  }

  // 3) Disjoint text: server started a brand-new segment
  return { text: trimmed, reset: true };
};

/**
 * Reconciles Gemini Live STT's hybrid behavior:
 * - **Within the current voice message**: always accumulates across pauses /
 *   `audioStreamEnd` / `turnComplete` segment resets, while still replacing
 *   in-place when Gemini refines or cumulatively extends the *active* segment.
 * - **Across voice messages**: strips already-dispatched turns (and ignores
 *   retroactive edits to them) once `consumeTurn()` is called.
 */
export class CumulativeTranscriptTracker {
  /** Words from previously dispatched/cleared messages (must never leak back) */
  private dispatchedWords: string[] = [];
  /** Completed segments accumulated in the CURRENT (un-dispatched) message */
  private stagedText = "";
  private stagedWords: string[] = [];
  /** Active server segment currently being transcribed */
  private activeFinal = "";
  private activeInterim = "";
  private lastEmittedFinal = "";
  private lastEmittedInterim = "";

  private foldActiveIntoStaged(text: string) {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    this.stagedText = joinParts(this.stagedText, trimmed);
    this.stagedWords = tokenize(this.stagedText).map((t) => t.norm);
  }

  private getCurrentFinal() {
    return joinParts(this.stagedText, this.activeFinal);
  }

  /**
   * Aligns an incoming raw server transcript against `[dispatchedWords, stagedWords]`.
   * If the server reset its buffer (e.g. after `audioStreamEnd`), clears
   * `dispatchedWords` while preserving `stagedText`, and folds any disjoint
   * `activeFinal` into `stagedText` so earlier sentences in the current message
   * are never overwritten.
   */
  private extractSegmentText(rawText: string): string {
    const trimmed = rawText.trim();
    if (!trimmed) {
      return "";
    }

    const combinedPrefix = [...this.dispatchedWords, ...this.stagedWords];
    let candidate = trimmed;

    if (combinedPrefix.length > 0) {
      const sliced = sliceCumulativeTranscript(trimmed, combinedPrefix);
      if (!sliced.reset) {
        return sliced.text;
      }
      // Check if rawText only continues `stagedWords` (server dropped dispatched turns
      // earlier, but is still cumulative within the current message).
      if (this.dispatchedWords.length > 0 && this.stagedWords.length > 0) {
        const stagedOnly = sliceCumulativeTranscript(trimmed, this.stagedWords);
        if (!stagedOnly.reset) {
          this.dispatchedWords = [];
          return stagedOnly.text;
        }
      }
      // Server started a fresh segment: drop old dispatched prefix, keep stagedText!
      this.dispatchedWords = [];
      candidate = trimmed;
    }

    // If we already have an active segment and the new text is completely
    // disjoint from it (server reset without an explicit turnComplete), preserve
    // the previous active segment inside `stagedText` instead of overwriting it.
    if (this.activeFinal) {
      const activeWords = tokenize(this.activeFinal).map((t) => t.norm);
      if (activeWords.length > 0) {
        const check = sliceCumulativeTranscript(candidate, activeWords);
        if (check.reset) {
          this.foldActiveIntoStaged(this.activeFinal);
          this.activeFinal = "";
        }
      }
    }

    return candidate;
  }

  onFinal(rawText: string): TTAVoiceTranscriptEvent | null {
    const segment = this.extractSegmentText(rawText);
    this.activeFinal = segment;
    this.activeInterim = "";

    const full = this.getCurrentFinal();
    if (full === this.lastEmittedFinal && !this.lastEmittedInterim) {
      return null;
    }
    this.lastEmittedFinal = full;
    this.lastEmittedInterim = "";
    return { type: "replace", text: full };
  }

  onInterim(rawText: string): TTAVoiceTranscriptEvent | null {
    const segment = this.extractSegmentText(rawText);
    // Avoid showing activeFinal twice when interim repeats it as a prefix
    let interimSuffix = segment;
    if (this.activeFinal && segment) {
      const activeWords = tokenize(this.activeFinal).map((t) => t.norm);
      const sliced = sliceCumulativeTranscript(segment, activeWords);
      if (!sliced.reset) {
        interimSuffix = sliced.text;
      }
    }
    this.activeInterim = interimSuffix;

    if (
      interimSuffix === this.lastEmittedInterim ||
      (!interimSuffix && !this.lastEmittedInterim)
    ) {
      return null;
    }
    this.lastEmittedInterim = interimSuffix;
    return { type: "interim", text: interimSuffix };
  }

  onTurnComplete(): TTAVoiceTranscriptEvent | null {
    const promoted = this.activeFinal || this.activeInterim;
    if (promoted) {
      this.foldActiveIntoStaged(promoted);
    }
    this.activeFinal = "";
    this.activeInterim = "";

    const full = this.stagedText;
    if (full === this.lastEmittedFinal && !this.lastEmittedInterim) {
      return null;
    }
    this.lastEmittedFinal = full;
    this.lastEmittedInterim = "";
    return { type: "replace", text: full };
  }

  consumeTurn(consumedText: string) {
    const words = tokenize(consumedText).map((t) => t.norm);
    if (words.length) {
      this.dispatchedWords = [...this.dispatchedWords, ...words];
    } else {
      const current = joinParts(
        this.stagedText,
        this.activeFinal,
        this.activeInterim,
      );
      if (current) {
        this.dispatchedWords = [
          ...this.dispatchedWords,
          ...tokenize(current).map((t) => t.norm),
        ];
      }
    }
    this.stagedText = "";
    this.stagedWords = [];
    this.activeFinal = "";
    this.activeInterim = "";
    this.lastEmittedFinal = "";
    this.lastEmittedInterim = "";
  }
}

type LiveServerMessage = {
  setupComplete?: Record<string, unknown>;
  serverContent?: {
    interimInputTranscription?: { text?: string };
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: { parts?: Array<{ text?: string }> };
    turnComplete?: boolean;
    interrupted?: boolean;
  };
  goAway?: { timeLeft?: string };
};

const parseFrame = async (data: unknown): Promise<LiveServerMessage | null> => {
  try {
    if (typeof data === "string") {
      return JSON.parse(data) as LiveServerMessage;
    }
    if (data instanceof Blob) {
      return JSON.parse(await data.text()) as LiveServerMessage;
    }
    if (data instanceof ArrayBuffer) {
      return JSON.parse(new TextDecoder().decode(data)) as LiveServerMessage;
    }
  } catch {
    // ignore malformed frame
  }
  return null;
};

/**
 * Streaming STT client for `gemini-3.5-transcribe-live` over the Gemini Live
 * API WebSocket. Accumulates across pauses within the active message while
 * stripping already-dispatched prior turns across messages.
 */
export const createGeminiLiveTranscriber = (
  options: GeminiLiveTranscriberOptions,
): TTAVoiceTranscriber => ({
  needsAudioStream: true,

  async connect({ onEvent }, signal, ownerWindow) {
    let wsUrl: string;
    let model = DEFAULT_MODEL;
    let isConstrained = false;

    if ("fetchToken" in options) {
      const auth = await options.fetchToken(signal);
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
    const pendingChunks: string[] = [];
    const tracker = new CumulativeTranscriptTracker();
    let ready = false;
    let closed = false;
    let modelTurnDraft = "";
    let sawInputTranscription = false;

    const sendChunkBase64 = (base64: string) => {
      if (ws.readyState !== WebSocketCtor.OPEN) {
        return;
      }
      ws.send(
        JSON.stringify({
          realtimeInput: {
            mediaChunks: [
              {
                mimeType: "audio/pcm;rate=16000",
                data: base64,
              },
            ],
          },
        }),
      );
    };

    const flushPending = () => {
      while (pendingChunks.length && ready && !closed) {
        const next = pendingChunks.shift()!;
        sendChunkBase64(next);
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
        void parseFrame(event.data).then((msg) => {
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

          const sc = msg.serverContent;
          if (!sc) {
            return;
          }

          if (sc.interimInputTranscription?.text) {
            sawInputTranscription = true;
            const ev = tracker.onInterim(sc.interimInputTranscription.text);
            if (ev) {
              onEvent(ev);
            }
          }

          if (sc.inputTranscription?.text) {
            sawInputTranscription = true;
            const ev = tracker.onFinal(sc.inputTranscription.text);
            if (ev) {
              onEvent(ev);
            }
          }

          // Fallback: if the transcribe endpoint streams text via modelTurn
          if (!sawInputTranscription && sc.modelTurn?.parts?.length) {
            const delta = sc.modelTurn.parts
              .map((part) => part.text ?? "")
              .join("");
            if (delta) {
              modelTurnDraft += delta;
              const ev = tracker.onInterim(modelTurnDraft);
              if (ev) {
                onEvent(ev);
              }
            }
          }

          if (sc.turnComplete) {
            if (!sawInputTranscription && modelTurnDraft.trim()) {
              const text = modelTurnDraft.trim();
              modelTurnDraft = "";
              const ev = tracker.onFinal(text);
              if (ev) {
                onEvent(ev);
              }
            }
            const ev = tracker.onTurnComplete();
            if (ev) {
              onEvent(ev);
            }
            onEvent({ type: "speech_end" });
          }
        });
      };

      ws.onerror = () => {
        const message = "Voice transcription WebSocket error";
        if (!settled) {
          finishReject(new Error(message));
        } else if (!closed) {
          onEvent({ type: "error", message });
        }
      };

      ws.onclose = (event) => {
        signal.removeEventListener("abort", onAbort);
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
      sendAudio(pcm16) {
        if (closed) {
          return;
        }
        const base64 = int16ToBase64(pcm16);
        if (!ready) {
          if (pendingChunks.length >= MAX_QUEUED_CHUNKS) {
            pendingChunks.shift();
          }
          pendingChunks.push(base64);
          return;
        }
        sendChunkBase64(base64);
      },
      endAudioStream() {
        if (closed || !ready || ws.readyState !== WebSocketCtor.OPEN) {
          return;
        }
        ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      },
      consumeTurn(consumedText) {
        tracker.consumeTurn(consumedText);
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
