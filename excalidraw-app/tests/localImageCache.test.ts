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

it("writes the bytes again after the last local reference is gone", async () => {
  const image = API.createElement({ type: "image", fileId: id });
  const deleted = { ...image, isDeleted: true };
  const duplicate = API.createElement({ type: "image", fileId: id });
  const store = new Map<FileId, BinaryFileData>();
  let writes = 0;
  const manager = new FileManager({
    getFiles: async () => ({ loadedFiles: [], erroredFiles: new Map() }),
    saveFiles: async ({ addedFiles }) => {
      addedFiles.forEach((data, key) => store.set(key, data));
      writes += addedFiles.size;
      return { savedFiles: addedFiles, erroredFiles: new Map() };
    },
  });
  const options = { files, forgetUnusedFiles: true };

  await manager.saveFiles({ ...options, elements: [image] });
  await manager.saveFiles({ ...options, elements: [deleted, duplicate] });
  expect(writes).toBe(1);

  await manager.saveFiles({ ...options, elements: [deleted] });
  // Another tab removes this unreferenced file during startup cleanup.
  store.delete(id);
  await manager.saveFiles({ ...options, elements: [image] });
  expect(store.get(id)).toBe(file);
  expect(writes).toBe(2);
});
