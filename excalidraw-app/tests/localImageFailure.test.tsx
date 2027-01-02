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

const attemptUnload = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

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

it("cancels beforeunload after an image write fails until a successful retry", async () => {
  const { photo, other, edit, write } = await openEditor();
  const put = IDBObjectStore.prototype.put;
  const abortWrite = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const request = put.call(this, value, key);
      if (this.name === "files-store" && key === photoId) {
        this.transaction.abort();
      }
      return request;
    });

  const failed = await edit([photo, other]);
  expect(failed.erroredFiles.has(photoId)).toBe(true);
  expect(savedImageIds()).toEqual([photoId, otherId]);
  expect(await get(photoId, files)).toBeUndefined();
  expect(await get(otherId, files)).toBeDefined();
  // A pending save has its own protection. Check only the settled failure.
  // The editor may have scheduled another autosave when an image loaded.
  // Settle that retry before dispatching the event, with the abort still active.
  LocalData.flushSave();
  await Promise.all(write.mock.results.map((result) => result.value));
  expect(
    LocalData.fileStorage.isFileSavedOrBeingSaved(h.app.files[photoId]),
  ).toBe(false);
  write.mockClear();
  expect(attemptUnload()).toBe(true);
  expect(write).not.toHaveBeenCalled();

  abortWrite.mockRestore();
  const retry = await edit([{ ...photo, x: photo.x + 1 }, other]);
  expect(retry.savedFiles.has(photoId)).toBe(true);
  expect(await get(photoId, files)).toBeDefined();
  expect(attemptUnload()).toBe(false);
});
