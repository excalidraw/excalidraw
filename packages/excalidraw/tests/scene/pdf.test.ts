import { inflate } from "pako";

import { MIME_TYPES } from "@excalidraw/common";

import { canvasToPdf, getPdfPageSize } from "../../scene/pdf";
import { exportScene } from "../../scene/export";
import { API } from "../helpers/api";

const createMockCanvas = (
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  vi.spyOn(ctx, "getImageData").mockReturnValue({
    data: rgba,
    width,
    height,
    colorSpace: "srgb",
  });
  return canvas;
};

const readBlobBytes = async (blob: Blob) =>
  new Uint8Array(await blob.arrayBuffer());

const latin1 = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => String.fromCharCode(b)).join("");

const extractStream = (bytes: Uint8Array, objHeader: string): Uint8Array => {
  const text = latin1(bytes);
  const objStart = text.indexOf(objHeader);
  expect(objStart).toBeGreaterThan(-1);
  const streamMarker = "stream\n";
  const streamStart = text.indexOf(streamMarker, objStart);
  expect(streamStart).toBeGreaterThan(-1);
  const dataStart = streamStart + streamMarker.length;
  const lengthMatch = text.slice(objStart, streamStart).match(/\/Length (\d+)/);
  expect(lengthMatch).not.toBeNull();
  const length = Number(lengthMatch![1]);
  return bytes.slice(dataStart, dataStart + length);
};

const assertValidXref = (bytes: Uint8Array, expectedObjectCount: number) => {
  const text = latin1(bytes);
  expect(text.startsWith("%PDF-1.4\n")).toBe(true);
  expect(text.endsWith("%%EOF\n")).toBe(true);

  const startxrefMatch = text.match(/startxref\n(\d+)\n%%EOF\n$/);
  expect(startxrefMatch).not.toBeNull();
  const xrefOffset = Number(startxrefMatch![1]);
  expect(text.slice(xrefOffset, xrefOffset + 5)).toBe("xref\n");

  const xrefSection = text.slice(xrefOffset);
  const headerMatch = xrefSection.match(/^xref\n0 (\d+)\n/);
  expect(headerMatch).not.toBeNull();
  expect(Number(headerMatch![1])).toBe(expectedObjectCount + 1);

  const entryStart = headerMatch![0].length;
  // Object 0 is the free list head
  expect(xrefSection.slice(entryStart, entryStart + 20)).toBe(
    "0000000000 65535 f \n",
  );
  for (let id = 1; id <= expectedObjectCount; id++) {
    const entry = xrefSection.slice(
      entryStart + id * 20,
      entryStart + (id + 1) * 20,
    );
    expect(entry).toMatch(/^\d{10} 00000 n \n$/);
    const offset = Number(entry.slice(0, 10));
    expect(text.slice(offset, offset + `${id} 0 obj\n`.length)).toBe(
      `${id} 0 obj\n`,
    );
  }
};

describe("pdf export", () => {
  it("computes PDF page size in points and respects scale and PDF max limits", () => {
    expect(getPdfPageSize(96, 192, 1)).toEqual([72, 144]);
    expect(getPdfPageSize(192, 384, 2)).toEqual([72, 144]);
    expect(getPdfPageSize(800, 600, 0)).toEqual([600, 450]);

    // Oversized drawing is scaled down to the 14,400 pt PDF page limit preserving aspect ratio
    const [wideW, wideH] = getPdfPageSize(40000, 20000, 1);
    expect(wideW).toBeCloseTo(14400, 4);
    expect(wideH).toBeCloseTo(7200, 4);
  });

  it("encodes an opaque canvas as a valid PDF 1.4 without /SMask", async () => {
    // 2x1 pixels: red (#ff0000), blue (#0080ff)
    const rgba = new Uint8ClampedArray([
      255, 0, 0, 255,
      0, 128, 255, 255,
    ]);
    const canvas = createMockCanvas(2, 1, rgba);
    const blob = canvasToPdf(canvas, { scale: 1 });

    expect(blob.type).toBe(MIME_TYPES.pdf);
    const bytes = await readBlobBytes(blob);
    const text = latin1(bytes);

    assertValidXref(bytes, 5);
    expect(text).toContain("/MediaBox [0 0 1.5 0.75]");
    expect(text).toContain("/Width 2 /Height 1");
    expect(text).toContain("/ColorSpace /DeviceRGB");
    expect(text).not.toContain("/SMask");

    const rgb = inflate(extractStream(bytes, "4 0 obj\n"));
    expect(Array.from(rgb)).toEqual([255, 0, 0, 0, 128, 255]);

    const content = latin1(extractStream(bytes, "5 0 obj\n"));
    expect(content).toBe("q\n1.5 0 0 0.75 0 0 cm\n/Im0 Do\nQ\n");
  });

  it("encodes transparency using a DeviceGray /SMask stream", async () => {
    // 2x1 pixels: semi-transparent green, fully transparent black
    const rgba = new Uint8ClampedArray([
      0, 255, 0, 128,
      0, 0, 0, 0,
    ]);
    const canvas = createMockCanvas(2, 1, rgba);
    const blob = canvasToPdf(canvas, { scale: 2 });

    expect(blob.type).toBe(MIME_TYPES.pdf);
    const bytes = await readBlobBytes(blob);
    const text = latin1(bytes);

    assertValidXref(bytes, 6);
    expect(text).toContain("/MediaBox [0 0 0.75 0.375]");
    expect(text).toContain("/SMask 6 0 R");

    const rgb = inflate(extractStream(bytes, "4 0 obj\n"));
    expect(Array.from(rgb)).toEqual([0, 255, 0, 0, 0, 0]);

    const alpha = inflate(extractStream(bytes, "6 0 obj\n"));
    expect(Array.from(alpha)).toEqual([128, 0]);
  });

  it("throws CanvasError when canvas context or pixel data cannot be read", () => {
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(null);
    expect(() => canvasToPdf(canvas)).toThrow("Error: Canvas too big");

    const canvas2 = document.createElement("canvas");
    const ctx = canvas2.getContext("2d")!;
    vi.spyOn(ctx, "getImageData").mockImplementation(() => {
      throw new Error("Out of memory");
    });
    expect(() => canvasToPdf(canvas2)).toThrow("Error: Canvas too big");
  });

  it("exports a scene to PDF through exportScene with scale-aware page sizing", async () => {
    const rect = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 200,
    });
    // With default padding=10 on each side: logical size is 120x220 px -> 90x165 pt
    const blob = await exportScene({
      type: "pdf",
      data: { elements: [rect] },
      config: { scale: 2 },
    });

    expect(blob.type).toBe(MIME_TYPES.pdf);
    const bytes = await readBlobBytes(blob);
    const text = latin1(bytes);

    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text).toContain("/MediaBox [0 0 90 165]");
    expect(text).toContain("/Width 240 /Height 440");
  });
});
