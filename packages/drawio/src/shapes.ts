import { outlineOf } from "./outlines";
import { styleNumber, type DrawioStyle } from "./style";

type Point = [number, number];

export type ContainerKind = "rectangle" | "ellipse" | "diamond";

export type ShapeMapping =
  | {
      kind: "container";
      type: ContainerKind;
      rounded?: boolean;
      bars?: number;
      approximated?: boolean;
    }
  | { kind: "outline"; outline: DrawOutline; labelInset: number };

/** `labelBox`, inside the shape's box, is where draw.io writes the label (a frame's tab). */
export type Outline = {
  points: Point[];
  lines?: Point[][];
  labelBox?: { x: number; y: number; width: number; height: number };
};

const unit =
  (points: Point[]) =>
  (width: number, height: number): Outline => ({
    points: points.map(([x, y]) => [x * width, y * height]),
  });

/** A shape whose slant or point is draw.io's `size`: a fraction of the width,
 * or pixels when the style says `fixedSize=1` (draw.io's default then is 20px). */
const sized =
  (fallback: number, points: (size: number) => Point[]) =>
  (width: number, height: number, style: DrawioStyle): Outline => {
    const size = styleNumber(
      style,
      "size",
      style.fixedSize === "1" ? 20 : fallback,
    );
    const fraction = style.fixedSize === "1" ? size / (width || 1) : size;
    return unit(points(Math.min(0.5, Math.max(0, fraction))))(width, height);
  };

const arc = (
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  from: number,
  to: number,
  steps = 12,
) =>
  Array.from({ length: steps + 1 }, (_, i): Point => {
    const angle = from + ((to - from) * i) / steps;
    return [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)];
  });

const cylinder = (
  width: number,
  height: number,
  style: DrawioStyle,
): Outline => {
  const ry = Math.min(height * 0.2, styleNumber(style, "size", 15));
  const cx = width / 2;
  return {
    points: [
      [0, ry],
      [0, height - ry],
      ...arc(cx, height - ry, cx, ry, Math.PI, 0).slice(1),
      [width, ry],
      ...arc(cx, ry, cx, ry, 0, -Math.PI).slice(1),
    ],
    lines: [arc(cx, ry, cx, ry, Math.PI, 0)],
  };
};

const documentShape = (width: number, height: number): Outline => {
  const amplitude = height * 0.1;
  const wave = Array.from({ length: 17 }, (_, i): Point => {
    const t = 1 - i / 16;
    return [
      t * width,
      height - amplitude + amplitude * Math.sin(t * 2 * Math.PI),
    ];
  });
  return { points: [[0, 0], [width, 0], ...wave] };
};

const note = (width: number, height: number, style: DrawioStyle): Outline => {
  const fold = Math.min(styleNumber(style, "size", 30), width / 3, height / 3);
  return {
    points: [
      [0, 0],
      [width - fold, 0],
      [width, fold],
      [width, height],
      [0, height],
    ],
    lines: [
      [
        [width - fold, 0],
        [width - fold, fold],
        [width, fold],
      ],
    ],
  };
};

const card = (width: number, height: number, style: DrawioStyle): Outline => {
  const corner = Math.min(
    styleNumber(style, "size", 20),
    width / 3,
    height / 3,
  );
  return {
    points: [
      [corner, 0],
      [width, 0],
      [width, height],
      [0, height],
      [0, corner],
    ],
  };
};

const delay = (width: number, height: number): Outline => {
  const rx = Math.min(width * 0.45, height / 2);
  return {
    points: [
      [0, 0],
      [width - rx, 0],
      ...arc(
        width - rx,
        height / 2,
        rx,
        height / 2,
        -Math.PI / 2,
        Math.PI / 2,
      ).slice(1),
      [0, height],
    ],
  };
};

const display = (width: number, height: number): Outline => {
  const rx = Math.min(width * 0.2, height / 2);
  return {
    points: [
      [width * 0.15, 0],
      [width - rx, 0],
      ...arc(
        width - rx,
        height / 2,
        rx,
        height / 2,
        -Math.PI / 2,
        Math.PI / 2,
      ).slice(1),
      [width * 0.15, height],
      [0, height / 2],
    ],
  };
};

type DrawOutline = (
  width: number,
  height: number,
  style: DrawioStyle,
) => Outline;

const outline = (draw: DrawOutline, labelInset = 0.15): ShapeMapping => ({
  kind: "outline",
  outline: draw,
  labelInset,
});

const RECTANGLE: ShapeMapping = { kind: "container", type: "rectangle" };
const ELLIPSE: ShapeMapping = { kind: "container", type: "ellipse" };
const DIAMOND: ShapeMapping = { kind: "container", type: "diamond" };
const ROUNDED: ShapeMapping = {
  kind: "container",
  type: "rectangle",
  rounded: true,
};

/** draw.io shape names (`shape=…` or the bare first style token) → Excalidraw. */
const SHAPES: Record<string, ShapeMapping> = {
  "": RECTANGLE,
  rect: RECTANGLE,
  rectangle: RECTANGLE,
  label: RECTANGLE,
  "mxgraph.basic.rect": RECTANGLE,
  "mxgraph.flowchart.process": RECTANGLE,
  process: { kind: "container", type: "rectangle", bars: 0.1 },
  "mxgraph.flowchart.predefined_process": {
    kind: "container",
    type: "rectangle",
    bars: 0.1,
  },
  "mxgraph.bpmn.task": ROUNDED,
  "mxgraph.bpmn.task2": ROUNDED,
  "mxgraph.flowchart.terminator": ROUNDED,
  ellipse: ELLIPSE,
  waypoint: ELLIPSE,
  "mxgraph.basic.ellipse": ELLIPSE,
  "mxgraph.flowchart.start_1": ELLIPSE,
  "mxgraph.flowchart.start_2": ELLIPSE,
  "mxgraph.flowchart.on-page_reference": ELLIPSE,
  "mxgraph.flowchart.or": ELLIPSE,
  "mxgraph.flowchart.summing_function": ELLIPSE,
  "mxgraph.bpmn.event": ELLIPSE,
  rhombus: DIAMOND,
  "mxgraph.basic.diamond": DIAMOND,
  "mxgraph.flowchart.decision": DIAMOND,
  "mxgraph.bpmn.gateway2": DIAMOND,
  "mxgraph.bpmn.gateway": DIAMOND,
  triangle: outline(
    unit([
      [0, 0],
      [1, 0.5],
      [0, 1],
    ]),
    0.3,
  ),
  "mxgraph.basic.triangle": outline(
    unit([
      [0.5, 0],
      [1, 1],
      [0, 1],
    ]),
    0.3,
  ),
  "mxgraph.flowchart.extract_or_measurement": outline(
    unit([
      [0.5, 0],
      [1, 1],
      [0, 1],
    ]),
    0.3,
  ),
  "mxgraph.flowchart.merge_or_storage": outline(
    unit([
      [0, 0],
      [1, 0],
      [0.5, 1],
    ]),
    0.3,
  ),
  hexagon: outline(
    sized(0.25, (s) => [
      [s, 0],
      [1 - s, 0],
      [1, 0.5],
      [1 - s, 1],
      [s, 1],
      [0, 0.5],
    ]),
  ),
  "mxgraph.flowchart.preparation": outline(
    unit([
      [0.12, 0],
      [0.88, 0],
      [1, 0.5],
      [0.88, 1],
      [0.12, 1],
      [0, 0.5],
    ]),
  ),
  parallelogram: outline(
    sized(0.2, (s) => [
      [s, 0],
      [1, 0],
      [1 - s, 1],
      [0, 1],
    ]),
  ),
  "mxgraph.flowchart.data": outline(
    unit([
      [0.15, 0],
      [1, 0],
      [0.85, 1],
      [0, 1],
    ]),
  ),
  trapezoid: outline(
    sized(0.2, (s) => [
      [s, 0],
      [1 - s, 0],
      [1, 1],
      [0, 1],
    ]),
  ),
  "mxgraph.flowchart.manual_operation": outline(
    unit([
      [0, 0],
      [1, 0],
      [0.8, 1],
      [0.2, 1],
    ]),
  ),
  "mxgraph.flowchart.manual_input": outline(
    unit([
      [0, 0.3],
      [1, 0],
      [1, 1],
      [0, 1],
    ]),
  ),
  step: outline(
    sized(0.2, (s) => [
      [0, 0],
      [1 - s, 0],
      [1, 0.5],
      [1 - s, 1],
      [0, 1],
      [s, 0.5],
    ]),
  ),
  "mxgraph.flowchart.loop_limit": outline(
    unit([
      [0.2, 0],
      [0.8, 0],
      [1, 0.25],
      [1, 1],
      [0, 1],
      [0, 0.25],
    ]),
  ),
  offPageConnector: outline(
    unit([
      [0, 0],
      [1, 0],
      [1, 0.6],
      [0.5, 1],
      [0, 0.6],
    ]),
  ),
  "mxgraph.flowchart.off-page_reference": outline(
    unit([
      [0, 0],
      [1, 0],
      [1, 0.6],
      [0.5, 1],
      [0, 0.6],
    ]),
  ),
  callout: outline(
    unit([
      [0, 0],
      [1, 0],
      [1, 0.7],
      [0.6, 0.7],
      [0.4, 1],
      [0.45, 0.7],
      [0, 0.7],
    ]),
  ),
  card: outline(card, 0.1),
  "mxgraph.flowchart.card": outline(card, 0.1),
  note: outline(note, 0.1),
  document: outline(documentShape, 0.1),
  "mxgraph.flowchart.document": outline(documentShape, 0.1),
  cylinder: outline(cylinder, 0.1),
  cylinder3: outline(cylinder, 0.1),
  datastore: outline(cylinder, 0.1),
  "mxgraph.flowchart.database": outline(cylinder, 0.1),
  "mxgraph.flowchart.delay": outline(delay, 0.1),
  delay: outline(delay, 0.1),
  display: outline(display, 0.15),
  isoRectangle: DIAMOND,
  startState: ELLIPSE,
  "mxgraph.basic.patternFillRect": RECTANGLE,
  "mxgraph.flowchart.display": outline(display, 0.15),
};

/** Libraries of plain geometric shapes: an unknown name there is drawn as a
 * rectangle; an unknown name anywhere else under `mxgraph.` is an icon. */
const GENERIC_LIBRARIES =
  /^mxgraph\.(basic|flowchart|bpmn|general|er|uml|sysml|lean_mapping|archimate3?)\./;

export const shapeMapping = (name: string): ShapeMapping | "icon" => {
  const known = Object.hasOwn(SHAPES, name) ? SHAPES[name] : undefined;
  if (known) {
    return known;
  }
  const draw = outlineOf(name);
  if (draw) {
    return outline(draw);
  }
  if (name.startsWith("mxgraph.") && !GENERIC_LIBRARIES.test(name)) {
    return "icon";
  }
  return { kind: "container", type: "rectangle", approximated: true };
};

/** draw.io's `direction` and flips, applied to points inside the shape's own box. */
export const orient = (
  points: Point[],
  width: number,
  height: number,
  style: DrawioStyle,
): Point[] => {
  const direction = style.direction;
  const flipH = style.flipH === "1";
  const flipV = style.flipV === "1";
  if (
    !width ||
    !height ||
    (!flipH && !flipV && (!direction || direction === "east"))
  ) {
    return points;
  }
  // a shape turned north or south was drawn in the box turned the same way
  const turned = direction === "north" || direction === "south";
  return points.map(([px, py]) => {
    let x = px / (turned ? height : width);
    let y = py / (turned ? width : height);
    if (direction === "south") {
      [x, y] = [1 - y, x];
    } else if (direction === "north") {
      [x, y] = [y, 1 - x];
    } else if (direction === "west") {
      [x, y] = [1 - x, 1 - y];
    }
    if (flipH) {
      x = 1 - x;
    }
    if (flipV) {
      y = 1 - y;
    }
    return [x * width, y * height];
  });
};
