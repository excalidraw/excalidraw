import type { ExcalidrawElementSkeleton } from "@excalidraw/element";

export type TTASkeleton = ExcalidrawElementSkeleton;

/** Opaque, transport-owned metadata persisted with chats/messages (e.g. the
 * legacy server's chat/turn ids). The core never interprets it. */
export type TTAMeta = Record<string, unknown>;

// -----------------------------------------------------------------------------
// errors

export type TTAErrorCode =
  | "RATE_LIMITED"
  | "INVALID_OUTPUT"
  /** the model used up its output tokens (thinking included) */
  | "TOKEN_LIMIT"
  | "CONTENT_FILTERED"
  | "PROVIDER"
  | "BAD_REQUEST"
  | "CONNECTION"
  | "INTERRUPTED"
  | "UNKNOWN";

export type TTAError = {
  code: TTAErrorCode;
  /** diagnostic only — user-facing copy is derived from `code` */
  message: string;
  retryable: boolean;
};

// -----------------------------------------------------------------------------
// chat model

export type TTAUserMessage = {
  role: "user";
  id: string;
  createdAt: number;
  text: string;
  images?: string[];
  /** sent with web search on (a retry asks for it again) */
  webSearch?: true;
};

export type TTAAssistantStatus =
  | {
      kind: "streaming";
      startedAt: number;
      /** free text from the server (e.g. "Retrying…"), cleared by content */
      label?: string;
    }
  | {
      kind: "done";
      elapsedMs: number;
      /** truncated/blocked by the provider; the result is kept */
      warning?: "length" | "content_filter";
    }
  | { kind: "stopped"; elapsedMs: number }
  | { kind: "error"; elapsedMs: number; error: TTAError };

export type TTAAssistantMessage = {
  role: "assistant";
  /** also the canvas tag of the elements this generation produced */
  id: string;
  createdAt: number;
  status: TTAAssistantStatus;
  skeletons?: TTASkeleton[];
  /** stopped/failed: whether the partial result was kept on the canvas */
  kept?: boolean;
  /** whether a previous version of the drawing existed (undo brings it back) */
  hadBaseline?: boolean;
  meta?: TTAMeta;
};

export type TTAMessage = TTAUserMessage | TTAAssistantMessage;

export type TTAChat = {
  /** client-minted */
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: TTAMessage[];
  meta?: TTAMeta;
};

export type TTAQuota = {
  limit: number;
  remaining: number;
  /** epoch ms */
  resetAt?: number;
};

// -----------------------------------------------------------------------------
// transport (public wire, independent of the model-facing format)

export type TTAGenerateRequest = {
  chatId: string;
  messageId: string;
  prompt: string;
  images?: string[];
  /** prior prompts of the chat, oldest first */
  history: { prompt: string }[];
  /** let the model search the web */
  webSearch?: boolean;
  retry?: {
    reason: "user_not_happy" | "generation_error";
    avoidSimilarity?: boolean;
  };
  /** transport-owned metadata of the chat / of the message being retried */
  chatMeta?: TTAMeta;
  previousMeta?: TTAMeta;
};

export type TTAStreamEvent =
  | { type: "label"; label: string }
  /** add or replace elements by skeleton id (order of first appearance =
   * z-order) */
  | { type: "upsert"; skeletons: TTASkeleton[] }
  | { type: "remove"; ids: string[] }
  | { type: "meta"; chat?: TTAMeta; message?: TTAMeta }
  | { type: "quota"; quota: TTAQuota }
  | {
      type: "done";
      finishReason?: string | null;
      /** the model that generated the result — development servers send it,
       * and dev builds label the drawing with it */
      model?: string;
    }
  | { type: "error"; error: TTAError };

export interface TTATransport {
  /**
   * Streams a generation. Must end with `done` or `error`, or simply return
   * once `signal` is aborted (the controller treats that as a stop).
   */
  generate(
    request: TTAGenerateRequest,
    signal: AbortSignal,
  ): AsyncIterable<TTAStreamEvent>;
  /**
   * Optional server-context trim after "undo this turn" (servers that keep
   * conversation state). `keepThrough` is the meta of the latest remaining
   * assistant message, `null` when the chat becomes empty.
   */
  truncate?(opts: {
    chatMeta: TTAMeta | undefined;
    keepThrough: TTAMeta | null;
  }): Promise<void>;
}

export interface TTAStorage {
  loadChats(): Promise<TTAChat[]>;
  saveChat(chat: TTAChat): Promise<void>;
  deleteChat(id: string): Promise<void>;
}
