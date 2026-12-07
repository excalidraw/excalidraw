import React from "react";
import { vi } from "vitest";

import {
  KEYS,
  STROKE_WIDTH,
  TOUCH_CTX_MENU_TIMEOUT,
  reseed,
} from "@excalidraw/common";

import { setDateTimeForTests } from "@excalidraw/common";

import { copiedStyles } from "../actions/actionStyles";
import { Excalidraw } from "../index";
import * as StaticScene from "../renderer/staticScene";

import { API } from "./helpers/api";
import { UI, Pointer, Keyboard } from "./helpers/ui";
import {
  render,
  fireEvent,
  mockBoundingClientRect,
  restoreOriginalGetBoundingClientRect,
  screen,
  queryByText,
  queryAllByText,
  waitFor,
  togglePopover,
  unmountComponent,
  checkpointHistory,
  act,
} from "./test-utils";
import { GlobalTestState } from "./test-utils";

import type { ShortcutName } from "../actions/shortcuts";
import type { ActionName } from "../actions/types";
import type { ExcalidrawImperativeAPI } from "../types";

const checkpoint = (name: string) => {
  expect(renderStaticScene.mock.calls.length).toMatchSnapshot(
    `[${name}] number of renders`,
  );
  expect(h.state).toMatchSnapshot(`[${name}] appState`);
  expect(h.elements.length).toMatchSnapshot(`[${name}] number of elements`);
  h.elements.forEach((element, i) =>
    expect(element).toMatchSnapshot(`[${name}] element ${i}`),
  );

  checkpointHistory(h.history, name);
};

const mouse = new Pointer("mouse");

unmountComponent();

const renderStaticScene = vi.spyOn(StaticScene, "renderStaticScene");
beforeEach(() => {
  localStorage.clear();
  renderStaticScene.mockClear();
  reseed(7);
});

const { h } = window;

describe("contextMenu element", () => {
  beforeEach(async () => {
    localStorage.clear();
    renderStaticScene.mockClear();
    reseed(7);
    setDateTimeForTests("201933152653");

    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  beforeAll(() => {
    mockBoundingClientRect();
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
  });

  afterEach(() => {
    checkpoint("end of test");

    mouse.reset();
    mouse.down(0, 0);
  });

  it("shows context menu for canvas", () => {
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    const contextMenu = UI.queryContextMenu();
    const expectedShortcutNames: ShortcutName[] = [
      "paste",
      "selectAll",
      "gridMode",
      "objectsSnapMode",
      "zenMode",
      "viewMode",
      "stats",
    ];

    expect(contextMenu).not.toBeNull();
    expectedShortcutNames.forEach((shortcutName) => {
      expect(
        contextMenu?.querySelector(`li[data-testid="${shortcutName}"]`),
      ).not.toBeNull();
    });
  });

  it("shows context menu for element", () => {
    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(10, 10);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 3,
      clientY: 3,
    });
    const contextMenu = UI.queryContextMenu();
    const contextMenuOptions =
      contextMenu?.querySelectorAll(".context-menu li");
    const expectedContextMenuItems: ActionName[] = [
      "cut",
      "copy",
      "paste",
      "wrapSelectionInFrame",
      "copyStyles",
      "pasteStyles",
      "deleteSelectedElements",
      "addToLibrary",
      "flipHorizontal",
      "flipVertical",
      "sendBackward",
      "bringForward",
      "sendToBack",
      "bringToFront",
      "duplicateSelection",
      "hyperlink",
      "copyElementLink",
      "toggleElementLock",
    ];

    expect(contextMenu).not.toBeNull();
    expect(contextMenuOptions?.length).toBe(expectedContextMenuItems.length);
    expectedContextMenuItems.forEach((item) => {
      expect(
        contextMenu?.querySelector(`li[data-testid="${item}"]`),
      ).not.toBeNull();
    });
  });

  it("shows context menu for element", () => {
    const rect1 = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      height: 200,
      width: 200,
      backgroundColor: "red",
    });
    const rect2 = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      height: 200,
      width: 200,
      backgroundColor: "red",
    });
    API.setElements([rect1, rect2]);
    API.setSelectedElements([rect1]);

    // lower z-index
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 100,
      clientY: 100,
    });
    expect(UI.queryContextMenu()).not.toBeNull();
    expect(API.getSelectedElement().id).toBe(rect1.id);

    // higher z-index
    API.setSelectedElements([rect2]);
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 100,
      clientY: 100,
    });
    expect(UI.queryContextMenu()).not.toBeNull();
    expect(API.getSelectedElement().id).toBe(rect2.id);
  });

  it("shows 'Group selection' in context menu for multiple selected elements", () => {
    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(10, 10);

    UI.clickTool("rectangle");
    mouse.down(12, -10);
    mouse.up(10, 10);

    mouse.reset();
    mouse.click(10, 10);
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.click(22, 0);
    });

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 3,
      clientY: 3,
    });

    const contextMenu = UI.queryContextMenu();
    const contextMenuOptions =
      contextMenu?.querySelectorAll(".context-menu li");
    const expectedShortcutNames: ShortcutName[] = [
      "cut",
      "copy",
      "paste",
      "wrapSelectionInFrame",
      "copyStyles",
      "pasteStyles",
      "deleteSelectedElements",
      "group",
      "addToLibrary",
      "flipHorizontal",
      "flipVertical",
      "sendBackward",
      "bringForward",
      "sendToBack",
      "bringToFront",
      "duplicateSelection",
      "toggleElementLock",
    ];

    expect(contextMenu).not.toBeNull();
    expect(contextMenuOptions?.length).toBe(expectedShortcutNames.length);
    expectedShortcutNames.forEach((shortcutName) => {
      expect(
        contextMenu?.querySelector(`li[data-testid="${shortcutName}"]`),
      ).not.toBeNull();
    });
  });

  it("shows 'Ungroup selection' in context menu for group inside selected elements", () => {
    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(10, 10);

    UI.clickTool("rectangle");
    mouse.down(12, -10);
    mouse.up(10, 10);

    mouse.reset();
    mouse.click(10, 10);
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.click(22, 0);
    });

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.G);
    });

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 3,
      clientY: 3,
    });

    const contextMenu = UI.queryContextMenu();
    const contextMenuOptions =
      contextMenu?.querySelectorAll(".context-menu li");
    const expectedContextMenuItems: ActionName[] = [
      "cut",
      "copy",
      "paste",
      "wrapSelectionInFrame",
      "copyStyles",
      "pasteStyles",
      "deleteSelectedElements",
      "copyElementLink",
      "ungroup",
      "addToLibrary",
      "flipHorizontal",
      "flipVertical",
      "sendBackward",
      "bringForward",
      "sendToBack",
      "bringToFront",
      "duplicateSelection",
      "toggleElementLock",
    ];

    expect(contextMenu).not.toBeNull();
    expect(contextMenuOptions?.length).toBe(expectedContextMenuItems.length);
    expectedContextMenuItems.forEach((item) => {
      expect(
        contextMenu?.querySelector(`li[data-testid="${item}"]`),
      ).not.toBeNull();
    });
  });

  it("selecting 'Copy styles' in context menu copies styles", () => {
    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(10, 10);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 3,
      clientY: 3,
    });
    const contextMenu = UI.queryContextMenu();
    expect(copiedStyles).toBe("{}");
    fireEvent.click(queryByText(contextMenu!, "Copy styles")!);
    expect(copiedStyles).not.toBe("{}");
    const element = JSON.parse(copiedStyles)[0];
    expect(element).toEqual(API.getSelectedElement());
  });

  it("selecting 'Paste styles' in context menu pastes styles", () => {
    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    // Change some styles of second rectangle
    togglePopover("Stroke");
    UI.clickOnTestId("color-red");
    togglePopover("Background");
    UI.clickOnTestId("color-blue");
    // Fill style
    fireEvent.click(screen.getByTitle("Cross-hatch"));
    // Stroke width
    fireEvent.click(screen.getByTitle("Bold"));
    // Stroke style
    fireEvent.click(screen.getByTitle("Dotted"));
    // Roughness
    fireEvent.click(screen.getByTitle("Cartoonist"));
    // Opacity
    fireEvent.change(screen.getByTestId("opacity"), {
      target: { value: "60" },
    });

    // closing the background popover as this blocks
    // context menu from rendering after we started focussing
    // the popover once rendered :/
    togglePopover("Background");

    mouse.reset();

    // Copy styles of second rectangle
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 40,
      clientY: 40,
    });

    let contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByText(contextMenu!, "Copy styles")!);
    const secondRect = JSON.parse(copiedStyles)[0];
    expect(secondRect.id).toBe(h.elements[1].id);

    mouse.reset();
    // Paste styles to first rectangle
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 10,
      clientY: 10,
    });
    contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByText(contextMenu!, "Paste styles")!);

    const firstRect = API.getSelectedElement();
    expect(firstRect.id).toBe(h.elements[0].id);
    expect(firstRect.strokeColor).toBe("#e03131");
    expect(firstRect.backgroundColor).toBe("#a5d8ff");
    expect(firstRect.fillStyle).toBe("cross-hatch");
    expect(firstRect.strokeWidth).toBe(STROKE_WIDTH.bold);
    expect(firstRect.strokeStyle).toBe("dotted");
    expect(firstRect.roughness).toBe(2); // Cartoonist: 2
    expect(firstRect.opacity).toBe(60);
  });

  it("selecting 'Delete' in context menu deletes element", () => {
    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(10, 10);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 3,
      clientY: 3,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryAllByText(contextMenu!, "Delete")[0]);
    expect(API.getSelectedElements()).toHaveLength(0);
    expect(h.elements[0].isDeleted).toBe(true);
  });

  it("selecting 'Add to library' in context menu adds element to library", async () => {
    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(10, 10);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 3,
      clientY: 3,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByText(contextMenu!, "Add to library")!);

    await waitFor(async () => {
      const libraryItems = await h.app.library.getLatestLibrary();
      expect(libraryItems[0].elements[0]).toEqual(h.elements[0]);
    });
  });

  it("selecting 'Duplicate' in context menu duplicates element", () => {
    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(10, 10);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 3,
      clientY: 3,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByText(contextMenu!, "Duplicate")!);
    expect(h.elements).toHaveLength(2);
    const {
      id: _id0,
      seed: _seed0,
      x: _x0,
      y: _y0,
      index: _fractionalIndex0,
      version: _version0,
      versionNonce: _versionNonce0,
      ...rect1
    } = h.elements[0];
    const {
      id: _id1,
      seed: _seed1,
      x: _x1,
      y: _y1,
      index: _fractionalIndex1,
      version: _version1,
      versionNonce: _versionNonce1,
      ...rect2
    } = h.elements[1];
    expect(rect1).toEqual(rect2);
  });

  it("selecting 'Send backward' in context menu sends element backward", () => {
    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    mouse.reset();
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 40,
      clientY: 40,
    });
    const contextMenu = UI.queryContextMenu();
    const elementsBefore = h.elements;
    fireEvent.click(queryByText(contextMenu!, "Send backward")!);
    expect(elementsBefore[0].id).toEqual(h.elements[1].id);
    expect(elementsBefore[1].id).toEqual(h.elements[0].id);
  });

  it("selecting 'Bring forward' in context menu brings element forward", () => {
    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    mouse.reset();
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 10,
      clientY: 10,
    });
    const contextMenu = UI.queryContextMenu();
    const elementsBefore = h.elements;
    fireEvent.click(queryByText(contextMenu!, "Bring forward")!);
    expect(elementsBefore[0].id).toEqual(h.elements[1].id);
    expect(elementsBefore[1].id).toEqual(h.elements[0].id);
  });

  it("selecting 'Send to back' in context menu sends element to back", () => {
    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    mouse.reset();
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 40,
      clientY: 40,
    });
    const contextMenu = UI.queryContextMenu();
    const elementsBefore = h.elements;
    fireEvent.click(queryByText(contextMenu!, "Send to back")!);
    expect(elementsBefore[1].id).toEqual(h.elements[0].id);
  });

  it("selecting 'Bring to front' in context menu brings element to front", () => {
    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    mouse.reset();
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 10,
      clientY: 10,
    });
    const contextMenu = UI.queryContextMenu();
    const elementsBefore = h.elements;
    fireEvent.click(queryByText(contextMenu!, "Bring to front")!);
    expect(elementsBefore[0].id).toEqual(h.elements[1].id);
  });

  it("selecting 'Group selection' in context menu groups selected elements", () => {
    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.click(10, 10);
    });

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 3,
      clientY: 3,
    });
    const contextMenu = UI.queryContextMenu();
    fireEvent.click(queryByText(contextMenu!, "Group selection")!);
    const selectedGroupIds = Object.keys(h.state.selectedGroupIds);
    expect(h.elements[0].groupIds).toEqual(selectedGroupIds);
    expect(h.elements[1].groupIds).toEqual(selectedGroupIds);
  });

  it("selecting 'Ungroup selection' in context menu ungroups selected group", () => {
    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    UI.clickTool("rectangle");
    mouse.down(10, 10);
    mouse.up(20, 20);

    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.click(10, 10);
    });

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.G);
    });

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 3,
      clientY: 3,
    });

    const contextMenu = UI.queryContextMenu();
    expect(contextMenu).not.toBeNull();
    fireEvent.click(queryByText(contextMenu!, "Ungroup selection")!);

    const selectedGroupIds = Object.keys(h.state.selectedGroupIds);
    expect(selectedGroupIds).toHaveLength(0);
    expect(h.elements[0].groupIds).toHaveLength(0);
    expect(h.elements[1].groupIds).toHaveLength(0);
  });

  it("right-clicking on a group should select whole group", () => {
    const rectangle1 = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      groupIds: ["g1"],
    });
    const rectangle2 = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      groupIds: ["g1"],
    });
    API.setElements([rectangle1, rectangle2]);

    mouse.rightClickAt(50, 50);
    expect(API.getSelectedElements().length).toBe(2);
    expect(API.getSelectedElements()).toEqual([
      expect.objectContaining({ id: rectangle1.id }),
      expect.objectContaining({ id: rectangle2.id }),
    ]);
  });
});

// A touch long-press opens the context menu for the current selection; the
// finger lifting afterwards must not be treated as a click (#9517)
describe("touch long-press keeps the selection (#9517)", () => {
  const touch = new Pointer("touch");
  const secondTouch = new Pointer("touch", 2);

  const createRects = () => [
    API.createElement({ type: "rectangle", id: "r1", x: 0, y: 0 }),
    API.createElement({ type: "rectangle", id: "r2", x: 200, y: 0 }),
    API.createElement({ type: "rectangle", id: "r3", x: 400, y: 0 }),
  ];

  const selectedIds = () => Object.keys(h.state.selectedElementIds).sort();

  const menuItems = (root: ParentNode = document) =>
    [
      ...(root
        .querySelector(".context-menu")
        ?.querySelectorAll("li[data-testid]") ?? []),
    ].map((li) => li.getAttribute("data-testid"));

  const advance = async (ms: number) => {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
  };

  const holdPastLongPress = () => advance(TOUCH_CTX_MENU_TIMEOUT + 50);

  /** touch down, hold until the long-press menu opens, lift */
  const longPress = async (x: number, y: number) => {
    touch.downAt(x, y);
    await holdPastLongPress();
    touch.upAt(x, y);
    await advance(50);
  };

  const tap = async (pointer: Pointer, x: number, y: number) => {
    pointer.downAt(x, y);
    pointer.upAt(x, y);
    await advance(50);
  };

  const touchEvent = (x: number, y: number, pointerId = 1) => ({
    clientX: x,
    clientY: y,
    pointerType: "touch",
    pointerId,
  });

  let rects: ReturnType<typeof createRects>;

  beforeEach(async () => {
    unmountComponent();
    localStorage.clear();
    reseed(7);
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    rects = createRects();
    API.setElements(rects);
    API.setSelectedElements(rects);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    // lift any finger a failed test left down: the gesture's pointer map is
    // module-level and would otherwise turn later touches into multi-touch
    const canvas = GlobalTestState.interactiveCanvas;
    if (canvas) {
      fireEvent.pointerUp(canvas, touchEvent(0, 0, 2));
      fireEvent.pointerUp(canvas, touchEvent(0, 0, 1));
    }
  });

  // reproduced scenarios: fail on master, pass with the fix
  // ---------------------------------------------------------------------------

  it.each([
    ["T1: on R2's stroke", 200, 50],
    ["T2: inside R2 (no fill)", 250, 50],
    ["T3: in the gap between R1 and R2", 150, 50],
  ])("%s", async (_name, x, y) => {
    touch.downAt(x, y);
    await holdPastLongPress();
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);
    expect(menuItems()).toContain("group");

    touch.upAt(x, y);
    await advance(50);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);
    expect(UI.queryContextMenu()).not.toBeNull();
    expect(menuItems()).toContain("group");
  });

  // behaviour safeguards: equal to master
  // ---------------------------------------------------------------------------

  it("S1: a normal tap on R2 still selects only R2", async () => {
    await tap(touch, 200, 50);
    await holdPastLongPress();
    expect(selectedIds()).toEqual(["r2"]);
    expect(UI.queryContextMenu()).toBeNull();
  });

  it("S2: a normal tap in the gap still clears the selection", async () => {
    await tap(touch, 150, 50);
    await holdPastLongPress();
    expect(selectedIds()).toEqual([]);
    expect(UI.queryContextMenu()).toBeNull();
  });

  it("S3: a drag before the long-press timeout moves the selection", async () => {
    touch.downAt(200, 50);
    touch.move(10, 0);
    touch.move(10, 0);
    touch.upAt();
    await holdPastLongPress();
    expect(UI.queryContextMenu()).toBeNull();
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);
    expect(h.elements.map((el) => el.x)).toEqual([20, 220, 420]);
  });

  it("S4: a pen long-press does not open the menu and selects as a click", async () => {
    const pen = new Pointer("pen");
    pen.downAt(200, 50);
    await holdPastLongPress();
    expect(UI.queryContextMenu()).toBeNull();
    pen.upAt();
    await advance(50);
    expect(selectedIds()).toEqual(["r2"]);
  });

  it("S5: a mouse right-click keeps the selection", async () => {
    mouse.rightClickAt(200, 50);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);
    expect(menuItems()).toContain("group");
  });

  // as on master: the second finger's press ends the first one's (which
  // was a click on R2), and the second finger, held, opens its own menu
  it("S6: a second finger before the timeout takes over the long-press", async () => {
    touch.downAt(200, 50);
    secondTouch.downAt(400, 50);
    expect(selectedIds()).toEqual(["r2"]);
    await holdPastLongPress();
    expect(selectedIds()).toEqual(["r3"]);
    expect(UI.queryContextMenu()).not.toBeNull();
    secondTouch.upAt();
    touch.upAt();
    await advance(50);
    expect(selectedIds()).toEqual(["r3"]);
    expect(UI.queryContextMenu()).not.toBeNull();
  });

  it("S7: a long-press on a single selected element keeps it", async () => {
    API.setSelectedElements([rects[1]]);
    await longPress(200, 50);
    expect(selectedIds()).toEqual(["r2"]);
    expect(UI.queryContextMenu()).not.toBeNull();
    expect(menuItems()).not.toContain("group");
  });

  it("S8: a long-press on an unselected element keeps what the menu showed", async () => {
    API.setSelectedElements([rects[0], rects[2]]);
    touch.downAt(200, 50);
    await holdPastLongPress();
    const whileHeld = selectedIds();
    const menuWhileHeld = menuItems();
    touch.upAt();
    await advance(50);
    expect(whileHeld).toEqual(["r2"]);
    expect(selectedIds()).toEqual(whileHeld);
    expect(menuItems()).toEqual(menuWhileHeld);
  });

  it("S9: a long-press on empty canvas opens the canvas menu", async () => {
    touch.downAt(700, 500);
    await holdPastLongPress();
    const whileHeld = selectedIds();
    expect(menuItems()).toContain("selectAll");
    touch.upAt();
    await advance(50);
    expect(whileHeld).toEqual([]);
    expect(selectedIds()).toEqual(whileHeld);
    expect(menuItems()).toContain("selectAll");
  });

  it("S10: a long-press on a line in the line editor leaves a consistent state", async () => {
    const line = API.createElement({
      type: "line",
      id: "line",
      x: 0,
      y: 300,
      width: 100,
      height: 0,
      points: [
        [0, 0],
        [100, 0],
      ] as any,
    });
    API.setElements([...rects, line]);
    mouse.clickAt(50, 300);
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.ENTER);
    });
    expect(h.state.selectedLinearElement?.isEditing).toBe(true);

    touch.downAt(50, 300);
    await holdPastLongPress();
    const editingWhileHeld = h.state.selectedLinearElement?.isEditing;
    touch.upAt();
    await advance(50);

    expect(editingWhileHeld).toBe(true);
    expect(h.state.selectedLinearElement?.isEditing).toBe(true);
    expect(h.state.selectedLinearElement?.elementId).toBe("line");
    expect(selectedIds()).toEqual(["line"]);
  });

  it("S10b: a long-press off the line, in its box, leaves a consistent state", async () => {
    const line = API.createElement({
      type: "line",
      id: "line",
      x: 0,
      y: 300,
      width: 100,
      height: 100,
      points: [
        [0, 0],
        [100, 100],
      ] as any,
    });
    API.setElements([...rects, line]);
    mouse.clickAt(50, 350);
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.ENTER);
    });
    expect(h.state.selectedLinearElement?.isEditing).toBe(true);

    touch.downAt(80, 320);
    await holdPastLongPress();
    const whileHeld = {
      selected: selectedIds(),
      editing: h.state.selectedLinearElement?.isEditing,
    };
    touch.upAt();
    await advance(50);

    // as on master: the press off the line already left the editor
    expect(whileHeld).toEqual({ selected: ["line"], editing: false });
    expect({
      selected: selectedIds(),
      editing: h.state.selectedLinearElement?.isEditing,
    }).toEqual(whileHeld);
  });

  it("S12: a drag after the menu opened behaves as on master", async () => {
    touch.downAt(200, 50);
    await holdPastLongPress();
    expect(menuItems()).toContain("group");
    touch.move(15, 0);
    touch.move(15, 0);
    touch.upAt();
    await advance(50);
    expect(h.elements.map((el) => el.x)).toEqual([30, 230, 430]);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);
    expect(UI.queryContextMenu()).not.toBeNull();
  });

  it("S13: a box selection after the menu opened behaves as on master", async () => {
    touch.downAt(550, 150);
    await holdPastLongPress();
    expect(UI.queryContextMenu()).not.toBeNull();
    touch.move(-200, -90);
    touch.move(-200, -90);
    touch.upAt();
    await advance(50);
    expect(selectedIds()).toEqual(["r2", "r3"]);
    expect(UI.queryContextMenu()).not.toBeNull();
  });

  // clearing, interruption and isolation
  // ---------------------------------------------------------------------------

  it("C1: pointercancel after the menu opened keeps the selection", async () => {
    touch.downAt(200, 50);
    await holdPastLongPress();
    fireEvent.pointerCancel(
      GlobalTestState.interactiveCanvas,
      touchEvent(200, 50),
    );
    await advance(50);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);

    await tap(touch, 200, 50);
    expect(selectedIds()).toEqual(["r2"]);
  });

  it("C2: pointercancel before the timeout, then a long-press still works", async () => {
    touch.downAt(200, 50);
    fireEvent.pointerCancel(
      GlobalTestState.interactiveCanvas,
      touchEvent(200, 50),
    );
    await holdPastLongPress();
    expect(UI.queryContextMenu()).toBeNull();
    expect(selectedIds()).toEqual(["r2"]);

    API.setSelectedElements(rects);
    await longPress(200, 50);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);
    expect(menuItems()).toContain("group");
  });

  it("C3: a second finger after the menu opened keeps the selection", async () => {
    touch.downAt(200, 50);
    await holdPastLongPress();
    secondTouch.downAt(400, 50);
    await advance(50);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);
    expect(UI.queryContextMenu()).toBeNull();
    secondTouch.upAt();
    touch.upAt();
    await advance(50);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);

    await tap(touch, 200, 50);
    expect(selectedIds()).toEqual(["r2"]);
  });

  it("C4: a second finger before the timeout never opens the menu", async () => {
    touch.downAt(200, 50);
    secondTouch.downAt(400, 50);
    secondTouch.upAt();
    await holdPastLongPress();
    expect(UI.queryContextMenu()).toBeNull();
    touch.upAt();
    await advance(50);
    expect(UI.queryContextMenu()).toBeNull();
    expect(selectedIds()).toEqual(["r2"]);
  });

  it("C5: a window focus replay while held keeps the selection", async () => {
    touch.downAt(200, 50);
    await holdPastLongPress();
    fireEvent.focus(window);
    await advance(50);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);
    touch.upAt();
    await advance(50);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);

    await tap(touch, 200, 50);
    expect(selectedIds()).toEqual(["r2"]);
  });

  it("C6: the next normal tap after a long-press is a click again", async () => {
    await longPress(200, 50);
    await tap(touch, 200, 50);
    expect(selectedIds()).toEqual(["r2"]);
    expect(UI.queryContextMenu()).toBeNull();
  });

  it("C7: a second long-press re-arms the tracking", async () => {
    await longPress(200, 50);
    await longPress(400, 50);
    expect(selectedIds()).toEqual(["r1", "r2", "r3"]);
    expect(menuItems()).toContain("group");
  });

  it("C9: two editors on one page don't share the long-press state", async () => {
    vi.useRealTimers();
    unmountComponent();
    const apis: Record<"A" | "B", ExcalidrawImperativeAPI | null> = {
      A: null,
      B: null,
    };
    const { container } = await render(
      <>
        <div data-testid="editor-A">
          <Excalidraw onExcalidrawAPI={(api) => (apis.A = api)} />
        </div>
        <div data-testid="editor-B">
          <Excalidraw onExcalidrawAPI={(api) => (apis.B = api)} />
        </div>
      </>,
    );
    await waitFor(() => {
      expect(apis.A && apis.B).toBeTruthy();
    });
    const roots = {
      A: container.querySelector('[data-testid="editor-A"]')!,
      B: container.querySelector('[data-testid="editor-B"]')!,
    };
    const canvas = (id: "A" | "B") =>
      roots[id].querySelector("canvas.interactive")!;
    const selected = (id: "A" | "B") =>
      Object.keys(apis[id]!.getAppState().selectedElementIds).sort();
    for (const id of ["A", "B"] as const) {
      await act(async () => {
        apis[id]!.updateScene({
          elements: createRects(),
          appState: { selectedElementIds: { r1: true, r2: true, r3: true } },
        });
      });
    }
    vi.useFakeTimers();

    // long-press in B: B keeps its selection, A is untouched
    fireEvent.pointerDown(canvas("B"), touchEvent(200, 50));
    await holdPastLongPress();
    expect(menuItems(roots.B)).toContain("group");
    fireEvent.pointerUp(canvas("B"), touchEvent(200, 50));
    await advance(50);
    expect(selected("B")).toEqual(["r1", "r2", "r3"]);
    expect(menuItems(roots.B)).toContain("group");
    expect(selected("A")).toEqual(["r1", "r2", "r3"]);
    expect(roots.A.querySelector(".context-menu")).toBeNull();

    // a long-press in A doesn't mark B's next gesture: a tap in B is a click
    fireEvent.pointerDown(canvas("A"), touchEvent(400, 50));
    await holdPastLongPress();
    fireEvent.pointerUp(canvas("A"), touchEvent(400, 50));
    await advance(50);
    expect(selected("A")).toEqual(["r1", "r2", "r3"]);
    expect(menuItems(roots.A)).toContain("group");

    fireEvent.pointerDown(canvas("B"), touchEvent(200, 50));
    fireEvent.pointerUp(canvas("B"), touchEvent(200, 50));
    await advance(50);
    expect(selected("B")).toEqual(["r2"]);
    expect(selected("A")).toEqual(["r1", "r2", "r3"]);
  });

  // keep last: leaves a pointer down when the editor goes away
  it("C8: unmounting during a long-press leaves nothing behind", async () => {
    const app = h.app as any;
    touch.downAt(200, 50);
    unmountComponent();
    await holdPastLongPress();
    expect(document.querySelector(".context-menu")).toBeNull();
    expect(app.longPressGesture ?? null).toBeNull();
  });
});
