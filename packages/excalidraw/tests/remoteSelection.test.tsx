import React from "react";
import { vi } from "vitest";

import { viewportCoordsToSceneCoords } from "@excalidraw/common";

import { getClientColor } from "../clients";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer } from "./helpers/ui";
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
  // an editor left with the button down would go on answering the next
  // test's moves
  afterEach(() => mouse.up());

  const pressedAt = (clientX: number, clientY: number) =>
    viewportCoordsToSceneCoords({ clientX, clientY }, h.state);
  const lassoPath = () =>
    h.app.lassoTrail
      .getCurrentTrail()
      ?.originalPoints.map(([x, y]) => ({ x, y }));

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

  it("tells where a box selection started as soon as it shows", () => {
    mouse.downAt(10, 20);
    mouse.moveTo(60, 80);
    mouse.moveTo(100, 120);

    // nothing moves after the move that showed it
    expect(h.state.selectionElement!.width).toBeGreaterThan(0);
    expect(lastUpdate().pointer.selectionBoxOrigin).toEqual(pressedAt(10, 20));
  });

  it("tells where a lasso selection started while it's drawn, from the press", () => {
    act(() => {
      h.app.setActiveTool({ type: "lasso" });
    });
    mouse.downAt(10, 20);
    expect(lastUpdate()).toMatchObject({
      button: "down",
      pointer: { lassoOrigin: pressedAt(10, 20) },
    });

    mouse.moveTo(60, 20);
    mouse.moveTo(60, 70);
    expect(h.app.lassoTrail.hasCurrentTrail).toBe(true);
    expect(lastUpdate().pointer.lassoOrigin).toEqual(pressedAt(10, 20));

    mouse.upAt(60, 70);
    expect(lastUpdate().pointer.lassoOrigin).toBeUndefined();
  });

  it("keeps the first move of a lasso started with Ctrl+Alt on an element", () => {
    API.setElements([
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
    Keyboard.withModifierKeys({ ctrl: true, alt: true }, () => {
      mouse.downAt(10, 20);
      mouse.moveTo(110, 20);
      mouse.moveTo(110, 120);
    });

    // as collaborators get it: from the press, through every move
    expect(lassoPath()).toEqual([
      pressedAt(10, 20),
      pressedAt(110, 20),
      pressedAt(110, 120),
    ]);
  });

  it("tells only the selection shown when Alt switches between box and lasso", () => {
    mouse.downAt(10, 20);
    mouse.moveTo(40, 40);
    mouse.moveTo(70, 80);
    expect(lastUpdate().pointer.selectionBoxOrigin).toEqual(pressedAt(10, 20));

    // to a lasso, and the pointer stops
    Keyboard.withModifierKeys({ alt: true }, () => mouse.moveTo(110, 90));
    expect(lastUpdate().pointer.selectionBoxOrigin).toBeUndefined();
    expect(lastUpdate().pointer.lassoOrigin).toEqual(pressedAt(10, 20));
    // drawn as collaborators draw it: to the pointer
    expect(lassoPath()).toEqual([pressedAt(10, 20), pressedAt(110, 90)]);

    // back to a box
    mouse.moveTo(75, 90);
    expect(lastUpdate().pointer.lassoOrigin).toBeUndefined();
    mouse.moveTo(85, 110);
    expect(h.state.selectionElement!.width).toBeGreaterThan(0);
    expect(lastUpdate().pointer.selectionBoxOrigin).toEqual(pressedAt(10, 20));
  });

  it("tells where a box selection started when the drag doubles back", () => {
    mouse.downAt(10, 20);
    mouse.moveTo(40, 50);
    mouse.moveTo(70, 80);
    mouse.moveTo(130, 140);
    // back past the middle of the box it had
    mouse.moveTo(30, 40);

    expect(lastUpdate().pointer.selectionBoxOrigin).toEqual(pressedAt(10, 20));
  });

  it("tells a selection let go of on the viewport's edge", () => {
    act(() => {
      h.app.setActiveTool({ type: "lasso" });
    });
    mouse.downAt(10, 20);
    mouse.moveTo(60, 20);
    mouse.moveTo(0, 70);
    mouse.upAt(0, 70);

    expect(lastUpdate()).toMatchObject({ button: "up", pointer: { x: 0 } });
    expect(lastUpdate().pointer.lassoOrigin).toBeUndefined();
  });
});

describe("a collaborator's lasso", () => {
  const bob = "bob" as SocketId;
  const lassoAt = (
    x: number,
    t: number,
    button: "down" | "up" = "down",
    lassoOrigin = { x: 0, y: 0 },
  ) => ({
    pointer: {
      x,
      y: 0,
      tool: "pointer" as const,
      ...(button === "down" ? { lassoOrigin } : null),
    },
    button,
    samples: [{ t, x, y: 0 }],
  });
  // the trail of a collaborator's lasso, if there is one
  const trailOf = (socketId: SocketId) =>
    (
      h.app.collabLassoTrails as unknown as {
        trails: Map<
          SocketId,
          {
            hasCurrentTrail: boolean;
            currentTrail?: { originalPoints: number[][] };
          }
        >;
      }
    ).trails.get(socketId);
  const pathOf = (socketId: SocketId) =>
    trailOf(socketId)?.currentTrail?.originalPoints.map(([x, y]) => [x, y]);

  beforeEach(async () => {
    await render(<Excalidraw />);
    API.updateScene({ collaborators: new Map([[bob, { username: "Bob" }]]) });
  });

  it("draws the same dashed path as a local lasso in the collaborator's color", async () => {
    const { lassoTrail, collabLassoTrails, ownerDocument, ownerWindow } = h.app;
    const lassoOrigin = { x: 10, y: 20 };
    const nextFrame = () =>
      new Promise((resolve) => ownerWindow.requestAnimationFrame(resolve));
    act(() => {
      lassoTrail.startPath(lassoOrigin.x, lassoOrigin.y);
      for (const [x, y] of [
        [110, 20],
        [110, 70],
        [10, 120],
      ]) {
        lassoTrail.addPointToPath(x, y);
        collabLassoTrails.addCollabPoints(bob, [
          { x, y, button: "down", tool: "pointer", lassoOrigin },
        ]);
      }
    });

    await nextFrame();
    const paths = ownerDocument.querySelectorAll(
      ".SVGLayer path[stroke-dasharray]",
    );
    expect(paths).toHaveLength(2);
    const [local, remote] = paths;
    expect(local.getAttribute("d")).toBeTruthy();
    expect(remote.getAttribute("d")).toBe(local.getAttribute("d"));
    expect(remote).toHaveAttribute(
      "stroke",
      getClientColor(bob, h.state.collaborators.get(bob)),
    );
    expect(remote).toHaveAttribute("stroke-dashoffset");

    collabLassoTrails.addCollabPoints(bob, [
      { x: 10, y: 120, button: "up", tool: "pointer" },
    ]);
    await nextFrame();
    expect(remote).not.toBeInTheDocument();
    expect(local).toBeInTheDocument();
    lassoTrail.endPath();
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
      pointer: { ...pointer, lassoOrigin: undefined },
      button: "down",
      samples,
    });
    h.app.remoteCursors.frame(performance.now() + 1000);

    expect(trailOf(bob)).toBeUndefined();
  });

  it("starts where it started, as one's own does", () => {
    // the press itself went out before the lasso started
    h.app.updateCollaboratorPointer(bob, lassoAt(40, 100_033));
    h.app.updateCollaboratorPointer(bob, lassoAt(80, 100_066));
    h.app.remoteCursors.frame(performance.now() + 1000);

    expect(pathOf(bob)).toEqual([
      [0, 0],
      [40, 0],
      [80, 0],
    ]);
  });

  it("starts the next one where it started, also when the end of the one before was dropped", () => {
    h.app.updateCollaboratorPointer(
      bob,
      lassoAt(10, 100_000, "down", { x: 10, y: 0 }),
    );
    h.app.updateCollaboratorPointer(
      bob,
      lassoAt(20, 100_033, "down", { x: 10, y: 0 }),
    );
    h.app.remoteCursors.frame(performance.now() + 500);
    expect(pathOf(bob)?.[0]).toEqual([10, 0]);

    // no frame drawn for a while: what's old by the next one is dropped,
    // the release among it
    h.app.updateCollaboratorPointer(bob, lassoAt(20, 100_100, "up"));
    for (let t = 100_200; t <= 101_400; t += 100) {
      h.app.updateCollaboratorPointer(
        bob,
        lassoAt(310 + (t - 100_200) / 10, t, "down", { x: 300, y: 0 }),
      );
    }
    h.app.remoteCursors.frame(performance.now() + 5000);

    expect(pathOf(bob)?.[0]).toEqual([300, 0]);
  });

  it("is dropped when their pointer goes", () => {
    // a pointer set on the collaborator, as a host may
    API.updateScene({
      collaborators: new Map([
        [
          bob,
          {
            username: "Bob",
            pointer: {
              x: 0,
              y: 0,
              tool: "pointer",
              lassoOrigin: { x: 0, y: 0 },
            },
            button: "down",
          },
        ],
      ]),
    });
    h.app.remoteCursors.frame(performance.now() + 1000);
    expect(trailOf(bob)?.hasCurrentTrail).toBe(true);

    API.updateScene({ collaborators: new Map([[bob, { username: "Bob" }]]) });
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
