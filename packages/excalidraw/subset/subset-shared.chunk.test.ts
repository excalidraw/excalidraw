import fs from "node:fs";
import path from "node:path";

import loadWoff2 from "./woff2/woff2-loader";
import { subsetToBinary } from "./subset-shared.chunk";

const WOFF2_MAGIC = 0x774f4632;

describe("subsetToBinary", () => {
  it("subsets TrueType and OpenType input, not only woff2", async () => {
    const dir = path.resolve(__dirname, "../fonts/Excalifont");
    const file = fs.readdirSync(dir).find((name) => name.endsWith(".woff2"))!;
    const woff2 = new Uint8Array(fs.readFileSync(path.join(dir, file))).buffer;
    const { decompress } = await loadWoff2();
    const sfnt = decompress(woff2).buffer;

    const subset = await subsetToBinary(sfnt, ["A".codePointAt(0)!]);

    expect(subset.byteLength).toBeGreaterThan(0);
    expect(new DataView(subset).getUint32(0)).toBe(WOFF2_MAGIC);
  });
});
