import { clamp } from "@excalidraw/math";
import { getOverrideRenderPose } from "@excalidraw/element";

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
    const { opacity, offset, angle, scale, drawProgress } = value;
    if (
      (opacity !== undefined && !Number.isFinite(opacity)) ||
      (drawProgress !== undefined && !Number.isFinite(drawProgress)) ||
      (offset !== undefined && !isFinitePair(offset)) ||
      (angle !== undefined && !Number.isFinite(angle)) ||
      (scale !== undefined && !isFinitePair(scale))
    ) {
      throw new TypeError(`Render overrides for ${id} must be finite numbers`);
    }
    const entry: ElementRenderOverride = {
      ...(opacity !== undefined ? { opacity: clamp(opacity, 0, 100) } : {}),
      ...(offset ? { offset: { x: offset.x, y: offset.y } } : {}),
      ...(angle !== undefined ? { angle } : {}),
      ...(scale ? { scale: { x: scale.x, y: scale.y } } : {}),
      ...(drawProgress !== undefined
        ? { drawProgress: clamp(drawProgress, 0, 1) }
        : {}),
    };
    if (Object.keys(entry).length) {
      copy.set(id, entry);
    }
  }
  return copy;
};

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
    const pose = getOverrideRenderPose(override);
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
    const pose = getOverrideRenderPose(override);
    if (pose) {
      next.set(id, pose);
    }
  }
  return next;
};
