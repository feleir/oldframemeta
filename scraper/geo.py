"""Country of an event, from the location at the end of its name.

tcdecks event names usually end with "@ Store (City, Country)", "(City, ST)" for US states or
"(Country)". The last part of that bracket is matched against the names below (typos and local
spellings included). MTGTop8 events that are the same tournament as a tcdecks event
(events.same_as) take its country, and a tcdecks event whose name has no place takes its twin's (or a
same-source duplicate's). MTGO events and names without a known place stay NULL.

The name also gives the event's kind (events.kind, event_kind): 'league' for an MTGO league's
5-0 lists (no standings: tcdecks lists them as "1 of 16", so they would pass player-count and
top-8 filters), 'challenge' for an MTGO Challenge, 'event' for everything else; and a platform
for MTGTop8-only events that have none (infer_platform: "MTGO" -> mtgo, "Online" -> webcam,
tcdecks' class for online paper), and 'webcam' for every Endstep event and its twins (is_endstep), whatever
platform the source gave. annotate() applies all of it; `report` and `metasql` run it.
"""
import re
import unicodedata

from . import db

COUNTRIES = {
    "argentina": "Argentina", "australia": "Australia", "austria": "Austria", "belgium": "Belgium",
    "brazil": "Brazil", "brasil": "Brazil", "br": "Brazil", "sp": "Brazil", "canada": "Canada",
    "chile": "Chile", "china": "China", "colombia": "Colombia", "costa rica": "Costa Rica",
    "coasta rica": "Costa Rica", "croatia": "Croatia", "czech republic": "Czech Republic",
    "czechia": "Czech Republic", "denmark": "Denmark", "finland": "Finland", "france": "France",
    "germany": "Germany", "deutschland": "Germany", "rlp": "Germany", "nuremberg": "Germany",
    "hungary": "Hungary", "ireland": "Ireland", "italy": "Italy", "italia": "Italy", "japan": "Japan",
    "mexico": "Mexico", "netherlands": "Netherlands", "norway": "Norway", "peru": "Peru",
    "philippines": "Philippines", "poland": "Poland", "portugal": "Portugal", "portuhal": "Portugal",
    "lisboa": "Portugal", "russia": "Russia", "slovakia": "Slovakia", "spain": "Spain",
    "espana": "Spain", "barcelona": "Spain", "madrid": "Spain", "valencia": "Spain", "clm": "Spain",
    "sweden": "Sweden", "switzerland": "Switzerland", "uk": "United Kingdom",
    "united kingdom": "United Kingdom", "england": "United Kingdom", "scotland": "United Kingdom",
    "uruguay": "Uruguay", "usa": "United States", "united states": "United States",
}
US_STATES = set("""AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ
NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC""".split())


def fold_accents(s):
    """Accents off and lowercase, ends trimmed; inner whitespace and punctuation kept (unlike util.fold, which also
    collapses whitespace)."""
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c)).lower().strip()


def country_of(name):
    """Country for an event name, or None."""
    m = re.search(r"\(([^()]+)\)\s*$", name or "")
    if not m:
        return None
    last = m.group(1).split(",")[-1].strip()
    last = last.split(" - ")[-1].strip()
    if last.upper() in US_STATES and (last.isupper() or len(last) == 2):
        return "United States"
    words = fold_accents(last).split()
    for n in (3, 2, 1):  # "Quezon City Philippines", "Costa Rica", "Brazil"
        key = " ".join(words[-n:])
        if key in COUNTRIES:
            return COUNTRIES[key]
    if words and words[-1].upper() in US_STATES and len(words[-1]) == 2:  # "Hooksett NH"
        return "United States"
    return None


_LEAGUE = re.compile(r"\bleague\b", re.I)
_CHALLENGE = re.compile(r"\bchallenge\b", re.I)
_MTGO = re.compile(r"\bmtgo\b", re.I)
_ONLINE = re.compile(r"\bonline\b", re.I)
# Endstep (endstep.cc) runs webcam events; organisers file them on tcdecks as MTGO or paper as they please, so the
# platform follows the name. A name with a place ("Gush Endstep Invitational @ Shop (Linwood, NJ)") is in person.
_ENDSTEP = re.compile(r"\bendstep\b", re.I)
KINDS = ("league", "challenge", "event")


def event_kind(name, platform=None):
    """'league', 'challenge' or 'event'. A league is a name with both "League" and "MTGO", as the
    site's lib/finishes.ts isLeague (paper and webcam leagues such as "PIL Online League" are real
    tournaments with standings); a challenge says "Challenge" and is on MTGO (by name or platform)."""
    name = name or ""
    mtgo = bool(_MTGO.search(name))
    if _LEAGUE.search(name) and mtgo:
        return "league"
    if _CHALLENGE.search(name) and (mtgo or platform == "mtgo"):
        return "challenge"
    return "event"


def infer_platform(name):
    """Platform from an event name, for events whose source gives none: 'mtgo', 'webcam' or None."""
    if _MTGO.search(name or ""):
        return "mtgo"
    if _ONLINE.search(name or ""):
        return "webcam"
    return None


def is_endstep(name):
    """An Endstep webcam event: "endstep" as a word in the name (endstep.cc too), and no place in it."""
    return bool(_ENDSTEP.search(name or "")) and country_of(name) is None


def annotate(con):
    """Countries, missing platforms and kinds for every event; returns {what: events changed/with it}."""
    rows = con.execute("SELECT id, name FROM events WHERE platform IS NULL").fetchall()
    fill = [(p, i) for i, n in rows if (p := infer_platform(n))]
    con.executemany("UPDATE events SET platform = ? WHERE id = ?", fill)
    # Endstep events are webcam whatever their source filed them under, and so is the whole tournament (its
    # twins: the event it is the same as, and the ones that are the same as it), so its copies stay one platform.
    ids = [i for i, n in con.execute("SELECT id, name FROM events").fetchall() if is_endstep(n)]
    if ids:
        marks = ",".join("?" * len(ids))
        con.execute(f"""UPDATE events SET platform = 'webcam'
                        WHERE (id IN ({marks}) OR same_as IN ({marks})
                               OR id IN (SELECT same_as FROM events WHERE id IN ({marks}) AND same_as IS NOT NULL))
                          AND platform IS NOT 'webcam'""", ids * 3)
    rows = con.execute("SELECT id, name, platform FROM events").fetchall()
    con.executemany("UPDATE events SET kind = ? WHERE id = ?", [(event_kind(n, p), i) for i, n, p in rows])
    con.commit()
    countries = assign_countries(con)
    kinds = dict(con.execute("SELECT kind, COUNT(*) FROM events GROUP BY kind").fetchall())
    print(f"events: {countries} with a country, {len(fill)} platform(s) inferred from the name, kinds {kinds}")
    return {"country": countries, "platform": len(fill), **kinds}


US_STATE_NAMES = {
    "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware", "florida",
    "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana", "maine",
    "maryland", "massachusetts", "michigan", "minnesota", "mississippi", "missouri", "montana", "nebraska",
    "nevada", "new hampshire", "new jersey", "new mexico", "new york", "north carolina", "north dakota", "ohio",
    "oklahoma", "oregon", "pennsylvania", "rhode island", "south carolina", "south dakota", "tennessee", "texas",
    "utah", "vermont", "virginia", "washington", "west virginia", "wisconsin", "wyoming", "district of columbia",
}


def country_of_place(country=None, address=None, state=None):
    """Country of an event from a structured location (TopDeck.gg's eventData): its country field (names
    as COUNTRIES spells them, else as given), else the last part of the address ("…, FL 32701, USA"),
    else a US state name. None when nothing says."""
    if country and country.strip():
        return COUNTRIES.get(fold_accents(country), country.strip())
    last = (address or "").split(",")[-1].strip()
    if last:
        if fold_accents(last) in COUNTRIES:
            return COUNTRIES[fold_accents(last)]
        found = country_of(f"({last})")
        if found:
            return found
    if state and fold_accents(state) in US_STATE_NAMES:
        return "United States"
    return None


def assign_countries(con):
    """Fill events.country for every event; returns how many have one. TopDeck.gg events keep the country
    of their stored location (scraper/topdeck.py) when the name gives none."""
    rows = con.execute("SELECT id, name, source, country FROM events").fetchall()
    con.executemany("UPDATE events SET country = ? WHERE id = ?",
                    [(country_of(n) or (c if s == "topdeck" else None), i) for i, n, s, c in rows])
    # A primary (the tcdecks event the field counts) whose name gives no place takes it from a copy that does: its
    # MTGTop8 twin (same_as) or a same-source duplicate. UK tcdecks names rarely say "(London, UK)" where MTGTop8's
    # do, and the region filter reads the field deck's own event, so those events were missing from their country.
    copies = "t.same_as = events.id" + (" OR t.duplicate_of = events.id" if "duplicate_of" in db.columns(con, "events") else "")
    con.execute(f"""UPDATE events SET country = (SELECT MAX(t.country) FROM events t
                                                  WHERE ({copies}) AND t.country IS NOT NULL)
                    WHERE country IS NULL AND same_as IS NULL""")
    con.execute("""UPDATE events SET country = (SELECT t.country FROM events t WHERE t.id = events.same_as)
                   WHERE same_as IS NOT NULL AND country IS NULL""")
    con.commit()
    return con.execute("SELECT COUNT(*) FROM events WHERE country IS NOT NULL").fetchone()[0]
