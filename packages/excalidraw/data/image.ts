import tEXt from "png-chunk-text";
import encodePng from "png-chunks-encode";
import decodePng from "png-chunks-extract";

import { EXPORT_DATA_TYPES, MIME_TYPES } from "@excalidraw/common";

import { blobToArrayBuffer } from "./arrayBuffer";
import { encode, decode } from "./encode";

// -----------------------------------------------------------------------------
// PNG
// -----------------------------------------------------------------------------

/**
 * Encodes an `iTXt` chunk, which (unlike `tEXt`) supports UTF-8 text.
 *
 * Chunk layout (https://www.w3.org/TR/png/#11iTXt):
 * keyword (latin-1, NUL-terminated) | compression flag | compression method |
 * language tag (NUL-terminated) | translated keyword (NUL-terminated) | text
 */
const encodeITXtChunk = (
  keyword: string,
  text: string,
): { name: "iTXt"; data: Uint8Array } => {
  const keywordBytes = new TextEncoder().encode(keyword);
  const textBytes = new TextEncoder().encode(text);

  // keyword + NUL separator + compression flag + compression method
  // + language tag (empty) + translated keyword (empty) + text
  const data = new Uint8Array(keywordBytes.length + 5 + textBytes.length);
  let idx = 0;

  data.set(keywordBytes, idx);
  idx += keywordBytes.length;

  data[idx++] = 0; // NUL separator
  data[idx++] = 0; // compression flag: uncompressed
  data[idx++] = 0; // compression method
  data[idx++] = 0; // language tag (empty)
  data[idx++] = 0; // translated keyword (empty)

  data.set(textBytes, idx);

  return { name: "iTXt", data };
};

const decodeITXtChunk = (
  data: Uint8Array,
): { keyword: string; text: string } | null => {
  let idx = 0;

  let keyword = "";
  while (idx < data.length && data[idx] !== 0) {
    keyword += String.fromCharCode(data[idx++]);
  }
  idx++; // NUL separator

  const compressionFlag = data[idx++];
  idx++; // compression method

  if (compressionFlag === 1) {
    // we never write compressed iTXt chunks; treat them as absent so that
    // callers can fall back to a tEXt chunk if one is present
    return null;
  }

  // skip language tag
  while (idx < data.length && data[idx] !== 0) {
    idx++;
  }
  idx++;

  // skip translated keyword
  while (idx < data.length && data[idx] !== 0) {
    idx++;
  }
  idx++;

  return {
    keyword,
    text: new TextDecoder().decode(data.subarray(idx)),
  };
};

export const getMetadataChunk = async (
  blob: Blob,
): Promise<{ keyword: string; text: string } | null> => {
  const chunks = decodePng(new Uint8Array(await blobToArrayBuffer(blob)));

  const iTXtChunk = chunks.find((chunk) => chunk.name === "iTXt");
  if (iTXtChunk) {
    const metadata = decodeITXtChunk(iTXtChunk.data);
    if (metadata) {
      return metadata;
    }
  }

  // backwards compatibility with PNGs embedded before we moved to iTXt
  const tEXtChunk = chunks.find((chunk) => chunk.name === "tEXt");
  if (tEXtChunk) {
    return tEXt.decode(tEXtChunk.data);
  }

  return null;
};

export const encodePngMetadata = async ({
  blob,
  metadata,
}: {
  blob: Blob;
  metadata: string;
}) => {
  const chunks = decodePng(new Uint8Array(await blobToArrayBuffer(blob)));

  const metadataChunk = encodeITXtChunk(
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

  return new Blob([encodePng(chunks)], { type: MIME_TYPES.png });
};

export const decodePngMetadata = async (blob: Blob) => {
  const metadata = await getMetadataChunk(blob);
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
