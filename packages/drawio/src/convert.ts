import { DrawioImportError } from "./decode";
import {
  iconNameOf,
  iconTitle,
  lucideIconFor,
  lucideSvgDataUrl,
} from "./icons";
import {
  orient,
  shapeMapping,
  type ContainerKind,
  type ShapeMapping,
} from "./shapes";
import {
  BLACK,
  isLight,
  mapColor,
  parseStyle,
  styleFlag,
  styleNumber,
  TRANSPARENT,
  type DrawioStyle,
} from "./style";
import { fitText, labelToText, layoutText, type MeasureText } from "./text";

type Point = { x: number; y: number };
type Bounds = Point & { width: number; height: number };

/** An element for `convertToExcalidrawElements`, kept loose so the same output
 * feeds the editor package in the browser and `@excalidraw/element` on the server. */
export type DrawioSkeleton = {
  type: string;
  id: string;
  x: number;
  y: number;
} & Record<string, unknown>;

export type DrawioFile = {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
};

/** An arrow end the skeleton pass can't bind (it only binds rectangles,
 * ellipses and diamonds), attached after it by `applyDrawioBindings`. */
export type DrawioBinding = {
  arrowId: string;
  end: "start" | "end";
  elementId: string;
  fixedPoint: [number, number];
};

export type DrawioReport = {
  shapes: number;
  /** drawn as the nearest Excalidraw shape (rectangle or ellipse) */
  approximated: number;
  outlines: number;
  /** vendor icons shown as a Lucide icon */
  icons: number;
  /** vendor icons or external images shown as a labelled box */
  placeholders: number;
  images: number;
  texts: number;
  arrows: number;
  /** hand-dragged bends dropped from elbow arrows */
  droppedWaypoints: number;
  /** arrow ends left unattached (outline shapes, groups, other arrows) */
  unboundEnds: number;
  shrunkText: number;
  overflowingText: number;
  /** hidden layers and cells, and cells this importer can't draw */
  skipped: number;
};

export type DrawioConversion = {
  skeleton: DrawioSkeleton[];
  files: Record<string, DrawioFile>;
  bindings: DrawioBinding[];
  report: DrawioReport;
};

type Cell = {
  id: string;
  value: string;
  style: DrawioStyle;
  vertex: boolean;
  edge: boolean;
  parent: string | null;
  source: string | null;
  target: string | null;
  hidden: boolean;
  collapsed: boolean;
  link: string | null;
  geometry: Geometry;
};

type Geometry = Bounds & {
  relative: boolean;
  points: Point[];
  sourcePoint: Point | null;
  targetPoint: Point | null;
  /** where a shape on an edge sits, from its point along the edge */
  offset: Point | null;
};

/** How an arrow can end on an element drawn for a cell. */
type Target = {
  elementId: string;
  /** the box draw.io's anchors are relative to */
  bounds: Bounds;
  type: ContainerKind | "text" | "image" | "other";
  /** the bound element's own box, when it differs from `bounds` (a swimlane's body) */
  bindBounds?: Bounds;
  /** a swimlane's header, which takes the arrows that end on it */
  header?: { elementId: string; region: Bounds };
};

const MAX_CELLS = 20_000;
const FONT_FAMILY_EXCALIFONT = 5;
const FONT_FAMILY_CODE = 8;
const ROUNDNESS_PROPORTIONAL = 2;
const ROUNDNESS_ADAPTIVE = 3;
const BOUND_TEXT_PADDING = 5;
const LABEL_SPACING = 2;
const DEFAULT_FONT_SIZE = 12;
const DEFAULT_SWIMLANE_HEADER = 23;
const PLACEHOLDER_STROKE = "#868e96";
const ALIGN_RATIO = { left: 0, center: 0.5, right: 1 } as const;
const ISO_CONNECTOR =
  /^mxgraph\.aws3d\.(arrow(?:SE|SW|NE|NW)|dashedArrowlessEdge|dashedEdge|dashedEdgeDouble|flatEdge|flatDoubleEdge|arrowlessEdge)$/;

/** A skeleton's left edge: a text's x is the anchor its alignment names. */
const leftOf = (element: DrawioSkeleton) =>
  element.type === "text"
    ? element.x -
      Number(element.width ?? 0) *
        ALIGN_RATIO[(element.textAlign as keyof typeof ALIGN_RATIO) ?? "left"]
    : element.x;
/** an icon placeholder is small, its title may go below the usual minimum */
const PLACEHOLDER_MIN_FONT_SIZE = 8;

const ELBOW_EDGE_STYLES = new Set([
  "orthogonalEdgeStyle",
  "elbowEdgeStyle",
  "entityRelationEdgeStyle",
  "isometricEdgeStyle",
  "segmentEdgeStyle",
]);

const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);
const MAX_IMAGE_BASE64 = 6 * 1024 * 1024;

const childElements = (node: Element) =>
  Array.from(node.childNodes).filter(
    (child): child is Element => child.nodeType === 1,
  );

const numberAttr = (node: Element | undefined, name: string) => {
  const value = Number.parseFloat(node?.getAttribute(name) ?? "");
  return Number.isFinite(value) ? value : 0;
};

const pointOf = (node: Element): Point => ({
  x: numberAttr(node, "x"),
  y: numberAttr(node, "y"),
});

const readGeometry = (cell: Element): Geometry => {
  const node = childElements(cell).find(
    (child) => child.nodeName === "mxGeometry",
  );
  const children = node ? childElements(node) : [];
  const named = (as: string) =>
    children.find(
      (child) =>
        child.nodeName === "mxPoint" && child.getAttribute("as") === as,
    );
  const points = children.find(
    (child) =>
      child.nodeName === "Array" && child.getAttribute("as") === "points",
  );
  const source = named("sourcePoint");
  const target = named("targetPoint");
  const offset = named("offset");
  return {
    x: numberAttr(node, "x"),
    y: numberAttr(node, "y"),
    width: numberAttr(node, "width"),
    height: numberAttr(node, "height"),
    relative: node?.getAttribute("relative") === "1",
    points: points
      ? childElements(points)
          .filter((p) => p.nodeName === "mxPoint")
          .map(pointOf)
      : [],
    sourcePoint: source ? pointOf(source) : null,
    targetPoint: target ? pointOf(target) : null,
    offset: offset ? pointOf(offset) : null,
  };
};

const pad = (value: number) => String(value).padStart(2, "0");
const hours12 = (date: Date) => date.getHours() % 12 || 12;

/** draw.io's date format tokens (`mm` is the month, `MM` the minutes). */
const DATE_TOKENS: Record<string, (date: Date) => string> = {
  dddd: (date) => date.toLocaleString("en-US", { weekday: "long" }),
  ddd: (date) => date.toLocaleString("en-US", { weekday: "short" }),
  dd: (date) => pad(date.getDate()),
  d: (date) => String(date.getDate()),
  mmmm: (date) => date.toLocaleString("en-US", { month: "long" }),
  mmm: (date) => date.toLocaleString("en-US", { month: "short" }),
  mm: (date) => pad(date.getMonth() + 1),
  m: (date) => String(date.getMonth() + 1),
  yyyy: (date) => String(date.getFullYear()),
  yy: (date) => pad(date.getFullYear() % 100),
  HH: (date) => pad(date.getHours()),
  H: (date) => String(date.getHours()),
  hh: (date) => pad(hours12(date)),
  h: (date) => String(hours12(date)),
  MM: (date) => pad(date.getMinutes()),
  M: (date) => String(date.getMinutes()),
  ss: (date) => pad(date.getSeconds()),
  s: (date) => String(date.getSeconds()),
  TT: (date) => (date.getHours() < 12 ? "AM" : "PM"),
  tt: (date) => (date.getHours() < 12 ? "am" : "pm"),
};

/** `%name%` placeholders in a `UserObject` label, filled from its attributes;
 * `%date{…}%` is the import's date. */
const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const fillPlaceholders = (label: string, wrapper: Element, html: boolean) =>
  label
    .replace(/%date\{([^}]*)\}%/g, (_, format: string) => {
      const now = new Date();
      return format.replace(
        /dddd|ddd|dd|d|mmmm|mmm|mm|m|yyyy|yy|HH|H|hh|h|MM|M|ss|s|TT|tt/g,
        (token) => DATE_TOKENS[token]!(now),
      );
    })
    .replace(/%([\w-]+)%/g, (match, name: string) => {
      const value = wrapper.getAttribute(name);
      return value === null ? match : html ? escapeHtml(value) : value;
    });

const safeLink = (link: string | null) => {
  if (!link) {
    return null;
  }
  try {
    const url = new URL(link);
    return url.protocol === "https:" ||
      url.protocol === "http:" ||
      url.protocol === "mailto:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
};

const largestFontSize = (html: string) => {
  const sizes = [...html.matchAll(/font-size:\s*([\d.]+)px/gi)].map((match) =>
    Number.parseFloat(match[1]!),
  );
  return sizes.length ? Math.max(...sizes) : null;
};

const readCells = (model: Element): Cell[] => {
  const root = childElements(model).find((child) => child.nodeName === "root");
  const nodes = root ? childElements(root) : [];
  if (nodes.length > MAX_CELLS) {
    throw new DrawioImportError(
      "too-large",
      "The diagram has too many shapes to import.",
    );
  }
  return nodes.flatMap((node, index): Cell[] => {
    const cell =
      node.nodeName === "mxCell"
        ? node
        : childElements(node).find((child) => child.nodeName === "mxCell");
    if (!cell) {
      return [];
    }
    const wrapper = cell === node ? null : node;
    const style = parseStyle(cell.getAttribute("style"));
    const label = wrapper
      ? wrapper.getAttribute("label") ?? ""
      : cell.getAttribute("value") ?? "";
    // an HTML label sets its size inline (a title's 28px), over the style's
    const inlineSize = style.html === "1" ? largestFontSize(label) : null;
    if (inlineSize) {
      style.fontSize = String(inlineSize);
    }
    return [
      {
        // draw.io gives every cell an id, hand-written XML may not
        id: (wrapper ?? cell).getAttribute("id") || `drawio-cell-${index}`,
        value:
          wrapper &&
          (wrapper.getAttribute("placeholders") === "1" ||
            style.placeholders === "1")
            ? fillPlaceholders(label, wrapper, style.html === "1")
            : label,
        style,
        vertex: cell.getAttribute("vertex") === "1",
        edge: cell.getAttribute("edge") === "1",
        parent: cell.getAttribute("parent"),
        source: cell.getAttribute("source"),
        target: cell.getAttribute("target"),
        hidden: cell.getAttribute("visible") === "0",
        collapsed: cell.getAttribute("collapsed") === "1",
        link: safeLink(wrapper?.getAttribute("link") ?? null),
        geometry: readGeometry(cell),
      },
    ];
  });
};

const shapeNameOf = (style: DrawioStyle) => style.shape ?? style.base ?? "";

const angleOf = (style: DrawioStyle) => {
  const degrees = styleNumber(style, "rotation", 0);
  const radians = ((degrees % 360) + 360) % 360;
  return (radians * Math.PI) / 180;
};

const strokeStyleOf = (style: DrawioStyle) => {
  if (!styleFlag(style, "dashed")) {
    return "solid";
  }
  const first = Number.parseFloat(
    (style.dashPattern ?? "").split(" ")[0] ?? "",
  );
  return Number.isFinite(first) && first <= 2 ? "dotted" : "dashed";
};

const strokeWidthOf = (style: DrawioStyle) =>
  styleNumber(style, "strokeWidth", 1) >= 3 ? 4 : 2;

const opacityOf = (style: DrawioStyle) =>
  Math.round(Math.min(100, Math.max(0, styleNumber(style, "opacity", 100))));

const fontSizeOf = (style: DrawioStyle) =>
  styleNumber(style, "fontSize", DEFAULT_FONT_SIZE);

const textAlignOf = (style: DrawioStyle) => {
  const align = style.align;
  return align === "left" || align === "right" ? align : "center";
};

const verticalAlignOf = (style: DrawioStyle) => {
  const align = style.verticalAlign;
  return align === "top" || align === "bottom" ? align : "middle";
};

const center = (bounds: Bounds): Point => ({
  x: bounds.x + bounds.width / 2,
  y: bounds.y + bounds.height / 2,
});

const inset = (bounds: Bounds, by: number): Bounds => ({
  x: bounds.x + by,
  y: bounds.y + by,
  width: Math.max(1, bounds.width - by * 2),
  height: Math.max(1, bounds.height - by * 2),
});

/** The text box Excalidraw gives a bound label (`getBoundTextMaxWidth/Height`). */
const boundTextBox = (type: ContainerKind, bounds: Bounds) => {
  const factor =
    type === "ellipse" ? Math.SQRT2 / 2 : type === "diamond" ? 0.5 : 1;
  return {
    width: Math.max(
      1,
      Math.round(bounds.width * factor) - BOUND_TEXT_PADDING * 2,
    ),
    height: Math.max(
      1,
      Math.round(bounds.height * factor) - BOUND_TEXT_PADDING * 2,
    ),
  };
};

/** Where draw.io draws a label: the shape's own box, or one box-size beside it. */
const labelBoxOf = (bounds: Bounds, style: DrawioStyle) => {
  const horizontal = style.labelPosition;
  const vertical = style.verticalLabelPosition;
  return {
    outside:
      horizontal === "left" ||
      horizontal === "right" ||
      vertical === "top" ||
      vertical === "bottom",
    box: {
      x:
        horizontal === "left"
          ? bounds.x - bounds.width
          : horizontal === "right"
          ? bounds.x + bounds.width
          : bounds.x,
      y:
        vertical === "top"
          ? bounds.y - bounds.height
          : vertical === "bottom"
          ? bounds.y + bounds.height
          : bounds.y,
      width: bounds.width,
      height: bounds.height,
    },
  };
};

/** The point where a line from the shape's centre toward `toward` leaves its outline. */
const perimeterPoint = (
  bounds: Bounds,
  type: Target["type"],
  toward: Point,
): Point => {
  const c = center(bounds);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (!dx && !dy) {
    return c;
  }
  const hw = bounds.width / 2 || 1;
  const hh = bounds.height / 2 || 1;
  const t =
    type === "ellipse"
      ? 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2)
      : type === "diamond"
      ? 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh)
      : 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh);
  return { x: c.x + dx * t, y: c.y + dy * t };
};

type Side = "left" | "right" | "top" | "bottom";

/** The midpoint of the side facing `toward`, where draw.io starts an orthogonal edge. */
const facingSide = (
  bounds: Bounds,
  toward: Point,
  horizontalOnly: boolean,
): Side => {
  const c = center(bounds);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  // past the box sideways → a side; past it vertically → top or bottom; both →
  // the longer way. Comparing against the box's own size instead would send
  // every edge of a thin table row out of its top or bottom.
  const beyondX = toward.x < bounds.x || toward.x > bounds.x + bounds.width;
  const beyondY = toward.y < bounds.y || toward.y > bounds.y + bounds.height;
  const horizontal =
    horizontalOnly ||
    (beyondX && !beyondY) ||
    (beyondX === beyondY &&
      (beyondX
        ? Math.abs(dx) >= Math.abs(dy)
        : Math.abs(dx) / (bounds.width || 1) >=
          Math.abs(dy) / (bounds.height || 1)));
  return horizontal ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
};

const sideMidpoint = (bounds: Bounds, side: Side): Point => {
  const c = center(bounds);
  return side === "left"
    ? { x: bounds.x, y: c.y }
    : side === "right"
    ? { x: bounds.x + bounds.width, y: c.y }
    : side === "top"
    ? { x: c.x, y: bounds.y }
    : { x: c.x, y: bounds.y + bounds.height };
};

const sideOfPoint = (bounds: Bounds, point: Point): Side => {
  const distances: [Side, number][] = [
    ["left", Math.abs(point.x - bounds.x)],
    ["right", Math.abs(point.x - bounds.x - bounds.width)],
    ["top", Math.abs(point.y - bounds.y)],
    ["bottom", Math.abs(point.y - bounds.y - bounds.height)],
  ];
  return distances.reduce((best, next) => (next[1] < best[1] ? next : best))[0];
};

const isHorizontal = (side: Side | null) => side === "left" || side === "right";

/** A right-angled route for elbow arrows the editor won't route itself. */
const orthogonalRoute = (
  start: Point,
  startSide: Side | null,
  end: Point,
  endSide: Side | null,
): Point[] => {
  const horizontalStart = startSide
    ? isHorizontal(startSide)
    : Math.abs(end.x - start.x) >= Math.abs(end.y - start.y);
  const horizontalEnd = endSide ? isHorizontal(endSide) : horizontalStart;
  let route: Point[];
  if (horizontalStart && horizontalEnd) {
    const mid = (start.x + end.x) / 2;
    route = [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end];
  } else if (!horizontalStart && !horizontalEnd) {
    const mid = (start.y + end.y) / 2;
    route = [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end];
  } else if (horizontalStart) {
    route = [start, { x: end.x, y: start.y }, end];
  } else {
    route = [start, { x: start.x, y: end.y }, end];
  }
  return route.filter(
    (point, index) =>
      index === 0 ||
      Math.abs(point.x - route[index - 1]!.x) > 0.5 ||
      Math.abs(point.y - route[index - 1]!.y) > 0.5,
  );
};

const ARROWHEADS: Record<
  string,
  [filled: string | null, outline: string | null]
> = {
  none: [null, null],
  classic: ["arrow", "arrow"],
  classicThin: ["arrow", "arrow"],
  open: ["arrow", "arrow"],
  openThin: ["arrow", "arrow"],
  openAsync: ["arrow", "arrow"],
  async: ["arrow", "arrow"],
  block: ["triangle", "triangle_outline"],
  blockThin: ["triangle", "triangle_outline"],
  doubleBlock: ["triangle", "triangle_outline"],
  oval: ["circle", "circle_outline"],
  circle: ["circle", "circle_outline"],
  circlePlus: ["circle_outline", "circle_outline"],
  diamond: ["diamond", "diamond_outline"],
  diamondThin: ["diamond", "diamond_outline"],
  dash: ["bar", "bar"],
  cross: ["bar", "bar"],
  box: ["bar", "bar"],
  halfCircle: ["circle_outline", "circle_outline"],
  ERone: ["cardinality_one", "cardinality_one"],
  ERmandOne: ["cardinality_exactly_one", "cardinality_exactly_one"],
  ERmany: ["cardinality_many", "cardinality_many"],
  ERoneToMany: ["cardinality_one_or_many", "cardinality_one_or_many"],
  ERzeroToOne: ["cardinality_zero_or_one", "cardinality_zero_or_one"],
  ERzeroToMany: ["cardinality_zero_or_many", "cardinality_zero_or_many"],
};

const arrowheadOf = (style: DrawioStyle, end: "start" | "end") => {
  // a link (draw.io's double line) has no arrowheads unless the style sets one
  const name =
    style[`${end}Arrow`] ??
    (end === "end" && style.shape !== "link" ? "classic" : "none");
  const [filled, outline] = (Object.hasOwn(ARROWHEADS, name)
    ? ARROWHEADS[name]
    : undefined) ?? ["arrow", "arrow"];
  return styleFlag(style, `${end}Fill`, true) ? filled : outline;
};

const hashOf = (text: string) => {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(36);
};

/** `image=data:image/png,iVBOR…` (draw.io leaves out `;base64` because `;`
 * separates style entries) → a data URL, if it's an image we accept. */
const dataUrlOf = (image: string) => {
  const match = image.match(/^data:([\w/+.-]+)(;base64)?,(.*)$/s);
  if (
    !match ||
    !IMAGE_MIME_TYPES.has(match[1]!) ||
    match[3]!.length > MAX_IMAGE_BASE64
  ) {
    return null;
  }
  const [, mimeType, base64, data] = match;
  if (!base64 && /^\s*%3C/i.test(data!)) {
    // URL-encoded SVG: base64 it, as the editor's files are
    try {
      const bytes = new TextEncoder().encode(decodeURIComponent(data!));
      return {
        mimeType: mimeType!,
        dataURL: `data:${mimeType};base64,${btoa(
          Array.from(bytes, (b) => String.fromCharCode(b)).join(""),
        )}`,
      };
    } catch {
      return null;
    }
  }
  if (mimeType === "image/svg+xml" && data!.trimStart().startsWith("<")) {
    return null;
  }
  return {
    mimeType: mimeType!,
    dataURL: `data:${mimeType};base64,${data!.replace(/\s+/g, "")}`,
  };
};

const emptyReport = (): DrawioReport => ({
  shapes: 0,
  approximated: 0,
  outlines: 0,
  icons: 0,
  placeholders: 0,
  images: 0,
  texts: 0,
  arrows: 0,
  droppedWaypoints: 0,
  unboundEnds: 0,
  shrunkText: 0,
  overflowingText: 0,
  skipped: 0,
});

/**
 * One draw.io page (`<mxGraphModel>`) as Excalidraw element skeletons, in
 * draw.io's exact layout and Excalidraw's look: hand-drawn strokes, Excalifont,
 * Excalidraw's palette. Pure, so it runs in the browser and on the server.
 */
const CODE_SHAPES = new Set([
  "component",
  "module",
  "providedRequiredInterface",
  "requiredInterface",
  "lollipop",
  "associativeEntity",
  "folder",
  "startState",
  "endState",
]);
/** Crow's feet, UML aggregation and composition diamonds, interface sockets. */
const CODE_ENDS = /^(ER|diamondThin|halfCircle|circlePlus)/;
const ROW_SHAPES = new Set(["text", "edgeLabel", "label", "line"]);
const CODE_SHARE = 0.25;

const isCodeCell = (cell: Cell, isStackOfRows: boolean) => {
  const shape = shapeNameOf(cell.style);
  const ends = [cell.style.startArrow, cell.style.endArrow];
  const text = labelToText(cell.value, cell.style.html === "1");
  return (
    (shape.startsWith("uml") && shape !== "umlActor") ||
    shape.startsWith("mxgraph.er.") ||
    CODE_SHAPES.has(shape) ||
    isStackOfRows ||
    cell.style.edgeStyle === "sequenceEdgeStyle" ||
    !!cell.style.targetShapes?.includes("umlLifeline") ||
    ends.some((end) => end && CODE_ENDS.test(end)) ||
    (cell.style.html === "1" && /<hr\b/i.test(cell.value)) ||
    /«|<</.test(text) ||
    text
      .split("\n")
      .some(
        (line) =>
          /^[+\-#~] ?\w+\s*[(:]/.test(line) ||
          /^(PK|FK)\d*(,\s*(PK|FK)\d*)*(\s|$)/.test(line),
      )
  );
};

/** A class or table counts once with its rows; free text doesn't count. */
const childrenByParent = (cells: Cell[]) => {
  const childrenOf = new Map<string, Cell[]>();
  for (const cell of cells) {
    if (cell.parent) {
      const siblings = childrenOf.get(cell.parent);
      if (siblings) {
        siblings.push(cell);
      } else {
        childrenOf.set(cell.parent, [cell]);
      }
    }
  }
  return childrenOf;
};

const isCodeDiagram = (
  cells: Cell[],
  byId: Map<string, Cell>,
  childrenOf: Map<string, Cell[]>,
) => {
  const topOf = (cell: Cell) => {
    let at = cell;
    for (
      let parent = byId.get(at.parent ?? "");
      parent?.vertex || parent?.edge;

    ) {
      at = parent;
      parent = byId.get(at.parent ?? "");
    }
    return at;
  };
  const code = new Map<string, boolean>();
  for (const cell of cells) {
    if (!cell.vertex && !cell.edge) {
      continue;
    }
    const top = topOf(cell);
    const children = childrenOf.get(cell.id) ?? [];
    const isStackOfRows =
      cell.style.childLayout === "stackLayout" &&
      children.length > 0 &&
      children.every(
        (child) =>
          ROW_SHAPES.has(shapeNameOf(child.style)) ||
          child.style.strokeColor === "none",
      );
    code.set(
      top.id,
      (code.get(top.id) ?? false) || isCodeCell(cell, isStackOfRows),
    );
  }
  let shapes = 0;
  let codeShapes = 0;
  for (const [id, isCode] of code) {
    const shape = shapeNameOf(byId.get(id)!.style);
    if (isCode || (shape !== "text" && shape !== "edgeLabel")) {
      shapes++;
      codeShapes += isCode ? 1 : 0;
    }
  }
  return codeShapes > 0 && codeShapes >= shapes * CODE_SHARE;
};

export const convertDrawioPage = (
  model: Element,
  measureFont: MeasureText,
  now = Date.now(),
): DrawioConversion => {
  const cells = readCells(model);
  const byId = new Map(cells.map((cell) => [cell.id, cell]));
  const firstChildOf = new Map<string, string>();
  for (const cell of cells) {
    if (cell.vertex && cell.parent && !firstChildOf.has(cell.parent)) {
      firstChildOf.set(cell.parent, cell.id);
    }
  }
  // a cell that is its own ancestor (a broken file) loses its parent
  const acyclic = new Set<string>();
  for (const cell of cells) {
    const seen = new Set<string>();
    for (
      let at: Cell | undefined = cell;
      at?.parent && !acyclic.has(at.id);
      at = byId.get(at.parent)
    ) {
      if (seen.has(at.id)) {
        at.parent = null;
        break;
      }
      seen.add(at.id);
    }
    for (const id of seen) {
      acyclic.add(id);
    }
  }
  const childrenOf = childrenByParent(cells);
  const code = isCodeDiagram(cells, byId, childrenOf);
  const fontFamily = code ? FONT_FAMILY_CODE : FONT_FAMILY_EXCALIFONT;
  const measure: MeasureText = (line, fontSize) =>
    measureFont(line, fontSize, code ? "Comic Shanns" : "Excalifont");
  const report = emptyReport();
  const skeleton: DrawioSkeleton[] = [];
  const arrows: DrawioSkeleton[] = [];
  const files: Record<string, DrawioFile> = {};
  const bindings: DrawioBinding[] = [];
  const targets = new Map<string, Target>();

  const parentOf = (cell: Cell) =>
    cell.parent ? byId.get(cell.parent) : undefined;
  /** A cell's stroke colour, following `strokeColor=inherit` up its parents. */
  const strokeColorOf = (cell: Cell): string | undefined => {
    let at: Cell | undefined = cell;
    while (at && at.style.strokeColor === "inherit") {
      at = parentOf(at);
    }
    return at?.style.strokeColor;
  };
  const isLayer = (cell: Cell) =>
    !cell.vertex && !cell.edge && !!cell.parent && !parentOf(cell)?.parent;

  const hiddenMemo = new Map<string, boolean>();
  const isHidden = (cell: Cell | undefined): boolean => {
    if (!cell) {
      return false;
    }
    const memo = hiddenMemo.get(cell.id);
    if (memo !== undefined) {
      return memo;
    }
    const parent = parentOf(cell);
    const hidden =
      cell.hidden ||
      (!!parent && parent.vertex && parent.collapsed) ||
      isHidden(parent);
    hiddenMemo.set(cell.id, hidden);
    return hidden;
  };

  const boundsMemo = new Map<string, Bounds>();
  const boundsOf = (cell: Cell): Bounds => {
    const memo = boundsMemo.get(cell.id);
    if (memo) {
      return memo;
    }
    const parent = parentOf(cell);
    const g = cell.geometry;
    let bounds: Bounds;
    if (parent?.vertex) {
      const p = boundsOf(parent);
      bounds = g.relative
        ? {
            x: p.x + g.x * p.width + (g.offset?.x ?? 0),
            y: p.y + g.y * p.height + (g.offset?.y ?? 0),
            width: g.width,
            height: g.height,
          }
        : { x: p.x + g.x, y: p.y + g.y, width: g.width, height: g.height };
    } else {
      bounds = { x: g.x, y: g.y, width: g.width, height: g.height };
    }
    boundsMemo.set(cell.id, bounds);
    return bounds;
  };

  const originOf = (cell: Cell | undefined): Point =>
    cell?.vertex ? boundsOf(cell) : { x: 0, y: 0 };

  /** Groups enclosing a cell, innermost first: draw.io groups, tables, stacks of rows. */
  const groupIdsOf = (cell: Cell) => {
    const ids: string[] = [];
    for (
      let child = cell, parent = parentOf(cell);
      parent?.vertex;
      child = parent, parent = parentOf(parent)
    ) {
      if (
        parent.style.base === "group" ||
        shapeNameOf(parent.style) === "table" ||
        (parent.style.childLayout === "stackLayout" &&
          shapeNameOf(child.style) !== "swimlane")
      ) {
        ids.push(`g-${parent.id}`);
      }
    }
    return ids;
  };

  const elementId = (cell: Cell, suffix = "") => `${cell.id}${suffix}`;

  const strokeProps = (style: DrawioStyle) => ({
    strokeColor: mapColor(style.strokeColor, "stroke"),
    strokeWidth: strokeWidthOf(style),
    strokeStyle: strokeStyleOf(style),
    roughness: code ? 0 : 1,
    opacity: opacityOf(style),
  });

  const shapeProps = (style: DrawioStyle) => ({
    ...strokeProps(style),
    backgroundColor: mapColor(style.fillColor, "fill"),
    fillStyle: "solid",
    angle: angleOf(style),
  });

  /** A label overflows when it runs past `room`, the box with its padding. */
  const countFit = (
    fit: { shrunk: boolean; width: number; height: number },
    room: { width: number; height: number },
  ) => {
    report.shrunkText += fit.shrunk ? 1 : 0;
    report.overflowingText +=
      fit.width > room.width + 0.5 || fit.height > room.height + 0.5 ? 1 : 0;
  };

  /** Free text laid out in a box the way draw.io aligns a label in it. */
  const textIn = (
    id: string,
    text: string,
    box: Bounds,
    style: DrawioStyle,
    groupIds: string[],
    options: { fit: boolean; wrap?: boolean; angle?: number },
  ): DrawioSkeleton => {
    // draw.io wraps a label inside its shape; one beside a shape or on an edge
    // runs on, however narrow the shape is
    const wrap = options.wrap ?? (options.fit && style.whiteSpace === "wrap");
    const fontSize = fontSizeOf(style);
    const inner = inset(box, LABEL_SPACING);
    const laid = options.fit
      ? fitText(text, inner, fontSize, wrap, measure)
      : layoutText(text, fontSize, measure, wrap ? inner.width : undefined);
    if (options.fit) {
      countFit(laid as ReturnType<typeof fitText>, box);
    }
    const textAlign = textAlignOf(style);
    const verticalAlign = verticalAlignOf(style);
    const left =
      textAlign === "left"
        ? inner.x
        : textAlign === "right"
        ? inner.x + inner.width - laid.width
        : inner.x + (inner.width - laid.width) / 2;
    return {
      type: "text",
      id,
      // the editor reads a text's x as its alignment anchor, not its left edge
      x: left + laid.width * ALIGN_RATIO[textAlign],
      y:
        verticalAlign === "top"
          ? inner.y
          : verticalAlign === "bottom"
          ? inner.y + inner.height - laid.height
          : inner.y + (inner.height - laid.height) / 2,
      width: laid.width,
      height: laid.height,
      text: laid.lines.join("\n"),
      fontSize: laid.fontSize,
      fontFamily,
      textAlign,
      verticalAlign: "top",
      strokeColor: mapColor(style.fontColor, "text"),
      opacity: opacityOf(style),
      angle: options.angle ?? 0,
      groupIds,
    };
  };

  /** A rectangle, ellipse or diamond, with its label bound inside it or, when
   * draw.io puts the label beside the shape, free text grouped with it. */
  const addContainer = (
    cell: Cell,
    bounds: Bounds,
    type: ContainerKind,
    text: string,
    groupIds: string[],
    overrides: Record<string, unknown> = {},
    idSuffix = "",
    minFontSize?: number,
  ) => {
    const { outside, box } = labelBoxOf(bounds, cell.style);
    const id = elementId(cell, idSuffix);
    let label: Record<string, unknown> | undefined;
    // a word longer than the shape is wide, even at the smallest size: draw.io
    // lets it run over the edge where Excalidraw would break it, so it stays free text
    let free = false;
    if (text && !outside) {
      const textBox = boundTextBox(type, bounds);
      const fit = fitText(
        text,
        textBox,
        fontSizeOf(cell.style),
        true,
        measure,
        minFontSize,
      );
      free = !text
        .split(/\s+/)
        .every((word) => measure(word, fit.fontSize) <= textBox.width + 0.5);
    }
    const ownGroup =
      (outside || free) && text
        ? [`g-${cell.id}${idSuffix}`, ...groupIds]
        : groupIds;
    if (text && !outside && !free) {
      const textBox = boundTextBox(type, bounds);
      const fit = fitText(
        text,
        textBox,
        fontSizeOf(cell.style),
        true,
        measure,
        minFontSize,
      );
      countFit(fit, {
        width: textBox.width + BOUND_TEXT_PADDING * 2,
        height: textBox.height + BOUND_TEXT_PADDING * 2,
      });
      label = {
        text,
        fontSize: fit.fontSize,
        fontFamily,
        textAlign: textAlignOf(cell.style),
        verticalAlign: verticalAlignOf(cell.style),
        strokeColor: mapColor(cell.style.fontColor, "text"),
      };
    }
    const rounded =
      styleFlag(cell.style, "rounded") || overrides.rounded === true;
    delete overrides.rounded;
    skeleton.push({
      type,
      id,
      ...bounds,
      ...shapeProps(cell.style),
      roundness:
        type === "rectangle" && rounded
          ? { type: ROUNDNESS_ADAPTIVE }
          : type === "rectangle"
          ? null
          : { type: ROUNDNESS_PROPORTIONAL },
      groupIds: ownGroup,
      link: cell.link,
      ...(label ? { label } : {}),
      ...overrides,
    });
    if (text && outside) {
      skeleton.push(
        textIn(`${id}-label`, text, box, cell.style, ownGroup, { fit: false }),
      );
    } else if (text && free) {
      skeleton.push(
        textIn(`${id}-label`, text, bounds, cell.style, ownGroup, {
          fit: true,
        }),
      );
    }
    targets.set(cell.id, { elementId: id, bounds, type });
    return id;
  };

  const addLine = (
    id: string,
    points: Point[],
    style: DrawioStyle,
    groupIds: string[],
    extra: Record<string, unknown> = {},
  ) => {
    const [first] = points;
    if (!first) {
      return;
    }
    skeleton.push({
      type: "line",
      id,
      x: first.x,
      y: first.y,
      points: points.map((p) => [p.x - first.x, p.y - first.y]),
      ...strokeProps(style),
      backgroundColor: TRANSPARENT,
      roundness: null,
      groupIds,
      ...extra,
    });
  };

  /** Borders of a table row or cell, drawn as lines where draw.io's
   * `top/left/bottom/right` flags say so. */
  const addBorders = (
    cell: Cell,
    bounds: Bounds,
    groupIds: string[],
    drawnByDefault: boolean,
  ) => {
    if (cell.style.strokeColor === "none") {
      return;
    }
    const { x, y, width, height } = bounds;
    const sides: [string, Point, Point][] = [
      ["top", { x, y }, { x: x + width, y }],
      ["right", { x: x + width, y }, { x: x + width, y: y + height }],
      ["bottom", { x, y: y + height }, { x: x + width, y: y + height }],
      ["left", { x, y }, { x, y: y + height }],
    ];
    for (const [side, from, to] of sides) {
      if (styleFlag(cell.style, side, drawnByDefault)) {
        addLine(elementId(cell, `-${side}`), [from, to], cell.style, groupIds);
      }
    }
  };

  const addHeaderContainer = (
    cell: Cell,
    bounds: Bounds,
    text: string,
    groupIds: string[],
    headerSize: number,
  ) => {
    const own = [`g-${cell.id}`, ...groupIds];
    const horizontal = cell.style.horizontal !== "0";
    const size = Math.min(
      headerSize,
      horizontal ? bounds.height : bounds.width,
    );
    const body: Bounds = horizontal
      ? {
          x: bounds.x,
          y: bounds.y + size,
          width: bounds.width,
          height: bounds.height - size,
        }
      : {
          x: bounds.x + size,
          y: bounds.y,
          width: bounds.width - size,
          height: bounds.height,
        };
    const bodyFill = mapColor(cell.style.swimlaneFillColor, "fill");
    const headerId = `${cell.id}-header`;
    if (size > 0) {
      const header: Bounds = horizontal
        ? { x: bounds.x, y: bounds.y, width: bounds.width, height: size }
        : // a vertical header is a horizontal one turned a quarter left
          {
            x: bounds.x + size / 2 - bounds.height / 2,
            y: bounds.y + bounds.height / 2 - size / 2,
            width: bounds.height,
            height: size,
          };
      addContainer(
        cell,
        header,
        "rectangle",
        text,
        own,
        horizontal ? {} : { angle: (3 * Math.PI) / 2 },
        "-header",
      );
    }
    if (body.width > 0 && body.height > 0) {
      skeleton.push({
        type: "rectangle",
        id: elementId(cell),
        ...body,
        ...shapeProps(cell.style),
        backgroundColor: bodyFill,
        roundness: null,
        groupIds: own,
        link: cell.link,
      });
      const headerRegion: Bounds = horizontal
        ? { x: bounds.x, y: bounds.y, width: bounds.width, height: size }
        : { x: bounds.x, y: bounds.y, width: size, height: bounds.height };
      targets.set(cell.id, {
        elementId: elementId(cell),
        bounds,
        type: "rectangle",
        bindBounds: body,
        ...(size > 0
          ? { header: { elementId: headerId, region: headerRegion } }
          : {}),
      });
    } else if (size > 0) {
      targets.set(cell.id, { elementId: headerId, bounds, type: "rectangle" });
    }
    report.shapes++;
  };

  const addOutline = (
    cell: Cell,
    bounds: Bounds,
    mapping: ShapeMapping & { kind: "outline" },
    text: string,
    groupIds: string[],
  ) => {
    const turned =
      cell.style.direction === "north" || cell.style.direction === "south";
    const shape = turned
      ? mapping.outline(bounds.height, bounds.width, cell.style)
      : mapping.outline(bounds.width, bounds.height, cell.style);
    const own = [`g-${cell.id}`, ...groupIds];
    const close = (points: [number, number][]) => [...points, points[0]!];
    // the polygon and its lines are separate elements: turn them about the shape's centre together
    const angle = angleOf(cell.style);
    const placed = (points: [number, number][]) =>
      orient(points, bounds.width, bounds.height, cell.style).map(([x, y]) => {
        const [cx, cy] = [bounds.width / 2, bounds.height / 2];
        return [
          cx + (x - cx) * Math.cos(angle) - (y - cy) * Math.sin(angle),
          cy + (x - cx) * Math.sin(angle) + (y - cy) * Math.cos(angle),
        ] as [number, number];
      });
    // brackets, arcs and zigzags are strokes only: nothing to fill
    if (shape.points.length > 2) {
      skeleton.push({
        type: "line",
        id: elementId(cell),
        x: bounds.x,
        y: bounds.y,
        points: close(placed(shape.points)),
        polygon: true,
        ...shapeProps(cell.style),
        angle: 0,
        roundness: null,
        groupIds: own,
        link: cell.link,
      });
    }
    for (const [index, line] of (shape.lines ?? []).entries()) {
      skeleton.push({
        type: "line",
        id: elementId(cell, `-line${index}`),
        x: bounds.x,
        y: bounds.y,
        points: placed(line),
        ...strokeProps(cell.style),
        backgroundColor: TRANSPARENT,
        roundness: null,
        groupIds: own,
      });
    }
    if (text) {
      const { outside, box } = labelBoxOf(bounds, cell.style);
      const labelBox = shape.labelBox
        ? {
            ...shape.labelBox,
            x: bounds.x + shape.labelBox.x,
            y: bounds.y + shape.labelBox.y,
          }
        : outside
        ? box
        : inset(
            box,
            Math.min(bounds.width, bounds.height) * mapping.labelInset,
          );
      skeleton.push(
        textIn(`${cell.id}-label`, text, labelBox, cell.style, own, {
          fit: !outside,
          angle: angleOf(cell.style),
        }),
      );
    }
    targets.set(cell.id, { elementId: elementId(cell), bounds, type: "other" });
    report.outlines++;
  };

  /** A vendor icon: a Lucide icon when one fits its name, otherwise a labelled box. */
  const addIcon = (
    cell: Cell,
    bounds: Bounds,
    iconSource: string,
    text: string,
    groupIds: string[],
  ) => {
    const name = iconNameOf(iconSource);
    const lucide = lucideIconFor(name);
    if (!lucide) {
      const { outside } = labelBoxOf(bounds, cell.style);
      const title = iconTitle(name) || "Icon";
      const titleBox = boundTextBox("rectangle", bounds);
      // a box too narrow for whole words gets no title rather than broken ones
      const innerTitle = title
        .split(" ")
        .every(
          (word) => measure(word, PLACEHOLDER_MIN_FONT_SIZE) <= titleBox.width,
        )
        ? title
        : "";
      const style: DrawioStyle = {
        ...cell.style,
        strokeColor: PLACEHOLDER_STROKE,
        fillColor: "none",
        dashed: "1",
        dashPattern: "8 8",
      };
      addContainer(
        { ...cell, style },
        bounds,
        "rectangle",
        outside ? text : text || innerTitle,
        groupIds,
        {},
        "",
        PLACEHOLDER_MIN_FONT_SIZE,
      );
      if (outside && innerTitle) {
        // the box also says what it stands for, its own label stays beside it
        const fit = fitText(
          innerTitle,
          titleBox,
          11,
          true,
          measure,
          PLACEHOLDER_MIN_FONT_SIZE,
        );
        const last = skeleton.find((element) => element.id === elementId(cell));
        if (last) {
          last.label = {
            text: innerTitle,
            fontSize: fit.fontSize,
            fontFamily,
            strokeColor: PLACEHOLDER_STROKE,
          };
        }
      }
      report.placeholders++;
      return;
    }
    const size = Math.min(bounds.width, bounds.height);
    const iconBounds: Bounds = {
      x: bounds.x + (bounds.width - size) / 2,
      y: bounds.y + (bounds.height - size) / 2,
      width: size,
      height: size,
    };
    // the icon is drawn in the colour of its fill, AWS's orange or red; a pale
    // fill (the AWS 3D library's grey) would vanish, so its stroke then, or black
    const fromFill = mapColor(cell.style.fillColor, "stroke");
    const fromStroke = mapColor(cell.style.strokeColor, "stroke");
    const color =
      !isLight(fromFill) && cell.style.fillColor
        ? fromFill
        : !isLight(fromStroke)
        ? fromStroke
        : BLACK;
    const fileId = `lucide-${lucide}-${color.replace("#", "")}`;
    files[fileId] ??= {
      id: fileId,
      mimeType: "image/svg+xml",
      dataURL: lucideSvgDataUrl(lucide, color),
      created: now,
    };
    // the icon keeps draw.io's own label only: a title it didn't show would
    // add text to the layout
    const label = text;
    const own = label ? [`g-${cell.id}`, ...groupIds] : groupIds;
    skeleton.push({
      type: "image",
      id: elementId(cell),
      ...iconBounds,
      fileId,
      scale: [1, 1],
      angle: angleOf(cell.style),
      groupIds: own,
      link: cell.link,
    });
    if (label) {
      const { outside, box } = labelBoxOf(bounds, cell.style);
      const below = {
        x: bounds.x,
        y: bounds.y + bounds.height,
        width: bounds.width,
        height: bounds.height,
      };
      const labelStyle: DrawioStyle = outside
        ? cell.style
        : { ...cell.style, verticalAlign: "top" };
      skeleton.push(
        textIn(
          `${cell.id}-label`,
          label,
          outside ? box : below,
          labelStyle,
          own,
          { fit: false },
        ),
      );
    }
    targets.set(cell.id, {
      elementId: elementId(cell),
      bounds: iconBounds,
      type: "image",
    });
    report.icons++;
  };

  const addImage = (
    cell: Cell,
    bounds: Bounds,
    image: string,
    text: string,
    groupIds: string[],
  ) => {
    const data = dataUrlOf(image);
    if (!data) {
      addIcon(
        cell,
        bounds,
        image.startsWith("data:") ? "image" : image,
        text,
        groupIds,
      );
      return;
    }
    const fileId = `drawio-${hashOf(data.dataURL)}`;
    files[fileId] ??= { id: fileId, ...data, created: now };
    const own = text ? [`g-${cell.id}`, ...groupIds] : groupIds;
    skeleton.push({
      type: "image",
      id: elementId(cell),
      ...bounds,
      fileId,
      scale: [
        cell.style.flipH === "1" ? -1 : 1,
        cell.style.flipV === "1" ? -1 : 1,
      ],
      angle: angleOf(cell.style),
      groupIds: own,
      link: cell.link,
    });
    if (text) {
      const { box } = labelBoxOf(bounds, cell.style);
      skeleton.push(
        textIn(`${cell.id}-label`, text, box, cell.style, own, { fit: false }),
      );
    }
    targets.set(cell.id, { elementId: elementId(cell), bounds, type: "image" });
    report.images++;
  };

  const addActor = (
    cell: Cell,
    bounds: Bounds,
    text: string,
    groupIds: string[],
  ) => {
    const own = [`g-${cell.id}`, ...groupIds];
    const { x, y, width: w, height: h } = bounds;
    const cx = x + w / 2;
    const angle = angleOf(cell.style);
    const turn = (p: Point): Point => {
      const [dx, dy] = [p.x - cx, p.y - (y + h / 2)];
      return {
        x: cx + dx * Math.cos(angle) - dy * Math.sin(angle),
        y: y + h / 2 + dx * Math.sin(angle) + dy * Math.cos(angle),
      };
    };
    const head = turn({ x: cx, y: y + h / 8 });
    skeleton.push({
      type: "ellipse",
      id: elementId(cell, "-head"),
      x: head.x - w / 4,
      y: head.y - h / 8,
      width: w / 2,
      height: h / 4,
      ...shapeProps(cell.style),
      groupIds: own,
    });
    addLine(
      elementId(cell, "-body"),
      [
        { x: cx, y: y + h / 4 },
        { x: cx, y: y + (2 * h) / 3 },
      ].map(turn),
      cell.style,
      own,
    );
    addLine(
      elementId(cell, "-arms"),
      [
        { x, y: y + h / 3 },
        { x: x + w, y: y + h / 3 },
      ].map(turn),
      cell.style,
      own,
    );
    addLine(
      elementId(cell, "-legs"),
      [
        { x, y: y + h },
        { x: cx, y: y + (2 * h) / 3 },
        { x: x + w, y: y + h },
      ].map(turn),
      cell.style,
      own,
    );
    if (text) {
      const placed = labelBoxOf(bounds, {
        ...cell.style,
        verticalLabelPosition: cell.style.verticalLabelPosition ?? "bottom",
        verticalAlign: cell.style.verticalAlign ?? "top",
      });
      skeleton.push(
        textIn(
          `${cell.id}-label`,
          text,
          placed.box,
          {
            ...cell.style,
            verticalAlign: cell.style.verticalAlign ?? "top",
          },
          own,
          { fit: false },
        ),
      );
    }
    targets.set(cell.id, {
      elementId: elementId(cell, "-head"),
      bounds,
      type: "other",
    });
    report.shapes++;
  };

  /** The AWS 3D library draws its connectors as shapes: a line across the
   * shape's box (draw.io's isometric angle is its diagonal). */
  const addIsoConnector = (cell: Cell, bounds: Bounds, name: string) => {
    const backslash = !/SW|NE/.test(name);
    const turned =
      cell.style.direction === "north" || cell.style.direction === "south";
    const [w, h] = turned
      ? [bounds.height, bounds.width]
      : [bounds.width, bounds.height];
    const [from, to] = orient(
      backslash
        ? [
            [0, 0],
            [w, h],
          ]
        : [
            [w, 0],
            [0, h],
          ],
      bounds.width,
      bounds.height,
      cell.style,
    );
    const flat = name.startsWith("flat");
    const head =
      /arrowless/i.test(name) || name === "flatEdge" ? null : "arrow";
    arrows.push({
      type: "arrow",
      id: elementId(cell),
      x: bounds.x + from![0],
      y: bounds.y + from![1],
      points: [
        [0, 0],
        [to![0] - from![0], to![1] - from![1]],
      ],
      ...strokeProps(cell.style),
      strokeColor: flat
        ? mapColor(cell.style.fillColor, "stroke")
        : mapColor(cell.style.strokeColor, "stroke"),
      strokeWidth: flat ? 4 : 2,
      strokeStyle: name.startsWith("dashed") ? "dashed" : "solid",
      backgroundColor: TRANSPARENT,
      roundness: null,
      startArrowhead: name.includes("Double") ? head : null,
      endArrowhead: head,
      groupIds: groupIdsOf(cell),
    });
    report.shapes++;
  };

  const stackFontSizes = new Map<string, number>();
  const stackFontSize = (stack: Cell) => {
    let size = stackFontSizes.get(stack.id);
    if (size === undefined) {
      size = Infinity;
      for (const row of childrenOf.get(stack.id) ?? []) {
        const rowShape = shapeNameOf(row.style);
        const rowText =
          (rowShape === "text" || rowShape === "edgeLabel") &&
          row.style.horizontal !== "0"
            ? labelToText(row.value, row.style.html === "1")
            : "";
        if (rowText) {
          const fitted = fitText(
            rowText,
            inset(boundsOf(row), LABEL_SPACING),
            fontSizeOf(row.style),
            row.style.whiteSpace === "wrap",
            measure,
          );
          size = Math.min(size, fitted.fontSize);
        }
      }
      stackFontSizes.set(stack.id, size);
    }
    return size;
  };

  const addVertex = (cell: Cell) => {
    const style = cell.style;
    const bounds = boundsOf(cell);
    const text = labelToText(cell.value, style.html === "1");
    const groupIds = groupIdsOf(cell);
    const shape = shapeNameOf(style);
    if (shape === "group" || (!bounds.width && !bounds.height && !text)) {
      return;
    }
    if (shape === "text" || shape === "edgeLabel") {
      if (text) {
        // text inside a container (a UML class's rows) must stay in it; free
        // text keeps its size, as draw.io lets it run past its box too
        const container = parentOf(cell);
        const contained =
          !!container?.vertex && container.style.base !== "group";
        // horizontal=0 turns the text a quarter left: lay it out in the box
        // turned the same way, then rotate it into place
        const vertical = style.horizontal === "0";
        const c = center(bounds);
        const box = vertical
          ? {
              x: c.x - bounds.height / 2,
              y: c.y - bounds.width / 2,
              width: bounds.height,
              height: bounds.width,
            }
          : bounds;
        // the editor turns text about its own centre
        const stack =
          !vertical && container?.style.childLayout === "stackLayout"
            ? container
            : undefined;
        const textStyle = vertical
          ? { ...style, align: "center", verticalAlign: "middle" }
          : stack
          ? {
              ...style,
              fontSize: String(
                Math.min(fontSizeOf(style), stackFontSize(stack)),
              ),
            }
          : style;
        const element = textIn(
          elementId(cell),
          text,
          box,
          textStyle,
          groupIds,
          {
            fit: contained,
            wrap: style.whiteSpace === "wrap",
            angle: vertical ? (3 * Math.PI) / 2 : angleOf(style),
          },
        );
        skeleton.push(element);
        targets.set(cell.id, {
          elementId: element.id,
          bounds: {
            x: leftOf(element),
            y: element.y,
            width: Number(element.width),
            height: Number(element.height),
          },
          type: "text",
        });
        report.texts++;
      }
      return;
    }
    if (shape === "label" && style.image !== undefined) {
      // a box with an icon left of its text, or above it
      const size = Math.min(
        styleNumber(style, "imageWidth", 42),
        bounds.width,
        bounds.height,
      );
      const above = style.imageAlign === "center";
      const icon: Bounds = above
        ? {
            x: bounds.x + (bounds.width - size) / 2,
            y: bounds.y + 4,
            width: size,
            height: size,
          }
        : {
            x: bounds.x + 8,
            y: bounds.y + (bounds.height - size) / 2,
            width: size,
            height: size,
          };
      const rest: Bounds = above
        ? {
            x: bounds.x,
            y: icon.y + size,
            width: bounds.width,
            height: bounds.y + bounds.height - icon.y - size,
          }
        : {
            x: icon.x + size,
            y: bounds.y,
            width: bounds.x + bounds.width - icon.x - size,
            height: bounds.height,
          };
      const own = [`g-${cell.id}`, ...groupIds];
      addContainer(cell, bounds, "rectangle", "", own, { rounded: true });
      addImage(
        { ...cell, id: `${cell.id}-icon`, value: "" },
        icon,
        style.image,
        "",
        own,
      );
      if (text) {
        skeleton.push(
          textIn(
            `${cell.id}-label`,
            text,
            rest,
            { ...style, align: "center", verticalAlign: "middle" },
            own,
            { fit: true },
          ),
        );
        report.texts++;
      }
      return;
    }
    if (style.image !== undefined || shape === "image") {
      addImage(cell, bounds, style.image ?? "", text, groupIds);
      return;
    }
    if (shape === "line") {
      const vertical =
        style.direction === "south" || style.direction === "north";
      const c = center(bounds);
      addLine(
        elementId(cell),
        vertical
          ? [
              { x: c.x, y: bounds.y },
              { x: c.x, y: bounds.y + bounds.height },
            ]
          : [
              { x: bounds.x, y: c.y },
              { x: bounds.x + bounds.width, y: c.y },
            ],
        style,
        groupIds,
      );
      report.shapes++;
      return;
    }
    if (shape === "swimlane" || shape === "table") {
      const header = styleNumber(
        style,
        "startSize",
        shape === "table" ? 0 : DEFAULT_SWIMLANE_HEADER,
      );
      addHeaderContainer(cell, bounds, text, groupIds, header);
      return;
    }
    if (shape === "tableRow" || shape === "partialRectangle") {
      // an invisible box keeps the row connectable and holds the cell's text;
      // the borders draw.io shows become lines
      const head =
        shape === "tableRow"
          ? Math.min(
              styleNumber(style, "startSize", 0),
              bounds.width,
              bounds.height,
            )
          : 0;
      const spacingLeft =
        shape === "partialRectangle" ? styleNumber(style, "spacingLeft", 0) : 0;
      addContainer(
        cell,
        bounds,
        "rectangle",
        head || spacingLeft > 8 ? "" : text,
        groupIds,
        {
          strokeColor: TRANSPARENT,
          roundness: null,
        },
      );
      if (spacingLeft > 8 && text) {
        const box = {
          ...bounds,
          x: bounds.x + spacingLeft,
          width: Math.max(1, bounds.width - spacingLeft),
        };
        skeleton.push(
          textIn(elementId(cell, "-label"), text, box, style, groupIds, {
            fit: true,
          }),
        );
        report.texts++;
      }
      if (head && text) {
        // a row with a header strip (a cross-functional flowchart's lane) is named in it
        const vertical = style.horizontal === "0";
        const strip: Bounds = vertical
          ? { x: bounds.x, y: bounds.y, width: head, height: bounds.height }
          : { x: bounds.x, y: bounds.y, width: bounds.width, height: head };
        const c = center(strip);
        const box = vertical
          ? {
              x: c.x - strip.height / 2,
              y: c.y - strip.width / 2,
              width: strip.height,
              height: strip.width,
            }
          : strip;
        skeleton.push(
          textIn(elementId(cell, "-label"), text, box, style, groupIds, {
            fit: true,
            angle: vertical ? (3 * Math.PI) / 2 : 0,
          }),
        );
        report.texts++;
      }
      const row = parentOf(cell);
      const ofTable =
        row && shapeNameOf(row.style) === "tableRow"
          ? parentOf(row)
          : undefined;
      if (
        shape === "partialRectangle" &&
        ofTable &&
        shapeNameOf(ofTable.style) === "table"
      ) {
        // draw.io draws a table's grid itself, as its columnLines and rowLines say
        const stroke = strokeColorOf(cell) ?? strokeColorOf(ofTable);
        const firstInRow = firstChildOf.get(row!.id) === cell.id;
        if (
          stroke !== "none" &&
          !firstInRow &&
          styleFlag(ofTable.style, "columnLines", true)
        ) {
          addLine(
            elementId(cell, "-columnline"),
            [
              { x: bounds.x, y: bounds.y },
              { x: bounds.x, y: bounds.y + bounds.height },
            ],
            { ...cell.style, strokeColor: stroke },
            groupIds,
          );
        }
      } else {
        addBorders(cell, bounds, groupIds, shape === "partialRectangle");
      }
      const table = parentOf(cell);
      if (
        shape === "tableRow" &&
        table &&
        shapeNameOf(table.style) === "table" &&
        styleFlag(table.style, "rowLines", true) &&
        strokeColorOf(table) !== "none"
      ) {
        const firstRow = firstChildOf.get(table.id);
        if (firstRow && firstRow !== cell.id) {
          addLine(
            elementId(cell, "-rowline"),
            [
              { x: bounds.x, y: bounds.y },
              { x: bounds.x + bounds.width, y: bounds.y },
            ],
            table.style,
            groupIds,
          );
        }
      }
      report.shapes++;
      return;
    }
    if (
      shape === "umlActor" ||
      (shape === "mermaidUsecaseActor" && style.actorType !== "awesome")
    ) {
      addActor(cell, bounds, text, groupIds);
      return;
    }
    if (shape === "message") {
      addIcon(cell, bounds, "mail", text, groupIds);
      return;
    }
    if (shape === "mxgraph.aws3d.arrowhead") {
      // a loose arrowhead decorating a line drawn with the shapes below
      report.skipped++;
      return;
    }
    const isoConnector = shape.match(ISO_CONNECTOR);
    if (isoConnector) {
      addIsoConnector(cell, bounds, isoConnector[1]!);
      return;
    }
    if (shape === "umlLifeline") {
      // a sequence diagram's lifeline: a head (a box, or the participant's symbol) and a dashed line down
      const head = Math.min(styleNumber(style, "size", 40), bounds.height);
      const own = [`g-${cell.id}`, ...groupIds];
      const top: Bounds = { ...bounds, height: head };
      const participant = style.participant;
      if (participant && participant !== "umlLifeline") {
        const symbol: Cell = {
          ...cell,
          id: `${cell.id}-head`,
          style: { ...style, shape: participant, participant: undefined },
        };
        boundsMemo.set(symbol.id, top);
        const from = skeleton.length;
        addVertex(symbol);
        for (const element of skeleton.slice(from)) {
          const ids = (element.groupIds as string[] | undefined) ?? [];
          element.groupIds = [
            ...ids.slice(0, ids.length - groupIds.length),
            `g-${cell.id}`,
            ...groupIds,
          ];
        }
      } else {
        addContainer(cell, top, "rectangle", text, own, {}, "-head");
      }
      const cx = bounds.x + bounds.width / 2;
      addLine(
        elementId(cell, "-line"),
        [
          { x: cx, y: bounds.y + head },
          { x: cx, y: bounds.y + bounds.height },
        ],
        { ...style, dashed: "1" },
        own,
      );
      // messages end anywhere along the lifeline: they stay loose at their points
      targets.set(cell.id, {
        elementId: elementId(cell, "-line"),
        bounds,
        type: "other",
      });
      report.shapes++;
      return;
    }
    const mapping = shapeMapping(shape);
    if (
      mapping !== "icon" &&
      mapping.kind === "container" &&
      mapping.type === "rectangle" &&
      style.html === "1" &&
      /<hr\b/i.test(cell.value)
    ) {
      // one HTML label in sections (a UML class): each section in turn, a line between them
      const own = [`g-${cell.id}`, ...groupIds];
      addContainer(
        cell,
        bounds,
        "rectangle",
        "",
        own,
        mapping.rounded ? { rounded: true } : {},
      );
      const sections = cell.value.split(/<hr\b[^>]*>/i);
      let y = bounds.y;
      for (const [index, section] of sections.entries()) {
        const sectionText = labelToText(section, true);
        const height =
          (sectionText
            ? layoutText(sectionText, fontSizeOf(style), measure).height
            : 0) +
          LABEL_SPACING * 2;
        if (sectionText) {
          const align = /text-align:\s*center/i.test(section)
            ? "center"
            : style.align ?? "left";
          skeleton.push(
            textIn(
              `${cell.id}-section${index}`,
              sectionText,
              { x: bounds.x, y, width: bounds.width, height },
              { ...style, align, verticalAlign: "top" },
              own,
              { fit: false },
            ),
          );
          report.texts++;
        }
        y += height;
        if (index < sections.length - 1 && y < bounds.y + bounds.height) {
          addLine(
            elementId(cell, `-hr${index}`),
            [
              { x: bounds.x, y },
              { x: bounds.x + bounds.width, y },
            ],
            style,
            own,
          );
        }
      }
      report.shapes++;
      return;
    }
    if (mapping === "icon") {
      const iconSource = style.resIcon ?? style.prIcon ?? style.grIcon ?? shape;
      addIcon(cell, bounds, iconSource, text, groupIds);
      return;
    }
    if (mapping.kind === "outline") {
      addOutline(cell, bounds, mapping, text, groupIds);
      return;
    }
    const id = addContainer(
      cell,
      bounds,
      mapping.type,
      text,
      groupIds,
      mapping.rounded ? { rounded: true } : {},
    );
    if (mapping.bars) {
      const size = styleNumber(style, "size", mapping.bars);
      const inset = Math.min(
        style.fixedSize === "1" ? size : bounds.width * size,
        bounds.width / 2,
      );
      const ownGroup = [`g-${cell.id}`, ...groupIds];
      const container = skeleton.find((element) => element.id === id);
      if (container) {
        container.groupIds = ownGroup;
      }
      for (const [index, x] of [
        bounds.x + inset,
        bounds.x + bounds.width - inset,
      ].entries()) {
        addLine(
          elementId(cell, `-bar${index}`),
          [
            { x, y: bounds.y },
            { x, y: bounds.y + bounds.height },
          ],
          style,
          ownGroup,
        );
      }
    }
    if (mapping.type === "diamond" && style.double === "1") {
      const ownGroup = [`g-${cell.id}`, ...groupIds];
      const container = skeleton.find((element) => element.id === id);
      if (container) {
        container.groupIds = ownGroup;
      }
      const side = Math.hypot(bounds.width, bounds.height) * 3;
      const [dx, dy] = [side / bounds.height, side / bounds.width];
      skeleton.push({
        type: "diamond",
        id: elementId(cell, "-inner"),
        x: bounds.x + dx,
        y: bounds.y + dy,
        width: Math.max(1, bounds.width - dx * 2),
        height: Math.max(1, bounds.height - dy * 2),
        ...shapeProps(style),
        backgroundColor: TRANSPARENT,
        groupIds: ownGroup,
      });
    }
    if (mapping.approximated) {
      report.approximated++;
    } else {
      report.shapes++;
    }
  };

  type EdgeEnd = {
    geometry: Bounds;
    type: Target["type"];
    bindTo: Target | undefined;
  };

  let skeletonById = new Map<string, DrawioSkeleton>();
  const shapeGroupIds = (elementId: string) => {
    if (!skeletonById.has(elementId)) {
      skeletonById = new Map(skeleton.map((part) => [part.id, part]));
    }
    const element = skeletonById.get(elementId);
    if (!element) {
      return undefined;
    }
    const groups = (element.groupIds as string[] | undefined) ?? [];
    if (!groups.length) {
      element.groupIds = [`g-${elementId}`];
    }
    return element.groupIds as string[];
  };

  const canHoldArrow = (target: Target | undefined) =>
    !!target && target.type !== "other" && target.type !== "text";

  /** An edge end: the box its anchor is relative to (the cell draw.io names),
   * and what the arrow binds to: that cell's element or, for a class's rows and
   * separators, the nearest enclosing shape that can hold an arrow. */
  /** Where draw.io draws an edge's end: on the cell, or on the collapsed
   * container it is hidden in; false when the cell itself is hidden. */
  const visibleTerminal = (cellId: string | null): string | null | false => {
    let at = cellId ? byId.get(cellId) : undefined;
    if (!at || !isHidden(at)) {
      return cellId;
    }
    for (
      let parent = parentOf(at);
      parent;
      at = parent, parent = parentOf(parent)
    ) {
      if (at.hidden) {
        return false;
      }
      if (parent.vertex && parent.collapsed && !isHidden(parent)) {
        return parent.id;
      }
    }
    return false;
  };

  const edgeEnd = (cellId: string | null): EdgeEnd | undefined => {
    const cell = cellId ? byId.get(cellId) : undefined;
    if (!cell?.vertex || isHidden(cell)) {
      return undefined;
    }
    const own = targets.get(cell.id);
    let bindTo = canHoldArrow(own) ? own : undefined;
    for (
      let parent = parentOf(cell);
      !bindTo && parent?.vertex;
      parent = parentOf(parent)
    ) {
      const candidate = targets.get(parent.id);
      bindTo = canHoldArrow(candidate) ? candidate : undefined;
    }
    return {
      geometry: own && own.type !== "text" ? own.bounds : boundsOf(cell),
      type: own?.type ?? "other",
      bindTo: bindTo ?? own,
    };
  };

  const contains = (box: Bounds, point: Point) =>
    point.x >= box.x - 1 &&
    point.x <= box.x + box.width + 1 &&
    point.y >= box.y - 1 &&
    point.y <= box.y + box.height + 1;

  /** Where draw.io's anchor lands on a swimlane decides whether its header or its body takes the arrow. */
  const bindingFor = (target: Target, point: Point) =>
    target.header && contains(target.header.region, point)
      ? {
          elementId: target.header.elementId,
          bounds: target.header.region,
          type: target.type,
        }
      : {
          elementId: target.elementId,
          bounds: target.bindBounds ?? target.bounds,
          type: target.type,
        };

  /** Where an edge meets a shape: draw.io's anchor when it has one, else the
   * side facing the next point (orthogonal edges) or the outline (straight ones). */
  const endpointOf = (
    end: EdgeEnd | undefined,
    anchor: { x?: string; y?: string; dx?: string; dy?: string },
    toward: Point,
    elbow: boolean,
    horizontalOnly = false,
    towardWaypoint = false,
  ): { point: Point; side: Side | null } | null => {
    if (!end) {
      return null;
    }
    const b = end.geometry;
    const ax = Number.parseFloat(anchor.x ?? "");
    const ay = Number.parseFloat(anchor.y ?? "");
    if (Number.isFinite(ax) && Number.isFinite(ay)) {
      const point = {
        x: b.x + ax * b.width + (Number.parseFloat(anchor.dx ?? "") || 0),
        y: b.y + ay * b.height + (Number.parseFloat(anchor.dy ?? "") || 0),
      };
      return { point, side: sideOfPoint(b, point) };
    }
    if (elbow) {
      const side = facingSide(b, toward, horizontalOnly);
      const mid = sideMidpoint(b, side);
      // draw.io leaves the box level with the edge's first bend when it can
      if (
        towardWaypoint &&
        (side === "left" || side === "right") &&
        toward.y >= b.y &&
        toward.y <= b.y + b.height
      ) {
        return { point: { x: mid.x, y: toward.y }, side };
      }
      if (
        towardWaypoint &&
        (side === "top" || side === "bottom") &&
        toward.x >= b.x &&
        toward.x <= b.x + b.width
      ) {
        return { point: { x: toward.x, y: mid.y }, side };
      }
      return { point: mid, side };
    }
    return { point: perimeterPoint(b, end.type, toward), side: null };
  };

  const pointAlong = (points: Point[], fraction: number): Point => {
    const lengths = points
      .slice(1)
      .map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
    let remaining =
      lengths.reduce((a, b) => a + b, 0) * Math.min(1, Math.max(0, fraction));
    for (const [i, length] of lengths.entries()) {
      if (remaining <= length && length > 0) {
        const t = remaining / length;
        return {
          x: points[i]!.x + (points[i + 1]!.x - points[i]!.x) * t,
          y: points[i]!.y + (points[i + 1]!.y - points[i]!.y) * t,
        };
      }
      remaining -= length;
    }
    return points[points.length - 1]!;
  };

  const addEdge = (edge: Cell, labels: Cell[]) => {
    const style = edge.style;
    const origin = originOf(parentOf(edge));
    const waypoints = edge.geometry.points.map((p) => ({
      x: p.x + origin.x,
      y: p.y + origin.y,
    }));
    const sourceId = visibleTerminal(edge.source);
    const targetId = visibleTerminal(edge.target);
    if (sourceId === false || targetId === false) {
      report.skipped++;
      return;
    }
    const source = edgeEnd(sourceId);
    const target = edgeEnd(targetId);
    const looseStart = edge.geometry.sourcePoint && {
      x: edge.geometry.sourcePoint.x + origin.x,
      y: edge.geometry.sourcePoint.y + origin.y,
    };
    const looseEnd = edge.geometry.targetPoint && {
      x: edge.geometry.targetPoint.x + origin.x,
      y: edge.geometry.targetPoint.y + origin.y,
    };
    const edgeStyle = style.edgeStyle;
    const elbow =
      (!!edgeStyle && ELBOW_EDGE_STYLES.has(edgeStyle)) ||
      (style.orthogonal === "1" && edgeStyle !== "none");
    // an ER edge always leaves a table row from its left or right side
    const sideways = edgeStyle === "entityRelationEdgeStyle";

    // draw.io keeps sourcePoint/targetPoint on attached edges too, stale: they
    // only place an end that isn't attached to anything
    let towardTarget =
      waypoints[0] ?? (target ? center(target.geometry) : looseEnd);
    let towardSource =
      waypoints[waypoints.length - 1] ??
      (source ? center(source.geometry) : looseStart);
    let aligned = waypoints.length > 0;
    // without bends, draw.io runs the edge straight across where the boxes overlap
    if (
      elbow &&
      !sideways &&
      !aligned &&
      source &&
      target &&
      style.exitX === undefined &&
      style.entryX === undefined
    ) {
      const a = source.geometry;
      const b = target.geometry;
      const x0 = Math.max(a.x, b.x);
      const x1 = Math.min(a.x + a.width, b.x + b.width);
      const y0 = Math.max(a.y, b.y);
      const y1 = Math.min(a.y + a.height, b.y + b.height);
      if (x0 <= x1 && y0 > y1) {
        towardTarget = { x: (x0 + x1) / 2, y: center(b).y };
        towardSource = { x: (x0 + x1) / 2, y: center(a).y };
        aligned = true;
      } else if (y0 <= y1 && x0 > x1) {
        towardTarget = { x: center(b).x, y: (y0 + y1) / 2 };
        towardSource = { x: center(a).x, y: (y0 + y1) / 2 };
        aligned = true;
      }
    }
    const start =
      endpointOf(
        source,
        {
          x: style.exitX,
          y: style.exitY,
          dx: style.exitDx,
          dy: style.exitDy,
        },
        towardTarget ??
          center(source?.geometry ?? { x: 0, y: 0, width: 0, height: 0 }),
        elbow,
        sideways,
        aligned,
      ) ?? (!source && looseStart ? { point: looseStart, side: null } : null);
    const end =
      endpointOf(
        target,
        {
          x: style.entryX,
          y: style.entryY,
          dx: style.entryDx,
          dy: style.entryDy,
        },
        towardSource ?? start?.point ?? { x: 0, y: 0 },
        elbow,
        sideways,
        aligned,
      ) ?? (!target && looseEnd ? { point: looseEnd, side: null } : null);
    if (!start || !end) {
      report.skipped++;
      return;
    }

    let points: Point[];
    if (elbow) {
      report.droppedWaypoints += waypoints.length;
      points = orthogonalRoute(start.point, start.side, end.point, end.side);
    } else {
      points = [start.point, ...waypoints, end.point];
    }
    if (points.length < 2) {
      points = [start.point, end.point];
    }

    const id = elementId(edge);
    const ends = { start: source, end: target } as const;
    const binding: Record<string, unknown> = {};
    for (const side of ["start", "end"] as const) {
      const point = side === "start" ? start.point : end.point;
      const holder = ends[side]?.bindTo;
      const bound = holder ? bindingFor(holder, point) : undefined;
      if (bound && bound.type !== "image" && bound.type !== "other") {
        binding[side] = { id: bound.elementId };
      } else if (bound?.type === "image") {
        bindings.push({
          arrowId: id,
          end: side,
          elementId: bound.elementId,
          fixedPoint: [
            (point.x - bound.bounds.x) / (bound.bounds.width || 1),
            (point.y - bound.bounds.y) / (bound.bounds.height || 1),
          ],
        });
      } else if (side === "start" ? edge.source : edge.target) {
        report.unboundEnds++;
      }
    }

    const isShape = (cell: Cell) =>
      !["", "text", "edgeLabel"].includes(shapeNameOf(cell.style)) &&
      cell.geometry.width > 0 &&
      cell.geometry.height > 0;
    for (const cell of labels.filter(isShape)) {
      const at = pointAlong(points, (cell.geometry.x + 1) / 2);
      const offset = cell.geometry.offset ?? { x: 0, y: 0 };
      boundsMemo.set(cell.id, {
        x: at.x + offset.x,
        y: at.y + offset.y,
        width: cell.geometry.width,
        height: cell.geometry.height,
      });
      addVertex(cell);
    }

    const edgeText = labelToText(edge.value, style.html === "1");
    const childLabels = labels
      .filter((label) => !isShape(label))
      .map((label) => ({
        cell: label,
        text: labelToText(label.value, label.style.html === "1"),
      }))
      .filter((label) => label.text);
    // the arrow's own label is the edge's text, else the label nearest its middle
    const onLine = (labelStyle: DrawioStyle) =>
      elbow || verticalAlignOf(labelStyle) === "middle";
    const middle =
      edgeText && onLine(style)
        ? -1
        : childLabels.reduce(
            (best, label, i) =>
              onLine(label.cell.style) &&
              (best < 0 ||
                Math.abs(label.cell.geometry.x) <
                  Math.abs(childLabels[best]!.cell.geometry.x))
                ? i
                : best,
            -1,
          );
    const mainLabel =
      edgeText && onLine(style)
        ? { text: edgeText, style, position: 0.5 }
        : childLabels[middle]
        ? {
            text: childLabels[middle].text,
            style: childLabels[middle].cell.style,
            position: (childLabels[middle].cell.geometry.x + 1) / 2,
          }
        : null;
    const freeLabels = [
      ...(edgeText && !onLine(style) ? [{ cell: edge, text: edgeText }] : []),
      ...childLabels.filter((_, i) => i !== middle),
    ].map((label) => {
      const end =
        label.cell === edge
          ? undefined
          : label.cell.geometry.x <= -0.5
          ? source
          : label.cell.geometry.x >= 0.5
          ? target
          : undefined;
      return {
        ...label,
        shapeGroups: end?.bindTo && shapeGroupIds(end.bindTo.elementId),
      };
    });
    const arrowGroups = freeLabels.some((label) => !label.shapeGroups)
      ? [`g-${edge.id}`, ...groupIdsOf(edge)]
      : groupIdsOf(edge);

    const first = points[0]!;
    arrows.push({
      type: "arrow",
      id,
      x: first.x,
      y: first.y,
      points: points.map((p) => [p.x - first.x, p.y - first.y]),
      elbowed: elbow,
      // a band (a Mermaid Sankey link) is coloured by its fill, with no stroke
      ...strokeProps(
        style.strokeColor === "none" &&
          style.fillColor &&
          style.fillColor !== "none"
          ? { ...style, strokeColor: style.fillColor, strokeWidth: "4" }
          : style,
      ),
      backgroundColor: TRANSPARENT,
      roundness:
        !elbow && styleFlag(style, "curved")
          ? { type: ROUNDNESS_PROPORTIONAL }
          : null,
      startArrowhead: arrowheadOf(style, "start"),
      endArrowhead: arrowheadOf(style, "end"),
      groupIds: arrowGroups,
      ...binding,
      ...(mainLabel
        ? {
            label: {
              text: mainLabel.text,
              fontSize: fontSizeOf(mainLabel.style),
              fontFamily,
              strokeColor: mapColor(mainLabel.style.fontColor, "text"),
              ...(Math.abs(mainLabel.position - 0.5) > 0.01
                ? {
                    labelPosition: Math.min(1, Math.max(0, mainLabel.position)),
                  }
                : {}),
            },
          }
        : {}),
    });
    report.arrows++;

    for (const label of freeLabels) {
      const at = pointAlong(points, (label.cell.geometry.x + 1) / 2);
      const laid = layoutText(
        label.text,
        fontSizeOf(label.cell.style),
        measure,
      );
      // align=left puts the label right of its point, verticalAlign=bottom above it
      const [width, height] = [
        laid.width + LABEL_SPACING * 2,
        laid.height + LABEL_SPACING * 2,
      ];
      const offset = label.cell.geometry.offset ?? { x: 0, y: 0 };
      const align = label.cell.style.align;
      const verticalAlign = label.cell.style.verticalAlign;
      arrows.push({
        ...textIn(
          label.cell === edge ? elementId(edge, "-label") : label.cell.id,
          label.text,
          {
            x:
              at.x +
              offset.x -
              (align === "left" ? 0 : align === "right" ? width : width / 2),
            y:
              at.y +
              offset.y -
              (verticalAlign === "bottom"
                ? height
                : verticalAlign === "top"
                ? 0
                : height / 2),
            width,
            height,
          },
          label.cell.style,
          label.shapeGroups ?? arrowGroups,
          { fit: false },
        ),
      });
      report.texts++;
    }
  };

  const edgeLabels = new Map<string, Cell[]>();
  for (const cell of cells) {
    const parent = parentOf(cell);
    if (cell.vertex && parent?.edge && !isHidden(cell)) {
      edgeLabels.set(parent.id, [...(edgeLabels.get(parent.id) ?? []), cell]);
    }
  }

  for (const cell of cells) {
    if (isLayer(cell) || (!cell.vertex && !cell.edge)) {
      continue;
    }
    if (isHidden(cell)) {
      report.skipped++;
      continue;
    }
    if (cell.vertex && !parentOf(cell)?.edge) {
      addVertex(cell);
    }
  }
  // an edge ending on a shape that sits on another edge waits for that edge to place it
  const endsOnEdgeShape = (edge: Cell) =>
    [edge.source, edge.target].some((id) => {
      const end = id ? byId.get(id) : undefined;
      return !!end && !!parentOf(end)?.edge;
    });
  const edges = cells.filter((cell) => cell.edge && !isHidden(cell));
  for (const cell of [
    ...edges.filter((edge) => !endsOnEdgeShape(edge)),
    ...edges.filter(endsOnEdgeShape),
  ]) {
    addEdge(cell, edgeLabels.get(cell.id) ?? []);
  }

  const elements = [...skeleton, ...arrows].map((element) => ({
    ...element,
    customData: { drawio: code ? "code" : "sketch" },
  }));
  moveToOrigin(elements);
  return { skeleton: elements, files, bindings, report };
};

/** Moves the drawing so it starts at the origin: a new scene opens there. */
const moveToOrigin = (elements: DrawioSkeleton[]) => {
  if (!elements.length) {
    return;
  }
  const minX = elements.reduce(
    (min, element) => Math.min(min, leftOf(element)),
    Infinity,
  );
  const minY = elements.reduce(
    (min, element) => Math.min(min, element.y),
    Infinity,
  );
  for (const element of elements) {
    element.x -= minX;
    element.y -= minY;
  }
};

type BindableElement = {
  id: string;
  boundElements?: readonly { id: string; type: string }[] | null;
};

/** Attaches the arrow ends the skeleton pass couldn't (those on icons and images). */
export const applyDrawioBindings = <T extends BindableElement>(
  elements: readonly T[],
  bindings: DrawioBinding[],
): T[] => {
  if (!bindings.length) {
    return [...elements];
  }
  const byId = new Map(
    elements.map((element) => [
      element.id,
      { ...element } as BindableElement & Record<string, unknown>,
    ]),
  );
  for (const binding of bindings) {
    const arrow = byId.get(binding.arrowId);
    const target = byId.get(binding.elementId);
    if (!arrow || !target) {
      continue;
    }
    arrow[binding.end === "start" ? "startBinding" : "endBinding"] = {
      elementId: binding.elementId,
      fixedPoint: binding.fixedPoint,
      mode: "orbit",
    };
    target.boundElements = [
      ...(target.boundElements ?? []),
      { id: binding.arrowId, type: "arrow" },
    ];
  }
  return elements.map((element) => byId.get(element.id) as unknown as T);
};
