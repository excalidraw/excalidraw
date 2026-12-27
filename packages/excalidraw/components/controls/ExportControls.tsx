import { THEME } from "@excalidraw/common";

import type { Theme } from "@excalidraw/element/types";

import {
  actionChangeExportBackground,
  actionChangeExportEmbedScene,
  actionChangeProjectName,
  actionExportWithDarkMode,
  actionSaveFileToDisk,
} from "../../actions/actionExport";
import { useUIAppState } from "../../context/ui-appState";
import { nativeFileSystemSupported } from "../../data/filesystem";
import { t } from "../../i18n";
import {
  useApp,
  useEditorInterface,
  useExcalidrawActionManager,
} from "../App.context";
import { CheckboxItem } from "../CheckboxItem";
import { DarkModeToggle } from "../DarkModeToggle";
import { IconButton } from "../IconButton";
import { ProjectName } from "../ProjectName";
import { Tooltip } from "../Tooltip";
import { questionCircle, saveAs } from "../icons";

import type { AppState } from "../../types";
import type { ActionControlProps } from "../ActionControl";

export const ProjectNameControl = ({ data }: ActionControlProps) => {
  const app = useApp();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: AppState["name"]) =>
    actionManager.executeInteractiveAction(actionChangeProjectName, value);

  return (
    <ProjectName
      label={t("labels.fileTitle")}
      value={app.getName()}
      onChange={(name: string) => updateData(name)}
      ignoreFocus={data?.ignoreFocus ?? false}
    />
  );
};

export const ExportBackgroundControl = () => {
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: AppState["exportBackground"]) =>
    actionManager.executeInteractiveAction(actionChangeExportBackground, value);

  return (
    <CheckboxItem
      checked={appState.exportBackground}
      onChange={(checked) => updateData(checked)}
    >
      {t("imageExportDialog.label.withBackground")}
    </CheckboxItem>
  );
};

export const ExportEmbedSceneControl = () => {
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: AppState["exportEmbedScene"]) =>
    actionManager.executeInteractiveAction(actionChangeExportEmbedScene, value);

  return (
    <CheckboxItem
      checked={appState.exportEmbedScene}
      onChange={(checked) => updateData(checked)}
    >
      {t("imageExportDialog.label.embedScene")}
      <Tooltip label={t("imageExportDialog.tooltip.embedScene")} long={true}>
        <div className="excalidraw-tooltip-icon">{questionCircle}</div>
      </Tooltip>
    </CheckboxItem>
  );
};

export const SaveFileToDiskControl = () => {
  const actionManager = useExcalidrawActionManager();
  const updateData = () =>
    actionManager.executeInteractiveAction(actionSaveFileToDisk);

  return (
    <IconButton
      type="button"
      icon={saveAs}
      title={t("buttons.saveAs")}
      aria-label={t("buttons.saveAs")}
      showAriaLabel={useEditorInterface().formFactor === "phone"}
      hidden={!nativeFileSystemSupported}
      onClick={() => updateData()}
      data-testid="save-as-button"
    />
  );
};

export const ExportWithDarkModeControl = () => {
  const appState = useUIAppState();
  const actionManager = useExcalidrawActionManager();
  const updateData = (value: AppState["exportWithDarkMode"]) =>
    actionManager.executeInteractiveAction(actionExportWithDarkMode, value);

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "flex-end",
        marginTop: "-45px",
        marginBottom: "10px",
      }}
    >
      <DarkModeToggle
        value={appState.exportWithDarkMode ? THEME.DARK : THEME.LIGHT}
        onChange={(theme: Theme) => {
          updateData(theme === THEME.DARK);
        }}
        title={t("imageExportDialog.label.darkMode")}
      />
    </div>
  );
};
