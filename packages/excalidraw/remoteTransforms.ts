import { EPSILON, FRAME_STYLE } from "@excalidraw/common";
import {
  getElementBounds,
  isBoundToContainer,
  isDrawnTheSame,
  isFrameLikeElement,
  isFreeDrawElement,
  isLinearElement,
  isTextElement,
} from "@excalidraw/element";
import { clamp, normalizeRadians, pointFrom } from "@excalidraw/math";

import type { LocalPoint, Radians } from "@excalidraw/math";
import type {
  ElementRenderOffsets,
  ElementsMap,
  ExcalidrawElement,
} from "@excalidraw/element/types";

import { COLLAB_UPDATE_INTERVAL } from "./pointerBatcher";
import {
  MAX_GLIDING_ELEMENTS,
  MAX_PACED_UPDATE_GAP,
  MAX_RESHAPING_ELEMENTS,
  MAX_RESHAPING_POINTS,
  MAX_RESHAPING_VALUES,
  MIN_PACED_UPDATE_GAP,
  REMOTE_PACE_SMOOTHING,
  glideDuration,
} from "./remoteAnimation";

import type { StaticCanvasAppState } from "./types";

/**
 * As `Glide`, for any number of values that change together: how far from
 * where each is it is shown, shrinking to nothing over the glide's duration.
 */
export class ValuesGlide {
  private from: number[] = [];
  private start = 0;
  private duration = 0;

  /**
   * How far from where they are the values are shown at `now`, or `null`
   * when they are shown where they are.
   */
  leftAt(now: number): number[] | null {
    const left =
      this.duration > 0
        ? clamp(1 - (now - this.start) / this.duration, 0, 1)
        : 0;
    if (!left) {
      return null;
    }
    const offsets = new Array<number>(this.from.length);
    for (let i = 0; i < this.from.length; i++) {
      offsets[i] = this.from[i] * left;
    }
    return offsets;
  }

  /**
   * The values changed by `deltas` at `now`: they stay shown as they were
   * shown, and take `duration` to get to where they are.
   */
  follow(deltas: readonly number[], now: number, duration: number) {
    // Unchanged points are omitted from deltas. Keep their remaining
    // offsets if a translation or rotation interrupts a resize.
    this.from = this.leftAt(now) ?? [];
    for (let i = 0; i < deltas.length; i++) {
      this.from[i] = (this.from[i] ?? 0) - deltas[i];
    }
    if (this.from.length > deltas.length && !this.hasLeftFrom(deltas.length)) {
      this.from.length = deltas.length;
    }
    this.start = now;
    this.duration = duration;
  }

  /** Whether any value is still shown away from where it is. */
  isMoving(now: number) {
    return (
      this.duration > 0 &&
      now - this.start < this.duration &&
      this.hasLeftFrom(0)
    );
  }

  /**
   * Whether the glide it is on, or was on last, is one of the values from
   * `index` on.
   */
  hasLeftFrom(index: number) {
    for (let i = index; i < this.from.length; i++) {
      // Repeated moves can keep shrinking an old resize without ever
      // reaching zero. Once negligible, allow cached translation again.
      if (Math.abs(this.from[i]) > EPSILON) {
        return true;
      }
    }
    return false;
  }

  stop() {
    this.from = [];
    this.duration = 0;
  }
}

/**
 * Shows something that moved in a step as gliding to where it is now: how far
 * from there it is shown, shrinking to nothing over the glide's duration.
 *
 * A step that comes while it still glides adds to what is left, so steps that
 * keep coming at an even pace show as one move at a constant speed.
 */
export class Glide {
  private values = new ValuesGlide();

  /** How far from where it is the thing is shown at `now`. */
  offsetAt(now: number) {
    const left = this.values.leftAt(now);
    return left ? { x: left[0], y: left[1] } : { x: 0, y: 0 };
  }

  /**
   * The thing moved by `dx`, `dy` at `now`: it stays shown where it was
   * shown, and takes `duration` to get to where it is.
   */
  follow(dx: number, dy: number, now: number, duration: number) {
    this.values.follow([dx, dy], now, duration);
  }

  /** Whether the thing is still shown away from where it is. */
  isMoving(now: number) {
    return this.values.isMoving(now);
  }

  stop() {
    this.values.stop();
  }
}

/** How often transform updates arrive and how long to animate each one. */
export class UpdatePace {
  private interval: number | null = null;
  private last = -Infinity;

  /** Notes a step that arrived at `now`, and returns how long to glide. */
  next(now: number) {
    const gap = now - this.last;
    if (gap >= MIN_PACED_UPDATE_GAP) {
      this.last = now;
      if (gap <= MAX_PACED_UPDATE_GAP) {
        this.interval =
          this.interval === null
            ? gap
            : this.interval + (gap - this.interval) * REMOTE_PACE_SMOOTHING;
      }
    }
    return glideDuration(this.interval ?? COLLAB_UPDATE_INTERVAL);
  }
}

/**
 * The time of the frame being drawn. The same for everything drawn in one
 * frame, so that what glides together is shown together.
 */
export const frameTime = (ownerDocument: Document) => {
  const time = ownerDocument.timeline?.currentTime;
  return typeof time === "number"
    ? time
    : ownerDocument.defaultView?.performance.now() ?? 0;
};

// What of an element glides, as numbers: where it is, then its size and
// angle, then a text's font size or the points of a line (when those change).
const X = 0;
const Y = 1;
/** the values from here on are of the element's shape, not its place */
const SHAPE = 2;
const ANGLE = 4;
const OWN = 5;

const hasPoints = (
  element: ExcalidrawElement,
): element is Extract<ExcalidrawElement, { points: readonly LocalPoint[] }> =>
  isLinearElement(element) || isFreeDrawElement(element);

/** `element` as it is shown `left` away from its values */
const shownAway = <T extends ExcalidrawElement>(
  element: T,
  left: readonly number[],
): T => {
  const shown: Record<string, unknown> = {
    ...element,
    x: element.x + left[X],
    y: element.y + left[Y],
    width: element.width + left[2],
    height: element.height + left[3],
    angle: normalizeRadians((element.angle + left[ANGLE]) as Radians),
  };
  if (isTextElement(element)) {
    shown.fontSize = element.fontSize + left[OWN];
  } else if (hasPoints(element) && left.length > OWN) {
    const points = new Array<LocalPoint>(element.points.length);
    for (let i = 0; i < points.length; i++) {
      const [x, y] = element.points[i];
      points[i] = pointFrom<LocalPoint>(
        x + left[OWN + 2 * i],
        y + left[OWN + 2 * i + 1],
      );
    }
    shown.points = points;
  }
  return shown as T;
};

/** the shorter way around from one angle to another */
const turn = (angle: number) => {
  const full = 2 * Math.PI;
  return ((((angle + Math.PI) % full) + full) % full) - Math.PI;
};

/**
 * By how much the values of `before` changed for it to become `after`, or
 * `null` when it changed in a way that doesn't glide: anything else about how
 * it is drawn (its colors, its text, how many points it has).
 */
const stepBetween = (before: ExcalidrawElement, after: ExcalidrawElement) => {
  if (before.isDeleted || after.isDeleted || before.type !== after.type) {
    return null;
  }
  const deltas = [
    after.x - before.x,
    after.y - before.y,
    after.width - before.width,
    after.height - before.height,
    turn(after.angle - before.angle),
  ];
  if (isTextElement(after) && isTextElement(before)) {
    deltas.push(after.fontSize - before.fontSize);
  } else if (hasPoints(after) && hasPoints(before)) {
    const from = before.points;
    const to = after.points;
    if (from.length !== to.length) {
      return null;
    }
    // Rotation and resizing also rebuild the stroke on every frame, even
    // when the points themselves didn't change. Translation uses the cache.
    const changed =
      to !== from &&
      to.some(([x, y], i) => x !== from[i][0] || y !== from[i][1]);
    if (
      OWN + to.length * 2 > MAX_RESHAPING_VALUES &&
      (changed || !isMoveOnly(deltas))
    ) {
      return null;
    }
    if (changed) {
      for (let i = 0; i < to.length; i++) {
        deltas.push(to[i][0] - from[i][0], to[i][1] - from[i][1]);
      }
    }
  }
  // `before` with the values of `after`: are they drawn the same then?
  const probe: Record<string, unknown> = {
    ...before,
    width: after.width,
    height: after.height,
    angle: after.angle,
  };
  if (isTextElement(after)) {
    probe.fontSize = after.fontSize;
  } else if (hasPoints(after)) {
    probe.points = after.points;
  }
  return isDrawnTheSame(probe as unknown as ExcalidrawElement, after)
    ? deltas
    : null;
};

const isStill = (deltas: readonly number[]) =>
  deltas.every((delta) => delta === 0);
const isMoveOnly = (deltas: readonly number[]) =>
  deltas.every((delta, i) => i < SHAPE || delta === 0);

type Viewport = Pick<
  StaticCanvasAppState,
  "width" | "height" | "scrollX" | "scrollY" | "zoom"
>;

type Step = {
  element: ExcalidrawElement;
  deltas: number[];
  label?: Step;
};

/** Test the whole path, including any part of the last step still on screen. */
const crossesViewport = (
  { element, deltas }: Step,
  elements: ElementsMap,
  viewport: Viewport,
  offset: { x: number; y: number } | undefined,
  left: readonly number[] | null,
) => {
  const before = elements.get(element.id)!;
  const [x1, y1, x2, y2] = getElementBounds(before, elements);
  const x = viewport.scrollX + (offset?.x ?? 0);
  const y = viewport.scrollY + (offset?.y ?? 0);
  // Frame names sit above the frame and keep their size in CSS pixels.
  const titleHeight = isFrameLikeElement(element)
    ? (FRAME_STYLE.nameOffsetY +
        FRAME_STYLE.nameFontSize * FRAME_STYLE.nameLineHeight) /
      viewport.zoom.value
    : 0;
  // Resizing and turning can sweep outside both endpoint boxes. Give
  // those a conservative margin and leave exact culling to the renderer.
  const margin = isMoveOnly(deltas)
    ? 0
    : Math.hypot(before.width, before.height) +
      Math.hypot(element.width, element.height);
  return (
    x2 + x + Math.max(left?.[X] ?? 0, deltas[X]) + margin >= 0 &&
    y2 + y + Math.max(left?.[Y] ?? 0, deltas[Y]) + margin >= 0 &&
    x1 + x + Math.min(left?.[X] ?? 0, deltas[X]) - margin <=
      viewport.width / viewport.zoom.value &&
    y1 - titleHeight + y + Math.min(left?.[Y] ?? 0, deltas[Y]) - margin <=
      viewport.height / viewport.zoom.value
  );
};

export type ShownElements = {
  /** how far from where they are the elements that only moved are shown */
  offsets: ElementRenderOffsets;
  /**
   * what is drawn in place of the elements that are changing in size, angle
   * or shape
   */
  elements: ReadonlyMap<ExcalidrawElement["id"], ExcalidrawElement>;
};

const NOTHING_SHOWN: ShownElements = {
  offsets: new Map(),
  elements: new Map(),
};

type TransformEntry = {
  glide: ValuesGlide;
  pace: UpdatePace;
  transformedAt: number;
  /** the element as of its newest step: what it glides to */
  target: ExcalidrawElement;
  /** Local edits can change the target itself in place. */
  version: number;
  /**
   * what was drawn in its place for a frame: every canvas that draws
   * the frame gets the same one
   */
  shown: { now: number; element: ExcalidrawElement } | null;
};

/** Share the interpolated geometry across the canvas, selection and DOM. */
const shownAt = (
  entry: TransformEntry,
  now: number,
  left: readonly number[],
) => {
  if (entry.shown?.now !== now) {
    entry.shown = { now, element: shownAway(entry.target, left) };
  }
  return entry.shown.element;
};

/**
 * What a collaborator moves, resizes or rotates arrives in steps, some 20 to
 * 30 a second. This shows the elements gliding from step to step instead of
 * jumping: each is drawn away from where the newest step has it, and as it was
 * shown before the step, and gets there as the next step is due.
 *
 * Only how elements are drawn changes. The scene has them as they are from
 * the start, so everything that reads it (saving, syncing, hit tests) is
 * unaffected.
 */
export class RemoteTransforms {
  private entries = new Map<ExcalidrawElement["id"], TransformEntry>();
  private listeners = new Set<() => void>();
  private overlays = new Map<string, (now: number) => void>();

  /**
   * React can commit a scene on either side of the canvas paint. Sample the
   * same glide on both, using the element captured by the mounted ref as
   * the baseline, even if the scene has already received another update.
   */
  overlayRef(
    element: ExcalidrawElement,
    draw: (node: HTMLDivElement, shown: ExcalidrawElement) => void,
  ) {
    let restore: (() => void) | undefined;
    return (node: HTMLDivElement | null) => {
      if (!node) {
        // React may leave a style untouched when only the animation changed it.
        restore?.();
        this.overlays.delete(element.id);
        return;
      }
      const render = (now: number) => {
        const entry = this.entries.get(element.id);
        if (
          !entry ||
          entry.target.version !== entry.version ||
          element.version > entry.version
        ) {
          restore?.();
          restore = undefined;
          return;
        }
        const left = entry.glide.leftAt(now);
        const shown = left ? shownAt(entry, now, left) : entry.target;
        if (shown !== element) {
          draw(node, shown);
          restore ??= () => draw(node, element);
        } else {
          restore?.();
          restore = undefined;
        }
      };
      this.overlays.set(element.id, render);
      if (this.entries.has(element.id)) {
        render(frameTime(node.ownerDocument));
      }
    };
  }

  isAnimatingElement(id: string, now: number) {
    return !!this.entries.get(id)?.glide.isMoving(now);
  }

  renderOverlays(now: number) {
    // Another canvas may already have retired a finished glide, especially
    // after a background tab resumes. Its overlay still needs the last frame.
    for (const render of this.overlays.values()) {
      render(now);
    }
  }

  /** A replacement or an in-place edit supersedes only that element's glide. */
  retainUnchanged(elements: ElementsMap) {
    for (const [id, { target, version }] of this.entries) {
      if (elements.get(id) !== target || target.version !== version) {
        this.entries.delete(id);
      }
    }
  }

  /**
   * Starts gliding the elements that changed in where they are, their size,
   * angle or points, and nothing else, between what the scene has (`prev`)
   * and what is about to replace it (`next`).
   *
   * @returns the duration for this update, or `null` if nothing glides.
   */
  update(
    prev: ElementsMap,
    next: readonly ExcalidrawElement[],
    now: number,
    viewport?: Viewport,
    offsets?: ElementRenderOffsets,
  ): number | null {
    const changes = new Map<ExcalidrawElement["id"], Step>();
    // A local edit may have happened between updates without a frame.
    this.retainUnchanged(prev);
    for (const element of next) {
      const before = prev.get(element.id);
      if (!before || before === element) {
        continue;
      }
      const deltas = stepBetween(before, element);
      if (!deltas) {
        // changed in some other way: shown as it is
        this.entries.delete(element.id);
      } else if (isStill(deltas)) {
        // another version that is drawn the same: it glides on as it was
        this.retarget(element);
      } else {
        changes.set(element.id, { element, deltas });
      }
    }

    const visible = (step: Step) => {
      if (!viewport || viewport.width <= 0 || viewport.height <= 0) {
        return true;
      }
      // The container draws its label, including when its resize moves the
      // label independently. Use its path, unfinished glide and host offset.
      let path = step;
      if (isBoundToContainer(step.element)) {
        const container = prev.get(step.element.containerId);
        if (!container) {
          return true;
        }
        path = changes.get(container.id) ?? {
          element: container,
          deltas: [0, 0],
        };
      }
      const { id } = path.element;
      const glide = this.entries.get(id)?.glide;
      // An unfinished resize may still extend into view beyond the bounds
      // of the current target. Avoid interpolating all its points here.
      if (glide?.isMoving(now) && glide.hasLeftFrom(SHAPE)) {
        return true;
      }
      if (
        !crossesViewport(
          path,
          prev,
          viewport,
          offsets?.get(id),
          glide?.leftAt(now) ?? null,
        )
      ) {
        this.entries.delete(step.element.id);
        return false;
      }
      return true;
    };
    const steps: Step[] = [];
    const reshaped: Step[] = [];
    for (const step of changes.values()) {
      const { element, deltas } = step;
      const translation = isMoveOnly(deltas);
      const bound = isBoundToContainer(element);
      const container = bound && changes.get(element.containerId);
      if (translation && container && isMoveOnly(container.deltas)) {
        const glide = this.entries.get(container.element.id)?.glide;
        if (glide?.isMoving(now) && glide.hasLeftFrom(SHAPE)) {
          // A move can interrupt a resize. Decide how to draw the label
          // once the container has taken this step, in either scene order.
          container.label = step;
        } else {
          this.entries.delete(element.id);
        }
      } else if (visible(step)) {
        (translation && !bound ? steps : reshaped).push(step);
      }
    }
    if (steps.length > MAX_GLIDING_ELEMENTS) {
      // Skip this entire update, including any resizes in the selection.
      // Other collaborators' unchanged targets keep their current pace.
      for (const id of changes.keys()) {
        this.entries.delete(id);
      }
      return null;
    }
    let points = 0;
    for (const { element } of reshaped) {
      if (hasPoints(element)) {
        points += element.points.length;
      }
    }
    if (
      reshaped.length > MAX_RESHAPING_ELEMENTS ||
      points > MAX_RESHAPING_POINTS
    ) {
      for (const { element } of reshaped) {
        this.entries.delete(element.id);
      }
    } else {
      steps.push(...reshaped);
    }
    if (!steps.length) {
      return null;
    }

    let duration: number | null = null;
    const follow = ({ element, deltas }: Step) => {
      let entry = this.entries.get(element.id);
      if (!entry) {
        entry = {
          glide: new ValuesGlide(),
          pace: new UpdatePace(),
          transformedAt: now,
          target: element,
          version: element.version,
          shown: null,
        };
        this.entries.set(element.id, entry);
      }
      // Keep tracking each element in case it moves on its own next time.
      // Within one update the whole selection and its cursor glide together.
      const elementDuration = entry.pace.next(now);
      duration ??= elementDuration;
      entry.glide.follow(deltas, now, duration);
      entry.transformedAt = now;
      entry.target = element;
      entry.version = element.version;
      entry.shown = null;
      return entry.glide;
    };
    for (const step of steps) {
      const glide = follow(step);
      if (step.label) {
        if (glide.hasLeftFrom(SHAPE)) {
          follow(step.label);
        } else {
          // Cached translation already applies the container's offset to both.
          this.entries.delete(step.label.element.id);
        }
      }
    }
    this.notify();
    return duration;
  }

  private retarget(element: ExcalidrawElement) {
    const entry = this.entries.get(element.id);
    if (entry) {
      entry.target = element;
      entry.version = element.version;
      entry.shown = null;
    }
  }

  /**
   * How the gliding elements are shown at `now`, for a draw of `elements`.
   *
   * What is drawn can be from before the step an element glides for: the
   * scene has the step at once, what React renders of it a moment later, and a
   * frame can come in between. Either way the element is shown the same, on
   * its way to how the step has it.
   */
  show(now: number, elements: ElementsMap): ShownElements {
    let offsets: Map<ExcalidrawElement["id"], { x: number; y: number }> | null =
      null;
    let reshaped: Map<ExcalidrawElement["id"], ExcalidrawElement> | null = null;
    for (const [id, entry] of this.entries) {
      const { glide, target } = entry;
      if (target.version !== entry.version) {
        this.entries.delete(id);
        continue;
      }
      if (
        !glide.isMoving(now) &&
        now - entry.transformedAt > MAX_PACED_UPDATE_GAP
      ) {
        // the transform is over, so forget its pace
        this.entries.delete(id);
        continue;
      }
      const element = elements.get(id);
      // one that changed since the step is shown as it is
      if (!element || element.version > target.version) {
        continue;
      }
      const left = glide.leftAt(now);
      // a label's own offset counts for nothing: it is drawn where its
      // container is
      if (glide.hasLeftFrom(SHAPE) || isBoundToContainer(target)) {
        if (left) {
          reshaped ??= new Map();
          reshaped.set(id, shownAt(entry, now, left));
        } else if (element !== target) {
          reshaped ??= new Map();
          reshaped.set(id, target);
        }
      } else {
        const x = target.x + (left ? left[X] : 0) - element.x;
        const y = target.y + (left ? left[Y] : 0) - element.y;
        if (x !== 0 || y !== 0) {
          offsets ??= new Map();
          offsets.set(id, { x, y });
        }
      }
    }
    return offsets || reshaped
      ? {
          offsets: offsets ?? NOTHING_SHOWN.offsets,
          elements: reshaped ?? NOTHING_SHOWN.elements,
        }
      : NOTHING_SHOWN;
  }

  /** Whether any transform is still animating at `now`. */
  isAnimating(now: number) {
    for (const entry of this.entries.values()) {
      if (entry.glide.isMoving(now)) {
        return true;
      }
    }
    return false;
  }

  /** Shows everything as it is. */
  reset() {
    if (this.entries.size) {
      this.entries.clear();
      this.notify();
    }
  }

  /** Called whenever elements start gliding, to start drawing them. */
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  protected notify() {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

const shownMaps = new WeakMap<
  ElementsMap,
  { copy: ElementsMap; replaced: Set<ExcalidrawElement["id"]> }
>();

/**
 * `elements` with those in `shown` in place of the ones they are drawn for.
 *
 * It is asked for in every frame of a glide: the copy is made once for each
 * `elements` (which is replaced, never changed, when the scene changes) and
 * only what glides is put in and taken out again.
 */
export const withShownElements = <T extends ElementsMap>(
  elements: T,
  shown: ShownElements["elements"],
): T => {
  let cached = shownMaps.get(elements);
  if (!cached) {
    cached = { copy: new Map(elements), replaced: new Set() };
    shownMaps.set(elements, cached);
  }
  const { copy, replaced } = cached;
  for (const id of replaced) {
    if (!shown.has(id)) {
      copy.set(id, elements.get(id)!);
      replaced.delete(id);
    }
  }
  for (const [id, element] of shown) {
    if (elements.has(id)) {
      copy.set(id, element);
      replaced.add(id);
    }
  }
  return copy as T;
};
