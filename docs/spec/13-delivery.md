# 13 · Delivery

## Order of work

No dates are given, because we have no measured speed yet. After M1 there will be a basis for estimates.

| Step | Contents | Done when |
|---|---|---|
| **M0 Foundations** | Repository, build, licences, lab file format, commands, empty workbench, test tools | A lab with one placeholder part can be saved, opened, undone and shared by link. The drawing test in [02](02-architecture.md#drawing) passes. Identical numbers in Chrome, Firefox, Safari and Node.js |
| **M1 Circuit engine** | R1 parts and solver, no polished interface | All 60 reference circuits meet their tolerances. 10,000 random circuits solve or give a named error |
| **M2 Workbench** | Building, running, graphs, properties, both languages, accessibility, automatic saving in the browser, offline use | Every R1 `WB` requirement has a passing test |
| **M3 MCP** | Tools in [10](10-mcp.md) | The agent acceptance test passes |
| **R1 Circuits** | M0–M3, 24 activities, accuracy page | [Release checklist](#release-checklist) complete |
| **R1.x** | Remaining circuit parts, 4000 and 7400 chips | 150 or more part types |
| **R2** | Optics and mechanics | Their tolerances met |
| **R3** | Waves, electromagnetism, power grid | Their tolerances met |
| **R4** | Chemistry core | Tolerances met; coverage table published |
| **R5** | Electrochemistry and organic chemistry | Same |

Chemistry data collection starts right after M1 (D13), because it is slow and independent of the code.

## How AI agents work on this project

1. One task covers one requirement ID or a small group, and names its acceptance test.
2. The test is written first, from the spec.
3. A different agent reviews the change against the spec.
4. All tests and budgets must pass before merging.
5. If the spec is unclear, the agent asks the owner. It does not invent science.
6. Large design changes get a short decision note in `docs/decisions/`.

## Release checklist

- [ ] All reference, repeatability and speed tests pass
- [ ] Every "must" requirement for the release has a test
- [ ] Accuracy page published
- [ ] English and Vietnamese complete
- [ ] Accessibility: automatic checks pass, plus a manual keyboard and screen-reader run ([how](../manual-run.md#screen-reader))
- [ ] Manual run on a real low-end laptop, a tablet and a phone ([how](../manual-run.md))
- [ ] Works with the network switched off after the first visit
- [ ] Dependency licences checked, and all their texts included in both programs
- [ ] AI agents manage with the tools ([test](../../tests/agents/README.md))
- [ ] No copied artwork or text ([01](01-product.md#originality-rules))
- [ ] Public launch only: codename replaced, and the new name checked for trademark conflicts
- [ ] Public launch only: final address chosen ([how](../publishing.md#before-the-first-time))

## Risks

| Risk | Effect | Response |
|---|---|---|
| No expert review (D9) | A wrong or misleading result reaches students | Grades, two-source rule, visible notice, `reviewedBy` field. **Recommended: have one chemistry teacher check R4 before launch** |
| Chemistry data takes longer than planned | R4 is late | Start right after M1; publish coverage; release by class of chemical |
| Hidden Crocodile features are missed (D8) | Teachers find gaps | Careful wording; public "request a feature" form |
| All ages at once (D5) | R1 grows too large | Level setting; R1.x takes the overflow |
| International lessons do not fit Vietnamese classes (D4) | Less use in Vietnam | Vietnamese in R1; activities can be mapped to other curricula as data |
| Low-end devices are too slow | Poor experience in schools | Budgets tested on every change; honest slow-motion display |
| Similar name or look | Legal complaint | Originality rules; new name before launch; professional legal check |
| AI-written tests repeat the same mistake as the code | False confidence | External references, separate authors, deliberate-error tests |

## Questions still open

These do not block M0. The default applies unless the owner decides otherwise.

| Question | Default |
|---|---|
| Public product name | Decide before R1 launch. "OpenLab" is taken in our field: laboratory software of Agilent, a virtual science lab for schools on Meta Quest, and a teaching platform of a college in New York (searched on 26 December 2026) |
| May the app also be used under later versions of the AGPL? | No ("AGPL-3.0-only"). Easy to widen now; hard once others have contributed |
| Address of the site on GitHub Pages (D17) | Decide together with the name. It must not change afterwards ([why](../publishing.md#before-the-first-time)) |
| Must contributors sign an agreement allowing later relicensing? | No; contributors certify that the work is theirs |
| Who confirms the Vietnamese translation? | Marked as machine-translated until a native speaker confirms it |
