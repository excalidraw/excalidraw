import { arrayToMap } from "@excalidraw/common";
import { lineSegment, pointFrom } from "@excalidraw/math";
import {
  convertToExcalidrawElements,
  distanceToElement,
  flipEllipseArc,
  getElementLineSegments,
  getElementsWithinSelection,
  hitElementItself,
  intersectElementWithLineSegment,
  isEllipseArcElement,
  mutateElement,
  normalizeEllipseArc,
  ShapeCache,
} from "@excalidraw/element";

import type { GlobalPoint, Radians } from "@excalidraw/math";
import type {
  ExcalidrawEllipseElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { getLassoSelectedElementIds } from "../../lasso/utils";

import { API } from "../helpers/api";

const QUARTER = Math.PI / 2;

// a 200 x 100 ellipse centred at [100, 50], of which the bottom right quarter
// (3 o'clock to 6 o'clock) is drawn
const wedge = (props: Parameters<typeof API.createElement>[0] = {}) =>
  API.createElement({
    type: "ellipse",
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    backgroundColor: "#ffc9c9",
    fillStyle: "solid",
    arc: { start: 0 as Radians, sweep: QUARTER as Radians },
    ...props,
  });

const isHit = (element: ReturnType<typeof wedge>, x: number, y: number) =>
  hitElementItself({
    point: pointFrom<GlobalPoint>(x, y),
    element,
    threshold: 1,
    elementsMap: arrayToMap([element]),
  });

describe("ellipse arc", () => {
  it("is hit only on the wedge that's drawn", () => {
    const element = wedge();

    // inside the wedge, and on its arc and edges
    expect(isHit(element, 140, 70)).toBe(true);
    expect(isHit(element, 200, 50)).toBe(true);
    expect(isHit(element, 100, 100)).toBe(true);
    expect(isHit(element, 150, 50)).toBe(true);
    // inside the ellipse, in each of the quarters that aren't drawn
    expect(isHit(element, 140, 30)).toBe(false);
    expect(isHit(element, 60, 30)).toBe(false);
    expect(isHit(element, 60, 70)).toBe(false);
    // on the ellipse's outline, away from the arc
    expect(isHit(element, 100, 0)).toBe(false);
    expect(isHit(element, 0, 50)).toBe(false);
  });

  it("is hit where the wedge is once rotated", () => {
    // a quarter turn clockwise moves the wedge below the centre, to the left
    const element = wedge({ angle: QUARTER as Radians });

    expect(isHit(element, 90, 90)).toBe(true);
    expect(isHit(element, 140, 70)).toBe(false);
  });

  it("measures distance to the wedge's outline, not the ellipse's", () => {
    const element = wedge();
    const elementsMap = arrayToMap([element]);

    // straight above the centre: the edge along 3 o'clock is the closest
    expect(
      distanceToElement(element, elementsMap, pointFrom<GlobalPoint>(100, 20)),
    ).toBeCloseTo(30);
    expect(
      distanceToElement(element, elementsMap, pointFrom<GlobalPoint>(220, 50)),
    ).toBeCloseTo(20);
  });

  it("is crossed by a segment at its edges and its arc only", () => {
    const element = wedge();
    const crossings = (
      [x1, y1]: [number, number],
      [x2, y2]: [number, number],
    ) =>
      intersectElementWithLineSegment(
        element,
        arrayToMap([element]),
        lineSegment(
          pointFrom<GlobalPoint>(x1, y1),
          pointFrom<GlobalPoint>(x2, y2),
        ),
      );

    // down through the edge along 3 o'clock and out through the arc
    const downwards = crossings([150, 0], [150, 120]);
    expect(downwards.length).toBe(2);
    expect(downwards.map(([, y]) => Math.round(y)).sort()).toEqual([50, 93]);
    // towards the centre along the middle of the wedge
    const inwards = crossings([240, 120], [120, 60]);
    expect(inwards.length).toBe(1);
    expect(inwards[0][0]).toBeCloseTo(100 + 100 * Math.SQRT1_2);
    // through the part of the ellipse that isn't drawn
    expect(crossings([50, 0], [50, 49])).toEqual([]);
  });

  it("is hit by what's left of it once its arc changes in place", () => {
    const element = wedge({ arc: null }) as ExcalidrawEllipseElement;
    // the same point, tested before and after
    expect(isHit(element as NonDeleted<typeof element>, 60, 30)).toBe(true);

    mutateElement(element, arrayToMap([element]), {
      arc: { start: 0 as Radians, sweep: QUARTER as Radians },
    });

    expect(isHit(element as NonDeleted<typeof element>, 60, 30)).toBe(false);
  });

  it("is box-selected by what's drawn of it", () => {
    const element = wedge();
    const select = (
      mode: "contain" | "overlap",
      [x, y, width, height]: [number, number, number, number],
    ) =>
      getElementsWithinSelection(
        [element],
        // the selection box
        API.createElement({ type: "rectangle", x, y, width, height }),
        arrayToMap([element]),
        true,
        mode,
      ).length;

    // wrapping the wedge alone, and the rest of its ellipse alone
    expect(select("contain", [95, 45, 110, 60])).toBe(1);
    expect(select("contain", [-5, -5, 100, 110])).toBe(0);
    // touching the wedge, and the top of the ellipse where nothing is drawn
    expect(select("overlap", [150, 60, 100, 100])).toBe(1);
    expect(select("overlap", [50, -20, 100, 40])).toBe(0);
  });

  it("is lassoed by what's drawn of it", () => {
    const element = wedge();
    const lasso = (...path: [number, number][]) =>
      getLassoSelectedElementIds({
        lassoPath: path.map(([x, y]) => pointFrom<GlobalPoint>(x, y)),
        elements: [element],
        elementsMap: arrayToMap([element]),
        elementsSegments: new Map([
          [element.id, getElementLineSegments(element, arrayToMap([element]))],
        ]),
        intersectedElements: new Set(),
        enclosedElements: new Set(),
        mode: "contain",
      }).selectedElementIds.length;

    // around the wedge alone, and around the rest of its ellipse alone
    expect(lasso([95, 45], [205, 45], [205, 105], [95, 105])).toBe(1);
    expect(lasso([-5, -5], [95, -5], [95, 105], [-5, 105])).toBe(0);
  });

  it("is redrawn when its arc changes in place", () => {
    const element = wedge() as ExcalidrawEllipseElement;
    const shape = ShapeCache.generateElementShape(element, null);
    expect(ShapeCache.generateElementShape(element, null)).toBe(shape);

    mutateElement(element, arrayToMap([element]), {
      arc: { start: 0 as Radians, sweep: Math.PI as Radians },
    });

    expect(ShapeCache.generateElementShape(element, null)).not.toBe(shape);
  });

  it("normalizes to no arc when it's invalid or the default whole ellipse", () => {
    const whole = Math.PI * 2;
    expect(normalizeEllipseArc({ start: 1, sweep: 0 })).toBe(null);
    expect(normalizeEllipseArc({ start: NaN, sweep: 1 })).toBe(null);
    expect(normalizeEllipseArc({ start: -QUARTER, sweep: 1 })).toEqual({
      start: 3 * QUARTER,
      sweep: 1,
    });
    // the whole ellipse says nothing from the default start, at 12 o'clock...
    expect(normalizeEllipseArc({ start: 3 * QUARTER, sweep: whole })).toBe(
      null,
    );
    expect(API.createElement({ type: "ellipse" })).toHaveProperty("arc", null);
    // ...and from elsewhere keeps the start
    expect(normalizeEllipseArc({ start: 1, sweep: 7 })).toEqual({
      start: 1,
      sweep: whole,
    });
  });

  it("is a whole ellipse when its arc sweeps all of it", () => {
    const element = wedge({
      arc: { start: 1 as Radians, sweep: (Math.PI * 2) as Radians },
    });

    expect(isEllipseArcElement(element)).toBe(false);
    // where the quarter wedge isn't
    expect(isHit(element, 60, 30)).toBe(true);
  });

  it("is created with its arc from a skeleton", () => {
    const [ellipse] = convertToExcalidrawElements([
      {
        type: "ellipse",
        x: 0,
        y: 0,
        arc: { start: 0 as Radians, sweep: QUARTER as Radians },
      },
    ]);

    expect(ellipse).toHaveProperty("arc", { start: 0, sweep: QUARTER });

    // (as the types have it: an ellipse an arrow starts at takes an arc too,
    // other shapes don't)
    const arc = { start: 0 as Radians, sweep: QUARTER as Radians };
    const skeletons: NonNullable<
      Parameters<typeof convertToExcalidrawElements>[0]
    > = [
      { type: "arrow", x: 0, y: 0, start: { type: "ellipse", arc } },
      // @ts-expect-error
      { type: "rectangle", x: 0, y: 0, arc },
    ];
    expect(skeletons.length).toBe(2);
  });

  it("mirrors the arc when flipped", () => {
    const arc = { start: 0 as Radians, sweep: QUARTER as Radians };

    // bottom right quarter -> bottom left, top right, top left
    expect(flipEllipseArc(arc, true, false)!.start).toBeCloseTo(QUARTER);
    expect(flipEllipseArc(arc, false, true)!.start).toBeCloseTo(3 * QUARTER);
    expect(flipEllipseArc(arc, true, true)!.start).toBeCloseTo(Math.PI);
  });
});
