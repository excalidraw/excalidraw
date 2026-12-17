import React from "react";

import * as Element from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import type { Radians } from "@excalidraw/math";
import type { ExcalidrawElement } from "@excalidraw/element/types";

import { Excalidraw } from "../index";
import { getNormalizedZoom } from "../scene";
import * as StaticScene from "../renderer/staticScene";

import { API } from "./helpers/api";
import {
  act,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";

import type { Collaborator, SocketId } from "../types";

const { h } = window;

afterEach(() => {
  vi.restoreAllMocks();
});

/** `element` as an update from a collaborator has it: another object */
const moved = (element: ExcalidrawElement, dx: number) => ({
  ...element,
  x: element.x + dx,
  version: element.version + 1,
  versionNonce: element.versionNonce + 1,
});

describe("updateScene with animateTransforms", () => {
  const setup = async () => {
    const onChange = vi.fn();
    await render(
      <Excalidraw
        initialData={{
          elements: [API.createElement({ type: "rectangle", x: 10, y: 20 })],
        }}
        onChange={onChange}
      />,
    );
    onChange.mockClear();
    return { element: h.elements[0], onChange };
  };

  it("animates the move while reporting the final position immediately", async () => {
    const { element, onChange } = await setup();
    const rendering = vi.spyOn(StaticScene, "renderStaticScene");
    const before = h.app.ownerWindow.performance.now();

    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        captureUpdate: CaptureUpdateAction.NEVER,
        animateTransforms: true,
      }),
    );

    // the scene, and what the host is told, have it where it is
    expect(h.elements[0].x).toBe(50);
    expect(onChange.mock.lastCall![0][0].x).toBe(50);
    // and it is drawn from where it was
    expect(
      h.app.remoteTransforms
        .show(before, h.app.scene.getNonDeletedElementsMap())
        .offsets.get(element.id),
    ).toEqual({
      x: -40,
      y: 0,
    });
    expect(h.app.remoteTransforms.isAnimating(before)).toBe(true);
    await waitFor(() => expect(rendering).toHaveBeenCalled());
    expect(rendering.mock.lastCall![0].renderConfig.remoteTransforms).toBe(
      h.app.remoteTransforms,
    );
    // until it got there, when drawing it again and again stops
    expect(
      h.app.remoteTransforms.show(
        h.app.ownerWindow.performance.now() + 1000,
        h.app.scene.getNonDeletedElementsMap(),
      ).offsets.size,
    ).toBe(0);
    await waitFor(() =>
      expect(
        h.app.remoteTransforms.isAnimating(h.app.ownerWindow.performance.now()),
      ).toBe(false),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    const drawn = rendering.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rendering.mock.calls.length).toBe(drawn);
  });

  it("draws a resized element on its way, between the sizes", async () => {
    mockBoundingClientRect();
    const { element } = await setup();
    // when the step arrives and the time of the frame being drawn: the
    // test's own, so that it doesn't matter how long anything takes
    const ARRIVAL = 5000;
    let frame = ARRIVAL;
    const { ownerDocument } = h.app;
    Object.defineProperty(ownerDocument, "timeline", {
      configurable: true,
      get: () => ({ currentTime: frame }),
    });
    let duration = 0;
    const update = h.app.remoteTransforms.update.bind(h.app.remoteTransforms);
    vi.spyOn(h.app.remoteTransforms, "update").mockImplementation(
      (prev, next) => {
        duration = update(prev, next, ARRIVAL)!;
        return duration;
      },
    );
    try {
      const renderElement = vi.spyOn(Element, "renderElement");
      const widthDrawn = () =>
        renderElement.mock.calls.findLast(
          ([drawn]) => drawn.id === element.id,
        )?.[0].width;

      act(() =>
        h.app.api.updateScene({
          elements: [{ ...moved(element, 0), width: element.width + 40 }],
          captureUpdate: CaptureUpdateAction.NEVER,
          animateTransforms: true,
        }),
      );
      // the scene has it as it is
      expect(h.elements[0].width).toBe(element.width + 40);
      expect(duration).toBeGreaterThan(0);

      // a frame halfway there
      frame = ARRIVAL + duration / 2;
      renderElement.mockClear();
      await waitFor(() =>
        expect(widthDrawn()).toBeCloseTo(element.width + 20, 6),
      );

      // and one when it got there
      frame = ARRIVAL + duration;
      renderElement.mockClear();
      await waitFor(() => expect(widthDrawn()).toBe(element.width + 40));
    } finally {
      delete (ownerDocument as { timeline?: unknown }).timeline;
      restoreOriginalGetBoundingClientRect();
    }
  });

  it.each([true, false])(
    "only pairs the sender's held cursor when its ID is supplied (%s)",
    async (withId) => {
      const { element } = await setup();
      const sender = "sender" as SocketId;
      const nearby = "nearby" as SocketId;
      const collaborators = new Map<SocketId, Collaborator>([
        [sender, {}],
        [nearby, { selectedElementIds: { [element.id]: true } }],
      ]);
      act(() => h.app.api.updateScene({ collaborators }));
      const clock = vi.spyOn(h.app.ownerWindow.performance, "now");
      const step = (x: number, t: number) => {
        clock.mockReturnValue(t);
        act(() => {
          for (const id of [nearby, sender]) {
            // Only the other collaborator is close to the element and has it selected.
            const pointer = {
              x,
              y: id === sender ? 2000 : element.y,
              tool: "pointer" as const,
            };
            h.app.api.updateCollaboratorPointer(id, {
              pointer,
              button: "down",
              withScene: true,
              samples: [{ t, x, y: pointer.y }],
            });
          }
          if (x !== element.x) {
            h.app.api.updateScene({
              elements: [moved(h.elements[0], x - h.elements[0].x)],
              captureUpdate: CaptureUpdateAction.NEVER,
              animateTransforms: withId ? { collaboratorId: sender } : true,
            });
          }
        });
      };

      step(element.x, 1000);
      h.app.remoteCursors.frame(1000);
      // Both updates arrive before the next paint.
      step(element.x + 60, 1033);
      step(element.x + 120, 1066);
      const time = 1075;
      const { cursors } = h.app.remoteCursors.frame(time);
      const { offsets } = h.app.remoteTransforms.show(
        time,
        h.app.scene.getNonDeletedElementsMap(),
      );
      const shownX = h.elements[0].x + offsets.get(element.id)!.x;
      expect(shownX).toBeLessThan(h.elements[0].x);
      expect(cursors.get(nearby)!.x).toBe(h.elements[0].x);
      expect(cursors.get(sender)!.x).toBeCloseTo(
        withId ? shownX : h.elements[0].x,
      );
    },
  );

  it("shows the final position immediately by default", async () => {
    const { element } = await setup();

    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        captureUpdate: CaptureUpdateAction.NEVER,
      }),
    );

    expect(h.elements[0].x).toBe(50);
    expect(
      h.app.remoteTransforms.show(
        h.app.ownerWindow.performance.now(),
        h.app.scene.getNonDeletedElementsMap(),
      ).offsets.size,
    ).toBe(0);
  });

  it("keeps an unrelated remote transform running across a plain scene update", async () => {
    const { element } = await setup();
    const other = API.createElement({ type: "rectangle", x: 200, y: 20 });
    act(() => h.app.api.updateScene({ elements: [element, other] }));
    const before = h.app.ownerWindow.performance.now();
    act(() =>
      h.app.api.updateScene({
        elements: h.elements.map((el) => moved(el, 40)),
        animateTransforms: true,
      }),
    );
    act(() =>
      h.app.api.updateScene({
        elements: [h.elements[0], moved(h.elements[1], 10)],
      }),
    );

    const map = h.app.scene.getNonDeletedElementsMap();
    const { offsets } = h.app.remoteTransforms.show(before, map);
    expect(offsets.get(element.id)).toEqual({ x: -40, y: 0 });
    expect(offsets.has(other.id)).toBe(false);
  });

  it("never draws a previous target over a non-animated scene replacement", async () => {
    const { element } = await setup();
    const before = h.app.ownerWindow.performance.now();
    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        animateTransforms: true,
      }),
    );
    act(() => h.app.api.updateScene({ elements: [{ ...element, x: 200 }] }));
    const map = h.app.scene.getNonDeletedElementsMap();
    expect(h.elements[0].x).toBe(200);
    expect(h.app.remoteTransforms.show(before, map).offsets.size).toBe(0);
    expect(h.app.remoteTransforms.isAnimating(before)).toBe(false);
  });

  it.each([true, false])(
    "keeps frame names and iframes aligned when React commits before the frame (%s)",
    async (commitFirst) => {
      mockBoundingClientRect({ width: 1200, height: 900 });
      await render(<Excalidraw />);
      const { api, ownerDocument, ownerWindow, remoteTransforms } = h.app;
      const frame = API.createElement({
        type: "frame",
        x: 100,
        y: 120,
        width: 200,
        height: 120,
      });
      const embed = API.createElement({
        type: "iframe",
        x: 350,
        y: 120,
        width: 200,
        height: 120,
      });
      act(() => {
        api.updateScene({
          elements: [frame, embed],
          appState: { zoom: { value: getNormalizedZoom(2) } },
        });
        api.setElementRenderOverrides(
          new Map([
            [frame.id, { offset: { x: 5, y: 3 } }],
            [embed.id, { offset: { x: 5, y: 3 } }],
          ]),
        );
      });
      const title =
        ownerDocument.querySelector<HTMLElement>(".exc-frame-name")!;
      // A long title is constrained by the frame's animated max-width.
      vi.spyOn(title, "getBoundingClientRect").mockImplementation(
        () =>
          new ownerWindow.DOMRect(0, 0, parseFloat(title.style.maxWidth), 20),
      );
      const titleWidth = () =>
        h.app.frameNameBoundsCache.get(API.getElement(frame))?.width;
      const container = ownerDocument.querySelector<HTMLElement>(
        ".excalidraw__embeddable-container",
      )!;
      const inner = container.querySelector<HTMLElement>(
        ".excalidraw__embeddable-container__inner",
      )!;
      const initialBottom = parseFloat(title.style.bottom);
      const time = { currentTime: 1000 };
      Object.defineProperty(ownerDocument, "timeline", {
        configurable: true,
        value: time,
      });
      const clock = vi
        .spyOn(ownerWindow.performance, "now")
        .mockReturnValue(1000);
      const update = vi.spyOn(remoteTransforms, "update");
      const draw = vi.spyOn(Element, "renderElement");
      const check = (part: number) => {
        const dx = part * 40;
        expect(parseFloat(title.style.left)).toBeCloseTo((105 + dx) * 2);
        expect(parseFloat(title.style.bottom)).toBeCloseTo(
          initialBottom - part * 40,
        );
        expect(title.style.maxWidth).toBe(`${400 + part * 80}px`);
        expect(container.style.transform).toBe(
          `translate(${(355 + dx) * 2}px, ${246 + part * 40}px) scale(2)`,
        );
        expect(inner.style.width).toBe(`${200 + part * 40}px`);
        expect(inner.style.height).toBe(`${120 + part * 20}px`);
        expect(inner.style.transform).toBe(`rotate(${part}rad)`);
        const rendered = draw.mock.calls.findLast(
          ([el]) => el.id === frame.id,
        )!;
        expect(rendered[0].x + rendered[7]!.offset.x).toBeCloseTo(105 + dx);
      };
      try {
        const step = () =>
          api.updateScene({
            elements: h.elements.map((el) => ({
              ...moved(el, 40),
              y: el.y + 20,
              width: el.width + 40,
              height: el.height + 20,
              angle: (el.type === "iframe" ? 1 : 0) as Radians,
            })),
            animateTransforms: true,
          });
        const halfway = () => {
          time.currentTime += update.mock.results[0].value / 2;
          vi.advanceTimersToNextFrame();
          check(0.5);
        };
        vi.useFakeTimers({
          toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
        });
        if (commitFirst) {
          act(step);
          act(halfway);
        } else {
          act(() => {
            step();
            halfway();
          });
          check(0.5);
        }
        expect(titleWidth()).toBe(220);
        // The interactive canvas can retire the glide before the next
        // static paint if the tab was paused.
        time.currentTime = 1300;
        remoteTransforms.show(
          time.currentTime,
          h.app.scene.getNonDeletedElementsMap(),
        );
        act(() => vi.advanceTimersToNextFrame());
        check(1);
        expect(titleWidth()).toBe(240);
      } finally {
        vi.useRealTimers();
        clock.mockRestore();
        delete (ownerDocument as { timeline?: unknown }).timeline;
        restoreOriginalGetBoundingClientRect();
      }
    },
  );

  it("keeps a frame title clickable after a hover while it is hidden offscreen", async () => {
    mockBoundingClientRect({ width: 1200, height: 900 });
    try {
      await render(<Excalidraw />);
      const { api, ownerDocument, ownerWindow, remoteTransforms } = h.app;
      const frame = API.createElement({
        type: "frame",
        x: 100,
        y: 120,
        width: 200,
        height: 120,
      });
      API.setElements([frame]);
      const clock = vi
        .spyOn(ownerWindow.performance, "now")
        .mockReturnValue(1000);
      act(() =>
        api.updateScene({
          elements: [moved(frame, 2000)],
          animateTransforms: true,
        }),
      );
      clock.mockReturnValue(1200);
      remoteTransforms.renderOverlays(1200);
      const title =
        ownerDocument.querySelector<HTMLElement>(".exc-frame-name")!;
      expect(title.style.display).toBe("none");
      vi.spyOn(title, "getBoundingClientRect").mockImplementation(() =>
        title.style.display === "none"
          ? new ownerWindow.DOMRect()
          : new ownerWindow.DOMRect(0, 0, 100, 20),
      );
      const target = API.getElement(frame);
      // Hover tests every title, including the hidden one. Panning changes
      // neither the frame's version nor the zoom.
      h.app.hitElement(50, 50, target, false);
      act(() => api.updateScene({ appState: { scrollX: -2000 } }));
      expect(title.style.display).toBe("block");
      expect(
        h.app.hitElement(target.x + 50, target.y - 15, target, false),
      ).toBe(true);
    } finally {
      restoreOriginalGetBoundingClientRect();
    }
  });

  it("draws an element gliding out of view until it leaves the viewport", async () => {
    mockBoundingClientRect();
    const { element } = await setup();
    const { ownerDocument, ownerWindow } = h.app;
    let frame = ownerWindow.performance.now();
    Object.defineProperty(ownerDocument, "timeline", {
      configurable: true,
      get: () => ({ currentTime: frame }),
    });
    try {
      const renderElement = vi.spyOn(Element, "renderElement");
      const drawn = () =>
        renderElement.mock.calls.some(([drawn]) => drawn.id === element.id);
      act(() =>
        h.app.api.updateScene({
          elements: [moved(element, 10000)],
          captureUpdate: CaptureUpdateAction.NEVER,
          animateTransforms: true,
        }),
      );
      expect(h.app.visibleElements).toEqual([]);
      renderElement.mockClear();
      await waitFor(() => expect(drawn()).toBe(true));
      const renderScene = vi.spyOn(StaticScene, "renderStaticScene");
      frame += 1000;
      renderElement.mockClear();
      await waitFor(() => expect(renderScene).toHaveBeenCalled());
      expect(drawn()).toBe(false);
    } finally {
      delete (ownerDocument as { timeline?: unknown }).timeline;
      restoreOriginalGetBoundingClientRect();
    }
  });

  it("stops an active glide on scene reset", async () => {
    const { element } = await setup();
    const before = h.app.ownerWindow.performance.now();
    act(() =>
      h.app.api.updateScene({
        elements: [moved(element, 40)],
        captureUpdate: CaptureUpdateAction.NEVER,
        animateTransforms: true,
      }),
    );
    expect(
      h.app.remoteTransforms.show(
        before,
        h.app.scene.getNonDeletedElementsMap(),
      ).offsets.size,
    ).toBe(1);

    act(() => h.app.api.resetScene());

    expect(
      h.app.remoteTransforms.show(
        before,
        h.app.scene.getNonDeletedElementsMap(),
      ).offsets.size,
    ).toBe(0);
  });
});
