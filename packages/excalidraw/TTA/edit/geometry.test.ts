import { describe, expect, it } from "vitest";

import {
  isTidyTree,
  layoutTree,
  lineThrough,
  makeRoom,
  overlaps,
  placeBetween,
  placeNear,
  readTree,
  typicalGaps,
} from "./geometry";

import type { Box } from "./geometry";

const box = (id: string, x: number, y: number, w = 160, h = 60): Box => ({
  id,
  x,
  y,
  w,
  h,
});

// gateway → api → queue on one row, legacy below api, auth above it
const diagram = [
  box("gateway", 280, 90),
  box("auth", 520, 0),
  box("api", 520, 90),
  box("legacy", 520, 180),
  box("queue", 760, 90),
];
const byId = (id: string) => diagram.find((candidate) => candidate.id === id)!;

describe("typicalGaps", () => {
  it("is the spacing between neighbours, each way", () => {
    expect(
      typicalGaps([box("a", 0, 0), box("b", 240, 0), box("c", 480, 0)]),
    ).toEqual({
      x: 80,
      y: 80,
    });
    expect(typicalGaps(diagram)).toEqual({ x: 80, y: 30 });
  });
});

describe("placeNear", () => {
  it("takes a free side when none is asked for", () => {
    const spot = placeNear({ w: 160, h: 60 }, byId("queue"), diagram);
    expect(spot).toMatchObject({ x: 760 + 160 + 80, y: 90 });
    expect(spot.shifts.size).toBe(0);
  });

  it("skips taken sides", () => {
    // right of auth is free; right of the gateway is the api, below it nothing
    expect(placeNear({ w: 160, h: 60 }, byId("auth"), diagram)).toMatchObject({
      x: 760,
      y: 0,
    });
    expect(
      placeNear({ w: 160, h: 60 }, byId("gateway"), diagram),
    ).toMatchObject({
      x: 280,
      y: 180,
    });
  });

  it("takes a free corner when all four sides are taken", () => {
    // the api has the queue, the legacy box, the gateway and auth around it
    const spot = placeNear({ w: 160, h: 60 }, byId("api"), diagram);
    expect(spot).toMatchObject({ x: 760, y: 180 });
    expect(spot.shifts.size).toBe(0);
  });

  it("makes room on the side asked for", () => {
    const spot = placeNear({ w: 160, h: 60 }, byId("api"), diagram, {
      side: "below",
    });
    expect(spot).toMatchObject({ x: 520, y: 180 });
    // the legacy box moves down by a box and a gap; the rest stays
    expect([...spot.shifts.keys()]).toEqual(["legacy"]);
    expect(spot.shifts.get("legacy")).toEqual({ dx: 0, dy: 90 });
  });
});

describe("makeRoom", () => {
  it("pushes what the pushed elements would run into, and nothing beside the corridor", () => {
    const column = [
      box("a", 0, 0),
      box("b", 0, 100),
      box("c", 0, 200),
      box("note", 400, 100),
    ];
    const shifts = makeRoom(
      { x: 0, y: 100, w: 160, h: 60 },
      "below",
      column.slice(1),
      40,
    );
    expect([...shifts.keys()].sort()).toEqual(["b", "c"]);
    expect(shifts.get("b")).toEqual({ dx: 0, dy: 100 });
    expect(shifts.has("note")).toBe(false);
  });

  it("leaves distant elements in the corridor alone", () => {
    const column = [box("b", 0, 100), box("far", 0, 600)];
    const shifts = makeRoom(
      { x: 0, y: 100, w: 160, h: 60 },
      "below",
      column,
      40,
    );
    expect([...shifts.keys()]).toEqual(["b"]);
  });
});

describe("makeRoom: the two canvases that pull in opposite directions", () => {
  it("a flowchart on the left, notes on the right: an insert on the left leaves the notes alone", () => {
    const flow = [
      box("start", 0, 0),
      box("check", 0, 100),
      box("ship", 0, 200),
      box("done", 0, 300),
    ];
    // sticky notes beside it, level with the flowchart's boxes
    const notes = [
      box("note-1", 420, 80, 200, 120),
      box("note-2", 420, 240, 200, 120),
    ];
    const shifts = makeRoom(
      { x: 0, y: 100, w: 160, h: 60 },
      "below",
      [...flow.slice(1), ...notes],
      40,
    );
    expect([...shifts.keys()].sort()).toEqual(["check", "done", "ship"]);
  });

  it("a grid of slides: a slide that is pushed down takes its row with it", () => {
    const slide = (id: string, column: number, row: number) =>
      box(id, column * 520, row * 310, 480, 270);
    const grid = [
      slide("s1", 0, 0),
      slide("s2", 1, 0),
      slide("s3", 2, 0),
      slide("s4", 0, 1),
      slide("s5", 1, 1),
      slide("s6", 2, 1),
    ];
    // the first slide grew by 120 px
    const grown = { x: 0, y: 0, w: 480, h: 390 };
    const shifts = makeRoom(grown, "below", grid.slice(1), 40);
    // the slide below, and the two beside that one; the first row stays
    expect([...shifts.keys()].sort()).toEqual(["s4", "s5", "s6"]);
    expect(new Set([...shifts.values()].map((shift) => shift.dy))).toEqual(
      new Set([120]),
    );
  });

  it("far apart doesn't make things a row: a note roughly level with a step isn't in line with it", () => {
    const step = box("step", 0, 110, 160, 90);
    const note = box("note", 420, 90, 220, 120);
    expect(
      lineThrough(step, [step, note], "x", 260).map((member) => member.id),
    ).toEqual(["step"]);
  });

  it("a row moves whole sideways too (a column of cards pushed right)", () => {
    const cards = [
      box("a", 0, 0, 200, 120),
      box("b", 240, 0, 200, 120),
      box("c", 240, 160, 200, 120),
    ];
    const shifts = makeRoom(
      { x: 240, y: 0, w: 200, h: 120 },
      "right",
      cards.slice(1),
      40,
    );
    expect([...shifts.keys()].sort()).toEqual(["b", "c"]);
  });
});

describe("placeBetween", () => {
  it("centres in the space when there is enough", () => {
    const a = box("a", 0, 0);
    const b = box("b", 560, 0);
    const spot = placeBetween({ w: 160, h: 60 }, a, b, [a, b], {
      gaps: { x: 40, y: 40 },
    });
    expect(spot).toMatchObject({ x: 280, y: 0 });
    expect(spot.shifts.size).toBe(0);
  });

  it("moves the far element and what follows it when there isn't", () => {
    const a = box("a", 0, 0);
    const b = box("b", 240, 0);
    const c = box("c", 480, 0);
    const spot = placeBetween({ w: 160, h: 60 }, a, b, [a, b, c]);
    expect(spot).toMatchObject({ x: 240, y: 0 });
    expect(spot.shifts.get("b")).toEqual({ dx: 240, dy: 0 });
    expect(spot.shifts.get("c")).toEqual({ dx: 240, dy: 0 });
    expect(spot.shifts.has("a")).toBe(false);
  });
});

describe("trees", () => {
  // the org chart a model drew: CEO over CTO, CFO, COO; two reports under the CTO
  const chart = () =>
    new Map(
      [
        box("ceo", 420, 40, 180, 64),
        box("cto", 160, 180, 180, 64),
        box("cfo", 420, 180, 180, 64),
        box("coo", 680, 180, 180, 64),
        box("eng", 40, 320, 180, 64),
        box("des", 280, 320, 180, 64),
      ].map((node) => [node.id, node] as const),
    );
  const edges = [
    ["ceo", "cto"],
    ["ceo", "cfo"],
    ["ceo", "coo"],
    ["cto", "eng"],
    ["cto", "des"],
  ] as const;
  const positions = (layout: Map<string, { x: number; y: number }>) =>
    Object.fromEntries([...layout].map(([id, at]) => [id, `${at.x},${at.y}`]));

  it("reads a tree off boxes and edges, and tells a tidy one", () => {
    const tree = readTree(chart(), edges)!;
    expect(tree).toMatchObject({ root: "ceo", axis: "y" });
    expect(tree.children.get("ceo")).toEqual(["cto", "cfo", "coo"]);
    expect(isTidyTree(tree, chart())).toBe(true);

    // a box dragged out of its level's line: no longer laid out as a tree
    const dragged = chart();
    dragged.set("cfo", box("cfo", 420, 230, 180, 64));
    expect(isTidyTree(readTree(dragged, edges)!, dragged)).toBe(false);
    // two parents, or a loop: not a tree
    expect(readTree(chart(), [...edges, ["cfo", "des"]])).toBe(null);
    expect(readTree(chart(), [...edges.slice(1), ["des", "cto"]])).toBe(null);
  });

  it("laid out again without a change, nothing moves", () => {
    const tree = readTree(chart(), edges)!;
    expect(positions(layoutTree(tree, chart(), chart()))).toEqual(
      Object.fromEntries(
        [...chart()].map(([id, node]) => [id, `${node.x},${node.y}`]),
      ),
    );
  });

  it("two new reports under the middle box: its neighbours make room, levels and centring hold", () => {
    const before = chart();
    const boxes = chart();
    // put anywhere by the patch; the layout says where they go
    boxes.set("ctl", box("ctl", 0, 0, 180, 64));
    boxes.set("fpa", box("fpa", 0, 0, 180, 64));
    const all = [...edges, ["cfo", "ctl"], ["cfo", "fpa"]] as const;
    const order = (id: string) =>
      before.has(id) ? 0 : id === "ctl" ? 1e6 : 2e6;
    const tree = readTree(boxes, all, order, (id) => before.has(id))!;
    expect(tree.children.get("cfo")).toEqual(["ctl", "fpa"]);
    const layout = layoutTree(tree, boxes, before);
    const at = (id: string) => ({ ...boxes.get(id)!, ...layout.get(id)! });

    // one line per level, the new boxes on the reports' line
    expect(new Set(["eng", "des", "ctl", "fpa"].map((id) => at(id).y))).toEqual(
      new Set([320]),
    );
    expect(new Set(["cto", "cfo", "coo"].map((id) => at(id).y))).toEqual(
      new Set([180]),
    );
    // in order, 60 apart like the reports that were there
    const row = ["eng", "des", "ctl", "fpa"].map(at);
    expect(
      row.slice(1).map((node, i) => node.x - (row[i].x + row[i].w)),
    ).toEqual([60, 60, 60]);
    // every parent over the middle of its children
    const centre = (id: string) => at(id).x + at(id).w / 2;
    expect(centre("cfo")).toBe((centre("ctl") + centre("fpa")) / 2);
    expect(centre("cto")).toBe((centre("eng") + centre("des")) / 2);
    expect(centre("ceo")).toBe((centre("cto") + centre("coo")) / 2);
    // nothing on top of anything
    const placed = [...boxes.keys()].map(at);
    expect(
      placed.some((a, i) => placed.some((b, j) => i < j && overlaps(a, b))),
    ).toBe(false);
  });

  it("a box that got wider pushes the next subtree along and stays over its children", () => {
    const before = chart();
    const boxes = chart();
    boxes.set("cto", box("cto", 160, 180, 320, 64));
    const layout = layoutTree(readTree(boxes, edges)!, boxes, before);
    const at = (id: string) => ({ ...boxes.get(id)!, ...layout.get(id)! });
    expect(at("cfo").x - (at("cto").x + 320)).toBe(80);
    expect(at("coo").x - (at("cfo").x + 180)).toBe(80);
    expect(at("cto").x + 160).toBe((at("eng").x + 90 + at("des").x + 90) / 2);
  });
});
