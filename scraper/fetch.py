"""Polite HTTP fetching with an on-disk cache of every raw response.

Every page is stored under data/raw/<host>/<sha1>.<ext> with an index line in
data/raw/index.jsonl, so parsers can be re-run without hitting the sites again.
"""
import hashlib
import json
import os
import time
from pathlib import Path
from urllib.parse import urlencode, urlsplit

import requests

USER_AGENT = "OldFrameMeta/0.1 (+https://github.com/feleir/oldframemeta)"
MIN_INTERVAL = 2.5  # seconds between requests to the same host
RETRY_WAITS = (10, 30, 90)  # seconds to back off after a dropped connection or 429/5xx

# PREMODERN_DATA moves the data directory (the refresh job on Fly uses its volume, /data).
DATA_DIR = Path(os.environ.get("PREMODERN_DATA") or Path(__file__).resolve().parent.parent / "data")
RAW_DIR = DATA_DIR / "raw"


class Fetcher:
    def __init__(self, refresh=False, verbose=True):
        self.refresh = refresh
        self.verbose = verbose
        self.session = requests.Session()
        self.session.headers.update({
            "User-Agent": USER_AGENT,
            "Accept": "text/html,text/plain,application/json;q=0.9,*/*;q=0.8",
            "Accept-Language": "en;q=0.9",
        })
        self._last = {}
        self.requests_made = 0
        RAW_DIR.mkdir(parents=True, exist_ok=True)

    def _path(self, method, url, data):
        key = method + " " + url + ("?" + urlencode(sorted(data.items())) if data else "")
        digest = hashlib.sha1(key.encode()).hexdigest()
        return RAW_DIR / urlsplit(url).hostname / f"{digest}.raw", key

    def _wait(self, host, interval=MIN_INTERVAL):
        elapsed = time.monotonic() - self._last.get(host, 0)
        if elapsed < interval:
            time.sleep(interval - elapsed)
        self._last[host] = time.monotonic()

    def get_bytes(self, url, data=None, cache=True, refresh=False):
        """GET (or POST when `data` is given) and return the body bytes.

        `refresh` skips the cached copy but still stores the new one.
        """
        method = "POST" if data else "GET"
        path, key = self._path(method, url, data)
        if cache and not (self.refresh or refresh) and path.exists():
            return path.read_bytes()
        host = urlsplit(url).hostname
        self._wait(host)
        if self.verbose:
            print(f"  fetch {key[:140]}")
        resp = self._request(method, url, data)
        body = resp.content
        if cache:
            self._cache_put(path, key, body)
        return body

    @staticmethod
    def _cache_put(path, key, data):
        """Store `data` (bytes) at the cache `path` and log it with its `key` in RAW_DIR/index.jsonl: the one cache write
        (get_bytes: .raw, post_json: .json)."""
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        with open(RAW_DIR / "index.jsonl", "a") as f:
            f.write(json.dumps({"key": key, "file": str(path.relative_to(RAW_DIR)),
                                "fetched": time.strftime("%Y-%m-%dT%H:%M:%S")}) + "\n")

    def post_json(self, url, body, headers=None, refresh=False, transform=None, interval=MIN_INTERVAL):
        """POST `body` as JSON and return the parsed answer, cached under the URL and the body.

        `headers` (an API key) go with the request only: they are never part of the cache key, the
        cached file or the log. `transform(answer)` is applied before the answer is cached and returned,
        so the cache holds only what it keeps (scraper/topdeck.py drops player ids there). `interval`:
        seconds between requests to the host (an API's rate limit).
        """
        payload = json.dumps(body, sort_keys=True, separators=(",", ":"))
        key = "POST " + url + " " + payload
        path = RAW_DIR / urlsplit(url).hostname / f"{hashlib.sha1(key.encode()).hexdigest()}.json"
        if not (self.refresh or refresh) and path.exists():
            return json.loads(path.read_bytes())
        self._wait(urlsplit(url).hostname, interval)
        if self.verbose:
            print(f"  fetch {key[:140]}")
        resp = self._request("POST", url, None, json_body=body, headers=headers, timeout=180)
        answer = resp.json()
        if transform is not None:
            answer = transform(answer)
        # ASCII (json.dumps escapes the rest): the same bytes write_text wrote.
        self._cache_put(path, key, json.dumps(answer, separators=(",", ":")).encode("ascii"))
        return answer

    def _request(self, method, url, data, json_body=None, headers=None, timeout=60):
        """One request, retried with backoff on connection errors, 429 and 5xx."""
        for attempt, wait in enumerate((*RETRY_WAITS, None)):
            try:
                resp = self.session.request(method, url, data=data, json=json_body, headers=headers, timeout=timeout)
                self.requests_made += 1
                if resp.status_code != 429 and resp.status_code < 500:
                    resp.raise_for_status()
                    return resp
                if wait is None:
                    resp.raise_for_status()
                retry_after = resp.headers.get("Retry-After", "")
                wait = max(wait, int(retry_after)) if retry_after.isdigit() else wait
                reason = f"HTTP {resp.status_code}"
            except (requests.ConnectionError, requests.Timeout) as e:
                if wait is None:
                    raise
                reason = type(e).__name__
            print(f"  {reason} on {url}; retry {attempt + 1} in {wait}s")
            time.sleep(wait)

    def get_text(self, url, data=None, encoding="utf-8", cache=True, refresh=False):
        return self.get_bytes(url, data, cache, refresh).decode(encoding, errors="replace")

    def download(self, url, dest, max_seconds=900, attempts=3):
        """Stream a large file (bulk data) straight to `dest`, no cache index.

        The timeout of a request applies to each read, so a connection that trickles never ends: a
        download taking longer than `max_seconds` is dropped and started again (17 Nov 2026: a refresh
        hung 30 minutes on Scryfall's bulk file)."""
        host = urlsplit(url).hostname
        dest.parent.mkdir(parents=True, exist_ok=True)
        for attempt in range(1, attempts + 1):
            self._wait(host)
            if self.verbose:
                print(f"  download {url}" + (f" (attempt {attempt})" if attempt > 1 else ""), flush=True)
            started = time.monotonic()
            try:
                with self.session.get(url, stream=True, timeout=120) as resp:
                    resp.raise_for_status()
                    with open(dest, "wb") as f:
                        for chunk in resp.iter_content(1 << 20):
                            f.write(chunk)
                            if time.monotonic() - started > max_seconds:
                                raise requests.Timeout(f"download over {max_seconds} s")
                self.requests_made += 1
                return dest
            except (requests.ConnectionError, requests.Timeout) as e:
                dest.unlink(missing_ok=True)
                if attempt == attempts:
                    raise
                print(f"  {type(e).__name__} on {url} ({e}); retry {attempt} in 30s", flush=True)
                time.sleep(30)
