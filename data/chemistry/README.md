# Chemistry data

One JSON file per record. `tools/chemistry/schema.ts` defines every field, and `node tools/check-chemistry.ts` checks all files. [SOURCES.md](../SOURCES.md) lists what may be used.

| Folder or file | Contents |
|---|---|
| `shelf.json` | The chemicals that users will find, by class |
| `substances` | One record per pure solid, liquid or gas. Crystals with water have their own record |
| `ions` | Dissolved ions: colour, heat of formation, free energy, entropy |
| `indicators` | Indicators and test chemicals, which often have no formula |
| `mixtures` | Air |
| `equilibria` | Acids, precipitates, complexes, gases in water: log K at 25 °C and heat of reaction |
| `reactions` | What happens when chemicals meet, or when one is heated: equation, conditions, signs, speed |
| `quiet` | Pairs that show no visible change at room temperature |
| `salts.json` | Whether a salt dissolves, where neither a solubility nor a constant is known |
| `elements.json` | Atomic masses |

## Rules for a value

1. **Look it up. Never write a number from memory.** If no allowed source has it, list it under `missing` and say where you looked.
2. `source`, `place` and `text` let anybody find the value again. `text` is copied from the source and contains the number as printed. For a curve, one of its points is enough. If the sign differs, such as for heat given off, say why in `note`.
3. The best source comes first: its value is used. The others confirm it. If one disagrees, **keep it in the list**. The value then gets grade B by itself. Never leave out a source because it disagrees; if there is a good reason to doubt it, say so in `note`.
4. `origin` names the book that a source quotes, if it does. This decides whether two sources are independent, also for indicators and mixtures. `other-work` stands for a paper that has no entry of its own; name it in `note`.
5. Do not convert units. Write what is printed, and its unit.
6. Colours: choose the nearest word of the list. `text` keeps the original words.
7. If text recognition garbled an old page, read the picture of the page and write "read from the scan" in `note`.

`node tools/verify-chemistry.ts <folder> [record …]` finds every quoted text again in its source, over the network.

## Rules for reactions

A reaction happens in our lab **only if a record or a constant says so**, and "no visible change" is shown only if a record says so. Everything else is "We don't have data for this mixture." So a gap is honest, but a wrong record is a wrong lesson.

- **One record per event, without the ions that only watch.** `Zn(s) + 2 H+(aq) = Zn+2(aq) + H2(g)` serves every dilute acid. Precipitates and acids with bases need no record if `equilibria` has the constant: the program finds them.
- **States decide where a record applies**: `(s)`, `(l)`, `(g)` or `(aq)`. A record applies if everything on the left is there, in one of the two chemicals or in the water. `HNO3(aq)`, `HCl(aq)` and `H2SO4(l)` stand for the acids where they do more than give H+. With a metal, nitric acid only counts as `HNO3(aq)`, because it usually gives no hydrogen. `H2SO4(l)` always means the concentrated acid.
- `from` proves that it happens **and** what forms. Two sources of different origin give grade A.
- `needs` lists what it takes beyond bringing the chemicals together at room temperature. If a source says "slowly in the cold, quickly when heated", nothing is needed, and `speed` says how slow. A piece of metal with a protecting layer of oxide counts as it lies in the cupboard.
- `except` lists particles that change the result, such as `H2SO4(l)` or `SO4-2(aq)`. If one of them is in either chemical, the record does not apply, and without another record the app says that it has no data. Say in `missing` or in a `note` why.
- `sees` lists signs that a person notices, in our own words and in both languages, each with its source. Name the colour of what forms.
- `speed` is a word, for powder and solutions of about 0.1 to 1 mol/L. Leave it out if no source says anything.
- `quiet` needs a source that says so, or a general rule in a source that clearly covers each pair ("lead, copper and silver do not decompose water"). `*(aq)`, `*(l)` and the like stand for everything in that state. Never conclude from "we found nothing".
- Only kinds of reactions that occur in school (spec [08](../../docs/spec/08-chemistry.md#safety-limits)). Leave out explosives and anything whose only point is a danger. If two chemicals make a poisonous gas in an ordinary school experiment, or by accident, say in `sees` that it is poisonous.

`node tools/pairs.ts silver-nitrate` shows what the data say about one chemical with all others, and `node tools/pairs.ts --gaps` what is missing most often.

## Names

- `iupac`: systematic name, such as "copper(II) sulfate pentahydrate" or "sulfuric acid".
- `en`: the name used in Cambridge syllabuses, which is usually the same.
- `vi`: at present the traditional Vietnamese name, such as "Đồng(II) sunfat". The owner decided that the app shows the names of the 2018 curriculum first, such as "copper(II) sulfate", and that the traditional ones stay searchable ([spec](../../docs/spec/08-chemistry.md#names-of-substances)). The data are changed and checked again before R4.

## Hazards

Symbols and statements come from Annex VI of the EU regulation (`clp`), for the substance itself. Classifications for solutions depend on the concentration. The limits of the entry come first, then the general limits of Annex I; each range is one entry with `applies`.

**An empty list does not mean "harmless".** It means: we looked, and Annex VI does not name the chemical. That annex lacks many oxidants (nitrates), irritants and even calcium and sodium oxide. The maker must then classify it. So the app must never show such a chemical as safe.

`warnings` quotes what other sources say about dangers, such as "strong oxidant". Fill it in if the list is empty or missing. If the law is not clear, leave `hazards` out and explain it under `missing`.

Records contain no instructions, no amounts for dangerous mixtures and no uses outside of school (spec [08](../../docs/spec/08-chemistry.md#safety-limits)).
