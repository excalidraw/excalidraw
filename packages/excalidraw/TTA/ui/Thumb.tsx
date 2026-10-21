import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { useUIAppState } from "../../context/ui-appState";
import { exportScene } from "../../scene/export";
import { skeletonsToElements } from "../core/convert";

import type { TTASkeleton } from "../core/types";

const MAX_CACHED = 64;
/** rendered SVGs by message id + theme (LRU by insertion order) */
const cache = new Map<string, SVGSVGElement>();

const render = async (
  skeletons: readonly TTASkeleton[],
  dark: boolean,
): Promise<SVGSVGElement | null> => {
  const elements = skeletonsToElements(skeletons);
  if (!elements.length) {
    return null;
  }
  return exportScene({
    type: "svg",
    data: { elements, files: null },
    config: {
      canvasBackgroundColor: false,
      theme: dark ? "dark" : "light",
      padding: 8,
      // inline SVG: the page's already-loaded fonts apply
      skipInliningFonts: true,
    },
  });
};

/**
 * Result thumbnail for a finished generation (never while streaming — the
 * canvas is the live preview). Inline SVG, scaled down to fit, never up.
 */
export const Thumb = ({
  cacheKey,
  skeletons,
  maxHeight,
  className,
}: {
  cacheKey: string;
  skeletons: readonly TTASkeleton[];
  maxHeight: number;
  className?: string;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const { theme } = useUIAppState();
  // render only once scrolled into (or near) view — a long chat list
  // shouldn't convert and export every preview up front
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );

  useEffect(() => {
    const host = ref.current;
    if (visible || !host) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    let cancelled = false;
    const key = `${cacheKey}:${theme}:${skeletons.length}`;
    (async () => {
      let svg = cache.get(key);
      if (svg) {
        cache.delete(key);
      } else {
        try {
          svg = (await render(skeletons, theme === "dark")) ?? undefined;
        } catch (error) {
          console.warn("[TTA] failed to render thumbnail", error);
        }
      }
      if (!svg) {
        return;
      }
      cache.set(key, svg);
      if (cache.size > MAX_CACHED) {
        cache.delete(cache.keys().next().value!);
      }
      const host = ref.current;
      if (cancelled || !host) {
        return;
      }
      const clone = svg.cloneNode(true) as SVGSVGElement;
      const width = parseFloat(clone.getAttribute("width") || "0") || 1;
      const height = parseFloat(clone.getAttribute("height") || "0") || 1;
      const scale = Math.min(
        1,
        (host.clientWidth || width) / width,
        maxHeight / height,
      );
      clone.style.width = `${width * scale}px`;
      clone.style.height = `${height * scale}px`;
      host.replaceChildren(clone);
    })();
    return () => {
      cancelled = true;
    };
  }, [cacheKey, skeletons, theme, maxHeight, visible]);

  return (
    <div
      ref={ref}
      className={clsx("tta-thumb", className)}
      style={{ minHeight: Math.min(maxHeight, 40) }}
    />
  );
};
