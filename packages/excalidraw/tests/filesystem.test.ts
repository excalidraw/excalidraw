import { resolvablePromise } from "@excalidraw/common";

import { stoppableFileSave } from "../data/filesystem";

vi.mock("browser-fs-access", () => ({
  supported: true,
  fileOpen: vi.fn(),
  fileSave: vi.fn(),
}));

const setupPicker = () => {
  const controller = new AbortController();
  const stream = {
    write: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    abort: vi.fn().mockResolvedValue(undefined),
  };
  const handle = {
    name: "test.png",
    getFile: vi.fn().mockResolvedValue({ size: 0, lastModified: 1 }),
    createWritable: vi.fn().mockResolvedValue(stream),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  const picker = vi.fn().mockResolvedValue(handle);
  const cancellable = {
    ownerWindow: { showSaveFilePicker: picker } as unknown as Window,
    signal: controller.signal,
    onFileSelected: vi.fn(),
    onCommit: vi.fn(),
  };
  const save = (encode = async () => new Blob(["png"])) =>
    stoppableFileSave(
      encode,
      { name: "test", extension: "png", description: "PNG" },
      cancellable,
    );
  return { controller, stream, handle, picker, cancellable, save };
};

describe("native PNG save", () => {
  it("never opens the picker or cleans up the active file when Ctrl+S is cancelled", async () => {
    const { handle, picker, cancellable, controller } = setupPicker();
    const encoding = resolvablePromise<Blob>();
    const saving = stoppableFileSave(
      () => encoding,
      {
        name: "test",
        extension: "png",
        description: "PNG",
        fileHandle: handle as unknown as FileSystemFileHandle,
      },
      cancellable,
    );
    controller.abort();
    encoding.resolve(new Blob(["png"]));
    await expect(saving).rejects.toMatchObject({ name: "AbortError" });
    expect(picker).not.toHaveBeenCalled();
    expect(handle.remove).not.toHaveBeenCalled();
    expect(handle.createWritable).not.toHaveBeenCalled();
  });

  it("opens the picker before encoding and skips encoding if it is dismissed", async () => {
    const { picker, save, cancellable } = setupPicker();
    const encode = vi.fn();
    picker.mockRejectedValue(new DOMException("Cancelled", "AbortError"));
    const pending = save(encode);
    expect(picker).toHaveBeenCalledTimes(1);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(encode).not.toHaveBeenCalled();
    expect(cancellable.onFileSelected).not.toHaveBeenCalled();
  });

  it("identifies the destination before rendering, then writes once confirmed", async () => {
    const { handle, stream, save, cancellable } = setupPicker();
    const data = new Blob(["png"]);
    const encode = async () => {
      expect(cancellable.onFileSelected).toHaveBeenCalledWith("test.png");
      expect(handle.createWritable).not.toHaveBeenCalled();
      return data;
    };
    await expect(save(encode)).resolves.toBe(handle);
    expect(cancellable.onCommit).toHaveBeenCalledTimes(1);
    expect(stream.write).toHaveBeenCalledWith(data);
    expect(stream.close).toHaveBeenCalledTimes(1);
    expect(handle.remove).not.toHaveBeenCalled();
  });

  it("does not commit when Stop is confirmed after encoding finishes", async () => {
    const { controller, handle, save, cancellable } = setupPicker();
    const decision = resolvablePromise<undefined>();
    const encoded = resolvablePromise<undefined>();
    cancellable.onCommit.mockImplementation(() => {
      encoded.resolve();
      return decision;
    });
    const pending = save();
    await encoded;
    expect(handle.createWritable).not.toHaveBeenCalled();
    controller.abort();
    decision.resolve();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(handle.createWritable).not.toHaveBeenCalled();
    expect(handle.remove).toHaveBeenCalledTimes(1);
  });

  it("doesn't overwrite what was saved to the file in the meantime", async () => {
    const { handle, stream, save } = setupPicker();
    handle.getFile
      .mockResolvedValueOnce({ size: 0, lastModified: 1 })
      .mockResolvedValue({ size: 100, lastModified: 2 });
    await expect(save()).rejects.toThrow(/newer changes/);
    expect(stream.close).not.toHaveBeenCalled();
    expect(stream.abort).toHaveBeenCalledTimes(1);
    expect(handle.remove).not.toHaveBeenCalled();
  });

  it("aborts the write if the destination cannot be checked before closing", async () => {
    const { save, handle, stream } = setupPicker();
    const error = new Error("Cannot read destination");
    handle.getFile
      .mockResolvedValueOnce({ size: 0, lastModified: 1 })
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce({ size: 20, lastModified: 2 });

    await expect(save()).rejects.toBe(error);
    expect(stream.abort).toHaveBeenCalledOnce();
    expect(stream.close).not.toHaveBeenCalled();
    expect(handle.remove).not.toHaveBeenCalled();
  });

  it("removes the emptied file when encoding fails", async () => {
    const { handle, save } = setupPicker();
    await expect(
      save(async () => {
        throw new Error("Encoding failed");
      }),
    ).rejects.toThrow("Encoding failed");
    expect(handle.remove).toHaveBeenCalledTimes(1);
    expect(handle.createWritable).not.toHaveBeenCalled();
  });

  it.each([
    { size: 0, lastModified: 1, removed: true },
    { size: 1, lastModified: 1, removed: false },
    { size: 0, lastModified: 2, removed: false },
  ])(
    "removes the file after a failed write only if it's still as picked ($size bytes, mtime $lastModified)",
    async ({ size, lastModified, removed }) => {
      const { handle, stream, save } = setupPicker();
      stream.write.mockRejectedValue(new Error("Disk full"));
      handle.getFile
        .mockResolvedValueOnce({ size: 0, lastModified: 1 })
        .mockResolvedValue({ size, lastModified });
      handle.remove.mockRejectedValue(new Error("Unsupported"));
      await expect(save()).rejects.toThrow("Disk full");
      expect(stream.abort).toHaveBeenCalledTimes(1);
      expect(stream.close).not.toHaveBeenCalled();
      expect(handle.remove).toHaveBeenCalledTimes(removed ? 1 : 0);
    },
  );
});
