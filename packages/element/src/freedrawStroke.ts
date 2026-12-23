/**
 * Turns the recorded points of a freedraw stroke into ink: a round nib of
 * changing size swept along a smoothed centerline.
 *
 * The ink is described by one or more contours. A contour is glued together
 * from quads, one per step of the centerline, and its winding number is the
 * sum of theirs. As long as every quad is oriented the same way, no area can
 * cancel out to a hole, however often the stroke crosses itself. Where the
 * next quad would fold over (the turn is tighter than the nib), the contour
 * ends in a round cap and another one starts from the same spot.
 */

const { hypot, max, min } = Math;

/** The nib somewhere along the stroke. */
export type StrokeSample = { x: number; y: number; r: number };

type Point = readonly [x: number, y: number];

type Position = { x: number; y: number };

type InputPoint = Position & { pressure: number };

export type StrokeCenterlineOptions = {
  /** strength of the smoothing (0 to 1) */
  streamline: number;
  /** `null` to simulate it from how fast the pointer moved */
  pressures: readonly number[] | null;
} & (
  | { radius: number }
  | {
      /** nib radius the pressure scales down from */
      size: number;
    }
);

/** Points closer than this are the same point. */
const SAME_POINT_DISTANCE = 0.01;

/**
 * How far (px) a point may be off the smoothed path to be taken for jitter, and
 * how far relative to the steps around it: fast strokes are less precise.
 */
const JITTER = { min: 1.5, perStep: 0.1 };

/** A stroke with fewer points can seem to be on a grid by chance. */
const MIN_POINTS_ON_GRID = 10;

/** Screen pixels are at most this many px apart, at the lowest zoom (10%). */
const MAX_POINTER_GRID = 10.1;

/** Turns sharper than this are corners. */
const CORNER_ANGLE = (75 / 180) * Math.PI;

/** How long a step can be compared to those around it if the hand turns. */
const STEADY_RATIO = { min: 0.6, max: 1.7 };

/** Shortest and longest duration of a step, in ticks of the pointer. */
const DURATION = { min: 0.05, max: 4 };

/** Max speed at a point, relative to the slower one of the steps around it. */
const MAX_SPEEDUP = 2;

/** How much of the radius pressure controls. */
const THINNING = 0.6;

/** Max change of the radius per px of the centerline. */
const MAX_RADIUS_SLOPE = 0.4;

/** How far (px) the centerline steps may deviate from the curve. */
const FLATTENING_TOLERANCE = 0.04;

/** Contour points closer than this (px) are skipped. */
const MIN_CONTOUR_STEP = 0.15;

const clamp01 = (value: number) => min(1, max(0, value));

const getRadius = (size: number, pressure: number) =>
  size * Math.sin((0.5 - THINNING * (0.5 - clamp01(pressure))) * (Math.PI / 2));

// -----------------------------------------------------------------------------
// centerline
// -----------------------------------------------------------------------------

const getInputPoints = (
  points: readonly Point[],
  pressures: readonly number[] | null,
): InputPoint[] => {
  const input: InputPoint[] = [];

  points.forEach(([x, y], index) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    const recorded = pressures?.[index];
    const pressure =
      recorded !== undefined && Number.isFinite(recorded)
        ? clamp01(recorded)
        : 0.5;
    const last = input[input.length - 1];

    if (last && hypot(x - last.x, y - last.y) < SAME_POINT_DISTANCE) {
      last.pressure = max(last.pressure, pressure);
    } else {
      input.push({ x, y, pressure });
    }
  });

  return input;
};

/** A tap: the pen stays within `distance` of the middle of the stroke. */
const getDot = (
  points: readonly InputPoint[],
  distance: number,
): InputPoint | null => {
  const dot = { x: 0, y: 0, pressure: 0 };
  for (const { x, y, pressure } of points) {
    dot.x += x / points.length;
    dot.y += y / points.length;
    dot.pressure = max(dot.pressure, pressure);
  }
  return points.every(({ x, y }) => hypot(x - dot.x, y - dot.y) < distance)
    ? dot
    : null;
};

/**
 * A pen wobbles where it lands and where it lifts, which would show as a knob
 * at the end of the stroke. So within `distance` of either end the stroke goes
 * straight to it. The ends themselves stay where they are: what looks like a
 * wobble can also be the top of a small letter.
 */
const straightenEnds = (
  points: readonly InputPoint[],
  distance: number,
): InputPoint[] => {
  const straightenStart = ([start, ...rest]: readonly InputPoint[]) => {
    const next = rest.findIndex(
      ({ x, y }) => hypot(x - start.x, y - start.y) >= distance,
    );
    // (always keeps the other end)
    return [start, ...rest.slice(next === -1 ? -1 : next)];
  };
  return straightenStart(straightenStart(points).reverse()).reverse();
};

/** Averages each value with the ones around it. */
const smoothPressures = (pressures: readonly number[]): number[] =>
  pressures.map((pressure, i) => {
    let sum = pressure;
    let total = 1;
    for (let k = 1; k <= min(3, i, pressures.length - 1 - i); k++) {
      const weight = Math.exp(-(k * k) / 2);
      sum += (pressures[i - k] + pressures[i + k]) * weight;
      total += 2 * weight;
    }
    return sum / total;
  });

/**
 * The faster the pointer moves, the lighter it presses. Starts out light and
 * settles over the first points.
 */
const simulatePressures = (
  points: readonly InputPoint[],
  size: number,
): number[] => {
  const distances = points.map((point, i) =>
    i ? hypot(point.x - points[i - 1].x, point.y - points[i - 1].y) : 0,
  );
  const next = (pressure: number, distance: number) => {
    const speed = min(1, distance / size);
    return pressure + (1 - speed - pressure) * speed * 0.275;
  };

  let pressure = 0.25;
  for (const distance of distances.slice(0, 10)) {
    pressure = (pressure + next(pressure, distance)) / 2;
  }

  return distances.map((distance) => (pressure = next(pressure, distance)));
};

/** By how much the straight line through the points turns at one of them. */
const getTurn = (points: readonly Position[], i: number) => {
  const from = points[i - 1];
  const to = points[i + 1];
  if (!from || !to) {
    return 0;
  }
  const { x, y } = points[i];
  const [ax, ay, bx, by] = [x - from.x, y - from.y, to.x - x, to.y - y];
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
};

/**
 * Whether the stroke has a corner there, as opposed to a tight curve with few
 * points: it goes straight before and after it.
 */
const isSharpCorner = (points: readonly Position[], i: number) => {
  // (it takes two steps to tell that they are straight)
  if (i < 2 || i > points.length - 3) {
    return false;
  }
  const turn = getTurn(points, i);
  return (
    turn > CORNER_ANGLE &&
    getTurn(points, i - 1) < turn / 4 &&
    getTurn(points, i + 1) < turn / 4
  );
};

/**
 * How long each step to the next point took, in ticks of the pointer.
 *
 * Points are recorded at a steady rate, but what they hold isn't: the reports
 * of a mouse don't line up with the frames of the screen, some devices report
 * in pairs, and frames get dropped. Then a step is longer or shorter than those
 * around it although the hand moved on evenly. It can also be shorter because
 * the hand slowed down for a turn, so the truth is taken to be in between,
 * unless the step is far off.
 */
const getDurations = (points: readonly Position[]): number[] => {
  const lengths = points
    .slice(1)
    .map(({ x, y }, i) => hypot(x - points[i].x, y - points[i].y));

  return lengths.map((length, i) => {
    let sum = 0;
    let total = 0;
    for (let k = -2; k <= 2; k++) {
      if (lengths[i + k] !== undefined) {
        sum += lengths[i + k] * (3 - Math.abs(k));
        total += 3 - Math.abs(k);
      }
    }
    /** length of the step, compared to those around it */
    const ratio = (length * total) / (sum || 1);
    const { min: shortest, max: longest } = STEADY_RATIO;
    const steady = min(longest, max(shortest, ratio));
    return min(
      DURATION.max,
      max(DURATION.min, Math.sqrt(steady) * (ratio / steady)),
    );
  });
};

/**
 * Pointers often report whole screen pixels, which are several px apart in a
 * stroke that was drawn zoomed out. Returns that distance, or 0 if the points
 * aren't on such a grid.
 */
const getPointerGrid = (points: readonly Position[]) => {
  if (points.length < MIN_POINTS_ON_GRID) {
    return 0;
  }
  // of both axes together, as pixels are square
  const steps = points
    .slice(1)
    .flatMap(({ x, y }, i) => [
      Math.abs(x - points[i].x),
      Math.abs(y - points[i].y),
    ])
    .filter((step) => step > SAME_POINT_DISTANCE);
  const grid = steps.reduce((a, b) => min(a, b), Infinity);

  return grid <= MAX_POINTER_GRID &&
    steps.every(
      (step) => Math.abs(step / grid - Math.round(step / grid)) < 0.05,
    )
    ? grid
    : 0;
};

/**
 * Moves each point to the parabola that fits the points around it best.
 *
 * Unlike an average, a parabola follows the curve of the stroke. So it takes
 * out jitter without making loops smaller or trailing behind the pointer.
 */
const smoothPath = (
  points: readonly Position[],
  durations: readonly number[],
  streamline: number,
  grid: number,
): Position[] => {
  /** in ticks */
  const spread = Math.sqrt(streamline) * 2.1;
  if (spread < 0.1) {
    return [...points];
  }

  return points.map((point, i) => {
    if (i === 0 || i === points.length - 1) {
      return point;
    }

    // weighted sums of the powers of the time, and of the shift from the point
    // times those
    const times = [0, 0, 0, 0, 0];
    const xs = [0, 0, 0];
    const ys = [0, 0, 0];
    const add = (other: Position, time: number) => {
      let weight = Math.exp(-(time * time) / (2 * spread * spread));
      for (let power = 0; power <= 4; power++) {
        times[power] += weight;
        if (power <= 2) {
          xs[power] += weight * (other.x - point.x);
          ys[power] += weight * (other.y - point.y);
        }
        weight *= time;
      }
    };
    add(point, 0);
    let time = 0;
    for (let k = i; k < durations.length; k++) {
      time += durations[k];
      if (time > spread * 3) {
        break;
      }
      add(points[k + 1], time);
    }
    time = 0;
    for (let k = i - 1; k >= 0; k--) {
      time -= durations[k];
      if (time < -spread * 3) {
        break;
      }
      add(points[k], time);
    }

    // where the parabola is at the time of the point (least squares)
    const [t0, t1, t2, t3, t4] = times;
    const a = t2 * t4 - t3 * t3;
    const b = t2 * t3 - t1 * t4;
    const c = t1 * t3 - t2 * t2;
    const determinant = t0 * a + t1 * b + t2 * c;
    if (determinant < 1e-9) {
      return point;
    }
    const dx = (a * xs[0] + b * xs[1] + c * xs[2]) / determinant;
    const dy = (a * ys[0] + b * ys[1] + c * ys[2]) / determinant;

    // Points that are far off aren't jitter. They are turns that are too tight
    // for a parabola.
    const step =
      (hypot(point.x - points[i - 1].x, point.y - points[i - 1].y) +
        hypot(point.x - points[i + 1].x, point.y - points[i + 1].y)) /
      2;
    const jitter = max(JITTER.min, grid, step * JITTER.perStep);
    const share = 1 / (1 + (dx * dx + dy * dy) / (jitter * jitter));
    return { x: point.x + dx * share, y: point.y + dy * share };
  });
};

/**
 * How fast the pointer moved at each point, in px per tick.
 *
 * A hand moves smoothly, slowing down where it turns. So the path in between
 * the points is best told by a curve that is smooth in time: a cubic spline.
 * (By far better than curves that only go by the shape, when leaving out
 * points and comparing to where they were. With few points, those turn loops
 * into polygons.)
 */
const getVelocities = (
  points: readonly Position[],
  durations: readonly number[],
): Position[] => {
  const last = points.length - 1;

  const solve = (axis: "x" | "y") => {
    const speeds = durations.map(
      (duration, i) => (points[i + 1][axis] - points[i][axis]) / duration,
    );
    // The acceleration doesn't jump at any point, and is 0 at the ends. Each
    // equation has the velocity at a point and at those next to it: eliminate
    // the previous one, then substitute.
    const factors: number[] = [];
    const velocities: number[] = [];
    for (let i = 0; i <= last; i++) {
      // the shorter a step, the more the velocity at its other end counts
      const previous = i === 0 ? 0 : i === last ? 1 : durations[i];
      const next = i === last ? 0 : i === 0 ? 1 : durations[i - 1];
      const divisor = 2 * (previous + next) - previous * (factors[i - 1] ?? 0);
      const value =
        3 * (previous * (speeds[i - 1] ?? 0) + next * (speeds[i] ?? 0));
      factors.push(next / divisor);
      velocities.push((value - previous * (velocities[i - 1] ?? 0)) / divisor);
    }
    for (let i = last - 1; i >= 0; i--) {
      velocities[i] -= factors[i] * velocities[i + 1];
    }
    return velocities;
  };

  const xs = solve("x");
  const ys = solve("y");

  const speeds = durations.map(
    (duration, i) =>
      hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y) /
      duration,
  );
  return points.map((_, i) => {
    // so that the curve can't shoot past a point and loop back
    const limit =
      min(speeds[i - 1] ?? Infinity, speeds[i] ?? Infinity) * MAX_SPEEDUP;
    const share = min(1, limit / (hypot(xs[i], ys[i]) || 1));
    return { x: xs[i] * share, y: ys[i] * share };
  });
};

/** Steps along a smooth curve close to the given points. */
const sampleCurve = (
  points: readonly Position[],
  radii: readonly number[],
  streamline: number,
): StrokeSample[] => {
  const samples: StrokeSample[] = [{ ...points[0], r: radii[0] }];
  const last = points.length - 1;
  const grid = getPointerGrid(points);

  // (from one corner to the next)
  for (let from = 0, to = 1; to <= last; to++) {
    if (to < last && !isSharpCorner(points, to)) {
      continue;
    }

    const recorded = points.slice(from, to + 1);
    const durations = getDurations(recorded);
    const path = smoothPath(recorded, durations, streamline, grid);
    const velocities = getVelocities(path, durations);
    for (let i = 0; i < path.length - 1; i++) {
      const p1 = path[i];
      const p2 = path[i + 1];
      const v1 = velocities[i];
      const v2 = velocities[i + 1];
      const third = durations[i] / 3;
      const c1 = { x: p1.x + v1.x * third, y: p1.y + v1.y * third };
      const c2 = { x: p2.x - v2.x * third, y: p2.y - v2.y * third };
      const bend = max(
        hypot(p1.x - 2 * c1.x + c2.x, p1.y - 2 * c1.y + c2.y),
        hypot(c1.x - 2 * c2.x + p2.x, c1.y - 2 * c2.y + p2.y),
      );
      const steps = min(
        24,
        max(1, Math.ceil(Math.sqrt((bend * 0.75) / FLATTENING_TOLERANCE))),
      );

      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        const u = 1 - t;
        const w1 = u * u * u;
        const w2 = 3 * u * u * t;
        const w3 = 3 * u * t * t;
        const w4 = t * t * t;
        samples.push({
          x: w1 * p1.x + w2 * c1.x + w3 * c2.x + w4 * p2.x,
          y: w1 * p1.y + w2 * c1.y + w3 * c2.y + w4 * p2.y,
          r: radii[from + i] + (radii[from + i + 1] - radii[from + i]) * t,
        });
      }
    }
    from = to;
  }

  return samples;
};

/** Makes the width change gradually where the pressure jumps. */
const limitRadiusSlope = (samples: StrokeSample[]) => {
  const limit = (sample: StrokeSample, neighbor: StrokeSample) => {
    const distance = hypot(sample.x - neighbor.x, sample.y - neighbor.y);
    sample.r = min(sample.r, neighbor.r + distance * MAX_RADIUS_SLOPE);
  };
  for (let i = 1; i < samples.length; i++) {
    limit(samples[i], samples[i - 1]);
  }
  for (let i = samples.length - 2; i >= 0; i--) {
    limit(samples[i], samples[i + 1]);
  }
};

/** The path of the nib. Empty only if there are no valid points. */
export const getStrokeCenterline = (
  points: readonly Point[],
  options: StrokeCenterlineOptions,
): StrokeSample[] => {
  const { streamline, pressures } = options;
  const nib =
    "radius" in options ? options.radius : getRadius(options.size, 0.5);

  const recorded = getInputPoints(points, pressures);
  if (!recorded.length) {
    return [];
  }
  const dot = getDot(recorded, nib);
  const input = dot ? [dot] : straightenEnds(recorded, nib);

  const radii =
    "radius" in options
      ? input.map(() => options.radius)
      : smoothPressures(
          pressures
            ? input.map((point) => point.pressure)
            : simulatePressures(input, options.size),
        ).map((pressure) => getRadius(options.size, pressure));

  const samples = sampleCurve(input, radii, streamline);
  limitRadiusSlope(samples);

  return samples;
};

// -----------------------------------------------------------------------------
// contours
// -----------------------------------------------------------------------------

/**
 * Part of the ink: from the round cap at `start` along `left` to the one at
 * `end`, and back along `right`. A single dot has no sides.
 */
export type StrokeContour = {
  start: StrokeSample;
  end: StrokeSample;
  left: Point[];
  right: Point[];
};

export const getStrokeContours = (
  samples: readonly StrokeSample[],
): StrokeContour[] => {
  if (!samples.length) {
    return [];
  }

  const last = samples.length - 1;
  if (last === 0) {
    return [{ start: samples[0], end: samples[0], left: [], right: [] }];
  }

  /** direction of each step to the next sample */
  const directions = samples.slice(1).map((sample, i): Point => {
    const dx = sample.x - samples[i].x;
    const dy = sample.y - samples[i].y;
    const length = hypot(dx, dy) || 1;
    return [dx / length, dy / length];
  });

  /** the two edges of the nib when it moves in the given direction */
  const getEdges = (
    i: number,
    [dx, dy]: Point,
  ): [left: Point, right: Point] => {
    const { x, y, r } = samples[i];
    return [
      [x + dy * r, y - dx * r],
      [x - dy * r, y + dx * r],
    ];
  };

  const contours: StrokeContour[] = [];
  let contour: StrokeContour;

  const start = (i: number) => {
    const [left, right] = getEdges(i, directions[i]);
    contour = {
      start: samples[i],
      end: samples[i],
      left: [left],
      right: [right],
    };
  };
  const extend = (i: number, [left, right]: [left: Point, right: Point]) => {
    contour.end = samples[i];
    contour.left.push(left);
    contour.right.push(right);
  };

  start(0);

  for (let i = 1; i <= last; i++) {
    const before = directions[i - 1];
    const after = directions[i] ?? before;
    const [dx, dy] = before;

    // split the turn between the steps around it, unless it's a sharp one
    if (dx * after[0] + dy * after[1] >= 0.5) {
      const mx = dx + after[0];
      const my = dy + after[1];
      const length = hypot(mx, my);
      const edges = getEdges(i, [mx / length, my / length]);

      const [left, right] = edges;
      const prevLeft = contour!.left[contour!.left.length - 1];
      const prevRight = contour!.right[contour!.right.length - 1];
      const folds =
        (left[0] - prevLeft[0]) * dx + (left[1] - prevLeft[1]) * dy <= 0 ||
        (right[0] - prevRight[0]) * dx + (right[1] - prevRight[1]) * dy <= 0;

      if (!folds) {
        extend(i, edges);
        if (i === last) {
          contours.push(contour!);
        }
        continue;
      }

      // the previous edges lean into the turn, too: start over from there
      if (contour!.left.length > 1) {
        contours.push(contour!);
        start(i - 1);
      }
    }

    extend(i, getEdges(i, before));
    contours.push(contour!);
    if (i < last) {
      start(i);
    }
  }

  return contours;
};

/** Drops the points of a side that add nothing. */
const thinOut = (points: readonly Point[]): Point[] => {
  const kept: Point[] = [];
  points.forEach((point, i) => {
    const previous = kept[kept.length - 1];
    if (
      !previous ||
      i === points.length - 1 ||
      hypot(point[0] - previous[0], point[1] - previous[1]) >= MIN_CONTOUR_STEP
    ) {
      kept.push(point);
    }
  });
  return kept;
};

const isDot = (contour: StrokeContour) => contour.left.length < 2;

// -----------------------------------------------------------------------------
// SVG path
// -----------------------------------------------------------------------------

// `+ 0` turns -0 into 0
const format = (value: number) => `${Math.round(value * 100) / 100 + 0}`;

const formatPoint = ([x, y]: Point) => `${format(x)} ${format(y)}`;

const formatCap = (radius: number, to: Point) =>
  `A${format(radius)} ${format(radius)} 0 0 1 ${formatPoint(to)}`;

/** Curves along the points of a side, starting from the first one. */
const formatSide = (side: readonly Point[]) => {
  const points = thinOut(side);
  if (points.length < 3) {
    return `L${formatPoint(points[points.length - 1])}`;
  }
  return points
    .slice(1, -1)
    .map((point, i) => {
      const next = points[i + 2];
      const to: Point =
        i === points.length - 3
          ? next
          : [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2];
      return `Q${formatPoint(point)} ${formatPoint(to)}`;
    })
    .join("");
};

/** To be filled with the nonzero rule, the default of both SVG and canvas. */
export const getStrokeSvgPath = (contours: readonly StrokeContour[]) =>
  contours
    .map((contour) => {
      const { start, end, left, right } = contour;
      if (isDot(contour)) {
        const { x, y, r } = start;
        const from: Point = [x - r, y];
        return `M${formatPoint(from)}${formatCap(r, [x + r, y])}${formatCap(
          r,
          from,
        )}Z`;
      }
      return `M${formatPoint(left[0])}${formatSide(left)}${formatCap(
        end.r,
        right[right.length - 1],
      )}${formatSide([...right].reverse())}${formatCap(start.r, left[0])}Z`;
    })
    .join("");

// -----------------------------------------------------------------------------
// hit testing
// -----------------------------------------------------------------------------

const CAP_STEPS = 8;

/** Points strictly between the two ends of the half circle from `from`. */
const getCapPoints = ({ x, y, r }: StrokeSample, from: Point): Point[] => {
  const startAngle = Math.atan2(from[1] - y, from[0] - x);
  return Array.from({ length: CAP_STEPS - 1 }, (_, i): Point => {
    const angle = startAngle + ((i + 1) / CAP_STEPS) * Math.PI;
    return [x + r * Math.cos(angle), y + r * Math.sin(angle)];
  });
};

/** The contours as closed polygons (the first point is repeated). */
export const getStrokePolygons = (
  contours: readonly StrokeContour[],
): Point[][] =>
  contours.map((contour) => {
    const { start, end } = contour;
    const left = isDot(contour)
      ? [[start.x - start.r, start.y] as const]
      : thinOut(contour.left);
    const right = isDot(contour)
      ? [[start.x + start.r, start.y] as const]
      : thinOut(contour.right).reverse();
    return [
      ...left,
      ...getCapPoints(end, left[left.length - 1]),
      ...right,
      ...getCapPoints(start, right[right.length - 1]),
      left[0],
    ];
  });

/** How far a point is from the ink, 0 if it's on it. */
export const getDistanceToStroke = (
  samples: readonly StrokeSample[],
  [x, y]: Point,
) => {
  let distance = Infinity;

  samples.forEach((a, i) => {
    const b = samples[i + 1] ?? a;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared
      ? clamp01(((x - a.x) * dx + (y - a.y) * dy) / lengthSquared)
      : 0;
    distance = min(
      distance,
      hypot(x - a.x - dx * t, y - a.y - dy * t) - (a.r + (b.r - a.r) * t),
    );
  });

  return max(0, distance);
};
