import { isBoundToContainer, isDrawnTheSame } from "@excalidraw/element";
import { clamp } from "@excalidraw/math";

import type {
  ElementRenderOffsets,
  ElementsMap,
  ExcalidrawElement,
} from "@excalidraw/element/types";

import { COLLAB_UPDATE_INTERVAL } from "./pointerBatcher";

// all durations below are in ms

/**
 * A glide lasts this much longer than the updates it follows are apart, so
 * one that arrives late finds the element still moving. An element that came
 * to a stop between two updates shows as a hitch.
 */
const GLIDE_MARGIN = 12;
const MIN_GLIDE_DURATION = 24;
const MAX_GLIDE_DURATION = 150;
/**
 * Updates closer than this arrived together, after a stall on the way: they
 * say nothing about the pace they were sent at.
 */
const MIN_UPDATE_GAP = 8;
/** Updates further apart than this: what's moved paused in between. */
const MAX_UPDATE_GAP = 120;
/** How much each update counts toward the sender's average pace. */
const PACE_SMOOTHING = 0.25;
/**
 * More elements than this moved by one update are shown where they are: a
 * glide draws them on every frame, which costs more the more there are.
 */
export const MAX_GLIDING_ELEMENTS = 128;

/**
 * Shows something that moved in a step as gliding to where it is now: how far
 * from there it is shown, shrinking to nothing over the glide's duration.
 *
 * A step that comes while it still glides adds to what is left, so steps that
 * keep coming at an even pace show as one move at a constant speed.
 */
export class Glide {
  private fromX = 0;
  private fromY = 0;
  private start = 0;
  private duration = 0;

  /** How far from where it is the thing is shown at `now`. */
  offsetAt(now: number) {
    const left =
      this.duration > 0
        ? clamp(1 - (now - this.start) / this.duration, 0, 1)
        : 0;
    return left
      ? { x: this.fromX * left, y: this.fromY * left }
      : { x: 0, y: 0 };
  }

  /**
   * The thing moved by `dx`, `dy` at `now`: it stays shown where it was
   * shown, and takes `duration` to get to where it is.
   */
  follow(dx: number, dy: number, now: number, duration: number) {
    const shown = this.offsetAt(now);
    this.fromX = shown.x - dx;
    this.fromY = shown.y - dy;
    this.start = now;
    this.duration = duration;
  }

  /** Whether the thing is still shown away from where it is. */
  isMoving(now: number) {
    return (
      (this.fromX !== 0 || this.fromY !== 0) && now - this.start < this.duration
    );
  }

  stop() {
    this.fromX = 0;
    this.fromY = 0;
    this.duration = 0;
  }
}

/** How often the steps of one move arrive, and how long to glide for each. */
export class UpdatePace {
  private interval: number | null = null;
  private last = -Infinity;

  /** Notes a step that arrived at `now`, and returns how long to glide. */
  next(now: number) {
    const gap = now - this.last;
    if (gap >= MIN_UPDATE_GAP) {
      this.last = now;
      if (gap <= MAX_UPDATE_GAP) {
        this.interval =
          this.interval === null
            ? gap
            : this.interval + (gap - this.interval) * PACE_SMOOTHING;
      }
    }
    return clamp(
      (this.interval ?? COLLAB_UPDATE_INTERVAL) + GLIDE_MARGIN,
      MIN_GLIDE_DURATION,
      MAX_GLIDE_DURATION,
    );
  }
}

/**
 * The time of the frame being drawn. The same for everything drawn in one
 * frame, so that what glides together is shown together.
 */
export const frameTime = (ownerDocument?: Document | null) => {
  const time = ownerDocument?.timeline?.currentTime;
  return typeof time === "number" ? time : performance.now();
};

const NO_OFFSETS: ElementRenderOffsets = new Map();

/**
 * Elements a collaborator moves arrive in steps, some 20 to 30 a second.
 * This shows them gliding from step to step instead of jumping: each element
 * that only moved is drawn offset from where it is, and the offset shrinks to
 * nothing as the next step is due.
 *
 * Only how elements are drawn changes. The scene has them where they are from
 * the start, so everything that reads it (saving, syncing, hit tests) is
 * unaffected.
 */
export class RemoteMoves {
  private entries = new Map<
    ExcalidrawElement["id"],
    {
      glide: Glide;
      pace: UpdatePace;
      movedAt: number;
      /** where the element is, and its version there */
      x: number;
      y: number;
      version: number;
    }
  >();
  private listeners = new Set<() => void>();

  /**
   * Starts gliding the elements that only moved between what the scene has
   * (`prev`) and what is about to replace it (`next`).
   *
   * @returns how long each of them glides for, by id, or `null` when none
   * does
   */
  update(
    prev: ElementsMap,
    next: readonly ExcalidrawElement[],
    now = performance.now(),
  ): ReadonlyMap<ExcalidrawElement["id"], number> | null {
    const moved: [element: ExcalidrawElement, dx: number, dy: number][] = [];
    for (const element of next) {
      const before = prev.get(element.id);
      if (!before || before === element) {
        continue;
      }
      if (
        !before.isDeleted &&
        !element.isDeleted &&
        (before.x !== element.x || before.y !== element.y) &&
        isDrawnTheSame(before, element)
      ) {
        // a bound label is drawn where its container is
        if (!isBoundToContainer(element)) {
          moved.push([element, element.x - before.x, element.y - before.y]);
        }
      } else {
        // changed in some other way: shown as it is
        this.entries.delete(element.id);
      }
    }

    if (!moved.length) {
      return null;
    }
    if (moved.length > MAX_GLIDING_ELEMENTS) {
      this.entries.clear();
      this.notify();
      return null;
    }

    const durations = new Map<ExcalidrawElement["id"], number>();
    for (const [element, dx, dy] of moved) {
      let entry = this.entries.get(element.id);
      if (!entry) {
        entry = {
          glide: new Glide(),
          pace: new UpdatePace(),
          movedAt: now,
          x: element.x,
          y: element.y,
          version: element.version,
        };
        this.entries.set(element.id, entry);
      }
      const duration = entry.pace.next(now);
      entry.glide.follow(dx, dy, now, duration);
      entry.movedAt = now;
      entry.x = element.x;
      entry.y = element.y;
      entry.version = element.version;
      durations.set(element.id, duration);
    }
    this.notify();
    return durations;
  }

  /**
   * How far from where `elements` has them the gliding elements are shown at
   * `now`.
   *
   * What is drawn can be from before the step an element glides for: the
   * scene has the step at once, what React renders of it a moment later, and a
   * frame can come in between. Either way the element is shown at the same
   * place, on its way to where the step has it.
   */
  offsets(now: number, elements: ElementsMap): ElementRenderOffsets {
    let offsets: Map<ExcalidrawElement["id"], { x: number; y: number }> | null =
      null;
    for (const [id, entry] of this.entries) {
      if (!entry.glide.isMoving(now) && now - entry.movedAt > MAX_UPDATE_GAP) {
        // the move is over, and so is what was known of its pace
        this.entries.delete(id);
        continue;
      }
      const element = elements.get(id);
      // one that changed since the step is shown as it is
      if (!element || element.version > entry.version) {
        continue;
      }
      const left = entry.glide.offsetAt(now);
      const x = entry.x + left.x - element.x;
      const y = entry.y + left.y - element.y;
      if (x !== 0 || y !== 0) {
        offsets ??= new Map();
        offsets.set(id, { x, y });
      }
    }
    return offsets ?? NO_OFFSETS;
  }

  /** Whether anything is still gliding at `now`. */
  isMoving(now: number) {
    for (const entry of this.entries.values()) {
      if (entry.glide.isMoving(now)) {
        return true;
      }
    }
    return false;
  }

  /** Shows everything where it is. */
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

  private notify() {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
