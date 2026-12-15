/**
 * PROTOTYPE: what the end of a constant-width freedraw stroke does when it's
 * let go of. The smoothed stroke trails the pointer until then.
 */
import { easeOut } from "@excalidraw/common";
import { settlingFreedraws } from "@excalidraw/element";

import type {
  ElementsMap,
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
} from "@excalidraw/element/types";

import { RemoteTransforms } from "./remoteTransforms";

import type { ShownElements } from "./remoteTransforms";

export const STROKE_END_MODES = ["short", "jump", "animate"] as const;

export const strokeEndConfig: {
  /**
   * - `short`: it stays short of the pointer (as before the prototype)
   * - `jump`: it reaches the release point at once
   * - `animate`: it runs to the release point over `duration`
   */
  mode: typeof STROKE_END_MODES[number];
  /** in ms */
  duration: number;
} = { mode: "jump", duration: 120 };

type StrokeEnd = {
  /** the released points: the animation is over when they change */
  points: ExcalidrawFreeDrawElement["points"];
  /** how many of the points were there before the release */
  drawn: number;
  start: number;
  duration: number;
  /** every canvas that draws a frame gets the same element */
  shown: { now: number; element: ExcalidrawElement } | null;
};

/**
 * Runs the ends of released strokes to where they were let go of, in the same
 * frame loop that glides what collaborators change. As there, only how the
 * stroke is drawn changes: the scene has the finished one from the start.
 */
export class StrokeEndTransforms extends RemoteTransforms {
  private strokes = new Map<ExcalidrawElement["id"], StrokeEnd>();

  animateStrokeEnd(
    { id, points }: ExcalidrawFreeDrawElement,
    drawn: number,
    now: number,
  ) {
    const { duration } = strokeEndConfig;
    this.strokes.set(id, { points, drawn, start: now, duration, shown: null });
    this.notify();
  }

  show(now: number, elements: ElementsMap): ShownElements {
    const shown = super.show(now, elements);
    let replaced: Map<ExcalidrawElement["id"], ExcalidrawElement> | null = null;

    for (const [id, stroke] of this.strokes) {
      const progress = (now - stroke.start) / stroke.duration;
      const element = elements.get(id);
      if (progress >= 1) {
        this.strokes.delete(id);
      } else if (
        element?.type === "freedraw" &&
        element.points === stroke.points
      ) {
        if (stroke.shown?.now !== now) {
          const settling = { ...element };
          settlingFreedraws.set(settling, {
            drawn: stroke.drawn,
            progress: easeOut(Math.max(progress, 0)),
          });
          stroke.shown = { now, element: settling };
        }
        replaced ??= new Map(shown.elements);
        replaced.set(id, stroke.shown.element);
      }
    }
    return replaced ? { ...shown, elements: replaced } : shown;
  }

  isAnimating(now: number) {
    for (const { start, duration } of this.strokes.values()) {
      if (now - start < duration) {
        return true;
      }
    }
    return super.isAnimating(now);
  }

  reset() {
    this.strokes.clear();
    super.reset();
  }
}
