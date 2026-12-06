import { vi } from "vitest";

import {
  embeddableURLValidator,
  getEmbedLink,
  maybeParseEmbedSrc,
} from "../src/embeddable";

import type { EmbeddableValidator } from "../src/types";

describe("YouTube timestamp parsing", () => {
  it("should parse YouTube URLs with timestamp in seconds", () => {
    const testCases = [
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90",
        expectedStart: 90,
      },
      {
        url: "https://youtu.be/dQw4w9WgXcQ?t=120",
        expectedStart: 120,
      },
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&start=150",
        expectedStart: 150,
      },
    ];

    testCases.forEach(({ url, expectedStart }) => {
      const result = getEmbedLink(url);
      expect(result).toBeTruthy();
      expect(result?.type).toBe("video");
      if (result?.type === "video" || result?.type === "generic") {
        expect(result.link).toContain(`start=${expectedStart}`);
      }
    });
  });

  it("should parse YouTube URLs with timestamp in time format", () => {
    const testCases = [
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s",
        expectedStart: 90, // 1*60 + 30
      },
      {
        url: "https://youtu.be/dQw4w9WgXcQ?t=2m45s",
        expectedStart: 165, // 2*60 + 45
      },
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1h2m3s",
        expectedStart: 3723, // 1*3600 + 2*60 + 3
      },
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=45s",
        expectedStart: 45,
      },
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5m",
        expectedStart: 300, // 5*60
      },
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=2h",
        expectedStart: 7200, // 2*3600
      },
    ];

    testCases.forEach(({ url, expectedStart }) => {
      const result = getEmbedLink(url);
      expect(result).toBeTruthy();
      expect(result?.type).toBe("video");
      if (result?.type === "video" || result?.type === "generic") {
        expect(result.link).toContain(`start=${expectedStart}`);
      }
    });
  });

  it("should handle YouTube URLs without timestamps", () => {
    const testCases = [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
    ];

    testCases.forEach((url) => {
      const result = getEmbedLink(url);
      expect(result).toBeTruthy();
      expect(result?.type).toBe("video");
      if (result?.type === "video" || result?.type === "generic") {
        expect(result.link).not.toContain("start=");
      }
    });
  });

  it("should handle YouTube shorts URLs with timestamps", () => {
    const url = "https://www.youtube.com/shorts/dQw4w9WgXcQ?t=30";
    const result = getEmbedLink(url);

    expect(result).toBeTruthy();
    expect(result?.type).toBe("video");
    if (result?.type === "video" || result?.type === "generic") {
      expect(result.link).toContain("start=30");
    }
    // Shorts should have portrait aspect ratio
    expect(result?.intrinsicSize).toEqual({ w: 315, h: 560 });
  });

  it("should handle YouTube live URLs", () => {
    const url = "https://www.youtube.com/live/dQw4w9WgXcQ?si=abc&t=30";
    const result = getEmbedLink(url);

    expect(result?.type).toBe("video");
    if (result?.type === "video" || result?.type === "generic") {
      expect(result.link).toBe(
        "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1&start=30",
      );
    }
  });

  it("should handle playlist URLs with timestamps", () => {
    const url =
      "https://www.youtube.com/playlist?list=PLrAXtmRdnEQy1KbG5lbfgQ0-PKQY6FKYZ&t=60";
    const result = getEmbedLink(url);

    expect(result).toBeTruthy();
    expect(result?.type).toBe("video");
    if (result?.type === "video" || result?.type === "generic") {
      expect(result.link).toContain("start=60");
      expect(result.link).toContain("list=PLrAXtmRdnEQy1KbG5lbfgQ0-PKQY6FKYZ");
    }
  });

  it("should handle malformed or edge case timestamps", () => {
    const testCases = [
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=abc",
        expectedStart: 0, // Invalid timestamp should default to 0
      },
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=",
        expectedStart: 0, // Empty timestamp should default to 0
      },
      {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=0",
        expectedStart: 0, // Zero timestamp should be handled
      },
    ];

    testCases.forEach(({ url, expectedStart }) => {
      const result = getEmbedLink(url);
      expect(result).toBeTruthy();
      expect(result?.type).toBe("video");
      if (result?.type === "video" || result?.type === "generic") {
        if (expectedStart === 0) {
          expect(result.link).not.toContain("start=");
        } else {
          expect(result.link).toContain(`start=${expectedStart}`);
        }
      }
    });
  });

  it("should preserve other URL parameters", () => {
    const url =
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90&feature=youtu.be&list=PLtest";
    const result = getEmbedLink(url);

    expect(result).toBeTruthy();
    expect(result?.type).toBe("video");
    if (result?.type === "video" || result?.type === "generic") {
      expect(result.link).toContain("start=90");
      expect(result.link).toContain("enablejsapi=1");
    }
  });
});

describe("Google Drive video embedding", () => {
  it.each([
    {
      url: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing",
      expectedLink:
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/preview",
    },
    {
      url: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456",
      expectedLink:
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/preview",
    },
    {
      url: "https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456",
      expectedLink:
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/preview",
    },
  ])("should normalize Google Drive link: $url", ({ url, expectedLink }) => {
    const result = getEmbedLink(url);

    expect(result).toBeTruthy();
    expect(result?.type).toBe("video");
    if (result?.type === "video" || result?.type === "generic") {
      expect(result.link).toBe(expectedLink);
    }
    expect(result?.intrinsicSize).toEqual({ w: 560, h: 315 });
  });

  it("should preserve resourcekey when available", () => {
    const url =
      "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?resourcekey=0-abcdef123456";
    const result = getEmbedLink(url);

    expect(result).toBeTruthy();
    expect(result?.type).toBe("video");
    if (result?.type === "video" || result?.type === "generic") {
      expect(result.link).toBe(
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/preview?resourcekey=0-abcdef123456",
      );
    }
  });

  it("should preserve timestamp when available", () => {
    const url =
      "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?t=9";
    const result = getEmbedLink(url);

    expect(result).toBeTruthy();
    expect(result?.type).toBe("video");
    if (result?.type === "video" || result?.type === "generic") {
      expect(result.link).toBe(
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/preview?t=9",
      );
    }
  });

  it("should preserve resourcekey and timestamp together", () => {
    const url =
      "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?resourcekey=0-abcdef123456&t=9";
    const result = getEmbedLink(url);

    expect(result).toBeTruthy();
    expect(result?.type).toBe("video");
    if (result?.type === "video" || result?.type === "generic") {
      expect(result.link).toBe(
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/preview?resourcekey=0-abcdef123456&t=9",
      );
    }
  });

  it("should validate Google Drive domain by default", () => {
    expect(
      embeddableURLValidator(
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view",
        undefined,
      ),
    ).toBe(true);
  });
});

describe("Instagram embedding", () => {
  it.each([
    {
      url: "https://www.instagram.com/p/BsOGulcndj-/",
      expectedLink: "https://www.instagram.com/p/BsOGulcndj-/embed/",
    },
    {
      url: "https://instagram.com/reel/DSu-vbYDDlf/?igsh=MWQ1ZGUxMzBkMA==",
      expectedLink: "https://www.instagram.com/reel/DSu-vbYDDlf/embed/",
    },
    {
      url: "https://www.instagram.com/reels/DSu-vbYDDlf/",
      expectedLink: "https://www.instagram.com/reel/DSu-vbYDDlf/embed/",
    },
    {
      url: "https://www.instagram.com/world_record_egg/p/BsOGulcndj-/",
      expectedLink: "https://www.instagram.com/p/BsOGulcndj-/embed/",
    },
  ])("should normalize Instagram link: $url", ({ url, expectedLink }) => {
    expect(embeddableURLValidator(url, undefined)).toBe(true);
    const result = getEmbedLink(url);
    expect(result?.type).toBe("generic");
    if (result?.type === "generic") {
      expect(result.link).toBe(expectedLink);
    }
  });
});

describe("Desmos embedding", () => {
  const DESMOS_SIZE = { w: 800, h: 500 };

  it.each([
    {
      name: "blank graphing calculator",
      url: "https://www.desmos.com/calculator",
      expectedLink: "https://www.desmos.com/calculator",
    },
    {
      name: "calculator on the bare domain",
      url: "https://desmos.com/calculator",
      expectedLink: "https://www.desmos.com/calculator",
    },
    {
      name: "calculator with a trailing slash and language",
      url: "https://www.desmos.com/calculator/?lang=es",
      expectedLink: "https://www.desmos.com/calculator?lang=es",
    },
    {
      name: "saved graph",
      url: "https://www.desmos.com/calculator/zukjgk9iry",
      expectedLink: "https://www.desmos.com/calculator/zukjgk9iry",
    },
    {
      name: "saved graph over http (upgraded to https)",
      url: "http://desmos.com/calculator/zukjgk9iry",
      expectedLink: "https://www.desmos.com/calculator/zukjgk9iry",
    },
    {
      name: "saved graph embed link",
      url: "https://www.desmos.com/calculator/zukjgk9iry?embed",
      expectedLink: "https://www.desmos.com/calculator/zukjgk9iry?embed",
    },
    {
      name: "saved graph embed link with a fragment",
      url: "https://www.desmos.com/calculator/zukjgk9iry?embed#top",
      expectedLink: "https://www.desmos.com/calculator/zukjgk9iry?embed",
    },
    {
      name: "blank 3D calculator",
      url: "https://www.desmos.com/3d",
      expectedLink: "https://www.desmos.com/3d",
    },
    {
      name: "saved 3D graph",
      url: "https://www.desmos.com/3d/vg0fyyu9yh",
      expectedLink: "https://www.desmos.com/3d/vg0fyyu9yh",
    },
    {
      name: "saved 3D graph embed link",
      url: "https://www.desmos.com/3d/vg0fyyu9yh?embed",
      expectedLink: "https://www.desmos.com/3d/vg0fyyu9yh?embed",
    },
    {
      name: "geometry tool",
      url: "https://www.desmos.com/geometry",
      expectedLink: "https://www.desmos.com/geometry",
    },
    {
      name: "scientific calculator",
      url: "https://www.desmos.com/scientific",
      expectedLink: "https://www.desmos.com/scientific",
    },
  ])("should embed Desmos $name", ({ url, expectedLink }) => {
    expect(embeddableURLValidator(url, undefined)).toBe(true);

    const result = getEmbedLink(url);
    expect(result?.type).toBe("generic");
    if (result?.type === "generic") {
      expect(result.link).toBe(expectedLink);
    }
    expect(result?.intrinsicSize).toEqual(DESMOS_SIZE);
  });

  it("should parse the src out of Desmos iframe embed code", () => {
    const embedCode = `<iframe src="https://www.desmos.com/calculator/zukjgk9iry?embed" width="500" height="500" style="border: 1px solid #ccc" frameborder=0></iframe>`;
    const src = maybeParseEmbedSrc(embedCode);

    expect(src).toBe("https://www.desmos.com/calculator/zukjgk9iry?embed");
    expect(embeddableURLValidator(src, undefined)).toBe(true);
  });

  it.each([
    // http and https, 2D and 3D, any scheme/host case
    ["http://www.desmos.com/calculator", "https://www.desmos.com/calculator"],
    ["https://desmos.com/3d", "https://www.desmos.com/3d"],
    [
      "http://www.desmos.com/3d/vg0fyyu9yh",
      "https://www.desmos.com/3d/vg0fyyu9yh",
    ],
    [
      "HTTPS://WWW.DESMOS.COM/calculator/zukjgk9iry",
      "https://www.desmos.com/calculator/zukjgk9iry",
    ],
  ])("should accept Desmos over http(s): %s", (url, expectedLink) => {
    expect(embeddableURLValidator(url, undefined)).toBe(true);

    const result = getEmbedLink(url);
    expect(result?.type).toBe("generic");
    if (result?.type === "generic") {
      expect(result.link).toBe(expectedLink);
    }
    expect(result?.sandbox.allowSameOrigin).toBe(false);
  });

  it.each([
    // credentials on the real Desmos host
    "https://user@www.desmos.com/calculator",
    "https://user:secret@www.desmos.com/calculator",
    "https://:secret@www.desmos.com/3d/vg0fyyu9yh",
    "http://user:secret@desmos.com/calculator/zukjgk9iry",
    // schemes other than http(s) on the real Desmos host
    "ftp://www.desmos.com/calculator",
    "ftp://desmos.com/calculator/zukjgk9iry",
    "file://desmos.com/calculator",
    "file://www.desmos.com/3d/vg0fyyu9yh",
    "ws://www.desmos.com/calculator",
    // eslint-disable-next-line no-script-url -- checking that it's rejected
    "javascript://www.desmos.com/calculator%0Aalert(1)",
    // desmos.com pages that aren't one of the calculator apps
    "https://www.desmos.com/",
    "https://www.desmos.com/api/v1.11/docs/index.html",
    "https://www.desmos.com/calculator/zukjgk9iry/extra",
    // the same on the trailing-dot (fully qualified) form of the host
    "https://user:secret@www.desmos.com./calculator",
    "https://:secret@desmos.com./3d/vg0fyyu9yh",
    "ftp://www.desmos.com./calculator",
    "file://desmos.com./calculator",
    "https://www.desmos.com./api/v1.11/docs/index.html",
    // more than one trailing dot isn't a valid host form
    "https://www.desmos.com../3d",
    "https://desmos.com.../calculator",
    "http://WWW.DESMOS.COM../calculator/zukjgk9iry",
    // ports URL can't parse
    "https://desmos.com:abc/calculator",
    "https://www.desmos.com:99999/calculator",
  ])(
    "should reject a Desmos-host URL the Desmos parser rejects, without falling back to a generic embed: %s",
    (url) => {
      expect(embeddableURLValidator(url, undefined)).toBe(false);
      expect(getEmbedLink(url)).toBe(null);
    },
  );

  it.each([
    ["https://www.desmos.com./calculator", "https://www.desmos.com/calculator"],
    [
      "http://desmos.com./calculator/zukjgk9iry",
      "https://www.desmos.com/calculator/zukjgk9iry",
    ],
    [
      "https://WWW.DESMOS.COM./3d/vg0fyyu9yh?embed",
      "https://www.desmos.com/3d/vg0fyyu9yh?embed",
    ],
  ])(
    "should normalize the trailing-dot Desmos host to the canonical link: %s",
    (url, expectedLink) => {
      const result = getEmbedLink(url);
      expect(result?.type).toBe("generic");
      if (result?.type === "generic") {
        expect(result.link).toBe(expectedLink);
      }
      expect(result?.intrinsicSize).toEqual(DESMOS_SIZE);
      expect(result?.sandbox.allowSameOrigin).toBe(false);
      // like any whitelisted site's trailing-dot form, it isn't on the
      // default whitelist (only a host app's override can allow it)
      expect(embeddableURLValidator(url, undefined)).toBe(false);
    },
  );

  it.each([
    "file:///www.desmos.com/calculator",
    "ftp://desmos.com.evil.com/calculator",
    "https://user:secret@desmos.com.evil.com/calculator",
  ])("should reject a non-http(s) or lookalike Desmos URL: %s", (url) => {
    expect(embeddableURLValidator(url, undefined)).toBe(false);
  });

  it.each([
    // lookalike / misleading hosts
    "https://desmos.com.evil.com/calculator",
    "https://www.desmos.com.evil.com/calculator/zukjgk9iry",
    "https://evildesmos.com/calculator",
    "https://my-desmos.com/calculator",
    "https://www.desmos.co/calculator",
    "https://desmos.org/calculator",
    "https://www.desmos.com.attacker.net/3d",
    // credentials trick: the real host is evil.com
    "https://desmos.com@evil.com/calculator",
    "https://www.desmos.com:pass@evil.com/calculator",
    // desmos.com only in the path or query
    "https://evil.com/www.desmos.com/calculator",
    "https://evil.com/?url=https://www.desmos.com/calculator",
    "https://evil.com/#https://www.desmos.com/calculator",
    // subdomains other than www aren't allowed (classroom/teacher apps)
    "https://teacher.desmos.com/activitybuilder",
    "https://student.desmos.com/",
    // non-http(s) schemes
    // eslint-disable-next-line no-script-url -- checking that it's rejected
    "javascript:alert(1)//www.desmos.com/calculator",
    "data:text/html,<script>alert(1)</script>desmos.com",
    // no scheme isn't a valid URL for the validator
    "www.desmos.com/calculator",
  ])("should reject misleading Desmos URL: %s", (url) => {
    expect(embeddableURLValidator(url, undefined)).toBe(false);
  });

  it.each([
    "https://desmos.com.evil.com/calculator",
    "https://evildesmos.com/calculator/zukjgk9iry",
    "https://desmos.com@evil.com/calculator",
    "https://evil.com/www.desmos.com/calculator",
  ])("should not rewrite a lookalike URL into a Desmos link: %s", (url) => {
    const result = getEmbedLink(url);
    if (result?.type === "generic") {
      expect(result.link).toBe(url);
      expect(result.link.startsWith("https://www.desmos.com/")).toBe(false);
    }
    expect(result?.intrinsicSize).not.toEqual(DESMOS_SIZE);
    expect(result?.sandbox.allowSameOrigin).toBe(false);
  });
});

describe("embed iframe security rules", () => {
  it.each([
    "https://www.desmos.com/calculator",
    "https://www.desmos.com/calculator/zukjgk9iry",
    "https://www.desmos.com/calculator/zukjgk9iry?embed",
    "https://www.desmos.com/3d/vg0fyyu9yh",
    "https://desmos.com/calculator",
  ])("should not grant allow-same-origin to Desmos: %s", (url) => {
    expect(getEmbedLink(url)?.sandbox.allowSameOrigin).toBe(false);
  });

  it.each([
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://vimeo.com/123456789",
    "https://www.figma.com/file/abc123/design",
    "https://www.instagram.com/p/BsOGulcndj-/",
  ])(
    "should keep allow-same-origin for previously allowed sites: %s",
    (url) => {
      expect(getEmbedLink(url)?.sandbox.allowSameOrigin).toBe(true);
    },
  );

  it.each([
    "https://val.town/v/user.myVal",
    "https://gist.github.com/user/0123456789abcdef",
    "https://link.excalidraw.com/readonly/abc123",
    "https://example.com/",
  ])("should keep withholding allow-same-origin from: %s", (url) => {
    expect(getEmbedLink(url)?.sandbox.allowSameOrigin).toBe(false);
  });

  it.each([
    "https://example.com/",
    "https://evil.com/calculator",
    "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
  ])("should still reject non-whitelisted sites: %s", (url) => {
    expect(embeddableURLValidator(url, undefined)).toBe(false);
  });

  it("should let the host app's validateEmbeddable override the whitelist for Desmos", () => {
    const url = "https://www.desmos.com/calculator/zukjgk9iry";

    expect(embeddableURLValidator(url, false)).toBe(false);
    expect(embeddableURLValidator(url, () => false)).toBe(false);
    expect(embeddableURLValidator(url, ["youtube.com"])).toBe(false);
    expect(embeddableURLValidator(url, /^https:\/\/vimeo\.com\//)).toBe(false);
    // undefined from a validator function falls back to the default whitelist
    expect(embeddableURLValidator(url, () => undefined)).toBe(true);
    expect(embeddableURLValidator(url, ["www.desmos.com"])).toBe(true);
  });

  // every form of host-app override that would accept a Desmos URL
  const ACCEPTING_OVERRIDES: [string, EmbeddableValidator][] = [
    ["a function returning true", () => true],
    ["true", true],
    ["a RegExp", /desmos/],
    ["a domain list", ["desmos.com"]],
    ["a RegExp list", [/desmos\.com/]],
  ];

  const INVALID_DESMOS_HOST_URLS = [
    // credentials
    "https://user@www.desmos.com/calculator",
    "https://user:secret@www.desmos.com/calculator",
    "https://:secret@www.desmos.com/3d/vg0fyyu9yh",
    "http://user:secret@desmos.com/calculator/zukjgk9iry",
    // ftp and file
    "ftp://www.desmos.com/calculator",
    "ftp://desmos.com/3d/vg0fyyu9yh",
    "file://desmos.com/calculator",
    "file://www.desmos.com/3d/vg0fyyu9yh",
    // other schemes
    "ws://www.desmos.com/calculator",
    // eslint-disable-next-line no-script-url -- checking that it's rejected
    "javascript://www.desmos.com/calculator%0Aalert(1)",
    // unsupported desmos.com pages
    "https://www.desmos.com/",
    "https://www.desmos.com/api/v1.11/docs/index.html",
    "https://www.desmos.com/calculator/zukjgk9iry/extra",
    "https://desmos.com/activitybuilder",
    // the trailing-dot (fully qualified) form of the host
    "https://user@www.desmos.com./calculator",
    "https://user:secret@www.desmos.com./calculator",
    "https://:secret@desmos.com./3d/vg0fyyu9yh",
    "ftp://www.desmos.com./calculator",
    "file://desmos.com./calculator",
    "ws://www.desmos.com./calculator",
    "https://www.desmos.com./",
    "https://www.desmos.com./api/v1.11/docs/index.html",
    "https://www.desmos.com../calculator/zukjgk9iry/extra",
    // more than one trailing dot
    "https://www.desmos.com../3d",
    "https://desmos.com.../calculator",
    // malformed ports, which URL can't parse
    "https://desmos.com:abc/calculator",
    "https://www.desmos.com:99999/calculator",
    "foo://user:pass@www.desmos.com:abc/3d",
  ];

  describe.each(ACCEPTING_OVERRIDES)(
    "with a host-app validateEmbeddable that is %s",
    (_, validateEmbeddable) => {
      it.each(INVALID_DESMOS_HOST_URLS)(
        "should still reject the invalid Desmos-host URL %s",
        (url) => {
          expect(embeddableURLValidator(url, validateEmbeddable)).toBe(false);
          // what made the override unsafe: there's no embed link to render
          expect(getEmbedLink(url)).toBe(null);
        },
      );

      it.each([
        "https://www.desmos.com/calculator",
        "http://desmos.com/calculator/zukjgk9iry",
        "https://www.desmos.com/3d",
        "https://www.desmos.com/3d/vg0fyyu9yh?embed",
      ])("should accept the valid Desmos URL %s", (url) => {
        expect(embeddableURLValidator(url, validateEmbeddable)).toBe(true);
      });
    },
  );

  it.each<[string, EmbeddableValidator]>([
    ["a function returning true", () => true],
    ["true", true],
    ["a RegExp", /desmos/],
  ])(
    "should accept a valid trailing-dot Desmos URL when the host app's validateEmbeddable (%s) allows it",
    (_, validateEmbeddable) => {
      expect(
        embeddableURLValidator(
          "https://www.desmos.com./calculator",
          validateEmbeddable,
        ),
      ).toBe(true);
      expect(
        embeddableURLValidator(
          "http://desmos.com./3d/vg0fyyu9yh",
          validateEmbeddable,
        ),
      ).toBe(true);
    },
  );

  it("should not consult the host app's validator for an invalid Desmos-host URL", () => {
    const validateEmbeddable = vi.fn(() => true);

    expect(
      embeddableURLValidator(
        "https://user:secret@www.desmos.com/calculator",
        validateEmbeddable,
      ),
    ).toBe(false);
    expect(validateEmbeddable).not.toHaveBeenCalled();

    expect(
      embeddableURLValidator(
        "https://www.desmos.com/calculator",
        validateEmbeddable,
      ),
    ).toBe(true);
    expect(validateEmbeddable).toHaveBeenCalledTimes(1);
  });

  it("should reject Desmos file authorities when URL drops their hostname", () => {
    const OriginalURL = URL;
    // Firefox on macOS parses file://desmos.com/calculator as file:///calculator.
    vi.stubGlobal(
      "URL",
      class extends OriginalURL {
        constructor(url: string | URL, base?: string | URL) {
          super(url, base);
          if (this.protocol === "file:") {
            this.hostname = "";
          }
        }
      },
    );
    try {
      for (const url of [
        "file://desmos.com/calculator?firefox-regression",
        "\u0000file://desmos.com/calculator?firefox-regression",
        "file://WWW.DESMOS.COM./3d?firefox-regression",
        "file://www%2Edesmos.com/calculator?firefox-regression",
        "file:\\\\desmos.com\\calculator?firefox-regression",
        " fi\tle://desmos.com/calculator?firefox-regression ",
      ]) {
        const validateEmbeddable = vi.fn(() => true);
        expect(embeddableURLValidator(url, validateEmbeddable)).toBe(false);
        expect(validateEmbeddable).not.toHaveBeenCalled();
        expect(getEmbedLink(url)).toBe(null);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("should reject Desmos authorities when URL drops the hostname of other schemes", () => {
    const OriginalURL = URL;
    // Firefox also keeps no hostname for non-special schemes such as
    // javascript://www.desmos.com/…
    vi.stubGlobal(
      "URL",
      class extends OriginalURL {
        constructor(url: string | URL, base?: string | URL) {
          super(url, base);
          if (this.protocol !== "http:" && this.protocol !== "https:") {
            this.hostname = "";
          }
        }
      },
    );
    try {
      for (const url of [
        // eslint-disable-next-line no-script-url -- checking that it's rejected
        "javascript://www.desmos.com/%0aalert(1)",
        "foo://www.desmos.com/calculator",
        "foo://user:secret@desmos.com./3d",
      ]) {
        const validateEmbeddable = vi.fn(() => true);
        expect(embeddableURLValidator(url, validateEmbeddable)).toBe(false);
        expect(validateEmbeddable).not.toHaveBeenCalled();
        expect(getEmbedLink(url)).toBe(null);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    // URL (in Node, Chrome and WebKit) rejects file URLs with credentials
    "file://user:secret@desmos.com/calculator",
    "file://user@www.desmos.com/3d",
  ])("should reject Desmos URLs whose authority URL can't parse: %s", (url) => {
    const validateEmbeddable = vi.fn(() => true);
    expect(embeddableURLValidator(url, validateEmbeddable)).toBe(false);
    expect(validateEmbeddable).not.toHaveBeenCalled();
    expect(getEmbedLink(url)).toBe(null);
  });

  it.each([
    // malformed ports, which URL can't parse
    "https://desmos.com:abc/calculator",
    "https://www.desmos.com:99999/calculator",
    "foo://user:pass@www.desmos.com:abc/3d",
    "http://desmos.com:-1/3d",
    "https://user:secret@www.desmos.com:abc/calculator",
    "https://www.desmos.com.:abc/calculator",
    "file://desmos.com:abc/calculator",
    // more than one trailing dot, with or without a port
    "https://www.desmos.com../3d",
    "https://desmos.com.../calculator/zukjgk9iry",
    "https://www.desmos.com..:443/calculator",
  ])(
    "should reject a malformed Desmos authority before the host app's validator: %s",
    (url) => {
      const validateEmbeddable = vi.fn(() => true);
      expect(embeddableURLValidator(url, validateEmbeddable)).toBe(false);
      expect(validateEmbeddable).not.toHaveBeenCalled();
      expect(embeddableURLValidator(url, undefined)).toBe(false);
      expect(getEmbedLink(url)).toBe(null);
    },
  );

  it.each([
    "https://desmos.com@evil.com/calculator",
    "https://www.desmos.com:abc@evil.com/calculator",
    "https://user:desmos.com@evil.com/3d",
    "foo://www.desmos.com@evil.com/calculator",
  ])(
    "should not treat desmos.com in the credentials as the Desmos host: %s",
    (url) => {
      const validateEmbeddable = vi.fn(() => true);
      // the host app's call, as for any other site
      expect(embeddableURLValidator(url, validateEmbeddable)).toBe(true);
      expect(validateEmbeddable).toHaveBeenCalledTimes(1);
      const result = getEmbedLink(url);
      expect(result).toEqual(expect.objectContaining({ link: url }));
      expect(result?.sandbox.allowSameOrigin).toBe(false);
    },
  );

  it.each([
    "file:///www.desmos.com/calculator",
    "file://example.com/calculator",
    "file://desmos.com.evil.com/calculator",
  ])("should leave non-Desmos file URLs to the host app: %s", (url) => {
    expect(embeddableURLValidator(url, true)).toBe(true);
    expect(getEmbedLink(url)).toEqual(expect.objectContaining({ link: url }));
  });

  it("should leave other sites to the host app's validator", () => {
    // not whitelisted, but the host app allows them
    expect(embeddableURLValidator("https://example.com/", () => true)).toBe(
      true,
    );
    expect(
      embeddableURLValidator("https://user:secret@example.com/", true),
    ).toBe(true);
    expect(
      embeddableURLValidator("https://example.com/page", /example\.com/),
    ).toBe(true);
    // a lookalike isn't the Desmos host, so it's the host app's call as for
    // any other site, and it embeds as a generic link to the real host
    expect(
      embeddableURLValidator(
        "https://desmos.com.evil.com/calculator",
        () => true,
      ),
    ).toBe(true);
    expect(getEmbedLink("https://desmos.com.evil.com/calculator")).toEqual(
      expect.objectContaining({
        type: "generic",
        link: "https://desmos.com.evil.com/calculator",
      }),
    );
    // whitelisted, but the host app rejects them
    expect(
      embeddableURLValidator(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        () => false,
      ),
    ).toBe(false);
    expect(
      embeddableURLValidator("https://vimeo.com/123456789", ["youtube.com"]),
    ).toBe(false);
    // undefined from the validator falls back to the whitelist
    expect(
      embeddableURLValidator(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        () => undefined,
      ),
    ).toBe(true);
  });
});
