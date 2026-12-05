"""scripts/refresh.sh alerts: /start, the final ping with the run's warnings, /fail from the EXIT trap
with the log tail when the run stops early, the run logs on the volume, and nothing without
HEARTBEAT_URL; a deck run's steps in order. Runs the script with a stand-in for `python -m scraper`."""
import http.server
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "refresh.sh"

# `python -m scraper <command> [args...]` prints and succeeds, or exits 1 for the commands in FAKE_FAIL;
# any other python call (the pings, the backup) runs the real interpreter.
FAKE_PYTHON = f"""#!/bin/bash
if [ "$1" = -m ] && [ "$2" = scraper ]; then
  echo "fake scraper ${{*:3}}"
  case " ${{FAKE_FAIL:-}} " in *" $3 "*) echo "$3 broke"; exit 1;; esac
  exit 0
fi
exec {sys.executable} "$@"
"""


class Pings(http.server.BaseHTTPRequestHandler):
    got = []

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
        Pings.got.append((self.path, body))
        self.send_response(200)
        self.end_headers()

    def log_message(self, *args):
        pass


@unittest.skipUnless(shutil.which("bash") and shutil.which("tee"), "needs bash")
class RefreshAlerts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.HTTPServer(("127.0.0.1", 0), Pings)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        Pings.got = []
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = self.root / "data"
        self.data.mkdir()
        sqlite3.connect(self.data / "premodern.sqlite").close()
        bin_dir = self.root / "bin"
        bin_dir.mkdir()
        (bin_dir / "python").write_text(FAKE_PYTHON)
        (bin_dir / "python").chmod(0o755)
        self.env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}", "PREMODERN_DATA": str(self.data),
                    "DISK_LIMIT_PCT": "100", "HEARTBEAT_URL": f"http://127.0.0.1:{self.server.server_port}/hc/abc"}
        for k in ("REFRESH_FORCE", "RELINK_ALL", "REFRESH_MONTHS", "BUCKET_NAME", "META_BUCKET", "META_UPLOAD",
                  "PUBLIC_BUCKET_NAME", "PUBLIC_GITHUB_REPO", "GITHUB_TOKEN", "PUBLIC_EXPORT_UPLOAD"):
            self.env.pop(k, None)

    def run_script(self, mode="prices", drop=(), **env):
        """refresh.sh in `mode` (None: no argument, the scheduled form), with `env` added and the `drop` keys removed."""
        env = {k: v for k, v in {**self.env, **env}.items() if k not in drop}
        return subprocess.run(["bash", str(SCRIPT), *([mode] if mode else [])], cwd=self.root, env=env,
                              capture_output=True, text=True, timeout=120)

    def test_a_finished_run_pings_start_then_success_with_its_warnings(self):
        r = self.run_script(FAKE_FAIL="banlist")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual([p for p, _ in Pings.got], ["/hc/abc/start", "/hc/abc"])
        body = Pings.got[1][1]
        self.assertTrue(body.startswith("ok (prices"), body)
        self.assertIn("ban list: premodernmagic.com failed", body)
        logs = list((self.data / "logs").glob("run-*.log"))
        self.assertEqual(len(logs), 1)
        self.assertIn(f"fake scraper metasql --out {self.data}/meta", logs[0].read_text())

    def test_an_early_exit_pings_fail_with_the_log_tail(self):
        r = self.run_script(FAKE_FAIL="metasql")
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertEqual([p for p, _ in Pings.got], ["/hc/abc/start", "/hc/abc/fail"])
        body = Pings.got[1][1]
        self.assertIn("run failed (exit 1, mode prices)", body)
        self.assertIn("metasql broke", body)  # the last log lines
        self.assertIn("metasql failed", body)

    def test_metasql_uploads_when_bucket_is_set(self):
        r = self.run_script()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        metasql_lines = [line for line in r.stdout.splitlines() if line.startswith("fake scraper metasql")]
        self.assertEqual(metasql_lines, [f"fake scraper metasql --out {self.data}/meta"])

        r = self.run_script(BUCKET_NAME="ofm-meta")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        metasql_lines = [line for line in r.stdout.splitlines() if line.startswith("fake scraper metasql")]
        self.assertEqual(metasql_lines, [f"fake scraper metasql --out {self.data}/meta --upload"])

        r = self.run_script(META_BUCKET="ofm-meta")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        metasql_lines = [line for line in r.stdout.splitlines() if line.startswith("fake scraper metasql")]
        self.assertEqual(metasql_lines, [f"fake scraper metasql --out {self.data}/meta --upload"])

        r = self.run_script(META_UPLOAD="1")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        metasql_lines = [line for line in r.stdout.splitlines() if line.startswith("fake scraper metasql")]
        self.assertEqual(metasql_lines, [f"fake scraper metasql --out {self.data}/meta --upload"])

    def test_an_unfinished_run_pings_fail_once(self):
        r = self.run_script(FAKE_FAIL="tclists")
        self.assertEqual(r.returncode, 1)
        self.assertEqual([p for p, _ in Pings.got], ["/hc/abc/start", "/hc/abc/fail"])
        self.assertIn("Premodern tcdecks lists failed (1)", Pings.got[1][1])

    def test_without_heartbeat_url(self):
        r = self.run_script(drop=("HEARTBEAT_URL",), FAKE_FAIL="banlist")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(Pings.got, [])
        r = self.run_script(drop=("HEARTBEAT_URL",), FAKE_FAIL="prices")
        self.assertEqual(r.returncode, 1)
        self.assertEqual(Pings.got, [])

    def test_a_manual_mode_left_in_the_env_applies_once(self):
        # REFRESH_FORCE is single use (state/force): the same token at the next start is a scheduled run (auto).
        env = {"REFRESH_FORCE": "1234", "REFRESH_FORCE_MODE": "prices"}
        r = self.run_script(None, **env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("manual run requested", r.stdout)
        self.assertIn("mode: prices", r.stdout)
        for stamp in ("decks", "lookback", "prices"):
            (self.data / "state" / stamp).write_text(str(10**10))
        r = self.run_script(None, **env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertNotIn("manual run requested", r.stdout)
        self.assertIn("nothing due", r.stdout)

    def test_an_unknown_forced_mode_is_auto(self):
        # A mode refresh.sh no longer has (publish, from before saves applied live) or a typo: a scheduled run.
        for stamp in ("decks", "lookback", "prices"):
            (self.data / "state").mkdir(exist_ok=True)
            (self.data / "state" / stamp).write_text(str(10**10))
        r = self.run_script(None, REFRESH_FORCE="99", REFRESH_FORCE_MODE="publish")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("REFRESH_FORCE_MODE=publish is not a mode (auto, decks or prices): auto", r.stdout)
        self.assertIn("nothing due", r.stdout)
        self.assertNotIn("fake scraper", r.stdout)

    def test_a_deck_run_calls_each_step_in_order(self):
        r = self.run_script("decks")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        steps = [line.split()[2] for line in r.stdout.splitlines() if line.startswith("fake scraper ")]
        # The lookback is due (no stamp yet): `month` and `oldschool` run again for the older months.
        # Old School scrapes before `check` so freshness checks inspect the current run.
        self.assertEqual(steps, ["cards", "banlist", "month", "month", "seed-oldschool", "oldschool", "oldschool",
                                 "check", "summary", "seed-oslists", "oslists", "ostopdeck", "tclists", "metasql"])
        self.assertEqual([p for p, _ in Pings.got], ["/hc/abc/start", "/hc/abc"])
        self.assertTrue((self.data / "state" / "decks").exists())

    def test_cleans_orphaned_meta_tmp_and_frees_meta_sqlite_after_upload(self):
        meta = self.data / "meta"
        meta.mkdir()
        orphan = meta / ".premodern.sqlite.abc.tmp"
        orphan.write_text("partial")
        built = meta / "premodern.sqlite"
        built.write_text("db")
        # Local run (no upload): orphan tmp is cleaned, built sqlite stays.
        r = self.run_script()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertFalse(orphan.exists())
        self.assertTrue(built.exists())
        # Upload run: built sqlite files are removed after successful metasql --upload.
        r = self.run_script(BUCKET_NAME="ofm-meta")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertFalse(built.exists())

    def test_failed_snapshot_seed_exits_with_error(self):
        (self.data / "premodern.sqlite").unlink()
        r = self.run_script()
        self.assertEqual(r.returncode, 1)
        self.assertIn("snapshot seed failed", r.stdout + r.stderr)
        self.assertFalse((self.data / "premodern.sqlite").exists())
        self.assertFalse((self.data / "premodern.sqlite.tmp").exists())

    def test_failed_scrape_skips_backup_rotation(self):
        backups = self.data / "backups"
        backups.mkdir()
        existing = backups / "premodern-20260101-0000.sqlite.gz"
        existing.write_bytes(b"good-backup")
        r = self.run_script("decks", FAKE_FAIL="oldschool")
        self.assertEqual(r.returncode, 1)
        self.assertIn("skipping backup rotation", r.stdout)
        self.assertEqual([p.name for p in backups.glob("premodern-*.sqlite.gz")], [existing.name])

    def test_a_failed_seed_is_a_warning(self):
        r = self.run_script("decks", FAKE_FAIL="seed-oldschool seed-oslists")
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)  # an unfinished run
        self.assertIn("Old School seed failed", Pings.got[-1][1])
        self.assertIn("Old School lists seed failed", Pings.got[-1][1])
        self.assertIn("fake scraper oldschool", r.stdout, "the run goes on")

    def test_relink_all_runs_on_the_stores_months(self):
        r = self.run_script("prices", RELINK_ALL="links")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("relink all: fake scraper months", r.stdout)
        self.assertIn("fake scraper relink", r.stdout)

    def test_the_last_ten_run_logs_are_kept(self):
        logs = self.data / "logs"
        logs.mkdir()
        for i in range(12):
            f = logs / f"run-20260101-0000{i:02d}.log"
            f.write_text("old")
            os.utime(f, (1_000_000 + i, 1_000_000 + i))
        self.assertEqual(self.run_script().returncode, 0)
        kept = sorted(p.name for p in logs.glob("run-*.log"))
        self.assertEqual(len(kept), 10)
        self.assertNotIn("run-20260101-000000.log", kept)

    def test_public_export_runs_only_on_decks_when_configured_and_warns_on_failure(self):
        # Prices run skips public-export even when PUBLIC_BUCKET_NAME is configured.
        r = self.run_script("prices", PUBLIC_BUCKET_NAME="ofm-public")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertNotIn("fake scraper public-export", r.stdout)

        # Decks run invokes public-export after metasql when PUBLIC_BUCKET_NAME is set.
        r = self.run_script("decks", BUCKET_NAME="ofm-meta", PUBLIC_BUCKET_NAME="ofm-public")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        steps = [line.split()[2] for line in r.stdout.splitlines() if line.startswith("fake scraper ")]
        self.assertEqual(steps[-2:], ["metasql", "public-export"])
        self.assertIn(f"fake scraper public-export --meta-dir {self.data}/meta --upload", r.stdout)

        # Public export failure logs a warning without failing the site refresh.
        Pings.got = []
        r = self.run_script("decks", PUBLIC_GITHUB_REPO="feleir/oldframemeta", GITHUB_TOKEN="tok", FAKE_FAIL="public-export")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual([p for p, _ in Pings.got], ["/hc/abc/start", "/hc/abc"])
        self.assertIn("public dataset export failed", Pings.got[1][1])


if __name__ == "__main__":
    unittest.main()
