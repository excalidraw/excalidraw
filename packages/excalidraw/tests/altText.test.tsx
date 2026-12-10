import React from "react";

import { CaptureUpdateAction } from "@excalidraw/history";

import type {
  ExcalidrawImageElement,
  FileId,
  NonDeleted,
} from "@excalidraw/element/types";

import { getDefaultAppState } from "../appState";
import { setImageAltText } from "../actions/actionAltText";
import { getDataURL } from "../data/blob";
import { restoreElements } from "../data/restore";
import { Excalidraw } from "../index";
import { exportScene } from "../scene/export";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, fireEvent, render } from "./test-utils";

const { h } = window;

const createImage = (altText?: string) =>
  ({
    ...API.createElement({
      type: "image",
      fileId: "file_A" as FileId,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    }),
    ...(altText !== undefined ? { altText } : {}),
  } as NonDeleted<ExcalidrawImageElement>);

const exportSvg = async (
  elements: readonly NonDeleted<ExcalidrawImageElement>[],
) => {
  const files = {
    file_A: {
      id: "file_A" as FileId,
      dataURL: await getDataURL(await API.loadFile("./fixtures/deer.png")),
      mimeType: "image/png",
      created: Date.now(),
      lastRetrieved: Date.now(),
    },
  } as const;
  return exportScene({
    type: "svg",
    data: { elements, appState: getDefaultAppState(), files },
    config: { canvasBackgroundColor: false },
  });
};

describe("image alt text", () => {
  describe("setImageAltText", () => {
    it("sets the alt text, trimmed", () => {
      const image = setImageAltText(createImage(), "  A deer in a field  ");
      expect(image.altText).toBe("A deer in a field");
    });

    it("clears it when it's blank", () => {
      expect(setImageAltText(createImage("A deer"), "   ").altText).toBe(
        undefined,
      );
    });

    it("clears it from the editor when the box is emptied", () => {
      const image = setImageAltText(createImage("A deer"), "");
      expect("altText" in image ? image.altText : undefined).toBe(undefined);
      expect(image.version).toBeGreaterThan(createImage("A deer").version);
    });

    it("makes a new version of the image", () => {
      const image = createImage();
      expect(setImageAltText(image, "A deer").version).toBeGreaterThan(
        image.version,
      );
    });
  });

  describe("saving and loading", () => {
    it("keeps alt text when a scene is restored", () => {
      const [restored] = restoreElements([createImage("A deer")], null);
      expect((restored as ExcalidrawImageElement).altText).toBe("A deer");
    });

    it("drops alt text that isn't text or is empty", () => {
      const [blank] = restoreElements([createImage("  ")], null);
      const [wrong] = restoreElements(
        [{ ...createImage(), altText: 42 } as any],
        null,
      );
      const [none] = restoreElements([createImage()], null);
      expect((blank as ExcalidrawImageElement).altText).toBe(undefined);
      expect((wrong as ExcalidrawImageElement).altText).toBe(undefined);
      expect((none as ExcalidrawImageElement).altText).toBe(undefined);
    });
  });

  describe("SVG export", () => {
    it("names the image for screen readers", async () => {
      const svg = await exportSvg([createImage("A deer in a field")]);
      const group = svg.querySelector('g[role="img"]')!;

      expect(group).not.toBeNull();
      expect(group.getAttribute("aria-label")).toBe("A deer in a field");
      expect(group.querySelector("title")?.textContent).toBe(
        "A deer in a field",
      );
      expect(group.querySelector("use")).not.toBeNull();
    });

    it("escapes the text", async () => {
      const svg = await exportSvg([createImage('Chart <b>"Q3"</b> & more')]);
      expect(svg.querySelector("title")?.textContent).toBe(
        'Chart <b>"Q3"</b> & more',
      );
      expect(svg.querySelector("b")).toBeNull();
    });

    it("adds nothing for images without alt text", async () => {
      const svg = await exportSvg([createImage()]);
      expect(svg.querySelector('[role="img"]')).toBeNull();
      expect(svg.querySelector("title")).toBeNull();
    });
  });

  describe("in the editor", () => {
    beforeEach(async () => {
      await render(<Excalidraw handleKeyboardGlobally />);
    });

    const selectImage = (image: ExcalidrawImageElement) => {
      act(() => {
        h.app.updateScene({
          elements: [image],
          appState: { selectedElementIds: { [image.id]: true } },
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      });
    };

    const queryField = () =>
      h.app.excalidrawContainerValue.container?.querySelector<HTMLTextAreaElement>(
        ".alt-text-field__input",
      );

    it("shows the field for a selected image and saves on blur", () => {
      const image = createImage();
      selectImage(image);

      const field = queryField()!;
      expect(field).not.toBeNull();
      expect(field.value).toBe("");

      fireEvent.change(field, { target: { value: "A deer in a field" } });
      fireEvent.blur(field);

      expect((h.elements[0] as ExcalidrawImageElement).altText).toBe(
        "A deer in a field",
      );

      // one undo step
      Keyboard.undo();
      expect((h.elements[0] as ExcalidrawImageElement).altText).toBe(undefined);
    });

    it("saves on Enter and shows the saved text for the image", () => {
      const image = createImage("Old text");
      selectImage(image);

      const field = queryField()!;
      expect(field.value).toBe("Old text");

      act(() => field.focus());
      fireEvent.change(field, { target: { value: "New text" } });
      fireEvent.keyDown(field, { key: "Enter" });

      expect((h.elements[0] as ExcalidrawImageElement).altText).toBe(
        "New text",
      );

      // one undo step: back to the old text
      Keyboard.undo();
      expect((h.elements[0] as ExcalidrawImageElement).altText).toBe(
        "Old text",
      );
    });

    it("discards typing on Escape", () => {
      selectImage(createImage("Old text"));

      const field = queryField()!;
      act(() => field.focus());
      fireEvent.change(field, { target: { value: "Typo" } });
      fireEvent.keyDown(field, { key: "Escape" });

      expect((h.elements[0] as ExcalidrawImageElement).altText).toBe(
        "Old text",
      );
      expect(queryField()!.value).toBe("Old text");
    });

    it("isn't shown for other shapes", () => {
      const rectangle = API.createElement({ type: "rectangle" });
      act(() => {
        h.app.updateScene({
          elements: [rectangle],
          appState: { selectedElementIds: { [rectangle.id]: true } },
        });
      });
      expect(queryField()).toBeFalsy();
    });
  });
});
