import fs from "fs";
import path from "path";

// The editor's theming API is the set of `--exc-*` tokens theme.scss defines
// (colors, radii, shadows, spacing, fonts). The docs list them all, and the
// editor's stylesheets and code read only them, or custom properties of
// their own, so overriding a token restyles every place that uses its role.

const PACKAGES_DIR = path.resolve(__dirname, "../..");
const THEME_FILE = path.resolve(__dirname, "../css/theme.scss");
const DOCS_FILE = path.resolve(
  __dirname,
  "../../../dev-docs/docs/@excalidraw/excalidraw/customizing-styles.mdx",
);

/** the theming tokens' namespaces, as opposed to e.g. --exc-region-floor */
const TOKEN = /^--exc-(?:color|radius|shadow|space|font)(?:-|$)/;

/**
 * Reads that no stylesheet or code defines. They resolve to nothing, so the
 * declarations that use them don't apply: fixing them changes how the editor
 * looks, which is out of this API's scope.
 */
const KNOWN_UNDEFINED = new Set([
  "--button-color-darker",
  "--button-color-darkest",
  "--color-on-surface-variant",
  "--color-surface-primary",
  "--color-text-secondary",
  "--font-family",
]);

/** set by libraries at runtime */
const FOREIGN = /^--radix-/;

const findSources = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["node_modules", "dist", "tests"].includes(entry.name)
        ? []
        : findSources(entryPath);
    }
    return /\.(scss|tsx?)$/.test(entry.name) &&
      !/\.test\.tsx?$|\.d\.ts$/.test(entry.name)
      ? [entryPath]
      : [];
  });

const sources = ["excalidraw", "common/src", "element/src"]
  .flatMap((dir) => findSources(path.join(PACKAGES_DIR, dir)))
  .map((file) => ({
    file: path.relative(PACKAGES_DIR, file),
    text: fs.readFileSync(file, "utf8"),
  }));

const names = (text: string, pattern: RegExp) =>
  new Set([...text.matchAll(pattern)].map((match) => match[1]));

/**
 * declarations in stylesheets, and property names code sets: keys of style
 * objects, `setProperty()` calls and the `*_VAR` constants passed to them
 */
const DEFINITION = new RegExp(
  [
    /(?:^|[{;\s])(--[a-zA-Z][\w-]*)\s*:/,
    /["'`](--[a-zA-Z][\w-]*)["'`]\s*(?:as \w+\s*)?\]?\s*:/,
    /setProperty\(\s*["'`](--[a-zA-Z][\w-]*)/,
    /_VAR\s*=\s*["'`](--[a-zA-Z][\w-]*)/,
  ]
    .map((pattern) => pattern.source)
    .join("|"),
  "gm",
);

const definedIn = (text: string) =>
  new Set(
    [...text.matchAll(DEFINITION)].flatMap((match) =>
      match.slice(1).filter((name): name is string => !!name),
    ),
  );

/** `var(--name)` reads without a fallback */
const readsIn = (text: string) =>
  names(text, /var\(\s*(--[a-zA-Z][\w-]*)\s*\)/g);

const themeTokens = [
  ...names(fs.readFileSync(THEME_FILE, "utf8"), /^\s*(--exc-[\w-]+)\s*:/gm),
].filter((name) => TOKEN.test(name));

describe("theme tokens", () => {
  it("are all documented, and the docs name no others", () => {
    const documented = [
      ...names(fs.readFileSync(DOCS_FILE, "utf8"), /`(--exc-[\w-]+)`/g),
    ].filter((name) => TOKEN.test(name));

    expect(themeTokens.length).toBeGreaterThan(0);
    expect([...documented].sort()).toEqual([...themeTokens].sort());
  });

  it("are only defined by theme.scss", () => {
    const redefined = sources.flatMap(({ file, text }) =>
      // the tooltip is appended to <body>, outside of `.excalidraw`, so it
      // gives itself the UI font token's default
      file.endsWith("css/theme.scss") || file.endsWith("Tooltip.scss")
        ? []
        : [...definedIn(text)]
            .filter((name) => TOKEN.test(name))
            .map((name) => `${file}: ${name}`),
    );

    expect(redefined).toEqual([]);
  });

  it("are the only custom properties read that the editor doesn't define", () => {
    const defined = new Set(
      sources.flatMap(({ text }) => [...definedIn(text)]),
    );
    const undefinedReads = sources.flatMap(({ file, text }) =>
      [...readsIn(text)]
        .filter(
          (name) =>
            !defined.has(name) &&
            !KNOWN_UNDEFINED.has(name) &&
            !FOREIGN.test(name),
        )
        .map((name) => `${file}: ${name}`),
    );

    expect(undefinedReads).toEqual([]);
  });

  it("are read under names theme.scss defines", () => {
    const tokens = new Set(themeTokens);
    const unknown = sources.flatMap(({ file, text }) =>
      [...names(text, /var\(\s*(--exc-[\w-]+)/g)]
        .filter((name) => TOKEN.test(name) && !tokens.has(name))
        .map((name) => `${file}: ${name}`),
    );

    expect(unknown).toEqual([]);
  });

  it("aren't renamed under code that sets a custom property", () => {
    // e.g. an inline style that overrides a component's value: when the
    // stylesheet reads it under another name, the override does nothing
    const read = new Set(
      sources.flatMap(({ text }) => [
        ...names(text, /var\(\s*(--[a-zA-Z][\w-]*)/g),
      ]),
    );
    const unread = sources.flatMap(({ file, text }) =>
      file.endsWith(".scss")
        ? []
        : [...definedIn(text)]
            .filter((name) => !read.has(name))
            .map((name) => `${file}: ${name}`),
    );

    expect(unread).toEqual([]);
  });
});
