# @excalidraw/utils

Utility functions for exporting and inspecting Excalidraw scenes.

## Install

```bash
npm install @excalidraw/utils
```

If you prefer Yarn over npm, use this command to install the Excalidraw utils package:

```bash
yarn add @excalidraw/utils
```

With PNPM, similarly install the package with this command:

```bash
pnpm add @excalidraw/utils
```

The package is published as ES modules only.

## API

| Export | Description |
| --- | --- |
| `exportScene` | Export a scene to a canvas, a PNG or JPEG `Blob`, or an `SVGSVGElement`. |
| `exportToClipboard` | Copy a scene to the clipboard as PNG, SVG or JSON. |
| `MIME_TYPES` | MIME types used by Excalidraw. |
| `registerFontResolvers` | Register resolvers for custom fonts used in exports. |
| `getCommonBounds` | Get the bounding box of a set of elements. |
| `elementsOverlappingBBox` | Get the elements that overlap a bounding box. |

The types `ExportSceneData`, `ExportSceneConfig`, `ExportSceneOptions` and `RenderEnvironment` are exported as well.

## Usage

`exportScene` takes a `type` (`"canvas"`, `"png"`, `"jpeg"` or `"svg"`), the scene `data` (`elements`, `appState` and `files`, as stored in a `.excalidraw` file) and an optional `config` with rendering options such as `theme`, `scale` and `padding`.

```js
import { exportScene } from "@excalidraw/utils";

// `scene` is the parsed content of a .excalidraw file
const data = {
  elements: scene.elements.filter((element) => !element.isDeleted),
  appState: scene.appState,
  files: scene.files,
};

const svg = await exportScene({ type: "svg", data });
document.body.appendChild(svg);

const blob = await exportScene({
  type: "png",
  data,
  config: { scale: 2 },
});
console.log(URL.createObjectURL(blob));
```

If you are upgrading from `exportToCanvas`, `exportToBlob` or `exportToSvg`, see the "Export API: `exportScene`" entry in the [`@excalidraw/excalidraw` changelog](https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/CHANGELOG.md).
