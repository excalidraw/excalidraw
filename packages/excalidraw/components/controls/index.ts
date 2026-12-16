import {
  ArrowPropertiesControl,
  ArrowTypeControl,
  ArrowheadControl,
} from "./ArrowControls";
import {
  CanvasBackgroundColorControl,
  FinalizeControl,
  MinimapToggleControl,
  RedoControl,
  ResetZoomControl,
  UndoControl,
  ZoomInControl,
  ZoomOutControl,
} from "./CanvasControls";
import { CollaboratorControl } from "./CollaboratorControl";
import {
  BackgroundColorControl,
  BucketFillColorControl,
  StrokeColorControl,
} from "./ColorControls";
import {
  AlignBottomControl,
  AlignHorizontallyCenteredControl,
  AlignLeftControl,
  AlignRightControl,
  AlignTopControl,
  AlignVerticallyCenteredControl,
  BringForwardControl,
  BringToFrontControl,
  CropEditorControl,
  DeleteSelectedControl,
  DistributeHorizontallyControl,
  DistributeVerticallyControl,
  DuplicateSelectionControl,
  GroupControl,
  HyperlinkControl,
  LinearEditorControl,
  SendBackwardControl,
  SendToBackControl,
  TogglePolygonControl,
  UngroupControl,
} from "./ElementControls";
import {
  ExportBackgroundControl,
  ExportEmbedSceneControl,
  ExportWithDarkModeControl,
  ProjectNameControl,
  SaveFileToDiskControl,
} from "./ExportControls";
import {
  FillStyleControl,
  FreedrawModeControl,
  OpacityControl,
  RoundnessControl,
  SloppinessControl,
  StrokeStyleControl,
  StrokeWidthControl,
} from "./ShapeControls";
import {
  FontFamilyControl,
  FontSizeControl,
  TextAlignControl,
  VerticalAlignControl,
} from "./TextControls";

import type { ActionControls } from "../ActionControl";

/**
 * The default UI control of each built-in action, rendered by
 * `<ActionControl>`. LayerUI provides them to it through
 * `ActionControlsContext`.
 */
export const ACTION_CONTROLS: ActionControls = {
  // colors
  changeStrokeColor: StrokeColorControl,
  changeBackgroundColor: BackgroundColorControl,
  changeBucketFillBackgroundColor: BucketFillColorControl,
  changeViewBackgroundColor: CanvasBackgroundColorControl,
  // shape
  changeFillStyle: FillStyleControl,
  changeStrokeWidth: StrokeWidthControl,
  changeSloppiness: SloppinessControl,
  changeFreedrawMode: FreedrawModeControl,
  changeStrokeStyle: StrokeStyleControl,
  changeOpacity: OpacityControl,
  changeRoundness: RoundnessControl,
  // text
  changeFontSize: FontSizeControl,
  changeFontFamily: FontFamilyControl,
  changeTextAlign: TextAlignControl,
  changeVerticalAlign: VerticalAlignControl,
  // arrows
  changeArrowhead: ArrowheadControl,
  changeArrowType: ArrowTypeControl,
  changeArrowProperties: ArrowPropertiesControl,
  // layers
  sendBackward: SendBackwardControl,
  bringForward: BringForwardControl,
  sendToBack: SendToBackControl,
  bringToFront: BringToFrontControl,
  // align & distribute & group
  alignTop: AlignTopControl,
  alignBottom: AlignBottomControl,
  alignLeft: AlignLeftControl,
  alignRight: AlignRightControl,
  alignVerticallyCentered: AlignVerticallyCenteredControl,
  alignHorizontallyCentered: AlignHorizontallyCenteredControl,
  distributeHorizontally: DistributeHorizontallyControl,
  distributeVertically: DistributeVerticallyControl,
  group: GroupControl,
  ungroup: UngroupControl,
  // per-selection
  duplicateSelection: DuplicateSelectionControl,
  deleteSelectedElements: DeleteSelectedControl,
  hyperlink: HyperlinkControl,
  cropEditor: CropEditorControl,
  toggleLinearEditor: LinearEditorControl,
  togglePolygon: TogglePolygonControl,
  // canvas
  undo: UndoControl,
  redo: RedoControl,
  finalize: FinalizeControl,
  zoomIn: ZoomInControl,
  zoomOut: ZoomOutControl,
  resetZoom: ResetZoomControl,
  minimap: MinimapToggleControl,
  goToCollaborator: CollaboratorControl,
  // export
  changeProjectName: ProjectNameControl,
  changeExportBackground: ExportBackgroundControl,
  changeExportEmbedScene: ExportEmbedSceneControl,
  saveFileToDisk: SaveFileToDiskControl,
  exportWithDarkMode: ExportWithDarkModeControl,
};
