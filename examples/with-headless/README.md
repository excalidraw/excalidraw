# Headless Excalidraw

A custom UI built on the headless editor API. `ui={false}` hides the default UI, and the host's own UI, rendered as children of `<Excalidraw>`, drives the editor:

- **Style properties** (`useProperty`): the swatches target the selection, or the active tool's defaults when nothing is selected. They are hidden where a property doesn't apply (no fill for arrows), and show "mixed" when the selected elements differ.
- **Commands** (`useCommand`): labels come from the editor, and Group / Ungroup / Delete are enabled by the actions' own predicates.
- **Host actions**: `host:shuffleFill` is registered through `excalidrawAPI.registerAction()` and then used like any built-in command, with its own predicate and undo support.
- **Selection and history** (`useSelection`, `useHistory`, `useEditorState`): the selection count, undo / redo availability and the active tool.
- **A custom command palette** (`useCommands`, `useCommand`): <kbd>Ctrl/Cmd</kbd> + <kbd>/</kbd> (or the Commands button) opens a palette of the stock commands, plus the host's own. `useCommands()` resolves every listed command at once to filter them: only registered commands whose predicate passes are offered (and in view mode, only those that support it). Each row then reads its label, icon, shortcut and toggle state from `useCommand()`.
- **Default controls à la carte** (`<ActionControl>`): the stroke width picker in the bottom bar is the default UI's own control, reused as is. The properties panel on the right is the default UI's styles panel, recomposed by the host: each property's stock control (color pickers, fill, stroke, font, layers, align, …), shown where `useProperty(name).isApplicable` says the property applies to the selection or the drawing tool.
- **Overriding a default control** (`<ActionControlsProvider>`): the stock opacity slider is swapped for host-made presets, wherever `<ActionControl name="changeOpacity">` renders (the default UI too, when it's on).
- **Layout regions** (`<Region>`, `<Region.Item>`): the host places all of its UI into the editor's layout regions, the same way the default UI places its own. The toolbar is the top-center item, and the style bar the bottom-center one, between the bottom-left and bottom-right regions. The toolbar and the command palette's trigger (top-right) collapse to symbols when their region runs out of room (`collapse="render"`). The properties panel places itself into the center-right region while it has something to show: it hangs below the palette's trigger, and the region bounds its height above the footer band and scrolls it (`minHeight`). On phone-sized editors, whose layout has only a top bar, only the top-left and top-right items show.
- **Onboarding hints**: like the default UI's welcome screen, hand-drawn arrows on an empty canvas point out what each part of the UI is, colored by kind: Excalidraw's own UI reused, built by the host, or a stock control the host swapped. Targets are marked with `data-onboarding` and measured live, so the hints follow the layout (the properties panel's appear with a drawing tool). The scene's emptiness comes from `excalidrawAPI.onChange()`. The default UI's own hints can't be reused here, since they're placed into its layout.

```bash
pnpm install
pnpm build:packages
pnpm start
```
