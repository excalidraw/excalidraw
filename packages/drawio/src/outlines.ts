import { styleNumber, type DrawioStyle } from "./style";

import type { Outline } from "./shapes";

/**
 * Outlines for draw.io's geometric shapes (General, Advanced, Basic, Arrows,
 * Flowchart palettes), drawn from scratch as polygons and lines: the first
 * point list is the filled shape, `lines` are drawn over it. Pixel parameters
 * (`dx`, `size`, …) are read from the style with draw.io's defaults.
 */

type Point = [number, number];
type Draw = (w: number, h: number, s: DrawioStyle) => Outline;

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const num = styleNumber;

const ellipse = (
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  from = 0,
  to = TAU,
  steps = 32,
): Point[] =>
  Array.from({ length: steps + 1 }, (_, i): Point => {
    const a = from + ((to - from) * i) / steps;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });

/** A quadratic curve's points after `p0`. */
const quad = (p0: Point, c: Point, p1: Point, steps = 10): Point[] =>
  Array.from({ length: steps }, (_, i): Point => {
    const t = (i + 1) / steps;
    const u = 1 - t;
    return [
      u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0],
      u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1],
    ];
  });

/** A cubic curve's points after `p0`. */
const cubic = (
  p0: Point,
  c1: Point,
  c2: Point,
  p1: Point,
  steps = 14,
): Point[] =>
  Array.from({ length: steps }, (_, i): Point => {
    const t = (i + 1) / steps;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    return [
      a * p0[0] + b * c1[0] + c * c2[0] + d * p1[0],
      a * p0[1] + b * c1[1] + c * c2[1] + d * p1[1],
    ];
  });

const closed = (points: Point[]): Point[] => [...points, points[0]!];
const shape = (points: Point[], ...lines: Point[][]): Outline => ({
  points,
  lines,
});
/** Strokes only, nothing filled (brackets, arcs, zigzags). */
const strokes = (...lines: Point[][]): Outline => ({ points: [], lines });
const unit =
  (points: Point[]): Draw =>
  (w, h) =>
    shape(points.map(([x, y]): Point => [x * w, y * h]));

const rect = (w: number, h: number, inset = 0): Point[] => [
  [inset, inset],
  [w - inset, inset],
  [w - inset, h - inset],
  [inset, h - inset],
];
const oval = (w: number, h: number, inset = 0): Point[] =>
  ellipse(w / 2, h / 2, w / 2 - inset, h / 2 - inset).slice(0, -1);

/** A rectangle whose corners are rounded (r > 0) or cut inwards in a quarter
 * circle (r < 0), corner by corner from the top left, clockwise. */
const corners = (
  w: number,
  h: number,
  radii: [number, number, number, number],
  inset = 0,
): Point[] => {
  const [x0, y0, x1, y1] = [inset, inset, w - inset, h - inset];
  const max = Math.min(x1 - x0, y1 - y0) / 2;
  const spots: [number, number, number, number, number][] = [
    [x0, y0, 1, 1, Math.PI],
    [x1, y0, -1, 1, 1.5 * Math.PI],
    [x1, y1, -1, -1, 0],
    [x0, y1, 1, -1, 0.5 * Math.PI],
  ];
  return spots.flatMap(([cx, cy, sx, sy, start], i): Point[] => {
    const r = Math.max(-max, Math.min(max, radii[i]!));
    if (r > 0) {
      return ellipse(
        cx + sx * r,
        cy + sy * r,
        r,
        r,
        start,
        start + Math.PI / 2,
        8,
      );
    }
    if (r < 0) {
      return ellipse(cx, cy, -r, -r, start - Math.PI / 2, start - Math.PI, 8);
    }
    return [[cx, cy]];
  });
};

const octagon = (w: number, h: number, c: number, inset = 0): Point[] => {
  const d = Math.min(c, (w - 2 * inset) / 2, (h - 2 * inset) / 2);
  const [x0, y0, x1, y1] = [inset, inset, w - inset, h - inset];
  return [
    [x0 + d, y0],
    [x1 - d, y0],
    [x1, y0 + d],
    [x1, y1 - d],
    [x1 - d, y1],
    [x0 + d, y1],
    [x0, y1 - d],
    [x0, y0 + d],
  ];
};

const star = (
  w: number,
  h: number,
  points: number,
  inner: number,
  start: number,
): Point[] =>
  Array.from({ length: points * 2 }, (_, i): Point => {
    const a = start + (i * Math.PI) / points;
    const r = i % 2 ? inner : 1;
    return [
      w / 2 + (w / 2) * r * Math.cos(a),
      h / 2 + (h / 2) * r * Math.sin(a),
    ];
  });

/** A band along a wave (tape, wavy flag): top and bottom edges shifted copies. */
const waveBand = (w: number, h: number, amplitude: number): Point[] => {
  const top = Array.from(
    { length: 25 },
    (_, i): Point => [
      (w * i) / 24,
      amplitude - amplitude * Math.sin((TAU * i) / 24),
    ],
  );
  const bottom = top
    .map(([x, y]): Point => [x, y + h - 2 * amplitude])
    .reverse();
  return [...top, ...bottom];
};

const circleWith =
  (lines: (w: number, h: number) => Point[][]): Draw =>
  (w, h) =>
    shape(oval(w, h), ...lines(w, h));
const onCircle = (w: number, h: number, degrees: number): Point => [
  w / 2 + (w / 2) * Math.cos(degrees * DEG),
  h / 2 + (h / 2) * Math.sin(degrees * DEG),
];

// ---- block arrows ------------------------------------------------------

/** A right-pointing arrow: shaft `dy` of the height thinner, head `dx` px long, tail notch `notch` px deep. */
const arrow: Draw = (w, h, s) => {
  const dx = Math.min(num(s, "dx", 40), w);
  const y1 = (num(s, "dy", 0.6) * h) / 2;
  const notch = Math.min(num(s, "notch", 0), w - dx);
  return shape([
    [0, y1],
    [w - dx, y1],
    [w - dx, 0],
    [w, h / 2],
    [w - dx, h],
    [w - dx, h - y1],
    [0, h - y1],
    [notch, h / 2],
  ]);
};

const twoWayArrow: Draw = (w, h, s) => {
  const dx = Math.min(num(s, "dx", 35), w / 2);
  const y1 = (num(s, "dy", 0.6) * h) / 2;
  return shape([
    [0, h / 2],
    [dx, 0],
    [dx, y1],
    [w - dx, y1],
    [w - dx, 0],
    [w, h / 2],
    [w - dx, h],
    [w - dx, h - y1],
    [dx, h - y1],
    [dx, h],
  ]);
};

/** draw.io's singleArrow: `arrowWidth` of the height thick, head `arrowSize` of the width long. */
const singleArrow: Draw = (w, h, s) => {
  const head = w * (1 - num(s, "arrowSize", 0.2));
  const y1 = (h * (1 - num(s, "arrowWidth", 0.3))) / 2;
  return shape([
    [0, y1],
    [head, y1],
    [head, 0],
    [w, h / 2],
    [head, h],
    [head, h - y1],
    [0, h - y1],
  ]);
};

const doubleArrow: Draw = (w, h, s) => {
  const size = w * num(s, "arrowSize", 0.2);
  const y1 = (h * (1 - num(s, "arrowWidth", 0.3))) / 2;
  return shape([
    [0, h / 2],
    [size, 0],
    [size, y1],
    [w - size, y1],
    [w - size, 0],
    [w, h / 2],
    [w - size, h],
    [w - size, h - y1],
    [size, h - y1],
    [size, h],
  ]);
};

/** A box with arrows out of its sides; the shaft is `dy` px half thick, heads `dx` px long, `dy + arrowHead` px half high. */
const calloutArrows =
  (sides: ("right" | "left" | "up" | "down")[]): Draw =>
  (w, h, s) => {
    const dy = num(s, "dy", 10);
    const dx = num(s, "dx", 20);
    const head = dy + num(s, "arrowHead", 10);
    const body = num(s, "notch", 24) / 2;
    const [cx, cy] = [w / 2, h / 2];
    const has = (side: string) => sides.includes(side as never);
    // a box of half size `body` at the centre, or the whole box for a one-sided callout
    const [bx0, by0, bx1, by1] =
      sides.length === 1
        ? [0, 0, num(s, "notch", 60), h]
        : [cx - body, cy - body, cx + body, cy + body];
    const points: Point[] = [];
    points.push([bx0, by0]);
    if (has("up")) {
      points.push(
        [cx - dy, by0],
        [cx - dy, dx],
        [cx - head, dx],
        [cx, 0],
        [cx + head, dx],
        [cx + dy, dx],
        [cx + dy, by0],
      );
    }
    points.push([bx1, by0]);
    if (has("right")) {
      points.push(
        [bx1, cy - dy],
        [w - dx, cy - dy],
        [w - dx, cy - head],
        [w, cy],
        [w - dx, cy + head],
        [w - dx, cy + dy],
        [bx1, cy + dy],
      );
    }
    points.push([bx1, by1]);
    if (has("down")) {
      points.push(
        [cx + dy, by1],
        [cx + dy, h - dx],
        [cx + head, h - dx],
        [cx, h],
        [cx - head, h - dx],
        [cx - dy, h - dx],
        [cx - dy, by1],
      );
    }
    points.push([bx0, by1]);
    if (has("left")) {
      points.push(
        [bx0, cy + dy],
        [dx, cy + dy],
        [dx, cy + head],
        [0, cy],
        [dx, cy - head],
        [dx, cy - dy],
        [bx0, cy - dy],
      );
    }
    return shape(points);
  };

/** Arrows from the centre out of each side, without a box (quad, triad). */
const crossArrows =
  (sides: ("right" | "left" | "up" | "down")[], fullHead = false): Draw =>
  (w, h, s) => {
    const dy = num(s, "dy", 10);
    const dx = num(s, "dx", 20);
    const head = fullHead
      ? num(s, "arrowHead", 40) / 2
      : dy + num(s, "arrowHead", 10);
    const cx = w / 2;
    const cy = sides.includes("down") ? h / 2 : h - head;
    const has = (side: string) => sides.includes(side as never);
    const points: Point[] = [];
    points.push([cx - dy, cy - dy]);
    if (has("up")) {
      points.push(
        [cx - dy, dx],
        [cx - head, dx],
        [cx, 0],
        [cx + head, dx],
        [cx + dy, dx],
      );
    }
    points.push([cx + dy, cy - dy]);
    if (has("right")) {
      points.push(
        [w - dx, cy - dy],
        [w - dx, cy - head],
        [w, cy],
        [w - dx, cy + head],
        [w - dx, cy + dy],
      );
    }
    points.push([cx + dy, cy + dy]);
    if (has("down")) {
      points.push(
        [cx + dy, h - dx],
        [cx + head, h - dx],
        [cx, h],
        [cx - head, h - dx],
        [cx - dy, h - dx],
      );
    }
    points.push([cx - dy, cy + dy]);
    if (has("left")) {
      points.push(
        [dx, cy + dy],
        [dx, cy + head],
        [0, cy],
        [dx, cy - head],
        [dx, cy - dy],
      );
    }
    return shape(points);
  };

/** Up from the bottom left, then right into a head at the top right; `double`
 * also ends the upright in a head pointing down. */
const bendArrow =
  (double: boolean): Draw =>
  (w, h, s) => {
    const t = num(s, "dy", 15) * 2;
    const dx = num(s, "dx", 38);
    const ah = Math.min(num(s, "arrowHead", 55), h);
    const cy = ah / 2;
    const x0 = double ? ah / 2 - t / 2 : 0;
    const x1 = x0 + t;
    const head: Point[] = [
      [w - dx, cy - t / 2],
      [w - dx, 0],
      [w, cy],
      [w - dx, ah],
      [w - dx, cy + t / 2],
    ];
    const foot: Point[] = double
      ? [
          [x1, h - dx],
          [ah, h - dx],
          [ah / 2, h],
          [0, h - dx],
          [x0, h - dx],
        ]
      : [
          [x1, h],
          [x0, h],
        ];
    return shape([[x0, cy - t / 2], ...head, [x1, cy + t / 2], ...foot]);
  };

const tailedArrow =
  (notched: boolean): Draw =>
  (w, h, s) => {
    const head = Math.min(num(s, "dx", 25), w / 2);
    const y1 = h * 0.3;
    return shape([
      [0, 0],
      [w * 0.15, 0],
      [w * 0.28, y1],
      [w - head, y1],
      [w - head, 0],
      [w, h / 2],
      [w - head, h],
      [w - head, h - y1],
      [w * 0.28, h - y1],
      [w * 0.15, h],
      [0, h],
      ...(notched ? ([[w * 0.12, h / 2]] as Point[]) : []),
    ]);
  };

const stripedArrow: Draw = (w, h, s) => {
  const notch = Math.min(num(s, "notch", 25), w / 3);
  const outline = arrow(w - notch, h, { ...s, notch: "0" });
  const y1 = (num(s, "dy", 0.6) * h) / 2;
  const stripe = notch / 5;
  return shape(
    outline.points.map(([x, y]): Point => [x + notch, y]),
    closed([
      [0, y1],
      [stripe, y1],
      [stripe, h - y1],
      [0, h - y1],
    ]),
    closed([
      [stripe * 2, y1],
      [stripe * 4, y1],
      [stripe * 4, h - y1],
      [stripe * 2, h - y1],
    ]),
  );
};

const jumpInArrow: Draw = (w, h, s) => {
  const t = num(s, "dy", 15);
  const dx = num(s, "dx", 38);
  const ah = Math.min(num(s, "arrowHead", 55), h);
  const cy = ah / 2;
  return shape([
    [0, h],
    ...cubic([0, h], [0, cy], [w * 0.3, cy - t / 2], [w - dx, cy - t / 2]),
    [w - dx, 0],
    [w, cy],
    [w - dx, ah],
    [w - dx, cy + t / 2],
    ...cubic(
      [w - dx, cy + t / 2],
      [w * 0.35, cy + t / 2],
      [t / 2, cy + t],
      [0, h],
    ),
  ]);
};

const uTurnArrow: Draw = (w, h, s) => {
  const t = num(s, "dy", 11);
  const ah = Math.min(num(s, "arrowHead", 43), h / 2);
  const dx = Math.min(num(s, "dx", ah * 0.8), w / 2);
  const top = ah / 2;
  const bottom = h - t;
  const r = (bottom - top) / 2;
  const cx = r + t;
  const cy = (top + bottom) / 2;
  return shape([
    [w, bottom + t],
    [cx, bottom + t],
    ...ellipse(cx, cy, r + t, r + t, Math.PI / 2, (3 * Math.PI) / 2, 16).slice(
      1,
    ),
    [w - dx, top - t],
    [w - dx, 0],
    [w, top],
    [w - dx, ah],
    [w - dx, top + t],
    [cx, top + t],
    ...ellipse(cx, cy, r - t, r - t, (3 * Math.PI) / 2, Math.PI / 2, 16).slice(
      1,
    ),
    [w, bottom - t],
  ]);
};

// ---- clouds, bursts and callouts -------------------------------------

/** An ellipse with `bumps` round bumps on its edge. */
const bumpy = (
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  bumps: number,
  depth = 0.12,
): Point[] =>
  Array.from({ length: bumps * 12 }, (_, i): Point => {
    const a = (i / (bumps * 12)) * TAU;
    const r = 1 - depth + depth * Math.abs(Math.sin((a * bumps) / 2));
    return [cx + rx * r * Math.cos(a), cy + ry * r * Math.sin(a)];
  });

const cloud: Draw = (w, h) => shape(bumpy(w / 2, h / 2, w / 2, h / 2, 9));

const spiky = (
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  spikes: number,
  inner: number,
): Point[] =>
  Array.from({ length: spikes * 2 }, (_, i): Point => {
    const a = (i / (spikes * 2)) * TAU;
    const r = i % 2 ? inner : 1;
    return [cx + rx * r * Math.cos(a), cy + ry * r * Math.sin(a)];
  });

/** An ellipse in the top 85% with a pointed tail to the bottom left. */
const ovalCallout: Draw = (w, h) => {
  const ry = h * 0.42;
  const around = ellipse(w / 2, ry, w / 2, ry, 140 * DEG, 480 * DEG, 40);
  return shape([...around, [w * 0.05, h]]);
};

const rectCallout =
  (round: boolean): Draw =>
  (w, h, s) => {
    const dx = num(s, "dx", 30);
    const dy = Math.min(num(s, "dy", 15), h / 2);
    const r = round ? Math.min(num(s, "size", 5), (h - dy) / 2) : 0;
    const body = corners(w, h - dy, [r, r, r, r]);
    // the body runs clockwise from the top left: the tail goes in after the third corner
    const split = (body.length / 4) * 3;
    const tail: Point[] = [
      [dx + dy, h - dy],
      [dx - dy / 2, h],
      [dx, h - dy],
    ];
    return shape([...body.slice(0, split), ...tail, ...body.slice(split)]);
  };

// ---- the table ---------------------------------------------------------

const OUTLINES: Record<string, Draw> = {
  // General, Advanced, Flowchart
  internalStorage: (w, h, s) => {
    const dx = Math.min(num(s, "dx", 20), w);
    const dy = Math.min(num(s, "dy", 20), h);
    return shape(
      rect(w, h),
      [
        [dx, 0],
        [dx, h],
      ],
      [
        [0, dy],
        [w, dy],
      ],
    );
  },
  cube: (w, h, s) => {
    const c = Math.min(num(s, "size", 20), w / 2, h / 2);
    return shape(
      [
        [0, 0],
        [w - c, 0],
        [w, c],
        [w, h],
        [c, h],
        [0, h - c],
      ],
      [
        [0, 0],
        [c, c],
        [w, c],
      ],
      [
        [c, c],
        [c, h],
      ],
    );
  },
  tape: (w, h, s) => shape(waveBand(w, h, (num(s, "size", 0.4) * h) / 4)),
  wedgeCallout: (w, h) =>
    shape([
      [0, 0],
      [w, 0],
      [w, h],
      [w * 0.47, h],
      [w * 0.25, h * 1.5],
      [w * 0.3, h],
      [0, h],
    ]),
  or: (w, h) =>
    shape([
      [0, 0],
      ...ellipse(0, h / 2, w, h / 2, -Math.PI / 2, Math.PI / 2, 24).slice(1),
      [0, h],
    ]),
  xor: (w, h) =>
    shape([
      [0, 0],
      ...ellipse(0, h / 2, w, h / 2, -Math.PI / 2, Math.PI / 2, 24).slice(1),
      ...quad([0, h], [w * 0.45, h / 2], [0, 0]),
    ]),
  dataStorage: (w, h, s) => {
    const size = num(s, "size", s.fixedSize === "1" ? 20 : 0.1);
    const c = Math.min(s.fixedSize === "1" ? size : size * w, w / 2);
    return shape([
      [c, 0],
      [w, 0],
      ...quad([w, 0], [w - c, h / 2], [w, h]),
      [c, h],
      ...quad([c, h], [-c, h / 2], [c, 0]),
    ]);
  },
  tapeData: (w, h) =>
    shape(oval(w, h), [
      [w / 2, h],
      [w, h],
    ]),
  manualInput: (w, h, s) => {
    const c = Math.min(num(s, "size", 30), h / 2);
    return shape([
      [0, c],
      [w, 0],
      [w, h],
      [0, h],
    ]);
  },
  loopLimit: (w, h, s) => {
    const c = Math.min(num(s, "size", 20), w / 2, h / 2);
    return shape([
      [c, 0],
      [w - c, 0],
      [w, c],
      [w, h],
      [0, h],
      [0, c],
    ]);
  },
  singleArrow,
  doubleArrow,
  cross: (w, h, s) => {
    const t = Math.min(w, h) * num(s, "size", 0.3);
    const [l, r, u, d] = [(w - t) / 2, (w + t) / 2, (h - t) / 2, (h + t) / 2];
    return shape([
      [l, 0],
      [r, 0],
      [r, u],
      [w, u],
      [w, d],
      [r, d],
      [r, h],
      [l, h],
      [l, d],
      [0, d],
      [0, u],
      [l, u],
    ]);
  },
  corner: (w, h, s) => {
    const dx = Math.min(num(s, "dx", 20), w);
    const dy = Math.min(num(s, "dy", 20), h);
    return shape([
      [0, 0],
      [w, 0],
      [w, dy],
      [dx, dy],
      [dx, h],
      [0, h],
    ]);
  },
  tee: (w, h, s) => {
    const dx = Math.min(num(s, "dx", 20), w);
    const dy = Math.min(num(s, "dy", 20), h);
    return shape([
      [0, 0],
      [w, 0],
      [w, dy],
      [(w + dx) / 2, dy],
      [(w + dx) / 2, h],
      [(w - dx) / 2, h],
      [(w - dx) / 2, dy],
      [0, dy],
    ]);
  },
  orEllipse: circleWith((w, h) => [
    [
      [0, h / 2],
      [w, h / 2],
    ],
    [
      [w / 2, 0],
      [w / 2, h],
    ],
  ]),
  sumEllipse: circleWith((w, h) => [
    [onCircle(w, h, 225), onCircle(w, h, 45)],
    [onCircle(w, h, 135), onCircle(w, h, 315)],
  ]),
  lineEllipse: (w, h, s) =>
    shape(
      oval(w, h),
      s.line === "vertical"
        ? [
            [w / 2, 0],
            [w / 2, h],
          ]
        : [
            [0, h / 2],
            [w, h / 2],
          ],
    ),
  sortShape: (w, h) =>
    shape(
      [
        [w / 2, 0],
        [w, h / 2],
        [w / 2, h],
        [0, h / 2],
      ],
      [
        [0, h / 2],
        [w, h / 2],
      ],
    ),
  collate: unit([
    [0, 0],
    [1, 0],
    [0.5, 0.5],
    [1, 1],
    [0, 1],
    [0.5, 0.5],
  ]),
  switch: (w, h) =>
    shape([
      [0, 0],
      ...quad([0, 0], [w / 2, h * 0.3], [w, 0]),
      ...quad([w, 0], [w * 0.7, h / 2], [w, h]),
      ...quad([w, h], [w / 2, h * 0.7], [0, h]),
      ...quad([0, h], [w * 0.3, h / 2], [0, 0]).slice(0, -1),
    ]),
  ext: (w, h, s) => {
    const r = s.rounded === "1" ? Math.min(w, h) * 0.1 : 0;
    const ri = Math.max(0, r - 3);
    return s.double === "1"
      ? shape(
          corners(w, h, [r, r, r, r]),
          closed(corners(w, h, [ri, ri, ri, ri], 3)),
        )
      : shape(corners(w, h, [r, r, r, r]));
  },
  doubleEllipse: (w, h) => shape(oval(w, h), closed(oval(w, h, 3))),
  curlyBracket: (w, h) =>
    strokes([
      [w, 0],
      ...quad([w, 0], [w / 2, 0], [w / 2, h * 0.12]),
      [w / 2, h * 0.38],
      ...quad([w / 2, h * 0.38], [w / 2, h / 2], [0, h / 2]),
      ...quad([0, h / 2], [w / 2, h / 2], [w / 2, h * 0.62]),
      [w / 2, h * 0.88],
      ...quad([w / 2, h * 0.88], [w / 2, h], [w, h]),
    ]),
  crossbar: (w, h) =>
    strokes(
      [
        [0, 0],
        [0, h],
      ],
      [
        [0, h / 2],
        [w, h / 2],
      ],
      [
        [w, 0],
        [w, h],
      ],
    ),
  isoCube2: (w, h, s) => {
    const t = Math.min(
      (w / 2) * Math.tan(2 * num(s, "isoAngle", 15) * DEG),
      h / 3,
    );
    return shape(
      [
        [w / 2, 0],
        [w, t],
        [w, h - t],
        [w / 2, h],
        [0, h - t],
        [0, t],
      ],
      [
        [0, t],
        [w / 2, 2 * t],
        [w, t],
      ],
      [
        [w / 2, 2 * t],
        [w / 2, h],
      ],
    );
  },
  zigzag: (w, h) => {
    const teeth = Math.max(4, Math.round(w / 13));
    return strokes(
      Array.from(
        { length: teeth + 1 },
        (_, i): Point => [(w * i) / teeth, i % 2 ? h : 0],
      ),
    );
  },
  gitTag: (w, h) =>
    shape([
      [0, h / 2],
      [h / 2, 0],
      [w, 0],
      [w, h],
      [h / 2, h],
    ]),
  mindmapBang: (w, h) => shape(spiky(w / 2, h / 2, w / 2, h / 2, 14, 0.82)),
  mermaidSankeyLink: (w, h) =>
    shape([
      [0, h * 0.62],
      ...cubic([0, h * 0.62], [w / 2, h * 0.62], [w / 2, 0], [w, 0]),
      [w, h * 0.2],
      ...cubic(
        [w, h * 0.2],
        [w / 2, h * 0.2],
        [w / 2, h * 0.82],
        [0, h * 0.82],
      ),
    ]),
  mermaidPerson: (w, h) =>
    shape(
      corners(w, h * 0.55, [12, 12, 12, 12]).map(
        ([x, y]): Point => [x, y + h * 0.45],
      ),
      closed(
        ellipse(w / 2, h * 0.25, h * 0.22, h * 0.22, 0, TAU, 24).slice(0, -1),
      ),
    ),
  smileyFace: (w, h, s) => smiley(w, h, s.smileyType),
  actor: (w, h) => bust(w, h),
  mermaidUsecaseActor: (w, h) => bust(w, h),
  cloud,
  "mxgraph.flowchart.annotation_1": (w, h) =>
    strokes([
      [w, 0],
      [0, 0],
      [0, h],
      [w, h],
    ]),
  "mxgraph.flowchart.annotation_2": (w, h) =>
    strokes(
      [
        [w, 0],
        [w / 2, 0],
        [w / 2, h],
        [w, h],
      ],
      [
        [0, h / 2],
        [w / 2, h / 2],
      ],
    ),
  "mxgraph.flowchart.collate": unit([
    [0, 0],
    [1, 0],
    [0.5, 0.5],
    [1, 1],
    [0, 1],
    [0.5, 0.5],
  ]),
  "mxgraph.flowchart.direct_data": (w, h) => {
    const rx = Math.min(w * 0.1, h / 2);
    return shape(
      [
        [rx, 0],
        [w - rx, 0],
        ...ellipse(
          w - rx,
          h / 2,
          rx,
          h / 2,
          -Math.PI / 2,
          Math.PI / 2,
          16,
        ).slice(1),
        [rx, h],
        ...ellipse(
          rx,
          h / 2,
          rx,
          h / 2,
          Math.PI / 2,
          (3 * Math.PI) / 2,
          16,
        ).slice(1),
      ],
      ellipse(w - rx, h / 2, rx, h / 2, Math.PI / 2, (3 * Math.PI) / 2, 16),
    );
  },
  "mxgraph.flowchart.document2": (w, h, s) => {
    const amplitude = (num(s, "size", 0.25) * h) / 2;
    const wave = Array.from(
      { length: 17 },
      (_, i): Point => [
        (1 - i / 16) * w,
        h - amplitude + amplitude * Math.sin((1 - i / 16) * TAU),
      ],
    );
    return shape([[0, 0], [w, 0], ...wave]);
  },
  "mxgraph.flowchart.multi-document": (w, h) => {
    const d = Math.min(w, h) * 0.08;
    const [fw, fh] = [w - 2 * d, h - 2 * d];
    const amplitude = fh * 0.08;
    const wave = Array.from(
      { length: 17 },
      (_, i): Point => [
        (1 - i / 16) * fw,
        d * 2 + fh - amplitude + amplitude * Math.sin((1 - i / 16) * TAU),
      ],
    );
    return shape(
      [[0, d * 2], [fw, d * 2], ...wave],
      [
        [d, d * 2],
        [d, d],
        [fw + d, d],
        [fw + d, fh + d],
      ],
      [
        [d * 2, d],
        [d * 2, 0],
        [w, 0],
        [w, fh],
      ],
    );
  },
  "mxgraph.flowchart.or_2": circleWith((w, h) => [
    [
      [0, h / 2],
      [w, h / 2],
    ],
    [
      [w / 2, 0],
      [w / 2, h],
    ],
  ]),
  "mxgraph.flowchart.summing_junction": circleWith((w, h) => [
    [onCircle(w, h, 225), onCircle(w, h, 45)],
    [onCircle(w, h, 135), onCircle(w, h, 315)],
  ]),
  "mxgraph.flowchart.sequential_data": (w, h) =>
    shape(oval(w, h), [
      [w / 2, h],
      [w, h],
    ]),
  "mxgraph.flowchart.sort": (w, h) =>
    shape(
      [
        [w / 2, 0],
        [w, h / 2],
        [w / 2, h],
        [0, h / 2],
      ],
      [
        [0, h / 2],
        [w, h / 2],
      ],
    ),
  "mxgraph.flowchart.stored_data": (w, h) => {
    const c = w * 0.1;
    return shape([
      [c, 0],
      [w, 0],
      ...quad([w, 0], [w - c, h / 2], [w, h]),
      [c, h],
      ...quad([c, h], [-c, h / 2], [c, 0]),
    ]);
  },
  "mxgraph.flowchart.parallel_mode": (w, h) => {
    const diamond = (cx: number): Point[] =>
      closed([
        [cx, h / 2 - 5],
        [cx + 5, h / 2],
        [cx, h / 2 + 5],
        [cx - 5, h / 2],
      ]);
    return strokes(
      [
        [0, 0],
        [w, 0],
      ],
      [
        [0, h],
        [w, h],
      ],
      diamond(w * 0.3),
      diamond(w / 2),
      diamond(w * 0.7),
    );
  },
  // Entity Relation, UML
  associativeEntity: (w, h) =>
    shape(
      rect(w, h),
      closed([
        [w / 2, 0],
        [w, h / 2],
        [w / 2, h],
        [0, h / 2],
      ]),
    ),
  module: (w, h, s) => {
    const jw = Math.min(num(s, "jettyWidth", 20), w / 2);
    const jh = Math.min(num(s, "jettyHeight", 10), h / 5);
    const jetty = (y: number): Point[] =>
      closed([
        [0, y],
        [jw, y],
        [jw, y + jh],
        [0, y + jh],
      ]);
    return shape(
      [
        [jw / 2, 0],
        [w, 0],
        [w, h],
        [jw / 2, h],
      ],
      jetty(jh),
      jetty(jh * 3),
    );
  },
  component: (w, h, s) => OUTLINES.module!(w, h, s),
  // draws nothing: a point other shapes attach to
  "mxgraph.er.anchor": () => strokes(),
  folder: (w, h, s) => {
    const tw = Math.min(num(s, "tabWidth", 50), w);
    const th = Math.min(num(s, "tabHeight", 20), h / 2);
    return {
      ...shape(
        [
          [0, 0],
          [tw, 0],
          [tw, th],
          [w, th],
          [w, h],
          [0, h],
        ],
        [
          [0, th],
          [tw, th],
        ],
      ),
      labelBox: { x: 0, y: th, width: w, height: h - th },
    };
  },
  providedRequiredInterface: (w, h) => {
    const r = Math.min(w, h);
    return shape(
      ellipse(w * 0.35, h / 2, r * 0.3, r * 0.3, 0, TAU, 20).slice(0, -1),
      ellipse(w * 0.35, h / 2, r * 0.5, r * 0.5, -70 * DEG, 70 * DEG, 12),
    );
  },
  requiredInterface: (w, h) =>
    strokes(ellipse(0, h / 2, w, h / 2, -Math.PI / 2, Math.PI / 2, 16)),
  umlBoundary: (w, h) =>
    shape(
      ellipse(w * 0.6, h / 2, w * 0.4, h / 2).slice(0, -1),
      [
        [0, h * 0.2],
        [0, h * 0.8],
      ],
      [
        [0, h / 2],
        [w * 0.2, h / 2],
      ],
    ),
  umlEntity: (w, h) =>
    shape(oval(w, h), [
      [0, h],
      [w, h],
    ]),
  umlControl: (w, h) =>
    shape(oval(w, h), [
      [w * 0.58, -h * 0.07],
      [w * 0.47, 0],
      [w * 0.58, h * 0.07],
    ]),
  // the filled disc is the shape; the ring around it is a line
  endState: (w, h) =>
    shape(oval(w, h, Math.min(w, h) * 0.2), closed(oval(w, h))),
  umlDestroy: (w, h) =>
    strokes(
      [
        [0, 0],
        [w, h],
      ],
      [
        [w, 0],
        [0, h],
      ],
    ),
  umlFrame: (w, h, s) => {
    const tw = Math.min(num(s, "width", 60), w);
    const th = Math.min(num(s, "height", 20), h);
    return {
      ...shape(rect(w, h), [
        [0, th],
        [tw - th / 2, th],
        [tw, th / 2],
        [tw, 0],
      ]),
      labelBox: { x: 0, y: 0, width: tw - th / 2, height: th },
    };
  },
  // Basic
  "mxgraph.basic.polygon": (w, h) =>
    shape(octagon(w, h, Math.min(w, h) * 0.25)),
  "mxgraph.basic.4_point_star_2": (w, h, s) =>
    shape(star(w, h, 4, (1 - num(s, "dx", 0.8)) * 0.75, -Math.PI / 2)),
  "mxgraph.basic.6_point_star": (w, h) => shape(star(w, h, 6, 0.58, 0)),
  "mxgraph.basic.8_point_star": (w, h) =>
    shape(star(w, h, 8, 0.62, -Math.PI / 2)),
  "mxgraph.basic.star": (w, h) =>
    shape(
      star(w, h, 5, 0.4, -Math.PI / 2).map(
        ([x, y]): Point => [x, y * 1.05 + h * 0.02],
      ),
    ),
  "mxgraph.basic.banner": (w, h) =>
    shape(
      rect(w * 0.5, h * 0.8).map(([x, y]): Point => [x + w * 0.25, y]),
      [
        [w * 0.25, h * 0.3],
        [0, h * 0.3],
        [w * 0.12, h * 0.65],
        [0, h],
        [w * 0.3, h],
        [w * 0.3, h * 0.8],
      ],
      [
        [w * 0.75, h * 0.3],
        [w, h * 0.3],
        [w * 0.88, h * 0.65],
        [w, h],
        [w * 0.7, h],
        [w * 0.7, h * 0.8],
      ],
    ),
  "mxgraph.basic.cloud_callout": (w, h) =>
    shape(
      bumpy(w * 0.55, h * 0.38, w * 0.45, h * 0.38, 8),
      closed(
        ellipse(w * 0.16, h * 0.82, w * 0.06, h * 0.05, 0, TAU, 12).slice(
          0,
          -1,
        ),
      ),
      closed(
        ellipse(w * 0.06, h * 0.95, w * 0.035, h * 0.03, 0, TAU, 12).slice(
          0,
          -1,
        ),
      ),
    ),
  "mxgraph.basic.cloud_rect": (w, h) => {
    const scallop = (
      from: Point,
      to: Point,
      count: number,
      out: Point,
    ): Point[] =>
      Array.from({ length: count }, (_, i) => {
        const a: Point = [
          from[0] + ((to[0] - from[0]) * i) / count,
          from[1] + ((to[1] - from[1]) * i) / count,
        ];
        const b: Point = [
          from[0] + ((to[0] - from[0]) * (i + 1)) / count,
          from[1] + ((to[1] - from[1]) * (i + 1)) / count,
        ];
        return quad(
          a,
          [(a[0] + b[0]) / 2 + out[0], (a[1] + b[1]) / 2 + out[1]],
          b,
          4,
        );
      }).flat();
    const n = Math.max(4, Math.round(w / 12));
    const m = Math.max(3, Math.round(h / 12));
    return shape([
      [0, 0],
      ...scallop([0, 0], [w, 0], n, [0, -4]),
      ...scallop([w, 0], [w, h], m, [4, 0]),
      ...scallop([w, h], [0, h], n, [0, 4]),
      ...scallop([0, h], [0, 0], m, [-4, 0]),
    ]);
  },
  "mxgraph.basic.cone": (w, h) => {
    const ry = Math.min(h * 0.08, w * 0.15);
    return shape(
      [
        [w / 2, 0],
        [w, h - ry],
        ...ellipse(w / 2, h - ry, w / 2, ry, 0, Math.PI, 16).slice(1),
      ],
      ellipse(w / 2, h - ry, w / 2, ry, Math.PI, TAU, 16),
    );
  },
  "mxgraph.basic.cone2": (w, h, s) => {
    const ry = h * (1 - num(s, "dy", 0.9));
    return shape([
      [num(s, "dx", 0.5) * w, 0],
      [w, h - ry],
      ...ellipse(w / 2, h - ry, w / 2, ry, 0, Math.PI, 16).slice(1),
    ]);
  },
  "mxgraph.basic.document": (w, h) => {
    const fold = Math.min(w, h) * 0.12;
    return shape(
      [
        [0, 0],
        [w - fold, 0],
        [w, fold],
        [w, h],
        [0, h],
      ],
      [
        [w - fold, 0],
        ...quad(
          [w - fold, 0],
          [w - fold * 0.2, fold * 0.2],
          [w - fold * 0.4, fold],
        ),
        [w, fold],
      ],
    );
  },
  "mxgraph.basic.donut": (w, h, s) => {
    const dx = Math.min(num(s, "dx", 25), w / 2 - 1, h / 2 - 1);
    return shape(oval(w, h), closed(oval(w, h, dx)));
  },
  "mxgraph.basic.drop": (w, h) => {
    const r = Math.min(w / 2, h / 2);
    return shape([
      [w / 2, 0],
      ...ellipse(w / 2, h - r, r, r, -Math.PI / 6, (7 * Math.PI) / 6, 24),
    ]);
  },
  "mxgraph.basic.flash": unit([
    [0.4, 0],
    [0.75, 0.3],
    [0.56, 0.4],
    [0.82, 0.62],
    [0.58, 0.7],
    [0, 1],
    [0.36, 0.66],
    [0.17, 0.56],
    [0.43, 0.43],
    [0.24, 0.3],
  ]),
  "mxgraph.basic.half_circle": (w, h) =>
    shape([
      [0, 0],
      [w, 0],
      ...ellipse(w / 2, 0, w / 2, h, 0, Math.PI, 24).slice(1),
    ]),
  "mxgraph.basic.heart": (w, h) =>
    shape([
      [w / 2, h * 0.22],
      ...cubic([w / 2, h * 0.22], [w * 0.45, 0], [0, 0], [0, h * 0.3]),
      ...cubic([0, h * 0.3], [0, h * 0.55], [w * 0.4, h * 0.8], [w / 2, h]),
      ...cubic([w / 2, h], [w * 0.6, h * 0.8], [w, h * 0.55], [w, h * 0.3]),
      ...cubic([w, h * 0.3], [w, 0], [w * 0.55, 0], [w / 2, h * 0.22]).slice(
        0,
        -1,
      ),
    ]),
  "mxgraph.basic.isocube": (w, h, s) => {
    const t = Math.min(
      (w / 2) * Math.tan(2 * num(s, "isoAngle", 15) * DEG),
      h / 3,
    );
    return shape(
      [
        [w / 2, 0],
        [w, t],
        [w, h - t],
        [w / 2, h],
        [0, h - t],
        [0, t],
      ],
      [
        [0, t],
        [w / 2, 2 * t],
        [w, t],
      ],
      [
        [w / 2, 2 * t],
        [w / 2, h],
      ],
    );
  },
  "mxgraph.basic.loud_callout": (w, h) =>
    shape(spiky(w * 0.52, h * 0.42, w * 0.48, h * 0.4, 32, 0.9), [
      [w * 0.18, h * 0.75],
      [w * 0.05, h],
      [w * 0.32, h * 0.82],
    ]),
  "mxgraph.basic.moon": (w, h) => {
    const outer = ellipse(
      w / 2,
      h / 2,
      w / 2,
      h / 2,
      Math.PI / 3,
      (5 * Math.PI) / 3,
      28,
    );
    const end = outer.at(-1)!;
    const start = outer[0]!;
    return shape([
      ...outer,
      ...quad(end, [w * 0.12, h / 2], start).slice(0, -1),
    ]);
  },
  "mxgraph.basic.no_symbol": (w, h) => {
    const inset = Math.min(w, h) * 0.14;
    const [rx, ry, side] = [w / 2 - inset, h / 2 - inset, 0.16];
    const along = Math.sqrt(1 - side * side);
    const chord = (d: number): Point[] =>
      [-along, along].map(
        (t): Point => [
          w / 2 + rx * (t - d) * Math.SQRT1_2,
          h / 2 + ry * (t + d) * Math.SQRT1_2,
        ],
      );
    return shape(
      oval(w, h),
      closed(oval(w, h, inset)),
      chord(side),
      chord(-side),
    );
  },
  "mxgraph.basic.octagon2": (w, h, s) => shape(octagon(w, h, num(s, "dx", 15))),
  "mxgraph.basic.orthogonal_triangle": unit([
    [0, 0],
    [0, 1],
    [1, 1],
  ]),
  "mxgraph.basic.acute_triangle": (w, h, s) =>
    shape([
      [num(s, "dx", 0.5) * w, 0],
      [w, h],
      [0, h],
    ]),
  "mxgraph.basic.obtuse_triangle": (w, h, s) =>
    shape([
      [0, 0],
      [w, h],
      [num(s, "dx", 0.25) * w, h],
    ]),
  "mxgraph.basic.oval_callout": ovalCallout,
  "mxgraph.basic.pentagon": unit([
    [0.5, 0],
    [1, 0.38],
    [0.81, 1],
    [0.19, 1],
    [0, 0.38],
  ]),
  "mxgraph.basic.pointed_oval": (w, h) =>
    shape([
      [w / 2, 0],
      ...quad([w / 2, 0], [w, h / 2], [w / 2, h], 14),
      ...quad([w / 2, h], [0, h / 2], [w / 2, 0], 14).slice(0, -1),
    ]),
  "mxgraph.basic.pyramid": (w, h) =>
    shape(
      [
        [w * 0.4, 0],
        [w, h * 0.8],
        [w * 0.6, h],
        [0, h * 0.75],
      ],
      [
        [w * 0.4, 0],
        [w * 0.6, h],
      ],
    ),
  "mxgraph.basic.diag_snip_rect": (w, h, s) => {
    const d = num(s, "dx", 6);
    return shape([
      [d, 0],
      [w, 0],
      [w, h - d],
      [w - d, h],
      [0, h],
      [0, d],
    ]);
  },
  "mxgraph.basic.diag_round_rect": (w, h, s) => {
    const d = num(s, "dx", 6);
    return shape(corners(w, h, [d, 0, d, 0]));
  },
  "mxgraph.basic.corner_round_rect": (w, h, s) => {
    const d = num(s, "dx", 6);
    return shape(corners(w, h, [d, 0, 0, 0]));
  },
  "mxgraph.basic.three_corner_round_rect": (w, h, s) => {
    const d = num(s, "dx", 6);
    return shape(corners(w, h, [d, d, d, 0]));
  },
  "mxgraph.basic.plaque": (w, h, s) => {
    const d = num(s, "dx", 6);
    return shape(corners(w, h, [-d, -d, -d, -d]));
  },
  "mxgraph.basic.frame": (w, h, s) =>
    shape(rect(w, h), closed(rect(w, h, num(s, "dx", 10)))),
  "mxgraph.basic.rounded_frame": (w, h, s) => {
    const d = num(s, "dx", 10);
    return shape(
      corners(w, h, [d * 1.5, d * 1.5, d * 1.5, d * 1.5]),
      closed(corners(w, h, [d, d, d, d], d)),
    );
  },
  "mxgraph.basic.plaque_frame": (w, h, s) => {
    const d = num(s, "dx", 10);
    return shape(
      corners(w, h, [-d, -d, -d, -d]),
      closed(corners(w, h, [-d / 2, -d / 2, -d / 2, -d / 2], d)),
    );
  },
  "mxgraph.basic.frame_corner": (w, h, s) => {
    const d = num(s, "dx", 10);
    return shape([
      [0, 0],
      [w, 0],
      [w - d, d],
      [d, d],
      [d, h - d],
      [0, h],
    ]);
  },
  "mxgraph.basic.diag_stripe": (w, h, s) => {
    const d = num(s, "dx", 10);
    return shape([
      [w - d * 1.5, 0],
      [w, 0],
      [d * 1.5, h],
      [0, h],
    ]);
  },
  "mxgraph.basic.rectCallout": rectCallout(false),
  "mxgraph.basic.roundRectCallout": rectCallout(true),
  "mxgraph.basic.layered_rect": (w, h, s) => {
    const d = num(s, "dx", 10);
    return shape(
      rect(w - d, h - d),
      [
        [w - d / 2, d / 2],
        [w - d / 2, h - d / 2],
        [d / 2, h - d / 2],
      ],
      [
        [w, d],
        [w, h],
        [d, h],
      ],
    );
  },
  "mxgraph.basic.smiley": (w, h) => smiley(w, h),
  "mxgraph.basic.sun": (w, h) => {
    const rays = Array.from({ length: 8 }, (_, i) => {
      const a = i * 45;
      const at = (degrees: number, r: number): Point => [
        w / 2 + (w / 2) * r * Math.cos(degrees * DEG),
        h / 2 + (h / 2) * r * Math.sin(degrees * DEG),
      ];
      return closed([at(a, 1), at(a - 9, 0.78), at(a + 9, 0.78)]);
    });
    return shape(ellipse(w / 2, h / 2, w * 0.3, h * 0.3).slice(0, -1), ...rays);
  },
  "mxgraph.basic.tick": unit([
    [0, 0.62],
    [0.14, 0.5],
    [0.32, 0.72],
    [0.82, 0],
    [1, 0.08],
    [0.36, 1],
    [0.28, 1],
  ]),
  "mxgraph.basic.wave2": (w, h, s) =>
    shape(waveBand(w, h, (num(s, "dy", 0.3) * h) / 2)),
  "mxgraph.basic.button": (w, h, s) => {
    const d = num(s, "dx", 10);
    return shape(
      rect(w, h),
      closed(rect(w, h, d)),
      [
        [0, 0],
        [d, d],
      ],
      [
        [w, 0],
        [w - d, d],
      ],
      [
        [w, h],
        [w - d, h - d],
      ],
      [
        [0, h],
        [d, h - d],
      ],
    );
  },
  "mxgraph.basic.shaded_button": (w, h, s) => {
    const d = num(s, "dx", 10);
    return shape(
      rect(w, h),
      closed(rect(w, h, d)),
      [
        [0, 0],
        [d, d],
      ],
      [
        [w, 0],
        [w - d, d],
      ],
      [
        [w, h],
        [w - d, h - d],
      ],
      [
        [0, h],
        [d, h - d],
      ],
    );
  },
  "mxgraph.basic.x": unit([
    [0, 0],
    [0.25, 0],
    [0.5, 0.35],
    [0.75, 0],
    [1, 0],
    [0.65, 0.5],
    [1, 1],
    [0.75, 1],
    [0.5, 0.65],
    [0.25, 1],
    [0, 1],
    [0.35, 0.5],
  ]),
  "mxgraph.basic.pie": (w, h) =>
    shape([
      [w / 2, h / 2],
      ...ellipse(w / 2, h / 2, w / 2, h / 2, -20 * DEG, 235 * DEG, 28),
    ]),
  "mxgraph.basic.arc": (w, h) =>
    strokes(ellipse(w / 2, h / 2, w / 2, h / 2, 30 * DEG, 280 * DEG, 28)),
  "mxgraph.basic.partConcEllipse": (w, h) => {
    const k = 0.3;
    const outer = ellipse(w / 2, h / 2, w / 2, h / 2, 20 * DEG, 330 * DEG, 28);
    const inner = ellipse(
      w / 2,
      h / 2,
      (w / 2) * (1 - k),
      (h / 2) * (1 - k),
      330 * DEG,
      20 * DEG,
      28,
    );
    return shape([...outer, ...inner]);
  },
  // Arrows
  "mxgraph.arrows2.arrow": arrow,
  "mxgraph.arrows2.twoWayArrow": twoWayArrow,
  "mxgraph.arrows2.stylisedArrow": arrow,
  "mxgraph.arrows2.sharpArrow": (w, h, s) =>
    arrow(w, h, { ...s, dx: String(Math.min(w * 0.3, 30)), dy: "0.6" }),
  "mxgraph.arrows2.sharpArrow2": (w, h, s) =>
    arrow(w, h, { ...s, dx: String(Math.min(w * 0.3, 30)), dy: "0.6" }),
  "mxgraph.arrows2.calloutArrow": calloutArrows(["right"]),
  "mxgraph.arrows2.calloutDoubleArrow": calloutArrows(["left", "right"]),
  "mxgraph.arrows2.calloutQuadArrow": calloutArrows([
    "up",
    "right",
    "down",
    "left",
  ]),
  "mxgraph.arrows2.calloutDouble90Arrow": (w, h, s) => {
    const dy = num(s, "dy", 10);
    const dx = num(s, "dx", 20);
    const head = dy + num(s, "arrowHead", 10);
    const [bw, bh] = [w * 0.55, h * 0.55];
    const [cx, cy] = [bw / 2, bh / 2];
    return shape([
      [0, 0],
      [bw, 0],
      [bw, cy - dy],
      [w - dx, cy - dy],
      [w - dx, cy - head],
      [w, cy],
      [w - dx, cy + head],
      [w - dx, cy + dy],
      [bw, cy + dy],
      [bw, bh],
      [cx + dy, bh],
      [cx + dy, h - dx],
      [cx + head, h - dx],
      [cx, h],
      [cx - head, h - dx],
      [cx - dy, h - dx],
      [cx - dy, bh],
      [0, bh],
    ]);
  },
  "mxgraph.arrows2.quadArrow": crossArrows(["up", "right", "down", "left"]),
  "mxgraph.arrows2.triadArrow": crossArrows(["up", "right", "left"], true),
  "mxgraph.arrows2.bendArrow": bendArrow(false),
  "mxgraph.arrows2.bendDoubleArrow": bendArrow(true),
  "mxgraph.arrows2.tailedArrow": tailedArrow(false),
  "mxgraph.arrows2.tailedNotchedArrow": tailedArrow(true),
  "mxgraph.arrows2.stripedArrow": stripedArrow,
  "mxgraph.arrows2.jumpInArrow": jumpInArrow,
  "mxgraph.arrows2.uTurnArrow": uTurnArrow,
};

function smiley(w: number, h: number, type = "happy"): Outline {
  const mouth: Point[] =
    type === "neutral"
      ? [
          [w * 0.32, h * 0.68],
          [w * 0.68, h * 0.68],
        ]
      : type === "sad"
      ? ellipse(w / 2, h * 0.9, w * 0.3, h * 0.3, 200 * DEG, 340 * DEG, 16)
      : ellipse(w / 2, h / 2, w * 0.3, h * 0.3, 20 * DEG, 160 * DEG, 16);
  return shape(
    oval(w, h),
    closed(
      ellipse(w * 0.35, h * 0.35, w * 0.04, h * 0.08, 0, TAU, 12).slice(0, -1),
    ),
    closed(
      ellipse(w * 0.65, h * 0.35, w * 0.04, h * 0.08, 0, TAU, 12).slice(0, -1),
    ),
    mouth,
  );
}

function bust(w: number, h: number): Outline {
  const r = Math.min(w * 0.3, h * 0.22);
  return shape(
    ellipse(w / 2, h, w / 2, h * 0.58, Math.PI, TAU, 20),
    closed(ellipse(w / 2, h * 0.22, r, r, 0, TAU, 24).slice(0, -1)),
  );
}

export const outlineOf = (name: string): Draw | undefined =>
  Object.hasOwn(OUTLINES, name) ? OUTLINES[name] : undefined;
