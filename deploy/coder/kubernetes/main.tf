terraform {
  required_providers {
    coder      = { source = "coder/coder", version = "~> 2.0" }
    kubernetes = { source = "hashicorp/kubernetes", version = "~> 2.30" }
  }
}

variable "namespace" {
  description = "Namespace for workspace pods and persistent storage."
  type        = string
  default     = "default"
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

resource "kubernetes_persistent_volume_claim_v1" "storage" {
  metadata {
    namespace = var.namespace
    name      = local.name
  }
  wait_until_bound = false
  spec {
    access_modes = ["ReadWriteOnce"]
    resources { requests = { storage = "10Gi" } }
  }
}

resource "kubernetes_pod_v1" "workspace" {
  count = data.coder_workspace.me.start_count
  metadata {
    namespace = var.namespace
    name      = local.name
  }
  spec {
    automount_service_account_token = false
    security_context {
      run_as_non_root = true
      run_as_user     = 1000
      run_as_group    = 1000
      fs_group        = 1000
    }
    container {
      name    = "agent"
      image   = var.editor_image
      command = ["sh", "-c", coder_agent.main.init_script]
      env {
        name  = "CODER_AGENT_TOKEN"
        value = coder_agent.main.token
      }
      volume_mount {
        name       = "data"
        sub_path   = "home"
        mount_path = "/home/coder"
      }
      volume_mount {
        name       = "data"
        sub_path   = "projects"
        mount_path = "/home/coder/projects"
      }
    }
    container {
      name  = "tinycad"
      image = var.tinycad_image
      dynamic "env" {
        for_each = merge(local.identity, { TINYCAD_HOST = "127.0.0.1" })
        content {
          name  = env.key
          value = env.value
        }
      }
      security_context {
        allow_privilege_escalation = false
        read_only_root_filesystem  = true
        capabilities { drop = ["ALL"] }
      }
      resources {
        requests = { cpu = "100m", memory = "256Mi" }
        limits   = { cpu = "2", memory = "2Gi" }
      }
      volume_mount {
        name       = "data"
        sub_path   = "projects"
        mount_path = "/workspace"
      }
      volume_mount {
        name       = "tmp"
        mount_path = "/tmp"
      }
      readiness_probe {
        exec {
          command = ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1))"]
        }
        timeout_seconds = 5
        period_seconds  = 10
      }
    }
    volume {
      name = "data"
      persistent_volume_claim {
        claim_name = kubernetes_persistent_volume_claim_v1.storage.metadata[0].name
      }
    }
    volume {
      name = "tmp"
      empty_dir { size_limit = "256Mi" }
    }
  }
}
