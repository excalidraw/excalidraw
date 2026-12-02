# Headless Excalidraw

A custom UI built on the headless editor API. `ui={false}` hides the default UI, and two bars rendered as children of `<Excalidraw>` drive the editor:

- **Style properties** (`useProperty`): the swatches target the selection, or the active tool's defaults when nothing is selected. They are hidden where a property doesn't apply (no fill for arrows), and show "mixed" when the selected elements differ.
- **Commands** (`useCommand`): labels come from the editor, and Group / Ungroup / Delete are enabled by the actions' own predicates.
- **Host actions**: `host:shuffleFill` is registered through `excalidrawAPI.registerAction()` and then used like any built-in command, with its own predicate and undo support.
- **Selection and history** (`useSelection`, `useHistory`, `useEditorState`): the selection count, undo / redo availability and the active tool.
- **Default controls à la carte** (`<ActionControl>`): the stroke width picker is the default UI's own control, reused as is.

```bash
pnpm install
pnpm build:packages
pnpm start
```
