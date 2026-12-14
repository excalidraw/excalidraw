import React from "react";

import { CURSOR_TYPE, FONT_FAMILY, KEYS } from "@excalidraw/common";
import { redrawTextBoundingBox, TEXT_LINK_COLOR } from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";
import { pointFrom, pointRotateRads } from "@excalidraw/math";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
  NonDeleted,
  TextStyles,
} from "@excalidraw/element/types";
import type { GlobalPoint, Radians } from "@excalidraw/math";

import { Excalidraw } from "../../index";
import { editorJotaiStore, textLinkEditorAtom } from "../../editor-jotai";
import { readDomText } from "../../wysiwyg/surfaces/domOffsets";
import { findTextEditorSurface } from "../../wysiwyg/surfaces/types";
import { setTextEditorMode } from "../../wysiwyg/textEditorMode";
import { API } from "../helpers/api";
import { Keyboard, Pointer } from "../helpers/ui";
import {
  act,
  fireEvent,
  GlobalTestState,
  render,
  waitFor,
} from "../test-utils";

import type { ExcalidrawProps } from "../../types";
import type { TextEditorSurface } from "../../wysiwyg/surfaces/types";
import type { MockInstance } from "vitest";

const { h } = window;

const mouse = new Pointer("mouse");

const fontSize = 20;
const fontFamily = FONT_FAMILY.Excalifont;
// (in tests: 10px a character, whatever the font; a line is 25px)

const LINK = "https://example.com/docs";

const getElement = <T extends ExcalidrawElement = ExcalidrawTextElement>(
  id: string,
) => h.app.scene.getElement(id) as NonDeleted<T>;

/** a free text at (100, 100), measured as tests measure it */
const createText = (
  text: string,
  opts: { textStyles?: TextStyles; angle?: number } = {},
) => {
  const lines = text.split("\n");
  return API.createElement({
    type: "text",
    text,
    fontSize,
    fontFamily,
    x: 100,
    y: 100,
    width: Math.max(...lines.map((line) => line.length)) * 10,
    height: lines.length * 25,
    ...opts,
  }) as NonDeleted<ExcalidrawTextElement>;
};

/** sets the scene (captured, as undo's baseline) and the selection */
const setScene = (
  elements: ExcalidrawElement[],
  selected: ExcalidrawElement[] = [],
) => {
  API.updateScene({
    elements,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  API.setSelectedElements(selected as NonDeleted<ExcalidrawElement>[]);
};

/** the scene point `(x, y)` of `text`'s own (unrotated) box */
const toScene = (
  text: ExcalidrawTextElement,
  x: number,
  y: number,
): [number, number] => {
  const [sceneX, sceneY] = pointRotateRads(
    pointFrom<GlobalPoint>(text.x + x, text.y + y),
    pointFrom<GlobalPoint>(text.x + text.width / 2, text.y + text.height / 2),
    text.angle as Radians,
  );
  return [sceneX, sceneY];
};

const ctrlClickAt = (x: number, y: number) =>
  Keyboard.withModifierKeys({ ctrl: true }, () => {
    mouse.clickAt(x, y);
  });

const getLinkButton = () =>
  document.querySelector<HTMLButtonElement>(`[data-testid="textStyle-link"]`);

const getLinkEditor = () =>
  document.querySelector<HTMLElement>(`[data-testid="text-link-editor"]`);

const getLinkInput = () => getLinkEditor()!.querySelector("input")!;

/** types `value` into the open link editor and presses Enter */
const submitLink = (value: string) => {
  const input = getLinkInput();
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: KEYS.ENTER });
};

/** a stand-in for the window `window.open` opens */
const mockWindowOpen = () => {
  const opened = { opener: {} as unknown, location: "" as unknown };
  const spy = vi
    .spyOn(window, "open")
    .mockReturnValue(opened as unknown as Window);
  return { spy, opened };
};

describe("text links on the canvas", () => {
  let windowOpen: ReturnType<typeof mockWindowOpen>;
  const onLinkOpen = vi.fn<NonNullable<ExcalidrawProps["onLinkOpen"]>>();

  beforeEach(async () => {
    onLinkOpen.mockReset();
    windowOpen = mockWindowOpen();
    await render(
      <Excalidraw handleKeyboardGlobally={true} onLinkOpen={onLinkOpen} />,
    );
    mouse.reset();
  });

  afterEach(() => {
    (windowOpen.spy as MockInstance).mockRestore();
  });

  // "see docs now": "docs" is 40-80 on the line 0-25
  const createLinkedText = (link = LINK) =>
    createText("see docs now", {
      textStyles: [{ start: 4, end: 8, link }],
    });

  it("opens a link run on a Cmd/Ctrl+click, in a new tab without an opener", () => {
    const text = createLinkedText();
    setScene([text]);
    ctrlClickAt(text.x + 50, text.y + 12);

    expect(onLinkOpen).toHaveBeenCalledTimes(1);
    expect(onLinkOpen.mock.calls[0][0]).toMatchObject({
      id: text.id,
      link: LINK,
    });
    expect(windowOpen.spy).toHaveBeenCalledWith(undefined, "_blank");
    expect(windowOpen.opened.opener).toBe(null);
    expect(windowOpen.opened.location).toBe(LINK);
    // what a Cmd/Ctrl+click does anywhere on the text: it's selected, not
    // edited (D29)
    expect(h.state.selectedElementIds).toEqual({ [text.id]: true });
    expect(h.state.editingTextElement).toBe(null);
  });

  describe("leaves Cmd/Ctrl's deep selection to a press on a link (D29)", () => {
    // "see docs now" and a rectangle, grouped
    const createGroup = () => {
      const text = { ...createLinkedText(), groupIds: ["g"] };
      const rect = API.createElement({
        type: "rectangle",
        x: 100,
        y: 200,
        width: 100,
        height: 50,
        groupIds: ["g"],
      });
      setScene([text, rect]);
      return { text, rect };
    };

    it("deep selects the text on a Cmd/Ctrl+click, which opens the link", () => {
      const { text } = createGroup();
      ctrlClickAt(text.x + 50, text.y + 12);
      expect(h.state.selectedElementIds).toEqual({ [text.id]: true });
      expect(h.state.selectedGroupIds).toEqual({});
      expect(windowOpen.spy).toHaveBeenCalledTimes(1);
    });

    it("does on a Cmd/Ctrl+drag what it does off the link, opening nothing", () => {
      const dragFrom = (x: number) => {
        const { text, rect } = createGroup();
        Keyboard.withModifierKeys({ ctrl: true }, () => {
          mouse.downAt(text.x + x, text.y + 12);
          mouse.moveTo(text.x + x + 30, text.y + 160);
          mouse.upAt();
        });
        const moved = (element: ExcalidrawElement) => [
          getElement(element.id).x - element.x,
          getElement(element.id).y - element.y,
        ];
        return {
          selected: [text, rect]
            .filter(({ id }) => h.state.selectedElementIds[id])
            .map(({ type }) => type),
          text: moved(text),
          rect: moved(rect),
        };
      };
      const offLink = dragFrom(20);
      mouse.reset();
      const onLink = dragFrom(50);
      expect(windowOpen.spy).not.toHaveBeenCalled();
      expect(offLink.selected.length).toBeGreaterThan(0);
      expect(onLink).toEqual(offLink);
    });
  });

  it("opens only a link to this origin in this tab, not one that contains it", () => {
    const { origin } = window.location;
    const text = createLinkedText(`https://evil.example/?${origin}`);
    setScene([text]);
    ctrlClickAt(text.x + 50, text.y + 12);
    expect(windowOpen.spy).toHaveBeenLastCalledWith(undefined, "_blank");

    const local = createLinkedText(`${origin}/#room=1`);
    setScene([local]);
    ctrlClickAt(local.x + 50, local.y + 12);
    expect(windowOpen.spy).toHaveBeenLastCalledWith(undefined, "_self");
  });

  it("opens only the text link, not also the element's own link (view mode)", () => {
    const text = {
      ...createLinkedText(),
      link: "https://element.example.com",
    };
    setScene([text]);
    act(() => {
      h.setState({ viewModeEnabled: true });
    });
    // (a hover first, as a mouse gives: it finds the element's link)
    mouse.moveTo(text.x + 50, text.y + 12);
    ctrlClickAt(text.x + 50, text.y + 12);
    expect(onLinkOpen.mock.calls.map(([element]) => element.link)).toEqual([
      LINK,
    ]);
    expect(windowOpen.spy).toHaveBeenCalledTimes(1);

    // a plain click still opens the element's link there
    mouse.moveTo(text.x + 52, text.y + 12);
    mouse.clickAt(text.x + 52, text.y + 12);
    expect(onLinkOpen.mock.calls.map(([element]) => element.link)).toEqual([
      LINK,
      "https://element.example.com",
    ]);
  });

  it("lets the host's onLinkOpen prevent it", async () => {
    onLinkOpen.mockImplementation((_, event) => event.preventDefault());
    const text = createLinkedText();
    setScene([text]);
    ctrlClickAt(text.x + 50, text.y + 12);
    expect(onLinkOpen).toHaveBeenCalledTimes(1);
    expect(windowOpen.spy).not.toHaveBeenCalled();
  });

  it("doesn't open it on a plain click, which selects the text", () => {
    const text = createLinkedText();
    setScene([text]);
    mouse.clickAt(text.x + 50, text.y + 12);
    expect(onLinkOpen).not.toHaveBeenCalled();
    expect(windowOpen.spy).not.toHaveBeenCalled();
    expect(h.state.selectedElementIds).toEqual({ [text.id]: true });
  });

  it("doesn't open anything off the link, nor a link that isn't http(s) or mailto", () => {
    const text = createText("see docs now", {
      textStyles: [{ start: 4, end: 8, link: "ftp://example.com" }],
    });
    setScene([text]);
    ctrlClickAt(text.x + 20, text.y + 12);
    ctrlClickAt(text.x + 50, text.y + 12);
    expect(onLinkOpen).not.toHaveBeenCalled();
    expect(windowOpen.spy).not.toHaveBeenCalled();
  });

  it("opens on the release, and not when the press drags off", () => {
    const text = createLinkedText();
    setScene([text]);
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.downAt(text.x + 50, text.y + 12);
    });
    expect(windowOpen.spy).not.toHaveBeenCalled();
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.upAt();
    });
    expect(windowOpen.spy).toHaveBeenCalledTimes(1);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.downAt(text.x + 50, text.y + 12);
      mouse.moveTo(text.x + 50, text.y + 80);
      mouse.upAt();
    });
    expect(windowOpen.spy).toHaveBeenCalledTimes(1);
  });

  it("hit-tests a rotated text in its own axes", () => {
    const text = createText("see docs now", {
      textStyles: [{ start: 4, end: 8, link: LINK }],
      angle: Math.PI / 2,
    });
    setScene([text]);
    // where "docs" would be unrotated is "see " now
    ctrlClickAt(...toScene(text, 20, 12));
    expect(windowOpen.spy).not.toHaveBeenCalled();
    ctrlClickAt(...toScene(text, 50, 12));
    expect(windowOpen.spy).toHaveBeenCalledTimes(1);
  });

  it("opens a container label's link", () => {
    const container = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 200,
      height: 100,
      boundElements: [{ type: "text", id: "label" }],
    });
    const label = API.createElement({
      type: "text",
      id: "label",
      text: "docs",
      fontSize,
      fontFamily,
      containerId: container.id,
      textAlign: "center",
      verticalAlign: "middle",
      textStyles: [{ start: 0, end: 4, link: LINK }],
    }) as NonDeleted<ExcalidrawTextElement>;
    setScene([container, label]);
    act(() => {
      redrawTextBoundingBox(
        getElement(label.id),
        getElement(container.id),
        h.app.scene,
      );
    });
    const placed = getElement(label.id);
    ctrlClickAt(placed.x + 15, placed.y + 12);
    expect(onLinkOpen.mock.calls[0][0]).toMatchObject({
      id: label.id,
      link: LINK,
    });
  });

  it("doesn't edit the text on a Cmd/Ctrl double-click on a link", () => {
    const text = createLinkedText();
    setScene([text]);
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.doubleClickAt(text.x + 50, text.y + 12);
    });
    expect(h.state.editingTextElement).toBe(null);
  });

  it("shows the link's URL on hover, and a hand with Cmd/Ctrl held", async () => {
    const text = createLinkedText();
    setScene([text]);
    const canvas = GlobalTestState.interactiveCanvas;

    mouse.moveTo(text.x + 50, text.y + 12);
    await waitFor(() =>
      expect(
        document.querySelector(".excalidraw-tooltip--visible")?.textContent,
      ).toBe(LINK),
    );
    expect(canvas.style.cursor).not.toBe(CURSOR_TYPE.POINTER);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      mouse.moveTo(text.x + 52, text.y + 12);
    });
    expect(canvas.style.cursor).toBe(CURSOR_TYPE.POINTER);

    // off the link
    mouse.moveTo(text.x + 20, text.y + 12);
    expect(document.querySelector(".excalidraw-tooltip--visible")).toBe(null);
  });

  it("leaves Cmd/Ctrl+K on the canvas to the element link", () => {
    const text = createLinkedText();
    setScene([text], [text]);
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.K);
    });
    expect(h.state.showHyperlinkPopup).toBe("editor");
    expect(getLinkEditor()).toBe(null);
  });
});

describe("the link action on selected texts", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    mouse.reset();
  });

  afterEach(() => {
    act(() => {
      editorJotaiStore.set(textLinkEditorAtom, null);
    });
  });

  it("links all of every selected text from the panel, as one history entry", () => {
    const a = createText("alpha");
    const b = createText("beta");
    setScene([a, b], [a, b]);
    const undoSteps = h.history.undoStack.length;
    const button = getLinkButton()!;
    expect(button.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(button);
    expect(document.activeElement).toBe(getLinkInput());
    submitLink(LINK);

    expect(getLinkEditor()).toBe(null);
    expect(getElement(a.id).textStyles).toEqual([
      { start: 0, end: 5, link: LINK },
    ]);
    expect(getElement(b.id).textStyles).toEqual([
      { start: 0, end: 4, link: LINK },
    ]);
    // a paint key: nothing is re-measured
    expect(getElement(a.id).width).toBe(a.width);
    expect(h.history.undoStack.length).toBe(undoSteps + 1);
    expect(getLinkButton()!.getAttribute("aria-pressed")).toBe("true");

    Keyboard.undo();
    expect(getElement(a.id).textStyles ?? null).toBe(null);
  });

  it("adds a scheme to a bare address", () => {
    const text = createText("site");
    setScene([text], [text]);
    fireEvent.click(getLinkButton()!);
    submitLink("example.com/a");
    expect(getElement(text.id).textStyles).toEqual([
      { start: 0, end: 4, link: "https://example.com/a" },
    ]);

    fireEvent.click(getLinkButton()!);
    expect(getLinkInput().value).toBe("https://example.com/a");
    submitLink("name@example.com");
    expect(getElement(text.id).textStyles).toEqual([
      { start: 0, end: 4, link: "mailto:name@example.com" },
    ]);
  });

  it("refuses a link that isn't http(s) or mailto, staying open", () => {
    const text = createText("site");
    setScene([text], [text]);
    fireEvent.click(getLinkButton()!);
    for (const link of [
      // eslint-disable-next-line no-script-url
      "javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "ftp://example.com",
    ]) {
      submitLink(link);
      expect(getLinkEditor()).not.toBe(null);
      expect(getLinkInput().getAttribute("aria-invalid")).toBe("true");
      expect(getLinkEditor()!.querySelector("[role=alert]")).not.toBe(null);
    }
    expect("textStyles" in getElement(text.id)).toBe(false);

    // Escape cancels
    fireEvent.keyDown(getLinkInput(), { key: KEYS.ESCAPE });
    expect(getLinkEditor()).toBe(null);
    expect("textStyles" in getElement(text.id)).toBe(false);
  });

  it("removes a link with the trash button, or by emptying it", () => {
    const text = createText("site", {
      textStyles: [{ start: 0, end: 4, link: LINK, bold: true }],
    });
    setScene([text], [text]);
    fireEvent.click(getLinkButton()!);
    expect(getLinkInput().value).toBe(LINK);
    fireEvent.click(
      getLinkEditor()!.querySelector(".excalidraw-hyperlinkContainer--remove")!,
    );
    expect(getLinkEditor()).toBe(null);
    expect(getElement(text.id).textStyles).toEqual([
      { start: 0, end: 4, bold: true },
    ]);

    API.updateElement(getElement(text.id), {
      textStyles: [{ start: 0, end: 4, link: LINK }],
    });
    fireEvent.click(getLinkButton()!);
    submitLink("");
    expect(getElement(text.id).textStyles).toBe(null);
  });

  it("removes the links of a partly linked text", () => {
    const text = createText("see docs now", {
      textStyles: [{ start: 4, end: 8, link: LINK, bold: true }],
    });
    const plain = createText("plain");
    setScene([text, plain], [text, plain]);
    fireEvent.click(getLinkButton()!);
    // (mixed: no one link to show)
    expect(getLinkInput().value).toBe("");
    fireEvent.click(
      getLinkEditor()!.querySelector(".excalidraw-hyperlinkContainer--remove")!,
    );
    expect(getElement(text.id).textStyles).toEqual([
      { start: 4, end: 8, bold: true },
    ]);

    API.updateElement(getElement(text.id), {
      textStyles: [{ start: 4, end: 8, link: LINK }],
    });
    fireEvent.click(getLinkButton()!);
    submitLink("");
    expect(getElement(text.id).textStyles).toBe(null);
  });

  it("shows no trash button when nothing is linked", () => {
    const text = createText("site");
    setScene([text], [text]);
    fireEvent.click(getLinkButton()!);
    expect(
      getLinkEditor()!.querySelector(".excalidraw-hyperlinkContainer--remove"),
    ).toBe(null);
  });

  it("closes when the focus leaves it, changing nothing", () => {
    const text = createText("site");
    setScene([text], [text]);
    fireEvent.click(getLinkButton()!);
    fireEvent.change(getLinkInput(), { target: { value: LINK } });
    act(() => {
      getLinkInput().blur();
    });
    expect(getLinkEditor()).toBe(null);
    expect("textStyles" in getElement(text.id)).toBe(false);
  });
});

describe.each(["textarea", "rich"] as const)(
  "the link action while editing (%s surface)",
  (mode) => {
    const openEditor = async (element: NonDeleted<ExcalidrawTextElement>) => {
      setScene([element], [element]);
      Keyboard.keyPress(KEYS.ENTER);
      await waitFor(() =>
        expect(findTextEditorSurface(document)).not.toBe(null),
      );
      const surface = findTextEditorSurface(document)!;
      await waitFor(() => expect(document.activeElement).toBe(surface.el));
      return surface;
    };

    const select = (surface: TextEditorSurface, start: number, end = start) => {
      act(() => {
        surface.setSelection(start, end, "none");
      });
    };

    /** Cmd/Ctrl+K in the editor; whether it was prevented */
    const pressLinkShortcut = (surface: TextEditorSurface) =>
      !fireEvent.keyDown(surface.el, { key: KEYS.K, ctrlKey: true });

    const beforeInput = (surface: TextEditorSurface, data: string) => {
      const event = new InputEvent("beforeinput", {
        inputType: "insertText",
        data,
        cancelable: true,
        bubbles: true,
      });
      Object.defineProperty(event, "getTargetRanges", { value: () => [] });
      act(() => {
        surface.el.dispatchEvent(event);
      });
    };

    /** typing, as each surface gets it */
    const type = (surface: TextEditorSurface, text: string) => {
      if (surface.kind === "rich") {
        for (const char of text) {
          beforeInput(surface, char);
        }
        return;
      }
      const { start, end } = surface.getSelection();
      const value = surface.getValue();
      act(() => {
        surface.setValue(`${value.slice(0, start)}${text}${value.slice(end)}`, {
          start: start + text.length,
          end: start + text.length,
          direction: "none",
        });
        surface.el.dispatchEvent(new Event("input"));
      });
    };

    const submit = async (surface: TextEditorSurface) => {
      act(() => {
        Keyboard.keyDown(KEYS.ESCAPE, surface.el);
      });
      await waitFor(() => expect(h.state.editingTextElement).toBe(null));
    };

    beforeEach(async () => {
      setTextEditorMode(mode);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    afterEach(() => {
      setTextEditorMode("textarea");
      act(() => {
        editorJotaiStore.set(textLinkEditorAtom, null);
      });
    });

    it("links the selection on Cmd/Ctrl+K, still editing, as one history entry", async () => {
      const text = createText("see docs now");
      const surface = await openEditor(text);
      const undoSteps = h.history.undoStack.length;
      select(surface, 4, 8);

      expect(pressLinkShortcut(surface)).toBe(true);
      expect(document.activeElement).toBe(getLinkInput());
      // the edit goes on meanwhile
      expect(h.state.editingTextElement?.id).toBe(text.id);
      expect(getLinkButton()!.getAttribute("aria-pressed")).toBe("false");

      submitLink(LINK);
      expect(getLinkEditor()).toBe(null);
      expect(h.app.text.textEditorSession!.textStyles).toEqual([
        { start: 4, end: 8, link: LINK },
      ]);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 4, end: 8, link: LINK },
      ]);
      // back in the editor, with the range selected
      await waitFor(() => expect(document.activeElement).toBe(surface.el));
      expect(surface.getSelection()).toMatchObject({ start: 4, end: 8 });
      expect(h.state.editingTextElement?.id).toBe(text.id);
      expect(getLinkButton()!.getAttribute("aria-pressed")).toBe("true");

      await submit(surface);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 4, end: 8, link: LINK },
      ]);
      expect(h.history.undoStack.length).toBe(undoSteps + 1);
      Keyboard.undo();
      expect(getElement(text.id).textStyles ?? null).toBe(null);
    });

    it("edits the whole link at a caret in it, and removes it", async () => {
      const text = createText("see docs now", {
        textStyles: [
          { start: 4, end: 6, link: LINK },
          { start: 6, end: 8, link: LINK, bold: true },
        ],
      });
      const surface = await openEditor(text);
      select(surface, 5);
      pressLinkShortcut(surface);
      expect(getLinkInput().value).toBe(LINK);
      expect(editorJotaiStore.get(textLinkEditorAtom)?.editing).toMatchObject({
        start: 4,
        end: 8,
      });

      fireEvent.click(
        getLinkEditor()!.querySelector(
          ".excalidraw-hyperlinkContainer--remove",
        )!,
      );
      expect(getElement(text.id).textStyles).toEqual([
        { start: 6, end: 8, bold: true },
      ]);
      expect(h.state.editingTextElement?.id).toBe(text.id);
    });

    it("removes the link from a partly linked selection", async () => {
      const text = createText("see docs now", {
        textStyles: [{ start: 4, end: 8, link: LINK }],
      });
      const surface = await openEditor(text);
      select(surface, 0, 8);
      pressLinkShortcut(surface);
      expect(getLinkInput().value).toBe("");
      fireEvent.click(
        getLinkEditor()!.querySelector(
          ".excalidraw-hyperlinkContainer--remove",
        )!,
      );
      expect(h.app.text.textEditorSession!.textStyles ?? null).toBe(null);
      expect(getElement(text.id).textStyles ?? null).toBe(null);

      // an emptied input unlinks too
      act(() => {
        h.app.text.textEditorSession!.setLink(4, 8, LINK);
      });
      await waitFor(() => expect(document.activeElement).toBe(surface.el));
      select(surface, 2, 6);
      pressLinkShortcut(surface);
      submitLink("");
      expect(h.app.text.textEditorSession!.textStyles).toEqual([
        { start: 6, end: 8, link: LINK },
      ]);
    });

    it("links the word at a caret outside any link", async () => {
      const text = createText("see docs now");
      const surface = await openEditor(text);
      select(surface, 6);
      pressLinkShortcut(surface);
      submitLink("example.com");
      expect(getElement(text.id).textStyles).toEqual([
        { start: 4, end: 8, link: "https://example.com" },
      ]);
    });

    it("cancels on Escape, still editing", async () => {
      const text = createText("see docs now");
      const surface = await openEditor(text);
      select(surface, 4, 8);
      pressLinkShortcut(surface);
      fireEvent.change(getLinkInput(), { target: { value: LINK } });
      fireEvent.keyDown(getLinkInput(), { key: KEYS.ESCAPE });
      expect(getLinkEditor()).toBe(null);
      expect(h.state.editingTextElement?.id).toBe(text.id);
      await waitFor(() => expect(document.activeElement).toBe(surface.el));
      expect("textStyles" in getElement(text.id)).toBe(false);
    });

    it("opens from the panel button over the selection", async () => {
      const text = createText("see docs now");
      const surface = await openEditor(text);
      select(surface, 0, 3);
      fireEvent.click(getLinkButton()!);
      submitLink(LINK);
      expect(getElement(text.id).textStyles).toEqual([
        { start: 0, end: 3, link: LINK },
      ]);
    });

    it("never extends a link by typing at its end", async () => {
      const text = createText("see docs", {
        textStyles: [{ start: 4, end: 8, link: LINK, bold: true }],
      });
      const surface = await openEditor(text);
      select(surface, 8);
      type(surface, "!");
      expect(h.app.text.textEditorSession!.text).toBe("see docs!");
      // the link ends where it did; the rest of its style carries on
      expect(getElement(text.id).textStyles).toEqual([
        { start: 4, end: 8, link: LINK, bold: true },
        { start: 8, end: 9, bold: true },
      ]);
      // inside it, typing joins it
      select(surface, 6);
      type(surface, "x");
      expect(getElement(text.id).textStyles).toEqual([
        { start: 4, end: 9, link: LINK, bold: true },
        { start: 9, end: 10, bold: true },
      ]);
    });
  },
);

describe("links in the rich editor", () => {
  let windowOpen: ReturnType<typeof mockWindowOpen>;

  beforeEach(async () => {
    windowOpen = mockWindowOpen();
    setTextEditorMode("rich");
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(() => {
    setTextEditorMode("textarea");
    (windowOpen.spy as MockInstance).mockRestore();
  });

  const openEditor = async (element: NonDeleted<ExcalidrawTextElement>) => {
    setScene([element], [element]);
    Keyboard.keyPress(KEYS.ENTER);
    await waitFor(() => expect(findTextEditorSurface(document)).not.toBe(null));
    const surface = findTextEditorSurface(document)!;
    await waitFor(() => expect(document.activeElement).toBe(surface.el));
    return surface;
  };

  const pressAt = (
    surface: TextEditorSurface,
    text: ExcalidrawTextElement,
    x: number,
    y: number,
    ctrlKey: boolean,
  ) => {
    const [clientX, clientY] = toScene(text, x, y);
    return fireEvent.mouseDown(surface.el, {
      clientX,
      clientY,
      button: 0,
      ctrlKey,
    });
  };

  it("draws a link in the link color, underlined, with its URL as a title", async () => {
    const text = createText("see docs now", {
      textStyles: [{ start: 4, end: 8, link: LINK }],
    });
    const surface = await openEditor(text);
    const spans = [...surface.el.querySelectorAll("span")];
    const link = spans.find((span) => span.textContent === "docs")!;
    expect(link.title).toBe(LINK);
    expect(link.style.color).toBe("rgb(25, 113, 194)");
    expect(TEXT_LINK_COLOR).toBe("#1971c2");
    expect(link.style.textDecorationLine).toBe("underline");
    const plain = spans.find((span) => span.textContent === "see ")!;
    expect(plain.title).toBe("");
    expect(plain.style.textDecorationLine).toBe("");
    expect(readDomText(surface.el)).toBe("see docs now");
  });

  it("opens a link on a Cmd/Ctrl+click, the caret staying", async () => {
    const text = createText("see docs now", {
      textStyles: [{ start: 4, end: 8, link: LINK }],
    });
    const surface = await openEditor(text);
    act(() => {
      surface.setSelection(1, 1, "none");
    });

    // a plain click places the caret, as the browser does
    expect(pressAt(surface, text, 50, 12, false)).toBe(true);
    expect(windowOpen.spy).not.toHaveBeenCalled();

    expect(pressAt(surface, text, 50, 12, true)).toBe(false);
    expect(windowOpen.spy).toHaveBeenCalledWith(undefined, "_blank");
    expect(windowOpen.opened.location).toBe(LINK);
    expect(surface.getSelection()).toMatchObject({ start: 1, end: 1 });
    expect(h.state.editingTextElement?.id).toBe(text.id);

    // off the link: left to the browser
    expect(pressAt(surface, text, 20, 12, true)).toBe(true);
    expect(windowOpen.spy).toHaveBeenCalledTimes(1);
  });
});
