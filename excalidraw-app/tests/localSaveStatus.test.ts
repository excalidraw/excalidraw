import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appJotaiStore } from "../app-jotai";
import {
  LocalData,
  localSaveStatusAtom,
  localStorageQuotaExceededAtom,
} from "../data/LocalData";

describe("local save status", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    appJotaiStore.set(localSaveStatusAtom, { state: "idle" });
    appJotaiStore.set(localStorageQuotaExceededAtom, false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("reports saved after the debounced local write completes", async () => {
    LocalData.save([], {} as any, {}, () => {});
    expect(appJotaiStore.get(localSaveStatusAtom)).toEqual({ state: "idle" });

    await vi.advanceTimersByTimeAsync(300);
    expect(appJotaiStore.get(localSaveStatusAtom).state).toBe("saved");
  });

  it("reports an error when localStorage rejects a write with quota exceeded", async () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });

    LocalData.save([], {} as any, {}, () => {});
    await vi.advanceTimersByTimeAsync(300);

    expect(appJotaiStore.get(localSaveStatusAtom)).toEqual({
      state: "error",
      reason: "write",
    });
    expect(appJotaiStore.get(localStorageQuotaExceededAtom)).toBe(true);
  });
});
