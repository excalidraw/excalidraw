import { getTextEditorMode, setTextEditorMode } from "@excalidraw/excalidraw";

import { STORAGE_KEYS } from "../app_constants";
import { applyTextEditorModeOverride } from "../textEditorMode";

describe("text editor mode override", () => {
  afterEach(() => {
    localStorage.removeItem(STORAGE_KEYS.LOCAL_STORAGE_TEXT_EDITOR);
    setTextEditorMode("textarea");
  });

  it("keeps the library's default without a choice", () => {
    expect(applyTextEditorModeOverride({ search: "" })).toBe(null);
    expect(getTextEditorMode()).toBe("textarea");
  });

  it("takes the URL's choice, and remembers it", () => {
    expect(applyTextEditorModeOverride({ search: "?textEditor=rich" })).toBe(
      "rich",
    );
    expect(getTextEditorMode()).toBe("rich");
    expect(localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_TEXT_EDITOR)).toBe(
      "rich",
    );

    // the next load, without the parameter
    setTextEditorMode("textarea");
    expect(applyTextEditorModeOverride({ search: "?other=1" })).toBe("rich");
    expect(getTextEditorMode()).toBe("rich");

    // the URL wins over what's remembered
    expect(
      applyTextEditorModeOverride({ search: "?textEditor=textarea" }),
    ).toBe("textarea");
    expect(getTextEditorMode()).toBe("textarea");
  });

  it("takes the choice set in localStorage by hand", () => {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_TEXT_EDITOR, "rich");
    expect(applyTextEditorModeOverride({ search: "" })).toBe("rich");
    expect(getTextEditorMode()).toBe("rich");
  });

  it("forgets the choice on any other value", () => {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_TEXT_EDITOR, "rich");
    expect(applyTextEditorModeOverride({ search: "?textEditor=default" })).toBe(
      null,
    );
    expect(localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_TEXT_EDITOR)).toBe(
      null,
    );
    expect(getTextEditorMode()).toBe("textarea");
  });
});
