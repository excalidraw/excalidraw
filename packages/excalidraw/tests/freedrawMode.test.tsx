import { getFreedrawOutlinePoints } from "@excalidraw/element";

import type {
  ExcalidrawFreeDrawElement,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Pointer, UI } from "./helpers/ui";
import { act, fireEvent, render, screen } from "./test-utils";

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

describe("the end of a constant-width stroke", () => {
  const mouse = new Pointer("mouse");

  /** how far right the ink reaches, in scene coordinates */
  const inkEnd = () => {
    const element = h.elements[0] as ExcalidrawFreeDrawElement;
    return (
      element.x + Math.max(...getFreedrawOutlinePoints(element).map(([x]) => x))
    );
  };

  beforeEach(async () => {
    mouse.reset();
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    UI.clickTool("freedraw");
    mouse.downAt(100, 100);
    for (let x = 120; x <= 200; x += 20) {
      mouse.moveTo(x, 100);
    }
  });

  it("trails the pointer while drawing and reaches it once released", () => {
    expect(inkEnd()).toBeLessThan(190);

    mouse.upAt(200, 100);
    expect(inkEnd()).toBeGreaterThanOrEqual(200);
  });

  it("reaches a release away from the last move", () => {
    mouse.upAt(230, 100);
    expect(inkEnd()).toBeGreaterThanOrEqual(230);
  });
});
