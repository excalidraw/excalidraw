import { vi } from "vitest";

import { arrayToMap } from "@excalidraw/common";
import { pointFrom } from "@excalidraw/math";
import {
  convertToExcalidrawElements,
  isPointInElement,
  resizeMultipleElements,
} from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { GlobalPoint, LocalPoint, Radians } from "@excalidraw/math";
import type {
  ExcalidrawArrowElement,
  ExcalidrawEllipseElement,
} from "@excalidraw/element/types";

import { actionFlipHorizontal } from "../actions/actionFlip";
import { editorJotaiStore } from "../editor-jotai";
import { arcUnitAtom } from "../ellipseArcUnit";
import { Excalidraw } from "../index";
import { getEllipseArcSweepLabelPosition } from "../renderer/renderEllipseArc";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { act, fireEvent, GlobalTestState, render } from "./test-utils";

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
    // (in the whole ellipse now, which is moved from there)
    expect(GlobalTestState.interactiveCanvas.style.cursor).toBe("move");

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
    // (in steps of 5% of the ellipse with shift held: to 30% from next to
    // it. Or of 15° once the stats panel is set to degrees: to 105°)
    Keyboard.withModifierKeys({ shift: true }, () => moveTo(-1.5 + 0.11));
    expect(sweep()).toBeCloseTo(0.3 * Math.PI * 2);
    editorJotaiStore.set(arcUnitAtom, "degrees");
    Keyboard.withModifierKeys({ shift: true }, () => moveTo(-1.5 + 0.1));
    editorJotaiStore.set(arcUnitAtom, "percent");
    expect(sweep()).toBeCloseTo((105 / 180) * Math.PI);
    mouse.upAt();
  });

  it("puts a dragged sweep's label in the wedge, or by its side if it's thin", () => {
    const size = { width: 40, height: 18 };
    const positionIn = (sweep: number, diameter = 200, start = 0) => {
      const wedge = API.createElement({
        type: "ellipse",
        width: diameter,
        height: diameter,
        arc: { start: start as Radians, sweep: sweep as Radians },
      });
      const elementsMap = arrayToMap([wedge]);
      const [x, y] = getEllipseArcSweepLabelPosition(
        wedge as ExcalidrawEllipseElement,
        elementsMap,
        size,
        1,
      );
      return {
        x,
        y,
        isInWedge: isPointInElement(
          pointFrom<GlobalPoint>(x, y),
          wedge,
          elementsMap,
        ),
      };
    };

    // the bottom right quarter has room for it
    expect(positionIn(QUARTER).isInWedge).toBe(true);
    // A sliver to the right of the centre doesn't. The label is under the
    // side it ends at then: where a larger sweep takes that side, and in the
    // ellipse's box
    const bySide = positionIn(0.1);
    expect(bySide.isInWedge).toBe(false);
    expect(bySide.x).toBeGreaterThan(100);
    expect(bySide.x).toBeLessThan(200);
    expect(bySide.y - size.height / 2).toBeGreaterThan(100);
    expect(bySide.y).toBeLessThan(200);

    // (further in along the side of a small ellipse, where it'd reach out of
    // the ellipse's box otherwise: by a sliver that ends up and to the right)
    const inBox = positionIn(0.09, 100, -Math.PI / 4 - 0.09);
    expect(inBox.isInWedge).toBe(false);
    // (give or take a pixel: it's weighed against where it'd be otherwise)
    expect(inBox.x + size.width / 2).toBeLessThan(101);
    expect(inBox.y - size.height / 2).toBeGreaterThan(-1);

    // and it doesn't jump as the side is dragged around, on an ellipse too
    // small for it to be in the box everywhere
    let last = positionIn(0.09, 70, -0.09);
    let maxStep = 0;
    for (let degrees = 0.25; degrees <= 360; degrees += 0.25) {
      const next = positionIn(0.09, 70, (degrees * Math.PI) / 180 - 0.09);
      maxStep = Math.max(maxStep, Math.hypot(next.x - last.x, next.y - last.y));
      last = next;
    }
    expect(maxStep).toBeLessThan(3);
  });

  it("turns a selected wedge around its ellipse by the side it starts at", () => {
    // the bottom right quarter, which starts to the right of the centre
    const wedge = quarter(0);
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const mouse = new Pointer("mouse");

    mouse.downAt(150, 100);
    mouse.moveTo(100, 160);
    const { style } = GlobalTestState.interactiveCanvas;
    const cursor = style.cursor;
    mouse.upAt(100, 160);

    // it's the bottom left quarter now
    const { arc } = h.elements[0] as ExcalidrawEllipseElement;
    expect(arc!.start).toBeCloseTo(Math.PI / 2);
    expect(arc!.sweep).toBe(QUARTER);
    // with the pointer on its side still, as the cursor has it
    expect(cursor).not.toBe("");
    expect(style.cursor).toBe(cursor);
  });

  it("moves a small wedge from its centre, where its sides meet", () => {
    // (the smaller one's sides are as close as a thin wedge's)
    for (const size of [40, 26]) {
      const wedge = API.createElement({
        type: "ellipse",
        width: size,
        height: size,
        arc: { start: 0 as Radians, sweep: 2.2 as Radians },
      });
      API.setElements([wedge]);
      API.setSelectedElements([wedge]);
      const mouse = new Pointer("mouse");

      mouse.downAt(size / 2, size / 2);
      mouse.moveTo(size / 2 - 10, size / 2 + 30);
      mouse.upAt();

      expect(h.elements[0]).toEqual(expect.objectContaining({ x: -10, y: 30 }));
      expect((h.elements[0] as ExcalidrawEllipseElement).arc!.sweep).toBe(2.2);
    }
  });

  it("turns a wedge by the side it starts at once its sides are told apart", () => {
    // 9% of an 80px circle: not a thin wedge any more, which all of is
    // dragged as the side it ends at, but with its sides still close
    const wedge = API.createElement({
      type: "ellipse",
      width: 80,
      height: 80,
      arc: { start: 0 as Radians, sweep: (0.09 * Math.PI * 2) as Radians },
    });
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const mouse = new Pointer("mouse");

    mouse.downAt(70, 40);
    mouse.moveTo(70, 28);
    mouse.upAt();

    expect(h.elements[0]).toEqual(expect.objectContaining({ x: 0, y: 0 }));
    const { arc } = h.elements[0] as ExcalidrawEllipseElement;
    expect(arc!.start).toBeGreaterThan(Math.PI);
    expect(arc!.sweep).toBeCloseTo(0.09 * Math.PI * 2);
  });

  it("goes by the angle a flat wedge's sides are seen at", () => {
    // 36° of a flat ellipse, around 3 o'clock, where that's under 5° to see:
    // a thin wedge, all of which is dragged as the side it ends at
    const wedge = API.createElement({
      type: "ellipse",
      width: 320,
      height: 40,
      arc: {
        start: (-Math.PI / 10) as Radians,
        sweep: (Math.PI / 5) as Radians,
      },
    });
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const mouse = new Pointer("mouse");

    // (right by its centre, where there'd be none of a wider wedge's sides)
    mouse.downAt(162, 20);
    mouse.moveTo(200, 30);
    mouse.upAt();

    expect(h.elements[0]).toEqual(expect.objectContaining({ x: 0, y: 0 }));
    expect(
      (h.elements[0] as ExcalidrawEllipseElement).arc!.sweep,
    ).toBeGreaterThan(Math.PI / 4);
  });

  it("tells collaborators that a pen dragging a side is up again", () => {
    const wedge = quarter(0);
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const savePointer = vi.spyOn(h.app, "savePointer");
    const pen = new Pointer("pen");

    pen.downAt(150, 100);
    pen.moveTo(100, 160);
    pen.upAt(100, 160);

    expect((h.elements[0] as ExcalidrawEllipseElement).arc!.start).toBeCloseTo(
      Math.PI / 2,
    );
    expect(savePointer.mock.lastCall![2]).toBe("up");

    // as when the press is cancelled, with no word of where the pen was
    pen.downAt(100, 150);
    fireEvent.pointerCancel(GlobalTestState.interactiveCanvas);
    expect(savePointer.mock.lastCall).toEqual([100, 150, "up"]);
  });

  it("leaves the mouse where it is when a side is tapped", () => {
    const wedge = quarter(0);
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const savePointer = vi.spyOn(h.app, "savePointer");

    new Pointer("mouse").moveTo(640, 480);
    const finger = new Pointer("touch");
    finger.downAt(150, 100);
    finger.upAt(150, 100);

    // (collaborators aren't told of the mouse again, at where it last was)
    expect(savePointer.mock.lastCall).toEqual([150, 100, "up"]);
  });

  it("leaves a finger where it was when a side is clicked", () => {
    const wedge = quarter(0);
    API.setElements([wedge]);
    API.setSelectedElements([wedge]);
    const savePointer = vi.spyOn(h.app, "savePointer");

    // the mouse rests on the side the wedge starts at, as a finger drags the
    // other one. Then it's clicked, having not moved
    const mouse = new Pointer("mouse", 1);
    mouse.moveTo(150, 100);
    const finger = new Pointer("touch", 3);
    finger.downAt(100, 150);
    finger.moveTo(60, 150);
    finger.upAt();
    mouse.downAt();
    mouse.upAt();

    // (the hover that follows is the mouse's, where the mouse is)
    expect(savePointer.mock.lastCall).toEqual([150, 100, "up"]);
    expect(GlobalTestState.interactiveCanvas.style.cursor).toContain("url(");
  });

  it("shows the cursor for what a side is released over", () => {
    const wedge = quarter(0);
    const rectangle = API.createElement({
      type: "rectangle",
      x: 300,
      y: 100,
      width: 100,
      height: 100,
      backgroundColor: "red",
      fillStyle: "solid",
    });
    API.setElements([wedge, rectangle]);
    API.setSelectedElements([wedge]);
    const mouse = new Pointer("mouse");

    const savePointer = vi.spyOn(h.app, "savePointer");

    mouse.downAt(150, 100);
    mouse.moveTo(350, 150);
    mouse.upAt(350, 150);

    expect(GlobalTestState.interactiveCanvas.style.cursor).toBe("move");
    // (and collaborators are told the button is up, with nothing after that)
    expect(savePointer.mock.lastCall![2]).toBe("up");
  });

  it("doesn't move a selected wedge from anywhere along its sides", () => {
    const mouse = new Pointer("mouse");

    // as far out of the wedge as it's hit at, by the middle of the side it
    // starts at and by that side's end
    for (const x of [150, 195]) {
      const wedge = quarter(0);
      const distance = h.app.getElementHitThreshold(wedge) - 0.1;
      API.setElements([wedge]);
      API.setSelectedElements([wedge]);
      mouse.downAt(x, 100 - distance);
      mouse.moveTo(x, 130);
      mouse.upAt();

      expect(h.elements[0]).toEqual(expect.objectContaining({ x: 0, y: 0 }));
      expect(
        (h.elements[0] as ExcalidrawEllipseElement).arc!.start,
      ).toBeGreaterThan(0.1);
    }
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
