import React from "react";

import {
  FONT_FAMILY,
  getFontFamilyString,
  getLineHeight,
} from "@excalidraw/common";
import {
  charWidth,
  getTextElementLayout,
  measureTextElement,
  setCustomTextMetricsProvider,
} from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";

import { Excalidraw } from "../../index";
import { API } from "../helpers/api";
import { UI } from "../helpers/ui";
import { render } from "../test-utils";

const { h } = window;

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;
const lineHeight = getLineHeight(fontFamily);

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

const clearCharWidths = () =>
  charWidth.clearCacheForFamily(getFontFamilyString({ fontFamily }));

const getElement = <T extends ExcalidrawElement = ExcalidrawTextElement>(
  id: string,
) => h.app.scene.getElement(id) as NonDeleted<T>;

/** a text measured with its styles (`API.createElement` sizes it 100x100) */
const createText = (text: string, textStyles?: TextStyles) => {
  const element = API.createElement({
    type: "text",
    text,
    fontSize,
    fontFamily,
    textStyles,
  }) as NonDeleted<ExcalidrawTextElement>;
  return {
    ...element,
    ...measureTextElement(
      element,
      element.text,
      element.originalText,
      element.textStyles,
    ),
  };
};

const setScene = (
  elements: ExcalidrawElement[],
  selected: ExcalidrawElement[] = elements,
) => {
  API.updateScene({
    elements,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  API.setSelectedElements(selected as NonDeleted<ExcalidrawElement>[]);
};

describe("per-range font size (§11)", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    clearCharWidths();
    // weight- and size-aware, so size tests can't pass vacuously (§15)
    setCustomTextMetricsProvider({
      getLineWidth: (text, font) =>
        text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
    });
  });

  afterEach(() => {
    setCustomTextMetricsProvider(undefined);
    clearCharWidths();
  });

  describe("layout", () => {
    it("lays a scaled run's line out taller", () => {
      const text = createText("aa\nbb", [{ start: 3, end: 5, fontScale: 2 }]);
      expect(text.height).toBe(3 * fontSize * lineHeight);
      expect(text.width).toBe(40);
    });

    it("keeps the ratios on a corner resize", () => {
      const styles: TextStyles = [{ start: 3, end: 5, fontScale: 2 }];
      const text = createText("aa\nbb", styles);
      setScene([text]);

      UI.resize(text, "se", [text.width, text.height]);

      const resized = getElement(text.id);
      expect(resized.fontSize).toBeCloseTo(2 * fontSize);
      // the scale is relative to the element's size: nothing to rewrite
      expect(resized.textStyles).toEqual(styles);
      expect(resized.height / resized.fontSize).toBeCloseTo(
        text.height / text.fontSize,
      );
      // and the canvas lays it out at that height, the scaled line at 2x
      const layout = getTextElementLayout(resized)!;
      expect(layout.height).toBeCloseTo(resized.height);
      expect(layout.lines[1].fontSize).toBeCloseTo(2 * resized.fontSize);
    });
  });
});
