import React from "react";
import { vi } from "vitest";

import { YOUTUBE_STATES } from "@excalidraw/common";
import {
  IFRAME_ELEMENT_CSP,
  IFRAME_ELEMENT_PERMISSIONS_POLICY,
  injectIframeElementCSP,
} from "@excalidraw/element";

import { DiagramToCodeError, DiagramToCodePlugin, Excalidraw } from "../index";
import { base64ToString } from "../data/encode";
import { t } from "../i18n";

import { API } from "./helpers/api";
import { Pointer } from "./helpers/ui";
import {
  act,
  fireEvent,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  unmountComponent,
  waitFor,
} from "./test-utils";

import type { GenerateDiagramToCode } from "../types";

const { h } = window;

const mouse = new Pointer("mouse");

const getSandboxTokens = (iframe: HTMLIFrameElement) =>
  (iframe.getAttribute("sandbox") ?? "").split(/\s+/).filter(Boolean);

const getIframeHTML = (iframe: HTMLIFrameElement) => {
  expect(iframe.hasAttribute("srcdoc")).toBe(false);
  expect(iframe.src).toMatch(/^data:text\/html;charset=utf-8;base64,/);
  return base64ToString(iframe.src.slice(iframe.src.indexOf(",") + 1));
};

describe("embeddables", () => {
  beforeEach(() => {
    mockBoundingClientRect();
  });

  afterEach(() => {
    restoreOriginalGetBoundingClientRect();
    vi.restoreAllMocks();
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

  it("posts YouTube messages only to the YouTube origin", async () => {
    const { container } = await render(<Excalidraw viewModeEnabled />);
    await waitFor(() => expect(h.state.width).toBe(200));

    const element = {
      ...API.createElement({
        type: "embeddable",
        x: 20,
        y: 20,
        width: 120,
        height: 90,
      }),
      link: "https://www.youtube.com/watch?v=gkGMXY0wekg",
    };
    API.setElements([element]);

    const iframe = await waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>(
        "iframe.excalidraw__embeddable",
      );
      expect(iframe).not.toBe(null);
      return iframe!;
    });
    const postMessage = vi
      .spyOn(iframe.contentWindow!, "postMessage")
      .mockImplementation(() => {});

    const activate = async () => {
      mouse.clickAt(80, 65);
      await waitFor(() => {
        expect(h.state.activeEmbeddable?.state).toBe("active");
      });
    };

    await activate();
    expect(postMessage).toHaveBeenNthCalledWith(
      1,
      JSON.stringify({ event: "listening", id: element.id }),
      "https://www.youtube.com",
    );
    expect(postMessage).toHaveBeenNthCalledWith(
      2,
      JSON.stringify({ event: "command", func: "playVideo", args: "" }),
      "https://www.youtube.com",
    );

    mouse.clickAt(5, 5);
    expect(h.state.activeEmbeddable).toBe(null);

    act(() => {
      h.app.ownerWindow.dispatchEvent(
        new h.app.ownerWindow.MessageEvent("message", {
          origin: "https://www.youtube.com",
          data: JSON.stringify({
            event: "infoDelivery",
            id: element.id,
            info: { playerState: YOUTUBE_STATES.PLAYING },
          }),
        }),
      );
    });

    postMessage.mockClear();
    await activate();
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({ event: "command", func: "pauseVideo", args: "" }),
      "https://www.youtube.com",
    );
  });

  it("posts Vimeo messages only to the Vimeo origin", async () => {
    const { container } = await render(<Excalidraw viewModeEnabled />);
    await waitFor(() => expect(h.state.width).toBe(200));

    const element = {
      ...API.createElement({
        type: "embeddable",
        x: 20,
        y: 20,
        width: 120,
        height: 90,
      }),
      link: "https://vimeo.com/123456789",
    };
    API.setElements([element]);

    const iframe = await waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>(
        "iframe.excalidraw__embeddable",
      );
      expect(iframe).not.toBe(null);
      return iframe!;
    });
    const postMessage = vi
      .spyOn(iframe.contentWindow!, "postMessage")
      .mockImplementation(() => {});

    mouse.clickAt(80, 65);
    await waitFor(() => {
      expect(h.state.activeEmbeddable?.state).toBe("active");
    });
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({ method: "paused" }),
      "https://player.vimeo.com",
    );

    postMessage.mockClear();
    act(() => {
      h.app.ownerWindow.dispatchEvent(
        new h.app.ownerWindow.MessageEvent("message", {
          origin: "https://player.vimeo.com",
          source: iframe.contentWindow,
          data: JSON.stringify({ method: "paused", value: true }),
        }),
      );
    });
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({ method: "play", value: true }),
      "https://player.vimeo.com",
    );

    postMessage.mockClear();
    act(() => {
      h.app.ownerWindow.dispatchEvent(
        new h.app.ownerWindow.MessageEvent("message", {
          origin: "https://player.vimeo.com",
          source: iframe.contentWindow,
          data: JSON.stringify({ method: "paused", value: false }),
        }),
      );
    });
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({ method: "pause", value: true }),
      "https://player.vimeo.com",
    );
  });

  it.each([
    "https://example.com/?q=youtube",
    "https://example.com/player.vimeo.com",
  ])("does not post player messages to non-player origin %s", async (link) => {
    const { container } = await render(
      <Excalidraw viewModeEnabled validateEmbeddable={true} />,
    );
    await waitFor(() => expect(h.state.width).toBe(200));

    API.setElements([
      {
        ...API.createElement({
          type: "embeddable",
          x: 20,
          y: 20,
          width: 120,
          height: 90,
        }),
        link,
      },
    ]);

    const iframe = await waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>(
        "iframe.excalidraw__embeddable",
      );
      expect(iframe).not.toBe(null);
      return iframe!;
    });
    const postMessage = vi
      .spyOn(iframe.contentWindow!, "postMessage")
      .mockImplementation(() => {});

    mouse.clickAt(80, 65);
    await waitFor(() => {
      expect(h.state.activeEmbeddable?.state).toBe("active");
    });

    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe("embeddable & iframe sandbox", () => {
  beforeEach(() => {
    unmountComponent();
    // embeds render only when within the viewport, which is 0x0 in jsdom
    // unless we mock the container dimensions
    mockBoundingClientRect({ width: 1920, height: 1080 });
  });

  afterEach(() => {
    restoreOriginalGetBoundingClientRect();
    vi.restoreAllMocks();
  });

  it("renders iframe elements with a restricted sandbox", async () => {
    const html = "<!doctype html><p>Résumé – 日本語 🙂</p>";
    const iframeElement = {
      ...API.createElement({
        type: "iframe",
        x: 10,
        y: 10,
        width: 300,
        height: 200,
      }),
      customData: {
        generationData: { status: "done", html },
      },
    };

    const { container } = await render(
      <Excalidraw initialData={{ elements: [iframeElement] }} />,
    );

    const iframe = await waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>(
        "iframe.excalidraw__embeddable",
      );
      expect(iframe).not.toBeNull();
      return iframe!;
    });

    const decodedHTML = getIframeHTML(iframe);
    expect(decodedHTML).toBe(injectIframeElementCSP(html));
    expect(decodedHTML).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${IFRAME_ELEMENT_CSP}">`,
    );
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(window.h.elements[0].customData?.generationData).toEqual({
      status: "done",
      html,
    });
    expect(IFRAME_ELEMENT_CSP).toContain("frame-src 'none'");
    expect(IFRAME_ELEMENT_CSP).toContain("child-src 'none'");
    expect(IFRAME_ELEMENT_CSP).toContain("form-action 'none'");
    // also enforced across navigations (Chromium)
    expect(iframe.getAttribute("csp")).toBe(IFRAME_ELEMENT_CSP);

    const allow = iframe.getAttribute("allow");
    expect(allow).toBe(IFRAME_ELEMENT_PERMISSIONS_POLICY);
    expect(allow).toContain("clipboard-write 'none'");
    expect(allow).toContain("clipboard-read 'none'");
    expect(allow).toContain("fullscreen 'none'");
    expect(allow).toContain("autoplay 'none'");
    expect(iframe.hasAttribute("allowfullscreen")).toBe(false);

    const tokens = getSandboxTokens(iframe);
    expect(tokens).toContain("allow-scripts");
    expect(tokens).not.toContain("allow-popups");
    expect(tokens).not.toContain("allow-popups-to-escape-sandbox");
    expect(tokens).not.toContain("allow-downloads");
    expect(tokens).not.toContain("allow-same-origin");
  });

  it("caches encoded HTML across rerenders and releases deleted elements", async () => {
    const html = "<p>cached document</p>";
    const { container } = await render(
      <Excalidraw
        initialData={{
          elements: [
            {
              ...API.createElement({
                type: "iframe",
                x: 10,
                y: 10,
                width: 300,
                height: 200,
              }),
              customData: { generationData: { status: "done", html } },
            },
          ],
        }}
      />,
    );
    const h = window.h;
    const element = h.elements[0];
    const getIframe = () =>
      container.querySelector<HTMLIFrameElement>(
        "iframe.excalidraw__embeddable",
      )!;
    const iframe = getIframe();
    const originalSrc = iframe.src;
    const encode = vi.spyOn(h.app.ownerWindow, "btoa");

    API.updateElement(element, { x: 100, width: 400 });
    API.setAppState({ theme: "dark" });
    expect(getIframe()).toBe(iframe);
    expect(iframe.src).toBe(originalSrc);
    expect(encode).not.toHaveBeenCalled();

    const updatedHTML = "<p>updated document 🙂</p>";
    API.updateElement(element, {
      customData: { generationData: { status: "done", html: updatedHTML } },
    });
    // a new frame, as navigating the old one would add a history entry
    expect(getIframe()).not.toBe(iframe);
    expect(iframe.src).toBe(originalSrc);
    expect(getIframeHTML(getIframe())).toBe(
      injectIframeElementCSP(updatedHTML),
    );
    expect(encode).toHaveBeenCalledTimes(1);

    API.setElements([{ ...element, isDeleted: true }]);
    expect(container.querySelector("iframe.excalidraw__embeddable")).toBeNull();
    API.setElements([element]);
    expect(getIframeHTML(getIframe())).toBe(
      injectIframeElementCSP(updatedHTML),
    );
    expect(encode).toHaveBeenCalledTimes(2);
  });

  it("streams raw partials without changing or re-encoding the shell URL", async () => {
    const h = window.h;
    const html = "<!DOCTYPE html><html><body><p>Résumé 🙂</p></body></html>";
    let finish!: (result: { html: string }) => void;
    const result = new Promise<{ html: string }>((resolve) => {
      finish = resolve;
    });
    const generate = vi.fn(
      (_props: Parameters<GenerateDiagramToCode>[0]) => result,
    );
    const { container } = await render(
      <Excalidraw>
        <DiagramToCodePlugin generate={generate} />
      </Excalidraw>,
    );
    const magicFrame = API.createElement({
      type: "magicframe",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    API.setElements([
      magicFrame,
      API.createElement({
        type: "rectangle",
        x: 10,
        y: 10,
        width: 50,
        height: 50,
        frameId: magicFrame.id,
      }),
    ]);

    let generation!: Promise<void>;
    act(() => {
      generation = (h.app as any).onMagicFrameGenerate(magicFrame, "button");
    });
    const getIframe = () =>
      container.querySelector<HTMLIFrameElement>(
        "iframe.excalidraw__embeddable",
      )!;
    const iframe = getIframe();
    const shellSrc = iframe.src;
    expect(getIframeHTML(iframe)).toContain("document.write(");
    const postMessage = vi.spyOn(iframe.contentWindow!, "postMessage");
    const encode = vi.spyOn(h.app.ownerWindow, "btoa");
    const { onPartial } = generate.mock.calls[0][0];

    act(() => {
      onPartial!(html.slice(0, 45));
      onPartial!(html);
    });
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: "excalidraw:diagramToCode:partial", html },
      "*",
    );
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(getIframe()).toBe(iframe);
    expect(iframe.src).toBe(shellSrc);
    expect(encode).not.toHaveBeenCalled();

    await act(async () => {
      finish({ html });
      await generation;
    });
    expect(getIframe()).not.toBe(iframe);
    expect(getIframeHTML(getIframe())).toBe(injectIframeElementCSP(html));
    expect(encode).toHaveBeenCalledTimes(1);
    expect(
      h.elements.find((element) => element.type === "iframe")?.customData
        ?.generationData,
    ).toEqual({ status: "done", html });
  });

  it("keeps the embeddable sandbox unchanged", async () => {
    const embeddable = {
      ...API.createElement({
        type: "embeddable",
        x: 10,
        y: 10,
        width: 300,
        height: 200,
      }),
      link: "https://www.youtube.com/watch?v=gkGMXY0wekg",
    };

    const { container } = await render(
      <Excalidraw initialData={{ elements: [embeddable] }} />,
    );

    const iframe = await waitFor(() => {
      const iframe = container.querySelector<HTMLIFrameElement>(
        "iframe.excalidraw__embeddable",
      );
      expect(iframe).not.toBeNull();
      return iframe!;
    });

    expect(iframe.hasAttribute("csp")).toBe(false);
    expect(iframe.getAttribute("allow")).toContain("clipboard-write");
    expect(iframe.getAttribute("allow")).not.toContain("'none'");
    expect(iframe.hasAttribute("allowfullscreen")).toBe(true);
    expect(iframe.getAttribute("referrerpolicy")).toBe(
      "no-referrer-when-downgrade",
    );

    const tokens = getSandboxTokens(iframe);
    expect(tokens).toContain("allow-scripts");
    expect(tokens).toContain("allow-popups");
    expect(tokens).toContain("allow-popups-to-escape-sandbox");
  });

  it("keeps provider embeddables using srcdoc", async () => {
    const { container } = await render(
      <Excalidraw
        initialData={{
          elements: [
            {
              ...API.createElement({
                type: "embeddable",
                x: 10,
                y: 10,
                width: 300,
                height: 200,
              }),
              link: "https://twitter.com/excalidraw/status/123456789",
            },
          ],
        }}
      />,
    );
    const iframe = container.querySelector<HTMLIFrameElement>(
      "iframe.excalidraw__embeddable",
    )!;
    expect(iframe.srcdoc).toContain("https://platform.twitter.com/widgets.js");
    expect(iframe.hasAttribute("src")).toBe(false);
  });

  describe("iframe element fullscreen button", () => {
    const h = window.h;
    const originalFullscreenElement = Object.getOwnPropertyDescriptor(
      document,
      "fullscreenElement",
    );
    let fullscreenElement: Element | null = null;

    beforeEach(() => {
      fullscreenElement = null;
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        get: () => fullscreenElement,
      });
    });

    afterEach(() => {
      if (originalFullscreenElement) {
        Object.defineProperty(
          document,
          "fullscreenElement",
          originalFullscreenElement,
        );
      } else {
        delete (document as any).fullscreenElement;
      }
      vi.restoreAllMocks();
    });

    const renderSelectedDoneIframe = async () => {
      const iframeElement = {
        ...API.createElement({
          type: "iframe",
          x: 10,
          y: 10,
          width: 300,
          height: 200,
        }),
        customData: {
          generationData: { status: "done", html: "<p>hi</p>" },
        },
      };

      const { container } = await render(
        <Excalidraw initialData={{ elements: [iframeElement] }} />,
      );

      const iframe = await waitFor(() => {
        const iframe = container.querySelector<HTMLIFrameElement>(
          "iframe.excalidraw__embeddable",
        );
        expect(iframe).not.toBeNull();
        return iframe!;
      });

      API.setAppState({ selectedElementIds: { [iframeElement.id]: true } });

      const button = await waitFor(() => {
        const button = container.querySelector<HTMLButtonElement>(
          `.excalidraw-canvas-buttons button[aria-label="${t(
            "buttons.fullScreen",
          )}"]`,
        );
        expect(button).not.toBeNull();
        return button!;
      });

      return { iframe, button, element: h.elements[0] };
    };

    it("is shown for a selected done iframe element and fullscreens its <iframe>", async () => {
      const { iframe, button, element } = await renderSelectedDoneIframe();

      const requestFullscreen = vi.fn(function (this: Element) {
        fullscreenElement = this;
        return Promise.resolve();
      });
      iframe.requestFullscreen = requestFullscreen;

      fireEvent.click(button);

      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(requestFullscreen.mock.instances[0]).toBe(iframe);

      await waitFor(() => {
        expect(h.state.activeEmbeddable).toEqual({
          element,
          state: "active",
        });
      });
      expect(h.state.errorMessage).toBe(null);
    });

    it("surfaces an error when requestFullscreen rejects", async () => {
      const { iframe, button } = await renderSelectedDoneIframe();

      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const requestFullscreen = vi.fn(() =>
        Promise.reject(new TypeError("Permissions check failed")),
      );
      iframe.requestFullscreen = requestFullscreen;

      expect(() => fireEvent.click(button)).not.toThrow();
      expect(requestFullscreen).toHaveBeenCalledTimes(1);

      await waitFor(() => {
        expect(h.state.errorMessage).toBe("Couldn't enter fullscreen");
      });
      expect(h.state.activeEmbeddable).toBe(null);
      expect(warn).toHaveBeenCalled();
    });
  });
});

describe("iframe element generation errors", () => {
  const h = window.h;

  beforeEach(() => {
    unmountComponent();
    mockBoundingClientRect({ width: 1920, height: 1080 });
  });

  afterEach(() => {
    restoreOriginalGetBoundingClientRect();
  });

  const createIframeElement = (generationData: any) => ({
    ...API.createElement({
      type: "iframe",
      x: 10,
      y: 10,
      width: 300,
      height: 200,
    }),
    customData: { generationData },
  });

  const waitForErrorOverlay = (container: HTMLElement) =>
    waitFor(() => {
      const overlay = container.querySelector<HTMLElement>(
        ".excalidraw__embeddable__error",
      );
      expect(overlay).not.toBeNull();
      return overlay!;
    });

  const getIframe = (container: HTMLElement) =>
    container.querySelector<HTMLIFrameElement>("iframe.excalidraw__embeddable");

  it("renders the error message as plain text in an app overlay, not in the frame", async () => {
    const payload = `<img src=x onerror=alert(1)><a href="https://evil.test">x</a>`;
    const { container } = await render(
      <Excalidraw
        initialData={{
          elements: [
            createIframeElement({
              status: "error",
              message: payload,
              code: "ERR_OAI",
            }),
          ],
        }}
      />,
    );

    const overlay = await waitForErrorOverlay(container);
    expect(
      overlay.querySelector(".excalidraw__embeddable__error__message")!
        .textContent,
    ).toBe(payload);
    expect(overlay.querySelector("img")).toBeNull();
    expect(overlay.querySelector("a")).toBeNull();

    // the frame renders an empty document (no error document)
    const html = getIframeHTML(getIframe(container)!);
    expect(html).toBe(injectIframeElementCSP("<html><body></body></html>"));
    expect(html).not.toContain("img");
  });

  it("doesn't crash on non-string error data", async () => {
    const { container } = await render(
      <Excalidraw
        initialData={{
          elements: [
            createIframeElement({
              status: "error",
              message: { evil: true },
              code: { evil: true },
            }),
          ],
        }}
      />,
    );

    const overlay = await waitForErrorOverlay(container);
    expect(overlay.textContent).toContain("Generation failed");
  });

  it("shows an error instead of crashing on non-string html", async () => {
    const { container } = await render(
      <Excalidraw
        initialData={{
          elements: [createIframeElement({ status: "done", html: {} })],
        }}
      />,
    );

    const overlay = await waitForErrorOverlay(container);
    expect(overlay.textContent).toContain("Invalid content");
  });

  it("shows an error for html that wouldn't fit into a loadable data URL", async () => {
    const { container } = await render(
      <Excalidraw
        initialData={{
          elements: [
            createIframeElement({
              status: "done",
              // under the 2 MiB limit until encoded (2 bytes/char, base64)
              html: "é".repeat(800_000),
            }),
          ],
        }}
      />,
    );

    const overlay = await waitForErrorOverlay(container);
    expect(overlay.textContent).toContain("Too large to preview");
    expect(getIframe(container)!.src).toBe("about:blank");
  });

  it("uses the host-supplied renderer, and falls back when it returns null", async () => {
    const renderError = vi.fn(({ code }: { code: string }) =>
      code === "ERR_RATE_LIMIT" ? (
        <span className="host-rate-limit">rate limited</span>
      ) : null,
    );

    const { container } = await render(
      <Excalidraw
        initialData={{
          elements: [
            createIframeElement({
              status: "error",
              message: "Too many requests",
              code: "ERR_RATE_LIMIT",
            }),
            {
              ...createIframeElement({
                status: "error",
                message: "other error",
                code: "ERR_OAI",
              }),
              x: 400,
            },
          ],
        }}
      >
        <DiagramToCodePlugin
          generate={() => ({ html: "" })}
          renderError={renderError}
        />
      </Excalidraw>,
    );

    await waitFor(() => {
      const overlays = container.querySelectorAll<HTMLElement>(
        ".excalidraw__embeddable__error",
      );
      expect(overlays).toHaveLength(2);
      expect(overlays[0].querySelector(".host-rate-limit")).not.toBeNull();
      expect(overlays[0].textContent).toBe("rate limited");
      expect(overlays[1].querySelector(".host-rate-limit")).toBeNull();
      expect(overlays[1].textContent).toContain("other error");
    });
    expect(renderError).toHaveBeenCalledWith({
      code: "ERR_RATE_LIMIT",
      message: "Too many requests",
    });
  });

  it("falls back to the default error text when no renderer is supplied", async () => {
    const { container } = await render(
      <Excalidraw
        initialData={{
          elements: [
            createIframeElement({
              status: "error",
              message: "Too many requests",
              code: "ERR_RATE_LIMIT",
            }),
          ],
        }}
      >
        <DiagramToCodePlugin generate={() => ({ html: "" })} />
      </Excalidraw>,
    );

    const overlay = await waitForErrorOverlay(container);
    expect(overlay.textContent).toContain("Error!");
    expect(overlay.textContent).toContain("Too many requests");
  });

  it("doesn't render the overlay for done/pending generations", async () => {
    const { container } = await render(
      <Excalidraw
        initialData={{
          elements: [
            createIframeElement({ status: "done", html: "<p>hi</p>" }),
            {
              ...createIframeElement({ status: "pending" }),
              x: 400,
            },
          ],
        }}
      />,
    );

    await waitFor(() => {
      expect(
        container.querySelectorAll("iframe.excalidraw__embeddable"),
      ).toHaveLength(2);
      expect(
        container.querySelector(".excalidraw__embeddable__generating"),
      ).not.toBeNull();
    });
    expect(
      container.querySelector(".excalidraw__embeddable__error"),
    ).toBeNull();
  });

  it("stores the code of a DiagramToCodeError thrown by the host", async () => {
    const generate = vi.fn(async () => {
      throw new DiagramToCodeError("slow down", "ERR_RATE_LIMIT");
    });

    const { container } = await render(
      <Excalidraw>
        <DiagramToCodePlugin
          generate={generate}
          renderError={({ code }) =>
            code === "ERR_RATE_LIMIT" ? (
              <span className="host-rate-limit">rate limited</span>
            ) : null
          }
        />
      </Excalidraw>,
    );

    const magicFrame = API.createElement({
      type: "magicframe",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    const rect = API.createElement({
      type: "rectangle",
      x: 10,
      y: 10,
      width: 50,
      height: 50,
      frameId: magicFrame.id,
    });
    API.setElements([magicFrame, rect]);

    await act(() => (h.app as any).onMagicFrameGenerate(magicFrame, "button"));

    expect(generate).toHaveBeenCalled();
    const iframeElement = h.elements.find((el) => el.type === "iframe")!;
    expect(iframeElement.customData?.generationData).toEqual({
      status: "error",
      code: "ERR_RATE_LIMIT",
      message: "slow down",
    });

    const overlay = await waitForErrorOverlay(container);
    expect(overlay.querySelector(".host-rate-limit")).not.toBeNull();
  });

  it("stores a generic code for other thrown errors", async () => {
    await render(
      <Excalidraw>
        <DiagramToCodePlugin
          generate={async () => {
            throw Object.assign(new Error("boom"), { code: "ERR_RATE_LIMIT" });
          }}
        />
      </Excalidraw>,
    );

    const magicFrame = API.createElement({
      type: "magicframe",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    const rect = API.createElement({
      type: "rectangle",
      x: 10,
      y: 10,
      width: 50,
      height: 50,
      frameId: magicFrame.id,
    });
    API.setElements([magicFrame, rect]);

    await act(() => (h.app as any).onMagicFrameGenerate(magicFrame, "button"));

    const iframeElement = h.elements.find((el) => el.type === "iframe")!;
    expect(iframeElement.customData?.generationData).toEqual({
      status: "error",
      code: "ERR_OAI",
      message: "boom",
    });
  });
});
