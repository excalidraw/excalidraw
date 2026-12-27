import { KEYS } from "@excalidraw/common";

import { actionSelectAll, actionToggleElementLock } from "../actions";
import { t } from "../i18n";
import { Excalidraw } from "../index";

import { API } from "../tests/helpers/api";
import { Keyboard, Pointer, UI } from "../tests/helpers/ui";
import { fireEvent, render, unmountComponent } from "../tests/test-utils";

import { getTextEditor } from "./queries/dom";

unmountComponent();

const mouse = new Pointer("mouse");
const h = window.h;

describe("element locking", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    API.setElements([]);
  });

  it("box-selecting a locked element is disabled", () => {
    const lockedRectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      locked: true,
      x: 100,
      y: 100,
    });

    API.setElements([lockedRectangle]);

    mouse.downAt(50, 50);
    mouse.moveTo(250, 250);
    mouse.upAt(250, 250);
    expect(API.getSelectedElements().length).toBe(0);
  });

  it("dragging element that's below a locked element", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
    });
    const lockedRectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      locked: true,
    });

    API.setElements([rectangle, lockedRectangle]);

    mouse.downAt(50, 50);
    mouse.moveTo(100, 100);
    mouse.upAt(100, 100);
    expect(lockedRectangle).toEqual(expect.objectContaining({ x: 0, y: 0 }));
    expect(rectangle).toEqual(expect.objectContaining({ x: 0, y: 0 }));

    // once selected, the locked element above should be ignored
    API.setSelectedElements([rectangle]);
    mouse.downAt(50, 50);
    mouse.moveTo(100, 100);
    mouse.upAt(100, 100);
    expect(lockedRectangle).toEqual(expect.objectContaining({ x: 0, y: 0 }));
    expect(rectangle).toEqual(expect.objectContaining({ x: 50, y: 50 }));
    expect(API.getSelectedElements().length).toBe(1);
    expect(API.getSelectedElement().id).toBe(rectangle.id);
  });

  it("selectAll shouldn't select locked elements", () => {
    API.setElements([
      API.createElement({ type: "rectangle" }),
      API.createElement({ type: "rectangle", locked: true }),
    ]);
    API.executeAction(actionSelectAll);
    expect(API.getSelectedElements().length).toBe(1);
  });

  it("clicking on a locked element should not select the unlocked element beneath it", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
    });
    const lockedRectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      locked: true,
    });

    API.setElements([rectangle, lockedRectangle]);
    expect(API.getSelectedElements().length).toBe(0);
    mouse.clickAt(50, 50);
    expect(API.getSelectedElements().length).toBe(0);
    expect(h.state.activeLockedId).toBe(lockedRectangle.id);
  });

  it("right-clicking on a locked element should select it & open its contextMenu", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
    });
    const lockedRectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      locked: true,
    });

    API.setElements([rectangle, lockedRectangle]);
    expect(API.getSelectedElements().length).toBe(0);
    mouse.rightClickAt(50, 50);
    expect(API.getSelectedElements().length).toBe(1);
    expect(API.getSelectedElement().id).toBe(lockedRectangle.id);

    const contextMenu = UI.queryContextMenu();
    expect(contextMenu).not.toBeNull();
    expect(
      contextMenu?.querySelector(`[data-testid="toggleElementLock"]`),
    ).toHaveTextContent(t("labels.elementLock.unlock"));
  });

  it("right-clicking on element covered by locked element should ignore the locked element", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
    });
    const lockedRectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      locked: true,
    });

    API.setElements([rectangle, lockedRectangle]);
    API.setSelectedElements([rectangle]);
    expect(API.getSelectedElements().length).toBe(1);
    expect(API.getSelectedElement().id).toBe(rectangle.id);
    mouse.rightClickAt(50, 50);
    expect(API.getSelectedElements().length).toBe(1);
    expect(API.getSelectedElement().id).toBe(rectangle.id);

    const contextMenu = UI.queryContextMenu();
    expect(contextMenu).not.toBeNull();
  });

  it("selecting a group selects all elements including locked ones", () => {
    const rectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      groupIds: ["g1"],
    });
    const lockedRectangle = API.createElement({
      type: "rectangle",
      width: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      locked: true,
      groupIds: ["g1"],
      x: 200,
      y: 200,
    });

    API.setElements([rectangle, lockedRectangle]);

    mouse.clickAt(250, 250);
    expect(API.getSelectedElements().length).toBe(0);

    mouse.clickAt(50, 50);
    expect(API.getSelectedElements().length).toBe(2);
  });

  it("should ignore locked text element in center of container on ENTER", () => {
    const container = API.createElement({
      type: "rectangle",
      width: 100,
    });
    const textSize = 20;
    const text = API.createElement({
      type: "text",
      text: "ola",
      x: container.width / 2 - textSize / 2,
      y: container.height / 2 - textSize / 2,
      width: textSize,
      height: textSize,
      containerId: container.id,
      locked: true,
    });
    API.setElements([container, text]);
    API.setSelectedElements([container]);
    Keyboard.keyPress(KEYS.ENTER);
    expect(h.state.editingTextElement?.id).not.toBe(text.id);
    expect(h.state.editingTextElement?.id).toBe(h.elements[1].id);
  });

  it("should ignore locked text under cursor when clicked with text tool", async () => {
    const text = API.createElement({
      type: "text",
      text: "ola",
      x: 60,
      y: 0,
      width: 100,
      height: 100,
      locked: true,
    });
    API.setElements([text]);
    UI.clickTool("text");
    mouse.clickAt(text.x + 50, text.y + 50);
    const editor = await getTextEditor();
    expect(editor).not.toBe(null);
    expect(h.state.editingTextElement?.id).not.toBe(text.id);
    expect(h.elements.length).toBe(2);
    expect(h.state.editingTextElement?.id).toBe(h.elements[1].id);
  });

  it("should ignore text under cursor when double-clicked with selection tool", async () => {
    const text = API.createElement({
      type: "text",
      text: "ola",
      x: 60,
      y: 0,
      width: 100,
      height: 100,
      locked: true,
    });
    API.setElements([text]);
    UI.clickTool("selection");
    mouse.doubleClickAt(text.x + 50, text.y + 50);
    const editor = await getTextEditor();
    expect(editor).not.toBe(null);
    expect(h.state.editingTextElement?.id).not.toBe(text.id);
    expect(h.elements.length).toBe(2);
    expect(h.state.editingTextElement?.id).toBe(h.elements[1].id);
  });

  it("locking should include bound text", () => {
    const container = API.createElement({
      type: "rectangle",
      width: 100,
    });
    const textSize = 20;
    const text = API.createElement({
      type: "text",
      text: "ola",
      x: container.width / 2 - textSize / 2,
      y: container.height / 2 - textSize / 2,
      width: textSize,
      height: textSize,
      containerId: container.id,
    });
    h.app.scene.mutateElement(container, {
      boundElements: [{ id: text.id, type: "text" }],
    });

    API.setElements([container, text]);

    UI.clickTool("selection");
    mouse.clickAt(container.x + 10, container.y + 10);
    Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
      Keyboard.keyPress(KEYS.L);
    });

    expect(h.elements).toEqual([
      expect.objectContaining({
        id: container.id,
        locked: true,
      }),
      expect.objectContaining({
        id: text.id,
        locked: true,
      }),
    ]);
  });

  it("bound text shouldn't be editable via double-click", async () => {
    const container = API.createElement({
      type: "rectangle",
      width: 100,
      locked: true,
    });
    const textSize = 20;
    const text = API.createElement({
      type: "text",
      text: "ola",
      x: container.width / 2 - textSize / 2,
      y: container.height / 2 - textSize / 2,
      width: textSize,
      height: textSize,
      containerId: container.id,
      locked: true,
    });
    h.app.scene.mutateElement(container, {
      boundElements: [{ id: text.id, type: "text" }],
    });
    API.setElements([container, text]);

    UI.clickTool("selection");
    mouse.doubleClickAt(container.width / 2, container.height / 2);

    const editor = await getTextEditor();
    expect(editor).not.toBe(null);
    expect(h.state.editingTextElement?.id).not.toBe(text.id);
    expect(h.elements.length).toBe(3);
    expect(h.state.editingTextElement?.id).toBe(h.elements[2].id);
  });

  it("bound text shouldn't be editable via text tool", async () => {
    const container = API.createElement({
      type: "rectangle",
      width: 100,
      locked: true,
    });
    const textSize = 20;
    const text = API.createElement({
      type: "text",
      text: "ola",
      x: container.width / 2 - textSize / 2,
      y: container.height / 2 - textSize / 2,
      width: textSize,
      height: textSize,
      containerId: container.id,
      locked: true,
    });
    h.app.scene.mutateElement(container, {
      boundElements: [{ id: text.id, type: "text" }],
    });
    API.setElements([container, text]);

    UI.clickTool("text");
    mouse.clickAt(container.width / 2, container.height / 2);

    const editor = await getTextEditor();
    expect(editor).not.toBe(null);
    expect(h.state.editingTextElement?.id).not.toBe(text.id);
    expect(h.elements.length).toBe(3);
    expect(h.state.editingTextElement?.id).toBe(h.elements[2].id);
  });

  it("right-clicking a locked element inside an unlocked frame shows Unlock and unlocks it", () => {
    const frame = API.createElement({
      type: "frame",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    const lockedRect = API.createElement({
      type: "rectangle",
      x: 50,
      y: 50,
      width: 80,
      height: 80,
      backgroundColor: "red",
      fillStyle: "solid",
      frameId: frame.id,
      locked: true,
    });
    API.setElements([lockedRect, frame]);

    mouse.rightClickAt(90, 90);
    expect(API.getSelectedElements().map((el) => el.id)).toEqual([
      lockedRect.id,
    ]);

    const contextMenu = UI.queryContextMenu();
    expect(contextMenu).not.toBeNull();
    const unlockItem = contextMenu?.querySelector<HTMLElement>(
      `[data-testid="toggleElementLock"]`,
    );
    expect(unlockItem).not.toBeNull();
    expect(unlockItem).toHaveTextContent(t("labels.elementLock.unlock"));

    fireEvent.click(unlockItem!);
    expect(API.getElement(lockedRect).locked).toBe(false);
    expect(API.getElement(frame).locked).toBe(false);
  });

  it("hides Unlock in the context menu for a locked element inside a locked frame", () => {
    const frame = API.createElement({
      type: "frame",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      locked: true,
    });
    const lockedRect = API.createElement({
      type: "rectangle",
      x: 50,
      y: 50,
      width: 80,
      height: 80,
      backgroundColor: "red",
      fillStyle: "solid",
      frameId: frame.id,
      locked: true,
    });
    API.setElements([lockedRect, frame]);
    API.setSelectedElements([lockedRect]);

    expect(h.app.actionManager.isActionEnabled(actionToggleElementLock)).toBe(
      false,
    );
  });

  it("locking an unlocked frame with a locked child locks the frame and all its children", () => {
    const frame = API.createElement({
      type: "frame",
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    });
    const lockedRect = API.createElement({
      type: "rectangle",
      x: 20,
      y: 20,
      width: 80,
      height: 80,
      frameId: frame.id,
      locked: true,
    });
    const unlockedRect = API.createElement({
      type: "rectangle",
      x: 140,
      y: 20,
      width: 80,
      height: 80,
      frameId: frame.id,
      locked: false,
    });
    API.setElements([lockedRect, unlockedRect, frame]);
    API.setSelectedElements([frame]);

    expect(
      actionToggleElementLock.label instanceof Function
        ? actionToggleElementLock.label(h.elements, h.state, h.app)
        : actionToggleElementLock.label,
    ).toBe("labels.elementLock.lock");

    API.executeAction(actionToggleElementLock);

    expect(API.getElement(frame).locked).toBe(true);
    expect(API.getElement(lockedRect).locked).toBe(true);
    expect(API.getElement(unlockedRect).locked).toBe(true);
  });

  it("unlocking a locked frame unlocks the frame and all its children", () => {
    const frame = API.createElement({
      type: "frame",
      x: 0,
      y: 0,
      width: 300,
      height: 200,
      locked: true,
    });
    const lockedRect = API.createElement({
      type: "rectangle",
      x: 20,
      y: 20,
      width: 80,
      height: 80,
      frameId: frame.id,
      locked: true,
    });
    API.setElements([lockedRect, frame]);
    API.setSelectedElements([frame]);

    expect(
      actionToggleElementLock.label instanceof Function
        ? actionToggleElementLock.label(h.elements, h.state, h.app)
        : actionToggleElementLock.label,
    ).toBe("labels.elementLock.unlock");

    API.executeAction(actionToggleElementLock);

    expect(API.getElement(frame).locked).toBe(false);
    expect(API.getElement(lockedRect).locked).toBe(false);
  });
});
