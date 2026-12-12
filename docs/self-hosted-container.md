# Self-hosted TinyCAD workspace

Run the browser editor with files and preferences stored on a Node.js server. The [workspace server](../server/workspace.mjs) handles storage. Simulation runs in the browser using WebAssembly. Git integration requires TinyCAD Desktop.

Native server simulation, server-side symbol search and container packaging are described in the [container proposal](research/container-design.md).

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

The production server defaults to `/workspace`, binds to `127.0.0.1`, and serves `build/workspace-web`. Set `TINYCAD_WORKSPACE`, `TINYCAD_HOST`, `PORT`, or `TINYCAD_ASSETS` to override those values. A Coder workspace can point `TINYCAD_WORKSPACE` at its persistent volume and expose the port through its authenticated application proxy. Each instance serves one workspace. Keep direct access private because the HTTP server relies on the deployment for authentication.

Open **Chat** in the toolbar to configure a provider. See [workspace
credentials](chatbot.md#workspace-credentials) for OS keyring setup, credential
restore, and remote access requirements.

For provider-backed projects, see [Cloud storage](cloud-storage.md).
