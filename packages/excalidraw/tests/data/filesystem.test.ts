import { vi } from "vitest";
import * as browserFsAccess from "browser-fs-access";

import { IMAGE_MIME_TYPES } from "@excalidraw/common";

import { fileSave } from "../../data/filesystem";

vi.mock("browser-fs-access", async () => {
  const actual = await vi.importActual<typeof import("browser-fs-access")>(
    "browser-fs-access",
  );
  return {
    ...actual,
    fileSave: vi.fn().mockResolvedValue(null),
  };
});

describe("fileSave (#7762)", () => {
  const mockedFileSave = vi.mocked(browserFsAccess.fileSave);

  beforeEach(() => {
    mockedFileSave.mockClear();
  });

  it("uses single extension and excludeAcceptAllOption for PNG exports", async () => {
    const blob = new Blob(["png"], { type: IMAGE_MIME_TYPES.png });
    await fileSave(blob, {
      name: "my-diagram",
      extension: "png",
      mimeTypes: [IMAGE_MIME_TYPES.png],
      description: "Export to PNG",
    });

    expect(mockedFileSave).toHaveBeenCalledWith(
      blob,
      {
        fileName: "my-diagram.png",
        description: "Export to PNG",
        extensions: [".png"],
        mimeTypes: [IMAGE_MIME_TYPES.png],
        excludeAcceptAllOption: true,
      },
      undefined,
      false,
    );
  });

  it("uses single .png/.svg accept extension when embedding scene (.excalidraw.png / .excalidraw.svg)", async () => {
    const pngBlob = new Blob(["png"], { type: IMAGE_MIME_TYPES.png });
    await fileSave(pngBlob, {
      name: "embedded-diagram",
      extension: "excalidraw.png",
      mimeTypes: [IMAGE_MIME_TYPES.png],
      description: "Export to PNG",
    });

    expect(mockedFileSave).toHaveBeenLastCalledWith(
      pngBlob,
      {
        fileName: "embedded-diagram.excalidraw.png",
        description: "Export to PNG",
        extensions: [".png"],
        mimeTypes: [IMAGE_MIME_TYPES.png],
        excludeAcceptAllOption: true,
      },
      undefined,
      false,
    );

    const svgBlob = new Blob(["<svg/>"], { type: IMAGE_MIME_TYPES.svg });
    await fileSave(svgBlob, {
      name: "embedded-diagram",
      extension: "excalidraw.svg",
      mimeTypes: [IMAGE_MIME_TYPES.svg],
      description: "Export to SVG",
    });

    expect(mockedFileSave).toHaveBeenLastCalledWith(
      svgBlob,
      {
        fileName: "embedded-diagram.excalidraw.svg",
        description: "Export to SVG",
        extensions: [".svg"],
        mimeTypes: [IMAGE_MIME_TYPES.svg],
        excludeAcceptAllOption: true,
      },
      undefined,
      false,
    );
  });

  it("avoids duplicate extensions and falls back to Untitled for empty names", async () => {
    const blob = new Blob(["png"], { type: IMAGE_MIME_TYPES.png });

    await fileSave(blob, {
      name: "custom-name.png",
      extension: "png",
      mimeTypes: [IMAGE_MIME_TYPES.png],
      description: "Export to PNG",
    });
    expect(mockedFileSave).toHaveBeenLastCalledWith(
      blob,
      expect.objectContaining({ fileName: "custom-name.png" }),
      undefined,
      false,
    );

    await fileSave(blob, {
      name: "   ",
      extension: "png",
      mimeTypes: [IMAGE_MIME_TYPES.png],
      description: "Export to PNG",
    });
    expect(mockedFileSave).toHaveBeenLastCalledWith(
      blob,
      expect.objectContaining({ fileName: "Untitled.png" }),
      undefined,
      false,
    );
  });
});
