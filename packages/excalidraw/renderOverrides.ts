import { clamp } from "@excalidraw/math";

import type { RenderPose } from "@excalidraw/element";

import type {
  ElementRenderOverride,
  ElementRenderOverrides,
  ElementRenderPoses,
} from "./types";

const isFinitePair = (pair: { x: number; y: number } | null | undefined) =>
  !!pair && Number.isFinite(pair.x) && Number.isFinite(pair.y);

/** Validate and copy before publishing, so a rejected snapshot changes nothing. */
export const copyElementRenderOverrides = (
  overrides: ElementRenderOverrides | null,
): ElementRenderOverrides => {
  const copy = new Map<string, ElementRenderOverride>();
  for (const [id, value] of overrides ?? []) {
    const { opacity, offset, angle, scale } = value;
    if (
      (opacity !== undefined && !Number.isFinite(opacity)) ||
      (offset !== undefined && !isFinitePair(offset)) ||
      (angle !== undefined && !Number.isFinite(angle)) ||
      (scale !== undefined && !isFinitePair(scale))
    ) {
      throw new TypeError(`Render overrides for ${id} must be finite numbers`);
    }
    if (
      opacity === undefined &&
      offset === undefined &&
      angle === undefined &&
      scale === undefined
    ) {
      continue;
    }
    copy.set(id, {
      ...(opacity !== undefined ? { opacity: clamp(opacity, 0, 100) } : {}),
      ...(offset ? { offset: { x: offset.x, y: offset.y } } : {}),
      ...(angle !== undefined ? { angle } : {}),
      ...(scale ? { scale: { x: scale.x, y: scale.y } } : {}),
    });
  }
  return copy;
};

const NO_OFFSET = { x: 0, y: 0 };
const NO_SCALE = { x: 1, y: 1 };

const toPose = ({
  offset,
  angle,
  scale,
}: ElementRenderOverride): RenderPose | null =>
  offset || angle !== undefined || scale
    ? {
        offset: offset ?? NO_OFFSET,
        angle: angle ?? 0,
        scale: scale ?? NO_SCALE,
      }
    : null;

const isSamePose = (a: RenderPose, b: RenderPose) =>
  a.offset.x === b.offset.x &&
  a.offset.y === b.offset.y &&
  a.angle === b.angle &&
  a.scale.x === b.scale.x &&
  a.scale.y === b.scale.y;

/**
 * Extracts the poses (offset, angle, scale) of a snapshot, returning
 * `previous` when they are the same. Visibility is memoized on this map's
 * identity, so a snapshot that only changes opacities (a fade) never re-runs
 * viewport geometry.
 */
export const getElementRenderPoses = (
  overrides: ElementRenderOverrides,
  previous: ElementRenderPoses,
): ElementRenderPoses => {
  // Compare before allocating: fades can carry many unchanged poses.
  let poseCount = 0;
  let changed = false;
  for (const [id, override] of overrides) {
    const pose = toPose(override);
    if (!pose) {
      continue;
    }
    poseCount++;
    const before = previous.get(id);
    if (!before || !isSamePose(before, pose)) {
      changed = true;
      break;
    }
  }
  if (!changed && poseCount === previous.size) {
    return previous;
  }

  const next = new Map<string, RenderPose>();
  for (const [id, override] of overrides) {
    const pose = toPose(override);
    if (pose) {
      next.set(id, pose);
    }
  }
  return next;
};
