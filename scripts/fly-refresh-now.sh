#!/bin/bash
# Run the refresh job now, whatever the schedule says, and follow its logs.
#   scripts/fly-refresh-now.sh          # decks + prices
#   scripts/fly-refresh-now.sh prices   # price snapshot only
set -euo pipefail
APP=${REFRESH_APP:-premodern-meta-refresh}
mode=${1:-decks}
id=$(fly machines list -a "$APP" -q | awk 'NF && !id {id=$1} END{print id}')
if [ -z "$id" ]; then
  echo "fly-refresh-now: no machine found in $APP" >&2
  exit 1
fi
state=$(fly machine status "$id" -a "$APP" 2>/dev/null | awk '/^State:/ && !s {s=$2} END{print s}')
if [ "$state" = "started" ] && [ -z "${FORCE:-}" ]; then
  echo "fly-refresh-now: the refresh machine ($id) is already 'started'; wait for it to finish (or FORCE=1)." >&2
  exit 1
fi
fly machine update "$id" -a "$APP" --env "REFRESH_FORCE=$(date -u +%s)" --env "REFRESH_FORCE_MODE=$mode" --skip-start --yes
fly machine start "$id" -a "$APP"
echo "started; follow with: fly logs -a $APP"
