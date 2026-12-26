# Specification

Version 0.1 · 25 December 2026 · Draft for the owner's review

This is the source of truth for what we build and how we know it is correct. If code and spec disagree, one of them is a bug: fix the code, or change the spec in the same pull request.

## Documents

| # | Document | Answers |
|---|---|---|
| 01 | [Product](01-product.md) | Who is it for, what is in and out, what must stay original? |
| 02 | [Architecture](02-architecture.md) | Which parts exist, in which language, and how do they talk? |
| 03 | [Workbench](03-workbench.md) | How do people use it? |
| 03a | [Workbench details](03a-workbench-details.md) | How does each tool on the workbench behave, exactly? |
| 03b | [Activities of R1](03b-activities.md) | Which activities come with the app, and which rules do they follow? |
| 04 | [Circuits](04-circuits.md) | First release |
| 04a | [Circuit models](04a-circuit-models.md) | How does each circuit part behave, exactly? |
| 05 | [Optics](05-optics.md) | Rays, lenses, mirrors |
| 06 | [Mechanics](06-mechanics.md) | Forces, motion, gases as particles |
| 07 | [Waves](07-waves.md) | Ripple tank, sound, strings |
| 08 | [Chemistry](08-chemistry.md) | Reactions, titration, electrolysis |
| 09 | [File format](09-file-format.md) | How a lab is saved and shared |
| 10 | [MCP](10-mcp.md) | How AI agents use the lab |
| 10a | [MCP details](10a-mcp-details.md) | How does each tool for AI agents behave, exactly? |
| 11 | [Accuracy](11-accuracy.md) | How we prove results are right |
| 12 | [Coverage](12-coverage.md) | Every public Crocodile/Yenka feature, mapped to our plan |
| 13 | [Delivery](13-delivery.md) | Build order, acceptance tests, risks |

## Decisions made by the owner

| ID | Decision | Consequence |
|---|---|---|
| D1 | Runs entirely in the browser, no simulation server | Hosting is static files; everything works offline |
| D2 | TypeScript interface, Rust engines compiled to WebAssembly | Two languages, one build |
| D3 | 2D workbench; 3D extras may come later | No 3D code before release 5 |
| D4 | International first | English is the source language; lessons map to international syllabuses. Vietnamese is the second language and ships in the first release |
| D5 | Ages 11–18 together | Parts and lessons need three levels, so beginners are not overwhelmed |
| D6 | Circuits are released first | Other labs follow one at a time |
| D7 | AGPL-3.0 app; Apache-2.0 engines and file format; CC BY-SA 4.0 lessons | Each folder states its licence |
| D8 | Feature list built from public sources only | We may claim "covers every publicly documented feature in our list", never "covers everything" |
| D9 | Science is checked automatically, with no expert reviewers | Results carry an accuracy grade, and lab pages say "not reviewed by a teacher or scientist" ([11](11-accuracy.md)) |
| D10 | OpenCroc is a codename | The name lives in one config value; public launch is blocked until it is replaced |
| D11 | Supplies are almost ideal by default: 0.01 Ω inside | Results match textbooks within 0.1%, and a short circuit still has an answer. Lessons on internal resistance set a higher value |
| D12 | Overloaded parts break after overheating briefly, and then stop conducting | Lamps survive their switch-on surge. The time until breaking is graded "trend only" |
| D13 | Chemistry data collection starts right after M1 | M1 concentrates on circuits |
| D14 | Nothing unfinished is published. There is no public test version before R1 | The app and the MCP server are built and tested, but neither hosted nor uploaded to a package registry. Where the site lives: D17 |
| D15 | Reactions that no target syllabus names stay, and are marked "beyond the syllabus" | The syllabus sections of every reaction must be complete before R4, or the marks would be wrong ([08](08-chemistry.md#beyond-the-syllabus)) |
| D16 | Vietnamese chemical names: those of the 2018 curriculum come first, such as "sulfuric acid". The older ones, such as "axit sunfuric", can still be searched | All Vietnamese names are checked once more before R4 ([08](08-chemistry.md#names-of-substances)) |
| D17 | The web app is hosted on GitHub Pages | Static files in a folder that may lie beside other sites. How it is done: [publishing](../publishing.md) |
| D18 | After R1 is built, its launch comes first. R2 (optics and mechanics) and R1.x (more circuit parts) are both wanted, but later | Every report to the owner names both as open, until they have begun |

## Decisions made while writing (owner may change them)

| ID | Decision | Why |
|---|---|---|
| S1 | We write our own chemistry solver and use PHREEQC only to check it | Our tests showed PHREEQC's normal mode gives wrong school results for redox. Keeping it separate also gives us an independent check |
| S2 | We write our own mechanics solver, not a game engine | A popular game engine lost 47% of a pendulum's energy in one minute at its normal step rate |
| S3 | Web, desktop and MCP all run the same WebAssembly file | The same lab gives the same numbers everywhere |
| S4 | No accounts, tracking or ads | Avoids holding children's data |
| S5 | Microcontroller programming, gears, mathematics and dance programming are not planned before release 5 | They belong to other Crocodile/Yenka products, not Physics or Chemistry |
| S6 | Old Crocodile and Yenka files cannot be opened | The formats have no public description, and D8 limits us to public sources |

## Words used here

- **Lab**: a file with one or more scenes.
- **Scene**: one workbench with parts on it.
- **Part**: anything placed on the bench, such as a lamp, lens or beaker.
- **Engine**: the Rust code that calculates one subject.
- **Reference**: a trusted value or program used to check an engine.
- **Tolerance**: the largest allowed difference from the reference.
- **R1–R5**: public releases, defined in [13](13-delivery.md).
- **Must / should**: "must" blocks the release; "should" does not.
