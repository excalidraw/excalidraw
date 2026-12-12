import {
  applyDarkModeFilter,
  DEFAULT_GRID_DARKNESS,
  GRID_STYLE,
  ISOMETRIC_COLUMN_WIDTH_RATIO,
  MAX_GRID_DARKNESS,
  MIN_GRID_DARKNESS,
  rgbToHex,
  THEME,
} from "@excalidraw/common";
import { clamp } from "@excalidraw/math";

import type { GridStyle } from "@excalidraw/common";

import type { StaticCanvasRenderConfig } from "../scene/types";
import type { Zoom } from "../types";

/**
 * The grid's grey levels (the r, g and b channels, 0–255) at a few
 * darknesses, linearly interpolated in between:
 *
 * | darkness                     | regular        | bold           |
 * | ---------------------------- | -------------- | -------------- |
 * | `MIN_GRID_DARKNESS` (0)      | 242 (#f2f2f2)  | 236 (#ececec)  |
 * | `DEFAULT_GRID_DARKNESS` (20) | 229 (#e5e5e5)  | 221 (#dddddd)  |
 * | `MAX_GRID_DARKNESS` (100)    | 112 (#707070)  | 96 (#606060)   |
 *
 * The default is the grid's original colors. The lightest is still faintly
 * visible on a white canvas, the darkest is a dark grey, not black, and bold
 * lines are darker than regular ones throughout. In the dark theme, the
 * colors go through the dark mode filter, like elements.
 */
export const GRID_GREY_LEVELS = {
  darkness: [MIN_GRID_DARKNESS, DEFAULT_GRID_DARKNESS, MAX_GRID_DARKNESS],
  regular: [242, 229, 112],
  bold: [236, 221, 96],
} as const;

const getGreyLevel = (
  levels: readonly number[],
  gridDarkness: number,
): number => {
  const stops = GRID_GREY_LEVELS.darkness;
  const darkness = clamp(gridDarkness, stops[0], stops[stops.length - 1]);
  let index = 1;
  while (index < stops.length - 1 && darkness > stops[index]) {
    index++;
  }
  const ratio =
    (darkness - stops[index - 1]) / (stops[index] - stops[index - 1]);
  return Math.round(
    levels[index - 1] + (levels[index] - levels[index - 1]) * ratio,
  );
};

/** the colors of the grid's bold and regular lines, as drawn in the theme */
export const getGridLineColors = (
  gridDarkness: number,
  theme: StaticCanvasRenderConfig["theme"],
): { bold: string; regular: string } => {
  const toColor = (levels: readonly number[]) => {
    const level = getGreyLevel(levels, gridDarkness);
    return applyDarkModeFilter(
      rgbToHex(level, level, level),
      theme === THEME.DARK,
    );
  };
  return {
    bold: toColor(GRID_GREY_LEVELS.bold),
    regular: toColor(GRID_GREY_LEVELS.regular),
  };
};

export type GridRenderOptions = {
  /** grid cell size in scene units */
  gridSize: number;
  /** every `gridStep`-th line is bold; setting to 1 disables bold lines */
  gridStep: number;
  gridStyle: GridStyle;
  /** see `GRID_GREY_LEVELS` */
  gridDarkness: number;
  scrollX: number;
  scrollY: number;
  zoom: Zoom;
  theme: StaticCanvasRenderConfig["theme"];
  /** viewport size in scene units */
  width: number;
  height: number;
  /** backing-store scale (device pixels per CSS pixel) */
  scale: number;
};

/** below this on-screen cell size (CSS px), regular lines are not drawn */
const MIN_REGULAR_CELL_SIZE = 10;

const createGridContext = ({
  gridSize,
  gridDarkness,
  zoom,
  theme,
  scale,
}: GridRenderOptions) => {
  const actualGridSize = gridSize * zoom.value;

  const spaceWidth = 1 / zoom.value;

  // scene units → device pixels
  const devicePixels = zoom.value * scale;

  // A line at least a device pixel wide is drawn a whole number of device
  // pixels wide and centered to cover them exactly — on the half pixel when
  // the count is odd. Straddling a pixel boundary renders it as two lighter
  // pixels, which is how the grid looked at every zoom but 100%. Thinner
  // lines (zoomed far out) keep their sub-pixel width: their lightness is
  // the point.
  const snap = (
    position: number,
    maxWidthInCssPixels: number,
    /** the width at zoom >= 1, in CSS pixels */
    widthInCssPixels = 1,
  ) => {
    // a line is `min(width / zoom, max)` scene units wide; computed straight
    // in device pixels, so `(1 / zoom) × zoom` never lands just under 1
    const widthInDevicePixels = Math.min(
      widthInCssPixels * scale,
      maxWidthInCssPixels * devicePixels,
    );
    if (widthInDevicePixels < 1) {
      return { position, lineWidth: widthInDevicePixels / devicePixels };
    }
    const wholeWidth = Math.round(widthInDevicePixels);
    const center = wholeWidth % 2 ? 0.5 : 0;
    return {
      position:
        (Math.round(position * devicePixels - center) + center) / devicePixels,
      lineWidth: wholeWidth / devicePixels,
    };
  };

  const getLineDash = (lineWidth: number) => [
    lineWidth * 3,
    spaceWidth + (lineWidth + spaceWidth),
  ];

  return {
    /** don't render regular lines when zoomed out and they're barely visible */
    skipRegular: actualGridSize < MIN_REGULAR_CELL_SIZE,
    snap,
    getLineDash,
    colors: getGridLineColors(gridDarkness, theme),
  };
};

/**
 * strokes one grid line, dashed unless bold
 *
 * @param dashAnchor how far, along the line, its start is from where the
 *  dashes start (in scene units), so that the dashes stay in place in the
 *  scene when the line's ends move with the viewport. Without it, the dashes
 *  start at the line's start.
 */
const strokeGridLine = (
  context: CanvasRenderingContext2D,
  grid: ReturnType<typeof createGridContext>,
  isBold: boolean,
  lineWidth: number,
  from: readonly [number, number],
  to: readonly [number, number],
  dashAnchor?: number,
) => {
  context.lineWidth = lineWidth;
  context.beginPath();
  const lineDash = isBold ? [] : grid.getLineDash(lineWidth);
  context.setLineDash(lineDash);
  if (dashAnchor !== undefined && lineDash.length) {
    const period = lineDash.reduce((sum, length) => sum + length, 0);
    context.lineDashOffset = ((dashAnchor % period) + period) % period;
  }
  context.strokeStyle = isBold ? grid.colors.bold : grid.colors.regular;
  context.moveTo(from[0], from[1]);
  context.lineTo(to[0], to[1]);
  context.stroke();
};

const strokeVerticalLines = (
  context: CanvasRenderingContext2D,
  options: GridRenderOptions,
  grid: ReturnType<typeof createGridContext>,
) => {
  const { gridSize, gridStep, scrollX, scrollY, width, height } = options;
  const offsetX = (scrollX % gridSize) - gridSize;
  const offsetY = (scrollY % gridSize) - gridSize;

  for (let x = offsetX; x < offsetX + width + gridSize * 2; x += gridSize) {
    const isBold =
      gridStep > 1 && Math.round(x - scrollX) % (gridStep * gridSize) === 0;
    if (!isBold && grid.skipRegular) {
      continue;
    }

    const { position, lineWidth } = grid.snap(x, isBold ? 4 : 1);
    strokeGridLine(
      context,
      grid,
      isBold,
      lineWidth,
      [position, offsetY - gridSize],
      [position, Math.ceil(offsetY + height + gridSize * 2)],
    );
  }
};

const strokeHorizontalLines = (
  context: CanvasRenderingContext2D,
  options: GridRenderOptions,
  grid: ReturnType<typeof createGridContext>,
) => {
  const { gridSize, gridStep, scrollX, scrollY, width, height } = options;
  const offsetX = (scrollX % gridSize) - gridSize;
  const offsetY = (scrollY % gridSize) - gridSize;

  for (let y = offsetY; y < offsetY + height + gridSize * 2; y += gridSize) {
    const isBold =
      gridStep > 1 && Math.round(y - scrollY) % (gridStep * gridSize) === 0;
    if (!isBold && grid.skipRegular) {
      continue;
    }

    const { position, lineWidth } = grid.snap(y, isBold ? 4 : 1);
    strokeGridLine(
      context,
      grid,
      isBold,
      lineWidth,
      [offsetX - gridSize, position],
      [Math.ceil(offsetX + width + gridSize * 2), position],
    );
  }
};

/** square grid: vertical and horizontal lines */
const drawLinesGrid = (
  context: CanvasRenderingContext2D,
  options: GridRenderOptions,
) => {
  const grid = createGridContext(options);
  strokeVerticalLines(context, options, grid);
  strokeHorizontalLines(context, options, grid);
};

/** ruled paper: the square grid's horizontal lines only */
const drawRuledGrid = (
  context: CanvasRenderingContext2D,
  options: GridRenderOptions,
) => {
  const grid = createGridContext(options);
  strokeHorizontalLines(context, options, grid);
};

/**
 * a dot on every square grid vertex; the vertices where two bold lines would
 * cross get a bigger, bold dot
 */
const drawDotsGrid = (
  context: CanvasRenderingContext2D,
  options: GridRenderOptions,
) => {
  const { gridSize, gridStep, scrollX, scrollY, width, height } = options;
  const grid = createGridContext(options);

  const isBoldAt = (position: number, scroll: number) =>
    gridStep > 1 && Math.round(position - scroll) % (gridStep * gridSize) === 0;

  for (const isBold of [false, true]) {
    if (isBold ? gridStep <= 1 : grid.skipRegular) {
      continue;
    }
    // bold dots only sit on bold vertices: step over the others
    const step = isBold ? gridSize * gridStep : gridSize;
    const offsetX = (scrollX % step) - step;
    const offsetY = (scrollY % step) - step;
    // dots are sized like the lines' width, but bigger: 2 CSS pixels for
    // regular dots and 3 for bold ones at zoom >= 1. At most a few device
    // pixels wide, a square is indistinguishable from a disc, and much
    // cheaper to fill than an arc: one fillRect each, no path.
    const diameterInCssPixels = isBold ? 3 : 2;
    const maxDiameter = isBold ? 6 : 2;

    context.fillStyle = isBold ? grid.colors.bold : grid.colors.regular;
    for (let x = offsetX; x < offsetX + width + step * 2; x += step) {
      const isBoldX = isBold || isBoldAt(x, scrollX);
      const snappedX = grid.snap(x, maxDiameter, diameterInCssPixels);
      const size = snappedX.lineWidth;
      const left = snappedX.position - size / 2;
      for (let y = offsetY; y < offsetY + height + step * 2; y += step) {
        // a regular dot gives way to a bold one
        if (!isBold && isBoldX && isBoldAt(y, scrollY)) {
          continue;
        }
        const snappedY = grid.snap(y, maxDiameter, diameterInCssPixels);
        context.fillRect(left, snappedY.position - size / 2, size, size);
      }
    }
  }
};

/**
 * isometric grid: vertical lines and two families of lines at ±30° from the
 * horizontal, see `ISOMETRIC_COLUMN_WIDTH_RATIO` for the geometry. Their
 * dashes stay in place in the scene while panning.
 */
const drawIsometricGrid = (
  context: CanvasRenderingContext2D,
  options: GridRenderOptions,
) => {
  const { gridSize, gridStep, scrollX, scrollY, width, height } = options;
  const grid = createGridContext(options);
  const columnWidth = gridSize * ISOMETRIC_COLUMN_WIDTH_RATIO;
  const slope = 1 / Math.sqrt(3);

  const isBoldIndex = (index: number) =>
    gridStep > 1 && Math.abs(index) % gridStep === 0;

  // the viewport in scene coordinates, with a cell of margin around it
  const minX = -scrollX - gridSize;
  const maxX = -scrollX + width + gridSize;
  const minY = -scrollY - gridSize;
  const maxY = -scrollY + height + gridSize;

  // vertical lines
  for (
    let i = Math.floor(minX / columnWidth);
    i <= Math.ceil(maxX / columnWidth);
    i++
  ) {
    const isBold = isBoldIndex(i);
    if (!isBold && grid.skipRegular) {
      continue;
    }
    const { position, lineWidth } = grid.snap(
      i * columnWidth + scrollX,
      isBold ? 4 : 1,
    );
    strokeGridLine(
      context,
      grid,
      isBold,
      lineWidth,
      [position, minY + scrollY],
      [position, maxY + scrollY],
      // dashes anchored at the scene's y = 0
      minY,
    );
  }

  // sloped lines: `y = direction × x / √3 + index × gridSize`
  for (const direction of [1, -1]) {
    // the intercepts of the lines crossing the viewport's corners
    const intercepts = [minX, maxX].flatMap((x) =>
      [minY, maxY].map((y) => y - direction * x * slope),
    );
    const minIndex = Math.floor(Math.min(...intercepts) / gridSize);
    const maxIndex = Math.ceil(Math.max(...intercepts) / gridSize);
    for (let index = minIndex; index <= maxIndex; index++) {
      const isBold = isBoldIndex(index);
      if (!isBold && grid.skipRegular) {
        continue;
      }
      // sloped lines can't be aligned to device pixels, only sized
      const { lineWidth } = grid.snap(0, isBold ? 4 : 1);
      const intercept = index * gridSize;
      strokeGridLine(
        context,
        grid,
        isBold,
        lineWidth,
        [minX + scrollX, direction * minX * slope + intercept + scrollY],
        [maxX + scrollX, direction * maxX * slope + intercept + scrollY],
        // dashes anchored at the scene's x = 0 (a 30° line is 1 / cos 30°
        // long per unit of x)
        minX / ISOMETRIC_COLUMN_WIDTH_RATIO,
      );
    }
  }
};

const gridRenderers: Record<
  GridStyle,
  (context: CanvasRenderingContext2D, options: GridRenderOptions) => void
> = {
  [GRID_STYLE.lines]: drawLinesGrid,
  [GRID_STYLE.dots]: drawDotsGrid,
  [GRID_STYLE.ruled]: drawRuledGrid,
  [GRID_STYLE.isometric]: drawIsometricGrid,
};

/**
 * Draws the canvas background grid. Expects the context to be scaled by the
 * zoom already: all coordinates are in scene units, offset by the scroll.
 */
export const renderBackgroundGrid = (
  context: CanvasRenderingContext2D,
  options: GridRenderOptions,
) => {
  const draw = gridRenderers[options.gridStyle] ?? drawLinesGrid;
  context.save();
  draw(context, options);
  context.restore();
};
