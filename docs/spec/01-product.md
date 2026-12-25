# 01 · Product

## Goal

Give every student a lab bench that is free, opens in a browser, and gives results they can trust.

## Users

| User | Needs |
|---|---|
| Student, 11–14 | Build a simple experiment in under two minutes without instructions |
| Student, 14–18 | Measure, plot, change variables, compare with theory |
| Teacher | Open a ready-made lab, adapt it, show it full screen, share a link |
| Lesson author | Write guided activities and translate them |
| AI agent | Build, run and measure labs through a stable interface |

## What makes it different

1. **Open-ended.** Parts combine freely. It is not a set of fixed animations.
2. **Honest about accuracy.** Every result has a grade, and the app says "not modelled" instead of guessing.
3. **Open source and offline.** It cannot be withdrawn from schools.
4. **Usable by AI agents** with the same engines students use.

## Scope

| Area | Release |
|---|---|
| Workbench, graphs, lessons, sharing | R1, then improved |
| Circuits: analogue, digital, meters | R1 |
| MCP server | R1 |
| Optics and mechanics | R2 |
| Waves, electromagnetism, power grid | R3 |
| Chemistry: inorganic, titration, rates, gases | R4 |
| Electrochemistry, organic chemistry | R5 |

**Not planned:** user accounts, class management, grading, chat, a 3D room, exam question banks, opening old Crocodile or Yenka files.

**Possible after R5:** 3D molecule viewer, gears, flowchart-programmed microcontroller, optional sharing server, desktop app.

## Level setting

D5 puts ages 11–18 in one product. A setting, stored in the lab file, controls what is shown. It never changes the calculation.

| Level | Parts shown | Default display |
|---|---|---|
| Starter (11–14) | Basic parts only | Pictures, whole numbers (one decimal below 10), no error limits |
| Standard (14–16) | GCSE/IGCSE range | Symbols, 3 significant figures |
| Advanced (16–18) | Everything | Symbols, 4 significant figures, error limits |

Parts already in a lab stay visible at every level.

## Originality rules

We rebuild what a virtual lab **does**. We do not copy how another product **looks** or what it **says**.

- All icons, part drawings, sounds, colours and layout are our own.
- All lessons, help text and example labs are written from scratch.
- Nobody may use Crocodile or Yenka screenshots, help files, code, binaries or lesson files as a source.
- The feature list ([12](12-coverage.md)) records facts from public pages, in our own words, with links.
- Syllabuses are referenced by section number and never quoted.
- Component behaviour comes from physics and public datasheet facts. Manufacturers' model files are not copied.
- "Crocodile" and "Yenka" appear only in factual comparisons, never in the product name, logo or advertising.

## Success measures

There is no tracking, so these are measured by tests and by asking teachers.

| Measure | Target |
|---|---|
| Published accuracy tests passing | 100% |
| New user builds a working lamp circuit | 8 of 10 people within 2 minutes |
| Vietnamese interface translated | 100% at every release |
| Works on the reference low-end laptop | Meets every budget in [02](02-architecture.md#performance-budgets) |
