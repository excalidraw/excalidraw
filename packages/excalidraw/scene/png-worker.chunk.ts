// Keep this module self-contained. The dynamic import gives us the URL
// of the very same chunk to run in a worker (as for the minimap).
export const workerUrl = import.meta.url;

export type PngBand = {
  rows: Uint8Array<ArrayBuffer>;
  last: boolean;
};

export type CompressedBand = {
  buffer: ArrayBuffer;
  chunks: Uint8Array<ArrayBuffer>[];
};

if (typeof window === "undefined" && typeof self !== "undefined") {
  // A PNG contains one zlib stream, even across IDAT chunk boundaries.
  // Keep the stream open for the entire image, draining it as we write.
  const stream = new self.CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const done = stream.readable
    .pipeTo(
      new self.WritableStream({
        write(chunk) {
          chunks.push(chunk);
        },
      }),
    )
    .then(
      () => true,
      () => false,
    );

  self.onmessage = async ({ data: { rows, last } }: MessageEvent<PngBand>) => {
    try {
      await writer.write(rows);
      if (last) {
        await writer.close();
        if (!(await done)) {
          self.postMessage(null);
          return;
        }
      }
      const result: CompressedBand = {
        buffer: rows.buffer,
        chunks: chunks.splice(0),
      };
      self.postMessage(result, {
        transfer: [rows.buffer, ...result.chunks.map((chunk) => chunk.buffer)],
      });
    } catch {
      self.postMessage(null);
    }
  };
}
