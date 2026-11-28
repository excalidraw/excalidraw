import type { TTAChatEntry } from "./controller";
import type { TTAChat, TTAChatSummary, TTAMessage, TTAStorage } from "./types";

/** after a failed save: a few spaced attempts, then the chat's next change */
export const SAVE_RETRY_MS = 5_000;
const SAVE_MAX_RETRIES = 2;

/** the chat-level fields storage persists (no messages, no summary extras) */
export const chatFields = ({
  messages: _messages,
  latest: _latest,
  prompts: _prompts,
  ...fields
}: TTAChatEntry): Omit<TTAChat, "messages"> => fields;

/** what a storage is known to have of one chat */
type Saved = {
  fields: string;
  /** by id; `null` until the chat's messages were loaded or saved */
  messages: Map<string, TTAMessage> | null;
};

/**
 * Saves chats to one storage, only what changed: chat fields, then changed
 * messages in order (told apart by identity, messages are immutable), then
 * removed ones.
 *
 * Writes of a chat run one after another, and each save works out what to
 * write when its turn comes, from what the storage has acknowledged so far.
 * A write that fails therefore stays due, in its place: nothing after it is
 * written before it, and a message that was never saved in its new state is
 * still known in the old one (so removing it removes it from the storage).
 */
export class TTAChatWriter {
  private readonly saved = new Map<string, Saved>();
  private readonly chains = new Map<string, Promise<void>>();
  private readonly retries = new Map<
    string,
    { attempts: number; timer?: number }
  >();
  /** once retired: the chats as they were then, the last thing to save */
  private final: Map<string, TTAChatEntry> | null = null;

  constructor(
    readonly storage: TTAStorage,
    /** the chat as it is now */
    private readonly getChat: (chatId: string) => TTAChatEntry | null,
    private readonly timers: Pick<Window, "setTimeout" | "clearTimeout">,
  ) {}

  /** a chat as the storage listed it: its messages aren't known (yet) */
  listed(chat: TTAChatSummary) {
    this.saved.set(chat.id, {
      fields: JSON.stringify(chatFields(chat)),
      messages: null,
    });
  }

  /** a chat's messages as the storage returned them */
  loaded(chatId: string, messages: readonly TTAMessage[]) {
    this.record(chatId).messages = new Map(
      messages.map((message) => [message.id, message]),
    );
  }

  /** saves what the storage doesn't have of the chat */
  save(chatId: string) {
    this.enqueue(chatId, async () => {
      try {
        await this.write(chatId);
        this.clearRetry(chatId);
      } catch (error) {
        this.retryLater(chatId);
        throw error;
      }
    });
  }

  delete(chatId: string) {
    this.clearRetry(chatId);
    this.enqueue(chatId, async () => {
      this.saved.delete(chatId);
      await this.storage.deleteChat(chatId);
    });
  }

  /**
   * The storage was swapped out. What isn't saved yet still goes to this one,
   * from the chats as they are now (the controller starts over after this).
   */
  retire(chats: readonly TTAChatEntry[]) {
    this.final = new Map(chats.map((chat) => [chat.id, chat]));
    for (const chat of chats) {
      this.save(chat.id);
    }
  }

  private record(chatId: string) {
    let record = this.saved.get(chatId);
    if (!record) {
      record = { fields: "", messages: null };
      this.saved.set(chatId, record);
    }
    return record;
  }

  private async write(chatId: string) {
    const chat = this.final ? this.final.get(chatId) : this.getChat(chatId);
    if (!chat) {
      return;
    }
    const record = this.record(chatId);
    const fields = chatFields(chat);
    const fieldsKey = JSON.stringify(fields);
    if (record.fields !== fieldsKey) {
      await this.storage.saveChat(fields);
      record.fields = fieldsKey;
    }
    if (!chat.messages) {
      return;
    }
    const known = (record.messages ??= new Map());
    for (const message of chat.messages) {
      if (known.get(message.id) !== message) {
        await this.storage.saveMessage(chatId, message);
        known.set(message.id, message);
      }
    }
    const ids = new Set(chat.messages.map((message) => message.id));
    for (const id of [...known.keys()]) {
      if (!ids.has(id)) {
        await this.storage.deleteMessage(chatId, id);
        known.delete(id);
      }
    }
  }

  private enqueue(chatId: string, task: () => Promise<void>) {
    const chain = (this.chains.get(chatId) ?? Promise.resolve())
      .then(task)
      .catch((error) => console.warn("[TTA] failed to save chat", error));
    this.chains.set(chatId, chain);
  }

  private retryLater(chatId: string) {
    const retry = this.retries.get(chatId) ?? { attempts: 0 };
    this.retries.set(chatId, retry);
    if (retry.timer !== undefined || retry.attempts >= SAVE_MAX_RETRIES) {
      return;
    }
    retry.attempts += 1;
    retry.timer = this.timers.setTimeout(() => {
      retry.timer = undefined;
      this.save(chatId);
    }, SAVE_RETRY_MS * retry.attempts);
  }

  private clearRetry(chatId: string) {
    this.timers.clearTimeout(this.retries.get(chatId)?.timer);
    this.retries.delete(chatId);
  }
}
