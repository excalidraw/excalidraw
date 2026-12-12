import { describe, expect, it, vi } from "vitest";

import { getCanvasPaintText } from "../src/canvasEmoji";

const browser = vi.hoisted(() => ({ isSafari: true }));
vi.mock("@excalidraw/common", () => browser);

const text = "א A 👩🏽‍🚀 ב";

// Each document gets its own probe. jsdom has neither glyph pixels nor layout.
const setup = () => {
  const doc = document.implementation.createHTMLDocument();
  Object.defineProperty(doc, "defaultView", { value: document.defaultView });
  const context = doc.createElement("canvas").getContext("2d")!;
  context.direction = "rtl";
  const probe = doc.createElement("canvas");
  const read = vi.spyOn(probe.getContext("2d")!, "getImageData");
  const create = vi.spyOn(doc, "createElement").mockReturnValueOnce(probe);
  return { doc, context, read, create };
};

describe("Safari canvas emoji ordering", () => {
  it("skips the probe outside Safari", () => {
    const { context, create } = setup();
    browser.isSafari = false;
    try {
      expect(getCanvasPaintText(context, text)).toBe(text);
      expect(create).not.toHaveBeenCalled();
    } finally {
      browser.isSafari = true;
    }
  });

  it("skips LTR rows, ordinary RTL text and explicit bidi controls", () => {
    const { context, create } = setup();
    for (const row of ["שלום A", "א A ❤️ ב", "א A \u2067🚀\u2069 ב"]) {
      expect(getCanvasPaintText(context, row)).toBe(row);
    }
    context.direction = "ltr";
    expect(getCanvasPaintText(context, text)).toBe(text);
    expect(create).not.toHaveBeenCalled();
  });

  it("skips canvases without a DOM owner", () => {
    const { context, create } = setup();
    Object.defineProperty(context.canvas, "ownerDocument", {
      value: undefined,
    });
    expect(getCanvasPaintText(context, text)).toBe(text);
    expect(create).not.toHaveBeenCalled();
  });

  it.each(["matching", "blocked"])(
    "caches a %s probe and skips layout",
    (mode) => {
      const { context, read, create } = setup();
      if (mode === "blocked") {
        read.mockImplementation(() => {
          throw new Error("Readback blocked");
        });
      }
      expect(getCanvasPaintText(context, text)).toBe(text);
      expect(getCanvasPaintText(context, text)).toBe(text);
      expect(read).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledTimes(1);
    },
  );

  it("surrounds only whole RTL graphemes with marks on affected Safari", () => {
    const { context, read, doc } = setup();
    read.mockImplementation((_x, _y, width, height) => {
      const pixels = context.createImageData(width, height);
      pixels.data.fill(255, 0, pixels.data.length / 2);
      return pixels;
    });
    const range = doc.createRange();
    vi.spyOn(doc, "createRange").mockReturnValue(range);
    // The astronaut is RTL. A second emoji inside a Latin run is LTR.
    const row = `${text} A 🚀 B`;
    range.getClientRects = () => {
      const i = range.startOffset;
      const left = i < text.length ? text.length - i : i;
      const rects = [new DOMRect(), new DOMRect(left, 0, 1, 10)];
      return Object.assign(rects, { item: (i: number) => rects[i] ?? null });
    };
    const marked = "א A \u200f👩🏽‍🚀\u200f ב";
    expect(getCanvasPaintText(context, row)).toBe(`${marked} A 🚀 B`);
    expect(getCanvasPaintText(context, text)).toBe(marked);
    expect(read).toHaveBeenCalledTimes(1);
    expect(doc.body.childElementCount).toBe(0);
  });
});
