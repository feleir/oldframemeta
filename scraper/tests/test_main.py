"""The command line (scraper/__main__.py): `month` and `report` link month by month, then classify the whole store
once and write each report; the exit codes scripts/refresh.sh branches on; the refresh job's store steps (seeds, the
store's months)."""
import contextlib
import gzip
import io
import sqlite3
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

from scraper import __main__ as cli


def run_cli(*argv):
    """main() with `argv`, no store or network (db.connect and the fetcher mocked), quiet."""
    with mock.patch.object(sys, "argv", ["scraper", *argv]), mock.patch.object(cli.db, "connect"), \
            mock.patch.object(cli, "Fetcher"), mock.patch("builtins.print"):
        return cli.main()


class MonthCommand(unittest.TestCase):
    def run_cli(self, *argv, lists_done=True):
        calls = []
        con = mock.MagicMock()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        rec = lambda name, ret=None: (lambda *a, **k: calls.append((name, ())) or ret)  # noqa: E731
        patches = [
            mock.patch.object(sys, "argv", ["scraper", *argv]),
            mock.patch.object(cli, "REPORT_DIR", Path(tmp.name)),
            mock.patch.object(cli.db, "connect", return_value=con),
            mock.patch.object(cli, "Fetcher"),
            mock.patch.object(cli.tcdecks, "scrape", return_value=0),
            mock.patch.object(cli.mtgtop8, "scrape"),
            mock.patch.object(cli.mtgo, "scrape"),
            mock.patch.object(cli.topdeck, "scrape"),
            mock.patch.object(cli.mtgtop8, "fetch_lists", return_value=lists_done),
            mock.patch.object(cli, "link_month", lambda c, m: calls.append(("link", m))),
            mock.patch.object(cli.cards, "resolve_names", rec("resolve_names", {})),
            mock.patch.object(cli.classify, "classify", rec("classify", {})),
            mock.patch.object(cli.geo, "annotate", rec("annotate")),
            mock.patch.object(cli.classify, "alias_agreement", return_value=None),
            mock.patch.object(cli.report, "build", lambda c, start, *a: f"report {start}"),
            mock.patch("builtins.print"),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        rc = cli.main()
        return rc, calls, sorted(p.name for p in Path(tmp.name).iterdir())

    def test_month_links_each_month_then_classifies_once(self):
        rc, calls, files = self.run_cli("month", "2026-11", "2026-10")
        self.assertEqual(rc, 0)
        self.assertEqual(calls, [("link", "2026-11"), ("link", "2026-10"), ("resolve_names", ()), ("classify", ()), ("annotate", ())])
        self.assertEqual(files, ["data-check-2026-10.md", "data-check-2026-11.md"])
        self.assertEqual((Path(cli.REPORT_DIR) / "data-check-2026-10.md").read_text(), "report 2026-10-01")

    def test_report_with_several_months(self):
        rc, calls, files = self.run_cli("report", "2026-10", "2026-09")
        self.assertEqual([c for c in calls if c[0] == "classify"], [("classify", ())])
        self.assertEqual(files, ["data-check-2026-09.md", "data-check-2026-10.md"])

    def test_a_budget_stop_still_reports_the_months_done(self):
        rc, calls, files = self.run_cli("month", "2026-11", "2026-10", "--budget-minutes", "1", lists_done=False)
        self.assertEqual(rc, 3)
        self.assertEqual(calls[0], ("link", "2026-11"))
        self.assertEqual([c[0] for c in calls].count("classify"), 1)
        self.assertEqual(files, ["data-check-2026-11.md"])


class ExitCodes(unittest.TestCase):
    """The exit codes scripts/refresh.sh branches on: 0 ok, 1 a problem, 3 the time budget stopped it."""

    run_cli = staticmethod(run_cli)

    def test_banlist(self):
        for ok, rc in ((True, 0), (False, 1)):
            with mock.patch.object(cli.banlist, "run", return_value=ok):
                self.assertEqual(self.run_cli("banlist"), rc)

    def test_check(self):
        for problems, rc in (([], 0), (["thin"], 1)):
            with mock.patch.object(cli.check, "check_decks", return_value=problems):
                self.assertEqual(self.run_cli("check", "2026-10"), rc)

    def test_check_without_months_checks_from_the_previous_month(self):
        with mock.patch.object(cli.check, "check_decks", return_value=[]) as check_decks:
            self.assertEqual(self.run_cli("check"), 0)
        months = check_decks.call_args[0][1]
        self.assertEqual(months[-1], cli.check.previous_month(cli.date.today().strftime("%Y-%m")))

    def test_list_fetches(self):
        for command, module in (("oslists", cli.oslists), ("tclists", cli.tclists)):
            for done, rc in ((True, 0), (False, 3)):
                with mock.patch.object(module, "fetch_lists", return_value=done) as fetch, \
                        mock.patch.object(cli.oldschool, "connect") as os_connect:
                    self.assertEqual(self.run_cli(command, "--since", "2026-09", "--limit", "5"), rc, (command, done))
                since, deadline, limit = fetch.call_args[0][2:]
                # From the --since month on (month_list lists the months newest first).
                self.assertEqual((since, deadline, limit), ("2026-09-01", None, 5))
                self.assertEqual(os_connect.called, command == "oslists")

    def test_months_are_required(self):
        with mock.patch("sys.stderr"), self.assertRaises(SystemExit) as stop:
            self.run_cli("decks")
        self.assertEqual(stop.exception.code, 2)

    def test_metasql_forwards_out_and_upload(self):
        with mock.patch.object(cli.metasql, "main") as ms:
            self.assertEqual(self.run_cli("metasql", "--out", "/tmp/meta-out", "--upload"), 0)
        ms.assert_called_once_with(cli.db.DB_PATH, out_dir="/tmp/meta-out", upload=True)


class MonthSpan(unittest.TestCase):
    def test_the_whole_range_in_any_order(self):
        self.assertEqual(cli.month_span(["2026-10", "2025-12", "2026-02"]), (cli.date(2025, 12, 1), cli.date(2026, 10, 31)))

    def test_oldschool_scrapes_the_span_once(self):
        with mock.patch.object(cli.oldschool, "scrape_results", return_value=0) as results, \
                mock.patch.object(cli.oldschool, "scrape_totals"), mock.patch.object(cli.oldschool, "check"), \
                mock.patch.object(cli.oldschool, "connect"):
            self.assertEqual(run_cli("oldschool", "2026-10", "2026-08"), cli.EXIT_OK)
        self.assertEqual(results.call_args[0][2:], (cli.date(2026, 8, 1), cli.date(2026, 10, 31)))


class StoreCommands(unittest.TestCase):
    """seed-oldschool, seed-oslists and months: what scripts/refresh.sh ran as inline Python."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.path = self.dir / "premodern.sqlite"
        con = sqlite3.connect(self.path)
        con.execute("CREATE TABLE events (id INTEGER PRIMARY KEY, date TEXT)")
        con.executemany("INSERT INTO events (date) VALUES (?)", [("2026-09-14",), (None,), ("2026-10-02",)])
        con.commit()
        con.close()

    def run_command(self, command, **paths):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), (mock.patch.multiple(cli, **paths) if paths else contextlib.nullcontext()):
            self.assertEqual(cli.store_command(command, self.path), cli.EXIT_OK)
        return out.getvalue()

    def tables(self):
        con = sqlite3.connect(self.path)
        self.addCleanup(con.close)
        return {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}

    def test_months_from_the_first_event_oldest_first(self):
        with mock.patch.object(cli, "date", mock.Mock(today=lambda: date(2026, 11, 21))):
            self.assertEqual(self.run_command("months"), "2026-09 2026-10 2026-11\n")

    def test_months_needs_its_flag(self):
        with mock.patch("sys.stderr"), self.assertRaises(SystemExit):
            run_cli("months")

    def test_seed_oldschool_only_into_a_store_without_os_events(self):
        snapshot = self.dir / "oldschool.sql.gz"
        with gzip.open(snapshot, "wt") as f:
            f.write("CREATE TABLE os_events (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO os_events VALUES (1, 'Seeded');")
        self.assertEqual(self.run_command("seed-oldschool", OLDSCHOOL_SNAPSHOT=str(self.dir / "missing.sql.gz")), "")
        self.assertNotIn("os_events", self.tables(), "no snapshot file: nothing")
        self.assertEqual(self.run_command("seed-oldschool", OLDSCHOOL_SNAPSHOT=str(snapshot)),
                         "seeding Old School tables from the snapshot\n")
        self.assertIn("os_events", self.tables())
        self.assertEqual(self.run_command("seed-oldschool", OLDSCHOOL_SNAPSHOT=str(snapshot)), "", "only once")

    def test_seed_oslists(self):
        con = sqlite3.connect(self.path)
        cli.oldschool.connect(con)
        con.execute("INSERT INTO os_events (id, source_id, name, date) VALUES (1, 'e1', 'Event', '2026-10-01')")
        con.execute("INSERT INTO os_decks (id, source_id, event_id) VALUES (5, 'd100', 1)")
        con.commit()
        con.close()
        snapshot = self.dir / "oslists.sql.gz"
        with gzip.open(snapshot, "wt") as f:
            f.write("INSERT INTO seed_fetch VALUES ('d100', 'ok', 1, 0, '2026-10-02');\n"
                    "INSERT INTO seed_cards VALUES ('d100', 'main', 'Black Lotus', 1);\n")
        self.assertEqual(self.run_command("seed-oslists", OSLISTS_SNAPSHOT=str(snapshot)),
                         "seeded 1 Old School deck lists from the snapshot\n")
        self.assertEqual(self.run_command("seed-oslists", OSLISTS_SNAPSHOT=str(snapshot)), "", "lists exist now")


if __name__ == "__main__":
    unittest.main()
