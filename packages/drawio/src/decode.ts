import { Inflate } from "pako";

/** Parses XML text into a document: `DOMParser` in the browser, `@xmldom/xmldom` on the server. */
export type ParseXml = (xml: string) => Document;

export type DrawioPage = { name: string; model: Element };

export class DrawioImportError extends Error {
  constructor(
    readonly code: "not-drawio" | "too-large" | "invalid",
    message: string,
  ) {
    super(message);
    this.name = "DrawioImportError";
  }
}

/** Largest draw.io text we read, before and after inflating a page. */
export const MAX_DRAWIO_BYTES = 20 * 1024 * 1024;

const MODEL_OPEN = /<(mxGraphModel|mxfile)[\s>]/;

const fromCodePoint = (code: number) =>
  code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : null;

const decodeHtmlEntities = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(
      /&#(\d+);/g,
      (match, code: string) => fromCodePoint(Number(code)) ?? match,
    )
    .replace(
      /&#x([0-9a-f]+);/gi,
      (match, code: string) =>
        fromCodePoint(Number.parseInt(code, 16)) ?? match,
    )
    .replace(/&amp;/g, "&");

const safeDecodeURIComponent = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
};

/** The `<mxfile>` / `<mxGraphModel>` text inside a string, or null. */
const xmlIn = (text: string): string | null => {
  const trimmed = text.trim();
  if (/^%3C(mxGraphModel|mxfile)/i.test(trimmed)) {
    const decoded = safeDecodeURIComponent(trimmed);
    return decoded ? xmlIn(decoded) : null;
  }
  const svgContent = trimmed.match(/<svg[^>]*\scontent="([^"]*)"/);
  if (svgContent) {
    return xmlIn(decodeHtmlEntities(svgContent[1]!));
  }
  const start = trimmed.search(MODEL_OPEN);
  return start === -1 ? null : trimmed.slice(start);
};

/**
 * What draw.io puts on the clipboard. Its Cmd+C writes the selection as
 * URL-encoded `<mxGraphModel>` text (`%3CmxGraphModel%3E…`), with the browser's
 * HTML wrapping of the same text; the native-clipboard path writes it raw.
 * Copying the diagram source (Extras → Edit Diagram) gives an `<mxfile>`.
 */
/** Text that is a draw.io model, not text that merely mentions one. */
const STARTS_AS_DRAWIO =
  /^(<\?xml[^>]*>\s*)?<(mxGraphModel|mxfile)[\s>]|^%3C(mxGraphModel|mxfile)(%20|%3E)/i;

export const drawioXmlFromClipboard = (
  plain: string | undefined,
  html: string | undefined,
) => {
  const trimmed = plain?.trim();
  if (
    trimmed &&
    trimmed.length <= MAX_DRAWIO_BYTES &&
    STARTS_AS_DRAWIO.test(trimmed)
  ) {
    return xmlIn(trimmed);
  }
  if (
    html &&
    html.length <= MAX_DRAWIO_BYTES &&
    /mxGraphModel|mxfile/i.test(html)
  ) {
    const text = decodeHtmlEntities(html.replace(/<[^>]*>/g, "")).trim();
    return STARTS_AS_DRAWIO.test(text) ? xmlIn(text) : null;
  }
  return null;
};

const bytesFromBase64 = (base64: string) => {
  const binary = atob(base64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

const inflateText = (bytes: Uint8Array) => {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const inflater = new Inflate({ raw: true });
  inflater.onData = (data) => {
    const chunk = data as Uint8Array;
    total += chunk.length;
    if (total > MAX_DRAWIO_BYTES) {
      throw new DrawioImportError(
        "too-large",
        "The diagram is too large to import.",
      );
    }
    chunks.push(chunk);
  };
  inflater.push(bytes, true);
  if (inflater.err) {
    throw new DrawioImportError(
      "invalid",
      "The draw.io data couldn't be read.",
    );
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(out);
};

/** draw.io's compressed page: base64 → raw deflate → URI-encoded XML. */
const inflatePage = (text: string) => {
  const inflated = inflateText(bytesFromBase64(text));
  return safeDecodeURIComponent(inflated) ?? inflated;
};

/** The `<mxfile>` text a `.drawio.png` carries in its `mxfile` text chunk. */
const xmlFromPng = (bytes: Uint8Array): string | null => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin1 = new TextDecoder("latin1");
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = latin1.decode(bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "tEXt") {
      const separator = data.indexOf(0);
      if (latin1.decode(data.subarray(0, separator)) === "mxfile") {
        const value = latin1.decode(data.subarray(separator + 1));
        return xmlIn(safeDecodeURIComponent(value) ?? value);
      }
    }
    if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  return null;
};

const isPng = (bytes: Uint8Array) =>
  bytes.length > 8 &&
  bytes[0] === 0x89 &&
  bytes[1] === 0x50 &&
  bytes[2] === 0x4e &&
  bytes[3] === 0x47;

/** The draw.io XML inside a file's bytes (`.drawio`, `.xml`, `.drawio.svg`, `.drawio.png`). */
export const drawioXmlFromFile = (bytes: Uint8Array): string | null => {
  if (bytes.length > MAX_DRAWIO_BYTES) {
    throw new DrawioImportError(
      "too-large",
      "The file is too large to import.",
    );
  }
  return isPng(bytes)
    ? xmlFromPng(bytes)
    : xmlIn(new TextDecoder().decode(bytes));
};

const childElements = (node: Element) =>
  Array.from(node.childNodes).filter(
    (child): child is Element => child.nodeType === 1,
  );

/** The pages of a draw.io document, each with its `<mxGraphModel>`. */
export const readDrawioPages = (
  xml: string,
  parseXml: ParseXml,
): DrawioPage[] => {
  const root = parseXml(xml).documentElement;
  if (!root || root.getElementsByTagName("parsererror").length > 0) {
    throw new DrawioImportError(
      "invalid",
      "The draw.io data couldn't be read.",
    );
  }
  if (root.nodeName === "mxGraphModel") {
    return [{ name: "", model: root }];
  }
  if (root.nodeName !== "mxfile") {
    throw new DrawioImportError("not-drawio", "This isn't a draw.io diagram.");
  }
  let inflated = 0;
  return childElements(root)
    .filter((diagram) => diagram.nodeName === "diagram")
    .map((diagram, index) => {
      const name = diagram.getAttribute("name") || `Page-${index + 1}`;
      const inline = childElements(diagram).find(
        (child) => child.nodeName === "mxGraphModel",
      );
      if (inline) {
        return { name, model: inline };
      }
      const page = inflatePage(diagram.textContent ?? "");
      inflated += page.length;
      if (inflated > MAX_DRAWIO_BYTES) {
        throw new DrawioImportError(
          "too-large",
          "The diagram is too large to import.",
        );
      }
      const model = parseXml(page).documentElement;
      if (
        !model ||
        model.nodeName !== "mxGraphModel" ||
        model.getElementsByTagName("parsererror").length > 0
      ) {
        throw new DrawioImportError(
          "invalid",
          `The page "${name}" couldn't be read.`,
        );
      }
      return { name, model };
    });
};
