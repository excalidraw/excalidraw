import type {
  CollaboratorPointerSample,
  CollaboratorPointerUpdate,
} from "./remoteCursors";
import type { CollaboratorPointer } from "./types";

/** A pointer update that always carries the path it covers. */
export type PointerBatch = Required<CollaboratorPointerUpdate>;

/** How often a moving pointer is broadcast. */
export const POINTER_FLUSH_INTERVAL = 50;
/**
 * How often it is broadcast while a button is held (and until it next comes
 * to rest): about once a frame, as often as the scene changes it makes.
 */
export const HELD_POINTER_FLUSH_INTERVAL = 16;
/**
 * No pointer move for this long means the pointer stopped. Telling
 * receivers right away lets them stop the cursor instead of predicting
 * where it goes next.
 */
export const POINTER_STOP_DELAY = 40;
/**
 * A stop timer running this late means the thread was busy, and a pointer
 * move may be waiting behind it.
 */
const STOP_TIMER_TOLERANCE = 5;
/** How long a late stop timer waits for that pointer move: over a frame. */
const STOP_RECHECK_DELAY = 20;
/**
 * Samples are kept at least this far apart: on high refresh rate screens
 * pointer moves come more often, and a closer one replaces the newest sample
 * instead of adding one.
 */
const MIN_SAMPLE_INTERVAL = 16;

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Records the local pointer at full resolution and hands it over in batches,
 * so a moving pointer costs ~20 messages per second while receivers can still
 * replay its exact path.
 *
 * Feed it from `onPointerUpdate`, send each batch to the collaborators, and
 * pass what they receive to `excalidrawAPI.updateCollaboratorPointer()`:
 *
 * ```ts
 * const batcher = new PointerBatcher((batch) => socket.emit("pointer", batch));
 *
 * <Excalidraw
 *   onPointerUpdate={({ pointer, button }) => batcher.push(pointer, button)}
 * />;
 * ```
 *
 * - the first move after a pause is sent right away, so remote cursors
 *   start moving without waiting for a batch
 * - button and tool changes are sent right away, so remote clicks and laser
 *   strokes start exactly where they happened
 * - so is a change of `renderCursor` or `laserColor`, even when the pointer
 *   hasn't moved
 * - when the pointer stops, its last position is sent again with a fresh
 *   timestamp, so receivers know it's resting there
 * - while a button is held, and until the pointer next comes to rest, it is
 *   sent about once a frame: what it drags or draws changes the scene, and
 *   scene changes are sent right away, so receivers can keep the cursor on
 *   what it moves. Not while drawing with the laser, which changes nothing
 *   on the scene.
 *
 * Call `stop()` when the tab gets hidden and `reset()` when leaving the room.
 */
export class PointerBatcher {
  private samples: CollaboratorPointerSample[] = [];
  private pointer: CollaboratorPointer | null = null;
  private lastPointer: CollaboratorPointer | null = null;
  private button: "up" | "down" = "up";
  private lastSent: {
    sample: CollaboratorPointerSample;
    button: string;
    tool: string;
  } | null = null;
  private lastFlushTime = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  /** when `stopTimer` is meant to run */
  private stopDue = 0;
  private stopped = true;
  /**
   * A button was held since the pointer last came to rest, other than to
   * draw with the laser
   */
  private held = false;

  /**
   * @param send called with each batch to broadcast
   * @param now clock the samples are stamped with, in ms. It only has to be
   * monotonic: receivers never compare it to their own clock directly.
   */
  constructor(
    private readonly send: (batch: PointerBatch) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Records a pointer position, in scene coordinates. */
  push(pointer: CollaboratorPointer, button: "up" | "down") {
    const now = Math.round(this.now());
    const x = round2(pointer.x);
    const y = round2(pointer.y);

    // the pointer pushed before this one, sent or not
    const prev = this.lastPointer;
    const stateChanged =
      button !== (this.pointer ? this.button : this.lastSent?.button) ||
      pointer.tool !== (this.pointer?.tool ?? this.lastSent?.tool) ||
      // hiding the cursor or recoloring the laser changes nothing about
      // where the pointer is, so it has to count on its own
      (pointer.renderCursor !== false) !== (prev?.renderCursor !== false) ||
      pointer.laserColor !== prev?.laserColor;

    if (stateChanged && this.samples.length) {
      // samples in one batch share a button, tool and look
      this.flush();
    }

    const last = this.samples[this.samples.length - 1] ?? this.lastSent?.sample;
    if (!stateChanged && last && last.x === x && last.y === y) {
      return;
    }

    this.pointer = pointer;
    this.lastPointer = pointer;
    this.button = button;
    this.stopped = false;
    if (button === "down") {
      this.held = pointer.tool !== "laser";
    }
    this.armStopTimer(POINTER_STOP_DELAY, true);

    // never reuse a timestamp the receiver has already seen
    const t =
      this.lastSent && now <= this.lastSent.sample.t
        ? this.lastSent.sample.t + 1
        : now;
    const pending = this.samples[this.samples.length - 1];
    const beforePending =
      this.samples[this.samples.length - 2] ?? this.lastSent?.sample;
    if (
      pending &&
      beforePending &&
      pending.t - beforePending.t < MIN_SAMPLE_INTERVAL
    ) {
      // the newest sample is too close to the one before it: move it here.
      // Its timestamp moves too, receivers derive the pointer's speed from it
      this.samples[this.samples.length - 1] = { t, x, y };
    } else {
      this.samples.push({ t, x, y });
    }

    const interval = this.held
      ? HELD_POINTER_FLUSH_INTERVAL
      : POINTER_FLUSH_INTERVAL;
    if (stateChanged || now - this.lastFlushTime >= interval) {
      this.flush();
    } else if (this.timer === null) {
      this.timer = setTimeout(
        this.flush,
        interval - (now - this.lastFlushTime),
      );
    }
  }

  /** Sends what was recorded since the last batch, if anything. */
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
      pointer: { ...pointer, x: last.x, y: last.y },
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
    this.clearStopTimer();
    this.markStopped();
    // nothing to mark (already stopped): still send what's pending
    this.flush();
  }

  private clearStopTimer() {
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
  }

  private armStopTimer(delay: number, mayRecheck: boolean) {
    this.clearStopTimer();
    this.stopDue = this.now() + delay;
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      if (mayRecheck && this.now() - this.stopDue > STOP_TIMER_TOLERANCE) {
        // The thread was too busy to run this on time, so a pointer move
        // may be waiting for its turn too. It goes first: a stop marked
        // between two moves makes remote cursors rest, then jump.
        this.armStopTimer(STOP_RECHECK_DELAY, false);
        return;
      }
      this.markStopped();
    }, delay);
  }

  private markStopped() {
    const last = this.samples[this.samples.length - 1] ?? this.lastSent?.sample;
    if (this.stopped || !this.lastPointer || !last) {
      return;
    }
    this.stopped = true;
    this.held = false;
    // the pointer is still where it was: receivers bring the cursor to rest
    // there instead of carrying it on
    this.pointer = this.pointer ?? this.lastPointer;
    this.samples.push({
      t: Math.max(Math.round(this.now()), last.t + 1),
      x: last.x,
      y: last.y,
    });
    this.flush();
  }

  /** Drops what wasn't sent yet and forgets the pointer, without sending. */
  reset() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.clearStopTimer();
    this.stopped = true;
    this.held = false;
    this.lastPointer = null;
    this.samples = [];
    this.pointer = null;
    this.lastSent = null;
    this.lastFlushTime = -Infinity;
  }
}
