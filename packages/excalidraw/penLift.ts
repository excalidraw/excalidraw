/**
 * Pens touch the screen for a moment longer than one means to: when writing
 * fast, the hand is on its way to the next stroke before the pen has left the
 * screen. That leaves a curl at the end of the stroke.
 *
 * What tells it from a part of a letter is that the pen is on its way up all
 * along: it stops and turns back, briefly, while the pressure only falls. The
 * last part of an "e", or the one that closes a "6", can be as short and as
 * light, but the pen keeps moving on its way there.
 */

/** In viewport coordinates, as reported by the browser. */
export type PenSample = {
  /** ms */
  time: number;
  x: number;
  y: number;
  pressure: number;
};

/** Longest curl, in ms. */
const MAX_CURL_DURATION = 32;

/** With fewer samples in a curl, there is no telling how the pressure fell. */
const MIN_CURL_SAMPLES = 3;

/** Shorter ones (px) don't show. */
const MIN_CURL_LENGTH = 1;

/** Angle by which the pen turns back. The arm of an "r" goes sideways. */
const MIN_CURL_TURN = (115 / 180) * Math.PI;

/**
 * How fast the pen may be where it turns, compared to the slower one of the
 * ways there and back.
 */
const MAX_TURN_SPEED = 0.45;

/** How far (ms) around the turn to look for where the pen was slowest. */
const TURN_TIME = 12;

/** Longest curl compared to the rest of the stroke. (A "v" has two legs.) */
const MAX_CURL_RATIO = 0.6;

/** How far to look back (ms) for the direction and the pressure of the pen. */
const LOOKBACK = { direction: 40, pressure: 100 };

/** By how much the pressure has to drop (to this share of what it was)... */
const LIFTING_PRESSURE = 0.5;
/** ...within this time (ms) after the turn. */
const LIFTING_TIME = 16;

const getDistance = (a: PenSample, b: PenSample) =>
  Math.hypot(b.x - a.x, b.y - a.y);

const getLength = (samples: readonly PenSample[]) =>
  samples
    .slice(1)
    .reduce((length, sample, i) => length + getDistance(samples[i], sample), 0);

/** Speeds (px/ms) from each sample to the one after the next. */
const getSpeeds = (samples: readonly PenSample[]) =>
  // (positions are too coarse to tell from one sample to the next)
  samples
    .slice(2)
    .map(
      (sample, i) =>
        getLength(samples.slice(i, i + 3)) / (sample.time - samples[i].time),
    );

/** Whether the pen (almost) stopped at the turn. */
const stopsAt = (turn: PenSample, samples: readonly PenSample[]) => {
  const between = (from: number, to: number) =>
    samples.filter(
      ({ time }) => time >= turn.time + from && time <= turn.time + to,
    );
  const curl = between(0, Infinity);
  const speedBefore = Math.max(...getSpeeds(between(-60, -TURN_TIME)));
  const speedAfter = getLength(curl) / (curl[curl.length - 1].time - turn.time);
  const slowest = Math.min(...getSpeeds(between(-TURN_TIME, TURN_TIME)));

  return slowest <= Math.min(speedBefore, speedAfter) * MAX_TURN_SPEED;
};

/**
 * @param samples of a whole stroke, up to where the pen left the screen
 * @returns the sample where the pen turned to leave, if it did
 */
export const findCurlStart = (
  samples: readonly PenSample[],
): PenSample | null => {
  const end = samples[samples.length - 1];
  const first = samples.findIndex(
    ({ time }) => time >= end?.time - MAX_CURL_DURATION,
  );
  if (first < 1) {
    // the stroke isn't longer than a curl
    return null;
  }

  // where the pen went before, and how far it got that way
  const before =
    samples.find(
      ({ time }) => time >= samples[first].time - LOOKBACK.direction,
    ) ?? samples[0];
  const direction = {
    x: samples[first].x - before.x,
    y: samples[first].y - before.y,
  };
  let turn = first;
  let furthest = -Infinity;
  for (let i = first; i < samples.length; i++) {
    const distance =
      (samples[i].x - before.x) * direction.x +
      (samples[i].y - before.y) * direction.y;
    if (distance >= furthest) {
      furthest = distance;
      turn = i;
    }
  }

  const start = samples[turn];
  const curl = samples.slice(turn);
  const back = { x: end.x - start.x, y: end.y - start.y };
  const angle = Math.abs(
    Math.atan2(
      direction.x * back.y - direction.y * back.x,
      direction.x * back.x + direction.y * back.y,
    ),
  );
  if (
    curl.length <= MIN_CURL_SAMPLES ||
    getDistance(start, end) < MIN_CURL_LENGTH ||
    angle < MIN_CURL_TURN ||
    getLength(curl) > getLength(samples.slice(0, turn + 1)) * MAX_CURL_RATIO
  ) {
    return null;
  }

  const pressure = Math.max(
    ...samples
      .slice(0, turn + 1)
      .filter(({ time }) => time >= start.time - LOOKBACK.pressure)
      .map((sample) => sample.pressure),
  );
  const isLifting =
    curl.every((sample, i) => !i || sample.pressure <= curl[i - 1].pressure) &&
    (curl.find(({ time }) => time >= start.time + LIFTING_TIME) ?? end)
      .pressure <=
      pressure * LIFTING_PRESSURE;

  return isLifting && stopsAt(start, samples) ? start : null;
};

const toSample = (
  event: Pick<PointerEvent, "timeStamp" | "clientX" | "clientY" | "pressure">,
): PenSample => ({
  time: event.timeStamp,
  x: event.clientX,
  y: event.clientY,
  pressure: event.pressure,
});

/** Every sample of the pen during a stroke, whether it became a point or not. */
export class PenStroke {
  private samples: PenSample[] = [];
  /** when the points of the stroke were recorded, in ms */
  private pointTimes: number[] = [];
  private pointerId: number;

  constructor(event: PointerEvent) {
    this.pointerId = event.pointerId;
    this.addSamples(event);
    this.addPoint(event);
  }

  /** To be told every event. Browsers may repeat samples, and events. */
  addSamples(event: PointerEvent) {
    if (event.pointerId !== this.pointerId) {
      return;
    }
    const coalesced = event.getCoalescedEvents?.() ?? [];
    for (const sample of [...coalesced, event].map(toSample)) {
      const last = this.samples[this.samples.length - 1];
      if (!last || sample.time > last.time) {
        this.samples.push(sample);
      }
    }
  }

  /** To be told about each event that adds a point to the stroke. */
  addPoint(event: PointerEvent) {
    this.pointTimes.push(event.timeStamp);
  }

  /** Where the stroke ends without its curl, and the points up to there. */
  findEndBeforeCurl() {
    const end = findCurlStart(this.samples);
    return (
      end && {
        clientX: end.x,
        clientY: end.y,
        pointCount: this.pointTimes.filter((time) => time < end.time).length,
      }
    );
  }
}
