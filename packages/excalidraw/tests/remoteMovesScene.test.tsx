import React from "react";

import * as Element from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { Excalidraw } from "../index";
import * as StaticScene from "../renderer/staticScene";

import { API } from "./helpers/api";
import {
  act,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";

import type { Collaborator, SocketId } from "../types";

const { h } = window;

afterEach(() => {
  vi.restoreAllMocks();
});

/** `element` as an update from a collaborator has it: another object */
const moved = (element: ExcalidrawElement, dx: number) => ({
  ...element,
  x: element.x + dx,
  version: element.version + 1,
  versionNonce: element.versionNonce + 1,
});

describe("updateScene with animateMoves", () => {
  const setup = async () => {
    const onChange = vi.fn();
    await render(
      <Excalidraw
        initialData={{
          elements: [API.createElement({ type: "rectangle", x: 10, y: 20 })],
        }}
        onChange={onChange}
      />,
    );
    onChange.mockClear();
    return { element: h.elements[0], onChange };
  };

  it("animates the move while reporting the final position immediately", async () => {
    const { element, onChange } = await setup();
    const rendering = vi.spyOn(StaticScene, "renderStaticScene");
    const before = h.app.ownerWindow.performance.now();

    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        captureUpdate: CaptureUpdateAction.NEVER,
        animateMoves: true,
      }),
    );

    // the scene, and what the host is told, have it where it is
    expect(h.elements[0].x).toBe(50);
    expect(onChange.mock.lastCall![0][0].x).toBe(50);
    // and it is drawn from where it was
    expect(
      h.app.remoteMoves
        .show(before, h.app.scene.getNonDeletedElementsMap())
        .offsets.get(element.id),
    ).toEqual({
      x: -40,
      y: 0,
    });
    expect(h.app.remoteMoves.isMoving(before)).toBe(true);
    await waitFor(() => expect(rendering).toHaveBeenCalled());
    expect(rendering.mock.lastCall![0].renderConfig.elementGlides).toBe(
      h.app.remoteMoves,
    );
    // until it got there, when drawing it again and again stops
    expect(
      h.app.remoteMoves.show(
        h.app.ownerWindow.performance.now() + 1000,
        h.app.scene.getNonDeletedElementsMap(),
      ).offsets.size,
    ).toBe(0);
    await waitFor(() =>
      expect(
        h.app.remoteMoves.isMoving(h.app.ownerWindow.performance.now()),
      ).toBe(false),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    const drawn = rendering.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rendering.mock.calls.length).toBe(drawn);
  });

  it("draws a resized element on its way, between the sizes", async () => {
    mockBoundingClientRect();
    const { element } = await setup();
    // when the step arrives and the time of the frame being drawn: the
    // test's own, so that it doesn't matter how long anything takes
    const ARRIVAL = 5000;
    let frame = ARRIVAL;
    const { ownerDocument } = h.app;
    Object.defineProperty(ownerDocument, "timeline", {
      configurable: true,
      get: () => ({ currentTime: frame }),
    });
    let duration = 0;
    const update = h.app.remoteMoves.update.bind(h.app.remoteMoves);
    vi.spyOn(h.app.remoteMoves, "update").mockImplementation((prev, next) => {
      const durations = update(prev, next, ARRIVAL);
      duration = durations!.get(element.id)!;
      return durations;
    });
    try {
      const renderElement = vi.spyOn(Element, "renderElement");
      const widthDrawn = () =>
        renderElement.mock.calls.findLast(
          ([drawn]) => drawn.id === element.id,
        )?.[0].width;

      act(() =>
        h.app.api.updateScene({
          elements: [{ ...moved(element, 0), width: element.width + 40 }],
          captureUpdate: CaptureUpdateAction.NEVER,
          animateMoves: true,
        }),
      );
      // the scene has it as it is
      expect(h.elements[0].width).toBe(element.width + 40);
      expect(duration).toBeGreaterThan(0);

      // a frame halfway there
      frame = ARRIVAL + duration / 2;
      renderElement.mockClear();
      await waitFor(() =>
        expect(widthDrawn()).toBeCloseTo(element.width + 20, 6),
      );

      // and one when it got there
      frame = ARRIVAL + duration;
      renderElement.mockClear();
      await waitFor(() => expect(widthDrawn()).toBe(element.width + 40));
    } finally {
      delete (ownerDocument as { timeline?: unknown }).timeline;
      restoreOriginalGetBoundingClientRect();
    }
  });

  it("matches the held cursor by selection or proximity to the element", async () => {
    const { element } = await setup();
    const collaborators = new Map([
      ["selects" as SocketId, { selectedElementIds: { [element.id]: true } }],
      ["draws" as SocketId, {}],
      ["elsewhere" as SocketId, {}],
      ["idle" as SocketId, {}],
    ]) as Map<SocketId, Collaborator>;
    act(() => h.app.api.updateScene({ collaborators }));
    // held pointers: one on the element's corner, one far from it
    vi.spyOn(h.app.remoteCursors, "heldAt").mockImplementation(
      (socketId) =>
        ({
          draws: { x: element.x + element.width + 60, y: element.y },
          elsewhere: { x: element.x + 2000, y: element.y },
        }[socketId as string] ?? null),
    );
    const glideHeld = vi.spyOn(h.app.remoteCursors, "glideHeld");

    act(() =>
      h.app.api.updateScene({
        elements: [{ ...moved(element, 0), width: element.width + 40 }],
        captureUpdate: CaptureUpdateAction.NEVER,
        animateMoves: true,
      }),
    );

    expect(glideHeld.mock.calls.map(([socketId]) => socketId).sort()).toEqual([
      "draws",
      "selects",
    ]);
    expect(glideHeld.mock.calls[0][1]).toBeGreaterThan(0);
  });

  it("shows the final position immediately by default", async () => {
    const { element } = await setup();

    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        captureUpdate: CaptureUpdateAction.NEVER,
      }),
    );

    expect(h.elements[0].x).toBe(50);
    expect(
      h.app.remoteMoves.show(
        h.app.ownerWindow.performance.now(),
        h.app.scene.getNonDeletedElementsMap(),
      ).offsets.size,
    ).toBe(0);
  });

  it("never draws a previous target over a non-animated scene replacement", async () => {
    const { element } = await setup();
    const before = h.app.ownerWindow.performance.now();
    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        animateMoves: true,
      }),
    );
    act(() => h.app.api.updateScene({ elements: [{ ...element, x: 200 }] }));
    const map = h.app.scene.getNonDeletedElementsMap();
    expect(h.elements[0].x).toBe(200);
    expect(h.app.remoteMoves.show(before, map).offsets.size).toBe(0);
    expect(h.app.remoteMoves.isMoving(before)).toBe(false);
  });

  it("draws an element gliding out of view until it leaves the viewport", async () => {
    mockBoundingClientRect();
    const { element } = await setup();
    const { ownerDocument, ownerWindow } = h.app;
    let frame = ownerWindow.performance.now();
    Object.defineProperty(ownerDocument, "timeline", {
      configurable: true,
      get: () => ({ currentTime: frame }),
    });
    try {
      const renderElement = vi.spyOn(Element, "renderElement");
      const drawn = () =>
        renderElement.mock.calls.some(([drawn]) => drawn.id === element.id);
      act(() =>
        h.app.api.updateScene({
          elements: [moved(element, 10000)],
          captureUpdate: CaptureUpdateAction.NEVER,
          animateMoves: true,
        }),
      );
      expect(h.app.visibleElements).toEqual([]);
      renderElement.mockClear();
      await waitFor(() => expect(drawn()).toBe(true));
      const renderScene = vi.spyOn(StaticScene, "renderStaticScene");
      frame += 1000;
      renderElement.mockClear();
      await waitFor(() => expect(renderScene).toHaveBeenCalled());
      expect(drawn()).toBe(false);
    } finally {
      delete (ownerDocument as { timeline?: unknown }).timeline;
      restoreOriginalGetBoundingClientRect();
    }
  });

  it("stops an active glide on scene reset", async () => {
    const { element } = await setup();
    const before = h.app.ownerWindow.performance.now();
    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        captureUpdate: CaptureUpdateAction.NEVER,
        animateMoves: true,
      }),
    );
    expect(
      h.app.remoteMoves.show(before, h.app.scene.getNonDeletedElementsMap())
        .offsets.size,
    ).toBe(1);

    act(() => h.app.api.resetScene());

    expect(
      h.app.remoteMoves.show(before, h.app.scene.getNonDeletedElementsMap())
        .offsets.size,
    ).toBe(0);
  });
});
