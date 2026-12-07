import type { ExcalidrawElementSkeleton } from "@excalidraw/element";
import type { ExcalidrawElement } from "@excalidraw/element/types";

import type { PatchOp } from "../edit/patch";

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

/** what one prompt can have attached (the server holds to the same): all
 * of its text together, and how many pieces */
export const TTA_MAX_DATA_CHARS = 24_000;
export const TTA_MAX_DATA_ITEMS = 4;

/**
 * Text attached to a prompt (pasted, or a dropped file): material for the
 * request. It goes with the next prompt, however that is made (typed,
 * spoken), and stays with it: follow-ups see it for as long as they see the
 * prompt.
 */
export type TTAData = {
  /** a file's name; pasted text has none */
  name?: string;
  text: string;
};

export type TTAUserMessage = {
  role: "user";
  id: string;
  createdAt: number;
  text: string;
  images?: string[];
  /** text attached to the prompt */
  data?: TTAData[];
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
export type TTADrawingResult = {
  v: 1;
  kind: "generate";
  /** element ids derive from these (`resultElementIds`), so they also define
   * which canvas elements belong to the chat's drawing (D17) */
  skeletons: TTASkeleton[];
  /** translation from the skeletons' model coordinates to where the result
   * was placed on the canvas (D19) */
  offset?: { dx: number; dy: number };
};

/**
 * An edit of the drawing that is there (tta_next.md T7): the server answered
 * with a patch and the client carried it out. Not a version of the drawing:
 * the drawing turn before it stays the one a follow-up builds on, and what
 * the patch added is tagged with that turn.
 */
export type TTAPatchResult = {
  v: 2;
  kind: "patch";
  /** ids of the elements the patch added: they belong to the chat's drawing */
  added: string[];
  /** how many elements it changed and removed */
  changed?: number;
  removed?: number;
  /** what it changed or removed, as it was: undoing the turn puts it back.
   * Kept with the chat in this browser only */
  before?: ExcalidrawElement[];
  /** operations that couldn't be carried out */
  errors?: string[];
};

export type TTAResult = TTADrawingResult | TTAPatchResult;

/** a result's drawing, when it is one */
export const getResultSkeletons = (
  result: TTAResult | undefined,
): TTASkeleton[] => (result?.kind === "generate" ? result.skeletons : []);

/** What a follow-up says about the drawing it is asked on (see
 * `buildEditContext`). With it the server may answer with a patch. */
export type TTAEditContext = {
  /** the drawing as the edit model reads it */
  view: string;
  counts: {
    shapes: number;
    arrows: number;
    texts: number;
    frames: number;
    others: number;
  };
  labels: string[];
  selected?: string[];
  /** which model the request is for, when voice's gatekeeper said so */
  route?: "patch" | "generate";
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
  /** the number the server gave the turn (`t<n>` within the chat); a prompt
   * and its answers, retries included, share one — see `getTurnNumber` */
  turn?: number;
  meta?: TTAMeta;
};

/** why something said wasn't sent: the gatekeeper didn't take it as a
 * request, or the rest of it never came */
export type TTAUnsentReason = "ignored" | "expired";

/**
 * What was said in voice mode but never sent as a prompt. Kept in the chat
 * so it isn't lost (the user can put it back in the composer); never part of
 * a generation's context, and not a turn.
 */
export type TTAUnsentMessage = {
  role: "unsent";
  id: string;
  createdAt: number;
  text: string;
  reason: TTAUnsentReason;
  /** the voice session and the utterance's name in it (`v<n>`) */
  voice?: { sessionId?: string; slug?: string };
};

export type TTAMessage =
  | TTAUserMessage
  | TTAAssistantMessage
  | TTAUnsentMessage;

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
  inputSource?: "composer" | "voice";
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
  /** sent with a finished drawing on the canvas: the server may then answer
   * with a patch (`patch` event) instead of drawing */
  edit?: TTAEditContext;
  prompt: string;
  images?: string[];
  /** text attached to the prompt */
  data?: TTAData[];
  /** prior prompts of the chat, oldest first */
  history: { prompt: string }[];
  /** let the model search the web */
  webSearch?: boolean;
  retry?: {
    /** `amended`: the user added to the request while it was being drawn,
     * and the attempt was stopped for the whole of it */
    reason: "user_not_happy" | "generation_error" | "amended";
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
   * that replaces the base one (no shared ids to update in place). `turn`:
   * the number of the turn this generation belongs to */
  | { type: "start"; placement?: "update" | "replace"; turn?: number }
  | { type: "label"; label: string }
  /** add or replace elements by skeleton id (order of first appearance =
   * z-order) */
  | { type: "upsert"; skeletons: TTASkeleton[] }
  | { type: "remove"; ids: string[] }
  /** a follow-up: how far the old drawing has moved in the model's
   * coordinates, sent before the elements it holds for, and for good at the
   * end (the draft takes it back out, see `getFrameShift`) */
  | { type: "shift"; dx: number; dy: number }
  /** the result's elements in their final order (= z-order), when it differs
   * from the order in which they first arrived */
  | { type: "order"; ids: string[] }
  /** the answer is an edit of the drawing that is there: operations on the
   * elements the request's view named, to carry out when the turn is done */
  | { type: "patch"; ops: PatchOp[] }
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
   * Optional: keeps a copy of an unsent message with the chat on the server
   * (best effort). Returns at once with the chat meta to keep (e.g. a secret
   * minted for a chat the server doesn't know yet); `sent` settles with the
   * request.
   */
  saveUnsent?(request: {
    chatId: string;
    chatMeta: TTAMeta | undefined;
    /** a chat the server doesn't have yet is created with it */
    title?: string;
    message: TTAUnsentMessage;
  }): { chatMeta?: TTAMeta; sent: Promise<void> };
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
