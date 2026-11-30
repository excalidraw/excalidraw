import * as common from "@excalidraw/common";
import { pointFrom, type LocalPoint } from "@excalidraw/math";

import { API } from "@excalidraw/excalidraw/tests/helpers/api";

import { newElement, newLinearElement } from "../src/newElement";
import { mutateElement, newElementWith } from "../src/mutateElement";

describe("element creation time", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    "rectangle",
    "diamond",
    "ellipse",
    "text",
    "line",
    "arrow",
    "freedraw",
    "image",
    "frame",
    "magicframe",
    "embeddable",
    "iframe",
  ] as const)("initializes a new %s before any capture", (type) => {
    vi.spyOn(common, "getUpdatedTimestamp").mockReturnValue(123);
    const element = API.createElement({ type });
    expect(element.created).toBe(123);

    vi.mocked(common.getUpdatedTimestamp).mockReturnValue(456);
    const edited = newElementWith(element, { x: 50 });
    mutateElement(edited, new Map(), { y: 50 });

    expect(edited).toMatchObject({ created: 123, updated: 456 });
  });

  it.each([123, 0, null])(
    "preserves explicit created=%s when reconstructing the same element",
    (created) => {
      const original = newElement({
        type: "rectangle",
        x: 0,
        y: 0,
        created,
      });
      const converted = newLinearElement({ ...original, type: "line" });

      expect(converted).toMatchObject({ id: original.id, created });
    },
  );
});

describe("mutateElement", () => {
  it("updates element when only points[0] changes and is a no-op when points are unchanged", () => {
    const initialPoints = [
      pointFrom<LocalPoint>(54, 0),
      pointFrom<LocalPoint>(0, 150),
    ];
    const element = API.createElement({
      type: "freedraw",
      x: 546,
      y: 325,
      width: 54,
      height: 150,
      points: initialPoints,
    });
    const initialVersion = element.version;

    // Unchanged points (same coordinates, new array) should be a no-op
    mutateElement(element, new Map(), {
      points: [pointFrom<LocalPoint>(54, 0), pointFrom<LocalPoint>(0, 150)],
    });
    expect(element.version).toBe(initialVersion);
    expect(element.points).toBe(initialPoints);

    // Changing only points[0] must update points, size, and version
    const updatedPoints = [
      pointFrom<LocalPoint>(154, 0),
      pointFrom<LocalPoint>(0, 150),
    ];
    mutateElement(element, new Map(), { points: updatedPoints });
    expect(element.version).toBe(initialVersion + 1);
    expect(element.points).toEqual([
      [154, 0],
      [0, 150],
    ]);
    expect(element.width).toBe(154);
    expect(element.height).toBe(150);
  });
});
