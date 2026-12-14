# TinyCAD on Coder

Start with the [Docker template](docker/README.md) for a Docker-backed Coder installation or the [Kubernetes template](kubernetes/README.md) for a cluster. Both give each workspace its own TinyCAD app, Coder terminal, persistent home and project files. VS Code in the browser is enabled by default.

## Publish a template

Sign in with the Coder CLI as a template administrator. Run one of the following from the repository root. Each directory includes its own README for Coder. These commands use the preview image from `main`. Omit the image override to use `:latest` after the first [production publication](../../docs/self-hosted-container.md#publish-an-image).

```sh
coder templates push tinycad --directory deploy/coder/docker --variable tinycad_image=ghcr.io/matt123p/tinycad-workspace:preview
```

```sh
coder templates push tinycad-k8s --directory deploy/coder/kubernetes --variable namespace=coder-workspaces --variable tinycad_image=ghcr.io/matt123p/tinycad-workspace:preview
```

To test a build before public distribution, push [your local image](../../docs/self-hosted-container.md#build-and-test-locally) to a registry reachable by your provisioner. For example, with a registry you control:

```sh
docker tag tinycad:local registry.example.com/cad/tinycad:pilot
docker push registry.example.com/cad/tinycad:pilot
coder templates push tinycad --directory deploy/coder/docker \
  --variable tinycad_image=registry.example.com/cad/tinycad:pilot
```

For production, pin `tinycad_image` to a version or manifest digest. Configure private pulls on the Docker provisioner or in the namespace's default Kubernetes service account. Avoid passing registry credentials as template variables. The Docker template uses the provisioner's Docker connection. Kubernetes needs an existing namespace with PVC support, a default storage class and permission to provision pods and volumes. Choose a provisioner architecture matching the agent image and workspace nodes.

| Template variable | Default | When to change it |
| --- | --- | --- |
| `tinycad_image` | `ghcr.io/matt123p/tinycad-workspace:latest` | Pin a release, choose `preview` or use a mirror. |
| `editor_image` | `codercom/example-base:ubuntu` | Supply your development toolchain. Use UID/GID 1000 with a writable `/home/coder`, a shell, curl and Git. |
| `subdomain` | `true` | Configure [wildcard DNS and TLS](https://coder.com/docs/admin/networking/wildcard-access-url) or pass `--variable subdomain=false` for path routing. |
| `code_server` | `true` | Pass `--variable code_server=false` to omit VS Code. The Coder agent and terminal remain available. |
| `namespace` | `default` | Kubernetes only. |

## Open your first project

1. Create a workspace from the template. Wait for **TinyCAD** to report healthy and open it.
2. Choose **File → Open Project → New project**. Name the project `Lab`. Save a drawing as `Main.dsn`.
3. Open **VS Code** or a terminal. The same drawing is at `/home/coder/projects/Lab/Main.dsn`. A project is a direct child of `projects`.
4. Use **Git → Initialize Repository** in TinyCAD. Commit the drawing and open its history. You can also run `git -C ~/projects/Lab log` in the terminal.
5. Stop and restart the workspace. Reopen **Lab** and check the drawing and its history.

For a private repository, use your normal authenticated Coder terminal:

```sh
cd ~/projects
git clone https://github.com/your-organisation/your-project.git
```

Refresh the project picker and open `your-project`. Use the terminal for credentialed fetch, pull and push. TinyCAD shares the work tree and index with the terminal. Save edits before switching branches. The app uses your Coder name and email for new commits. The TinyCAD container receives neither the agent token nor the agent's home directory. The app can clone public HTTPS repositories and use HTTPS remotes that accept its requests without interactive authentication. Linked Git worktrees, SSH and local-path remotes are excluded from the HTTP interface.

## How the template isolates workspaces

Each agent shares its network namespace with its TinyCAD container. TinyCAD listens on loopback port 8080. The owner-only Coder app proxies that endpoint. No public host port, Ingress, Docker socket inside the workspace or privileged container is needed. The app checks `/healthz`. With a custom reverse proxy, preserve the original host, use HTTPS and disable buffering for `workspace-api/simulation`.

The two containers share only the project volume at these mount points:

| TinyCAD | Coder agent |
| --- | --- |
| `/workspace` | `/home/coder/projects` |

The Docker template creates two named volumes. The Kubernetes template uses separate subdirectories on a 10 GiB claim. **Stopping retains data. Deleting a workspace removes its managed storage.** Back up projects, settings and hidden files before deletion. Restrict the workspace to trusted project files and a single owner. Files under the shared folder are readable by that owner's terminal. Do not serve multiple users from one TinyCAD volume.

If you add TinyCAD to an existing template, keep its agent and editor module. Add the TinyCAD container, the projects mount and the `coder_app` resource. On Docker, share the network namespace and give the agent the same mount as in the example. On Kubernetes, use a sidecar in the same pod. Check UID 1000 can write the project mount. For persistent AI credentials inject a separate, stable `TINYCAD_CHAT_STORAGE_KEY` into TinyCAD from a secret manager, outside Terraform state and the project volume.

## Validate before rollout

Run `terraform init -backend=false` and `terraform validate` inside each template directory. Then test two Coder workspaces. Confirm each sees only its own projects, the other user cannot open its app URL, and edits survive a stop/start. Verify native execution by running the simulation sheet from the XSPICE logic buffer example and checking **Diagnostics** for the native solver.

[Coder template CLI](https://coder.com/docs/reference/cli/templates/push) · [Workspace deployment and backups](../../docs/self-hosted-container.md)
