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
 * Simulates the server's per-message context: each successful generation's
 * spec is stored, a follow-up builds on its `base`, a retry on what the
 * replaced attempt built on. An unknown `base` (e.g. after a reload) starts a
 * new drawing that replaces the shown one, like the server's fallback.
 */
export const createMockTTATransport = (): TTATransport => {
  const specs = new Map<string, Spec>();
  /** message id → the base it built on */
  const parents = new Map<string, string | undefined>();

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

      const replaced = request.retry && specs.get(request.retry.replaces);
      const baseId = request.retry
        ? parents.get(request.retry.replaces)
        : request.base;
      parents.set(request.messageId, baseId);
      const previous = baseId ? specs.get(baseId) : undefined;
      if (baseId && !previous && !replaced) {
        yield { type: "start", placement: "replace" };
      }
      const spec =
        request.retry?.reason === "user_not_happy" && replaced
          ? varySpec(replaced)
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
      yield { type: "done", finishReason: "stop", model: "tta-mock" };
    },
  };
};
