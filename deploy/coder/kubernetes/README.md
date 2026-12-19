---
display_name: TinyCAD on Kubernetes
description: Design schematics, simulate circuits with ngspice and track changes with Git in a private browser workspace.
icon: https://raw.githubusercontent.com/matt123p/TinyCADv4/main/assets/TinyCAD.ico
tags: [tinycad, kubernetes, electronics]
---

# TinyCAD on Kubernetes

Open **TinyCAD** in Coder to draw schematics and run native ngspice simulations, including XSPICE. Your workspace includes a terminal and, by default, VS Code in the browser. All three tools work on the same project files.

## Create your first project

1. Create a workspace from this template. Wait for the agent to connect and the **TinyCAD** app to become healthy.
2. Open **TinyCAD** and choose **File → Open Project → New project**. Name the project `Lab`.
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

The pod mounts the `home` and `projects` directories of one 10 GiB ReadWriteOnce persistent volume claim named `tinycad-<workspace-id>`. They share the available space.

**Stopping preserves your data. Deleting the workspace removes the claim and can delete its backing storage.** Before deletion, save your work, push commits and back up the entire claim while the workspace is stopped. Include hidden files and untracked drawings. Files outside the persistent mounts can disappear when the containers are recreated.

## Deploy the template as an administrator

Use a Coder provisioner configured for your cluster with permission to manage pods and persistent volume claims in an existing namespace. The example uses `coder-workspaces`. Provide a default storage class supporting a 10 GiB ReadWriteOnce claim. Allow 100m CPU and 256 MiB of memory for the TinyCAD sidecar requests, with limits of 2 CPUs and 2 GiB, plus capacity for the agent and editor.

Choose Linux AMD64 or ARM64 with matching provisioner, worker node and agent image architectures. Sign in with the Coder CLI as a template administrator. From the [TinyCAD repository](https://github.com/matt123p/TinyCADv4) root, run the following to use the preview build.

```sh
coder templates push tinycad-k8s --directory deploy/coder/kubernetes --variable namespace=coder-workspaces --variable tinycad_image=ghcr.io/matt123p/tinycad-workspace:preview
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
| `namespace` | `default` | Existing namespace for workspace pods and claims. |

### Access and networking

The agent and TinyCAD sidecar share the pod network. The pod does not mount a service account token. Coder proxies the owner-only **TinyCAD** app to `127.0.0.1:8080`. TinyCAD has no built-in login. Keep the listener private and use one workspace per owner. Only open trusted projects. The application can run Git and native simulations.

For a custom reverse proxy, preserve the public host, use HTTPS and disable response buffering for `workspace-api/simulation`. Allow more than two minutes for simulations. For private images, configure pull credentials on the namespace’s default service account. Keep credentials out of template variables and project files.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Image pull fails | Check the tag and registry access from the cluster. If `:latest` is missing, use the preview command above. |
| Pod stays Pending | Check pod events, namespace quotas and the claim’s storage class. A claim may wait for pod scheduling before binding. |
| TinyCAD stays unhealthy | From the Coder terminal run `curl -fsS http://127.0.0.1:8080/healthz`. Inspect `kubectl logs -n <namespace> tinycad-<workspace-id> -c tinycad`. |
| Health check succeeds but the app URL fails | Check wildcard DNS and TLS, or push the template with `--variable subdomain=false`. |
| A project is missing or read-only | Check that it is directly under `~/projects` and that UID 1000 can write to the shared mount. |

[Template source](https://github.com/matt123p/TinyCADv4/tree/main/deploy/coder/kubernetes) · [Deployment guide](https://github.com/matt123p/TinyCADv4/blob/main/deploy/coder/README.md) · [Coder template push options](https://coder.com/docs/reference/cli/templates/push)
