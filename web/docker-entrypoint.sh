#!/bin/sh
# The site's entrypoint (web/Dockerfile). A Fly volume is mounted owned by root, so the volume directories are
# prepared here and given to the app user `node`:
#   - PAGE_CACHE_DIR (the page cache on disk, lib/page-disk.ts), mode 0700 (only `node` can read kept pages);
#     if preparing it fails, it only warns and the site keeps pages in memory.
#   - META_DIR (the synced SQLite serving databases, lib/db.ts and lib/meta-sync.ts; default /data/meta).
# Then the server runs as `node`, never as root, through BusyBox's su (it replaces itself with the command: no
# root process stays; -p keeps the environment).
set -u
if [ "$(id -u)" = 0 ]; then
  node_uid=$(id -u node)
  if [ -n "${PAGE_CACHE_DIR:-}" ]; then
    if ! { mkdir -p "$PAGE_CACHE_DIR" && { [ "$(stat -c %u "$PAGE_CACHE_DIR")" = "$node_uid" ] || chown -R node:node "$PAGE_CACHE_DIR"; } && chmod 700 "$PAGE_CACHE_DIR"; }; then
      echo "entrypoint: PAGE_CACHE_DIR $PAGE_CACHE_DIR could not be prepared; the page cache stays in memory" >&2
    fi
  fi
  META_DIR="${META_DIR:-/data/meta}"
  if ! { mkdir -p "$META_DIR" && { [ "$(stat -c %u "$META_DIR")" = "$node_uid" ] || chown -R node:node "$META_DIR"; }; }; then
    echo "entrypoint: META_DIR $META_DIR could not be prepared" >&2
  fi
  # `--` ends su's options, so the command's own (node -e …) are not read as su's.
  exec su -p -s /bin/sh -c 'exec "$0" "$@"' -- node "$@"
fi
exec "$@"
