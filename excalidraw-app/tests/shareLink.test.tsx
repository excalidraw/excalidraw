import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createStore, del, set } from "idb-keyval";
import { onTestFinished, vi } from "vitest";

import { MIME_TYPES } from "@excalidraw/common";
import { getDataURL, loadFromBlob } from "@excalidraw/excalidraw/data/blob";
import * as filesystem from "@excalidraw/excalidraw/data/filesystem";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS } from "../app_constants";
import * as backend from "../data";
import { FileStatusStore } from "../data/fileStatusStore";
import * as firebase from "../data/firebase";

const openShareLink = async () => {
  const fileId = "local-image-file";
  const text = API.createElement({ type: "text", text: "Local notes" });
  const image = API.createElement({ type: "image", fileId });
  const shared = API.createElement({ type: "rectangle", id: "shared" });
  const dataURL = await getDataURL(await API.loadFile("fixtures/smiley.png"));
  const filesStore = createStore("files-db", "files-store");
  const initialUrl = window.location.href;

  onTestFinished(async () => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", initialUrl);
    localStorage.removeItem(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS);
    await del(fileId, filesStore);
  });
  await set(
    fileId,
    { id: fileId, mimeType: MIME_TYPES.png, dataURL, created: 1 },
    filesStore,
  );
  localStorage.setItem(
    STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
    JSON.stringify([text, image]),
  );
  window.history.replaceState(null, "", "#json=shared,key");
  vi.spyOn(backend, "importFromBackend").mockResolvedValue({
    elements: [shared],
  });
  render(<ExcalidrawApp />);
  const dialog = await screen.findByRole("dialog");
  return { fileId, text, image, dataURL, dialog };
};

it("backs up local elements and image files before replacing them with a shared scene", async () => {
  const { fileId, text, image, dataURL } = await openShareLink();
  let savedFile: Blob | undefined;
  vi.spyOn(filesystem, "fileSave").mockImplementation(async (blob) => {
    savedFile = await blob;
    return null;
  });

  const save = await screen.findByRole("button", { name: "Save to disk" });
  await act(async () => fireEvent.click(save));
  await waitFor(() => expect(savedFile).toBeInstanceOf(Blob));
  const backup = await loadFromBlob(savedFile!, null, null);
  expect(backup.elements).toMatchObject([
    { id: text.id, text: "Local notes" },
    { id: image.id, fileId },
  ]);
  expect(backup.files[fileId].dataURL).toBe(dataURL);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Replace my content" }));
  });
  await waitFor(() =>
    expect(window.h.elements.map(({ id }) => id)).toEqual(["shared"]),
  );
});

it("restores local images from browser storage when the shared scene is declined", async () => {
  const remoteFiles = vi
    .spyOn(firebase, "loadFilesFromFirebase")
    .mockResolvedValue({
      loadedFiles: [],
      erroredFiles: new Map(),
    });
  const { fileId, text, image, dataURL, dialog } = await openShareLink();
  await act(async () => {
    fireEvent.keyDown(dialog, { key: "Escape" });
  });
  await waitFor(() =>
    expect(window.h.elements.map(({ id }) => id)).toEqual([text.id, image.id]),
  );
  await waitFor(() =>
    expect(window.h.app.files[fileId]?.dataURL).toBe(dataURL),
  );
  expect(remoteFiles).not.toHaveBeenCalled();
});

it("reports a local image read failure without saving an incomplete backup or blocking the shared scene", async () => {
  const get = IDBObjectStore.prototype.get;
  vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(function (
    this: IDBObjectStore,
    key,
  ) {
    if (this.name === "files-store") {
      throw new DOMException("IndexedDB unavailable", "InvalidStateError");
    }
    return get.call(this, key);
  });
  const fileSave = vi.spyOn(filesystem, "fileSave").mockResolvedValue(null);
  await openShareLink();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save to disk" }));
  });
  const error = await screen.findByText("Failed to fetch image.");
  expect(fileSave).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.keyDown(error, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Replace my content" }));
  });
  await waitFor(() =>
    expect(window.h.elements.map(({ id }) => id)).toEqual(["shared"]),
  );
  expect(
    FileStatusStore.getPendingCount(FileStatusStore.getSnapshot().value)
      .pending,
  ).toBe(0);
});
