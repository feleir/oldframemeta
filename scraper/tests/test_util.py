"""Text keys (scraper/util.py, geo.fold_accents, slugify) and the mtgo.com event kinds both parsers share."""
import json
import unittest
from pathlib import Path

from scraper import classify, geo, link, mtgo, oldschool, util

SLUG_CASES = Path(__file__).resolve().parents[2] / "web" / "lib" / "__tests__" / "fixtures" / "slug-cases.json"


class Folds(unittest.TestCase):
    def test_fold_collapses_whitespace_fold_accents_does_not(self):
        self.assertEqual(util.fold("  Élfes   Rojos "), "elfes rojos")
        self.assertEqual(geo.fold_accents("  Élfes   Rojos "), "elfes   rojos")

    @unittest.skipUnless(SLUG_CASES.is_file(), "web fixtures not checked out")
    def test_slugify_matches_the_site(self):
        doc = json.loads(SLUG_CASES.read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(doc["cases"]), 10)
        for c in doc["cases"]:
            self.assertEqual(util.slugify(c["name"]), c["slug"], c["name"])

    def test_oldschool_label_key_drops_accents_unlike_classify(self):
        # Pinned decision (scraper/oldschool.py label_key): stored os_decks names were keyed this way.
        self.assertEqual(oldschool.label_key("Élfes"), "lfes")
        self.assertEqual(classify.label_key("Élfes"), "elfes")


class MtgoKinds(unittest.TestCase):
    def test_both_parsers_know_every_kind(self):
        for kind in util.MTGO_KINDS:
            self.assertEqual(link._kind(f"Premodern {kind.title()} 32"), kind)
            self.assertEqual(mtgo.slug_kind(f"premodern-{kind}-2026-11-0512857670"), kind)

    def test_their_answers_for_other_names_differ(self):
        self.assertIsNone(link._kind("Premodern Open"))
        self.assertEqual(mtgo.slug_kind("premodern-open-2026-11-0512857670"), "open")
        self.assertEqual(mtgo.slug_kind("premodern-2026-11-0512857670"), "other")


if __name__ == "__main__":
    unittest.main()
