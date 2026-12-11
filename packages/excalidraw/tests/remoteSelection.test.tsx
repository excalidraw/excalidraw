import React from "react";
import { vi } from "vitest";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Pointer } from "./helpers/ui";
import { act, render, unmountComponent } from "./test-utils";

import type { ExcalidrawProps, SocketId } from "../types";

unmountComponent();

const { h } = window;
const mouse = new Pointer("mouse");

const onPointerUpdate =
  vi.fn<NonNullable<ExcalidrawProps["onPointerUpdate"]>>();
const lastUpdate = () => onPointerUpdate.mock.calls.at(-1)![0];

describe("onPointerUpdate", () => {
  beforeEach(async () => {
    onPointerUpdate.mockClear();
    await render(<Excalidraw onPointerUpdate={onPointerUpdate} />);
  });

  // The box is sized from the second move on, and the pointer is told
  // before each move drags it: it's told with the box from the third.

  it("tells where a box selection started while it's dragged", () => {
    mouse.downAt(10, 20);
    mouse.moveTo(40, 50);
    mouse.moveTo(60, 70);
    mouse.moveTo(110, 120);

    const box = h.state.selectionElement!;
    expect(lastUpdate()).toMatchObject({
      button: "down",
      pointer: { selectionBoxOrigin: { x: box.x, y: box.y } },
    });

    mouse.upAt(110, 120);
    expect(lastUpdate().pointer.selectionBoxOrigin).toBeUndefined();
  });

  it("tells where it started when dragged up and to the left", () => {
    mouse.downAt(110, 120);
    mouse.moveTo(80, 90);
    mouse.moveTo(60, 70);
    mouse.moveTo(10, 20);

    const box = h.state.selectionElement!;
    expect(lastUpdate().pointer.selectionBoxOrigin).toEqual({
      x: box.x + box.width,
      y: box.y + box.height,
    });
  });

  it("tells no box while an element is dragged", () => {
    API.setElements([
      // filled: pressed inside, it's what is dragged
      API.createElement({
        type: "rectangle",
        x: 0,
        y: 0,
        width: 50,
        height: 50,
        backgroundColor: "red",
        fillStyle: "solid",
      }),
    ]);

    mouse.downAt(25, 25);
    mouse.moveTo(40, 40);
    mouse.moveTo(60, 60);
    mouse.moveTo(90, 90);

    expect(h.elements[0].x).toBeGreaterThan(0);
    expect(
      onPointerUpdate.mock.calls.some(
        ([{ pointer }]) => pointer.selectionBoxOrigin,
      ),
    ).toBe(false);
  });

  it("tells a lasso selection is drawn while it is", () => {
    act(() => {
      h.app.setActiveTool({ type: "lasso" });
    });
    mouse.downAt(10, 20);
    mouse.moveTo(60, 20);
    mouse.moveTo(60, 70);

    expect(h.app.lassoTrail.hasCurrentTrail).toBe(true);
    expect(lastUpdate()).toMatchObject({
      button: "down",
      pointer: { lasso: true },
    });

    mouse.upAt(60, 70);
    expect(lastUpdate().pointer.lasso).toBeUndefined();
  });
});

describe("a collaborator's lasso", () => {
  const bob = "bob" as SocketId;
  const lassoAt = (x: number, t: number, button: "down" | "up" = "down") => ({
    pointer: {
      x,
      y: 0,
      tool: "pointer" as const,
      ...(button === "down" ? { lasso: true } : null),
    },
    button,
    samples: [{ t, x, y: 0 }],
  });
  // the trail of a collaborator's lasso, if there is one
  const trailOf = (socketId: SocketId) =>
    (
      h.app.collabLassoTrails as unknown as {
        trails: Map<SocketId, { hasCurrentTrail: boolean }>;
      }
    ).trails.get(socketId);

  beforeEach(async () => {
    await render(<Excalidraw />);
    API.updateScene({ collaborators: new Map([[bob, { username: "Bob" }]]) });
  });

  it("is traced while their cursor plays it back, and gone once let go", () => {
    h.app.updateCollaboratorPointer(bob, lassoAt(0, 100_000));
    h.app.updateCollaboratorPointer(bob, lassoAt(40, 100_033));
    h.app.remoteCursors.frame(performance.now() + 1000);
    expect(trailOf(bob)?.hasCurrentTrail).toBe(true);

    h.app.updateCollaboratorPointer(bob, lassoAt(40, 100_066, "up"));
    h.app.remoteCursors.frame(performance.now() + 2000);
    expect(trailOf(bob)?.hasCurrentTrail).toBe(false);
  });

  it("isn't traced for a pointer that only moves", () => {
    const { pointer, samples } = lassoAt(0, 100_000);
    h.app.updateCollaboratorPointer(bob, {
      pointer: { ...pointer, lasso: undefined },
      button: "down",
      samples,
    });
    h.app.remoteCursors.frame(performance.now() + 1000);

    expect(trailOf(bob)).toBeUndefined();
  });

  it("is dropped when they leave", () => {
    h.app.updateCollaboratorPointer(bob, lassoAt(0, 100_000));
    h.app.remoteCursors.frame(performance.now() + 1000);
    expect(trailOf(bob)).toBeDefined();

    API.updateScene({ collaborators: new Map() });
    expect(trailOf(bob)).toBeUndefined();
  });
});
