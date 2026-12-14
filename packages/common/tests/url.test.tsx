import {
  isLocalLink,
  normalizeLink,
  parseTextLinkInput,
  toSafeTextLinkHref,
} from "../src/url";

describe("normalizeLink", () => {
  // NOTE not an extensive XSS test suite, just to check if we're not
  // regressing in sanitization
  it("should sanitize links", () => {
    expect(
      // eslint-disable-next-line no-script-url
      normalizeLink(`javascript://%0aalert(document.domain)`).startsWith(
        // eslint-disable-next-line no-script-url
        `javascript:`,
      ),
    ).toBe(false);
    expect(normalizeLink("ola")).toBe("ola");
    expect(normalizeLink(" ola")).toBe("ola");

    expect(normalizeLink("https://www.excalidraw.com")).toBe(
      "https://www.excalidraw.com",
    );
    expect(normalizeLink("www.excalidraw.com")).toBe("www.excalidraw.com");
    expect(normalizeLink("/ola")).toBe("/ola");
    expect(normalizeLink("http://test")).toBe("http://test");
    expect(normalizeLink("ftp://test")).toBe("ftp://test");
    expect(normalizeLink("file://")).toBe("file://");
    expect(normalizeLink("file://")).toBe("file://");
    expect(normalizeLink("[test](https://test)")).toBe("[test](https://test)");
    expect(normalizeLink("[[test]]")).toBe("[[test]]");
    expect(normalizeLink("<test>")).toBe("<test>");
    expect(normalizeLink("test&")).toBe("test&");
  });
});

describe("isLocalLink", () => {
  it("is local only for this origin, by the URL's own origin", () => {
    const { origin } = window.location;
    expect(isLocalLink(`${origin}/a`)).toBe(true);
    expect(isLocalLink(`${origin}`)).toBe(true);
    expect(isLocalLink("/a?b#c")).toBe(true);
    expect(isLocalLink(null)).toBe(false);
    expect(isLocalLink("")).toBe(false);
    expect(isLocalLink("https://elsewhere.example/a")).toBe(false);
    // (merely containing the origin, or starting with a slash)
    expect(isLocalLink(`https://evil.example/?${origin}`)).toBe(false);
    expect(isLocalLink(`https://evil.example/${origin}/x`)).toBe(false);
    expect(isLocalLink(`${origin}.evil.example/x`)).toBe(false);
    expect(isLocalLink("//evil.example/x")).toBe(false);
    expect(isLocalLink("/\\evil.example/x")).toBe(false);
    // (not a URL, as before)
    expect(isLocalLink("www.example.com")).toBe(false);
  });
});

describe("toSafeTextLinkHref", () => {
  it("keeps http(s) and mailto links", () => {
    expect(toSafeTextLinkHref("https://example.com/a?b=c")).toBe(
      "https://example.com/a?b=c",
    );
    expect(toSafeTextLinkHref(" http://example.com ")).toBe(
      "http://example.com",
    );
    expect(toSafeTextLinkHref("mailto:a@example.com")).toBe(
      "mailto:a@example.com",
    );
    // (made absolute, as element links are)
    expect(toSafeTextLinkHref("/a")).toBe(`${location.origin}/a`);
  });

  it("refuses every other scheme, and what doesn't parse", () => {
    for (const link of [
      // eslint-disable-next-line no-script-url
      "javascript:alert(1)",
      // eslint-disable-next-line no-script-url
      "JaVaScRiPt:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://example.com",
      "www.example.com",
      "",
    ]) {
      expect(toSafeTextLinkHref(link)).toBeNull();
    }
  });
});

describe("parseTextLinkInput", () => {
  it("keeps a full link, and gives a bare address a scheme", () => {
    expect(parseTextLinkInput(" https://example.com/a ")).toBe(
      "https://example.com/a",
    );
    expect(parseTextLinkInput("example.com/a?b")).toBe(
      "https://example.com/a?b",
    );
    expect(parseTextLinkInput("localhost:3000")).toBe("https://localhost:3000");
    expect(parseTextLinkInput("name@example.com")).toBe(
      "mailto:name@example.com",
    );
    expect(parseTextLinkInput("mailto:name@example.com")).toBe(
      "mailto:name@example.com",
    );
  });

  it("refuses what can't be an http(s) or mailto link", () => {
    for (const input of [
      "",
      "   ",
      // eslint-disable-next-line no-script-url
      "javascript:alert(1)",
      "data:text/html,x",
      "ftp://example.com",
      "file:///etc/passwd",
      "not a link",
    ]) {
      expect(parseTextLinkInput(input)).toBeNull();
    }
  });
});
