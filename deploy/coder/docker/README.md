---
display_name: TinyCAD
description: Design schematics, simulate circuits with ngspice and track changes with Git in a private browser workspace.
icon: https://raw.githubusercontent.com/matt123p/TinyCADv4/main/assets/TinyCAD.ico
tags: [tinycad, docker, electronics]
---

# TinyCAD

Open **TinyCAD** in Coder to draw schematics and run native ngspice simulations, including XSPICE. Your workspace includes a terminal and, by default, VS Code in the browser. All three tools work on the same project files.

## Create your first project

1. Create a workspace from the **TinyCAD** template. Wait for the agent to connect and the **TinyCAD** app to become healthy.
2. Click the **TinyCAD** icon on the workspace page. Choose **File → Open Project → New project** and name the project `Lab`.
3. Save a drawing as `Main.dsn`. Open the Coder terminal and run `ls -l ~/projects/Lab/Main.dsn` to see the same file.
4. In TinyCAD, choose **Git → Initialize Repository** and commit the drawing. Run `git -C ~/projects/Lab log -1` in the terminal to check the commit.
5. Stop and restart the workspace, then reopen `Lab` to check that your drawing and history are still there.

To try the simulator, open the XSPICE logic buffer example, run its simulation sheet and check **Diagnostics** for the native solver.

## Open an existing repository

Each project must be a folder directly under `~/projects`. In the Coder terminal, authenticate with your Git host if needed, then substitute your repository URL below.

```sh
cd ~/projects
git clone https://github.com/your-organisation/your-project.git
```

Refresh **Open Project** in TinyCAD and select `your-project`. TinyCAD and the terminal share the working tree and Git index. Save open files before switching branches. TinyCAD uses your Coder name and email for commits. Use the terminal for private fetches, pulls and pushes because TinyCAD has no access to the agent's home directory or credentials.

## Storage and backups

| Data | Terminal and VS Code | TinyCAD container |
| --- | --- | --- |
| Projects, Git history, preferences and trash | `/home/coder/projects` | `/workspace` |
| Shell configuration and user tools | `/home/coder` outside `projects` | No access |
| Temporary files | `/tmp` | Separate `/tmp` |

Docker keeps home and projects in separate named volumes, `tinycad-<workspace-id>-home` and `tinycad-<workspace-id>-projects`.

**Stopping preserves your data. Deleting the workspace removes both volumes.** Before deletion, save your work, push commits and back up both volumes while the workspace is stopped. Include hidden files and untracked drawings. Files outside the persistent mounts can disappear when the containers are recreated.

## Deploy the template as an administrator

Use a Coder provisioner with access to a Linux Docker daemon. The daemon must be able to pull both images, and the agent must be able to reach Coder. The template maps `host.docker.internal` to the Docker host gateway for local Coder connections. Allow 2 GiB for the TinyCAD container plus capacity for the agent and editor.

Choose Linux AMD64 or ARM64 with matching provisioner, Docker host and agent image architectures. Sign in with the Coder CLI as a template administrator. From the [TinyCAD repository](https://github.com/matt123p/TinyCADv4) root, run the following to use the preview build.

```sh
coder templates push tinycad --directory deploy/coder/docker --variable tinycad_image=ghcr.io/matt123p/tinycad-workspace:preview
```

The default `:latest` tag requires a production publication. Use `:preview` for builds from `main`. For reproducible deployments, set `tinycad_image` to a published version or `ghcr.io/matt123p/tinycad-workspace@sha256:<digest>`. To upgrade, push the template with the new digest and update a test workspace first. Keep the previous digest for rollback.

### Template variables

Pass each override as `--variable name=value` when pushing the template.

| Variable | Default | Purpose |
| --- | --- | --- |
| `tinycad_image` | `ghcr.io/matt123p/tinycad-workspace:latest` | TinyCAD application and native simulator. |
| `editor_image` | `codercom/example-base:ubuntu` | Agent image with a shell, curl, Git and writable `/home/coder` for UID/GID 1000. |
| `subdomain` | `true` | Use wildcard DNS and TLS. Set to `false` for path routing. |
| `code_server` | `true` | Set to `false` to omit browser VS Code and keep the terminal. |

### Access and networking

The agent joins the TinyCAD container’s network namespace. Coder proxies the owner-only **TinyCAD** app to `127.0.0.1:8080`. TinyCAD has no built-in login. Keep the listener private and use one workspace per owner. Only open trusted projects. The application can run Git and native simulations.

For a custom reverse proxy, preserve the public host, use HTTPS and disable response buffering for `workspace-api/simulation`. Allow more than two minutes for simulations. For private images, configure pull credentials on the Docker provisioner. Keep credentials out of template variables and project files.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Image pull fails | Check the tag and registry access from the Docker host. If `:latest` is missing, use the preview command above. |
| Agent stays disconnected | Check the agent container logs and connectivity to the Coder access URL from the shared network. |
| TinyCAD stays unhealthy | From the Coder terminal run `curl -fsS http://127.0.0.1:8080/healthz`. Inspect `docker logs tinycad-<workspace-id>` on the host. |
| Health check succeeds but the app URL fails | Check wildcard DNS and TLS, or push the template with `--variable subdomain=false`. |
| A project is missing or read-only | Check that it is directly under `~/projects` and that UID 1000 can write to the shared mount. |

[Template source](https://github.com/matt123p/TinyCADv4/tree/main/deploy/coder/docker) · [Deployment guide](https://github.com/matt123p/TinyCADv4/blob/main/deploy/coder/README.md) · [Coder template push options](https://coder.com/docs/reference/cli/templates/push)
