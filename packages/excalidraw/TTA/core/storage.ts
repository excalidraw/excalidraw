import { createStore, del, entries, get, set } from "idb-keyval";

import { getResultSkeletons } from "./types";

import type { TTAChat, TTAChatSummary, TTAMessage, TTAStorage } from "./types";

const isChat = (value: unknown): value is TTAChat =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as TTAChat).id === "string" &&
  typeof (value as TTAChat).updatedAt === "number" &&
  Array.isArray((value as TTAChat).messages);

/** the summary a chat list needs (also used by in-memory hosts) */
export const summarizeChat = ({
  messages,
  ...chat
}: TTAChat): TTAChatSummary => {
  let latest: TTAChatSummary["latest"];
  for (let i = messages.length - 1; i >= 0 && !latest; i--) {
    const message = messages[i];
    if (
      message.role === "assistant" &&
      !message.superseded &&
      message.status.kind === "done" &&
      getResultSkeletons(message.result).length
    ) {
      const skeletons = getResultSkeletons(message.result);
      latest = {
        messageId: message.id,
        elementCount: skeletons.length,
        skeletons,
      };
    }
  }
  return {
    ...chat,
    ...(latest ? { latest } : {}),
    prompts: messages.flatMap((message) =>
      message.role === "user" && message.text ? [message.text] : [],
    ),
  };
};

let store: ReturnType<typeof createStore> | null = null;
// lazily, so importing the package never touches IndexedDB
const getStore = () => (store ??= createStore("excalidraw-tta", "chats"));

// one entry per chat, so writes to the same chat are serialized
// (read-modify-write)
const queues = new Map<string, Promise<unknown>>();
const updateChat = (id: string, update: (chat: TTAChat | null) => TTAChat) => {
  const run = (queues.get(id) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const stored = await get<unknown>(id, getStore());
      await set(id, update(isChat(stored) ? stored : null), getStore());
    });
  queues.set(id, run);
  return run;
};

/** default storage: one IndexedDB entry per chat, in this browser only */
export const TTAIndexedDBStorage: TTAStorage = {
  async listChats() {
    const stored = await entries<string, unknown>(getStore());
    return stored
      .map(([, chat]) => chat)
      .filter(isChat)
      .map(summarizeChat);
  },
  async loadChat(id) {
    const stored = await get<unknown>(id, getStore());
    return isChat(stored) ? stored : null;
  },
  saveChat(chat) {
    return updateChat(chat.id, (stored) => ({
      ...chat,
      messages: stored?.messages ?? [],
    }));
  },
  saveMessage(chatId, message: TTAMessage) {
    return updateChat(chatId, (stored) => {
      if (!stored) {
        throw new Error(`[TTA] saving a message of unknown chat ${chatId}`);
      }
      const index = stored.messages.findIndex((m) => m.id === message.id);
      return {
        ...stored,
        messages:
          index === -1
            ? [...stored.messages, message]
            : stored.messages.map((m, i) => (i === index ? message : m)),
      };
    });
  },
  deleteMessage(chatId, messageId) {
    return updateChat(chatId, (stored) => {
      if (!stored) {
        throw new Error(`[TTA] deleting a message of unknown chat ${chatId}`);
      }
      return {
        ...stored,
        messages: stored.messages.filter((m) => m.id !== messageId),
      };
    });
  },
  async deleteChat(id) {
    await (queues.get(id) ?? Promise.resolve()).catch(() => {});
    queues.delete(id);
    await del(id, getStore());
  },
};
