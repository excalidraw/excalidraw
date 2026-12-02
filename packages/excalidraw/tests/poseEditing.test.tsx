import React from "react";

import { KEYS } from "@excalidraw/common";
import { getTransformHandles } from "@excalidraw/element";

import { Excalidraw } from "../index";
import * as InteractiveScene from "../renderer/interactiveScene";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { act, render, unmountComponent } from "./test-utils";

import type {
  ElementRenderOverrides,
  ElementRenderOverridesPoseEvent,
} from "../types";

unmountComponent();

const { h } = window;
const mouse = new Pointer("mouse");

afterEach(() => {
  vi.restoreAllMocks();
});

/** The event for elements that only moved. */
const moved = (
  elementIds: string[],
  offset: { x: number; y: number },
): ElementRenderOverridesPoseEvent => ({
  changes: new Map(
    elementIds.map((id) => [id, { offset, angle: 0, scale: { x: 1, y: 1 } }]),
  ),
});

describe("pose editing", () => {
  const setup = async () => {
    const box = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      backgroundColor: "red",
      fillStyle: "solid",
    });
    const onChange = vi.fn();
    await render(
      <Excalidraw
        initialData={{ elements: [box] }}
        onChange={onChange}
        handleKeyboardGlobally
      />,
    );
    const onPoseChange =
      vi.fn<(event: ElementRenderOverridesPoseEvent) => void>();
    const pose = (overrides: ElementRenderOverrides, poseEditing = true) =>
      act(() =>
        h.app.api.setElementRenderOverrides(
          overrides,
          poseEditing ? { onPoseChange } : undefined,
        ),
      );
    mouse.reset();
    onChange.mockClear();
    return { box: h.elements[0], onChange, onPoseChange, pose };
  };

  it("hits elements where they're drawn", async () => {
    const { box, pose } = await setup();
    pose(new Map([[box.id, { offset: { x: 300, y: 0 } }]]));

    mouse.clickAt(50, 50);
    expect(h.state.selectedElementIds).toEqual({});

    mouse.clickAt(350, 50);
    expect(h.state.selectedElementIds).toEqual({ [box.id]: true });
  });

  it("keeps hitting document geometry without onPoseChange", async () => {
    const { box, pose } = await setup();
    pose(new Map([[box.id, { offset: { x: 300, y: 0 } }]]), false);

    mouse.clickAt(350, 50);
    expect(h.state.selectedElementIds).toEqual({});
    mouse.clickAt(50, 50);
    expect(h.state.selectedElementIds).toEqual({ [box.id]: true });
  });

  it("reports a drag instead of moving the element, showing it until the next snapshot", async () => {
    const { box, onChange, onPoseChange, pose } = await setup();
    const offsets = new Map([[box.id, { offset: { x: 300, y: 0 } }]]);
    pose(offsets);
    mouse.clickAt(350, 50);
    const before = JSON.stringify(h.elements);
    const undoSteps = h.history.undoStack.length;

    mouse.downAt(350, 50);
    mouse.moveTo(370, 90);
    mouse.moveTo(400, 100);
    mouse.upAt(400, 100);

    expect(onPoseChange).toHaveBeenCalledTimes(1);
    expect(onPoseChange).toHaveBeenCalledWith(
      moved([box.id], { x: 50, y: 50 }),
    );
    expect(JSON.stringify(h.elements)).toBe(before);
    expect(h.history.undoStack.length).toBe(undoSteps);
    expect(onChange.mock.calls.every(([elements]) => elements[0].x === 0)).toBe(
      true,
    );
    expect(h.app.getElementRenderOverrides().get(box.id)?.offset).toEqual({
      x: 350,
      y: 50,
    });

    // the host's next snapshot takes over from the drag
    pose(new Map([[box.id, { offset: { x: 350, y: 50 } }]]));
    expect(h.app.getElementRenderOverrides().get(box.id)?.offset).toEqual({
      x: 350,
      y: 50,
    });
  });

  it("drags bound labels with their container and reports the container", async () => {
    const { box, onPoseChange, pose } = await setup();
    const label = API.createElement({
      type: "text",
      text: "label",
      containerId: box.id,
    });
    act(() =>
      h.app.api.updateScene({
        elements: [
          { ...box, boundElements: [{ type: "text", id: label.id }] },
          label,
        ],
      }),
    );
    pose(new Map([[box.id, { offset: { x: 300, y: 0 } }]]));

    mouse.downAt(350, 50);
    mouse.moveTo(360, 50);
    mouse.upAt(360, 50);

    expect(onPoseChange).toHaveBeenCalledWith(moved([box.id], { x: 10, y: 0 }));
  });

  it("reports each arrow-key nudge", async () => {
    const { box, onPoseChange, pose } = await setup();
    pose(new Map());
    mouse.clickAt(50, 50);

    Keyboard.keyDown(KEYS.ARROW_RIGHT);
    Keyboard.keyDown(KEYS.ARROW_RIGHT);

    expect(onPoseChange.mock.calls).toEqual([
      [moved([box.id], { x: 1, y: 0 })],
      [moved([box.id], { x: 1, y: 0 })],
    ]);
    expect(h.elements[0].x).toBe(0);
    expect(h.app.getElementRenderOverrides().get(box.id)?.offset).toEqual({
      x: 2,
      y: 0,
    });
  });

  it("reports a resize where the element is drawn as a scale", async () => {
    const { box, onPoseChange, pose } = await setup();
    pose(new Map([[box.id, { offset: { x: 300, y: 0 } }]]));
    const before = JSON.stringify(h.elements);

    // the bottom-right handle of the box where it's drawn, pulled 100 right
    UI.resize(h.app.poseEditing.pose(box), "se", [100, 0]);

    expect(onPoseChange).toHaveBeenCalledTimes(1);
    const change = onPoseChange.mock.lastCall![0].changes.get(box.id)!;
    expect(change.offset.x).toBeCloseTo(50);
    expect(change.offset.y).toBeCloseTo(0);
    expect(change.angle).toBe(0);
    expect(change.scale.x).toBeCloseTo(2);
    expect(change.scale.y).toBeCloseTo(1);
    expect(JSON.stringify(h.elements)).toBe(before);

    // hit where the scaled box is drawn, beyond its unscaled width
    pose(
      new Map([[box.id, { offset: { x: 350, y: 0 }, scale: { x: 2, y: 1 } }]]),
    );
    mouse.clickAt(50, 50);
    expect(h.state.selectedElementIds).toEqual({});
    mouse.clickAt(440, 50);
    expect(h.state.selectedElementIds).toEqual({ [box.id]: true });
  });

  it("resizes the selection where it's drawn now, not where a key press during an earlier gesture saw it", async () => {
    const { box, onPoseChange, pose } = await setup();
    pose(new Map([[box.id, { offset: { x: 300, y: 0 } }]]));
    mouse.clickAt(350, 50);
    // a key pressed while holding the pointer down, without dragging
    mouse.downAt(350, 50);
    Keyboard.keyDown(KEYS.ALT);
    Keyboard.keyUp(KEYS.ALT);
    mouse.upAt(350, 50);

    pose(new Map([[box.id, { offset: { x: 400, y: 0 } }]]));
    UI.resize(h.app.poseEditing.pose(box), "se", [100, 0]);

    const change = onPoseChange.mock.lastCall![0].changes.get(box.id)!;
    expect(change.offset.x).toBeCloseTo(50);
    expect(change.scale.x).toBeCloseTo(2);
  });

  it("reports a rotation about the element's drawn center", async () => {
    const { box, onPoseChange, pose } = await setup();
    pose(new Map([[box.id, { offset: { x: 300, y: 0 } }]]));
    const posed = h.app.poseEditing.pose(box);
    const [x, y, width, height] = getTransformHandles(
      posed,
      h.state.zoom,
      h.app.scene.getNonDeletedElementsMap(),
      "mouse",
      {},
    ).rotation!;

    // from the rotation handle to the right of the center: a quarter turn
    UI.rotate(posed, [450 - (x + width / 2), 50 - (y + height / 2)]);

    const change = onPoseChange.mock.lastCall![0].changes.get(box.id)!;
    expect(change.angle).toBeCloseTo(Math.PI / 2);
    expect(change.offset.x).toBeCloseTo(0);
    expect(change.offset.y).toBeCloseTo(0);
    expect(change.scale).toEqual({ x: 1, y: 1 });
    expect(h.elements[0].angle).toBe(0);
    expect(h.app.getElementRenderOverrides().get(box.id)?.angle).toBeCloseTo(
      Math.PI / 2,
    );
  });

  it("transforms elements but not frames, and edits no points or text", async () => {
    const renderInteractiveScene = vi.spyOn(
      InteractiveScene,
      "renderInteractiveScene",
    );
    const { pose } = await setup();
    mouse.clickAt(50, 50);
    pose(new Map());

    const renderConfig = () =>
      renderInteractiveScene.mock.lastCall![0].renderConfig;
    expect(renderConfig().renderTransformHandles).toBe(true);
    expect(renderConfig().renderLinearPointHandles).toBe(false);

    mouse.doubleClickAt(50, 50);
    expect(h.state.editingTextElement).toBeNull();
    Keyboard.keyPress(KEYS.ENTER);
    expect(h.state.editingTextElement).toBeNull();

    const frame = API.createElement({
      type: "frame",
      x: 500,
      y: 0,
      width: 100,
      height: 100,
    });
    act(() =>
      h.app.api.updateScene({
        elements: [...h.elements, frame],
        appState: { selectedElementIds: { [frame.id]: true } },
      }),
    );
    pose(new Map());
    expect(renderConfig().renderTransformHandles).toBe(false);
    expect(
      h.app.selectionTool.getTransformHandleAt(
        h.app.scene.getSelectedElements(h.state),
        600,
        100,
        "mouse",
      ),
    ).toBeNull();

    pose(new Map(), false);
    expect(renderConfig().renderTransformHandles).toBe(true);
    expect(renderConfig().renderLinearPointHandles).toBe(true);
  });
});
