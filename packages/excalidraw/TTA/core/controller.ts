import { isDevEnv, randomId } from "@excalidraw/common";

import { errorFromException, ttaError } from "./errors";
import {
  TTA_COPY_KEY,
  TTA_GENERATION_KEY,
  skeletonsToElements,
  withModelLabel,
} from "./convert";
import {
  CanvasDraft,
  getTaggedElements,
  insertCopy,
  revealElements,
} from "./draft";

import type { AppClassProperties } from "../../types";
import type {
  TTAAssistantMessage,
  TTAChat,
  TTAError,
  TTAGenerateRequest,
  TTAMeta,
  TTAMessage,
  TTAQuota,
  TTASkeleton,
  TTAStorage,
  TTATransport,
  TTAUserMessage,
} from "./types";

export type TTAComposerImage = { id: string; dataURL: string };

export type TTAState = {
  hydrated: boolean;
  chats: readonly TTAChat[];
  /** null = a new, not yet started chat */
  activeChatId: string | null;
  view: "chat" | "history";
  /** single-flight: at most one generation, in any chat */
  generation: { chatId: string; messageId: string } | null;
  quota: TTAQuota | null;
  composer: {
    text: string;
    images: readonly TTAComposerImage[];
    /** sticky across sends; only ever on while web search is available */
    webSearch: boolean;
  };
};

type Inflight = {
  abort: AbortController;
  draft: CanvasDraft;
  chatId: string;
  messageId: string;
};

const PERSIST_DEBOUNCE_MS = 250;
const HISTORY_PROMPTS = 2;
const TITLE_MAX_LENGTH = 60;

const now = () => Date.now();

export const getLatestAssistant = (chat: TTAChat | null | undefined) => {
  const messages = chat?.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === "assistant") {
      return message;
    }
  }
  return null;
};

/** the latest successful result of a chat (thumbnails, history rows) */
export const getLatestResult = (chat: TTAChat) => {
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    const message = chat.messages[i];
    if (
      message.role === "assistant" &&
      message.status.kind === "done" &&
      message.skeletons?.length
    ) {
      return message;
    }
  }
  return null;
};

const toTitle = (text: string) => {
  const title = text.trim().replace(/\s+/g, " ");
  return title.length > TITLE_MAX_LENGTH
    ? `${title.slice(0, TITLE_MAX_LENGTH - 1)}…`
    : title;
};

/** a chat loaded from storage can't have a live generation */
const normalizeHydrated = (chat: TTAChat): TTAChat => ({
  ...chat,
  messages: chat.messages.map((message) =>
    message.role === "assistant" && message.status.kind === "streaming"
      ? {
          ...message,
          status: {
            kind: "stopped",
            elapsedMs: Math.max(0, chat.updatedAt - message.status.startedAt),
          },
        }
      : message,
  ),
});

/**
 * Headless owner of the TTA feature (tta_bible.md §3): chats, the single
 * in-flight generation and its canvas draft, persistence. Plain TS — React
 * subscribes via `useSyncExternalStore(subscribe, getSnapshot)`.
 *
 * A generation always writes to ITS chat (by id), never to "the displayed
 * chat", so switching chats mid-generation needs no special handling.
 */
export class TTAController {
  private state: TTAState = {
    hydrated: false,
    chats: [],
    activeChatId: null,
    view: "chat",
    generation: null,
    quota: null,
    composer: { text: "", images: [], webSearch: false },
  };
  private readonly listeners = new Set<() => void>();
  private inflight: Inflight | null = null;
  private readonly persistTimers = new Map<string, number>();
  private mounted = false;
  private webSearchAvailable = false;
  private hydrating: Promise<void> | null = null;

  constructor(
    private readonly app: AppClassProperties,
    private transport: TTATransport,
    private storage: TTAStorage,
  ) {}

  // ---------------------------------------------------------------------------
  // store plumbing

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<TTAState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  setTransport(transport: TTATransport) {
    this.transport = transport;
  }

  getChat = (chatId: string | null | undefined) =>
    this.state.chats.find((chat) => chat.id === chatId) ?? null;

  getActiveChat = () => this.getChat(this.state.activeChatId);

  private updateChat(
    chatId: string,
    update: (chat: TTAChat) => TTAChat,
    persist = true,
  ) {
    this.set({
      chats: this.state.chats.map((chat) =>
        chat.id === chatId ? update(chat) : chat,
      ),
    });
    if (persist) {
      this.schedulePersist(chatId);
    }
  }

  private updateAssistant(
    chatId: string,
    messageId: string,
    update: (message: TTAAssistantMessage) => TTAAssistantMessage,
    persist = true,
  ) {
    this.updateChat(
      chatId,
      (chat) => ({
        ...chat,
        messages: chat.messages.map((message) =>
          message.id === messageId && message.role === "assistant"
            ? update(message)
            : message,
        ),
      }),
      persist,
    );
  }

  // ---------------------------------------------------------------------------
  // persistence (explicit, debounced per chat)

  async hydrate() {
    let stored: TTAChat[] = [];
    try {
      stored = await this.storage.loadChats();
    } catch (error) {
      console.warn("[TTA] failed to load chats", error);
    }
    // merge: anything created/changed in this session wins
    const byId = new Map(this.state.chats.map((chat) => [chat.id, chat]));
    const merged = stored.map(normalizeHydrated).filter((chat) => {
      const current = byId.get(chat.id);
      return !current || current.updatedAt < chat.updatedAt;
    });
    const mergedIds = new Set(merged.map((chat) => chat.id));
    this.set({
      hydrated: true,
      chats: [
        ...this.state.chats.filter((chat) => !mergedIds.has(chat.id)),
        ...merged,
      ],
    });
  }

  private schedulePersist(chatId: string) {
    const pending = this.persistTimers.get(chatId);
    if (pending !== undefined) {
      window.clearTimeout(pending);
    }
    this.persistTimers.set(
      chatId,
      window.setTimeout(() => this.persistNow(chatId), PERSIST_DEBOUNCE_MS),
    );
  }

  private persistNow(chatId: string) {
    const pending = this.persistTimers.get(chatId);
    if (pending !== undefined) {
      window.clearTimeout(pending);
      this.persistTimers.delete(chatId);
    }
    const chat = this.getChat(chatId);
    if (chat) {
      this.storage.saveChat(chat).catch((error) => {
        console.warn("[TTA] failed to save chat", error);
      });
    }
  }

  // ---------------------------------------------------------------------------
  // composer & navigation

  /** whether the host offers web search (`<TTA webSearch>`) */
  setWebSearchAvailable(available: boolean) {
    this.webSearchAvailable = available;
    if (!available && this.state.composer.webSearch) {
      this.set({ composer: { ...this.state.composer, webSearch: false } });
    }
  }

  toggleWebSearch = () =>
    this.set({
      composer: {
        ...this.state.composer,
        webSearch: this.webSearchAvailable && !this.state.composer.webSearch,
      },
    });

  setComposerText = (text: string) =>
    this.set({ composer: { ...this.state.composer, text } });

  /** returns how many images were added (limit and duplicates respected) */
  addComposerImages = (images: TTAComposerImage[], maxImages: number) => {
    const current = this.state.composer.images;
    const known = new Set(current.map((image) => image.id));
    const fresh = images.filter((image) => !known.has(image.id));
    const accepted = fresh.slice(0, Math.max(0, maxImages - current.length));
    if (accepted.length) {
      this.set({
        composer: {
          ...this.state.composer,
          images: [...current, ...accepted],
        },
      });
    }
    return { added: accepted.length, rejected: fresh.length - accepted.length };
  };

  removeComposerImage = (id: string) =>
    this.set({
      composer: {
        ...this.state.composer,
        images: this.state.composer.images.filter((image) => image.id !== id),
      },
    });

  setView = (view: TTAState["view"]) => this.set({ view });

  newChat = () => this.set({ activeChatId: null, view: "chat" });

  openChat = (chatId: string) => {
    if (this.getChat(chatId)) {
      this.set({ activeChatId: chatId, view: "chat" });
    }
  };

  renameChat = (chatId: string, title: string) => {
    const trimmed = title.trim();
    if (trimmed) {
      this.updateChat(chatId, (chat) => ({
        ...chat,
        title: trimmed.slice(0, 80),
      }));
    }
  };

  deleteChat = (chatId: string) => {
    if (this.inflight?.chatId === chatId) {
      this.stop();
    }
    const pending = this.persistTimers.get(chatId);
    if (pending !== undefined) {
      window.clearTimeout(pending);
      this.persistTimers.delete(chatId);
    }
    this.set({
      chats: this.state.chats.filter((chat) => chat.id !== chatId),
      activeChatId:
        this.state.activeChatId === chatId ? null : this.state.activeChatId,
    });
    this.storage.deleteChat(chatId).catch((error) => {
      console.warn("[TTA] failed to delete chat", error);
    });
  };

  // ---------------------------------------------------------------------------
  // canvas helpers

  isOnCanvas = (messageId: string) =>
    getTaggedElements(this.app, TTA_GENERATION_KEY, messageId).length > 0 ||
    getTaggedElements(this.app, TTA_COPY_KEY, messageId).length > 0;

  /** the chat's drawing on the canvas: its latest generation still present */
  private currentCanvasTag(chat: TTAChat) {
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const message = chat.messages[i];
      if (
        message.role === "assistant" &&
        getTaggedElements(this.app, TTA_GENERATION_KEY, message.id).length
      ) {
        return message.id;
      }
    }
    return null;
  }

  private findAssistant(messageId: string) {
    for (const chat of this.state.chats) {
      const index = chat.messages.findIndex(
        (message) => message.id === messageId,
      );
      const message = chat.messages[index];
      if (message?.role === "assistant") {
        return { chat, index, message };
      }
    }
    return null;
  }

  /** click on a result: show it if it's on the canvas, otherwise insert it */
  showOrInsert = (messageId: string) => {
    const found = this.findAssistant(messageId);
    if (!found?.message.skeletons?.length) {
      return;
    }
    const tracked = getTaggedElements(this.app, TTA_GENERATION_KEY, messageId);
    const copies = getTaggedElements(this.app, TTA_COPY_KEY, messageId);
    if (tracked.length || copies.length) {
      revealElements(this.app, tracked.length ? tracked : copies);
      return;
    }
    this.insertCopy(messageId);
  };

  insertCopy = (messageId: string) => {
    const found = this.findAssistant(messageId);
    if (!found?.message.skeletons?.length) {
      return;
    }
    const current = this.currentCanvasTag(found.chat);
    insertCopy(
      this.app,
      found.message.skeletons,
      messageId,
      current ? getTaggedElements(this.app, TTA_GENERATION_KEY, current) : [],
    );
  };

  /** elements for dragging a result onto the canvas (untracked copy) */
  getDragElements = (messageId: string) => {
    const found = this.findAssistant(messageId);
    return found?.message.skeletons?.length
      ? skeletonsToElements(found.message.skeletons, { regenerateIds: true })
      : [];
  };

  // ---------------------------------------------------------------------------
  // generation

  get isGenerating() {
    return this.inflight !== null;
  }

  private canGenerate() {
    return !this.inflight && (this.state.quota?.remaining ?? 1) > 0;
  }

  /**
   * Sends the composer contents. A no-op (returning false, composer kept)
   * while a generation is in flight or the quota is exhausted.
   */
  send = (): boolean => {
    const text = this.state.composer.text.trim();
    const images = this.state.composer.images.map((image) => image.dataURL);
    const { webSearch } = this.state.composer;
    if ((!text && !images.length) || !this.canGenerate()) {
      return false;
    }
    let chat = this.getActiveChat();
    if (!chat) {
      const createdAt = now();
      chat = {
        id: randomId(),
        // empty for image-only prompts — the UI shows a localized fallback
        title: toTitle(text),
        createdAt,
        updatedAt: createdAt,
        messages: [],
      };
      this.set({ chats: [chat, ...this.state.chats], activeChatId: chat.id });
    }
    const user: TTAUserMessage = {
      role: "user",
      id: randomId(),
      createdAt: now(),
      text,
      ...(images.length ? { images } : {}),
      ...(webSearch ? { webSearch } : {}),
    };
    const assistant = this.newAssistant();
    const history = chat.messages
      .filter((message): message is TTAUserMessage => message.role === "user")
      .slice(-HISTORY_PROMPTS)
      .map((message) => ({ prompt: message.text }));
    const baselineTag = this.currentCanvasTag(chat);
    this.updateChat(chat.id, (c) => ({
      ...c,
      updatedAt: now(),
      messages: [...c.messages, user, assistant],
    }));
    this.set({ composer: { text: "", images: [], webSearch } });
    this.run(
      chat.id,
      assistant.id,
      {
        chatId: chat.id,
        messageId: assistant.id,
        prompt: text,
        ...(images.length ? { images } : {}),
        history,
        webSearch,
        chatMeta: chat.meta,
      },
      baselineTag,
    );
    return true;
  };

  /**
   * Error-retry and regenerate (latest turn only): the assistant message is
   * replaced by a new attempt, which replaces the current drawing in place.
   */
  retry = (messageId: string): boolean => {
    const found = this.findAssistant(messageId);
    if (!found || !this.canGenerate()) {
      return false;
    }
    const { chat, index, message } = found;
    const user = chat.messages[index - 1];
    if (
      user?.role !== "user" ||
      getLatestAssistant(chat)?.id !== messageId ||
      message.status.kind === "streaming"
    ) {
      return false;
    }
    const assistant = this.newAssistant();
    const history = chat.messages
      .slice(0, index - 1)
      .filter((m): m is TTAUserMessage => m.role === "user")
      .slice(-HISTORY_PROMPTS)
      .map((m) => ({ prompt: m.text }));
    const regenerate = message.status.kind === "done";
    // the current toggle, not the original's: a token-limit error suggests
    // turning web search off and retrying
    const { webSearch } = this.state.composer;
    const { webSearch: _webSearch, ...prompt } = user;
    const baselineTag = this.currentCanvasTag(chat);
    this.updateChat(chat.id, (c) => ({
      ...c,
      updatedAt: now(),
      messages: [
        ...c.messages.slice(0, index - 1),
        webSearch ? { ...prompt, webSearch } : prompt,
        assistant,
      ],
    }));
    this.run(
      chat.id,
      assistant.id,
      {
        chatId: chat.id,
        messageId: assistant.id,
        prompt: user.text,
        ...(user.images ? { images: user.images } : {}),
        history,
        webSearch,
        retry: {
          reason: regenerate ? "user_not_happy" : "generation_error",
          avoidSimilarity: regenerate,
        },
        chatMeta: chat.meta,
        previousMeta: message.meta,
      },
      baselineTag,
    );
    return true;
  };

  /** stops the in-flight generation (in whichever chat it runs) */
  stop = () => {
    this.inflight?.abort.abort();
  };

  /**
   * "Undo this turn" (latest turn only): the previous version of the drawing
   * comes back in one undo step and the turn leaves the chat.
   */
  undoTurn = (messageId: string) => {
    const found = this.findAssistant(messageId);
    if (!found || this.inflight) {
      return;
    }
    const { chat, index } = found;
    if (getLatestAssistant(chat)?.id !== messageId) {
      return;
    }
    const turnStart =
      chat.messages[index - 1]?.role === "user" ? index - 1 : index;
    const remaining = chat.messages.slice(0, turnStart);
    const previous = getLatestResultIn(remaining);
    const draft = new CanvasDraft(
      this.app,
      previous?.id ?? randomId(),
      this.currentCanvasTag(chat),
    );
    draft.commit(previous?.skeletons ?? [], {
      complete: true,
      select: Boolean(previous),
    });

    const keepThrough =
      [...remaining]
        .reverse()
        .find(
          (m): m is TTAAssistantMessage =>
            m.role === "assistant" && Boolean(m.meta),
        )?.meta ?? null;
    this.transport
      .truncate?.({ chatMeta: chat.meta, keepThrough })
      .catch((error) => console.warn("[TTA] failed to truncate chat", error));

    if (!remaining.length) {
      this.deleteChat(chat.id);
      return;
    }
    this.updateChat(chat.id, (c) => ({
      ...c,
      updatedAt: now(),
      messages: remaining,
    }));
  };

  private newAssistant = (): TTAAssistantMessage => ({
    role: "assistant",
    id: randomId(),
    createdAt: now(),
    status: { kind: "streaming", startedAt: now() },
  });

  private applyMeta(
    chatId: string,
    messageId: string,
    meta: { chat?: TTAMeta; message?: TTAMeta },
  ) {
    this.updateChat(chatId, (chat) => ({
      ...chat,
      ...(meta.chat ? { meta: { ...chat.meta, ...meta.chat } } : {}),
      messages: meta.message
        ? chat.messages.map((message) =>
            message.id === messageId && message.role === "assistant"
              ? { ...message, meta: { ...message.meta, ...meta.message } }
              : message,
          )
        : chat.messages,
    }));
  }

  private async run(
    chatId: string,
    messageId: string,
    request: TTAGenerateRequest,
    baselineTag: string | null,
  ) {
    const abort = new AbortController();
    const draft = new CanvasDraft(this.app, messageId, baselineTag);
    const inflight: Inflight = { abort, draft, chatId, messageId };
    this.inflight = inflight;
    this.set({ generation: { chatId, messageId } });
    this.persistNow(chatId);

    const startedAt = now();
    const current = new Map<string, TTASkeleton>();
    let outcome:
      | { kind: "done"; finishReason?: string | null; model?: string }
      | { kind: "error"; error: TTAError }
      | null = null;

    const snapshot = () => [...current.values()];
    const onContent = () => {
      const skeletons = snapshot();
      draft.render(skeletons);
      this.updateAssistant(
        chatId,
        messageId,
        (message) => ({
          ...message,
          skeletons,
          status: { kind: "streaming", startedAt },
        }),
        false,
      );
    };

    try {
      for await (const event of this.transport.generate(
        request,
        abort.signal,
      )) {
        if (abort.signal.aborted) {
          break;
        }
        switch (event.type) {
          case "label":
            this.updateAssistant(
              chatId,
              messageId,
              (message) => ({
                ...message,
                status: { kind: "streaming", startedAt, label: event.label },
              }),
              false,
            );
            break;
          case "upsert":
            for (const skeleton of event.skeletons) {
              if (skeleton.id) {
                current.set(skeleton.id, skeleton);
              }
            }
            onContent();
            break;
          case "remove":
            event.ids.forEach((id) => current.delete(id));
            onContent();
            break;
          case "meta":
            this.applyMeta(chatId, messageId, event);
            break;
          case "quota":
            this.set({ quota: event.quota });
            break;
          case "done":
            outcome = {
              kind: "done",
              finishReason: event.finishReason,
              model: event.model,
            };
            break;
          case "error":
            outcome = { kind: "error", error: event.error };
            break;
        }
        if (outcome) {
          break;
        }
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        outcome = { kind: "error", error: errorFromException(error) };
      }
    }
    if (!outcome && !abort.signal.aborted) {
      outcome = {
        kind: "error",
        error: ttaError("INTERRUPTED", "stream ended without a result"),
      };
    }

    const elapsedMs = now() - startedAt;
    const skeletons = snapshot();
    const hadBaseline = draft.hasBaseline;
    let kept = false;
    try {
      if (outcome?.kind === "done" && skeletons.length) {
        kept = draft.commit(
          // the label isn't part of the result (not stored on the message)
          outcome.model && isDevEnv()
            ? withModelLabel(skeletons, outcome.model, `${chatId}-model`)
            : skeletons,
          { complete: true, select: true },
        );
      } else if (outcome?.kind === "done") {
        draft.revert();
      } else {
        kept = draft.commit(null, { complete: false, select: false });
      }
    } catch (error) {
      // e.g. the editor unmounted mid-generation
      console.warn("[TTA] failed to commit the canvas draft", error);
    }

    const warning =
      outcome?.kind === "done" &&
      (outcome.finishReason === "length" ||
        outcome.finishReason === "content_filter")
        ? outcome.finishReason
        : undefined;
    this.updateAssistant(chatId, messageId, (message) => ({
      ...message,
      skeletons: skeletons.length ? skeletons : undefined,
      hadBaseline,
      kept: outcome?.kind === "done" ? undefined : kept,
      status: !outcome
        ? { kind: "stopped", elapsedMs }
        : outcome.kind === "done"
        ? { kind: "done", elapsedMs, ...(warning ? { warning } : {}) }
        : { kind: "error", elapsedMs, error: outcome.error },
    }));
    this.updateChat(chatId, (chat) => ({ ...chat, updatedAt: now() }));
    this.persistNow(chatId);

    if (this.inflight === inflight) {
      this.inflight = null;
      this.set({ generation: null });
    }
  }

  /** idempotent — safe under StrictMode's mount → unmount → mount */
  mount() {
    this.mounted = true;
    if (!this.state.hydrated && !this.hydrating) {
      this.hydrating = this.hydrate().finally(() => {
        this.hydrating = null;
      });
    }
  }

  unmount() {
    this.mounted = false;
    // stopping commits what's visible (the editor may stay mounted)
    this.stop();
    for (const chatId of [...this.persistTimers.keys()]) {
      this.persistNow(chatId);
    }
  }
}

const getLatestResultIn = (messages: readonly TTAMessage[]) => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === "assistant" && message.skeletons?.length) {
      return message;
    }
  }
  return null;
};
