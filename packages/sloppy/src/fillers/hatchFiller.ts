// Ported from roughjs@4.6.4 (src/fillers/hatch-filler.ts): https://github.com/pshihn/rough/blob/7944f1c/src/fillers/hatch-filler.ts
// MIT License, Copyright (c) 2019 Preet Shihn. See LICENSE.

import { HachureFiller } from "./hachureFiller";

import type { ResolvedOptions, OpSet } from "../core";
import type { Point } from "../geometry";

export class HatchFiller extends HachureFiller {
  fillPolygons(polygonList: Point[][], o: ResolvedOptions): OpSet {
    const set = this._fillPolygons(polygonList, o);
    const o2 = Object.assign({}, o, { hachureAngle: o.hachureAngle + 90 });
    const set2 = this._fillPolygons(polygonList, o2);
    set.ops = set.ops.concat(set2.ops);
    return set;
  }
}
