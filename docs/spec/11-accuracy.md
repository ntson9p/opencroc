# 11 · Accuracy

No simulator is perfectly accurate. Our promise is: **every number is checked, or it is clearly labelled as unchecked.**

## Grades

| Grade | Shown as | Meaning |
|---|---|---|
| A | **Checked** ±x | Automatic tests compare it with an independent reference. The tolerance is shown |
| B | **Trend only** | Direction and order are tested, such as "hotter is faster". The number is an illustration |
| – | **Not modelled** | No number is shown |

A result takes the lowest grade of everything it depends on.

The ±x is itself tested with random circuits. About 0.014% of all checked readings are further off than it says, mostly values that are practically zero ([details](../decisions/0002-circuit-time-method.md#result)). This was measured with 60,000 circuits. In the 10,000 of the accuracy page it is 0.026%, because a few circuits decide.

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

Each release publishes a page, created by the build. It lists every reference circuit with its tolerance and the largest error found, the share of results in each grade, and what the other kinds of test do. It says only what the tests really do: a reader must not believe that the readings of their own circuit were compared with anything.

There is one file for each language, `accuracy.<language>.html`, beside the app. It needs no JavaScript and works offline. The settings and the explanation of each reading lead to it. It shows, in this order:

| Part | Contents |
|---|---|
| What the numbers mean | The two grades, and what nobody has done: no teacher or scientist has reviewed the app (D9), nor a person the translation if that is so. The tests compare the app with the equations of its models. Real parts differ from these, often by several percent |
| Grades | How many kinds of readings are checked, the name of each one that is a trend only, and when all readings are |
| Reference circuits | One row for each: what it shows, where the right values come from, how many values are compared, how far they may be off and how far the worst one is. The least accurate come first, measured by the share of what is allowed |
| Random circuits | How many were tried, how many have no solution, how many could be compared with a finer calculation of the same engine, and how often the result is further off than it should be |
| Other tests | Deliberate mistakes, repeatability, energy, activities, speed |

The errors come from `tests/recorded/accuracy.json`, which the tests of the engine write. Another test fails if it does not fit the engine any more, so every change of the accuracy can be seen in the change of the code that causes it. The texts of the reference circuits are in the files themselves, their translations in `tests/reference/translations/`.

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
