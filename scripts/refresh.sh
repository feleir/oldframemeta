#!/bin/bash
# Refresh job (scheduled Fly machine, app premodern-meta-refresh). The machine starts once a
# day (Fly schedules are interval buckets: hourly/daily/weekly/monthly, no exact time); this
# script decides what is due:
#
#   decks:  every REFRESH_EVERY_DAYS days (3 on Fly since 20 Nov 2026, default 7): Cardmarket prices + Scryfall cards,
#           then the decks and card lists of REFRESH_MONTHS (tcdecks, MTGTop8 and the mtgo.com
#           Challenges with their match records: `month` runs `mtgo` too, and `topdeck` (TopDeck.gg paper events,
#           standings and pairings; needs the TOPDECK_API_KEY secret, else skipped); default: current and previous
#           month) within REFRESH_BUDGET_MINUTES (default 120), report, summary.
#   both:   then the Premodern lists MTGTop8 lacks, from tcdecks' deck pages (TCLISTS_BUDGET_MINUTES).
#   prices: every PRICES_EVERY_DAYS days (default 1): today's Cardmarket price guide only
#           (python -m scraper prices: one file, no Scryfall bulk), the daily snapshot behind the
#           card pages' price charts. USD prices (Scryfall bulk) come with the weekly deck run.
#   every run: the official ban list from premodernmagic.com (python -m scraper banlist; never fails the run).
#
# Late uploads: some tcdecks events go up more than two months after they were played, when the
# current + previous month window has moved past them. Every LOOKBACK_EVERY_DAYS days (default 28)
# a deck run also re-reads the LOOKBACK_MONTHS (default 6, counting the current one) months before
# that window, bypassing the page cache (Premodern and Old School). Not with REFRESH_MONTHS set.
#
# After a deck refresh, `python -m scraper check` fails the run when a month has no decks or under
# 30% of its usual count from a source (a month still filling up is held to its elapsed share), or
# when a source's newest event is too old: the parsers return nothing, not an error, when a site
# changes its markup, and this is how that shows up.
#
# Whatever ran is built into read-only serving SQLite databases (python -m scraper metasql --out $DATA/meta,
# plus --upload to Tigris S3 when META_UPLOAD=1 or BUCKET_NAME / META_BUCKET is set; see scraper/metasql.py).
# The SQLite working store is the source of everything, so it is what gets backed up: a gzipped copy in
# /data/backups after every run (last BACKUPS_KEEP kept, default 2); restore = gunzip + metasql. A run that
# fails or stops at its time budget doesn't update its stamp, so the next daily start retries/continues.
#
# Heartbeat: when HEARTBEAT_URL is set (fly secrets set HEARTBEAT_URL=… -a premodern-meta-refresh,
# a healthchecks.io check with a 7-day period), a run that has something to do pings <url>/start, then
# at the end the bare URL when it finished, with the non-fatal warnings of the run (ban list,
# Old School TopDeck.gg, budgets, WARNING lines) as the body. An unfinished run (time budget, a failed
# month, an empty source) or a volume above DISK_LIMIT_PCT pings <url>/fail with the reasons; a run
# that stops early (cards or metasql failing: exit 1, or a signal) pings <url>/fail from the EXIT trap
# with the last 50 log lines. A day with nothing due sends nothing (a /start would have to be
# followed by a success ping). Without HEARTBEAT_URL nothing is sent. The site's footer shows the
# same thing to readers: a "data last loaded N days ago" banner after 2 × REFRESH_EVERY_DAYS.
#
# Run log: each run with something to do is also written to $DATA/logs/run-<UTC date-time>.log (the
# last RUN_LOGS_KEEP, default 10, are kept), for a look after `fly logs` has rotated.
#
# Manual run: scripts/fly-refresh-now.sh (sets REFRESH_FORCE to a new token; a token is used once).
# REFRESH_FORCE_MODE is read only together with a token not seen before (state/force), so the mode a manual run
# leaves in the machine's env never applies to the next scheduled start: that start sees the same token, which is
# no longer new, and decides by the stamps (auto).
# Usage inside the machine: refresh.sh [auto|decks|prices]   (default auto)
set -uo pipefail

DATA=${PREMODERN_DATA:-/data}
# On Fly the /data volume mounts owned by root; hand it to the non-root `app` user (Dockerfile.refresh)
# once (skipping recursive chown when already owned by `app`) and re-exec as `app`.
if [ "$(id -u)" = 0 ] && id -u app >/dev/null 2>&1; then
  app_uid=$(id -u app)
  app_gid=$(id -g app)
  mkdir -p "$DATA"
  [ "$(stat -c %u "$DATA")" = "$app_uid" ] || chown -R app:app "$DATA"
  if command -v setpriv >/dev/null 2>&1; then
    exec setpriv --reuid="$app_uid" --regid="$app_gid" --clear-groups "$0" "$@"
  fi
  exec su -p -s /bin/bash -c 'exec "$0" "$@"' app -- "$0" "$@"
fi
STATE=$DATA/state
BACKUPS=$DATA/backups
mkdir -p "$STATE" "$BACKUPS"
# Room on the 2 GB volume before anything writes (15 Nov 2026: the volume filled up with cached
# pages from the tcdecks list backfill and every run failed at its first write). Cached pages are
# only reused while their file exists (scraper/fetch.py) and deck pages are never read again once
# their list is stored, so pages older than RAW_KEEP_DAYS (default 3: the backfill fetched ~12k pages in a week) go; BACKUPS_KEEP (default 2)
# backups are kept below.
find "$DATA/raw" -type f -name '*.raw' -mtime +"${RAW_KEEP_DAYS:-3}" -delete 2>/dev/null
ls -t "$BACKUPS"/premodern-*.sqlite.gz 2>/dev/null | tail -n +"$(( ${BACKUPS_KEEP:-2} + 1 ))" | xargs -r rm -f
rm -f "$DATA/backup.sqlite" "$BACKUPS"/*.tmp "$DATA/meta"/.*.tmp
cd /app

log() { echo "[refresh $(date -u +%FT%TZ)] $*"; }
# A logged problem that does not fail the run: it goes in the heartbeat body.
warnings=()
warn() { log "$*"; warnings+=("$*"); }
# ping [start|fail] [body]: healthchecks.io (bare URL = success). Never fails the run; nothing without
# HEARTBEAT_URL. Python's urllib, as curl is not in the image (Dockerfile.refresh). A long body
# keeps its start and its last 8 kB (healthchecks.io stores up to 100 kB).
ping() {
  [ -n "${HEARTBEAT_URL:-}" ] || return 0
  python -c "
import sys, urllib.request
b = sys.argv[2].encode()
b = b if len(b) <= 10000 else b[:2000] + b'\n...\n' + b[-8000:]
try:
    urllib.request.urlopen(urllib.request.Request(sys.argv[1], data=b), timeout=30)
except Exception as e:
    sys.exit(f'heartbeat: {e}')" \
    "${HEARTBEAT_URL%/}${1:+/$1}" "${2:-}" && log "heartbeat sent${1:+ ($1)}" || log "heartbeat failed${1:+ ($1)}"
}
# The run's warnings and the WARNING lines the scraper printed, one per line.
warnings_text() {
  local w
  for w in ${warnings[@]+"${warnings[@]}"}; do echo "- $w"; done
  [ -n "${run_log:-}" ] && grep -E 'WARNING' "$run_log" 2>/dev/null | grep -v '^\[refresh' | sed 's/^/- /'
}
now=$(date -u +%s)
# A daily schedule drifts a little; count a run as due up to 6 hours early.
due() { # due <stamp> <days>
  local last=0
  [ -f "$STATE/$1" ] && last=$(cat "$STATE/$1")
  [ $((now - last)) -ge $(($2 * 86400 - 6 * 3600)) ]
}

mode=${1:-auto}
if [ -n "${REFRESH_FORCE:-}" ] && [ "$REFRESH_FORCE" != "$(cat "$STATE/force" 2>/dev/null)" ]; then
  echo "$REFRESH_FORCE" > "$STATE/force"
  log "manual run requested (REFRESH_FORCE=$REFRESH_FORCE)"
  mode=${REFRESH_FORCE_MODE:-decks}
  case "$mode" in
    auto|decks|prices) ;;
    *) log "REFRESH_FORCE_MODE=$mode is not a mode (auto, decks or prices): auto"; mode=auto ;;
  esac
fi
if [ "$mode" = auto ]; then
  if due decks "${REFRESH_EVERY_DAYS:-7}"; then mode=decks
  elif due prices "${PRICES_EVERY_DAYS:-1}"; then mode=prices
  else
    log "nothing due (decks every ${REFRESH_EVERY_DAYS:-7} d, prices every ${PRICES_EVERY_DAYS:-1} d)"
    exit 0
  fi
fi

# From here on the run has work to do: keep its log on the volume (stdout still goes to fly logs),
# ping /start, and ping /fail from the EXIT trap if it ends non-zero before the final ping.
LOGS=$DATA/logs
mkdir -p "$LOGS"
run_log=$LOGS/run-$(date -u +%Y%m%d-%H%M%S).log
ls -t "$LOGS"/run-*.log 2>/dev/null | tail -n +"${RUN_LOGS_KEEP:-10}" | xargs -r rm -f  # room for this one
exec 3>&1 4>&2
exec > >(tee -a "$run_log") 2>&1
tee_pid=$!
pinged=""
on_exit() {
  local rc=$?
  trap - EXIT
  # Back to the original stdout/stderr, and give tee a moment to write the last lines.
  exec 1>&3 2>&4
  for _ in $(seq 50); do kill -0 "$tee_pid" 2>/dev/null || break; sleep 0.1; done
  if [ "$rc" -ne 0 ] && [ -z "$pinged" ]; then
    { echo "run failed (exit $rc, mode $mode)"; warnings_text; echo "--- last 50 log lines"; tail -n 50 "$run_log"; } > "$run_log.fail"
    ping fail "$(cat "$run_log.fail")" 2>&1 | tee -a "$run_log"
    rm -f "$run_log.fail"
  fi
  exit "$rc"
}
trap on_exit EXIT
trap 'log "stopped by SIGTERM"; exit 143' TERM
trap 'log "stopped by SIGINT"; exit 130' INT
log "mode: $mode (log: $run_log)"
ping start "$mode"

# Exit codes of `python -m scraper` (scraper/__main__.py): 0 EXIT_OK, 1 EXIT_PROBLEM,
# 3 EXIT_BUDGET (--budget-minutes stopped the downloads; the next run continues).

if [ ! -f "$DATA/premodern.sqlite" ]; then
  snap=${SNAPSHOT_PATH:-snapshots/premodern.sqlite.gz}
  log "seeding $DATA/premodern.sqlite from snapshot ($snap)"
  if [ ! -f "$snap" ] || ! gunzip -c "$snap" > "$DATA/premodern.sqlite.tmp" \
       || ! mv "$DATA/premodern.sqlite.tmp" "$DATA/premodern.sqlite"; then
    rm -f "$DATA/premodern.sqlite.tmp"
    log "snapshot seed failed ($snap) — restore $DATA/premodern.sqlite from a volume snapshot or backup"
    exit 1
  fi
fi

if [ "$mode" = prices ]; then
  python -m scraper prices || { log "prices failed"; exit 1; }
else
  python -m scraper cards || { log "cards failed"; exit 1; }
fi
# The official ban list (premodernmagic.com, scraper/banlist.py), after Scryfall's cards so it can correct
# their Premodern legality. The site being down or answering oddly keeps the stored list: logged, and
# `scraper check` warns once the stored list is over two weeks old, but the run goes on.
python -m scraper banlist || warn "ban list: premodernmagic.com failed; kept the stored list (see above)"
# RELINK_ALL=1 (a one-off run: fly machine run … --env RELINK_ALL=1, or set it and start the machine)
# re-links and re-classifies every month in the store with the current code (scraper report: the
# event-first linker, duplicate listings, the copies of mtgo.com Challenges, catch-all labels by their cards). Routine runs only rewrite
# the months they scrape, so older months keep the links of the code that made them until this runs.
if [ -n "${RELINK_ALL:-}" ]; then
  # Every month from the store's first event to now, oldest first (mtgo and topdeck fetch in that order).
  all_months=$(python -m scraper months --since-first-event)
  log "relink all: $all_months"
  # mtgo.com Challenges for every month too (a routine run fetches only the current and previous one);
  # a month mtgo.com serves empty is skipped with a warning (scraper/mtgo.py EmptyMonth).
  # RELINK_ALL=links skips both backfills (they are in the store already) and only re-links.
  if [ "$RELINK_ALL" != links ]; then
    python -m scraper mtgo $all_months || { log "relink: mtgo backfill failed"; exit 1; }
    # TopDeck.gg paper events too, when TOPDECK_API_KEY is set (without it the command logs a skip).
    python -m scraper topdeck $all_months || { log "relink: topdeck backfill failed"; exit 1; }
  fi
  # Every month linked first, then one classification for all (scraper relink).
  python -m scraper relink $all_months || { log "relink failed"; exit 1; }
fi
# Keep only the newest Scryfall bulk file (one is ~100 MB).
ls -t "$DATA"/bulk/*.gz 2>/dev/null | tail -n +2 | xargs -r rm -f

finished=1
scrape_failed=0
if [ "$mode" = decks ]; then
  months=${REFRESH_MONTHS:-"$(date -u +%Y-%m) $(date -u -d "$(date -u +%Y-%m-01) -1 day" +%Y-%m)"}
  log "months: $months"
  python -m scraper month $months --budget-minutes "${REFRESH_BUDGET_MINUTES:-120}"
  rc=$?
  if [ $rc -eq 3 ]; then finished=0; warn "time budget used; the next start continues"  # EXIT_BUDGET
  elif [ $rc -ne 0 ]; then warn "month failed ($rc)"; finished=0; scrape_failed=1; fi
  lookback="" lookback_ok=0
  if [ -z "${REFRESH_MONTHS:-}" ] && due lookback "${LOOKBACK_EVERY_DAYS:-28}"; then
    first=$(date -u +%Y-%m-01)
    for i in $(seq 2 $(( ${LOOKBACK_MONTHS:-6} - 1 ))); do lookback="$lookback $(date -u -d "$first -$i month" +%Y-%m)"; done
  fi
  if [ -n "$lookback" ]; then
    log "lookback for late uploads:$lookback"
    lookback_ok=1
    python -m scraper month $lookback --refresh --budget-minutes "${LOOKBACK_BUDGET_MINUTES:-60}"
    rc=$?
    if [ $rc -eq 3 ]; then lookback_ok=0; warn "lookback: time budget used; the next deck run repeats it"
    elif [ $rc -ne 0 ]; then lookback_ok=0; finished=0; scrape_failed=1; warn "lookback failed ($rc)"; fi
  fi
  # Old School (tcdecks): seed the history once from the snapshot (only when the store has no os_events), then
  # the same months, before `scraper check` so freshness checks inspect the current run.
  python -m scraper seed-oldschool || { warn "Old School seed failed"; finished=0; scrape_failed=1; }
  python -m scraper oldschool $months || { warn "oldschool failed"; finished=0; scrape_failed=1; }
  if [ -n "$lookback" ]; then
    python -m scraper oldschool $lookback --refresh || { warn "oldschool lookback failed"; finished=0; scrape_failed=1; lookback_ok=0; }
  fi
  # 0 decks or a thin month from a source that usually has > 100, or a stale newest event = a broken
  # parser or a stuck scrape, not a quiet month (scraper/check.py).
  python -m scraper check $months $lookback || { warn "deck check failed: missing or thin decks from a source; see above"; finished=0; }
  python -m scraper summary || true
  # Old School deck lists (tcdecks deck pages, scraper/oslists.py): load the backfilled lists once
  # from the seed (matched by tcdecks deck id), then fetch only decks without a list yet. A run
  # that hits its budget continues at the next start.
  python -m scraper seed-oslists || { warn "Old School lists seed failed"; finished=0; }
  python -m scraper oslists --budget-minutes "${OSLISTS_BUDGET_MINUTES:-30}"
  rc=$?
  if [ $rc -eq 3 ]; then finished=0; warn "Old School lists: time budget used; the next start continues"
  elif [ $rc -ne 0 ]; then finished=0; warn "Old School lists failed ($rc)"; fi
  # Old School paper events from TopDeck.gg (scraper/ostopdeck.py): one request for everything since
  # 2025 (a few events a month), after the tcdecks lists its archetype matching compares against.
  # Without TOPDECK_API_KEY a logged skip; a failure is logged and the run goes on.
  python -m scraper ostopdeck --since 2025-01 || warn "Old School TopDeck.gg import failed"
fi

# Premodern lists MTGTop8 has no copy of, from tcdecks' deck pages (scraper/tclists.py; owner decision
# 6 Nov 2026), newest first, on every run within TCLISTS_BUDGET_MINUTES (default 60, ~1,400 decks):
# the backlog (~12k decks) clears in about nine daily runs, then each run takes the new decks only.
# Stopping at the budget is the normal end while there is a backlog, not a failure.
python -m scraper tclists --budget-minutes "${TCLISTS_BUDGET_MINUTES:-60}"
rc=$?
if [ $rc -eq 3 ]; then warn "Premodern tcdecks lists: time budget used; the next run continues"
elif [ $rc -ne 0 ]; then finished=0; warn "Premodern tcdecks lists failed ($rc)"; fi

# Build the read-only serving SQLite databases (premodern.sqlite, oldschool.sqlite) and upload
# them + latest.json to Tigris S3 when META_UPLOAD=1 or BUCKET_NAME / META_BUCKET is configured.
metasql_args=(--out "$DATA/meta")
meta_uploaded=0
if [ "${META_UPLOAD:-}" = 1 ] || { [ "${META_UPLOAD:-}" != 0 ] && [ -n "${BUCKET_NAME:-${META_BUCKET:-}}" ]; }; then
  metasql_args+=(--upload)
  meta_uploaded=1
fi
python -m scraper metasql "${metasql_args[@]}" || { log "metasql failed"; exit 1; }
# Optional sanitized public dataset export (scraper/public_export.py): runs on `decks` runs when a
# public publishing target (PUBLIC_BUCKET_NAME or PUBLIC_GITHUB_REPO + GITHUB_TOKEN) is configured,
# before removing the freshly built serving SQLite files below. A failure logs a warning only.
if [ "$mode" = decks ] && { [ "${PUBLIC_EXPORT_UPLOAD:-}" = 1 ] || [ -n "${PUBLIC_BUCKET_NAME:-}" ] || { [ -n "${PUBLIC_GITHUB_REPO:-}" ] && [ -n "${GITHUB_TOKEN:-}" ]; }; }; then
  python -m scraper public-export --meta-dir "$DATA/meta" --upload || warn "public dataset export failed"
fi
if [ "$meta_uploaded" = 1 ]; then
  rm -f "$DATA/meta"/*.sqlite
fi

if [ "$scrape_failed" = 0 ] && [ "$finished" = 1 ]; then
  file="$BACKUPS/premodern-$(date -u +%Y%m%d-%H%M).sqlite.gz"
  if python -c "import sqlite3,sys; s=sqlite3.connect(sys.argv[1]); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close()" \
       "$DATA/premodern.sqlite" "$DATA/backup.sqlite" && gzip -c "$DATA/backup.sqlite" > "$file.tmp" && mv "$file.tmp" "$file"; then
    ls -t "$BACKUPS"/premodern-*.sqlite.gz | tail -n +"$(( ${BACKUPS_KEEP:-2} + 1 ))" | xargs -r rm -f
    log "backup $file ($(du -h "$file" | cut -f1))"
  else
    warn "backup failed"
  fi
  rm -f "$DATA/backup.sqlite" "$file.tmp"
else
  log "skipping backup rotation (scrape_failed=$scrape_failed, finished=$finished)"
fi

echo "$now" > "$STATE/prices"
[ "$mode" = decks ] && [ $finished = 1 ] && echo "$now" > "$STATE/decks"
[ "$mode" = decks ] && [ "${lookback_ok:-0}" = 1 ] && echo "$now" > "$STATE/lookback"
df -h "$DATA" | tail -1
# The volume holds the SQLite store, the raw page cache and BACKUPS_KEEP (2) backups; the page cache grows
# every week. Above DISK_LIMIT_PCT (default 80) the run reports failure so the owner is alerted
# while there is still room.
disk_pct=$(python -c "import shutil, sys; u = shutil.disk_usage(sys.argv[1]); print(round(100 * u.used / u.total))" "$DATA")
disk_problem=""
[ "$disk_pct" -gt "${DISK_LIMIT_PCT:-80}" ] && disk_problem="refresh volume ${disk_pct}% full (limit ${DISK_LIMIT_PCT:-80}%)" && log "$disk_problem"
# healthchecks.io: the bare URL marks success, /fail failure; the body has the reason and the run's warnings.
if [ $finished = 1 ] && [ -z "$disk_problem" ]; then result=""; body="ok ($mode, disk ${disk_pct}%)"
else result=fail; body="${disk_problem:-run did not finish ($mode)}"; fi
w=$(warnings_text)
[ -n "$w" ] && body="$body
warnings:
$w"
log "heartbeat: ${body%%$'\n'*}${w:+ (+ warnings)}"
ping "$result" "$body"
pinged=1
log "done ($mode)"
[ $finished = 1 ]
