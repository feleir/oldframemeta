#!/bin/bash
# Build an image locally with Docker and push it to Fly's registry; prints the image name.
#   scripts/fly-build.sh web       -> registry.fly.io/oldframemeta:<label>
#   scripts/fly-build.sh refresh   -> registry.fly.io/premodern-meta-refresh:<label>
# (`fly deploy --remote-only` builds on Fly instead, where Fly's builders are reachable.)
# Behind a TLS-inspecting proxy, HTTPS_PROXY and an optional CA bundle in SSL_CERT_FILE are passed
# to the build. When Docker Hub rate-limits (429), set DOCKER_MIRROR=mirror.gcr.io to take the base
# image from a mirror. The base images are pinned once, as the ARG defaults in each Dockerfile
# (NODE_IMAGE, PYTHON_IMAGE); the mirror's are read from them.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  web) app=${SITE_APP:-oldframemeta}; ctx=web; file=web/Dockerfile; base=NODE_IMAGE ;;
  refresh) app=${REFRESH_APP:-premodern-meta-refresh}; ctx=.; file=Dockerfile.refresh; base=PYTHON_IMAGE ;;
  *) echo "usage: $0 web|refresh" >&2; exit 2 ;;
esac
# The default of `ARG <name>=<image>` in a Dockerfile, or an error when it has no such line.
arg_default() {
  local v
  v=$(sed -n "s/^ARG $2=//p" "$1")
  if [ -z "$v" ]; then echo "$0: no 'ARG $2=' default in $1" >&2; return 1; fi
  echo "$v"
}
image="registry.fly.io/$app:$(git rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M%S)"
args=()
if [ -n "${DOCKER_MIRROR:-}" ]; then
  img=$(arg_default "$file" "$base")
  args+=(--build-arg "$base=$DOCKER_MIRROR/library/$img")
fi
if [ -n "${HTTPS_PROXY:-}" ]; then
  args+=(--network host --build-arg "HTTPS_PROXY=$HTTPS_PROXY")
  [ -n "${SSL_CERT_FILE:-}" ] && [ -f "$SSL_CERT_FILE" ] && args+=(--secret "id=ca,src=$SSL_CERT_FILE")
fi
fly auth docker >/dev/null
DOCKER_BUILDKIT=1 docker build --platform linux/amd64 ${args[@]+"${args[@]}"} -f "$file" -t "$image" "$ctx" >&2
docker push "$image" >&2
echo "$image"
