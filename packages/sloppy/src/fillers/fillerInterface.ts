// Ported from roughjs@4.6.4 (src/fillers/filler-interface.ts): https://github.com/pshihn/rough/blob/7944f1c/src/fillers/filler-interface.ts
// MIT License, Copyright (c) 2019 Preet Shihn. See LICENSE.

import type { ResolvedOptions, OpSet, Op } from "../core";
import type { Point } from "../geometry";

export interface PatternFiller {
  fillPolygons(polygonList: Point[][], o: ResolvedOptions): OpSet;
}

export interface RenderHelper {
  randOffset(x: number, o: ResolvedOptions): number;
  randOffsetWithRange(min: number, max: number, o: ResolvedOptions): number;
  ellipse(
    x: number,
    y: number,
    width: number,
    height: number,
    o: ResolvedOptions,
  ): OpSet;
  doubleLineOps(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    o: ResolvedOptions,
  ): Op[];
}
