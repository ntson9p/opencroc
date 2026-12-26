# 04 · Circuits (R1)

Covers school electricity and electronics: cells and lamps, Ohm's law, sensors, transistors, op-amps, logic, a.c. and rectifiers.

## What the user sees

The exact behaviour is in [03a](03a-workbench-details.md).

| ID | Requirement |
|---|---|
| CIR-01 | Switch each scene between picture view and symbol view without changing the circuit |
| CIR-02 | Moving dots show current. Their speed follows the current; the user can choose conventional or electron direction |
| CIR-03 | Optional colouring of wires by voltage |
| CIR-04 | Lamps glow, motors turn, buzzers sound and heaters warm in proportion to the calculated values |
| CIR-05 | Parts have maximum ratings that the user can edit. Exceeding one breaks the part visibly and says why |
| CIR-06 | "Protect parts" setting: ratings are ignored, and a warning stays on screen |
| CIR-07 | Hovering over a wire or part shows voltage, current and power |
| CIR-08 | Logic chips use a supply rail that is on by default (5 V) and can be wired by hand instead |
| CIR-09 | Short circuits, open circuits and missing ground are explained in plain words |

## Parts

Levels: S = Starter, T = Standard, A = Advanced. **1** = R1, **1.x** = a later circuits update.

| Group | Parts | Level | Rel. |
|---|---|---|---|
| Supplies | Cell, battery, variable d.c. supply, a.c. supply | S | 1 |
| | Signal generator (sine, square, triangle, pulse), voltage rail, ground, current source | T/A | 1 |
| | Solar cell, hand generator | S/T | 1 |
| Switches | On/off, two-way (SPDT), double pole (DPST, DPDT), push to make, push to break | S/T | 1 |
| | Reed, tilt and micro switches, keypad | T | 1.x |
| | Relay (SPDT, DPDT), fuse, circuit breaker | T | 1 |
| Resistors and sensors | Resistor, variable resistor, potentiometer | S/T | 1 |
| | LDR, NTC and PTC thermistor | T | 1 |
| | Moisture probe, strain gauge, Hall sensor, microphone, photodiode, phototransistor | A | 1.x |
| Storage | Capacitor, electrolytic capacitor, inductor, transformer | T/A | 1 |
| Outputs | Filament lamp, LED (colours), motor, buzzer, heater | S | 1 |
| | Bell, loudspeaker, electromagnet, solenoid | T | 1 |
| | RGB LED, 7-segment display, bar display | T/A | 1.x |
| Semiconductors | Diode, Zener diode, Schottky diode, bridge rectifier | T/A | 1 |
| | NPN and PNP transistors, Darlington pair, N and P MOSFETs | A | 1 |
| | Thyristor, triac, opto-isolator | A | 1.x |
| Analogue chips | Op-amp (ideal and realistic), comparator, 555 timer, voltage regulator | A | 1 |
| Logic gates | NOT, AND, OR, NAND, NOR, XOR, XNOR, Schmitt inverter; 2–4 inputs where sensible | T | 1 |
| | Logic input, clock, logic indicator | T | 1 |
| Logic blocks | SR latch; D, JK and T flip-flops; binary and decade counters; shift register; adder | A | 1 |
| | Decoder, multiplexer, magnitude comparator, 8-bit latch, ADC, DAC, small memory | A | 1.x |
| 4000 and 7400 families | At least 47 common chips drawn with real pin numbers, built from the logic blocks above | A | 1.x |
| Meters | Ammeter, voltmeter, ohmmeter, wattmeter, joulemeter, galvanometer | S/T | 1 |
| | Two-channel oscilloscope | T/A | 1 |
| | Logic analyser | A | 1.x |

This gives 79 part types in R1 and at least 150 by the end of R1.x.

Meters can be ideal or realistic, with internal resistance.

## Calculation method

| Topic | Rule |
|---|---|
| Equations | Modified nodal analysis (Kirchhoff's laws written as a matrix) |
| Solver | Sparse LU. The matrix pattern is analysed once and reused until the wiring changes. Its factors are reused as long as the circuit hardly changes; if the currents then do not balance, the moment is solved again |
| Curved parts (diodes, transistors) | Newton's method with voltage limiting. If it fails, raise the supplies gradually, then try a larger leakage that shrinks again. If that fails too, report an error |
| Time | ESDIRK3(2), an implicit method of third order that damps very fast changes, with a correction to fourth order. [Decision 0002](../decisions/0002-circuit-time-method.md) explains why |
| Step size | From an error estimate: at most 2 millionths of the recent peak per step. At least 60 steps per period of the fastest sine, at least 12 between two corners or jumps of any other wave if something can bend the curves between them, and never longer than 10 ms. It does not depend on how much time the app asks for |
| Sudden changes | Capacitors keep their voltage and coils their current; the rest is solved again at the same moment. Charge that moves at once, as between two joined capacitors, is moved at once |
| Averages and effective values | From each step and the one before it, as a parabola, so they are right even where a step is long. A mean square is that of the parabola, not of its ends |
| Switching moments | Found by solving the step again up to the moment of the event: to 1 ns, or a 4,096th of the step if that is longer (at most 2.4 µs) |
| Circuits that switch over by themselves | After each step, the sign of the determinant of its matrix shows whether a disturbance would grow faster than the step can follow. If so, the step is shortened down to 1 ns; then the circuit falls to its new state, see [04a](04a-circuit-models.md#unstable-balance) |
| Digital parts | Event-driven, with a realistic voltage and delay at the analogue connection |
| Floating points | Every node has a 10⁻¹² S path to 0 V, so the matrix can be solved |
| Checks | After every step: Kirchhoff's current law at every node, and the energy of all coils and capacitors |
| Impossible circuits | Two different ideal supplies in parallel give a named error, not a huge number |

## Models that need care

The equations, defaults and sign rules of every part are in [04a](04a-circuit-models.md).

| Part | Model |
|---|---|
| Filament lamp | Resistance rises with temperature. The filament heats and cools, so the current surge at switch-on appears. Defined by rated voltage and power |
| LED | Diode with a forward voltage for each colour; brightness follows current |
| Battery | Voltage plus internal resistance; optional limited charge |
| Motor | Winding resistance and inductance, back-voltage, moment of inertia, load |
| Transformer | Coupled inductors; "ideal" option for lower levels |
| Transistors | Ebers–Moll for bipolar and square-law for MOSFET, with editable gain and threshold |
| 555 and regulators | Behavioural models from published working principles, not manufacturers' files |

## Accuracy targets

| Quantity | Tolerance | Checked against |
|---|---|---|
| Steady d.c. values | 0.1% | Exact formula, ngspice |
| Changing voltages and currents | 0.5% of the peak | Exact formula, ngspice |
| Kirchhoff's current law at every node | 10⁻⁹ A or one millionth of the largest current | Built-in check on every step |
| Energy supplied equals energy used and stored | 0.1% | Built-in check |
| Logic | Exact | Full truth tables and state tables |

For each reading, the engine states how large its error can be: the tolerance above, taken from the reading itself or, if it changes, from its largest value in about the last two seconds. In addition the same share of a thousandth of the largest reading of this kind in the same circuit, because small differences of large values are less exact, and 10⁻⁹ A for currents. The charge that is left in a battery does not count as a reading here, because it acts on nothing else. Circuits that are not connected do not affect each other.

## R1 reference circuits

At least 60 circuits; M1 has [232](../../tests/reference/circuits/README.md). They include: series and parallel lamps, potential divider, internal resistance, lamp and diode I–V curves, capacitor charging, RL and RLC response, resonance, half- and full-wave rectifiers with smoothing, Zener regulator, transistor switch, common-emitter amplifier, op-amp inverting and non-inverting amplifiers, comparator with LDR, 555 astable and monostable, counters and adders.
