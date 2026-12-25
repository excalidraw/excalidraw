import { normalizeFile } from "../data/blob";

describe("normalizeFile", () => {
  it.each(["GIF87a", "GIF89a"])(
    "recognizes %s without a MIME type",
    async (header) => {
      const file = new File([header], "image");
      const normalized = await normalizeFile(file);

      expect(normalized.type).toBe("image/gif");
      expect(normalized.name).toBe(file.name);
    },
  );

  it("leaves an unknown GIF version alone", async () => {
    const file = new File(["GIF88a"], "image");
    expect(await normalizeFile(file)).toBe(file);
  });
});
