"""Data-quality report for one date range, written as Markdown (aggregates only)."""


def _pct(n, d):
    return f"{100 * n / d:.1f}%" if d else "n/a"


def build(con, start, end, unmatched, unmapped, agreement):
    span = (start.isoformat(), end.isoformat())
    one = lambda sql, *a: con.execute(sql, a or span).fetchone()[0]  # noqa: E731
    base = ("FROM decks d JOIN events e ON e.id = d.event_id "
            "WHERE e.date BETWEEN ? AND ? AND d.source = ")

    tc = one(f"SELECT COUNT(*) {base}'tcdecks'")
    tc_events = one(f"SELECT COUNT(DISTINCT d.event_id) {base}'tcdecks'")
    t8 = one(f"SELECT COUNT(*) {base}'mtgtop8'")
    t8_lists = one(f"SELECT COUNT(*) {base}'mtgtop8' AND d.has_list = 1")
    linked = one(f"SELECT COUNT(*) {base}'tcdecks' AND d.id IN (SELECT tc_deck_id FROM deck_links)")
    tc_top8 = one(f"SELECT COUNT(*) {base}'tcdecks' AND d.rank_high <= 8")
    linked_top8 = one(f"SELECT COUNT(*) {base}'tcdecks' AND d.rank_high <= 8 "
                      "AND d.id IN (SELECT tc_deck_id FROM deck_links)")
    t8_unlinked = one(f"SELECT COUNT(*) {base}'mtgtop8' "
                      "AND d.id NOT IN (SELECT t8_deck_id FROM deck_links)")
    card_rows = one("SELECT COUNT(*) FROM deck_cards dc JOIN decks d ON d.id = dc.deck_id "
                    "JOIN events e ON e.id = d.event_id WHERE e.date BETWEEN ? AND ?")
    unmatched_rows = sum(unmatched.values())

    out = [f"# Data check: {start} to {end}", ""]
    out += ["## Coverage", "",
            "| Measure | Value |", "|---|---|",
            f"| tcdecks decks (deck details only) | {tc} in {tc_events} events |",
            f"| MTGTop8 decks | {t8} |",
            f"| MTGTop8 card lists downloaded | {t8_lists} |",
            f"| tcdecks decks matched to an MTGTop8 deck | {linked} ({_pct(linked, tc)}) |",
            f"| … tcdecks top-8 decks matched | {linked_top8} of {tc_top8} ({_pct(linked_top8, tc_top8)}) |",
            f"| MTGTop8 decks with no tcdecks match | {t8_unlinked} |",
            f"| Card rows whose name didn't match Scryfall | {unmatched_rows} of {card_rows} "
            f"({_pct(unmatched_rows, card_rows)}) |", ""]

    out += ["## tcdecks decks by platform", "", "| Platform | Decks | Matched to MTGTop8 |",
            "|---|---|---|"]
    for r in con.execute(
            f"SELECT COALESCE(e.platform, '?') p, COUNT(*) n, "
            f"SUM(d.id IN (SELECT tc_deck_id FROM deck_links)) l {base}'tcdecks' "
            "GROUP BY p ORDER BY n DESC", span):
        out.append(f"| {r['p']} | {r['n']} | {r['l']} ({_pct(r['l'], r['n'])}) |")
    out.append("")

    # Combined field: every tcdecks deck plus MTGTop8 decks tcdecks doesn't have, without the copies of
    # events a source lists twice (events.duplicate_of, scraper/link.py).
    field = ("FROM decks d JOIN events e ON e.id = d.event_id "
             "LEFT JOIN archetypes a ON a.id = d.archetype_id WHERE e.date BETWEEN ? AND ? "
             "AND (d.source = 'tcdecks' OR d.id NOT IN (SELECT t8_deck_id FROM deck_links)) "
             "AND e.duplicate_of IS NULL "
             "AND e.replaced_by IS NULL "
             "AND NOT (d.source = 'topdeck' AND d.archetype_id IS NULL)")
    n_field = one(f"SELECT COUNT(*) {field}")
    mtgo_events, mtgo_decks, copies = (
        one("SELECT COUNT(*) FROM events WHERE source = 'mtgo' AND date BETWEEN ? AND ?"),
        one("SELECT COUNT(*) FROM decks d JOIN events e ON e.id = d.event_id WHERE d.source = 'mtgo' "
            "AND e.date BETWEEN ? AND ?"),
        one("SELECT COUNT(*) FROM events WHERE replaced_by IS NOT NULL AND date BETWEEN ? AND ?"))
    out += ["## Meta share (all sources combined)", "",
            f"{n_field} decks: all tcdecks decks plus MTGTop8 decks with no tcdecks match; mtgo.com's "
            f"{mtgo_decks} Challenge decks ({mtgo_events} events) and TopDeck.gg's decks with an archetype "
            f"replace the {copies} tcdecks/MTGTop8 copies of those events.", "",
            "| # | Archetype | Type | Decks | Share | Top-8s | Card lists |",
            "|---|---|---|---|---|---|---|"]
    for i, r in enumerate(con.execute(
            "SELECT COALESCE(a.name, 'Unclassified') a, a.macro m, COUNT(*) n, "
            "SUM(d.rank_high <= 8) t8, "
            "SUM(d.has_list OR d.id IN (SELECT tc_deck_id FROM deck_links)) lists "
            f"{field} GROUP BY 1 ORDER BY n DESC LIMIT 25", span), 1):
        out.append(f"| {i} | {r['a']} | {r['m'] or ''} | {r['n']} | {_pct(r['n'], n_field)} "
                   f"| {r['t8']} | {r['lists']} |")
    out.append("")

    agree, pairs = agreement
    out += ["## Archetype classification", "",
            f"Archetypes come from `taxonomy/archetypes.csv` and `taxonomy/aliases.csv`. "
            f"On matched decks, MTGTop8's label mapped through the aliases gives the same "
            f"archetype as tcdecks for {agree} of {pairs} ({_pct(agree, pairs)}).", ""]
    if unmapped:
        out += ["Labels with no mapping yet (review queue):", "",
                "| Source | Label | Decks |", "|---|---|---|"]
        out += [f"| {s} | {l} | {n} |" for (s, l), n in
                sorted(unmapped.items(), key=lambda x: -x[1])[:40]]
    else:
        out.append("Every deck has an archetype.")
    out.append("")

    out += ["## Archetype names across sources (matched decks)", "",
            "How tcdecks and MTGTop8 name the same deck, most common pairs first.", "",
            "| tcdecks | MTGTop8 | Decks |", "|---|---|---|"]
    for r in con.execute(
            "SELECT a.archetype tc, b.archetype t8, COUNT(*) n FROM deck_links l "
            "JOIN decks a ON a.id = l.tc_deck_id JOIN decks b ON b.id = l.t8_deck_id "
            "JOIN events e ON e.id = a.event_id WHERE e.date BETWEEN ? AND ? "
            "GROUP BY tc, t8 ORDER BY n DESC LIMIT 25", span):
        out.append(f"| {r['tc']} | {r['t8']} | {r['n']} |")
    out.append("")

    banned = con.execute(
        "SELECT c.name, COUNT(DISTINCT dc.deck_id) n FROM deck_cards dc "
        "JOIN cards c ON c.oracle_id = dc.oracle_id JOIN decks d ON d.id = dc.deck_id "
        "JOIN events e ON e.id = d.event_id WHERE c.premodern = 'banned' "
        "AND e.date BETWEEN ? AND ? GROUP BY c.name ORDER BY n DESC", span).fetchall()
    out += ["## Decks listing a banned card", "",
            "Cards banned in Premodern today. Hits are entry mistakes, or events held before "
            "the card was banned (Scryfall only knows the current list).", ""]
    if banned:
        out += ["| Card | Decks |", "|---|---|"] + [f"| {r['name']} | {r['n']} |" for r in banned]
    else:
        out.append("None.")
    out.append("")

    out += ["## Card names not matched to Scryfall", "",
            "Only Premodern-legal (or banned) cards are loaded, so names here are typos or "
            "cards that aren't legal in the format: mistakes in the source list.", ""]
    if unmatched:
        out += ["| Raw name | Rows |", "|---|---|"]
        out += [f"| {n} | {c} |" for n, c in sorted(unmatched.items(), key=lambda x: -x[1])[:40]]
    else:
        out.append("None.")
    out.append("")
    return "\n".join(out)


# The site's field (scraper/metasql.py FIELD_SQL) over the SQLite store, except that it keeps the TopDeck.gg decks
# without an archetype (metasql.field_exclusions leaves them out): here they count as Unclassified, so the summary
# and the classifier report's "how each deck got its archetype" show them. Dropping them too would change
# docs/reports' numbers: the owner's decision, not a refactor's.
FIELD = ("FROM decks d JOIN events e ON e.id = d.event_id "
         "LEFT JOIN archetypes a ON a.id = d.archetype_id "
         "WHERE (d.source = 'tcdecks' OR d.id NOT IN (SELECT t8_deck_id FROM deck_links)) "
         "AND e.duplicate_of IS NULL "
         "AND e.replaced_by IS NULL")


def summary(con, top_n=15):
    """Month-by-month meta share for the whole database, as Markdown."""
    tot = dict(con.execute(f"SELECT substr(e.date, 1, 7), COUNT(*) {FIELD} GROUP BY 1 ORDER BY 1"))
    months = list(tot)
    share = {(a, m): 100 * n / tot[m] for m, a, n in con.execute(
        f"SELECT substr(e.date, 1, 7), COALESCE(a.name, 'Unclassified'), COUNT(*) {FIELD} "
        "GROUP BY 1, 2")}
    names = [r[0] for r in con.execute(
        f"SELECT COALESCE(a.name, 'Unclassified') n, COUNT(*) c {FIELD} GROUP BY 1 "
        f"ORDER BY c DESC LIMIT {top_n}")]
    t8 = con.execute("SELECT COUNT(*), SUM(has_list) FROM decks WHERE source = 'mtgtop8'").fetchone()

    out = [f"# Meta summary: {months[0]} to {months[-1]}", "",
           f"{sum(tot.values())} decks (all tcdecks decks plus MTGTop8 decks tcdecks doesn't have); "
           f"{t8[1]} of {t8[0]} MTGTop8 decks have a card list.", "",
           "## Decks per month", "", "| " + " | ".join(months) + " |",
           "|" + "---|" * len(months), "| " + " | ".join(str(tot[m]) for m in months) + " |", "",
           f"## Share of the field by month (top {top_n})", "",
           "| Archetype | " + " | ".join(m[2:] for m in months) + " |",
           "|---|" + "---:|" * len(months)]
    out += [f"| {a} | " + " | ".join(f"{share.get((a, m), 0):.1f}" for m in months) + " |"
            for a in names]

    span = min(3, len(months) // 2)
    if span:
        avg = lambda a, ms: sum(share.get((a, m), 0) for m in ms) / len(ms)  # noqa: E731
        common = [r[0] for r in con.execute(
            f"SELECT COALESCE(a.name, 'Unclassified') {FIELD} GROUP BY 1 HAVING COUNT(*) >= 60")]
        moves = sorted((avg(a, months[-span:]) - avg(a, months[:span]), a) for a in common)
        out += ["", f"## Biggest changes (last {span} months vs first {span}, share points)", "",
                "| Rising | Change | Falling | Change |", "|---|---:|---|---:|"]
        out += [f"| {r[1]} | +{r[0]:.1f} | {f[1]} | {f[0]:.1f} |"
                for r, f in zip(reversed(moves[-6:]), moves[:6])]

    banned = con.execute(
        "SELECT c.name, substr(e.date, 1, 7) m, COUNT(DISTINCT dc.deck_id) n FROM deck_cards dc "
        "JOIN cards c ON c.oracle_id = dc.oracle_id JOIN decks d ON d.id = dc.deck_id "
        "JOIN events e ON e.id = d.event_id WHERE c.premodern = 'banned' AND dc.board = 'main' "
        "GROUP BY 1, 2 ORDER BY 1, 2").fetchall()
    if banned:
        out += ["", "## Cards banned today, decks playing them by month", "",
                "A sharp drop marks when a ban took effect.", "", "| Card | Month | Decks |",
                "|---|---|---:|"] + [f"| {r['name']} | {r['m']} | {r['n']} |" for r in banned]
    out.append("")
    return "\n".join(out)


METHODS = {
    "tcdecks": "tcdecks label",
    "linked": "same deck on tcdecks",
    "label": "MTGTop8 label (reliable)",
    "alias": "MTGTop8 label via aliases",
    "cards": "card list (nearest neighbours)",
}


def classifier(con, res, confusion):
    """Classifier evaluation and how the field's archetypes were decided."""
    total = res["total"]
    out = ["# Archetype classifier", "",
           "Evaluated leave-one-out on decks found on both sites: the tcdecks archetype is the "
           "answer, the MTGTop8 label and card list are the inputs.", "",
           "| Method | Correct | Accuracy |", "|---|---:|---:|",
           f"| MTGTop8 label via aliases | {res['alias']} of {total} | {_pct(res['alias'], total)} |",
           f"| Card list only | {res['cards']} of {total} | {_pct(res['cards'], total)} |",
           f"| Combined rule (used) | {res['combined']} of {total} | "
           f"{_pct(res['combined'], total)} |", "",
           "The combined rule keeps a label when ≥ 90% of its matched decks share one archetype, "
           "otherwise lets the card list decide (among the archetypes that label has been used "
           "for, or among all archetypes for an unknown label).", "",
           "## Most common mistakes", "", "| tcdecks says | Classifier says | Decks |",
           "|---|---|---:|"]
    out += [f"| {a} | {b or 'none'} | {n} |" for (a, b), n in confusion.most_common(15)]
    out += ["", "## How each deck in the field got its archetype", "",
            "| Rule | Decks |", "|---|---:|"]
    for m, n in con.execute(f"SELECT d.archetype_method, COUNT(*) {FIELD} GROUP BY 1 ORDER BY 2 DESC"):
        out.append(f"| {METHODS.get(m, 'unclassified')} | {n} |")
    out.append("")
    return "\n".join(out)
