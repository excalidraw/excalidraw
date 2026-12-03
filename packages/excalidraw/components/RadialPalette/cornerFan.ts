import type { ClientPoint } from "./radialPaletteController";

/**
 * The fan a host's corner dock opens while a press is held on it: Raskin's
 * quasimode, traced like a swipe keyboard. Groups fan out in a band round the
 * dock; pushing a trace past the band zooms into the group under it, whose
 * items then spread over the whole quarter in the next band out; lifting
 * picks what the trace is over. Back on the dock, it picks nothing.
 */

/** a corner of the screen a host docks the palette in */
export type FanCorner =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

/** how deep each band is, in CSS px: a thumb wide for the groups, more for
 * the items, so a group's items are wider apart than the groups were */
export const FAN_GROUP_BAND = 76;
export const FAN_ITEM_BAND = 124;

/** the dock's own radius, when the host names none */
export const FAN_DOCK_RADIUS = 84;

/** the fan's quarter, in degrees from the screen's bottom or top edge (0)
 * to its left or right edge (90) */
const QUARTER = 90;

export type Fan = Readonly<{
  corner: FanCorner;
  /** the screen corner the dock sits in, in client coordinates */
  origin: ClientPoint;
  /** the dock's radius: inside it is the dock */
  inner: number;
  /** how many items each group holds, in fan order */
  groups: readonly number[];
}>;

export type FanTarget =
  | Readonly<{ kind: "dock" }>
  | Readonly<{ kind: "group"; group: number }>
  | Readonly<{ kind: "item"; group: number; item: number }>;

/** a polar point round the corner: its distance and its angle off the edge */
export type FanPolar = Readonly<{ r: number; angle: number }>;

/** the way into the screen from `corner`: +1 or -1 on each axis */
export const fanSigns = (corner: FanCorner) => ({
  x: corner.endsWith("left") ? 1 : -1,
  y: corner.startsWith("top") ? 1 : -1,
});

/** where `point` is round the corner; its angle is clamped to the quarter,
 * so a trace that strays off the screen's edge stays on the nearest cell */
export const fanPolar = (fan: Fan, point: ClientPoint): FanPolar => {
  const signs = fanSigns(fan.corner);
  const across = signs.x * (point.x - fan.origin.x);
  const up = signs.y * (point.y - fan.origin.y);
  const degrees = (Math.atan2(up, across) * 180) / Math.PI;
  return {
    r: Math.hypot(across, up),
    angle: Math.min(QUARTER, Math.max(0, degrees)),
  };
};

/** the client point at `r` and `angle` round the corner */
export const fanPoint = (fan: Fan, { r, angle }: FanPolar): ClientPoint => {
  const signs = fanSigns(fan.corner);
  const radians = (angle * Math.PI) / 180;
  return {
    x: fan.origin.x + signs.x * r * Math.cos(radians),
    y: fan.origin.y + signs.y * r * Math.sin(radians),
  };
};

/** the radii each band spans */
export const fanBands = (fan: Fan) => {
  const group = { from: fan.inner, to: fan.inner + FAN_GROUP_BAND };
  return { group, item: { from: group.to, to: group.to + FAN_ITEM_BAND } };
};

/** the angles cell `index` of `count` spans, the first along the edge the
 * corner shares with the screen's bottom or top */
export const fanCell = (index: number, count: number) => {
  const width = QUARTER / Math.max(1, count);
  return { from: index * width, to: (index + 1) * width };
};

const cellAt = (angle: number, count: number) =>
  Math.min(count - 1, Math.floor((angle / QUARTER) * count));

/**
 * What a trace at `point` is over, given `focus`: the group it was last on
 * (`fanFocus`). In the groups' band that is whatever group is under it; out
 * among the items it is the group it pushed out of, which it keeps as it
 * sweeps the items, so a thumb that wanders over another group's angle stays
 * among the items it zoomed into. It lets go once it comes back in.
 */
export const fanTarget = (
  fan: Fan,
  point: ClientPoint,
  focus: number | null,
): FanTarget => {
  const { r, angle } = fanPolar(fan, point);
  const bands = fanBands(fan);
  if (r < bands.group.from || !fan.groups.length) {
    return { kind: "dock" };
  }
  const under = cellAt(angle, fan.groups.length);
  if (r < bands.group.to) {
    return { kind: "group", group: under };
  }
  const group = focus ?? under;
  const items = fan.groups[group] ?? 0;
  return items
    ? { kind: "item", group, item: cellAt(angle, items) }
    : { kind: "group", group };
};

/** the group a trace that reached `target` zooms into if it pushes out:
 * the group it is on, or among whose items it is */
export const fanFocus = (target: FanTarget): number | null =>
  target.kind === "dock" ? null : target.group;

/** the group a fan shows the items of: the one zoomed into, else the one
 * under the trace, else none */
export const fanOpenGroup = (target: FanTarget | null): number | null =>
  target && target.kind !== "dock" ? target.group : null;

/** an SVG path for a cell of a band, in client coordinates less `offset`
 * (the editor's own corner) */
export const fanCellPath = (
  fan: Fan,
  band: Readonly<{ from: number; to: number }>,
  cell: Readonly<{ from: number; to: number }>,
  offset: ClientPoint = { x: 0, y: 0 },
) => {
  const at = (r: number, angle: number) => {
    const { x, y } = fanPoint(fan, { r, angle });
    return `${(x - offset.x).toFixed(2)} ${(y - offset.y).toFixed(2)}`;
  };
  // the arcs sweep one way or the other as the corner mirrors the quarter
  const signs = fanSigns(fan.corner);
  const outward = signs.x * signs.y > 0 ? 1 : 0;
  const inward = 1 - outward;
  const large = cell.to - cell.from > 180 ? 1 : 0;
  return [
    `M ${at(band.from, cell.from)}`,
    `L ${at(band.to, cell.from)}`,
    `A ${band.to} ${band.to} 0 ${large} ${outward} ${at(band.to, cell.to)}`,
    `L ${at(band.from, cell.to)}`,
    `A ${band.from} ${band.from} 0 ${large} ${inward} ${at(
      band.from,
      cell.from,
    )}`,
    "Z",
  ].join(" ");
};
