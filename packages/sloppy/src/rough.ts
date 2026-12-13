// Ported from roughjs@4.6.4 (src/rough.ts): https://github.com/pshihn/rough/blob/7944f1c/src/rough.ts
// MIT License, Copyright (c) 2019 Preet Shihn. See LICENSE.

import { RoughCanvas } from "./canvas";
import { RoughGenerator } from "./generator";
import { RoughSVG } from "./svg";

import type { Config } from "./core";

export const rough = {
  canvas(canvas: HTMLCanvasElement, config?: Config): RoughCanvas {
    return new RoughCanvas(canvas, config);
  },

  svg(svg: SVGSVGElement, config?: Config): RoughSVG {
    return new RoughSVG(svg, config);
  },

  generator(config?: Config): RoughGenerator {
    return new RoughGenerator(config);
  },

  newSeed(): number {
    return RoughGenerator.newSeed();
  },
};
