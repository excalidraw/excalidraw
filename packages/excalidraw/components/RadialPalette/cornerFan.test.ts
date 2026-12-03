import {
  FAN_GROUP_BAND,
  FAN_ITEM_BAND,
  fanBands,
  fanCell,
  fanCellPath,
  fanFocus,
  fanOpenGroup,
  fanPoint,
  fanPolar,
  fanTarget,
} from "./cornerFan";

import type { Fan, FanCorner } from "./cornerFan";

// a phone 400 by 800, docked bottom left: tools, pens, colors and a host's
// two-stop group, in that order up from the bottom edge
const fan = (corner: FanCorner = "bottom-left"): Fan => ({
  corner,
  origin: {
    x: corner.endsWith("left") ? 0 : 400,
    y: corner.startsWith("top") ? 0 : 800,
  },
  inner: 84,
  groups: [11, 6, 9, 2],
});

/** the client point `r` out and `angle` up the quarter, in the given corner */
const at = (r: number, angle: number, corner?: FanCorner) =>
  fanPoint(fan(corner), { r, angle });

const GROUP_MID = 84 + FAN_GROUP_BAND / 2;
const ITEM_MID = 84 + FAN_GROUP_BAND + FAN_ITEM_BAND / 2;

describe("the corner fan", () => {
  it("bands out from the dock: the groups, then the items, wider", () => {
    expect(fanBands(fan())).toEqual({
      group: { from: 84, to: 84 + FAN_GROUP_BAND },
      item: {
        from: 84 + FAN_GROUP_BAND,
        to: 84 + FAN_GROUP_BAND + FAN_ITEM_BAND,
      },
    });
    expect(FAN_ITEM_BAND).toBeGreaterThan(FAN_GROUP_BAND);
  });

  it("splits the quarter evenly, the first cell along the screen's edge", () => {
    expect(fanCell(0, 4)).toEqual({ from: 0, to: 22.5 });
    expect(fanCell(3, 4)).toEqual({ from: 67.5, to: 90 });
  });

  describe.each<[FanCorner, { x: number; y: number }]>([
    ["bottom-left", { x: 100, y: 800 }],
    ["bottom-right", { x: 300, y: 800 }],
    ["top-left", { x: 100, y: 0 }],
    ["top-right", { x: 300, y: 0 }],
  ])("docked %s", (corner, alongEdge) => {
    it("measures angles off the top or bottom edge, into the screen", () => {
      expect(fanPolar(fan(corner), alongEdge)).toEqual({ r: 100, angle: 0 });
    });

    it("puts a point back where it measured it", () => {
      const point = at(150, 30, corner);
      const polar = fanPolar(fan(corner), point);
      expect(polar.r).toBeCloseTo(150);
      expect(polar.angle).toBeCloseTo(30);
    });

    it("draws each cell as a closed path on the screen", () => {
      const path = fanCellPath(
        fan(corner),
        fanBands(fan(corner)).group,
        fanCell(1, 4),
      );
      expect(path.startsWith("M ")).toBe(true);
      expect(path.endsWith("Z")).toBe(true);
      const numbers = path.match(/-?\d+\.\d+/g)!.map(Number);
      const xs = numbers.filter((_, i) => i % 2 === 0);
      // never off the screen's side
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(-0.01);
      expect(Math.max(...xs)).toBeLessThanOrEqual(400.01);
    });
  });

  it("holds a trace that strays off the screen's edge to the nearest cell", () => {
    // below the bottom edge, and past the side
    expect(fanPolar(fan(), { x: 100, y: 820 }).angle).toBe(0);
    expect(fanPolar(fan(), { x: -20, y: 700 }).angle).toBe(90);
  });

  describe("a trace", () => {
    it("is on the dock until it leaves the dock's radius", () => {
      expect(fanTarget(fan(), at(40, 45), null)).toEqual({ kind: "dock" });
      expect(fanTarget(fan(), at(83, 10), 2)).toEqual({ kind: "dock" });
    });

    it("lights the group under it in the groups' band", () => {
      expect(fanTarget(fan(), at(GROUP_MID, 10), null)).toEqual({
        kind: "group",
        group: 0,
      });
      expect(fanTarget(fan(), at(GROUP_MID, 80), null)).toEqual({
        kind: "group",
        group: 3,
      });
    });

    it("zooms into the group it crosses out of, its items spread over the quarter", () => {
      // straight out from the dock, across the pens (22.5 to 45 degrees)
      const crossed = fanTarget(fan(), at(ITEM_MID, 30), null);
      expect(crossed).toEqual({ kind: "item", group: 1, item: 2 });
      expect(fanFocus(crossed)).toBe(1);
    });

    it("keeps the group it zoomed into while it sweeps the items", () => {
      // at 85 degrees, over the host's group, a trace out among the pens'
      // items is on the last pen, not on a host stop
      expect(fanTarget(fan(), at(ITEM_MID, 85), 1)).toEqual({
        kind: "item",
        group: 1,
        item: 5,
      });
      expect(fanTarget(fan(), at(ITEM_MID, 1), 1)).toEqual({
        kind: "item",
        group: 1,
        item: 0,
      });
    });

    it("zooms into the group it was on, even crossing out at another's angle", () => {
      // a fast thumb's next sample may be past the line between two groups
      expect(fanTarget(fan(), at(ITEM_MID, 10), 1)).toEqual({
        kind: "item",
        group: 1,
        item: 0,
      });
    });

    it("lets go of the group once it comes back in", () => {
      const back = fanTarget(fan(), at(GROUP_MID, 80), 1);
      expect(back).toEqual({ kind: "group", group: 3 });
      expect(fanFocus(back)).toBe(3);
      expect(fanFocus({ kind: "dock" })).toBeNull();
    });

    it("reaches past the item band without dropping what it is over", () => {
      expect(fanTarget(fan(), at(1000, 89.9), 3)).toEqual({
        kind: "item",
        group: 3,
        item: 1,
      });
    });

    it("finds no group in a fan with none", () => {
      expect(
        fanTarget({ ...fan(), groups: [] }, at(ITEM_MID, 30), null),
      ).toEqual({ kind: "dock" });
    });
  });

  it("opens the items of the group zoomed into, or under the trace", () => {
    expect(fanOpenGroup(null)).toBeNull();
    expect(fanOpenGroup({ kind: "dock" })).toBeNull();
    expect(fanOpenGroup({ kind: "group", group: 2 })).toBe(2);
    expect(fanOpenGroup({ kind: "item", group: 1, item: 3 })).toBe(1);
  });
});
