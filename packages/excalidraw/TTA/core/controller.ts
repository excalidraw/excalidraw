import { isDevEnv, randomId } from "@excalidraw/common";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { toCanvasContext } from "./context";
import { errorFromException, ttaError } from "./errors";
import {
  TTA_COPY_KEY,
  TTA_GENERATION_KEY,
  resultElementIds,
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
  TTAChatSummary,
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

/** a chat as the controller holds it: the summary always, `messages` once
 * loaded (chats load when opened) */
export type TTAChatEntry = TTAChatSummary & { messages?: TTAMessage[] };

export type TTAState = {
  hydrated: boolean;
  chats: readonly TTAChatEntry[];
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

/** assistant messages shown in the chat (superseded retry attempts aren't) */
export const isVisibleAssistant = (
  message: TTAMessage,
): message is TTAAssistantMessage =>
  message.role === "assistant" && !message.superseded;

export const getLatestAssistant = (chat: TTAChat | null | undefined) => {
  const messages = chat?.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (isVisibleAssistant(message)) {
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
      isVisibleAssistant(message) &&
      message.status.kind === "done" &&
      message.result?.skeletons.length
    ) {
      return message;
    }
  }
  return null;
};

/** the list preview of a chat: from its messages once loaded */
export const getChatPreview = (chat: TTAChatEntry) => {
  if (chat.messages) {
    const result = getLatestResult(chat as TTAChat);
    return result?.result
      ? { messageId: result.id, skeletons: result.result.skeletons }
      : null;
  }
  return chat.latest?.skeletons
    ? { messageId: chat.latest.messageId, skeletons: chat.latest.skeletons }
    : null;
};

export const getChatPrompts = (chat: TTAChatEntry) =>
  chat.messages
    ? chat.messages.flatMap((m) => (m.role === "user" ? [m.text] : []))
    : chat.prompts ?? [];

/** the user message a turn's assistant message answers */
const getTurnPrompt = (chat: TTAChat, assistantIndex: number) => {
  for (let i = assistantIndex - 1; i >= 0; i--) {
    const message = chat.messages[i];
    if (message.role === "user") {
      return { message, index: i };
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

/** a chat loaded from storage can't have a live generation; records from
 * before the result wrapper (D20) stored `skeletons` on the message */
const normalizeLoaded = (chat: TTAChat): TTAChat => ({
  ...chat,
  messages: chat.messages.map((message) => {
    if (message.role !== "assistant") {
      return message;
    }
    let next = message;
    const legacy = (message as { skeletons?: TTASkeleton[] }).skeletons;
    if (legacy && !message.result) {
      const { skeletons: _skeletons, ...rest } = message as typeof message & {
        skeletons?: TTASkeleton[];
      };
      next = { ...rest, result: { v: 1, kind: "generate", skeletons: legacy } };
    }
    if (next.status.kind === "streaming") {
      next = {
        ...next,
        status: {
          kind: "stopped",
          elapsedMs: Math.max(0, chat.updatedAt - next.status.startedAt),
        },
      };
    }
    return next;
  }),
});

/** the chat-level fields storage persists (no messages, no summary extras) */
const chatFields = ({
  messages: _messages,
  latest: _latest,
  prompts: _prompts,
  ...fields
}: TTAChatEntry): Omit<TTAChat, "messages"> => fields;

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
  /** what storage has: chat fields + message objects (diffed by identity) */
  private readonly persisted = new Map<
    string,
    { fields: string; messages: Map<string, TTAMessage> | null }
  >();
  private readonly persistChains = new Map<string, Promise<void>>();
  private mounted = false;
  private webSearchAvailable = false;
  private hydrating: Promise<void> | null = null;
  /** the panel asked for chats; a storage swap re-hydrates */
  private wantsChats = false;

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

  /** the chat with its messages, if loaded */
  getLoadedChat = (chatId: string | null | undefined) => {
    const chat = this.getChat(chatId);
    return chat?.messages ? (chat as TTAChat) : null;
  };

  getActiveChat = () => this.getLoadedChat(this.state.activeChatId);

  private updateEntry(
    chatId: string,
    update: (chat: TTAChatEntry) => TTAChatEntry,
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

  /** updates a loaded chat (no-op for one that isn't) */
  private updateChat(
    chatId: string,
    update: (chat: TTAChat) => TTAChat,
    persist = true,
  ) {
    this.updateEntry(
      chatId,
      (chat) => (chat.messages ? update(chat as TTAChat) : chat),
      persist,
    );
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

  /** loads the chat list (summaries); chats load when opened */
  async hydrate() {
    const storage = this.storage;
    let stored: TTAChatSummary[] = [];
    try {
      stored = await storage.listChats();
    } catch (error) {
      console.warn("[TTA] failed to load chats", error);
    }
    if (storage !== this.storage) {
      return;
    }
    // merge: anything created/changed in this session wins
    const byId = new Map(this.state.chats.map((chat) => [chat.id, chat]));
    const merged = stored.filter((chat) => {
      const current = byId.get(chat.id);
      return !current || current.updatedAt < chat.updatedAt;
    });
    for (const chat of merged) {
      this.persisted.set(chat.id, {
        fields: JSON.stringify(chatFields(chat)),
        messages: null,
      });
    }
    const mergedIds = new Set(merged.map((chat) => chat.id));
    this.set({
      hydrated: true,
      chats: [
        ...this.state.chats.filter((chat) => !mergedIds.has(chat.id)),
        ...merged,
      ],
    });
  }

  /** idempotent; the panel calls it when it opens */
  ensureHydrated = () => {
    this.wantsChats = true;
    if (!this.state.hydrated && !this.hydrating) {
      this.hydrating = this.hydrate().finally(() => {
        this.hydrating = null;
      });
    }
    return this.hydrating ?? Promise.resolve();
  };

  /** loads a chat's messages (once) */
  private async loadChat(chatId: string) {
    const storage = this.storage;
    let stored: TTAChat | null = null;
    try {
      stored = await storage.loadChat(chatId);
    } catch (error) {
      console.warn("[TTA] failed to load chat", error);
    }
    const entry = this.getChat(chatId);
    if (storage !== this.storage || !entry || entry.messages) {
      return;
    }
    const raw = stored?.messages ?? [];
    this.persisted.set(chatId, {
      fields: this.persisted.get(chatId)?.fields ?? "",
      messages: new Map(raw.map((message) => [message.id, message])),
    });
    const loaded = normalizeLoaded({ ...chatFields(entry), messages: raw });
    // persists the normalization (interrupted → stopped, legacy shape)
    this.updateEntry(chatId, (chat) => ({
      ...chat,
      messages: loaded.messages,
    }));
  }

  /** a host swapped the storage (e.g. per scene): start over from it */
  setStorage(storage: TTAStorage) {
    if (storage === this.storage) {
      return;
    }
    for (const chatId of [...this.persistTimers.keys()]) {
      this.persistNow(chatId);
    }
    this.stop();
    this.storage = storage;
    this.persisted.clear();
    this.persistChains.clear();
    this.set({
      hydrated: false,
      chats: [],
      activeChatId: null,
      view: "chat",
    });
    if (this.wantsChats) {
      this.ensureHydrated();
    }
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

  /**
   * Saves what changed since the last save: chat fields, then changed
   * messages in order (diffed by identity — messages are immutable), then
   * removed ones. Chained per chat so writes stay ordered.
   */
  private persistNow(chatId: string) {
    const pending = this.persistTimers.get(chatId);
    if (pending !== undefined) {
      window.clearTimeout(pending);
      this.persistTimers.delete(chatId);
    }
    const chat = this.getChat(chatId);
    if (!chat) {
      return;
    }
    const storage = this.storage;
    const previous = this.persisted.get(chatId);
    const fields = chatFields(chat);
    const fieldsKey = JSON.stringify(fields);
    const ops: (() => Promise<void>)[] = [];
    if (previous?.fields !== fieldsKey) {
      ops.push(() => storage.saveChat(fields));
    }
    let messages = previous?.messages ?? null;
    if (chat.messages) {
      const known = previous?.messages ?? new Map<string, TTAMessage>();
      for (const message of chat.messages) {
        if (known.get(message.id) !== message) {
          ops.push(() => storage.saveMessage(chatId, message));
        }
      }
      const ids = new Set(chat.messages.map((message) => message.id));
      for (const id of known.keys()) {
        if (!ids.has(id)) {
          ops.push(() => storage.deleteMessage(chatId, id));
        }
      }
      messages = new Map(chat.messages.map((message) => [message.id, message]));
    }
    this.persisted.set(chatId, { fields: fieldsKey, messages });
    if (ops.length) {
      this.chainPersist(chatId, async () => {
        for (const op of ops) {
          await op();
        }
      });
    }
  }

  private chainPersist(chatId: string, task: () => Promise<void>) {
    const chain = (this.persistChains.get(chatId) ?? Promise.resolve())
      .then(task)
      .catch((error) => console.warn("[TTA] failed to save chat", error));
    this.persistChains.set(chatId, chain);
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
    const chat = this.getChat(chatId);
    if (chat) {
      this.set({ activeChatId: chatId, view: "chat" });
      if (!chat.messages) {
        this.loadChat(chatId);
      }
    }
  };

  renameChat = (chatId: string, title: string) => {
    const trimmed = title.trim();
    if (trimmed) {
      this.updateEntry(chatId, (chat) => ({
        ...chat,
        title: trimmed.slice(0, 80),
      }));
    }
  };

  deleteChat = (chatId: string) => {
    const chat = this.getChat(chatId);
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
    this.persisted.delete(chatId);
    const storage = this.storage;
    this.chainPersist(chatId, () => storage.deleteChat(chatId));
    if (chat) {
      this.transport
        .forgetChat?.({ chatId, chatMeta: chat.meta })
        .catch((error) => console.warn("[TTA] failed to forget chat", error));
    }
  };

  // ---------------------------------------------------------------------------
  // canvas helpers

  /**
   * The chat's drawing on the canvas (tta_bible.md D17): elements whose id
   * one of the chat's results produced (superseded attempts included) and
   * whose tag names one of its messages. Duplicates and pastes have new ids;
   * the tag says which version is shown (undo restores it with the content).
   */
  private getDrawing(chat: TTAChat) {
    const ids = new Set<string>();
    const messageIds = new Set<string>();
    for (const message of chat.messages) {
      if (message.role === "assistant") {
        messageIds.add(message.id);
        for (const id of resultElementIds(message.result?.skeletons ?? [])) {
          ids.add(id);
        }
      }
    }
    const members: ExcalidrawElement[] = [];
    const tags = new Set<string>();
    for (const element of this.app.scene.getNonDeletedElements()) {
      const tag = element.customData?.[TTA_GENERATION_KEY];
      if (ids.has(element.id) && messageIds.has(tag)) {
        members.push(element);
        tags.add(tag);
      }
    }
    // the shown version: the latest message the members are tagged with
    let base: TTAAssistantMessage | null = null;
    for (const message of chat.messages) {
      if (message.role === "assistant" && tags.has(message.id)) {
        base = message;
      }
    }
    return { members, base };
  }

  /** `base` and, with it, that drawing as it is on the canvas (§7.1) */
  private getBaseContext(drawing: ReturnType<TTAController["getDrawing"]>) {
    return drawing.base
      ? {
          base: drawing.base.id,
          canvas: toCanvasContext(
            drawing.members,
            this.app.scene.getNonDeletedElementsMap(),
          ),
        }
      : {};
  }

  /** a message's elements on the canvas (not duplicates of them) */
  private getShownElements(messageId: string) {
    const found = this.findAssistant(messageId);
    return found
      ? this.getDrawing(found.chat).members.filter(
          (element) => element.customData?.[TTA_GENERATION_KEY] === messageId,
        )
      : [];
  }

  isOnCanvas = (messageId: string) =>
    this.getShownElements(messageId).length > 0 ||
    getTaggedElements(this.app, TTA_COPY_KEY, messageId).length > 0;

  private findAssistant(messageId: string) {
    for (const entry of this.state.chats) {
      if (!entry.messages) {
        continue;
      }
      const chat = entry as TTAChat;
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
    if (!found?.message.result?.skeletons.length) {
      return;
    }
    const tracked = this.getShownElements(messageId);
    const copies = getTaggedElements(this.app, TTA_COPY_KEY, messageId);
    if (tracked.length || copies.length) {
      revealElements(this.app, tracked.length ? tracked : copies);
      return;
    }
    this.insertCopy(messageId);
  };

  insertCopy = (messageId: string) => {
    const found = this.findAssistant(messageId);
    if (!found?.message.result?.skeletons.length) {
      return;
    }
    insertCopy(
      this.app,
      found.message.result.skeletons,
      messageId,
      this.getDrawing(found.chat).members,
    );
  };

  /** elements for dragging a result onto the canvas (untracked copy) */
  getDragElements = (messageId: string) => {
    const found = this.findAssistant(messageId);
    return found?.message.result?.skeletons.length
      ? skeletonsToElements(found.message.result.skeletons, {
          regenerateIds: true,
        })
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
    if (this.getChat(this.state.activeChatId) && !this.getActiveChat()) {
      // the active chat is still loading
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
    const drawing = this.getDrawing(chat);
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
        userMessageId: user.id,
        messageId: assistant.id,
        ...this.getBaseContext(drawing),
        prompt: text,
        ...(images.length ? { images } : {}),
        history,
        webSearch,
        ...(!chat.messages.length && chat.title ? { title: chat.title } : {}),
        chatMeta: chat.meta,
      },
      drawing,
    );
    return true;
  };

  /**
   * Error-retry and regenerate (latest turn only): a new attempt replaces the
   * current drawing in place. The replaced message stays, hidden, as
   * `superseded` — elements it drew can outlive it on the canvas, and undo
   * can bring its version back (tta_bible.md D17).
   */
  retry = (messageId: string): boolean => {
    const found = this.findAssistant(messageId);
    if (!found || !this.canGenerate()) {
      return false;
    }
    const { chat, index, message } = found;
    const turn = getTurnPrompt(chat, index);
    if (
      !turn ||
      getLatestAssistant(chat)?.id !== messageId ||
      message.status.kind === "streaming"
    ) {
      return false;
    }
    const user = turn.message;
    const assistant = this.newAssistant();
    const history = chat.messages
      .slice(0, turn.index)
      .filter((m): m is TTAUserMessage => m.role === "user")
      .slice(-HISTORY_PROMPTS)
      .map((m) => ({ prompt: m.text }));
    const regenerate = message.status.kind === "done";
    // the current toggle, not the original's: a token-limit error suggests
    // turning web search off and retrying
    const { webSearch } = this.state.composer;
    const { webSearch: _webSearch, ...prompt } = user;
    const drawing = this.getDrawing(chat);
    this.updateChat(chat.id, (c) => ({
      ...c,
      updatedAt: now(),
      messages: [
        ...c.messages.map((m): TTAMessage => {
          if (m.id === user.id) {
            return webSearch ? { ...prompt, webSearch } : prompt;
          }
          return m.id === messageId && m.role === "assistant"
            ? { ...m, superseded: true }
            : m;
        }),
        assistant,
      ],
    }));
    this.run(
      chat.id,
      assistant.id,
      {
        chatId: chat.id,
        userMessageId: user.id,
        messageId: assistant.id,
        ...this.getBaseContext(drawing),
        prompt: user.text,
        ...(user.images ? { images: user.images } : {}),
        history,
        webSearch,
        retry: {
          reason: regenerate ? "user_not_happy" : "generation_error",
          avoidSimilarity: regenerate,
          replaces: messageId,
        },
        chatMeta: chat.meta,
      },
      drawing,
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
    // the whole turn goes, superseded attempts included
    const turnStart = getTurnPrompt(chat, index)?.index ?? index;
    const remaining = chat.messages.slice(0, turnStart);
    const previous = getLatestResultIn(remaining);
    const drawing = this.getDrawing(chat);
    const draft = new CanvasDraft(this.app, previous?.id ?? randomId(), {
      elements: drawing.members,
      result: drawing.base?.result,
    });
    draft.commit(previous?.result?.skeletons ?? [], {
      complete: true,
      select: Boolean(previous),
    });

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
    drawing: ReturnType<TTAController["getDrawing"]>,
  ) {
    const abort = new AbortController();
    const draft = new CanvasDraft(this.app, messageId, {
      elements: drawing.members,
      result: drawing.base?.result,
    });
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
          result: { v: 1, kind: "generate", skeletons },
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
          case "start":
            draft.setPlacement(event.placement ?? "update");
            break;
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
    const offset = draft.placedOffset;
    this.updateAssistant(chatId, messageId, (message) => ({
      ...message,
      result: skeletons.length
        ? { v: 1, kind: "generate", skeletons, ...(offset ? { offset } : {}) }
        : undefined,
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

  /** idempotent — safe under StrictMode's mount → unmount → mount (chats
   * load lazily, when the panel opens) */
  mount() {
    this.mounted = true;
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
    if (isVisibleAssistant(message) && message.result?.skeletons.length) {
      return message;
    }
  }
  return null;
};
