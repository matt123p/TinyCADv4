# TinyCAD technical reference

For instructions on using TinyCAD, see the [v4 manual](https://docs.tinycad.net/v4/). For a local build, start with the [repository README](../readme.md). Run the commands in these guides from the repository root.

## Editor and project files

| Task | Reference |
| --- | --- |
| Work on the shared editor | [TinyCAD editor design](tinycad-ui-design.md) |
| Work on projects and boards | [Project specification](project-specification.md) and [PCB format](pcb-format.md) |
| Change automatic layout or Markdown notes | [Editor tools](editor-tools.md) |
| Read or write drawings and saved simulation results | [Drawing format](drawing-format.md) |
| Configure Google Drive, OneDrive or Dropbox | [Cloud storage](cloud-storage.md) |
| Set up TinyCAD in Coder | [Docker and Kubernetes templates](../deploy/coder/README.md) |
| Run the browser editor with Docker Compose or Node.js | [Self-hosted workspace](self-hosted-container.md) |
| Integrate an AI provider or extend assistant tools | [AI assistant](chatbot.md) |
| Package and test a macOS App Store release | [Mac App Store](mac-app-store.md) |

For Desktop Git integration, start with the [Source Control panel](../src/components/projects/ProjectSourceControl.tsx), [review views](../src/components/projects/GitReview.tsx) and [Git operations](../electron/projectGit.js). Run `npm run test:project` for project operations and `npm run test:project:electron` for the Desktop workflow.

## Simulation

| Task | Reference |
| --- | --- |
| Work on analyses, probes, charts and virtual instruments | [Simulation](simulation.md) |
| Verify the native and WebAssembly runtimes | [SPICE engine](spice-engine.md) |
| Maintain model catalogues and symbol bindings | [Bundled SPICE models](bundled-spice-models.md) |
| Check the behaviour and limits of educational models | [Teaching models](teaching-simulation-models.md) |

Use the [development fixtures](../examples/simulation/README.md) for testing and the [tutorial catalogue](../tutorials/README.md) for the examples shown in the editor.

## Libraries and examples

Start with [Libraries and examples](libraries.md) for bundle formats, build commands, artwork provenance and the [example catalogue](libraries.md#bundled-examples). The [symbol inventory](symbol-libraries/README.md) describes the terminal contracts shared by the generators.

| Equipment library | Placement preview |
| --- | --- |
| [Network layout](libraries.md#network-layout) | [Rack panels and network devices](images/libraries/network-layout-a4.png) |
| [Embedded processors and smart home](embedded-smart-home.md) | [Controllers, sensors and displays](images/libraries/embedded-smart-home-a4.png) |
| [Audio & Music](audio-music.md) | [Studio and stage equipment](images/libraries/audio-music-a4.png) |
| [Test & Measurement](test-measurement.md) | [Lab instruments and apparatus](images/libraries/test-measurement-a4.png) |
| [Motors & Motion](motors-motion.md) | [Motors, drivers and sensors](images/libraries/motors-motion-a4.png) |
| [Solar power and batteries](libraries.md#solar-power-and-batteries) | [Home energy example](../bundled-examples/images/solar-battery-home.png) |

Gallery images live in [images/libraries](images/libraries/). Run `npm run preview:layout-pages` for the four mixed A4 sheets and `npm run preview:network` for the network sheet and gallery. The other gallery commands are `preview:embedded`, `preview:audio`, `preview:test-measurement` and `preview:motion`, each run with `npm run`.

## Release checks

The [release regression workflow](../.github/workflows/regression.yml) runs on Desktop builds, including pull requests to main. Desktop releases, production browser deployments and Store submissions depend on it. Run it manually from Actions to verify a branch without publishing.

To reproduce the checks, use Node 24 and run `npm ci`. On Linux or WSL, install dependencies in a Linux checkout separate from Windows. Install GHDL and set `GHDL=ghdl-mcode` if the compiler uses that name.

1. Run `npm audit --audit-level=high`, `npm run typecheck`, `npm run typecheck:server` and `npm run check:i18n`.
2. Run `npm run test:regression` for the Node tests, layout UI, bundled libraries, examples and SPICE checks. The [engine workflow](../.github/workflows/ngspice.yml) exercises platform-specific simulation tests with the built engines and reruns SPICE and teaching checks on native Linux x64.
3. Install Chromium with `npx playwright install --with-deps chromium`. Run `npm run test:layout:browser` and `npm run test:chat:browser -- --max-failures=0`. Failed runs retain traces in the workflow artifacts.
4. On Windows, run `npm run build:electron` followed by `npm run test:project:electron`. The smoke test uses a temporary project and profile.

## Research and proposals

- Schematic layout [original plan](research/layout-plan.md) and [qualification results](research/layout-results.md). See [Editor tools](editor-tools.md#auto-layout) for current behaviour.
- [Container deployment proposal](research/container-design.md) for background and proposed server-side library search. See [workspace setup](self-hosted-container.md) for the available server.
