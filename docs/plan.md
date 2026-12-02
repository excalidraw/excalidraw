# Hexagon Shape Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a first-class flat-top `hexagon` element and toolbar tool that selects, moves, resizes, rotates, exports and round-trips through save/load.

**Architecture:** Clone the wiring of `diamond` for a new `hexagon` element type. One shared helper, `getHexagonVertices`, is the single source of geometry for rendering, hit-testing, distance and bounds. Each task owns a disjoint set of files; no file is edited by two tasks.

**Tech Stack:** TypeScript, React, Vitest (`pnpm test:app`, `pnpm test:typecheck`), roughjs, `@excalidraw/math`.

**Spec:** `docs/superpowers/specs/2026-12-02-hexagon-shape-design.md`

## Global Constraints

- Flat-top hexagon: points left/right, flat edges top/bottom. Regular when `width:height = 2:√3`; free resize stretches it.
- Vertices (unrotated, box `x,y,w,h`), clockwise from top-left: `(x+w/4,y) (x+3w/4,y) (x+w,y+h/2) (x+3w/4,y+h) (x+w/4,y+h) (x,y+h/2)`.
- Sharp corners only; no `roundness` support.
- Element `type` string is exactly `"hexagon"`; tool type is `"hexagon"`.
- No keyboard letter shortcut (`H` is Hand).
- Out of scope: arrow/elbow binding, text-in-shape, convert-type popup, freedraw recognition.
- Do not use the diamond unions as a checklist by hand: after Task 1, `pnpm test:typecheck` lists every exhaustive switch/Record that needs `hexagon`. Fix only those in the task that owns that file.
- Per CLAUDE.md run `pnpm test:typecheck` and `pnpm fix` before the last commit of each task.

## Review Focus

1. Click without drag (zero-size hexagon): behaves like rectangle/diamond, i.e. no stray element is left behind. Test in Task 6.
2. Point inside the bounding box but outside the hexagon (near a clipped corner), on a rotated hexagon: must NOT hit. Test in Task 4.
3. Flipping/resizing past the origin (negative drag direction): stays a valid 6-vertex hexagon, not mirrored garbage. Test in Task 7.
4. Restoring a file whose hexagon lacks optional fields (older/partial data): gets defaults and keeps `type: "hexagon"`. Test in Task 5.
5. Hexagon placed inside a frame and exported to SVG: still a child of the frame and appears in the SVG as a path. Test in Tasks 2 and 3.

---

### Task 1: Type, tool constant, and geometry helper

**Files:**
- Modify: `packages/common/src/constants.ts` (add `hexagon: "hexagon"` to `TOOL_TYPE`, after `diamond`)
- Modify: `packages/element/src/types.ts` (add `ExcalidrawHexagonElement`; add `"hexagon"` to `ExcalidrawGenericElement`, `ExcalidrawElementType`, and `ElementShapes` as `hexagon: Drawable`)
- Create: `packages/element/src/hexagon.ts`
- Test: `packages/element/src/__tests__/hexagon.test.ts`

**Interfaces:**
- Produces: `type ExcalidrawHexagonElement = _ExcalidrawElementBase & { type: "hexagon" }`; `getHexagonVertices(element: Pick<ExcalidrawHexagonElement, "x" | "y" | "width" | "height">): readonly [GlobalPoint, GlobalPoint, GlobalPoint, GlobalPoint, GlobalPoint, GlobalPoint]` (unrotated, absolute coordinates, order per Global Constraints); `TOOL_TYPE.hexagon`.

- [ ] **Step 1: Write the failing test** `hexagon.test.ts`: `getHexagonVertices({x:10,y:20,width:100,height:50})` equals `[(35,20),(85,20),(110,45),(85,70),(35,70),(10,45)]`; a second case with `width:200,height:Math.sqrt(3)*100` has all six side lengths within 1e-9 of each other (regular).
- [ ] **Step 2: Run** `pnpm vitest run packages/element/src/__tests__/hexagon.test.ts`. Expected: FAIL, module `../hexagon` not found.
- [ ] **Step 3: Implement** the type, the constant, and `getHexagonVertices` in `hexagon.ts` using `pointFrom<GlobalPoint>` from `@excalidraw/math`.
- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(element): add hexagon type and vertex helper`. (Typecheck will now fail elsewhere; that is expected and resolved in Tasks 2–7.)

---

### Task 2: Type predicates and comparison sets

**Files:**
- Modify: `packages/element/src/typeChecks.ts` (the generic-element `isExcalidrawElement` switch ~L263, `isEligibleFrameChildType` ~L416, and the `diamond` checks at ~L192/210/248/292/330 that define bindable/resizable/fillable sets — add `hexagon` only where rectangle+ellipse+diamond are listed together AND the spec's scope allows; skip arrow-binding sets)
- Modify: `packages/element/src/comparisons.ts` (the five `type === "diamond"` sets, L8–61)
- Test: `packages/element/src/__tests__/hexagonTypeChecks.test.ts`

**Interfaces:**
- Consumes: `ExcalidrawHexagonElement` from Task 1; `API.createElement({ type: "hexagon" })` (needs Task 6 helper; in this task build the element with `newElement({ type: "hexagon", x: 0, y: 0, width: 100, height: 50 })` from `packages/element/src/newElement.ts` instead).
- Produces: `isExcalidrawElement(hexagon) === true`; `isEligibleFrameChildType("hexagon") === true`; the `comparisons.ts` predicates (`hasBackground`, `hasStrokeWidth`, `hasStrokeStyle`, `canChangeRoundness`-style helpers) return true/false identically to diamond **except** roundness, which is false for hexagon.

- [ ] **Step 1: Write the failing test**: `isExcalidrawElement` and `isEligibleFrameChildType` accept hexagon; background/stroke-width/stroke-style predicates accept it; the roundness predicate rejects it; `isBindableElement(hexagon)` is `false` (non-goal pinned).
- [ ] **Step 2: Run** `pnpm vitest run packages/element/src/__tests__/hexagonTypeChecks.test.ts`. Expected: FAIL (assertions false).
- [ ] **Step 3: Implement** by adding `hexagon` to the listed sets, keeping it out of binding and roundness sets.
- [ ] **Step 4: Run** test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(element): hexagon type predicates`.

---

### Task 3: Shape generation and rendering

**Files:**
- Modify: `packages/element/src/shape.ts` (the generic option switch ~L233 add `case "hexagon"`; the `_generateElementShape` switch ~L889 add `case "hexagon"` producing a rough polygon path from `getHexagonVertices` made relative to element origin, no roundness branch; the `getElementShape` switch ~L1170 add `case "hexagon"`)
- Modify: `packages/element/src/renderElement.ts` (L485 canvas draw switch and L1175 bounds/dirty switch: add `case "hexagon"`)
- Modify: `packages/excalidraw/renderer/staticSvgScene.ts` (L276: add `case "hexagon"`)
- Test: `packages/element/src/__tests__/hexagonShape.test.ts`

**Interfaces:**
- Consumes: `getHexagonVertices` (Task 1); `isExcalidrawElement`/predicates (Task 2).
- Produces: `ShapeCache.generateElementShape(hexagon, null)` returns a roughjs `Drawable` (not `undefined`); `getElementShape(hexagon, elementsMap)` returns a `GeometricShape` of kind polygon with 6 points.

- [ ] **Step 1: Write the failing test**: for a hexagon built with `newElement`, `ShapeCache.generateElementShape(el, null)` is defined; `getElementShape(el, arrayToMap([el]))` has `type === "polygon"` and `data.length === 6` (check actual field name against the existing diamond result in `shape.ts`); `exportToSvg` of `[hexagon]` (from `packages/utils`) yields an `svg` containing a `path` element, and exporting a frame with a hexagon child keeps the child (Review Focus 5).
- [ ] **Step 2: Run** `pnpm vitest run packages/element/src/__tests__/hexagonShape.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the three files. Path generation: one `generator.polygon`/`path` call with six vertices (use the same `options` the rectangle branch uses; sharp joins, so no `roundness` code).
- [ ] **Step 4: Run** test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(element): render hexagon to canvas and SVG`.

---

### Task 4: Hit-testing, distance, and bounds

**Files:**
- Modify: `packages/element/src/geometricShapes.ts` (L127 polygon builder: add `hexagon` branch with six rotated points via `pointRotateRads(..., center, angle)`)
- Modify: `packages/element/src/collision.ts` (L646 area: add `case "hexagon"` using a polygon-vs-line-segment intersection built from `getHexagonVertices`; L1012 inside-test branch)
- Modify: `packages/element/src/distance.ts` (L46: add `case "hexagon"` calling a new `distanceToHexagonElement(element, elementsMap, p): number` defined in the same file — distance to nearest of the six rotated segments)
- Modify: `packages/element/src/bounds.ts` (L205 rotated-bounds branch and L389 segment-deconstruction branch: rotate the six vertices around the center and take min/max)
- Test: `packages/element/src/__tests__/hexagonHitTest.test.ts`

**Interfaces:**
- Consumes: `getHexagonVertices` (Task 1).
- Produces: `hitElementItself`, `distanceToElement`, `getElementBounds` (existing exports) handle `hexagon`.

- [ ] **Step 1: Write the failing tests** with a 100×50 hexagon at (0,0), fill transparent unless noted: a point at the center is inside when `backgroundColor` is not transparent; point (2,2) (inside bounding box, in the clipped top-left corner) is NOT a hit and has distance > 0 (Review Focus 2); the same point is still not a hit after `angle = Math.PI/6`; point on the top edge midpoint (50,0) is a hit with distance ≈ 0; `getElementBounds` for angle 0 equals `[0,0,100,50]`, and for angle `Math.PI/2` equals the 90°-rotated box of the same center (width/height swapped).
- [ ] **Step 2: Run** `pnpm vitest run packages/element/src/__tests__/hexagonHitTest.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the four files; reuse existing polygon helpers from `@excalidraw/math` (`polygonIncludesPoint`, `lineSegment`) rather than writing new math.
- [ ] **Step 4: Run** test. Expected: PASS. Also run `pnpm vitest run packages/element` to confirm no diamond regression.
- [ ] **Step 5: Commit** `feat(element): hexagon hit-testing and bounds`.

---

### Task 5: Persistence (save/load)

**Files:**
- Modify: `packages/excalidraw/data/restore.ts` (L232 add `hexagon: true` to the active-tool allow map; L777 add `case "hexagon"` to the generic restore group)
- Test: `packages/excalidraw/tests/data/hexagonRestore.test.ts`

**Interfaces:**
- Consumes: `API.createElement` hexagon support (Task 6 provides it). To keep this task independent, build the element with `newElement` from `@excalidraw/element`.
- Produces: `restoreElements([hexagon], null)` returns an element with `type: "hexagon"`.

- [ ] **Step 1: Write the failing test**: (a) serialize with `serializeAsJSON([hexagon], appState, {}, "local")`, parse, `restoreElements` → element deep-equals the original on `type, x, y, width, height, angle, strokeColor, backgroundColor`; (b) partial input `{ type: "hexagon", id: "h", x: 1, y: 2, width: 40, height: 20 }` restores with default `strokeColor`, `opacity`, `angle: 0` (Review Focus 4); (c) `restoreAppState({ activeTool: { type: "hexagon" } })` keeps the hexagon tool.
- [ ] **Step 2: Run** `pnpm vitest run packages/excalidraw/tests/data/hexagonRestore.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the two one-line additions in `restore.ts`.
- [ ] **Step 4: Run** test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(data): restore hexagon elements`.

---

### Task 6: Toolbar, tool wiring, locale, and test helpers

**Files:**
- Modify: `packages/excalidraw/components/icons.tsx` (add `HexagonIcon` next to `DiamondIcon`, same `createIcon` pattern, hexagon polygon path)
- Modify: `packages/excalidraw/components/Tools.tsx` (add `hexagon: { icon: HexagonIcon, fillable: true }` to the tool-definition map after `diamond`, with no `letterKey`/`numericKey`; add `export const HexagonToolButton = createToolButton("hexagon")`)
- Modify: `packages/excalidraw/components/MobileToolbar.tsx` (L53, L63, L86, L189: include `"hexagon"` in the shape-tool list/unions)
- Modify: `packages/excalidraw/components/HelpDialog.tsx` (L159 area: no row, since no shortcut; add only if the file's typecheck requires it)
- Modify: `packages/excalidraw/components/App.tsx` (L8770 `getCurrentItemRoundness` parameter union: add `"hexagon"` and return `null` roundness for it; anything else the tool-creation code requires per typecheck)
- Modify: `packages/excalidraw/locales/en.json` (`toolBar.hexagon: "Hexagon"` near L337, and `elements.hexagon`-style label near L366 if that block lists element types)
- Modify: `packages/excalidraw/tests/helpers/ui.ts` (L445 conditional type: map `"hexagon"` to the same drag-create handler used for `"diamond"`)
- Modify: `packages/excalidraw/tests/helpers/api.ts` (L319–323: add `"hexagon"` to the `rectangle | diamond | ellipse` branch)
- Test: `packages/excalidraw/tests/hexagonTool.test.tsx`

**Interfaces:**
- Consumes: everything from Tasks 1–5.
- Produces: `UI.createElement("hexagon", { x, y, width, height })` and `API.createElement({ type: "hexagon", ... })` returning `ExcalidrawHexagonElement`; toolbar button with `data-testid="toolbar-hexagon"` (same convention as `toolbar-diamond`).

- [ ] **Step 1: Write the failing test** modeled on `dragCreate.test.tsx`: render `<Excalidraw/>`; the toolbar contains `toolbar-hexagon`; clicking it sets `h.state.activeTool.type === "hexagon"`; dragging from (30,20) to (130,70) creates one element with `type: "hexagon"`, `x: 30, y: 20, width: 100, height: 50`; a zero-distance click-up with the hexagon tool leaves `h.elements.length === 0` (Review Focus 1); `fillStyle`/`backgroundColor` props from the properties panel apply to it.
- [ ] **Step 2: Run** `pnpm vitest run packages/excalidraw/tests/hexagonTool.test.tsx`. Expected: FAIL (no `toolbar-hexagon`).
- [ ] **Step 3: Implement** all files above. Icon: 6-point polygon in the 20×20 icon viewbox consistent with the sibling icons' stroke settings.
- [ ] **Step 4: Run** test, then `pnpm test:typecheck`. Expected: both PASS (typecheck now clean across the repo; if any switch outside this plan's files is still flagged, add `hexagon` there and list it in the commit message).
- [ ] **Step 5: Commit** `feat(ui): hexagon tool`.

---

### Task 7: Select, move, resize, rotate (editing interactions)

**Files:**
- Modify: `packages/excalidraw/renderer/interactiveScene.ts` (L354, L634, L794: selection outline/handles cases currently special-casing `diamond`; add `hexagon` using the rectangle-style outline with the six-vertex hover highlight where diamond draws its own)
- Modify: `packages/excalidraw/snapping.ts` (L238 snap-point generation for non-rectangular shapes: add `hexagon` to the diamond/ellipse condition; L1408 tool-type check: add `TOOL_TYPE.hexagon`)
- Test: `packages/excalidraw/tests/hexagonEditing.test.tsx`

**Interfaces:**
- Consumes: Task 6 helpers; hit-testing from Task 4.
- Produces: no new exports.

- [ ] **Step 1: Write the failing test** modeled on `resize.test.tsx` / `selection.test.tsx` for diamond: create a hexagon with `UI.createElement("hexagon", {x: 0, y: 0, width: 100, height: 50})`; clicking its center selects it (fill set), clicking the clipped corner (2,2) of an unfilled one does not; drag by (+40,+30) → `x: 40, y: 30`; `UI.resize` east handle by +50 → `width: 150`, `height` unchanged; resize dragging the west handle past the east edge yields positive `width` and a 6-vertex `getHexagonVertices` result still ordered left→right (Review Focus 3); `UI.rotate` by `Math.PI/4` sets `angle` ≈ π/4; undo restores the pre-move position.
- [ ] **Step 2: Run** `pnpm vitest run packages/excalidraw/tests/hexagonEditing.test.tsx`. Expected: FAIL for the interaction cases not yet handled by the renderer/snapping switches (record which).
- [ ] **Step 3: Implement** the two files. If a failing case traces to `packages/element/src/transform.ts` instead, stop and report it to the plan owner rather than editing that file in this task.
- [ ] **Step 4: Run** test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(editor): hexagon selection and snapping`.

---

### Task 8: Full verification and snapshots

**Files:**
- Modify: `*.snap` files only, as regenerated by `pnpm test:update` (no source files)

- [ ] **Step 1: Run** `pnpm test:typecheck`. Expected: no errors.
- [ ] **Step 2: Run** `pnpm test:update`. Expected: all tests pass; changed snapshots are limited to ones that list tools or element types (e.g. toolbar/regression snapshots). Open the snapshot diff and confirm every change mentions `hexagon`; revert any that don't.
- [ ] **Step 3: Run** `pnpm fix`, then `pnpm test:all` if present. Expected: PASS, no lint errors.
- [ ] **Step 4: Manual check** in the app (`pnpm start`): draw, resize, rotate, save to file, reload it, export PNG/SVG. Report what you saw, not just that tests pass.
- [ ] **Step 5: Commit** `test: update snapshots for hexagon tool`.

---

## Self-review notes

- Coverage: tool (Task 6), regular flat-top geometry (Tasks 1, 3, 4), select/move/resize (Tasks 4, 7), serialize/deserialize (Task 5), TDD tests per task, export (Task 3). Non-goals are pinned by the `isBindableElement === false` assertion.
- Disjoint files: every path above appears in exactly one task (checked: `restore.ts`→5, `shape.ts`/`renderElement.ts`/`staticSvgScene.ts`→3, `bounds.ts`/`collision.ts`/`distance.ts`/`geometricShapes.ts`→4, `typeChecks.ts`/`comparisons.ts`→2, `ui.ts`/`api.ts`/`App.tsx`/`Tools.tsx`/`icons.tsx`/`MobileToolbar.tsx`/`HelpDialog.tsx`/`en.json`→6, `interactiveScene.ts`/`snapping.ts`→7).
- Known soft spots to confirm while executing: exact `getElementShape` polygon field name (Task 3), whether `HelpDialog.tsx` needs any edit (Task 6), and whether resize needs `transform.ts` (Task 7).
