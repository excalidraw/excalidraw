import { describe, expect, it } from "vitest";

import {
  getBoundTextMaxWidth,
  isTextElement,
  measureText,
} from "@excalidraw/element";
import { FONT_FAMILY, getFontString } from "@excalidraw/common";

import type {
  ExcalidrawTextElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import {
  TTA_DRAFT_TTL_MS,
  isTTADraftElement,
  skeletonsToElements,
  withModelLabel,
} from "./convert";

import type { TTASkeleton } from "./types";

const getById = <T extends { id: string }>(
  elements: readonly T[],
  id: string,
) => elements.find((element) => element.id === id);

describe("skeletonsToElements", () => {
  it("repairs bound text elements on insert", () => {
    const skeletons: TTASkeleton[] = [
      {
        type: "rectangle",
        id: "rect-1",
        x: 100,
        y: 100,
        width: 200,
        height: 80,
        boundElements: [{ type: "text", id: "text-1" }],
      },
      {
        type: "text",
        id: "text-1",
        x: 120,
        y: 120,
        text: "Bound label",
        fontSize: 18,
        fontFamily: 1,
        containerId: "missing-container",
      },
    ];

    const elements = skeletonsToElements(skeletons);

    const rect = getById(elements, "rect-1")!;
    const text = getById(elements, "text-1")!;

    if (!isTextElement(text)) {
      throw new Error("Expected text element");
    }
    expect(text.containerId).toBe(rect.id);
    expect(rect.boundElements?.some((el) => el.id === text.id)).toBe(true);
  });

  it("handles arrows with bindings and labels", () => {
    const skeletons: TTASkeleton[] = [
      {
        type: "rectangle",
        id: "rect-a",
        x: 20,
        y: 40,
        width: 120,
        height: 60,
      },
      {
        type: "rectangle",
        id: "rect-b",
        x: 260,
        y: 40,
        width: 120,
        height: 60,
      },
      {
        type: "arrow",
        id: "arrow-1",
        x: 140,
        y: 70,
        width: 120,
        height: 0,
        start: {
          id: "rect-a",
        },
        end: {
          id: "rect-b",
        },
        label: {
          text: "Flow",
        },
      },
    ];

    const elements = skeletonsToElements(skeletons);

    const rectA = getById(elements, "rect-a")!;
    const rectB = getById(elements, "rect-b")!;
    const arrow = getById(elements, "arrow-1") as Extract<
      NonDeletedExcalidrawElement,
      { type: "arrow" }
    >;
    const label = elements.find(
      (element) => element.type === "text" && element.containerId === arrow.id,
    );

    expect(arrow).toBeDefined();
    expect(arrow.type).toBe("arrow");
    expect(arrow.startBinding?.elementId).toBe(rectA.id);
    expect(arrow.endBinding?.elementId).toBe(rectB.id);
    expect(label).toBeDefined();
    if (label) {
      expect(
        arrow.boundElements?.some(
          (boundElement) => boundElement.id === label.id,
        ),
      ).toBe(true);
    }
  });

  it("keeps frame membership for large children when regenerating ids", () => {
    const skeletons: TTASkeleton[] = [
      {
        type: "rectangle",
        id: "child-1",
        x: 1000,
        y: 1200,
        width: 2000,
        height: 1000,
        boundElements: [{ type: "text", id: "child-text" }],
      },
      {
        type: "text",
        id: "child-text",
        x: 1100,
        y: 1250,
        text: "Big child",
        fontSize: 20,
        fontFamily: 1,
        containerId: "child-1",
      },
      {
        type: "frame",
        id: "frame-1",
        name: "Frame with big children",
        width: 800,
        height: 450,
        children: ["child-1"],
      },
    ];

    let elements: NonDeletedExcalidrawElement[] = [];
    expect(() => {
      elements = skeletonsToElements(skeletons, { regenerateIds: true });
    }).not.toThrow();

    const frame = elements.find((element) => element.type === "frame")!;
    const frameChildren = elements.filter(
      (element) => element.frameId === frame.id,
    );
    const frameChild = frameChildren.find((element) => element.type !== "text");
    const boundText = frameChildren.find((element) => element.type === "text");

    expect(frameChild).toBeDefined();
    expect(boundText).toBeDefined();
    expect(frame.width).toBe(800);
    expect(frame.height).toBe(450);
  });

  it("draws a frame whose children haven't all arrived yet", () => {
    // mid-stream: the frame names a child that isn't there (yet)
    const skeletons = [
      { type: "rectangle", id: "here", x: 20, y: 20, width: 100, height: 60 },
      {
        type: "frame",
        id: "frame-1",
        x: 0,
        y: 0,
        width: 400,
        height: 300,
        children: ["here", "not-yet"],
      },
    ] as TTASkeleton[];
    let elements: NonDeletedExcalidrawElement[] = [];
    expect(() => {
      elements = skeletonsToElements(skeletons);
    }).not.toThrow();
    expect(elements.find((element) => element.id === "here")!.frameId).toBe(
      "frame-1",
    );
    expect(elements.find((element) => element.id === "frame-1")).toMatchObject({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
  });

  it("preserves layout spacing across multiple frames", () => {
    const skeletons: TTASkeleton[] = [
      {
        type: "frame",
        id: "frame-left",
        name: "Left",
        x: 0,
        y: 0,
        width: 200,
        height: 150,
        children: ["left-child"],
      },
      {
        type: "rectangle",
        id: "left-child",
        x: 20,
        y: 30,
        width: 80,
        height: 60,
      },
      {
        type: "frame",
        id: "frame-right",
        name: "Right",
        x: 500,
        y: 0,
        width: 200,
        height: 150,
        children: ["right-child"],
      },
      {
        type: "rectangle",
        id: "right-child",
        x: 520,
        y: 30,
        width: 80,
        height: 60,
      },
    ];

    const elements = skeletonsToElements(skeletons);

    const leftFrame = elements.find(
      (element) => element.type === "frame" && element.name === "Left",
    ) as Extract<NonDeletedExcalidrawElement, { type: "frame" }>;
    const rightFrame = elements.find(
      (element) => element.type === "frame" && element.name === "Right",
    ) as Extract<NonDeletedExcalidrawElement, { type: "frame" }>;

    expect(leftFrame).toBeDefined();
    expect(rightFrame).toBeDefined();

    const originalDistance =
      skeletons[2].x! +
      skeletons[2].width! / 2 -
      (skeletons[0].x! + skeletons[0].width! / 2);
    const insertedDistance =
      rightFrame.x + rightFrame.width / 2 - (leftFrame.x + leftFrame.width / 2);

    expect(insertedDistance).toBeCloseTo(originalDistance);
  });

  it("handles arrows that bind to frames", () => {
    const skeletons: TTASkeleton[] = [
      {
        type: "frame",
        id: "frame-1",
        name: "Target frame",
        x: 300,
        y: 0,
        width: 200,
        height: 200,
        children: ["frame-child"],
      },
      {
        type: "rectangle",
        id: "frame-child",
        x: 320,
        y: 20,
        width: 80,
        height: 60,
      },
      {
        type: "rectangle",
        id: "source",
        x: 0,
        y: 40,
        width: 80,
        height: 60,
      },
      {
        type: "arrow",
        id: "arrow-to-frame",
        x: 80,
        y: 70,
        width: 220,
        height: 0,
        elbowed: true,
        start: { id: "source" },
        end: { id: "frame-1" },
      } as TTASkeleton,
    ];

    const elements = skeletonsToElements(skeletons, { regenerateIds: true });

    const frame = elements.find(
      (element) => element.type === "frame",
    ) as Extract<NonDeletedExcalidrawElement, { type: "frame" }>;
    const arrow = elements.find(
      (element) => element.type === "arrow",
    ) as Extract<NonDeletedExcalidrawElement, { type: "arrow" }>;

    expect(frame).toBeDefined();
    expect(arrow).toBeDefined();
    expect(arrow.endBinding?.elementId).toBe(frame.id);
  });

  // pre-existing transform bug — flips to passing when fixed (tta_bible.md §8)
  it.fails(
    "verifies near-threshold bound text wraps and restores single-line text",
    () => {
      const originalText = "Hello world";
      const fontFamily = 1;
      const fontSize = 16;
      const lineHeight = 1.25 as ExcalidrawTextElement["lineHeight"];
      const singleLineWidth = measureText(
        originalText,
        getFontString({ fontFamily, fontSize }),
        lineHeight,
      ).width;

      let ellipseSize: number | null = null;
      for (let candidate = 100; candidate <= 220; candidate += 1) {
        const maxWidth = getBoundTextMaxWidth(
          {
            type: "ellipse",
            width: candidate,
            height: candidate,
          } as any,
          {
            fontSize,
          } as any,
        );
        const overflow = singleLineWidth - maxWidth;
        if (overflow > 0.05 && overflow <= 1.4) {
          ellipseSize = candidate;
          break;
        }
      }

      expect(ellipseSize).not.toBeNull();

      const skeletons: TTASkeleton[] = [
        {
          type: "ellipse",
          id: "bubble",
          x: 100,
          y: 100,
          width: ellipseSize!,
          height: ellipseSize!,
          boundElements: [{ type: "text", id: "label" }],
        },
        {
          type: "text",
          id: "label",
          x: 120,
          y: 120,
          text: "Hello\nworld",
          originalText,
          fontSize,
          fontFamily,
          lineHeight,
          textAlign: "center",
          verticalAlign: "middle",
          autoResize: true,
          containerId: "bubble",
        },
      ];

      const elements = skeletonsToElements(skeletons);

      const bubble = getById(elements, "bubble")!;
      const label = getById(elements, "label");

      expect(label).toBeDefined();
      if (!label || !isTextElement(label)) {
        throw new Error("Expected text element");
      }

      expect(label.text).toBe(originalText);
      expect(bubble.width).toBeGreaterThanOrEqual(ellipseSize!);
    },
  );

  // pre-existing transform bug — flips to passing when fixed (tta_bible.md §8)
  it.fails("does not force cross-frame arrows into a child frame", () => {
    const skeletons: TTASkeleton[] = [
      {
        type: "frame",
        id: "frame-a",
        name: "A",
        x: 0,
        y: 0,
        width: 300,
        height: 200,
        children: ["child-a"],
      },
      {
        type: "rectangle",
        id: "child-a",
        x: 20,
        y: 20,
        width: 80,
        height: 60,
      },
      {
        type: "frame",
        id: "frame-b",
        name: "B",
        x: 500,
        y: 0,
        width: 300,
        height: 200,
        children: [],
      },
      {
        type: "arrow",
        id: "cross-frame",
        x: 60,
        y: 50,
        width: 440,
        height: 0,
        elbowed: true,
        start: { id: "child-a" },
        end: { id: "frame-b" },
      } as TTASkeleton,
    ];

    const elements = skeletonsToElements(skeletons, { regenerateIds: true });

    const arrow = elements.find(
      (element) => element.type === "arrow",
    ) as Extract<NonDeletedExcalidrawElement, { type: "arrow" }>;

    expect(arrow).toBeDefined();
    expect(arrow.startBinding?.elementId).toBeDefined();
    expect(arrow.endBinding?.elementId).toBeDefined();
    expect(arrow.frameId).toBeNull();
  });

  it("assigns deterministic ids to bound labels", () => {
    const skeletons: TTASkeleton[] = [
      {
        type: "rectangle",
        id: "r",
        x: 0,
        y: 0,
        width: 100,
        height: 60,
        label: { text: "Hi" },
      },
    ];

    const first = skeletonsToElements(skeletons);
    const second = skeletonsToElements(skeletons);

    const firstLabel = first.find((element) => element.type === "text")!;
    const secondLabel = second.find((element) => element.type === "text")!;

    expect(firstLabel).toBeDefined();
    expect(firstLabel.id).toBe("r-label");
    expect(secondLabel.id).toBe("r-label");
  });

  it("gives copies their own label ids, even when the model sent explicit ones", () => {
    const skeleton = {
      type: "rectangle",
      id: "r",
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      label: { text: "Hi", id: "model-label" },
    } as TTASkeleton;
    const original = skeletonsToElements([skeleton]);
    const copy = skeletonsToElements([skeleton], { regenerateIds: true });
    const originalIds = new Set(original.map((element) => element.id));
    expect(copy).toHaveLength(2);
    expect(copy.some((element) => originalIds.has(element.id))).toBe(false);
    const text = copy.find((element) => element.type === "text")!;
    const rect = copy.find((element) => element.type === "rectangle")!;
    expect((text as any).containerId).toBe(rect.id);
  });
});

describe("withModelLabel", () => {
  it("puts a monospace label just above the drawing's top-left", () => {
    const skeletons: TTASkeleton[] = [
      { type: "rectangle", id: "a", x: 100, y: 200, width: 80, height: 40 },
      { type: "ellipse", id: "b", x: 50, y: 300, width: 80, height: 40 },
    ];
    const result = withModelLabel(skeletons, "some-model", "label");
    expect(result.slice(0, 2)).toEqual(skeletons);

    const elements = skeletonsToElements(result);
    const label = getById(elements, "label") as ExcalidrawTextElement;
    expect(label).toMatchObject({
      type: "text",
      text: "some-model",
      fontFamily: FONT_FAMILY["Comic Shanns"],
      x: 50,
    });
    expect(label.y + label.height).toBeLessThan(200);
    expect(label.y + label.height).toBeGreaterThan(180);
  });
});

describe("isTTADraftElement", () => {
  it("expires by paintedAt, which edits don't refresh", () => {
    const now = Date.now();
    const draft = (paintedAt: number) =>
      ({
        customData: { ttaDraft: { generation: "g", paintedAt } },
        updated: now,
      } as any);
    expect(isTTADraftElement(draft(now - 1000), now)).toBe(true);
    expect(isTTADraftElement(draft(now - TTA_DRAFT_TTL_MS - 1), now)).toBe(
      false,
    );
    expect(isTTADraftElement({ customData: {} } as any, now)).toBe(false);
  });
});
