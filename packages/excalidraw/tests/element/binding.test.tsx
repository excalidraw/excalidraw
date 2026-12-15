import { vi } from "vitest";

import {
  ARROW_TYPE,
  BIND_MODE_TIMEOUT,
  KEYS,
  ROUNDNESS,
  arrayToMap,
  DEFAULT_ZOOM,
  setFeatureFlag,
} from "@excalidraw/common";

import { lineSegment, pointDistance, pointFrom } from "@excalidraw/math";

import {
  BoundElement,
  bindBindingElement,
  bindBindingElementToFixedPoint,
  calculateFixedPointForElbowArrowBinding,
  distanceToBindingShape,
  getBindingGap,
  getBindingGroupId,
  getGlobalFixedPointForBindableElement,
  getBindingShape,
  intersectElementWithLineSegment,
  isPointInBindingShape,
  updateBoundElements,
  Scene,
  convertToExcalidrawElements,
  getAllMidpoints,
  getTransformHandles,
} from "@excalidraw/element";

import type { GlobalPoint, LocalPoint, Radians } from "@excalidraw/math";

import type { RenderEnvironment } from "@excalidraw/element";

import type {
  ExcalidrawArrowElement,
  ExcalidrawBindableElement,
  ExcalidrawElbowArrowElement,
  ExcalidrawLinearElement,
  ExcalidrawTextElement,
  FixedPointBinding,
  NonDeleted,
} from "@excalidraw/element/types";

import { actionWrapTextInContainer } from "../../actions/actionBoundText";
import { actionChangeArrowType } from "../../actions/actionProperties";

import { Excalidraw, isLinearElement } from "../../index";

import { API } from "../helpers/api";
import { UI, Pointer, Keyboard } from "../helpers/ui";
import { act, fireEvent, render } from "../test-utils";

import { defaultLang, setLanguage } from "../../i18n";

import { getTextEditor, TEXT_EDITOR_SELECTOR } from "../queries/dom";

const { h } = window;

const mouse = new Pointer("mouse");

describe("binding for simple arrows", () => {
  describe("when both endpoints are bound inside the same element", () => {
    beforeEach(async () => {
      mouse.reset();

      await act(() => {
        return setLanguage(defaultLang);
      });
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    it("should create an `inside` binding", () => {
      // Create a rectangle
      UI.clickTool("rectangle");
      mouse.reset();
      mouse.downAt(100, 100);
      mouse.moveTo(200, 200);
      mouse.up();

      const rect = API.getSelectedElement();

      // Draw arrow with endpoint inside the filled rectangle
      UI.clickTool("arrow");
      mouse.downAt(110, 110);
      mouse.moveTo(160, 160);
      mouse.up();

      const arrow = API.getSelectedElement() as ExcalidrawLinearElement;
      expect(arrow.x).toBe(110);
      expect(arrow.y).toBe(110);

      // Should bind to the rectangle since endpoint is inside
      expect(arrow.startBinding?.elementId).toBe(rect.id);
      expect(arrow.endBinding?.elementId).toBe(rect.id);

      const startBinding = arrow.startBinding as FixedPointBinding;
      expect(startBinding.fixedPoint[0]).toBeGreaterThanOrEqual(0);
      expect(startBinding.fixedPoint[0]).toBeLessThanOrEqual(1);
      expect(startBinding.fixedPoint[1]).toBeGreaterThanOrEqual(0);
      expect(startBinding.fixedPoint[1]).toBeLessThanOrEqual(1);
      expect(startBinding.mode).toBe("inside");

      const endBinding = arrow.endBinding as FixedPointBinding;
      expect(endBinding.fixedPoint[0]).toBeGreaterThanOrEqual(0);
      expect(endBinding.fixedPoint[0]).toBeLessThanOrEqual(1);
      expect(endBinding.fixedPoint[1]).toBeGreaterThanOrEqual(0);
      expect(endBinding.fixedPoint[1]).toBeLessThanOrEqual(1);
      expect(endBinding.mode).toBe("inside");

      // Move the bindable
      mouse.downAt(100, 150);
      mouse.moveTo(280, 110);
      mouse.up();

      // Check if the arrow moved
      expect(arrow.x).toBe(290);
      expect(arrow.y).toBe(70);

      // Restore bindable
      mouse.reset();
      mouse.downAt(280, 110);
      mouse.moveTo(130, 110);
      mouse.up();

      // Move the start point of the arrow to check if
      // the behavior remains the same for old arrows
      mouse.reset();
      mouse.downAt(110, 110);
      mouse.moveTo(120, 120);
      mouse.up();

      // Move the bindable again
      mouse.reset();
      mouse.downAt(130, 110);
      mouse.moveTo(280, 110);
      mouse.up();

      // Check if the arrow moved
      expect(arrow.x).toBe(290);
      expect(arrow.y).toBe(70);
    });

    it("3+ point arrow should be dragged along with the bindable", () => {
      // Create two rectangles as binding targets
      const rectLeft = API.createElement({
        type: "rectangle",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      });

      const rectRight = API.createElement({
        type: "rectangle",
        x: 300,
        y: 0,
        width: 100,
        height: 100,
      });

      // Create a non-elbowed arrow with inner points bound to different elements
      const arrow = API.createElement({
        type: "arrow",
        x: 100,
        y: 50,
        width: 200,
        height: 0,
        points: [
          pointFrom(0, 0), // start point
          pointFrom(50, -20), // first inner point
          pointFrom(150, 20), // second inner point
          pointFrom(200, 0), // end point
        ],
        startBinding: {
          elementId: rectLeft.id,
          fixedPoint: [0.5, 0.5],
          mode: "orbit",
        },
        endBinding: {
          elementId: rectRight.id,
          fixedPoint: [0.5, 0.5],
          mode: "orbit",
        },
      });

      API.setElements([rectLeft, rectRight, arrow]);

      // Store original inner point positions
      const originalInnerPoint1 = [...arrow.points[1]];
      const originalInnerPoint2 = [...arrow.points[2]];

      // Move the right rectangle down by 50 pixels
      mouse.reset();
      mouse.downAt(350, 50); // Click on the right rectangle
      mouse.moveTo(350, 100); // Move it down
      mouse.up();

      // Verify that inner points did NOT move when bound to different elements
      // The arrow should NOT translate inner points proportionally when only one end moves
      expect(arrow.points[1][0]).toBe(originalInnerPoint1[0]);
      expect(arrow.points[1][1]).toBe(originalInnerPoint1[1]);
      expect(arrow.points[2][0]).toBe(originalInnerPoint2[0]);
      expect(arrow.points[2][1]).toBe(originalInnerPoint2[1]);
    });
  });

  describe("self-binding (both ends to the same element) single-click finalize", () => {
    // rect spans x:200..400, y:200..400; orbit ring is ~15px outside the outline
    const INSIDE: [number, number] = [250, 250];
    const ORBIT_LEFT: [number, number] = [187, 300];
    const ORBIT_RIGHT: [number, number] = [413, 300];
    const MIDDLE: [number, number] = [550, 100];

    beforeEach(async () => {
      mouse.reset();
      await act(() => setLanguage(defaultLang));
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      UI.createElement("rectangle", {
        x: 200,
        y: 200,
        width: 200,
        height: 200,
      });
    });

    const drawSelfArrow = (start: [number, number], end: [number, number]) => {
      UI.clickTool("arrow");
      mouse.reset();
      mouse.clickAt(...start);
      mouse.moveTo(...MIDDLE);
      mouse.clickAt(...MIDDLE); // commit a middle point so it's a multi-point arrow
      mouse.moveTo(...end);
      mouse.clickAt(...end); // single click at the end
    };

    it("orbit -> orbit finalizes on a single click", () => {
      drawSelfArrow(ORBIT_LEFT, ORBIT_RIGHT);

      const arrow = h.elements[h.elements.length - 1] as ExcalidrawArrowElement;
      expect(h.state.multiElement).toBe(null);
      expect(h.state.activeTool.type).toBe("selection");
      expect(arrow.startBinding?.elementId).toBe(arrow.endBinding?.elementId);
      expect(arrow.endBinding?.elementId).not.toBe(undefined);
    });

    it("inside -> orbit finalizes on a single click", () => {
      drawSelfArrow(INSIDE, ORBIT_RIGHT);

      const arrow = h.elements[h.elements.length - 1] as ExcalidrawArrowElement;
      expect(h.state.multiElement).toBe(null);
      expect(h.state.activeTool.type).toBe("selection");
      expect(arrow.startBinding?.elementId).toBe(arrow.endBinding?.elementId);
      expect(arrow.endBinding?.elementId).not.toBe(undefined);
    });

    it("inside -> inside stays in multi-point mode when the pointer moves on", () => {
      const end: [number, number] = [INSIDE[0] + 50, INSIDE[1] + 50];
      drawSelfArrow(INSIDE, end);
      // nudge within the commit zone of the point just placed
      mouse.moveTo(end[0] + 2, end[1] + 1);

      expect(h.state.multiElement).not.toBe(null);
      expect(h.state.activeTool.type).toBe("arrow");
      expect(h.state.multiElement!.points.length).toBe(3);
    });

    it("bend point inside a shape the arrow doesn't start on stays in multi-point mode when the pointer moves on", () => {
      UI.clickTool("arrow");
      mouse.reset();
      mouse.clickAt(...MIDDLE);
      mouse.moveTo(...INSIDE);
      mouse.clickAt(...INSIDE);
      mouse.moveTo(INSIDE[0] + 2, INSIDE[1] + 1);

      expect(h.state.multiElement).not.toBe(null);
      expect(h.state.activeTool.type).toBe("arrow");
      expect(h.state.multiElement!.points.length).toBe(2);
    });
  });

  describe("binding to frames", () => {
    // frame spans x:200..600, y:200..600, child rect x:300..400, y:300..400
    beforeEach(async () => {
      mouse.reset();
      await act(() => setLanguage(defaultLang));
      await render(<Excalidraw handleKeyboardGlobally={true} />);

      const frame = API.createElement({
        id: "frame",
        type: "frame",
        x: 200,
        y: 200,
        width: 400,
        height: 400,
      });
      const child = API.createElement({
        id: "child",
        type: "rectangle",
        x: 300,
        y: 300,
        width: 100,
        height: 100,
        frameId: frame.id,
      });
      API.setElements([frame, child]);
    });

    const drawArrow = (end: [number, number]) => {
      UI.clickTool("arrow");
      mouse.reset();
      mouse.downAt(50, 50);
      mouse.moveTo(end[0] - 10, end[1] - 10);
      mouse.moveTo(...end);
      mouse.up();

      return h.elements[h.elements.length - 1] as ExcalidrawArrowElement;
    };

    it("doesn't bind an arrow ending in the frame's empty interior", () => {
      const arrow = drawArrow([500, 500]);

      expect(arrow.endBinding).toBe(null);
    });

    it("binds an arrow ending on a frame child to the child", () => {
      const arrow = drawArrow([350, 350]);

      expect(arrow.endBinding?.elementId).toBe("child");
    });

    it("binds an arrow ending just outside the frame to the frame", () => {
      const arrow = drawArrow([500, 610]);

      expect(arrow.endBinding?.elementId).toBe("frame");
      expect(arrow.endBinding?.mode).toBe("orbit");
    });

    it("keeps an elbow arrow drawn inside the frame where it was drawn", () => {
      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");
      mouse.reset();
      mouse.downAt(250, 250);
      mouse.moveTo(400, 450);
      mouse.moveTo(550, 550);
      mouse.up();

      const arrow = h.elements[h.elements.length - 1] as ExcalidrawArrowElement;
      expect(arrow.elbowed).toBe(true);
      // no self-orbit binding to the frame, which would route the arrow
      // around the frame's outside
      expect(arrow.startBinding).toBe(null);
      expect(arrow.endBinding).toBe(null);
      expect(arrow.frameId).toBe("frame");
      expect([arrow.x, arrow.y]).toEqual([250, 250]);
      expect(arrow.points[arrow.points.length - 1]).toEqual([300, 300]);
    });
  });

  describe("binding to grouped elements", () => {
    // grouped rects x:300..400 and x:450..550, y:300..400
    beforeEach(async () => {
      mouse.reset();
      await act(() => setLanguage(defaultLang));
      await render(<Excalidraw handleKeyboardGlobally={true} />);

      API.setElements([
        API.createElement({
          id: "grouped",
          type: "rectangle",
          x: 300,
          y: 300,
          width: 100,
          height: 100,
          groupIds: ["group"],
        }),
        API.createElement({
          id: "sibling",
          type: "rectangle",
          x: 450,
          y: 300,
          width: 100,
          height: 100,
          groupIds: ["group"],
        }),
      ]);
    });

    const drawArrow = (
      start: [number, number],
      end: [number, number],
      { alt = false, elbow = false } = {},
    ) => {
      UI.clickTool("arrow");
      if (elbow) {
        UI.clickOnTestId("elbow-arrow");
      }
      mouse.reset();
      Keyboard.withModifierKeys({ alt }, () => {
        mouse.downAt(...start);
        mouse.moveTo(end[0] - 10, end[1] - 10);
        mouse.moveTo(...end);
        mouse.up();
      });

      return h.elements[h.elements.length - 1] as ExcalidrawArrowElement;
    };

    const getEnd = (arrow: ExcalidrawArrowElement, index = -1) => {
      const point = arrow.points.at(index)!;
      return pointFrom<GlobalPoint>(arrow.x + point[0], arrow.y + point[1]);
    };

    /** what an arrow in no group binds to by one of the grouped elements */
    const getGroupShape = () => {
      const member = h.elements.find(
        (el) => !el.isDeleted && el.groupIds.includes("group"),
      ) as ExcalidrawBindableElement;
      return getBindingShape(member, h.scene.getNonDeletedElementsMap(), {
        groupIds: [],
      });
    };

    /** how far the point is from the outline of the grouped elements */
    const distanceToGroup = (point: GlobalPoint) =>
      distanceToBindingShape(
        getGroupShape(),
        h.scene.getNonDeletedElementsMap(),
        point,
      );

    const isInGroup = (point: GlobalPoint) =>
      isPointInBindingShape(
        point,
        getGroupShape(),
        h.scene.getNonDeletedElementsMap(),
      );

    it("orbit binds an arrow ending next to a grouped element to the group", () => {
      const arrow = drawArrow([50, 50], [350, 295]);

      expect(arrow.endBinding?.elementId).toBe("grouped");
      expect(arrow.endBinding?.mode).toBe("orbit");
      // on the group's outline, the binding gap off it
      const end = getEnd(arrow);
      expect(isInGroup(end)).toBe(false);
      expect(distanceToGroup(end)).toBeCloseTo(
        getBindingGap(h.elements[0] as ExcalidrawBindableElement),
        0,
      );
    });

    it("binds an arrow ending on a grouped element inside, as on any element", () => {
      const arrow = drawArrow([50, 50], [350, 350]);

      expect(arrow.endBinding?.elementId).toBe("grouped");
      expect(arrow.endBinding?.mode).toBe("inside");
    });

    it("binds to the element of the group the arrow ends at", () => {
      const arrow = drawArrow([500, 50], [500, 295]);

      expect(arrow.endBinding?.elementId).toBe("sibling");
      expect(arrow.endBinding?.mode).toBe("orbit");
    });

    it("keeps an arrow snapped next to the group where it was on release", () => {
      // the sibling behind the grouped element, past it: aimed at the middle
      // of its way through both, the arrow is bound by the sibling
      const sibling = h.elements.find((el) => el.id === "sibling")!;
      h.scene.mutateElement(sibling, {
        x: 340,
        y: 200,
        width: 600,
        height: 600,
      });

      UI.clickTool("arrow");
      mouse.reset();
      mouse.downAt(100, 200);
      mouse.moveTo(285, 340);
      mouse.moveTo(295, 350);
      const arrow = h.elements.at(-1) as ExcalidrawArrowElement;
      const endWhileDragged = getEnd(arrow);
      mouse.up();

      expect(arrow.endBinding?.elementId).toBe("sibling");
      expect(arrow.endBinding?.mode).toBe("orbit");
      const end = getEnd(arrow);
      expect(pointDistance(end, endWhileDragged)).toBeCloseTo(0, 0);
      // on the line from the start to the bind point
      const start = getEnd(arrow, 0);
      const elementsMap = h.scene.getNonDeletedElementsMap();
      const focus = getGlobalFixedPointForBindableElement(
        arrow.endBinding!.fixedPoint,
        elementsMap.get("sibling") as ExcalidrawBindableElement,
        elementsMap,
      );
      const cross =
        (end[0] - start[0]) * (focus[1] - start[1]) -
        (end[1] - start[1]) * (focus[0] - start[0]);
      expect(cross / pointDistance(start, focus)).toBeCloseTo(0, 0);
      expect(distanceToGroup(end)).toBeCloseTo(
        getBindingGap(h.elements[0] as ExcalidrawBindableElement),
        0,
      );
    });

    it("binds an arrow ending on a grouped element inside with Alt held", () => {
      const arrow = drawArrow([50, 50], [350, 350], { alt: true });

      expect(arrow.endBinding?.elementId).toBe("grouped");
      expect(arrow.endBinding?.mode).toBe("inside");
    });

    it("binds an arrow starting on a grouped element inside with Alt held", () => {
      const arrow = drawArrow([350, 350], [50, 50], { alt: true });

      expect(arrow.startBinding?.elementId).toBe("grouped");
      expect(arrow.startBinding?.mode).toBe("inside");
    });

    it("binds an arrow between elements of a group inside, as in one element", () => {
      const arrow = drawArrow([350, 350], [500, 350]);

      expect(arrow.startBinding?.elementId).toBe("grouped");
      expect(arrow.startBinding?.mode).toBe("inside");
      expect(arrow.endBinding?.elementId).toBe("sibling");
      expect(arrow.endBinding?.mode).toBe("inside");
    });

    // an arrow from (600, 600) bound to (390, 350), in the grouped element
    const addArrowBoundToGroup = () => {
      const arrow = API.createElement({
        type: "arrow",
        x: 600,
        y: 600,
        width: 100,
        height: 100,
        points: [pointFrom(0, 0), pointFrom(-100, -100)],
      }) as NonDeleted<ExcalidrawArrowElement>;
      API.setElements([...h.elements, arrow]);
      const grouped = h.elements.find(
        (el) => el.id === "grouped",
      ) as NonDeleted<ExcalidrawBindableElement>;
      bindBindingElementToFixedPoint(
        arrow,
        grouped,
        "end",
        [0.9, 0.5],
        h.scene,
      );
      updateBoundElements(grouped, h.scene);

      return arrow;
    };

    it("ends an arrow coming between apart elements of a group next to one", () => {
      // no point sees all of the outline of elements apart from each other,
      // but arrows end on it all the same, not out in the space between them
      const arrow = addArrowBoundToGroup();
      const gap = getBindingGap(h.elements[0] as ExcalidrawBindableElement);

      // its line comes in between them, to the grouped element's right side
      const end = getEnd(arrow);
      expect(end[0]).toBeCloseTo(400 + gap, 0);
      expect(end[1]).toBeGreaterThan(300);
      expect(end[1]).toBeLessThan(400);
      expect(distanceToGroup(end)).toBeCloseTo(gap, 0);
    });

    it("ends an arrow on the element of the group in its way", () => {
      const arrow = addArrowBoundToGroup();
      const grouped = h.elements.find(
        (el) => el.id === "grouped",
      ) as NonDeleted<ExcalidrawBindableElement>;
      const gap = getBindingGap(grouped);
      // from the right, with the sibling between it and the grouped element
      h.scene.mutateElement(arrow, {
        x: 800,
        y: 350,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(-400, 0)],
      });
      updateBoundElements(grouped, h.scene);

      expect(arrow.endBinding?.elementId).toBe("grouped");
      const end = getEnd(arrow);
      expect(end[0]).toBeCloseTo(550 + gap, 0);
      expect(end[1]).toBeCloseTo(350, 0);
    });

    it("binds by the element of the group in its way on becoming elbowed", () => {
      const arrow = addArrowBoundToGroup();
      const elementsMap = h.scene.getNonDeletedElementsMap();
      const grouped = elementsMap.get(
        "grouped",
      ) as NonDeleted<ExcalidrawBindableElement>;
      const gap = getBindingGap(grouped);
      // from the right, ending on the sibling, between it and the grouped one
      h.scene.mutateElement(arrow, {
        x: 800,
        y: 350,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(-400, 0)],
      });
      updateBoundElements(grouped, h.scene);
      API.setSelectedElements([arrow]);

      act(() => {
        h.app.actionManager.executeAction(
          actionChangeArrowType,
          "ui",
          ARROW_TYPE.elbow,
        );
      });

      const elbowed = h.elements.find(
        (el) => el.id === arrow.id,
      ) as ExcalidrawArrowElement;
      expect(elbowed.elbowed).toBe(true);
      expect(elbowed.endBinding?.elementId).toBe("sibling");
      expect(elbowed.endBinding?.fixedPoint[0]).toBeCloseTo(1 + gap / 100, 1);
      expect(elbowed.endBinding?.fixedPoint[1]).toBeCloseTo(0.5, 1);
      const sibling = h.elements.find(
        (el) => el.id === "sibling",
      ) as NonDeleted<ExcalidrawBindableElement>;
      expect(sibling.boundElements).toContainEqual({
        id: arrow.id,
        type: "arrow",
      });
      expect(
        h.elements
          .find((el) => el.id === "grouped")!
          .boundElements?.some((bound) => bound.id === arrow.id),
      ).toBe(false);

      // it goes on ending on the sibling as the sibling moves
      h.scene.mutateElement(sibling, { x: 500 });
      updateBoundElements(sibling, h.scene);
      const end = getEnd(elbowed);
      expect(end[0]).toBeCloseTo(600 + gap, 0);
      expect(end[1]).toBeCloseTo(350, 0);
    });

    it("calculates an elbow arrow end's fixed point on the element given", () => {
      // elbow arrows from the right, one ending by the sibling's right side,
      // the other by that of an element in no group, below the group
      const toGroup = API.createElement({
        type: "arrow",
        elbowed: true,
        x: 800,
        y: 350,
        width: 240,
        height: 0,
        points: [pointFrom(0, 0), pointFrom(-240, 0)],
      }) as NonDeleted<ExcalidrawElbowArrowElement>;
      const toLone = API.createElement({
        type: "arrow",
        elbowed: true,
        x: 800,
        y: 550,
        width: 390,
        height: 0,
        points: [pointFrom(0, 0), pointFrom(-390, 0)],
      }) as NonDeleted<ExcalidrawElbowArrowElement>;
      API.setElements([
        ...h.elements,
        API.createElement({
          id: "lone",
          type: "rectangle",
          x: 300,
          y: 500,
          width: 100,
          height: 100,
        }),
        toGroup,
        toLone,
      ]);
      const elementsMap = h.scene.getNonDeletedElementsMap();
      const getBindable = (id: string) =>
        elementsMap.get(id) as NonDeleted<ExcalidrawBindableElement>;
      const gap = getBindingGap(getBindable("grouped"));
      const calculate = (
        arrow: NonDeleted<ExcalidrawElbowArrowElement>,
        element: NonDeleted<ExcalidrawBindableElement>,
      ) =>
        calculateFixedPointForElbowArrowBinding(
          arrow,
          element,
          "end",
          elementsMap,
          h.state.zoom,
        );

      // on the element in no group, the middle of its right side
      const onLone = calculate(toLone, getBindable("lone"));
      expect(Object.keys(onLone)).toEqual(["fixedPoint"]);
      expect(onLone.fixedPoint[0]).toBeCloseTo(1 + gap / 100, 2);
      expect(onLone.fixedPoint[1]).toBeCloseTo(0.5, 2);

      // on either element of the group, the point on the group's outline the
      // end binds to, by the sibling's right side: on the box of the one
      // given, even the grouped element that the point isn't by
      const onSibling = calculate(toGroup, getBindable("sibling"));
      expect(Object.keys(onSibling)).toEqual(["fixedPoint"]);
      expect(onSibling.fixedPoint[0]).toBeCloseTo(1 + gap / 100, 2);
      expect(onSibling.fixedPoint[1]).toBeCloseTo(0.5, 2);

      const onGrouped = calculate(toGroup, getBindable("grouped"));
      expect(Object.keys(onGrouped)).toEqual(["fixedPoint"]);
      expect(onGrouped.fixedPoint[0]).toBeCloseTo((550 + gap - 300) / 100, 2);
      expect(onGrouped.fixedPoint[1]).toBeCloseTo(0.5, 2);
      const point = getGlobalFixedPointForBindableElement(
        onGrouped.fixedPoint,
        getBindable("grouped"),
        elementsMap,
      );
      expect(point[0]).toBeCloseTo(550 + gap, 1);
      expect(point[1]).toBeCloseTo(350, 1);
    });

    it("keeps an elbow arrow's end by the group as its other element moves", () => {
      // down onto the grouped element's top
      const arrow = drawArrow([350, 100], [350, 295], { elbow: true });
      expect(arrow.endBinding?.elementId).toBe("grouped");
      expect(arrow.endBinding?.mode).toBe("orbit");
      const bound = getEnd(arrow);
      const sibling = h.elements.find(
        (el) => el.id === "sibling",
      ) as NonDeleted<ExcalidrawBindableElement>;
      const gap = getBindingGap(sibling);
      const moveSibling = (x: number, y: number) => {
        h.scene.mutateElement(sibling, { x, y });
        updateBoundElements(sibling, h.scene);
      };

      // further out, out of the end's way, it leaves the end where it's
      // bound, the arrow coming down into the grouped element
      moveSibling(420, 180);
      expect(pointDistance(getEnd(arrow), bound)).toBeLessThan(0.5);
      expect(getEnd(arrow, -2)[0]).toBeCloseTo(bound[0], 0);
      expect(getEnd(arrow, -2)[1]).toBeLessThan(bound[1]);

      // in its way out, the arrow can't come into the group between them:
      // the end is where drawing there binds it, the grouped element's
      // bottom, the arrow coming up into it
      moveSibling(300, 150);
      expect(getEnd(arrow)[0]).toBeCloseTo(bound[0], 0);
      expect(getEnd(arrow)[1]).toBeCloseTo(400 + gap, 0);
      expect(getEnd(arrow, -2)[1]).toBeGreaterThan(400 + gap);

      // over the grouped element's top, where the arrow ends: the end comes
      // to its top, the arrow coming down to it
      moveSibling(320, 250);
      const end = getEnd(arrow);
      expect(end[0]).toBeCloseTo(bound[0], 0);
      expect(end[1]).toBeCloseTo(250 - gap, 0);
      expect(isInGroup(end)).toBe(false);
      expect(getEnd(arrow, -2)[1]).toBeLessThan(end[1]);
      // still bound where it was
      expect(arrow.endBinding?.elementId).toBe("grouped");

      // and back to where it's bound once the other element moves away
      moveSibling(450, 300);
      expect(pointDistance(getEnd(arrow), bound)).toBeLessThan(0.5);
    });

    it("points an elbow arrow into the element of the group it's bound to", () => {
      // from the right, bound to the grouped element's right side, which
      // faces the sibling
      const elbowArrow = API.createElement({
        type: "arrow",
        elbowed: true,
        x: 700,
        y: 350,
        width: 294,
        height: 0,
        points: [pointFrom(0, 0), pointFrom(-294, 0)],
      }) as NonDeleted<ExcalidrawArrowElement>;
      API.setElements([...h.elements, elbowArrow]);
      const elementsMap = h.scene.getNonDeletedElementsMap();
      const grouped = elementsMap.get(
        "grouped",
      ) as NonDeleted<ExcalidrawBindableElement>;
      const sibling = elementsMap.get(
        "sibling",
      ) as NonDeleted<ExcalidrawBindableElement>;
      const gap = getBindingGap(grouped);
      bindBindingElementToFixedPoint(
        elbowArrow,
        grouped,
        "end",
        [1 + gap / 100, 0.5],
        h.scene,
      );

      // the sibling in its way out: the end is where drawing there binds it,
      // the grouped element's left side, the arrow coming in from the left
      updateBoundElements(grouped, h.scene);
      expect(getEnd(elbowArrow)[0]).toBeCloseTo(300 - gap, 0);
      expect(getEnd(elbowArrow)[1]).toBeCloseTo(350, 0);
      expect(getEnd(elbowArrow, -2)[0]).toBeLessThan(300 - gap);
      expect(getEnd(elbowArrow, -2)[1]).toBeCloseTo(350, 0);

      // the sibling lower, out of its way: the end is back on the right side,
      // the arrow coming in from the right, not down along the side
      h.scene.mutateElement(sibling, { y: 420 });
      updateBoundElements(sibling, h.scene);
      expect(getEnd(elbowArrow)[0]).toBeCloseTo(400 + gap, 0);
      expect(getEnd(elbowArrow)[1]).toBeCloseTo(350, 0);
      expect(getEnd(elbowArrow, -2)[0]).toBeGreaterThan(400 + gap);
      expect(getEnd(elbowArrow, -2)[1]).toBeCloseTo(350, 0);
    });

    it("orbit binds an elbow arrow to the group, routed around all of it", () => {
      const arrow = drawArrow([50, 350], [500, 350], { elbow: true });

      expect(arrow.elbowed).toBe(true);
      expect(arrow.endBinding?.elementId).toBe("sibling");
      expect(arrow.endBinding?.mode).toBe("orbit");

      // the arrow doesn't run through the group's other element
      const elementsMap = h.scene.getNonDeletedElementsMap();
      const grouped = elementsMap.get("grouped") as ExcalidrawBindableElement;
      const points = arrow.points.map((_, index) => getEnd(arrow, index));
      for (let index = 0; index < points.length - 1; index++) {
        expect(
          intersectElementWithLineSegment(
            grouped,
            elementsMap,
            lineSegment(points[index], points[index + 1]),
          ),
        ).toEqual([]);
      }
      expect(isInGroup(points[points.length - 1])).toBe(false);
    });

    it("binds to a filled grouped element in front of another element", () => {
      API.setElements([
        API.createElement({
          id: "behind",
          type: "rectangle",
          x: 200,
          y: 200,
          width: 400,
          height: 400,
        }),
        API.createElement({
          id: "grouped",
          type: "rectangle",
          x: 300,
          y: 300,
          width: 100,
          height: 100,
          backgroundColor: "red",
          fillStyle: "solid",
          groupIds: ["group"],
        }),
      ]);

      expect(drawArrow([50, 50], [350, 350]).endBinding?.elementId).toBe(
        "grouped",
      );
      // binds to the element behind next to the grouped one
      expect(drawArrow([50, 50], [250, 250]).endBinding?.elementId).toBe(
        "behind",
      );
    });

    it("moves arrows bound to the group with any of its elements", () => {
      const arrow = addArrowBoundToGroup();
      expect(arrow.endBinding?.elementId).toBe("grouped");
      const before = getEnd(arrow);

      // the group's outline changes with its other element, which comes in
      // the arrow's way
      const sibling = h.elements.find(
        (el) => el.id === "sibling",
      ) as NonDeleted<ExcalidrawBindableElement>;
      h.scene.mutateElement(sibling, { y: 380 });
      updateBoundElements(sibling, h.scene);

      const after = getEnd(arrow);
      expect(pointDistance(before, after)).toBeGreaterThan(5);
      expect(isInGroup(after)).toBe(false);
    });

    // an arrow from the right bound to (390, 350), which comes in the
    // sibling's way: where it ends depends on where both elements are
    const addArrowThroughSibling = () => {
      const arrow = addArrowBoundToGroup();
      h.scene.mutateElement(arrow, {
        x: 800,
        y: 350,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(-400, 0)],
      });
      updateBoundElements(
        h.elements.find(
          (el) => el.id === "grouped",
        ) as NonDeleted<ExcalidrawBindableElement>,
        h.scene,
      );
      return arrow;
    };

    /** that the arrow ends where updating it from where the group is gives */
    const expectUpToDate = (arrow: ExcalidrawArrowElement) => {
      const end = getEnd(arrow);
      updateBoundElements(
        h.elements.find(
          (el) => el.id === arrow.endBinding?.elementId,
        ) as NonDeleted<ExcalidrawBindableElement>,
        h.scene,
      );
      expect(pointDistance(getEnd(arrow), end)).toBeLessThan(0.01);
    };

    it("moves arrows bound to the group where a batch moving it leaves it", () => {
      const arrow = addArrowThroughSibling();
      const members = h.elements.filter((el) =>
        el.groupIds.includes("group"),
      ) as NonDeleted<ExcalidrawBindableElement>[];
      expect(members.map((member) => member.id)).toEqual([
        "grouped",
        "sibling",
      ]);

      // the element it's bound by changing first, then last
      for (const batch of [members, [...members].reverse()]) {
        const before = getEnd(arrow);
        for (const member of batch) {
          h.scene.mutateElement(member, { x: member.x + 30, y: member.y + 10 });
          updateBoundElements(member, h.scene, {
            simultaneouslyUpdated: batch,
          });
        }
        expect(pointDistance(before, getEnd(arrow))).toBeGreaterThan(5);
        expectUpToDate(arrow);
      }
    });

    it("moves arrows bound to the group with it when it's dragged", () => {
      const arrow = addArrowThroughSibling();
      const before = getEnd(arrow);

      // by the grouped element's left side
      mouse.reset();
      mouse.downAt(300, 350);
      mouse.moveTo(330, 360);
      mouse.up();

      expect(h.elements.find((el) => el.id === "sibling")!.x).toBe(480);
      expect(pointDistance(before, getEnd(arrow))).toBeGreaterThan(5);
      expectUpToDate(arrow);
    });

    describe("an arrow bound by two of its elements", () => {
      const getElement = (id: string) =>
        h.elements.find(
          (el) => el.id === id,
        ) as NonDeleted<ExcalidrawBindableElement>;

      const getPoints = (arrow: ExcalidrawArrowElement) =>
        arrow.points.map((_, index) => getEnd(arrow, index));

      // a loop over the group, (340, 290) → (310, 180) → (540, 230) →
      // (510, 290), bound by the grouped element and the sibling at fixed
      // points where its ends are, above them, unless given others
      const addLoop = ({
        start = "grouped",
        end = "sibling",
        fixedPoints = [
          [0.4, -0.1],
          [0.6, -0.1],
        ] as [number, number][],
        endArrowhead = null as ExcalidrawArrowElement["endArrowhead"],
      } = {}) => {
        const arrow = API.createElement({
          type: "arrow",
          x: 340,
          y: 290,
          width: 230,
          height: 110,
          endArrowhead,
          points: [
            pointFrom(0, 0),
            pointFrom(-30, -110),
            pointFrom(200, -60),
            pointFrom(170, 0),
          ],
        }) as NonDeleted<ExcalidrawArrowElement>;
        API.setElements([...h.elements, arrow]);
        bindBindingElementToFixedPoint(
          arrow,
          getElement(start),
          "start",
          fixedPoints[0],
          h.scene,
        );
        bindBindingElementToFixedPoint(
          arrow,
          getElement(end),
          "end",
          fixedPoints[1],
          h.scene,
        );
        updateBoundElements(getElement(start), h.scene);

        return arrow;
      };

      const expectMovedBy = (
        points: GlobalPoint[],
        before: GlobalPoint[],
        [dx, dy]: [number, number],
      ) => {
        expect(points).toHaveLength(before.length);
        points.forEach((point, index) => {
          expect(point[0]).toBeCloseTo(before[index][0] + dx);
          expect(point[1]).toBeCloseTo(before[index][1] + dy);
        });
      };

      it("moves with the group whole when the group is dragged", () => {
        const arrow = addLoop();
        const before = getPoints(arrow);

        // by the grouped element's left side
        mouse.reset();
        mouse.downAt(300, 350);
        mouse.moveTo(315, 355);
        mouse.moveTo(330, 360);
        mouse.up();

        expect(getElement("sibling").x).toBe(480);
        expect(arrow.startBinding?.elementId).toBe("grouped");
        expect(arrow.endBinding?.elementId).toBe("sibling");
        expectMovedBy(getPoints(arrow), before, [30, 10]);
      });

      it("moves its midpoints with its start when the group is dragged, as on one element", () => {
        // aimed at the elements' centers, with an arrowhead at its end: the
        // start is where its line to the next point leaves the group, which
        // shifts as the group moves, so its ends move apart
        const arrow = addLoop({
          fixedPoints: [
            [0.5, 0.5],
            [0.5, 0.5],
          ],
          endArrowhead: "arrow",
        });
        const before = getPoints(arrow);
        const midpoints = arrow.points.slice(1, -1);

        mouse.reset();
        mouse.downAt(300, 350);
        mouse.moveTo(315, 355);
        mouse.moveTo(330, 360);
        mouse.up();

        expect(getElement("sibling").x).toBe(480);
        const after = getPoints(arrow);
        expect(after[0][0] - before[0][0]).toBeGreaterThan(10);
        expect(after[0][1] - before[0][1]).toBeCloseTo(10);
        // where they were from its start
        expect(arrow.points.slice(1, -1)).toEqual(midpoints);
      });

      it("keeps its midpoints where they are when one of the elements is dragged alone in the group", () => {
        const arrow = addLoop();
        const before = getPoints(arrow);

        // in the group, the grouped element alone, by its left side
        API.setSelectedElements([getElement("grouped")], "group");
        mouse.reset();
        mouse.downAt(300, 350);
        mouse.moveTo(315, 355);
        mouse.moveTo(330, 360);
        mouse.up();

        expect(getElement("grouped").x).toBe(330);
        expect(getElement("sibling").x).toBe(450);
        expect(arrow.startBinding?.elementId).toBe("grouped");
        expect(arrow.endBinding?.elementId).toBe("sibling");
        const after = getPoints(arrow);
        expectMovedBy(after.slice(0, 1), before.slice(0, 1), [30, 10]);
        expectMovedBy(after.slice(1), before.slice(1), [0, 0]);
      });

      it("moves an arrow bound to one element at both ends with it whole", () => {
        // in place of the group, a rectangle in no group, x:300..550,
        // y:300..400, the loop's ends at the same points above it
        API.setElements([
          API.createElement({
            id: "solo",
            type: "rectangle",
            x: 300,
            y: 300,
            width: 250,
            height: 100,
          }),
        ]);
        const arrow = addLoop({
          start: "solo",
          end: "solo",
          fixedPoints: [
            [0.16, -0.1],
            [0.84, -0.1],
          ],
        });
        const before = getPoints(arrow);

        // by its left side
        mouse.reset();
        mouse.downAt(300, 350);
        mouse.moveTo(315, 355);
        mouse.moveTo(330, 360);
        mouse.up();

        expect(getElement("solo").x).toBe(330);
        expect(arrow.startBinding?.elementId).toBe("solo");
        expect(arrow.endBinding?.elementId).toBe("solo");
        expectMovedBy(getPoints(arrow), before, [30, 10]);
      });

      it("routes an elbow arrow around the group as it's dragged", () => {
        // from over the grouped element's top to over the sibling's
        const arrow = drawArrow([350, 290], [500, 290], { elbow: true });
        expect(arrow.elbowed).toBe(true);
        expect(arrow.startBinding?.elementId).toBe("grouped");
        expect(arrow.startBinding?.mode).toBe("orbit");
        expect(arrow.endBinding?.elementId).toBe("sibling");
        expect(arrow.endBinding?.mode).toBe("orbit");
        const before = getPoints(arrow);

        mouse.reset();
        UI.clickTool("selection");
        mouse.downAt(300, 350);
        mouse.moveTo(315, 355);
        mouse.moveTo(330, 360);
        mouse.up();

        expect(getElement("sibling").x).toBe(480);
        expect(arrow.startBinding?.elementId).toBe("grouped");
        expect(arrow.endBinding?.elementId).toBe("sibling");
        // routed the same, where the group is
        const points = getPoints(arrow);
        expectMovedBy(points, before, [30, 10]);
        // around the group's elements, not through them
        const elementsMap = h.scene.getNonDeletedElementsMap();
        for (const id of ["grouped", "sibling"]) {
          for (let index = 0; index < points.length - 1; index++) {
            expect(
              intersectElementWithLineSegment(
                getElement(id),
                elementsMap,
                lineSegment(points[index], points[index + 1]),
              ),
            ).toEqual([]);
          }
        }
        for (const end of [points[0], points[points.length - 1]]) {
          expect(isInGroup(end)).toBe(false);
          expect(distanceToGroup(end)).toBeCloseTo(
            getBindingGap(getElement("grouped")),
            0,
          );
        }
      });
    });

    describe("deleting elements of the group", () => {
      const getElement = (id: string) =>
        h.elements.find(
          (el) => el.id === id,
        ) as NonDeleted<ExcalidrawBindableElement>;

      const getArrow = (id: string) =>
        h.elements.find((el) => el.id === id) as ExcalidrawArrowElement;

      /** deletes the elements, selected in the group */
      const deleteInGroup = (...ids: string[]) => {
        API.setSelectedElements(ids.map(getElement), "group");
        Keyboard.keyDown(KEYS.DELETE);
        for (const id of ids) {
          expect(getElement(id).isDeleted).toBe(true);
        }
      };

      /** where the binding's fixed point is */
      const getBoundPoint = (binding: FixedPointBinding) =>
        getGlobalFixedPointForBindableElement(
          binding.fixedPoint,
          getElement(binding.elementId),
          h.scene.getNonDeletedElementsMap(),
        );

      const isListedBy = (arrowId: string, elementId: string) =>
        !!getElement(elementId).boundElements?.some(
          (bound) => bound.id === arrowId,
        );

      it("binds an arrow bound by a deleted element by another, at the same point", () => {
        // the sibling under where the arrow is bound, (390, 350), next to
        // the grouped element it's bound by
        API.updateElement(getElement("sibling"), { x: 380 });
        const { id } = addArrowBoundToGroup();
        const bound = getBoundPoint(getArrow(id).endBinding!);
        expect(bound[0]).toBeCloseTo(390, 1);
        expect(bound[1]).toBeCloseTo(350, 1);

        deleteInGroup("grouped");

        const arrow = getArrow(id);
        expect(arrow.endBinding?.elementId).toBe("sibling");
        expect(arrow.endBinding?.mode).toBe("orbit");
        const rebound = getBoundPoint(arrow.endBinding!);
        expect(rebound[0]).toBeCloseTo(bound[0], 5);
        expect(rebound[1]).toBeCloseTo(bound[1], 5);
        expect(isListedBy(id, "sibling")).toBe(true);
        // on what's left of the group's outline
        const end = getEnd(arrow);
        expect(isInGroup(end)).toBe(false);
        expect(distanceToGroup(end)).toBeCloseTo(
          getBindingGap(getElement("sibling")),
          0,
        );
      });

      it("binds an arrow bound by a deleted element by the closest of the others, next to it", () => {
        // bound at (390, 350), where nothing's left once the grouped
        // element is deleted
        const { id } = addArrowBoundToGroup();
        const gap = getBindingGap(getElement("sibling"));

        deleteInGroup("grouped");

        const arrow = getArrow(id);
        expect(arrow.endBinding?.elementId).toBe("sibling");
        expect(arrow.endBinding?.mode).toBe("orbit");
        expect(isListedBy(id, "sibling")).toBe(true);
        // not left where the grouped element was, but at the closest point
        // of the sibling's outline, which the arrow ends next to
        const bound = getBoundPoint(arrow.endBinding!);
        expect(bound[0]).toBeCloseTo(450, 0);
        expect(bound[1]).toBeCloseTo(350, 0);
        const end = getEnd(arrow);
        expect(end[0]).toBeGreaterThan(450);
        expect(isInGroup(end)).toBe(false);
        expect(distanceToGroup(end)).toBeCloseTo(gap, 0);
      });

      it("binds an elbow arrow bound by a deleted element next to what's left", () => {
        // from the right, bound to the sibling's right side
        const sibling = getElement("sibling");
        const gap = getBindingGap(sibling);
        const elbowArrow = API.createElement({
          type: "arrow",
          elbowed: true,
          x: 800,
          y: 350,
          width: 245,
          height: 0,
          points: [pointFrom(0, 0), pointFrom(-245, 0)],
        }) as NonDeleted<ExcalidrawArrowElement>;
        API.setElements([...h.elements, elbowArrow]);
        bindBindingElementToFixedPoint(
          elbowArrow,
          sibling,
          "end",
          [1 + gap / 100, 0.5],
          h.scene,
        );
        updateBoundElements(sibling, h.scene);
        expect(getEnd(elbowArrow)[0]).toBeCloseTo(550 + gap, 0);

        deleteInGroup("sibling");

        const arrow = getArrow(elbowArrow.id);
        expect(arrow.endBinding?.elementId).toBe("grouped");
        expect(arrow.endBinding?.mode).toBe("orbit");
        expect(isListedBy(arrow.id, "grouped")).toBe(true);
        // the grouped element's right side
        expect(getEnd(arrow)[0]).toBeCloseTo(400 + gap, 0);
        expect(getEnd(arrow)[1]).toBeCloseTo(350, 0);
      });

      it("binds an arrow by an element left when others are deleted with the one it's bound by", () => {
        API.setElements([
          ...h.elements,
          API.createElement({
            id: "third",
            type: "rectangle",
            x: 300,
            y: 450,
            width: 100,
            height: 100,
            groupIds: ["group"],
          }),
        ]);
        const { id } = addArrowBoundToGroup();

        deleteInGroup("grouped", "sibling");

        const arrow = getArrow(id);
        expect(arrow.endBinding?.elementId).toBe("third");
        expect(isListedBy(id, "third")).toBe(true);
        const end = getEnd(arrow);
        expect(isInGroup(end)).toBe(false);
        expect(distanceToGroup(end)).toBeCloseTo(
          getBindingGap(getElement("third")),
          0,
        );
      });

      it("puts arrows bound by other elements on what's left of the group's outline", () => {
        // from the right, bound by the grouped element but ending on the
        // sibling, which is in its way
        const { id } = addArrowThroughSibling();
        const gap = getBindingGap(getElement("grouped"));
        const { endBinding } = getArrow(id);
        expect(getEnd(getArrow(id))[0]).toBeCloseTo(550 + gap, 0);

        deleteInGroup("sibling");

        const arrow = getArrow(id);
        expect(arrow.endBinding).toEqual(endBinding);
        // on to the grouped element's right side
        expect(getEnd(arrow)[0]).toBeCloseTo(400 + gap, 0);
        expect(getEnd(arrow)[1]).toBeCloseTo(350, 0);
        expectUpToDate(arrow);
      });

      it("unbinds an arrow from a group deleted whole", () => {
        const { id } = addArrowBoundToGroup();

        API.setSelectedElements([getElement("grouped"), getElement("sibling")]);
        expect(h.state.selectedGroupIds).toEqual({ group: true });
        Keyboard.keyDown(KEYS.DELETE);

        expect(getElement("grouped").isDeleted).toBe(true);
        expect(getElement("sibling").isDeleted).toBe(true);
        expect(getArrow(id).endBinding).toBe(null);
      });

      it("unbinds an arrow from a deleted element in no group", () => {
        for (const id of ["grouped", "sibling"]) {
          API.updateElement(getElement(id), { groupIds: [] });
        }
        const { id } = addArrowBoundToGroup();

        API.setSelectedElements([getElement("grouped")]);
        Keyboard.keyDown(KEYS.DELETE);

        expect(getElement("grouped").isDeleted).toBe(true);
        expect(getArrow(id).endBinding).toBe(null);
        expect(isListedBy(id, "sibling")).toBe(false);
      });

      it("undoes and redoes binding an arrow by another element", () => {
        // drawn, to have something to undo back to
        const { id } = drawArrow([50, 50], [350, 295]);
        const before = getArrow(id);
        const { endBinding } = before;
        expect(endBinding?.elementId).toBe("grouped");
        const end = getEnd(before);

        deleteInGroup("grouped");
        const after = getArrow(id);
        const reboundBinding = after.endBinding;
        const reboundEnd = getEnd(after);
        expect(reboundBinding?.elementId).toBe("sibling");

        Keyboard.undo();
        const undone = getArrow(id);
        expect(getElement("grouped").isDeleted).toBe(false);
        expect(undone.endBinding).toEqual(endBinding);
        expect(isListedBy(id, "grouped")).toBe(true);
        expect(isListedBy(id, "sibling")).toBe(false);
        expect(pointDistance(getEnd(undone), end)).toBeLessThan(0.5);

        Keyboard.redo();
        const redone = getArrow(id);
        expect(getElement("grouped").isDeleted).toBe(true);
        expect(redone.endBinding).toEqual(reboundBinding);
        expect(isListedBy(id, "sibling")).toBe(true);
        expect(pointDistance(getEnd(redone), reboundEnd)).toBeLessThan(0.5);
      });

      it("binds an arrow bound by an erased element by another", () => {
        const { id } = addArrowBoundToGroup();

        UI.clickTool("eraser");
        mouse.reset();
        // on the grouped element's left side, away from the arrow
        mouse.clickAt(300, 350);

        expect(getElement("grouped").isDeleted).toBe(true);
        expect(getElement("sibling").isDeleted).toBe(false);
        const arrow = getArrow(id);
        expect(arrow.isDeleted).toBe(false);
        expect(arrow.endBinding?.elementId).toBe("sibling");
        expect(isListedBy(id, "sibling")).toBe(true);
        const end = getEnd(arrow);
        expect(isInGroup(end)).toBe(false);
        expect(distanceToGroup(end)).toBeCloseTo(
          getBindingGap(getElement("sibling")),
          0,
        );
      });
    });

    describe("an L-shaped group", () => {
      // an L: a bar x:300..500, y:300..350, and a post x:300..350,
      // y:300..500
      beforeEach(() => {
        API.setElements([
          API.createElement({
            id: "bar",
            type: "rectangle",
            x: 300,
            y: 300,
            width: 200,
            height: 50,
            groupIds: ["group"],
          }),
          API.createElement({
            id: "post",
            type: "rectangle",
            x: 300,
            y: 300,
            width: 50,
            height: 200,
            groupIds: ["group"],
          }),
        ]);
      });

      it("aims an orbiting arrow where it's pointed at", () => {
        const elementsMap = h.scene.getNonDeletedElementsMap();
        const bar = elementsMap.get(
          "bar",
        ) as NonDeleted<ExcalidrawBindableElement>;
        const arrow = API.createElement({
          type: "arrow",
          x: 600,
          y: 600,
          width: 100,
          height: 100,
          points: [pointFrom(0, 0), pointFrom(-100, -100)],
        }) as NonDeleted<ExcalidrawArrowElement>;
        API.setElements([...h.elements, arrow]);

        // its fixed point at the bar's far end, (480, 325)
        bindBindingElementToFixedPoint(arrow, bar, "end", [0.9, 0.5], h.scene);
        updateBoundElements(bar, h.scene);

        // it aims at its fixed point, not somewhere all of the L's outline
        // is in view from, and ends where the line there from its start
        // crosses the outline: under the bar's end
        const start = getEnd(arrow, 0);
        const end = getEnd(arrow);
        const aim = pointFrom<GlobalPoint>(480, 325);
        const cross =
          (end[0] - start[0]) * (aim[1] - start[1]) -
          (end[1] - start[1]) * (aim[0] - start[0]);
        expect(Math.abs(cross) / pointDistance(start, aim)).toBeLessThan(0.5);
        expect(end[0]).toBeGreaterThan(450);
        expect(end[1]).toBeCloseTo(350 + getBindingGap(bar), 0);
        expect(distanceToGroup(end)).toBeCloseTo(getBindingGap(bar), 0);
      });

      it("ends an arrow drawn to it where it's let go", () => {
        // next to the bottom of the bar's end
        const arrow = drawArrow([700, 600], [480, 355]);

        expect(arrow.endBinding?.elementId).toBe("bar");
        expect(arrow.endBinding?.mode).toBe("orbit");
        expect(pointDistance(getEnd(arrow), pointFrom(480, 355))).toBeLessThan(
          5,
        );
      });

      it("doesn't snap arrows to the midpoints of its elements", () => {
        UI.clickTool("arrow");
        mouse.reset();
        // over the middle of the bar's top
        mouse.downAt(400, 100);
        mouse.moveTo(400, 290);
        mouse.moveTo(400, 296);

        expect(h.state.suggestedBinding?.midPoint).toBe(undefined);
        mouse.up();
      });
    });

    describe("arrows in the group", () => {
      // arrow from (50, 50) to (250, 250), selected alone in its group
      const addArrow = (groupIds: string[]) => {
        const arrow = API.createElement({
          id: "arrow",
          type: "arrow",
          x: 50,
          y: 50,
          width: 200,
          height: 200,
          points: [pointFrom(0, 0), pointFrom(200, 200)],
          groupIds,
        });
        API.setElements([...h.elements, arrow]);
        API.setSelectedElements([arrow], groupIds[0]);
        mouse.reset();
        // select the arrow alone, inside its group
        mouse.clickAt(150, 150);

        return arrow as ExcalidrawArrowElement;
      };

      const dragEnd = (to: [number, number]) => {
        mouse.downAt(250, 250);
        mouse.moveTo(to[0] - 10, to[1] - 10);
        mouse.moveTo(...to);
        mouse.up();

        return h.elements.find(
          (el) => el.id === "arrow",
        ) as ExcalidrawArrowElement;
      };

      it("orbit binds an arrow in the group to the group's elements", () => {
        addArrow(["group"]);
        expect(h.state.selectedLinearElement?.elementId).toBe("arrow");

        // within binding distance of the outline
        const arrow = dragEnd([350, 295]);

        expect(arrow.endBinding?.elementId).toBe("grouped");
        expect(arrow.endBinding?.mode).toBe("orbit");
      });

      it("binds an arrow in the group to its element alone, not the group", () => {
        addArrow(["group"]);
        const arrow = dragEnd([425, 350]);

        // between the group's elements, so on neither
        expect(arrow.endBinding).toBe(null);
      });

      it("binds an arrow in an outer group to a nested group as a whole", () => {
        for (const id of ["grouped", "sibling"]) {
          API.updateElement(h.elements.find((el) => el.id === id)!, {
            groupIds: ["group", "outer"],
          });
        }
        addArrow(["outer"]);
        expect(h.state.selectedLinearElement?.elementId).toBe("arrow");

        const arrow = dragEnd([350, 295]);

        expect(arrow.endBinding?.elementId).toBe("grouped");
        expect(arrow.endBinding?.mode).toBe("orbit");
        expect(
          getBindingGroupId(
            h.elements.find((el) => el.id === "grouped")!,
            arrow,
          ),
        ).toBe("group");
      });
    });

    describe("with complex bindings", () => {
      beforeEach(() => {
        setFeatureFlag("COMPLEX_BINDINGS", true);
      });

      afterEach(() => {
        setFeatureFlag("COMPLEX_BINDINGS", false);
      });

      it("keeps placing points on a click in another element of the group the arrow starts in", () => {
        UI.clickTool("arrow");
        mouse.reset();
        mouse.clickAt(350, 350);
        mouse.moveTo(650, 100);
        mouse.clickAt(650, 100);
        // in the sibling: in the group, so the same as a click back in the
        // element the arrow starts in
        mouse.moveTo(500, 350);
        mouse.clickAt(500, 350);
        mouse.moveTo(502, 351);

        expect(h.state.multiElement).not.toBe(null);
        expect(h.state.activeTool.type).toBe("arrow");
        expect(h.state.multiElement!.points.length).toBe(3);
      });

      describe("holding an arrow end on the group to bind it inside", () => {
        // the sibling moved to overlap the grouped element (x:390..490), so the
        // pointer goes from one to the other without leaving the group
        beforeEach(() => {
          API.updateElement(h.elements.find((el) => el.id === "sibling")!, {
            x: 390,
          });
          vi.useFakeTimers();
        });

        afterEach(() => {
          vi.useRealTimers();
        });

        // an arrow from (100, 350) to (endX, 350), selected
        const addArrow = (endX: number) => {
          const arrow = API.createElement({
            id: "arrow",
            type: "arrow",
            x: 100,
            y: 350,
            width: endX - 100,
            height: 0,
            points: [pointFrom(0, 0), pointFrom(endX - 100, 0)],
          }) as NonDeleted<ExcalidrawArrowElement>;
          API.setElements([...h.elements, arrow]);
          UI.clickTool("selection");
          mouse.reset();
          mouse.clickAt(150, 350);
          expect(h.state.selectedLinearElement?.elementId).toBe("arrow");

          return arrow;
        };

        const holdFor = (ms: number) =>
          act(() => {
            vi.advanceTimersByTime(ms);
          });

        it("keeps an end bound inside the group inside as it's dragged from one element to another", () => {
          const arrow = addArrow(350);
          bindBindingElement(
            arrow,
            h.elements.find(
              (el) => el.id === "grouped",
            ) as NonDeleted<ExcalidrawBindableElement>,
            "inside",
            "end",
            h.scene,
            DEFAULT_ZOOM,
            pointFrom<GlobalPoint>(350, 350),
          );
          expect(arrow.endBinding?.elementId).toBe("grouped");
          expect(arrow.endBinding?.mode).toBe("inside");

          mouse.downAt(350, 350);
          mouse.moveTo(360, 350);
          // on the sibling alone
          mouse.moveTo(450, 350);
          expect(arrow.endBinding?.mode).toBe("inside");
          mouse.moveTo(460, 350);
          mouse.up();

          expect(arrow.endBinding?.elementId).toBe("sibling");
          expect(arrow.endBinding?.mode).toBe("inside");
          expect(pointDistance(getEnd(arrow), pointFrom(460, 350))).toBeCloseTo(
            0,
            0,
          );
        });

        it("doesn't restart the hold as the end crosses from one element of the group to another", () => {
          const arrow = addArrow(250);

          mouse.downAt(250, 350);
          // on the grouped element
          mouse.moveTo(350, 350);
          holdFor(BIND_MODE_TIMEOUT * 0.6);
          // on the sibling alone
          mouse.moveTo(450, 350);
          expect(h.state.bindMode).toBe("orbit");
          // held on the group for longer than the timeout all told
          holdFor(BIND_MODE_TIMEOUT * 0.6);
          expect(h.state.bindMode).toBe("inside");
          mouse.up();

          expect(arrow.endBinding?.elementId).toBe("sibling");
          expect(arrow.endBinding?.mode).toBe("inside");
        });

        it("keeps binding inside once held as the end crosses from one element of the group to another", () => {
          const arrow = addArrow(250);

          mouse.downAt(250, 350);
          // on the grouped element
          mouse.moveTo(350, 350);
          holdFor(BIND_MODE_TIMEOUT);
          expect(h.state.bindMode).toBe("inside");
          // on the sibling alone
          mouse.moveTo(450, 350);
          expect(h.state.bindMode).toBe("inside");
          mouse.up();

          expect(arrow.endBinding?.elementId).toBe("sibling");
          expect(arrow.endBinding?.mode).toBe("inside");
        });
      });

      describe("holding a new arrow's end on the group to bind it inside", () => {
        beforeEach(() => {
          vi.useFakeTimers();
        });

        afterEach(() => {
          vi.useRealTimers();
        });

        it("binds inside a group overlapping the element the arrow starts on by another of its elements", () => {
          // x:500..600, y:200..320: overlaps the sibling, not the grouped
          // element
          API.setElements([
            ...h.elements,
            API.createElement({
              id: "box",
              type: "rectangle",
              x: 500,
              y: 200,
              width: 100,
              height: 120,
            }),
          ]);

          UI.clickTool("arrow");
          mouse.reset();
          // in the box, clear of the sibling
          mouse.downAt(580, 250);
          // on the grouped element
          mouse.moveTo(360, 340);
          mouse.moveTo(350, 350);
          act(() => {
            vi.advanceTimersByTime(BIND_MODE_TIMEOUT);
          });
          expect(h.state.bindMode).toBe("inside");
          mouse.up();

          const arrow = h.elements.at(-1) as ExcalidrawArrowElement;
          expect(arrow.startBinding?.elementId).toBe("box");
          expect(arrow.endBinding?.elementId).toBe("grouped");
          expect(arrow.endBinding?.mode).toBe("inside");
        });
      });
    });
  });

  describe("binding at an ellipse's center", () => {
    beforeEach(async () => {
      mouse.reset();
      await act(() => setLanguage(defaultLang));
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    it("binds an arrow dropped at a circle's exact center", () => {
      const circle = API.createElement({
        type: "ellipse",
        x: 100,
        y: -100,
        width: 200,
        height: 200,
      });
      API.setElements([circle]);

      UI.clickTool("arrow");
      mouse.reset();
      mouse.downAt(-100, 0);
      mouse.moveTo(100, 0);
      mouse.moveTo(200, 0);
      mouse.up();

      const arrow = h.elements[h.elements.length - 1] as ExcalidrawArrowElement;
      expect(arrow.endBinding?.elementId).toBe(circle.id);
    });
  });

  describe("midpoint snapping on diamonds", () => {
    beforeEach(async () => {
      mouse.reset();
      await act(() => setLanguage(defaultLang));
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    for (const rounded of [false, true]) {
      for (const elbowed of [false, true]) {
        it(`${
          elbowed ? "elbow" : "simple"
        } arrow ends a binding gap outside the ${
          rounded ? "rounded" : "sharp"
        } left vertex`, () => {
          const diamond = API.createElement({
            type: "diamond",
            x: 100,
            y: -100,
            width: 200,
            height: 200,
            roundness: rounded ? { type: ROUNDNESS.PROPORTIONAL_RADIUS } : null,
          }) as ExcalidrawBindableElement;
          API.setElements([diamond]);
          const [, , left] = getAllMidpoints(diamond, arrayToMap([diamond]));

          UI.clickTool("arrow");
          if (elbowed) {
            UI.clickOnTestId("elbow-arrow");
          }
          mouse.reset();
          mouse.downAt(-200, left[1]);
          mouse.moveTo(left[0] - 50, left[1]);
          // near (not on) the vertex, so the end snaps to it
          mouse.moveTo(left[0] - 4, left[1] + 2);
          mouse.up();

          const arrow = h.elements[
            h.elements.length - 1
          ] as ExcalidrawArrowElement;
          const [endX, endY] = arrow.points[arrow.points.length - 1];

          expect(arrow.endBinding?.elementId).toBe(diamond.id);
          expect(arrow.x + endX).toBeCloseTo(
            left[0] - getBindingGap(diamond),
            0,
          );
          expect(arrow.y + endY).toBeCloseTo(left[1], 0);
        });
      }

      it(`elbow arrow binds above the ${
        rounded ? "rounded" : "sharp"
      } top vertex when the pointer is slightly inside`, () => {
        const diamond = API.createElement({
          type: "diamond",
          x: 100,
          y: -100,
          width: 300,
          height: 300,
          roundness: rounded ? { type: ROUNDNESS.PROPORTIONAL_RADIUS } : null,
        }) as ExcalidrawBindableElement;
        API.setElements([diamond]);
        const [, , , top] = getAllMidpoints(diamond, arrayToMap([diamond]));

        UI.clickTool("arrow");
        UI.clickOnTestId("elbow-arrow");
        mouse.reset();
        mouse.downAt(top[0] - 300, top[1] - 100);
        mouse.moveTo(top[0] - 50, top[1] - 50);
        // inside the diamond, a bit right of the vertex
        mouse.moveTo(top[0] + 3, top[1] + 10);
        mouse.up();

        const arrow = h.elements[
          h.elements.length - 1
        ] as ExcalidrawArrowElement;
        const points = arrow.points;
        const [endX, endY] = points[points.length - 1];

        expect(arrow.endBinding?.elementId).toBe(diamond.id);
        expect(arrow.x + endX).toBeCloseTo(top[0], 0);
        expect(arrow.y + endY).toBeCloseTo(top[1] - getBindingGap(diamond), 0);
        // the last segment comes straight down into the vertex
        expect(points[points.length - 2][0]).toBeCloseTo(endX);
      });
    }

    it("elbow arrow binds next to the tip of a thin rotated diamond", () => {
      const diamond = API.createElement({
        type: "diamond",
        x: 0,
        y: 0,
        width: 600,
        height: 100,
        angle: ((15 * Math.PI) / 180) as Radians,
        roundness: { type: ROUNDNESS.PROPORTIONAL_RADIUS },
      }) as ExcalidrawBindableElement;
      API.setElements([diamond]);
      const [right] = getAllMidpoints(diamond, arrayToMap([diamond]));

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");
      mouse.reset();
      mouse.downAt(right[0] + 300, right[1] + 300);
      mouse.moveTo(right[0] + 50, right[1] + 50);
      // just outside the right tip
      mouse.moveTo(right[0] + 4, right[1] + 1);
      mouse.up();

      const arrow = h.elements[h.elements.length - 1] as ExcalidrawArrowElement;
      const [endX, endY] = arrow.points[arrow.points.length - 1];

      expect(arrow.endBinding?.elementId).toBe(diamond.id);
      // a binding gap away, not on another edge of the diamond
      expect(
        Math.hypot(arrow.x + endX - right[0], arrow.y + endY - right[1]),
      ).toBeLessThan(getBindingGap(diamond) + 2);
    });

    it("elbow arrow snaps to a diamond's edge midpoint", () => {
      const diamond = API.createElement({
        type: "diamond",
        x: 100,
        y: -100,
        width: 200,
        height: 200,
      }) as ExcalidrawBindableElement;
      API.setElements([diamond]);
      // midpoint of the top-left edge
      const edgeMidpoint = [150, -50] as const;

      UI.clickTool("arrow");
      UI.clickOnTestId("elbow-arrow");
      mouse.reset();
      mouse.downAt(-200, -50);
      mouse.moveTo(100, -60);
      // near (not on) the edge midpoint
      mouse.moveTo(edgeMidpoint[0] - 9, edgeMidpoint[1] - 3);
      mouse.up();

      const arrow = h.elements[h.elements.length - 1] as ExcalidrawArrowElement;
      const [, endY] = arrow.points[arrow.points.length - 1];

      expect(arrow.endBinding?.elementId).toBe(diamond.id);
      expect(arrow.y + endY).toBeCloseTo(edgeMidpoint[1], 0);
    });
  });

  describe("when arrow is outside of shape", () => {
    beforeEach(async () => {
      mouse.reset();

      await act(() => {
        return setLanguage(defaultLang);
      });
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    it("should handle new arrow start point binding", () => {
      // Create a rectangle
      UI.clickTool("rectangle");
      mouse.downAt(100, 100);
      mouse.moveTo(200, 200);
      mouse.up();

      const rectangle = API.getSelectedElement();

      // Create arrow with arrow tool
      UI.clickTool("arrow");
      mouse.downAt(205, 150); // Start close to rectangle
      mouse.moveTo(250, 150); // End outside
      mouse.up();

      const arrow = API.getSelectedElement() as ExcalidrawLinearElement;

      // Arrow should have start binding to rectangle
      expect(arrow.startBinding?.elementId).toBe(rectangle.id);
      expect(arrow.startBinding?.mode).toBe("orbit"); // Default is orbit, not inside
      expect(arrow.endBinding).toBeNull();
    });

    it("should handle new arrow end point binding", () => {
      // Create a rectangle
      UI.clickTool("rectangle");
      mouse.downAt(100, 100);
      mouse.moveTo(200, 200);
      mouse.up();

      const rectangle = API.getSelectedElement();

      // Create arrow with end point in binding zone
      UI.clickTool("arrow");
      mouse.downAt(50, 150); // Start outside
      mouse.moveTo(95, 95); // End near rectangle edge (should bind as orbit)
      mouse.up();

      const arrow = API.getSelectedElement() as ExcalidrawLinearElement;

      // Arrow should have end binding to rectangle
      expect(arrow.endBinding?.elementId).toBe(rectangle.id);
      expect(arrow.endBinding?.mode).toBe("orbit");
      expect(arrow.startBinding).toBeNull();
    });

    it.skip("should create orbit binding when one of the cursor is inside rectangle", () => {
      // Create a filled solid rectangle
      UI.clickTool("rectangle");
      mouse.downAt(100, 100);
      mouse.moveTo(200, 200);
      mouse.up();

      const rect = API.getSelectedElement();
      API.updateElement(rect, {
        fillStyle: "solid",
        backgroundColor: "#a5d8ff",
      });

      // Draw arrow with endpoint inside the filled rectangle, since only
      // filled bindables bind inside the shape
      UI.clickTool("arrow");
      mouse.downAt(10, 10);
      mouse.moveTo(160, 160);
      mouse.up();

      const arrow = API.getSelectedElement() as ExcalidrawLinearElement;
      expect(arrow.x).toBe(10);
      expect(arrow.y).toBe(10);
      expect(arrow.width).toBeCloseTo(85.75985931287957);
      expect(arrow.height).toBeCloseTo(85.75985931288186);

      // Should bind to the rectangle since endpoint is inside
      expect(arrow.startBinding).toBe(null);
      expect(arrow.endBinding?.elementId).toBe(rect.id);

      const endBinding = arrow.endBinding as FixedPointBinding;
      expect(endBinding.fixedPoint[0]).toBeGreaterThanOrEqual(0);
      expect(endBinding.fixedPoint[0]).toBeLessThanOrEqual(1);
      expect(endBinding.fixedPoint[1]).toBeGreaterThanOrEqual(0);
      expect(endBinding.fixedPoint[1]).toBeLessThanOrEqual(1);

      mouse.reset();

      // Move the bindable
      mouse.downAt(130, 110);
      mouse.moveTo(280, 110);
      mouse.up();

      // Check if the arrow moved
      expect(arrow.x).toBe(10);
      expect(arrow.y).toBe(10);
      expect(arrow.width).toBeCloseTo(234);
      expect(arrow.height).toBeCloseTo(117);

      // Restore bindable
      mouse.reset();
      mouse.downAt(280, 110);
      mouse.moveTo(130, 110);
      mouse.up();

      // Move the arrow out
      mouse.reset();
      mouse.click(10, 10);
      mouse.downAt(96.466, 96.466);
      mouse.moveTo(50, 50);
      mouse.up();

      expect(arrow.startBinding).toBe(null);
      expect(arrow.endBinding).toBe(null);

      // Re-bind the arrow by moving the cursor inside the rectangle
      mouse.reset();
      mouse.downAt(50, 50);
      mouse.moveTo(150, 150);
      mouse.up();

      // Check if the arrow is still on the outside
      expect(arrow.width).toBeCloseTo(86, 0);
      expect(arrow.height).toBeCloseTo(86, 0);
    });
  });

  describe("additional binding behavior", () => {
    beforeEach(async () => {
      mouse.reset();

      await act(() => {
        return setLanguage(defaultLang);
      });
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    it(
      "editing arrow and moving its head to bind it to element A, finalizing the" +
        "editing by clicking on element A should end up selecting A",
      async () => {
        UI.createElement("rectangle", {
          y: 0,
          size: 100,
        });
        // Create arrow bound to rectangle
        UI.clickTool("arrow");
        mouse.down(50, -100);
        mouse.up(0, 80);

        // Edit arrow
        Keyboard.withModifierKeys({ ctrl: true }, () => {
          Keyboard.keyPress(KEYS.ENTER);
        });

        // move arrow head
        mouse.down();
        mouse.up(0, 10);
        expect(API.getSelectedElement().type).toBe("arrow");

        expect(h.state.selectedLinearElement?.isEditing).toBe(true);
        mouse.reset();
        mouse.clickAt(-50, -50);
        expect(h.state.selectedLinearElement?.isEditing).toBe(false);
        expect(API.getSelectedElement().type).toBe("arrow");

        // Edit arrow
        Keyboard.withModifierKeys({ ctrl: true }, () => {
          Keyboard.keyPress(KEYS.ENTER);
        });
        expect(h.state.selectedLinearElement?.isEditing).toBe(true);
        mouse.reset();
        mouse.clickAt(0, 0);
        expect(h.state.selectedLinearElement).toBeNull();
        expect(API.getSelectedElement().type).toBe("rectangle");
      },
    );

    it("should unbind on bound element deletion", () => {
      const rectangle = UI.createElement("rectangle", {
        x: 60,
        y: 0,
        size: 100,
      });

      const arrow = UI.createElement("arrow", {
        x: 0,
        y: 5,
        size: 70,
      });

      expect(arrow.endBinding?.elementId).toBe(rectangle.id);

      mouse.select(rectangle);
      expect(API.getSelectedElement().type).toBe("rectangle");
      Keyboard.keyDown(KEYS.DELETE);
      expect(arrow.endBinding).toBe(null);
    });

    it("should unbind arrow when arrow is resized", () => {
      const rectLeft = UI.createElement("rectangle", {
        x: 0,
        width: 200,
        height: 500,
      });
      const rectRight = UI.createElement("rectangle", {
        x: 400,
        width: 200,
        height: 500,
      });
      UI.clickTool("arrow");
      mouse.reset();
      mouse.clickAt(190, 250);
      mouse.moveTo(220, 200);
      mouse.moveTo(300, 200);
      mouse.clickAt(300, 200);
      mouse.moveTo(340, 251);
      mouse.moveTo(410, 251);
      mouse.clickAt(410, 251);
      mouse.clickAt(410, 251);
      const arrow = h.elements[h.elements.length - 1] as any;

      expect(arrow.startBinding?.elementId).toBe(rectLeft.id);
      expect(arrow.endBinding?.elementId).toBe(rectRight.id);

      // Drag arrow off of bound rectangle range
      const handles = getTransformHandles(
        arrow,
        h.state.zoom,
        arrayToMap(h.elements),
        "mouse",
      ).se!;

      const elX = handles[0] + handles[2] / 2;
      const elY = handles[1] + handles[3] / 2;
      // move first, as a real pointer would — the hover state from the spot
      // where arrow creation finished must clear before the pointerdown
      mouse.moveTo(elX, elY);
      mouse.downAt(elX, elY);
      mouse.moveTo(300, 400);
      mouse.up();

      expect(arrow.startBinding).toBe(null);
      expect(arrow.endBinding).toBe(null);
    });

    it("should unbind arrow when arrow is rotated", () => {
      const rectLeft = UI.createElement("rectangle", {
        x: 0,
        width: 200,
        height: 500,
      });
      const rectRight = UI.createElement("rectangle", {
        x: 400,
        width: 200,
        height: 500,
      });

      UI.clickTool("arrow");
      mouse.reset();
      mouse.clickAt(190, 250);
      mouse.moveTo(220, 200);
      mouse.moveTo(300, 200);
      mouse.clickAt(300, 200);
      mouse.moveTo(350, 251);
      mouse.moveTo(410, 251);
      mouse.clickAt(410, 251);
      mouse.clickAt(410, 251);

      const arrow = API.getSelectedElement() as ExcalidrawArrowElement;

      expect(arrow.startBinding?.elementId).toBe(rectLeft.id);
      expect(arrow.endBinding?.elementId).toBe(rectRight.id);

      const rotation = getTransformHandles(
        arrow,
        h.state.zoom,
        arrayToMap(h.elements),
        "mouse",
      ).rotation!;
      const rotationHandleX = rotation[0] + rotation[2] / 2;
      const rotationHandleY = rotation[1] + rotation[3] / 2;
      mouse.reset();
      mouse.down(rotationHandleX, rotationHandleY);
      mouse.move(300, 400);
      mouse.up();
      expect(arrow.angle).toBeGreaterThan(0.7 * Math.PI);
      expect(arrow.angle).toBeLessThan(1.3 * Math.PI);
      expect(arrow.startBinding).toBeNull();
      expect(arrow.endBinding).toBeNull();
    });

    it("should not unbind when duplicating via selection group", () => {
      const rectLeft = UI.createElement("rectangle", {
        x: 0,
        width: 200,
        height: 500,
      });
      const rectRight = UI.createElement("rectangle", {
        x: 400,
        y: 200,
        width: 200,
        height: 500,
      });
      const arrow = UI.createElement("arrow", {
        x: 190,
        y: 250,
        width: 217,
        height: 1,
      });
      expect(arrow.startBinding?.elementId).toBe(rectLeft.id);
      expect(arrow.endBinding?.elementId).toBe(rectRight.id);

      mouse.downAt(-100, -100);
      mouse.moveTo(0, 0);
      mouse.moveTo(650, 750);
      mouse.up(0, 0);

      expect(API.getSelectedElements().length).toBe(3);

      mouse.moveTo(5, 5);
      Keyboard.withModifierKeys({ alt: true }, () => {
        mouse.downAt(5, 5);
        mouse.moveTo(1000, 1000);
        mouse.up(0, 0);

        expect(window.h.elements.length).toBe(6);
        window.h.elements.forEach((element) => {
          if (isLinearElement(element)) {
            expect(element.startBinding).not.toBe(null);
            expect(element.endBinding).not.toBe(null);
          } else {
            expect(element.boundElements).not.toBe(null);
          }
        });
      });
    });
  });

  describe("to text elements", () => {
    beforeEach(async () => {
      mouse.reset();

      await act(() => {
        return setLanguage(defaultLang);
      });
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    it("should update binding when text containerized", async () => {
      const rectangle1 = API.createElement({
        type: "rectangle",
        id: "rectangle1",
        width: 100,
        height: 100,
        boundElements: [
          { id: "arrow1", type: "arrow" },
          { id: "arrow2", type: "arrow" },
        ],
      });

      const arrow1 = API.createElement({
        type: "arrow",
        id: "arrow1",
        points: [pointFrom(0, 0), pointFrom(0, -87.45777932247563)],
        startBinding: {
          elementId: "rectangle1",
          fixedPoint: [0.5, 1],
          mode: "orbit",
        },
        endBinding: {
          elementId: "text1",
          fixedPoint: [1, 0.5],
          mode: "orbit",
        },
      });

      const arrow2 = API.createElement({
        type: "arrow",
        id: "arrow2",
        points: [pointFrom(0, 0), pointFrom(0, -87.45777932247563)],
        startBinding: {
          elementId: "text1",
          fixedPoint: [0.5, 1],
          mode: "orbit",
        },
        endBinding: {
          elementId: "rectangle1",
          fixedPoint: [1, 0.5],
          mode: "orbit",
        },
      });

      const text1 = API.createElement({
        type: "text",
        id: "text1",
        text: "ola",
        boundElements: [
          { id: "arrow1", type: "arrow" },
          { id: "arrow2", type: "arrow" },
        ],
      });

      API.setElements([rectangle1, arrow1, arrow2, text1]);

      API.setSelectedElements([text1]);

      expect(h.state.selectedElementIds[text1.id]).toBe(true);

      API.executeAction(actionWrapTextInContainer);

      // new text container will be placed before the text element
      const container = h.elements.at(-2)!;

      expect(container.type).toBe("rectangle");
      expect(container.id).not.toBe(rectangle1.id);

      expect(container).toEqual(
        expect.objectContaining({
          boundElements: expect.arrayContaining([
            {
              type: "text",
              id: text1.id,
            },
            {
              type: "arrow",
              id: arrow1.id,
            },
            {
              type: "arrow",
              id: arrow2.id,
            },
          ]),
        }),
      );

      expect(arrow1.startBinding?.elementId).toBe(rectangle1.id);
      expect(arrow1.endBinding?.elementId).toBe(container.id);
      expect(arrow2.startBinding?.elementId).toBe(container.id);
      expect(arrow2.endBinding?.elementId).toBe(rectangle1.id);
    });

    it("should keep binding on text update", async () => {
      const text = API.createElement({
        type: "text",
        text: "ola",
        x: 60,
        y: 0,
        width: 100,
        height: 100,
      });

      API.setElements([text]);

      const arrow = UI.createElement("arrow", {
        x: 0,
        y: 0,
        size: 65,
      });

      expect(arrow.endBinding?.elementId).toBe(text.id);

      // delete text element by submitting empty text
      // -------------------------------------------------------------------------

      UI.clickTool("text");

      mouse.clickAt(text.x + 50, text.y + 50);
      const editor = await getTextEditor();

      expect(editor).not.toBe(null);

      fireEvent.change(editor, { target: { value: "asdasdasdasdas" } });
      fireEvent.keyDown(editor, { key: KEYS.ESCAPE });

      expect(document.querySelector(TEXT_EDITOR_SELECTOR)).toBe(null);
      expect(arrow.endBinding?.elementId).toBe(text.id);
    });

    it("should unbind on text element deletion by submitting empty text", async () => {
      const text = API.createElement({
        type: "text",
        text: "¡olá!",
        x: 60,
        y: 0,
        width: 100,
        height: 100,
      });

      API.setElements([text]);

      const arrow = UI.createElement("arrow", {
        x: 0,
        y: 0,
        size: 65,
      });

      expect(arrow.endBinding?.elementId).toBe(text.id);

      // edit text element and submit
      // -------------------------------------------------------------------------

      UI.clickTool("text");

      mouse.clickAt(text.x + 50, text.y + 50);

      const editor = await getTextEditor();

      fireEvent.change(editor, { target: { value: "" } });
      fireEvent.keyDown(editor, { key: KEYS.ESCAPE });

      expect(document.querySelector(TEXT_EDITOR_SELECTOR)).toBe(null);
      expect(arrow.endBinding).toBe(null);
    });
  });
});

describe("binding to a point-like (sub-pixel) element", () => {
  beforeEach(async () => {
    mouse.reset();
    await act(() => setLanguage(defaultLang));
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  // Regression: binding to a zero/near-zero-size element used to yield an
  // enormous fixedPoint ratio (offset / ~0), which exploded into an arrow
  // hundreds of thousands of px wide once the element was resized to a normal
  // size
  it.each([
    ["simple", false],
    ["elbow", true],
  ])(
    "%s arrow binds to the center and stays put when the element grows",
    (_label, elbowed) => {
      const rect = API.createElement({
        type: "rectangle",
        x: 200,
        y: 50,
        width: 0.00005,
        height: 0.00005,
      }) as NonDeleted<ExcalidrawBindableElement>;
      const arrow = API.createElement({
        type: "arrow",
        elbowed,
        x: 0,
        y: 50,
        width: 195,
        height: 0,
        points: [pointFrom(0, 0), pointFrom(195, 0)],
      }) as NonDeleted<ExcalidrawArrowElement>;
      API.setElements([rect, arrow]);

      bindBindingElement(arrow, rect, "orbit", "end", h.scene, DEFAULT_ZOOM);

      const endBinding = arrow.endBinding as FixedPointBinding;
      expect(endBinding.elementId).toBe(rect.id);
      // Point-like element => bind to center (0.5 is normalized to 0.5001)
      expect(endBinding.fixedPoint[0]).toBeCloseTo(0.5001);
      expect(endBinding.fixedPoint[1]).toBeCloseTo(0.5001);

      // Grow the element to a normal size and let bound arrows follow
      h.scene.mutateElement(rect, { width: 300, height: 200 });
      updateBoundElements(rect, h.scene);

      // The arrow endpoint must track the element (its center), not fly off
      expect(Math.abs(arrow.width)).toBeLessThan(1000);
      expect(Math.abs(arrow.height)).toBeLessThan(1000);
    },
  );
});

describe("rebinding an arrow end to another element", () => {
  beforeEach(async () => {
    mouse.reset();
    await act(() => setLanguage(defaultLang));
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  const setup = (elbowed: boolean) => {
    const a = API.createElement({
      type: "rectangle",
      x: 200,
      y: 0,
      width: 100,
      height: 100,
    }) as NonDeleted<ExcalidrawBindableElement>;
    const b = API.createElement({
      type: "rectangle",
      x: 200,
      y: 300,
      width: 100,
      height: 100,
    }) as NonDeleted<ExcalidrawBindableElement>;
    const arrow = API.createElement({
      type: "arrow",
      elbowed,
      x: 0,
      y: 50,
      width: 195,
      height: 0,
      points: [pointFrom(0, 0), pointFrom(195, 0)],
    }) as NonDeleted<ExcalidrawArrowElement>;
    API.setElements([a, b, arrow]);

    return { a, b, arrow };
  };

  it.each([
    ["simple", false],
    ["elbow", true],
  ])(
    "drops the %s arrow from the element its end was bound to",
    (_label, elbowed) => {
      const { a, b, arrow } = setup(elbowed);

      bindBindingElement(arrow, a, "orbit", "end", h.scene, DEFAULT_ZOOM);
      expect(a.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);

      bindBindingElement(arrow, b, "orbit", "end", h.scene, DEFAULT_ZOOM);

      expect(arrow.endBinding?.elementId).toBe(b.id);
      expect(a.boundElements ?? []).toEqual([]);
      expect(b.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
    },
  );

  it.each([
    ["simple", false],
    ["elbow", true],
  ])(
    "keeps the %s arrow on the element its other end is still bound to",
    (_label, elbowed) => {
      const { a, b, arrow } = setup(elbowed);

      bindBindingElement(arrow, a, "orbit", "start", h.scene, DEFAULT_ZOOM);
      bindBindingElement(arrow, a, "orbit", "end", h.scene, DEFAULT_ZOOM);
      expect(a.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);

      bindBindingElement(arrow, b, "orbit", "end", h.scene, DEFAULT_ZOOM);

      expect(arrow.startBinding?.elementId).toBe(a.id);
      expect(arrow.endBinding?.elementId).toBe(b.id);
      expect(a.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
      expect(b.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
    },
  );
});

describe("updateBoundElements with a render environment", () => {
  it("re-measures bound arrow labels with the given environment", () => {
    const renderEnvironment: RenderEnvironment = {
      createCanvas: () => document.createElement("canvas"),
      createImage: () => ({} as HTMLImageElement),
      textMetrics: { getLineWidth: (text) => text.length * 5 },
    };
    const scene = new Scene(
      convertToExcalidrawElements(
        [
          { type: "rectangle", id: "A", x: 0, y: 0, width: 100, height: 100 },
          { type: "rectangle", id: "B", x: 400, y: 0, width: 100, height: 100 },
          {
            type: "arrow",
            x: 100,
            y: 50,
            points: [pointFrom(0, 0), pointFrom(300, 0)],
            start: { id: "A" },
            end: { id: "B" },
            label: { text: "aaaa bbbb cccc dddd eeee ffff" },
          },
        ],
        { regenerateIds: false, renderEnvironment },
      ),
      { skipValidation: true },
    );
    const label = scene
      .getNonDeletedElements()
      .find((element) => element.type === "text") as ExcalidrawTextElement;
    const rectB = scene.getElement(
      "B",
    ) as NonDeleted<ExcalidrawBindableElement>;

    expect(label.text).toBe("aaaa bbbb cccc dddd eeee ffff");
    expect(label.width).toBe(145);

    // as the drag does: move a bound shape, then its arrows (whose label the
    // default metrics would wrap after "dddd", 190px wide)
    scene.mutateElement(rectB, { x: rectB.x + 1 });
    updateBoundElements(rectB, scene, { renderEnvironment });

    expect(label.text).toBe("aaaa bbbb cccc dddd eeee ffff");
    expect(label.width).toBe(145);
  });
});

describe("BoundElement.rebindAffected", () => {
  it("adds an arrow to the boundElements of an element that's never had anything bound", () => {
    const rect = API.createElement({
      type: "rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    expect(rect.boundElements).toBe(null);
    const arrow = API.createElement({
      type: "arrow",
      x: 200,
      y: 50,
      width: 100,
      height: 0,
      points: [pointFrom(0, 0), pointFrom(100, 0)],
      startBinding: {
        elementId: rect.id,
        fixedPoint: [1, 0.5],
        mode: "orbit",
      },
    });
    const elements = arrayToMap([rect, arrow]);

    BoundElement.rebindAffected(elements, arrow, (element, updates) =>
      Object.assign(element, updates),
    );

    expect(rect.boundElements).toEqual([{ id: arrow.id, type: "arrow" }]);
  });
});
