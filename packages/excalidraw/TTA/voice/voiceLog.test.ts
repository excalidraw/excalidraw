import { getVoiceLogReference, TTAVoiceLog } from "./voiceLog";

import type { TTAVoiceLogStorage } from "./voiceLog";
import type { TTAVoiceLogEntry } from "./types";

const createMemoryStorage = () => {
  const chats = new Map<string, readonly TTAVoiceLogEntry[]>();
  const storage: TTAVoiceLogStorage = {
    load: async () => [...chats.entries()],
    save: async (chatId, entries) => {
      chats.set(chatId, entries);
    },
  };
  return { chats, storage };
};

/** a page: the log, and where the user is */
const openPage = (storage: TTAVoiceLogStorage) => {
  const context: { chatId: string | null; sessionId?: string } = {
    chatId: null,
  };
  const log = new TTAVoiceLog(() => context, storage);
  return { context, log };
};

/** lets the queued storage writes and reads finish */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("TTAVoiceLog", () => {
  beforeEach(() => {
    vi.stubEnv("MODE", "development");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps each chat's log for the next page, which goes on counting", async () => {
    const { chats, storage } = createMemoryStorage();
    const first = openPage(storage);
    first.context.chatId = "chat-a";
    first.context.sessionId = "session-1";
    await first.log.load();
    first.log.track("draw a flowchart", "ignored");
    first.context.chatId = "chat-b";
    first.log.track("make it blue", "expired");
    await settle();

    expect(
      [...chats.entries()].map(([chatId, entries]) => [
        chatId,
        entries.map((entry) => `${entry.slug} ${entry.text}`),
      ]),
    ).toEqual([
      ["chat-a", ["v1 draw a flowchart"]],
      ["chat-b", ["v2 make it blue"]],
    ]);

    const second = openPage(storage);
    second.context.chatId = "chat-a";
    second.context.sessionId = "session-2";
    await second.log.load();
    second.log.track("add a legend", "ignored");

    const entries = second.log.getSnapshot();
    expect(entries.map(getVoiceLogReference)).toEqual([
      "chat-a/v1",
      "chat-b/v2",
      "chat-a/v3",
    ]);
  });

  it("gives what was said before the chat existed to the chat the first prompt creates", async () => {
    const { chats, storage } = createMemoryStorage();
    const { context, log } = openPage(storage);
    context.sessionId = "session-1";
    await log.load();

    log.track("hmm let me think", "ignored");
    expect(log.getSnapshot().map(getVoiceLogReference)).toEqual([
      "session-1/v1",
    ]);

    const sent = log.track("draw a login flow", "dispatched");
    log.sentAs(sent, { chatId: "chat-new", messageId: "msg-1" });
    await settle();

    expect(log.getSnapshot().map(getVoiceLogReference)).toEqual([
      "chat-new/v1",
      "chat-new/v2",
    ]);
    expect(chats.get("chat-new")?.map((entry) => entry.slug)).toEqual([
      "v1",
      "v2",
    ]);
  });
});
