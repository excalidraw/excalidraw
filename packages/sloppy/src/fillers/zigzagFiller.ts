// Ported from roughjs@4.6.4 (src/fillers/zigzag-filler.ts): https://github.com/pshihn/rough/blob/7944f1c/src/fillers/zigzag-filler.ts
// MIT License, Copyright (c) 2019 Preet Shihn. See LICENSE.

import { lineLength } from "../geometry";

import { HachureFiller } from "./hachureFiller";
import { polygonHachureLines } from "./scanLineHachure";

import type { Point, Line } from "../geometry";

import type { ResolvedOptions, OpSet } from "../core";

export class ZigZagFiller extends HachureFiller {
  fillPolygons(polygonList: Point[][], o: ResolvedOptions): OpSet {
    let gap = o.hachureGap;
    if (gap < 0) {
      gap = o.strokeWidth * 4;
    }
    gap = Math.max(gap, 0.1);
    const o2 = Object.assign({}, o, { hachureGap: gap });
    const lines = polygonHachureLines(polygonList, o2);
    const zigZagAngle = (Math.PI / 180) * o.hachureAngle;
    const zigzagLines: Line[] = [];
    const dgx = gap * 0.5 * Math.cos(zigZagAngle);
    const dgy = gap * 0.5 * Math.sin(zigZagAngle);
    for (const [p1, p2] of lines) {
      if (lineLength([p1, p2])) {
        zigzagLines.push(
          [[p1[0] - dgx, p1[1] + dgy], [...p2]],
          [[p1[0] + dgx, p1[1] - dgy], [...p2]],
        );
      }
    }
    const ops = this.renderLines(zigzagLines, o);
    return { type: "fillSketch", ops };
  }
}
