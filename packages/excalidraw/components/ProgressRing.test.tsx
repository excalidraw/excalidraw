import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { vi } from "vitest";

import { ProgressRing, type ProgressRingProps } from "../index";

const upload: ProgressRingProps = {
  icon: <svg data-testid="upload-icon" />,
  label: "Uploading drawing",
  progress: 0.42,
  successLabel: "Drawing uploaded",
};

describe("ProgressRing", () => {
  it("renders a host icon and progress without requiring a cancel action", () => {
    const { rerender } = render(<ProgressRing {...upload} />);
    const button = screen.getByRole("button", { name: upload.label });
    expect(button).toBeDisabled();
    expect(button).toContainElement(screen.getByTestId("upload-icon"));
    expect(button.querySelector(".exc-progress-ring__arc")).toHaveAttribute(
      "stroke-dashoffset",
      "58",
    );
    expect(
      screen.getByRole("progressbar", { name: upload.label }),
    ).toHaveAttribute("aria-valuenow", "42");

    rerender(<ProgressRing {...upload} estimated />);
    expect(screen.getByRole("progressbar")).not.toHaveAttribute(
      "aria-valuenow",
    );
  });

  it("lets the host stop an upload only until it has finished", () => {
    const onCancel = vi.fn();
    const props = { ...upload, onCancel, cancelLabel: "Stop upload" };
    const { rerender } = render(<ProgressRing {...props} />);
    const button = screen.getByRole("button", { name: "Stop upload" });
    fireEvent.click(button);
    expect(onCancel).toHaveBeenCalledWith(button);

    rerender(<ProgressRing {...props} progress={1} />);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Drawing uploaded");
    expect(button).toBeDisabled();
    expect(button).toHaveClass("exc-progress-ring--success");
    fireEvent.click(button);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("skips the ring for an already completed upload", () => {
    const { rerender } = render(<ProgressRing {...upload} progress={1} />);
    const button = screen.getByRole("button");
    expect(button.querySelector(".exc-progress-ring__ring")).toBeNull();
    expect(button.querySelector(".exc-progress-ring__check")).toBeTruthy();

    rerender(<ProgressRing {...upload} />);
    rerender(<ProgressRing {...upload} progress={1} />);
    expect(button).toHaveClass("exc-progress-ring--success");
  });
});
