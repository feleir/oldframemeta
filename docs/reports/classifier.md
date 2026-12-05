# Archetype classifier

Evaluated leave-one-out on decks found on both sites: the tcdecks archetype is the answer, the MTGTop8 label and card list are the inputs.

| Method | Correct | Accuracy |
|---|---:|---:|
| MTGTop8 label via aliases | 10413 of 12450 | 83.6% |
| Card list only | 11715 of 12450 | 94.1% |
| Combined rule (used) | 11736 of 12450 | 94.3% |

The combined rule keeps a label when ≥ 90% of its matched decks share one archetype, otherwise lets the card list decide (among the archetypes that label has been used for, or among all archetypes for an unknown label).

## Most common mistakes

| tcdecks says | Classifier says | Decks |
|---|---|---:|
| UW Control | Landstill | 34 |
| Mono Black | Pit Rack | 28 |
| Landstill | UW Control | 19 |
| Survival - Other | Elves | 17 |
| Oath | Oath Ponza | 15 |
| Pit Rack | Mono Black | 13 |
| Gamekeeper | The Rock | 12 |
| Zombie Infestation | Survival Infestation | 11 |
| Terrageddon | Oath Ponza | 10 |
| Burn | Zoo | 10 |
| Devourer Combo | MUD | 9 |
| Terrageddon | Mr T | 9 |
| Survival - Other | Survival RG | 9 |
| Oath | Oath Spec | 8 |
| Gro-A-Tog | Psychatog | 8 |

## How each deck in the field got its archetype

| Rule | Decks |
|---|---:|
| tcdecks label | 24682 |
| MTGTop8 label (reliable) | 848 |
| card list (nearest neighbours) | 316 |
| MTGTop8 label via aliases | 13 |
| unclassified | 6 |
