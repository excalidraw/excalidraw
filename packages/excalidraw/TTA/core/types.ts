import type { ExcalidrawElementSkeleton } from "@excalidraw/element";

export type TTASkeleton = ExcalidrawElementSkeleton;

/** Opaque, transport-owned metadata persisted with chats/messages (e.g. an
 * OSS chat's secret). The core never interprets it. */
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

/** A generation's result, versioned so the persisted shape can evolve
 * (v2 edit results are diffs, not drawings — tta_bible.md D20). */
export type TTAResult = {
  v: 1;
  kind: "generate";
  /** element ids derive from these (`resultElementIds`), so they also define
   * which canvas elements belong to the chat's drawing (D17) */
  skeletons: TTASkeleton[];
  /** translation from the skeletons' model coordinates to where the result
   * was placed on the canvas (D19) */
  offset?: { dx: number; dy: number };
};

export type TTAAssistantMessage = {
  role: "assistant";
  /** also the canvas tag of the elements this generation produced */
  id: string;
  createdAt: number;
  status: TTAAssistantStatus;
  result?: TTAResult;
  /** stopped/failed: whether the partial result was kept on the canvas */
  kept?: boolean;
  /** whether a previous version of the drawing existed (undo brings it back) */
  hadBaseline?: boolean;
  /**
   * Replaced by a retry. Kept (hidden) because elements it drew can outlive
   * it on the canvas, and undo can bring its version back (tta_bible.md D17).
   */
  superseded?: true;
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

/** one element of the base drawing as it is on the canvas, compact */
export type TTACanvasElement = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** the element's text, or its container label's */
  text?: string;
  strokeColor?: string;
  backgroundColor?: string;
  /** arrows: ids of the bound elements */
  start?: string;
  end?: string;
};

export type TTAGenerateRequest = {
  chatId: string;
  /** the user message this generation answers (client-minted) */
  userMessageId: string;
  /** the new assistant message (client-minted) */
  messageId: string;
  /** the assistant message whose drawing is on the canvas, if any: the
   * version a follow-up builds on */
  base?: string;
  /** that drawing as it is on the canvas — sent with `base`, so the server
   * can rebuild context when its own copy is gone */
  canvas?: { elements: TTACanvasElement[] };
  prompt: string;
  images?: string[];
  /** prior prompts of the chat, oldest first */
  history: { prompt: string }[];
  /** let the model search the web */
  webSearch?: boolean;
  retry?: {
    reason: "user_not_happy" | "generation_error";
    avoidSimilarity?: boolean;
    /** the assistant message this attempt replaces (kept as superseded) */
    replaces: string;
  };
  /** a new chat's title */
  title?: string;
  /** transport-owned metadata of the chat */
  chatMeta?: TTAMeta;
};

export type TTAStreamEvent =
  /** optional, before any content. `replace`: the result is a new drawing
   * that replaces the base one (no shared ids to update in place) */
  | { type: "start"; placement?: "update" | "replace" }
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
  /** Optional: drop server-held context of a deleted chat (best effort). */
  forgetChat?(opts: {
    chatId: string;
    chatMeta: TTAMeta | undefined;
  }): Promise<void>;
}

/** what the chat list needs, without loading every chat's messages */
export type TTAChatSummary = Omit<TTAChat, "messages"> & {
  /** the latest finished result, for the list preview (v1: skeletons
   * inline; a server may omit large ones) */
  latest?: {
    messageId: string;
    elementCount: number;
    skeletons?: TTASkeleton[];
  };
  /** the chat's prompts, for search */
  prompts?: string[];
};

/**
 * Where chats live. The controller saves granularly (changed messages
 * only), in message order. A server-backed storage whose generate route
 * already writes the generation fields persists only the client-owned ones
 * (title, deletes, `kept`, the result's `offset`) — tta_bible.md §7.2.
 */
export interface TTAStorage {
  listChats(): Promise<TTAChatSummary[]>;
  loadChat(id: string): Promise<TTAChat | null>;
  /** chat-level fields; creates the chat if needed */
  saveChat(chat: Omit<TTAChat, "messages">): Promise<void>;
  /** upsert by id; a new message is appended */
  saveMessage(chatId: string, message: TTAMessage): Promise<void>;
  deleteMessage(chatId: string, messageId: string): Promise<void>;
  deleteChat(id: string): Promise<void>;
}
