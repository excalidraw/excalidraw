import { MIME_TYPES } from "@excalidraw/common";

import { getDefaultAppState } from "../appState";

import * as filesystem from "./filesystem";
import { saveAsJSON } from "./json";

import type { AppState } from "../types";

const createAppState = (): AppState => ({
  ...getDefaultAppState(),
  width: 0,
  height: 0,
  offsetTop: 0,
  offsetLeft: 0,
});

describe("saveAsJSON", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes explicit MIME type and .excalidraw extension with a non-empty Blob", async () => {
    const mockHandle = { name: "drawing.excalidraw" } as FileSystemFileHandle;
    const fileSaveSpy = vi
      .spyOn(filesystem, "fileSave")
      .mockResolvedValue(mockHandle);

    const result = await saveAsJSON({
      data: {
        elements: [],
        appState: createAppState(),
        files: {},
      },
      filename: "drawing",
      fileHandle: null,
    });

    expect(fileSaveSpy).toHaveBeenCalledTimes(1);
    const [blobArg, opts] = fileSaveSpy.mock.calls[0];

    expect(blobArg).toBeInstanceOf(Promise);
    const resolvedBlob = await blobArg;
    expect(resolvedBlob).toBeInstanceOf(Blob);
    expect(resolvedBlob.size).toBeGreaterThan(0);
    expect(resolvedBlob.type).toBe(MIME_TYPES.excalidraw);

    expect(opts).toEqual({
      name: "drawing",
      extension: "excalidraw",
      mimeTypes: [MIME_TYPES.excalidraw],
      description: "Excalidraw file",
      fileHandle: null,
    });
    expect(result).toEqual({ fileHandle: mockHandle });
  });

  it("preserves non-image fileHandle and clears image fileHandle", async () => {
    const fileSaveSpy = vi
      .spyOn(filesystem, "fileSave")
      .mockResolvedValue(null);

    const excalidrawHandle = {
      name: "scene.excalidraw",
    } as FileSystemFileHandle;
    await saveAsJSON({
      data: {
        elements: [],
        appState: createAppState(),
        files: {},
      },
      filename: "scene",
      fileHandle: excalidrawHandle,
    });
    expect(fileSaveSpy.mock.calls[0][1].fileHandle).toBe(excalidrawHandle);

    const pngHandle = { name: "scene.png" } as FileSystemFileHandle;
    await saveAsJSON({
      data: {
        elements: [],
        appState: createAppState(),
        files: {},
      },
      filename: "scene",
      fileHandle: pngHandle,
    });
    expect(fileSaveSpy.mock.calls[1][1].fileHandle).toBeNull();
  });
});
