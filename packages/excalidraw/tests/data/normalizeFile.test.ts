import { describe, expect, it } from "vitest";

import { normalizeFile } from "../../data/blob";

describe("normalizeFile", () => {
  it.each(["drawing.excalidraw", "library.excalidrawlib"])(
    "preserves the file handle of %s",
    async (name) => {
      const file = new File(["{}"], name);
      const handle = { name };
      Object.assign(file, { handle });

      const normalized = await normalizeFile(file);

      expect((normalized as any).handle).toBe(handle);
    },
  );
});
