/**
 * Carries a patch out on canvas elements (tta_next.md T3, T7). Written free of
 * the DOM and first built in the server repo's eval harness
 * (`apps/tta-eval/src/variants/patch`), which still holds a copy to score edit
 * sets with: a change here goes there too, until the harness takes this
 * package from npm.
 */
import {
  convertToExcalidrawElements,
  redrawTextBoundingBox,
  Scene,
  updateBoundArrow,
  updateBoundElements,
} from "@excalidraw/element";

import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import {
  gapBeyond,
  gapsAround,
  isTidyTree,
  layoutTree,
  lineThrough,
  makeRoom,
  overlaps,
  placeBetween,
  placeNear,
  readCellTexts,
  readTables,
  readTree,
} from "./geometry";
import { parseRef, splitWhere } from "./patch";

import type { Box, Placement, Shift, Side, Size } from "./geometry";
import type { Patch, PatchNode, PatchOp, Where } from "./patch";

// the element types are readonly; a patch is all about changing them
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type El = any;

export type ApplyResult = {
  elements: NonDeletedExcalidrawElement[];
  /** operations, or parts of them, that could not be carried out */
  errors: string[];
  /** element ids, for checking that a patch touched what it should and nothing else */
  added: string[];
  removed: string[];
  changed: string[];
};

const DEFAULT_STROKE = "#1e1e1e";
const DEFAULT_SIZE: Size = { w: 160, h: 60 };
const DEFAULT_FRAME_SIZE: Size = { w: 480, h: 270 };
/** between a frame's edge and what is in it, when a frame is made or grows */
const FRAME_PADDING = 24;
/** how far off the middle of a shape a text may stand and be in the middle of it */
const CENTRE_TOLERANCE = 2;
/** a text closer to the edge of the shape it stands in than this, and the shape grows */
const HOLD_EDGE = 4;
/** between a shape's edge and what stands in it, at least, when the shape grows to hold it */
const HOLD_PADDING = 8;
/** closer to a frame's edge than this, and the frame grows */
const FRAME_EDGE = 8;
const SHAPES: Record<string, string> = {
  R: "rectangle",
  E: "ellipse",
  D: "diamond",
};
const FONT_SIZES: Record<string, number> = {
  xs: 14,
  sm: 16,
  md: 20,
  lg: 28,
  xl: 36,
};
const STYLE_PROPS: Record<string, string> = {
  fill: "backgroundColor",
  stroke: "strokeColor",
  strokeStyle: "strokeStyle",
  fillStyle: "fillStyle",
};
const STYLE_DEFAULTS: Record<string, string> = {
  fill: "transparent",
  stroke: DEFAULT_STROKE,
  strokeStyle: "solid",
  fillStyle: "solid",
};
const NUMBER_PROPS = ["strokeWidth", "opacity", "roughness"];
/** the fonts a patch can name (FONT_FAMILY in `@excalidraw/common`) */
const FAMILIES: Record<string, number> = {
  hand: 5,
  serif: 6,
  lilita: 7,
  code: 8,
};
const TEXT_ALIGNS = ["left", "center", "right"];
const ARROWHEADS: Record<string, string | null> = {
  none: null,
  arrow: "arrow",
  triangle: "triangle",
  dot: "circle",
  bar: "bar",
};
/** `corner="round | sharp"`, or a radius in pixels, as the element library says it: a
 * rectangle's corners have a fixed radius (32 unless one is given), a diamond's one in
 * proportion (ROUNDNESS in `@excalidraw/common`) */
const roundnessFor = (type: string, corner: string | undefined) => {
  const radius = Number(corner);
  if (type === "rectangle" && corner && Number.isFinite(radius)) {
    return radius > 0 ? { type: 3, value: radius } : null;
  }
  return corner === "round" && (type === "rectangle" || type === "diamond")
    ? { type: type === "rectangle" ? 3 : 2 }
    : null;
};

const isLinear = (element: El) =>
  element.type === "arrow" || element.type === "line";
/** how far two sizes may differ and be the same */
const SIZE_TOLERANCE = 0.5;
/** how far a thing may reach over the edge of the shape it stands in */
const HOLD_TOLERANCE = 1;
/** a text in a cell keeps at least this much width, however narrow the cell is made */
const MIN_TEXT_WIDTH = 20;
const isLabel = (element: El) =>
  element.type === "text" && !!element.containerId;
const isShape = (element: El) =>
  element.type in { rectangle: 1, ellipse: 1, diamond: 1 };
const boxOf = (element: El): Box => ({
  id: element.id,
  x: element.x,
  y: element.y,
  w: element.width,
  h: element.height,
});
/** where an element really is: a line or an arrow by its points, anything else by its box */
const extentOf = (element: El): Omit<Box, "id"> => {
  if (!isLinear(element) || !element.points?.length) {
    return boxOf(element);
  }
  const xs = element.points.map((point: number[]) => point[0]);
  const ys = element.points.map((point: number[]) => point[1]);
  return {
    x: element.x + Math.min(...xs),
    y: element.y + Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
};
/**
 * What comes after an edge, the way a push goes. A shape that grows pushes that; what began
 * before its edge stood beside it or on it, and stays.
 */
const after = (boxes: readonly Box[], side: "right" | "below", edge: number) =>
  boxes.filter(
    (box) => box[side === "right" ? "x" : "y"] >= edge - SIZE_TOLERANCE,
  );
const centre = (element: El) => ({
  x: element.x + element.width / 2,
  y: element.y + element.height / 2,
});
const fontSize = (value: string) =>
  FONT_SIZES[value] ?? (Number(value) || undefined);

/**
 * Carries a patch out on a copy of the elements, with the element library's own operations where
 * it has them (labels are re-measured, bound arrows follow what they are bound to). `names` maps
 * the names the model read in the view to element ids.
 */
export const applyPatch = (
  input: readonly NonDeletedExcalidrawElement[],
  patch: Patch,
  names: ReadonlyMap<string, string>,
  options: {
    /** starts the ids of the elements a patch adds: one per turn keeps them
     * apart from what earlier turns added (and the user has since deleted) */
    idPrefix?: string;
  } = {},
): ApplyResult => {
  const idPrefix = options.idPrefix ?? "p-";
  let elements: El[] = structuredClone(input) as El[];
  let scene = new Scene(elements, { skipValidation: true });
  const ids = new Map(names);
  const errors = [...patch.errors];
  const added = new Set<string>();
  const removed = new Set<string>();
  const changed = new Set<string>();
  let lastAdded: El | undefined;
  let counter = 0;
  /** what the operation being carried out moved, resized or added (see `growFrames`) */
  const touched = new Set<string>();
  /** elements the patch itself said where to put (`Move`, `Do`): a layout leaves those be */
  const movedOnPurpose = new Set<string>();
  /** new shapes the patch gave no look of their own (they took one from a neighbour) */
  const unstyled = new Set<string>();
  /** boxes a tree layout placed: the room they need is the tree's business */
  const laidOut = new Set<string>();

  /**
   * What an operation was given, with a note of what of it was read. Whatever is still unread
   * when the operation is done wasn't carried out, and is said so (`reportUnread`): a patch
   * mustn't come out as something else than it says without a word.
   */
  let given: { context: string; object: object; read: Set<string> }[] = [];
  const noting = <T extends object>(object: T, context: string): T => {
    const read = new Set<string>();
    given.push({ context, object, read });
    return new Proxy(object, {
      get(target, key, receiver) {
        if (typeof key === "string") {
          read.add(key);
        }
        return Reflect.get(target, key, receiver);
      },
    });
  };
  const reportUnread = () => {
    for (const { context, object, read } of given) {
      for (const [key, value] of Object.entries(object)) {
        if (!read.has(key) && value !== undefined && value !== "") {
          errors.push(
            `${context}: ${key}="${
              typeof value === "object" ? JSON.stringify(value) : value
            }" wasn't carried out`,
          );
        }
      }
    }
    given = [];
  };
  /** a node's place and its other attributes, each noted */
  const split = (node: PatchNode) => {
    const { where, attrs } = splitWhere(node, errors);
    const context = `<${node.tag}${attrs.id ? ` id="${attrs.id}"` : ""}>`;
    return { where: noting(where, context), attrs: noting(attrs, context) };
  };

  /** after elements were added or removed */
  const rebuild = () => {
    scene = new Scene(elements, { skipValidation: true });
  };
  const byId = (id: string | undefined | null): El | undefined =>
    id ? elements.find((element) => element.id === id) : undefined;
  const resolve = (
    name: string | undefined,
    context: string,
  ): El | undefined => {
    const element = name ? byId(ids.get(name) ?? name) : undefined;
    if (!element) {
      errors.push(`${context}: nothing is called #${name}`);
    }
    return element;
  };
  const labelOf = (element: El): El | undefined => {
    const label = byId(
      element.boundElements?.find((bound: El) => bound.type === "text")?.id,
    );
    return label?.type === "text" ? label : undefined;
  };
  /**
   * The text standing in a table cell: read and changed as the cell's label (as the view
   * shows it), though it is an element of its own and stays where it is.
   */
  const [tableCells, cellTexts] = (() => {
    const rects = elements
      .filter((element) => element.type === "rectangle" && !element.angle)
      .map(boxOf);
    const free = elements
      .filter(
        (element) =>
          element.type === "text" && !element.containerId && !element.angle,
      )
      .map(boxOf);
    const cells = readTables(rects);
    return [cells, readCellTexts(cells, rects, free)] as const;
  })();
  /** the texts that stand in table cells */
  const cellTextIds = new Set(cellTexts.values());
  /** texts that were on their lines as written, not wrapped: they stay so (see `redraw`) */
  const unwrapped = new Set<string>(
    elements
      .filter(
        (element) =>
          element.type === "text" &&
          !element.containerId &&
          element.text.split("\n").length ===
            (element.originalText ?? element.text).split("\n").length,
      )
      .map((element) => element.id),
  );
  const cellTextOf = (element: El): El | undefined =>
    element.boundElements?.some((bound: El) => bound.type === "text")
      ? undefined
      : byId(cellTexts.get(element.id));
  const mutate = (element: El, updates: Record<string, unknown>) => {
    scene.mutateElement(element, updates);
    changed.add(element.id);
    touched.add(element.id);
  };
  const newId = (name: string | undefined, prefix: string) => {
    let id = name ? `${idPrefix}${name}` : `${idPrefix}${prefix}${++counter}`;
    while (byId(id)) {
      id = `${idPrefix}${name ?? prefix}${++counter}`;
    }
    return id;
  };
  const convert = (skeletons: El[]): El[] =>
    convertToExcalidrawElements(structuredClone(skeletons), {
      regenerateIds: false,
    }) as El[];

  /** an element with what moves with it: its label, the text standing in it when it is a
   * table's cell, and a frame's content */
  const members = (element: El): El[] => {
    const own = [element, labelOf(element), cellTextOf(element)].filter(
      Boolean,
    );
    if (element.type !== "frame") {
      return own;
    }
    const children = elements.filter((child) => child.frameId === element.id);
    return [...own, ...children.filter((child) => !own.includes(child))];
  };

  /**
   * Shapes stand in shapes: a card with its picture and its lines of text, a panel with its
   * boxes. Read off the canvas as it was before the patch, as rows and tables are: what lay
   * wholly within a shape and in front of it stood in it (a note that grows over the one below
   * doesn't come to hold it). A frame's content is its own, by `frameId`. What an element
   * stands in is not in its way when it grows, and what stands in it goes where it is pushed.
   */
  const stoodIn = (() => {
    const extents = elements.map(extentOf);
    const holders = new Map<string, Set<string>>();
    elements.forEach((outer, behind) => {
      if (!isShape(outer)) {
        return;
      }
      const box = extents[behind];
      elements.forEach((inner, index) => {
        const within = extents[index];
        if (
          behind < index &&
          !isLabel(inner) &&
          inner.type !== "frame" &&
          (outer.frameId ?? null) === (inner.frameId ?? null) &&
          box.x - HOLD_TOLERANCE <= within.x &&
          box.y - HOLD_TOLERANCE <= within.y &&
          within.x + within.w <= box.x + box.w + HOLD_TOLERANCE &&
          within.y + within.h <= box.y + box.h + HOLD_TOLERANCE
        ) {
          holders.set(
            inner.id,
            (holders.get(inner.id) ?? new Set()).add(outer.id),
          );
        }
      });
    });
    return holders;
  })();
  /**
   * Texts that stood in the middle of a shape, sideways (a caption under the picture on a
   * stamp), with the shape: the innermost they stood in. See `recentre`.
   */
  const centredTexts = new Map<string, string>(
    elements.flatMap((element) => {
      if (element.type !== "text" || element.containerId) {
        return [];
      }
      const [innermost] = [...(stoodIn.get(element.id) ?? [])]
        .map(byId)
        .sort((a, b) => a.width * a.height - b.width * b.height);
      return innermost &&
        Math.abs(centre(element).x - centre(innermost).x) <= CENTRE_TOLERANCE
        ? [[element.id, innermost.id] as const]
        : [];
    }),
  );
  /** the shapes an element stands in */
  const holdersOf = (element: El): El[] =>
    [...(stoodIn.get(element.id) ?? [])].map(byId).filter(Boolean);
  /** what stands in a shape (and hasn't been taken out of it since) */
  const contentsOf = (element: El): El[] =>
    elements.filter(
      (other) =>
        stoodIn.get(other.id)?.has(element.id) &&
        overlaps(extentOf(other), boxOf(element)),
    );

  /** a new element stands in what the one it is put beside stands in */
  const standWith = (element: El, beside: El) => {
    const holders = stoodIn.get(beside.id);
    if (element.id === beside.id) {
      return;
    }
    if (holders) {
      stoodIn.set(element.id, new Set(holders));
    } else {
      stoodIn.delete(element.id);
    }
  };

  /**
   * Moves elements, each with what moves with it (`members`) and what stands in it
   * (`contentsOf`): a card that is pushed takes its picture and its text along. Not what the
   * patch moves by name (`alone`): where that goes is said, and so is where its content goes.
   */
  const shiftAll = (
    shifts: ReadonlyMap<string, Shift>,
    alone: readonly El[] = [],
  ) => {
    const moved: El[] = [];
    // (read before anything moves: a push can be further than the shape is wide)
    const carried = [...shifts].flatMap(([id, shift]) => {
      const element = byId(id);
      const content =
        element && !alone.includes(element) ? contentsOf(element) : [];
      return [element, ...content.filter((inner) => !shifts.has(inner.id))]
        .filter(Boolean)
        .map((mover) => [mover, shift] as const);
    });
    for (const [element, { dx, dy }] of carried) {
      if (!dx && !dy) {
        continue;
      }
      for (const member of members(element)) {
        if (!moved.includes(member)) {
          mutate(member, { x: member.x + dx, y: member.y + dy });
          moved.push(member);
        }
      }
    }
    for (const element of moved) {
      if (!isLinear(element) && !isLabel(element)) {
        updateBoundElements(element, scene, { simultaneouslyUpdated: moved });
      }
    }
  };

  /**
   * What a new element next to `anchor` must not land on, and what `anchor` pushes when it
   * grows. Not what it stands in (a frame, a shape: see `stoodIn`), nor what stands in it.
   */
  const obstaclesFor = (anchor: El, except: readonly El[] = []): Box[] => {
    const own = new Set(
      [anchor, ...except].flatMap((element) => [
        ...holdersOf(element),
        ...contentsOf(element),
      ]),
    );
    return elements
      .filter(
        (element) =>
          !isLabel(element) &&
          !isLinear(element) &&
          !except.includes(element) &&
          !own.has(element) &&
          (element.frameId ?? null) === (anchor.frameId ?? null) &&
          // not the frame the anchor sits in
          element.id !== anchor.frameId,
      )
      .map(boxOf);
  };

  /**
   * The row or column an element is in (its siblings level with it, see `lineThrough`), and
   * which way it runs. A row when it is in both, or in neither.
   */
  const flowOf = (anchor: El, except: readonly El[] = []) => {
    const boxes = obstaclesFor(anchor, except);
    const gaps = gapsAround(boxOf(anchor), boxes);
    const row = lineThrough(boxOf(anchor), boxes, "x", gaps.x);
    const column = lineThrough(boxOf(anchor), boxes, "y", gaps.y);
    return column.length > row.length
      ? { axis: "y" as const, line: column, gap: gaps.y }
      : { axis: "x" as const, line: row, gap: gaps.x };
  };

  /** `before` / `after` an element: the side of it that is, the way its row or column runs */
  const flowSide = (
    anchor: El,
    position: "before" | "after",
    except: readonly El[],
  ): Side => {
    const { axis } = flowOf(anchor, except);
    return axis === "x"
      ? position === "after"
        ? "right"
        : "left"
      : position === "after"
      ? "below"
      : "above";
  };

  /** The two elements a place lies between: named (`between`), or the anchor of a `before` /
   * `after` and the next one in its row or column. */
  const neighboursOf = (where: Where, except: El): [El, El] | null => {
    const named = (name: string | undefined) =>
      name ? byId(ids.get(name) ?? name) : undefined;
    if (where.between) {
      const [a, b] = where.between.map(named);
      return a && b ? [a, b] : null;
    }
    const anchor = named(where.after ?? where.before);
    if (!anchor) {
      return null;
    }
    const { line } = flowOf(anchor, [except]);
    const at = line.findIndex((box) => box.id === anchor.id);
    const next = byId(line[at + (where.after ? 1 : -1)]?.id);
    return next ? [anchor, next] : null;
  };

  const placementFor = (
    size: Size,
    where: Where,
    context: string,
    except: readonly El[] = [],
  ): { placement: Placement; anchor: El } | null => {
    if (where.between) {
      const a = resolve(where.between[0], context);
      const b = resolve(where.between[1], context);
      if (!a || !b) {
        return null;
      }
      const obstacles = obstaclesFor(a, except);
      return {
        placement: placeBetween(size, boxOf(a), boxOf(b), obstacles),
        anchor: a,
      };
    }
    let anchor: El | undefined;
    let side = where.side;
    if (where.before || where.after) {
      anchor = resolve(where.after ?? where.before, context);
      side = anchor
        ? flowSide(anchor, where.after ? "after" : "before", except)
        : side;
    } else if (where.near) {
      anchor = resolve(where.near, context);
    } else if (where.in) {
      const frame = resolve(where.in, context);
      const children = frame
        ? elements.filter(
            (child) => child.frameId === frame.id && !except.includes(child),
          )
        : [];
      anchor = children
        .filter((child) => !isLabel(child) && !isLinear(child))
        .at(-1);
      // a container's content goes on the way it runs: a row of cards gets another card at
      // its end, anything else (a list, a slide's text) another line below
      const flow = anchor ? flowOf(anchor, except) : null;
      if (flow && flow.line.length > 1) {
        anchor = byId(flow.line.at(-1)!.id);
        side ??= flow.axis === "x" ? "right" : "below";
      }
      side ??= "below";
      if (frame && !anchor) {
        return {
          placement: {
            x: frame.x + FRAME_PADDING,
            y: frame.y + FRAME_PADDING,
            shifts: new Map(),
          },
          anchor: { ...frame, frameId: frame.id },
        };
      }
    } else {
      // no relation given: beside what the patch added last, or right of everything
      const candidates = elements.filter(
        (element) =>
          !isLabel(element) && !isLinear(element) && !except.includes(element),
      );
      anchor =
        lastAdded ??
        candidates.reduce<El | undefined>(
          (rightmost, element) =>
            !rightmost ||
            element.x + element.width > rightmost.x + rightmost.width
              ? element
              : rightmost,
          undefined,
        );
    }
    if (!anchor) {
      return null;
    }
    const obstacles = obstaclesFor(anchor, except);
    const placement = placeNear(size, boxOf(anchor), obstacles, { side });
    const vertical =
      Math.abs(placement.y - anchor.y) > Math.abs(placement.x - anchor.x);
    if (
      vertical &&
      // content of a container runs down its left edge, as a list does; so do lines of text
      ((where.in && !where.near && !where.before && !where.after) ||
        (anchor.type === "text" && !isLabel(anchor)))
    ) {
      placement.x = anchor.x;
    }
    return { placement, anchor };
  };

  const moveTo = (element: El, placement: Placement) => {
    shiftAll(
      new Map([
        ...placement.shifts,
        [
          element.id,
          { dx: placement.x - element.x, dy: placement.y - element.y },
        ],
      ]),
      [element],
    );
  };

  /**
   * A frame grows to hold what an operation put or enlarged in it, and what is then in the
   * frame's way outside moves (a row of frames moves whole). What was sticking out before the
   * patch is left as the user had it.
   */
  const growFrames = () => {
    const frames = new Map<El, El[]>();
    for (const id of touched) {
      const element = byId(id);
      const frame = byId(element?.frameId);
      if (frame?.type === "frame" && !isLinear(element) && !isLabel(element)) {
        frames.set(frame, [...(frames.get(frame) ?? []), element]);
      }
    }
    touched.clear();
    for (const [frame, inside] of frames) {
      // only where something comes too close to an edge; then with the full padding
      const past = (distance: number) => distance < FRAME_EDGE;
      const left = Math.min(
        frame.x,
        ...inside
          .filter((child) => past(child.x - frame.x))
          .map((child) => child.x - FRAME_PADDING),
      );
      const top = Math.min(
        frame.y,
        ...inside
          .filter((child) => past(child.y - frame.y))
          .map((child) => child.y - FRAME_PADDING),
      );
      const right = Math.max(
        frame.x + frame.width,
        ...inside
          .filter((child) =>
            past(frame.x + frame.width - (child.x + child.width)),
          )
          .map((child) => child.x + child.width + FRAME_PADDING),
      );
      const bottom = Math.max(
        frame.y + frame.height,
        ...inside
          .filter((child) =>
            past(frame.y + frame.height - (child.y + child.height)),
          )
          .map((child) => child.y + child.height + FRAME_PADDING),
      );
      const grown = { x: left, y: top, w: right - left, h: bottom - top };
      const sides: Side[] = [
        ...(bottom > frame.y + frame.height ? (["below"] as const) : []),
        ...(right > frame.x + frame.width ? (["right"] as const) : []),
        ...(top < frame.y ? (["above"] as const) : []),
        ...(left < frame.x ? (["left"] as const) : []),
      ];
      if (!sides.length) {
        continue;
      }
      const gaps = gapsAround(boxOf(frame), obstaclesFor(frame, [frame]));
      const was = boxOf(frame);
      scene.mutateElement(frame, {
        x: left,
        y: top,
        width: grown.w,
        height: grown.h,
      });
      changed.add(frame.id);
      for (const side of sides) {
        const gap = side === "below" || side === "above" ? gaps.y : gaps.x;
        // what the frame newly covers on this side: only that pushes, not the frame's old
        // edges (a heading just above a frame that grows sideways stays)
        const strip = {
          below: { ...grown, y: was.y + was.h, h: bottom - (was.y + was.h) },
          above: { ...grown, h: was.y - top },
          right: { ...grown, x: was.x + was.w, w: right - (was.x + was.w) },
          left: { ...grown, w: was.x - left },
        }[side];
        // (where things are now: one side's push moves what the next looks at)
        shiftAll(makeRoom(strip, side, obstaclesFor(frame, [frame]), gap));
      }
      // (what moved was outside every frame, or in this one's own: nothing more to grow)
      touched.clear();
    }
  };

  /**
   * A text that stood in the middle of a shape is in the middle of it again when the patch
   * changed how wide either is: as a label is. How wide a text comes out isn't the model's to
   * know, so where it wrote the text to go, sideways, was a guess at this.
   */
  const recentre = () => {
    const before = new Map<string, El>(
      input.map((element) => [element.id, element as El]),
    );
    const wider = (element: El) =>
      Math.abs(element.width - (before.get(element.id)?.width ?? NaN)) >
      SIZE_TOLERANCE;
    for (const [id, holderId] of centredTexts) {
      const [text, holder] = [byId(id), byId(holderId)];
      const middle = text && centre(text);
      if (
        !text ||
        !holder ||
        !(wider(text) || wider(holder)) ||
        // taken out of the shape
        middle!.y < holder.y ||
        middle!.y > holder.y + holder.height ||
        middle!.x < holder.x ||
        middle!.x > holder.x + holder.width
      ) {
        continue;
      }
      const x = holder.x + (holder.width - text.width) / 2;
      if (Math.abs(x - text.x) > SIZE_TOLERANCE) {
        mutate(text, { x });
      }
    }
  };

  /**
   * A shape grows to hold what stands in it, as a frame does: a text in it that got bigger, a
   * card put in after the others. Where the patch brought one of them over the edge (a text:
   * within `HOLD_EDGE` of it); then with the room its content kept at that edge before the patch,
   * `HOLD_PADDING` at least. (The model can't measure a text: that it fits is seen to here.)
   * Not for what the patch took out of it by name. Says whether any shape grew: what is then
   * in its way is `settleLines`'.
   */
  const growHolders = () => {
    const before = new Map<string, El>(
      input.map((element) => [element.id, element as El]),
    );
    const held = new Map<string, El[]>();
    for (const element of elements) {
      for (const id of stoodIn.get(element.id) ?? []) {
        held.set(id, [...(held.get(id) ?? []), element]);
      }
    }
    // the innermost first: a card grows, then the panel it stands in
    const holders = [...held.keys()]
      .map(byId)
      .filter(
        (holder): holder is El =>
          !!holder && !laidOut.has(holder.id) && !tableCells.has(holder.id),
      )
      .sort((a, b) => a.width * a.height - b.width * b.height);
    let grew = false;
    for (const holder of holders) {
      const box = boxOf(holder);
      const inside = (element: El) => {
        const middle = centre(element);
        return (
          box.x <= middle.x &&
          middle.x <= box.x + box.w &&
          box.y <= middle.y &&
          middle.y <= box.y + box.h
        );
      };
      const content = held
        .get(holder.id)!
        .filter(
          (element) =>
            // (moved by name, or left behind by a shape that was: where it is now counts)
            inside(element) ||
            !(movedOnPurpose.has(element.id) || movedOnPurpose.has(holder.id)),
        )
        .map((element) => {
          const then = before.get(element.id);
          const same =
            then &&
            (["x", "y", "width", "height"] as const).every(
              (key) => Math.abs(element[key] - then[key]) <= SIZE_TOLERANCE,
            );
          // a text the patch sized or placed keeps clear of the edge (it is to be read);
          // what the patch left alone is where the user had it, however close
          return {
            ...extentOf(element),
            edge:
              element.type === "text" && !same ? HOLD_EDGE : -HOLD_TOLERANCE,
          };
        });
      // the room the shape's content kept at each edge, before the patch
      const old = before.get(holder.id);
      const was = old
        ? input
            .filter((element) => stoodIn.get(element.id)?.has(holder.id))
            .map((element) => extentOf(element as El))
        : [];
      const room = (kept: (inner: Omit<Box, "id">, outer: El) => number) =>
        Math.max(
          HOLD_PADDING,
          Math.min(...was.map((inner) => kept(inner, old))),
        );
      const pad = was.length
        ? {
            left: room((inner, outer) => inner.x - outer.x),
            top: room((inner, outer) => inner.y - outer.y),
            right: room(
              (inner, outer) => outer.x + outer.width - (inner.x + inner.w),
            ),
            bottom: room(
              (inner, outer) => outer.y + outer.height - (inner.y + inner.h),
            ),
          }
        : {
            left: HOLD_PADDING,
            top: HOLD_PADDING,
            right: HOLD_PADDING,
            bottom: HOLD_PADDING,
          };
      const left = Math.min(
        box.x,
        ...content
          .filter((inner) => inner.x - box.x < inner.edge)
          .map((inner) => inner.x - pad.left),
      );
      const top = Math.min(
        box.y,
        ...content
          .filter((inner) => inner.y - box.y < inner.edge)
          .map((inner) => inner.y - pad.top),
      );
      const right = Math.max(
        box.x + box.w,
        ...content
          .filter((inner) => box.x + box.w - (inner.x + inner.w) < inner.edge)
          .map((inner) => inner.x + inner.w + pad.right),
      );
      const bottom = Math.max(
        box.y + box.h,
        ...content
          .filter((inner) => box.y + box.h - (inner.y + inner.h) < inner.edge)
          .map((inner) => inner.y + inner.h + pad.bottom),
      );
      if (
        left === box.x &&
        top === box.y &&
        right === box.x + box.w &&
        bottom === box.y + box.h
      ) {
        continue;
      }
      mutate(holder, {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      });
      const label = labelOf(holder);
      if (label) {
        redraw(label, holder);
      } else {
        updateBoundElements(holder, scene);
      }
      grew = true;
    }
    return grew;
  };

  // ---- trees ------------------------------------------------------------------------------

  const isNode = (element: El) =>
    !isLinear(element) && !isLabel(element) && element.type !== "frame";
  /** arrows bound at both ends to nodes: the edges of whatever graphs are on the canvas */
  const edgesOf = (all: readonly El[]) => {
    const nodes = new Set(all.filter(isNode).map((element) => element.id));
    return all
      .filter(
        (element) =>
          element.type === "arrow" &&
          nodes.has(element.startBinding?.elementId) &&
          nodes.has(element.endBinding?.elementId) &&
          element.startBinding.elementId !== element.endBinding.elementId,
      )
      .map((arrow) => ({
        arrow,
        from: arrow.startBinding.elementId as string,
        to: arrow.endBinding.elementId as string,
      }));
  };
  /** everything connected to `seed`, whichever way the arrows point */
  const componentOf = (seed: string, edges: { from: string; to: string }[]) => {
    const component = new Set([seed]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const { from, to } of edges) {
        if (component.has(from) !== component.has(to)) {
          component.add(from).add(to);
          grew = true;
        }
      }
    }
    return component;
  };

  /**
   * A tree that the patch added to, took from or resized a box of is laid out again, when it
   * was laid out as a tree before (org charts, hierarchies; see `isTidyTree`): place and make
   * room know nothing of levels and of parents sitting over their children. What isn't a tidy
   * tree stays as the operations left it.
   */
  const relayoutTrees = () => {
    const was = new Map<string, El>(
      input.map((element) => [element.id, element as El]),
    );
    const edgesBefore = edgesOf(input as El[]);
    const edgesNow = edgesOf(elements);
    const seeds = new Set<string>();
    for (const { arrow, from, to } of edgesNow) {
      if ([arrow.id, from, to].some((id) => added.has(id))) {
        [from, to].filter((id) => was.has(id)).forEach((id) => seeds.add(id));
      }
    }
    for (const element of elements.filter(isNode)) {
      const old = was.get(element.id);
      if (
        old &&
        (old.width !== element.width || old.height !== element.height)
      ) {
        seeds.add(element.id);
      }
    }
    for (const { from, to } of edgesBefore) {
      if (removed.has(from) !== removed.has(to)) {
        seeds.add(removed.has(from) ? to : from);
      }
    }

    const done = new Set<string>();
    for (const seed of seeds) {
      if (done.has(seed) || !byId(seed)) {
        continue;
      }
      const component = componentOf(seed, edgesNow);
      component.forEach((id) => done.add(id));
      if ([...component].some((id) => movedOnPurpose.has(id))) {
        continue;
      }
      // was it a tree, laid out as one, before the patch?
      const componentBefore = componentOf(seed, edgesBefore);
      const boxesBefore = new Map(
        [...componentBefore].map((id) => [id, boxOf(was.get(id))] as const),
      );
      const treeBefore = readTree(
        boxesBefore,
        edgesBefore
          .filter(({ from }) => componentBefore.has(from))
          .map(({ from, to }) => [from, to] as const),
      );
      if (!treeBefore || !isTidyTree(treeBefore, boxesBefore)) {
        continue;
      }
      // and is it still a tree?
      const boxes = new Map(
        [...component].map((id) => [id, boxOf(byId(id))] as const),
      );
      const fresh = [...component].filter((id) => !boxesBefore.has(id));
      const tree = readTree(
        boxes,
        edgesNow
          .filter(({ from }) => component.has(from))
          .map(({ from, to }) => [from, to]),
        // new boxes come after the siblings that were there, in the order they were added
        (id) => (fresh.includes(id) ? 1e9 * (fresh.indexOf(id) + 1) : 0),
        (id) => boxesBefore.has(id),
      );
      if (
        !tree ||
        tree.axis !== treeBefore.axis ||
        // a box put into the middle of a branch moves what follows it a level down: placing it
        // and making room has done that already, level by level is not how to see it
        [...tree.depth].some(
          ([id, depth]) =>
            treeBefore.depth.has(id) && treeBefore.depth.get(id) !== depth,
        )
      ) {
        continue;
      }
      // a new box that wasn't given a look takes that of its level (the reports look like the
      // other reports, not like the manager they were added next to)
      for (const id of fresh) {
        const peers = [...tree.depth]
          .filter(
            ([other, depth]) =>
              boxesBefore.has(other) && depth === tree.depth.get(id),
          )
          .map(([other]) => byId(other));
        const parent = [...tree.children].find(([, own]) =>
          own.includes(id),
        )?.[0];
        const like =
          peers.find((peer) =>
            tree.children.get(parent ?? "")?.includes(peer.id),
          ) ?? peers[0];
        const element = byId(id);
        if (!like || like.type !== element.type) {
          continue;
        }
        const [label, likeLabel] = [labelOf(element), labelOf(like)];
        if (unstyled.has(id)) {
          mutate(element, {
            backgroundColor: like.backgroundColor,
            strokeColor: like.strokeColor,
            strokeStyle: like.strokeStyle,
            strokeWidth: like.strokeWidth,
            fillStyle: like.fillStyle,
            roundness: like.roundness,
            width: like.width,
            height: like.height,
          });
          if (label && likeLabel) {
            mutate(label, {
              strokeColor: likeLabel.strokeColor,
              fontSize: likeLabel.fontSize,
            });
          }
        }
        // (the lettering is its level's either way: a patch has no word for a font)
        if (label && likeLabel && label.fontFamily !== likeLabel.fontFamily) {
          mutate(label, { fontFamily: likeLabel.fontFamily });
        }
        if (label) {
          redraw(label, element);
        }
        boxes.set(id, boxOf(element));
      }
      const kept = new Map(
        [...boxesBefore].filter(([id]) => component.has(id)),
      );
      const layout = layoutTree(tree, boxes, kept);
      component.forEach((id) => laidOut.add(id));
      const bounds = (all: Iterable<Box>) => {
        const list = [...all];
        const x = Math.min(...list.map((box) => box.x));
        const y = Math.min(...list.map((box) => box.y));
        return {
          x,
          y,
          w: Math.max(...list.map((box) => box.x + box.w)) - x,
          h: Math.max(...list.map((box) => box.y + box.h)) - y,
        };
      };
      const before = bounds(boxesBefore.values());
      shiftAll(
        new Map(
          [...layout].map(([id, at]) => {
            const box = boxes.get(id)!;
            return [id, { dx: at.x - box.x, dy: at.y - box.y }];
          }),
        ),
      );
      // arrows the patch drew were attached before their ends were in place
      for (const { arrow, from, to } of edgesNow) {
        if (component.has(from) && added.has(arrow.id)) {
          // from the side the tree grows towards, like its other branches
          bindEnds(arrow, byId(from), byId(to), tree.axis);
        }
      }
      // where the tree is bigger than it was, what is beside it makes room
      const after = bounds([...component].map((id) => boxOf(byId(id))));
      const members = [...component].map((id) => byId(id));
      const gaps = gapsAround(
        { id: "", ...before },
        obstaclesFor(byId(tree.root), members),
      );
      const strips: [Side, Omit<Box, "id">, number][] = [
        [
          "below",
          {
            ...after,
            y: before.y + before.h,
            h: after.y + after.h - (before.y + before.h),
          },
          gaps.y,
        ],
        [
          "right",
          {
            ...after,
            x: before.x + before.w,
            w: after.x + after.w - (before.x + before.w),
          },
          gaps.x,
        ],
        ["above", { ...after, h: before.y - after.y }, gaps.y],
        ["left", { ...after, w: before.x - after.x }, gaps.x],
      ];
      for (const [side, strip, gap] of strips) {
        if (strip.w > 0 && strip.h > 0) {
          shiftAll(
            makeRoom(strip, side, obstaclesFor(byId(tree.root), members), gap),
          );
        }
      }
    }
    growFrames();
  };

  // ---- tables -----------------------------------------------------------------------------

  /**
   * A table the patch changed is laid out again, as it was read off the canvas before the
   * patch (`readTables`): its columns and rows are what it is made of, so a cell can't be sized
   * or grow by itself.
   * - A column is as wide as the patch made any of its cells (the widest, when it sized several
   *   differently), else as it was.
   * - A text standing in a cell is as wide as its cell leaves it, and wraps there: also one whose
   *   words or lettering the patch changed, which was only as wide as what it said before.
   * - A row is as tall as the patch made any of its cells, and never less than its texts need.
   * - Columns and rows keep the gaps they had, and the texts their place in their cells.
   * - Where the table is bigger than it was, what is beside it makes room, once.
   * A table that lost a cell isn't one any more: it stays as the operations left it.
   */
  const settleTables = () => {
    const was = new Map<string, El>(
      input.map((element) => [element.id, element as El]),
    );
    const tables = new Map<number, string[][]>();
    for (const [id, { table, row, col }] of tableCells) {
      const grid = tables.get(table) ?? [];
      (grid[row - 1] ??= [])[col - 1] = id;
      tables.set(table, grid);
    }
    const differs = (a: number, b: number) => Math.abs(a - b) > SIZE_TOLERANCE;
    const rewrap = (text: El, container: El | null) =>
      redrawTextBoundingBox(text, container, scene);
    for (const grid of tables.values()) {
      const cells = grid.flat();
      if (cells.some((id) => !byId(id) || !was.get(id))) {
        continue;
      }
      const textOf = (id: string) => cellTextOf(byId(id));
      const textChanged = (id: string) => {
        const text = textOf(id);
        const old = text && was.get(text.id);
        return (
          !!text &&
          !!old &&
          (text.originalText !== old.originalText ||
            text.fontSize !== old.fontSize ||
            text.fontFamily !== old.fontFamily)
        );
      };
      const sized = (id: string, size: "width" | "height") =>
        differs(byId(id)[size], was.get(id)![size]);
      if (
        !cells.some(
          (id) => sized(id, "width") || sized(id, "height") || textChanged(id),
        )
      ) {
        continue;
      }
      const before = cells.map((id) => boxOf(was.get(id)));
      const boxBefore = (id: string) => boxOf(was.get(id));
      const columns = grid[0].map((_, col) => grid.map((row) => row[col]));
      const widths = columns.map((column) => {
        const set = column.filter((id) => sized(id, "width"));
        return set.length
          ? Math.max(...set.map((id) => byId(id).width))
          : boxBefore(column[0]).w;
      });
      // texts first: how tall a row has to be depends on how its texts wrap
      const insets = new Map<string, { x: number; y: number }>();
      grid.forEach((row) =>
        row.forEach((id, col) => {
          const text = textOf(id);
          const old = text && was.get(text.id);
          if (!text || !old) {
            return;
          }
          const [cell, textBox] = [boxBefore(id), boxOf(old)];
          const left = textBox.x - cell.x;
          const refit =
            textChanged(id) || differs(widths[col], cell.w) || undefined;
          // a text that was only as wide as what it said has its inset on one side only
          const inset = {
            x: Math.max(
              0,
              refit
                ? Math.min(left, cell.x + cell.w - (textBox.x + textBox.w))
                : left,
            ),
            y: Math.max(0, textBox.y - cell.y),
          };
          insets.set(id, inset);
          if (refit) {
            mutate(text, {
              width: Math.max(MIN_TEXT_WIDTH, widths[col] - 2 * inset.x),
              autoResize: false,
            });
            rewrap(text, null);
          }
        }),
      );
      const heights = grid.map((row) => {
        const set = row.filter((id) => sized(id, "height"));
        const asked = set.length
          ? Math.max(...set.map((id) => byId(id).height))
          : boxBefore(row[0]).h;
        const needed = row.map((id) => {
          const text = textOf(id);
          return text ? text.height + 2 * insets.get(id)!.y : 0;
        });
        return Math.max(asked, ...needed);
      });
      // from where the first cell stands now, with the gaps the table had
      const origin = boxOf(byId(grid[0][0]));
      const xs = [origin.x];
      columns.slice(1).forEach((column, index) => {
        const [previous, next] = [
          boxBefore(columns[index][0]),
          boxBefore(column[0]),
        ];
        xs.push(xs[index] + widths[index] + next.x - (previous.x + previous.w));
      });
      const ys = [origin.y];
      grid.slice(1).forEach((row, index) => {
        const [previous, next] = [boxBefore(grid[index][0]), boxBefore(row[0])];
        ys.push(
          ys[index] + heights[index] + next.y - (previous.y + previous.h),
        );
      });
      const moved: El[] = [];
      grid.forEach((row, r) =>
        row.forEach((id, col) => {
          const cell = byId(id);
          const target = {
            x: xs[col],
            y: ys[r],
            w: widths[col],
            h: heights[r],
          };
          const now = boxOf(cell);
          if (
            differs(now.x, target.x) ||
            differs(now.y, target.y) ||
            differs(now.w, target.w) ||
            differs(now.h, target.h)
          ) {
            mutate(cell, {
              x: target.x,
              y: target.y,
              width: target.w,
              height: target.h,
            });
            moved.push(cell);
            const label = labelOf(cell);
            if (label) {
              rewrap(label, cell);
            }
          }
          const text = textOf(id);
          const inset = insets.get(id);
          if (text && inset) {
            const at = { x: target.x + inset.x, y: target.y + inset.y };
            if (differs(text.x, at.x) || differs(text.y, at.y)) {
              mutate(text, at);
            }
          }
        }),
      );
      for (const cell of moved) {
        updateBoundElements(cell, scene, { simultaneouslyUpdated: moved });
      }
      // where the table is bigger than it was, what is beside it makes room
      const bounds = (boxes: Box[]) => {
        const x = Math.min(...boxes.map((box) => box.x));
        const y = Math.min(...boxes.map((box) => box.y));
        return {
          x,
          y,
          w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
          h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
        };
      };
      const [old, now] = [
        bounds(before),
        bounds(cells.map((id) => boxOf(byId(id)))),
      ];
      const own = cells.flatMap((id) => members(byId(id)));
      const ownIds = new Set(own.map((element) => element.id));
      const anchor = byId(grid[0][0]);
      const others = (input as El[])
        .filter(
          (element) =>
            isNode(element) &&
            !ownIds.has(element.id) &&
            (element.frameId ?? null) === (anchor.frameId ?? null),
        )
        .map(boxOf);
      for (const side of ["below", "right"] as const) {
        const [along, across, span, depth] =
          side === "below"
            ? (["x", "y", "w", "h"] as const)
            : (["y", "x", "h", "w"] as const);
        const grewBy = now[depth] - old[depth];
        if (grewBy <= SIZE_TOLERANCE) {
          continue;
        }
        const ended = old[across] + old[depth];
        // the gap the table kept to what comes after it, before the patch
        const beyond = others
          .filter(
            (box) =>
              box[along] < old[along] + old[span] &&
              old[along] < box[along] + box[span] &&
              box[across] >= ended - SIZE_TOLERANCE,
          )
          .map((box) => box[across] - ended);
        if (!beyond.length) {
          continue;
        }
        const strip = {
          ...now,
          [across]: now[across] + old[depth],
          [depth]: grewBy,
        };
        shiftAll(
          makeRoom(
            strip,
            side,
            obstaclesFor(anchor, own),
            Math.round(Math.min(...beyond)),
          ),
        );
      }
    }
  };

  // ---- rows and columns -------------------------------------------------------------------

  /**
   * What a shape that grew does to those around it, once the operations are done (tta_next.md
   * T7). A shape grows when the patch sizes it, and when its label no longer fits. A text of
   * its own that got longer makes room the same way (a paragraph in a column of them).
   * - It makes room: what it now covers moves, a row or column whole (`makeRoom`). A `<Set w h>`
   *   did that when it was carried out, and then nothing is in the way any more; a label that
   *   grew its box didn't.
   * - The shapes of its row grow with it when it got taller, those of its column when it got
   *   wider, if they were as tall (or wide) as it before the patch: a grid of notes, a row of
   *   cards. Read off the canvas as it was (`lineThrough`), so it holds for what the user drew.
   *   Not for shapes joined by arrows: the boxes of a flowchart's row are alike too, and one
   *   long label doesn't make them all bigger.
   * Shapes a tree layout placed are the tree's.
   */
  const settleLines = () => {
    const was = new Map<string, El>(
      input.map((element) => [element.id, element as El]),
    );
    const inGraph = new Set(
      [...edgesOf(input as El[]), ...edgesOf(elements)].flatMap(
        ({ from, to }) => [from, to],
      ),
    );
    /**
     * A text of its own that stands in nothing: a paragraph, a heading. One that stands in a
     * shape (a table cell's, a card's) is that shape's to make room for.
     */
    const shapesBefore = (input as El[]).filter(isShape).map(boxOf);
    const standsAlone = (element: El) => {
      const old = was.get(element.id);
      if (element.type !== "text" || isLabel(element) || !old) {
        return false;
      }
      const middle = centre(old);
      return !shapesBefore.some(
        (box) =>
          box.x <= middle.x &&
          middle.x <= box.x + box.w &&
          box.y <= middle.y &&
          middle.y <= box.y + box.h,
      );
    };
    // sizes as the operations left them: what differs from before the patch was sized by it
    const sized = new Map<string, { width: number; height: number }>(
      elements.map((element) => [
        element.id,
        { width: element.width, height: element.height },
      ]),
    );
    for (const axis of ["h", "w"] as const) {
      const size = axis === "h" ? "height" : "width";
      const [along, across] =
        axis === "h" ? (["x", "y"] as const) : (["y", "x"] as const);
      const grew = (id: string) => {
        const old = was.get(id);
        return !!old && sized.get(id)![size] - old[size] > SIZE_TOLERANCE;
      };
      /** shapes whose row (or column) is settled */
      const settled = new Set<string>();
      for (const element of [...elements]) {
        const old = was.get(element.id);
        if (
          !old ||
          !(isShape(element) || standsAlone(element)) ||
          laidOut.has(element.id) ||
          tableCells.has(element.id) ||
          settled.has(element.id) ||
          !grew(element.id)
        ) {
          continue;
        }
        // its row (for a height) or column (for a width), as it stood before the patch
        const siblings = input
          .filter(
            (other) =>
              isNode(other) &&
              (other.frameId ?? null) === (old.frameId ?? null),
          )
          .map(boxOf);
        const line =
          inGraph.has(element.id) || !isShape(element)
            ? [boxOf(old)]
            : lineThrough(
                boxOf(old),
                siblings,
                along,
                gapsAround(boxOf(old), siblings)[along],
              );
        line.forEach(({ id }) => settled.add(id));
        // as big as the biggest of those that grew
        const target = Math.max(
          ...line
            .filter(({ id }) => grew(id))
            .map(({ id }) => sized.get(id)![size]),
        );
        const grown: El[] = [];
        for (const { id } of line) {
          const mate = byId(id);
          const mateWas = was.get(id);
          if (!mate || !mateWas || !(isShape(mate) || mate === element)) {
            continue;
          }
          if (grew(id)) {
            grown.push(mate);
            continue;
          }
          if (
            inGraph.has(id) ||
            // the patch gave it a size of its own
            Math.abs(sized.get(id)![size] - mateWas[size]) > SIZE_TOLERANCE
          ) {
            continue;
          }
          mutate(mate, { [size]: target });
          const label = labelOf(mate);
          if (label) {
            redraw(label, mate);
          } else {
            updateBoundElements(mate, scene);
          }
          grown.push(mate);
        }
        // room for the whole line at once, with the gap its neighbours kept before the patch:
        // from where the line ended to where its biggest member ends now
        const boxes = grown.map(boxOf);
        const ended = Math.min(
          ...grown.map((mate) => mate[across] + was.get(mate.id)![size]),
        );
        const ends = Math.max(...boxes.map((box) => box[across] + box[axis]));
        if (ends - ended <= SIZE_TOLERANCE) {
          continue;
        }
        const start = Math.min(...boxes.map((box) => box[along]));
        const span =
          Math.max(
            ...boxes.map((box) => box[along] + box[axis === "h" ? "w" : "h"]),
          ) - start;
        // the gap the line kept to what comes after it, before the patch; where nothing
        // comes after it, there is nothing to push
        const members = new Set(line.map(({ id }) => id));
        const gap = gapBeyond(
          axis === "h"
            ? { x: start, w: span, y: ended, h: 0 }
            : { y: start, h: span, x: ended, w: 0 },
          axis === "h" ? "below" : "right",
          siblings.filter((box) => !members.has(box.id)),
        );
        if (gap === undefined) {
          continue;
        }
        const obstacles = after(
          obstaclesFor(element, grown),
          axis === "h" ? "below" : "right",
          ended,
        );
        shiftAll(
          axis === "h"
            ? makeRoom(
                { x: start, w: span, y: ended, h: ends - ended },
                "below",
                obstacles,
                gap,
              )
            : makeRoom(
                { y: start, h: span, x: ended, w: ends - ended },
                "right",
                obstacles,
                gap,
              ),
        );
      }
    }
    growFrames();
  };

  // ---- text -------------------------------------------------------------------------------

  const redraw = (label: El, container: El | null) => {
    if (
      !container &&
      label.type === "text" &&
      !label.autoResize &&
      unwrapped.has(label.id) &&
      !cellTextIds.has(label.id)
    ) {
      // A text of its own that wasn't wrapped is as wide as what it says (the generator gives
      // it that width, and no room to grow): in another font or with other words it would
      // break in the middle of a word. It stays on its lines, where its alignment keeps it.
      const before = boxOf(label);
      mutate(label, { autoResize: true, text: label.originalText });
      redrawTextBoundingBox(label, null, scene);
      mutate(label, {
        autoResize: false,
        x:
          label.textAlign === "center"
            ? before.x + (before.w - label.width) / 2
            : label.textAlign === "right"
            ? before.x + before.w - label.width
            : before.x,
      });
      return;
    }
    redrawTextBoundingBox(label, container, scene);
    if (container && !isLinear(container)) {
      updateBoundElements(container, scene);
    }
  };

  const addLabel = (
    container: El,
    text: string,
    style: Record<string, string> = {},
  ) => {
    const sibling = elements.find(isLabel);
    const [label] = convert([
      {
        type: "text",
        id: newId(undefined, "label"),
        x: container.x,
        y: container.y,
        width: 10,
        height: 25,
        text,
        originalText: text,
        fontSize: fontSize(style.size ?? "") ?? sibling?.fontSize ?? 20,
        fontFamily:
          FAMILIES[style.family] ??
          (Number(style.family) || sibling?.fontFamily || 5),
        textAlign: "center",
        verticalAlign: "middle",
        strokeColor: style.stroke || sibling?.strokeColor || DEFAULT_STROKE,
        containerId: container.id,
        frameId: container.frameId ?? null,
      },
    ]);
    // right after its container, as the editor keeps them
    elements.splice(elements.indexOf(container) + 1, 0, label);
    container.boundElements = [
      ...(container.boundElements ?? []).filter(
        (bound: El) => bound.type !== "text",
      ),
      { id: label.id, type: "text" },
    ];
    added.add(label.id);
    rebuild();
    redraw(label, container);
    return label;
  };

  const setText = (element: El, text: string) => {
    if (element.type === "frame") {
      mutate(element, { name: text });
      return;
    }
    if (element.type === "text") {
      mutate(element, { text, originalText: text });
      redraw(element, byId(element.containerId) ?? null);
      return;
    }
    const inCell = cellTextOf(element);
    if (inCell) {
      mutate(inCell, { text, originalText: text });
      redraw(inCell, null);
      return;
    }
    const label = labelOf(element);
    if (!label) {
      if (text) {
        addLabel(element, text);
        changed.add(element.id);
      }
      return;
    }
    if (!text) {
      remove([label]);
      return;
    }
    mutate(label, { text, originalText: text });
    redraw(label, element);
  };

  // ---- arrows -----------------------------------------------------------------------------

  /** the sides of two shapes that face each other, as binding points */
  /** `along`: the way the two follow each other, when that is known (a tree's levels) */
  const facing = (from: El, to: El, along?: "x" | "y") => {
    const a = centre(from);
    const b = centre(to);
    const horizontal = along
      ? along === "x"
      : Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const forward = horizontal ? b.x >= a.x : b.y >= a.y;
    // just off the middle, as the server writes them
    const start = horizontal
      ? [forward ? 1 : 0, 0.5001]
      : [0.5001, forward ? 1 : 0];
    const end = horizontal
      ? [forward ? 0 : 1, 0.5001]
      : [0.5001, forward ? 0 : 1];
    const point = (element: El, [fx, fy]: number[]) => ({
      x: element.x + element.width * fx,
      y: element.y + element.height * fy,
    });
    return {
      start,
      end,
      startPoint: point(from, start),
      endPoint: point(to, end),
    };
  };

  const bindEnds = (arrow: El, from: El, to: El, along?: "x" | "y") => {
    const sides = facing(from, to, along);
    for (const target of elements) {
      if (
        target.boundElements?.some((bound: El) => bound.id === arrow.id) &&
        target !== from &&
        target !== to
      ) {
        target.boundElements = target.boundElements.filter(
          (bound: El) => bound.id !== arrow.id,
        );
        changed.add(target.id);
      }
    }
    for (const target of [from, to]) {
      if (!target.boundElements?.some((bound: El) => bound.id === arrow.id)) {
        target.boundElements = [
          ...(target.boundElements ?? []),
          { id: arrow.id, type: "arrow" },
        ];
        changed.add(target.id);
      }
    }
    mutate(arrow, {
      x: sides.startPoint.x,
      y: sides.startPoint.y,
      points: [
        [0, 0],
        [
          sides.endPoint.x - sides.startPoint.x,
          sides.endPoint.y - sides.startPoint.y,
        ],
      ],
      startBinding: {
        elementId: from.id,
        mode: "orbit",
        fixedPoint: sides.start,
      },
      endBinding: { elementId: to.id, mode: "orbit", fixedPoint: sides.end },
    });
    updateBoundArrow(arrow, scene, scene.getNonDeletedElementsMap());
  };

  const arrowBetween = (from: El, to: El): El | undefined =>
    elements.find(
      (element) =>
        element.type === "arrow" &&
        element.startBinding?.elementId === from.id &&
        element.endBinding?.elementId === to.id,
    );

  /** An arrow from one element to another, looking like `template` or the arrows around it. */
  const connect = (
    from: El,
    to: El,
    style: Record<string, string> = {},
    template?: El,
  ): El => {
    const arrows = elements.filter((element) => element.type === "arrow");
    const like =
      template ??
      arrows.find((arrow) =>
        [arrow.startBinding?.elementId, arrow.endBinding?.elementId].some(
          (id) => id === from.id || id === to.id,
        ),
      ) ??
      arrows[0];
    const [arrow] = convert([
      {
        type: "arrow",
        id: newId(style.id, "arrow"),
        x: 0,
        y: 0,
        points: [
          [0, 0],
          [10, 0],
        ],
        strokeColor: style.stroke || like?.strokeColor || DEFAULT_STROKE,
        strokeStyle: style.strokeStyle || like?.strokeStyle || "solid",
        strokeWidth: like?.strokeWidth ?? 1,
        roughness: like?.roughness ?? 1,
        roundness: like?.elbowed ? null : like?.roundness ?? null,
        elbowed: Boolean(like?.elbowed),
        startArrowhead: like?.startArrowhead ?? null,
        // (a chart drawn with plain lines gets another plain line)
        endArrowhead:
          style.endArrowhead ?? (like ? like.endArrowhead : "arrow"),
        frameId:
          from.frameId && from.frameId === to.frameId ? from.frameId : null,
      },
    ]);
    elements.push(arrow);
    added.add(arrow.id);
    rebuild();
    bindEnds(arrow, from, to);
    return arrow;
  };

  const addArrow = (written: PatchNode) => {
    const node = { ...written, attrs: noting(written.attrs, "<A>") };
    const from = resolve(parseRef(node.attrs.from), "<A from>");
    const to = resolve(parseRef(node.attrs.to), "<A to>");
    if (!from || !to) {
      return;
    }
    // (the same arrow asked for twice is one arrow)
    const arrow = arrowBetween(from, to) ?? connect(from, to, node.attrs);
    if (node.attrs.id) {
      ids.set(node.attrs.id, arrow.id);
    }
    const label = node.children.find((child) => child.tag === "B");
    if (label?.attrs.text && !labelOf(arrow)) {
      addLabel(arrow, label.attrs.text, label.attrs);
    }
  };

  /** new elements and the two existing ones each was put between (see `spliceAll`) */
  const inserted: { element: El; neighbours: [El, El] }[] = [];

  /**
   * A new element put between two that an arrow connects goes into that connection: the arrow
   * then ends at the new element, and one like it goes on from there. Done once the whole patch
   * is carried out, and only where it left the old connection as it was and gave the new
   * element none of its own: a patch that rewires by itself, in whatever way, has said it all. A
   * patch that wired only one half of it (into the new element, or on from it) gets the other.
   */
  const spliceAll = () => {
    for (const { element, neighbours } of inserted) {
      if (
        !byId(element.id) ||
        !byId(neighbours[0].id) ||
        !byId(neighbours[1].id)
      ) {
        continue;
      }
      const [from, to] = arrowBetween(neighbours[0], neighbours[1])
        ? neighbours
        : [neighbours[1], neighbours[0]];
      const arrow = arrowBetween(from, to);
      const own = elements.filter(
        (other) =>
          other.type === "arrow" &&
          [other.startBinding?.elementId, other.endBinding?.elementId].includes(
            element.id,
          ),
      );
      const [link] = own;
      if (!arrow) {
        continue;
      }
      if (!own.length) {
        bindEnds(arrow, from, element);
        connect(element, to, {}, arrow);
      } else if (own.length === 1 && link.startBinding?.elementId === from.id) {
        // the patch led the connection into the new element and stopped there
        bindEnds(arrow, element, to);
      } else if (own.length === 1 && link.endBinding?.elementId === to.id) {
        // it led on from the new element and left the way in as it was
        bindEnds(arrow, from, element);
      }
    }
  };

  // ---- shapes -----------------------------------------------------------------------------

  /** `replaces`: the new shape takes that element's place and looks instead of being placed */
  const addShape = (
    node: PatchNode,
    opWhere: Where,
    replaces?: El,
  ): El | undefined => {
    const { where: own, attrs } = split(node);
    // the node's own place, with what the `<Add>` says for all its nodes
    const where = noting({ ...opWhere, ...own }, `<${node.tag}>`);
    const context = `<${node.tag}${attrs.id ? ` id="${attrs.id}"` : ""}>`;
    const type = node.tag === "T" ? "text" : SHAPES[node.tag];
    // coordinates are for reading (a new element is placed by relation), and a label's text
    // may be written on the shape as well as in its `<B>`
    void [attrs.rel, attrs.text];
    // `around`: a shape that holds what is there already (a box around a group of things)
    const held =
      where.around && type !== "text" && !replaces
        ? where.around
            .map((ref) => resolve(ref, context))
            .filter((element): element is El => !!element)
        : null;
    if (held && !held.length) {
      return undefined;
    }
    const found = replaces
      ? { anchor: replaces }
      : held
      ? { anchor: held[0] }
      : placementFor(DEFAULT_SIZE, where, context);
    if (!found) {
      return undefined;
    }
    const { anchor } = found;
    const frameId =
      anchor.type === "frame" ? anchor.id : anchor.frameId ?? null;
    let element: El;
    if (type === "text") {
      // looks like the text it is put next to, else like any text on the canvas
      const sibling =
        anchor.type === "text" && !isLabel(anchor)
          ? anchor
          : elements.find(
              (candidate) => candidate.type === "text" && !isLabel(candidate),
            );
      [element] = convert([
        {
          type: "text",
          id: newId(attrs.id, "text"),
          x: 0,
          y: 0,
          text: attrs.text ?? "",
          originalText: attrs.text ?? "",
          fontSize: fontSize(attrs.size ?? "") ?? sibling?.fontSize ?? 20,
          fontFamily: FAMILIES[attrs.family] ?? sibling?.fontFamily ?? 5,
          strokeColor: attrs.stroke || sibling?.strokeColor || DEFAULT_STROKE,
          ...(TEXT_ALIGNS.includes(attrs.align)
            ? { textAlign: attrs.align }
            : {}),
          frameId,
        },
      ]);
      elements.push(element);
      rebuild();
      redrawTextBoundingBox(element, null, scene);
    } else {
      // looks like its neighbours unless the patch says otherwise: like the nearest shape of
      // its own kind (a box put after a diamond is a box like the other boxes), else the nearest
      const nearest = (candidates: El[]) =>
        candidates.sort(
          (a, b) =>
            Math.hypot(
              centre(a).x - centre(anchor).x,
              centre(a).y - centre(anchor).y,
            ) -
            Math.hypot(
              centre(b).x - centre(anchor).x,
              centre(b).y - centre(anchor).y,
            ),
        )[0];
      const others = elements.filter(
        (candidate) => isShape(candidate) && candidate !== replaces,
      );
      const template =
        replaces ??
        nearest(others.filter((candidate) => candidate.type === type)) ??
        (isShape(anchor) ? anchor : nearest(others));
      const around = held && boxAround(held, type);
      [element] = convert([
        {
          type,
          id: newId(attrs.id, node.tag.toLowerCase()),
          x: around?.x ?? 0,
          y: around?.y ?? 0,
          width:
            around?.w ?? (Number(attrs.w) || template?.width || DEFAULT_SIZE.w),
          height:
            around?.h ??
            (Number(attrs.h) || template?.height || DEFAULT_SIZE.h),
          // what it holds shows through, unless it is given a fill
          backgroundColor:
            attrs.fill ||
            (held ? "transparent" : template?.backgroundColor) ||
            "transparent",
          strokeColor: attrs.stroke || template?.strokeColor || DEFAULT_STROKE,
          strokeStyle: attrs.strokeStyle || template?.strokeStyle || "solid",
          fillStyle: attrs.fillStyle || template?.fillStyle || "solid",
          strokeWidth: Number(attrs.strokeWidth) || template?.strokeWidth || 1,
          roughness: template?.roughness ?? 1,
          roundness: attrs.corner
            ? roundnessFor(type, attrs.corner)
            : template?.type === type
            ? template?.roundness ?? null
            : null,
          frameId,
        },
      ]);
      if (held) {
        // behind what it holds
        const first = Math.min(
          ...held.flatMap(members).map((member) => elements.indexOf(member)),
        );
        elements.splice(first, 0, element);
      } else {
        elements.push(element);
      }
      rebuild();
      const label = node.children.find((child) => child.tag === "B");
      // a replacement that says nothing about the label keeps the one there was
      const kept = replaces ? labelOf(replaces) : undefined;
      const text =
        label?.attrs.text ?? attrs.text ?? kept?.originalText ?? kept?.text;
      if (text) {
        const templateLabel =
          kept ?? (template ? labelOf(template) : undefined);
        addLabel(element, text, {
          stroke: label?.attrs.stroke ?? templateLabel?.strokeColor ?? "",
          size: label?.attrs.size ?? String(templateLabel?.fontSize ?? ""),
          family: String(templateLabel?.fontFamily ?? ""),
        });
        if (held) {
          // at its top edge, clear of what it holds as far as it can be
          const own = labelOf(element);
          mutate(own, { verticalAlign: "top" });
          redraw(own, element);
        }
      }
    }
    added.add(element.id);
    if (attrs.id) {
      ids.set(attrs.id, element.id);
    }
    if (held) {
      lastAdded = element;
      return element;
    }
    standWith(element, anchor);
    if (type !== "text" && !attrs.fill && !attrs.stroke && !replaces) {
      unstyled.add(element.id);
    }
    if (replaces) {
      // centred where the replaced element is
      const at = centre(replaces);
      shiftAll(
        new Map([
          [
            element.id,
            {
              dx: at.x - element.width / 2 - element.x,
              dy: at.y - element.height / 2 - element.y,
            },
          ],
        ]),
      );
      return element;
    }
    // what it comes to lie between, as things are before anything moves for it
    const neighbours = type === "text" ? null : neighboursOf(where, element);
    // now that its real size is known
    const placed = placementFor(
      { w: element.width, h: element.height },
      where,
      context,
      [element],
    );
    if (placed) {
      moveTo(element, placed.placement);
    }
    // (`in` said along with another relation holds when the element is in that frame)
    const frame = where.in ? byId(ids.get(where.in) ?? where.in) : undefined;
    if (where.in && (element.frameId ?? null) !== (frame?.id ?? null)) {
      errors.push(`${context}: in="${where.in}" wasn't carried out`);
    }
    if (neighbours) {
      inserted.push({ element, neighbours });
    }
    lastAdded = element;
    return element;
  };

  /**
   * The box of a shape that holds `targets`, with room around them: for a rectangle their
   * bounds and a padding; an ellipse or a diamond has to be that much bigger to hold a
   * rectangle of that size.
   */
  const boxAround = (targets: El[], type: string): Omit<Box, "id"> => {
    const boxes = targets.flatMap(members).map(boxOf);
    const left = Math.min(...boxes.map((box) => box.x));
    const top = Math.min(...boxes.map((box) => box.y));
    const inner = {
      w:
        Math.max(...boxes.map((box) => box.x + box.w)) -
        left +
        2 * FRAME_PADDING,
      h:
        Math.max(...boxes.map((box) => box.y + box.h)) -
        top +
        2 * FRAME_PADDING,
    };
    const scale = type === "ellipse" ? Math.SQRT2 : type === "diamond" ? 2 : 1;
    const [w, h] = [inner.w * scale, inner.h * scale];
    return {
      x: left - FRAME_PADDING - (w - inner.w) / 2,
      y: top - FRAME_PADDING - (h - inner.h) / 2,
      w,
      h,
    };
  };

  /**
   * A new frame: around existing elements (`around`, which then are in it), or an empty one
   * placed like a shape. A frame written with content is a drawing, not a patch.
   */
  const addFrame = (node: PatchNode, opWhere: Where) => {
    const { where: own, attrs } = split(node);
    // the node's own place, with what the `<Add>` says for all its nodes
    const where = noting({ ...opWhere, ...own }, `<${node.tag}>`);
    const context = `<F${attrs.id ? ` id="${attrs.id}"` : ""}>`;
    if (node.children.length) {
      errors.push(`${context}: a new frame with content needs the generator`);
      return;
    }
    const targets = (where.around ?? [])
      .map((ref) => resolve(ref, context))
      .filter((element): element is El => !!element);
    let geometry: Box;
    if (where.around) {
      if (!targets.length) {
        return;
      }
      const left = Math.min(...targets.map((target) => target.x));
      const top = Math.min(...targets.map((target) => target.y));
      const right = Math.max(
        ...targets.map((target) => target.x + target.width),
      );
      const bottom = Math.max(
        ...targets.map((target) => target.y + target.height),
      );
      geometry = {
        id: "",
        x: left - FRAME_PADDING,
        y: top - FRAME_PADDING,
        w: right - left + 2 * FRAME_PADDING,
        h: bottom - top + 2 * FRAME_PADDING,
      };
    } else {
      const size = {
        w: Number(attrs.w) || DEFAULT_FRAME_SIZE.w,
        h: Number(attrs.h) || DEFAULT_FRAME_SIZE.h,
      };
      const found = placementFor(size, where, context);
      if (!found) {
        return;
      }
      shiftAll(found.placement.shifts);
      geometry = {
        id: "",
        x: found.placement.x,
        y: found.placement.y,
        ...size,
      };
    }
    const [frame] = convert([
      {
        type: "frame",
        id: newId(attrs.id, "frame"),
        name: attrs.name ?? attrs.text ?? null,
        x: geometry.x,
        y: geometry.y,
        width: geometry.w,
        height: geometry.h,
        children: [],
      },
    ]);
    // the converter fits a frame to its children; this one has its own geometry
    Object.assign(frame, {
      x: geometry.x,
      y: geometry.y,
      width: geometry.w,
      height: geometry.h,
    });
    // a frame comes after what is in it
    elements.push(frame);
    added.add(frame.id);
    if (attrs.id) {
      ids.set(attrs.id, frame.id);
    }
    rebuild();
    const inside = new Set(targets.flatMap(members).map((member) => member.id));
    for (const element of elements) {
      const isInside =
        inside.has(element.id) ||
        // an arrow between two of them, with its label
        (element.type === "arrow" &&
          inside.has(element.startBinding?.elementId) &&
          inside.has(element.endBinding?.elementId)) ||
        (isLabel(element) &&
          byId(element.containerId)?.type === "arrow" &&
          inside.has(byId(element.containerId).startBinding?.elementId) &&
          inside.has(byId(element.containerId).endBinding?.elementId));
      if (isInside && element.frameId !== frame.id) {
        mutate(element, { frameId: frame.id });
      }
    }
    touched.clear();
    lastAdded = frame;
  };

  // ---- delete -----------------------------------------------------------------------------

  const remove = (targets: readonly El[]) => {
    const gone = new Set<El>(targets);
    for (const element of targets) {
      const label = labelOf(element);
      if (label) {
        gone.add(label);
      }
    }
    // arrows that end on something removed go with it
    for (const element of elements) {
      if (
        element.type === "arrow" &&
        [element.startBinding?.elementId, element.endBinding?.elementId].some(
          (id) => [...gone].some((removedElement) => removedElement.id === id),
        )
      ) {
        gone.add(element);
        const label = labelOf(element);
        if (label) {
          gone.add(label);
        }
      }
    }
    const goneIds = new Set([...gone].map((element) => element.id));
    elements = elements.filter((element) => !gone.has(element));
    for (const element of elements) {
      if (element.boundElements?.some((bound: El) => goneIds.has(bound.id))) {
        element.boundElements = element.boundElements.filter(
          (bound: El) => !goneIds.has(bound.id),
        );
        changed.add(element.id);
      }
    }
    for (const id of goneIds) {
      if (added.has(id)) {
        added.delete(id);
      } else {
        removed.add(id);
      }
      changed.delete(id);
    }
    rebuild();
  };

  // ---- operations -------------------------------------------------------------------------

  const set = (op: Extract<PatchOp, { op: "set" }>) => {
    for (const [index, ref] of op.refs.entries()) {
      const element = resolve(ref, "<Set>");
      if (!element) {
        continue;
      }
      for (const [key, written] of Object.entries(op.attrs)) {
        // one value for each of the elements, in their order ("put each back as it was")
        const each = written.trim().split(/\s+/);
        const value =
          key in STYLE_PROPS &&
          op.refs.length > 1 &&
          each.length === op.refs.length
            ? each[index]
            : written;
        if (key === "corner") {
          if (isShape(element)) {
            mutate(element, { roundness: roundnessFor(element.type, value) });
          } else {
            errors.push(`<Set>: only a shape has corners, #${ref} is none`);
          }
        } else if (key in STYLE_PROPS) {
          mutate(element, { [STYLE_PROPS[key]]: value || STYLE_DEFAULTS[key] });
        } else if (NUMBER_PROPS.includes(key)) {
          mutate(element, { [key]: Number(value) });
        } else if (
          key === "text" ||
          (key === "name" && element.type === "frame")
        ) {
          setText(element, value);
        } else if (key === "w" || key === "h") {
          const size = Number(value);
          if (!Number.isFinite(size) || size <= 0) {
            errors.push(`<Set>: ${key}="${value}" is not a size`);
            continue;
          }
          const was = boxOf(element);
          mutate(element, { [key === "w" ? "width" : "height"]: size });
          // what it newly covers pushes what is there, as an insert would
          const grewBy = size - (key === "w" ? was.w : was.h);
          // (a table's cell takes its column or row along: `settleTables`)
          if (grewBy > 0 && !isLinear(element) && !tableCells.has(element.id)) {
            const side = key === "w" ? "right" : "below";
            const obstacles = after(
              obstaclesFor(element, [element]),
              side,
              key === "w" ? was.x + was.w : was.y + was.h,
            );
            // with the gap it kept to what comes after it; nothing there, nothing to push
            const gap = gapBeyond(was, side, obstacles);
            if (gap !== undefined) {
              shiftAll(
                makeRoom(
                  key === "w"
                    ? { ...was, x: was.x + was.w, w: grewBy }
                    : { ...was, y: was.y + was.h, h: grewBy },
                  side,
                  obstacles,
                  gap,
                ),
              );
            }
          }
          const label = labelOf(element);
          if (label) {
            redraw(label, element);
          } else if (!isLinear(element)) {
            updateBoundElements(element, scene);
          }
        } else if (key === "family" || key === "align") {
          // a shape's lettering is its label's
          const target =
            element.type === "text"
              ? element
              : labelOf(element) ?? cellTextOf(element);
          const update =
            key === "family"
              ? value in FAMILIES && { fontFamily: FAMILIES[value] }
              : TEXT_ALIGNS.includes(value) && { textAlign: value };
          if (target && update) {
            mutate(target, update);
            redraw(target, byId(target.containerId) ?? null);
          } else {
            errors.push(`<Set>: can't set ${key}="${value}" on #${ref}`);
          }
        } else if (
          (key === "startArrowhead" || key === "endArrowhead") &&
          element.type === "arrow" &&
          value in ARROWHEADS
        ) {
          mutate(element, { [key]: ARROWHEADS[value] });
        } else if (key === "size") {
          const target =
            element.type === "text"
              ? element
              : labelOf(element) ?? cellTextOf(element);
          const size = fontSize(value);
          if (target && size) {
            mutate(target, { fontSize: size });
            redraw(target, byId(target.containerId) ?? null);
          } else {
            errors.push(`<Set>: can't set size="${value}" on #${ref}`);
          }
        } else if (
          (key === "from" || key === "to") &&
          element.type === "arrow"
        ) {
          const target = resolve(parseRef(value), `<Set ${key}>`);
          const other = byId(
            key === "from"
              ? element.endBinding?.elementId
              : element.startBinding?.elementId,
          );
          if (target && other) {
            bindEnds(
              element,
              key === "from" ? target : other,
              key === "from" ? other : target,
            );
          } else if (target) {
            errors.push(`<Set>: #${ref} has no other end to keep`);
          }
        } else if (key === "rel") {
          // coordinates read off the drawing and written back: a move there, as on a `<Move>`
          const [x, y] = value.split(",").map(Number);
          if (value.trim() && Number.isFinite(x) && Number.isFinite(y)) {
            movedOnPurpose.add(element.id);
            shiftAll(
              new Map([[element.id, { dx: x - element.x, dy: y - element.y }]]),
              [element],
            );
          } else if (value.trim()) {
            errors.push(`<Set>: rel="${value}" is not a place`);
          }
        } else if (value.trim()) {
          // (an attribute with nothing in it says nothing)
          errors.push(`<Set>: can't set ${key} on #${ref}`);
        }
      }
      if (op.label) {
        const label = labelOf(element) ?? cellTextOf(element);
        if (!label) {
          if (op.label.text) {
            addLabel(element, op.label.text, op.label);
          } else {
            errors.push(`<Set>: #${ref} has no label`);
          }
          continue;
        }
        if (op.label.stroke !== undefined) {
          mutate(label, { strokeColor: op.label.stroke || DEFAULT_STROKE });
        }
        const size = op.label.size ? fontSize(op.label.size) : undefined;
        if (size) {
          mutate(label, { fontSize: size });
        }
        const family = FAMILIES[op.label.family ?? ""];
        if (family) {
          mutate(label, { fontFamily: family });
        }
        if (TEXT_ALIGNS.includes(op.label.align ?? "")) {
          mutate(label, { textAlign: op.label.align });
        }
        if (op.label.text !== undefined) {
          setText(element, op.label.text);
        } else if (size || family || op.label.align) {
          redraw(label, label.containerId ? element : null);
        }
      }
    }
  };

  const del = (op: Extract<PatchOp, { op: "del" }>) => {
    const targets: El[] = [];
    for (const ref of op.refs) {
      const element = resolve(ref, "<Del>");
      if (!element) {
        continue;
      }
      targets.push(element);
      // a table cell goes with what is written in it
      const inCell = cellTextOf(element);
      if (inCell) {
        targets.push(inCell);
      }
      if (element.type === "frame") {
        const children = elements.filter(
          (child) => child.frameId === element.id,
        );
        if (op.keepChildren) {
          children.forEach((child) => mutate(child, { frameId: null }));
        } else {
          targets.push(...children);
        }
      }
    }
    remove(targets);
  };

  const move = (op: Extract<PatchOp, { op: "move" }>) => {
    const { where } = op;
    for (const ref of op.refs) {
      const element = resolve(ref, "<Move>");
      if (!element) {
        continue;
      }
      movedOnPurpose.add(element.id);
      if (where.at) {
        shiftAll(
          new Map([
            [
              element.id,
              { dx: where.at.x - element.x, dy: where.at.y - element.y },
            ],
          ]),
          [element],
        );
      } else if (where.dx !== undefined || where.dy !== undefined) {
        shiftAll(
          new Map([[element.id, { dx: where.dx ?? 0, dy: where.dy ?? 0 }]]),
          [element],
        );
      } else if (where.near || where.between) {
        const found = placementFor(
          { w: element.width, h: element.height },
          where,
          "<Move>",
          [element],
        );
        if (found) {
          standWith(element, found.anchor);
          moveTo(element, found.placement);
        }
      } else if (where.before || where.after) {
        const anchor = resolve(where.after ?? where.before, "<Move>");
        if (!anchor || anchor === element) {
          continue;
        }
        const { axis, line } = flowOf(anchor);
        if (!line.some((box) => box.id === element.id)) {
          // not in the anchor's row or column: it joins it there
          const found = placementFor(
            { w: element.width, h: element.height },
            where,
            "<Move>",
            [element],
          );
          if (found) {
            standWith(element, found.anchor);
            moveTo(element, found.placement);
          }
          continue;
        }
        // the same places, the same spacing, another order
        const size = axis === "x" ? "w" : "h";
        const order = line.filter((box) => box.id !== element.id);
        const at =
          order.findIndex((box) => box.id === anchor.id) +
          (where.after ? 1 : 0);
        order.splice(at, 0, line.find((box) => box.id === element.id)!);
        const shifts = new Map<string, Shift>();
        let cursor = line[0][axis];
        order.forEach((box, index) => {
          const delta = cursor - box[axis];
          shifts.set(
            box.id,
            axis === "x" ? { dx: delta, dy: 0 } : { dx: 0, dy: delta },
          );
          const next = line[index + 1];
          // the gap that was after the element in this place
          cursor +=
            box[size] +
            (next ? next[axis] - (line[index][axis] + line[index][size]) : 0);
        });
        shiftAll(shifts);
      } else if (where.in) {
        const frame = resolve(where.in, "<Move>");
        if (!frame) {
          continue;
        }
        const found = placementFor(
          { w: element.width, h: element.height },
          where,
          "<Move>",
          [element],
        );
        for (const member of members(element)) {
          mutate(member, { frameId: frame.id });
        }
        if (found) {
          standWith(element, found.anchor);
          moveTo(element, found.placement);
        }
      } else {
        errors.push(`<Move>: no place given for #${ref}`);
      }
    }
  };

  /** Replaces one shape or text by another, where it is, with its arrows. */
  const replace = (op: Extract<PatchOp, { op: "rep" }>) => {
    const target = resolve(op.ref, "<Rep>");
    if (!target) {
      return;
    }
    const [node, ...rest] = op.nodes;
    if (
      !node ||
      rest.length ||
      !(node.tag in SHAPES || node.tag === "T") ||
      isLinear(target)
    ) {
      errors.push(`<Rep>: replacing #${op.ref} by this needs the generator`);
      return;
    }
    if (
      target.type === "frame" ||
      node.children.some((child) => child.tag !== "B")
    ) {
      errors.push(
        `<Rep>: replacing #${op.ref} with its content needs the generator`,
      );
      return;
    }
    const replacement = addShape(node, {}, target);
    if (!replacement) {
      return;
    }
    for (const arrow of elements.filter(
      (element) => element.type === "arrow",
    )) {
      const from = byId(arrow.startBinding?.elementId);
      const to = byId(arrow.endBinding?.elementId);
      if (from && to && (from === target || to === target)) {
        bindEnds(
          arrow,
          from === target ? replacement : from,
          to === target ? replacement : to,
        );
      }
    }
    // in its place in the stacking order too
    const moving = members(replacement);
    elements = elements.filter((element) => !moving.includes(element));
    elements.splice(elements.indexOf(target), 0, ...moving);
    // the name it was known by now means the new element
    for (const [name, id] of ids) {
      if (id === target.id) {
        ids.set(name, replacement.id);
      }
    }
    remove([target]);
  };

  const dup = (op: Extract<PatchOp, { op: "dup" }>) => {
    const original = resolve(op.ref, "<Dup>");
    if (!original) {
      return;
    }
    const copies = new Map<string, El>();
    for (const member of members(original)) {
      const copy = structuredClone(member);
      copy.id =
        member === original ? newId(op.id, "copy") : newId(undefined, "copy");
      copies.set(member.id, copy);
    }
    for (const copy of copies.values()) {
      copy.containerId =
        copies.get(copy.containerId)?.id ?? copy.containerId ?? null;
      copy.frameId = copies.get(copy.frameId)?.id ?? copy.frameId ?? null;
      // labels stay bound to their copies; arrows aren't copied
      copy.boundElements = (copy.boundElements ?? [])
        .filter((bound: El) => bound.type === "text" && copies.has(bound.id))
        .map((bound: El) => ({ ...bound, id: copies.get(bound.id)!.id }));
      added.add(copy.id);
    }
    const copy = copies.get(original.id)!;
    standWith(copy, original);
    elements.push(...copies.values());
    if (op.id) {
      ids.set(op.id, copy.id);
    }
    rebuild();
    // no place given: at the end of the original's row or column, else beside it
    const line = flowOf(original, [copy]).line;
    const where: Where = Object.keys(op.where).length
      ? op.where
      : line.length > 1
      ? { after: line.at(-1)!.id }
      : { near: op.ref };
    const found = placementFor(
      { w: copy.width, h: copy.height },
      where,
      "<Dup>",
      [copy],
    );
    if (found) {
      standWith(copy, found.anchor);
      moveTo(copy, found.placement);
    }
    // a copy can be changed in the same breath
    if (Object.keys(op.attrs).length || op.label) {
      set({
        op: "set",
        refs: [copy.id],
        attrs: op.attrs,
        ...(op.label ? { label: op.label } : {}),
      });
    }
    lastAdded = copy;
  };

  const act = (op: Extract<PatchOp, { op: "do" }>) => {
    const targets = op.refs
      .map((ref) => resolve(ref, "<Do>"))
      .filter((element): element is El => !!element);
    if (!targets.length) {
      return;
    }
    const boxes = targets.map(boxOf);
    targets.forEach((target) => movedOnPurpose.add(target.id));
    const shifts = new Map<string, Shift>();
    const align = (
      edge: (box: Box) => number,
      target: number,
      axis: "dx" | "dy",
    ) =>
      boxes.forEach((box) =>
        shifts.set(box.id, {
          dx: 0,
          dy: 0,
          [axis]: target - edge(box),
        } as Shift),
      );
    const distribute = (axis: "x" | "y") => {
      const size = axis === "x" ? "w" : "h";
      const sorted = [...boxes].sort((a, b) => a[axis] - b[axis]);
      const first = sorted[0];
      const last = sorted.at(-1)!;
      const free =
        last[axis] +
        last[size] -
        first[axis] -
        sorted.reduce((sum, box) => sum + box[size], 0);
      const gap = free / Math.max(1, sorted.length - 1);
      let cursor = first[axis];
      for (const box of sorted) {
        const delta = cursor - box[axis];
        shifts.set(
          box.id,
          axis === "x" ? { dx: delta, dy: 0 } : { dx: 0, dy: delta },
        );
        cursor += box[size] + gap;
      }
    };
    switch (op.action) {
      case "align-left":
        align((box) => box.x, Math.min(...boxes.map((box) => box.x)), "dx");
        break;
      case "align-right":
        align(
          (box) => box.x + box.w,
          Math.max(...boxes.map((box) => box.x + box.w)),
          "dx",
        );
        break;
      case "align-top":
        align((box) => box.y, Math.min(...boxes.map((box) => box.y)), "dy");
        break;
      case "align-bottom":
        align(
          (box) => box.y + box.h,
          Math.max(...boxes.map((box) => box.y + box.h)),
          "dy",
        );
        break;
      case "align-center": {
        const middle =
          (Math.min(...boxes.map((box) => box.x)) +
            Math.max(...boxes.map((box) => box.x + box.w))) /
          2;
        align((box) => box.x + box.w / 2, middle, "dx");
        break;
      }
      case "align-middle": {
        const middle =
          (Math.min(...boxes.map((box) => box.y)) +
            Math.max(...boxes.map((box) => box.y + box.h))) /
          2;
        align((box) => box.y + box.h / 2, middle, "dy");
        break;
      }
      case "distribute-horizontal":
        distribute("x");
        break;
      case "distribute-vertical":
        distribute("y");
        break;
      case "swap": {
        if (targets.length !== 2) {
          errors.push("<Do op=swap> takes two elements");
          return;
        }
        const [a, b] = targets.map(centre);
        shifts.set(targets[0].id, { dx: b.x - a.x, dy: b.y - a.y });
        shifts.set(targets[1].id, { dx: a.x - b.x, dy: a.y - b.y });
        break;
      }
      case "front":
      case "back": {
        const moving = targets.flatMap(members);
        const rest = elements.filter((element) => !moving.includes(element));
        elements =
          op.action === "front" ? [...rest, ...moving] : [...moving, ...rest];
        moving.forEach((element) => changed.add(element.id));
        rebuild();
        return;
      }
      case "group": {
        const groupId = newId(undefined, "group");
        targets.flatMap(members).forEach((element) =>
          mutate(element, {
            groupIds: [...(element.groupIds ?? []), groupId],
          }),
        );
        return;
      }
      case "ungroup":
        targets
          .flatMap(members)
          .forEach((element) => mutate(element, { groupIds: [] }));
        return;
      default:
        errors.push(`<Do>: unknown op "${op.action}"`);
        return;
    }
    shiftAll(shifts);
  };

  for (const written of patch.ops) {
    const op =
      "where" in written
        ? { ...written, where: noting(written.where, `<${written.op}>`) }
        : written;
    switch (op.op) {
      case "set":
        set(op);
        break;
      case "del":
        del(op);
        break;
      case "add":
        // shapes first, so that arrows find what they connect
        for (const node of op.nodes.filter(
          (candidate) => candidate.tag !== "A",
        )) {
          if (node.tag in SHAPES || node.tag === "T") {
            addShape(node, op.where);
          } else if (node.tag === "F") {
            addFrame(node, op.where);
          } else {
            errors.push(`<Add>: <${node.tag}> isn't supported in a patch yet`);
          }
        }
        op.nodes.filter((candidate) => candidate.tag === "A").forEach(addArrow);
        break;
      case "move":
        move(op);
        break;
      case "dup":
        dup(op);
        break;
      case "do":
        act(op);
        break;
      case "rep":
        replace(op);
        break;
    }
    reportUnread();
    growFrames();
  }
  spliceAll();
  relayoutTrees();
  settleTables();
  // a shape that grew to hold its content pushes, and what is pushed can stick out of the
  // shape it stands in, which then grows
  recentre();
  growHolders();
  settleLines();
  for (let round = 0; round < 3 && growHolders(); round++) {
    settleLines();
  }
  return {
    elements: [
      ...scene.getNonDeletedElements(),
    ] as NonDeletedExcalidrawElement[],
    errors,
    added: [...added],
    removed: [...removed],
    changed: [...changed].filter((id) => !added.has(id)),
  };
};
