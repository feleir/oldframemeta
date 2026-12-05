"""Classify decks by their card lists (k nearest neighbours on TF-IDF weighted main decks).

Training data: decks found on both sites. tcdecks gives the archetype, MTGTop8 the list.
Used for MTGTop8-only decks whose label doesn't settle the archetype:
  - the label is ambiguous (on matched decks it maps to several archetypes), or
  - the label is unknown.
A reliable label (one archetype ≥ RELIABLE of the time on matched decks) is kept as is.

tcdecks decks with a catch-all label (Rogue, Tribal, "<family> - Other": is_catch_all) and a card
list (their own or their linked MTGTop8 deck's) are checked too (reclassify_catch_all): about 40% of
Rogue lists are a known archetype under another name, and "Survival - Other" holds Elves and Madness
lists. Their neighbours are every other tcdecks deck with a list (Rogue and Tribal ones left out),
and a deck moves only on a clear verdict (CATCH_ALL_VOTE of the vote and a supporting neighbour at
CATCH_ALL_SIMILARITY or closer); otherwise tcdecks' label stands. "<family> - Other" is a real
archetype and stays a possible answer.
"""
import math
from collections import Counter, defaultdict

from .classify import label_key, load_taxonomy, lookup_alias

K = 9
RELIABLE = 0.9        # a label is trusted when ≥ 90% of its matched decks share one archetype
MIN_LABEL_DECKS = 5   # …and it has been seen at least this often
CANDIDATE_SHARE = 0.05  # an ambiguous label only allows archetypes it maps to ≥ 5% of the time
MIN_VOTE = 0.5        # an unknown label needs this share of the weighted vote
SKIP = {"Rogue"}      # catch-all labels aren't useful training targets
CATCH_ALL = {"Rogue", "Tribal"}  # no archetype in themselves: never an answer for reclassify_catch_all
CATCH_ALL_VOTE = 0.7        # share of the weighted vote a catch-all deck needs to move
CATCH_ALL_SIMILARITY = 0.6  # ...and the cosine similarity of its nearest neighbour voting for the move


def is_catch_all(name):
    """A label that names no single archetype: Rogue, Tribal, or a family's "... - Other"."""
    return bool(name) and (name in CATCH_ALL or name.endswith(" - Other"))


def load_lists(con):
    lists = defaultdict(dict)
    for deck_id, oid, qty in con.execute(
            "SELECT deck_id, oracle_id, qty FROM deck_cards "
            "WHERE board = 'main' AND oracle_id IS NOT NULL"):
        lists[deck_id][oid] = lists[deck_id].get(oid, 0) + qty
    return lists


class Model:
    def __init__(self, lists, labelled):
        """`labelled`: {deck_id: archetype_id} for training decks that have lists."""
        self.labels = {d: a for d, a in labelled.items() if d in lists}
        df = Counter(oid for d in self.labels for oid in lists[d])
        n = len(self.labels)
        self.idf = {oid: math.log(n / c) + 1 for oid, c in df.items()}
        self.index = defaultdict(list)  # oracle_id -> [(deck_id, weight)]
        for d in self.labels:
            for oid, w in self.vector(lists[d]).items():
                self.index[oid].append((d, w))

    def vector(self, cards):
        v = {oid: qty * self.idf.get(oid, 1.0) for oid, qty in cards.items()}
        norm = math.sqrt(sum(w * w for w in v.values())) or 1.0
        return {oid: w / norm for oid, w in v.items()}

    def neighbours(self, cards, exclude=None):
        scores = defaultdict(float)
        for oid, w in self.vector(cards).items():
            for d, w2 in self.index.get(oid, ()):
                scores[d] += w * w2
        scores.pop(exclude, None)
        return sorted(scores.items(), key=lambda x: -x[1])[:K]

    def predict(self, cards, candidates=None, exclude=None):
        """Return (archetype_id, vote share, best similarity) or (None, 0, 0)."""
        votes = defaultdict(float)
        best = 0.0
        for d, sim in self.neighbours(cards, exclude):
            a = self.labels[d]
            if candidates is None or a in candidates:
                votes[a] += sim
                best = max(best, sim)
        if not votes:
            return None, 0.0, 0.0
        a, v = max(votes.items(), key=lambda x: x[1])
        return a, v / sum(votes.values()), best


def label_stats(con):
    """For each MTGTop8 label: Counter of the tcdecks archetypes of its matched decks."""
    stats = defaultdict(Counter)
    for t8_label, tc_arch in con.execute(
            "SELECT b.archetype, a.archetype_id FROM deck_links l "
            "JOIN decks a ON a.id = l.tc_deck_id JOIN decks b ON b.id = l.t8_deck_id "
            "WHERE a.archetype_id IS NOT NULL"):
        stats[label_key(t8_label)][tc_arch] += 1
    return stats


def training(con, lists):
    skip = {r[0] for r in con.execute(
        f"SELECT id FROM archetypes WHERE name IN ({','.join('?' * len(SKIP))})", list(SKIP))}
    return {t8: arch for t8, arch in con.execute(
                "SELECT l.t8_deck_id, a.archetype_id FROM deck_links l "
                "JOIN decks a ON a.id = l.tc_deck_id WHERE a.archetype_id IS NOT NULL")
            if t8 in lists and arch not in skip}


def _decide(model, stats, label, cards, alias_id, exclude=None):
    """Archetype and method for one MTGTop8 deck."""
    seen = stats.get(label_key(label))
    total = sum(seen.values()) if seen else 0
    if total:
        top, n = seen.most_common(1)[0]
        if total >= MIN_LABEL_DECKS and n / total >= RELIABLE:
            return top, "label"
        candidates = {a for a, c in seen.items() if c / total >= CANDIDATE_SHARE}
        a, _, _ = model.predict(cards, candidates, exclude)
        if a is not None:
            return a, "cards"
    a, vote, _ = model.predict(cards, exclude=exclude)
    if alias_id is not None and (a is None or a == alias_id or vote < MIN_VOTE):
        return alias_id, "alias"
    if a is not None and vote >= MIN_VOTE:
        return a, "cards"
    return alias_id, "alias" if alias_id else None


def apply(con, lists=None):
    """Re-classify MTGTop8-only decks with lists; return counts per method."""
    lists = lists if lists is not None else load_lists(con)
    model = Model(lists, training(con, lists))
    stats = label_stats(con)
    counts = Counter()
    updates = []
    for d in con.execute(
            "SELECT id, archetype, archetype_id FROM decks WHERE source = 'mtgtop8' AND has_list = 1 "
            "AND id NOT IN (SELECT t8_deck_id FROM deck_links)").fetchall():
        arch, method = _decide(model, stats, d["archetype"], lists.get(d["id"], {}), d["archetype_id"])
        counts[method or "unclassified"] += 1
        updates.append((arch, method, d["id"]))
    con.executemany("UPDATE decks SET archetype_id = ?, archetype_method = ? WHERE id = ?", updates)
    con.commit()
    return counts


def list_ids(con):
    """{tcdecks deck id: id of the deck holding its card list} (its own, else its linked MTGTop8 deck's)."""
    return {d: l for d, l in con.execute(
        """SELECT d.id, CASE WHEN d.has_list = 1 THEN d.id ELSE
                  (SELECT t8.id FROM deck_links l JOIN decks t8 ON t8.id = l.t8_deck_id
                   WHERE l.tc_deck_id = d.id AND t8.has_list = 1 ORDER BY t8.id LIMIT 1) END
           FROM decks d WHERE d.source = 'tcdecks' AND d.archetype_id IS NOT NULL""") if l is not None}


def catch_all_pick(model, cards, current, exclude=None):
    """The archetype a catch-all deck should move to, or None to keep `current`."""
    if not cards:
        return None
    a, vote, best = model.predict(cards, exclude=exclude)
    if a is None or a == current or vote < CATCH_ALL_VOTE or best < CATCH_ALL_SIMILARITY:
        return None
    return a


def reclassify_catch_all(con, lists=None):
    """Move tcdecks decks with a catch-all archetype to the archetype their card list clearly plays.

    Sets decks.archetype_id (the label stays in decks.archetype) and returns [(deck id, old, new)].
    Runs after the label step and before matched MTGTop8 decks copy their tcdecks twin.
    """
    lists = lists if lists is not None else load_lists(con)
    names = dict(con.execute("SELECT id, name FROM archetypes").fetchall())
    lid = {d: l for d, l in list_ids(con).items() if l in lists}
    current = dict(con.execute("SELECT id, archetype_id FROM decks WHERE source = 'tcdecks' "
                               "AND archetype_id IS NOT NULL").fetchall())
    model = Model(lists, {l: current[d] for d, l in lid.items() if names.get(current[d]) not in CATCH_ALL})
    moves = []
    for d, l in lid.items():
        if is_catch_all(names.get(current[d])):
            new = catch_all_pick(model, lists[l], current[d], exclude=l)
            if new is not None:
                moves.append((d, current[d], new))
    con.executemany("UPDATE decks SET archetype_id = ? WHERE id = ?", [(new, d) for d, _, new in moves])
    by = Counter((names[o], names[n]) for _, o, n in moves)
    print(f"catch-all labels: {len(moves)} tcdecks deck(s) moved by their card list"
          + "".join(f"; {o} to {n} {c}" for (o, n), c in by.most_common(8)))
    return moves


def mtgo_twins(con):
    """{mtgo.com deck id: archetype_id of the tcdecks deck it is paired with (scraper/mtgo.py link)}."""
    return dict(con.execute(
        "SELECT l.mtgo_deck_id, t.archetype_id FROM mtgo_links l JOIN decks t ON t.id = l.deck_id "
        "WHERE t.source = 'tcdecks' AND t.archetype_id IS NOT NULL"))


def apply_mtgo(con, model=None, lists=None):
    """Classify mtgo.com decks (they carry no label); return counts per method.

    A deck paired with a tcdecks deck takes its archetype ('linked': the label the rest of the site
    uses for that deck); the others go by their cards over every labelled list ('cards', when the
    nearest lists agree on one archetype with at least MIN_VOTE of the weighted vote), else stay
    unclassified.
    """
    rows = con.execute("SELECT id FROM decks WHERE source = 'mtgo'").fetchall()
    if not rows:
        return Counter()
    if lists is None:
        lists = load_lists(con)
    if model is None:
        model = Model(lists, training(con, lists))
    twins = mtgo_twins(con)
    counts = Counter()
    updates = []
    for (deck_id,) in rows:
        if deck_id in twins:
            arch, method = twins[deck_id], "linked"
        else:
            a, vote, _ = model.predict(lists.get(deck_id, {}))
            arch, method = (a, "cards") if a is not None and vote >= MIN_VOTE else (None, None)
        counts[method or "unclassified"] += 1
        updates.append((arch, method, deck_id))
    con.executemany("UPDATE decks SET archetype_id = ?, archetype_method = ? WHERE id = ?", updates)
    con.commit()
    return counts


def topdeck_twins(con):
    """{TopDeck deck id: (archetype_id, source)} of the deck it is paired with in a tcdecks or MTGTop8 copy of
    its event (scraper/topdeck.py link); a tcdecks twin wins over an MTGTop8 one."""
    out = {}
    for td, arch, source in con.execute(
            "SELECT l.topdeck_deck_id, t.archetype_id, t.source FROM topdeck_links l JOIN decks t ON t.id = l.deck_id "
            "WHERE t.archetype_id IS NOT NULL ORDER BY t.source = 'tcdecks'"):
        out[td] = (arch, source)
    return out


def apply_topdeck(con, model=None, lists=None, aliases=None):
    """Classify TopDeck.gg decks; return counts per method.

    A deck paired with a tcdecks deck takes its archetype ('linked'), as mtgo.com decks do. The others go
    by their cards ('cards', MIN_VOTE of the weighted vote, as apply_mtgo). TopDeck's own label (free
    text: the player's name for the deck, else TopDeck's automatic one) is only a hint: it settles a deck
    whose cards give no clear vote, or that has no list, when it is a known archetype name or alias
    ('alias'). A deck without a list paired only with an MTGTop8 deck takes that deck's archetype ('linked').
    """
    rows = con.execute("SELECT id, archetype FROM decks WHERE source = 'topdeck'").fetchall()
    if not rows:
        return Counter()
    if lists is None:
        lists = load_lists(con)
    if model is None:
        model = Model(lists, training(con, lists))
    aliases = aliases if aliases is not None else load_taxonomy(con)
    twins = topdeck_twins(con)
    counts, updates = Counter(), []
    for deck_id, label in rows:
        twin = twins.get(deck_id)
        cards = lists.get(deck_id)
        hint = lookup_alias(aliases, "topdeck", label) if label else None
        if twin and (twin[1] == "tcdecks" or not cards):
            arch, method = twin[0], "linked"
        elif cards:
            a, vote, _ = model.predict(cards)
            if a is not None and (vote >= MIN_VOTE or a == hint):
                arch, method = a, "cards"
            elif hint is not None:
                arch, method = hint, "alias"
            else:
                arch, method = None, None
        else:
            arch, method = (hint, "alias") if hint is not None else (None, None)
        counts[method or "unclassified"] += 1
        updates.append((arch, method, deck_id))
    con.executemany("UPDATE decks SET archetype_id = ?, archetype_method = ? WHERE id = ?", updates)
    con.commit()
    return counts


def evaluate_topdeck(con):
    """How often a TopDeck deck's cards alone give its tcdecks twin's archetype, and how often its own label
    (through the aliases) does: (cards right, label right, total, misses by cards)."""
    lists = load_lists(con)
    model = Model(lists, training(con, lists))
    aliases = load_taxonomy(con)
    names = dict(con.execute("SELECT id, name FROM archetypes"))
    labels = dict(con.execute("SELECT id, archetype FROM decks WHERE source = 'topdeck'"))
    right = label_right = total = 0
    misses = Counter()
    for deck_id, (arch, source) in topdeck_twins(con).items():
        if source != "tcdecks" or deck_id not in lists:
            continue
        a, vote, _ = model.predict(lists[deck_id])
        a = a if vote >= MIN_VOTE else None
        total += 1
        right += a == arch
        label_right += lookup_alias(aliases, "topdeck", labels.get(deck_id)) == arch if labels.get(deck_id) else 0
        if a != arch:
            misses[(names.get(arch), names.get(a))] += 1
    return right, label_right, total, misses


def evaluate_mtgo(con):
    """How often the cards alone give an mtgo.com deck its tcdecks twin's archetype: (right, total, misses)."""
    lists = load_lists(con)
    model = Model(lists, training(con, lists))
    names = dict(con.execute("SELECT id, name FROM archetypes"))
    right, total, misses = 0, 0, Counter()
    for deck_id, arch in mtgo_twins(con).items():
        a, vote, _ = model.predict(lists.get(deck_id, {}))
        a = a if vote >= MIN_VOTE else None
        total += 1
        right += a == arch
        if a != arch:
            misses[(names.get(arch), names.get(a))] += 1
    return right, total, misses


def evaluate(con):
    """Leave-one-out accuracy on matched decks: cards only, label only, and the combined rule."""
    aliases = load_taxonomy(con)
    lists = load_lists(con)
    truth = training(con, lists)
    model = Model(lists, truth)
    labels = dict(con.execute("SELECT id, archetype FROM decks WHERE source = 'mtgtop8'"))
    stats = label_stats(con)
    names = dict(con.execute("SELECT id, name FROM archetypes"))
    res = Counter()
    confusion = Counter()
    for d, arch in truth.items():
        # Leave this deck's own label out of the label statistics.
        key = label_key(labels[d])
        own = stats[key]
        own[arch] -= 1
        alias_id = lookup_alias(aliases, "mtgtop8", labels[d])
        cards_only = model.predict(lists[d], exclude=d)[0]
        combined, method = _decide(model, stats, labels[d], lists[d], alias_id, exclude=d)
        own[arch] += 1
        res["total"] += 1
        res["cards"] += cards_only == arch
        res["alias"] += alias_id == arch
        res["combined"] += combined == arch
        res[f"method:{method}"] += 1
        res[f"right:{method}"] += combined == arch
        if combined != arch:
            confusion[(names.get(arch), names.get(combined))] += 1
    return res, confusion
