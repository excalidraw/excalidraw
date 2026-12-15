import React from "react";

import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { act, assertElements, render } from "../tests/test-utils";

import { actionCut } from "./actionClipboard";
import { actionDeleteSelected } from "./actionDeleteSelected";

const { h } = window;

describe("deleting selected frames", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  it("keeps and selects the contents of a frame selected alone", async () => {
    const f1 = API.createElement({
      type: "frame",
    });

    const r1 = API.createElement({
      type: "rectangle",
      frameId: f1.id,
    });

    API.setElements([f1, r1]);

    API.setSelectedElements([f1]);

    act(() => {
      h.app.actionManager.executeAction(actionDeleteSelected);
    });

    assertElements(h.elements, [
      { id: f1.id, isDeleted: true },
      { id: r1.id, isDeleted: false, frameId: null, selected: true },
    ]);
  });

  it("keeps and selects the contents of multiple frames selected alone", () => {
    const f1 = API.createElement({ type: "frame" });
    const f2 = API.createElement({ type: "frame" });
    const r1 = API.createElement({ type: "rectangle", frameId: f1.id });
    const r2 = API.createElement({ type: "rectangle", frameId: f2.id });
    API.setElements([f1, r1, f2, r2]);
    API.setSelectedElements([f1, f2]);

    act(() => {
      h.app.actionManager.executeAction(actionDeleteSelected);
    });

    assertElements(h.elements, [
      { id: f1.id, isDeleted: true },
      { id: r1.id, isDeleted: false, frameId: null, selected: true },
      { id: f2.id, isDeleted: true },
      { id: r2.id, isDeleted: false, frameId: null, selected: true },
    ]);
  });

  it("frame + text container (text's frameId set)", async () => {
    const f1 = API.createElement({
      type: "frame",
    });

    const r1 = API.createElement({
      type: "rectangle",
      frameId: f1.id,
    });

    const t1 = API.createElement({
      type: "text",
      width: 200,
      height: 100,
      fontSize: 20,
      containerId: r1.id,
      frameId: f1.id,
    });

    h.app.scene.mutateElement(r1, {
      boundElements: [{ type: "text", id: t1.id }],
    });

    API.setElements([f1, r1, t1]);

    API.setSelectedElements([f1]);

    act(() => {
      h.app.actionManager.executeAction(actionDeleteSelected);
    });

    assertElements(h.elements, [
      { id: f1.id, isDeleted: true },
      { id: r1.id, isDeleted: false, selected: true },
      { id: t1.id, isDeleted: false },
    ]);
  });

  it("frame + text container (text's frameId not set)", async () => {
    const f1 = API.createElement({
      type: "frame",
    });

    const r1 = API.createElement({
      type: "rectangle",
      frameId: f1.id,
    });

    const t1 = API.createElement({
      type: "text",
      width: 200,
      height: 100,
      fontSize: 20,
      containerId: r1.id,
      frameId: null,
    });

    h.app.scene.mutateElement(r1, {
      boundElements: [{ type: "text", id: t1.id }],
    });

    API.setElements([f1, r1, t1]);

    API.setSelectedElements([f1]);

    act(() => {
      h.app.actionManager.executeAction(actionDeleteSelected);
    });

    assertElements(h.elements, [
      { id: f1.id, isDeleted: true },
      { id: r1.id, isDeleted: false, selected: true },
      { id: t1.id, isDeleted: false },
    ]);
  });

  it("deletes the contents when bound text is also selected", async () => {
    const f1 = API.createElement({
      type: "frame",
    });

    const r1 = API.createElement({
      type: "rectangle",
      frameId: f1.id,
    });

    const t1 = API.createElement({
      type: "text",
      width: 200,
      height: 100,
      fontSize: 20,
      containerId: r1.id,
      frameId: null,
    });

    h.app.scene.mutateElement(r1, {
      boundElements: [{ type: "text", id: t1.id }],
    });

    API.setElements([f1, r1, t1]);

    API.setSelectedElements([f1, t1]);

    act(() => {
      h.app.actionManager.executeAction(actionDeleteSelected);
    });

    assertElements(h.elements, [
      { id: f1.id, isDeleted: true },
      { id: r1.id, isDeleted: true },
      { id: t1.id, isDeleted: true },
    ]);
  });

  it("deletes the contents and arrow label when an outside element is also selected", async () => {
    const f1 = API.createElement({
      type: "frame",
    });

    const a1 = API.createElement({
      type: "arrow",
      frameId: f1.id,
    });

    const t1 = API.createElement({
      type: "text",
      width: 200,
      height: 100,
      fontSize: 20,
      containerId: a1.id,
      frameId: null,
    });

    h.app.scene.mutateElement(a1, {
      boundElements: [{ type: "text", id: t1.id }],
    });

    const outside = API.createElement({ type: "rectangle" });
    const other = API.createElement({ type: "rectangle" });
    API.setElements([f1, a1, t1, outside, other]);

    API.setSelectedElements([f1, outside]);

    act(() => {
      h.app.actionManager.executeAction(actionDeleteSelected);
    });

    assertElements(h.elements, [
      { id: f1.id, isDeleted: true },
      { id: a1.id, isDeleted: true },
      { id: t1.id, isDeleted: true },
      { id: outside.id, isDeleted: true },
      { id: other.id, isDeleted: false },
    ]);
  });

  it("deletes all the contents when one child is also selected", async () => {
    const f1 = API.createElement({
      type: "frame",
    });
    const r1 = API.createElement({
      type: "rectangle",
      frameId: f1.id,
    });
    const r2 = API.createElement({ type: "rectangle", frameId: f1.id });
    API.setElements([f1, r1, r2]);

    API.setSelectedElements([f1, r1]);

    act(() => {
      h.app.actionManager.executeAction(actionDeleteSelected);
    });

    assertElements(h.elements, [
      { id: f1.id, isDeleted: true },
      { id: r1.id, isDeleted: true },
      { id: r2.id, isDeleted: true },
    ]);
  });
});

describe("cutting a selected frame takes its children along", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  const createFrameWithChildren = () => {
    const f1 = API.createElement({ type: "frame" });
    const r1 = API.createElement({ type: "rectangle", frameId: f1.id });
    const r2 = API.createElement({ type: "rectangle", frameId: f1.id });
    const t1 = API.createElement({
      type: "text",
      containerId: r2.id,
      frameId: f1.id,
    });
    h.app.scene.mutateElement(r2, {
      boundElements: [{ type: "text", id: t1.id }],
    });
    API.setElements([f1, r1, r2, t1]);
    return { f1, r1, r2, t1 };
  };

  /** as on ctrl+x, with the clipboard data of the cut event */
  const cut = () => {
    const data = new Map<string, string>();
    const event = {
      clipboardData: {
        setData: (type: string, value: string) => data.set(type, value),
        getData: (type: string) => data.get(type),
      },
    } as unknown as ClipboardEvent;
    act(() => {
      h.app.actionManager.executeAction(actionCut, "keyboard", event);
    });
  };

  it("frame only", async () => {
    const { f1, r1, r2, t1 } = createFrameWithChildren();
    API.setSelectedElements([f1]);

    cut();

    assertElements(h.elements, [
      { id: f1.id, isDeleted: true },
      { id: r1.id, isDeleted: true },
      { id: r2.id, isDeleted: true },
      { id: t1.id, isDeleted: true },
    ]);
  });

  it("frame + children selected", async () => {
    const { f1, r1, r2, t1 } = createFrameWithChildren();
    API.setSelectedElements([f1, r1, r2]);

    cut();

    assertElements(h.elements, [
      { id: f1.id, isDeleted: true },
      { id: r1.id, isDeleted: true },
      { id: r2.id, isDeleted: true },
      { id: t1.id, isDeleted: true },
    ]);
  });
});
