import { arrayToMap } from "@excalidraw/common";
import { pointFrom } from "@excalidraw/math";
import {
  convertToExcalidrawElements,
  resizeMultipleElements,
} from "@excalidraw/element";

import type { LocalPoint, Radians } from "@excalidraw/math";
import type {
  ExcalidrawArrowElement,
  ExcalidrawEllipseElement,
} from "@excalidraw/element/types";

import { actionFlipHorizontal } from "../actions/actionFlip";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, render } from "./test-utils";

const { h } = window;

const QUARTER = (Math.PI / 2) as Radians;

// a quarter of a 200 x 200 circle at [0, 0]
const quarter = (start: number) =>
  API.createElement({
    type: "ellipse",
    width: 200,
    height: 200,
    arc: { start: start as Radians, sweep: QUARTER },
  });

describe("ellipse arcs in the editor", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  it("hits a selected wedge on the wedge, not on its ellipse's box", () => {
    // two slices of one pie: the bottom right and the bottom left quarter
    const selected = quarter(0);
    const neighbor = quarter(QUARTER);
    API.setElements([selected, neighbor]);
    API.setSelectedElements([selected]);

    expect(h.app.hitElement(150, 150, selected)).toBe(true);
    expect(h.app.hitElement(50, 150, selected)).toBe(false);
    expect(h.app.hitElement(50, 50, selected)).toBe(false);
  });

  it("puts a wedge's label outside its ellipse, at its centre line", () => {
    const [wedge, label] = convertToExcalidrawElements([
      {
        type: "ellipse",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        arc: { start: 0 as Radians, sweep: QUARTER },
        // (one that takes two lines)
        label: { text: "A label that is rather long" },
      },
    ]);
    API.setElements([wedge, label]);
    API.setSelectedElements([wedge]);

    // the ellipse stays as it is, rather than growing to fit the label
    expect(label).toEqual(
      expect.objectContaining({ text: expect.stringContaining("\n") }),
    );
    expect(wedge).toEqual(expect.objectContaining({ width: 200, height: 200 }));
    // to the right of the wedge's centre line, which runs down and right
    // from the centre: the middle of its left side is on the line
    const centerX = label.x + label.width / 2;
    const centerY = label.y + label.height / 2;
    expect(label.x - 100).toBeGreaterThan(0);
    expect(label.x - 100).toBeCloseTo(centerY - 100);
    // as close to the circle as the gap lets its nearest corner be
    expect(Math.hypot(label.x - 100, label.y - 100)).toBeCloseTo(108);
    // and it's a part of the selected wedge still
    expect(h.app.hitElement(centerX, centerY, wedge)).toBe(true);
  });

  it("keeps the label of a turned wedge upright", () => {
    const labeled = (angle: number, start: number) =>
      convertToExcalidrawElements([
        {
          type: "ellipse",
          x: 0,
          y: 0,
          width: 200,
          height: 200,
          angle: angle as Radians,
          arc: { start: start as Radians, sweep: QUARTER },
          label: { text: "A label" },
        },
      ])[1];

    // turning a circle is no different from moving its arc's start
    const turned = labeled(1, 0);
    const moved = labeled(0, 1);

    expect(turned.angle).toBe(0);
    expect(turned.x).toBeCloseTo(moved.x);
    expect(turned.y).toBeCloseTo(moved.y);
  });

  it("keeps an arrow on a wedge that's flipped", () => {
    const wedge = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
      arc: { start: 0 as Radians, sweep: QUARTER },
      boundElements: [{ id: "arrow", type: "arrow" }],
    });
    // ends in the wedge, which is the bottom right quarter
    const arrow = API.createElement({
      id: "arrow",
      type: "arrow",
      x: 300,
      y: 150,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(-140, 0)],
      endBinding: {
        elementId: wedge.id,
        fixedPoint: [0.8, 0.75],
        mode: "inside",
      },
    });
    API.setElements([wedge, arrow]);
    API.setSelectedElements([wedge]);

    API.executeAction(actionFlipHorizontal);

    // the wedge is the bottom left quarter now, and the arrow ends in it
    const flipped = h.elements[0] as ExcalidrawEllipseElement;
    expect(flipped.arc!.start).toBeCloseTo(QUARTER);
    expect(
      (h.elements[1] as ExcalidrawArrowElement).endBinding!.fixedPoint[0],
    ).toBeCloseTo(0.2);
  });

  it("unmirrors a wedge when a resize flips a selection and flips it back", () => {
    const wedge = quarter(0);
    const rectangle = API.createElement({ type: "rectangle", x: 300 });
    API.setElements([wedge, rectangle]);
    const originalElementsMap = arrayToMap(
      h.elements.map((element) => ({ ...element })),
    );
    const resize = (flipByX: boolean) =>
      act(() => {
        resizeMultipleElements(
          h.app.scene.getNonDeletedElements(),
          h.app.scene.getNonDeletedElementsMap(),
          "e",
          h.app.scene,
          originalElementsMap,
          { flipByX },
        );
      });
    const arc = () => (h.elements[0] as ExcalidrawEllipseElement).arc!;

    resize(true);
    expect(arc().start).toBeCloseTo(QUARTER);
    // dragged back across within the same resize
    resize(false);
    expect(arc().start).toBeCloseTo(0);
  });
});
