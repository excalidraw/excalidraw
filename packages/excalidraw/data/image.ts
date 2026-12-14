import tEXt from "png-chunk-text";
import encodePng from "png-chunks-encode";
import decodePng from "png-chunks-extract";

import { EXPORT_DATA_TYPES, MIME_TYPES } from "@excalidraw/common";

import { blobToArrayBuffer } from "./arrayBuffer";
import { encode, decode } from "./encode";

// -----------------------------------------------------------------------------
// PNG
// -----------------------------------------------------------------------------

export const getTEXtChunk = async (
  blob: Blob,
): Promise<{ keyword: string; text: string } | null> => {
  const chunks = decodePng(new Uint8Array(await blobToArrayBuffer(blob)));
  const metadataChunk = chunks.find((chunk) => chunk.name === "tEXt");
  if (metadataChunk) {
    return tEXt.decode(metadataChunk.data);
  }
  return null;
};

export const encodePngMetadata = async ({
  blob,
  metadata,
  scale,
}: {
  blob: Blob;
  metadata?: string;
  scale?: number;
}) => {
  const chunks = decodePng(new Uint8Array(await blobToArrayBuffer(blob)));

  if (scale !== undefined) {
    const pixelsPerMeter = Math.round((72 * scale) / 0.0254);
    const density = new DataView(new ArrayBuffer(9));
    density.setUint32(0, pixelsPerMeter);
    density.setUint32(4, pixelsPerMeter);
    density.setUint8(8, 1);
    const densityChunk = { name: "pHYs", data: new Uint8Array(density.buffer) };

    const existingDensityIndex = chunks.findIndex(
      ({ name }) => name === "pHYs",
    );
    if (existingDensityIndex === -1) {
      const firstImageDataIndex = chunks.findIndex(
        ({ name }) => name === "IDAT",
      );
      chunks.splice(firstImageDataIndex, 0, densityChunk);
    } else {
      chunks[existingDensityIndex] = densityChunk;
    }
  }

  if (metadata !== undefined) {
    const metadataChunk = tEXt.encode(
      MIME_TYPES.excalidraw,
      JSON.stringify(
        encode({
          text: metadata,
          compress: true,
        }),
      ),
    );
    // insert metadata before last chunk (iEND)
    chunks.splice(-1, 0, metadataChunk);
  }

  return new Blob([encodePng(chunks)], { type: MIME_TYPES.png });
};

export const decodePngMetadata = async (blob: Blob) => {
  const metadata = await getTEXtChunk(blob);
  if (metadata?.keyword === MIME_TYPES.excalidraw) {
    try {
      const encodedData = JSON.parse(metadata.text);
      if (!("encoded" in encodedData)) {
        // legacy, un-encoded scene JSON
        if (
          "type" in encodedData &&
          encodedData.type === EXPORT_DATA_TYPES.excalidraw
        ) {
          return metadata.text;
        }
        throw new Error("FAILED");
      }
      return decode(encodedData);
    } catch (error: any) {
      console.error(error);
      throw new Error("FAILED");
    }
  }
  throw new Error("INVALID");
};
