# 03b · Activities of R1

WB-54 asks for at least 24 original circuit activities, 8 per level. This page lists them, and the rules that they follow. How activities work is in [03a](03a-workbench-details.md#activities).

## The list

Sections: 0625 is Cambridge IGCSE Physics (2026–28), 9702 Cambridge International AS & A Level Physics (2025–27), 0478 Cambridge IGCSE Computer Science (2026–28), 9618 Cambridge International AS & A Level Computer Science (2027–29). Only numbers of sections are named, and no text is copied.

The order is that of the list in the app.

### Starter (11–14)

| File | Students find out | Sections |
|---|---|---|
| `light-a-lamp` | A lamp needs a closed loop. Two lamps in series share the voltage | 0625: 4.3.1, 4.3.2 |
| `two-lamps-two-switches` | In parallel, each lamp has the full voltage and its own switch | 0625: 4.3.1, 4.3.2 |
| `is-current-used-up` | The current is the same before and behind a lamp. At a junction it divides | 0625: 4.2.2, 4.3.2 |
| `cells-in-a-row` | Voltages of cells in series add up. A cell that is the wrong way round subtracts | 0625: 4.2.3, 4.3.2 |
| `dim-a-lamp` | More resistance means less current. Half the current is far less than half the light | 0625: 4.2.4, 4.3.1 |
| `reverse-a-motor` | A motor turns the other way if the current does. Two two-way switches do that | 0625: 4.3.1 |
| `one-way-light` | An LED only works one way round, and needs a resistor | 0625: 4.3.1 |
| `light-on-the-stairs` | Two two-way switches control one lamp from two places | 0625: 4.3.1 |

### Standard (14–16)

| File | Students find out | Sections |
|---|---|---|
| `ohms-law` | Current is proportional to voltage at constant temperature | 0625: 4.2.4 |
| `three-curves` | Current–voltage graphs of a resistor, a lamp, a diode and an LED | 0625: 4.2.4; 9702: 9.3 |
| `combined-resistance` | Resistors in series and in parallel | 0625: 4.3.2; 9702: 10.2 |
| `share-a-voltage` | The potential divider, and why it cannot feed a lamp | 0625: 4.3.3; 9702: 10.3 |
| `light-in-the-dark` | A light-dependent resistor in a divider switches a light. Two thresholds keep it from flickering | 0625: 4.3.3; 9702: 10.3 |
| `boil-water` | Electrical power, energy, kilowatt-hours and cost | 0625: 2.2.2, 4.2.5 |
| `why-fuses-blow` | Overload, short circuit, and why a fuse must fit the cable | 0625: 4.4 |
| `seat-belt-warning` | AND and NOT gates, and truth tables | 0478: 10; 9618: 3.2 |

### Advanced (16–18)

| File | Students find out | Sections |
|---|---|---|
| `internal-resistance` | Electromotive force and internal resistance from a straight line; largest power | 9702: 10.1 |
| `kirchhoffs-laws` | Two batteries in one circuit. A negative result means the other direction | 9702: 10.2 |
| `compare-voltages` | A potentiometer measures without drawing current; a voltmeter does not | 9702: 10.1, 10.3 |
| `discharging-a-capacitor` | Exponential decay and the time constant | 9702: 19.3 |
| `energy-in-a-capacitor` | Half of the energy from the battery is stored, whatever the resistance | 9702: 19.1, 19.2 |
| `peak-and-effective-values` | Effective values, and the mean power of alternating current | 9702: 21.1 |
| `from-ac-to-dc` | Half-wave and full-wave rectification, and smoothing | 9702: 21.2 |
| `adding-with-gates` | Half adder, full adder, four-bit adder | 9618: 15.2; 0478: 10 |

## Rules

Checked by tests:

1. **Every number is true.** Each value with a unit in a text, a hint or a title is a setting of the lab, a result of the engine at that moment, or a calculation. The tests say which, and compare it with all its digits.
2. Every step with a check can be done, and is not done before the student has done something. Typical wrong attempts do not count, and neither does what was measured before a change. Where there is another right way, it counts as well, for example a lamp or an ammeter that is connected the other way round. A step says "Run" when the lab stands still and has to run, as after a change of the scene. Unless a step names a speed, it can be done at up to 20 times the normal one.
3. Nothing breaks and no problem is reported, unless that is the topic.
4. Starter activities use only parts of the starter level, standard activities none of the advanced level.
5. English and Vietnamese have the same numbers. Each text uses the decimal sign of its language.
6. A step has at most 320 characters and a hint at most 220, in both languages. On the reference laptop, every step fits beside the bench without scrolling, even with wide letters such as those of DejaVu Sans. Starter activities have sentences of at most 20 words in English.
7. Buttons and parts are called what they are called in the app, in both languages. No text on the bench lies on another part or text, and on the reference laptop the size of the letters there is at least 8 pixels, also with the lower panel open. (As with every font, small letters are about half as high as that.)
8. Sections of a syllabus exist ([`data/syllabuses.json`](../../data/syllabuses.json)).

Checked by review:

1. **Predict, try, explain.** The student decides what will happen before trying it. The explanation comes after the observation, never before.
2. The last step says what was found, and asks something that goes further.
3. What the model leaves out is said where it matters, such as boiling water.
4. **Safety.** Circuits with mains voltage say that they must never be tried in reality. The same holds for other things that students could try at home: charging ordinary batteries, or opening a camera flash.
5. Formulas use the letter that schools use: V for voltage in English, U in Vietnamese.
6. All texts are our own. No task is taken from a book, an exam or another program.
