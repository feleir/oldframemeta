"""The page cache (scraper/fetch.py): one file per answer under RAW_DIR/<host>/<sha1 of the key>.<raw|json> and a line
in index.jsonl, read back instead of a second request."""
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from scraper import check, fetch


class Cache(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.raw = Path(tmp.name)
        patch = mock.patch.object(fetch, "RAW_DIR", self.raw)
        patch.start()
        self.addCleanup(patch.stop)
        self.f = fetch.Fetcher(verbose=False)
        self.f._wait = lambda *a, **k: None

    def index(self):
        return [json.loads(line) for line in (self.raw / "index.jsonl").read_text().splitlines()]

    def test_a_page_is_cached_as_raw_bytes(self):
        resp = mock.Mock(status_code=200, content=b"<html>caf\xc3\xa9</html>")
        with mock.patch.object(self.f.session, "request", return_value=resp) as req:
            self.assertEqual(self.f.get_bytes("https://example.org/a?b=1"), resp.content)
            self.assertEqual(self.f.get_bytes("https://example.org/a?b=1"), resp.content)
        self.assertEqual(req.call_count, 1)
        key = "GET https://example.org/a?b=1"
        path = self.raw / "example.org" / f"{hashlib.sha1(key.encode()).hexdigest()}.raw"
        self.assertEqual(path.read_bytes(), resp.content)
        [line] = self.index()
        self.assertEqual((line["key"], line["file"]), (key, str(path.relative_to(self.raw))))

    def test_an_api_answer_is_cached_as_compact_json(self):
        resp = mock.Mock(status_code=200)
        resp.json.return_value = [{"name": "Café", "n": 1}]
        with mock.patch.object(self.f.session, "request", return_value=resp) as req:
            got = self.f.post_json("https://api.example.org/v2/x", {"b": 2, "a": 1}, headers={"Authorization": "K"})
            again = self.f.post_json("https://api.example.org/v2/x", {"a": 1, "b": 2})
        self.assertEqual(req.call_count, 1)
        self.assertEqual(got, again)
        key = 'POST https://api.example.org/v2/x {"a":1,"b":2}'
        path = self.raw / "api.example.org" / f"{hashlib.sha1(key.encode()).hexdigest()}.json"
        self.assertEqual(path.read_bytes(), b'[{"name":"Caf\\u00e9","n":1}]')
        self.assertEqual([line["key"] for line in self.index()], [key])


class TopdeckSkipped(unittest.TestCase):
    def test_skipped_without_the_api_key(self):
        for value, skipped in (("", True), ("KEY", False)):
            with mock.patch.dict(os.environ, {"TOPDECK_API_KEY": value}):
                self.assertEqual(check.skipped("topdeck"), skipped, value)
                self.assertFalse(check.skipped("tcdecks"))


if __name__ == "__main__":
    unittest.main()
