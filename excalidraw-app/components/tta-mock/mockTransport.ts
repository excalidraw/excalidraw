// TTA dev MOCK transport — scripted keyword "model" for UI work without the
// AI server (`?tta-mock`). Not product code.

import type {
  TTAStreamEvent,
  TTATransport,
} from "@excalidraw/excalidraw/TTA/core/types";

import { applyFollowUp, createSpec, toSkeletons, varySpec } from "./model";

import type { Spec } from "./model";

export type MockFailMode = "none" | "invalid" | "connection";

type MockSettings = {
  failNext: MockFailMode;
  speed: number;
  quota: { limit: number; remaining: number; resetAt: number };
};

const listeners = new Set<() => void>();

export const mockSettings: MockSettings = {
  failNext: "none",
  speed: 1,
  quota: { limit: 20, remaining: 17, resetAt: Date.now() + 5 * 3_600_000 },
};

export const updateMockSettings = (patch: Partial<MockSettings>) => {
  Object.assign(mockSettings, patch);
  listeners.forEach((listener) => listener());
};

export const subscribeMockSettings = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms / mockSettings.speed);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/**
 * Simulates a server that keeps per-chat state: each successful generation's
 * spec is stored, follow-ups build on the chat's latest one, "undo this turn"
 * (truncate) moves the pointer back.
 */
export const createMockTTATransport = (): TTATransport => {
  const specs = new Map<string, Spec>();
  const latest = new Map<string, string | null>();

  return {
    async *generate(request, signal): AsyncGenerator<TTAStreamEvent> {
      const quota = mockSettings.quota;
      if (quota.remaining <= 0) {
        yield { type: "quota", quota };
        yield {
          type: "error",
          error: { code: "RATE_LIMITED", message: "mock", retryable: false },
        };
        return;
      }
      updateMockSettings({
        quota: { ...quota, remaining: quota.remaining - 1 },
      });
      yield { type: "quota", quota: mockSettings.quota };

      const previousId = latest.get(request.chatId);
      const previous = previousId ? specs.get(previousId) : undefined;
      const spec =
        request.retry?.reason === "user_not_happy" && previous
          ? varySpec(previous)
          : previous
          ? applyFollowUp(previous, request.prompt)
          : createSpec(request.prompt || "diagram from image");
      const skeletons = toSkeletons(spec, request.chatId.slice(0, 6));

      const failMode = mockSettings.failNext;
      const failAt =
        failMode === "none"
          ? -1
          : Math.max(1, Math.floor(skeletons.length * 0.55));

      await sleep(1300, signal);
      for (let i = 0; i < skeletons.length; i++) {
        if (signal.aborted) {
          return;
        }
        if (i === failAt) {
          updateMockSettings({ failNext: "none" });
          yield {
            type: "error",
            error:
              failMode === "connection"
                ? { code: "INTERRUPTED", message: "mock", retryable: true }
                : { code: "INVALID_OUTPUT", message: "mock", retryable: true },
          };
          return;
        }
        yield { type: "upsert", skeletons: [skeletons[i]] };
        await sleep(i === 0 ? 450 : 320, signal);
      }
      if (signal.aborted) {
        return;
      }
      specs.set(request.messageId, spec);
      latest.set(request.chatId, request.messageId);
      yield {
        type: "meta",
        chat: { mockChatId: request.chatId },
        message: { mockSpecId: request.messageId },
      };
      yield { type: "done", finishReason: "stop", model: "tta-mock" };
    },

    async truncate({ chatMeta, keepThrough }) {
      const chatId = chatMeta?.mockChatId;
      if (typeof chatId === "string") {
        const specId = keepThrough?.mockSpecId;
        latest.set(chatId, typeof specId === "string" ? specId : null);
      }
    },
  };
};
