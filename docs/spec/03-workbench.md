# 03 · Workbench

The workbench is shared by every subject. IDs (`WB-…`) are used in tests and pull requests. Everything is R1 unless marked. The exact behaviour is in [03a](03a-workbench-details.md).

## Layout

| Area | Contents |
|---|---|
| Left | Part library: search, groups, recently used. If the lab has an activity, its steps stand above |
| Centre | The bench. Scene tabs sit below it |
| Right | Properties of the selected part, or of the scene if nothing is selected |
| Top | Run/pause, step, reset, speed, undo, share, full screen |
| Bottom, optional | Graphs and data table |

On screens narrower than 900 px, the side areas become drawers. On phones, viewing and running must work fully; building should work.

## Building

| ID | Requirement |
|---|---|
| WB-01 | Add a part by dragging it, by click-then-click, or with the keyboard |
| WB-02 | Search finds parts by name, symbol and common synonyms in the current language. Vietnamese search works with or without accents ("dien tro" finds "điện trở") |
| WB-03 | Move, rotate, flip, copy, paste, delete, multi-select and align |
| WB-04 | Snap to grid and to connection points; hold a key to switch snapping off |
| WB-05 | Unlimited undo and redo within a session, including property changes |
| WB-06 | Dropping a part onto a wire inserts it into that wire |
| WB-07 | Dropping a part onto a compatible part offers to replace it and keeps the connections |
| WB-08 | Click a value on the bench to edit it. Units such as `4k7`, `10 µF`, `0.1 M` are understood |
| WB-09 | Parts respond immediately. Building while running is allowed |
| WB-10 | Lock a part, or lock the whole scene so that only chosen controls can change |

## Running

| ID | Requirement |
|---|---|
| WB-20 | Run, pause, single step, reset to the starting state |
| WB-21 | Speed from 0.001× to 100×, with the real speed shown when the device cannot keep up |
| WB-22 | Reset restores exactly the state before the first run |
| WB-23 | Errors appear next to the part responsible, in plain words, with a suggested fix |

## Measuring

| ID | Requirement |
|---|---|
| WB-30 | Any measurable quantity can be shown as a number, bar or graph |
| WB-31 | Graphs plot any quantity against any other quantity, including time |
| WB-32 | Up to 8 lines per graph; zoom, pan, cursor, gradient and area under the curve |
| WB-33 | Add a theory curve from a formula, and a best-fit line with its equation |
| WB-34 | Data table with manual entries and calculated columns; export CSV |
| WB-35 | Every number can show its accuracy grade and tolerance ([11](11-accuracy.md)) |
| WB-36 | Optional random and systematic measurement error, for teaching uncertainty. Off by default and clearly marked when on |

## Presenting

| ID | Requirement |
|---|---|
| WB-40 | Text, images, arrows, shapes, ruler, protractor and stopwatch on the bench |
| WB-41 | Buttons and sliders that control any property |
| WB-42 | Part tray: a small set of parts that students may use, hiding the full library |
| WB-43 | Several scenes in one lab; add, remove, rename, reorder |
| WB-44 | Full-screen view with large controls for projectors and touch boards |
| WB-45 | Export the bench as PNG or SVG, and print it |

## Guided activities

| ID | Requirement |
|---|---|
| WB-50 | An activity is a list of steps with text, an optional picture and an optional check |
| WB-51 | Checks use measured values or connections, for example "current through lamp 1 is between 0.19 and 0.21 A" |
| WB-52 | Activities can be created and edited inside the app |
| WB-53 | Each activity lists its level, language, author, licence and syllabus sections |
| WB-54 | R1 includes at least 24 original circuit activities: 8 per level |

## Sharing

| ID | Requirement |
|---|---|
| WB-60 | Save and open lab files on the device |
| WB-61 | Share a small lab as a link. The lab is stored after the `#` in the address, so it is never sent to a server |
| WB-62 | If a lab is too large for a link, say so and offer the file |
| WB-63 | Embed a lab in another page; view-only and full modes |
| WB-64 | Opening a shared lab never overwrites the user's own work |

## Accessibility

Target: **WCAG 2.2 level AA**.

| ID | Requirement |
|---|---|
| WB-70 | Everything can be done with a keyboard, including wiring |
| WB-71 | Screen readers get a text description of the scene, such as "Lamp 1 connects battery + to switch 1" |
| WB-72 | Colour is never the only signal. Voltage and current also use labels, thickness or movement |
| WB-73 | Touch targets are at least 44 × 44 px in touch mode |
| WB-74 | Reduced-motion and high-contrast modes; text can grow to 200% |
| WB-75 | Sound always has a visual equivalent and starts muted in shared links |

## Languages

| ID | Requirement |
|---|---|
| WB-80 | English and Vietnamese are complete at every release. A missing translation fails the build |
| WB-81 | Interface, part names, errors and activities are all translatable without changing code |
| WB-82 | Number and decimal format follow the language, while files always store plain numbers |
| WB-83 | Layout supports right-to-left languages, even though none ship in R1 |
| WB-84 | Chemical names follow the chosen language, with IUPAC names always available. In Vietnamese, the names of the 2018 curriculum come first (R4, together with the chemicals) |
| WB-85 | Circuit symbols can be switched between IEC and ANSI styles |

Machine-written translations are marked as such until a native speaker confirms them.
