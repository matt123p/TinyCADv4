# Self-hosted TinyCAD Workspace

For a managed browser environment, start with the [Coder templates and installation guide](../deploy/coder/README.md). For an individual workstation, run the [Compose file](../compose.yaml). Both use the same Linux image and keep projects outside the application container.

## Run Docker Compose

After the first [image publication](#publish-an-image), run these commands in the directory containing `compose.yaml`. For an unpublished build use [the local image](#build-and-test-locally).

```sh
docker compose pull
docker compose up -d
docker compose ps
```

Open [TinyCAD](http://127.0.0.1:8080). Choose **File → Open Project** and create a project. To set the Git commit identity, set `GIT_AUTHOR_NAME` and `GIT_AUTHOR_EMAIL` in the shell before starting Compose. The default is `TinyCAD <tinycad@localhost>`.

The image runs as UID 1000 with Git and native Linux ngspice, including XSPICE. The supplied Compose file makes the application filesystem read-only, drops capabilities and publishes only to loopback. The named volume at `/workspace` stores projects, preferences, Git repositories and trash. Back up the entire volume while stopped. `docker compose down` retains it. **Adding `-v` deletes the volume.**

To upgrade, back up your data, select a version with `TINYCAD_IMAGE`, then repeat the pull and start commands. Keep the previous image digest for rollback. If using a bind mount instead, grant UID 1000 write access to the project folder.

### Access and execution boundaries

One instance serves a single trusted workspace. The server has **no built-in login**. Keep direct access private and use an authenticated HTTPS proxy for remote access. The proxy should preserve the public host, strip the app prefix, pass the TinyCAD headers and stream responses without buffering. Keep the proxy timeout longer than the two-minute simulation limit. `GET /healthz` reports service readiness.

A project must be a direct child of the data directory. Git operates on a repository rooted at that project. Use regular repositories with their own `.git` directory. The app supports staging, commits, history, graphical review, branches and HTTPS remotes. Use an authenticated terminal for private remotes. Git and native simulations execute local tools. Only mount trusted projects, keep host credentials and Docker sockets outside the application, and isolate different owners. A simulation streams results to the requesting tab. Stop, disconnect or timeout terminates the helper. Each instance runs one simulation at a time.

## Build and test locally

Use a Linux machine of the target architecture, Docker, Node 24, Python 3.12 and the ngspice build tools. For example, on Ubuntu 24.04:

```sh
sudo apt-get update
sudo apt-get install -y build-essential autoconf automake libtool bison flex pkg-config python3 git curl
npm ci
python3 scripts/install-emsdk.py
source build/toolchains/emsdk-4.0.23/emsdk_env.sh
npm run engine:wasm
npm run engine:native
node scripts/tests/qualify-engines.mjs wasm
node scripts/tests/qualify-engines.mjs native
npm run build:workspace
docker build -t tinycad:local .
bash scripts/tests/workspace-container.sh tinycad:local
TINYCAD_IMAGE=tinycad:local docker compose up -d
```

The [Dockerfile](../Dockerfile) expects the production renderer in `build/workspace-web` and the matching native bundle in `build/engines/native`. CI stages the qualified Linux and WebAssembly artifacts before building. Run `npx playwright install --with-deps chromium` then `node scripts/tests/workspace-browser.mjs` to test Git history and XSPICE under an application prefix.

## Publish an image

The [Workspace workflow](../.github/workflows/workspace-image.yml) is called from [Desktop Build](../.github/workflows/electron.yml). Pull requests and manual runs validate the templates and test the images without pushing to the registry. On pushes to `main` or `production`, GitHub Actions publishes the tested AMD64 and ARM64 images to `ghcr.io/<repository-owner>/tinycad-workspace`. GitHub Packages must allow the repository to publish. After the first push, check package visibility and grant pull access or make the package public for anonymous pulls.

- `main` updates `preview`.
- `production` updates `latest`, the full version and the major/minor tag.
- Both publish `sha-<full-commit-id>`. Pin the resulting manifest digest for immutable deployments.

The workflow gates publication on regression tests, Terraform validation, image tests and vulnerability scans. Each architecture has a software bill of materials and provenance attestations. A failed release gate needs investigation before promoting an image.

## Workspace development

Run these commands from the repository root, each in its own terminal.

```sh
npm run start:workspace
```

```sh
npm run workspace
```

Open the URL printed by Parcel, usually `http://localhost:1234`. Parcel rebuilds the editor as you edit and forwards storage and assistant requests to the development API at `127.0.0.1:8080`. Node restarts that API when its source changes.

Development files and preferences go into the Git-ignored `.workspace/` directory. Set `TINYCAD_WORKSPACE` in the API terminal to use a different folder. To change the API port, set `TINYCAD_WORKSPACE_PORT` in both terminals. To change only the browser port, pass `-- --port 1235` to `npm run start:workspace`.

## Running the workspace in production

Use Node.js 22.13 or newer for the built-in SQLite module, and build the browser assets with `npm run build:workspace`. The build uses the same pinned WebAssembly simulation assets as `build:web`. If they are missing, run `npm run engine:wasm` first.

```sh
npm run build:workspace
TINYCAD_WORKSPACE="$PWD/.workspace" npm run run:workspace
```

Open `http://127.0.0.1:8080`. Use **File → Open Project** to open, create, or delete a project. Each project is a folder directly inside the workspace. Deleting a project moves the folder and all its files to Trash after you type its name. Drop local files onto the project explorer to copy them into the project. Drop onto a folder row to copy into that folder. Download saved files from the project file tree. The Settings menu controls whether the editor starts with a blank drawing or reopens the most recent project. The server stores files, preferences, and discarded items under the workspace root. Back up that directory, including its hidden files, with the service stopped.

Outside Docker, the production server defaults to `./workspace`, binds to `127.0.0.1`, and serves `build/workspace-web`. Set `TINYCAD_WORKSPACE`, `TINYCAD_HOST`, `PORT`, or `TINYCAD_ASSETS` to override those values. A Coder workspace can point `TINYCAD_WORKSPACE` at its persistent volume and expose the port through its authenticated application proxy. Each instance serves one workspace. Keep direct access private because the HTTP server relies on the deployment for authentication.

For a standalone production Node server, set `TINYCAD_GIT=1` and install Git to enable Source Control. Set `TINYCAD_NATIVE_ENGINE_DIR` to a matching, qualified native bundle for server simulation. Without it, simulation uses WebAssembly in the browser. The production server advertises enabled services to the editor. Parcel's development page uses browser simulation.

Open **Chat** in the toolbar to configure a provider. See [workspace
credentials](chatbot.md#workspace-credentials) for OS keyring setup, credential
restore, and remote access requirements.

For provider-backed projects, see [Cloud storage](cloud-storage.md).
