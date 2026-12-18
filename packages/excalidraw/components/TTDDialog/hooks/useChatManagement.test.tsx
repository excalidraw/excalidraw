import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";

import {
  EditorJotaiProvider,
  editorJotaiStore,
  useAtomValue,
} from "../../../editor-jotai";
import { chatHistoryAtom } from "../TTDContext";
import { chatsLoadedAtom, savedChatsAtom } from "../useTTDChatStorage";

import { useChatManagement } from "./useChatManagement";

import type { SavedChat, TChat, TTDPersistenceAdapter } from "../types";

const messages: TChat.ChatMessage[] = [
  {
    id: "user-1",
    type: "user",
    content: "Draw a flowchart",
    timestamp: new Date("2024-01-01"),
  },
  {
    id: "assistant-1",
    type: "assistant",
    content: "flowchart TD\n  A --> B",
    timestamp: new Date("2024-01-01"),
  },
];

const savedChat: SavedChat = {
  id: "chat-1",
  title: "Draw a flowchart",
  messages,
  currentPrompt: "",
  timestamp: Date.now(),
};

const setup = (initialMessages: TChat.ChatMessage[]) => {
  const store = editorJotaiStore;
  store.set(chatHistoryAtom, {
    id: "chat-1",
    messages: initialMessages,
    currentPrompt: "",
  });
  store.set(savedChatsAtom, [savedChat]);
  store.set(chatsLoadedAtom, true);

  const persistenceAdapter: TTDPersistenceAdapter = {
    loadChats: vi.fn(async () => [savedChat]),
    saveChats: vi.fn(async () => {}),
  };

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <EditorJotaiProvider store={store}>{children}</EditorJotaiProvider>
  );

  const { result } = renderHook(
    () => ({
      ...useChatManagement({ persistenceAdapter }),
      chatHistory: useAtomValue(chatHistoryAtom),
      savedChats: useAtomValue(savedChatsAtom),
    }),
    { wrapper },
  );

  return { result, persistenceAdapter };
};

describe("useChatManagement", () => {
  describe("handleDeleteMessage", () => {
    it("removes the chat from history when its only diagram is deleted", async () => {
      const { result, persistenceAdapter } = setup(messages);

      await act(async () => {
        await result.current.handleDeleteMessage("assistant-1");
      });

      await waitFor(() => {
        expect(result.current.savedChats).toEqual([]);
      });
      expect(result.current.chatHistory.messages).toEqual([]);
      expect(result.current.chatHistory.id).not.toBe("chat-1");
      expect(persistenceAdapter.saveChats).toHaveBeenLastCalledWith([]);
    });

    it("keeps the chat when earlier messages remain", async () => {
      const longerChat: TChat.ChatMessage[] = [
        ...messages,
        {
          id: "user-2",
          type: "user",
          content: "Add a node C",
          timestamp: new Date("2024-01-01"),
        },
        {
          id: "assistant-2",
          type: "assistant",
          content: "flowchart TD\n  A --> B --> C",
          timestamp: new Date("2024-01-01"),
        },
      ];
      const { result } = setup(longerChat);

      await act(async () => {
        await result.current.handleDeleteMessage("assistant-2");
      });

      expect(result.current.chatHistory.id).toBe("chat-1");
      expect(result.current.chatHistory.messages).toEqual(messages);
      expect(result.current.savedChats.map((chat) => chat.id)).toEqual([
        "chat-1",
      ]);
    });
  });
});
