import { getLinkHref, normalizeLink } from "../src/url";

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

describe("getLinkHref", () => {
  it("should add https:// to bare domains", () => {
    expect(getLinkHref("example.com")).toBe("https://example.com");
    expect(getLinkHref(" www.example.com/page?q=1 ")).toBe(
      "https://www.example.com/page?q=1",
    );
    expect(getLinkHref("example.co.uk#top")).toBe("https://example.co.uk#top");
    expect(getLinkHref("localhost.dev:3000")).toBe(
      "https://localhost.dev:3000",
    );
  });

  it("should leave other links unchanged", () => {
    expect(getLinkHref("https://example.com")).toBe("https://example.com");
    expect(getLinkHref("http://example.com")).toBe("http://example.com");
    expect(getLinkHref("mailto:me@example.com")).toBe("mailto:me@example.com");
    expect(getLinkHref("/ola")).toBe("/ola");
    expect(getLinkHref("?element=abc")).toBe("?element=abc");
    expect(getLinkHref("ola")).toBe("ola");
    expect(getLinkHref("[[test]]")).toBe("[[test]]");
    expect(getLinkHref("test&")).toBe("test&");
  });
});
