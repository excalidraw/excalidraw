import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";

// @ts-expect-error -- sass's package.json "exports" leaves out its types
import * as untypedSass from "sass";

import type * as Sass from "../node_modules/sass/types";

const sass: typeof Sass = untypedSass;

// The editor's styles must only ever apply to the editor's own elements, never
// to the host page it's embedded in: every selector is scoped to an element
// of the editor, through a class of its namespace (.excalidraw,
// .excalidraw-*, .excalidraw__*), and nothing targets :root, html or body.
// Keyframe names are global too, so they're namespaced as well.

const PACKAGE_DIR = path.resolve(__dirname, "..");

const findStylesheets = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["node_modules", "dist", "tests"].includes(entry.name)
        ? []
        : findStylesheets(entryPath);
    }
    return entry.name.endsWith(".scss") ? [entryPath] : [];
  });

// loads the stylesheets itself: sass resolves file paths as URLs when it
// finds a `window` (jsdom)
const fileImporter: Sass.Importer<"sync"> = {
  canonicalize(url) {
    if (!url.startsWith("file:")) {
      return null;
    }
    const file = fileURLToPath(url);
    const candidate = [
      file,
      `${file}.scss`,
      path.join(path.dirname(file), `_${path.basename(file)}.scss`),
    ].find((candidate) =>
      fs.statSync(candidate, { throwIfNoEntry: false })?.isFile(),
    );
    return candidate ? pathToFileURL(candidate) : null;
  },
  load(url) {
    return {
      contents: fs.readFileSync(fileURLToPath(url), "utf8"),
      syntax: "scss",
    };
  },
};

const compile = (file: string) =>
  sass.compileString(fs.readFileSync(file, "utf8"), {
    url: pathToFileURL(file),
    importer: fileImporter,
    logger: sass.Logger.silent,
  }).css;

/**
 * The preludes of the blocks of compiled (flat) CSS: selectors of style rules,
 * and at-rules, with the at-rules they're in.
 */
const parseBlocks = (css: string) => {
  const blocks: { prelude: string; atRules: string[] }[] = [];
  const open: string[] = [];
  let prelude = "";
  let quote: string | null = null;
  for (let i = 0; i < css.length; i++) {
    const char = css[i];
    if (quote) {
      prelude += char;
      if (char === "\\") {
        prelude += css[++i];
      } else if (char === quote) {
        quote = null;
      }
    } else if (char === "/" && css[i + 1] === "*") {
      i = css.indexOf("*/", i + 2) + 1;
    } else if (char === '"' || char === "'") {
      quote = char;
      prelude += char;
    } else if (char === "{") {
      prelude = prelude.trim().replace(/\s+/g, " ");
      blocks.push({ prelude, atRules: open.filter((p) => p.startsWith("@")) });
      open.push(prelude);
      prelude = "";
    } else if (char === "}") {
      open.pop();
      prelude = "";
    } else if (char === ";") {
      prelude = "";
    } else {
      prelude += char;
    }
  }
  return blocks;
};

/** splits on `separators` outside of (), [] and strings */
const splitTopLevel = (text: string, separators: RegExp) => {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (const char of text) {
    if (quote) {
      quote = char === quote ? null : quote;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(" || char === "[") {
      depth++;
    } else if (char === ")" || char === "]") {
      depth--;
    } else if (depth === 0 && separators.test(char)) {
      parts.push(current, char);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
};

/** compounds and the combinators between them: [compound, combinator, ...] */
const splitComplexSelector = (selector: string) =>
  splitTopLevel(
    selector
      .trim()
      .replace(/\s+/g, " ")
      .replace(/ ?([>+~]) ?/g, "$1"),
    /[ >+~]/,
  );

const NAMESPACED_CLASS = /\.excalidraw(?![a-zA-Z0-9])/;
const GLOBAL_ELEMENT = /:root|(?:^|[\s>+~(,])(?:html|body)(?![\w-])/;

const isScopedToEditor = (selector: string) => {
  if (GLOBAL_ELEMENT.test(selector)) {
    return false;
  }
  const parts = splitComplexSelector(selector);
  let scopeIndex = -1;
  for (let i = 0; i < parts.length; i += 2) {
    if (NAMESPACED_CLASS.test(parts[i])) {
      scopeIndex = i;
    }
  }
  // the subject is the editor's element, or within one (siblings of the
  // namespaced element itself may be the host's)
  const combinator = parts[scopeIndex + 1];
  return (
    scopeIndex >= 0 && (combinator === undefined || /[ >]/.test(combinator))
  );
};

describe("editor stylesheets", () => {
  const stylesheets = findStylesheets(PACKAGE_DIR).map((file) => {
    const selectors: string[] = [];
    const keyframes: string[] = [];
    for (const { prelude, atRules } of parseBlocks(compile(file))) {
      const keyframesName = prelude.match(/^@(?:-\w+-)?keyframes (.+)$/)?.[1];
      if (keyframesName) {
        keyframes.push(keyframesName);
      } else if (
        !prelude.startsWith("@") &&
        !atRules.some((atRule) => /^@(?:-\w+-)?keyframes /.test(atRule))
      ) {
        selectors.push(
          ...splitTopLevel(prelude, /,/)
            .filter((part) => part !== ",")
            .map((part) => part.trim()),
        );
      }
    }
    return { file: path.relative(PACKAGE_DIR, file), selectors, keyframes };
  });

  it("are all checked", () => {
    expect(stylesheets.length).toBeGreaterThan(50);
    expect(
      stylesheets.reduce((count, { selectors }) => count + selectors.length, 0),
    ).toBeGreaterThan(1500);
  });

  it("only style the editor's own elements", () => {
    expect(
      stylesheets.flatMap(({ file, selectors }) =>
        selectors
          .filter((selector) => !isScopedToEditor(selector))
          .map((selector) => `${file}: ${selector}`),
      ),
    ).toEqual([]);
  });

  it("namespace their keyframes", () => {
    expect(
      stylesheets.flatMap(({ file, keyframes }) =>
        keyframes
          .filter((name) => !name.startsWith("excalidraw-"))
          .map((name) => `${file}: @keyframes ${name}`),
      ),
    ).toEqual([]);
  });
});

describe("isScopedToEditor", () => {
  it.each([
    ".excalidraw",
    ".excalidraw .Island",
    ".excalidraw > .Island:hover",
    ".excalidraw.theme--dark .Island",
    ":where(.excalidraw) .zoom-actions",
    ":where(.excalidraw)[dir][dir=rtl] .zoom-out-button",
    ".excalidraw .Dialog__close + .Dialog__content",
    ".excalidraw .a:nth-child(2n + 1) ~ .b",
    ".excalidraw-tooltip",
    ".excalidraw-tooltip--visible::after",
    ".excalidraw__canvas.static",
    ".foo .excalidraw-tooltip-icon",
  ])("accepts %s", (selector) => {
    expect(isScopedToEditor(selector)).toBe(true);
  });

  it.each([
    ".Island",
    ".zoom-actions .excalidrawish",
    ":root",
    ":root[dir=rtl] .excalidraw .sidebar",
    "body.excalidraw-cursor-resize *",
    "html .excalidraw",
    ".excalidraw + .Island",
    ".excalidraw ~ div",
  ])("rejects %s", (selector) => {
    expect(isScopedToEditor(selector)).toBe(false);
  });
});

describe("parseBlocks", () => {
  it("finds rules within at-rules, skipping strings and comments", () => {
    expect(
      parseBlocks(`
        /* .commented { } */
        .a, .b > .c { content: "}{"; background: url('x;{y}'); }
        @media (max-width: 1px) { .d { color: red; } }
        @keyframes spin { from { opacity: 0; } }
      `),
    ).toEqual([
      { prelude: ".a, .b > .c", atRules: [] },
      { prelude: "@media (max-width: 1px)", atRules: [] },
      { prelude: ".d", atRules: ["@media (max-width: 1px)"] },
      { prelude: "@keyframes spin", atRules: [] },
      { prelude: "from", atRules: ["@keyframes spin"] },
    ]);
  });
});
