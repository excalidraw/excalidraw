import CRC32 from "crc-32";
import tEXt from "png-chunk-text";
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

// Frame one chunk at a time. png-chunks-encode assembles the entire file
// and converts each chunk to a JS number array to compute its CRC.
export const encodePngChunk = (
  name: "IHDR" | "IDAT" | "IEND" | "tEXt",
  data: Uint8Array,
) => {
  const chunk = new Uint8Array(data.length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = name.charCodeAt(i);
  }
  chunk.set(data, 8);
  // The checksum covers the chunk type and data, excluding the length.
  view.setUint32(8 + data.length, CRC32.buf(chunk.subarray(4, -4)));
  return chunk;
};

export const pngHeader = (width: number, height: number, channels: 3 | 4) => {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bits per channel
  header[9] = channels === 3 ? 2 : 6; // RGB or RGBA, non-interlaced
  return [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    encodePngChunk("IHDR", header),
  ];
};

export const pngEnd = encodePngChunk("IEND", new Uint8Array());

export const encodePngMetadata = async ({
  blob,
  metadata,
}: {
  blob: Blob;
  metadata: string;
}) => {
  // Both encoders end with a 12-byte IEND. Check just that chunk so a
  // truncated blob can't silently turn into a corrupt scene file.
  const end = new Uint8Array(
    await blobToArrayBuffer(blob.slice(-pngEnd.length)),
  );
  if (!pngEnd.every((byte, i) => byte === end[i])) {
    throw new Error("Missing PNG end chunk");
  }
  const metadataChunk = tEXt.encode(
    MIME_TYPES.excalidraw,
    JSON.stringify(
      encode({
        text: metadata,
        compress: true,
      }),
    ),
  );
  // Splice in metadata without decoding and copying the compressed image.
  return new Blob(
    [
      blob.slice(0, -pngEnd.length),
      encodePngChunk(metadataChunk.name, metadataChunk.data),
      pngEnd,
    ],
    { type: MIME_TYPES.png },
  );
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
