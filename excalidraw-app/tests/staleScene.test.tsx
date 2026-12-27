import { EVENT } from "@excalidraw/common";
import { API } from "@excalidraw/excalidraw/tests/helpers/api";
import {
  act,
  fireEvent,
  render,
  waitFor,
} from "@excalidraw/excalidraw/tests/test-utils";
import { useState } from "react";
import { vi } from "vitest";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import type { ExcalidrawProps } from "@excalidraw/excalidraw/types";

import ExcalidrawApp from "../App";
import { STORAGE_KEYS } from "../app_constants";
import { LocalData } from "../data/LocalData";
import { setIsTabSynced } from "../data/tabSync";

const editor = vi.hoisted(() => ({ remount: () => {} }));

vi.mock("@excalidraw/excalidraw", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@excalidraw/excalidraw")
  >();
  return {
    ...actual,
    // remounts the editor the way a hot update does
    Excalidraw: (props: ExcalidrawProps) => {
      const [key, setKey] = useState(0);
      editor.remount = () => setKey((key) => key + 1);
      return <actual.Excalidraw key={key} {...props} />;
    },
  };
});

const { h } = window;

const rect = (id: string) => API.createElement({ type: "rectangle", id });

const getSavedIds = () =>
  JSON.parse(
    localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS) || "[]",
  ).map((element: ExcalidrawElement) => element.id);

const saveFromAnotherTab = (elements: ExcalidrawElement[]) => {
  localStorage.setItem(
    STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
    JSON.stringify(elements),
  );
  localStorage.setItem(
    STORAGE_KEYS.VERSION_DATA_STATE,
    JSON.stringify(Date.now() + 1000),
  );
};

describe("stale scenes", () => {
  beforeEach(async () => {
    localStorage.clear();
    // (tabs don't sync in tests)
    setIsTabSynced(true);
    await render(<ExcalidrawApp />);
    vi.spyOn(document, "hasFocus").mockReturnValue(true);

    API.setElements([rect("A")]);
    LocalData.flushSave();
    expect(getSavedIds()).toEqual(["A"]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a tab reloaded as the user returns to it keeps the newer scene of another tab", () => {
    fireEvent.blur(window);
    saveFromAnotherTab([rect("A"), rect("B")]);

    // the editor re-renders on focus, which queues a save
    fireEvent.focus(window);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event(EVENT.VISIBILITY_CHANGE));

    expect(getSavedIds()).toEqual(["A", "B"]);
  });

  it("the window in use keeps saving when another one saves meanwhile", () => {
    saveFromAnotherTab([rect("A")]);

    API.setElements([rect("A"), rect("C")]);
    LocalData.flushSave();

    expect(getSavedIds()).toEqual(["A", "C"]);
  });

  it("a remounted editor continues with the current scene", async () => {
    const { app } = h;

    act(() => editor.remount());
    await waitFor(() => {
      expect(h.app).not.toBe(app);
      expect(h.state.isLoading).toBe(false);
    });
    LocalData.flushSave();

    expect(h.elements.map((element) => element.id)).toEqual(["A"]);
    expect(getSavedIds()).toEqual(["A"]);
  });
});
