import type { CollaboratorPointer } from "@excalidraw/excalidraw/types";

/** [t (ms, sender clock), x, y] in scene coordinates */
export type PointerSample = [t: number, x: number, y: number];

export type PointerBatch = {
  pointer: CollaboratorPointer;
  button: "up" | "down";
  samples: PointerSample[];
};

/** How often a moving pointer is broadcast. */
export const POINTER_FLUSH_INTERVAL = 50;
/**
 * No pointer move for this long means the pointer stopped. Telling
 * receivers right away lets them stop the cursor instead of predicting
 * where it goes next.
 */
export const POINTER_STOP_DELAY = 40;
/**
 * Samples are kept at least this far apart: on high refresh rate screens
 * pointer moves come more often, and a closer one replaces the newest sample
 * instead of adding one.
 */
const MIN_SAMPLE_INTERVAL = 16;

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Records pointer moves at full resolution and sends them in batches, so a
 * moving pointer costs ~20 messages per second while receivers can still
 * replay its exact path.
 *
 * - the first move after a pause is sent right away, so remote cursors
 *   start moving without waiting for a batch
 * - button and tool changes are sent right away, so remote clicks and laser
 *   strokes start exactly where they happened
 * - when the pointer stops, its last position is sent again with a fresh
 *   timestamp, so receivers know it's resting there
 */
export class PointerBatcher {
  private samples: PointerSample[] = [];
  private pointer: CollaboratorPointer | null = null;
  private lastPointer: CollaboratorPointer | null = null;
  private button: "up" | "down" = "up";
  private lastSent: {
    sample: PointerSample;
    button: string;
    tool: string;
  } | null = null;
  private lastFlushTime = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;

  constructor(
    private readonly send: (batch: PointerBatch) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  push(pointer: CollaboratorPointer, button: "up" | "down") {
    const now = Math.round(this.now());
    const x = round2(pointer.x);
    const y = round2(pointer.y);

    const stateChanged =
      button !== (this.pointer ? this.button : this.lastSent?.button) ||
      pointer.tool !== (this.pointer?.tool ?? this.lastSent?.tool);

    if (stateChanged && this.samples.length) {
      // samples in one batch share a button and tool
      this.flush();
    }

    const last = this.samples[this.samples.length - 1] ?? this.lastSent?.sample;
    if (!stateChanged && last && last[1] === x && last[2] === y) {
      return;
    }

    this.pointer = pointer;
    this.lastPointer = pointer;
    this.button = button;
    this.stopped = false;
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
    }
    this.stopTimer = setTimeout(this.markStopped, POINTER_STOP_DELAY);

    // never reuse a timestamp the receiver has already seen
    const t =
      this.lastSent && now <= this.lastSent.sample[0]
        ? this.lastSent.sample[0] + 1
        : now;
    const pending = this.samples[this.samples.length - 1];
    const beforePending =
      this.samples[this.samples.length - 2] ?? this.lastSent?.sample;
    if (
      pending &&
      beforePending &&
      pending[0] - beforePending[0] < MIN_SAMPLE_INTERVAL
    ) {
      // the newest sample is too close to the one before it: move it here.
      // Its timestamp moves too, receivers derive the pointer's speed from it
      this.samples[this.samples.length - 1] = [t, x, y];
    } else {
      this.samples.push([t, x, y]);
    }

    if (stateChanged || now - this.lastFlushTime >= POINTER_FLUSH_INTERVAL) {
      this.flush();
    } else if (this.timer === null) {
      this.timer = setTimeout(
        this.flush,
        POINTER_FLUSH_INTERVAL - (now - this.lastFlushTime),
      );
    }
  }

  flush = () => {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const { pointer, samples } = this;
    if (!pointer || !samples.length) {
      return;
    }

    const last = samples[samples.length - 1];
    this.send({
      pointer: { ...pointer, x: last[1], y: last[2] },
      button: this.button,
      samples,
    });

    this.lastSent = { sample: last, button: this.button, tool: pointer.tool };
    this.samples = [];
    this.pointer = null;
    this.lastFlushTime = Math.round(this.now());
  };

  /**
   * Sends everything now and marks the pointer as stopped, for when timers
   * can't be relied on, e.g. the tab is about to be hidden and the browser
   * will throttle them.
   */
  stop() {
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
    }
    this.markStopped();
    // nothing to mark (already stopped): still send what's pending
    this.flush();
  }

  private markStopped = () => {
    this.stopTimer = null;
    const last = this.samples[this.samples.length - 1] ?? this.lastSent?.sample;
    if (this.stopped || !this.lastPointer || !last) {
      return;
    }
    this.stopped = true;
    // the pointer is still where it was: receivers bring the cursor to rest
    // there instead of carrying it on
    this.pointer = this.pointer ?? this.lastPointer;
    this.samples.push([
      Math.max(Math.round(this.now()), last[0] + 1),
      last[1],
      last[2],
    ]);
    this.flush();
  };

  reset() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    this.stopped = true;
    this.lastPointer = null;
    this.samples = [];
    this.pointer = null;
    this.lastSent = null;
    this.lastFlushTime = -Infinity;
  }
}
