# @excalidraw/sloppy

Hand-drawn shape generation for Excalidraw: generates sketchy shapes as op sets (`Drawable`) and draws them to a canvas or SVG.

Ported from [roughjs](https://github.com/pshihn/rough) 4.6.4, together with its [hachure-fill](https://github.com/pshihn/hachure-fill), [path-data-parser](https://github.com/pshihn/path-data-parser) and [points-on-path](https://github.com/pshihn/points-on-path) dependencies ([points-on-curve](https://github.com/pshihn/bezier-points) lives in `@excalidraw/math`). See [LICENSE](./LICENSE).

The output is kept identical to roughjs 4.6.4 for the same seed and options: every existing drawing's look depends on the exact sequence of random draws. `tests/parity.test.ts` compares the two.

## Usage

```ts
import { rough } from "@excalidraw/sloppy";

const generator = rough.generator();
const drawable = generator.ellipse(50, 50, 100, 60, { seed: 1, roughness: 1 });

rough.canvas(canvas).draw(drawable);
```
