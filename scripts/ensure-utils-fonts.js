// Runs as `prepublishOnly` in `@excalidraw/utils`.
//
// The build only logs an error and skips the TTF fonts when "fonttools" isn't
// installed. Published without them, the package breaks server-side rendering.
const fs = require("fs");
const path = require("path");

const ASSETS_DIR = path.resolve(
  __dirname,
  "../packages/utils/dist/prod/assets",
);

const hasFonts =
  fs.existsSync(ASSETS_DIR) &&
  fs.readdirSync(ASSETS_DIR).some((file) => file.endsWith(".ttf"));

if (!hasFonts) {
  console.error(
    `\nNo TTF fonts in packages/utils/dist/prod/assets: install "fonttools" (https://github.com/fonttools/fonttools) and run \`pnpm build:esm\` before publishing.\n`,
  );
  process.exit(1);
}
