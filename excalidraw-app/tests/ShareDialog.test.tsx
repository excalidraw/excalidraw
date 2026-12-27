import { Excalidraw } from "@excalidraw/excalidraw";
import { render, waitFor } from "@excalidraw/excalidraw/tests/test-utils";

import { Provider, appJotaiStore } from "../app-jotai";
import { ShareDialog, shareDialogStateAtom } from "../share/ShareDialog";

import type { CollabAPI } from "../collab/Collab";

const renderShareDialog = async (langCode: string) => {
  appJotaiStore.set(shareDialogStateAtom, { isOpen: true, type: "share" });

  await render(
    <Provider store={appJotaiStore}>
      <Excalidraw langCode={langCode}>
        <ShareDialog collabAPI={{} as CollabAPI} onExportToBackend={() => {}} />
      </Excalidraw>
    </Provider>,
  );
};

const getHeading = () =>
  document.querySelector(".ShareDialog__picker__header")?.textContent;

describe("ShareDialog", () => {
  afterEach(() => {
    appJotaiStore.set(shareDialogStateAtom, { isOpen: false });
  });

  // the label ends with "..." (it's also a menu item that opens the dialog),
  // but some translations use "…", sometimes after a non-breaking space
  it.each([
    ["en", "Live collaboration"],
    ["he-IL", "התחלת שיתוף חי"],
    ["nn-NO", "Sanntidssamarbeid"],
  ])(
    "doesn't show the label's trailing ellipsis in the heading (%s)",
    async (langCode, heading) => {
      await renderShareDialog(langCode);

      await waitFor(() => expect(getHeading()).toBe(heading));
    },
  );
});
