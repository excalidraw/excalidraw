# Hexagon Shape Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a flat-top `hexagon` element and toolbar tool that selects, moves, resizes, rotates, exports and round-trips through save/load.

**Architecture:** Clone the wiring of `diamond` for a new `hexagon` type. `getHexagonVertices` is the single source of geometry. Each task owns a disjoint set of files; no file is edited by two tasks.

**Tech Stack:** TypeScript, React, Vitest, roughjs, `@excalidraw/math`.

**Spec:** `docs/superpowers/specs/2026-12-02-hexagon-shape-design.md`

## Global Constraints

- Flat-top: points left/right, flat edges top/bottom; regular when `width:height = 2:√3`; free resize stretches it.
- Vertices (unrotated, box `x,y,w,h`), clockwise from top-left: `(x+w/4,y) (x+3w/4,y) (x+w,y+h/2) (x+3w/4,y+h) (x+w/4,y+h) (x,y+h/2)`.
- Sharp corners; no `roundness`. Type string and tool string are both `"hexagon"`. No keyboard shortcut (`H` is Hand).
- Out of scope: arrow/elbow binding, text-in-shape, convert-type popup, freedraw recognition.
- Tests run through Vitest (no typecheck), so tasks 1–7 can be green while `pnpm test:typecheck` is still red. Typecheck must be clean only at Task 8.
- File ownership is strict. A file flagged by `pnpm test:typecheck` that no task lists is fixed in Task 8 (one-line `hexagon` additions only).

## Review Focus

1. Click without drag: no stray zero-size hexagon is left behind. Test in Task 6.
2. Point inside the bounding box but outside a rotated hexagon (clipped corner): not a hit. Test in Task 4.
3. Resizing a hexagon past its opposite edge keeps `width`/`height` positive and the vertices valid. Test in Task 7.
4. Restoring a hexagon missing optional fields gets defaults and keeps `type: "hexagon"`. Test in Task 5.
5. Hexagon inside a frame stays an eligible frame child. Test in Task 2.

---

### Task 1: Type, tool constant, geometry helper

**Files:**
- Modify: `packages/common/src/constants.ts` (add `hexagon: "hexagon"` to `TOOL_TYPE` after `diamond`)
- Modify: `packages/element/src/types.ts` (add `ExcalidrawHexagonElement = _ExcalidrawElementBase & { type: "hexagon" }`; add it to `ExcalidrawGenericElement`; add `hexagon: Drawable` to `ElementShapes`. `ExcalidrawElementType` is derived, so no edit)
- Create: `packages/element/src/hexagon.ts`
- Test: `packages/element/src/__tests__/hexagon.test.ts`

**Interfaces:**
- Produces: `getHexagonVertices(element: Pick<ExcalidrawHexagonElement, "x" | "y" | "width" | "height">): readonly [GlobalPoint, GlobalPoint, GlobalPoint, GlobalPoint, GlobalPoint, GlobalPoint]` (unrotated, absolute coordinates).

- [ ] **Step 1: Write failing test:** `getHexagonVertices({x:10,y:20,width:100,height:50})` equals `[(35,20),(85,20),(110,45),(85,70),(35,70),(10,45)]`; with `width:200,height:Math.sqrt(3)*100` all six side lengths are equal within 1e-9.
- [ ] **Step 2: Run** `pnpm vitest run packages/element/src/__tests__/hexagon.test.ts`. Expected: FAIL (`../hexagon` not found).
- [ ] **Step 3: Implement** type, constant and helper (`pointFrom<GlobalPoint>` from `@excalidraw/math`).
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(element): add hexagon type and vertex helper`.

---

### Task 2: Type predicates

**Files:**
- Modify: `packages/element/src/typeChecks.ts` (`isExcalidrawElement` switch ~L263 and `isEligibleFrameChildType` ~L416: add `case "hexagon"`; leave the binding/resize sets alone)
- Modify: `packages/element/src/comparisons.ts` (add `|| type === "hexagon"` to `hasBackground`, `hasFillStyle`, `hasStrokeColor`, `hasStrokeWidth`, `hasStrokeStyle`, `hasRoughness`; do NOT add to `canChangeRoundness`)
- Test: `packages/element/src/__tests__/hexagonTypeChecks.test.ts`

**Interfaces:**
- Consumes: Task 1 type. Build elements with `newElement({ type: "hexagon", x: 0, y: 0, width: 100, height: 50 })` from `packages/element/src/newElement.ts`.

- [ ] **Step 1: Write failing test:** `isExcalidrawElement(hexagon)` and `isEligibleFrameChildType("hexagon")` are true; the six `has*` predicates return true for `"hexagon"`; `canChangeRoundness("hexagon")` and `isBindableElement(hexagon)` are false.
- [ ] **Step 2: Run** `pnpm vitest run packages/element/src/__tests__/hexagonTypeChecks.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the additions.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(element): hexagon type predicates`.

---

### Task 3: Shape generation and rendering

**Files:**
- Modify: `packages/element/src/shape.ts` (the options switch ~L233 add `case "hexagon"`; the shape-generation switch ~L889 add `case "hexagon"` building one roughjs polygon from `getHexagonVertices` made relative to the element origin, no roundness branch; the `getElementShape` switch ~L1170 add `case "hexagon"`)
- Modify: `packages/element/src/renderElement.ts` (L485 draw switch and L1175 bounds switch: add `case "hexagon"`)
- Modify: `packages/excalidraw/renderer/staticSvgScene.ts` (L276: add `case "hexagon"`)
- Test: `packages/element/src/__tests__/hexagonShape.test.ts`

**Interfaces:**
- Consumes: `getHexagonVertices`.
- Produces: `ShapeCache.generateElementShape(hexagon, null)` returns a `Drawable`; `getElementShape(hexagon, elementsMap)` returns a polygon `GeometricShape` with 6 points.

- [ ] **Step 1: Write failing test:** `generateElementShape` is defined; `getElementShape(...)` is a polygon with 6 points (match the field names the diamond branch returns); `exportToSvg` from `@excalidraw/utils` for `[hexagon]` yields an `svg` containing a `path`.
- [ ] **Step 2: Run** `pnpm vitest run packages/element/src/__tests__/hexagonShape.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the three files, reusing the rectangle branch's roughjs options.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(element): render hexagon to canvas and SVG`.

---

### Task 4: Hit-testing, distance, bounds

**Files:**
- Modify: `packages/element/src/geometricShapes.ts` (L127 polygon builder: add a `hexagon` branch with the six vertices rotated by `angle` about the center via `pointRotateRads`)
- Modify: `packages/element/src/collision.ts` (L646 `intersect…WithLineSegment` switch: add `case "hexagon"` using polygon-vs-segment intersection over the rotated vertices; leave the L1012 corner-point helper alone)
- Modify: `packages/element/src/distance.ts` (L46: add `case "hexagon"` calling new `distanceToHexagonElement(element, elementsMap, p): number` defined in this file: distance to the nearest of the six rotated edges)
- Modify: `packages/element/src/bounds.ts` (L205 rotated-bounds branch and L389 segment-deconstruction branch: add `hexagon` using the rotated vertices)
- Test: `packages/element/src/__tests__/hexagonHitTest.test.ts`

**Interfaces:**
- Consumes: `getHexagonVertices`.
- Produces: existing `hitElementItself`, `distanceToElement`, `getElementBounds` handle `hexagon`.

- [ ] **Step 1: Write failing tests** (100×50 hexagon at (0,0)): with an opaque background, `hitElementItself` at the center is true; at (2,2) (clipped corner) it is false at `angle` 0 and at `Math.PI/6`; point (50,0) is on the top edge with `distanceToElement` ≈ 0; `getElementBounds` is `[0,0,100,50]` at angle 0 and the same-center box with width/height swapped at `Math.PI/2`.
- [ ] **Step 2: Run** `pnpm vitest run packages/element/src/__tests__/hexagonHitTest.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the four files using `polygonIncludesPoint` and `lineSegment` from `@excalidraw/math`.
- [ ] **Step 4: Run** the test, then `pnpm vitest run packages/element` to confirm no diamond regression. Expected: PASS.
- [ ] **Step 5: Commit** `feat(element): hexagon hit-testing and bounds`.

---

### Task 5: Persistence

**Files:**
- Modify: `packages/excalidraw/data/restore.ts` (L232 add `hexagon: true` to the active-tool map; L777 add `case "hexagon"` to the generic restore group)
- Test: `packages/excalidraw/tests/data/hexagonRestore.test.ts`

**Interfaces:**
- Consumes: `newElement` for building the input.

- [ ] **Step 1: Write failing test:** `serializeAsJSON` (from `packages/excalidraw/data/json.ts`) → parse → `restoreElements` keeps `type, x, y, width, height, angle, strokeColor, backgroundColor`; input `{ type: "hexagon", id: "h", x: 1, y: 2, width: 40, height: 20 }` restores with default `strokeColor`, `opacity`, `angle: 0`; `restoreAppState({ activeTool: { type: "hexagon" } })` keeps the hexagon tool.
- [ ] **Step 2: Run** `pnpm vitest run packages/excalidraw/tests/data/hexagonRestore.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the two one-line additions.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(data): restore hexagon elements`.

---

### Task 6: Toolbar, tool wiring, helpers

**Files:**
- Modify: `packages/excalidraw/components/icons.tsx` (add `HexagonIcon` next to `DiamondIcon`, same `createIcon` pattern)
- Modify: `packages/excalidraw/components/Tools.tsx` (add `hexagon: { icon: HexagonIcon, fillable: true }` after `diamond`, no `letterKey`/`numericKey`; add `HexagonToolButton = createToolButton("hexagon")`)
- Modify: `packages/excalidraw/components/MobileToolbar.tsx` (L53, L63, L86, L189: add `"hexagon"` to the shape-tool lists/unions)
- Modify: `packages/excalidraw/components/App.tsx` (L8770 `getCurrentItemRoundness` union: add `"hexagon"`, returns `null` roundness; before editing, grep this file for `"ellipse"` and `TOOL_TYPE.ellipse` to find any other drag-create tool lists that need `hexagon`)
- Modify: `packages/excalidraw/locales/en.json` (`toolBar.hexagon: "Hexagon"`)
- Modify: `packages/excalidraw/tests/helpers/ui.ts` (import `ExcalidrawHexagonElement`; add a `T extends "hexagon" ? ExcalidrawHexagonElement` arm to `Element<T>` near L445 and `"hexagon"` to `DrawingToolName`)
- Modify: `packages/excalidraw/tests/helpers/api.ts` (L319–323: add `"hexagon"` to the `rectangle | diamond | ellipse` branch)
- Test: `packages/excalidraw/tests/hexagonTool.test.tsx`

**Interfaces:**
- Produces: `UI.createElement("hexagon", { x, y, width, height })`, `API.createElement({ type: "hexagon", ... })`, and `data-testid="toolbar-hexagon"` (built by `createToolButton` as `toolbar-${type}`).

- [ ] **Step 1: Write failing test** modeled on `dragCreate.test.tsx`: `toolbar-hexagon` exists; clicking it sets `h.state.activeTool.type` to `"hexagon"`; dragging (30,20)→(130,70) creates one element `{ type: "hexagon", x: 30, y: 20, width: 100, height: 50 }`; releasing without moving leaves `h.elements.length === 0`.
- [ ] **Step 2: Run** `pnpm vitest run packages/excalidraw/tests/hexagonTool.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the files above.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): hexagon tool`.

---

### Task 7: Select, move, resize, rotate

**Files:**
- Modify: `packages/excalidraw/renderer/interactiveScene.ts` (L354, L634, L794: where `diamond` has its own selection/hover outline case, add `hexagon` drawing the six-vertex outline from `getHexagonVertices`)
- Modify: `packages/excalidraw/snapping.ts` (L238: add `hexagon` to the diamond/ellipse non-rectangular condition; L1408: add `activeToolType === TOOL_TYPE.hexagon`)
- Modify (only if the resize test below fails because of it, and only here): `packages/element/src/transform.ts`
- Test: `packages/excalidraw/tests/hexagonEditing.test.tsx`

**Interfaces:**
- Consumes: Task 6 helpers and Task 4 hit-testing.

- [ ] **Step 1: Write failing test** modeled on the diamond cases in `resize.test.tsx` and `selection.test.tsx`: `UI.createElement("hexagon", {x:0,y:0,width:100,height:50})` filled; clicking the center selects it; clicking (2,2) on an unfilled one does not; moving by (+40,+30) gives `x: 40, y: 30`; `UI.resize` east handle +50 gives `width: 150`; dragging the west handle past the east edge keeps `width > 0` and `getHexagonVertices` left-to-right order; `UI.rotate` by `Math.PI/4` sets `angle` ≈ π/4; undo restores the pre-move position.
- [ ] **Step 2: Run** `pnpm vitest run packages/excalidraw/tests/hexagonEditing.test.tsx`. Expected: FAIL; note which cases fail.
- [ ] **Step 3: Implement** the files above.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(editor): hexagon selection and snapping`.

---

### Task 8: Final verification

**Files:**
- Modify: `*.snap` files regenerated by `pnpm test:update`, plus any one-line `hexagon` additions that `pnpm test:typecheck` flags in files no task owns

- [ ] **Step 1: Run** `pnpm test:typecheck`. Fix flagged unowned files; re-run until clean.
- [ ] **Step 2: Run** `pnpm test:update`. Open the snapshot diff: every change must mention `hexagon` or a toolbar entry; revert any that do not.
- [ ] **Step 3: Run** `pnpm fix`, then `pnpm test:all`. Expected: PASS with no lint errors.
- [ ] **Step 4: Manual check** with `pnpm start`: draw, resize, rotate, save to file, reload it, export SVG. Report what you saw.
- [ ] **Step 5: Commit** `test: hexagon typecheck and snapshots`.
