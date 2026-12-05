#!/bin/bash
# Deploy the site (web/), and verify the public pages through Cloudflare afterwards.
# The refresh job now builds serving SQLite databases and publishes them via Tigris S3 independently
# (no shared Postgres database), so a deploy and a refresh no longer contend on a database server;
# this script still checks whether the refresh machine is running by default so a cold deploy does
# not immediately re-warm right as a new build lands (pass FORCE=1 to deploy anyway).
#   scripts/fly-site-deploy.sh            # build locally with Docker (scripts/fly-build.sh), then deploy
#   REMOTE=1 scripts/fly-site-deploy.sh   # build on Fly's builders
#   FORCE=1 scripts/fly-site-deploy.sh    # deploy even while a refresh runs
# Staged secrets (fly secrets set --stage …) go out with this deploy.
set -euo pipefail
cd "$(dirname "$0")/.."
SITE_APP=${SITE_APP:-oldframemeta}
REFRESH_APP=${REFRESH_APP:-premodern-meta-refresh}

id=$(fly machines list -a "$REFRESH_APP" -q 2>/dev/null | awk 'NF && !id {id=$1} END{print id}')
state=$(fly machine status "$id" -a "$REFRESH_APP" 2>/dev/null | awk '/^State:/ && !s {s=$2} END{print s}')
if [ "$state" != "stopped" ] && [ -z "${FORCE:-}" ]; then
  echo "fly-site-deploy: the refresh machine is '${state:-unknown}', not stopped; deploy after it ends (or FORCE=1)." >&2
  exit 1
fi

cd web
if [ -n "${REMOTE:-}" ]; then
  fly deploy -a "$SITE_APP" --remote-only
else
  img=$(../scripts/fly-build.sh web)
  fly deploy -a "$SITE_APP" --image "$img"
fi

# The public pages, through Cloudflare: /api/health alone stayed 200 during past incidents.
sleep 20
failed=0
for p in / /archetypes /events; do
  out=$(curl -s -o /dev/null -w "%{http_code} %{time_total}s" "https://oldframemeta.com$p" || echo "000 0s")
  code=${out%% *}
  echo "fly-site-deploy: $p $out"
  if [ "$code" != "200" ]; then
    failed=1
  fi
done
if [ "$failed" -ne 0 ]; then
  echo "fly-site-deploy: one or more smoke checks failed" >&2
  exit 1
fi
