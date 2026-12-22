// #7798, R6/S6 at the store level: an editor's confirmation request lives in
// a slot keyed by its id, and unmounting the editor releases that slot only.
import { editorJotaiStore } from "../editor-jotai";
import { confirmDialogRequestsAtom } from "../components/confirmDialogRequests";

import { renderTwoEditors } from "./helpers/twoEditors.test.helpers";
import { act } from "./test-utils";

const slots = () =>
  Object.keys(editorJotaiStore.get(confirmDialogRequestsAtom));

beforeEach(() => {
  act(() => {
    editorJotaiStore.set(confirmDialogRequestsAtom, {});
  });
});

describe("confirm dialog request slots (#7798)", () => {
  it("each editor writes only its own slot", async () => {
    const t = await renderTwoEditors();
    const idA = t.apis.A!.id;
    const idB = t.apis.B!.id;

    t.openFromMenu("A");
    expect(slots()).toEqual([idA]);
    t.openFromMenu("B");
    expect(slots().sort()).toEqual([idA, idB].sort());

    t.clickIn(t.modals()[0], /cancel/i);
    expect(slots()).toEqual([idB]);
  });

  it("R6: unmounting A releases A's slot only; a remounted A has none", async () => {
    const t = await renderTwoEditors();
    const idA = t.apis.A!.id;
    const idB = t.apis.B!.id;

    t.openFromMenu("A");
    t.openFromMenu("B");
    expect(slots().sort()).toEqual([idA, idB].sort());

    t.result.rerender(t.ui({ showA: false }));
    expect(slots()).toEqual([idB]);
    expect(t.modals()).toHaveLength(1);

    t.result.rerender(t.ui({ showA: true, keyA: "A2" }));
    await act(async () => {});
    expect(t.apis.A!.id).not.toBe(idA);
    expect(slots()).toEqual([idB]);
    expect(t.modals()).toHaveLength(1);

    t.result.unmount();
    expect(slots()).toEqual([]);
  });

  it("S6: StrictMode double mount/unmount leaves no stray slot", async () => {
    const t = await renderTwoEditors({ strictMode: true });

    t.openFromMenu("A");
    t.openFromMenu("B");
    expect(slots()).toHaveLength(2);
    expect(t.modals()).toHaveLength(2);

    t.result.rerender(t.ui({ showA: false }));
    expect(slots()).toEqual([t.apis.B!.id]);

    // remount A (StrictMode mounts, unmounts and mounts it again)
    t.result.rerender(t.ui({ showA: true, keyA: "A2" }));
    await act(async () => {});
    expect(slots()).toEqual([t.apis.B!.id]);
    expect(t.modals()).toHaveLength(1);
    t.openFromMenu("A");
    expect(slots().sort()).toEqual([t.apis.A!.id, t.apis.B!.id].sort());
    expect(t.modals()).toHaveLength(2);

    t.result.unmount();
    expect(slots()).toEqual([]);
  });
});
