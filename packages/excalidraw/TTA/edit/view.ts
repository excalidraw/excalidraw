import type { NonDeletedExcalidrawElement } from "@excalidraw/element/types";

import { readCellTexts, readTables } from "./geometry";

type El = NonDeletedExcalidrawElement;

/**
 * The canvas as the edit model reads it: one EXML element per canvas element, where it is and as
 * it looks now, under a short name the patch can refer to.
 */
export type CanvasView = {
  exml: string;
  /** name in the view → element id */
  ids: Map<string, string>;
};

export type ViewOptions = {
  /** `slug`: from the label ("orders-db"); `number`: `1…n` */
  names?: "slug" | "number";
  /** ids of the elements the user has selected: marked, so "this" and "these" have a meaning */
  selected?: ReadonlySet<string>;
};

const DEFAULT_STROKE = "#1e1e1e";
const TAGS: Record<string, string> = {
  rectangle: "R",
  ellipse: "E",
  diamond: "D",
};
/** the fonts a patch can name (FONT_FAMILY in `@excalidraw/common`); hand-drawn is the default */
const FAMILIES: Record<number, string> = { 6: "serif", 7: "lilita", 8: "code" };

const escape = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\n/g, "&#10;");

const attrs = (
  pairs: Record<string, string | number | undefined | null | false>,
) =>
  Object.entries(pairs)
    .filter(
      ([, value]) =>
        value !== undefined &&
        value !== null &&
        value !== false &&
        value !== "",
    )
    .map(([key, value]) => ` ${key}="${escape(String(value))}"`)
    .join("");

const slug = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .slice(0, 3)
    .join("-")
    .slice(0, 24);

const round = (value: number) => Math.round(value);

export const buildView = (
  elements: readonly El[],
  options: ViewOptions = {},
): CanvasView => {
  const byId = new Map(elements.map((element) => [element.id, element]));

  // Tables are read off the canvas. A cell's name says which row and column it is, and the text
  // standing in it is shown as its label: one line per cell, changed like any labelled shape.
  const toBox = ({ id, x, y, width, height }: El) => ({
    id,
    x,
    y,
    w: width,
    h: height,
  });
  const rects = elements
    .filter((element) => element.type === "rectangle" && !element.angle)
    .map(toBox);
  const tableCells = readTables(rects);
  const cellTexts = readCellTexts(
    tableCells,
    rects,
    elements
      .filter(
        (element) =>
          element.type === "text" && !element.containerId && !element.angle,
      )
      .map(toBox),
  );
  const cellTextIds = new Set(cellTexts.values());
  const severalTables =
    new Set([...tableCells.values()].map((cell) => cell.table)).size > 1;

  /** a cell is named by where it is: `c2-3` is row 2, column 3 (`t2-c2-3` with several tables) */
  const cellName = (element: El) => {
    const cell = tableCells.get(element.id);
    return (
      cell &&
      `${severalTables ? `t${cell.table}-` : ""}c${cell.row}-${cell.col}`
    );
  };

  const labelOf = (element: El) => {
    const id =
      element.boundElements?.find((bound) => bound.type === "text")?.id ??
      cellTexts.get(element.id);
    const label = id ? byId.get(id) : undefined;
    return label?.type === "text" ? label : undefined;
  };
  /** shown with the shape it belongs to, not on a line of its own */
  const isLabel = (element: El) =>
    element.type === "text" &&
    (!!element.containerId || cellTextIds.has(element.id));

  const ids = new Map<string, string>();
  const names = new Map<string, string>();
  const prefixCount = new Map<string, number>();
  const name = (element: El) => {
    const existing = names.get(element.id);
    if (existing) {
      return existing;
    }
    let candidate: string;
    if (options.names === "number") {
      candidate = String(names.size + 1);
    } else {
      const text =
        element.type === "text"
          ? element.text
          : element.type === "frame"
          ? element.name ?? ""
          : element.type === "arrow" || element.type === "line"
          ? ""
          : labelOf(element)?.originalText ?? labelOf(element)?.text ?? "";
      const prefix =
        element.type === "arrow"
          ? "a"
          : element.type === "line"
          ? "l"
          : element.type[0];
      let base = cellName(element) ?? slug(text);
      if (!base || /^\d/.test(base)) {
        const count = (prefixCount.get(prefix) ?? 0) + 1;
        prefixCount.set(prefix, count);
        base = `${prefix}${count}`;
      }
      candidate = base;
      for (let n = 2; ids.has(candidate); n++) {
        candidate = `${base}-${n}`;
      }
    }
    ids.set(candidate, element.id);
    names.set(element.id, candidate);
    return candidate;
  };

  // name the shapes first, so arrows can refer to them wherever they are in the element order
  for (const element of elements) {
    if (!isLabel(element)) {
      name(element);
    }
  }

  /** an arrowhead by the name a patch has for it */
  const arrowhead = (head: string | null) => (head === "circle" ? "dot" : head);

  /** how a text is set, where that isn't the default */
  const lettering = (
    text: { fontFamily: unknown; textAlign: string },
    defaultAlign: string,
  ) => ({
    family: FAMILIES[text.fontFamily as number],
    align: text.textAlign !== defaultAlign && text.textAlign,
  });

  const style = (element: El) => ({
    fill: element.backgroundColor !== "transparent" && element.backgroundColor,
    stroke: element.strokeColor !== DEFAULT_STROKE && element.strokeColor,
    strokeStyle: element.strokeStyle !== "solid" && element.strokeStyle,
    strokeWidth: element.strokeWidth > 2 && element.strokeWidth,
    opacity: element.opacity !== 100 && element.opacity,
    roughness: element.roughness !== 1 && String(element.roughness),
  });
  const label = (element: El) => {
    const text = labelOf(element);
    return text
      ? `<B${attrs({
          // as typed, not as wrapped to fit
          text: text.originalText ?? text.text,
          stroke: text.strokeColor !== DEFAULT_STROKE && text.strokeColor,
          // a label is centred, the text of a table cell starts at its left
          ...lettering(text, text.containerId ? "center" : "left"),
        })} />`
      : "";
  };
  const end = (
    arrow: { x: number; y: number },
    binding: { elementId: string } | null,
    point: readonly [number, number],
  ) => {
    const bound = binding ? names.get(binding.elementId) : undefined;
    return bound
      ? `#${bound}`
      : `${round(arrow.x + point[0])},${round(arrow.y + point[1])}`;
  };

  const render = (element: El, indent: string): string => {
    const id = names.get(element.id)!;
    const selected = options.selected?.has(element.id) && "true";
    const rel = `${round(element.x)},${round(element.y)}`;
    switch (element.type) {
      case "rectangle":
      case "ellipse":
      case "diamond": {
        const tag = TAGS[element.type];
        const inner = label(element);
        const open = `${indent}<${tag}${attrs({
          id,
          selected,
          rel,
          w: round(element.width),
          h: round(element.height),
          ...style(element),
          // (a radius of its own is said as the number)
          corner:
            element.type !== "ellipse" &&
            element.roundness &&
            (element.roundness.value ?? "round"),
        })}`;
        return inner ? `${open}>${inner}</${tag}>` : `${open} />`;
      }
      case "text":
        return `${indent}<T${attrs({
          id,
          selected,
          rel,
          size: element.fontSize,
          ...lettering(element, "left"),
          stroke: element.strokeColor !== DEFAULT_STROKE && element.strokeColor,
          text: element.originalText ?? element.text,
        })} />`;
      case "arrow": {
        const inner = label(element);
        const open = `${indent}<A${attrs({
          id,
          selected,
          from: end(element, element.startBinding, element.points[0]),
          to: end(
            element,
            element.endBinding,
            element.points[element.points.length - 1],
          ),
          stroke: element.strokeColor !== DEFAULT_STROKE && element.strokeColor,
          strokeStyle: element.strokeStyle !== "solid" && element.strokeStyle,
          // an arrow points at its end and nowhere else unless it says so
          startArrowhead: arrowhead(element.startArrowhead),
          endArrowhead:
            element.endArrowhead !== "arrow" &&
            (arrowhead(element.endArrowhead) ?? "none"),
        })}`;
        return inner ? `${open}>${inner}</A>` : `${open} />`;
      }
      case "frame": {
        const children = elements
          .filter((child) => child.frameId === element.id && !isLabel(child))
          .map((child) => render(child, `${indent}  `));
        const open = `${indent}<F${attrs({
          id,
          selected,
          name: element.name,
          rel,
          w: round(element.width),
          h: round(element.height),
        })}`;
        return children.length
          ? `${open}>\n${children.join("\n")}\n${indent}</F>`
          : `${open} />`;
      }
      default:
        // something a patch can move, restyle or delete, but not read
        return `${indent}<X${attrs({
          id,
          selected,
          type: element.type,
          rel,
          w: round(element.width),
          h: round(element.height),
        })} />`;
    }
  };

  const lines = elements
    .filter(
      (element) =>
        !isLabel(element) && !(element.frameId && byId.has(element.frameId)),
    )
    .map((element) => render(element, ""));
  return { exml: `<S v="1.0" layout="rel">\n${lines.join("\n")}\n</S>`, ids };
};
