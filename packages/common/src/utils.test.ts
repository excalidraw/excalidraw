import { vi } from "vitest";

// Import directly to avoid the @excalidraw/common throttleRAF mock from setupTests.ts.
import { memoize, throttleRAF } from "./utils";

import {
  getNearestScrollableContainer,
  isDeepEqual,
  isInputLike,
  isInteractive,
  isToolIcon,
  isTransparent,
  isWritableElement,
  mapFind,
  reduceToCommonValue,
} from "./index";

type RafCallback = FrameRequestCallback;

describe("@excalidraw/common/utils", () => {
  describe("isDeepEqual", () => {
    it("compares arrays and plain objects by content, at any depth", () => {
      expect(
        isDeepEqual(
          {
            points: [
              [0, 0],
              [10, 5],
            ],
            binding: { id: "a", at: [0.5, 1] },
          },
          {
            binding: { at: [0.5, 1], id: "a" },
            points: [
              [0, 0],
              [10, 5],
            ],
          },
        ),
      ).toBe(true);
      expect(
        isDeepEqual(
          {
            points: [
              [0, 0],
              [10, 5],
            ],
          },
          {
            points: [
              [0, 0],
              [10, 6],
            ],
          },
        ),
      ).toBe(false);
      expect(isDeepEqual([1, 2], [1, 2, 3])).toBe(false);
      expect(isDeepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
      expect(isDeepEqual({ a: 1, b: 2 }, { a: 1 })).toBe(false);
      expect(isDeepEqual([], {})).toBe(false);
      expect(isDeepEqual(null, {})).toBe(false);
    });

    it("compares maps by content, their keys by identity", () => {
      const key = { id: "a" };
      expect(
        isDeepEqual(
          new Map<unknown, unknown>([
            ["x", [1, 2]],
            [key, { y: 1 }],
          ]),
          new Map<unknown, unknown>([
            [key, { y: 1 }],
            ["x", [1, 2]],
          ]),
        ),
      ).toBe(true);
      expect(
        isDeepEqual(new Map([["x", [1, 2]]]), new Map([["x", [1, 3]]])),
      ).toBe(false);
      expect(
        isDeepEqual(new Map([[{ id: "a" }, 1]]), new Map([[{ id: "a" }, 1]])),
      ).toBe(false);
      expect(isDeepEqual(new Map([["x", 1]]), new Map())).toBe(false);
      expect(isDeepEqual(new Map([["x", 1]]), {})).toBe(false);
      expect(isDeepEqual({}, new Map([["x", 1]]))).toBe(false);
    });

    it("compares sets by their members, by identity", () => {
      expect(isDeepEqual(new Set([1, 2]), new Set([2, 1]))).toBe(true);
      expect(isDeepEqual(new Set([1, 2]), new Set([1, 3]))).toBe(false);
      expect(isDeepEqual(new Set([{ id: "a" }]), new Set([{ id: "a" }]))).toBe(
        false,
      );
      expect(isDeepEqual(new Set([1]), [1])).toBe(false);
    });

    it("compares dates by the time they hold", () => {
      expect(isDeepEqual(new Date(1000), new Date(1000))).toBe(true);
      expect(isDeepEqual(new Date(1000), new Date(2000))).toBe(false);
      expect(isDeepEqual(new Date(1000), {})).toBe(false);
    });

    it("compares everything else by identity", () => {
      expect(isDeepEqual({ n: BigInt(1) }, { n: BigInt(1) })).toBe(true);
      expect(isDeepEqual({ n: BigInt(1) }, { n: BigInt(2) })).toBe(false);
      expect(isDeepEqual(1, "1")).toBe(false);
      const fn = () => {};
      expect(isDeepEqual({ fn }, { fn })).toBe(true);
      expect(isDeepEqual({ fn }, { fn: () => {} })).toBe(false);
      class Point {
        constructor(public x: number) {}
      }
      const point = new Point(1);
      expect(isDeepEqual(point, point)).toBe(true);
      expect(isDeepEqual(new Point(1), new Point(1))).toBe(false);
      expect(isDeepEqual(new Point(1), { x: 1 })).toBe(false);
      expect(isDeepEqual(new Uint8Array([1]), new Uint8Array([1]))).toBe(false);
      expect(isDeepEqual(Object.create(null), {})).toBe(true);
    });

    it("tells a key set to undefined from a missing one, unless told not to", () => {
      expect(isDeepEqual({ a: 1, b: undefined }, { a: 1 })).toBe(false);
      expect(isDeepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
      const ignoreUndefined = { ignoreUndefined: true };
      expect(
        isDeepEqual({ a: 1, b: undefined }, { a: 1 }, ignoreUndefined),
      ).toBe(true);
      expect(
        isDeepEqual({ a: 1 }, { a: 1, b: undefined }, ignoreUndefined),
      ).toBe(true);
      expect(
        isDeepEqual({ x: [{ b: undefined }] }, { x: [{}] }, ignoreUndefined),
      ).toBe(true);
      expect(isDeepEqual({ a: undefined }, { b: 1 }, ignoreUndefined)).toBe(
        false,
      );
    });
  });

  describe("cross-document element guards", () => {
    it("uses constructors from the target element's window", () => {
      const iframe = document.createElement("iframe");
      document.body.append(iframe);

      const iframeDocument = iframe.contentDocument!;
      const iframeWindow = iframe.contentWindow!;
      const textarea = iframeDocument.createElement("textarea");
      const button = iframeDocument.createElement("button");
      const toolIcon = iframeDocument.createElement("div");
      toolIcon.className = "ToolIcon__icon";

      expect(textarea).not.toBeInstanceOf(HTMLTextAreaElement);
      expect(textarea).toBeInstanceOf(
        (iframeWindow as Window & typeof globalThis).HTMLTextAreaElement,
      );
      expect(isInputLike(textarea)).toBe(true);
      expect(isWritableElement(textarea)).toBe(true);
      expect(isInteractive(button)).toBe(true);
      expect(isToolIcon(toolIcon)).toBe(true);

      iframeDocument.body.append(textarea);
      expect(getNearestScrollableContainer(textarea)).toBe(iframeDocument);

      iframe.remove();
    });
  });

  describe("isTransparent()", () => {
    it("should return true when color is rgb transparent", () => {
      expect(isTransparent("#ff00")).toEqual(true);
      expect(isTransparent("#fff00000")).toEqual(true);
      expect(isTransparent("transparent")).toEqual(true);
    });

    it("should return false when color is not transparent", () => {
      expect(isTransparent("#ced4da")).toEqual(false);
    });
  });

  describe("reduceToCommonValue()", () => {
    it("should return the common value when all values are the same", () => {
      expect(reduceToCommonValue([1, 1])).toEqual(1);
      expect(reduceToCommonValue([0, 0])).toEqual(0);
      expect(reduceToCommonValue(["a", "a"])).toEqual("a");
      expect(reduceToCommonValue(new Set([1]))).toEqual(1);
      expect(reduceToCommonValue([""])).toEqual("");
      expect(reduceToCommonValue([0])).toEqual(0);

      const o = {};
      expect(reduceToCommonValue([o, o])).toEqual(o);

      expect(
        reduceToCommonValue([{ a: 1 }, { a: 1, b: 2 }], (o) => o.a),
      ).toEqual(1);
      expect(
        reduceToCommonValue(new Set([{ a: 1 }, { a: 1, b: 2 }]), (o) => o.a),
      ).toEqual(1);
    });

    it("should return `null` when values are different", () => {
      expect(reduceToCommonValue([1, 2, 3])).toEqual(null);
      expect(reduceToCommonValue(new Set([1, 2]))).toEqual(null);
      expect(reduceToCommonValue([{ a: 1 }, { a: 2 }], (o) => o.a)).toEqual(
        null,
      );
    });

    it("should return `null` when some values are nullable", () => {
      expect(reduceToCommonValue([1, null, 1])).toEqual(null);
      expect(reduceToCommonValue([null, 1])).toEqual(null);
      expect(reduceToCommonValue([1, undefined])).toEqual(null);
      expect(reduceToCommonValue([undefined, 1])).toEqual(null);
      expect(reduceToCommonValue([null])).toEqual(null);
      expect(reduceToCommonValue([undefined])).toEqual(null);
      expect(reduceToCommonValue([])).toEqual(null);
    });
  });

  describe("mapFind()", () => {
    it("should return the first mapped non-null element", () => {
      {
        let counter = 0;

        const result = mapFind(["a", "b", "c"], (value) => {
          counter++;
          return value === "b" ? 42 : null;
        });
        expect(result).toEqual(42);
        expect(counter).toBe(2);
      }

      expect(mapFind([1, 2], (value) => value * 0)).toBe(0);
      expect(mapFind([1, 2], () => false)).toBe(false);
      expect(mapFind([1, 2], () => "")).toBe("");
    });

    it("should return undefined if no mapped element is found", () => {
      expect(mapFind([1, 2], () => undefined)).toBe(undefined);
      expect(mapFind([1, 2], () => null)).toBe(undefined);
    });
  });

  describe("memoize()", () => {
    it("recomputes when an optional argument is removed", () => {
      const fn = vi.fn(
        ({ prefix, suffix }: { prefix: string; suffix?: string }) =>
          prefix + (suffix ?? ""),
      );
      const memoized = memoize(fn);

      expect(memoized({ prefix: "text", suffix: "!" })).toBe("text!");
      expect(memoized({ prefix: "text" })).toBe("text");
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("recomputes when all optional arguments are removed", () => {
      const fn = vi.fn(({ value }: { value?: string }) => value ?? "default");
      const memoized = memoize(fn);

      expect(memoized({ value: "custom" })).toBe("custom");
      expect(memoized({})).toBe("default");
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("distinguishes an absent argument from an explicitly undefined one", () => {
      const fn = vi.fn((opts: { value?: string }) =>
        Object.hasOwn(opts, "value"),
      );
      const memoized = memoize(fn);

      expect(memoized({})).toBe(false);
      expect(memoized({ value: undefined })).toBe(true);
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("distinguishes different keys with undefined values", () => {
      const fn = vi.fn((opts: { first?: string; second?: string }) =>
        Object.keys(opts),
      );
      const memoized = memoize(fn);

      expect(memoized({ first: undefined })).toEqual(["first"]);
      expect(memoized({ second: undefined })).toEqual(["second"]);
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("reuses results for equal arguments in a different key order", () => {
      const fn = vi.fn((opts: { first: string; second: string }) => ({
        ...opts,
      }));
      const memoized = memoize(fn);

      const first = memoized({ first: "a", second: "b" });
      expect(memoized({ second: "b", first: "a" })).toBe(first);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("recomputes after clearing the cache", () => {
      const fn = vi.fn((opts: { value: string }) => ({ ...opts }));
      const memoized = memoize(fn);
      const first = memoized({ value: "a" });

      memoized.clear();
      expect(memoized({ value: "a" })).not.toBe(first);
      expect(fn).toHaveBeenCalledTimes(2);
    });
  });

  describe("throttleRAF()", () => {
    let frameCallbacks: Map<number, RafCallback>;
    let nextFrameId: number;

    const runScheduledFrame = (timestamp = 16) => {
      const callbacks = [...frameCallbacks.values()];
      frameCallbacks.clear();
      callbacks.forEach((callback) => callback(timestamp));
    };

    beforeEach(() => {
      frameCallbacks = new Map();
      nextFrameId = 0;

      vi.spyOn(window, "requestAnimationFrame").mockImplementation(
        (callback) => {
          const frameId = ++nextFrameId;
          frameCallbacks.set(frameId, callback);
          return frameId;
        },
      );

      vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frameId) => {
        frameCallbacks.delete(frameId);
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("should invoke the callback with the last args from the same frame", () => {
      const fn = vi.fn();
      const throttled = throttleRAF(fn);

      throttled("first", 1);
      throttled("second", 2);
      throttled("last", 3);

      expect(fn).not.toHaveBeenCalled();
      expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

      runScheduledFrame();

      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledWith("last", 3);
    });

    it("should flush the pending callback immediately", () => {
      const fn = vi.fn();
      const throttled = throttleRAF(fn);

      throttled("first");
      throttled("last");

      throttled.flush();

      expect(window.cancelAnimationFrame).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledWith("last");

      runScheduledFrame();

      expect(fn).toHaveBeenCalledTimes(1);
    });

    it("should cancel the pending callback", () => {
      const fn = vi.fn();
      const throttled = throttleRAF(fn);

      throttled("first");
      throttled("last");

      throttled.cancel();

      expect(window.cancelAnimationFrame).toHaveBeenCalledTimes(1);

      runScheduledFrame();

      expect(fn).not.toHaveBeenCalled();
    });
  });
});
