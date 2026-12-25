import React from "react";
import { render, screen } from "@testing-library/react";

import { ChatInterface } from "./ChatInterface";

const renderChat = (
  props: Partial<React.ComponentProps<typeof ChatInterface>> = {},
) =>
  render(
    <ChatInterface
      chatId="chat"
      messages={[]}
      currentPrompt="a flowchart of a login"
      onPromptChange={() => {}}
      onGenerate={async () => {}}
      isGenerating={false}
      onAbort={() => {}}
      {...props}
    />,
  );

describe("ChatInterface", () => {
  beforeAll(() => {
    // jsdom doesn't implement scrollIntoView
    Element.prototype.scrollIntoView = () => {};
  });

  it("gives the send button an accessible name", () => {
    renderChat();

    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("renames the button to stop while a diagram is generating", () => {
    renderChat({ isGenerating: true });

    expect(
      screen.getByRole("button", { name: "Stop generating" }),
    ).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });
});
