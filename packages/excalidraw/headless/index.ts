/**
 * Headless editor core — the UI-facing API of the editor.
 *
 * The default UI (toolbar, styles panel, menus, dialogs, …) reads and writes
 * editor state only through this module. It's the one layer allowed to reach
 * into editor internals (App, ActionManager, scene); everything above it
 * depends on these hooks instead.
 *
 * The public subset is exported from the package entry (`index.tsx`). Exports
 * that take or return editor internals (`app`, property descriptors, …) or are
 * due to be replaced (`useSetEditorState`, `useSetOpenDialog`) stay internal.
 */

export {
  useEditorState,
  useEditorStateValue,
  useOnEditorStateChange,
  useCanvasOverlayState,
  useSetEditorState,
  useEditorInterface,
  useStylesPanelMode,
  useEditorContainer,
  useEditorProps,
  useEditorElements,
  useElementsGetter,
  useSelection,
  useTool,
  useEditorDocument,
  useProjectName,
  useEditorPermissions,
  useGetEditorState,
  useSetOpenDialog,
  useSetPlugins,
  useEditorFonts,
  useRenderEnvironment,
  useFocusEditor,
  useInsertElements,
  useLibrary,
  useAddElements,
} from "./editorState";
export type { EditorSelection } from "./editorState";

export {
  useCommand,
  useCommands,
  useExecuteCommand,
  getCommandLabel,
  getCommandIcon,
} from "./useCommand";
export type { Command, CommandMeta, Commands } from "./useCommand";

export {
  useProperty,
  useShapeActionPredicates,
  getCachedShapeActionPredicates,
} from "./useProperty";
export type { Property } from "./useProperty";

export {
  properties,
  getFormValue,
  getArrowTypeValue,
  getFontFamilyValue,
} from "./properties";
export type {
  ColorPickerMeta,
  FontFamilyData,
  PropertyContext,
  PropertyDescriptor,
  PropertyName,
  PropertyValue,
  PropertyData,
  PropertyMeta,
} from "./properties";

export {
  getShapeActionPredicates,
  canChangeStrokeColor,
  canChangeBackgroundColor,
} from "./shapeActionPredicates";
export type { ShapeActionPredicates } from "./shapeActionPredicates";

export { useHistory } from "./useHistory";
