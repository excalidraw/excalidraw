import type { Bounds } from "@excalidraw/common";

import { getCommonBounds, getElementBounds } from "./bounds";

import type { ElementsMap, ExcalidrawElement } from "./types";

/**
 * Elements that have moved together, with nothing else in the scene having
 * changed since they began to. While it stays the same object, what was worked
 * out about the scene still holds, but for these being further on.
 *
 * See `Scene.moveTogether`.
 */
export type GroupMove = {
  /** all that is drawn elsewhere now: also the labels of arrows, which don't
   * have a place of their own */
  readonly ids: ReadonlySet<ExcalidrawElement["id"]>;
  /** the scene's nonce before they began to move */
  readonly startNonce: number | undefined;
  /** how far they have moved by now */
  x: number;
  y: number;
};

const commonBounds = new WeakMap<
  GroupMove,
  Map<unknown, { x: number; y: number; moving: Bounds; still: Bounds }>
>();

const extend = (box: Bounds, [x1, y1, x2, y2]: Bounds): Bounds => [
  Math.min(box[0], x1),
  Math.min(box[1], y1),
  Math.max(box[2], x2),
  Math.max(box[3], y2),
];

const EMPTY: Bounds = [Infinity, Infinity, -Infinity, -Infinity];

/** `getCommonBounds`, worked out only once while the elements move. */
export const getCommonBoundsDuringMove = (
  elements: readonly ExcalidrawElement[] | ElementsMap,
  elementsMap: ElementsMap,
  move: GroupMove | null | undefined,
): Bounds => {
  if (!move) {
    return getCommonBounds(elements, elementsMap);
  }
  let known = commonBounds.get(move);
  if (!known) {
    commonBounds.set(move, (known = new Map()));
  }
  let bounds = known.get(elements);
  if (!bounds) {
    let moving = EMPTY;
    let still = EMPTY;
    elements.forEach((element: ExcalidrawElement) => {
      const box = getElementBounds(element, elementsMap);
      if (move.ids.has(element.id)) {
        moving = extend(moving, box);
      } else {
        still = extend(still, box);
      }
    });
    bounds = { x: move.x, y: move.y, moving, still };
    known.set(elements, bounds);
  }
  const { moving, still } = bounds;
  const dx = move.x - bounds.x;
  const dy = move.y - bounds.y;
  const all = extend(still, [
    moving[0] + dx,
    moving[1] + dy,
    moving[2] + dx,
    moving[3] + dy,
  ]);
  return all[0] === Infinity ? [0, 0, 0, 0] : all;
};
