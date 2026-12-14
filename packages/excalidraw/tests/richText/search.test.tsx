import React from "react";

import {
  CLASSES,
  FONT_FAMILY,
  KEYS,
  getFontString,
  getRunFontString,
} from "@excalidraw/common";
import {
  charWidth,
  measureTextElement,
  setCustomTextMetricsProvider,
} from "@excalidraw/element";

import type {
  ExcalidrawTextElement,
  TextStyles,
} from "@excalidraw/element/types";

import { Excalidraw } from "../../index";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { updateTextEditor } from "../queries/dom";
import { render, waitFor } from "../test-utils";

const { h } = window;

const fontFamily = FONT_FAMILY.Excalifont;
const fontSize = 20;

const sizeOf = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);

const clearCharWidths = () => {
  charWidth.clearCache(getFontString({ fontSize, fontFamily }));
  charWidth.clearCache(getRunFontString({ fontSize, fontFamily, bold: true }));
  charWidth.clearCache(getFontString({ fontSize: 2 * fontSize, fontFamily }));
};

/** sized by its styled layout, as the editor would leave it */
const createText = (
  text: string,
  textStyles: TextStyles,
  textAlign: ExcalidrawTextElement["textAlign"] = "left",
) => {
  const element = API.createElement({
    type: "text",
    text,
    fontSize,
    fontFamily,
    textAlign,
    textStyles,
  }) as ExcalidrawTextElement;
  return {
    ...element,
    ...measureTextElement(element, text, text, textStyles),
  };
};

/** the boxes the search draws over the first match of `query` */
const search = async (query: string) => {
  Keyboard.withModifierKeys({ ctrl: true }, () => {
    Keyboard.keyPress(KEYS.F);
  });
  const input =
    h.app.excalidrawContainerValue.container?.querySelector<HTMLInputElement>(
      `.${CLASSES.SEARCH_MENU_INPUT_WRAPPER} input`,
    )!;
  await waitFor(() => expect(input).not.toBeNull());
  updateTextEditor(input, query);
  await waitFor(() => {
    expect(h.app.state.searchMatches?.matches.length).toBeGreaterThan(0);
  });
  return h.app.state.searchMatches!.matches[0].matchedLines.map(
    ({ offsetX, offsetY, width, height }) => ({
      offsetX,
      offsetY,
      width,
      height,
    }),
  );
};

describe("search over styled text", () => {
  beforeEach(async () => {
    window.HTMLElement.prototype.scrollIntoView = jest.fn();
    await render(<Excalidraw handleKeyboardGlobally />);
    API.setAppState({ openSidebar: null });
    clearCharWidths();
    // bold is 1.5x as wide: a box placed with the element's single font
    // would be off
    setCustomTextMetricsProvider({
      getLineWidth: (text, font) =>
        text.length * 10 * (/bold/.test(font) ? 1.5 : 1) * (sizeOf(font) / 20),
    });
  });

  afterEach(() => {
    setCustomTextMetricsProvider(undefined);
    clearCharWidths();
  });

  it("places the box after a bold run where the match is drawn", async () => {
    const text = createText("aaaa bbbb", [{ start: 0, end: 4, bold: true }]);
    API.setElements([text]);
    expect(text.width).toBe(110);

    expect(await search("bbbb")).toEqual([
      { offsetX: 70, offsetY: 0, width: 40, height: 25 },
    ]);
  });

  it("sizes the box over a bold match", async () => {
    API.setElements([
      createText("aaaa bbbb", [{ start: 5, end: 9, bold: true }]),
    ]);
    expect(await search("bbbb")).toEqual([
      { offsetX: 50, offsetY: 0, width: 60, height: 25 },
    ]);
  });

  it("aligns the box with the styled width of a centered line", async () => {
    // line 2 is "bb cc" with "bb" bold: 60 wide, as wide as the element
    const text = createText(
      "aaaa\nbb cc",
      [{ start: 5, end: 7, bold: true }],
      "center",
    );
    API.setElements([text]);
    expect(text.width).toBe(60);

    expect(await search("cc")).toEqual([
      { offsetX: 40, offsetY: 25, width: 20, height: 25 },
    ]);
  });

  it("puts the box on its line under a taller line", async () => {
    API.setElements([
      createText("aa\nbb", [{ start: 0, end: 2, fontScale: 2 }]),
    ]);
    // the first line is twice the size: 50 high
    expect(await search("bb")).toEqual([
      { offsetX: 0, offsetY: 50, width: 20, height: 25 },
    ]);
  });
});
