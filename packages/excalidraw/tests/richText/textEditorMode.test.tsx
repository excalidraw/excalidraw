import React from "react";

import { KEYS } from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawTextElement,
  NonDeleted,
} from "@excalidraw/element/types";

import {
  Excalidraw,
  getTextEditorMode as getExportedTextEditorMode,
  setTextEditorMode as setExportedTextEditorMode,
} from "../../index";
import { createTextEditorSurface } from "../../wysiwyg/surfaces";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import {
  getTextEditorMode,
  resolveTextEditorMode,
  setTextEditorMode,
  supportsRichTextEditor,
} from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard } from "../helpers/ui";
import { getTextEditor } from "../queries/dom";
import { render } from "../test-utils";

/** a document whose elements have no `onbeforeinput` */
const documentWithoutBeforeInput = () =>
  ({
    createElement: () => ({}),
  } as unknown as Document);

describe("text editor mode", () => {
  afterEach(() => {
    setTextEditorMode("textarea");
  });

  it("is pinned to the textarea in tests", () => {
    expect(getTextEditorMode()).toBe("textarea");
    expect(resolveTextEditorMode(document)).toBe("textarea");
  });

  it("is set and read through the package's exports", () => {
    setExportedTextEditorMode("rich");
    expect(getTextEditorMode()).toBe("rich");
    expect(getExportedTextEditorMode()).toBe("rich");
    setExportedTextEditorMode("textarea");
    expect(getTextEditorMode()).toBe("textarea");
  });

  it("uses the rich surface only where the browser has beforeinput", () => {
    setTextEditorMode("rich");
    expect(supportsRichTextEditor(document)).toBe(true);
    expect(resolveTextEditorMode(document)).toBe("rich");

    const legacyDocument = documentWithoutBeforeInput();
    expect(supportsRichTextEditor(legacyDocument)).toBe(false);
    expect(resolveTextEditorMode(legacyDocument)).toBe("textarea");
    // (what was asked for stays)
    expect(getTextEditorMode()).toBe("rich");
  });

  it("creates the textarea surface in textarea mode", () => {
    const surface = createTextEditorSurface(document, "textarea");
    expect(surface.kind).toBe("textarea");
    expect(surface.el).toBeInstanceOf(HTMLTextAreaElement);
    surface.destroy();
  });

  it("creates the rich surface in rich mode", () => {
    const surface = createTextEditorSurface(document, "rich");
    expect(surface.kind).toBe("rich");
    expect(surface.el).toBeInstanceOf(HTMLDivElement);
    expect(surface.el.getAttribute("contenteditable")).toBe("true");
    surface.destroy();
  });

  describe("in the editor", () => {
    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    it("opens the textarea in textarea mode", async () => {
      const element = API.createElement({
        type: "text",
        text: "hello",
      }) as NonDeleted<ExcalidrawTextElement>;
      API.updateScene({
        elements: [element],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      API.setSelectedElements([element]);
      Keyboard.keyPress(KEYS.ENTER);

      const editor = await getTextEditor();
      expect(editor).toBeInstanceOf(HTMLTextAreaElement);
      expect(findTextEditorSurface(document)?.kind).toBe("textarea");
    });
  });
});
