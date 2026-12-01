/**
 * Headless editor core — the UI-facing API of the editor.
 *
 * The default UI (toolbar, styles panel, menus, dialogs, …) reads and writes
 * editor state, commands and style properties through this module. A hook
 * lives here when it adds something over reading the editor directly: a
 * subscription, derived values, live reads for event handlers, a bound method.
 * Plain access to an editor member (`useApp().renderEnvironment`, …) needs no
 * hook of its own.
 *
 * The public subset is exported from the package entry (`index.tsx`). Exports
 * that take or return editor internals (`app`, property descriptors, …) or are
 * due to be replaced (`useSetEditorState`) stay internal.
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
  useSetPlugins,
} from "./editorState";
export type { EditorSelection } from "./editorState";

export {
  useAction,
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
