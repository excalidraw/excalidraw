import { CLASSES, KEYS, ROUNDNESS } from "@excalidraw/common";

import {
  convertElementTypePopupAtom,
  convertElementTypes,
} from "../components/ConvertElementTypePopup";
import { editorJotaiStore } from "../editor-jotai";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import {
  act,
  createEvent,
  fireEvent,
  GlobalTestState,
  render,
} from "./test-utils";

import type { ExcalidrawProps } from "../types";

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
});

describe("shape switch popup Tab interactions", () => {
  const dispatchTabKeyDown = () => {
    const event = createEvent.keyDown(document, { key: KEYS.TAB });
    fireEvent(document, event);
    fireEvent.keyUp(document, { key: KEYS.TAB });
    return event;
  };

  const queryPopup = () =>
    GlobalTestState.renderResult.container.querySelector(
      `.${CLASSES.CONVERT_ELEMENT_TYPE_POPUP}`,
    );

  it("Tab opens popup, cycles shape on repeat, and Escape closes without deselecting when default UI is enabled", async () => {
    await render(<Excalidraw autoFocus={true} handleKeyboardGlobally={true} />);

    const rectangle = API.createElement({ type: "rectangle" });
    API.setElements([rectangle]);
    API.setSelectedElements([rectangle]);

    const firstTab = dispatchTabKeyDown();

    expect(firstTab.defaultPrevented).toBe(true);
    expect(editorJotaiStore.get(convertElementTypePopupAtom)).toEqual({
      type: "panel",
    });
    expect(queryPopup()).not.toBe(null);
    expect(h.elements[0].type).toBe("rectangle");

    const secondTab = dispatchTabKeyDown();

    expect(secondTab.defaultPrevented).toBe(true);
    expect(h.elements[0].type).toBe("diamond");

    Keyboard.keyPress(KEYS.ESCAPE);

    expect(editorJotaiStore.get(convertElementTypePopupAtom)).toBe(null);
    expect(h.state.selectedElementIds).toEqual({ [h.elements[0].id]: true });
  });

  describe.each<{ label: string; ui: ExcalidrawProps["ui"] }>([
    { label: "ui={false}", ui: false },
    {
      label: "ui={{ enabled: { zoom: true } }}",
      ui: { enabled: { zoom: true } },
    },
  ])("when default UI is disabled ($label)", ({ ui }) => {
    beforeEach(async () => {
      await render(
        <Excalidraw ui={ui} autoFocus={true} handleKeyboardGlobally={true} />,
      );
    });

    it("Tab does not prevent default, open the popup, or cycle shapes", () => {
      const rectangle = API.createElement({ type: "rectangle" });
      API.setElements([rectangle]);
      API.setSelectedElements([rectangle]);

      const firstTab = dispatchTabKeyDown();

      expect(firstTab.defaultPrevented).toBe(false);
      expect(editorJotaiStore.get(convertElementTypePopupAtom)).toBe(null);
      expect(queryPopup()).toBe(null);
      expect(h.elements[0].type).toBe("rectangle");

      const secondTab = dispatchTabKeyDown();
      const thirdTab = dispatchTabKeyDown();

      expect(secondTab.defaultPrevented).toBe(false);
      expect(thirdTab.defaultPrevented).toBe(false);
      expect(editorJotaiStore.get(convertElementTypePopupAtom)).toBe(null);
      expect(queryPopup()).toBe(null);
      expect(h.elements[0].type).toBe("rectangle");
    });

    it("Escape still deselects after Tab", () => {
      const rectangle = API.createElement({ type: "rectangle" });
      API.setElements([rectangle]);
      API.setSelectedElements([rectangle]);

      dispatchTabKeyDown();
      Keyboard.keyPress(KEYS.ESCAPE);

      expect(editorJotaiStore.get(convertElementTypePopupAtom)).toBe(null);
      expect(h.state.selectedElementIds).toEqual({});
    });

    it("Enter still starts text editing after Tab", () => {
      const rectangle = API.createElement({ type: "rectangle" });
      API.setElements([rectangle]);
      API.setSelectedElements([rectangle]);

      dispatchTabKeyDown();
      Keyboard.keyPress(KEYS.ENTER);

      expect(editorJotaiStore.get(convertElementTypePopupAtom)).toBe(null);
      expect(h.state.editingTextElement).not.toBe(null);
      expect(h.state.editingTextElement?.containerId).toBe(rectangle.id);
    });
  });
});
