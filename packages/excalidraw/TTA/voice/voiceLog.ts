import { createStore, entries as storedEntries, set } from "idb-keyval";

import { isDevEnv } from "@excalidraw/common";

import type {
  TTAVoiceDecision,
  TTAVoiceLogEntry,
  TTAVoiceLogOutcome,
} from "./types";

const MAX_ENTRIES_PER_CHAT = 200;
const MAX_EARLIER_DECISIONS = 6;

/** outcomes that take the speech out of the buffer: what is said next is
 * another utterance */
const FINAL: ReadonlySet<TTAVoiceLogOutcome> = new Set([
  "dispatched",
  "replaced",
  "manual_dispatch",
  "ignored",
  "stopped",
  "undo",
  "ended",
  "expired",
  "cleared",
]);

type Generation = { chatId: string; messageId: string };

/** where an utterance is said: the chat open (null: none yet) and the
 * session */
type Context = { chatId: string | null; sessionId?: string };

/** keeps the log of each chat (development only) */
export type TTAVoiceLogStorage = {
  load(): Promise<Iterable<[chatId: string, entries: unknown]>>;
  save(chatId: string, entries: readonly TTAVoiceLogEntry[]): Promise<void>;
};

let store: ReturnType<typeof createStore> | null = null;
const getStore = () =>
  (store ??= createStore("excalidraw-tta-voice-log", "chats"));

/** one IndexedDB entry per chat, in this browser only */
export const TTAVoiceLogIndexedDBStorage: TTAVoiceLogStorage = {
  load: () => storedEntries<string, unknown>(getStore()),
  save: (chatId, entries) => set(chatId, entries, getStore()),
};

const isEntry = (value: unknown): value is TTAVoiceLogEntry =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as TTAVoiceLogEntry).slug === "string" &&
  typeof (value as TTAVoiceLogEntry).text === "string" &&
  typeof (value as TTAVoiceLogEntry).at === "number" &&
  typeof (value as TTAVoiceLogEntry).outcome === "string";

const slugNumber = (slug: string) => Number(/^v(\d+)$/.exec(slug)?.[1] ?? 0);

/** how an utterance is referred to (`<chatId>/v12`, like `<chatId>/t3` for
 * a turn); before its chat exists, by the voice session */
export const getVoiceLogReference = (entry: TTAVoiceLogEntry) => {
  const scope = entry.chatId ?? entry.sessionId;
  return scope ? `${scope}/${entry.slug}` : entry.slug;
};

/**
 * Names the utterances said in voice mode (`v1`, `v2`, …, counted in this
 * browser, so a name is one utterance within its chat) and, in development,
 * keeps what became of each for the on-screen log, per chat and across
 * reloads. The names are given in production too (the gatekeeper is sent
 * them, counted from the page load there); the entries aren't built there.
 */
export class TTAVoiceLog {
  private entries: readonly TTAVoiceLogEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private count = 0;
  /** the utterance pending in the buffer */
  private open: string | null = null;
  /** sent utterances whose turn can still get, or change, its number */
  private readonly sent = new Map<string, Generation>();
  /** utterances of this session said before their chat existed: they go to
   * the chat the session's first prompt creates */
  private unassigned = new Set<string>();
  private loading: Promise<void> | null = null;
  private saving = Promise.resolve();

  constructor(
    private readonly getContext: () => Context,
    private readonly storage: TTAVoiceLogStorage | null = isDevEnv()
      ? TTAVoiceLogIndexedDBStorage
      : null,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    void this.load();
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.entries;

  /** the utterance pending in the buffer, if it has a name yet */
  get current() {
    return this.open;
  }

  /** the logs kept from earlier pages; numbering goes on after them */
  load() {
    return (this.loading ??= this.loadStored());
  }

  private async loadStored() {
    if (!this.storage) {
      return;
    }
    let stored: TTAVoiceLogEntry[] = [];
    try {
      for (const [chatId, entries] of await this.storage.load()) {
        if (Array.isArray(entries)) {
          stored.push(
            ...entries.filter(isEntry).map((entry) => ({ ...entry, chatId })),
          );
        }
      }
    } catch (error) {
      console.warn("[TTA] failed to load the voice log", error);
      return;
    }
    // said on this page before the load finished: those stay
    const live = new Set(this.entries.map((entry) => entry.slug));
    stored = stored.filter((entry) => !live.has(entry.slug));
    this.count = Math.max(
      this.count,
      ...stored.map((entry) => slugNumber(entry.slug)),
    );
    if (stored.length) {
      this.setEntries([...stored, ...this.entries].sort((a, b) => a.at - b.at));
    }
  }

  /** a voice session starts */
  reset() {
    this.open = null;
    this.sent.clear();
    this.unassigned = new Set();
  }

  private setEntries(
    entries: readonly TTAVoiceLogEntry[],
    changedChats: Iterable<string | null> = [],
  ) {
    this.entries = entries;
    this.listeners.forEach((listener) => listener());
    for (const chatId of new Set(changedChats)) {
      if (chatId) {
        this.save(chatId);
      }
    }
  }

  private save(chatId: string) {
    const { storage } = this;
    if (!storage) {
      return;
    }
    // writes in order, each with the chat's log as it is then
    this.saving = this.saving
      .then(() =>
        storage.save(
          chatId,
          this.entries.filter((entry) => entry.chatId === chatId),
        ),
      )
      .catch((error) =>
        console.warn("[TTA] failed to save the voice log", error),
      );
  }

  private update(
    slug: string,
    change: (entry: TTAVoiceLogEntry) => TTAVoiceLogEntry,
  ) {
    const entry = this.entries.find((entry) => entry.slug === slug);
    if (entry) {
      this.setEntries(
        this.entries.map((other) => (other === entry ? change(entry) : other)),
        [entry.chatId],
      );
    }
  }

  /**
   * The speech pending in the buffer, as it is now, and what is happening to
   * it. It keeps its name from the first time it is seen here until it
   * leaves the buffer.
   */
  track(text: string, outcome: TTAVoiceLogOutcome): string {
    const slug = (this.open ??= `v${++this.count}`);
    if (FINAL.has(outcome)) {
      this.open = null;
    }
    if (this.entries.some((entry) => entry.slug === slug)) {
      this.update(slug, ({ detail: _detail, ...entry }) => ({
        ...entry,
        text,
        outcome,
      }));
    } else if (isDevEnv()) {
      const { chatId, sessionId } = this.getContext();
      if (!chatId) {
        this.unassigned.add(slug);
      }
      const entry: TTAVoiceLogEntry = {
        slug,
        at: Date.now(),
        chatId,
        ...(sessionId ? { sessionId } : {}),
        text,
        earlier: [],
        outcome,
      };
      this.setEntries(this.trim([...this.entries, entry], chatId), [chatId]);
    }
    return slug;
  }

  /** the chat's oldest entries go once it has too many */
  private trim(entries: readonly TTAVoiceLogEntry[], chatId: string | null) {
    const inChat = entries.filter((entry) => entry.chatId === chatId);
    if (inChat.length <= MAX_ENTRIES_PER_CHAT) {
      return entries;
    }
    const dropped = new Set(inChat.slice(0, -MAX_ENTRIES_PER_CHAT));
    return entries.filter((entry) => !dropped.has(entry));
  }

  decided(slug: string, decision: TTAVoiceDecision) {
    this.update(slug, (entry) => ({
      ...entry,
      decision: {
        action: decision.action,
        confidence: decision.confidence,
        readiness: decision.readiness,
        latencyMs: decision.latencyMs,
      },
      earlier: entry.decision
        ? [...entry.earlier, entry.decision].slice(-MAX_EARLIER_DECISIONS)
        : entry.earlier,
    }));
  }

  /** what the client did with an utterance */
  outcome(slug: string | null, outcome: TTAVoiceLogOutcome, detail?: string) {
    if (slug === null) {
      return;
    }
    if (FINAL.has(outcome) && this.open === slug) {
      this.open = null;
    }
    this.update(slug, ({ detail: _detail, ...entry }) => ({
      ...entry,
      outcome,
      ...(detail ? { detail } : {}),
    }));
  }

  /** an utterance that was taken out of the buffer to be sent is back in it */
  unsent(slug: string) {
    this.open ??= slug;
    this.outcome(slug, "send_failed");
  }

  /** the generation an utterance was sent as */
  sentAs(slug: string, generation: Generation) {
    if (!this.entries.some((entry) => entry.slug === slug)) {
      return;
    }
    this.sent.set(slug, {
      chatId: generation.chatId,
      messageId: generation.messageId,
    });
    this.inChat(generation.chatId);
  }

  /**
   * The chat exists now (a prompt, or something said unsent, created it):
   * what was said in this session before it belongs to it.
   */
  inChat(chatId: string) {
    if (!this.unassigned.size) {
      return;
    }
    const adopted = this.unassigned;
    this.unassigned = new Set();
    this.setEntries(
      this.entries.map((entry) =>
        adopted.has(entry.slug) && entry.chatId === null
          ? { ...entry, chatId }
          : entry,
      ),
      [chatId],
    );
  }

  /**
   * Looks up the turns of the utterances sent. A turn has a number from the
   * start, but the server's (which is the one that counts) only comes with
   * the generation's first event, so a turn is looked up until its
   * generation is over.
   */
  resolveTurns(
    getTurn: (generation: Generation) => number | null,
    isRunning: (generation: Generation) => boolean,
  ) {
    for (const [slug, generation] of this.sent) {
      const turn = getTurn(generation);
      const entry = this.entries.find((entry) => entry.slug === slug);
      if (turn !== null && entry && entry.turn !== turn) {
        this.update(slug, (entry) => ({ ...entry, turn }));
      }
      if (!entry || !isRunning(generation)) {
        this.sent.delete(slug);
      }
    }
  }
}
