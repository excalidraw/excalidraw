// T6a: an unknown confirmation dialog name must not compile (checked by
// `pnpm test:typecheck`). That a new name needs a CONFIRM_DIALOGS entry is
// enforced by the map's Record<ConfirmDialogName, …> annotation.
import { expectTypeOf } from "vitest";

import { editorJotaiStore } from "../editor-jotai";

import { requestConfirmDialog } from "./confirmDialogRequests";

import type { ConfirmDialogName } from "./confirmDialogRequests";

describe("confirm dialog names (T6a)", () => {
  it("accepts only known dialog names", () => {
    const store = editorJotaiStore;
    expectTypeOf<ConfirmDialogName>().toEqualTypeOf<"clearCanvas">();
    expectTypeOf(requestConfirmDialog)
      .parameter(2)
      .toEqualTypeOf<ConfirmDialogName>();

    // type-checked only, never called
    const typeCheckOnly = () => {
      requestConfirmDialog(store, "A", "clearCanvas");
      // @ts-expect-error -- not a known confirmation dialog
      requestConfirmDialog(store, "A", "unknownName");
    };
    expect(typeof typeCheckOnly).toBe("function");
  });
});
