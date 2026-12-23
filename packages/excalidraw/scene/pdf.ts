import { deflate } from "pako";

import { MIME_TYPES } from "@excalidraw/common";

import { CanvasError } from "../errors";

// CSS pixels are defined at 96 dpi, PDF user space units (points) at 72 dpi.
const CSS_PX_TO_PT = 72 / 96;
// PDF 1.4–1.7 viewers (including Acrobat) cap page dimensions at 14,400 pt (200 in).
const MAX_PDF_PAGE_PT = 14_400;
// Faster compression for very large images to keep export responsive.
const FAST_DEFLATE_PIXEL_THRESHOLD = 4_000_000;

const PDF_HEADER = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, // %PDF-1.4\n
  0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a, // binary comment marker per PDF 1.4 §3.4.1
]);

const textEncoder = new TextEncoder();

const formatPdfNumber = (value: number): string => {
  if (!Number.isFinite(value) || Math.abs(value) < 1e-6) {
    return "0";
  }
  return value.toFixed(4).replace(/\.?0+$/, "");
};

export const getPdfPageSize = (
  pixelWidth: number,
  pixelHeight: number,
  scale = 1,
): [widthPt: number, heightPt: number] => {
  const effectiveScale = scale > 0 && Number.isFinite(scale) ? scale : 1;
  let pageWidth = (pixelWidth / effectiveScale) * CSS_PX_TO_PT;
  let pageHeight = (pixelHeight / effectiveScale) * CSS_PX_TO_PT;

  const maxDimension = Math.max(pageWidth, pageHeight);
  if (maxDimension > MAX_PDF_PAGE_PT) {
    const factor = MAX_PDF_PAGE_PT / maxDimension;
    pageWidth *= factor;
    pageHeight *= factor;
  }

  return [pageWidth, pageHeight];
};

const buildPdfBlob = (
  rgbCompressed: Uint8Array<ArrayBuffer>,
  alphaCompressed: Uint8Array<ArrayBuffer> | null,
  pixelWidth: number,
  pixelHeight: number,
  pageWidth: number,
  pageHeight: number,
): Blob => {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let byteLength = 0;
  const offsets: number[] = [0];

  const pushBytes = (bytes: Uint8Array<ArrayBuffer>) => {
    chunks.push(bytes);
    byteLength += bytes.byteLength;
  };
  const pushText = (text: string) => {
    pushBytes(textEncoder.encode(text) as Uint8Array<ArrayBuffer>);
  };
  const beginObject = (id: number) => {
    offsets[id] = byteLength;
    pushText(`${id} 0 obj\n`);
  };
  const endObject = () => {
    pushText("\nendobj\n");
  };

  const w = formatPdfNumber(pageWidth);
  const h = formatPdfNumber(pageHeight);
  const contentStream = textEncoder.encode(
    `q\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ\n`,
  ) as Uint8Array<ArrayBuffer>;

  pushBytes(PDF_HEADER);

  // 1: Catalog
  beginObject(1);
  pushText("<< /Type /Catalog /Pages 2 0 R >>");
  endObject();

  // 2: Pages
  beginObject(2);
  pushText("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  endObject();

  // 3: Single page matching the drawing's exact aspect ratio
  beginObject(3);
  pushText(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
      `/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
  );
  endObject();

  // 4: Lossless RGB image XObject (with optional /SMask when alpha is present)
  beginObject(4);
  const smaskEntry = alphaCompressed ? " /SMask 6 0 R" : "";
  pushText(
    `<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${smaskEntry} ` +
      `/Length ${rgbCompressed.byteLength} >>\nstream\n`,
  );
  pushBytes(rgbCompressed);
  pushText("\nendstream");
  endObject();

  // 5: Page drawing instructions
  beginObject(5);
  pushText(`<< /Length ${contentStream.byteLength} >>\nstream\n`);
  pushBytes(contentStream);
  pushText("\nendstream");
  endObject();

  // 6: Optional 8-bit grayscale soft-mask for transparent pixels
  if (alphaCompressed) {
    beginObject(6);
    pushText(
      `<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} ` +
        `/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode ` +
        `/Length ${alphaCompressed.byteLength} >>\nstream\n`,
    );
    pushBytes(alphaCompressed);
    pushText("\nendstream");
    endObject();
  }

  // Cross-reference table (each entry is strictly 20 bytes)
  const xrefOffset = byteLength;
  pushText(`xref\n0 ${offsets.length}\n`);
  pushText("0000000000 65535 f \n");
  for (let i = 1; i < offsets.length; i++) {
    pushText(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }

  pushText(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  return new Blob(chunks, { type: MIME_TYPES.pdf });
};

/**
 * Encodes a rendered HTMLCanvasElement into a lossless single-page PDF 1.4 Blob
 * using FlateDecode (via pako). Preserves transparency via an /SMask when any
 * pixel has alpha < 255.
 */
export const canvasToPdf = (
  canvas: HTMLCanvasElement,
  { scale = 1 }: { scale?: number } = {},
): Blob => {
  const width = Math.max(1, canvas.width);
  const height = Math.max(1, canvas.height);

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new CanvasError("Error: Canvas too big", "CANVAS_POSSIBLY_TOO_BIG");
  }

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, width, height);
  } catch {
    throw new CanvasError("Error: Canvas too big", "CANVAS_POSSIBLY_TOO_BIG");
  }

  const rgba = imageData.data;
  const pixelCount = width * height;
  const rgb = new Uint8Array(pixelCount * 3);
  let hasTransparency = false;

  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
    if (rgba[i + 3] !== 255) {
      hasTransparency = true;
    }
  }

  const level = pixelCount > FAST_DEFLATE_PIXEL_THRESHOLD ? 1 : 6;
  const rgbCompressed = deflate(rgb, { level }) as Uint8Array<ArrayBuffer>;

  let alphaCompressed: Uint8Array<ArrayBuffer> | null = null;
  if (hasTransparency) {
    const alpha = new Uint8Array(pixelCount);
    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
      alpha[p] = rgba[i + 3];
    }
    alphaCompressed = deflate(alpha, { level }) as Uint8Array<ArrayBuffer>;
  }

  const [pageWidth, pageHeight] = getPdfPageSize(width, height, scale);
  return buildPdfBlob(
    rgbCompressed,
    alphaCompressed,
    width,
    height,
    pageWidth,
    pageHeight,
  );
};
