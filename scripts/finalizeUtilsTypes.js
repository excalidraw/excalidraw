// Runs at the end of the `@excalidraw/utils` build.
//
// The package bundles the other workspace packages instead of depending on
// them, so its type declarations can't refer to them by name either: without
// them installed, TypeScript silently turns what they type into `any`. This
// points `@excalidraw/<package>` at the copies of their declarations, which the
// package's tsconfig emits into `dist/types`.
const fs = require("fs");
const path = require("path");

const ts = require("typescript");

const PACKAGES_DIR = path.resolve(__dirname, "../packages");
const TYPES_DIR = path.join(PACKAGES_DIR, "utils/dist/types");

const INTERNAL_SPECIFIER = /^@excalidraw\/([^/]+)(?:\/(.+))?$/;

const resolveDeclaration = ([, name, subpath = "index"]) =>
  [
    path.join(TYPES_DIR, name, "src", subpath),
    // the editor's sources aren't in a `src` folder
    path.join(TYPES_DIR, name, subpath),
  ]
    .flatMap((base) => [base, path.join(base, "index")])
    .find((base) => fs.existsSync(`${base}.d.ts`));

const unresolved = new Set();

for (const entry of fs.readdirSync(TYPES_DIR, { recursive: true })) {
  if (!entry.endsWith(".d.ts")) {
    continue;
  }

  const file = path.join(TYPES_DIR, entry);
  let source = fs.readFileSync(file, "utf8");

  // imports, re-exports and `import("…")` types, last one first so that the
  // positions of the others stay valid
  const { importedFiles } = ts.preProcessFile(source, true, true);

  for (const { fileName, pos } of importedFiles.sort((a, b) => b.pos - a.pos)) {
    const match = fileName.match(INTERNAL_SPECIFIER);

    // not a workspace package
    if (!match || !fs.existsSync(path.join(PACKAGES_DIR, match[1]))) {
      continue;
    }

    const declaration = resolveDeclaration(match);

    if (!declaration) {
      unresolved.add(`"${fileName}" (${entry})`);
      continue;
    }

    const relative = path
      .relative(path.dirname(file), declaration)
      .split(path.sep)
      .join("/");

    // `pos` is where the string literal starts, quote included
    source =
      source.slice(0, pos + 1) +
      (relative.startsWith(".") ? relative : `./${relative}`) +
      source.slice(pos + 1 + fileName.length);
  }

  fs.writeFileSync(file, source);
}

if (unresolved.size) {
  console.error(
    `\nNo type declarations emitted for:\n\n${[...unresolved].join("\n")}\n\n` +
      `Add the packages to "include" in packages/utils/tsconfig.json.\n`,
  );
  process.exit(1);
}
