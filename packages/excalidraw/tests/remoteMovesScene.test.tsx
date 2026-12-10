import React from "react";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { Excalidraw } from "../index";
import * as StaticScene from "../renderer/staticScene";

import { API } from "./helpers/api";
import { act, render, waitFor } from "./test-utils";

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

  it("shows a moved element on its way, and has it where it is", async () => {
    const { element, onChange } = await setup();
    const rendering = vi.spyOn(StaticScene, "renderStaticScene");
    const before = performance.now();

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
        .offsets(before, h.app.scene.getNonDeletedElementsMap())
        .get(element.id),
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
      h.app.remoteMoves.offsets(
        performance.now() + 1000,
        h.app.scene.getNonDeletedElementsMap(),
      ).size,
    ).toBe(0);
    await waitFor(() =>
      expect(h.app.remoteMoves.isMoving(performance.now())).toBe(false),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    const drawn = rendering.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rendering.mock.calls.length).toBe(drawn);
  });

  it("shows a moved element where it is without it", async () => {
    const { element } = await setup();

    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        captureUpdate: CaptureUpdateAction.NEVER,
      }),
    );

    expect(h.elements[0].x).toBe(50);
    expect(
      h.app.remoteMoves.offsets(
        performance.now(),
        h.app.scene.getNonDeletedElementsMap(),
      ).size,
    ).toBe(0);
  });

  it("shows where it is an element that is on its way when the scene is reset", async () => {
    const { element } = await setup();
    const before = performance.now();
    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        captureUpdate: CaptureUpdateAction.NEVER,
        animateMoves: true,
      }),
    );
    expect(
      h.app.remoteMoves.offsets(before, h.app.scene.getNonDeletedElementsMap())
        .size,
    ).toBe(1);

    act(() => h.app.api.resetScene());

    expect(
      h.app.remoteMoves.offsets(before, h.app.scene.getNonDeletedElementsMap())
        .size,
    ).toBe(0);
  });
});
