import re
import unicodedata
from datetime import date, datetime, timedelta


# The kinds of mtgo.com event, as words in an event's name or slug (link._kind, mtgo.slug_kind).
MTGO_KINDS = ("league", "challenge", "showcase", "qualifier", "preliminary")


def fold(text):
    """Lowercase, strip accents and collapse whitespace."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", text).strip().lower()


def norm_card(name):
    """Normalise a card name for lookup: accents, Æ, quotes, split-card separators."""
    name = (name or "").replace("Æ", "Ae").replace("æ", "ae")
    name = name.replace("’", "'").replace("`", "'")
    name = fold(name)
    name = re.sub(r"\s*/{1,2}\s*", " // ", name)
    return name


def norm_player(name):
    """Fold a player name for cross-source matching (case, accents, separators)."""
    return re.sub(r"[^a-z0-9]", "", fold(name).replace("_", ""))


def slugify(name):
    """web/lib/slug.ts slugify: the archetype and card slug (shared cases in web/lib/__tests__/fixtures/slug-cases.json)."""
    s = unicodedata.normalize("NFKD", name or "")
    s = "".join(c for c in s if not 0x300 <= ord(c) <= 0x36F).lower()
    s = re.sub(r"['’]", "", s)
    s = re.sub(r"[^a-z0-9]+", "-", s)
    return s.strip("-")


def parse_dmy(text):
    """'24/10/2026' or '24/10/26' -> date."""
    text = text.strip()
    fmt = "%d/%m/%Y" if len(text.split("/")[-1]) == 4 else "%d/%m/%y"
    return datetime.strptime(text, fmt).date()


def parse_rank(text):
    """'1' -> (1, 1); '3-4' -> (3, 4); '3 of 36' -> (3, 3)."""
    text = text.strip().split(" of ")[0]
    m = re.match(r"(\d+)(?:\s*-\s*(\d+))?", text)
    if not m:
        return None, None
    lo = int(m.group(1))
    return lo, int(m.group(2) or lo)


def month_range(month):
    """'2026-10' -> (date(2026,10,1), date(2026,10,31))."""
    y, m = map(int, month.split("-"))
    start = date(y, m, 1)
    end = date(y + (m == 12), m % 12 + 1, 1)
    return start, date.fromordinal(end.toordinal() - 1)


def month_span(months):
    """(first day of the earliest, last day of the latest) of YYYY-MM `months`, in any order."""
    return month_range(min(months))[0], month_range(max(months))[1]


def is_recent(end, days=45):
    """Results for ranges ending this recently can still change (late uploads)."""
    return end >= date.today() - timedelta(days=days)


class ParseError(RuntimeError):
    """A page the parser can read but not trust: e.g. a full page of results without its pager text,
    which would otherwise end the search after page 1 and quietly lose the rest of the month."""


class Failures:
    """Pages or rows a parser could not handle: log each one, keep going, fail only when there are many.

    One malformed row or page must not block a whole month until the code changes, but a
    site redesign (every page empty or broken) must fail the run so refresh.sh notices.
    `add` records one failure; `check` raises once failures pass `limit` or `share` of `seen`.
    """

    def __init__(self, label, limit=20, share=0.1):
        self.label, self.limit, self.share = label, limit, share
        self.seen = 0  # units (pages, decks, events) processed, including the failed ones
        self.failed = 0

    def add(self, what, error):
        self.failed += 1
        print(f"  {self.label}: could not parse {what}: {type(error).__name__}: {error}")

    def check(self):
        if self.failed and (self.failed > self.limit or self.failed > self.share * max(self.seen, 1)):
            raise RuntimeError(f"{self.label}: {self.failed} of {self.seen} could not be parsed")
        if self.failed:
            print(f"  {self.label}: {self.failed} of {self.seen} skipped (could not be parsed)")

_C1 = re.compile("[\x80-\x9f]")


def fix_c1(text):
    """Repair cp1252 characters that tcdecks serves as C1 control codes ("An\\x9ee" -> "Anže").

    A few names arrive with Windows-1252 bytes 0x80-0x9F read as Latin-1, which leaves invisible
    control characters (they render in a fallback font). Each is mapped back through cp1252.
    """
    if not text or not _C1.search(text):
        return text
    return _C1.sub(lambda m: bytes([ord(m.group())]).decode("cp1252", errors="replace"), text)

