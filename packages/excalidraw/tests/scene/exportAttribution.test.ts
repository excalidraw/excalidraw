import { applyDarkModeFilter, THEME } from "@excalidraw/common";

import { actionCopyAsPng, actionCopyAsSvg } from "../../actions";
import { actionChangeExportWithAttribution } from "../../actions/actionExport";
import { getDefaultAppState } from "../../appState";
import { copyBlobToClipboardAsPng } from "../../clipboard";
import { exportScene } from "../../scene/export";
import {
  CENTER_WATERMARK_TEXT,
  CORNER_WATERMARK_OPACITY,
  EXPORT_ATTRIBUTION_LINK_TITLE,
  EXPORT_ATTRIBUTION_TEXT,
  EXPORT_WATERMARK_TEXT,
  getAttributionTrackingLabel,
  getExportAttributionUrl,
  layoutExportAttribution,
} from "../../scene/exportAttribution";
import { API } from "../helpers/api";

import type { AppState } from "../../types";

const rectangle = (x: number, y: number, width = 100, height = 100) =>
  API.createElement({ type: "rectangle", x, y, width, height });

const exportSvg = (
  elements: ReturnType<typeof rectangle>[],
  config: Parameters<typeof exportScene>[0]["config"] = {},
) =>
  exportScene({
    type: "svg",
    data: { elements, appState: getDefaultAppState(), files: {} },
    config,
  } as any) as unknown as Promise<SVGSVGElement>;

const exportCanvas = (
  elements: ReturnType<typeof rectangle>[],
  config: Parameters<typeof exportScene>[0]["config"] = {},
) =>
  exportScene({
    type: "canvas",
    data: { elements, appState: getDefaultAppState(), files: {} },
    config,
  } as any) as unknown as Promise<HTMLCanvasElement>;

const getBadge = (svg: SVGSVGElement) =>
  svg.querySelector<SVGAElement>("a.excalidraw-attribution");

const getBadgeText = (svg: SVGSVGElement) =>
  getBadge(svg)?.querySelector("text") ?? null;

const getFillTextCalls = (canvas: HTMLCanvasElement) =>
  (canvas.getContext("2d") as any)
    .__getEvents()
    .filter((event: any) => event.type === "fillText")
    .map((event: any) => event.props.text);

describe("export attribution badge", () => {
  it("is off by default in the npm package", async () => {
    expect(getDefaultAppState().exportWithAttribution).toBe(false);

    const svg = await exportSvg([rectangle(0, 0)]);
    expect(getBadge(svg)).toBeNull();
  });

  it("adds nothing to an empty canvas, in either style", async () => {
    for (const attributionStyle of ["corner", "center"] as const) {
      const svg = await exportSvg([], { attribution: true, attributionStyle });
      expect(svg.querySelector("a.excalidraw-attribution")).toBeNull();
      expect(
        svg.querySelector("a.excalidraw-attribution--center"),
      ).toBeNull();

      const canvas = await exportCanvas([], {
        attribution: true,
        attributionStyle,
      });
      const texts = getFillTextCalls(canvas);
      expect(texts).not.toContain(EXPORT_WATERMARK_TEXT);
      expect(texts).not.toContain(CENTER_WATERMARK_TEXT);
    }
  });

  it("reads Made with Excalidraw", () => {
    expect(EXPORT_WATERMARK_TEXT).toBe("Made with Excalidraw");
    expect(EXPORT_ATTRIBUTION_TEXT).toBe("excalidraw.com");
  });

  describe("svg", () => {
    it("is a link to excalidraw.com with an Open in Excalidraw tooltip", async () => {
      const svg = await exportSvg([rectangle(0, 0)], { attribution: true });

      const badge = getBadge(svg)!;
      expect(badge).not.toBeNull();
      expect(badge.getAttribute("href")).toBe(getExportAttributionUrl("svg"));
      expect(badge.getAttribute("href")).toContain("utm_content=svg");
      expect(badge.getAttribute("target")).toBe("_blank");
      expect(badge.getAttribute("rel")).toContain("noopener");
      expect(badge.querySelector("title")!.textContent).toBe(
        EXPORT_ATTRIBUTION_LINK_TITLE,
      );
      expect(getBadgeText(svg)!.textContent).toBe(EXPORT_WATERMARK_TEXT);
      expect(badge.querySelector("path")).not.toBeNull();
    });

    it("goes in an empty corner without growing the export", async () => {
      // shapes top-left and bottom-right leave the other two corners empty
      const elements = [rectangle(0, 0), rectangle(400, 200)];
      const without = await exportSvg(elements);
      const svg = await exportSvg(elements, { attribution: true });

      expect(svg.getAttribute("width")).toBe(without.getAttribute("width"));
      expect(svg.getAttribute("height")).toBe(without.getAttribute("height"));
      // bottom-right is taken, so the logo starts at the left padding
      const logo = getBadge(svg)!.querySelector("path")!;
      expect(logo.getAttribute("transform")).toMatch(/^translate\(10 /);
      expect(Number(getBadgeText(svg)!.getAttribute("y"))).toBeGreaterThan(200);
    });

    it("falls back to a strip below the drawing when no corner is free", async () => {
      const elements = [rectangle(0, 0, 200, 100)];
      const without = await exportSvg(elements);
      const svg = await exportSvg(elements, { attribution: true });

      const drawingBottom = Number(without.getAttribute("height"));
      expect(Number(svg.getAttribute("height"))).toBeGreaterThan(drawingBottom);
      expect(Number(getBadgeText(svg)!.getAttribute("y"))).toBeGreaterThan(
        drawingBottom,
      );
      // the viewBox and background grow with it
      expect(svg.getAttribute("viewBox")).toBe(
        `0 0 ${svg.getAttribute("width")} ${svg.getAttribute("height")}`,
      );
    });

    it("follows dark mode", async () => {
      const elements = [rectangle(0, 0)];
      const light = await exportSvg(elements, { attribution: true });
      const dark = await exportSvg(elements, {
        attribution: true,
        theme: THEME.DARK,
      });

      expect(getBadgeText(light)!.getAttribute("fill")).toBe("#6b6b75");
      expect(getBadgeText(dark)!.getAttribute("fill")).toBe(
        applyDarkModeFilter("#6b6b75"),
      );
    });

    it("is a faint, see-through watermark", async () => {
      const svg = await exportSvg([rectangle(0, 0)], { attribution: true });
      expect(getBadge(svg)!.getAttribute("opacity")).toBe(
        `${CORNER_WATERMARK_OPACITY}`,
      );
    });

    it("adds an outline only on transparent exports", async () => {
      const elements = [rectangle(0, 0)];
      const withBackground = await exportSvg(elements, { attribution: true });
      const transparent = await exportSvg(elements, {
        attribution: true,
        canvasBackgroundColor: false,
      });

      expect(getBadgeText(withBackground)!.getAttribute("stroke")).toBeNull();
      expect(getBadgeText(transparent)!.getAttribute("stroke")).not.toBeNull();
    });
  });

  describe("layout", () => {
    it("never covers an element", () => {
      // a shape in each corner: no corner is free, so it goes below
      const layout = layoutExportAttribution({
        width: 520,
        height: 320,
        exportPadding: 10,
        obstacles: [
          [10, 10, 110, 110],
          [410, 10, 510, 110],
          [10, 210, 110, 310],
          [410, 210, 510, 310],
        ],
      });
      expect(layout.placement).toBe("below");
      expect(layout.y).toBeGreaterThan(310);

      // an empty top-right corner is used before falling back
      const withFreeCorner = layoutExportAttribution({
        width: 520,
        height: 320,
        exportPadding: 10,
        obstacles: [
          [10, 10, 110, 110],
          [10, 210, 110, 310],
          [410, 210, 510, 310],
        ],
      });
      expect(withFreeCorner.placement).toBe("top-right");
      expect(withFreeCorner.height).toBe(320);
      // flush with the drawing's top-right edge
      expect(withFreeCorner.x + withFreeCorner.badgeWidth).toBe(510);
      expect(withFreeCorner.y).toBe(10);
    });
  });

  describe("canvas", () => {
    it("draws the badge only when requested", async () => {
      const elements = [rectangle(0, 0, 200, 100)];
      const without = await exportCanvas(elements);
      const canvas = await exportCanvas(elements, { attribution: true });

      expect(getFillTextCalls(without)).not.toContain(EXPORT_WATERMARK_TEXT);
      expect(getFillTextCalls(canvas)).toContain(EXPORT_WATERMARK_TEXT);
      // one rectangle fills every corner, so the badge goes below
      expect(canvas.height).toBeGreaterThan(without.height);
    });

    it("keeps the size when a corner is free", async () => {
      const elements = [rectangle(0, 0), rectangle(400, 200)];
      const without = await exportCanvas(elements);
      const canvas = await exportCanvas(elements, { attribution: true });

      expect(getFillTextCalls(canvas)).toContain(EXPORT_WATERMARK_TEXT);
      expect(canvas.width).toBe(without.width);
      expect(canvas.height).toBe(without.height);
    });
  });

  describe("center style", () => {
    const center = { attribution: true, attributionStyle: "center" as const };
    const getCenter = (svg: SVGSVGElement) =>
      svg.querySelector<SVGAElement>("a.excalidraw-attribution--center");

    it("draws a small faint Excalidraw behind the drawing instead of the corner badge", async () => {
      const elements = [rectangle(0, 0, 400, 200)];
      const without = await exportSvg(elements);
      const svg = await exportSvg(elements, center);

      const watermark = getCenter(svg)!;
      expect(watermark).not.toBeNull();
      expect(watermark.querySelector("text")!.textContent).toBe(
        CENTER_WATERMARK_TEXT,
      );
      // no corner badge, and the image keeps its size
      expect(svg.querySelectorAll("a.excalidraw-attribution")).toHaveLength(1);
      expect(svg.getAttribute("width")).toBe(without.getAttribute("width"));
      expect(svg.getAttribute("height")).toBe(without.getAttribute("height"));
      // centred
      const text = watermark.querySelector("text")!;
      expect(Number(text.getAttribute("x"))).toBe(
        Number(svg.getAttribute("width")) / 2,
      );
      expect(text.getAttribute("text-anchor")).toBe("middle");
      // small: at most a quarter of the drawing's width and a fifth of its
      // height (it used to fill 70% / 60%). The test environment measures
      // text narrower than a browser, so the height limit is the one that
      // applies here: 200 * 0.2 = 40, where the old size was 120.
      expect(parseFloat(text.getAttribute("font-size")!)).toBeLessThanOrEqual(
        200 * 0.2,
      );
    });

    it("sits behind the shapes and links to excalidraw.com", async () => {
      const svg = await exportSvg([rectangle(0, 0, 400, 200)], center);
      const watermark = getCenter(svg)!;
      const firstShape = svg.querySelector("g");

      expect(watermark.getAttribute("href")).toBe(
        getExportAttributionUrl("svg", "center"),
      );
      expect(watermark.getAttribute("href")).toContain("utm_term=center");
      // corner links stay as they were
      expect(getExportAttributionUrl("svg")).not.toContain("utm_term");
      expect(watermark.querySelector("title")!.textContent).toBe(
        EXPORT_ATTRIBUTION_LINK_TITLE,
      );
      // drawn before the shapes, so it's underneath them
      expect(
        watermark.compareDocumentPosition(firstShape!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("gets stronger from faint to strong, and a bit stronger on dark backgrounds", async () => {
      const elements = [rectangle(0, 0, 400, 200)];
      const opacity = async (config: Record<string, unknown>) =>
        Number(
          getCenter(
            await exportSvg(elements, { ...center, ...config }),
          )!.getAttribute("opacity"),
        );

      const faint = await opacity({});
      const medium = await opacity({ attributionStrength: "medium" });
      const strong = await opacity({ attributionStrength: "strong" });
      expect(faint).toBe(0.08);
      expect(medium).toBeGreaterThan(faint);
      expect(strong).toBeGreaterThan(medium);

      const darkFaint = await opacity({ theme: THEME.DARK });
      expect(darkFaint).toBeGreaterThan(faint);
    });

    it("is drawn on canvas exports too, without the corner badge", async () => {
      const canvas = await exportCanvas([rectangle(0, 0, 400, 200)], center);
      const texts = getFillTextCalls(canvas);

      expect(texts).toContain(CENTER_WATERMARK_TEXT);
      expect(texts).not.toContain(EXPORT_WATERMARK_TEXT);
    });
  });

  describe("tracking", () => {
    const suffix = (
      action: { trackEvent: any },
      exportWithAttribution: boolean,
      value?: unknown,
    ) =>
      action.trackEvent.getLabelSuffix(
        { exportWithAttribution } as AppState,
        value,
      );

    it("counts copies to the clipboard as exports", () => {
      expect((actionCopyAsPng.trackEvent as any).category).toBe("export");
      expect((actionCopyAsSvg.trackEvent as any).category).toBe("export");
    });

    it("records whether the badge was on, and its style", () => {
      expect(suffix(actionCopyAsPng, true)).toBe(
        "attribution:on | style:corner",
      );
      expect(suffix(actionCopyAsSvg, false)).toBe("attribution:off");
      expect(
        getAttributionTrackingLabel({
          exportWithAttribution: true,
          exportAttributionStyle: "center",
        }),
      ).toBe("attribution:on | style:center");
      expect(suffix(actionChangeExportWithAttribution, true, true)).toBe(
        "attribution:on",
      );
    });
  });

  describe("copy to clipboard", () => {
    const originalClipboard = Object.getOwnPropertyDescriptor(
      navigator,
      "clipboard",
    );
    let written: Record<string, Blob | Promise<Blob>>[] = [];
    let write: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      written = [];
      write = vi.fn(async (items: any[]) => {
        written.push(items[0].items);
      });
      Object.defineProperty(navigator, "clipboard", {
        value: { write },
        configurable: true,
      });
      vi.stubGlobal(
        "ClipboardItem",
        class {
          items: Record<string, Blob | Promise<Blob>>;
          constructor(items: Record<string, Blob | Promise<Blob>>) {
            this.items = items;
          }
        },
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      if (originalClipboard) {
        Object.defineProperty(navigator, "clipboard", originalClipboard);
      } else {
        delete (navigator as any).clipboard;
      }
    });

    // a PNG header (signature + IHDR) for a 1640 × 274 image
    const png = () => {
      const bytes = new Uint8Array(24);
      bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
      const view = new DataView(bytes.buffer);
      view.setUint32(16, 1640);
      view.setUint32(20, 274);
      return new Blob([bytes], { type: "image/png" });
    };

    const readBlob = (blob: Blob) =>
      new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsText(blob);
      });

    const createLink = () => ({
      href: getExportAttributionUrl("clipboard"),
      alt: "Diagram generated in Excalidraw",
      title: EXPORT_ATTRIBUTION_LINK_TITLE,
      scale: 2,
    });

    it("copies a linked version of the image when the badge is on", async () => {
      await copyBlobToClipboardAsPng(png(), createLink());

      expect(write).toHaveBeenCalledTimes(1);
      expect(Object.keys(written[0])).toEqual(["image/png", "text/html"]);
      const html = await readBlob(await written[0]["text/html"]);
      expect(html).toContain(
        'href="https://excalidraw.com/?utm_source=excalidraw&amp;utm_medium=export&amp;utm_content=clipboard"',
      );
      expect(html).toContain('title="Open in Excalidraw"');
      expect(html).toContain('alt="Diagram generated in Excalidraw"');
      // sized at 1x even when exported at 2x
      expect(html).toContain('width="820" height="137"');
      // no caption unless asked for
      expect(html).not.toContain("<br>");
    });

    it("adds a text link under the image when given a caption", async () => {
      await copyBlobToClipboardAsPng(png(), {
        ...createLink(),
        caption: EXPORT_WATERMARK_TEXT,
      });

      const html = await readBlob(await written[0]["text/html"]);
      // the image link and the text link go to the same place
      const links = html.match(/<a href="[^"]*"/g)!;
      expect(links).toHaveLength(2);
      expect(links[0]).toBe(links[1]);
      expect(html).toMatch(
        new RegExp(`<br><a [^>]*>${EXPORT_WATERMARK_TEXT}</a>$`),
      );
    });

    it("copies the image alone without a link", async () => {
      await copyBlobToClipboardAsPng(png());

      expect(write).toHaveBeenCalledTimes(1);
      expect(Object.keys(written[0])).toEqual(["image/png"]);
    });

    it("falls back to the image alone if the linked version is rejected", async () => {
      write.mockRejectedValueOnce(new Error("text/html not supported"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      await copyBlobToClipboardAsPng(png(), createLink());

      expect(write).toHaveBeenCalledTimes(2);
      // the rejected linked copy isn't recorded; the retry is the image alone
      expect(written).toHaveLength(1);
      expect(Object.keys(written[0])).toEqual(["image/png"]);
      warn.mockRestore();
    });
  });
});
