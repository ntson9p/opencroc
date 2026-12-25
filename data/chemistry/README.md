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

## Names

- `iupac`: systematic name, such as "copper(II) sulfate pentahydrate" or "sulfuric acid".
- `en`: the name used in Cambridge syllabuses, which is usually the same.
- `vi`: the traditional Vietnamese name, such as "Đồng(II) sunfat". The 2018 curriculum uses names like "Copper(II) sulfate" instead; `iupac` already covers those, so the app can show either.

## Hazards

Symbols and statements come from Annex VI of the EU regulation (`clp`), for the substance itself. Classifications for solutions depend on the concentration. The limits of the entry come first, then the general limits of Annex I; each range is one entry with `applies`.

**An empty list does not mean "harmless".** It means: we looked, and Annex VI does not name the chemical. That annex lacks many oxidants (nitrates), irritants and even calcium and sodium oxide. The maker must then classify it. So the app must never show such a chemical as safe.

`warnings` quotes what other sources say about dangers, such as "strong oxidant". Fill it in if the list is empty or missing. If the law is not clear, leave `hazards` out and explain it under `missing`.

Records contain no instructions, no amounts for dangerous mixtures and no uses outside of school (spec [08](../../docs/spec/08-chemistry.md#safety-limits)).
