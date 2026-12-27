import type {
  ExcalidrawImageElement,
  FileId,
} from "@excalidraw/element/types";

import type { SearchMatch } from "../types";

export interface OcrBBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrWord {
  text: string;
  bbox: OcrBBox;
}

export interface OcrIndexEntry {
  status: "pending" | "done" | "error";
  text: string;
  words: OcrWord[];
  imageWidth: number;
  imageHeight: number;
}

export interface OcrTextMatch {
  index: number;
  matchedLines: SearchMatch["matchedLines"];
}

type OcrListener = () => void;

const ocrIndex = new Map<FileId, OcrIndexEntry>();
const listeners = new Set<OcrListener>();
const pendingQueue: Array<{ fileId: FileId; dataURL: string }> = [];
let isProcessingQueue = false;

const notifyListeners = () => {
  listeners.forEach((listener) => listener());
};

export const subscribeOcrUpdates = (listener: OcrListener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getOcrEntry = (fileId: FileId): OcrIndexEntry | undefined =>
  ocrIndex.get(fileId);

export const isOcrProcessing = (): boolean => {
  for (const entry of ocrIndex.values()) {
    if (entry.status === "pending") {
      return true;
    }
  }
  return false;
};

export const clearOcrIndex = () => {
  ocrIndex.clear();
  pendingQueue.length = 0;
  isProcessingQueue = false;
};

const getImageDimensions = (
  dataURL: string,
): Promise<{ width: number; height: number }> =>
  new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve({ width: 1, height: 1 });
      return;
    }
    const img = new Image();
    let settled = false;
    const finish = (width: number, height: number) => {
      if (!settled) {
        settled = true;
        resolve({ width, height });
      }
    };
    const timer = setTimeout(() => finish(1, 1), 100);
    img.onload = () => {
      clearTimeout(timer);
      finish(img.naturalWidth || 1, img.naturalHeight || 1);
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(1, 1);
    };
    img.src = dataURL;
  });

const processQueue = async () => {
  if (isProcessingQueue) {
    return;
  }
  isProcessingQueue = true;

  let worker: Awaited<
    ReturnType<(typeof import("tesseract.js"))["createWorker"]>
  > | null = null;

  try {
    const { createWorker } = await import("tesseract.js");
    worker = await createWorker("eng");

    while (pendingQueue.length > 0) {
      const item = pendingQueue.shift();
      if (!item) {
        continue;
      }

      try {
        const [{ width, height }, result] = await Promise.all([
          getImageDimensions(item.dataURL),
          worker.recognize(item.dataURL, {}, { blocks: true }),
        ]);

        const words: OcrWord[] = [];
        const blocks = result.data.blocks ?? [];
        for (const block of blocks) {
          for (const paragraph of block.paragraphs ?? []) {
            for (const line of paragraph.lines ?? []) {
              for (const word of line.words ?? []) {
                if (word.text.trim()) {
                  words.push({
                    text: word.text,
                    bbox: word.bbox,
                  });
                }
              }
            }
          }
        }

        const inferredWidth =
          width <= 1 && words.length > 0
            ? Math.max(1, ...words.map((w) => w.bbox.x1))
            : width;
        const inferredHeight =
          height <= 1 && words.length > 0
            ? Math.max(1, ...words.map((w) => w.bbox.y1))
            : height;

        const fullText = words.map((w) => w.text).join(" ");
        ocrIndex.set(item.fileId, {
          status: "done",
          text: fullText,
          words,
          imageWidth: inferredWidth,
          imageHeight: inferredHeight,
        });
      } catch {
        ocrIndex.set(item.fileId, {
          status: "error",
          text: "",
          words: [],
          imageWidth: 1,
          imageHeight: 1,
        });
      }

      notifyListeners();
    }
  } catch {
    // Worker initialization failed; mark remaining pending items as error
    while (pendingQueue.length > 0) {
      const item = pendingQueue.shift();
      if (item) {
        ocrIndex.set(item.fileId, {
          status: "error",
          text: "",
          words: [],
          imageWidth: 1,
          imageHeight: 1,
        });
      }
    }
    notifyListeners();
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
    }
    isProcessingQueue = false;
  }
};

export const ensureImageOcr = (fileId: FileId, dataURL: string) => {
  if (ocrIndex.has(fileId)) {
    return;
  }

  ocrIndex.set(fileId, {
    status: "pending",
    text: "",
    words: [],
    imageWidth: 1,
    imageHeight: 1,
  });

  pendingQueue.push({ fileId, dataURL });
  void processQueue();
};

const escapeRegex = (str: string) =>
  str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Maps an OCR bounding box (in natural image pixels) to Excalidraw
 * element-relative coordinates, accounting for crop, resize, and flip scale.
 */
const mapBBoxToElement = (
  bbox: OcrBBox,
  element: ExcalidrawImageElement,
  imageWidth: number,
  imageHeight: number,
): SearchMatch["matchedLines"][number] | null => {
  const crop = element.crop;
  const srcX = crop ? crop.x : 0;
  const srcY = crop ? crop.y : 0;
  const srcW = crop ? crop.width : imageWidth;
  const srcH = crop ? crop.height : imageHeight;

  if (srcW <= 0 || srcH <= 0) {
    return null;
  }

  // Intersect bbox with cropped region
  const clampedX0 = Math.max(bbox.x0, srcX);
  const clampedY0 = Math.max(bbox.y0, srcY);
  const clampedX1 = Math.min(bbox.x1, srcX + srcW);
  const clampedY1 = Math.min(bbox.y1, srcY + srcH);

  if (clampedX1 <= clampedX0 || clampedY1 <= clampedY0) {
    return null;
  }

  const scaleX = element.width / srcW;
  const scaleY = element.height / srcH;

  let offsetX = (clampedX0 - srcX) * scaleX;
  let offsetY = (clampedY0 - srcY) * scaleY;
  const width = (clampedX1 - clampedX0) * scaleX;
  const height = (clampedY1 - clampedY0) * scaleY;

  if (element.scale[0] < 0) {
    offsetX = element.width - offsetX - width;
  }
  if (element.scale[1] < 0) {
    offsetY = element.height - offsetY - height;
  }

  return {
    offsetX,
    offsetY,
    width,
    height,
    showOnCanvas: true,
  };
};

export const findOcrMatchesInImage = (
  element: ExcalidrawImageElement,
  entry: OcrIndexEntry,
  searchQuery: string,
): OcrTextMatch[] => {
  if (entry.status !== "done" || !entry.text || !searchQuery) {
    return [];
  }

  // Build character-offset ranges for each word in `entry.text`
  const wordRanges: Array<{ start: number; end: number; word: OcrWord }> = [];
  let cursor = 0;
  for (const word of entry.words) {
    const start = cursor;
    const end = start + word.text.length;
    wordRanges.push({ start, end, word });
    cursor = end + 1; // +1 for joining space
  }

  const matches: OcrTextMatch[] = [];
  const regex = new RegExp(escapeRegex(searchQuery), "gi");
  let match: RegExpExecArray | null = null;

  while ((match = regex.exec(entry.text)) !== null) {
    const matchStart = match.index;
    const matchEnd = matchStart + match[0].length;

    const overlappingWords = wordRanges.filter(
      (wr) => wr.end > matchStart && wr.start < matchEnd,
    );

    const matchedLines: SearchMatch["matchedLines"] = [];
    for (const wr of overlappingWords) {
      const mapped = mapBBoxToElement(
        wr.word.bbox,
        element,
        entry.imageWidth,
        entry.imageHeight,
      );
      if (mapped) {
        matchedLines.push(mapped);
      }
    }

    if (matchedLines.length > 0) {
      matches.push({
        index: matchStart,
        matchedLines,
      });
    }
  }

  return matches;
};
