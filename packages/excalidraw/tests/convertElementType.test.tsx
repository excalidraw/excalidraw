import {
  FONT_FAMILY,
  KEYS,
  ROUNDNESS,
  getFontString,
  getRunFontString,
} from "@excalidraw/common";
import { charWidth, setCustomTextMetricsProvider } from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextContainer,
  ExcalidrawTextElementWithContainer,
} from "@excalidraw/element/types";

import {
  adjustBoundTextSize,
  convertElementTypePopupAtom,
  convertElementTypes,
} from "../components/ConvertElementTypePopup";
import { editorJotaiStore } from "../editor-jotai";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, render } from "./test-utils";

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

  describe("adjustBoundTextSize", () => {
    const fontFamily = FONT_FAMILY.Excalifont;
    const sizeOf = (font: string) =>
      parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);
    const clearCharWidths = () => {
      for (let size = 1; size <= 60; size++) {
        charWidth.clearCache(getFontString({ fontSize: size, fontFamily }));
        charWidth.clearCache(
          getRunFontString({ fontSize: size, fontFamily, bold: true }),
        );
      }
    };

    beforeEach(() => {
      clearCharWidths();
      // weight- and size-aware, so styled measuring can't pass vacuously
      setCustomTextMetricsProvider({
        getLineWidth: (text, font) =>
          text.length *
          10 *
          (/bold/.test(font) ? 1.5 : 1) *
          (sizeOf(font) / 20),
      });
    });

    afterEach(() => {
      setCustomTextMetricsProvider(undefined);
      clearCharWidths();
    });

    it("shrinks a styled label's font with its styles, not the container", () => {
      const container = API.createElement({
        type: "rectangle",
        width: 120,
        height: 60,
        boundElements: [{ type: "text", id: "label" }],
      });
      const label = API.createElement({
        type: "text",
        id: "label",
        text: "abcd",
        fontSize: 20,
        fontFamily,
        containerId: container.id,
        textAlign: "center",
        verticalAlign: "middle",
        // 3x: 120 wide and 75 high, in 110 x 50 (the padding is 5)
        textStyles: [{ start: 0, end: 4, fontScale: 3 }],
      });
      API.updateScene({
        elements: [container, label],
        captureUpdate: CaptureUpdateAction.NEVER,
      });

      act(() => {
        adjustBoundTextSize(
          h.app.scene.getElement(container.id) as ExcalidrawTextContainer,
          h.app.scene.getElement(
            label.id,
          ) as ExcalidrawTextElementWithContainer,
          h.app.scene,
        );
      });

      const adjusted = h.app.scene.getElement(
        label.id,
      ) as ExcalidrawTextElementWithContainer;
      // the largest size whose 3x run fits: 3 * 13 * 1.25 = 48.75 <= 50
      expect(adjusted.fontSize).toBe(13);
      expect(adjusted.text).toBe("abcd");
      expect(adjusted.height).toBe(3 * 13 * adjusted.lineHeight);
      expect(h.app.scene.getElement(container.id)).toMatchObject({
        width: 120,
        height: 60,
      });
    });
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
