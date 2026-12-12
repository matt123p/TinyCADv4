#!/usr/bin/env bash
set -euo pipefail
image=${1:?Pass the image to test}
name="tinycad-test-$$"
volume=$(docker volume create)
cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null
}
trap cleanup EXIT
for mode in seed reopen; do
  docker run -d --name "$name" --network none --read-only --tmpfs /tmp:mode=1777,size=256m \
    --cap-drop ALL --security-opt no-new-privileges --env TINYCAD_HOST=127.0.0.1 \
    -v "$volume:/workspace" "$image" >/dev/null
  # Model Coder's agent without needing a Coder deployment or a Docker socket in it.
  docker run -i --rm --network "container:$name" --cap-drop ALL --security-opt no-new-privileges \
    -v "$volume:/home/coder/projects" "$image" node --input-type=module - "$mode" \
    < scripts/tests/workspace-container.mjs || { docker logs "$name"; exit 1; }
  docker stop "$name" >/dev/null
  docker rm "$name" >/dev/null
done
