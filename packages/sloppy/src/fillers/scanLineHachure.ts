// Ported from roughjs@4.6.4 (src/fillers/scan-line-hachure.ts): https://github.com/pshihn/rough/blob/7944f1c/src/fillers/scan-line-hachure.ts
// MIT License, Copyright (c) 2019 Preet Shihn. See LICENSE.

import { hachureLines } from "../hachure";

import type { Point, Line } from "../geometry";
import type { ResolvedOptions } from "../core";

export function polygonHachureLines(
  polygonList: Point[][],
  o: ResolvedOptions,
): Line[] {
  const angle = o.hachureAngle + 90;
  let gap = o.hachureGap;
  if (gap < 0) {
    gap = o.strokeWidth * 4;
  }
  gap = Math.max(gap, 0.1);
  let skipOffset = 1;
  if (o.roughness >= 1) {
    if ((o.randomizer?.next() || Math.random()) > 0.7) {
      skipOffset = gap;
    }
  }
  return hachureLines(polygonList, gap, angle, skipOffset || 1);
}
