import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { mockHTMLImageElement } from "@excalidraw/excalidraw/tests/helpers/mocks";
import { act, render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";
import { clear, createStore, get } from "idb-keyval";
import { vi } from "vitest";

import type { ExcalidrawElement, FileId } from "@excalidraw/element/types";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS } from "../app_constants";
import { LocalData } from "../data/LocalData";

const { h } = window;

// setupTests.ts installs fake-indexeddb. This separate connection verifies
// committed bytes without consulting the editor or FileManager caches.
const files = createStore("files-db", "files-store");
const photoId = "test-photo" as FileId;
const otherId = "test-other" as FileId;
const imageFile = (id: FileId): BinaryFileData => ({
  id,
  mimeType: "image/png",
  dataURL:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" as BinaryFileData["dataURL"],
  created: Date.now() - 25 * 3600 * 1000,
  lastRetrieved: Date.now() - 25 * 3600 * 1000,
});

const savedImageIds = (): FileId[] =>
  JSON.parse(
    localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS) ?? "[]",
  ).map((element: { fileId: FileId }) => element.fileId);

const openEditor = async () => {
  const cleanup = vi.spyOn(LocalData.fileStorage, "clearObsoleteFiles");
  await render(<ExcalidrawApp />);
  await waitFor(() => expect(cleanup).toHaveBeenCalled());
  await cleanup.mock.results[0].value;

  const photo = API.createElement({ type: "image", fileId: photoId });
  const other = API.createElement({ type: "image", fileId: otherId, x: 150 });
  act(() => {
    h.app.addFiles([imageFile(photoId), imageFile(otherId)]);
  });

  const schedule = vi.spyOn(LocalData, "save");
  const write = vi.spyOn(LocalData.fileStorage, "saveFiles");
  const edit = async (elements: ExcalidrawElement[]) => {
    schedule.mockClear();
    write.mockClear();
    API.updateScene({ elements });
    await waitFor(() => expect(schedule).toHaveBeenCalled());
    // Run the real debounced save now and await the IndexedDB transactions.
    LocalData.flushSave();
    expect(write).toHaveBeenCalled();
    const result = write.mock.results[write.mock.results.length - 1];
    if (result.type !== "return") {
      throw new Error("Local autosave failed before writing images");
    }
    return result.value;
  };
  return { photo, other, edit, write };
};

beforeEach(async () => {
  vi.stubEnv("VITE_APP_DISABLE_PREVENT_UNLOAD", "false");
  mockHTMLImageElement(1, 1);
  localStorage.clear();
  LocalData.fileStorage.reset();
  await clear(files);
});

afterEach(() => {
  LocalData.flushSave();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("re-saves the same image after cleanup removes its last stored copy", async () => {
  const { photo, other, edit } = await openEditor();
  await edit([photo, other]);
  const original = await get<BinaryFileData>(photoId, files);
  expect(original?.dataURL).toBe(h.app.files[photoId].dataURL);

  await edit([{ ...photo, isDeleted: true }, other]);
  expect(savedImageIds()).toEqual([otherId]);
  // Run the startup cleanup another tab would run with this persisted scene.
  await LocalData.fileStorage.clearObsoleteFiles({
    currentFileIds: savedImageIds(),
  });
  await waitFor(async () => {
    expect(await get(photoId, files)).toBeUndefined();
  });
  expect(await get(otherId, files)).toBeDefined();

  // Reinsert a distinct element referring to the same in-memory file version.
  const restored = API.createElement({ type: "image", fileId: photoId });
  await edit([other, restored]);
  expect(savedImageIds()).toEqual([otherId, photoId]);
  expect(await get(photoId, files)).toEqual(original);
});
