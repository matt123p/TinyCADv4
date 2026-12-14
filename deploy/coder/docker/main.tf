terraform {
  required_providers {
    coder  = { source = "coder/coder", version = "~> 2.0" }
    docker = { source = "kreuzwerker/docker", version = "~> 3.0" }
  }
}

data "coder_workspace" "me" {}
data "coder_workspace_owner" "me" {}
data "coder_provisioner" "me" {}

variable "tinycad_image" {
  description = "TinyCAD Workspace image. Pin a published version or digest for production."
  type        = string
  default     = "ghcr.io/matt123p/tinycad-workspace:latest"
}

variable "editor_image" {
  description = "Agent image with Git, curl and a coder user (UID 1000)."
  type        = string
  default     = "codercom/example-base:ubuntu"
}

variable "subdomain" {
  description = "Use Coder wildcard application domains. Disable for path-based routing."
  type        = bool
  default     = true
}

variable "code_server" {
  description = "Also provide VS Code in the browser."
  type        = bool
  default     = true
}

locals {
  name = "tinycad-${data.coder_workspace.me.id}"
  identity = {
    GIT_AUTHOR_NAME  = coalesce(data.coder_workspace_owner.me.full_name, data.coder_workspace_owner.me.name)
    GIT_AUTHOR_EMAIL = data.coder_workspace_owner.me.email
  }
}

resource "coder_agent" "main" {
  os   = "linux"
  arch = data.coder_provisioner.me.arch
  dir  = "/home/coder/projects"
  env = merge(local.identity, {
    GIT_COMMITTER_NAME  = local.identity.GIT_AUTHOR_NAME
    GIT_COMMITTER_EMAIL = local.identity.GIT_AUTHOR_EMAIL
  })
}

resource "coder_app" "tinycad" {
  agent_id     = coder_agent.main.id
  slug         = "tinycad"
  display_name = "TinyCAD"
  icon         = "https://raw.githubusercontent.com/matt123p/TinyCADv4/main/assets/TinyCAD.ico"
  url          = "http://127.0.0.1:8080"
  subdomain    = var.subdomain
  share        = "owner"
  healthcheck {
    url       = "http://127.0.0.1:8080/healthz"
    interval  = 5
    threshold = 6
  }
}

module "code-server" {
  source   = "registry.coder.com/coder/code-server/coder"
  version  = "~> 1.0"
  count    = var.code_server ? data.coder_workspace.me.start_count : 0
  agent_id = coder_agent.main.id
  folder   = "/home/coder/projects"
}

# Volumes outlive a stop/start. Deleting the workspace removes both.
resource "docker_volume" "projects" {
  name = "${local.name}-projects"
}
resource "docker_volume" "home" {
  name = "${local.name}-home"
}

resource "docker_image" "tinycad" {
  name         = var.tinycad_image
  keep_locally = true
}

resource "docker_container" "tinycad" {
  count     = data.coder_workspace.me.start_count
  name      = local.name
  image     = docker_image.tinycad.image_id
  env       = concat(["TINYCAD_HOST=127.0.0.1"], [for key, value in local.identity : "${key}=${value}"])
  read_only = true
  tmpfs     = { "/tmp" = "mode=1777,size=256m" }
  capabilities { drop = ["ALL"] }
  security_opts = ["no-new-privileges:true"]
  memory        = 2048
  restart       = "unless-stopped"
  host {
    host = "host.docker.internal"
    ip   = "host-gateway"
  }
  volumes {
    volume_name    = docker_volume.projects.name
    container_path = "/workspace"
  }
}

resource "docker_container" "agent" {
  count = data.coder_workspace.me.start_count
  name  = "${local.name}-agent"
  image = var.editor_image
  # Only this workspace's agent can reach the app's loopback listener.
  network_mode = "container:${docker_container.tinycad[0].id}"
  entrypoint   = ["sh", "-c", replace(coder_agent.main.init_script, "/localhost|127\\.0\\.0\\.1/", "host.docker.internal")]
  env          = ["CODER_AGENT_TOKEN=${coder_agent.main.token}"]
  volumes {
    volume_name    = docker_volume.home.name
    container_path = "/home/coder"
  }
  volumes {
    volume_name    = docker_volume.projects.name
    container_path = "/home/coder/projects"
  }
}
