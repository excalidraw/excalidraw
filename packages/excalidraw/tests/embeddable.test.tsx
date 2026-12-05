import { vi } from "vitest";

import { Excalidraw, DEFAULT_ALLOWED_EMBED_DOMAINS } from "../index";

import { API } from "./helpers/api";
import { Pointer } from "./helpers/ui";
import {
  act,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";

import type { ExcalidrawImperativeAPI } from "../types";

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

  it("allows extending default domains via validateEmbeddable={{ allow }} and re-validates on prop updates", async () => {
    const customUrl = "https://custom.example.com/widget";
    const defaultUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

    const { rerender } = await render(
      <Excalidraw
        viewModeEnabled
        validateEmbeddable={{ allow: ["initial.example.com"] }}
      />,
    );
    await waitFor(() => expect(h.state.width).toBe(200));

    expect(DEFAULT_ALLOWED_EMBED_DOMAINS).toContain("youtube.com");

    API.setElements([
      {
        ...API.createElement({
          type: "embeddable",
          x: 20,
          y: 20,
          width: 120,
          height: 90,
        }),
        link: customUrl,
      },
      {
        ...API.createElement({
          type: "embeddable",
          x: 200,
          y: 20,
          width: 120,
          height: 90,
        }),
        link: defaultUrl,
      },
    ]);

    // Default domain renders immediately; custom.example.com is initially blocked
    await waitFor(() => {
      const iframes = document.querySelectorAll(
        "iframe.excalidraw__embeddable",
      );
      expect(iframes.length).toBe(1);
      expect(iframes[0].getAttribute("src")).toContain("youtube.com/embed/");
    });

    // Dynamically add custom.example.com via updated validateEmbeddable prop
    rerender(
      <Excalidraw
        viewModeEnabled
        validateEmbeddable={{
          allow: ["initial.example.com", "custom.example.com"],
        }}
      />,
    );

    await waitFor(() => {
      const iframes = document.querySelectorAll(
        "iframe.excalidraw__embeddable",
      );
      expect(iframes.length).toBe(2);
      const srcs = Array.from(iframes).map((el) => el.getAttribute("src"));
      expect(srcs).toContain(customUrl);
    });

    // Dynamically remove custom.example.com again
    rerender(
      <Excalidraw
        viewModeEnabled
        validateEmbeddable={{ allow: ["initial.example.com"] }}
      />,
    );

    await waitFor(() => {
      const iframes = document.querySelectorAll(
        "iframe.excalidraw__embeddable",
      );
      expect(iframes.length).toBe(1);
      expect(iframes[0].getAttribute("src")).toContain("youtube.com/embed/");
    });
  });

  it("supports dynamic whitelist updates via excalidrawAPI.setValidateEmbeddable and re-validates on link changes", async () => {
    let api!: ExcalidrawImperativeAPI;
    const customUrl = "https://portal.acme.dev/embed/1";

    await render(
      <Excalidraw
        viewModeEnabled
        onExcalidrawAPI={(a) => {
          if (a) {
            api = a;
          }
        }}
      />,
    );
    await waitFor(() => expect(api).toBeDefined());

    const embed = API.createElement({
      type: "embeddable",
      x: 20,
      y: 20,
      width: 120,
      height: 90,
    });
    API.setElements([{ ...embed, link: customUrl }]);

    // Initially blocked
    await waitFor(() => {
      expect(
        document.querySelectorAll("iframe.excalidraw__embeddable").length,
      ).toBe(0);
    });
    expect(api.getValidateEmbeddable()).toBeUndefined();

    // Allow via imperative API with regex/domain options
    const validator = {
      allow: [/^https:\/\/portal\.acme\.dev\//],
    };
    act(() => {
      api.setValidateEmbeddable(validator);
    });
    expect(api.getValidateEmbeddable()).toEqual(validator);

    await waitFor(() => {
      const iframes = document.querySelectorAll(
        "iframe.excalidraw__embeddable",
      );
      expect(iframes.length).toBe(1);
      expect(iframes[0].getAttribute("src")).toBe(customUrl);
    });

    // Updating the element's link to an unauthorized or dangerous URL re-validates and blocks it
    act(() => {
      api.updateScene({
        elements: [{ ...embed, link: `${"javascript"}:alert(1)` }],
      });
    });
    await waitFor(() => {
      expect(
        document.querySelectorAll("iframe.excalidraw__embeddable").length,
      ).toBe(0);
    });

    // Restoring a permitted link re-enables it
    act(() => {
      api.updateScene({
        elements: [{ ...embed, link: customUrl }],
      });
    });
    await waitFor(() => {
      expect(
        document.querySelectorAll("iframe.excalidraw__embeddable").length,
      ).toBe(1);
    });

    // Resetting validator to undefined restores default behavior and blocks customUrl
    act(() => {
      api.setValidateEmbeddable(undefined);
    });
    expect(api.getValidateEmbeddable()).toBeUndefined();
    await waitFor(() => {
      expect(
        document.querySelectorAll("iframe.excalidraw__embeddable").length,
      ).toBe(0);
    });
  });
});
