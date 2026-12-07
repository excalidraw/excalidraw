// Ported from roughjs@4.6.4 (src/generator.ts): https://github.com/pshihn/rough/blob/7944f1c/src/generator.ts
// MIT License, Copyright (c) 2019 Preet Shihn. See LICENSE.

import { randomSeed } from "@excalidraw/math";

import { curveToBezier } from "@excalidraw/math";

import { pointsOnBezierCurves } from "@excalidraw/math";

import {
  line,
  solidFillPolygon,
  patternFillPolygons,
  rectangle,
  ellipseWithParams,
  generateEllipseParams,
  linearPath,
  ellipseArc,
  ellipseArcFill,
  curve,
  isPointGroups,
  svgPath,
} from "./renderer";

import { pointsOnPath } from "./pointsOnPath";

import type {
  Config,
  Options,
  Drawable,
  OpSet,
  Op,
  ResolvedOptions,
  PathInfo,
} from "./core";
import type { Point } from "./geometry";

const NOS = "none";

export class RoughGenerator {
  private config: Config;

  defaultOptions: ResolvedOptions = {
    maxRandomnessOffset: 2,
    roughness: 1,
    bowing: 1,
    stroke: "#000",
    strokeWidth: 1,
    curveTightness: 0,
    curveFitting: 0.95,
    curveStepCount: 9,
    fillStyle: "hachure",
    fillWeight: -1,
    hachureAngle: -41,
    hachureGap: -1,
    dashOffset: -1,
    dashGap: -1,
    zigzagOffset: -1,
    seed: 0,
    disableMultiStroke: false,
    disableMultiStrokeFill: false,
    preserveVertices: false,
    fillShapeRoughnessGain: 0.8,
  };

  constructor(config?: Config) {
    this.config = config || {};
    if (this.config.options) {
      this.defaultOptions = this._o(this.config.options);
    }
  }

  static newSeed(): number {
    return randomSeed();
  }

  private _o(options?: Options): ResolvedOptions {
    return options
      ? Object.assign({}, this.defaultOptions, options)
      : this.defaultOptions;
  }

  private _d(shape: string, sets: OpSet[], options: ResolvedOptions): Drawable {
    return { shape, sets: sets || [], options: options || this.defaultOptions };
  }

  line(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    options?: Options,
  ): Drawable {
    const o = this._o(options);
    return this._d("line", [line(x1, y1, x2, y2, o)], o);
  }

  rectangle(
    x: number,
    y: number,
    width: number,
    height: number,
    options?: Options,
  ): Drawable {
    const o = this._o(options);
    const paths = [];
    const outline = rectangle(x, y, width, height, o);
    if (o.fill) {
      const points: Point[] = [
        [x, y],
        [x + width, y],
        [x + width, y + height],
        [x, y + height],
      ];
      if (o.fillStyle === "solid") {
        paths.push(solidFillPolygon([points], o));
      } else {
        paths.push(patternFillPolygons([points], o));
      }
    }
    if (o.stroke !== NOS) {
      paths.push(outline);
    }
    return this._d("rectangle", paths, o);
  }

  ellipse(
    x: number,
    y: number,
    width: number,
    height: number,
    options?: Options,
  ): Drawable {
    const o = this._o(options);
    const paths: OpSet[] = [];
    const ellipseParams = generateEllipseParams(width, height, o);
    const ellipseResponse = ellipseWithParams(x, y, o, ellipseParams);
    if (o.fill) {
      if (o.fillStyle === "solid") {
        const shape = ellipseWithParams(x, y, o, ellipseParams).opset;
        shape.type = "fillPath";
        paths.push(shape);
      } else {
        paths.push(patternFillPolygons([ellipseResponse.estimatedPoints], o));
      }
    }
    if (o.stroke !== NOS) {
      paths.push(ellipseResponse.opset);
    }
    return this._d("ellipse", paths, o);
  }

  circle(x: number, y: number, diameter: number, options?: Options): Drawable {
    const ret = this.ellipse(x, y, diameter, diameter, options);
    ret.shape = "circle";
    return ret;
  }

  linearPath(points: Point[], options?: Options): Drawable {
    const o = this._o(options);
    return this._d("linearPath", [linearPath(points, false, o)], o);
  }

  /**
   * A wedge of an ellipse centred at `x`, `y`: the arc starting at `start`
   * and running over `sweep` (radians, clockwise on screen, 0 = 3 o'clock;
   * the ellipse's parametric angles), closed through the centre.
   */
  ellipseArc(
    x: number,
    y: number,
    width: number,
    height: number,
    start: number,
    sweep: number,
    options?: Options,
  ): Drawable {
    const o = this._o(options);
    const paths: OpSet[] = [];
    const arc = ellipseArc(x, y, width, height, start, sweep, o);
    if (o.fill) {
      paths.push(ellipseArcFill(x, y, start, sweep, arc, o));
    }
    if (o.stroke !== NOS) {
      paths.push(arc.opset);
    }
    return this._d("ellipseArc", paths, o);
  }

  /**
   * `points` may also be several groups of points sharing their boundary
   * points, see the renderer's `curve()`.
   */
  curve(points: Point[] | Point[][], options?: Options): Drawable {
    const o = this._o(options);
    const paths: OpSet[] = [];
    const outline = curve(points, o);
    const groups = (isPointGroups(points) ? points : [points]).filter(
      (group) => group.length > 1,
    );
    if (
      o.fill &&
      o.fill !== NOS &&
      (groups.length > 1 || groups[0]?.length >= 3)
    ) {
      if (o.fillStyle === "solid") {
        const fillShape = curve(points, {
          ...o,
          disableMultiStroke: true,
          roughness: o.roughness ? o.roughness + o.fillShapeRoughnessGain : 0,
        });
        paths.push({
          type: "fillPath",
          ops: this._mergedShape(fillShape.ops),
        });
      } else {
        const polyPoints = groups.flatMap((group) =>
          group.length < 3
            ? // the fillers rotate the points in place: hand them a copy, not
              // the caller's points
              group.map(([x, y]): Point => [x, y])
            : pointsOnBezierCurves(
                // a lone curve keeps the fill roughjs gives it
                curveToBezier(group, 0, groups.length > 1),
                10,
                (1 + o.roughness) / 2,
              ),
        );
        paths.push(patternFillPolygons([polyPoints], o));
      }
    }
    if (o.stroke !== NOS) {
      paths.push(outline);
    }
    return this._d("curve", paths, o);
  }

  polygon(points: Point[], options?: Options): Drawable {
    const o = this._o(options);
    const paths: OpSet[] = [];
    const outline = linearPath(points, true, o);
    if (o.fill) {
      if (o.fillStyle === "solid") {
        paths.push(solidFillPolygon([points], o));
      } else {
        // the fillers rotate the points in place and back, leaving float
        // drift in them: hand them a copy, not the caller's (e.g. an
        // Excalidraw element's) points
        paths.push(
          patternFillPolygons([points.map(([x, y]): Point => [x, y])], o),
        );
      }
    }
    if (o.stroke !== NOS) {
      paths.push(outline);
    }
    return this._d("polygon", paths, o);
  }

  path(d: string, options?: Options): Drawable {
    const o = this._o(options);
    const paths: OpSet[] = [];
    if (!d) {
      return this._d("path", paths, o);
    }
    d = (d || "")
      .replace(/\n/g, " ")
      .replace(/(-\s)/g, "-")
      .replace("/(ss)/g", " ");

    const hasFill = o.fill && o.fill !== "transparent" && o.fill !== NOS;
    const hasStroke = o.stroke !== NOS;
    const simplified = !!(o.simplification && o.simplification < 1);
    const distance = simplified
      ? 4 - 4 * (o.simplification || 1)
      : (1 + o.roughness) / 2;
    const sets = pointsOnPath(d, 1, distance);
    const shape = svgPath(d, o);

    if (hasFill) {
      if (o.fillStyle === "solid") {
        if (sets.length === 1) {
          const fillShape = svgPath(d, {
            ...o,
            disableMultiStroke: true,
            roughness: o.roughness ? o.roughness + o.fillShapeRoughnessGain : 0,
          });
          paths.push({
            type: "fillPath",
            ops: this._mergedShape(fillShape.ops),
          });
        } else {
          paths.push(solidFillPolygon(sets, o));
        }
      } else {
        paths.push(patternFillPolygons(sets, o));
      }
    }
    if (hasStroke) {
      if (simplified) {
        sets.forEach((set) => {
          paths.push(linearPath(set, false, o));
        });
      } else {
        paths.push(shape);
      }
    }

    return this._d("path", paths, o);
  }

  opsToPath(drawing: OpSet, fixedDecimals?: number): string {
    let path = "";
    for (const item of drawing.ops) {
      const data =
        typeof fixedDecimals === "number" && fixedDecimals >= 0
          ? item.data.map((d) => +d.toFixed(fixedDecimals))
          : item.data;
      switch (item.op) {
        case "move":
          path += `M${data[0]} ${data[1]} `;
          break;
        case "bcurveTo":
          path += `C${data[0]} ${data[1]}, ${data[2]} ${data[3]}, ${data[4]} ${data[5]} `;
          break;
        case "lineTo":
          path += `L${data[0]} ${data[1]} `;
          break;
      }
    }
    return path.trim();
  }

  toPaths(drawable: Drawable): PathInfo[] {
    const sets = drawable.sets || [];
    const o = drawable.options || this.defaultOptions;
    const paths: PathInfo[] = [];
    for (const drawing of sets) {
      let path: PathInfo | null = null;
      switch (drawing.type) {
        case "path":
          path = {
            d: this.opsToPath(drawing),
            stroke: o.stroke,
            strokeWidth: o.strokeWidth,
            fill: NOS,
          };
          break;
        case "fillPath":
          path = {
            d: this.opsToPath(drawing),
            stroke: NOS,
            strokeWidth: 0,
            fill: o.fill || NOS,
          };
          break;
        case "fillSketch":
          path = this.fillSketch(drawing, o);
          break;
      }
      if (path) {
        paths.push(path);
      }
    }
    return paths;
  }

  private fillSketch(drawing: OpSet, o: ResolvedOptions): PathInfo {
    let fweight = o.fillWeight;
    if (fweight < 0) {
      fweight = o.strokeWidth / 2;
    }
    return {
      d: this.opsToPath(drawing),
      stroke: o.fill || NOS,
      strokeWidth: fweight,
      fill: NOS,
    };
  }

  private _mergedShape(input: Op[]): Op[] {
    return input.filter((d, i) => {
      if (i === 0) {
        return true;
      }
      if (d.op === "move") {
        return false;
      }
      return true;
    });
  }
}
