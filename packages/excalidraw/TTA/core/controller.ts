import { isDevEnv, randomId } from "@excalidraw/common";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { buildEditContext } from "../edit/editContext";

import { applyEdit, revertEdit } from "../edit/sceneEdit";

import { TTAChatWriter, chatFields } from "./chatWriter";
import {
  TTA_MAX_DATA_CHARS,
  TTA_MAX_DATA_ITEMS,
  getResultSkeletons,
} from "./types";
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
import type { PatchOp } from "../edit/patch";
import type {
  TTAAssistantMessage,
  TTAChat,
  TTAChatSummary,
  TTAData,
  TTADrawingResult,
  TTAEditContext,
  TTAError,
  TTAGenerateRequest,
  TTAMessage,
  TTAMeta,
  TTAPatchResult,
  TTAQuota,
  TTASkeleton,
  TTAStorage,
  TTATransport,
  TTAUnsentMessage,
  TTAUserMessage,
} from "./types";

export type TTAComposerImage = { id: string; dataURL: string };
/** attached text waiting in the input */
export type TTAComposerData = TTAData & { id: string };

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
  /**
   * Follow-ups on a finished drawing may be answered with a patch
   * (tta_next.md T7 step 3). A development switch for now: on in development
   * builds, off elsewhere.
   */
  edits: boolean;
  composer: {
    text: string;
    images: readonly TTAComposerImage[];
    /** sticky across sends; only ever on while web search is available */
    webSearch: boolean;
    /** attached text, to go with the next prompt */
    data: readonly TTAComposerData[];
    /** the attached data being edited in the input, and the draft that was
     * in the input before */
    editing: { id: string; draft: string } | null;
  };
};

type Inflight = {
  abort: AbortController;
  draft: CanvasDraft;
  chatId: string;
  messageId: string;
  prompt: string;
  startedAt: number;
  done: Promise<void>;
};

const PERSIST_DEBOUNCE_MS = 250;
/** how long a spent quota blocks sending when the server gave no reset time */
const QUOTA_RECHECK_MS = 10 * 60_000;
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
      getResultSkeletons(message.result).length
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
    return result
      ? { messageId: result.id, skeletons: getResultSkeletons(result.result) }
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

/**
 * The number of the turn a message belongs to (`t<n>` within its chat; a
 * prompt and its answers, retries included, share one): the one the server
 * gave it, otherwise the turn's place among the chat's prompts. The server
 * counts the same way, so chats from before it sent numbers have them too.
 */
export const getTurnNumber = (
  messages: readonly TTAMessage[],
  messageId: string,
): number | null => {
  let prompt = messages.findIndex((message) => message.id === messageId);
  if (prompt === -1) {
    return null;
  }
  while (prompt > 0 && messages[prompt].role !== "user") {
    prompt--;
  }
  const hasPrompt = messages[prompt].role === "user";
  let stored: number | undefined;
  for (let i = hasPrompt ? prompt + 1 : prompt; i < messages.length; i++) {
    const message = messages[i];
    if (message.role !== "assistant") {
      break;
    }
    stored = message.turn ?? stored;
  }
  if (stored !== undefined) {
    return stored;
  }
  const position = messages
    .slice(0, prompt + 1)
    .filter((message) => message.role === "user").length;
  return position || null;
};

/** attached text as a message keeps it and a request carries it */
const toMessageData = (data: readonly TTAComposerData[]): TTAData[] =>
  data.map(({ name, text }) => ({ ...(name ? { name } : {}), text }));

const dataChars = (data: readonly TTAData[]) =>
  data.reduce((sum, item) => sum + item.text.length, 0);

/** whether a chat has had a prompt sent (not only things said unsent) */
const hasPrompts = (chat: TTAChat) =>
  chat.messages.some((message) => message.role === "user");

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
    edits: isDevEnv(),
    composer: {
      text: "",
      images: [],
      webSearch: false,
      data: [],
      editing: null,
    },
  };
  private readonly listeners = new Set<() => void>();
  private inflight: Inflight | null = null;
  /** the generation being stopped to start over with more (see `send`) */
  private replacing: string | null = null;
  private readonly persistTimers = new Map<string, number>();
  /** saves to the current storage */
  private writer: TTAChatWriter;
  private quotaTimer: number | undefined;
  private mounted = false;
  private webSearchAvailable = false;
  private hydrating: Promise<void> | null = null;
  /** the panel asked for chats; a storage swap re-hydrates */
  private wantsChats = false;

  constructor(
    private readonly app: AppClassProperties,
    private transport: TTATransport,
    private storage: TTAStorage,
  ) {
    this.writer = this.createWriter(storage);
  }

  private createWriter(storage: TTAStorage) {
    return new TTAChatWriter(storage, this.getChat, this.timers);
  }

  /** of the window the editor lives in, which need not be the global one */
  get ownerWindow() {
    return this.app.ownerWindow;
  }

  private get timers() {
    return this.app.ownerWindow;
  }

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
    const writer = this.writer;
    let stored: TTAChatSummary[] = [];
    try {
      stored = await writer.storage.listChats();
    } catch (error) {
      console.warn("[TTA] failed to load chats", error);
    }
    if (writer !== this.writer) {
      return;
    }
    // merge: anything created/changed in this session wins
    const byId = new Map(this.state.chats.map((chat) => [chat.id, chat]));
    const merged = stored.filter((chat) => {
      const current = byId.get(chat.id);
      return !current || current.updatedAt < chat.updatedAt;
    });
    for (const chat of merged) {
      writer.listed(chat);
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
    const writer = this.writer;
    let stored: TTAChat | null = null;
    try {
      stored = await writer.storage.loadChat(chatId);
    } catch (error) {
      console.warn("[TTA] failed to load chat", error);
    }
    const entry = this.getChat(chatId);
    if (writer !== this.writer || !entry || entry.messages) {
      return;
    }
    const raw = stored?.messages ?? [];
    writer.loaded(chatId, raw);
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
    for (const timer of this.persistTimers.values()) {
      this.timers.clearTimeout(timer);
    }
    this.persistTimers.clear();
    // what isn't saved yet still goes to the storage it belongs to, however
    // long that takes; nothing of it may reach the new one
    this.writer.retire(this.state.chats);
    this.stop();
    this.storage = storage;
    this.writer = this.createWriter(storage);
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
    this.timers.clearTimeout(this.persistTimers.get(chatId));
    this.persistTimers.set(
      chatId,
      this.timers.setTimeout(
        () => this.persistNow(chatId),
        PERSIST_DEBOUNCE_MS,
      ),
    );
  }

  /** saves what changed since the last save (see `TTAChatWriter`) */
  private persistNow(chatId: string) {
    this.timers.clearTimeout(this.persistTimers.get(chatId));
    this.persistTimers.delete(chatId);
    if (this.getChat(chatId)) {
      this.writer.save(chatId);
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

  // ---------------------------------------------------------------------------
  // text attached to the next prompt

  private setData(
    update: (data: readonly TTAComposerData[]) => TTAComposerData[],
  ) {
    this.set({
      composer: {
        ...this.state.composer,
        data: update(this.state.composer.data),
      },
    });
  }

  /**
   * Attaches text (pasted, or a dropped file's) to the next prompt. False
   * when it doesn't fit (a prompt's attached text has a limit).
   */
  addData = (text: string, name?: string): boolean => {
    const { data } = this.state.composer;
    if (
      !text.trim() ||
      data.length >= TTA_MAX_DATA_ITEMS ||
      dataChars(data) + text.length > TTA_MAX_DATA_CHARS
    ) {
      return false;
    }
    this.setData((current) => [
      ...current,
      { id: randomId(), ...(name ? { name } : {}), text },
    ]);
    return true;
  };

  removeData = (id: string) => {
    if (this.state.composer.editing?.id === id) {
      this.finishDataEdit(false);
    }
    this.setData((current) => current.filter((item) => item.id !== id));
  };

  /** puts attached data in the input to be edited; the draft that is there
   * comes back when the edit ends (`finishDataEdit`) */
  editData = (id: string) => {
    this.finishDataEdit(true);
    const item = this.state.composer.data.find((item) => item.id === id);
    if (!item) {
      return;
    }
    this.set({
      composer: {
        ...this.state.composer,
        text: item.text,
        editing: { id, draft: this.state.composer.text },
      },
    });
  };

  /** ends the edit of attached data: it is attached again as it is in the
   * input (emptied: removed), or as it was (`save: false`) */
  finishDataEdit = (save: boolean) => {
    const { editing, text } = this.state.composer;
    if (!editing) {
      return;
    }
    if (save) {
      const others = this.state.composer.data.filter(
        (item) => item.id !== editing.id,
      );
      // over the limit: it stays in the input, to be shortened
      if (dataChars(others) + text.length > TTA_MAX_DATA_CHARS) {
        return;
      }
      this.setData((current) =>
        current.flatMap((item) =>
          item.id !== editing.id
            ? [item]
            : text.trim()
            ? [{ ...item, text }]
            : [],
        ),
      );
    }
    this.set({
      composer: { ...this.state.composer, text: editing.draft, editing: null },
    });
  };

  setView = (view: TTAState["view"]) => this.set({ view });

  setEdits = (edits: boolean) => this.set({ edits });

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
    this.timers.clearTimeout(this.persistTimers.get(chatId));
    this.persistTimers.delete(chatId);
    this.set({
      chats: this.state.chats.filter((chat) => chat.id !== chatId),
      activeChatId:
        this.state.activeChatId === chatId ? null : this.state.activeChatId,
    });
    this.writer.delete(chatId);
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
   * whose tag names one of its messages, or none of them any more (see
   * `orphans`). Duplicates and pastes have new ids; the tag says which version
   * is shown (undo restores it with the content).
   */
  private getDrawing(chat: TTAChat) {
    const ids = new Set<string>();
    const messageIds = new Set<string>();
    for (const message of chat.messages) {
      if (message.role === "assistant") {
        messageIds.add(message.id);
        for (const id of resultElementIds(getResultSkeletons(message.result))) {
          ids.add(id);
        }
        // what an edit added is the drawing's too (tagged with its turn)
        if (message.result?.kind === "patch" && !message.superseded) {
          message.result.added.forEach((id) => ids.add(id));
        }
      }
    }
    const members: ExcalidrawElement[] = [];
    const tags = new Set<string>();
    /**
     * The drawing's elements tagged with a turn the chat no longer has: the
     * user took the turn back ("undo this turn") and then brought its canvas
     * back with the editor's undo, or the canvas was saved before the chat
     * was. Their ids still say whose they are (a chat's ids are its own).
     */
    const orphans: ExcalidrawElement[] = [];
    for (const element of this.app.scene.getNonDeletedElements()) {
      if (!ids.has(element.id)) {
        continue;
      }
      const tag = element.customData?.[TTA_GENERATION_KEY];
      if (messageIds.has(tag)) {
        members.push(element);
        tags.add(tag);
      } else {
        orphans.push(element);
      }
    }
    // the shown version: the latest message the members are tagged with
    let base: TTAAssistantMessage | null = null;
    for (const message of chat.messages) {
      if (message.role === "assistant" && tags.has(message.id)) {
        base = message;
      }
    }
    if (!base && orphans.length) {
      // the latest version that has them, so the follow-up keeps its context
      const orphanIds = new Set(orphans.map((element) => element.id));
      for (const message of chat.messages) {
        if (
          isVisibleAssistant(message) &&
          resultElementIds(getResultSkeletons(message.result)).some((id) =>
            orphanIds.has(id),
          )
        ) {
          base = message;
        }
      }
    }
    return { members: [...members, ...orphans], base };
  }

  /**
   * For a drawing that shows an attempt which never finished (stopped or
   * failed, its partial result kept): the last finished version before it.
   * The server doesn't build on an unfinished attempt either: it continues
   * from that version, or starts over when there is none (`previous: null`).
   */
  private getUnfinishedBase(
    chatId: string,
    base: TTAAssistantMessage | null,
  ): { previous: TTADrawingResult | null } | undefined {
    const messages = this.getLoadedChat(chatId)?.messages ?? [];
    let version = base;
    if (!version || version.status.kind === "done") {
      return undefined;
    }
    while (version && version.status.kind !== "done") {
      const id: string = version.id;
      const index = messages.findIndex((message) => message.id === id);
      // an attempt that drew on nothing has no version behind it
      version =
        version.hadBaseline && index > 0
          ? getLatestResultIn(messages.slice(0, index))
          : null;
    }
    return { previous: drawingOf(version) ?? null };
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

  /**
   * What a follow-up says about the drawing, so that the server may answer
   * with a patch: only for a finished drawing that is on the canvas.
   */
  private getEditContext(drawing: ReturnType<TTAController["getDrawing"]>) {
    return this.state.edits &&
      drawing.base?.status.kind === "done" &&
      drawing.members.length
      ? buildEditContext(drawing.members, this.app.state.selectedElementIds)
      : null;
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
    if (!getResultSkeletons(found?.message.result).length) {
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
    const skeletons = getResultSkeletons(found?.message.result);
    if (!found || !skeletons.length) {
      return;
    }
    insertCopy(
      this.app,
      skeletons,
      messageId,
      this.getDrawing(found.chat).members,
    );
  };

  /** elements for dragging a result onto the canvas (untracked copy) */
  getDragElements = (messageId: string) => {
    const found = this.findAssistant(messageId);
    const skeletons = getResultSkeletons(found?.message.result);
    return skeletons.length
      ? skeletonsToElements(skeletons, { regenerateIds: true })
      : [];
  };

  // ---------------------------------------------------------------------------
  // generation

  get isGenerating() {
    return this.inflight !== null;
  }

  /** metadata of the current in-flight generation, if any (used by voice mode) */
  getInflightInfo = () =>
    this.inflight
      ? {
          chatId: this.inflight.chatId,
          messageId: this.inflight.messageId,
          prompt: this.inflight.prompt,
          startedAt: this.inflight.startedAt,
        }
      : null;

  /** what the voice gatekeeper is told about the conversation and the drawing */
  getVoiceContext = () => {
    const chat = this.getActiveChat();
    const recentPrompts = (chat?.messages ?? [])
      .filter((message): message is TTAUserMessage => message.role === "user")
      .slice(-3)
      .map((message) => message.text)
      .filter(Boolean);

    const elementsMap = this.app.scene.getNonDeletedElementsMap();
    const labelOf = (element: ExcalidrawElement): string | null => {
      if (element.isDeleted) {
        return null;
      }
      if (element.type === "text") {
        // a container's text is its label, counted with the container
        return element.containerId ? null : element.text.trim() || null;
      }
      const boundTextId = element.boundElements?.find(
        (bound) => bound.type === "text",
      )?.id;
      const boundText = boundTextId ? elementsMap.get(boundTextId) : undefined;
      if (boundText?.type === "text" && !boundText.isDeleted) {
        return boundText.text.trim() || null;
      }
      return null;
    };

    const canvasLabels: string[] = [];
    const modelLabelId = chat ? `${chat.id}-model` : null;
    if (chat) {
      for (const el of this.getDrawing(chat).members) {
        if (el.id === modelLabelId) {
          continue;
        }
        const label = labelOf(el);
        if (label && canvasLabels.length < 40) {
          canvasLabels.push(label);
        }
      }
    }

    // what goes along with the next prompt: speech may refer to it
    const images = this.state.composer.images.length;
    const data: { name?: string; chars: number; preview: string }[] =
      this.state.composer.data.map(({ name, text }) => ({
        ...(name ? { name } : {}),
        chars: text.length,
        preview: text.slice(0, 300),
      }));
    // what is written in the input goes with a spoken prompt as well
    const written = this.getWrittenInput(
      toMessageData(this.state.composer.data),
    );
    if (written) {
      data.push({ chars: written.length, preview: written.slice(0, 300) });
    }

    // with these the gatekeeper also says which model the speech is for
    const editing = chat ? this.getEditContext(this.getDrawing(chat)) : null;

    // a prompt in the list isn't always one that was carried out: when the
    // last one changed nothing, saying it again is a request, not chatter
    const latest = getLatestAssistant(chat);
    const lastResult =
      latest?.status.kind === "error"
        ? ("failed" as const)
        : latest?.status.kind === "done" &&
          latest.result?.kind === "patch" &&
          !latest.result.added.length &&
          latest.result.changed === 0 &&
          latest.result.removed === 0
        ? ("unchanged" as const)
        : undefined;

    return {
      chatId: this.state.activeChatId ?? undefined,
      recentPrompts,
      ...(lastResult && recentPrompts.length ? { lastResult } : {}),
      canvasLabels,
      ...(editing
        ? {
            canvasCounts: editing.edit.counts,
            ...(editing.edit.selected
              ? { selectedLabels: editing.edit.selected }
              : {}),
          }
        : {}),
      ...(images || data.length
        ? {
            attached: {
              ...(images ? { images } : {}),
              ...(data.length ? { data } : {}),
            },
          }
        : {}),
    };
  };

  private canGenerate() {
    return !this.inflight && (this.state.quota?.remaining ?? 1) > 0;
  }

  /**
   * A spent quota blocks sending, and a blocked composer gets no response
   * that could say the quota is back — so it would block until a reload.
   * It lapses at its reset time (after a while, when the server gave none),
   * and the next send asks the server again.
   */
  private setQuota(quota: TTAQuota) {
    this.timers.clearTimeout(this.quotaTimer);
    this.set({ quota });
    if (quota.remaining <= 0) {
      this.quotaTimer = this.timers.setTimeout(
        () => {
          if (this.state.quota === quota) {
            this.set({ quota: null });
          }
        },
        quota.resetAt ? Math.max(0, quota.resetAt - now()) : QUOTA_RECHECK_MS,
      );
    }
  }

  /**
   * Sends the composer contents. A no-op (returning false, composer kept)
   * while a generation is in flight or the quota is exhausted.
   */
  send = (): boolean => {
    if (this.state.composer.editing) {
      // the input holds attached data, not a prompt
      this.finishDataEdit(true);
      return false;
    }
    const running = this.inflight;
    if (running && running.chatId === this.state.activeChatId) {
      return this.amendRunning(running);
    }
    return this.dispatchPrompt({
      text: this.state.composer.text.trim(),
      images: this.state.composer.images.map((image) => image.dataURL),
      data: toMessageData(this.state.composer.data),
      webSearch: this.state.composer.webSearch,
      clearComposer: "all",
      inputSource: "composer",
    });
  };

  /**
   * Something sent while the open chat's turn is being drawn is added to
   * that turn's request: the attempt is stopped and the whole request goes
   * out again in its place (letting it finish and following up would draw
   * everything twice). What the attempt drew stays until the new one's first
   * content replaces it.
   */
  private amendRunning(running: Inflight): boolean {
    const { composer } = this.state;
    const text = composer.text.trim();
    const images = composer.images.map((image) => image.dataURL);
    const data = toMessageData(composer.data);
    if (!text && !images.length && !data.length) {
      return false;
    }
    const turn = this.findAssistant(running.messageId);
    const prompt = turn && getTurnPrompt(turn.chat, turn.index)?.message;
    const all = [...(prompt?.data ?? []), ...data];
    if (
      all.length > TTA_MAX_DATA_ITEMS ||
      dataChars(all) > TTA_MAX_DATA_CHARS
    ) {
      // more attached text than one prompt takes: it waits for the next
      return false;
    }
    this.set({ composer: { ...composer, text: "", images: [], data: [] } });
    this.replacing = running.messageId;
    running.abort.abort();
    void running.done.then(() => {
      const sent = this.retry(running.messageId, {
        amend: { text, images, data },
      });
      this.replacing = null;
      if (!sent) {
        // (the quota ran out, the chat was closed…): nothing of it is lost
        const now = this.state.composer;
        this.set({
          composer: {
            ...now,
            text: [text, now.text].filter(Boolean).join("\n"),
            images: [
              ...composer.images,
              ...now.images.filter((image) => !composer.images.includes(image)),
            ],
            data: [
              ...composer.data,
              ...now.data.filter((item) => !composer.data.includes(item)),
            ],
          },
        });
      }
    });
    return true;
  }

  /** whether a generation is being stopped to start over with what the user
   * added (not a stop the user asked for) */
  isBeingReplaced = (messageId: string) => this.replacing === messageId;

  /**
   * Sends a programmatic prompt (e.g. from voice mode) without disturbing any
   * draft text currently typed in the composer. Optional `displayText` keeps
   * chat bubbles clean when `prompt` carries extra framing (e.g. interrupt merge).
   */
  sendPrompt = (
    prompt: string,
    opts?: {
      displayText?: string;
      inputSource?: TTAGenerateRequest["inputSource"];
      /** besides what is in the input (a replaced turn's own) */
      images?: string[];
      data?: TTAData[];
      /** which model the prompt is for, when that is known already (voice:
       * the gatekeeper's answer says) */
      route?: TTAEditContext["route"];
    },
  ): boolean => {
    // an attachment being edited is in the input: it goes as it is now
    if (this.state.composer.editing) {
      this.finishDataEdit(true);
    }
    const chips = toMessageData(this.state.composer.data);
    // what is written in the input goes along too, as attached text: it is
    // what the speech is about ("make a table from this"), pasted or typed
    const written = this.getWrittenInput(chips);
    return this.dispatchPrompt({
      route: opts?.route,
      text: prompt.trim(),
      displayText: opts?.displayText?.trim(),
      // what is attached in the input goes with whatever is sent next
      images: [
        ...(opts?.images ?? []),
        ...this.state.composer.images.map((image) => image.dataURL),
      ],
      data: [
        ...(opts?.data ?? []),
        ...chips,
        ...(written ? [{ text: written }] : []),
      ],
      webSearch: this.state.composer.webSearch,
      clearComposer: written ? "all" : "attached",
      inputSource: opts?.inputSource,
    });
  };

  /**
   * The text in the input, when a prompt that isn't typed (a spoken one) can
   * take it along as attached text: there is some, and it fits with what is
   * attached already. Otherwise it stays in the input.
   */
  private getWrittenInput(attached: readonly TTAData[]) {
    const text = this.state.composer.editing
      ? ""
      : this.state.composer.text.trim();
    return text &&
      attached.length < TTA_MAX_DATA_ITEMS &&
      dataChars(attached) + text.length <= TTA_MAX_DATA_CHARS
      ? text
      : null;
  }

  /**
   * Aborts any in-flight generation, waits for its draft/state cleanup, and
   * immediately dispatches a replacement prompt (used by voice interrupts).
   */
  interruptAndSend = async (
    prompt: string,
    opts?: {
      displayText?: string;
      inputSource?: TTAGenerateRequest["inputSource"];
    },
  ): Promise<boolean> => {
    const running = this.inflight;
    if (running) {
      running.abort.abort();
      await running.done;
    }
    return this.sendPrompt(prompt, opts);
  };

  /**
   * Sends `prompt` in place of the latest turn of the active chat: a running
   * generation is stopped first, then the turn leaves the chat and the canvas
   * as if it had never been sent. Voice uses it when a prompt turns out to
   * have gone out before the user finished the sentence.
   */
  replaceLatestTurn = async (
    prompt: string,
    opts?: {
      displayText?: string;
      inputSource?: TTAGenerateRequest["inputSource"];
    },
  ): Promise<boolean> => {
    const running = this.inflight;
    if (running) {
      running.abort.abort();
      await running.done;
    }
    const chat = this.getActiveChat();
    const latest = getLatestAssistant(chat);
    // what the turn had attached is part of what was asked
    const replaced =
      chat && latest
        ? getTurnPrompt(chat, chat.messages.indexOf(latest))?.message
        : undefined;
    if (latest) {
      this.undoTurn(latest.id, { select: false, keepChat: true });
    }
    return this.sendPrompt(prompt, {
      ...opts,
      images: replaced?.images,
      data: replaced?.data,
    });
  };

  /** Undoes the latest turn of the active chat (when idle). */
  undoLatestTurn = (opts?: { select?: boolean }): boolean => {
    const latest = getLatestAssistant(this.getActiveChat());
    if (!latest || this.inflight) {
      return false;
    }
    this.undoTurn(latest.id, opts);
    return true;
  };

  private dispatchPrompt({
    text,
    displayText,
    images,
    data,
    webSearch,
    clearComposer,
    inputSource,
    route,
  }: {
    inputSource?: TTAGenerateRequest["inputSource"];
    route?: TTAEditContext["route"];
    text: string;
    displayText?: string;
    images: string[];
    data: TTAData[];
    webSearch: boolean;
    /** what of the input went out with the prompt */
    clearComposer: "all" | "attached";
  }): boolean {
    // attached text alone is a request too: to draw it
    if ((!text && !images.length && !data.length) || !this.canGenerate()) {
      return false;
    }
    if (this.getChat(this.state.activeChatId) && !this.getActiveChat()) {
      // the active chat is still loading
      return false;
    }
    const visibleText = displayText || text;
    // empty title for image-only prompts — the UI shows a localized fallback
    const chat =
      this.getActiveChat() ??
      this.createActiveChat(
        visibleText || data[0]?.name || data[0]?.text.trim() || "",
      );
    const user: TTAUserMessage = {
      role: "user",
      id: randomId(),
      createdAt: now(),
      text: visibleText,
      ...(images.length ? { images } : {}),
      ...(data.length ? { data } : {}),
      ...(webSearch ? { webSearch } : {}),
    };
    const assistant = this.newAssistant();
    const history = chat.messages
      .filter((message): message is TTAUserMessage => message.role === "user")
      .slice(-HISTORY_PROMPTS)
      .map((message) => ({ prompt: message.text }));
    const drawing = this.getDrawing(chat);
    const editing = this.getEditContext(drawing);
    this.updateChat(chat.id, (c) => ({
      ...c,
      updatedAt: now(),
      messages: [...c.messages, user, assistant],
    }));
    this.set({
      composer: {
        ...this.state.composer,
        ...(clearComposer === "all" ? { text: "" } : {}),
        images: [],
        data: [],
        webSearch,
      },
    });
    this.run(
      chat.id,
      assistant.id,
      {
        chatId: chat.id,
        userMessageId: user.id,
        messageId: assistant.id,
        ...this.getBaseContext(drawing),
        ...(editing
          ? { edit: { ...editing.edit, ...(route ? { route } : {}) } }
          : {}),
        prompt: text,
        inputSource,
        ...(images.length ? { images } : {}),
        ...(data.length ? { data } : {}),
        history,
        webSearch,
        // the chat's first prompt (what was said unsent before it doesn't
        // count: the server may not have the chat yet)
        ...(!hasPrompts(chat) && chat.title ? { title: chat.title } : {}),
        chatMeta: chat.meta,
      },
      drawing,
      editing?.names,
    );
    return true;
  }

  /** a new chat, opened, for something said or sent (its title) */
  private createActiveChat(text: string): TTAChat {
    const createdAt = now();
    const chat: TTAChat = {
      id: randomId(),
      title: toTitle(text),
      createdAt,
      updatedAt: createdAt,
      messages: [],
    };
    this.set({ chats: [chat, ...this.state.chats], activeChatId: chat.id });
    return chat;
  }

  /**
   * Keeps in the active chat (a new one when none is open) what was said in
   * voice mode but never sent, so it isn't lost; the server gets a copy when
   * the transport keeps one. Returns the chat's id (null while the open chat
   * is still loading: nothing is kept then).
   */
  saveUnsentPrompt = (
    text: string,
    opts: Pick<TTAUnsentMessage, "reason" | "voice">,
  ): string | null => {
    const trimmed = text.trim();
    if (
      !trimmed ||
      (this.getChat(this.state.activeChatId) && !this.getActiveChat())
    ) {
      return null;
    }
    const chat = this.getActiveChat() ?? this.createActiveChat(trimmed);
    const message: TTAUnsentMessage = {
      role: "unsent",
      id: randomId(),
      createdAt: now(),
      text: trimmed,
      reason: opts.reason,
      ...(opts.voice ? { voice: opts.voice } : {}),
    };
    const saved = this.transport.saveUnsent?.({
      chatId: chat.id,
      chatMeta: chat.meta,
      ...(!hasPrompts(chat) && chat.title ? { title: chat.title } : {}),
      message,
    });
    this.updateChat(chat.id, (c) => ({
      ...c,
      ...(saved?.chatMeta ? { meta: { ...c.meta, ...saved.chatMeta } } : {}),
      updatedAt: now(),
      messages: [...c.messages, message],
    }));
    saved?.sent.catch((error) =>
      console.warn("[TTA] failed to keep an unsent prompt", error),
    );
    return chat.id;
  };

  /**
   * Whether a turn has anything to send again. A host that doesn't keep
   * prompt images restores an image-only turn with nothing in it.
   */
  canRetry = (messageId: string): boolean => {
    const found = this.findAssistant(messageId);
    const prompt = found && getTurnPrompt(found.chat, found.index)?.message;
    return Boolean(
      prompt &&
        (prompt.text.trim() || prompt.images?.length || prompt.data?.length),
    );
  };

  /**
   * Error-retry and regenerate (latest turn only): a new attempt replaces the
   * current drawing in place. The replaced message stays, hidden, as
   * `superseded` — elements it drew can outlive it on the canvas, and undo
   * can bring its version back (tta_bible.md D17).
   */
  retry = (
    messageId: string,
    opts?: {
      /** what the user added to the request while it was being drawn */
      amend?: { text: string; images: string[]; data: TTAData[] };
    },
  ): boolean => {
    const found = this.findAssistant(messageId);
    if (!found || !this.canGenerate() || !this.canRetry(messageId)) {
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
    const amend = opts?.amend;
    const user: TTAUserMessage = amend
      ? {
          ...turn.message,
          text: [turn.message.text, amend.text].filter(Boolean).join("\n"),
          ...(turn.message.images?.length || amend.images.length
            ? { images: [...(turn.message.images ?? []), ...amend.images] }
            : {}),
          ...(turn.message.data?.length || amend.data.length
            ? { data: [...(turn.message.data ?? []), ...amend.data] }
            : {}),
        }
      : turn.message;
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
    // another attempt at an edit starts from the drawing as it was before it
    if (message.result?.kind === "patch") {
      revertEdit(this.app, message.result);
    }
    const drawing = this.getDrawing(chat);
    // the server draws a retry; with edits since the drawing it reads the
    // canvas from this
    const editing = this.getEditContext(drawing);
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
        ...(editing ? { edit: editing.edit } : {}),
        prompt: user.text,
        ...(user.images ? { images: user.images } : {}),
        ...(user.data?.length ? { data: user.data } : {}),
        history,
        webSearch,
        retry: amend
          ? { reason: "amended", replaces: messageId }
          : {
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
   * comes back in one undo step and the turn leaves the chat. It comes back
   * selected unless `select: false` (voice mode, where a selection is only
   * in the way: then none of the drawing stays selected).
   */
  undoTurn = (
    messageId: string,
    opts?: {
      select?: boolean;
      /** a chat left without turns stays (it is about to get a new one) */
      keepChat?: boolean;
    },
  ) => {
    const found = this.findAssistant(messageId);
    if (!found || this.inflight) {
      return;
    }
    const { chat, index } = found;
    if (getLatestAssistant(chat)?.id !== messageId) {
      return;
    }
    // the whole turn goes, superseded attempts included; what was said
    // unsent meanwhile stays
    const turnStart = getTurnPrompt(chat, index)?.index ?? index;
    const remaining = [
      ...chat.messages.slice(0, turnStart),
      ...chat.messages
        .slice(turnStart)
        .filter((message) => message.role === "unsent"),
    ];
    const drawing = this.getDrawing(chat);
    const attempts = new Set(
      chat.messages.slice(turnStart).map((message) => message.id),
    );
    if (found.message.result?.kind === "patch") {
      // an edit: the drawing is as it was before it
      revertEdit(this.app, found.message.result);
    } else if (!drawing.base || attempts.has(drawing.base.id)) {
      // the canvas shows what this turn drew (or nothing of the drawing any
      // more): the version before it comes back. A turn that put nothing on
      // the canvas (stopped or failed before it did, an edit that never came)
      // leaves the drawing as it is, with the edits made to it since it was
      // drawn: the stored version doesn't have those.
      const previous = getLatestResultIn(remaining);
      const draft = new CanvasDraft(this.app, previous?.id ?? randomId(), {
        elements: drawing.members,
        result: drawingOf(drawing.base),
      });
      draft.commit(getResultSkeletons(previous?.result), {
        complete: true,
        select: opts?.select === false ? "clear" : Boolean(previous),
      });
    }

    if (!remaining.length && !opts?.keepChat) {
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
    /** the names `request.edit.view` gave the drawing's elements */
    names?: ReadonlyMap<string, string>,
  ) {
    const abort = new AbortController();
    const draft = new CanvasDraft(this.app, messageId, {
      elements: drawing.members,
      result: drawingOf(drawing.base),
      unfinished: this.getUnfinishedBase(chatId, drawing.base),
    });
    const startedAt = now();
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const inflight: Inflight = {
      abort,
      draft,
      chatId,
      messageId,
      prompt: request.prompt,
      startedAt,
      done,
    };
    this.inflight = inflight;
    this.set({ generation: { chatId, messageId } });
    this.persistNow(chatId);

    const current = new Map<string, TTASkeleton>();
    /** the answer is an edit: carried out once the turn is done */
    let patch: PatchOp[] | null = null;
    /** the edit couldn't be carried out at all */
    let editFailed = false;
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
          case "start": {
            draft.setPlacement(event.placement ?? "update");
            const { turn } = event;
            if (turn !== undefined) {
              this.updateAssistant(
                chatId,
                messageId,
                (message) => ({ ...message, turn }),
                false,
              );
            }
            break;
          }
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
          case "shift":
            draft.setFrameShift(event);
            break;
          case "order": {
            // restack in the final order; anything it doesn't name keeps its
            // place after them
            const restacked = new Map<string, TTASkeleton>();
            for (const id of event.ids) {
              const skeleton = current.get(id);
              if (skeleton) {
                restacked.set(id, skeleton);
              }
            }
            for (const [id, skeleton] of current) {
              if (!restacked.has(id)) {
                restacked.set(id, skeleton);
              }
            }
            current.clear();
            restacked.forEach((skeleton, id) => current.set(id, skeleton));
            onContent();
            break;
          }
          case "patch":
            patch = event.ops;
            break;
          case "meta":
            this.applyMeta(chatId, messageId, event);
            break;
          case "quota":
            this.setQuota(event.quota);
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
    // a spoken turn leaves its drawing unselected: selection handles on what
    // the user is looking at (and Delete armed on it) are only in the way
    const spoken = request.inputSource === "voice";
    let kept = false;
    let edit: TTAPatchResult | null = null;
    try {
      if (outcome?.kind === "done" && patch) {
        draft.revert();
        edit = !patch.length
          ? // the answer was that nothing needs changing: a turn, not a failure
            { v: 2, kind: "patch", added: [], changed: 0, removed: 0 }
          : names && drawing.base
          ? applyEdit(this.app, {
              ops: patch,
              names,
              members: drawing.members.map((element) => element.id),
              messageId,
              tag: drawing.base.id,
            })
          : null;
        if (!edit) {
          editFailed = true;
          outcome = {
            kind: "error",
            error: ttaError(
              "INVALID_OUTPUT",
              "the edit could not be carried out on the drawing",
            ),
          };
        }
      } else if (outcome?.kind === "done" && skeletons.length) {
        kept = draft.commit(
          // the label isn't part of the result (not stored on the message)
          outcome.model && isDevEnv()
            ? withModelLabel(skeletons, outcome.model, `${chatId}-model`)
            : skeletons,
          { complete: true, select: spoken ? "clear" : true },
        );
      } else if (outcome?.kind === "done") {
        draft.revert();
      } else {
        kept = draft.commit(null, {
          complete: false,
          select: spoken ? "clear" : false,
        });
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
      result:
        edit ??
        (skeletons.length
          ? { v: 1, kind: "generate", skeletons, ...(offset ? { offset } : {}) }
          : undefined),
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
    resolveDone();
    // An edit is the fast way to answer, not the only one: what couldn't be
    // carried out as one is drawn instead (the server draws every retry), so
    // a request doesn't end where the patch language does.
    if (editFailed) {
      this.retry(messageId);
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
    if (
      isVisibleAssistant(message) &&
      getResultSkeletons(message.result).length
    ) {
      return message;
    }
  }
  return null;
};

/** a message's result when it is a drawing (an edit isn't a version of one) */
const drawingOf = (
  message: TTAAssistantMessage | null | undefined,
): TTADrawingResult | undefined =>
  message?.result?.kind === "generate" ? message.result : undefined;
