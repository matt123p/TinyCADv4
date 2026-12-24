# TinyCAD schematic auto-layout | Research and implementation plan

**Owner brief · 9 December 2026 · Target repository: [matt123p/TinyCADv4](https://github.com/matt123p/TinyCADv4)**

> Historical brief. See the [qualification results](layout-results.md) for measurements and [Editor tools](../editor-tools.md#auto-layout) for current behaviour.

## Original implementation brief

> Implement this plan in the TinyCADv4 checkout. Own the research experiments, production changes, tests, benchmark runs and visual evidence. Start with M0 and M1, then proceed through the milestones whose dependencies are satisfied. Make working code available through TinyCAD’s normal editor. Use measured results to choose algorithms. Preserve the circuit, native file format, selection boundaries and one-step undo. At each milestone record the commit, exact commands, results, remaining failures and next action. Continue after each passing gate. When an experiment fails, retain the evidence, try the specified fallback, and continue independent work. Deliver the implementation and a reproducible account of its limits. Human preference tests and physical laptop measurements can remain explicitly pending when those resources are unavailable.

**First working session.** Identify the checkout and repository instructions, run the existing layout tests and two bundled benchmarks, and produce a failing regression case for an electrically incorrect layout candidate that the new equivalence checker must reject. Finish the session with a runnable command, the actual result and the next code change. Follow the working tree’s conventions and protect unrelated user changes.

**Scope.** The input circuit already exists. The deliverable is an editable schematic drawn from its topology, real library symbols and native drawing objects. Circuit synthesis, device substitution, pin reassignment, PCB placement, SPICE optimisation, training a foundation model and restructuring the design hierarchy are outside this project. Both commands must work locally in the browser and Electron on an ordinary PC, including when offline after the app and assets have loaded. An LLM may supply an input netlist or optional layout hints. The layout engine must work without it.

## Product outcomes and release targets

| Goal | Concrete outcome | How to judge it |
|---|---|---|
| Faster Tidy | Improve an existing sheet or selection while respecting the author’s arrangement and the existing movement-strength semantics. | Compare the old and new engines at equal work and at equal wall time. Initial goal: halve median warm time on the medium fixture set at matched or better quality, with no material p95 regression in any size band. Investigate outliers. |
| Professional Compose | Arrange a whole sheet, or the movable portion of a selection, from pin connectivity. Signal paths, feedback, power returns and repeated channels should be readable at normal scale. | Blind tasks with engineers and students. Target ≥70% preference over fixed-port ELK on held-out paired comparisons, counting ties in the denominator, with no reduction in task accuracy. Report by circuit family. |
| Electrical fidelity | Preserve component/unit identity, physical pin membership, scoped net names, explicit opens, bus membership and intended physical wire islands. | Every applied result passes an independent native save/reload equivalence check. Zero accepted incorrect candidates across fixtures and mutation tests. |
| Interactive latency | Apply a fully verified result without blocking editing. Keep the last verified candidate on timeout. | Proposed warm p95 goals on a named four-core, 8 GB laptop: 10–25 components ≤300 ms; 50–100 ≤2 s; 200–300 ≤8 s. Measure cold start separately, plus total pins, wire segments, maximum fanout and peak memory. |
| Dependable editing | Apply, Cancel and Undo behave predictably. Unsupported structures and impossible locked boundaries produce an honest result. | Browser and Electron integration checks, cancellation during a run, stale results, retry, native save/reopen and one-step undo/redo. Show why an area could not be laid out. |

These figures are engineering targets. Freeze the measurement protocol before tuning. Publish observed numbers even when a target is missed. The implementation can be code-complete while hardware or reader qualification is pending.

## Repository starting points

The original audit used revision `6065c7fbc5b9b49425cb49febf058c5513760dcc`. Entry points and commands below were also checked against the public default branch when preparing this handoff. Record the actual checkout SHA. If a file has moved, trace its current caller.

| Concern | Inspect first |
|---|---|
| Tidy API, option defaults and search | `src/layout/index.ts`, `types.ts`, `geometry.ts`, `optimise.ts`. Inspect `optimiseLayout`, `Search.consider` and its acceptance gates. |
| Cost and geometry | `src/layout/analyse.ts`, `patterns.ts`, `bundles.ts`, `labels.ts`, `labelGroups.ts`. Existing pattern handling includes repeated two-pin islands. Extend its useful parts. |
| Connectivity | `src/layout/connectivity.ts`, `src/web-worker/netlist.ts`, `src/io/netlists/netlistGenerator.ts`. Trace electrical, physical and native-junction checks, wire origin mapping and the serializer used by the drawing server. |
| App and transactions | `src/web-worker/main.ts`, `src/components/dialogues/autoLayoutDlg.tsx`, `src/state/stores/docStoreReducer.ts`, `src/state/undo/undo.ts`. The existing change shape has optional before/after items. The reducer already handles removal, insertion, fresh editor IDs and source-sheet staleness. Verify remapping wherever new items refer to each other. |
| Tests and profiling | `scripts/tests/layout.test.mjs`, `auto-layout-{dialog,worker}.test.mjs` in that directory, `scripts/tests/layout-browser/`, `scripts/benchmarks/auto-layout.mjs`, `scripts/build-drawing-server-bundle.mjs`. Check callers of the headless tidy API and keep its existing contract working. |
| First inputs | `bundled-examples/drawings/AMP.dsn` and `bundled-examples/drawings/embedded-climate-station.dsn`. Include education, digital and mixed-signal drawings as the suite grows. |

Run from the repository root with the project's supported Node version. Check the current package scripts and lockfile first. Use the existing dependency installation if healthy, otherwise install from the lockfile in the development checkout.

```bash
git rev-parse HEAD
git status --short
npm run test:layout
npm run drawing-server-bundle
node scripts/benchmarks/auto-layout.mjs \
  bundled-examples/drawings/AMP.dsn \
  bundled-examples/drawings/embedded-climate-station.dsn \
  --iterations 5 --evaluations 60
npm run test:layout:browser
```

The existing runner is a fixed-work benchmark with one warmup, a 60-evaluation default and a maximum of 500 evaluations per run. It includes bundle evaluation in a fresh VM for each measurement. Use it for reproducible comparisons. Add a separate editor-worker benchmark for default budgets, cold/warm latency and the full time to a verified preview. Install the repository’s Playwright browser in the test environment if required.

**Prior observations to reproduce.** In the earlier hosted runs at Medium, seed 1, the amplifier cleared 10 text collisions, reduced pin-exit violations from 2 to 1 and increased bends from 4 to 8. The climate station shortened its wires while retaining 13 reported wire/body conflicts and 2 crossings. The hosted build SHA was unavailable. Treat these as diagnostic leads. Inspect the rendered contacts to distinguish real obstruction from a bounds/diagnostic defect. An earlier six-topology RC-ladder experiment passed 300 variations of item order and terminal assignment. It covered a narrow family with synthetic symbols. Repeat with real TinyCAD artwork and native pin transforms.

## Milestone map

| Milestone | Depends on | Deliverable and decision |
|---|---|---|
| M0 · Baseline and corpus | Checkout | A repeatable runner, reviewable gallery, timing breakdown and named failure cases. |
| M1 · Equivalence and transaction | M0 starter fixtures | An independent verifier that catches deliberate circuit corruption and accepts a legal redraw. |
| M2 · Faster Tidy | M0, M1 | A usable improvement to the shipping command, backed by differential scoring tests. First independently releasable change. |
| M3 · Native Compose vertical slice | M1 | One real RC sheet and one digital chain go from connectivity to native drawing, through the editor, save, reload and undo. |
| M4 · Structure and placement | M3 | Circuit-aware candidates, fixed-port ELK baseline, generic fallback and evidence by circuit family. |
| M5 · Net routing and lettering | M3; integrate with M4 | Shared orthogonal trees, native junctions, readable labels, bounded repair and a tested router choice. |
| M6 · Product integration | M2, M4, M5 | Whole-sheet and selected-area workflows, cancellation, preview and packaged browser/Electron operation. |
| M7 · Qualification and release decision | M6 | Held-out gallery, correctness and speed results, reader-study pack and a decision for each command. |

**Critical path.** M0 → M1 → M3 → M4/M5 → M6 → M7. M2 is independently useful while Compose matures. Build a working vertical slice before widening pattern coverage. Keep experimental alternatives behind an internal runner option until they earn inclusion.

## M0 — Establish the baseline

1. Build a starter suite of at least eight fixtures with a human-interpretable expected outcome. Cover the two bundled examples, a passive ladder, an inverting amplifier, a digital chain with fanout, a feedback loop, a bus/connector and a locked selection. Add adversarial microfixtures where a full design would hide an error.
2. For Tidy, retain the author’s original and generate reproducible perturbations such as a crowded value label or a valid orthogonal detour. Check connectivity after perturbation. For Compose, extract immutable pin connectivity and fixed obstacles **before stripping movable coordinates and wires**. Preserve intrinsic symbol geometry, port coordinates relative to the symbol, sheet ports and declared locks. Keep the reference drawing out of the candidate generator.
3. Record parse, geometry preparation, phase time, score computations, candidate acceptance/rejection, net extraction, serialization, worker transfer and render time. Persist machine/OS/runtime, input and bundle hashes, seed, budgets, metrics and stop reason in machine-readable results. Measure original, Tidy and later Compose results with the same analyser.
4. Produce a local gallery at fixed scale and a fit-to-page view. Include original, perturbed input, output and overlays for the affected items. Keep figures readable at ordinary zoom. Prioritise the three largest measured costs and three visible quality faults.

**Gate.** Another checkout can reproduce baseline geometry and metrics at fixed work. Timing variation is reported separately. The agent can point to a specific pin, label or route for each named fault. A changed current baseline is acceptable if the revision and difference are documented.

## M1 — Prove a redraw preserves the circuit

Use TinyCAD’s native extraction and serialization as an independent oracle. The proposed layout engine's internal graph is its input and cannot by itself prove that exported geometry connects correctly.

- Build a canonical terminal key from document/sheet instance path, stable component instance, unit and physical pin. Account for IDs being regenerated during save/load. For equivalent comparisons of existing drawings, establish stable mappings from native references and unit/instance context; reject an ambiguous mapping. Include scoped net names and aliases, power domains, hierarchy ports, bus/member maps, hidden pins and the intended disconnected terminals.
- Compare logical net partitions **and** physical islands with label/global merging disabled using the native semantics. Use stable terminal/port anchors so that replacing one wire with three collinear segments is legal. Give dangling endpoints and wire-only islands explicit anchors, or freeze them when correspondence is ambiguous. Include probes, no-connect markers, net types and preserved attributes where supported.
- Compile a candidate into native objects on a disposable snapshot. Apply it through the real change application/ID-mapping path in a test store, normalise junctions as the editor does, save, reload, and compare. Validate the untouched sheets and the reachable cross-sheet connections. A pre-existing DRC finding can be preserved if identity and severity are unchanged. Electrical corruption must always reject the patch.
- Add paired positive and negative tests. Accept a new elbow, a rerouted T and a split same-net wire. Reject a missing T dot that opens a branch, an unintended contact at a crossing, a swapped package pin, a detached label, a renamed scoped net, a shorted power domain, an altered bus member and a physical open masked by matching labels. Derive the expected result from actual TinyCAD contact semantics. Include a legitimate unconnected pin and a locked boundary at a wire midpoint.

**Gate.** Every seeded corruption is detected, all positive controls pass after save/reopen, and a rejected candidate leaves the original and undo history intact. Add the failing cases to normal tests. When a native feature cannot be verified, freeze it with its attachment points or decline the affected operation and report the reason.

## M2 — Accelerate Tidy

**Hypothesis.** The existing search spends much of its time re-analysing distant geometry for small edits. First confirm which geometry checks and native validations dominate on each size band.

1. Cache transformed pin hotspots, artwork/text bounds and wire segments for the duration of a worker job. Index obstacles and text using a grid or spatial tree. Choose the simpler index that improves the measured hotspot.
2. Compute the affected region from both old and new extents plus clearance. Update pair scores for affected items, and separately invalidate any whole-net, bundle, annotation group or sheet metric that depends on them. Differentially compare every metric and acceptance decision against a full recomputation on seeded edit sequences. Handle undoing a rejected speculative move.
3. Prioritise actual conflicts under small budgets. Preserve existing Tidy strengths, selected-item behaviour, cancellation and fixed anchors. Only introduce a grouped move where a real fixture demonstrates that single-item moves get stuck.
4. Keep the full native acceptance verifier at the commit boundary. Change intermediate checks only with evidence of equivalence and a measured benefit. Compare cold/warm timings and output quality with the original command.

**Gate.** Exact agreement for integer diagnostics and documented tolerances for continuous metrics. No new opens, shorts or changes outside the selection. Meet the Tidy speed target or publish the remaining measured bottleneck and ship only the improvements demonstrated. M3 can proceed independently.

## M3 — Deliver the first end-to-end Compose

Start with a small native sheet. This milestone discovers integration errors before significant routing or recognition investment.

1. Define a read-only layout problem containing symbols with real pin offsets, nets as sets of terminals, physical islands, a fixed scene, allowed transforms and page dimensions. Carry electrical identity throughout. Reserve separate records for inferred roles and layout preferences. Keep each high-fanout net as a single object in this representation.
2. Create a headless Compose entry point beside the current Tidy entry point; use the same implementation in the worker. Feed it a parsed sheet or an extracted layout problem and return a native change set, diagnostics, timings and verifier outcome. Use the current before/after item representation where sufficient. Preserve legacy Tidy callers.
3. Implement one RC pattern with explicit input/output/return and one generic digital-chain placement. Give the worker a direct or one-bend native router for these fixtures. Recompute pin locations from actual transformed symbols. A rotation moves the labelled physical pins with the symbol.
4. Add a minimal editor path that can request a Compose preview, apply the verified patch, save, reopen and undo. M6 finishes the broader UX. Include a failure path where a locked obstacle makes the requested arrangement impossible.

**Gate.** Remove all movable starting coordinates for both fixtures. Different insertion orders and reference numbers yield the same intended signal order and terminal partition. Both drawings display using native components and editable wires. Check the actual saved file and a real browser action. A fixture-specific substitution of reference coordinates fails the gate.

## M4 — Research and implement circuit-aware placement

**Controlled comparison.** Implement A: fixed-port ELK on individual components; B: local circuit rules plus simple row/column placement; C: circuit rules within groups and fixed-port ELK between groups. Give all three identical symbol bounds, anchors, sheet constraints, candidate budget policy and, for placement ablations, the same downstream router. Record crate/package version, browser bundle cost, worker startup, offline availability and licence considerations for any dependency introduced.

- Add, in order, RC/divider, inverting or non-inverting op-amp feedback, common-emitter bias/load stage, and repeated channels. Include one positive, one near-miss and one locked or atypical example per family. A rule outputs member IDs, boundary ports, permissible orientations and soft or hard geometric relations. Prefer a generic layout for a low-confidence match. Keep ambiguous rail decoupling separate unless local ownership is well supported.
- For an inverting amplifier, recognise the common node at the actual inverting input and the return connection from output. Reserve a feedback lane, evaluate both sides with real pin positions, and keep the input chain and output port traceable. For a teaching bridge or loop, try an arrangement that keeps the complete current path visible. For repeated channels, align homologous devices and maintain connector pin order.
- Rank inter-group signals using declared port roles and confident local evidence. Keep shared supplies out of signal ranking while retaining them for final routing. Collapse strongly connected groups for coarse placement and record any temporary feedback cuts; restore every net for routing. Use an undirected or existing-embedding candidate when orientation is unknown. Budget for text and routing channels before compaction.
- Enumerate a small, deterministic set of materially different choices. Try paired moves, block reflection where allowed, feedback side, or channel order. Rank by feasible native geometry, path continuity, congestion and readability. Use bounded local search for a documented failure case. Explore a local constraint solver or exemplar matching only if the simpler pipeline leaves an identifiable class of failures.

**Gate.** Publish A/B/C native previews and per-family outcomes. Every supported family passes its geometric assertions and the native verifier. Unknown library parts get an intelligible generic candidate or an explicit failure. Keep the cheaper method for families where added complexity produces no demonstrated improvement.

## M5 — Route nets and place labels

1. Route direct and simple elbow paths first. For multi-pin nets choose a trunk, attach branches at legal visible points and emit each shared segment once. Respect the direction in which wires may leave each pin, minimum lead, clearance, bus order and existing junction semantics. Permit clear orthogonal crossings where needed; disallow accidental contact, collinear overlap between different nets and traversal through unrelated symbol bodies.
2. Implement two interchangeable obstructed-route experiments: a sparse orthogonal visibility graph with bend-aware A*; and a pinned libavoid WebAssembly adapter. Test fixed ports, net trees, junction control, stability, cold start, peak memory, offline packaging and the browser-worker build. A geometry library may propose paths; TinyCAD owns net affiliation, taps and junction creation. Choose one production backend, with the simple direct/elbow fast path. If a dependency cannot ship or cannot express a required feature, use the in-repository route.
3. Reserve ordered bus/feedback lanes. Route constrained exits early. Repair a conflict by rerouting only affected nets, widening a channel or asking for a different group arrangement. Cap retries. Preserve existing labelled islands by default. A new automatic wire-to-label presentation policy is a separate feature.
4. Position references and values as a readable group with real text metrics, multiline values and rotations. Place net labels on supporting segments with sufficient room and legal attachment. Recheck only local routes after a label move. Include long values, crowded IC pin banks, rail names and teaching annotations.

**Gate.** Show native cases for a three-way T, four-way crossing without connection, high fanout, parallel bus with taps, two power domains, a feedback loop and a long label beside a pin bank. Compare both routers on identical placements. Require zero accidental shorts/opens, wire/body incursions or clipped text on the clean reference fixtures. On impossible cases return the best fully verified admissible alternative or decline with actionable diagnostics.

## M6 — Finish browser and Electron integration

- Present one **Auto-layout** workflow with scope and strength. Low and Medium refine the existing drawing. High can also try a fresh arrangement and use it when it improves readability and passes native verification. Preserve existing toolbar/menu paths and supported editing contexts. For a selection, derive fixed connection ports where wires leave the region. Freeze all unselected items. Preserve notes, title block, real page margins, bus entry points and locked objects.
- Apply one transaction directly after the candidate validates against the same source document revision. Discard a pending result if another sheet edit changes its hierarchical or named-net context. Test rapid reruns, cancel/close/reopen, switching documents, modifying during compute, retry after failure, and ID collisions with objects on other sheets.
- Run through actual menu or toolbar, worker, native renderer and save dialog. Test Apply → Undo → Redo → save/reopen; compare the whole document semantically, including untouched sheets and fields. A failure or Cancel must create no undo step. Provide a useful “no improvement” or “fixed boundary prevents routing” result when appropriate.
- Check packaged web assets and Electron worker/WASM resolution with network disabled. Measure initial load cost and worker lifetime. Reuse the existing Tidy API for external callers and expose a distinct headless Compose contract for a future assistant integration. Changing the remote MCP service or publishing a release is separate from this implementation.

**Gate.** End-to-end tests cover strength levels, selection boundaries, stale results, save/reopen and undo. Build both supported frontend targets and exercise a packaged desktop app when available. If only the Chromium web path can be run in CI, identify the exact outstanding desktop check.

## M7 — Qualify real drawing quality

### Corpus, metrics and fair comparisons

Grow to 40–60 independent source sheets spanning teaching, analog feedback, power, digital logic, MCU/connectors, mixed signal and awkward legacy symbols. Include negative cases and high fanout. Split by project or design family **before tuning**; variants of one original stay together. Use redistributable examples or local private inputs. A benchmark manifest should record the source, licence or use restriction, family, seed, intended ports, expected invariants and reference drawing.

Give Tidy candidates the same perturbed drawing. Give all Compose candidates the same topology and anchors. Compare Tidy to current Tidy; compare Compose to plain ELK; show a human drawing as a reading reference. Compare Tidy and Compose on common seeded geometry only as a separately labelled product comparison. Render candidates with identical symbols, text sizes, margins and scale. Count timeouts, unchanged results, refusals and quality failures in the denominator, including sheets the engine cannot verify.

Disqualify changed connectivity, escaped locks and lost objects. For valid results, report crossings, bends, wire/body and text conflicts, clipped labels, backwards main-path segments, feedback visibility, bus order and repeated-channel alignment. Measure area and wire length last. A single aggregate score can hide an unusable family. Include the five worst held-out drawings and describe what a person would edit.

### Timing and human review

Record OS, CPU, RAM, renderer/Node versions, commit, bundle hash, seed and timing boundary. Warm each fixture, run at least 20 timed trials per representative fixture for exploratory p95, then repeat finalist measurements on the named laptop with browser and Electron. Report per-fixture times, per-band aggregation method, cold and warm results, wall time to verified preview and cancellation responsiveness. VM-runner times are a distinct series. Where timing varies, run old and new builds in alternating order. Use deterministic work caps for regression comparisons.

Produce a blinded A/B gallery and answer key with three kinds of questions: follow input to output; identify the feedback or gain-setting component; trace a current loop or named connector signal. Randomise left/right and order, counterbalance tasks, record accuracy and time before asking preference. Include engineers and the intended education audience, report ties and uncertainty across distinct sheets/readers, and avoid treating 50 variants of one diagram as 50 independent designs. If participants are unavailable, deliver the anonymous study pack and automated findings; label the preference target unmeasured. Obtain appropriate permission before any external recruitment.

**Gate.** Issue separate decisions for Tidy and Compose: ready, preview-quality with stated coverage, or blocked by a specific reproducible defect. A runtime miss triggers a measured optimisation or a stated limitation. A validity failure blocks Apply on that case. Preserve access to the last verified engine and document how to select it if a production backend regresses.

## Research decision log and handoff

Start research with these primary implementation references. For each trial, record **question → baseline → controlled change → result → decision**. A paper’s compilation rate or a generic graph-layout score cannot establish that TinyCAD users find a schematic easy to trace.

| Question | Read or run first | Decision experiment |
|---|---|---|
| How should humans recognise flow and branching? | [Horowitz & Hill schematic conventions](https://opencircuitdesign.com/xcircuit/goodschem/goodschem.html), [ASG](https://www.sciencedirect.com/science/article/pii/0167926091900045), [SPAR](https://ieeexplore.ieee.org/document/238032/) | Convert three conventions into fixture assertions and three reader tasks. Check where teaching diagrams need a different convention. |
| Does grouping add enough to generic placement? | [ELK Layered](https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html), [elkjs](https://github.com/kieler/elkjs), [netlistsvg](https://github.com/nturley/netlistsvg), [tscircuit pattern approach](https://github.com/tscircuit/schematic-match-adapt) | M4 A/B/C placement ablation, including unfamiliar parts and feedback meshes. |
| Which routing backend can TinyCAD ship? | [libavoid algorithms](https://www.adaptagrams.org/documentation/libavoid), [WebAssembly binding](https://github.com/Aksem/libavoid-js) | M5 identical-placement adapter comparison, native junction verification, packaged offline test. |
| When is more sophisticated search justified? | [HOLA human-evaluated orthogonal layout](https://pubmed.ncbi.nlm.nih.gov/26390483/), [CP-SAT](https://developers.google.com/optimization/cp/cp_solver), [AMSchem planning and verification](https://arxiv.org/abs/2611.12333) | Isolate a recurring failure. Try one bounded local alternative against the current winner. Adopt it only if quality gains survive held-out evaluation and latency remains acceptable. |

**At each checkpoint** leave one short status record in the project’s normal engineering location. Include completed and pending milestone IDs, commit and working-tree state, commands with exit results, fixture/seed for each failure, links or paths to machine-readable results and visual comparisons, decisions, and the next runnable task. Reuse the repository’s existing test and benchmark infrastructure. Keep bulky trial outputs out of source control unless needed as small reproducible fixtures.

**Final handoff to Matt.** Provide the implementation diff or branch, exact build/test/benchmark commands, a short demo sequence using bundled examples, a before/after gallery, the research decision log, measured results by family and size, human-study status, and outstanding defects with reproducers. State which UI and headless paths were actually exercised. The strongest demonstration is a native drawing that opens, can be edited and undone, and lets a reader explain the circuit.
