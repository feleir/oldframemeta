"""metasql copies an allowlist of tables (SITE_TABLES): every table the site's SQL names must be on it,
or be one metasql builds itself (BUILT_TABLES). Shared rules and constants match the web app's TypeScript sources."""
import json
import re
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from scraper import db, metasql

WEB = Path(__file__).resolve().parents[2] / "web"
# A table after FROM / JOIN, optionally schema-qualified; not a function call.
TABLE_REF = re.compile(r"\b(?:FROM|JOIN)\s+(?:([a-z_]+|\$\{[^}]*\})\.)?([a-z_][a-z0-9_]*)\b(?!\s*\()")
# A CTE (name AS ( … ), name AS MATERIALIZED ( … ), name (cols) AS ( … )): not a table.
CTE = re.compile(r"\b([a-z_][a-z0-9_]*)\s*(?:\([a-z0-9_, ]*\))?\s+AS\s+(?:NOT\s+)?(?:MATERIALIZED\s+)?\(", re.I)
NOT_TABLES = {"sqlite_master", "sqlite_schema", "json_each", "json_tree", "pragma_table_info", "pragma_database_list"}
CATALOGS = {"information_schema", "pg_catalog", "sqlite_master"}


def web_sources():
    return [p for d in ("lib", "app") for p in sorted((WEB / d).rglob("*.ts*"))
            if "__tests__" not in p.parts and "node_modules" not in p.parts]


def site_tables(paths):
    """{table: [files]} for every table the given sources' SQL reads."""
    texts = {p: p.read_text(encoding="utf-8") for p in paths}
    ctes = {name for text in texts.values() for name in CTE.findall(text)}
    out = {}
    for p, text in texts.items():
        for schema, name in TABLE_REF.findall(text):
            if schema not in CATALOGS and name not in ctes and name not in NOT_TABLES:
                out.setdefault(name, []).append(str(p.relative_to(WEB)))
    return out


@unittest.skipUnless((WEB / "lib" / "queries").is_dir(), "web sources not checked out")
class SiteTables(unittest.TestCase):
    def test_every_table_the_queries_read_is_copied_or_built(self):
        read = site_tables(sorted((WEB / "lib" / "queries").glob("*.ts")))
        self.assertGreaterEqual(len(read), 10, read)  # the scan found the queries
        missing = {t: f for t, f in read.items() if t not in metasql.SITE_TABLES + metasql.BUILT_TABLES}
        self.assertEqual(missing, {})

    def test_every_table_the_site_reads_is_copied_or_built(self):
        read = site_tables(web_sources())
        missing = {t: f for t, f in read.items() if t not in metasql.SITE_TABLES + metasql.BUILT_TABLES}
        self.assertEqual(missing, {})

    def test_every_copied_table_is_read(self):
        read = set(site_tables(web_sources())) | set(metasql.SUMMARY_SOURCES)
        self.assertEqual([t for t in metasql.SITE_TABLES if t not in read], [])

    def test_every_copied_table_is_in_the_sqlite_schema(self):
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        db.init(con)
        have = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        self.assertEqual([t for t in metasql.SITE_TABLES if t not in have], [])

    def test_agg_deck_cards_is_in_built_tables(self):
        self.assertIn("agg_deck_cards", metasql.BUILT_TABLES)


@unittest.skipUnless((WEB / "lib" / "queries").is_dir(), "web sources not checked out")
class SharedWithSite(unittest.TestCase):
    """Rules and constants metasql shares with the site: a value changed on one side only would make summaries
    disagree with the site's queries."""

    def test_the_mtgo_league_rule_is_the_same(self):
        m = re.search(r'export const LEAGUE_SQL = "((?:[^"\\]|\\.)*)";', (WEB / "lib" / "queries" / "sql.ts").read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertEqual(m.group(1).encode().decode("unicode_escape"), metasql.LEAGUE_SQL)
        self.assertIn(f"NOT {metasql.LEAGUE_SQL}", metasql.CARD_TOP8_SQL)

    def test_the_card_keys_basic_flag_is_the_sites_rule(self):
        m = re.search(r'export const NOT_BASIC_SQL = "([^"]*)";', (WEB / "lib" / "cards.ts").read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertEqual(m.group(1), "COALESCE(c.type_line, '') NOT LIKE 'Basic %'")
        self.assertIn("COALESCE(type_line, '') LIKE 'Basic %' AS basic", metasql.KEY_FLAGS)
        self.assertIn("COALESCE(type_line, '') LIKE '%Land%' AS land", metasql.KEY_FLAGS)
        self.assertIn("board = 'main' AND NOT land AND colors IS NOT NULL", metasql.agg_decks_sql())

    def test_the_conversion_thresholds_are_the_same(self):
        text = (WEB / "lib" / "conversion.ts").read_text(encoding="utf-8")
        for name in ("CONV_MIN_PLAYERS", "CONV_COVERAGE", "CONV_MAX_TOP8"):
            m = re.search(rf"export const {name} = ([0-9.]+);", text)
            self.assertIsNotNone(m, name)
            self.assertEqual(float(m.group(1)), float(getattr(metasql, name)), name)

    def test_the_archetype_colour_rules_are_the_same(self):
        text = (WEB / "lib" / "queries" / "meta.ts").read_text(encoding="utf-8")
        self.assertIn(f"FILTER (WHERE {metasql.COLOR_RULE})", text)
        self.assertIn(metasql.HEAVY_LAND.replace("\\", "\\\\"), text)
        self.assertIn(f"WHERE w >= {metasql.HEAVY_MIN}", text)
        sql = metasql.window_sql()[2][1]
        for rule in (metasql.COLOR_RULE, metasql.HEAVY_LAND, f"w >= {metasql.HEAVY_MIN}"):
            self.assertIn(rule, sql)

    def test_the_windows_are_the_sites_presets(self):
        doc = json.loads((WEB / "lib" / "__tests__" / "fixtures" / "window-cases.json").read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(doc["cases"]), 5)
        for c in doc["cases"]:
            self.assertEqual([f"{a}..{b}" for a, b in metasql.window_ranges(c["first"], c["last"])], c["windows"], c)

    def test_the_win_rate_rule_is_the_same(self):
        m = re.search(r'export const RECORDS_SQL = "([^"]*)";', (WEB / "lib" / "queries" / "winrate.ts").read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertEqual(m.group(1), metasql.RECORDS_SQL)
        self.assertIn(f"COALESCE({m.group(1)}, 0) AS records", metasql.agg_decks_sql())
        agg_field = dict((t, c) for t, c, _ in metasql.summary_sql())["agg_field"]
        self.assertIn(f"FILTER (WHERE COALESCE({m.group(1)}, 0))", agg_field)

    def test_the_typical_list_rules_are_the_same(self):
        m = re.search(r'return format === "oldschool" \? (\d+) : (\d+);', (WEB / "lib" / "filters.ts").read_text(encoding="utf-8"))
        self.assertIsNotNone(m)
        self.assertEqual({metasql.OS_SCHEMA: int(m.group(1)), metasql.SCHEMA: int(m.group(2))}, metasql.TYPICAL_SPAN)
        load = (WEB / "app" / "decks" / "[id]" / "_lib" / "load.ts").read_text(encoding="utf-8")
        self.assertIn(f'addMonths(month, format === "oldschool" ? -{metasql.TYPICAL_SPAN[metasql.OS_SCHEMA] - 1} : '
                      f'-{metasql.TYPICAL_SPAN[metasql.SCHEMA] - 1})', load)
        m = re.search(r"export const MAIN_MIN = (\d+);", (WEB / "lib" / "rulesets.ts").read_text(encoding="utf-8"))
        self.assertEqual(int(m.group(1)), metasql.MAIN_MIN)
        self.assertIn(f"SUM(w.q) >= {metasql.MAIN_MIN} AS ok", metasql.typical_sql())
        arch = (WEB / "lib" / "queries" / "archetype.ts").read_text(encoding="utf-8")
        self.assertIn("SUM(abs(lc.q * (SELECT n FROM n) - sk.s) - sk.s) AS d", arch)
        self.assertIn("ORDER BY NOT ok, d, lid DESC LIMIT 1", arch)
        self.assertIn("SUM(abs(w.q * wn.n - sk.s) - sk.s) AS d", metasql.typical_sql())
        self.assertIn("NOT dist.ok, dist.d, dist.lid DESC", metasql.typical_sql())

    def test_the_x_points_tables_are_the_sites_query(self):
        ts = (WEB / "lib" / "oldschool.ts").read_text(encoding="utf-8")
        raw = (WEB / "lib" / "__tests__" / "helpers" / "raw-queries.ts").read_text(encoding="utf-8")
        m = re.search(r"const XP_CTE = \(w: string\) => `(.*?)`;", raw, re.S)
        self.assertIsNotNone(m)
        norm = lambda x: " ".join(x.split())  # noqa: E731
        py = metasql.xp_cte().replace(metasql.xp_where(), "${w}")
        self.assertEqual(norm(py), norm(m.group(1)))
        self.assertEqual(metasql.xp_where(), f"e.date >= '{metasql.POINTS_SINCE}' AND e.ruleset = 'xpoint'")
        self.assertIn('return since ? { from: since, to: "", minPlayers: 0, country: null, rules: "xpoint" } : null;', ts)
        self.assertNotIn("POINTS_SINCE", ts.replace("POINTS_SINCE, the one", ""))
        self.assertIn('rules: "xpoint"', raw)
        m = re.search(r"`SELECT dc\.deck_id, pt\.card, SUM\(dc\.qty\) AS copies(.*?)`", raw, re.S)
        xp_decks = dict((t, c) for t, c, _ in metasql.xp_sql())["xp_decks"]
        self.assertIn(norm(m.group(1)).replace("${w}", metasql.xp_where()).replace(" GROUP BY 1, 2", ""),
                      norm(xp_decks))

    def test_the_rule_set_prices_are_the_sites_query(self):
        rules = (WEB / "lib" / "rulesets.ts").read_text(encoding="utf-8")
        sets = re.search(r"export const ORIGINAL_SETS: readonly string\[\] = \[([^\]]*)\];", rules).group(1)
        summer = re.search(r'export const SUMMER_MAGIC = "([a-z0-9]+)";', rules).group(1)
        self.assertEqual(metasql.RULE_ORIGINAL_SETS, (*re.findall(r'"([a-z0-9]+)"', sets), summer))
        q = (WEB / "lib" / "queries" / "rulesets.ts").read_text(encoding="utf-8")
        raw = (WEB / "lib" / "__tests__" / "helpers" / "raw-queries.ts").read_text(encoding="utf-8")
        self.assertIn(f'const TREND_OK = "{metasql.TREND_OK}";', raw)
        self.assertIn("SELECT oracle_id, name, sets, originals, originals_product, originals_set, reprints, reprints_ce FROM card_rules", q)
        sql = metasql.card_rules_sql()
        self.assertIn("FROM pm.cm_prices", sql)
        for col in ("originals", "originals_product", "originals_set", "reprints", "reprints_ce"):
            self.assertIn(f" AS {col}", sql)

    def test_the_hosers_are_one_list(self):
        self.assertEqual(metasql.HOSERS_PATH, WEB / "lib" / "hosers.json")
        self.assertIn('import hosersJson from "./hosers.json"', (WEB / "lib" / "hate.ts").read_text(encoding="utf-8"))
        docker = (WEB.parent / "Dockerfile.refresh").read_text(encoding="utf-8")
        self.assertIn("COPY web/lib/hosers.json web/lib/hosers.json", docker)
        self.assertIn(("nonbasic", "Wasteland"), metasql.hosers())
        self.assertIn("('blue', 'Pyroblast')", metasql.hoser_values())
        ignore = (WEB.parent / ".dockerignore").read_text(encoding="utf-8").splitlines()
        for copied in re.findall(r"^COPY (web/\S+) ", docker, re.M):
            self.assertIn(f"!{copied}", ignore, copied)

    def test_the_hoser_digest_is_the_sites(self):
        doc = json.loads((WEB / "lib" / "__tests__" / "fixtures" / "hoser-digest.json").read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(doc["cases"]), 2)
        for c in doc["cases"]:
            self.assertEqual(metasql.hosers_digest([tuple(p) for p in c["hosers"]]), c["digest"], c)
        self.assertIn(f"'{metasql.hosers_digest()}' AS hosers_digest", metasql.site_meta_sql())


class Allowlist(unittest.TestCase):
    def test_only_site_tables_and_built_tables_are_in_serving_db(self):
        with tempfile.TemporaryDirectory() as tmp:
            src_path = Path(tmp) / "src.sqlite"
            out_dir = Path(tmp) / "meta"
            lite = sqlite3.connect(src_path)
            db.init(lite)
            for t in ("os_events", "os_decks", "os_card_totals", "os_points", "os_deck_fetch", "tc_deck_fetch"):
                lite.execute(f"CREATE TABLE IF NOT EXISTS {t} (x)")
            lite.commit()
            lite.close()

            with mock.patch("builtins.print"):
                counts = metasql.sync(str(src_path), out_dir)
            self.assertEqual(sorted(counts), sorted(metasql.SITE_TABLES))

            pm = sqlite3.connect(out_dir / "premodern.sqlite")
            self.addCleanup(pm.close)
            created = {r[0] for r in pm.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
            for t in ("card_names", "ban_list", "deck_links", "mtgo_links", "topdeck_links", "os_events", "os_card_prices", "tc_deck_fetch"):
                self.assertNotIn(t, created)
            for t in metasql.SITE_TABLES:
                self.assertIn(t, created)
            for t in ("sync_info", "card_keys", "agg_decks", "agg_deck_cards", "site_meta", "agg_field", "agg_events",
                      "agg_lists", "agg_cards", "agg_card_lists", "agg_card_month", "agg_hosers", "agg_matchups",
                      "agg_tournaments", "win_ranges", "win_field", "win_cards", "win_arch", "typical_ranges",
                      "agg_typical"):
                self.assertIn(t, created)
            # Verify slim serving schema: WITHOUT ROWID, trimmed columns, dropped scraper/build indexes, new indexes.
            for tbl in ("cm_prices", "tcg_prices", "deck_cards", "printings"):
                sql = pm.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", (tbl,)).fetchone()[0]
                self.assertIn("WITHOUT ROWID", sql.upper(), tbl)
            self.assertEqual(db.columns(pm, "cm_prices"), ["id_product", "date", "low", "trend", "avg30"])
            self.assertEqual(db.columns(pm, "tcg_prices"), ["scryfall_id", "date", "usd"])
            self.assertEqual(db.columns(pm, "deck_cards"), ["deck_id", "board", "raw_name", "qty", "oracle_id"])
            self.assertEqual(db.columns(pm, "printings"), ["scryfall_id", "set_name"])
            indexes = {r[0]: r[1] for r in pm.execute("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")}
            for dropped in metasql._DROP_SERVING_INDEXES:
                self.assertNotIn(dropped, indexes)
            self.assertEqual([n for n in indexes if n.startswith(("decks_u_", "events_u_"))], [])
            self.assertIn("agg_deck_cards_n_lid", indexes)
            self.assertIn("(n, lid, main_qty, side_qty)", indexes["agg_deck_cards_n_lid"])
            self.assertIn("events_same_as", indexes)
            self.assertIn("events_replaced_by", indexes)
            # os_events had 0 rows -> no oldschool.sqlite produced.
            self.assertFalse((out_dir / "oldschool.sqlite").exists())


if __name__ == "__main__":
    unittest.main()
