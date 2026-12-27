import { CaptureUpdateAction } from "@excalidraw/element";

import { eyeClosedIcon, eyeIcon } from "../components/icons";

import { register } from "./register";

export const actionToggleShowCollaboratorCursors = register({
  name: "showCollaboratorCursors",
  label: "labels.showCollaboratorCursors",
  icon: (appState) =>
    appState.showCollaboratorCursors ? eyeIcon : eyeClosedIcon,
  keywords: [
    "collaborator",
    "collaborators",
    "cursor",
    "cursors",
    "pointer",
    "pointers",
    "selection",
    "selections",
    "activity",
    "hide",
    "show",
    "remote",
  ],
  viewMode: true,
  trackEvent: {
    category: "collab",
    predicate: (appState) => !appState.showCollaboratorCursors,
  },
  perform(elements, appState) {
    return {
      appState: {
        ...appState,
        showCollaboratorCursors: !this.checked!(appState),
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    };
  },
  checked: (appState) => appState.showCollaboratorCursors,
  predicate: (_elements, appState, appProps) =>
    !!appProps.isCollaborating || appState.collaborators.size > 0,
});
