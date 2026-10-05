import { extractRateLimitHeaders, iterateSSEJSONChunks } from "../../data/sse";

import { errorFromException, errorFromHttpStatus, ttaError } from "./errors";

import type {
  TTAMeta,
  TTASkeleton,
  TTAStreamEvent,
  TTATransport,
} from "./types";

/**
 * Adapter for the current (v1) TTA server wire: `started` → `message`* →
 * `partial`* (full snapshots) → `done` | `error`, with server-held chat
 * state. All of v1's id bookkeeping lives here, in transport meta, so the
 * core stays server-agnostic (tta_bible.md §7):
 *
 * - chat meta `serverChatId` (adopted from `started`, sent on follow-ups)
 * - message meta `serverTurnId`, `serverMessageId`, and
 *   `lastCompletedServerMessageId` — the only id the v1 retry lookup accepts
 *   (N1): carried across failed attempts, omitted when the turn never
 *   succeeded (the server then starts a fresh turn).
 *
 * Delete this file once the server speaks the new wire.
 */

type LegacyChunk =
  | {
      type: "started";
      chatId: string;
      turnId: string;
      messageId: string;
    }
  | { type: "message"; message: string }
  | { type: "partial"; skeletons?: TTASkeleton[] }
  | {
      type: "done";
      skeletons?: TTASkeleton[];
      finishReason?: string | null;
      chatId?: string;
      turnId?: string;
      messageId?: string;
      /** development servers only */
      model?: string;
    }
  | {
      type: "error";
      error: { code?: number; message?: string; reason?: "token_limit" };
    };

export type TTALegacyStreamRequest = {
  method: "POST";
  headers: Record<string, string>;
  payload: Record<string, unknown>;
  signal?: AbortSignal;
};

export type TTALegacyFetchers = {
  stream: (request: TTALegacyStreamRequest) => Promise<Response>;
  truncate?: (
    request: Omit<TTALegacyStreamRequest, "signal">,
  ) => Promise<Response>;
};

const str = (value: unknown) => (typeof value === "string" ? value : undefined);

const readErrorMessage = async (response: Response) => {
  try {
    const text = await response.text();
    try {
      const json = JSON.parse(text);
      return typeof json?.error === "string" ? json.error : text;
    } catch {
      return text;
    }
  } catch {
    return `HTTP ${response.status}`;
  }
};

/** turns successive full snapshots into upsert/remove diffs */
const createDiffer = () => {
  const previous = new Map<string, string>();
  return (skeletons: readonly TTASkeleton[]): TTAStreamEvent[] => {
    const upserts: TTASkeleton[] = [];
    const seen = new Set<string>();
    skeletons.forEach((skeleton, index) => {
      const withId = (
        skeleton.id ? skeleton : { ...skeleton, id: `tta-${index}` }
      ) as TTASkeleton & { id: string };
      seen.add(withId.id);
      const serialized = JSON.stringify(withId);
      if (previous.get(withId.id) !== serialized) {
        previous.set(withId.id, serialized);
        upserts.push(withId);
      }
    });
    const removed = [...previous.keys()].filter((id) => !seen.has(id));
    removed.forEach((id) => previous.delete(id));
    return [
      ...(upserts.length
        ? [{ type: "upsert" as const, skeletons: upserts }]
        : []),
      ...(removed.length ? [{ type: "remove" as const, ids: removed }] : []),
    ];
  };
};

export const createLegacyTTATransport = (
  fetchers: TTALegacyFetchers,
): TTATransport => ({
  async *generate(request, signal) {
    const serverChatId = str(request.chatMeta?.serverChatId);
    const lastCompleted = str(
      request.previousMeta?.lastCompletedServerMessageId,
    );

    let response: Response;
    try {
      response = await fetchers.stream({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        payload: {
          prompt: request.prompt,
          ...(request.images?.length ? { images: request.images } : {}),
          chatId: serverChatId ?? null,
          // explicit: the server keeps web search on when it's absent
          webSearch: Boolean(request.webSearch),
          ...(request.retry
            ? {
                retry: {
                  reason: request.retry.reason,
                  avoidSimilarity: Boolean(request.retry.avoidSimilarity),
                  ...(lastCompleted
                    ? { retryAssistantMessageId: lastCompleted }
                    : {}),
                },
              }
            : {}),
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

    const diff = createDiffer();
    let started: TTAMeta = {};
    let sawDoneSentinel = false;
    try {
      for await (const chunk of iterateSSEJSONChunks<LegacyChunk>(
        response.body,
        {
          signal,
          onDoneSentinel: () => {
            sawDoneSentinel = true;
          },
        },
      )) {
        switch (chunk.type) {
          case "started":
            started = {
              serverTurnId: chunk.turnId,
              serverMessageId: chunk.messageId,
              // a failed attempt keeps pointing at the turn's last success
              lastCompletedServerMessageId: lastCompleted,
            };
            yield {
              type: "meta",
              chat: { serverChatId: chunk.chatId },
              message: started,
            };
            break;
          case "message":
            yield { type: "label", label: chunk.message };
            break;
          case "partial":
            yield* diff(chunk.skeletons ?? []);
            break;
          case "done": {
            yield* diff(chunk.skeletons ?? []);
            const messageId = chunk.messageId ?? str(started.serverMessageId);
            yield {
              type: "meta",
              ...(chunk.chatId ? { chat: { serverChatId: chunk.chatId } } : {}),
              message: {
                ...started,
                ...(chunk.turnId ? { serverTurnId: chunk.turnId } : {}),
                ...(messageId
                  ? {
                      serverMessageId: messageId,
                      lastCompletedServerMessageId: messageId,
                    }
                  : {}),
              },
            };
            yield {
              type: "done",
              finishReason: chunk.finishReason,
              ...(chunk.model ? { model: chunk.model } : {}),
            };
            return;
          }
          case "error":
            yield {
              type: "error",
              error:
                chunk.error?.reason === "token_limit"
                  ? ttaError("TOKEN_LIMIT", chunk.error.message ?? "")
                  : typeof chunk.error?.code === "number"
                  ? errorFromHttpStatus(
                      chunk.error.code,
                      chunk.error.message ?? "",
                    )
                  : ttaError("PROVIDER", chunk.error?.message ?? ""),
            };
            return;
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

  async truncate({ chatMeta, keepThrough }) {
    const chatId = str(chatMeta?.serverChatId);
    if (!chatId || !fetchers.truncate) {
      return;
    }
    const response = await fetchers.truncate({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      payload: {
        chatId,
        keepThroughTurnId: str(keepThrough?.serverTurnId) ?? null,
      },
    });
    if (!response.ok) {
      throw new Error(`truncate failed: HTTP ${response.status}`);
    }
  },
});
