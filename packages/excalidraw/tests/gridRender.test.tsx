import React from "react";

import { getGridPoint, MAX_GRID_DARKNESS, THEME } from "@excalidraw/common";

import { Excalidraw } from "../index";
import { getGridLineColors } from "../renderer/grid";

import { API } from "./helpers/api";
import { render, waitFor } from "./test-utils";
import { GlobalTestState } from "./test-utils";

import type { NormalizedZoomValue } from "../types";

type CanvasEvent = {
  type: string;
  transform: [number, number, number, number, number, number];
  props: Record<string, any>;
};

type Segment = {
  bold: boolean;
  /** line width in device pixels */
  width: number;
  from: [number, number];
  to: [number, number];
};

type Dot = {
  bold: boolean;
  /** center and radius in scene coordinates */
  x: number;
  y: number;
  radius: number;
  /** the dot's bounding box edges, in device pixels */
  left: number;
  top: number;
};

const toDevice = (
  [a, , , d, e, f]: CanvasEvent["transform"],
  x: number,
  y: number,
): [number, number] => [a * x + e, d * y + f];

const round = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * the static canvas's grid strokes, one line per stroked path: its style and
 * its path (the scene is empty, so the grid is all that is stroked)
 */
const getGridStrokes = () => {
  const context = GlobalTestState.canvas.getContext("2d") as any;
  const strokes: string[] = [];
  let style = "";
  let lineWidth = 0;
  let dash = "";
  let fill = "";
  for (const event of context.__getEvents() as CanvasEvent[]) {
    switch (event.type) {
      case "strokeStyle":
        style = event.props.value;
        break;
      case "fillStyle":
        fill = event.props.value;
        break;
      case "lineWidth":
        lineWidth = round(event.props.value);
        break;
      case "setLineDash":
        dash = event.props.segments.map(round).join(",");
        break;
      case "stroke":
      case "fill":
        strokes.push(
          `${event.type} ${event.type === "stroke" ? style : fill} ${
            event.type === "stroke" ? `w=${lineWidth} dash=[${dash}] ` : ""
          }${event.props.path
            .filter((part: CanvasEvent) => part.type !== "beginPath")
            .map(
              (part: CanvasEvent) =>
                `${part.type}${
                  part.type === "arc" || part.type === "rect"
                    ? `(${Object.values(part.props)
                        .slice(0, 3)
                        .map((value) => round(value as number))
                        .join(",")})`
                    : `(${round(part.props.x)},${round(part.props.y)})`
                }`,
            )
            .join(" ")}`,
        );
        break;
    }
  }
  return strokes;
};

/** the grid's stroked segments and filled dots, in device pixels */
const getGridShapes = () => {
  const context = GlobalTestState.canvas.getContext("2d") as any;
  const segments: Segment[] = [];
  const dots: Dot[] = [];
  let dashed = false;
  let lineWidth = 0;
  let style = "";
  let pastBackground = false;
  for (const event of context.__getEvents() as CanvasEvent[]) {
    if (event.type === "setLineDash") {
      dashed = event.props.segments.length > 0;
    } else if (event.type === "lineWidth") {
      lineWidth = event.props.value;
    } else if (event.type === "fillStyle") {
      style = event.props.value;
    } else if (event.type === "stroke") {
      const [moveTo, lineTo] = event.props.path.filter(
        (part: CanvasEvent) => part.type !== "beginPath",
      );
      segments.push({
        bold: !dashed,
        width: lineWidth * event.transform[0],
        from: toDevice(moveTo.transform, moveTo.props.x, moveTo.props.y),
        to: toDevice(lineTo.transform, lineTo.props.x, lineTo.props.y),
      });
    } else if (event.type === "fillRect" && pastBackground) {
      const { x, y, width } = event.props;
      const [left, top] = toDevice(event.transform, x, y);
      dots.push({
        // the bold color is the darker one
        bold: style === "#dddddd",
        x: x + width / 2,
        y: y + width / 2,
        radius: width / 2,
        left,
        top,
      });
    } else if (event.type === "restore") {
      // the canvas bootstrap paints the background first
      pastBackground = true;
    }
  }
  return { segments, dots };
};

const fraction = (value: number) => value - Math.floor(value);
const isWhole = (value: number) => Math.abs(value - Math.round(value)) < 1e-6;

const renderGridAt = async (zoom: number, scrollX: number, scrollY: number) => {
  const context = GlobalTestState.canvas.getContext("2d") as any;
  context.__clearEvents();
  API.setAppState({
    zoom: { value: zoom as NormalizedZoomValue },
    scrollX,
    scrollY,
  });
  return waitFor(() => {
    const { segments, dots } = getGridShapes();
    expect(segments.length + dots.length).toBeGreaterThan(0);
    return getGridStrokes();
  });
};

describe("grid rendering", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
    API.setAppState({ width: 160, height: 100, gridModeEnabled: true });
  });

  // recorded before the grid drawing moved out of staticScene.ts: the
  // "lines" grid must keep drawing exactly the same strokes
  it.each([
    [THEME.LIGHT, 1, 3.3, -7.77],
    [THEME.LIGHT, 1.5, 3.3, -7.77],
    [THEME.LIGHT, 0.3, -41.2, 17.5],
    [THEME.DARK, 1.9, 0, 0],
  ])(
    "draws the lines grid unchanged (%s theme, zoom %s)",
    async (theme, zoom, scrollX, scrollY) => {
      API.setAppState({ theme });
      expect(await renderGridAt(zoom, scrollX, scrollY)).toMatchSnapshot();
    },
  );

  it.each(["lines", "dots", "ruled", "isometric"] as const)(
    "draws the %s grid as dark as set, filtered in the dark theme",
    async (gridStyle) => {
      API.setAppState({ gridStyle, gridDarkness: MAX_GRID_DARKNESS });
      const colors = async () => {
        await renderGridAt(1, 0, 0);
        const events = (
          GlobalTestState.canvas.getContext("2d") as any
        ).__getEvents() as CanvasEvent[];
        // past the background, which the canvas bootstrap paints first
        const grid = events.slice(
          events.findIndex((event) => event.type === "restore"),
        );
        return new Set(
          grid
            .filter(
              (event) =>
                event.type === "strokeStyle" || event.type === "fillStyle",
            )
            .map((event) => event.props.value),
        );
      };
      const darkest = getGridLineColors(MAX_GRID_DARKNESS, THEME.LIGHT);
      const expected = (theme: typeof THEME.LIGHT | typeof THEME.DARK) => {
        const { bold, regular } = getGridLineColors(MAX_GRID_DARKNESS, theme);
        // ruled and lines draw both, the others too at this size
        return new Set([regular, bold]);
      };
      expect(await colors()).toEqual(expected(THEME.LIGHT));
      expect(darkest.bold).not.toBe("#dddddd");
      API.setAppState({ theme: THEME.DARK });
      expect(await colors()).toEqual(expected(THEME.DARK));
    },
  );

  describe("ruled", () => {
    it("draws horizontal lines only, centered on device pixels", async () => {
      API.setAppState({ gridStyle: "ruled" });
      for (const zoom of [1, 1.5, 1.9, 2.2]) {
        await renderGridAt(zoom, 3.3, -7.77);
        const { segments, dots } = getGridShapes();
        expect(segments.length).toBeGreaterThan(0);
        expect(dots).toHaveLength(0);
        for (const { from, to, width } of segments) {
          expect(from[1]).toBeCloseTo(to[1], 9);
          expect(Math.abs(fraction(from[1]) - 0.5)).toBeLessThan(1e-6);
          expect(width).toBeCloseTo(1, 9);
        }
      }
    });

    it("draws the same horizontal lines as the lines grid", async () => {
      await renderGridAt(1.5, 3.3, -7.77);
      const horizontal = getGridShapes().segments.filter(
        ({ from, to }) => from[1] === to[1],
      );
      API.setAppState({ gridStyle: "ruled" });
      await renderGridAt(1.5, 3.3, -7.77);
      expect(getGridShapes().segments).toEqual(horizontal);
    });
  });

  describe("dots", () => {
    it("puts a dot on every grid vertex, covering whole device pixels", async () => {
      API.setAppState({ gridStyle: "dots" });
      for (const zoom of [1, 1.5, 1.9, 2.2]) {
        await renderGridAt(zoom, 3.3, -7.77);
        const { segments, dots } = getGridShapes();
        expect(segments).toHaveLength(0);
        expect(dots.length).toBeGreaterThan(0);
        for (const dot of dots) {
          // 2 device pixels wide, 3 when bold
          expect(dot.radius * 2 * zoom).toBeCloseTo(dot.bold ? 3 : 2, 9);
          expect(isWhole(dot.left)).toBe(true);
          expect(isWhole(dot.top)).toBe(true);
          // on a vertex, give or take the device pixel snaps of the scroll
          // and of the dot
          for (const [position, scroll] of [
            [dot.x, 3.3],
            [dot.y, -7.77],
          ]) {
            const scene = position - scroll;
            expect(
              Math.abs(scene - Math.round(scene / 20) * 20) * zoom,
            ).toBeLessThanOrEqual(1 + 1e-6);
          }
          // bold dots where bold lines would cross, every 5 × 20
          if (dot.bold) {
            expect(Math.round((dot.x - 3.3) / 20) % 5 === 0).toBe(true);
            expect(Math.round((dot.y + 7.77) / 20) % 5 === 0).toBe(true);
          }
        }
        expect(dots.some((dot) => dot.bold)).toBe(true);
      }
    });

    it("draws only the bold dots when cells are tiny", async () => {
      API.setAppState({ gridStyle: "dots" });
      await renderGridAt(0.3, 0, 0);
      const { dots } = getGridShapes();
      expect(dots.length).toBeGreaterThan(0);
      expect(dots.every((dot) => dot.bold)).toBe(true);
    });
  });

  describe("isometric", () => {
    const SIZE = 20;
    const COLUMN = (SIZE * Math.sqrt(3)) / 2;

    it("draws vertical lines centered on device pixels, and ±30° lines", async () => {
      API.setAppState({ gridStyle: "isometric" });
      for (const zoom of [1, 1.5, 1.9, 2.2]) {
        await renderGridAt(zoom, 3.3, -7.77);
        const { segments } = getGridShapes();
        const slopes = new Set<string>();
        for (const { from, to } of segments) {
          if (Math.abs(from[0] - to[0]) < 1e-9) {
            slopes.add("vertical");
            expect(Math.abs(fraction(from[0]) - 0.5)).toBeLessThan(1e-6);
          } else {
            const slope = (to[1] - from[1]) / (to[0] - from[0]);
            expect(Math.abs(slope)).toBeCloseTo(1 / Math.sqrt(3), 9);
            slopes.add(slope > 0 ? "down" : "up");
          }
        }
        expect([...slopes].sort()).toEqual(["down", "up", "vertical"]);
      }
    });

    it("draws lines through the lattice vertices, bold every grid step", async () => {
      API.setAppState({ gridStyle: "isometric" });
      // whole scroll at zoom 1: no device pixel snap, exact positions
      await renderGridAt(1, 0, 0);
      const { segments } = getGridShapes();
      const vertical = segments.filter(({ from, to }) => from[0] === to[0]);
      const sloped = segments.filter(({ from, to }) => from[0] !== to[0]);
      // vertical lines on columns `i × w`, moved by at most half a device
      // pixel to be centered on one
      for (const { from, bold } of vertical) {
        const column = Math.round(from[0] / COLUMN);
        expect(Math.abs(from[0] - column * COLUMN)).toBeLessThanOrEqual(0.5);
        expect(bold).toBe(column % 5 === 0);
      }
      // sloped lines through the vertices `(i × w, j × size + i × size / 2)`
      for (const { from, to, bold } of sloped) {
        const slope = (to[1] - from[1]) / (to[0] - from[0]);
        const intercept = from[1] - slope * from[0];
        expect(intercept / SIZE).toBeCloseTo(Math.round(intercept / SIZE), 6);
        expect(bold).toBe(Math.round(intercept / SIZE) % 5 === 0);
        for (const i of [-1, 0, 1, 2, 3]) {
          const y = slope * i * COLUMN + intercept;
          const row = (y - (i * SIZE) / 2) / SIZE;
          expect(row).toBeCloseTo(Math.round(row), 6);
        }
      }
    });

    it("keeps its dashes in place in the scene while panning", async () => {
      API.setAppState({ gridStyle: "isometric" });
      const context = GlobalTestState.canvas.getContext("2d") as any;
      // whole scrolls at zoom 1 (no device pixel snap of the scroll)
      for (const [scrollX, scrollY] of [
        [0, 0],
        [3, 7],
        [-11, 5],
        [37, -23],
      ]) {
        await renderGridAt(1, scrollX, scrollY);
        let period = 0;
        let offset = 0;
        let dashedLines = 0;
        for (const event of context.__getEvents() as CanvasEvent[]) {
          if (event.type === "setLineDash") {
            period = event.props.segments.reduce(
              (sum: number, length: number) => sum + length,
              0,
            );
          } else if (event.type === "lineDashOffset") {
            offset = event.props.value;
          } else if (event.type === "stroke" && period) {
            const [moveTo, lineTo] = event.props.path.filter(
              (part: CanvasEvent) => part.type !== "beginPath",
            );
            const isVertical = moveTo.props.x === lineTo.props.x;
            // how far, along the line, its start is from the scene's
            // x = 0 (sloped) or y = 0 (vertical)
            const distance = isVertical
              ? moveTo.props.y - scrollY
              : (moveTo.props.x - scrollX) / (Math.sqrt(3) / 2);
            // the dash pattern starts over there
            const phase = (((distance - offset) % period) + period) % period;
            expect(Math.min(phase, period - phase)).toBeLessThan(1e-6);
            dashedLines++;
          }
        }
        expect(dashedLines).toBeGreaterThan(0);
      }
    });

    it("draws its lines through the vertices isometric snapping uses", async () => {
      API.setAppState({ gridStyle: "isometric" });
      // whole scroll at zoom 1: scene and device coordinates are the same
      await renderGridAt(1, 0, 0);
      const { segments } = getGridShapes();
      const isOnALine = (isOnLine: (segment: Segment) => boolean) =>
        segments.some(isOnLine);
      for (let x = 7; x < 160; x += 23) {
        for (let y = 5; y < 100; y += 17) {
          const [vertexX, vertexY] = getGridPoint(x, y, {
            size: SIZE,
            type: "isometric",
          });
          // on a vertical line (give or take its device pixel snap)…
          expect(
            isOnALine(
              ({ from, to }) =>
                from[0] === to[0] && Math.abs(from[0] - vertexX) <= 0.5,
            ),
          ).toBe(true);
          // …and on a line of each slope
          for (const direction of [1, -1]) {
            expect(
              isOnALine(({ from, to }) => {
                if (from[0] === to[0]) {
                  return false;
                }
                const slope = (to[1] - from[1]) / (to[0] - from[0]);
                return (
                  Math.sign(slope) === direction &&
                  Math.abs(from[1] + slope * (vertexX - from[0]) - vertexY) <
                    1e-6
                );
              }),
            ).toBe(true);
          }
        }
      }
    });

    it("draws only the bold lines when cells are tiny", async () => {
      API.setAppState({ gridStyle: "isometric" });
      await renderGridAt(0.3, 0, 0);
      const { segments } = getGridShapes();
      expect(segments.length).toBeGreaterThan(0);
      expect(segments.every((segment) => segment.bold)).toBe(true);
    });
  });
});
