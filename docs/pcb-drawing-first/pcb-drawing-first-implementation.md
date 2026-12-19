# TinyCAD PCB implementation plan

**Opt-in preview implemented · Release checks open · 19 December 2026 · baseline `pcb` at `bb2e776`**

[Design proposal](pcb-drawing-first.md) · [Interactive study](prototype.html) · [Auto-routing](#auto-routing) · [Acceptance tests](#acceptance-tests)

**Ship one drawing experience.** A user can open a blank board, place a part and draw copper without setting up a project. From a schematic, the same editor lets them pick up a symbol, draw a track by hand, or ask TinyCAD to route one connection, selected nets or the rest of the board. A board can contain a mixture of hand-drawn and automatically routed copper. Both remain directly editable.

The first end-to-end demonstration should take less than a minute. Open the LED circuit, place J1, R1 and D1, draw 5V by hand, choose **Auto-route remaining**, inspect the two proposed connections and choose **Keep routes**. Undo once. Only the two automatic connections disappear. Redo, save and reopen. All three connections survive.

The [HTML study](prototype.html) illustrates manual interactions. The local router and the new workspace are available in the opt-in preview. See the [implementation evidence](verification.md). This plan brings the bounded routing work in [RTE-14 and §15.3](../TinyCAD_PCB_Layout_Complete_Specification.md#153-autorouter-adapter-contract) into the redesign. The initial target is local one- and two-layer routing in the browser and desktop app.

## Try the opt-in build

Open a PCB and choose **More PCB commands → Drawing-first preview**. To start with a blank preview in the web editor, append `?workspace=pcb&pcb=drawing` to the editor URL. A new preview board uses a 40 × 22 mm outline, two copper layers and the classroom profile at 1.6 mm. Switching layouts leaves an existing board’s dimensions and settings alone.

Try the [LED exercise](../../examples/pcb/led-classroom/README.md) for a first mixed route. The [screenshots and evidence](verification.md) show placement, manual copper, a proposed route and the accepted result. [Startup and recovery](verification.md#milestone-6--opt-in-and-recovery) explains how to keep the preview or return to the previous layout.

## Milestone log

- [x] **0** · Reproduced the blocked New and Open, the lost J1 click and the camera movement at both viewport sizes. [Command inventory and test evidence](verification.md)
- [x] **1** · Standalone and project entry. [Save, conflict and focus checks](verification.md#milestone-1--file-entry-and-history)
- [x] **2** · Drawing and placement. [Screenshots and five interaction checks](verification.md#milestone-2--drawing-and-placement)
- [x] **3** · Checked manual routing
- [x] **4** · Circuit integration
- [x] **A** · Local routing engine
- [x] **B** · Single connection review
- [x] **C** · Selected and remaining connections
- [x] **5** · [Sensor rules, finding repair and independent CAM readback](verification.md#milestone-5--inspect-correct-and-verify). Remaining platform and regression checks are tracked below.
- [x] **6 · Qualification** · [Profile opt-in, one-launch recovery, command comparison and production routing](verification.md#milestone-6--opt-in-and-recovery)
- [ ] **6 · Default switch** · Deferred by request. Keep the preview opt-in and both layouts available pending [acceptance](acceptance.md).

## Delivery order

Each row is a reviewable increment. Land tests with the change. Use one development switch to select the replacement workspace and keep the same saved board format. The routing experiment can run alongside entry and placement.

| ID | Increment | Requires | Demonstration that closes it |
| --- | --- | --- | --- |
| 0 | Record the baseline and protect documents | — | Reproduce the failed standalone start, lost placement and camera jump. Capture board data, changes, saves and picker calls. |
| 1 | Make New and Open land on a board | 0 | Create, edit, save and reopen a loose board offline. Creating a board inside a project immediately activates it. |
| 2 | Deliver the canvas and parts shelf | 1 | Place and rotate a real device, drag it, resize the board and place a hole at both window sizes. |
| 3 | Draw a checked connection | 2 | Connect free pads in a blank file and assigned pads on a linked board. Cancel, undo, redo and reopen both. |
| 4 | Carry the schematic into PCB | 2, then 3 for routing | Pick up an existing symbol, select a wire, follow it back to the correct sheet, and review a circuit change. |
| A | Prove the local pathfinder on real pads | 0 | Route the three off-grid LED pairs in memory, then test a blocked connection and a required via. |
| B | Auto-route one connection in the editor | A, 3 | Preview, reject or keep one route from the canvas. Add the circuit-strip entry when 4 lands. |
| C | Auto-route selected nets and remaining connections | B, 4 | Finish the mixed manual/automatic LED demonstration. Show a partial result, cancellation and stale-result rejection on larger boards. |
| 5 | Restore advanced tools and finish verification | 3, 4, then C for final checks | Inspect SDA on Sensor, edit constraints, resolve a finding and independently read back the manufacturing files. |
| 6 | Switch defaults and retire the old UI | C, 5 | Pass the usability, platform and data-integrity tests below. Existing projects open unchanged. |

## 0–4 · Build the drawing workflow

### 0 · Establish evidence and ownership

- [x] Turn the [walkthrough](pcb-drawing-first.md#what-happened-when-i-tried-to-draw) into reproducible browser cases with fresh preferences, temporary folders and the real New/Open commands. Update the [Electron test bridge](../../scripts/tests/chat-browser/electron-bridge.mjs) to handle folder-change subscriptions and explicitly open a temporary project instead of relying on a recent folder. Record the existing outcome separately from the new acceptance assertions. Include 1440 × 900 and 900 × 700.
- [x] Inventory commands, shortcuts, selection actions and supported file providers. Map each action to its new location and an executable test. Preserve capabilities while removing the permanent tables, inspector and duplicate placement actions.
- [x] Establish three separate kinds of state. The board session owns persisted data and history. The viewport owns the camera, focus, selection and display preferences. A temporary interaction owns the current preview. Test that cancelling or changing views never marks a board dirty.

### 1 · Remove the project prerequisite

- [x] [DesignApp](../../src/components/pages/designApp.tsx) already owns [useOpenBoards](../../src/io/useOpenBoards.ts). Extend that registry. Extract its document type from [BoardWorkspace](../../src/components/pcb/BoardWorkspace.tsx) and expose one open-or-activate operation for untitled, direct-file and project sessions.
- [x] Route [New PCB](../../src/io/files.tsx), welcome, browser picker, desktop launch, recent files, drag-and-drop and project tree through that operation. Remove the project-only rejection from [filesystem](../../src/io/filesystem/filesystemUserManager.ts), [Electron](../../src/io/electron/electronUserManager.ts) and [workspace storage](../../src/io/workspace/workspaceFiles.ts) where direct board files are supported. Keep project path and permission checks for project operations.
- [x] Expose an in-memory board factory in [boardWorkspace.ts](../../src/io/boardWorkspace.ts). Use the existing editable session with storage adapters for Save, Save As and Save All. Preserve file version checks. Keep the old drawing active if loading fails. A cancelled save leaves the draft and dirty state intact. Close and recovery must include loose boards.
- [x] Keep schematic startup independent of PCB loading. Mount the replacement only when a PCB opens. Verify file name, dirty indicator and command target after switching tabs and split-view focus.

### 2 · Make every visible part placeable

- [x] Build the [proposed drawing surface](images/concept-blank.png) around a stable camera, labelled tools, an editable outline and a collapsible parts strip. Keep status and tool changes from resizing or refitting the drawing. Use the existing board coordinates, transforms and snapping. Trial the example's 40 × 22 mm rectangle on new files only.
- [x] Replace separate selection and placement flags with one active interaction. Picking a part immediately shows its footprint. Click to place or drag and release. Include rotation, flip, typed positions, arrow keys, body dragging, locks, invalid previews, Esc and right-click. Preserve grab offset and commit exactly once. Add direct outline resizing, holes, slots and text.
- [x] Populate search and quick picks from the [starter catalogue](../../src/pcb/starterCatalogue.ts). The bundle now has 115 shapes and 23 device records. Add reviewed electrical mappings for `axial-762` and `led-radial-5` alongside the existing `jst-xh-2-vertical`. Check pin 1, polarity, drill, pitch, licence and provenance in the [catalogue generator](../../scripts/pcb/build-starter-library.mjs) and [tests](../../scripts/tests/pcb-starter-footprints.test.mjs).
- [x] For standalone placement, combine device embedding, reference allocation and [validated placement](../../src/pcb/boardPlacement.ts) into one candidate. Cancelling leaves no component, orphan asset or consumed reference. For a linked part, resolve its existing identity instead of allocating a duplicate.

### 3 · Make manual routing the foundation

- [x] Give pads, bodies, text and edges distinct hit targets. Show the exact pin, signal and legal destinations on hover or keyboard focus. Start from a pad or named connection. Support a bend, backspace, a legal layer change, finish, cancel and branch. Keep the failure reason outside the drawing and preserve legal bends.
- [x] On an unlinked board let a pair of free electrical signals create a named connection. Stage [signal assignments](../../src/pcb/standaloneCircuit.ts) and the route on a private copy. Validate and commit them once. A free signal may join an explicitly targeted net. Reject unintended mergers, mechanical holes and declared no-connects. Linked intent changes go through the schematic.
- [x] Use [manual route validation](../../src/pcb/manualBoardRouting.ts) for commit and [physical connectivity](../../src/pcb/copper.ts) to recalculate what remains open. Deleting a track reopens its connection. Removing intent is separate. Expose the same projected connection data to manual drawing, auto-routing and the circuit strip.

### 4 · Make the circuit a placement surface

- [x] Add **PCB** and **Place on PCB** on the schematic. Resolve by document ID, source root and project association. Choose a target only where several boards match. Compile current in-memory sheets and child instances, including unsaved changes, through the [hierarchical snapshot](../../src/pcb/hierarchicalSnapshot.ts). Retain both editors' dirty state and view.
- [x] Build the strip from [pin and pad identities](../../src/pcb/boardPadSources.ts). Show parts to place, placed parts, unresolved packages and open connections. Selecting a placed part locates it. Clicking a wire starts a manual track. **Auto-route** is a separate visible action for that connection. Exclude simulation-only parts and resolve uncertain pin mappings in place.
- [x] For large designs show the selected sheet, neighbourhood or net, with search and a complete list available. Implement [signal focus](images/concept-sensor.png) and restore the camera and layers on exit. Offer full comparison on demand.
- [x] Save the applied snapshot with the board. If its source is unavailable, label it **Snapshot** and offer **Reconnect**. Use [project link checks](../../src/io/projectBoardWorkspace.ts) and [circuit change previews](../../src/pcb/circuitEco.ts) for updates. Separate background detection from automatic writes and back-annotation. Review affected copper and mappings, recheck both revisions and apply explicitly.

## Auto-routing

### What someone sees

| Starting point | Command | Scope |
| --- | --- | --- |
| A dashed line, circuit wire or open connection row | **Auto-route connection** | Join the two indicated disconnected groups on that signal. |
| One or more nets selected in Connections | **Auto-route selected** | Work only on those nets. Show the names and number of open connections. |
| An open board | **Connections → Auto-route remaining** | Attempt all eligible open connections while keeping existing copper fixed. |
| A standalone drawing with no stated connections | **Connect pads** | Let the user choose the endpoints or assign a net. Never guess the intended circuit from proximity. |

Start immediately with board rules. No setup wizard or service account. Keep the scope visible. Offer **Options** for allowed layers, via use, preferred width within rules and effort. Show excluded connections with actions such as **Place D1** or **Match pins**. A fully routed board should say **No open connections** and offer **Check**.

Draw proposed copper with a distinct patterned outline and label it **Preview**. Keep real tracks solid. Allow pan, zoom, comparison with the original, and inspection of each remaining connection. The saved drawing and its completion counters stay unchanged until acceptance.

> **2 of 3 connections found · 1 via · 32 mm added**
>
> GND remains open near J1. **Show gap** · **Keep 2 routes** · **Discard**

This is example copy. Show a named obstruction only when the engine can identify it. Separate “no route found within the limit” from a proven rule conflict. After keeping a partial result, **Route by hand** picks up the unresolved connection. The first version accepts or discards the validated set together. To exclude a route, change scope and run again. Removing one proposed track can invalidate a dependent branch.

### A · Qualify the existing search

[`routeBoard`](../../src/pcb/routing.ts) already searches horizontal, vertical and 45° paths with a visit limit and through-via transitions. The [sensor generator](../../scripts/pcb/mcu-sensor-reference.mjs) feeds it hand-ordered pairs. The editor's [worker](../../src/pcb/board.worker.ts) currently prepares **manual** routes. A user-facing auto-router still needs endpoint selection, scheduling, separate track and via constraints, progress, validation and review.

**Feasibility check on this branch.** I decoded [Reference/LED.dpn](../../examples/pcb/led-classroom/Reference/LED.dpn), removed tracks and vias in memory and retained the placed parts. All three exact pad pairs failed the search's grid-alignment precondition at 0.25 mm. With the same start points, I searched to the last grid position before each destination in X, added a short segment to its exact centre and passed the complete path through `commitManualRoute`.

| Net | Exact X separation | Final segment | Search visits |
| --- | ---: | ---: | ---: |
| 5V | 7.19 mm | 0.19 mm | 29 |
| LED_A | 6.92 mm | 0.17 mm | 28 |
| GND (board name `0`) | 24.27 mm | 0.02 mm | 1,029 |

I used the listed order, top copper only, 0.50 mm width, the board's resolved net rules and the other pads and previously added tracks as obstacles. Same-net plated holes were excluded from track obstacles for this example. The result had 11 segments, no vias and zero open connections after an in-memory encode/decode round trip. **Four `silk-mask` findings remained.** The unmodified reference also returned four when checked without a live project source. Investigate this separately before using it as a clean release fixture. The experiment establishes feasibility on these placements. The short final segment is only a fixture-specific technique.

- [x] Create `scripts/tests/pcb-autoroute.test.mjs`. Reproduce the three cases above, then rotate, flip and translate parts. Compare exact endpoints and physical connections. Avoid assertions on incidental segment IDs or visit counts.
- [x] Extract common clearance preparation from [manual routing](../../src/pcb/manualBoardRouting.ts). Apply [net and pair rules](../../src/pcb/boardRules.ts), regional clearances, outlines, cutouts, mounting clearances, protected copper, routing regions and fabrication limits. Give tracks and vias distinct checks. A track may reach its own plated pad. A new drill may not occupy that hole.
- [x] Try a direct legal leg and both simple bend orders first. For grid search, generate a bounded set of legal entry and exit legs from true pad, via or track geometry. Check each leg, including layer and contact, with the manual engine. Keep exact nanometre coordinates. Never move a pad to fit the search grid.
- [x] Use a single permitted layer when required. On two-layer boards prefer fewer vias and bends, reuse valid plated connections and honour a no-new-vias setting. Reject unsupported hard constraints or explicitly exclude the affected scope before starting. Never silently relax a width, clearance, keepout or lock.

### B · Deliver one safe suggestion

Proposed new modules under `src/pcb/` are `autoRoutePlan.ts` for eligible connections, `autoRouteSearch.ts` for path requests and `autoRouteCandidate.ts` for verification. Keep search and document edits independent of React. Build the interaction with a small review component alongside [BoardCanvas](../../src/components/pcb/BoardCanvas.tsx).

| Boundary | Data and responsibility |
| --- | --- |
| Request | Job ID, session identity, [geometry revision](../../src/pcb/geometryRevision.ts), applied source identity, explicit scope, routing settings and limits. Freeze the rule, profile, layer and geometry inputs. |
| Progress | Preparing, searching, refilling or checking, plus attempted and remaining groups. Handle progress before resolving the worker request. Only a terminal reply may clear the pending request. |
| Candidate | Input identity, engine version, settings, deterministic ordering or seed, status per connection, proposed track/via additions, added length, elapsed time, remaining groups and check differences. Never return file writes. |
| Acceptance | Recheck the active session, input digest, revision, source and settings. Reconstruct the exact checked [routing edit](../../src/pcb/boardRouting.ts) on the unchanged board and call [session.commit](../../src/io/boardWorkspace.ts) once. Save remains explicit. |

Run the search in a disposable worker using the [existing PCB worker infrastructure](../../src/pcb/boardWorker.ts). Keep heavy models out of the search payload. Use the job states queued, running, cancelling, cancelled, succeeded and failed. A successful search can still yield a blocked or partial proposal. The current search is synchronous. A cancel message alone cannot interrupt a busy worker. Bound each search, yield between attempts and terminate the job worker for immediate cancellation. Suppress late replies by job and session ID. Editing, undoing, refreshing the source or closing the document invalidates any affected preview. A failed job leaves manual editing available.

### C · Route selected nets and the rest of the board

1. **Find the work.** Refill zones and establish baseline checks. Group intended terminals by physical copper island. Use [airwires](../../src/pcb/boardAirwires.ts) as display hints. Count the joins still required per net, so three disconnected groups require two joins. Report missing or unplaced terminals separately. Respect intentional jumpers, no-connects, multi-pad terminals and net ties.
2. **Choose a path.** Prefer constrained exits and fewer available layers, then short feasible joins, with stable IDs breaking ties. Route one pair of groups at a time. Consider same-net branches. Retain all existing objects, including hand-routed and locked copper, exactly as supplied.
3. **Accumulate privately.** Convert each path through `prepareManualRoute`. Apply it to the private candidate and update obstacles and connected groups before the next search. Skip redundant joins. Allow bounded retries in another order, replacing only additions made by this job. Prefer more verified joins, then fewer vias, shorter length and fewer bends.
4. **Bound the work.** Cap visits per search, attempts per group, total visits and elapsed time. Start with the existing 10,000-visit default per search. Tune job limits against the classroom and sensor cases. Return useful partial work on budget exhaustion after validation. **Cancel** discards the job. **Stop and review** validates what is complete.
5. **Verify the whole result.** Refill [zones](../../src/pcb/boardZoneGeometry.ts) and run native [connectivity and design checks](../../src/pcb/boardChecks.ts) on the combined board. Confirm actual new joins, untouched existing tracks and vias, no broken prior connections and no changes outside the requested edits. Compare findings by rule, objects, geometry and severity. Block acceptance on new shorts, rule violations, worsened defects or missing required routing coverage. Reject the candidate or rebuild and recheck a smaller set.
6. **Keep the distinction visible.** Unchanged unrelated findings and still-open groups remain visible. After acceptance refresh the report against the committed revision. Zero opens never grants manufacturing approval. Undo restores all prior copper and intent in one action. Redo restores the exact accepted geometry without repeating the search.

The initial implementation runs locally with no external executable. Later adapters must meet the same scope, constraint-transfer, validation and privacy rules. Defer hosted routing, moving placed parts, ripping up existing tracks, differential-pair tuning and additional layer stacks until independently qualified.

## 5–6 · Finish the editor and switch over

- [x] Focus Sensor SDA and edit and undo its track width. Locate a grouped D1 spacing finding, move the reference and recheck.
- [x] Save with a route suggestion visible and verify the file and checks use committed copper. Reject a new source version between preview and Keep.
- [x] Verify a translated toolbar at 900 × 700, pin and unpin Layers across reloads, keyboard placement and routing, field undo, and active editor shortcuts.
- [x] Exercise native New, Open, Save and Close in production Electron on macOS. Confirm exact portable board bytes and embedded models.
- [x] Measure LED and Sensor routes, preview latency and cancellation. [Measurements and commands](verification.md#measurements-on-the-development-machine)
- [x] Compare the available Board, Copper and Fabrication commands on the placed LED sample at 900 × 700. Verify overlapping object selection, layer controls, placement areas, routing regions and zones in both layouts.
- [x] Exercise mixed manual and automatic routing offline in the production Electron renderer through Undo, Redo, Save and reopen.
- [x] Offer per-profile opt-in and previous-layout recovery for one launch. Verify loose and project files survive recovery with no writes. Update the worked LED example and shared editor contract.
- [x] Import a standalone schematic or Protel netlist for review and match a missing device from the saved snapshot. Cancel without an edit, reject duplicate pins and undo import and matching separately.
- [x] Verify clearance feedback, jumper connectivity, track and corner edits, locked routes, zone refill, check-panel keyboard navigation, dimensions and a linked board after renderer failure.
- [x] Independently read back the [Sensor diagnostic CAM](verification.md#specialist-tools-and-sensor-verification) after routing SDA on a corrected temporary copy. Confirm unrelated copper and the antenna restriction are unchanged.
- [x] Open a loose board in the production filesystem workspace. Check picker focus on Cancel, mixed routing, Undo and unchanged files. Keep the guide out of the expanded preview sidebar.
- [x] Test [copied circuits and multiple boards](verification.md#multiple-boards-in-one-project). Respect an explicit link when IDs repeat. Show folder paths for genuine alternatives and preserve unrelated files on Save.
- [ ] Resolve the remaining project-hierarchy cases from the wider layout run. See [outstanding checks](verification.md#outstanding-checks).

- [x] **Tools and precision.** Provide width, routing side and active action near the drawing. Offer exact position, locks and properties on selection. Make layers, objects, project files and libraries available on demand and pinnable. Retain overlap picking, cutouts, zones, keepouts, jumpers, measurements, rule editing, footprint editing and standalone import.
- [ ] Verify the rest of the specialist command inventory in project workflows, including library imports and saved output recipes for multiple boards.
- [x] **Check and Make.** Group [findings](../../src/pcb/boardFindings.ts) by fixable object. Select a finding to locate the geometry, show measured and required values, act and recheck. Retain unknown, limited, waived and stale states. Keep diagnostic export separate. Confirm that unaccepted copper cannot reach files, reports, CAM, history or the schematic.
- [ ] **Platform quality.** Exercise keyboard-only workflows, pointer and trackpad, translated labels, focus restoration, undo shortcuts in fields, native menus and active-pane command routing. Make preview, accepted, blocked and open states distinguishable without colour. Keep tool controls reachable at 900 × 700.
- [ ] **Cutover.** Compare old and new command coverage and board round trips. Enable the new editor for internal projects first. During qualification, allow the next launch to use the previous renderer for project files. Keep direct-file recovery available for loose boards even during rollback. After acceptance, remove obsolete UI paths, update the example instructions, reconcile the written editor contract and record verified results in the [project checklist](../TODO.md#editor-interface-redesign). Keep pending tests open.

## Acceptance tests

Use temporary copies of the examples and fresh user profiles. Add a headless planning and validation suite plus interaction tests using the actual editor. Translate the LED placements, rename the references and permute the net list. Verify that the planner still connects the same terminal IDs.

| Case | Required evidence |
| --- | --- |
| Standalone, offline | New → hole → two parts → draw N1 → Undo removes N1 and its track → Redo → Save → reopen. Zero pickers or storage writes during drawing, preview and Undo. Cancelling Save As preserves edits. |
| [LED exercise](../../examples/pcb/led-classroom/Exercise/) | From the live schematic and from the board, place all three physical parts. Exclude V1. Draw 5V manually. Auto-route the two remaining joins on the reference placements. Preserve the original 5V track ID, geometry and lock state through Keep, Undo, Redo and reopen. Repeat from scratch with all three joins automatic. |
| [Sensor](../../examples/pcb/mcu-sensor/) | Remove only SDA routing in a test copy. Request SDA alone. Verify all three terminal groups join or the preview identifies the remaining gap. Preserve every unrelated route and the antenna restriction. Include a separate known-routable three-terminal case that must complete. |
| [Connector](../../examples/pcb/connector/) and [geometry stress cases](../../examples/pcb/adversarial-geometry/) | Exercise asymmetric flipped pads, offset drills, slots, cutouts, near-limit coordinates and tight clearances. Route a forced via legally. Forbid vias and prove the same blocked case adds nothing. |
| Partial and impossible | Combine an easy net with a trapped one. Keep the legal result, inspect the remaining open, finish manually and undo each operation. Reject an illegal path, stale zone result, unsupported hard rule or wrong-net destination. Distinguish an exhausted search budget from an obstruction. |
| Cancellation and races | Inject a delayed worker reply, worker failure, source refresh, board edit, Undo, close/reopen and document switch. No stale result may apply. Discard, cancellation and failure leave the prior document, history and dirty state unchanged. |
| Source changes and release | Repeat child sheets, multi-pad signals, ambiguous mappings and a changed pin map under routed copper. Verify revision conflicts. Compare native checks before and after refill. On a clean fixture, independently [read back CAM](../../scripts/pcb/check-cam-preview.py) for both manual and automatic routes. Keep the four LED artwork findings visible until resolved. |

**Performance targets.** Follow the [classroom workload](../pcb-performance.md) and [performance targets](../TinyCAD_PCB_Layout_Complete_Specification.md#271-proposed-measurable-performance-targets). Aim for P95 below 50 ms for interactive manual route updates, cancellation acknowledgement within 250 ms and worker stop within a second. Proposed auto-routing targets on the reference laptop are a checked LED suggestion within two seconds and visible progress during longer jobs. Record cold and warm timings, peak memory, joins attempted and verified, added length, bends, vias and reasons for skips. Compare repeated runs on the same input by geometry and connectivity, excluding newly allocated IDs.

**Usability targets.** Repeat the [unassisted drawing tasks](pcb-drawing-first.md#decide-by-watching-people-draw) before switching defaults. Add “Keep the power track I drew, connect everything else, then undo just the automatic work.” At least four of five new users should complete it without coaching. Ask what has been saved and what remains unchecked. Any confusion between a suggestion and committed copper needs a design correction and retest.

**Verification commands.** Use the [selected browser checks](verification.md#browser-regression-run) for a preview build. The full project run below remains a release gate. For the production desktop pass, set `TINYCAD_TEST_ELECTRON` to the local Electron executable. The [timing and CAM commands](verification.md#measurements-on-the-development-machine) include the macOS example.

```sh
npm run typecheck
npm run test:pcb
npm run test:project
npm run test:project-files
npm run test:cloud
npm run test:i18n
npm run build:workspace
npm run build:electron
npm run test:layout:browser -- pcb-workspace.spec.mjs pcb-drawing.spec.mjs pcb-autoroute.spec.mjs portable-pcb.spec.mjs project-hierarchy.spec.mjs project-pcb-sync.spec.mjs
```

Keep the [unresolved checks](verification.md#outstanding-checks) and the [trial record](acceptance.md) open until there is direct evidence for each result.
