#!/bin/bash
# Build the refresh image and point the scheduled machine at it (creating the machine and
# its volume the first time).
#   scripts/fly-refresh-deploy.sh              # build locally with Docker (scripts/fly-build.sh)
#   REMOTE=1 scripts/fly-refresh-deploy.sh     # build on Fly's builders
#
# Required Tigris S3 secrets on premodern-meta-refresh (attached via `fly storage create` / `fly secrets set`):
#   BUCKET_NAME, AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
# Optional secrets: TOPDECK_API_KEY, HEARTBEAT_URL.
set -euo pipefail
cd "$(dirname "$0")/.."
APP=${REFRESH_APP:-premodern-meta-refresh}
REGION=${REGION:-cdg}

id=$(fly machines list -a "$APP" -q 2>/dev/null | awk 'NF && !id {id=$1} END{print id}')
if [ -n "$id" ]; then
  state=$(fly machine status "$id" -a "$APP" 2>/dev/null | awk '/^State:/ && !s {s=$2} END{print s}')
  if [ "$state" = "started" ] && [ -z "${FORCE:-}" ]; then
    echo "fly-refresh-deploy: the refresh machine ($id) is currently 'started'; wait for it to finish (or FORCE=1)." >&2
    exit 1
  fi
fi

if [ -n "${REMOTE:-}" ]; then
  label="refresh-$(git rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M%S)"
  fly deploy -c fly.refresh.toml --build-only --push --remote-only --image-label "$label"
  image="registry.fly.io/$APP:$label"
else
  image=$(scripts/fly-build.sh refresh)
fi

if [ -z "$id" ]; then
  fly volumes list -a "$APP" 2>/dev/null | grep -q refresh_data \
    || fly volumes create refresh_data -a "$APP" --region "$REGION" --size 2 --yes  # 2 GB, as the volume is now
  # Starts once a day; scripts/refresh.sh decides whether decks or prices are due and uploads
  # serving SQLite databases to Tigris S3 (META_UPLOAD=1).
  fly machine run "$image" -a "$APP" --name refresh --region "$REGION" \
    --volume refresh_data:/data --schedule daily --restart no \
    --vm-size shared-cpu-2x --vm-memory 1024 \
    --env REFRESH_EVERY_DAYS=3 --env PRICES_EVERY_DAYS=1 --env REFRESH_BUDGET_MINUTES=120 --env META_UPLOAD=1
else
  fly machine update "$id" -a "$APP" --image "$image" --skip-start --yes
fi
