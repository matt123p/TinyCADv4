# Drawing-first verification log

## Milestone 0 · Baseline

The baseline is `bb2e776`. The tests named `drawing-first` in the milestone 0 commit assert the old behaviour. Run them there with `npm run test:layout:browser -- -g drawing-first`. Later commits change those expectations to assert the fix. Playwright uses fresh contexts, a disposable LED project opened by its marker, and file handles backed by test data. Set `TINYCAD_TEST_CHROMIUM` to an installed headless Chromium executable if the Playwright browser is unavailable.

The board session owns the document, revision, history and write adapter. Only a committed edit or undo/redo can change the document. The viewport owns the transform, layer visibility, focus and selection. Drawing tools own temporary positions, paths and review candidates. Discarding a preview releases that state. Tests check title, persisted bytes, undo availability, picker calls and writes separately.

## Command coverage

The last column gives a Playwright title fragment for `npm run test:layout:browser -- -g '…'`. These are regression targets. A row here does not certify a pass.

| Current actions | Drawing-first destination | Test filter |
| --- | --- | --- |
| New, Open, recent file, drop, Save, Save As, close, Ctrl/Cmd+S and Shift+S | File menu, platform commands and shared toolbar. Local handle, download, Electron path, workspace and connected storage adapters | drawing-first entry\|portable PCB\|persists standalone PCB |
| New in folder, project tabs, Save All, split focus | Files, active tab and shared commands | project files into tabs\|classroom LED\|synchronizes its linked |
| Undo, Redo, Ctrl/Cmd+Z, Shift+Z and Y | Active editor history | portable PCB\|standalone PCB |
| Fit, selection fit, wheel pan and zoom, +/−, rulers, grid, layers, visibility, locks | Drawing toolbar, View and Layers | standalone PCB\|visible unlocked layers |
| Select, Shift group, marquee, overlapping objects, context menu and Shift+F10 | Canvas, More and Objects | overlap picker\|PCB scrollbars\|moves selected footprints |
| Search, footprint library, queue, place, drag, move group, rotate, flip, lock, numeric edits and cancel | Part, circuit strip and selection details | drawing-first LED\|queued footprints\|independent placement locks\|asymmetric connector |
| Outline, cutouts, holes, slots, native shapes, polygon point and curve editing, labels and silk | Size, Hole and More | area shapes\|polygon context menu\|moves footprint references\|arc profiles |
| Dimension, datum, measure, settings, placements and constraints | More, Board and selection details | snaps measurements\|placement areas\|routing region |
| Board connections, pin assignment, circuit link, refresh, references and cross-probe | Circuit strip, Connections and Board | manually connected\|synchronizes its linked\|classroom LED |
| Route, layer, width, via, End, Escape, right click, branch, lock, reroute, clean up, Delete | Track, Copper and selection | finishes a route\|route cleanup\|connected copper run\|routes a branch |
| Rule editing and inspection, zones, routing regions and jumpers | Copper and More | net class\|zone fills\|routing region\|wire jumper |
| Checks, locate, waivers, export report | Check | design check findings\|routed cutout |
| Fabrication settings, previews, 3D, revisions, KiCad review and export | Make and Fabrication | portable PCB\|embedded models\|KiCad via spans\|manufacturing review |

Run the same file operations against each supported provider before release. Cloud accounts, native menus and physical input devices require separate evidence.

### Recorded results

Chromium headless shell 1234, fresh contexts at 1440 × 900 and 900 × 700. Both entry cases reproduced the rejection on New and Open, with zero pickers on New and one on Open. Both project cases reproduced the ignored placement click and movement of the board profile when starting Track. Cancel left Undo disabled and the LED file clean. The subsequent placement required the extra action and left the bytes unchanged on disk.

Baseline typecheck passed. The project tests passed 25/25 with a resolved temporary directory. With the default macOS temporary directory, the PCB suite passed 170/177. The seven Git tests compared paths under /var and /private/var. Use a canonical TMPDIR for the suite.

## Milestone 1 · File entry and history

New PCB and Open File work in fresh Chromium contexts at both sizes. The offline test draws a hole, undoes and redoes it with no picker calls, cancels Save As, saves, decodes and reopens the result. A two-window case verifies conflict detection and saving a separate copy. Reopening recovers the last explicit save. Unsaved edits stay in memory and closing a dirty board requires confirmation. This follows the [PCB lifecycle](../project-specification.md#document-lifecycle-and-recovery).

The workspace server test opens a direct file and creates boards in a temporary project. Naming a board activates it. The LED case opens a temporary directory via the Electron folder picker bridge, switches focus between panes and checks the title, Undo target and disk contents. Undo to the original edit clears the dirty flag while retaining a newer revision for invalidating stale work.

Typecheck, 177 PCB tests and 25 project tests passed. Portable board tests passed in web and Electron renderer builds with the test bridge. Installed cloud accounts and a packaged Electron binary remain separate qualification tasks.

## Milestone 2 · Drawing and placement

Start a new file with `?workspace=pcb&pcb=drawing` or enable **Drawing-first preview** in the PCB overflow menu. The 40 × 22 mm starting outline applies only to new preview boards. Existing sizes and manufacturing geometry stay intact.

[Blank board at 1440 × 900](images/implemented-blank.png) · [Flipped R1 and a drilled, resized board at 900 × 700](images/implemented-placed.png)

Five focused Chromium cases passed. The [standalone tests](../../scripts/tests/layout-browser/pcb-drawing.spec.mjs) check Escape and right-click cancellation, reference reuse, a single embedded model, click and drag placement, arrows and Enter, rotation and flip, body dragging, holes, unsafe shrink rejection, resize and decoded file contents. The [project tests](../../scripts/tests/layout-browser/project-hierarchy.spec.mjs) pick J1 directly from the circuit strip, check V1 is absent and compare the board's screen bounds before and after Track. Neither case wrote to the original file. Type checking and all 177 PCB tests passed. The catalogue rebuild produced identical bytes on rerun. The two extra device mappings are checked against the classroom example including LED polarity.

The standard editor remains available. Typed placement and independent locks use the existing Details controls. Slot and Text use Draw. See the [later editing and camera checks](#specialist-tools-and-sensor-verification).

## Milestone A · Local path search

[Five search cases](../../scripts/tests/pcb-autoroute.test.mjs) passed, along with type checking and all 182 PCB tests. The three classroom connections reached exact pad centres at 0.50 mm on top copper. The reopened drawing had zero opens and retained the four original silk-mask findings. Rotating, flipping, translating and renaming parts and reordering nets preserved endpoint identity in the transformed test.

Two offset keepouts forced a layer change. The search added one via, reported blocked with new vias disabled, and used a locked existing via without changing it. A one-visit limit returned budget. Unsupported features, incorrect endpoints, an unavailable layer and an illegal width were rejected. This is a local search test. Whole-board refill, check comparison and editor acceptance belong to B and C.

## Milestone 3 · Manual connections

[N1 at 900 × 700](images/implemented-manual.png) · [Browser cases](../../scripts/tests/layout-browser/pcb-drawing.spec.mjs) · [Signal assignment test](../../scripts/tests/pcb-pad-connection.test.mjs)

Seven focused browser cases passed including the placement regression set. The free-pad case starts with a hole and two resistors, cancels a bend, uses keyboard focus and Enter, checks clearance on the second free pad, undoes N1 and its copper together, redoes, decodes the saved file and deletes copper to reopen the airwire. The linked LED case rejects a mismatched destination, keeps the original start, finishes 5V and verifies Undo, Redo and saved geometry. Both open their saved data with the board decoder. The assignment test checks that targeting an existing net drops the provisional one. Type checking passed. The preview uses the existing manual worker for the full candidate and physical airwires for the committed board.

## Milestone B · Single connection review

[Preview at 900 × 700](images/implemented-proposal.png) · [Browser tests](../../scripts/tests/layout-browser/pcb-autoroute.spec.mjs)

Run **Connections → Auto-route connection**. A disposable worker sends progress, validates a private edit with refill and native checks, and returns additions. Patterned copper is display-only. Show original, Discard and Keep routes were exercised on the LED file. Before Keep, the title stayed clean and Undo was disabled. One Undo removed the accepted route and Redo and reopen preserved its exact ID. Injected progress, cancellation, late messages and worker failure left manual routing usable. The headless suite rejected altered output, wrong session, changed settings, revision and input. Type checking, 184 PCB tests and six focused browser tests passed. The circuit strip entry remains part of milestone 4.

## Milestone 4 · Circuit integration

[Circuit strip](images/implemented-strip.png) · [Project browser cases](../../scripts/tests/layout-browser/project-hierarchy.spec.mjs)

Eleven focused browser cases passed. With the preview enabled in a project, PCB resolves the existing LED board from its applied source even without a current project marker. A project containing only the schematic produced an unsaved board with three mapped parts and no V1. New preview boards use the generic classroom profile at 1.6 mm so native outline and hole checks are available. Existing profiles are unchanged.

The strip returns to a source symbol, carries that selection into placement, searches signals, restores the camera on Exit focus and starts manual and automatic routes. A renamed but unsaved sheet was read without saving. An external R1 change from 330 to 470 triggered review. Changing it again to 680 invalidated the pending review. Explicit Apply changed the board in memory and Undo restored 330 with zero writes. Type checking and 25 project tests passed.

The previous editor keeps its existing project synchronization during qualification. In the drawing preview, background refresh only reports changes. The [standalone import check](#specialist-tools-and-sensor-verification) covers manual package matching. Repeated-instance selection and full comparison on larger projects need further interaction coverage.

## Milestone C · Selected and remaining connections

Select nets in Connections or choose **Auto-route remaining**. Options constrain width, vias, layers and effort. Stop and review finishes the current search and checks the candidate. Cancel terminates its worker. The default per-search limit is 10,000 visits. The job caps are 120,000 visits and 12 seconds of search time. A constrained-first attempt can retry in the opposite order. A partial result lists unresolved joins and lets the user locate the gap.

![The 900 × 700 preview keeps the manual 5V track solid and marks both suggestions with dashes](images/implemented-mixed.png)

TypeScript, 189 PCB tests and six focused browser cases passed. The Exercise project test places J1, R1 and D1, draws 5V, keeps the other two connections, undoes and redoes the batch, then decodes the saved board and compares the manual track. A separate offline case reopens the file and compares track IDs. Engine cases preserve locked copper, test an impossible second join, stop early, route all three LED joins and reconnect all three Sensor SDA groups after removing only SDA. The Sensor copy retained every unrelated route and the antenna restriction. The four classroom silk findings remain visible. Larger-board interaction and release checks continue in milestone 5.

## Milestone 5 · Inspect, correct and verify

**Sensor.** Search for SDA on a copy of Sensor.dpn. Focus highlights its terminals, tracks and vias and gives direct access to the selected net’s rules. The browser test changes the preferred width, reopens the form to check the change and undoes it without writing. An embedded snapshot can locate the part on the PCB when the live drawing is unavailable.

![SDA in focus on the Sensor board](images/implemented-sensor.png)

**Check.** A finding identifies the editable parent object. Select one to fit the geometry and mark the location. On the LED reference, the D1 row groups two violations. The first measured 0.103344 mm against a required 0.15 mm. Moving the reference removed two findings. Undo restored all four. The original file was unchanged. The underlying report keeps the individual measurements, coverage, waiver records and source pin links.

![Selection of the first D1 finding with the minimum spacing below it](images/implemented-checks.png)

**Make.** With a three-join proposal visible, Save wrote zero tracks and zero vias. Check still found the three opens and four artwork problems. Undo remained disabled. Changing the source immediately before Keep also invalidated the candidate. A separate check rebuilds every manual segment and all three automatic connections on copies with moved references. It saves each board, decodes it, prepares and rechecks CAM, and passes the two temporary archives through Gerbonara 1.6.3. Both readbacks found J1.1–R1.1, R1.2–D1.2 and D1.1–J1.2, with no findings. This uses the applied snapshot for schematic parity. Neither archive is a manufacturing approval for the example.

**Controls and platform.** More PCB commands → Pin panels remembers the layers, object list or files and libraries on this machine. A one-off inspection does not pin anything. At compact widths Fit moves beside Details. A German browser test at 900 × 700 verifies access to More, pin, reload and unpin. Keyboard tests cover placement, free-pad routing, Escape, text undo and board undo. The toolbar, opening hints and core routing actions have translations in all nine supported languages. Some secondary prompts, device descriptions and diagnostics still use English.

![German controls on a 900 × 700 window](images/implemented-german.png)

**Desktop pass.** The production renderer ran offline in the local Electron 44.12.2 runtime on macOS with a temporary profile. The portable board case opened a copied board by path, switched layouts, saved a byte-identical copy, inspected STEP models, exported a report and CAM, changed a pad assignment, and used native New, Settings, Save, Close and Open to round-trip a newly placed J1 in the preview. A direct launch previously fell through to Welcome. Desktop entry now recognises .dpn on the command line and in macOS open-file events. The installer associations still need installed-build checks.

### Measurements on the development machine

In Chromium the first checked LED proposal appeared in 184 ms. Five further samples ranged from 81 to 186 ms. The P95 of 60 pointer moves to changed SVG paths was 8.8 ms. Cancel returned in 9.1 ms and the real job worker closed in 10.6 ms. Timing includes automation overhead. The cancellation sample was taken during worker startup. The delayed-response test separately checks cancellation during search. These are observations on this machine.

| Local engine workload | Verified / attempted | First run | Five subsequent runs | Length | Bends | New vias | Search visits | Peak RSS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LED, all nets | 3 / 3 | 44.6 ms | 23–26 ms | 39.42 mm | 1 | 0 | 0 | 312 MiB |
| Sensor, SDA only | 2 / 2 | 400.8 ms | 362–370 ms | 22.08 mm | 10 | 3 | 1,556 | 441 MiB |

The first LED paths were found by the direct and single-bend checks before grid search. No joins were skipped. Six runs per input produced the same geometry and connectivity after removing generated IDs. RSS is the high-water mark for the entire Node harness, including the bundled editor, WASM and preceding workloads.

Run from the repository root with Gerbonara available to the Python executable selected by the PYTHON environment variable.

```sh
node scripts/pcb/measure-routing.mjs
node scripts/pcb/check-routing-cam.mjs
npm run test:layout:browser -- pcb-autoroute.spec.mjs pcb-drawing.spec.mjs
npm run test:layout:browser -- project-hierarchy.spec.mjs -g 'PCB preview|PCB circuit|drawing-first'
npm run build:electron
TINYCAD_TEST_ELECTRON="$PWD/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" npm run test:layout:browser -- portable-pcb.spec.mjs -g 'in electron'
```

TypeScript, 189 PCB tests, 25 project tests, the translation test, the focused drawing and routing runs and the production portable test passed. The wider layout suite exposed additional failures in the previous editor and project workflows. Keep that qualification gate open. A fresh five-person trial, installed builds and a physical trackpad still need independent evidence.

## Milestone 6 · Opt-in and recovery

The preview stays opt-in by request. No participant results are available. The [acceptance record](acceptance.md) separates those observations from browser automation.

Open **More PCB commands → Drawing-first preview** for this window, or use `?workspace=pcb&pcb=drawing` for a new board in the browser. Under **More PCB commands → PCB startup layout**, choose **Use drawing preview at startup** to opt in on this profile. **Use previous layout once** restores the previous editor for the next launch, then the drawing preview returns. **Use previous layout at startup** clears the preference. The browser override `?pcb=previous` also opens the previous editor. No preference or layout information is stored in board files.

- Switching layouts during review discarded the suggestion and preserved the manual track ID and Undo history. Reopening the loose board through each startup setting produced zero writes.
- A project with a changed R1 value restored its PCB tab in each layout. Both showed the pending circuit change during recovery. The board and schematic remained byte-for-byte unchanged.
- At 900 × 700, the Board, Copper and Fabrication menus exposed identical labels and enabled states for the same placed two-layer LED board. In both layouts, the overlap case toggled layers, drew a placement area, routing region and zone, edited the area and selected it from the overlapping objects.
- Production Electron on macOS loaded the local routing worker offline, routed both remaining joins, kept the manual segment through Undo, redid, saved and reopened the mixed board. The checked-in LED reference stayed unchanged. The generator now checks all four original findings and requires a clean result after moving the lettering on a copy.

**Test scope.** The initial six-file Chromium regression run during development had 42 passes and 53 failures. These included old file menu and project navigation expectations, standalone import, geometry selection, zone status, source control, multi-board saves and example workflows. Some of these cases passed on focused reruns after fixes. The initial run is historical and the full regression gate remains open. The following focused run passed all 42 cases. Its count happens to match the earlier pass count. The two runs selected different cases.

```sh
npm run test:layout:browser -- pcb-autoroute.spec.mjs pcb-drawing.spec.mjs pcb-workspace.spec.mjs project-hierarchy.spec.mjs project-pcb-sync.spec.mjs portable-pcb.spec.mjs \
  -g 'pcb-autoroute|pcb-drawing|drawing-first|PCB preview|PCB circuit|PCB layout recovery|project-pcb-sync|portable PCB offline in web|releases the idle|opens and edits a standalone|large PCB coordinate|unsupported KiCad|restores project tabs|draws copper objects' --workers=3
```

The type check, 189 PCB tests, 25 project tests, translation checks and both independent CAM readbacks passed again. The [LED instructions](../../examples/pcb/led-classroom/README.md) describe how to repeat the mixed-routing exercise.

## Specialist tools and Sensor verification

**Import and matching.** On a standalone board with no project link, **Board → Import schematic or netlist…** reads a local circuit snapshot. The same review screen handles project links. The loose-file test rejected an incomplete Protel file, reviewed and cancelled a schematic import, then imported a two-net file. It rejected a malformed device file and a duplicate pin assignment. A valid assignment made R1 placeable. Two separate Undo operations removed the mapping and the import. The previous layout also showed the imported terminals in the net list.

**Editing.** Area and text tools open the controls needed for the edit. Starting a track in the previous layout brings the net list back when properties occupy that pane. Escape from the right panel cancels a segment draft. Opening Check gives keyboard focus to the findings pane once. A recheck leaves the user's focus alone. Tests cover locked copper, region limits, jumpers, zone refill, text on both copper and silkscreen, ruler and dimension values and custom outline repair. The renderer crash case confirmed that only explicitly saved changes survive.

**Camera.** Under parallel load the browser completed an arrow-key scroll after Fit, shifting the board by three screen pixels. Arrow keys on a focused scrollbar now move it immediately. Four consecutive runs checked the fit rectangle across twelve further animation frames each.

**Sensor.** The supplied [Sensor board](../../examples/pcb/mcu-sensor/) has ten silkscreen-to-mask findings and one edge finding. The project test counted them, expanded the antenna restriction, found the additional blocked tracks and restored the exact baseline with Undo. The generator and CAM test use [seven reference offsets](../../scripts/pcb/sensor-reference-labels.mjs) on separate copies. The checked-in board is unchanged.

The [routing CAM test](../../scripts/pcb/check-routing-cam.mjs) removed only SDA on a temporary copy. The local router closed two joins. After encode and decode the other tracks, vias and routing regions matched the original. Native checks found no issues on that corrected copy. Gerbonara 1.6.3 independently read the diagnostic bundle, including nine centre lands, six header holes and 33 plated vias. A separate run of the Sensor generator and readback confirmed 32 plated vias with the original routing. The Sensor output is a diagnostic preview. The two LED checks used release bundles from corrected copies.

**File access at 900 × 700.** The production filesystem workspace was missing **File → Open**. Closing its separate picker could also leave the editor hidden from assistive technology. The picker now returns focus before the editor can replace the document. With external requests blocked, a fresh workspace accepted a resistor and Undo. Opening the sidebar revealed files and libraries without a guide. Opening a temporary LED board exposed three connections. After drawing one, accepting two and undoing once, the hand-drawn track remained. The [regression test](../../scripts/tests/layout-browser/project-pcb-sync.spec.mjs) also checks Cancel, keyboard focus and unchanged file bytes.

## Browser regression run

The production Electron and filesystem workspace builds passed the mixed routing and Undo exercise after the multiple-board fix. Type checking passed. Independent test commands passed for PCB (189), projects (25), file handling (18), cloud integration with simulated services (27) and translation resources (1).

All 85 selected Chromium cases passed in 3.8 minutes. This includes all 44 PCB workspace cases, six drawing cases, 12 auto-routing cases, 20 project cases, two filesystem workspace cases and the portable web case. Run this selection with the following command.

```sh
npm run test:layout:browser -- pcb-workspace.spec.mjs pcb-drawing.spec.mjs pcb-autoroute.spec.mjs portable-pcb.spec.mjs project-pcb-sync.spec.mjs project-hierarchy.spec.mjs -g "pcb-workspace|pcb-drawing|pcb-autoroute|portable PCB offline in web|project-pcb-sync|drawing-first|PCB preview|PCB circuit|PCB layout recovery|restores project tabs|adversarial geometry reference|regulator packages|copied MCU|reopens the saved linked|rebuilds zone copper" --workers=3 --fully-parallel
```

## Multiple boards in one project

The [project tests](../../scripts/tests/layout-browser/project-hierarchy.spec.mjs) use two copies of the LED circuit and board. The copies have identical internal IDs. With Main open, choosing **PCB** on Daughter used to offer both boards. The link now identifies Daughter directly. A child sheet still matches through its instance path and document ID.

The test changed R1 to 680 in the Daughter schematic before opening the project. Review and Apply made no writes. Save wrote only Daughter.dpn. Its tracks and footprints survived and Main still showed 330. Both schematic files and Main.dpn matched the input bytes.

In a second folder, one circuit genuinely had two layouts. The chooser distinguished Main/Board.dpn from Sensor/Board.dpn. Cancel left the schematic active. Choosing Sensor opened the unrouted version with three missing connections. Neither action wrote a file. All 14 focused project cases passed together.

## Outstanding checks

The wider run included 25 other project tests that failed and have yet to pass again. They include older navigation and tab controls, repeated sheets, opening legacy project files, library import, LED guide and release workflows, simulation and DNP checks, saved outputs, Git and multi-board work. Some stopped at removed controls or an invalid project filename before reaching the PCB. Their results do not establish whether every underlying operation still works.

The installed applications, live cloud storage accounts and a physical trackpad still need hands-on checks. The [five-person trial](acceptance.md) has no results yet. Keep the preview opt-in and the existing layout available.
