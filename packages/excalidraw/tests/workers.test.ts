import { describe, expect, it } from "vitest";

import { WorkerCrossOriginError } from "../errors";
import { WorkerPool } from "../workers";

describe("WorkerPool.create", () => {
  it("should throw if the worker script is served from a different origin than the page", () => {
    // i.e. the chunk left on a `file:` path by a bundler
    expect(() =>
      WorkerPool.create(
        new URL(
          "file:///project/node_modules/@excalidraw/excalidraw/dist/dev/subset-worker.chunk.js",
        ),
      ),
    ).toThrow(WorkerCrossOriginError);

    // i.e. the chunk served from a CDN
    expect(() =>
      WorkerPool.create(new URL("https://cdn.example.com/subset-worker.js")),
    ).toThrow(WorkerCrossOriginError);
  });

  it("should not throw if the worker script is served from the same origin as the page", () => {
    expect(
      WorkerPool.create(
        new URL("/subset-worker.chunk.js", window.location.origin),
      ),
    ).toBeInstanceOf(WorkerPool);
  });
});
