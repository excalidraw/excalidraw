# Blood renderer

The static canvas drawn by a WASM module written in [Blood](https://github.com/anomalyco/blood) and by WebGPU. The rest of the editor stays as it is.

It is on by default. Users turn it off with "GPU rendering" in the preferences menu, which only browsers with WebGPU have, and hosts with `initialData={{ appState: { gpuRenderingEnabled: false } }}`. Chromium on Linux needs `--enable-unsafe-webgpu`, and with NVIDIA also `--disable-gpu-sandbox`.

Without WebGPU, before the module is loaded and after an error, the 2D canvas draws as always. After an error it does so until the editor is opened again, or GPU rendering is turned off and on.

The module is a part of the `@excalidraw/excalidraw` package, and bundlers find it by themselves: there is nothing to copy (tried with Vite 8 and Next 16, in development and production). The development server of older versions of Vite loses the file, and the 2D canvas draws there.

excalidraw.com counts how it goes, for one page load in ten: the events are called `blood_renderer_` and `on`, `off` (the user turned it off), `no_webgpu`, `no_gpu` (no graphics card that WebGPU can use, or only one made of software), `load_failed`, `gpu_lost` or `error`. What the errors were is in Sentry.

`window.EXCALIDRAW_BLOOD_DEBUG = true` keeps the renderer at `window.blood`, with the times of the last frame in `window.blood.stats`.

## Build

```sh
packages/renderer/blood/build.sh        # -> packages/excalidraw/renderer/blood/renderer.wasm
packages/renderer/blood/build.sh check  # only looks for errors
```

`build.sh` needs Blood 0.0.19, clang 19.1.7, lld 19 and wasm-opt from binaryen 134. What it makes is committed, so nobody needs any of this to work on the editor, and neither do releases and deploys. When the code of the module changes, CI builds it and fails if the committed file isn't the same, see `.github/workflows/build-blood-module.yml`.

## Test

`pnpm test:blood` draws sheets of elements with this renderer and with the 2D canvas and compares them. It also compares what both show after changes, such as turning, dragging and zooming. It takes a few minutes and isn't a part of `pnpm test`. CI runs it when something changes that decides how elements look, see `.github/workflows/test-blood-renderer.yml`.

It needs the browser of Playwright: `pnpm exec playwright install chromium`. Pictures of what differs are in `tests/differences`: the 2D canvas, Blood, and the pixels that count. New cases go into `tests/sheets.ts`, and pictures for them into `tests/images`.

It tests the `renderer.wasm` that is committed, so build that first after a change to the module.

## How it works

- `live.blood` keeps a copy of the scene, `gpu.blood` makes records of 32 bytes from it: a line with round ends, a piece of a filled shape, or a picture. A piece also lists those that can share a pixel with it, and together they cover as much of that as the shape does. They stay on the GPU. Panning and zooming only change the camera, and rotating an element only its row in a second table.
- `packages/excalidraw/renderer/blood/bloodScene.ts` finds what changed and sends only that: elements that moved or turned as four numbers, others as JSON. When a drag moves elements and nothing else (`Scene.getGroupMove()`), it is two numbers a frame.
- `sceneGpu.js`, next to it, draws the records.
- `painter.ts` draws what the module has no code for, with the editor's own functions for the 2D canvas: text, SVG images, sticky notes, embeds, wedges of ellipses, see-through shapes and the signs of links. Its canvas is kept off the graphics card, for getting the pictures from there takes longer than painting them on the CPU.
- Pictures are kept in an atlas, one for each element and zoom. When it is full, those that nothing in the window shows are forgotten; when that is not enough, it gets larger. While an element is being rotated the GPU turns its picture, and it gets a new, sharper one when it comes to rest.
- `renderer.wasm` is 118 KB to download with brotli.
- The module never lets go of an element or an image. When most of them are gone from the scene, `index.ts` starts over with a new one, and the 2D canvas draws until that is ready.

A new property that changes how an element looks has to be added to `MORE` in `bloodScene.ts`, and to `scene.blood` or `painter.ts`.

### `shapes/`

These files say what elements look like: their outlines, fills, arrowheads, and how sketchy they are. They know nothing of the GPU, so that other renderers in Blood can take them as they are. Such a renderer adds its own

- `Element` and `Scene`, with at least the fields that the shapes read. The compiler names those that are missing.
- `Shapes.special`, for elements that only it has shapes for. Here it is empty, see `special.blood`.

## What differs

- Thin sketchy lines are a bit darker where their two strokes overlap.
- Until a zoom ends, curves have corners when it makes them several times as large, and the edges of filled shapes are smoothed less when it makes them less than half as large.
- Elements that are turned are sharper, and up to half a pixel from where the 2D canvas puts them.
- Zoomed in so far that the 2D canvas gets blurry, this stays sharp.
- Photos start at a whole pixel at every zoom. Those on the 2D canvas can be a pixel away from there.
- A photo that is squeezed much more in one direction than in the other is blurrier.

## Not done

- `@excalidraw/renderer` is private. It is to be published once the 2D canvas renderer has moved into it too.
- PNG files with 16 bits a channel can't become textures on the software graphics card of the tests: `painter.ts` paints them, and there is an error in the console. They work on a real one (tried on NVIDIA).
- Not tried: Safari, phones, tablets, and live collaboration.
