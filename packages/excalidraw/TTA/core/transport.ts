import { extractRateLimitHeaders, iterateSSEJSONChunks } from "../../data/sse";

import { errorFromException, errorFromHttpStatus, ttaError } from "./errors";

import type { PatchOp } from "../edit/patch";
import type {
  TTACanvasElement,
  TTAEditContext,
  TTAErrorCode,
  TTAGenerateRequest,
  TTASkeleton,
  TTATransport,
  TTAUnsentMessage,
} from "./types";

/** server events (tta_bible.md §7.3) */
type WireEvent =
  | { type: "start"; placement?: "update" | "replace"; turn?: number }
  | { type: "label"; label: string }
  | { type: "upsert"; skeletons: TTASkeleton[] }
  | { type: "remove"; ids: string[] }
  | { type: "shift"; dx: number; dy: number }
  | { type: "order"; ids: string[] }
  | { type: "patch"; ops: PatchOp[] }
  | { type: "done"; finishReason?: string | null; model?: string }
  | {
      type: "error";
      error: { code?: string; message?: string; retryable?: boolean };
    };

/** the generate request body (tta_bible.md §7.3) */
export type TTAStreamPayload = {
  inputSource?: TTAGenerateRequest["inputSource"];
  /** 2: the request carries `edit`, and the answer may be a patch */
  v: 1 | 2;
  chatId: string;
  userMessageId: string;
  messageId: string;
  prompt: string;
  images?: string[];
  data?: TTAGenerateRequest["data"];
  base?: string;
  canvas?: { elements: TTACanvasElement[] };
  edit?: TTAEditContext;
  history?: { prompt: string }[];
  retry?: TTAGenerateRequest["retry"];
  webSearch: boolean;
  secret?: string;
  title?: string;
};

/** something said in voice mode and never sent, for the chat on the server */
export type TTAUnsentPayload = {
  v: 1;
  chatId: string;
  messageId: string;
  text: string;
  reason: TTAUnsentMessage["reason"];
  voice?: TTAUnsentMessage["voice"];
  secret?: string;
  title?: string;
};

type TTARequest<Payload> = {
  method: "POST";
  headers: Record<string, string>;
  payload: Payload;
  signal?: AbortSignal;
};

export type TTAStreamRequest = TTARequest<TTAStreamPayload>;

export type TTAFetchers = {
  stream: (request: TTAStreamRequest) => Promise<Response>;
  /** keeps an unsent message with the chat (creating the chat if needed) */
  unsent?: (request: TTARequest<TTAUnsentPayload>) => Promise<Response>;
  /** deletes a chat's server-held context (OSS) */
  forget?: (
    request: TTARequest<{ chatId: string; secret: string }>,
  ) => Promise<Response>;
};

const WIRE_ERROR_CODES: Record<string, TTAErrorCode> = {
  RATE_LIMITED: "RATE_LIMITED",
  BAD_REQUEST: "BAD_REQUEST",
  NOT_FOUND: "BAD_REQUEST",
  INVALID_OUTPUT: "INVALID_OUTPUT",
  TOKEN_LIMIT: "TOKEN_LIMIT",
  CONTENT_FILTERED: "CONTENT_FILTERED",
  PROVIDER: "PROVIDER",
  UNKNOWN: "UNKNOWN",
};

const str = (value: unknown) => (typeof value === "string" ? value : undefined);

/** a per-chat capability for servers without accounts (OSS) */
const mintSecret = () => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
};

const readErrorMessage = async (response: Response) => {
  try {
    const text = await response.text();
    try {
      const json = JSON.parse(text);
      const message = json?.message ?? json?.error;
      return typeof message === "string" ? message : text;
    } catch {
      return text;
    }
  } catch {
    return `HTTP ${response.status}`;
  }
};

/**
 * The TTA wire (tta_bible.md §7.3): one request per generation with
 * client-minted ids, the `base` the follow-up builds on and that drawing as
 * `canvas`; the server streams element ops.
 *
 * `chatSecrets`: the server has no accounts (OSS), so each chat carries a
 * secret minted here and kept in chat meta.
 */
export const createTTATransport = (
  fetchers: TTAFetchers,
  opts: { chatSecrets?: boolean } = {},
): TTATransport => ({
  async *generate(request, signal) {
    let secret = str(request.chatMeta?.secret);
    if (opts.chatSecrets && !secret) {
      secret = mintSecret();
      yield { type: "meta", chat: { secret } };
    }

    let response: Response;
    try {
      response = await fetchers.stream({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        payload: {
          v: request.edit ? 2 : 1,
          chatId: request.chatId,
          userMessageId: request.userMessageId,
          messageId: request.messageId,
          prompt: request.prompt,
          ...(request.inputSource ? { inputSource: request.inputSource } : {}),
          ...(request.images?.length ? { images: request.images } : {}),
          ...(request.data?.length ? { data: request.data } : {}),
          ...(request.base ? { base: request.base } : {}),
          ...(request.canvas ? { canvas: request.canvas } : {}),
          ...(request.edit ? { edit: request.edit } : {}),
          ...(request.history.length ? { history: request.history } : {}),
          ...(request.retry ? { retry: request.retry } : {}),
          webSearch: Boolean(request.webSearch),
          ...(secret ? { secret } : {}),
          ...(request.title ? { title: request.title } : {}),
        },
        signal,
      });
    } catch (error) {
      if (!signal.aborted) {
        yield { type: "error", error: errorFromException(error) };
      }
      return;
    }

    const { rateLimit, rateLimitRemaining } = extractRateLimitHeaders(
      response.headers,
    );
    if (
      typeof rateLimit === "number" &&
      typeof rateLimitRemaining === "number"
    ) {
      yield {
        type: "quota",
        quota: { limit: rateLimit, remaining: rateLimitRemaining },
      };
    }
    if (!response.ok) {
      yield {
        type: "error",
        error: errorFromHttpStatus(
          response.status,
          await readErrorMessage(response),
        ),
      };
      return;
    }
    if (!response.body) {
      yield {
        type: "error",
        error: ttaError("PROVIDER", "empty response body"),
      };
      return;
    }

    let sawDoneSentinel = false;
    try {
      for await (const event of iterateSSEJSONChunks<WireEvent>(response.body, {
        signal,
        onDoneSentinel: () => {
          sawDoneSentinel = true;
        },
      })) {
        switch (event.type) {
          case "start":
            yield {
              type: "start",
              placement: event.placement ?? "update",
              ...(typeof event.turn === "number" ? { turn: event.turn } : {}),
            };
            break;
          case "label":
            yield { type: "label", label: event.label };
            break;
          case "upsert":
            yield { type: "upsert", skeletons: event.skeletons };
            break;
          case "remove":
            yield { type: "remove", ids: event.ids };
            break;
          case "shift":
            if (Number.isFinite(event.dx) && Number.isFinite(event.dy)) {
              yield { type: "shift", dx: event.dx, dy: event.dy };
            }
            break;
          case "order":
            if (Array.isArray(event.ids)) {
              yield { type: "order", ids: event.ids };
            }
            break;
          case "patch":
            if (Array.isArray(event.ops)) {
              yield { type: "patch", ops: event.ops };
            }
            break;
          case "done":
            yield {
              type: "done",
              finishReason: event.finishReason,
              ...(event.model ? { model: event.model } : {}),
            };
            return;
          case "error": {
            const code = WIRE_ERROR_CODES[event.error?.code ?? ""] ?? "UNKNOWN";
            yield {
              type: "error",
              error: {
                code,
                message: event.error?.message ?? code,
                retryable: event.error?.retryable ?? code !== "BAD_REQUEST",
              },
            };
            return;
          }
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        yield { type: "error", error: errorFromException(error) };
      }
      return;
    }
    if (!signal.aborted) {
      yield {
        type: "error",
        error: ttaError(
          "INTERRUPTED",
          sawDoneSentinel
            ? "the server ended the stream without a result"
            : "connection interrupted before the response completed",
        ),
      };
    }
  },

  saveUnsent({ chatId, chatMeta, title, message }) {
    if (!fetchers.unsent) {
      return { sent: Promise.resolve() };
    }
    let secret = str(chatMeta?.secret);
    // kept by the chat even if the request fails: the server may have
    // created the chat with it anyway
    const minted = opts.chatSecrets && !secret ? mintSecret() : undefined;
    secret ??= minted;
    const sent = fetchers
      .unsent({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        payload: {
          v: 1,
          chatId,
          messageId: message.id,
          text: message.text,
          reason: message.reason,
          ...(message.voice ? { voice: message.voice } : {}),
          ...(secret ? { secret } : {}),
          ...(title ? { title } : {}),
        },
      })
      .then((response) => {
        if (!response.ok) {
          throw new Error(
            `saving an unsent prompt failed: HTTP ${response.status}`,
          );
        }
      });
    return { ...(minted ? { chatMeta: { secret: minted } } : {}), sent };
  },

  async forgetChat({ chatId, chatMeta }) {
    const secret = str(chatMeta?.secret);
    if (!secret || !fetchers.forget) {
      return;
    }
    const response = await fetchers.forget({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      payload: { chatId, secret },
    });
    if (!response.ok) {
      throw new Error(`forget failed: HTTP ${response.status}`);
    }
  },
});
