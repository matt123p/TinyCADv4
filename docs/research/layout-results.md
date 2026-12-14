# TinyCAD schematic layout implementation and qualification

This report records the [layout research](layout-plan.md) based on commit `90f29313add371a0995f1c66ae364e82416e3d31`. See [Editor tools](../editor-tools.md#auto-layout) for current behaviour. The measurements below were taken on Linux x86-64 with Node 24.22.3 and Chromium 158. The host exposed four Intel Xeon E3-1226 v3 cores and about 30 GiB RAM. The laptop qualification target calls for a separate measurement.

## Checkpoints

| Milestone | Evidence | Decision |
| --- | --- | --- |
| M0 | 121 pre-change Node tests passed. Both bundled VM benchmarks ran with seed 1 and 60 evaluations. The eventual baseline browser run returned 35 passes and three failures in an example project copy, an example navigation test and online-library preview. | Use the VM runner for fixed-work comparison and the corpus runner to break out analysis, extraction, verification and rendering. |
| M1 | The existing checker accepted `SENSE` → `RESET` with an unchanged partition. The added native tests reject that edit, a detached label, a missing T branch, an unintended crossing join and an open masked by aliases. They accept an elbow, a split segment and a redrawn T. | Compile preview through the editor patch path and verify native XML plus the editor's wire normalization. Decline ambiguous identity and sheets with bus or hierarchy attachments. |
| M2 | Tidy caches immutable item geometry for one job and indexes larger route scenes. The fixed-work checkpoint produced the same diagnostics metrics on both bundled sheets. | Keep the scoring and connectivity gates. Continue measuring native extraction and pair scoring before any further acceptance change. |
| M3 | RC low-pass and NAND fanout use native library artwork, preserve pin partitions and produce native orthogonal wires. Both passed Preview → Apply → Undo → Redo → Save → reopen in Chromium. | Expose Compose alongside Tidy as a separate mode and headless API. |
| M4 | The experimental runner compares individual fixed-port ELK, TinyCAD circuit rules and fixed-port ELK between groups. | The local rules are the default. The experimental dependencies can be run from unpacked archives. |
| M5 | The same route validator handles both the in-repository visibility search and the libavoid experiment. TinyCAD compiles the shared segments and junctions. | Keep the bounded in-repository router for production. |
| M6 | The focused Chromium run passed 13 real editor cases covering both modes, save/reopen, selection, cancellation and a stale preview. Web and Electron renderer builds completed. | Repeat browser qualification after routing and selection changes. |
| M7 | The held-out starter expansion scanned 50 sheets. A separate starter timing run collected 20 warm trials per sheet. | Compose remains preview-quality. Reader preference and physical laptop timing are pending. |

## Fixed-work Tidy checkpoint

Both commands used five measured iterations after one warmup. The measurement includes a fresh VM and bundle evaluation. The original bundle SHA-256 was `920a8e2a143b207d9178f8221dc82a79d609719770c9008b75357b3f01a9806b`. The cached-geometry checkpoint bundle was `fdca53e618e25efc90c59cea09ff7f021edfec1bf18b91a74de4345202f4753f`.

| Drawing | Baseline median | Cached geometry median | Visible issues on the 60-evaluation proposal |
| --- | ---: | ---: | --- |
| AMP | 532 ms | 222 ms | Nine text conflicts, six pin exits and eight wire/body reports remain under this budget. |
| Embedded climate station | 639 ms | 403 ms | Thirteen wire/body reports and two unjoined crossings remain. |

The short named-function profile ranked full scoring, bounds construction and native net extraction among the largest layout costs. Timings here are exploratory host measurements. The AMP run exceeded a twofold median improvement. The climate-station run improved by about 37%.

## Reproduce

```sh
npm run test:layout
npm run typecheck
npm run typecheck:server
npm run drawing-server-bundle
node scripts/benchmarks/auto-layout.mjs bundled-examples/drawings/AMP.dsn bundled-examples/drawings/embedded-climate-station.dsn --iterations 5 --evaluations 60
node scripts/layout/generate-compose-fixtures.mjs
node scripts/benchmarks/layout-corpus.mjs --suite starter --output build/layout-corpus
node scripts/benchmarks/layout-corpus.mjs --suite held-out --output build/layout-held-out
node scripts/benchmarks/layout-corpus.mjs --suite starter --trials 20 --metrics-only --output build/layout-timing
npm run test:layout:browser
npm run build:web
npm run build:electron
```

The regular test suite includes the native mutation tests. The first regression can be run on its own with `node --test --test-name-pattern='cannot rename a scoped net' scripts/tests/layout.test.mjs`. It failed with `true !== false` against the original checker.

The corpus runner writes `report.json`, same-scale SVGs, fit views and verified Compose DSNs under its output directory. The starter manifest records source paths, circuit families, expected trace tasks and boundaries. Training and hold-out grouping is recorded in `scripts/benchmarks/layout-corpus.json`. Multiple sheets in the Nibbles project and variations in one simulation tutorial family should be counted by project or family in a reader study.

## Demo

Open `scripts/tests/fixtures/layout/rc-low-pass.dsn` or `nand-chain.dsn`. Choose **Auto-layout**, set Strength to **High**, then choose **Apply**. Inspect the result on the schematic. Undo, redo, save, close and reopen. In the RC drawing follow IN through the resistor to OUT and down through the capacitor to GND. In the NAND drawing follow the first output through the T to both receiver pins. To see local cleanup, open the bundled AMP drawing and apply Auto-layout at **Medium** strength.

The RC fixture uses the resistor and capacitor designs from the bundled Mono amplifier sheet. NAND uses `library-sources/digital/nand-reference.xml`. The source drawings and the generated fixture topology are recorded in the generator.

## Qualification results

The measurements below come from the original qualification runs, when the editor exposed Tidy and Compose separately.

### Tidy

The final fixed-work bundle SHA-256 is `a2516a970880fcbba4a185a3fda5846fbaea88cc1893c6169a5634193d481e9a`. At 60 evaluations, the final medians were 257 ms for AMP and 434 ms for the climate station. Every reported metric matched the original benchmark for both circuits. Exploratory timings include shared-host variation.

The interactive worker keeps the best accepted result when it reaches its search budget. The small-sheet search allowance is 500 ms. Native verification and preview rendering have separate costs. The fixed-work headless API retains its existing evaluation budget.

| Browser fixture | Components | Tidy p95 before the interactive budget | Tidy p95 with the budget | Compose p95 with the budgeted build |
| --- | ---: | ---: | ---: | ---: |
| AMP | 12 | 2,153 ms | 782 ms | 277 ms, routing refusal |
| Embedded climate station | 3 | 3,229 ms | 802 ms | 223 ms, routing refusal |
| RC low pass | 2 | 767 ms | 429 ms | 242 ms, verified |
| NAND chain | 3 | 305 ms | 436 ms | 766 ms, verified |
| Inverting amplifier | 3 | 718 ms | 898 ms | 532 ms, verified |

Each browser series used a first run and 20 measured repeats through the editor. Each repeat starts a fresh worker, as the application does. The timer includes the first visible result frame. `build/layout-worker-bounded.json` records raw trials and separates font loading, search, verification, transfer/startup and render time. The bounded timing checkpoint preceded the final output-bank ordering change. Refusal latency appears in the table because those requests consumed budget and did not yield a drawing. The viewport, shared-host load and renderer startup varied between runs. These measurements leave the 300 ms target unqualified.

Tidy is ready for verification-supported drawings. One held-out legacy drawing, Nibbles RegisterFile, fails save/reopen comparison and leaves Apply unavailable. The baseline bundle remains reproducible from the checkout revision above.

### Compose

Compose is preview-quality. The reference RC, NAND, inverting amplifier, common-emitter and repeated-channel fixtures passed native equivalence. Connector order reduced the ten-receiver fanout drawing from 20 crossings in the first placement to four crossings in the ordered placement. The final candidate had no body incursions, overlaps, backwards pin exits or text conflicts. A selected RC arrangement routes to the fixed tap without changing the unselected wire or junction. An impossible lock returns a refusal.

The 50-sheet evaluation produced the following results. A Tidy success includes verified proposals and safe no-ops.

| Circuit group | Sheets | Tidy successes | Compose verified previews |
| --- | ---: | ---: | ---: |
| Mixed signal and application drawings | 5 | 5 | 0 |
| Digital and hierarchy | 13 | 7 | 2 |
| Analog transistors and power | 3 | 2 | 0 |
| Teaching and instrumentation | 2 | 2 | 1 |
| SPICE teaching | 20 | 20 | 8 |
| XSPICE digital teaching | 7 | 7 | 0 |
| Total | 50 | 43 | 11 |

The Compose refusals were 29 routing, six unsupported attachment, two fixed boundary and two drawing-quality cases. The Tidy refusals were six unsupported attachment cases and the RegisterFile native comparison. The evaluation contains related project sheets and tutorial variants. The corpus maximum was 20 components, so it leaves medium and large production size bands unqualified.

Five cases to review in `build/layout-held-out-final/index.html` are DataPath (sheet 09, routing between dense blocks), FunctionalUnit (sheet 11, bus attachments), RegisterFile (sheet 15, native Tidy comparison), Mono amplifier (sheet 19, Compose drawing conflicts) and amp-bias (sheet 25, obstructed routing). The original and perturbation remain available in the gallery for every refusal.

### Placement and router decisions

- **Schematic readability.** The geometric checks address signal direction, legible values and junction dots. The reader questions ask participants to trace paths and identify components by their native references. [Horowitz and Hill schematic conventions](https://opencircuitdesign.com/xcircuit/goodschem/goodschem.html)
- **Placement.** The pinned ELK 0.11.0 trial produced three usable fixed-port comparisons with TinyCAD's circuit rules. ELK used three bends for the NAND drawing and TinyCAD used five in the production candidate. For the RC fixture, the local rules produced the series resistor and vertical return with fewer bends. The repeated channels took two crossings under ELK and zero with the local rules. The mixed results and 1.63 MB uncompressed ELK bundle support keeping local placement in the editor. [ELK Layered reference](https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html)
- **Routing.** The visibility search and libavoid 0.5.0 solved the same obstructed microfixture. The alternate route also completed in a Chromium module worker with the JavaScript and WASM assets served locally and all other requests blocked. Its assets total approximately 536 kB before compression. The native adapter needed TinyCAD's separate net, tap and junction checks. On the voltage divider with identical placement, the in-repository router produced a verified drawing and the libavoid fallback declined. Keep the visibility router and the direct/elbow fast path. [libavoid overview](https://www.adaptagrams.org/documentation/libavoid) [libavoid-js source and licence](https://github.com/Aksem/libavoid-js)
- **Reading study.** The study pack has three complete ELK/local pairs, separate answer mappings and counterbalanced forms. Preference and task accuracy remain unmeasured. The available pairs are starter fixtures. Additional independent held-out pairs and the named laptop measurements remain pending.

### App and artifact checks

The Node layout suite passed 141 tests. The drawing-server suite passed 13. Both TypeScript checks passed. The complete Chromium suite returned 37 passes and the same three failures observed in the pre-change baseline. The failures concern the Amplifier example project copy, built-in example navigation and online-library results. The final focused Chromium run passed all 13 editor cases. The shipped Electron renderer supported both commands with network requests blocked, including Preview, Apply, Undo, Redo and save. The Compose fixture took the app's native compressed save path. Desktop validation used the built renderer and a local Electron runtime.

```sh
# Two reproducibility commands beyond the suite and corpus commands above
node scripts/benchmarks/layout-worker.mjs 20 build/layout-worker-bounded.json
node scripts/tests/layout-electron.mjs

# Alternative algorithms are unpacked outside the checkout and absent from app assets
mkdir -p /tmp/tinycad-layout-research
cd /tmp/tinycad-layout-research
npm pack elkjs@0.11.0 libavoid-js@0.5.0
mkdir -p elk avoid
tar -xzf elkjs-0.11.0.tgz -C elk
tar -xzf libavoid-js-0.5.0.tgz -C avoid
# Run this command again from the repository root
node scripts/benchmarks/layout-ablation.mjs \
  --elk /tmp/tinycad-layout-research/elk/package/lib/elk.bundled.js \
  --libavoid /tmp/tinycad-layout-research/avoid/package/dist/index-node.mjs \
  --output build/layout-ablation --browser
```

Use `build/layout-ablation/ablation.html` for the native drawings and comparisons. `reader-study.html`, `reader-study-reversed.html` and `reader-key.json` are the study pack. The current results and renders are generated artifacts. The fixture sources and runner scripts are in the implementation diff.
