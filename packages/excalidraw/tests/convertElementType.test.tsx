import { KEYS, ROUNDNESS } from "@excalidraw/common";

import {
  convertElementTypePopupAtom,
  convertElementTypes,
} from "../components/ConvertElementTypePopup";
import { editorJotaiStore } from "../editor-jotai";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, fireEvent, render } from "./test-utils";

const { h } = window;

describe("convert element type", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it.each([false, true])(
    "leaves Ctrl+Tab to the browser and handles plain Tab (shiftKey=%s)",
    (shiftKey) => {
      const rectangle = API.createElement({ type: "rectangle" });
      API.setElements([rectangle]);
      API.setSelectedElements([rectangle]);
      const editor = document.querySelector<HTMLElement>(".excalidraw")!;
      editor.focus();

      expect(
        fireEvent.keyDown(editor, { key: KEYS.TAB, ctrlKey: true, shiftKey }),
      ).toBe(true);
      expect(editorJotaiStore.get(convertElementTypePopupAtom)).toBe(null);

      expect(fireEvent.keyDown(editor, { key: KEYS.TAB, shiftKey })).toBe(
        false,
      );
      expect(editorJotaiStore.get(convertElementTypePopupAtom)?.type).toBe(
        "panel",
      );
      Keyboard.keyPress(KEYS.ESCAPE);
    },
  );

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
});
