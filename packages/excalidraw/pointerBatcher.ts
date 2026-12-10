import type {
  CollaboratorPointerSample,
  CollaboratorPointerUpdate,
} from "./remoteCursors";
import type { CollaboratorPointer } from "./types";

/** A pointer update that always carries the path it covers. */
export type PointerBatch = Required<CollaboratorPointerUpdate>;

/** How a batch may travel. */
export type PointerBatchDelivery = {
  /**
   * Whether the batch may be dropped on the way when the connection is busy
   * (socket.io's volatile messages, say), as a moving pointer's can be: the
   * next batch makes up for it.
   *
   * False for a batch that has to arrive:
   * - a button or tool change, and the pointer coming to rest: no batch
   *   follows to make up for them
   * - one the host flushed to go with a scene update. A server that drops
   *   what it can't send at once drops what comes right behind another
   *   message, which is nearly every pointer sent with a scene update.
   */
  volatile: boolean;
};

/**
 * How often a collaborator's changes are sent, in ms: their moving pointer,
 * and the scene changes they make while dragging or drawing. Both go at the
 * same pace, so a cursor and what it moves arrive together. Hosts send their
 * scene updates through `throttleCollabUpdate()`, and flush the
 * `PointerBatcher` when they send one.
 */
// TEST ONLY, not for merging: 24 updates a second instead of 30
export const COLLAB_UPDATE_INTERVAL = 1000 / 24;
/**
 * TEST ONLY: the longest two updates are apart on a 60 Hz screen. What an
 * update carries changes once a frame, so 24 a second means two and three
 * frames apart in turn.
 */
export const MAX_UPDATE_GAP =
  Math.ceil((COLLAB_UPDATE_INTERVAL * 60) / 1000) * (1000 / 60);
/**
 * An update is due this much short of the interval. What it carries changes
 * once a frame, give or take (the pointer moves, a dragged shape follows),
 * and two frames at 60 Hz are 33.3 ms: the change made then is sent at once.
 * A timer set right on the interval would run just before that change, and
 * send the update without it.
 */
const UPDATE_EARLY = 4;
/**
 * How long past the interval an update waits for a change to leave with,
 * before it's sent as it is: half a frame.
 */
const UPDATE_LATE = 8;
/**
 * TEST ONLY: when the update after the one sent at `time` is due. Updates
 * keep to a schedule instead of counting from the last one sent, so the pace
 * holds on average where they can only leave on a frame. A new schedule
 * starts when this one wasn't kept: after a pause, or an update sent early.
 */
const nextDue = (due: number, time: number) =>
  time < due - UPDATE_EARLY - 1 || time > due + COLLAB_UPDATE_INTERVAL
    ? time + COLLAB_UPDATE_INTERVAL
    : due + COLLAB_UPDATE_INTERVAL;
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
 * so a moving pointer costs ~30 messages per second while receivers can still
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
 * - `flush()` sends what's pending at once: call it when sending a scene
 *   update, so the pointer that made the change arrives with it. While scene
 *   updates keep coming, batches wait for them instead of leaving on their
 *   own
 * - `send` is also told whether a batch may be dropped on the way
 *   (`volatile`): plain movement may, the batches above that carry more than
 *   that have to arrive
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
  /** when the next batch is due */
  private due = -Infinity;
  /** when the host last called `flush()` */
  private lastHostFlushTime = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  /** when `stopTimer` is meant to run */
  private stopDue = 0;
  private stopped = true;

  /**
   * @param send called with each batch to broadcast, and how it may travel
   * @param now clock the samples are stamped with, in ms. It only has to be
   * monotonic: receivers never compare it to their own clock directly.
   */
  constructor(
    private readonly send: (
      batch: PointerBatch,
      delivery: PointerBatchDelivery,
    ) => void,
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
      this.sendMovement();
    }

    const last = this.samples[this.samples.length - 1] ?? this.lastSent?.sample;
    if (!stateChanged && last && last.x === x && last.y === y) {
      return;
    }

    this.pointer = pointer;
    this.lastPointer = pointer;
    this.button = button;
    this.stopped = false;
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

    // A batch ends on the sample closest to the interval, and leaves with it.
    // Not while the host keeps flushing though: the scene change this sample
    // makes isn't ready yet, and the batch waits to leave with it.
    const hostPaced =
      now - this.lastHostFlushTime < MAX_UPDATE_GAP + UPDATE_LATE;
    if (stateChanged) {
      // nothing follows to say the button or tool changed, if this is lost
      this.sendBatch({ volatile: false });
    } else if (!hostPaced && now >= this.due - UPDATE_EARLY) {
      this.sendMovement();
    } else if (this.timer === null) {
      // in case nothing ends it: the host sent its last update, or the
      // pointer slowed down or stopped
      const latest = hostPaced
        ? this.lastHostFlushTime + MAX_UPDATE_GAP
        : this.due + MAX_UPDATE_GAP - COLLAB_UPDATE_INTERVAL;
      this.timer = setTimeout(
        this.sendMovement,
        Math.max(0, latest + UPDATE_LATE - now),
      );
    }
  }

  /**
   * Sends what was recorded since the last batch, if anything. For the host
   * to call when it sends a scene update: the pointer that made the change
   * then arrives with it.
   */
  flush = () => {
    this.lastHostFlushTime = Math.round(this.now());
    // has to arrive like the scene update does, or the cursor isn't on what
    // it moves
    this.sendBatch({ volatile: false });
  };

  /** Sends a batch of plain movement: the next one makes up for it if lost. */
  private sendMovement = () => {
    this.sendBatch({ volatile: true });
  };

  private sendBatch(delivery: PointerBatchDelivery) {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const { pointer, samples } = this;
    if (!pointer || !samples.length) {
      return;
    }

    const last = samples[samples.length - 1];
    this.send(
      {
        pointer: { ...pointer, x: last.x, y: last.y },
        button: this.button,
        samples,
      },
      delivery,
    );

    this.lastSent = { sample: last, button: this.button, tool: pointer.tool };
    this.samples = [];
    this.pointer = null;
    this.due = nextDue(this.due, Math.round(this.now()));
  }

  /**
   * Sends everything now and marks the pointer as stopped, for when timers
   * can't be relied on, e.g. the tab is about to be hidden and the browser
   * will throttle them.
   */
  stop() {
    this.clearStopTimer();
    this.markStopped();
    // nothing to mark (already stopped): still send what's pending. Nothing
    // may follow for a while.
    this.sendBatch({ volatile: false });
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
    // the pointer is still where it was: receivers bring the cursor to rest
    // there instead of carrying it on
    this.pointer = this.pointer ?? this.lastPointer;
    this.samples.push({
      t: Math.max(Math.round(this.now()), last.t + 1),
      x: last.x,
      y: last.y,
    });
    // where the cursor rests: nothing follows to put it there
    this.sendBatch({ volatile: false });
  }

  /** Drops what wasn't sent yet and forgets the pointer, without sending. */
  reset() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.clearStopTimer();
    this.stopped = true;
    this.lastPointer = null;
    this.samples = [];
    this.pointer = null;
    this.lastSent = null;
    this.due = -Infinity;
    this.lastHostFlushTime = -Infinity;
  }
}

/**
 * Throttles `send` to the pace collab updates go at: it runs with the newest
 * arguments, once per `COLLAB_UPDATE_INTERVAL`. For what a host sends itself,
 * scene updates above all.
 *
 * Unlike a plain throttle, a call coming around the interval sends at once.
 * While dragging or drawing the scene changes once a frame, and the change
 * made as the interval ends leaves with the update, not with the next one.
 *
 * `flush()` sends what's waiting right away, `cancel()` drops it.
 */
export const throttleCollabUpdate = <Args extends unknown[]>(
  send: (...args: Args) => void,
  now: () => number = () => performance.now(),
) => {
  let due = -Infinity;
  let pending: Args | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const flush = () => {
    clearTimer();
    if (pending) {
      const args = pending;
      pending = null;
      due = nextDue(due, now());
      send(...args);
    }
  };
  const throttled = (...args: Args) => {
    pending = args;
    const untilDue = due - now();
    if (untilDue <= UPDATE_EARLY) {
      flush();
    } else if (timer === null) {
      // in case no call comes to send it
      timer = setTimeout(
        flush,
        untilDue + MAX_UPDATE_GAP - COLLAB_UPDATE_INTERVAL + UPDATE_LATE,
      );
    }
  };
  throttled.flush = flush;
  throttled.cancel = () => {
    clearTimer();
    pending = null;
  };
  return throttled;
};
