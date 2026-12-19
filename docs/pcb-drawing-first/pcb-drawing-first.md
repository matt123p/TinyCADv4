# TinyCAD PCB — pick up a symbol and put it on the board

**Proposal for review · 19 December 2026 · based on `pcb` at `bb2e776`**

[Try the implemented preview](pcb-drawing-first-implementation.md#try-the-opt-in-build) · [See the verification log](verification.md) · [Record a usability session](acceptance.md)

Give the user a piece of board immediately. If they have a circuit, let them pick up the resistor they just drew. If they have nothing, give them a handful of real parts, a hole tool and a corner they can drag. Let them draw the first track by touching two pads.

**Replace the PCB workspace and its entry path.** Keep the document format, copper engine, checks and history. The most important new control is the circuit itself.

![Proposed TinyCAD PCB. J1 and R1 are already connected. D1 is being placed directly from the circuit below the board.](images/concept-hero.png)

*Design study. I have already wired J1 to R1. I can still move the LED around and see what its two legs need to reach. The solid gold line is copper. The two dashed lines are still just connections to make.*

[Open the interactive prototype](prototype.html) · [See today’s starting screen](images/current-led.png) · [Skip to the delivery plan](#what-to-build-first)

Open the local HTML file in a desktop browser. It runs offline. On a repository website, download the file first. Try these in any order.

- **LED exercise** — drag J1 onto the board. Click R1, then click the board. Click **5V** on the circuit and finish on R1 pad 1. Put D1 wherever you like.
- **Try routing** — click **LED_A** below the board. Aim at the square pad on D1, then the round one. Undo the connection and watch the circuit.
- **Blank board** — drag the lower right corner, add a hole, or place two parts and connect two free pads. Press **R** while placing to rotate. **Esc** abandons a preview.

The dark footer switches examples and resets the study. It would disappear in the product. The prototype uses illustrative footprints, a few example connections and simplified bends. It has no file access, manufacturing output or clearance solver. Changing examples discards the sketch. The sensor detail later in this document is a separate static mock-up.

## What happened when I tried to draw

I ran the current web editor in a fresh Chromium profile. For project work I ran the Electron renderer in Chromium with a test bridge to the real project file handlers and copies of the [LED exercise](../../examples/pcb/led-classroom/Exercise/) and [sensor project](../../examples/pcb/mcu-sensor/). I tried 1440 × 900 and 900 × 700. These are observations from my walkthrough. Native desktop menus, real account connections and first-time users were outside this test.

### The first click

I chose **New drawing → New → New PCB**. This is where the board should have appeared.

![Current web build. New PCB reports Cannot access file, advises checking sign-in and says to open a project first.](images/current-blank.png)

No file had failed to load. [The command](../../src/io/files.tsx) takes the generic file-error path when a project does not handle it. Supplying `LED.dpn` through a simulated browser file picker also hit a [project requirement](../../src/io/filesystem/filesystemUserManager.ts). The fix belongs in New and Open. Changing the wording alone still leaves the user stranded.

Inside a project I named a new file `Sketch.dpn` and pressed Enter. [The tree selected Sketch while the canvas still showed Sensor](images/current-empty.png). I had to open Sketch separately. Its [Unplaced view](images/current-fresh.png) offered linking and a guide. [Library](images/current-search.png) offered a footprint editor. I found **Add device** below the net and pad forms in [Board → Board connections](images/current-connections.png). It asked for a reviewed device file and a reference. I wanted a resistor.

### The circuit vanished on the way to the board

I opened `LED.dzn`, then `LED.dpn` from Files. This board already knew about J1, R1 and D1.

![Current LED exercise at 900 by 700. The file browser and an empty Components table surround an apparently empty board.](images/current-led-small.png)

At this size the outline measured about **412 × 227 pixels**. Files occupied the left, Layers the right, and an empty Components table the bottom. The three useful objects were behind the books icon. **Route track** was visible before I could place the first part. Opening it told me to place a component, but gave me no way to pick one there.

| I tried | What the editor told me | What the replacement must do |
| --- | --- | --- |
| Click J1 under Libraries, then click the board | [“Place J1” and coordinates appeared](images/current-choose.png). My board click [cleared everything](images/current-press.png). The unplaced count stayed at three. | Picking J1 puts J1 on the pointer. The preview starts immediately. |
| Use **Place on board** and place all three parts | Placement worked. Activating Track changed the zoom and position. J1's square pad moved about 50 px down the screen at 1440 × 900. | Keep the camera still when tools, warnings or properties change. |
| Draw from R1.2 towards D1.1 | The editor correctly blocked the route and highlighted the right pads. [The warning covered D1](images/current-wrong.png) and said “another net”. | Name both pads, show the legal target and leave the route active. |
| Run checks, then finish the LED track around the other pad | [Seven findings](images/current-checks.png) in this placement, four about silkscreen and three about disconnected copper. [After routing](images/current-joined.png) the prominent message was “Design checks are stale.” | Confirm the connection first. Keep the previous check result visibly out of date in **Check**. |
| Show the schematic beside the board | [The split view](images/current-pair.png) cropped away the LED I wanted to compare. Two sets of tools and tables remained. | Carry the relevant part of the circuit to the board. Offer a full split view deliberately. |

The main failure is **loss of continuity**. I know the resistor, I know the LED and I know the wire I drew between them. The current interface makes me rediscover all three as separate PCB concepts.

## One board, three ways in

The following sections describe the proposed product. The interactive study covers placement, simple routing and resizing. It leaves file handling, schematic compilation, detailed properties and rule checks to the implementation plan.

| Starting point | First frame | First action |
| --- | --- | --- |
| **New PCB** beside New drawing, also on File → New | A real, editable two-layer rectangle and a short shelf of usable parts. No project, naming prompt, account, setup page or tour. | Drop a part, add a mounting hole, or pull an edge. |
| **PCB** on an open schematic | Open its board. If there is none, create a reversible in-memory draft from the current circuit, including unsaved edits. Bring the selected symbol or wire into view. | Pick that same symbol or connection. Returning to the schematic preserves both drawings and their views. |
| **Open** a `.dpn` or click its project entry | The saved board appears using embedded data. Show pending parts if there are any. Otherwise give the space back to the board. | Select, move or route. If the source is unavailable, label the last applied circuit and offer **Reconnect**. |

### From nothing

![Proposed blank board at 900 by 700 with starter footprints, a hole tool and an editable corner.](images/concept-blank.png)

At the same 900 × 700, the proposed LED-size outline is about **680 × 374 pixels**, roughly 2.7 times the on-screen area of the current exercise for the same 40 × 22 mm shape. The test below measures whether people can use that space.

- Start with a modest rectangle that fits the window. The study uses **40 × 22 mm** to match the LED exercise. Make the dimensions editable where they appear. The particular size is a test choice, never an inferred enclosure. Existing boards always keep their dimensions and rules.
- Drag the lower right handle to resize. Keep the opposite corner and every part fixed in board coordinates. Show live dimensions. If a cut would strand copper, mark what is in the way and keep the last valid outline. **Size** also opens exact dimensions, outline drawing and cutouts.
- **Hole** shows a round opening on the pointer with its diameter and plating state. Click once to place it. Select it to edit diameter, change to a slot or type a position. A board that only needs two holes and a label is a legitimate drawing.
- Search by what you have in your hand. “LED” should show **5 mm LED · 2.54 mm legs** with a drawing of the flat and the two holes. “Resistor” should show lead spacing and body size. Give the part a unique reference on placement. Let the user change the value where they see it.
- Start on a free electrical pad and end on another. Preview **New connection N1 · J1.1 → R1.1**. On the second pad, assign the two signals and commit the checked track together. Rename N1 later. Undo removes the whole edit. Deleting the track later keeps the intended connection open. **Forget connection** is a separate deliberate action.

**There is catalogue work here.** I counted 115 footprint entries and 21 device entries in [the bundled catalogue](../../bundled-footprints/starter-v1.tplib). `jst-xh-2-vertical` has a device row. `axial-762` and `led-radial-5` have shapes only. The LED project embeds its mappings. A fresh board needs those mappings too. Ship a small tested set of devices with physical dimensions, pad numbers, polarity and provenance. Never promote an arbitrary shape into an electrically verified part.

### From a circuit

![Proposed initial view of the linked LED board. J1, R1 and D1 appear as symbols connected by labelled wires.](images/concept-start.png)

The strip shows the part of the schematic you are working on. **You can pick up its symbols and wires without editing the circuit.** It answers “What have I got?” and “Where does this go?” without requiring a second full editor. Its placement ticks belong to the board. They never alter the schematic.

1. **Pick up J1.** The symbol immediately carries the physical connector onto the board. Show the body outline, pin 1, holes and orientation. Click to put it down. If you drag instead, releasing places it.
2. **Pick up R1.** A dashed guide follows its first leg to J1. Rotate it and the guide follows the actual pad. Place it, then click **5V** between the two symbols. The track starts on J1.1 and R1.1 lights up. There is no need to finish placing everything first.
3. **Pick up D1.** The flat, polarity and pad numbers remain visible. Hovering its anode also highlights the matching schematic pin. Choosing a placed symbol locates the existing part. It cannot accidentally create D2.
4. **Go back.** Click the source filename to return to that sheet with the same part selected. The simulation source V1 remains in the schematic. It has no physical part to place. Ground is shown as **GND** with board name `0` available on inspection.

If the user has already selected R1 in the schematic, **Place on PCB** carries its physical preview straight across. The ordinary **PCB** command only focuses it. This distinction lets people look without accidentally editing.

**Resolve one part at a time.** An ambiguous R1 shows **Choose body** in its own slot with previews at the same scale, lead spacing and pin numbers. A missing map shows **Match pins** with symbol pins opposite physical pads. Keep the rest of the board editable. A provisional size outline can help reserve space, but supplies no electrical pads, copper or manufacturing data. Before release, resolve every required physical part. Only an explicit circuit role can exclude one.

## Let the drawing teach the gestures

Keep a single row of labelled tools. The pointer normally selects. A body moves, a pad starts copper, an edge changes shape. Announce the action on hover and keyboard focus. Keep **Part**, **Track**, **Hole** and **Size** visible so nobody has to guess that a surface is interactive. The same tools work for the first part and the five-hundredth.

| Target | On approach | On action | Way out |
| --- | --- | --- | --- |
| Unplaced symbol or shelf part | Show its physical size and mapped pads | Click to carry, click to place. Drag and release for one gesture. **R** rotates the preview. | Esc or right-click cancels. An invalid drop explains why and leaves the preview available. |
| Placed body or reference | Outline the actual target and highlight its source | Drag a body to move. Drag text to move only that text. Click for precise position, side, rotation and locks. | Release commits once. Esc restores the original. Copper at risk gets an impact preview before any change. |
| Pad or existing track | Show `R1 · pad 2 · LED_A` and illuminate legal destinations | Click a pad to route. Click a track to inspect. Choose **Branch** to start from it. Use **Inspect** on a pad for pin details. | Click same-net copper to finish. Backspace removes the last bend. Esc abandons only the preview. |
| Overlapping objects | Mark the foremost eligible object | Cycle candidates with a shortcut shown in the picker, or select from a small named list at the pointer. | Esc closes the list. Locked objects can be inspected explicitly. |
| Empty board | Show coordinates, pitch and current side | Click to clear, drag to box-select, pan or zoom around the pointer using familiar TinyCAD gestures. | **Fit board** restores the view. Only an explicit navigation gesture should change the camera. |

Provide the same route without dragging or precise pointing. Focus a part, press Enter to pick up, move by grid steps with arrows and press Enter to commit. Offer typed positions. From **Connections**, choose an endpoint by name, navigate legal destinations and confirm. Keep a visible focus ring, generous screen-space hit targets and a live announcement for selection, completion and rejection. Tool switches cancel uncommitted previews. Entering a text field suspends drawing shortcuts.

### A mistake should reveal the right move

[Start with the placed board](images/concept-ready.png). Try joining R1 pad 2 to the wrong leg of the LED.

![Proposed blocked route at 900 pixels. An X covers only D1 pad 1, a ring marks pad 2 and the message names both nets.](images/concept-recover.png)

**“D1.1 is GND. Use D1.2 for LED_A.”** The wrong pad gets a cross, the destination gets a ring, and the text sits outside the copper. Move to the other pad and click. [The line turns solid and the open count drops](images/concept-placed.png). Nothing to dismiss.

There are two different mistakes here. If the endpoint is correct but the path clips another pad, say **“D1.1 is in the way. Add a bend above it.”** Only suggest a direction the geometry engine has validated. Otherwise identify the obstruction, show the measured gap and offer **Move last bend**. Preserve every legal corner.

```mermaid
flowchart LR
    A["Click a pad or circuit wire"] --> B["Preview track"]
    B -->|Click empty board| C["Keep a bend"]
    C --> B
    B -->|Wrong pad or obstruction| D["Mark conflict and legal targets"]
    D -->|Move pointer| B
    B -->|Valid destination| E["Commit once and recount connections"]
    E -->|Undo| F["Restore prior copper and intent"]
    B -->|Esc| G["Discard draft only"]
```

On a linked board, the circuit decides which pads belong together. On a standalone board, two free signals can form a new net, or a free signal can join the explicitly targeted net. Never silently merge two existing nets, assign a mechanical hole, override a declared no-connect, or reassign one pad of a shared signal independently. A branch with several valid destinations lights all of them. **End here** leaves an unfinished assigned track visibly open.

![Proposed completed LED drawing. The three wires below have ticks, all three tracks are solid, and board checks are still required.](images/concept-done.png)

**Zero open connections answers one question.** It says nothing about drill fit, clearances, silkscreen or whether the source changed. Keep **Check** distinct from **Connections**. A standalone sketch with no defined intent reports how many connections were drawn and which pads remain unassigned. It cannot claim schematic parity.

## Where the rest of the editor goes

Remove the permanent file tree, layer inspector, idle object table, full-width split button, first-board guide and second placement confirmation from the default PCB view. Leave a drawing surface, direct tools, the current action and the parts that matter. No introductory overlay, sequence of steps, or beginner mode to grow out of.

| Need | How to reach it in the product |
| --- | --- |
| Files and projects | Click the document name for files, recent boards and **Add to project**. Keep Save, Undo and Redo at hand. Show the project tree on request and allow pinning. Tabs remain available across the project. |
| Parts, nets and exact properties | **Part** opens search, recent devices, unplaced symbols, custom libraries and the footprint editor. **Connections** lists outstanding and completed nets. Selection exposes common values inline. **Details** opens precise fields. A searchable **Objects** table handles bulk edits. |
| Active side and copper | The always-visible **Top copper** and width controls open the layer stack and rule-aware presets. Changing layer during a route previews a permitted via. Visibility, edit lock and routing side are separate. Give hidden targets a **Reveal** action. Pin layers for long sessions. |
| Artwork and specialist editing | Extend the labelled tools with **More** for text, dimensions, slots, outlines, zones, keepouts and jumpers. Draw the shape first, then edit its meaning and constraints in place. Board rules, stackup and imports stay searchable by their established names. |
| Checks and manufacturing | **Check** groups findings by object and action. **Make** opens board preview, layers, drills, assembly, fabrication profile, reports and output. Keep advanced operations reachable through menus, command search and shortcuts. |

The prototype isolates the drawing gestures. Production also needs the file, search, layer, check and output commands above. At narrow widths, put infrequent commands in **More** and use one dismissible panel over a free margin. Collapse the circuit into a one-line handle when requested. Never refit while a pointer action is in progress. A pinned panel reserves space by explicit choice. Preserve its preference per board. Keep the other application menus and editor shortcuts familiar.

### A bigger board should get quieter when I ask a question

[Today's Sensor.dpn overview](images/current-sensor.png) contains 15 parts, placement areas, two zones, a routing restriction and copper on both sides. Drawing a tiny replica of the whole schematic below it would repeat the problem.

![Static concept drawn from Sensor.dpn showing the SDA pads at R5, U2 and U1 plus both layer changes, while other copper recedes.](images/concept-sensor.png)

*Static design study, using the sensor example's track coordinates, via positions and component placements. Pads are simplified and unrelated overlays omitted. The pale blue line with a dark centre crosses the bottom layer between two vias.*

- Search **SDA** or choose the signal on U2. Dim unrelated copper and label the actual **R5.2, U2.1 and U1.3**. The strip becomes three endpoints of one net. The two vias explain where the signal changes sides. **Exit focus** restores the previous zoom, pan and visibility.
- For a larger circuit start with the selected sheet, functional group or nearby connected parts. Keep a searchable **All parts** view and counts such as **12 more on this sheet**. Use labelled off-sheet links and a list for high-fanout power nets. Never invent a series connection to make the diagram fit.
- Distinguish actual copper, dashed intent, placement previews, component bodies and printable marks by stroke and shape as well as colour. At fit scale, prioritise the selected part, neighbours and problem labels. Reveal other labels as space allows. The board tint and body outlines are display aids. **Print view** shows what will actually be made.
- Keep a real **Open beside** command for comparisons. Fit each selection when explicitly invoked, share one command row and show which drawing will receive edits. Narrow windows can jump between matching objects and back instead of squeezing both editors.

## Keep the two drawings trustworthy

**From a schematic.** Compile the active root, its children and instance paths. Keep source identity and revision with the draft. A saved project association opens its existing board directly. With multiple boards, show their names and paths at the PCB command. Never guess from a matching filename. Opening the board changes no source files.

**From a loose drawing.** Allow a paired in-memory session before choosing storage. Save a portable `.dpn` with embedded geometry and the applied circuit snapshot. Offer to keep the pair together in a project on save. If durable source access is unavailable, show **Snapshot · Reconnect** on reopen. No promise of live sync. A dirty source stays dirty until its own save or an explicit Save All. Cancelling a picker keeps the session intact.

**When the source changes.** Use a small **Review 3 changes** control. Show which values, pins, parts and routes would change, with the affected copper highlighted on the actual board. A resistor value change should leave its position and tracks untouched. A swapped pad map or deleted LED needs a before/after preview. Preserve unrelated geometry and locks. Guard Apply against both revisions and reject stale proposals. A reverse annotation is an explicit reviewed action.

**When something fails.** Lead with a fixable object. For example, **“J1 text touches pad 1 · Move text”** should zoom to both shapes, show actual and required clearance, and pick up the text alone. Keep the report available. Recheck after editing. Invalid, stale, incomplete and unsupported checks retain their own status. Production output requires current authoritative checks, source validation where applicable, refreshed fills and output verification. Keep diagnostic output clearly marked. See the [project model](../project-specification.md#board-sources-and-multi-board-projects) and [validation requirements](../TinyCAD_PCB_Layout_Complete_Specification.md#18-connectivity-drc-and-release-validation).

## What to build first

Build a replacement alongside the current editor behind a development switch. Keep one board model and one history. Avoid maintaining two user-facing workflows. Retire the old shell once the replacement passes the same board round trips and exposes the specialist commands.

| Order | Deliverable | Evidence required to proceed |
| --- | --- | --- |
| 1. Put a board under the pointer | Make New and Open independent of project registration. Open new project boards immediately. Ship the blank board, handle, hole and a handful of reviewed parts. | In a clean offline session, create a board, place a part and a hole, resize, undo and redo without a picker, account or project. Save and reopen in browser and desktop. No edits reach the previously active file. |
| 2. Prove the whole gesture | Deliver placement, selection and pad-to-pad tracks with real snapping, clearance and history. Support creation of a standalone connection as one transaction. | Connect two free pads, cancel mid-track and undo after completion. Verify net membership and copper before and after reopening. A different-net collision must never commit. |
| 3. Bring the circuit through | Add PCB on the schematic, the live circuit strip, cross-selection, unresolved mappings and change review. | Complete the [LED exercise](../../examples/pcb/led-classroom/README.md) from both files. Place in any order. Check polarity, three connections, no V1 footprint, stable camera and exact source targets. Repeat with a missing package and a changed source. |
| 4. Make it work under load | Add focus, filtering, multi-sheet navigation, via editing, pinning, precise properties and advanced drawing tools. | Trace SDA across both sides of Sensor, recover the previous view, edit a keepout and locate a resulting issue. Try the [asymmetric connector](../../examples/pcb/connector/) flipped and the [geometry fixture](../../examples/pcb/adversarial-geometry/) at high zoom. |
| 5. Replace the old surface | Finish the command inventory, keyboard access, checks, export, desktop menus, recovery and compact layout. Remove superseded panels, guide and duplicate placement actions. | Compare saved board data and independently read back the reference CAM outputs. Verify that unsupported or stale checks cannot authorize release. Repeat the unassisted tasks below before switching defaults. |

### Engineering boundaries

- Move session ownership above [the project workspace](../../src/components/projects/ProjectWorkspace.tsx). Extend [open board management](../../src/io/useOpenBoards.ts) and [the existing editable session](../../src/io/boardWorkspace.ts) with untitled and direct-file storage. Address both the [New handler](../../src/io/files.tsx) and [desktop opening](../../src/io/electron/electronUserManager.ts). Test each supported storage provider explicitly.
- Replace the interaction state in [BoardWorkspace](../../src/components/pcb/BoardWorkspace.tsx) and [the placement tray](../../src/components/pcb/BoardPlacementTray.tsx). Represent **idle, carrying, moving, routing and resizing** as mutually exclusive states. Derive the cursor, preview, action text and enabled commands from that one state. Keep the camera independent. Discard late worker results after cancel or a revision change.
- Reuse [catalogue readers](../../src/pcb/starterCatalogue.ts), [standalone assignments](../../src/pcb/standaloneCircuit.ts), [placement validation](../../src/pcb/boardPlacement.ts), [source change analysis](../../src/pcb/circuitEcoCopper.ts) and [board checks](../../src/pcb/boardChecks.ts). Build a candidate for compound actions, validate it, then commit once. Never write a half-placed device, transient net or partial track into history.
- The strip reads compiled part, terminal, pad and instance IDs. Render a small section of source artwork when possible. Fall back to a labelled endpoint list when the topology is ambiguous. Test repeated child sheets, multipart components, aliases, unassigned pads, disconnected islands and no-connects. Keep the HTML study outside production code.

### Decide by watching people draw

Recruit five people new to PCB layout for each design so the first attempt stays fresh. Give experienced TinyCAD users both builds and alternate the order. Use fresh profiles, both window sizes and no walkthrough. Count a blocked start as a failure. Record time to first committed mark, abandoned actions, wrong-pad attempts, recoveries and requests for help. Screen recordings need participant consent.

| Say only this | Proposed pass criterion |
| --- | --- |
| “Make a board with a connector and a mounting hole.” | At least 4 of 5 new users make a real mark in 30 seconds and complete both placements in 90 seconds. No setup dialog is required. |
| “Here’s the LED drawing. Put the resistor on a board and connect it to the LED.” | At least 4 of 5 make the correct connection within two minutes, without being told to open a library or choose a net. |
| “Which lines are copper? Can you change your mind?” | At least 4 of 5 distinguish the preview, a missing connection and a finished track, cancel a draft and undo a committed edit. |
| “Follow SDA to the sensor. Which side does it cross? Now get back.” | Experienced users identify both layer changes and return to their prior view without reconstructing layer settings. |
| “Would you send this for manufacture?” | Nobody mistakes an empty open-connections list for a passed board check. Any false all-clear blocks rollout. |

The pass criteria are proposals. No participant trials have run yet. If people miss the symbol-to-board gesture, change the affordance and repeat the test before building more panels. **The design earns its place when someone can sit down, draw something useful and explain what just happened.**
