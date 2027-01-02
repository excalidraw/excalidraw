import { t } from "@excalidraw/excalidraw/i18n";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import { act, render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";
import { createStore, get, set } from "idb-keyval";
import { vi } from "vitest";

import type { FileId } from "@excalidraw/element/types";

import ExcalidrawApp from "../App";
import { appJotaiStore } from "../app-jotai";
import { STORAGE_KEYS } from "../app_constants";
import { collabAPIAtom } from "../collab/Collab";

const { h } = window;

const filesStore = createStore("files-db", "files-store");
const fileId = "image-file" as FileId;
const brokenLink = `#url=${encodeURIComponent(
  "https://example.com/gone.excalidraw",
)}`;

const saveDrawing = async () => {
  localStorage.setItem(
    STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
    JSON.stringify([
      API.createElement({ type: "rectangle", id: "rect" }),
      API.createElement({
        type: "image",
        id: "image",
        fileId,
        status: "saved",
      }),
    ]),
  );
  // unused images are only cleaned up once older than a day
  const twoDaysAgo = Date.now() - 2 * 24 * 60 * 60 * 1000;
  await set(
    fileId,
    {
      id: fileId,
      mimeType: "image/png",
      dataURL: "data:image/png;base64,",
      created: twoDaysAgo,
      lastRetrieved: twoDaysAgo,
    },
    filesStore,
  );
};

describe("a #url= link that can't be imported", () => {
  beforeEach(async () => {
    // set by the previous test's app, would initialize the scene twice
    appJotaiStore.set(collabAPIAtom, null);
    localStorage.clear();
    await saveDrawing();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  const expectDrawingKept = async () => {
    await waitFor(() => {
      expect(h.state.errorMessage).toBe(t("alerts.invalidSceneUrl"));
      expect(h.elements.map((element) => element.id)).toEqual([
        "rect",
        "image",
      ]);
    });
    // let the cleanup of unused images finish, it isn't awaited by the app
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(await get(fileId, filesStore)).toBeDefined();
  };

  it("keeps the saved drawing and its images on load", async () => {
    window.history.replaceState({}, "", `/${brokenLink}`);
    await render(<ExcalidrawApp />);
    await expectDrawingKept();
  });

  it("keeps the drawing when opened in the same tab", async () => {
    await render(<ExcalidrawApp />);
    await waitFor(() => expect(h.elements).toHaveLength(2));

    window.location.hash = brokenLink;
    await expectDrawingKept();
  });
});
