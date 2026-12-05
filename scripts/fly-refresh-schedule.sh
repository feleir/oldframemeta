#!/bin/bash
# Change how often the refresh job runs. The machine starts daily; these set what is due.
#   scripts/fly-refresh-schedule.sh --decks-days 7 --prices-days 1   # the defaults: decks weekly, prices daily
#   scripts/fly-refresh-schedule.sh --prices-days 7            # weekly price snapshots only
#   scripts/fly-refresh-schedule.sh --months "2026-10 2026-09" # fixed months (default: current + previous)
#   scripts/fly-refresh-schedule.sh --budget 180               # minutes for card-list downloads
#   scripts/fly-refresh-schedule.sh --schedule weekly          # machine start interval (hourly|daily|weekly|monthly)
#   scripts/fly-refresh-schedule.sh --show
# The heartbeat URL is a secret, not an env var: fly secrets set HEARTBEAT_URL=… -a premodern-meta-refresh
set -euo pipefail
APP=${REFRESH_APP:-premodern-meta-refresh}
id=$(fly machines list -a "$APP" -q | awk 'NF{print $1; exit}')
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --decks-days) args+=(--env "REFRESH_EVERY_DAYS=$2"); shift 2 ;;
    --prices-days) args+=(--env "PRICES_EVERY_DAYS=$2"); shift 2 ;;
    --months) args+=(--env "REFRESH_MONTHS=$2"); shift 2 ;;
    --budget) args+=(--env "REFRESH_BUDGET_MINUTES=$2"); shift 2 ;;
    --schedule) args+=(--schedule "$2"); shift 2 ;;
    --show) fly machine status "$id" -a "$APP" -d | grep -E '"(schedule|REFRESH_[A-Z_]+|PRICES_[A-Z_]+)"' ; exit 0 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
[ ${#args[@]} -gt 0 ] || { echo "nothing to change (see --help in the script header)"; exit 2; }
fly machine update "$id" -a "$APP" "${args[@]}" --skip-start --yes
