import {
  DEFAULT_ALLOWED_EMBED_DOMAINS,
  embeddableURLValidator,
  getEmbedLink,
} from "../src/embeddable";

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

describe("embeddableURLValidator", () => {
  it("exports frozen default allowed domains", () => {
    expect(Object.isFrozen(DEFAULT_ALLOWED_EMBED_DOMAINS)).toBe(true);
    expect(DEFAULT_ALLOWED_EMBED_DOMAINS).toContain("youtube.com");
    expect(DEFAULT_ALLOWED_EMBED_DOMAINS).toContain("figma.com");
  });

  it("supports extending defaults with { allow } options", () => {
    const validator = {
      allow: [
        "custom.example.com",
        "*.internal.acme.dev",
        /^https:\/\/app\.local/,
      ],
    };

    // Built-in default domains remain allowed
    expect(
      embeddableURLValidator(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        validator,
      ),
    ).toBe(true);
    // Custom exact domain (with or without www.)
    expect(
      embeddableURLValidator("https://www.custom.example.com/page", validator),
    ).toBe(true);
    // Custom wildcard subdomain
    expect(
      embeddableURLValidator("https://docs.internal.acme.dev/spec", validator),
    ).toBe(true);
    expect(
      embeddableURLValidator("https://internal.acme.dev/spec", validator),
    ).toBe(false);
    // Custom RegExp
    expect(embeddableURLValidator("https://app.local/embed/1", validator)).toBe(
      true,
    );
    // Unlisted domain remains blocked
    expect(
      embeddableURLValidator("https://evil.example.org/embed", validator),
    ).toBe(false);
  });

  it("supports disabling defaults with { allow, includeDefaults: false }", () => {
    const validator = {
      allow: ["custom.example.com"],
      includeDefaults: false,
    };

    expect(
      embeddableURLValidator("https://custom.example.com/page", validator),
    ).toBe(true);
    expect(
      embeddableURLValidator(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        validator,
      ),
    ).toBe(false);
  });

  it("supports mixed string and RegExp arrays and wildcard/case-insensitive hostnames", () => {
    const validator = [
      "MyHost.Example.com",
      "*.sub.example.org",
      /^https:\/\/regex\.only\.dev\//,
    ];

    expect(
      embeddableURLValidator("https://www.myhost.example.com/a", validator),
    ).toBe(true);
    expect(
      embeddableURLValidator("https://one.sub.example.org/b", validator),
    ).toBe(true);
    expect(
      embeddableURLValidator("https://two.one.sub.example.org/b", validator),
    ).toBe(false);
    expect(
      embeddableURLValidator("https://regex.only.dev/view", validator),
    ).toBe(true);
    expect(
      embeddableURLValidator(
        "https://youtube.com/watch?v=dQw4w9WgXcQ",
        validator,
      ),
    ).toBe(false);
  });

  it("handles global/sticky RegExps consistently across repeated calls", () => {
    const globalRe = /custom\.example\.com/g;
    expect(
      embeddableURLValidator("https://custom.example.com/1", globalRe),
    ).toBe(true);
    expect(
      embeddableURLValidator("https://custom.example.com/2", globalRe),
    ).toBe(true);

    const arrayWithGlobal = [/custom\.example\.com/g];
    expect(
      embeddableURLValidator("https://custom.example.com/1", arrayWithGlobal),
    ).toBe(true);
    expect(
      embeddableURLValidator("https://custom.example.com/2", arrayWithGlobal),
    ).toBe(true);
  });

  it("blocks dangerous schemes, userinfo spoofing, and malformed hostnames", () => {
    const permissiveValidators = [
      undefined,
      true,
      /./,
      () => true,
      { allow: [/example\.com/] },
    ];

    const dangerousUrls = [
      `${"javascript"}:alert(1)`,
      `${"javascript"}:alert(1)//https://example.com`,
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://youtube.com/video",
      "about:blank",
      "https://youtube.com@evil.com/watch?v=1",
      "https://user:pass@example.com/embed",
      "not a url",
    ];

    for (const validator of permissiveValidators) {
      for (const url of dangerousUrls) {
        expect(embeddableURLValidator(url, validator)).toBe(false);
      }
    }

    // Reject spoofed subdomains and query-param smuggling on default/hostname validators
    expect(
      embeddableURLValidator(
        "https://youtube.com.evil.com/watch?v=1",
        undefined,
      ),
    ).toBe(false);
    expect(
      embeddableURLValidator("https://evil.com/?next=https://youtube.com", [
        "youtube.com",
      ]),
    ).toBe(false);

    // Reject overly broad or malformed hostname rules
    const badRules = [
      "*",
      "*.*",
      "*.com",
      "foo.*.com",
      "https://example.com",
      "example.com/path",
      "",
    ];
    expect(embeddableURLValidator("https://evil.com", badRules)).toBe(false);
    expect(embeddableURLValidator("https://localhost", badRules)).toBe(false);
  });
});
