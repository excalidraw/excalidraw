import { clamp } from "@excalidraw/math";

import { COLLAB_UPDATE_INTERVAL } from "./pointerBatcher";
import { REMOTE_ANIMATION_MARGIN } from "./remoteAnimation";
import { Glide } from "./remoteMoves";

import type { CollaboratorPointer, Collaborator, SocketId } from "./types";

/**
 * A recorded pointer position, timestamped with the sender's clock (ms).
 * The sender's clock only has to be monotonic; it is never compared to the
 * local clock directly.
 */
export type CollaboratorPointerSample = {
  t: number;
  x: number;
  y: number;
};

export type CollaboratorPointerUpdate = {
  /** latest pointer position */
  pointer: CollaboratorPointer;
  button: "up" | "down";
  /**
   * The path the pointer took since the previous update, oldest first, in
   * scene coordinates, ending at `pointer`. Every sample in one update shares
   * `button` and `pointer.tool`.
   *
   * When omitted, `pointer` is treated as a single sample taken when the
   * update arrived.
   */
  samples?: readonly CollaboratorPointerSample[];
  /**
   * Sent along with a scene update that the pointer made (`PointerBatcher`
   * marks what the host flushes). While a button is held, the cursor is then
   * shown as soon as it arrives instead of played back smoothly behind, so it
   * stays on what it drags or draws.
   */
  withScene?: boolean;
};

export type RemoteCursorState = {
  x: number;
  y: number;
  button: "up" | "down";
  tool: CollaboratorPointer["tool"];
  renderCursor: boolean;
  laserColor: string | undefined;
  selectionBoxOrigin?: CollaboratorPointer["selectionBoxOrigin"];
};

/** A recorded point that the playhead has just passed. */
export type RemotePointerPlaybackPoint = {
  x: number;
  y: number;
  button: "up" | "down";
  tool: CollaboratorPointer["tool"];
  /** see `CollaboratorPointer["selectionBoxOrigin"]` */
  selectionBoxOrigin?: CollaboratorPointer["selectionBoxOrigin"];
  /** see `CollaboratorPointer["lassoOrigin"]` */
  lassoOrigin?: CollaboratorPointer["lassoOrigin"];
};

/** What a recorded point says besides where the pointer is. */
type PointerState = Omit<RemotePointerPlaybackPoint, "x" | "y">;

type TimelineSample = RemotePointerPlaybackPoint & {
  t: number;
  /**
   * Inserted to hold the pointer at rest until it starts moving again.
   * Not a recorded point.
   */
  synthetic?: true;
};

// All durations below are in ms. What a cursor shares with the elements it
// changes is in `remoteAnimation.ts`.

/** Shortest delay kept behind the newest sample. */
const MIN_PLAYBACK_DELAY = 30;
/** Longest delay kept behind the newest sample. */
const MAX_PLAYBACK_DELAY = 400;
/**
 * How long past the newest sample the cursor may keep moving on its own,
 * when an update is later than playback allowed for. Bridges the gap
 * instead of stalling. Kept short: the further ahead, the more a guess shows.
 */
const PREDICTION_HORIZON = 30;
/** Time constant for predicted motion slowing down. */
const PREDICTION_DAMPING = 40;
/**
 * Furthest the cursor may get ahead of the newest sample, in screen pixels,
 * so fast moves can't fling it past where the pointer stopped.
 */
const MAX_PREDICTION_DISTANCE = 10;
/**
 * Samples further apart than this are too sparse to tell where the pointer
 * is heading.
 */
const MAX_PREDICTION_SAMPLE_GAP = 50;
/**
 * When no update follows (a sender that doesn't mark stops), predicted
 * motion is undone over this long, so the cursor still ends exactly on the
 * newest sample.
 */
const PREDICTION_FADE = 120;
/** Time constant for blending a mispredicted cursor onto the real path. */
const CORRECTION_TIME = 60;
/**
 * A gap between two samples longer than this means the pointer was resting:
 * it stays at the older sample until shortly before the newer one.
 */
const REST_GAP = 64;
/** How long the pointer takes to leave its resting position. */
const REST_DEPARTURE = 16;
/** Jump instead of catching up when the playhead is this far off. */
const SNAP_DISTANCE = 600;
/** Time constant for easing a lagging playhead toward its target. */
const CATCH_UP_TIME = 250;
/** Time constant for easing a leading playhead back to its target. */
const SLOW_DOWN_TIME = 100;
/**
 * An update this far off the sender's clock as known so far comes from a
 * different clock (the sender reloaded, say), not from a slow network.
 */
const CLOCK_RESET_DISTANCE = 2000;
/**
 * How fast the sender's clock and the local one are assumed to drift apart
 * at most, in ms per ms. Well above what real clocks do.
 */
const MAX_CLOCK_DRIFT = 0.0005;
/**
 * The delay playback keeps is the longest one updates needed this recently:
 * one late update slows the cursor down for no longer than this.
 */
const REQUIRED_DELAY_WINDOW = 1500;
/**
 * Frames further apart than this aren't being drawn steadily (the tab is
 * hidden, or the thread is busy): the delay an update needed is then taken
 * as of its arrival, not as of the last frame.
 */
const MAX_FRAME_GAP = 50;
/**
 * Updates without timestamps are stamped on arrival, which tells too little
 * about their jitter to play them back any closer.
 */
const MIN_LEGACY_REQUIRED_DELAY = 50;
/**
 * A held pointer this little ahead is shown at once: an update, or two
 * that arrive together.
 */
const HELD_SNAP_TIME = COLLAB_UPDATE_INTERVAL * 2;
/**
 * Time constant for catching up with a held pointer further ahead (playback
 * was behind it when the button went down).
 */
const HELD_CATCH_UP_TIME = 40;
/** Fastest the playhead runs while catching up with a held pointer. */
const HELD_MAX_RATE = 4;

/**
 * Plays back one collaborator's pointer slightly in the past so every
 * recorded point can be interpolated, however irregularly the updates
 * arrive. The cursor always comes to rest exactly on the newest sample.
 *
 * Except while the collaborator holds a button down, e.g. to drag or draw
 * something: what they move is shown as soon as it arrives, so their cursor
 * is too, or it would trail behind it.
 */
export class RemoteCursorTimeline {
  private samples: TimelineSample[] = [];
  /** sender clock minus local clock, as seen by the fastest update */
  private clockOffset: number | null = null;
  /** local time `clockOffset` was last measured at */
  private measuredAt = 0;
  /** how far behind the newest sample playback has to stay to not stall */
  private requiredDelay: number;
  /** what updates needed lately, local time first, oldest first */
  private recentRequired: { at: number; delay: number }[] = [];
  /** sender-clock time being displayed */
  private playhead: number | null = null;
  private lastFrameTime: number | null = null;
  /** whether the cursor had come to rest on the last frame */
  private wasResting = true;
  /**
   * Added to the playback position so the cursor never jumps when an update
   * shows a prediction was off. Decays to zero.
   */
  private correction = { x: 0, y: 0 };
  /** recorded samples up to this time were handed to the playback listener */
  private playedUntil = -Infinity;
  /**
   * The newest sample is shown as soon as it arrives, instead of after the
   * playback delay. From when a held pointer arrives with a scene update it
   * made, until the cursor comes to rest with the button up: the delay is
   * only built up again where nothing moves.
   */
  private live = false;
  /**
   * How long what the held pointer moves takes to glide to where it is, when
   * it is shown gliding (see `RemoteMoves`). The cursor then glides the same
   * way instead of jumping to the newest sample, and stays on what it moves.
   */
  private glideDuration: number | null = null;
  private glide = new Glide();
  /** local time the newest sample arrived at */
  private arrivedAt = 0;

  /** canvas zoom of the last frame, to measure prediction in screen pixels */
  private zoom = 1;
  private renderCursor = true;
  public laserColor: string | undefined = undefined;

  constructor(
    /**
     * `samples`: updates carry the sender's own timestamps.
     * `legacy`: updates carry a single position, stamped on arrival.
     */
    public readonly source: "samples" | "legacy",
  ) {
    // a typical starting point until the real cadence has been measured
    this.requiredDelay =
      source === "samples"
        ? COLLAB_UPDATE_INTERVAL * 2
        : MIN_LEGACY_REQUIRED_DELAY;
  }

  /**
   * Updates without their own timestamps carry too little timing to predict
   * from reliably, and senders that don't mark stops would overshoot every
   * stop.
   */
  private get predicts() {
    return this.source === "samples";
  }

  get playbackDelay() {
    // Prediction only bridges late updates, playback never relies on it:
    // starting closer to the sender would mean guessing on every update,
    // and fast moves overshoot or lag behind the guess
    return clamp(
      this.requiredDelay + REMOTE_ANIMATION_MARGIN,
      MIN_PLAYBACK_DELAY,
      MAX_PLAYBACK_DELAY,
    );
  }

  push(update: CollaboratorPointerUpdate, now: number) {
    const { pointer, button } = update;
    this.renderCursor = pointer.renderCursor !== false;
    this.laserColor = pointer.laserColor;

    const incoming: CollaboratorPointerSample[] =
      this.source === "samples" && update.samples?.length
        ? [...update.samples]
        : [{ t: now, x: pointer.x, y: pointer.y }];

    const last = incoming[incoming.length - 1];
    if (last.x !== pointer.x || last.y !== pointer.y) {
      incoming.push({ t: last.t, x: pointer.x, y: pointer.y });
    }

    if (
      this.clockOffset !== null &&
      Math.abs(last.t - now - this.clockOffset) > CLOCK_RESET_DISTANCE
    ) {
      // The sender's clock restarted (it reloaded and kept its id, say).
      // What was recorded on the old clock can't be ordered against this,
      // and would otherwise make every new sample look out of date.
      this.reset();
    }

    const shownBefore =
      this.playhead !== null && this.samples.length
        ? this.positionAt(this.playhead)
        : null;

    const prevNewest = this.newest;
    const prevNewestTime = prevNewest?.t ?? -Infinity;
    // what every sample of an update shares
    const state: PointerState = {
      button,
      tool: pointer.tool,
      selectionBoxOrigin: pointer.selectionBoxOrigin,
      lassoOrigin: pointer.lassoOrigin,
    };
    for (const sample of incoming) {
      this.append(sample, state);
    }

    const newest = this.newest;
    if (!newest || newest.t <= prevNewestTime) {
      // stale or duplicate update
      return;
    }

    // Frames prune played samples, but frames stop when nothing renders
    // (e.g. a background tab). Playback snaps past anything this old anyway.
    const horizon = newest.t - (MAX_PLAYBACK_DELAY + SNAP_DISTANCE);
    while (this.samples.length > 3 && this.samples[1].t < horizon) {
      this.samples.shift();
    }

    this.arrivedAt = now;
    if (button === "down" && prevNewest?.button !== "down") {
      // another press: what it moves isn't known to glide
      this.glideDuration = null;
    }
    if (button === "down" && pointer.tool === "laser") {
      // a laser stroke moves nothing on the scene: keep it smooth
      this.live = false;
    } else if (button === "down" && update.withScene) {
      // What the pointer moves is shown as it arrives, at the pace updates
      // come: show the pointer with it. Without scene updates (an older
      // client, a host that sends them apart, a gesture that changes
      // nothing) it would move in steps for nothing.
      this.live = true;
    }

    this.measure(
      prevNewest && { ...prevNewest, t: prevNewestTime },
      incoming.find((sample) => sample.t > prevNewestTime)!.t,
      newest.t,
      now,
    );

    // new data can move the cursor's position (e.g. a prediction turned out
    // wrong): blend toward it instead of jumping
    if (shownBefore && this.playhead !== null) {
      const shownAfter = this.positionAt(this.playhead);
      this.correction.x += shownBefore.x - shownAfter.x;
      this.correction.y += shownBefore.y - shownAfter.y;
    } else {
      this.correction = { x: 0, y: 0 };
    }
  }

  private get newest(): TimelineSample | undefined {
    return this.samples[this.samples.length - 1];
  }

  /** Forgets the path and the sender's clock. The measured cadence stays. */
  private reset() {
    this.samples = [];
    this.clockOffset = null;
    this.playhead = null;
    this.lastFrameTime = null;
    this.wasResting = true;
    this.correction = { x: 0, y: 0 };
    this.playedUntil = -Infinity;
    this.live = false;
    this.glideDuration = null;
    this.glide.stop();
    this.recentRequired = [];
  }

  /**
   * What the held pointer moves is shown gliding to where it is, over
   * `duration`: until the button is let go, the cursor glides along.
   */
  glideHeld(duration: number) {
    if (this.live) {
      this.glideDuration = duration;
    }
  }

  /** Where the pointer is, while it is held and shown as it arrives. */
  get heldAt() {
    const newest = this.newest;
    return this.live && newest ? { x: newest.x, y: newest.y } : null;
  }

  private append({ t, x, y }: CollaboratorPointerSample, state: PointerState) {
    const prev = this.newest;

    if (prev) {
      // out-of-order samples are dropped, the path only moves forward
      if (t <= prev.t) {
        if (
          t === prev.t &&
          (prev.x !== x || prev.y !== y || prev.button !== state.button)
        ) {
          // same instant, newer position: keep the latest
          Object.assign(prev, { x, y, ...state });
          delete prev.synthetic;
        }
        return;
      }

      if (t - prev.t > REST_GAP) {
        // the pointer did not move during the gap, so hold it at rest
        this.samples.push({
          ...prev,
          t: t - REST_DEPARTURE,
          synthetic: true,
        });
      }
    }

    this.samples.push({ t, x, y, ...state });
  }

  private measure(
    prevNewest: TimelineSample | undefined,
    firstNewTime: number,
    newestTime: number,
    now: number,
  ) {
    const offset = newestTime - now;

    if (this.clockOffset === null) {
      this.clockOffset = offset;
      this.playhead = null;
    } else {
      // The fastest update defines the clock offset. Two clocks drift apart
      // over time though, so a past fastest update is let go of slowly:
      // held on to, it would make a sender whose clock runs slower look
      // later and later.
      this.clockOffset = Math.max(
        offset,
        this.clockOffset - (now - this.measuredAt) * MAX_CLOCK_DRIFT,
      );
    }
    this.measuredAt = now;

    // While the pointer keeps moving, the playhead must still be short of
    // the previous newest sample until this update is there. How far the
    // sender's clock had run past that sample is the delay that was needed
    // (update interval + network jitter). The playhead only moves when a
    // frame is drawn, so that's as of the last frame: the next one has this
    // update to go on.
    if (prevNewest && firstNewTime - prevNewest.t <= REST_GAP) {
      const neededAt =
        this.lastFrameTime !== null && now - this.lastFrameTime <= MAX_FRAME_GAP
          ? Math.min(this.lastFrameTime, now)
          : now;
      this.recentRequired.push({
        at: now,
        // more than playback ever waits is no use
        delay: Math.min(
          neededAt + this.clockOffset - prevNewest.t,
          MAX_PLAYBACK_DELAY,
        ),
      });
    }
    while (
      this.recentRequired.length > 1 &&
      now - this.recentRequired[0].at > REQUIRED_DELAY_WINDOW
    ) {
      this.recentRequired.shift();
    }
    // the longest recent need: grows at once so the cursor doesn't stall
    // again, and lets go of a late update once it's out of the window. With
    // nothing measured since (the pointer rested), the last need still holds.
    if (this.recentRequired.length) {
      this.requiredDelay = Math.max(
        this.source === "legacy" ? MIN_LEGACY_REQUIRED_DELAY : 0,
        ...this.recentRequired.map(({ delay }) => delay),
      );
    }
  }

  /**
   * Advances the playhead to `now` (local clock) and returns the cursor to
   * display, plus whether it is still moving. Recorded samples the playhead
   * passes go to `onPlayback`, in order.
   */
  frame(
    now: number,
    onPlayback?: (points: RemotePointerPlaybackPoint[]) => void,
    zoom = 1,
  ): { cursor: RemoteCursorState | null; moving: boolean } {
    this.zoom = zoom;
    const newest = this.newest;
    if (!newest || this.clockOffset === null) {
      return { cursor: null, moving: false };
    }

    const target = now + this.clockOffset - this.playbackDelay;
    const deltaTime =
      this.lastFrameTime === null ? 0 : clamp(now - this.lastFrameTime, 0, 100);

    if (this.playhead === null) {
      this.playhead = this.live ? newest.t : target;
    } else if (this.live) {
      // What a held pointer moves is shown as soon as it arrives: show the
      // pointer as soon as it arrives too. Further behind, run fast to catch
      // up instead of jumping, but not through a pause: there's nothing to
      // play while the pointer stayed put. Never past the newest sample:
      // what it moves doesn't guess ahead either.
      this.playhead = this.skipPauses(this.playhead);
      const distance = newest.t - this.playhead;
      if (this.glideDuration !== null) {
        // What it moves glides to where it is: the cursor glides to the
        // newest sample the same way, from when that arrived, however far.
        if (distance > 0) {
          const from = this.positionAt(this.playhead);
          const to = this.positionAt(newest.t);
          this.glide.follow(
            to.x - from.x,
            to.y - from.y,
            Math.min(this.arrivedAt, now),
            this.glideDuration,
          );
          this.playhead = newest.t;
        }
      } else if (distance <= HELD_SNAP_TIME) {
        this.playhead = Math.max(this.playhead, newest.t);
      } else {
        const rate = clamp(1 + distance / HELD_CATCH_UP_TIME, 1, HELD_MAX_RATE);
        this.playhead = Math.min(newest.t, this.playhead + deltaTime * rate);
      }
    } else if (this.lastFrameTime !== null && !this.wasResting) {
      const distance = target - this.playhead;
      if (Math.abs(distance) > SNAP_DISTANCE) {
        this.playhead = target;
        this.correction = { x: 0, y: 0 };
      } else {
        // run slightly faster or slower until the playhead is on target
        // ahead of target eats into the headroom, so ease back sooner
        const rate = clamp(
          1 + distance / (distance < 0 ? SLOW_DOWN_TIME : CATCH_UP_TIME),
          0.25,
          2,
        );
        this.playhead += deltaTime * rate;
      }
    } else if (target > this.playhead) {
      // the pointer was resting, nothing visible happens while it waits
      this.playhead = target;
    }
    this.lastFrameTime = now;

    const playhead = this.playhead;
    const restsAt =
      newest.t + (this.endMotion() ? PREDICTION_HORIZON + PREDICTION_FADE : 0);
    this.wasResting = playhead >= restsAt;
    if (this.live && this.wasResting && newest.button === "up") {
      // Back to playing behind the sender. The playhead waits for that
      // delay to build up while the cursor rests, where it doesn't show.
      this.live = false;
      this.glideDuration = null;
    }

    const decay = Math.exp(-deltaTime / CORRECTION_TIME);
    this.correction.x *= decay;
    this.correction.y *= decay;
    const correcting =
      Math.abs(this.correction.x) > 0.01 || Math.abs(this.correction.y) > 0.01;
    if (!correcting) {
      this.correction = { x: 0, y: 0 };
    }

    if (onPlayback) {
      const points: RemotePointerPlaybackPoint[] = [];
      for (const sample of this.samples) {
        if (sample.t > playhead) {
          break;
        }
        if (sample.t > this.playedUntil && !sample.synthetic) {
          points.push(pick(sample));
        }
      }
      if (points.length) {
        onPlayback(points);
      }
    }
    this.playedUntil = Math.max(this.playedUntil, Math.min(playhead, newest.t));

    // drop samples the interpolation no longer needs (it reads one before
    // the current segment)
    while (this.samples.length > 3 && this.samples[2].t <= playhead) {
      this.samples.shift();
    }

    const position = this.positionAt(playhead);
    const gliding = this.glide.offsetAt(now);
    return {
      cursor: {
        ...position,
        x: position.x + this.correction.x + gliding.x,
        y: position.y + this.correction.y + gliding.y,
        renderCursor: this.renderCursor,
        laserColor: this.laserColor,
      },
      // A held pointer is never played past the newest sample: it moves
      // again only once an update comes, which asks for a frame itself. A
      // sender that goes silent mid-drag (its connection dropped) would
      // otherwise keep frames coming for a stop that never arrives. A glide
      // to the newest sample ends by itself.
      moving:
        playhead < (this.live ? newest.t : restsAt) ||
        correcting ||
        this.glide.isMoving(now),
    };
  }

  /**
   * How the pointer was moving at the newest sample, or `null` when it came
   * to rest there (or there's too little to go on).
   *
   * - `direction`: unit vector of the latest movement
   * - `speed`: per ms, along `direction`
   * - `deceleration`: per ms², how fast `speed` was dropping (0 when it
   *   wasn't), so a pointer that is braking is predicted to stop
   * - `confidence`: 0..1, lower on sharp turns or with nothing to compare to
   */
  private endMotion(): {
    direction: readonly [number, number];
    speed: number;
    deceleration: number;
    confidence: number;
  } | null {
    if (!this.predicts) {
      return null;
    }
    const n = this.samples.length;
    const last = this.samples[n - 1];
    const prev = this.samples[n - 2];
    if (
      !prev ||
      last.synthetic ||
      prev.synthetic ||
      last.t - prev.t > MAX_PREDICTION_SAMPLE_GAP ||
      // a repeated position is the sender saying the pointer stopped
      (prev.x === last.x && prev.y === last.y)
    ) {
      return null;
    }

    const duration = last.t - prev.t;
    const dx = last.x - prev.x;
    const dy = last.y - prev.y;
    const length = Math.hypot(dx, dy);
    const speed = length / duration;
    const direction = [dx / length, dy / length] as const;

    const before = this.samples[n - 3];
    if (
      !before ||
      before.synthetic ||
      prev.t - before.t > MAX_PREDICTION_SAMPLE_GAP
    ) {
      // just started moving: it may as well stop right away
      return { direction, speed, deceleration: 0, confidence: 0.5 };
    }

    const prevDuration = prev.t - before.t;
    const pdx = prev.x - before.x;
    const pdy = prev.y - before.y;
    const prevLength = Math.hypot(pdx, pdy);
    const prevSpeed = prevLength / prevDuration;
    // how well the latest movement continues the one before
    const cos =
      prevLength > 0 ? (dx * pdx + dy * pdy) / (length * prevLength) : 1;
    const deceleration = Math.max(
      0,
      (prevSpeed - speed) / ((duration + prevDuration) / 2),
    );

    return {
      direction,
      speed,
      deceleration,
      confidence: Math.max(0, cos) ** 2,
    };
  }

  /**
   * Tangent at the end of the newest segment, matching the predicted motion
   * past it so the cursor doesn't slow down and speed up at every sample.
   */
  private endTangent(
    duration: number,
    from: TimelineSample,
    to: TimelineSample,
  ): readonly [number, number] {
    const motion = this.endMotion();
    if (!motion) {
      return [0, 0];
    }
    const length = Math.min(
      motion.speed * motion.confidence * duration,
      1.5 * Math.hypot(to.x - from.x, to.y - from.y),
    );
    return [motion.direction[0] * length, motion.direction[1] * length];
  }

  /** Where the pointer is predicted to be `elapsed` ms after the newest sample. */
  private predictedOffset(elapsed: number): readonly [number, number] {
    const motion = this.endMotion();
    if (!motion || elapsed <= 0) {
      return [0, 0];
    }
    const { speed, deceleration, confidence, direction } = motion;
    const e = Math.min(elapsed, PREDICTION_HORIZON);

    // keeps moving while slowing down...
    let distance =
      speed * PREDICTION_DAMPING * (1 - Math.exp(-e / PREDICTION_DAMPING));
    if (deceleration > 0) {
      // ...and if it was braking, stops where the braking would stop it
      const stopsAfter = speed / deceleration;
      const braking = Math.min(e, stopsAfter);
      distance = Math.min(
        distance,
        speed * braking - (deceleration * braking * braking) / 2,
      );
    }
    distance = Math.min(distance, MAX_PREDICTION_DISTANCE / this.zoom);
    distance *= confidence;

    if (elapsed > PREDICTION_HORIZON) {
      // nothing came: ease back onto the newest sample
      const f = clamp(
        1 - (elapsed - PREDICTION_HORIZON) / PREDICTION_FADE,
        0,
        1,
      );
      distance *= f * f * (3 - 2 * f);
    }
    return [direction[0] * distance, direction[1] * distance];
  }

  /**
   * `time`, or past any stretch from there where the pointer stayed put: a
   * pause in the recorded path (held at rest, or marked as a stop). Told by
   * the samples alone, so also when no frame was drawn while it lasted.
   */
  private skipPauses(time: number) {
    const samples = this.samples;
    if (samples.length && time < samples[0].t) {
      // Older ones were dropped while no frame was drawn: the cursor shows
      // the oldest sample kept already.
      time = samples[0].t;
    }
    for (let i = 0; i < samples.length - 1; i++) {
      const from = samples[i];
      const to = samples[i + 1];
      if (to.t <= time) {
        continue;
      }
      if (from.t > time || from.x !== to.x || from.y !== to.y) {
        break;
      }
      time = to.t;
    }
    return time;
  }

  private positionAt(time: number): RemotePointerPlaybackPoint {
    const samples = this.samples;
    const first = samples[0];
    const last = samples[samples.length - 1];

    if (time <= first.t) {
      return pick(first);
    }
    if (time >= last.t) {
      // past the newest sample: carry on the way the pointer was going,
      // or stay exactly where it stopped
      const [dx, dy] = this.predictedOffset(time - last.t);
      return { ...pick(last), x: last.x + dx, y: last.y + dy };
    }

    let i = samples.length - 2;
    while (i > 0 && samples[i].t > time) {
      i--;
    }

    const p1 = samples[i];
    const p2 = samples[i + 1];
    const p0 = samples[i - 1];
    const p3 = samples[i + 2];

    const duration = p2.t - p1.t;
    const u = (time - p1.t) / duration;

    // velocities at both ends of the segment, from the neighboring samples.
    // A resting pointer (synthetic anchor) or a path that ends here has none.
    const [v1x, v1y] =
      p0 && !p1.synthetic
        ? velocity(p0, p2, duration, p1, p2)
        : ([0, 0] as const);
    const [v2x, v2y] = p3
      ? velocity(p1, p3, duration, p1, p2)
      : this.endTangent(duration, p1, p2);

    // cubic Hermite interpolation
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;

    return {
      ...pick(p1),
      x: h00 * p1.x + h10 * v1x + h01 * p2.x + h11 * v2x,
      y: h00 * p1.y + h10 * v1y + h01 * p2.y + h11 * v2y,
    };
  }
}

const pick = ({
  x,
  y,
  button,
  tool,
  selectionBoxOrigin,
  lassoOrigin,
}: TimelineSample): RemotePointerPlaybackPoint => ({
  x,
  y,
  button,
  tool,
  selectionBoxOrigin,
  lassoOrigin,
});

/**
 * Tangent for a Hermite segment from `from` to `to`, estimated from the
 * samples around it and scaled to the segment's duration. Capped so sharp
 * turns don't overshoot.
 */
const velocity = (
  before: TimelineSample,
  after: TimelineSample,
  segmentDuration: number,
  from: TimelineSample,
  to: TimelineSample,
): readonly [number, number] => {
  const scale = segmentDuration / (after.t - before.t);
  let tx = (after.x - before.x) * scale;
  let ty = (after.y - before.y) * scale;

  const length = Math.hypot(tx, ty);
  const maxLength = 1.5 * Math.hypot(to.x - from.x, to.y - from.y);
  if (length > maxLength) {
    const k = length > 0 ? maxLength / length : 0;
    tx *= k;
    ty *= k;
  }
  return [tx, ty];
};

/**
 * Remote cursors of all collaborators. Rendering pulls positions per frame
 * so pointer updates never re-render React.
 */
export class RemoteCursors {
  private timelines = new Map<SocketId, RemoteCursorTimeline>();
  /**
   * Collaborators whose pointer comes through `update()`. A pointer set on
   * their `Collaborator` is not played back.
   */
  private direct = new Set<SocketId>();
  /** last pointer seen per collaborator on the legacy `collaborators` path */
  private legacyPointers = new Map<
    SocketId,
    { pointer: CollaboratorPointer; button: Collaborator["button"] }
  >();
  private listeners = new Set<() => void>();

  constructor(
    private readonly onPlayback?: (
      socketId: SocketId,
      points: RemotePointerPlaybackPoint[],
    ) => void,
  ) {}

  /** Adds pointer movement received from a collaborator. */
  update = (
    socketId: SocketId,
    update: CollaboratorPointerUpdate,
    now = performance.now(),
  ) => {
    // without the sender's timestamps (an older client, say) there is no
    // telling how the pointer was moving, so nothing to predict from
    const source = update.samples?.length ? "samples" : "legacy";
    let timeline = this.timelines.get(socketId);
    if (!timeline || timeline.source !== source) {
      timeline = new RemoteCursorTimeline(source);
      this.timelines.set(socketId, timeline);
    }
    this.direct.add(socketId);
    this.legacyPointers.delete(socketId);
    timeline.push(update, now);
    this.notify();
  };

  /**
   * Keeps cursors in sync with `appState.collaborators`: drops cursors of
   * collaborators who left, and plays back pointers set directly on a
   * collaborator (`Collaborator.pointer`).
   */
  syncCollaborators(
    collaborators: ReadonlyMap<SocketId, Collaborator>,
    now = performance.now(),
  ) {
    let changed = false;

    for (const socketId of this.timelines.keys()) {
      if (!collaborators.has(socketId)) {
        this.timelines.delete(socketId);
        this.legacyPointers.delete(socketId);
        this.direct.delete(socketId);
        changed = true;
      }
    }

    for (const [socketId, collaborator] of collaborators) {
      if (this.direct.has(socketId)) {
        continue;
      }
      const timeline = this.timelines.get(socketId);

      const { pointer, button } = collaborator;
      if (!pointer) {
        if (timeline) {
          this.timelines.delete(socketId);
          this.legacyPointers.delete(socketId);
          changed = true;
        }
        continue;
      }

      const prev = this.legacyPointers.get(socketId);
      if (
        prev &&
        prev.button === button &&
        prev.pointer.x === pointer.x &&
        prev.pointer.y === pointer.y &&
        prev.pointer.tool === pointer.tool &&
        prev.pointer.renderCursor === pointer.renderCursor &&
        prev.pointer.laserColor === pointer.laserColor &&
        prev.pointer.selectionBoxOrigin?.x === pointer.selectionBoxOrigin?.x &&
        prev.pointer.selectionBoxOrigin?.y === pointer.selectionBoxOrigin?.y &&
        prev.pointer.lassoOrigin?.x === pointer.lassoOrigin?.x &&
        prev.pointer.lassoOrigin?.y === pointer.lassoOrigin?.y
      ) {
        continue;
      }
      // a copy: a host may keep one pointer object per collaborator and
      // change it in place
      this.legacyPointers.set(socketId, { pointer: { ...pointer }, button });

      let legacy = timeline;
      if (!legacy) {
        legacy = new RemoteCursorTimeline("legacy");
        this.timelines.set(socketId, legacy);
      }
      legacy.push({ pointer, button: button ?? "up" }, now);
      changed = true;
    }

    if (changed) {
      this.notify();
    }
  }

  /**
   * Advances every cursor to `now`. `moving` tells the renderer whether to
   * keep requesting frames.
   */
  frame(now = performance.now(), zoom = 1) {
    const cursors = new Map<SocketId, RemoteCursorState>();
    let moving = false;

    for (const [socketId, timeline] of this.timelines) {
      const result = timeline.frame(
        now,
        this.onPlayback && ((points) => this.onPlayback!(socketId, points)),
        zoom,
      );
      if (result.cursor) {
        cursors.set(socketId, result.cursor);
      }
      moving ||= result.moving;
    }

    return { cursors, moving };
  }

  /**
   * Tells a collaborator's cursor that what its held pointer moves is shown
   * gliding to where it is, over `duration` ms.
   */
  glideHeld(socketId: SocketId, duration: number) {
    this.timelines.get(socketId)?.glideHeld(duration);
  }

  /**
   * Where a collaborator's pointer is, in scene coordinates, while it is held
   * down and shown as it arrives. `null` otherwise.
   */
  heldAt(socketId: SocketId) {
    return this.timelines.get(socketId)?.heldAt ?? null;
  }

  getLaserColor(socketId: SocketId) {
    return this.timelines.get(socketId)?.laserColor;
  }

  /** Whether the collaborator has a cursor to play back. */
  has(socketId: SocketId) {
    return this.timelines.has(socketId);
  }

  /** Called whenever new movement arrives that should start rendering. */
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  destroy() {
    this.listeners.clear();
    this.timelines.clear();
    this.legacyPointers.clear();
    this.direct.clear();
  }

  private notify() {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
