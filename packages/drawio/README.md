# @excalidraw/drawio

Converts [draw.io](https://www.drawio.com) (diagrams.net) diagrams to Excalidraw elements: `.drawio` and `.xml` files, `.drawio.svg` and `.drawio.png` exports, and what draw.io's copy puts on the clipboard.

The editor uses it to paste shapes copied in draw.io. It needs no DOM: you pass the XML parser and the text measurer, so it runs in the browser and on a server alike.

## Usage

```ts
import {
  applyDrawioBindings,
  convertDrawioPage,
  drawioXmlFromFile,
  readDrawioPages,
} from "@excalidraw/drawio";
import { convertToExcalidrawElements } from "@excalidraw/element";

const xml = drawioXmlFromFile(new Uint8Array(await file.arrayBuffer()));
const pages = readDrawioPages(xml!, (text) =>
  new DOMParser().parseFromString(text, "text/xml"),
);

// the width of one line of text, in Excalifont unless another family is named
const measureText = (line: string, fontSize: number, fontFamily?: string) =>
  myMeasure(line, fontSize, fontFamily ?? "Excalifont");

for (const page of pages) {
  const { skeleton, bindings, files, report } = convertDrawioPage(
    page.model,
    measureText,
  );
  const elements = applyDrawioBindings(
    convertToExcalidrawElements(skeleton, { regenerateIds: false }),
    bindings,
  );
}
```

In the browser, `@excalidraw/excalidraw` exports `convertDrawio(xml)`, which does the above with the editor's fonts and text measuring.

Each page's `report` counts what couldn't be brought over exactly: shapes drawn as the nearest Excalidraw shape, vendor icons shown as a labelled box, arrow ends left unattached, and labels that run past their shapes.

## Look

Diagrams take Excalidraw's look: palette colours, Excalifont and hand-drawn strokes. A page that is mostly a software diagram (UML, ER) is drawn like code instead, with straight strokes and Comic Shanns, and its elements are tagged `customData.drawio: "code"`.

Vendor icons (AWS, Azure, GCP, Kubernetes…) are shown as the nearest [Lucide](https://lucide.dev) icon, or as a labelled box to replace when none fits. See [LICENSE](./LICENSE).
