// Ported from roughjs@4.6.4 (src/fillers/filler.ts): https://github.com/pshihn/rough/blob/7944f1c/src/fillers/filler.ts
// MIT License, Copyright (c) 2019 Preet Shihn. See LICENSE.

import { HachureFiller } from "./hachureFiller";
import { ZigZagFiller } from "./zigzagFiller";
import { HatchFiller } from "./hatchFiller";
import { DotFiller } from "./dotFiller";
import { DashedFiller } from "./dashedFiller";
import { ZigZagLineFiller } from "./zigzagLineFiller";

import type { PatternFiller, RenderHelper } from "./fillerInterface";

import type { ResolvedOptions } from "../core";

const fillers: { [name: string]: PatternFiller } = {};

export function getFiller(
  o: ResolvedOptions,
  helper: RenderHelper,
): PatternFiller {
  let fillerName = o.fillStyle || "hachure";
  if (!fillers[fillerName]) {
    switch (fillerName) {
      case "zigzag":
        if (!fillers[fillerName]) {
          fillers[fillerName] = new ZigZagFiller(helper);
        }
        break;
      case "cross-hatch":
        if (!fillers[fillerName]) {
          fillers[fillerName] = new HatchFiller(helper);
        }
        break;
      case "dots":
        if (!fillers[fillerName]) {
          fillers[fillerName] = new DotFiller(helper);
        }
        break;
      case "dashed":
        if (!fillers[fillerName]) {
          fillers[fillerName] = new DashedFiller(helper);
        }
        break;
      case "zigzag-line":
        if (!fillers[fillerName]) {
          fillers[fillerName] = new ZigZagLineFiller(helper);
        }
        break;
      case "hachure":
      default:
        fillerName = "hachure";
        if (!fillers[fillerName]) {
          fillers[fillerName] = new HachureFiller(helper);
        }
        break;
    }
  }
  return fillers[fillerName];
}
