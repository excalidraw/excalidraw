import { pointFrom } from "@excalidraw/math";

import type { LocalPoint } from "@excalidraw/math";
import type {
  ExcalidrawFreeDrawElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Pointer, UI } from "./helpers/ui";
import { act, fireEvent, render, screen } from "./test-utils";

import type { NormalizedZoomValue } from "../types";

const { h } = window;

describe("freedraw mode action", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(async () => {
    // https://github.com/floating-ui/floating-ui/issues/1908#issuecomment-1301553793
    await act(async () => {});
  });

  it("applies currentItemStrokeVariability to newly drawn freedraw elements", () => {
    // default app state draws constant-width strokes
    expect(h.state.currentItemStrokeVariability).toBe("constant");

    UI.createElement("freedraw", { x: 0, y: 0 });

    expect(
      (h.elements[0] as ExcalidrawFreeDrawElement).strokeOptions?.variability,
    ).toBe("constant");
    expect(
      (h.elements[0] as ExcalidrawFreeDrawElement).strokeOptions?.streamline,
    ).toBe(0.5);
  });

  it("toggling the radio updates both the selected element and the default", () => {
    const element = UI.createElement("freedraw", { x: 0, y: 0 });
    API.setSelectedElements([element.get()] as NonDeletedExcalidrawElement[]);

    fireEvent.click(screen.getByTitle("Variable"));
    expect(
      (h.elements[0] as ExcalidrawFreeDrawElement).strokeOptions?.variability,
    ).toBe("variable");
    expect(
      (h.elements[0] as ExcalidrawFreeDrawElement).strokeOptions?.streamline,
    ).toBe(0.5);
    expect(h.state.currentItemStrokeVariability).toBe("variable");

    fireEvent.click(screen.getByTitle("Constant"));
    expect(
      (h.elements[0] as ExcalidrawFreeDrawElement).strokeOptions?.variability,
    ).toBe("constant");
    expect(
      (h.elements[0] as ExcalidrawFreeDrawElement).strokeOptions?.streamline,
    ).toBe(0.5);
    expect(h.state.currentItemStrokeVariability).toBe("constant");
  });
});

describe("a freedraw stroke that ends near its start", () => {
  const drawNearLoop = async (backgroundColor: string) => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    API.setAppState({ currentItemBackgroundColor: backgroundColor });

    // a small "c", or the stem of an "i"
    const mouse = new Pointer("mouse");
    UI.clickTool("freedraw");
    mouse.downAt(100, 100);
    mouse.moveTo(90, 103);
    mouse.moveTo(90, 105);
    mouse.moveTo(100, 106);
    mouse.up();

    const { points } = h.elements[0] as ExcalidrawFreeDrawElement;
    return points[points.length - 1];
  };

  it("stays open without a fill", async () => {
    expect(await drawNearLoop("transparent")).toEqual([0, 6]);
  });

  it("closes when filled", async () => {
    expect(await drawNearLoop("#ffc9c9")).toEqual([0, 0]);
  });
});

describe("the points of a freedraw stroke", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  const hasLongDecimals = ({ points }: ExcalidrawFreeDrawElement) =>
    points.flat().some((value) => String(value).length > 7);

  it("are rounded in new strokes, also when resizing them", () => {
    // (at which whole screen pixels have long decimals)
    API.setAppState({ zoom: { value: 1.1 as NormalizedZoomValue } });
    UI.clickTool("freedraw");
    const mouse = new Pointer("mouse");
    mouse.downAt(100, 100);
    mouse.moveTo(117, 131);
    mouse.moveTo(133, 108);
    mouse.upAt(151, 147);

    const element = h.elements[0] as ExcalidrawFreeDrawElement;
    expect(element.points).toEqual([
      [0, 0],
      [15.45, 28.18],
      [30, 7.27],
      [46.36, 42.73],
    ]);

    API.setAppState({ zoom: { value: 1 as NormalizedZoomValue } });
    UI.clickTool("selection");
    UI.resize(element, "se", [17, 13]);
    expect(h.elements[0].width).toBeCloseTo(63.36);
    expect(hasLongDecimals(h.elements[0] as ExcalidrawFreeDrawElement)).toBe(
      false,
    );
  });

  it("keep their decimals in older strokes when resizing them", () => {
    const element = API.createElement({
      type: "freedraw",
      points: [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(15.454545454545453, 28.18181818181819),
        pointFrom<LocalPoint>(46.36363636363637, 42.72727272727273),
      ],
      width: 46.36363636363637,
      height: 42.72727272727273,
    });
    API.setElements([element]);

    UI.resize(element, "se", [17, 13]);
    expect(h.elements[0].width).toBeCloseTo(63.36);
    expect(hasLongDecimals(h.elements[0] as ExcalidrawFreeDrawElement)).toBe(
      true,
    );
  });
});
