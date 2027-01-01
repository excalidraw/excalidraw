import { API } from "@excalidraw/excalidraw/tests/helpers/api";

import type { FileId } from "@excalidraw/element/types";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";

import { FileManager } from "../data/FileManager";

const id = "photo" as FileId;
const file: BinaryFileData = {
  id,
  dataURL: "data:image/png;base64,iVBORw0KGgo=" as BinaryFileData["dataURL"],
  created: 1,
  mimeType: "image/png",
};
const files = { [id]: file };

it("warns for a failed local image write until its retry succeeds", async () => {
  const image = API.createElement({ type: "image", fileId: id });
  let fail = true;
  const manager = new FileManager({
    getFiles: async () => ({ loadedFiles: [], erroredFiles: new Map() }),
    saveFiles: async ({ addedFiles }) => ({
      savedFiles: fail ? new Map() : addedFiles,
      erroredFiles: fail ? addedFiles : new Map(),
    }),
  });

  await manager.saveFiles({ elements: [image], files });
  expect(manager.shouldPreventUnload([image], files)).toBe(true);
  expect(manager.shouldPreventUnload([image])).toBe(false);
  expect(manager.shouldPreventUnload([image], {})).toBe(false);
  expect(
    manager.shouldPreventUnload([{ ...image, isDeleted: true }], files),
  ).toBe(false);
  expect(
    manager.shouldPreventUnload([image], { [id]: { ...file, version: 2 } }),
  ).toBe(false);

  fail = false;
  await manager.saveFiles({ elements: [image], files });
  expect(manager.shouldPreventUnload([image], files)).toBe(false);
});
