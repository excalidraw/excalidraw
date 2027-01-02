import React from "react";
import { render, screen } from "@testing-library/react";

import { CheckboxItem } from "./CheckboxItem";

describe("CheckboxItem", () => {
  it("names the checkbox after its visible label", () => {
    render(
      <CheckboxItem checked={false} onChange={() => {}}>
        Background
      </CheckboxItem>,
    );

    expect(
      screen.getByRole("checkbox", { name: "Background" }),
    ).toBeInTheDocument();
  });

  it("uses ariaLabel when there is no visible label", () => {
    render(
      <CheckboxItem
        checked={true}
        onChange={() => {}}
        ariaLabel="Select library item"
      />,
    );

    const checkbox = screen.getByRole("checkbox", {
      name: "Select library item",
    });
    expect(checkbox).toHaveAttribute("aria-checked", "true");
  });
});
