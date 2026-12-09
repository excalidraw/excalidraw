/**
 * Where a new element goes and what has to move for it. The model never writes coordinates in a
 * patch: it names a relation ("near #api", "between #a and #b") and this code does the rest.
 * Plain boxes in, plain boxes out, so the same code can run in the editor later.
 */

export type Box = { id: string; x: number; y: number; w: number; h: number };
export type Size = { w: number; h: number };
export type Side = "right" | "left" | "above" | "below";
export type Shift = { dx: number; dy: number };

export type Placement = {
  x: number;
  y: number;
  /** elements that have to move to make room, by id */
  shifts: Map<string, Shift>;
};

const DEFAULT_GAP = 40;
/** How far apart, in gaps, two boxes can be and still be neighbours in a row or column. */
const LINE_REACH = 2.5;
/** How far a box may begin before another ends and still come after it. */
const AFTER_TOLERANCE = 0.5;
/** Without a side given, the order in which free sides are tried. */
const SIDE_ORDER: readonly Side[] = ["right", "below", "left", "above"];

const DIRECTION: Record<Side, Shift> = {
  right: { dx: 1, dy: 0 },
  left: { dx: -1, dy: 0 },
  below: { dx: 0, dy: 1 },
  above: { dx: 0, dy: -1 },
};

export const overlaps = (a: Omit<Box, "id">, b: Omit<Box, "id">, margin = 0) =>
  a.x < b.x + b.w + margin &&
  b.x < a.x + a.w + margin &&
  a.y < b.y + b.h + margin &&
  b.y < a.y + a.h + margin;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

export type Gaps = { x: number; y: number };

/**
 * The spacing the drawing already uses, sideways and downwards: for every box, the distance to
 * its nearest neighbour straight to the right and straight below; the median of each.
 */
export const typicalGaps = (boxes: readonly Box[]): Gaps => {
  const gaps: Record<"x" | "y", number[]> = { x: [], y: [] };
  for (const box of boxes) {
    const nearest = { x: Infinity, y: Infinity };
    for (const other of boxes) {
      if (other === box) {
        continue;
      }
      const sameRow = other.y < box.y + box.h && box.y < other.y + other.h;
      const sameColumn = other.x < box.x + box.w && box.x < other.x + other.w;
      if (sameRow && other.x >= box.x + box.w) {
        nearest.x = Math.min(nearest.x, other.x - (box.x + box.w));
      }
      if (sameColumn && other.y >= box.y + box.h) {
        nearest.y = Math.min(nearest.y, other.y - (box.y + box.h));
      }
    }
    for (const axis of ["x", "y"] as const) {
      if (Number.isFinite(nearest[axis]) && nearest[axis] > 0) {
        gaps[axis].push(nearest[axis]);
      }
    }
  }
  const x = gaps.x.length ? Math.round(median(gaps.x)) : undefined;
  const y = gaps.y.length ? Math.round(median(gaps.y)) : undefined;
  // a drawing that only runs one way lends its spacing to the other
  return { x: x ?? y ?? DEFAULT_GAP, y: y ?? x ?? DEFAULT_GAP };
};

/**
 * The spacing around one box: the distance to its nearest neighbour on either side, sideways and
 * up or down. Where it has none, the drawing's typical spacing.
 */
export const gapsAround = (anchor: Box, boxes: readonly Box[]): Gaps => {
  const nearest = { x: Infinity, y: Infinity };
  for (const other of boxes) {
    if (other.id === anchor.id) {
      continue;
    }
    const sameRow =
      other.y < anchor.y + anchor.h && anchor.y < other.y + other.h;
    const sameColumn =
      other.x < anchor.x + anchor.w && anchor.x < other.x + other.w;
    const sideways = Math.max(
      other.x - (anchor.x + anchor.w),
      anchor.x - (other.x + other.w),
    );
    const updown = Math.max(
      other.y - (anchor.y + anchor.h),
      anchor.y - (other.y + other.h),
    );
    if (sameRow && sideways > 0) {
      nearest.x = Math.min(nearest.x, sideways);
    }
    if (sameColumn && updown > 0) {
      nearest.y = Math.min(nearest.y, updown);
    }
  }
  const typical = typicalGaps([
    anchor,
    ...boxes.filter((box) => box.id !== anchor.id),
  ]);
  return {
    x: Number.isFinite(nearest.x) ? Math.round(nearest.x) : typical.x,
    y: Number.isFinite(nearest.y) ? Math.round(nearest.y) : typical.y,
  };
};

/**
 * The distance from a box to what comes after it on one side: the nearest of the boxes level
 * with it that begin where it ends, or further on. Undefined when nothing does.
 */
export const gapBeyond = (
  anchor: Omit<Box, "id">,
  side: "right" | "below",
  boxes: readonly Box[],
): number | undefined => {
  const [along, size, across, extent] =
    side === "right"
      ? (["x", "w", "y", "h"] as const)
      : (["y", "h", "x", "w"] as const);
  const end = anchor[along] + anchor[size];
  const distances = boxes
    .filter(
      (box) =>
        box[across] < anchor[across] + anchor[extent] &&
        anchor[across] < box[across] + box[extent] &&
        box[along] >= end - AFTER_TOLERANCE,
    )
    .map((box) => Math.max(0, box[along] - end));
  return distances.length ? Math.round(Math.min(...distances)) : undefined;
};

const gapFor = (side: Side, gaps: Gaps) =>
  side === "right" || side === "left" ? gaps.x : gaps.y;

const beside = (size: Size, anchor: Box, side: Side, gap: number) => {
  switch (side) {
    case "right":
      return {
        x: anchor.x + anchor.w + gap,
        y: anchor.y + (anchor.h - size.h) / 2,
      };
    case "left":
      return {
        x: anchor.x - gap - size.w,
        y: anchor.y + (anchor.h - size.h) / 2,
      };
    case "below":
      return {
        x: anchor.x + (anchor.w - size.w) / 2,
        y: anchor.y + anchor.h + gap,
      };
    case "above":
      return {
        x: anchor.x + (anchor.w - size.w) / 2,
        y: anchor.y - gap - size.h,
      };
  }
};

const shifted = (box: Box, shift: Shift, amount: number): Box => ({
  ...box,
  x: box.x + shift.dx * amount,
  y: box.y + shift.dy * amount,
});

/**
 * Whether two boxes sit in one row (for a push up or down) or one column (for a push sideways):
 * level with each other and equally tall (or wide), and no further apart than neighbours in a
 * row are. A grid of slides is rows of these; a note that happens to be beside a flowchart isn't.
 */
const inOneLine = (a: Box, b: Box, side: Side, gap: number) => {
  const vertical = side === "below" || side === "above";
  const [start, size, across, acrossSize] = vertical
    ? (["y", "h", "x", "w"] as const)
    : (["x", "w", "y", "h"] as const);
  // by the boxes' own size: however far apart two things are, level means level
  const tolerance = Math.max(4, Math.min(a[size], b[size]) / 10);
  const apart = Math.max(
    b[across] - (a[across] + a[acrossSize]),
    a[across] - (b[across] + b[acrossSize]),
  );
  return (
    Math.abs(a[start] - b[start]) <= tolerance &&
    Math.abs(a[size] - b[size]) <= tolerance &&
    apart > 0 &&
    apart <= LINE_REACH * gap
  );
};

/**
 * The row (`axis: "x"`) or column (`"y"`) a box is part of: the boxes level with it, equally
 * sized across, each a neighbour's reach from the next. In order along the axis; just the box
 * itself when it has no such neighbours.
 */
export const lineThrough = (
  anchor: Box,
  boxes: readonly Box[],
  axis: "x" | "y",
  gap: number,
): Box[] => {
  const side: Side = axis === "x" ? "below" : "right";
  const line = new Map([[anchor.id, anchor]]);
  for (let changed = true; changed; ) {
    changed = false;
    for (const box of boxes) {
      if (
        !line.has(box.id) &&
        [...line.values()].some((member) => inOneLine(member, box, side, gap))
      ) {
        line.set(box.id, box);
        changed = true;
      }
    }
  }
  return [...line.values()].sort((a, b) => a[axis] - b[axis]);
};

/**
 * Pushes what is in the way of `inserted` towards `side`, by one common amount, so the pushed
 * elements keep their arrangement. An element is pushed when the inserted box or an already
 * pushed element would come closer to it than `clearance` the way the push goes, or when it is
 * in one row (or column) with a pushed element: a row moves whole. Elements that are merely further along in that
 * direction but not in the way stay, however wide the canvas is.
 */
export const makeRoom = (
  inserted: Omit<Box, "id">,
  side: Side,
  obstacles: readonly Box[],
  gap: number,
): Map<string, Shift> => {
  const direction = DIRECTION[side];
  const clearance = gap / 2;
  // in the way: in the path of the push, and closer than the clearance along it. What stands
  // beside the path isn't, however close (a wide gap would otherwise reach around corners).
  const sideways = side === "right" || side === "left";
  const inTheWay = (a: Omit<Box, "id">, b: Omit<Box, "id">) =>
    overlaps(a, b, clearance) &&
    (sideways
      ? a.y < b.y + b.h && b.y < a.y + a.h
      : a.x < b.x + b.w && b.x < a.x + a.w);
  const hit = obstacles.filter((box) => inTheWay(inserted, box));
  if (!hit.length) {
    return new Map();
  }
  // far enough that every element hit ends up one gap beyond the inserted box
  const amount = Math.max(
    ...hit.map((box) => {
      switch (side) {
        case "right":
          return inserted.x + inserted.w + gap - box.x;
        case "left":
          return box.x + box.w + gap - inserted.x;
        case "below":
          return inserted.y + inserted.h + gap - box.y;
        default:
          // above
          return box.y + box.h + gap - inserted.y;
      }
    }),
  );
  const pushed = new Map(hit.map((box) => [box.id, box]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const box of obstacles) {
      if (pushed.has(box.id)) {
        continue;
      }
      for (const mover of pushed.values()) {
        if (
          inTheWay(shifted(mover, direction, amount), box) ||
          inOneLine(mover, box, side, gap)
        ) {
          pushed.set(box.id, box);
          changed = true;
          break;
        }
      }
    }
  }
  return new Map(
    [...pushed.keys()].map((id) => [
      id,
      { dx: direction.dx * amount, dy: direction.dy * amount },
    ]),
  );
};

/**
 * A spot for a new element next to `anchor`. With a side: that side, making room when it is
 * taken. Without: the first free side, then the first free corner (beside the neighbour on one
 * side, level with the neighbour on another), and only when all are taken, room on the first side.
 */
export const placeNear = (
  size: Size,
  anchor: Box,
  obstacles: readonly Box[],
  options: { side?: Side; gaps?: Gaps } = {},
): Placement => {
  const gaps = options.gaps ?? gapsAround(anchor, obstacles);
  const clearance = Math.min(gaps.x, gaps.y) / 2;
  const others = obstacles.filter((box) => box.id !== anchor.id);
  const isFree = (spot: { x: number; y: number }) =>
    !others.some((box) => overlaps({ ...spot, ...size }, box, clearance));
  const sides = options.side ? [options.side] : SIDE_ORDER;
  for (const side of sides) {
    const spot = beside(size, anchor, side, gapFor(side, gaps));
    if (isFree(spot)) {
      return { ...spot, shifts: new Map() };
    }
  }
  if (!options.side) {
    for (const horizontal of ["right", "left"] as const) {
      for (const vertical of ["below", "above"] as const) {
        const spot = {
          x: beside(size, anchor, horizontal, gaps.x).x,
          y: beside(size, anchor, vertical, gaps.y).y,
        };
        if (isFree(spot)) {
          return { ...spot, shifts: new Map() };
        }
      }
    }
  }
  const side = sides[0];
  const gap = gapFor(side, gaps);
  const spot = beside(size, anchor, side, gap);
  return { ...spot, shifts: makeRoom({ ...spot, ...size }, side, others, gap) };
};

/**
 * A spot for a new element between `a` and `b`, on the line through their centres. When the two
 * are too close, `b` and what lies beyond it move away from `a`.
 */
export const placeBetween = (
  size: Size,
  a: Box,
  b: Box,
  obstacles: readonly Box[],
  options: { gaps?: Gaps } = {},
): Placement => {
  const gaps = options.gaps ?? gapsAround(a, obstacles);
  const others = obstacles.filter((box) => box.id !== a.id);
  const centre = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
  const from = centre(a);
  const to = centre(b);
  const horizontal = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
  const side: Side = horizontal
    ? to.x >= from.x
      ? "right"
      : "left"
    : to.y >= from.y
    ? "below"
    : "above";
  const gap = gapFor(side, gaps);
  const spot = beside(size, a, side, gap);
  // keep to the line between the two when they aren't level
  if (horizontal) {
    spot.y = (from.y + to.y) / 2 - size.h / 2;
  } else {
    spot.x = (from.x + to.x) / 2 - size.w / 2;
  }
  const free = horizontal
    ? side === "right"
      ? b.x - (a.x + a.w)
      : a.x - (b.x + b.w)
    : side === "below"
    ? b.y - (a.y + a.h)
    : a.y - (b.y + b.h);
  const needed = (horizontal ? size.w : size.h) + 2 * gap;
  if (free >= needed) {
    // centred in the space there is
    const slack = (free - needed) / 2;
    return {
      x: spot.x + DIRECTION[side].dx * slack,
      y: spot.y + DIRECTION[side].dy * slack,
      shifts: new Map(),
    };
  }
  return { ...spot, shifts: makeRoom({ ...spot, ...size }, side, others, gap) };
};

// ---- trees -------------------------------------------------------------------------------------

/**
 * A tree as it is read off the canvas: boxes are nodes, arrows bound at both ends are edges
 * (parent → child). `axis` is the way its levels follow each other: `y` for a tree that grows
 * downwards (an org chart), `x` for one that grows to the right.
 */
export type Tree = {
  root: string;
  /** in the order the children are in across the tree */
  children: Map<string, string[]>;
  depth: Map<string, number>;
  axis: "x" | "y";
};

type Along = { start: "x" | "y"; size: "w" | "h" };
const alongOf = (axis: "x" | "y"): { level: Along; cross: Along } =>
  axis === "y"
    ? { level: { start: "y", size: "h" }, cross: { start: "x", size: "w" } }
    : { level: { start: "x", size: "w" }, cross: { start: "y", size: "h" } };

const mid = (box: Box, { start, size }: Along) => box[start] + box[size] / 2;

/**
 * The tree that boxes and edges form, or null when they don't: one root, one parent each, all
 * connected, every child further along than its parent. `order` gives the cross position used to
 * order siblings (new nodes can be given one after their existing siblings).
 */
export const readTree = (
  boxes: ReadonlyMap<string, Box>,
  edges: readonly (readonly [string, string])[],
  order: (id: string) => number = () => 0,
  /** boxes that are where the tree put them; the others (new ones) don't say which way it runs */
  isPlaced: (id: string) => boolean = () => true,
): Tree | null => {
  if (boxes.size < 2 || edges.length !== boxes.size - 1) {
    return null;
  }
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  let down = 0;
  let right = 0;
  for (const [from, to] of edges) {
    const [a, b] = [boxes.get(from), boxes.get(to)];
    if (!a || !b || from === to || parent.has(to)) {
      return null;
    }
    parent.set(to, from);
    children.set(from, [...(children.get(from) ?? []), to]);
    if (isPlaced(from) && isPlaced(to)) {
      down += b.y + b.h / 2 - (a.y + a.h / 2);
      right += b.x + b.w / 2 - (a.x + a.w / 2);
    }
  }
  const roots = [...boxes.keys()].filter((id) => !parent.has(id));
  if (roots.length !== 1) {
    return null;
  }
  const axis = Math.abs(down) >= Math.abs(right) ? "y" : "x";
  if ((axis === "y" ? down : right) <= 0) {
    return null;
  }
  const { cross } = alongOf(axis);
  const depth = new Map<string, number>([[roots[0], 0]]);
  const queue = [roots[0]];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    const own = children.get(id) ?? [];
    own.sort(
      (a, b) =>
        mid(boxes.get(a)!, cross) +
        order(a) -
        (mid(boxes.get(b)!, cross) + order(b)),
    );
    for (const child of own) {
      depth.set(child, depth.get(id)! + 1);
      queue.push(child);
    }
  }
  // (a cycle off to the side would leave nodes unreached)
  return depth.size === boxes.size
    ? { root: roots[0], children, depth, axis }
    : null;
};

const levelsOf = (tree: Tree) => {
  const levels: string[][] = [];
  for (const [id, depth] of tree.depth) {
    (levels[depth] ??= []).push(id);
  }
  return levels;
};

/**
 * Whether a tree is laid out as one: every level in a line, every parent centred over its
 * children, no two boxes of a level on top of each other. A tree like that can be laid out again
 * around a change without the rest of it looking different afterwards.
 */
export const isTidyTree = (
  tree: Tree,
  boxes: ReadonlyMap<string, Box>,
): boolean => {
  const { level, cross } = alongOf(tree.axis);
  for (const ids of levelsOf(tree)) {
    const members = ids.map((id) => boxes.get(id)!);
    const tolerance = Math.max(
      6,
      Math.min(...members.map((box) => box[level.size])) / 5,
    );
    const starts = members.map((box) => box[level.start]);
    const mids = members.map((box) => mid(box, level));
    // level with each other by their near edge or by their middle
    if (
      Math.max(...starts) - Math.min(...starts) > tolerance &&
      Math.max(...mids) - Math.min(...mids) > tolerance
    ) {
      return false;
    }
    const sorted = [...members].sort((a, b) => a[cross.start] - b[cross.start]);
    if (
      sorted.some(
        (box, i) =>
          i > 0 &&
          box[cross.start] <
            sorted[i - 1][cross.start] + sorted[i - 1][cross.size],
      )
    ) {
      return false;
    }
  }
  for (const [id, own] of tree.children) {
    const box = boxes.get(id)!;
    const first = boxes.get(own[0])!;
    const last = boxes.get(own.at(-1)!)!;
    const tolerance = Math.max(8, box[cross.size] / 8);
    if (
      Math.abs(mid(box, cross) - (mid(first, cross) + mid(last, cross)) / 2) >
      tolerance
    ) {
      return false;
    }
  }
  return true;
};

/**
 * Lays a tree out again around a change, moving as little as it can. `before` has the boxes that
 * were there, where they were; `boxes` all of them as big as they are now.
 *
 * - Siblings that were there keep their distance where there is still room, and get as much more
 *   as is needed (a subtree that grew pushes the next one along). New siblings follow at the
 *   spacing of their level.
 * - Every parent is centred over its children again.
 * - A level stays where it was; a new one follows at the distance the levels have.
 * - The whole is put where the boxes that were there move least.
 */
export const layoutTree = (
  tree: Tree,
  boxes: ReadonlyMap<string, Box>,
  before: ReadonlyMap<string, Box>,
): Map<string, { x: number; y: number }> => {
  const { level, cross } = alongOf(tree.axis);
  const levels = levelsOf(tree);

  // ---- spacing, as the tree has it ----
  const gapAt = levels.map((ids) => {
    const sorted = ids
      .map((id) => before.get(id))
      .filter((box): box is Box => !!box)
      .sort((a, b) => a[cross.start] - b[cross.start]);
    const gaps = sorted
      .slice(1)
      .map(
        (box, i) =>
          box[cross.start] - (sorted[i][cross.start] + sorted[i][cross.size]),
      )
      .filter((gap) => gap > 0);
    return gaps.length ? Math.min(...gaps) : undefined;
  });
  const anyGap = gapAt.find((gap) => gap !== undefined) ?? DEFAULT_GAP;
  const gapOf = (depth: number) => {
    for (let near = 0; near < levels.length; near++) {
      const gap = gapAt[depth - near] ?? gapAt[depth + near];
      if (gap !== undefined) {
        return gap;
      }
    }
    return anyGap;
  };

  // ---- across the tree ----
  /** per depth below a node: how far its subtree reaches to either side of the node's middle */
  type Contour = { min: number; max: number }[];
  const offset = new Map<string, number>();
  const place = (id: string): Contour => {
    const half = boxes.get(id)![cross.size] / 2;
    const own = tree.children.get(id) ?? [];
    if (!own.length) {
      return [{ min: -half, max: half }];
    }
    const depth = tree.depth.get(id)! + 1;
    const merged: Contour = [];
    const positions: number[] = [];
    own.forEach((child, index) => {
      const contour = place(child);
      let position = 0;
      if (index > 0) {
        position = Math.max(
          ...contour.map((extent, below) =>
            merged[below]
              ? merged[below].max + gapOf(depth + below) - extent.min
              : -Infinity,
          ),
        );
        const [a, b] = [before.get(own[index - 1]), before.get(child)];
        if (a && b) {
          // as far from its neighbour as it was, when that is far enough
          position = Math.max(
            position,
            positions[index - 1] + mid(b, cross) - mid(a, cross),
          );
        }
      }
      positions.push(position);
      contour.forEach((extent, below) => {
        merged[below] = {
          min: Math.min(merged[below]?.min ?? Infinity, position + extent.min),
          max: Math.max(merged[below]?.max ?? -Infinity, position + extent.max),
        };
      });
    });
    const centre = (positions[0] + positions.at(-1)!) / 2;
    own.forEach((child, index) => offset.set(child, positions[index] - centre));
    return [
      { min: -half, max: half },
      ...merged.map((extent) => ({
        min: extent.min - centre,
        max: extent.max - centre,
      })),
    ];
  };
  place(tree.root);

  const crossMid = new Map<string, number>([[tree.root, 0]]);
  const walk = (id: string) => {
    for (const child of tree.children.get(id) ?? []) {
      crossMid.set(child, crossMid.get(id)! + offset.get(child)!);
      walk(child);
    }
  };
  walk(tree.root);
  // where what was there moves least: the median of how far each would have to go
  const shifts = [...before.entries()]
    .filter(([id]) => crossMid.has(id))
    .map(([id, box]) => mid(box, cross) - crossMid.get(id)!)
    .sort((a, b) => a - b);
  const shift = shifts.length ? shifts[Math.floor((shifts.length - 1) / 2)] : 0;

  // ---- along it: one line per level ----
  /** where each level's line was (its nearest edge), and where it is now */
  const levelWas: (number | undefined)[] = [];
  const levelStart: number[] = [];
  let levelGap: number | undefined;
  levels.forEach((ids, depth) => {
    const starts = ids
      .map((id) => before.get(id)?.[level.start])
      .filter((start): start is number => start !== undefined);
    const previousEnd =
      depth > 0
        ? levelStart[depth - 1] +
          Math.max(...levels[depth - 1].map((id) => boxes.get(id)![level.size]))
        : -Infinity;
    if (starts.length) {
      const was = Math.min(...starts);
      levelWas[depth] = was;
      if (levelGap === undefined && depth > 0 && was > previousEnd) {
        levelGap = was - previousEnd;
      }
      // where it was, unless the level before it has grown into it
      levelStart[depth] = Math.max(was, previousEnd + (levelGap ?? anyGap) / 2);
    } else {
      levelStart[depth] = previousEnd + (levelGap ?? anyGap);
    }
  });

  const result = new Map<string, { x: number; y: number }>();
  for (const [id, box] of boxes) {
    const was = before.get(id);
    const depth = tree.depth.get(id)!;
    const across = crossMid.get(id)! + shift - box[cross.size] / 2;
    // a box that was there keeps its place on its level's line, and moves with the line
    const along = was
      ? was[level.start] +
        levelStart[depth] -
        (levelWas[depth] ?? levelStart[depth])
      : levelStart[depth];
    result.set(
      id,
      tree.axis === "y" ? { x: across, y: along } : { x: along, y: across },
    );
  }
  return result;
};

// ---- tables -------------------------------------------------------------------------------

/** which table, row and column a box is a cell of, each counted from 1 */
export type TableCell = { table: number; row: number; col: number };

/** how far apart two edges may be and still be the same edge */
const EDGE_TOLERANCE = 3;
/** rows of a table may stand a little apart */
const MAX_ROW_GAP = 16;

/**
 * Tables as they are on the canvas. A table isn't an element: it is rectangles standing edge to
 * edge in rows, the rows over each other with the same column edges. Read off the boxes, like a
 * tree is read off boxes and arrows, so it also holds for a table the user drew or changed.
 * Needs two rows of two cells at least; anything less is just boxes.
 */
export const readTables = (boxes: readonly Box[]): Map<string, TableCell> => {
  const near = (a: number, b: number) => Math.abs(a - b) <= EDGE_TOLERANCE;
  // rows: boxes of one height at one y, each starting where the one before ends
  const strips: Box[][] = [];
  const byRow = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x);
  const used = new Set<string>();
  for (const first of byRow) {
    if (used.has(first.id)) {
      continue;
    }
    const line = byRow
      .filter(
        (box) =>
          !used.has(box.id) && near(box.y, first.y) && near(box.h, first.h),
      )
      .sort((a, b) => a.x - b.x);
    let strip: Box[] = [];
    const close = () => {
      if (strip.length >= 2) {
        strips.push(strip);
        strip.forEach((box) => used.add(box.id));
      }
      strip = [];
    };
    for (const box of line) {
      const last = strip.at(-1);
      if (last && !near(box.x, last.x + last.w)) {
        close();
      }
      strip.push(box);
    }
    close();
  }

  // tables: strips over each other whose cells start and end at the same x
  const sameColumns = (a: Box[], b: Box[]) =>
    a.length === b.length &&
    a.every((box, i) => near(box.x, b[i].x) && near(box.w, b[i].w));
  const tables: Box[][][] = [];
  for (const strip of strips.sort((a, b) => a[0].y - b[0].y)) {
    const table = tables.find((rows) => {
      const last = rows.at(-1)!;
      const gap = strip[0].y - (last[0].y + last[0].h);
      return (
        sameColumns(last, strip) && gap >= -EDGE_TOLERANCE && gap <= MAX_ROW_GAP
      );
    });
    if (table) {
      table.push(strip);
    } else {
      tables.push([strip]);
    }
  }

  const cells = new Map<string, TableCell>();
  tables
    .filter((rows) => rows.length >= 2)
    .sort((a, b) => a[0][0].y - b[0][0].y || a[0][0].x - b[0][0].x)
    .forEach((rows, table) =>
      rows.forEach((strip, row) =>
        strip.forEach((box, col) =>
          cells.set(box.id, { table: table + 1, row: row + 1, col: col + 1 }),
        ),
      ),
    );
  return cells;
};

/**
 * The text of each table cell: the one free text standing in it. A cell is then read and changed
 * like a shape with a label, though on the canvas the two are separate elements. A cell with
 * several texts in it has none.
 */
export const readCellTexts = (
  cells: ReadonlyMap<string, TableCell>,
  boxes: readonly Box[],
  texts: readonly Box[],
): Map<string, string> => {
  const found = new Map<string, string[]>();
  const cellBoxes = boxes.filter((box) => cells.has(box.id));
  for (const text of texts) {
    const x = text.x + text.w / 2;
    const y = text.y + text.h / 2;
    const cell = cellBoxes.find(
      (box) =>
        x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h,
    );
    if (cell) {
      found.set(cell.id, [...(found.get(cell.id) ?? []), text.id]);
    }
  }
  return new Map(
    [...found]
      .filter(([, ids]) => ids.length === 1)
      .map(([cell, [text]]) => [cell, text]),
  );
};
