import { arrayToMap } from "@excalidraw/common";
import { pointFrom } from "@excalidraw/math";
import {
  convertToExcalidrawElements,
  resizeMultipleElements,
} from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { LocalPoint, Radians } from "@excalidraw/math";
import type {
  ExcalidrawArrowElement,
  ExcalidrawEllipseElement,
} from "@excalidraw/element/types";

import { actionFlipHorizontal } from "../actions/actionFlip";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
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
    await render(<Excalidraw handleKeyboardGlobally={true} />);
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

  it("sweeps a selected wedge by its side", () => {
    // the bottom right quarter, which ends straight down from the centre
    const wedge = quarter(0);
    API.updateScene({
      elements: [wedge],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    API.setSelectedElements([wedge]);
    const arc = () => (h.elements[0] as ExcalidrawEllipseElement).arc!;
    const mouse = new Pointer("mouse");

    // dragged to the left of the centre, that side goes there with the
    // pointer
    mouse.downAt(100, 150);
    mouse.moveTo(20, 100);
    expect(arc().start).toBe(0);
    expect(arc().sweep).toBeCloseTo(Math.PI);
    // and on around, past where the wedge starts: that's all of the ellipse
    mouse.moveTo(100, 20);
    mouse.moveTo(180, 100);
    mouse.moveTo(150, 150);
    expect(arc().sweep).toBe(Math.PI * 2);
    mouse.upAt(150, 150);

    // (the drag is one change to undo)
    Keyboard.undo();
    expect(arc().sweep).toBe(QUARTER);
  });

  it("keeps a wedge's dragged side at the pointer, all around the ellipse", () => {
    // the bottom right quarter again, dragged by the side it ends at
    const wedge = quarter(0);
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const sweep = () => (h.elements[0] as ExcalidrawEllipseElement).arc!.sweep;
    const mouse = new Pointer("mouse");
    // (the pointer at an angle clockwise from where the wedge starts, in
    // half turns)
    const moveTo = (halfTurns: number) =>
      mouse.moveTo(
        100 + 50 * Math.cos(halfTurns * Math.PI),
        100 + 50 * Math.sin(halfTurns * Math.PI),
      );

    mouse.downAt(100, 150);
    // back past where the wedge starts, which leaves next to nothing of it
    moveTo(0);
    moveTo(-0.5);
    moveTo(-0.9);
    expect(sweep()).toBeLessThan(0.1);
    // on that way around the ellipse, the pointer is where the side of a
    // large wedge is rather than half a turn behind a small one's
    moveTo(-1.2);
    expect(sweep()).toBeCloseTo(0.8 * Math.PI);
    moveTo(-1.7);
    expect(sweep()).toBeCloseTo(0.3 * Math.PI);
    // and back the other way from there
    moveTo(-1.5);
    expect(sweep()).toBeCloseTo(0.5 * Math.PI);
    mouse.upAt();
  });

  it("turns a selected wedge around its ellipse by the side it starts at", () => {
    // the bottom right quarter, which starts to the right of the centre
    const wedge = quarter(0);
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const mouse = new Pointer("mouse");

    mouse.downAt(150, 100);
    mouse.moveTo(100, 160);
    mouse.upAt(100, 160);

    // it's the bottom left quarter now
    const { arc } = h.elements[0] as ExcalidrawEllipseElement;
    expect(arc!.start).toBeCloseTo(Math.PI / 2);
    expect(arc!.sweep).toBe(QUARTER);
  });

  it("sweeps a thin selected wedge from anywhere on it", () => {
    const wedge = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
      arc: { start: 0 as Radians, sweep: 0.05 as Radians },
    });
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const mouse = new Pointer("mouse");

    // by the centre, which isn't a part of a side that's dragged otherwise
    // (and from where a press would move another wedge)
    mouse.downAt(103, 100);
    mouse.moveTo(100, 160);
    mouse.upAt(100, 160);

    expect(h.elements[0]).toEqual(expect.objectContaining({ x: 0, y: 0 }));
    const { arc } = h.elements[0] as ExcalidrawEllipseElement;
    expect(arc!.start).toBe(0);
    expect(arc!.sweep).toBeCloseTo(Math.PI / 2 + 0.05, 1);
  });

  describe("arrows drawn to a wedge", () => {
    // to the bottom right quarter, whose sides run right and down from the
    // centre at [100, 100]
    const drawArrow = (
      type: "round" | "elbow",
      from: [number, number],
      to: [number, number],
    ) => {
      API.setElements([quarter(0)]);
      UI.clickTool("arrow");
      API.setAppState({ currentItemArrowType: type });
      const mouse = new Pointer("mouse");
      mouse.downAt(...from);
      mouse.moveTo(...to);
      mouse.upAt(...to);

      return h.elements[1] as ExcalidrawArrowElement;
    };

    it("aims an arrow at the middle of its way through the wedge", () => {
      // from the right, to just short of the arc. Straight on, the wedge is
      // from there to the side it ends at (which is where its ellipse's
      // centre line is, too)
      const arrow = drawArrow("round", [300, 150], [192, 150]);
      const arcX = 100 + Math.sqrt(100 ** 2 - 50 ** 2);

      expect(arrow.endBinding).toEqual(
        expect.objectContaining({ elementId: h.elements[0].id, mode: "orbit" }),
      );
      expect(arrow.endBinding!.fixedPoint[0] * 200).toBeCloseTo(
        (100 + arcX) / 2,
        0,
      );
      expect(arrow.endBinding!.fixedPoint[1] * 200).toBeCloseTo(150, 0);
    });

    it("binds an elbow arrow to the side of the wedge it's drawn to", () => {
      // from the left to just inside the side the wedge ends at: which is
      // below the centre of its ellipse, but on the left of the wedge
      const arrow = drawArrow("elbow", [-100, 150], [110, 150]);
      const [endX, endY] = arrow.points[arrow.points.length - 1];

      expect(arrow.points.length).toBe(2);
      expect(arrow.x + endX).toBeLessThan(100);
      expect(arrow.x + endX).toBeGreaterThan(85);
      expect(arrow.y + endY).toBeCloseTo(150);
    });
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

  it("flips a labeled wedge in place", () => {
    const [wedge, label] = convertToExcalidrawElements([
      {
        type: "ellipse",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        arc: { start: 0 as Radians, sweep: QUARTER },
        label: { text: "Apples" },
      },
    ]);
    API.setElements([wedge, label]);
    API.setSelectedElements([wedge]);

    API.executeAction(actionFlipHorizontal);

    // its label, outside of the ellipse, is no part of what it's flipped in
    expect(h.elements[0]).toEqual(
      expect.objectContaining({ x: 0, y: 0, width: 200, height: 200 }),
    );
    // (and is on the left of the ellipse now)
    expect(h.elements[1].x + h.elements[1].width).toBeLessThan(100);
  });

  it("keeps a wedge's size when it's swept to all of its ellipse and back", () => {
    // a small slice with a tall label, which the whole ellipse grows to fit
    const [wedge, label] = convertToExcalidrawElements([
      {
        type: "ellipse",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        arc: { start: 0 as Radians, sweep: QUARTER },
        label: { text: "A\nlabel\nof\nfive\nlines" },
      },
    ]);
    API.setElements([wedge, label]);
    API.setSelectedElements([wedge]);
    const mouse = new Pointer("mouse");
    const moveTo = (halfTurns: number) =>
      mouse.moveTo(
        50 + 30 * Math.cos(halfTurns * Math.PI),
        50 + 30 * Math.sin(halfTurns * Math.PI),
      );

    // by the side it ends at, all the way around
    mouse.downAt(50, 80);
    moveTo(1);
    moveTo(1.5);
    moveTo(2.1);
    expect(h.elements[0].height).toBeGreaterThan(100);
    moveTo(1.5);
    moveTo(1);
    moveTo(0.5);
    mouse.upAt();

    expect(h.elements[0]).toEqual(
      expect.objectContaining({ x: 0, y: 0, width: 100, height: 100 }),
    );
  });

  it("doesn't drag a wedge by what its frame clips of its side", () => {
    // the bottom right quarter, of which the frame shows the left half
    const frame = API.createElement({ type: "frame", width: 150, height: 250 });
    const wedge = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
      frameId: frame.id,
      arc: { start: 0 as Radians, sweep: QUARTER },
    });
    API.setElements([frame, wedge]);
    API.setSelectedElements([wedge]);
    const mouse = new Pointer("mouse");

    // on the side it starts at, right of the frame
    mouse.downAt(170, 100);
    mouse.moveTo(170, 160);
    mouse.upAt();

    expect((h.elements[1] as ExcalidrawEllipseElement).arc!.start).toBe(0);

    // (which it doesn't once frames aren't set to clip: it's there to see)
    API.setAppState({
      frameRendering: { ...h.state.frameRendering, clip: false },
    });
    API.setSelectedElements([wedge]);
    mouse.downAt(170, 100);
    mouse.moveTo(100, 170);
    mouse.upAt();

    expect((h.elements[1] as ExcalidrawEllipseElement).arc!.start).toBeCloseTo(
      QUARTER,
    );
  });

  it("leaves a wedge where a collaborator puts it as its side is dragged", () => {
    const wedge = quarter(0);
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const mouse = new Pointer("mouse");

    mouse.downAt(100, 150);
    mouse.moveTo(60, 150);
    // (moved and resized from elsewhere, mid-drag)
    act(() => {
      h.app.scene.mutateElement(h.elements[0], {
        x: 60,
        y: 30,
        width: 260,
        height: 180,
      });
    });
    mouse.moveTo(60, 140);
    mouse.upAt();

    expect(h.elements[0]).toEqual(
      expect.objectContaining({ x: 60, y: 30, width: 260, height: 180 }),
    );
  });

  it("leaves a thin wedge's ellipse to be resized by its border", () => {
    // 2° of a circle, to the right of its centre: all of it is dragged as
    // its side is, but for where the selection's border crosses it
    const wedge = API.createElement({
      type: "ellipse",
      width: 200,
      height: 200,
      arc: { start: -0.0175 as Radians, sweep: 0.035 as Radians },
    });
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);

    UI.resize(wedge, "e", [40, 0]);

    expect(h.elements[0].width).toBe(240);
    expect((h.elements[0] as ExcalidrawEllipseElement).arc!.sweep).toBe(0.035);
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
