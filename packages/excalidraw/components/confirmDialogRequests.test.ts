import { editorJotaiStore } from "../editor-jotai";

import {
  confirmDialogRequestsAtom,
  createConfirmDialogRequestAtoms,
  releaseConfirmDialogRequest,
  requestConfirmDialog,
  resolveConfirmDialogRequest,
} from "./confirmDialogRequests";

describe("confirm dialog requests (R5)", () => {
  beforeEach(() => {
    editorJotaiStore.set(confirmDialogRequestsAtom, {});
  });

  it("keeps one slot per editor", () => {
    const store = editorJotaiStore;
    const a = requestConfirmDialog(store, "A", "clearCanvas");
    const b = requestConfirmDialog(store, "B", "clearCanvas");

    expect(a).not.toBe(b);
    expect(store.get(confirmDialogRequestsAtom)).toEqual({
      A: { name: "clearCanvas", requestId: a },
      B: { name: "clearCanvas", requestId: b },
    });
  });

  it("a repeated request replaces the editor's own slot", () => {
    const store = editorJotaiStore;
    const first = requestConfirmDialog(store, "A", "clearCanvas");
    const second = requestConfirmDialog(store, "A", "clearCanvas");

    expect(second).toBeGreaterThan(first);
    expect(store.get(confirmDialogRequestsAtom)).toEqual({
      A: { name: "clearCanvas", requestId: second },
    });
    expect(resolveConfirmDialogRequest(store, "A", first)).toBe(false);
    expect(resolveConfirmDialogRequest(store, "A", second)).toBe(true);
    expect(store.get(confirmDialogRequestsAtom)).toEqual({});
  });

  it("a stale requestId does not resolve a newer request", () => {
    const store = editorJotaiStore;
    const first = requestConfirmDialog(store, "A", "clearCanvas");
    expect(resolveConfirmDialogRequest(store, "A", first)).toBe(true);
    const second = requestConfirmDialog(store, "A", "clearCanvas");

    expect(resolveConfirmDialogRequest(store, "A", first)).toBe(false);
    expect(store.get(confirmDialogRequestsAtom)).toEqual({
      A: { name: "clearCanvas", requestId: second },
    });
  });

  it("resolving against another editor is a no-op", () => {
    const store = editorJotaiStore;
    const a = requestConfirmDialog(store, "A", "clearCanvas");
    const b = requestConfirmDialog(store, "B", "clearCanvas");
    const before = store.get(confirmDialogRequestsAtom);

    expect(resolveConfirmDialogRequest(store, "B", a)).toBe(false);
    expect(resolveConfirmDialogRequest(store, "C", a)).toBe(false);
    expect(store.get(confirmDialogRequestsAtom)).toBe(before);

    expect(resolveConfirmDialogRequest(store, "A", a)).toBe(true);
    expect(store.get(confirmDialogRequestsAtom)).toEqual({
      B: { name: "clearCanvas", requestId: b },
    });
  });

  it("resolves only once", () => {
    const store = editorJotaiStore;
    const a = requestConfirmDialog(store, "A", "clearCanvas");
    expect(resolveConfirmDialogRequest(store, "A", a)).toBe(true);
    expect(resolveConfirmDialogRequest(store, "A", a)).toBe(false);
  });

  it("release removes only that editor's slot and is idempotent", () => {
    const store = editorJotaiStore;
    requestConfirmDialog(store, "A", "clearCanvas");
    const b = requestConfirmDialog(store, "B", "clearCanvas");

    releaseConfirmDialogRequest(store, "A");
    releaseConfirmDialogRequest(store, "A");
    expect(store.get(confirmDialogRequestsAtom)).toEqual({
      B: { name: "clearCanvas", requestId: b },
    });

    // releasing an editor without a slot doesn't produce a new value
    const before = store.get(confirmDialogRequestsAtom);
    releaseConfirmDialogRequest(store, "nobody");
    expect(store.get(confirmDialogRequestsAtom)).toBe(before);
  });

  it("is not fooled by Object.prototype keys", () => {
    const store = editorJotaiStore;
    expect(resolveConfirmDialogRequest(store, "constructor", 0)).toBe(false);
    expect(
      resolveConfirmDialogRequest(store, "toString", undefined as any),
    ).toBe(false);
    releaseConfirmDialogRequest(store, "constructor");
    expect(store.get(confirmDialogRequestsAtom)).toEqual({});
  });
});

describe("confirm dialog requests are name-agnostic (T6b)", () => {
  it("works the same for another dialog name union", () => {
    type TestName = "clearCanvas" | "purgeDeletedElements";
    const { requestsAtom, requestAtom, resolveAtom, releaseAtom } =
      createConfirmDialogRequestAtoms<TestName>();
    const store = editorJotaiStore;

    const a = store.set(requestAtom, "A", "purgeDeletedElements");
    const b = store.set(requestAtom, "B", "clearCanvas");
    expect(store.get(requestsAtom)).toEqual({
      A: { name: "purgeDeletedElements", requestId: a },
      B: { name: "clearCanvas", requestId: b },
    });
    expect(store.set(resolveAtom, "A", b)).toBe(false);
    expect(store.set(resolveAtom, "A", a)).toBe(true);
    store.set(releaseAtom, "B");
    expect(store.get(requestsAtom)).toEqual({});
  });
});
