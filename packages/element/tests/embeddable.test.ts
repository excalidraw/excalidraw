import {
  IFRAME_ELEMENT_CSP,
  embeddableURLValidator,
  getEmbedLink,
  injectIframeElementCSP,
} from "../src/embeddable";

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="${IFRAME_ELEMENT_CSP}">`;

describe("injectIframeElementCSP", () => {
  it("inserts the CSP meta right after a lowercase doctype", () => {
    expect(injectIframeElementCSP("<!doctype html><p>hi</p>")).toBe(
      `<!doctype html>${CSP_META}<p>hi</p>`,
    );
  });

  it("inserts the CSP meta right after an uppercase doctype", () => {
    expect(
      injectIframeElementCSP(
        '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN"><html><head></head></html>',
      ),
    ).toBe(
      `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN">${CSP_META}<html><head></head></html>`,
    );
  });

  it("keeps leading whitespace before the doctype", () => {
    expect(injectIframeElementCSP("\n  <!DOCTYPE html>\n<html></html>")).toBe(
      `\n  <!DOCTYPE html>${CSP_META}\n<html></html>`,
    );
  });

  it("prepends the CSP meta when there's no doctype", () => {
    expect(injectIframeElementCSP("<p>hi</p>")).toBe(`${CSP_META}<p>hi</p>`);
    expect(injectIframeElementCSP("  <html><body>x</body></html>")).toBe(
      `${CSP_META}  <html><body>x</body></html>`,
    );
    expect(injectIframeElementCSP("")).toBe(CSP_META);
  });

  it("doesn't treat a non-leading doctype as leading", () => {
    expect(injectIframeElementCSP("<p>a</p><!DOCTYPE html>")).toBe(
      `${CSP_META}<p>a</p><!DOCTYPE html>`,
    );
  });

  it("parses into <head> without flipping into quirks mode", () => {
    const doc = new DOMParser().parseFromString(
      injectIframeElementCSP(
        '<!DOCTYPE html><html lang="en"><head><title>t</title></head><body><p>hi</p></body></html>',
      ),
      "text/html",
    );
    expect(doc.compatMode).toBe("CSS1Compat");
    const meta = doc.head.querySelector("meta[http-equiv]");
    expect(meta?.getAttribute("content")).toBe(IFRAME_ELEMENT_CSP);
    expect(doc.head.querySelector("title")?.textContent).toBe("t");
    expect(doc.documentElement.getAttribute("lang")).toBe("en");
    expect(doc.body.innerHTML).toBe("<p>hi</p>");
  });

  it("parses into <head> when a doctype follows non-HTML whitespace", () => {
    const doc = new DOMParser().parseFromString(
      injectIframeElementCSP("\u00a0<!doctype html><p>hi</p>"),
      "text/html",
    );
    expect(
      doc.head.querySelector("meta[http-equiv]")?.getAttribute("content"),
    ).toBe(IFRAME_ELEMENT_CSP);
  });

  it("parses into <head> when there's no doctype", () => {
    const doc = new DOMParser().parseFromString(
      injectIframeElementCSP("<p>hi</p>"),
      "text/html",
    );
    expect(
      doc.head.querySelector("meta[http-equiv]")?.getAttribute("content"),
    ).toBe(IFRAME_ELEMENT_CSP);
    expect(doc.body.innerHTML).toBe("<p>hi</p>");
  });
});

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

  it("should handle watch URLs where `v` is not the first parameter", () => {
    const testCases = [
      "https://www.youtube.com/watch?feature=shared&v=dQw4w9WgXcQ",
      "https://youtube.com/watch?app=desktop&v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch?list=PLtest&index=2&v=dQw4w9WgXcQ",
    ];

    testCases.forEach((url) => {
      const result = getEmbedLink(url);

      expect(result?.type).toBe("video");
      if (result?.type === "video" || result?.type === "generic") {
        expect(result.link).toBe(
          "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1",
        );
      }
    });

    const withTimestamp = getEmbedLink(
      "https://www.youtube.com/watch?feature=shared&v=dQw4w9WgXcQ&t=90",
    );
    expect(withTimestamp?.type).toBe("video");
    if (withTimestamp?.type === "video" || withTimestamp?.type === "generic") {
      expect(withTimestamp.link).toBe(
        "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1&start=90",
      );
    }
  });

  it("should handle playlist URLs where `list` is not the first parameter", () => {
    const result = getEmbedLink(
      "https://www.youtube.com/playlist?si=abc123&list=PLtest",
    );

    expect(result?.type).toBe("video");
    if (result?.type === "video" || result?.type === "generic") {
      expect(result.link).toBe(
        "https://www.youtube.com/embed/videoseries?list=PLtest&enablejsapi=1",
      );
    }
  });

  it("should keep the playlist id of `embed/videoseries` URLs", () => {
    const testCases = [
      "https://www.youtube.com/embed/videoseries?list=PLtest",
      "https://www.youtube.com/embed/videoseries?si=abc123&list=PLtest",
    ];

    testCases.forEach((url) => {
      const result = getEmbedLink(url);

      expect(result?.type).toBe("video");
      if (result?.type === "video" || result?.type === "generic") {
        expect(result.link).toBe(
          "https://www.youtube.com/embed/videoseries?list=PLtest&enablejsapi=1",
        );
      }
    });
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
