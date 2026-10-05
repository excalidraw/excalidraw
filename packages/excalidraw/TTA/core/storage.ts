import { createStore, del, entries, set } from "idb-keyval";

import type { TTAChat, TTAStorage } from "./types";

const isChat = (value: unknown): value is TTAChat =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as TTAChat).id === "string" &&
  typeof (value as TTAChat).updatedAt === "number" &&
  Array.isArray((value as TTAChat).messages);

let store: ReturnType<typeof createStore> | null = null;
// lazily, so importing the package never touches IndexedDB
const getStore = () => (store ??= createStore("excalidraw-tta", "chats"));

/** default storage: one IndexedDB entry per chat, in this browser only */
export const TTAIndexedDBStorage: TTAStorage = {
  async loadChats() {
    const stored = await entries<string, unknown>(getStore());
    return stored.map(([, chat]) => chat).filter(isChat);
  },
  async saveChat(chat) {
    await set(chat.id, chat, getStore());
  },
  async deleteChat(id) {
    await del(id, getStore());
  },
};
