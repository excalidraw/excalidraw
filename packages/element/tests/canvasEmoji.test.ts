import { describe, expect, it, vi } from "vitest";

import { getCanvasPaintText } from "../src/canvasEmoji";

const browser = vi.hoisted(() => ({ isSafari: true }));
vi.mock("@excalidraw/common", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@excalidraw/common")>()),
  get isSafari() {
    return browser.isSafari;
  },
}));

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

const setupAffectedSafari = (left: (range: Range) => number | undefined) => {
  const { context, read, doc } = setup();
  read.mockImplementation((_x, _y, width, height) => {
    const pixels = context.createImageData(width, height);
    pixels.data.fill(255, 0, pixels.data.length / 2);
    return pixels;
  });
  const range = doc.createRange();
  vi.spyOn(doc, "createRange").mockReturnValue(range);
  const { DOMRect } = doc.defaultView!;
  range.getClientRects = () => {
    const x = left(range);
    const rects = [new DOMRect()];
    if (x !== undefined) {
      rects.push(new DOMRect(x, 0, 1, 10));
    }
    return Object.assign(rects, { item: (i: number) => rects[i] ?? null });
  };
  return { context, read, doc };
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

  it("skips plain LTR rows, ordinary RTL text and explicit bidi controls", () => {
    const { context, create } = setup();
    for (const row of ["שלום A", "א A ❤️ ב", "א A \u2067🚀\u2069 ב"]) {
      expect(getCanvasPaintText(context, row)).toBe(row);
    }
    context.direction = "ltr";
    expect(getCanvasPaintText(context, "A 🚀 B")).toBe("A 🚀 B");
    context.direction = "inherit";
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

  it.each([
    ["rtl", "א A 🚀 ב", "א A •• ב", "א A \u200f\u202e🚀\u202c\u200f ב"],
    [
      "ltr",
      "A א 🚀 - שלום",
      "A א •• - שלום",
      "A א \u200f\u202e🚀\u202c\u200f - שלום",
    ],
    // A skin tone on a BMP hand is the only surrogate pair.
    ["rtl", "א A ☝🏽 ב", "א A ☝•• ב", "א A \u200f\u202e☝🏽\u202c\u200f ב"],
    // After an Arabic letter the closing mark is an Arabic letter mark.
    ["rtl", "خصم 🔥 50%", "خصم •• 50%", "خصم \u200f\u202e🔥\u202c\u061c 50%"],
    // The nearest letter decides, not any Arabic letter in the row.
    ["rtl", "أ A 🔥 ב", "أ A •• ב", "أ A \u200f\u202e🔥\u202c\u200f ב"],
    // The grapheme ends in a variation selector.
    [
      "rtl",
      "שלום 🤷‍♂️ עולם",
      "שלום ••\u200d♂\ufe0f עולם",
      "שלום \u200f\u202e🤷‍♂️\u202c\u200f עולם",
    ],
  ] as const)(
    "locates an RTL emoji with paragraph direction %s in %s",
    (direction, row, mirror, expected) => {
      const { context } = setupAffectedSafari((range) => {
        const node = range.startContainer;
        expect(node.parentElement?.style.direction).toBe(direction);
        // WebKit can give both halves of the rocket the same rectangle.
        expect(node.textContent).toBe(mirror);
        // Only the bullets are sure to have a box.
        return mirror[range.startOffset] === "•"
          ? row.length - range.startOffset
          : undefined;
      });
      context.direction = direction;
      expect(getCanvasPaintText(context, row)).toBe(expected);
    },
  );

  it("preserves strong LTR symbols alongside neutral emoji", () => {
    const row = "א 🅰️ 🆗 🈹 🚀 ב";
    const { context } = setupAffectedSafari((range) => {
      expect(range.startContainer.textContent).toBe("א 🅰️ 🆗 🈹 •• ב");
      return row.length - range.startOffset;
    });
    expect(getCanvasPaintText(context, row)).toBe(
      "א 🅰️ 🆗 🈹 \u200f\u202e🚀\u202c\u200f ב",
    );
  });

  it("leaves ambiguous positions alone", () => {
    const { context } = setupAffectedSafari(() => 10);
    expect(getCanvasPaintText(context, text)).toBe(text);
  });

  it("marks only whole RTL graphemes and measures each row once", () => {
    // The astronaut is RTL. A second emoji inside a Latin run is LTR.
    const row = `${text} A 🚀 B`;
    const { context, read, doc } = setupAffectedSafari((range) => {
      const i = range.startOffset;
      return i < text.length ? text.length - i : i;
    });
    const measure = vi.spyOn(doc.body, "appendChild");
    const marked = "א A \u200f\u202e👩🏽‍🚀\u202c\u200f ב";
    expect(getCanvasPaintText(context, row)).toBe(`${marked} A 🚀 B`);
    expect(getCanvasPaintText(context, text)).toBe(marked);
    expect(getCanvasPaintText(context, text)).toBe(marked);
    expect(measure).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(1);
    expect(doc.body.childElementCount).toBe(0);
  });
});
