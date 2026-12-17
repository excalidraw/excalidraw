import React from "react";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { fireEvent, render, waitFor } from "./test-utils";

const { h } = window;

describe("export dialog: attribution switch", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  it("sits in its own card above the export buttons, with a visible caption that follows the switch", async () => {
    API.setElements([
      API.createElement({ type: "rectangle", width: 100, height: 100 }),
    ]);
    API.setAppState({
      openDialog: { name: "imageExport" },
      exportWithAttribution: true,
    });

    const card = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[data-testid="image-export-attribution"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });

    // grouped apart from the other settings, right next to the actions it affects
    expect(card.closest(".ImageExportModal__switches")).toBeNull();
    // last in the settings, which sit right above the export buttons
    expect(card.parentElement?.lastElementChild).toBe(card);
    expect(
      card.parentElement?.nextElementSibling?.classList.contains(
        "ImageExportModal__buttons",
      ),
    ).toBe(true);

    const input = card.querySelector<HTMLInputElement>(
      "#exportAttributionSwitch",
    )!;
    expect(input.checked).toBe(true);
    expect(input.getAttribute("aria-describedby")).toBe(
      "exportAttributionCaption",
    );

    const caption = document.getElementById("exportAttributionCaption")!;
    expect(caption.textContent).toContain("Generated in Excalidraw");

    // the other captions are reserved (hidden) so the card keeps its height
    const getSpacers = () =>
      Array.from(
        card.querySelectorAll<HTMLElement>(
          ".ImageExportModal__attribution__caption--spacer",
        ),
      );
    expect(
      getSpacers().every((el) => el.getAttribute("aria-hidden") === "true"),
    ).toBe(true);
    expect(getSpacers().map((el) => el.textContent)).toContain(
      "No Excalidraw credit will be added to this image.",
    );

    // turning it off is one click, and the card says what changed
    fireEvent.click(input);
    await waitFor(() =>
      expect(
        card.classList.contains("ImageExportModal__attribution--off"),
      ).toBe(true),
    );
    expect(caption.textContent).toBe(
      "No Excalidraw credit will be added to this image.",
    );
    expect(
      getSpacers().some((el) =>
        el.textContent?.includes("Generated in Excalidraw"),
      ),
    ).toBe(true);
    expect(h.state.exportWithAttribution).toBe(false);
  });
});
