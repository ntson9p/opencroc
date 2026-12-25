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
2. `source`, `place` and `text` let anybody find the value again. `text` is copied from the source and contains the number as printed.
3. The best source comes first: its value is used. The others confirm it. If one disagrees, **keep it in the list**. The value then gets grade B by itself. Never leave out a source because it disagrees; if there is a good reason to doubt it, say so in `note`.
4. `origin` names the book that a source quotes, if it does. This decides whether two sources are independent.
5. Do not convert units. Write what is printed, and its unit.
6. Colours: choose the nearest word of the list. `text` keeps the original words.
7. If text recognition garbled an old page, read the picture of the page and write "read from the scan" in `note`.

`node tools/verify-chemistry.ts <folder> [record …]` finds every quoted text again in its source, over the network.

## Names

- `iupac`: systematic name, such as "copper(II) sulfate pentahydrate" or "sulfuric acid".
- `en`: the name used in Cambridge syllabuses, which is usually the same.
- `vi`: the traditional Vietnamese name, such as "Đồng(II) sunfat". The 2018 curriculum uses names like "Copper(II) sulfate" instead; `iupac` already covers those, so the app can show either.

## Hazards

Symbols and statements come from Annex VI of the EU regulation (`clp`), for the substance itself. An empty list means: we looked, and the law lists nothing. Classifications for solutions depend on the concentration; the regulation gives limits for some of them, which go into further entries with `applies`.

Records contain no instructions, no amounts for dangerous mixtures and no uses outside of school (spec [08](../../docs/spec/08-chemistry.md#safety-limits)).
