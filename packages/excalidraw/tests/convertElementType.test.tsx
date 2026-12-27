import { KEYS, ROUNDNESS } from "@excalidraw/common";

import { isElbowArrow } from "@excalidraw/element";
import type { ExcalidrawArrowElement, FixedPointBinding } from "@excalidraw/element/types";

import {
  convertElementTypePopupAtom,
  convertElementTypes,
} from "../components/ConvertElementTypePopup";
import { editorJotaiStore } from "../editor-jotai";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, render } from "./test-utils";
import { pointFrom } from "@excalidraw/math";

const { h } = window;

describe("convert element type", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  // #9662
  it("recalculates roundness type when switching between generic shapes", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      roundness: { type: ROUNDNESS.ADAPTIVE_RADIUS }, // Dooesn't matter as long as it is set
    });

    API.setElements([rectangle]);
    API.setSelectedElements([rectangle]);

    act(() => {
      convertElementTypes(h.app, {
        conversionType: "generic",
        nextType: "diamond",
      });
    });

    expect(h.elements[0].type).toBe("diamond");
    expect(h.elements[0].roundness?.type).toBe(ROUNDNESS.PROPORTIONAL_RADIUS);

    act(() => {
      convertElementTypes(h.app, {
        conversionType: "generic",
        nextType: "rectangle",
      });
    });

    expect(h.elements[0].type).toBe("rectangle");
    expect(h.elements[0].roundness?.type).toBe(ROUNDNESS.ADAPTIVE_RADIUS);
  });

  it("raises the version on every switch, back to an earlier linear type included", () => {
    const arrow = API.createElement({ type: "arrow", width: 100, height: 50 });
    API.setElements([arrow]);
    API.setSelectedElements([arrow]);

    // the popup caches the elements by type, to switch back to them as they were
    act(() => {
      editorJotaiStore.set(convertElementTypePopupAtom, { type: "panel" });
    });

    let version = h.elements[0].version;

    // all the way around, and one further
    for (let i = 0; i < 5; i++) {
      act(() => {
        convertElementTypes(h.app, { conversionType: "linear" });
      });

      expect(h.elements[0].version).toBeGreaterThan(version);
      version = h.elements[0].version;
    }
  });

  it.each([KEYS.ESCAPE, KEYS.ENTER])(
    "%s only closes the popup, keeping the selection and not editing",
    (key) => {
      const rectangle = API.createElement({ type: "rectangle" });
      API.setElements([rectangle]);
      API.setSelectedElements([rectangle]);

      act(() => {
        editorJotaiStore.set(convertElementTypePopupAtom, { type: "panel" });
      });

      Keyboard.keyPress(key);

      expect(editorJotaiStore.get(convertElementTypePopupAtom)).toBe(null);
      expect(h.state.selectedElementIds).toEqual({ [h.elements[0].id]: true });
      expect(h.state.editingTextElement).toBe(null);
      expect(h.elements.length).toBe(1);
    },
  );

  it("cycles bound arrow between sharp, curved, and elbow via Tab without converting to line", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });

    const arrow = API.createElement({
      type: "arrow",
      x: 100,
      y: 50,
      points: [
        pointFrom(0, 0),
        pointFrom(100, 0)
      ],
      roundness: null,
      elbowed: false,
      startBinding: {
        elementId: rectangle.id,
        mode: "orbit",
        fixedPoint: [1, 0.5],
      } as FixedPointBinding,
      endBinding: null,
    });

    API.updateElement(rectangle, {
      boundElements: [{ id: arrow.id, type: "arrow" }],
    });

    API.setElements([rectangle, arrow]);
    API.setSelectedElements([arrow]);

    act(() => {
      editorJotaiStore.set(convertElementTypePopupAtom, { type: "panel" });
    });

    // shapArrow -> curvedArrow
    act(() => {
      convertElementTypes(h.app, { conversionType: "linear" });
    });
    let updatedArrow = h.elements[1] as ExcalidrawArrowElement;
    expect(updatedArrow.type).toBe("arrow");
    expect(updatedArrow.roundness).not.toBeNull();
    expect(updatedArrow.startBinding?.elementId).toBe(rectangle.id);

    // curvedArrow -> elbowArrow
    act(() => {
      convertElementTypes(h.app, { conversionType: "linear" });
    });
    updatedArrow = h.elements[1] as ExcalidrawArrowElement;
    expect(updatedArrow.type).toBe("arrow");
    expect(isElbowArrow(updatedArrow)).toBe(true);
    expect(updatedArrow.startBinding?.elementId).toBe(rectangle.id);

    // elbowArrow -> sharpArrow
    act(() => {
      convertElementTypes(h.app, { conversionType: "linear" });
    });
    updatedArrow = h.elements[1] as ExcalidrawArrowElement;
    expect(updatedArrow.type).toBe("arrow");
    expect(isElbowArrow(updatedArrow)).toBe(false);
    expect(updatedArrow.roundness).toBeNull();
    expect(updatedArrow.startBinding?.elementId).toBe(rectangle.id);
  });
});
