# 11 · Accuracy

No simulator is perfectly accurate. Our promise is: **every number is checked, or it is clearly labelled as unchecked.**

## Grades

| Grade | Shown as | Meaning |
|---|---|---|
| A | **Checked** ±x | Automatic tests compare it with an independent reference. The tolerance is shown |
| B | **Trend only** | Direction and order are tested, such as "hotter is faster". The number is an illustration |
| – | **Not modelled** | No number is shown |

A result takes the lowest grade of everything it depends on.

The ±x is itself tested with random circuits. About 0.014% of all checked readings are further off than it says, mostly values that are practically zero ([details](../decisions/0002-circuit-time-method.md#result)).

## What "no expert review" means (D9)

- The app and every chemistry lab state: "Checked by automatic tests. Not reviewed by a teacher or scientist."
- A chemistry value needs **two independent sources that agree**. Two websites repeating the same original count as one.
- With one source, or sources that disagree, the value is graded B or left out.
- Records have an empty `reviewedBy` field, so experts can sign entries later without any redesign.

Automatic tests catch wrong numbers. They are weaker at catching a misleading explanation, an unrealistic picture or a missing safety note. This is the largest remaining quality risk ([13](13-delivery.md#risks)).

## Kinds of test

| Kind | Example | Runs |
|---|---|---|
| Exact answer | Capacitor charging curve | Every change |
| Trusted program | Circuit against ngspice; pH against PHREEQC | Every change |
| Conservation | Energy, charge, atoms, momentum | Every change, and while users run labs |
| Relationships | Doubling voltage doubles current in a resistor | Every change |
| Random labs | 10,000 generated circuits must solve or give a named error. Every tenth is also compared with a calculation that allows a hundredth of the error per step | Every night with new circuits; a smaller number on every change |
| Repeatability | Same lab gives identical numbers in Chrome, Firefox, Safari and Node.js. They are recorded in `tests/recorded/`, so that a change of the last digit is noticed too | Every change |
| Data | Balanced equations, sources present, constants agree with each other | Every data change |
| Speed | Budgets in [02](02-architecture.md#performance-budgets) | Every change |

ngspice and PHREEQC are test tools only and are not shipped with the app. PHREEQC must be run with redox pairs separated, and the test must first confirm that it knows every substance involved.

## Rules that stop tests being weakened

1. Reference values live in `tests/reference/`, each with its source and how it was obtained.
2. A pull request may change an engine **or** existing reference values and tolerances, not both. New reference files may arrive together with a new engine.
3. Loosening a tolerance needs a written reason in this document and the owner's approval.
4. Tests may not be skipped or deleted to make a build pass.
5. Each engine has an "error test": we add a deliberate mistake and confirm that the tests catch it.
6. When AI agents do the work, the agent that writes reference tests works from this spec and the sources, without seeing the engine code.
7. Every reported wrong result becomes a permanent test.

## Accuracy page

Each release publishes a page, created by the build, listing every test, its tolerance, the largest error found, and the share of results in each grade.

## Allowed data sources

| Source | Use |
|---|---|
| PHREEQC data files | Allowed with the [USGS notice](https://www.usgs.gov/software/phreeqc-version-3); state our changes |
| Wikidata | Good starting point; confirm each value elsewhere |
| PubChem | Rights depend on who supplied the entry; check each one |
| CODATA constants, IUPAC atomic masses | Allowed for individual values, with citation |
| Scientific papers | Individual measured values, with citation |
| Works in the public domain: US government publications, and books printed before 1931 such as the *International Critical Tables* | Allowed |
| EU law on labelling | Hazard symbols and statements |
| NIST Standard Reference Data | [Copyrighted](https://www.nist.gov/open/license). Use only to compare; never bulk copy |
| Commercial handbooks, textbooks still under copyright, other virtual labs | Not a data source |

The terms of each source must be confirmed and recorded in [`data/SOURCES.md`](../../data/SOURCES.md) before its first use.
