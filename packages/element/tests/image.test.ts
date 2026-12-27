import { MIME_TYPES } from "@excalidraw/common";
import { describe, expect, it } from "vitest";

import { updateImageCache } from "../src/image";

import type { BinaryFiles, DataURL, FileId, ImageCache } from "../src/types";

describe("updateImageCache", () => {
  it("allows an image to be retried after its initial load fails", async () => {
    const fileId = "file-retry" as FileId;
    const imageCache: ImageCache = new Map();

    const files: BinaryFiles = {
      [fileId]: {
        id: fileId,
        mimeType: MIME_TYPES.png,
        dataURL: "data:image/png;base64,test" as DataURL,
        created: Date.now(),
      },
    };

    const resolvedImage = {} as HTMLImageElement;
    let attempt = 0;

    const createImage = () => {
      attempt += 1;
      if (attempt === 1) {
        const img = {} as HTMLImageElement;
        Object.defineProperty(img, "src", {
          set() {
            queueMicrotask(() => {
              img.onerror?.(new Event("error"));
            });
          },
        });
        return img;
      }

      const img = resolvedImage;
      Object.defineProperty(img, "src", {
        set() {
          queueMicrotask(() => {
            img.onload?.(new Event("load"));
          });
        },
      });
      return img;
    };

    // 1. First attempt fails
    const firstResult = await updateImageCache({
      fileIds: [fileId],
      files,
      imageCache,
      createImage,
    });

    expect(firstResult.erroredFiles.get(fileId)).toBe(true);
    expect(imageCache.has(fileId)).toBe(false);

    // 2. Second attempt succeeds and stores the resolved image
    const secondResult = await updateImageCache({
      fileIds: [fileId],
      files,
      imageCache,
      createImage,
    });

    expect(secondResult.erroredFiles.size).toBe(0);
    expect(imageCache.get(fileId)?.image).toBe(resolvedImage);
  });

  it("does not delete a newer cache entry when an older request fails", async () => {
    const fileId = "file-concurrent" as FileId;
    const imageCache: ImageCache = new Map();

    const files: BinaryFiles = {
      [fileId]: {
        id: fileId,
        mimeType: MIME_TYPES.png,
        dataURL: "data:image/png;base64,old" as DataURL,
        created: Date.now(),
      },
    };

    let triggerOldError: (() => void) | undefined;

    const createOldImage = () => {
      const img = {} as HTMLImageElement;
      Object.defineProperty(img, "src", {
        set() {
          triggerOldError = () => {
            img.onerror?.(new Event("error"));
          };
        },
      });
      return img;
    };

    // 1. Start an older image request
    const oldRequest = updateImageCache({
      fileIds: [fileId],
      files,
      imageCache,
      createImage: createOldImage,
    });

    // 2. Replace its cache entry with a newer entry
    const newerImage = {} as HTMLImageElement;
    const newerEntry = {
      image: newerImage,
      mimeType: MIME_TYPES.png,
    };
    imageCache.set(fileId, newerEntry);

    // 3. Fail the older request
    triggerOldError?.();
    const result = await oldRequest;

    // 4. Verify the newer cache entry remains untouched
    expect(imageCache.get(fileId)).toBe(newerEntry);
    expect(result.erroredFiles.get(fileId)).toBe(true);
  });
});
