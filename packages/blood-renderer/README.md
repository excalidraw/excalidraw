# Blood renderer

An experiment: the static canvas drawn by a WASM module written in [Blood](https://github.com/anomalyco/blood) and by WebGPU. The rest of the editor stays as it is. It is off by default.

## Try it

`pnpm start`, then open the app with `?blood`. Chromium on Linux needs `--enable-unsafe-webgpu`, and with NVIDIA also `--disable-gpu-sandbox`.

Other hosts set `window.EXCALIDRAW_BLOOD` to where `public/blood/` is served from, with a slash at the end. Without it nothing is loaded. Without WebGPU, before the module is loaded and after a GPU error, the 2D canvas draws as always.

`window.EXCALIDRAW_BLOOD_DEBUG = true` keeps the renderer at `window.blood`, with the times of the last frame in `window.blood.stats`.

## Build

```sh
packages/blood-renderer/build.sh        # -> public/blood/renderer.wasm
packages/blood-renderer/build.sh check  # only looks for errors
packages/blood-renderer/fonts.py        # -> public/blood/fonts/
```

`build.sh` needs Blood 0.0.19, clang, lld and wasm-opt. `fonts.py` needs Python with fonttools and brotli, and only has to run when the fonts in `packages/excalidraw/fonts/` change. What they make is committed, so nobody needs any of this to work on the editor.

## How it works

- `live.blood` keeps a copy of the scene, `gpu.blood` makes records of 32 bytes from it: a line with round ends, a piece of a filled shape, a letter or a picture. They stay on the GPU. Panning and zooming only change the camera.
- `packages/excalidraw/renderer/blood/bloodScene.ts` finds what changed and sends only that: elements that moved as three numbers, others as JSON. When a drag moves elements and nothing else (`Scene.getGroupMove()`), it is two numbers a frame.
- `sceneGpu.js`, next to it, draws the records.
- `painter.ts` draws what the module has no code for, with the editor's own functions for the 2D canvas: text with emoji, other scripts, system and custom fonts, SVG images, sticky notes, embeds, wedges of ellipses, see-through shapes and the signs of links. Its canvas is kept off the graphics card, for getting the pictures from there takes longer than painting them on the CPU.
- Each letter is painted by the browser too, once for each size, for only the browser knows how it fits letters to the pixels. The files in `public/blood/fonts/` therefore have no outlines, only what is needed to lay text out.
- `renderer.wasm` is 133 KB to download with brotli. A font that a scene uses adds about 4 KB.

- The module never lets go of an element or an image. When most of them are gone from the scene, `index.ts` starts over with a new one, and the 2D canvas draws until that is ready.

A new property that changes how an element looks has to be added to `MORE` in `bloodScene.ts`, and to `scene.blood` or `painter.ts`.

## What differs

- Edges of shapes are smoothed in another way. Thin sketchy lines are a bit darker where their two strokes overlap.
- Text wider than its element is shown whole. The 2D canvas cuts it off at some point.
- Zoomed in so far that the 2D canvas gets blurry, this stays sharp.

## Not done

- The npm package doesn't include the module and its fonts.
- CI neither builds the module nor tests this renderer.
- Not tried: Firefox, Safari, phones, live collaboration, and more than one editor on a page.
