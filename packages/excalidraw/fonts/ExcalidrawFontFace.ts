import { promiseTry, LOCAL_FONT_PROTOCOL } from "@excalidraw/common";

import { subsetWoff2GlyphsByCodepoints } from "../subset/subset-main";

type DataURL = string;

export class ExcalidrawFontFace {
  public readonly urls: URL[] | DataURL[];

  /**
   * Built when first asked for: an export running where there is no
   * `FontFace` (Node, a worker without one) registers fonts as well - for
   * their metrics, and to inline their files into an SVG - and never gets
   * here, having no font set to put a face into.
   */
  public get fontFace(): FontFace {
    if (!this._fontFace) {
      const sources = this.urls
        .map((url) => `url(${url}) ${ExcalidrawFontFace.getFormat(url)}`)
        .join(", ");

      // WARN: the bare name, unquoted - it takes the name itself, so a
      // pre-quoted value double-quotes and matches nothing
      this._fontFace = new FontFace(this.cssFamily, sources, {
        display: "swap",
        style: "normal",
        weight: "400",
        ...this.descriptors,
      });
    }
    return this._fontFace;
  }

  private _fontFace: FontFace | undefined;

  /**
   * The family as we know it, i.e. "Excalifont" or "google:Roboto" - our
   * source of truth, for lookups and messages.
   */
  public readonly family: string;

  /**
   * The name the browser knows the family by: the same as `family` for the
   * built-ins, a generated one for custom fonts (`getCustomFontCSSFamily`),
   * whose id must never reach CSS. What `getFontFamilyString` refers to.
   */
  public readonly cssFamily: string;

  private readonly descriptors?: FontFaceDescriptors;

  private readonly uri: string;

  private static readonly ASSETS_FALLBACK_URL = `https://esm.sh/${
    import.meta.env.PKG_NAME
      ? `${import.meta.env.PKG_NAME}@${import.meta.env.PKG_VERSION}` // is provided during package build
      : "@excalidraw/excalidraw" // fallback to the latest package version (i.e. for app)
  }/dist/prod/`;

  constructor(
    family: string,
    uri: string,
    descriptors?: FontFaceDescriptors,
    cssFamily: string = family,
  ) {
    this.uri = uri;
    this.urls = ExcalidrawFontFace.createUrls(uri);
    this.family = family;
    this.cssFamily = cssFamily;
    this.descriptors = descriptors;
  }

  /** the same face again, with a `FontFace` which hasn't been loaded yet */
  public clone(): ExcalidrawFontFace {
    return new (this.constructor as typeof ExcalidrawFontFace)(
      this.family,
      this.uri,
      this.descriptors,
      this.cssFamily,
    );
  }

  /**
   * Generates CSS `@font-face` definition with the (subsetted) font source as a data url for the characters within the unicode range.
   *
   * Retrieves `undefined` otherwise.
   */
  public toCSS(characters: string): Promise<string> | undefined {
    // quick exit in case the characters are not within this font face's unicode range
    if (!this.covers(characters)) {
      return;
    }

    const codepoints = Array.from(characters).map(
      (char) => char.codePointAt(0)!,
    );

    // carry the face's distinguishing descriptors into the declaration, or a
    // multi-weight / italic / unicode-ranged family collapses into one bucket
    // and viewers match the wrong face. From our own descriptors, as browser
    // `FontFace` serialization differs per engine; defaults are omitted
    const cssDescriptors = [
      this.descriptors?.style &&
        this.descriptors.style !== "normal" &&
        `font-style: ${this.descriptors.style};`,
      this.descriptors?.weight &&
        this.descriptors.weight !== "400" &&
        `font-weight: ${this.descriptors.weight};`,
      this.descriptors?.unicodeRange &&
        `unicode-range: ${this.descriptors.unicodeRange};`,
    ]
      .filter(Boolean)
      .join(" ");

    return this.getContent(codepoints).then(
      (content) =>
        // quoted, as not every built-in name is a valid ident sequence
        `@font-face { font-family: ${JSON.stringify(
          this.cssFamily,
        )}; src: url(${content});${
          cssDescriptors ? ` ${cssDescriptors}` : ""
        } }`,
    );
  }

  /**
   * Tries to fetch woff2 content, based on the registered urls (from first to last, treated as fallbacks).
   *
   * @returns base64 with subsetted glyphs based on the passed codepoint, last defined url otherwise
   */
  public async getContent(codePoints: Array<number>): Promise<string> {
    let i = 0;
    const errorMessages = [];

    while (i < this.urls.length) {
      const url = this.urls[i];

      try {
        const arrayBuffer = await this.fetchFont(url);
        const base64 = await subsetWoff2GlyphsByCodepoints(
          arrayBuffer,
          codePoints,
        );

        return base64;
      } catch (e) {
        errorMessages.push(`"${url.toString()}" returned error "${e}"`);
      }

      i++;
    }

    console.error(
      `Failed to fetch font family "${this.family}"`,
      JSON.stringify(errorMessages, undefined, 2),
    );

    // in case of issues, at least return the last url as a content
    // defaults to unpkg for bundled fonts (so that we don't have to host them forever) and http url for others
    return this.urls.length ? this.urls[this.urls.length - 1].toString() : "";
  }

  public fetchFont(url: URL | DataURL): Promise<ArrayBuffer> {
    return promiseTry(async () => {
      const response = await fetch(url, {
        // always prefer cache (even stale), otherwise it always triggers an unnecessary validation request
        // which we don't need as we are controlling freshness of the fonts with the stable hash suffix in the url
        // https://developer.mozilla.org/en-US/docs/Web/API/Request/cache
        cache: "force-cache",
        headers: {
          Accept: "font/woff2",
        },
      });

      if (!response.ok) {
        const urlString = url instanceof URL ? url.toString() : "dataurl";
        throw new Error(
          `Failed to fetch "${urlString}": ${response.statusText}`,
        );
      }

      const arrayBuffer = await response.arrayBuffer();
      return arrayBuffer;
    });
  }

  /** Whether any of the characters is within this face's unicode range. */
  public covers(characters: string): boolean {
    return this.getUnicodeRangeRegex().test(characters);
  }

  private getUnicodeRangeRegex() {
    // From our own descriptor, not from `fontFace.unicodeRange`: that is the
    // browser's serialization of it, and takes a `FontFace`, which an export
    // running headless hasn't got. A face without one covers every character
    // (the default in CSS, and what the browser says for it too). A real gate
    // here also keeps non-intersecting faces out of exports entirely
    const unicodeRange = this.descriptors?.unicodeRange ?? "U+0-10FFFF";

    // using \u{h} or \u{hhhhh} to match any number of hex digits,
    // otherwise we would get an "Invalid Unicode escape" error
    // e.g. U+0-1007F -> \u{0}-\u{1007F}
    const unicodeRangeRegex = unicodeRange
      .split(",")
      .map((range) => {
        // a descriptor is the host's own text, so every form CSS takes:
        // `U+26`, `u+0025-00ff`, and the wildcard `U+4??` (= U+400-4FF)
        const match = range
          .trim()
          .match(/^u\+([0-9a-f]*)(\?*)(?:-([0-9a-f]+))?$/i);
        if (!match || !(match[1] + match[2])) {
          return "";
        }
        const [, digits, wildcards, end] = match;
        const first = `${digits}${"0".repeat(wildcards.length)}`;
        const last = wildcards
          ? `${digits}${"F".repeat(wildcards.length)}`
          : end;
        return last ? `\\u{${first}}-\\u{${last}}` : `\\u{${first}}`;
      })
      .join("");

    // (an empty class would be a syntax error - nothing valid matches nothing)
    return new RegExp(
      unicodeRangeRegex ? `[${unicodeRangeRegex}]` : "(?!)",
      "u",
    );
  }

  private static createUrls(uri: string): URL[] | DataURL[] {
    if (uri.startsWith("data")) {
      // don't create the URL instance, as parsing the huge dataurl string is expensive
      return [uri];
    }

    if (uri.startsWith(LOCAL_FONT_PROTOCOL)) {
      // no url for local fonts
      return [];
    }

    if (uri.startsWith("http")) {
      // one url for http imports or data url
      return [new URL(uri)];
    }

    // absolute assets paths, which are found in tests and excalidraw-app build, won't work with base url, so we are stripping initial slash away
    const assetUrl: string = uri.replace(/^\/+/, "");
    const urls: URL[] = [];
    // no `window` where an export runs headless (i.e. Node) - the bundled
    // fonts come from the fallback url there
    const assetPath =
      typeof window !== "undefined" ? window.EXCALIDRAW_ASSET_PATH : undefined;

    if (typeof assetPath === "string") {
      const normalizedBaseUrl = this.normalizeBaseUrl(assetPath);

      urls.push(new URL(assetUrl, normalizedBaseUrl));
    } else if (Array.isArray(assetPath)) {
      assetPath.forEach((path) => {
        const normalizedBaseUrl = this.normalizeBaseUrl(path);
        urls.push(new URL(assetUrl, normalizedBaseUrl));
      });
    }

    // fallback url for bundled fonts
    urls.push(new URL(assetUrl, ExcalidrawFontFace.ASSETS_FALLBACK_URL));

    return urls;
  }

  private static getFormat(url: URL | DataURL) {
    if (!(url instanceof URL)) {
      // format is irrelevant for data url
      return "";
    }

    try {
      const parts = new URL(url).pathname.split(".");

      if (parts.length === 1) {
        return "";
      }

      return `format('${parts.pop()}')`;
    } catch (error) {
      return "";
    }
  }

  private static normalizeBaseUrl(baseUrl: string) {
    let result = baseUrl;

    // in case user passed a root-relative url (~absolute path),
    // like "/" or "/some/path", or relative (starts with "./"),
    // prepend it with `location.origin`
    if (/^\.?\//.test(result)) {
      result = new URL(
        result.replace(/^\.?\/+/, ""),
        window?.location?.origin,
      ).toString();
    }

    // ensure there is a trailing slash, otherwise url won't be correctly concatenated
    result = `${result.replace(/\/+$/, "")}/`;

    return result;
  }
}
