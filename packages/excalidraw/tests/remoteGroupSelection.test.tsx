import React from "react";
import { vi } from "vitest";

import { getClientColor } from "../clients";
import { Excalidraw } from "../index";
import { renderInteractiveScene } from "../renderer/interactiveScene";
import * as InteractiveScene from "../renderer/interactiveScene";

import { API } from "./helpers/api";
import { render, waitFor } from "./test-utils";

import type { MockInstance } from "vitest";

import type { Collaborator, SocketId } from "../types";

const { h } = window;

const alice = "alice" as SocketId;
// (picked for a color that differs from alice's)
const carol = "carol" as SocketId;

const rect = (id: string, x: number, groupIds: string[] = []) =>
  API.createElement({
    type: "rectangle",
    id,
    x,
    y: 0,
    width: 100,
    height: 100,
    groupIds,
  });

const select = (selections: [SocketId, string[]][]) =>
  API.updateScene({
    collaborators: new Map<SocketId, Collaborator>(
      selections.map(([socketId, ids]) => [
        socketId,
        {
          username: socketId,
          selectedElementIds: Object.fromEntries(
            ids.map((id) => [id, true as const]),
          ),
        },
      ]),
    ),
  });

/** color & width of the outlines drawn by the last render */
const getOutlines = (spy: MockInstance<typeof renderInteractiveScene>) => {
  const config = spy.mock.calls.at(-1)![0];
  const context = config.canvas!.getContext("2d")!;
  const outlines: { color: string; width: number }[] = [];
  const strokeRect = vi
    .spyOn(context, "strokeRect")
    .mockImplementation((_x, _y, width) => {
      outlines.push({ color: String(context.strokeStyle), width });
    });
  renderInteractiveScene(config);
  strokeRect.mockRestore();
  return outlines;
};

describe("a collaborator's selected group", () => {
  const spy = vi.spyOn(InteractiveScene, "renderInteractiveScene");
  const colorOf = (socketId: SocketId) =>
    getClientColor(socketId, h.state.collaborators.get(socketId));

  /** outlines in the collaborator's color */
  const outlinesOf = async (socketId: SocketId, count: number) => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.strokeStyle = colorOf(socketId);
    const color = String(context.strokeStyle);
    let outlines: { color: string; width: number }[] = [];
    await waitFor(() => {
      outlines = getOutlines(spy).filter((outline) => outline.color === color);
      expect(outlines).toHaveLength(count);
    });
    return outlines.map(({ width }) => width);
  };

  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  it("is outlined as one", async () => {
    API.setElements([rect("a", 0, ["g"]), rect("b", 200, ["g"])]);
    select([[alice, ["a", "b"]]]);

    const [width] = await outlinesOf(alice, 1);
    expect(width).toBeGreaterThan(300);
  });

  it("is outlined by its outermost group", async () => {
    API.setElements([
      rect("a", 0, ["inner", "outer"]),
      rect("b", 200, ["inner", "outer"]),
      rect("c", 400, ["outer"]),
    ]);
    select([[alice, ["a", "b", "c"]]]);

    const [width] = await outlinesOf(alice, 1);
    expect(width).toBeGreaterThan(500);
  });

  it("isn't outlined when only some of its elements are selected", async () => {
    API.setElements([rect("a", 0, ["g"]), rect("b", 200, ["g"])]);
    select([[alice, ["a"]]]);

    const [width] = await outlinesOf(alice, 1);
    expect(width).toBeLessThan(200);
  });

  it("is told apart by collaborator", async () => {
    API.setElements([
      rect("a", 0, ["g"]),
      rect("b", 200, ["g"]),
      rect("c", 400),
    ]);
    select([
      [alice, ["a", "b", "c"]],
      [carol, ["b"]],
    ]);

    const [element, group] = (await outlinesOf(alice, 2)).sort((a, b) => a - b);
    expect(element).toBeLessThan(200);
    expect(group).toBeGreaterThan(300);
    const [width] = await outlinesOf(carol, 1);
    expect(width).toBeLessThan(200);
  });
});
