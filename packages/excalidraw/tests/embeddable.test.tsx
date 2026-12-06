import { vi } from "vitest";

import { KEYS } from "@excalidraw/common";

import type { EmbeddableValidator } from "@excalidraw/element/types";

import { t } from "../i18n";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Pointer } from "./helpers/ui";
import {
  act,
  fireEvent,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";

const { h } = window;

const mouse = new Pointer("mouse");

describe("embeddables", () => {
  beforeEach(() => {
    mockBoundingClientRect();
  });

  afterEach(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it("autoplays a Google Drive video on first activation only", async () => {
    await render(<Excalidraw viewModeEnabled />);
    await waitFor(() => expect(h.state.width).toBe(200));

    // link set upfront: embeds are validated (and cached) once per element
    API.setElements([
      {
        ...API.createElement({
          type: "embeddable",
          x: 20,
          y: 20,
          width: 120,
          height: 90,
        }),
        link: "https://drive.google.com/file/d/aaa/view",
      },
    ]);

    const iframe = await waitFor(() => {
      const iframe = document.querySelector("iframe.excalidraw__embeddable");
      expect(iframe).not.toBe(null);
      return iframe!;
    });
    // jsdom's `location.replace` can't be spied on
    const replace = vi.fn();
    Object.defineProperty(iframe, "contentWindow", {
      value: { location: { replace } },
    });

    const activate = async () => {
      mouse.clickAt(80, 65);
      await waitFor(() => {
        expect(h.state.activeEmbeddable?.state).toBe("active");
      });
    };

    await activate();
    // replace (not `src`) so the reload doesn't add a history entry
    expect(replace).toHaveBeenCalledWith(
      "https://drive.google.com/file/d/aaa/preview?autoplay=1",
    );

    // re-activating must not reload (and restart) the video
    mouse.clickAt(5, 5);
    expect(h.state.activeEmbeddable).toBe(null);
    await activate();
    expect(replace).toHaveBeenCalledTimes(1);
  });
});

describe("Desmos embeds", () => {
  const RESTRICTED_SANDBOX = [
    "allow-scripts",
    "allow-forms",
    "allow-popups",
    "allow-popups-to-escape-sandbox",
    "allow-presentation",
    "allow-downloads",
  ];

  const getSandboxTokens = (iframe: Element) =>
    iframe.getAttribute("sandbox")!.trim().split(/\s+/);

  const waitForIframe = () =>
    waitFor(() => {
      const iframe = document.querySelector("iframe.excalidraw__embeddable");
      expect(iframe).not.toBe(null);
      return iframe!;
    });

  const setEmbeddable = (link: string | null) => {
    const embeddable = {
      ...API.createElement({
        type: "embeddable",
        x: 20,
        y: 20,
        width: 160,
        height: 100,
      }),
      link,
    };
    API.setElements([embeddable]);
    return embeddable;
  };

  beforeEach(() => {
    mockBoundingClientRect({ width: 400, height: 300 });
  });

  afterEach(() => {
    restoreOriginalGetBoundingClientRect();
  });

  it.each([
    ["https://www.desmos.com/calculator", "https://www.desmos.com/calculator"],
    [
      "http://desmos.com/calculator/abc123xyz",
      "https://www.desmos.com/calculator/abc123xyz",
    ],
    [
      "https://www.desmos.com/3d/twnfjfx3lb?embed",
      "https://www.desmos.com/3d/twnfjfx3lb?embed",
    ],
  ])(
    "renders %s as an iframe in the restricted sandbox",
    async (link, expectedSrc) => {
      await render(<Excalidraw />);
      await waitFor(() => expect(h.state.width).toBe(400));

      setEmbeddable(link);

      const iframe = await waitForIframe();
      expect(iframe.getAttribute("src")).toBe(expectedSrc);
      expect(getSandboxTokens(iframe)).toEqual(RESTRICTED_SANDBOX);
    },
  );

  it("keeps allow-same-origin for YouTube embeds", async () => {
    await render(<Excalidraw />);
    await waitFor(() => expect(h.state.width).toBe(400));

    setEmbeddable("https://www.youtube.com/watch?v=dQw4w9WgXcQ");

    const iframe = await waitForIframe();
    expect(iframe.getAttribute("src")).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1",
    );
    expect(getSandboxTokens(iframe)).toEqual([
      "allow-same-origin",
      ...RESTRICTED_SANDBOX,
    ]);
  });

  // Desmos-host URLs the Desmos parser rejects, plus deceptive hosts. Before
  // the fix the first five passed the generic domain check and rendered
  // as an iframe with the URL as-is.
  const REJECTED_DESMOS_URLS = [
    ["username", "https://user@www.desmos.com/calculator"],
    ["username and password", "https://user:secret@www.desmos.com/3d"],
    ["password only", "https://:secret@desmos.com/calculator/abc123xyz"],
    ["ftp", "ftp://www.desmos.com/calculator"],
    ["file", "file://desmos.com/calculator"],
    ["lookalike host", "https://desmos.com.evil.com/calculator"],
    ["credentials hiding the real host", "https://www.desmos.com@evil.com/3d"],
    [
      "trailing-dot host with credentials",
      "https://user:secret@www.desmos.com./calculator",
    ],
  ];

  const expectNoIframe = async () => {
    // let the validation and render pass run
    await waitFor(() => expect(h.elements.length).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelector("iframe.excalidraw__embeddable")).toBe(null);
  };

  it.each(REJECTED_DESMOS_URLS)(
    "doesn't render a Desmos embed with a rejected URL (%s)",
    async (_, link) => {
      await render(<Excalidraw />);
      await waitFor(() => expect(h.state.width).toBe(400));

      setEmbeddable(link);

      await expectNoIframe();
    },
  );

  const submitLink = async (link: string) => {
    const input = await waitFor(() => {
      const input = document.querySelector<HTMLInputElement>(
        ".excalidraw-hyperlinkContainer-input",
      );
      expect(input).not.toBe(null);
      return input!;
    });
    fireEvent.change(input, { target: { value: link } });
    fireEvent.keyDown(input, { key: KEYS.ENTER });
  };

  it("sets and edits a Desmos link through the link editor", async () => {
    await render(<Excalidraw />);
    await waitFor(() => expect(h.state.width).toBe(400));

    const embeddable = setEmbeddable(null);
    API.setSelectedElements([embeddable]);
    act(() => {
      h.setState({ showHyperlinkPopup: "editor" });
    });

    await submitLink("https://desmos.com/calculator/abc123xyz");

    let iframe = await waitForIframe();
    expect(iframe.getAttribute("src")).toBe(
      "https://www.desmos.com/calculator/abc123xyz",
    );
    expect(getSandboxTokens(iframe)).toEqual(RESTRICTED_SANDBOX);
    // the element keeps the link as entered; it's normalized only for the iframe
    expect(h.elements[0].link).toBe("https://desmos.com/calculator/abc123xyz");
    // a non-video embed keeps the size the user gave it
    expect(h.elements[0].width).toBe(160);
    expect(h.elements[0].height).toBe(100);

    // reopen the editor and switch to a 3D graph
    act(() => {
      h.setState({ showHyperlinkPopup: "editor" });
    });
    await submitLink("https://www.desmos.com/3d/twnfjfx3lb");

    await waitFor(() => {
      iframe = document.querySelector("iframe.excalidraw__embeddable")!;
      expect(iframe.getAttribute("src")).toBe(
        "https://www.desmos.com/3d/twnfjfx3lb",
      );
    });
    expect(getSandboxTokens(iframe)).toEqual(RESTRICTED_SANDBOX);
    expect(h.elements[0].link).toBe("https://www.desmos.com/3d/twnfjfx3lb");
  });

  it.each(REJECTED_DESMOS_URLS)(
    "rejects a Desmos link in the link editor (%s) and removes the iframe",
    async (_, link) => {
      await render(<Excalidraw />);
      await waitFor(() => expect(h.state.width).toBe(400));

      // start from a working Desmos embed
      const embeddable = setEmbeddable(null);
      API.setSelectedElements([embeddable]);
      act(() => {
        h.setState({ showHyperlinkPopup: "editor" });
      });
      await submitLink("https://www.desmos.com/calculator");
      await waitForIframe();

      act(() => {
        h.setState({ showHyperlinkPopup: "editor" });
      });
      await submitLink(link);

      await waitFor(() =>
        expect(h.state.toast?.message).toBe(t("toast.unableToEmbed")),
      );
      await waitFor(() =>
        expect(document.querySelector("iframe.excalidraw__embeddable")).toBe(
          null,
        ),
      );
      // the link is kept, as for any other non-embeddable URL, but not embedded
      expect(h.elements[0].link).toBe(link);
      expect(h.elements[0].width).toBe(160);
      expect(h.elements[0].height).toBe(100);
    },
  );

  // Desmos-host URLs `getEmbedLink()` can't turn into an embed link. A host
  // app's validateEmbeddable used to be applied before the Desmos check, so
  // one that returned true rendered these as an iframe with an empty src.
  const INVALID_DESMOS_HOST_URLS = [
    ["username", "https://user@www.desmos.com/calculator"],
    ["username and password", "https://user:secret@www.desmos.com/3d"],
    ["password only", "https://:secret@desmos.com/calculator/abc123xyz"],
    ["ftp", "ftp://www.desmos.com/calculator"],
    ["file", "file://desmos.com/calculator"],
    ["unsupported page", "https://www.desmos.com/api/v1.11/docs/index.html"],
    [
      "trailing-dot host with credentials",
      "https://user:secret@www.desmos.com./calculator",
    ],
    ["trailing-dot host, ftp", "ftp://www.desmos.com./calculator"],
    [
      "trailing-dot host, unsupported page",
      "https://www.desmos.com./api/v1.11/docs/index.html",
    ],
  ];

  const expectNoIframeAtAll = async () => {
    await waitFor(() => expect(h.elements.length).toBe(1));
    // the embed is validated on the first render pass; give it a few
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.elements[0].type).toBe("embeddable");
    expect(document.querySelector("iframe")).toBe(null);
  };

  const ACCEPTING_OVERRIDES: [string, EmbeddableValidator][] = [
    ["a function returning true", () => true],
    ["true", true],
  ];

  describe.each(ACCEPTING_OVERRIDES)(
    "with a host-app validateEmbeddable that is %s",
    (_, validateEmbeddable) => {
      it.each(INVALID_DESMOS_HOST_URLS)(
        "renders no iframe for an invalid Desmos URL (%s)",
        async (_, link) => {
          await render(<Excalidraw validateEmbeddable={validateEmbeddable} />);
          await waitFor(() => expect(h.state.width).toBe(400));

          setEmbeddable(link);

          await expectNoIframeAtAll();
        },
      );

      it.each([
        [
          "https://www.desmos.com/calculator",
          "https://www.desmos.com/calculator",
        ],
        [
          "http://desmos.com/3d/twnfjfx3lb",
          "https://www.desmos.com/3d/twnfjfx3lb",
        ],
        // the trailing-dot host is normalized to the canonical link
        [
          "https://www.desmos.com./3d/twnfjfx3lb",
          "https://www.desmos.com/3d/twnfjfx3lb",
        ],
      ])(
        "still renders the valid Desmos URL %s in the restricted sandbox",
        async (link, expectedSrc) => {
          await render(<Excalidraw validateEmbeddable={validateEmbeddable} />);
          await waitFor(() => expect(h.state.width).toBe(400));

          setEmbeddable(link);

          const iframe = await waitForIframe();
          expect(iframe.getAttribute("src")).toBe(expectedSrc);
          expect(getSandboxTokens(iframe)).toEqual(RESTRICTED_SANDBOX);
        },
      );

      it("still renders other sites it allows", async () => {
        await render(<Excalidraw validateEmbeddable={validateEmbeddable} />);
        await waitFor(() => expect(h.state.width).toBe(400));

        setEmbeddable("https://example.com/page");

        const iframe = await waitForIframe();
        expect(iframe.getAttribute("src")).toBe("https://example.com/page");
        expect(getSandboxTokens(iframe)).toEqual(RESTRICTED_SANDBOX);
      });

      it.each(INVALID_DESMOS_HOST_URLS)(
        "rejects an invalid Desmos link in the link editor (%s)",
        async (_, link) => {
          await render(<Excalidraw validateEmbeddable={validateEmbeddable} />);
          await waitFor(() => expect(h.state.width).toBe(400));

          const embeddable = setEmbeddable(null);
          API.setSelectedElements([embeddable]);
          act(() => {
            h.setState({ showHyperlinkPopup: "editor" });
          });
          await submitLink(link);

          await waitFor(() =>
            expect(h.state.toast?.message).toBe(t("toast.unableToEmbed")),
          );
          expect(h.elements[0].link).toBe(link);
          expect(document.querySelector("iframe")).toBe(null);
        },
      );
    },
  );

  it("still lets a host-app validateEmbeddable reject a valid Desmos URL", async () => {
    await render(<Excalidraw validateEmbeddable={() => false} />);
    await waitFor(() => expect(h.state.width).toBe(400));

    setEmbeddable("https://www.desmos.com/calculator");

    await expectNoIframeAtAll();
  });
});
