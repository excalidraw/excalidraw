import { queryByTestId, screen } from "@testing-library/react";

import { t } from "../i18n";
import { Excalidraw } from "../index";

import { fireEvent, render, toggleMenu } from "./test-utils";

describe("image export dialog help tooltips", () => {
  const openExportDialog = async () => {
    const { container } = await render(<Excalidraw />);
    toggleMenu(container);
    fireEvent.click(queryByTestId(container, "image-export-button")!);
    return document.querySelector<HTMLElement>(".ImageExportModal")!;
  };

  it("lets keyboard and screen reader users reach the Embed scene help", async () => {
    const dialog = await openExportDialog();
    const helpText = t("imageExportDialog.tooltip.embedScene");

    const help = Array.from(
      dialog.querySelectorAll<HTMLElement>(".excalidraw-tooltip-wrapper"),
    ).find((wrapper) => wrapper.textContent?.includes(helpText));

    expect(help).toBeDefined();
    expect(help).toHaveAttribute("tabindex", "0");
  });

  it("keeps the help text out of the Embed scene checkbox's name", async () => {
    await openExportDialog();

    expect(
      screen.getByRole("checkbox", {
        name: t("imageExportDialog.label.embedScene"),
      }),
    ).toBeInTheDocument();
  });
});
