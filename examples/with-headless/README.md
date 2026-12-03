# Headless Excalidraw

A custom UI built on the headless editor API. `ui={false}` hides the default UI, and two bars rendered as children of `<Excalidraw>` drive the editor:

- **Style properties** (`useProperty`): the swatches target the selection, or the active tool's defaults when nothing is selected. They are hidden where a property doesn't apply (no fill for arrows), and show "mixed" when the selected elements differ.
- **Commands** (`useCommand`): labels come from the editor, and Group / Ungroup / Delete are enabled by the actions' own predicates.
- **Host actions**: `host:shuffleFill` is registered through `excalidrawAPI.registerAction()` and then used like any built-in command, with its own predicate and undo support.
- **Selection and history** (`useSelection`, `useHistory`, `useEditorState`): the selection count, undo / redo availability and the active tool.
- **A custom command palette** (`useCommands`, `useCommand`): <kbd>Ctrl/Cmd</kbd> + <kbd>/</kbd> (or the Commands button) opens a palette of the stock commands, plus the host's own. `useCommands()` resolves every listed command at once to filter them: only registered commands whose predicate passes are offered (and in view mode, only those that support it). Each row then reads its label, icon, shortcut and toggle state from `useCommand()`.
- **Default controls à la carte** (`<ActionControl>`): the stroke width picker is the default UI's own control, reused as is.

```bash
pnpm install
pnpm build:packages
pnpm start
```
