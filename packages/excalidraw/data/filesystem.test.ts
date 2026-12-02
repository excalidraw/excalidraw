import { MIME_TYPES } from "@excalidraw/common";

import { fileSave } from "./filesystem";

const mockFileSave = vi.fn();

vi.mock("browser-fs-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("browser-fs-access")>();
  return {
    ...actual,
    fileSave: (...args: Parameters<typeof actual.fileSave>) =>
      mockFileSave(...args),
  };
});

const baseSaveOpts = {
  name: "drawing",
  extension: "excalidraw" as const,
  mimeTypes: [MIME_TYPES.excalidraw],
  description: "Excalidraw file",
};

const createMockHandle = (
  getFileImpl: () => Promise<File>,
): FileSystemFileHandle =>
  ({
    name: "drawing.excalidraw",
    getFile: vi.fn(getFileImpl),
  } as unknown as FileSystemFileHandle);

describe("fileSave", () => {
  beforeEach(() => {
    mockFileSave.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns handle when non-empty Blob saves to non-empty file", async () => {
    const blob = new Blob(["{}"], { type: MIME_TYPES.excalidraw });
    const handle = createMockHandle(
      async () => new File(["{}"], "drawing.excalidraw"),
    );
    mockFileSave.mockResolvedValue(handle);

    const result = await fileSave(blob, baseSaveOpts);

    expect(result).toBe(handle);
    expect(mockFileSave).toHaveBeenCalledWith(
      blob,
      {
        fileName: "drawing.excalidraw",
        description: "Excalidraw file",
        extensions: [".excalidraw"],
        mimeTypes: [MIME_TYPES.excalidraw],
      },
      undefined,
      false,
    );
    expect(mockFileSave.mock.calls[0][0]).toBe(blob);
    expect(handle.getFile).toHaveBeenCalledTimes(1);
  });

  it("preserves Promise<Blob> and returns handle when saved file is non-empty", async () => {
    const blob = new Blob(["{}"], { type: MIME_TYPES.excalidraw });
    let resolveBlob!: (value: Blob) => void;
    const blobPromise = new Promise<Blob>((resolve) => {
      resolveBlob = resolve;
    });
    const handle = createMockHandle(
      async () => new File(["{}"], "drawing.excalidraw"),
    );

    mockFileSave.mockImplementation(async (passedBlob: Promise<Blob>) => {
      expect(passedBlob).toBeInstanceOf(Promise);
      resolveBlob(blob);
      expect(await passedBlob).toBe(blob);
      return handle;
    });

    const result = await fileSave(blobPromise, baseSaveOpts);

    expect(result).toBe(handle);
    expect(handle.getFile).toHaveBeenCalledTimes(1);
  });

  it("throws when non-empty Blob saves as 0-byte file", async () => {
    const blob = new Blob(["{}"], { type: MIME_TYPES.excalidraw });
    const handle = createMockHandle(
      async () => new File([], "drawing.excalidraw"),
    );
    mockFileSave.mockResolvedValue(handle);

    await expect(fileSave(blob, baseSaveOpts)).rejects.toThrow(
      "Saved file is empty (0 bytes)",
    );
  });

  it("throws when Promise<Blob> saves as 0-byte file", async () => {
    const blob = new Blob(["{}"], { type: MIME_TYPES.excalidraw });
    const handle = createMockHandle(
      async () => new File([], "drawing.excalidraw"),
    );
    mockFileSave.mockImplementation(async (passedBlob: Promise<Blob>) => {
      await passedBlob;
      return handle;
    });

    await expect(fileSave(Promise.resolve(blob), baseSaveOpts)).rejects.toThrow(
      "Saved file is empty (0 bytes)",
    );
  });

  it("allows intentionally empty Blob when saved file is 0 bytes", async () => {
    const blob = new Blob([], { type: MIME_TYPES.excalidraw });
    const handle = createMockHandle(
      async () => new File([], "drawing.excalidraw"),
    );
    mockFileSave.mockResolvedValue(handle);

    const result = await fileSave(blob, baseSaveOpts);

    expect(result).toBe(handle);
    expect(handle.getFile).not.toHaveBeenCalled();
  });

  it("returns null for legacy fallback without verification", async () => {
    const blob = new Blob(["{}"], { type: MIME_TYPES.excalidraw });
    mockFileSave.mockResolvedValue(null);

    const result = await fileSave(blob, baseSaveOpts);

    expect(result).toBeNull();
  });

  it("returns handle when handle has no getFile method", async () => {
    const blob = new Blob(["{}"], { type: MIME_TYPES.excalidraw });
    const handle = { name: "drawing.excalidraw" } as FileSystemFileHandle;
    mockFileSave.mockResolvedValue(handle);

    const result = await fileSave(blob, baseSaveOpts);

    expect(result).toBe(handle);
  });

  it("warns and preserves handle when getFile throws", async () => {
    const blob = new Blob(["{}"], { type: MIME_TYPES.excalidraw });
    const readError = new DOMException("Permission denied", "NotReadableError");
    const handle = createMockHandle(async () => {
      throw readError;
    });
    mockFileSave.mockResolvedValue(handle);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await fileSave(blob, baseSaveOpts);

    expect(result).toBe(handle);
    expect(warnSpy).toHaveBeenCalledWith(
      "Unable to verify saved file size",
      readError,
    );
  });
});
