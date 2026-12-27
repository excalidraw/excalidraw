import React from "react";

import {
  CANVAS_SEARCH_TAB,
  CLASSES,
  DEFAULT_SIDEBAR,
  KEYS,
} from "@excalidraw/common";

import type {
  ExcalidrawFrameLikeElement,
  ExcalidrawImageElement,
  ExcalidrawTextElement,
  FileId,
} from "@excalidraw/element/types";

import { clearOcrIndex } from "../ocr/imageOcr";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { updateTextEditor } from "./queries/dom";
import { act, render, waitFor } from "./test-utils";

const { mockRecognize, mockTerminate } = vi.hoisted(() => ({
  mockRecognize: vi.fn(),
  mockTerminate: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("tesseract.js", () => ({
  createWorker: vi.fn(async () => ({
    recognize: mockRecognize,
    terminate: mockTerminate,
  })),
}));

const { h } = window;

const querySearchInput = async () => {
  const input =
    h.app.excalidrawContainerValue.container?.querySelector<HTMLInputElement>(
      `.${CLASSES.SEARCH_MENU_INPUT_WRAPPER} input`,
    )!;
  await waitFor(() => expect(input).not.toBeNull());
  return input;
};

describe("search", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally />);
    API.setAppState({
      openSidebar: null,
    });
  });

  it("should refocus search input with cmd+f when search sidebar is still open", async () => {
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });

    const searchInput =
      h.app.excalidrawContainerValue.container?.querySelector<HTMLInputElement>(
        `.${CLASSES.SEARCH_MENU_INPUT_WRAPPER} input`,
      );

    act(() => {
      searchInput?.blur();
    });

    expect(h.app.state.openSidebar).not.toBeNull();
    expect(searchInput?.matches(":focus")).toBe(false);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    expect(searchInput?.matches(":focus")).toBe(true);
  });

  it("should match text and cycle through matches on Enter", async () => {
    const scrollIntoViewMock = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    API.setElements([
      API.createElement({ type: "text", text: "test one" }),
      API.createElement({ type: "text", text: "test two" }),
    ]);

    expect(h.app.state.openSidebar).toBeNull();

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    expect(h.app.state.openSidebar).not.toBeNull();
    expect(h.app.state.openSidebar?.name).toBe(DEFAULT_SIDEBAR.name);
    expect(h.app.state.openSidebar?.tab).toBe(CANVAS_SEARCH_TAB);

    const searchInput = await querySearchInput();

    expect(searchInput.matches(":focus")).toBe(true);

    updateTextEditor(searchInput, "test");

    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(2);
      expect(h.app.state.searchMatches?.matches[0].focus).toBe(true);
    });

    Keyboard.keyPress(KEYS.ENTER, searchInput);
    expect(h.app.state.searchMatches?.matches[0].focus).toBe(false);
    expect(h.app.state.searchMatches?.matches[1].focus).toBe(true);

    Keyboard.keyPress(KEYS.ENTER, searchInput);
    expect(h.app.state.searchMatches?.matches[0].focus).toBe(true);
    expect(h.app.state.searchMatches?.matches[1].focus).toBe(false);
  });

  it("should match text split across multiple lines", async () => {
    const scrollIntoViewMock = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    API.setElements([
      API.createElement({
        type: "text",
        text: "",
      }),
    ]);

    API.updateElement(h.elements[0] as ExcalidrawTextElement, {
      text: "t\ne\ns\nt \nt\ne\nx\nt \ns\np\nli\nt \ni\nn\nt\no\nm\nu\nlt\ni\np\nl\ne \nli\nn\ne\ns",
      originalText: "test text split into multiple lines",
    });

    expect(h.app.state.openSidebar).toBeNull();

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    expect(h.app.state.openSidebar).not.toBeNull();
    expect(h.app.state.openSidebar?.name).toBe(DEFAULT_SIDEBAR.name);
    expect(h.app.state.openSidebar?.tab).toBe(CANVAS_SEARCH_TAB);

    const searchInput = await querySearchInput();

    expect(searchInput.matches(":focus")).toBe(true);

    updateTextEditor(searchInput, "test");

    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(1);
      expect(h.app.state.searchMatches?.matches[0]?.matchedLines?.length).toBe(
        4,
      );
    });

    updateTextEditor(searchInput, "ext spli");

    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(1);
      expect(h.app.state.searchMatches?.matches[0]?.matchedLines?.length).toBe(
        6,
      );
    });
  });

  it("should match frame names", async () => {
    const scrollIntoViewMock = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    API.setElements([
      API.createElement({
        type: "frame",
      }),
    ]);

    API.updateElement(h.elements[0] as ExcalidrawFrameLikeElement, {
      name: "Frame: name test for frame, yes, frame!",
    });

    expect(h.app.state.openSidebar).toBeNull();

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.F);
    });
    expect(h.app.state.openSidebar).not.toBeNull();
    expect(h.app.state.openSidebar?.name).toBe(DEFAULT_SIDEBAR.name);
    expect(h.app.state.openSidebar?.tab).toBe(CANVAS_SEARCH_TAB);

    const searchInput = await querySearchInput();

    expect(searchInput.matches(":focus")).toBe(true);

    updateTextEditor(searchInput, "frame");

    await waitFor(() => {
      expect(h.app.state.searchMatches?.matches.length).toBe(3);
    });
  });

  describe("image OCR search", () => {
    beforeEach(() => {
      clearOcrIndex();
      mockRecognize.mockReset();
    });

    it("should extract text from images, match words/phrases, and map coordinates", async () => {
      mockRecognize.mockResolvedValue({
        data: {
          blocks: [
            {
              paragraphs: [
                {
                  lines: [
                    {
                      words: [
                        {
                          text: "Hello",
                          bbox: { x0: 10, y0: 20, x1: 50, y1: 40 },
                        },
                        {
                          text: "Excalidraw",
                          bbox: { x0: 60, y0: 20, x1: 140, y1: 40 },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      });

      const fileId = "file-ocr-1" as FileId;
      h.app.addFiles([
        {
          id: fileId,
          dataURL: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" as any,
          mimeType: "image/png",
          created: Date.now(),
        },
      ]);

      API.setElements([
        API.createElement({
          type: "image",
          fileId,
          width: 200,
          height: 100,
          angle: 0.5 as any,
        }) as ExcalidrawImageElement,
      ]);

      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.F);
      });

      const searchInput = await querySearchInput();
      updateTextEditor(searchInput, "Hello Excalidraw");

      await waitFor(
        () => {
          expect(h.app.state.searchMatches?.matches.length).toBe(1);
        },
        { timeout: 3000 },
      );

      const match = h.app.state.searchMatches!.matches[0];
      expect(match.id).toBe(h.elements[0].id);
      expect(match.matchedLines.length).toBe(2);
      expect(match.matchedLines[0].showOnCanvas).toBe(true);
    });

    it("should handle multiple images, navigation, deletion, and OCR failures gracefully", async () => {
      mockRecognize
        .mockResolvedValueOnce({
          data: {
            blocks: [
              {
                paragraphs: [
                  {
                    lines: [
                      {
                        words: [
                          {
                            text: "Alpha",
                            bbox: { x0: 0, y0: 0, x1: 40, y1: 20 },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        })
        .mockRejectedValueOnce(new Error("OCR failed"));

      const file1 = "file-ocr-a" as FileId;
      const file2 = "file-ocr-b" as FileId;
      h.app.addFiles([
        {
          id: file1,
          dataURL: "data:image/png;base64,AAA" as any,
          mimeType: "image/png",
          created: Date.now(),
        },
        {
          id: file2,
          dataURL: "data:image/png;base64,BBB" as any,
          mimeType: "image/png",
          created: Date.now(),
        },
      ]);

      API.setElements([
        API.createElement({ type: "text", text: "Alpha native" }),
        API.createElement({
          type: "image",
          fileId: file1,
          width: 100,
          height: 100,
        }),
        API.createElement({
          type: "image",
          fileId: file2,
          width: 100,
          height: 100,
        }),
      ]);

      Keyboard.withModifierKeys({ ctrl: true }, () => {
        Keyboard.keyPress(KEYS.F);
      });

      const searchInput = await querySearchInput();
      updateTextEditor(searchInput, "Alpha");

      await waitFor(
        () => {
          expect(h.app.state.searchMatches?.matches.length).toBe(2);
        },
        { timeout: 3000 },
      );

      // Cycle with Enter
      Keyboard.keyPress(KEYS.ENTER, searchInput);
      expect(h.app.state.searchMatches?.matches[1].focus).toBe(true);

      // Delete the image element
      act(() => {
        API.setElements([
          h.elements[0],
          { ...h.elements[1], isDeleted: true },
          h.elements[2],
        ]);
      });
      await waitFor(
        () => {
          expect(h.app.state.searchMatches?.matches.length).toBe(1);
        },
        { timeout: 3000 },
      );
    });
  });
});
