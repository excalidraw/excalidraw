import { fireEvent, queryByTestId } from "@testing-library/react";

import {
  CODES,
  COLOR_PALETTE,
  DEFAULT_ELEMENT_BACKGROUND_PICKS,
  FREEDRAW_STROKE_WIDTH,
  FONT_FAMILY,
  STROKE_WIDTH,
} from "@excalidraw/common";
import { getStickyNoteLayout } from "@excalidraw/element";

import type {
  ExcalidrawStickyNoteElement,
  ExcalidrawTextElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { Keyboard, UI } from "../tests/helpers/ui";
import { render } from "../tests/test-utils";

describe("element locking", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  describe("properties when tool selected", () => {
    it("should show active background top picks", () => {
      UI.clickTool("rectangle");

      const color = DEFAULT_ELEMENT_BACKGROUND_PICKS[1];

      // just in case we change it in the future
      expect(color).not.toBe(COLOR_PALETTE.transparent);

      API.setAppState({
        currentItemBackgroundColor: color,
      });
      const activeColor = queryByTestId(
        document.body,
        `color-top-pick-${color}`,
      );
      expect(activeColor).toHaveClass("active");
    });

    it("should show fill style when background non-transparent", () => {
      UI.clickTool("rectangle");

      const color = DEFAULT_ELEMENT_BACKGROUND_PICKS[1];

      // just in case we change it in the future
      expect(color).not.toBe(COLOR_PALETTE.transparent);

      API.setAppState({
        currentItemBackgroundColor: color,
        currentItemFillStyle: "hachure",
      });
      const hachureFillButton = queryByTestId(document.body, `fill-hachure`);

      expect(hachureFillButton).toHaveClass("active");
      API.setAppState({
        currentItemFillStyle: "solid",
      });
      const solidFillStyle = queryByTestId(document.body, `fill-solid`);
      expect(solidFillStyle).toHaveClass("active");
    });

    it("should not show fill style when background transparent", () => {
      UI.clickTool("rectangle");

      API.setAppState({
        currentItemBackgroundColor: COLOR_PALETTE.transparent,
        currentItemFillStyle: "hachure",
      });
      const hachureFillButton = queryByTestId(document.body, `fill-hachure`);

      expect(hachureFillButton).toBe(null);
    });

    it("should not show fill style for sticky note tool", () => {
      UI.clickTool("stickynote");

      API.setAppState({
        currentItemBackgroundColor: DEFAULT_ELEMENT_BACKGROUND_PICKS[1],
        currentItemFillStyle: "hachure",
      });
      const hachureFillButton = queryByTestId(document.body, `fill-hachure`);

      expect(hachureFillButton).toBe(null);
    });

    it("should show horizontal text align for text tool", () => {
      UI.clickTool("text");

      API.setAppState({
        currentItemTextAlign: "right",
      });

      const centerTextAlign = queryByTestId(document.body, `align-right`);
      expect(centerTextAlign).toBeChecked();
    });
  });

  describe("properties when elements selected", () => {
    it("should show active styles when single element selected", () => {
      const rect = API.createElement({
        type: "rectangle",
        backgroundColor: "red",
        fillStyle: "cross-hatch",
      });
      API.setElements([rect]);
      API.setSelectedElements([rect]);

      const crossHatchButton = queryByTestId(document.body, `fill-cross-hatch`);
      expect(crossHatchButton).toHaveClass("active");
    });

    it("should not show fill style selected element's background is transparent", () => {
      const rect = API.createElement({
        type: "rectangle",
        backgroundColor: COLOR_PALETTE.transparent,
        fillStyle: "cross-hatch",
      });
      API.setElements([rect]);
      API.setSelectedElements([rect]);

      const crossHatchButton = queryByTestId(document.body, `fill-cross-hatch`);
      expect(crossHatchButton).toBe(null);
    });

    it("should not show fill style for selected sticky note", () => {
      const stickyNote = API.createElement({
        type: "stickynote",
        backgroundColor: DEFAULT_ELEMENT_BACKGROUND_PICKS[1],
        fillStyle: "hachure",
      });
      API.setElements([stickyNote]);
      API.setSelectedElements([stickyNote]);

      const hachureFillButton = queryByTestId(document.body, `fill-hachure`);
      expect(hachureFillButton).toBe(null);
    });

    it("should highlight common stroke width key across freedraw and non-freedraw elements", () => {
      const rect = API.createElement({
        type: "rectangle",
        strokeWidth: STROKE_WIDTH.medium,
      });
      const freedraw = API.createElement({
        type: "freedraw",
        strokeWidth: FREEDRAW_STROKE_WIDTH.medium,
      });
      API.setElements([rect, freedraw]);
      API.setSelectedElements([rect, freedraw]);

      expect(queryByTestId(document.body, `strokeWidth-medium`)).toBeChecked();
    });

    it("should apply stroke width by element type", () => {
      const rect = API.createElement({
        type: "rectangle",
        strokeWidth: STROKE_WIDTH.thin,
      });
      const freedraw = API.createElement({
        type: "freedraw",
        strokeWidth: FREEDRAW_STROKE_WIDTH.thin,
      });
      API.setElements([rect, freedraw]);
      API.setSelectedElements([rect, freedraw]);

      const boldStrokeWidthButton = queryByTestId(
        document.body,
        `strokeWidth-bold`,
      );
      expect(boldStrokeWidthButton).not.toBe(null);
      fireEvent.click(boldStrokeWidthButton!);

      const selectedElements = API.getSelectedElements();
      const selectedRect = selectedElements.find(
        (element) => element.type === "rectangle",
      );
      const selectedFreedraw = selectedElements.find(
        (element) => element.type === "freedraw",
      );

      expect(selectedRect?.strokeWidth).toBe(STROKE_WIDTH.bold);
      expect(selectedFreedraw?.strokeWidth).toBe(FREEDRAW_STROKE_WIDTH.bold);
    });

    it("should not highlight any stroke width button if no common style", () => {
      const rect1 = API.createElement({
        type: "rectangle",
        strokeWidth: STROKE_WIDTH.thin,
      });
      const rect2 = API.createElement({
        type: "rectangle",
        strokeWidth: STROKE_WIDTH.medium,
      });
      API.setElements([rect1, rect2]);
      API.setSelectedElements([rect1, rect2]);

      expect(queryByTestId(document.body, `strokeWidth-thin`)).not.toBe(null);
      expect(
        queryByTestId(document.body, `strokeWidth-thin`),
      ).not.toBeChecked();
      expect(
        queryByTestId(document.body, `strokeWidth-medium`),
      ).not.toBeChecked();
      expect(
        queryByTestId(document.body, `strokeWidth-bold`),
      ).not.toBeChecked();
    });

    it("should show properties of different element types when selected", () => {
      const rect = API.createElement({
        type: "rectangle",
        strokeWidth: STROKE_WIDTH.medium,
      });
      const text = API.createElement({
        type: "text",
        fontFamily: FONT_FAMILY["Comic Shanns"],
      });
      API.setElements([rect, text]);
      API.setSelectedElements([rect, text]);

      expect(queryByTestId(document.body, `strokeWidth-medium`)).toBeChecked();
      expect(queryByTestId(document.body, `font-family-code`)).toHaveClass(
        "active",
      );
    });
  });
});

describe("bullet list and checklist actions", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("exposes accessible list controls only for text and bound-text selections", () => {
    const rect = API.createElement({ type: "rectangle" });
    API.setElements([rect]);
    API.setSelectedElements([rect]);

    expect(queryByTestId(document.body, "toggle-bullet-list")).toBeNull();
    expect(queryByTestId(document.body, "toggle-checklist")).toBeNull();

    const text = API.createElement({ type: "text", text: "Hello" });
    API.setElements([rect, text]);
    API.setSelectedElements([text]);

    const bulletBtn = queryByTestId(document.body, "toggle-bullet-list");
    const checklistBtn = queryByTestId(document.body, "toggle-checklist");
    expect(bulletBtn).toHaveAttribute("aria-label", "Bullet list");
    expect(checklistBtn).toHaveAttribute("aria-label", "Checklist");
    expect(bulletBtn).toHaveAttribute("aria-pressed", "false");
    expect(checklistBtn).toHaveAttribute("aria-pressed", "false");
  });

  it("toggles bullet and checklist formatting on selected text elements and supports undo/redo", () => {
    const text1 = API.createElement({
      type: "text",
      text: "alpha\nbeta",
    });
    const text2 = API.createElement({
      type: "text",
      text: "• gamma",
    });
    API.setElements([text1, text2]);
    API.setSelectedElements([text1, text2]);

    // Mixed selection -> formats all into bullets first
    fireEvent.click(queryByTestId(document.body, "toggle-bullet-list")!);
    expect(
      API.getSelectedElements().map(
        (el) => (el as ExcalidrawTextElement).originalText,
      ),
    ).toEqual(["• alpha\n• beta", "• gamma"]);
    expect(queryByTestId(document.body, "toggle-bullet-list")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Switch to checklist via keyboard shortcut Ctrl/Cmd+Shift+9
    fireEvent.keyDown(document, {
      code: CODES.NINE,
      ctrlKey: true,
      shiftKey: true,
    });
    expect(
      API.getSelectedElements().map(
        (el) => (el as ExcalidrawTextElement).originalText,
      ),
    ).toEqual(["[ ] alpha\n[ ] beta", "[ ] gamma"]);
    expect(queryByTestId(document.body, "toggle-checklist")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Clicking checklist again removes checklist formatting
    fireEvent.click(queryByTestId(document.body, "toggle-checklist")!);
    expect(
      API.getSelectedElements().map(
        (el) => (el as ExcalidrawTextElement).originalText,
      ),
    ).toEqual(["alpha\nbeta", "gamma"]);

    Keyboard.undo();
    expect(
      API.getSelectedElements().map(
        (el) => (el as ExcalidrawTextElement).originalText,
      ),
    ).toEqual(["[ ] alpha\n[ ] beta", "[ ] gamma"]);

    Keyboard.redo();
    expect(
      API.getSelectedElements().map(
        (el) => (el as ExcalidrawTextElement).originalText,
      ),
    ).toEqual(["alpha\nbeta", "gamma"]);
  });

  it("updates bound rectangle text and sticky-note layout when list actions run", () => {
    const rect = API.createElement({
      type: "rectangle",
      id: "bound-rect",
      width: 160,
      height: 100,
      boundElements: [{ id: "bound-label", type: "text" }],
    });
    const boundLabel = API.createElement({
      type: "text",
      id: "bound-label",
      text: "line 1\nline 2",
      containerId: rect.id,
    });

    const note = API.createElement({
      type: "stickynote",
      id: "sticky-1",
      x: 300,
      y: 100,
      width: 200,
      height: 200,
      baseHeight: 200,
      boundElements: [{ id: "sticky-label", type: "text" }],
    }) as NonDeleted<ExcalidrawStickyNoteElement>;
    const stickyLabel = API.createElement({
      type: "text",
      id: "sticky-label",
      text: "task 1\ntask 2",
      containerId: note.id,
    });

    API.setElements([rect, boundLabel, note, stickyLabel]);
    API.setSelectedElements([rect, note]);

    fireEvent.keyDown(document, {
      code: CODES.EIGHT,
      ctrlKey: true,
      shiftKey: true,
    });

    const updatedBoundLabel = window.h.elements.find(
      (el) => el.id === boundLabel.id,
    ) as ExcalidrawTextElement;
    const updatedStickyLabel = window.h.elements.find(
      (el) => el.id === stickyLabel.id,
    ) as ExcalidrawTextElement;
    const updatedNote = window.h.elements.find(
      (el) => el.id === note.id,
    ) as ExcalidrawStickyNoteElement;

    expect(updatedBoundLabel.originalText).toBe("• line 1\n• line 2");
    expect(updatedStickyLabel.originalText).toBe("• task 1\n• task 2");
    const expectedLayout = getStickyNoteLayout(updatedNote, updatedStickyLabel);
    expect(updatedStickyLabel.text).toBe(expectedLayout.text?.text);
  });
});
