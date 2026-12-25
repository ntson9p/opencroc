# 04 · Circuits (R1)

Covers school electricity and electronics: cells and lamps, Ohm's law, sensors, transistors, op-amps, logic, a.c. and rectifiers.

## What the user sees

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
| Solver | Sparse LU. The matrix pattern is analysed once and reused until the wiring changes |
| Curved parts (diodes, transistors) | Newton's method with voltage limiting. If it fails, raise the supply gradually, then try a small helper conductance. If that fails too, report an error |
| Time | Trapezoidal method. After any sudden change, take two backward-Euler steps to stop false ringing |
| Step size | Chosen by an error estimate, starting at 100 µs for 50/60 Hz circuits |
| Switching moments | Found to within 1 µs of simulated time, or 0.1% of the signal's period if that is shorter |
| Digital parts | Event-driven, with a realistic voltage and delay at the analogue connection |
| Floating points | Every node has a 10⁻¹² S path to ground, so the matrix can be solved |
| Impossible circuits | Two different ideal supplies in parallel give a named error, not a huge number |

**Why trapezoidal:** in our prototype of a smoothed half-wave rectifier, compared with ngspice, the worst error as a share of the 10 V peak was:

| Step | Backward Euler | BDF2 | Trapezoidal |
|---|---|---|---|
| 100 µs | 0.176% | 0.099% | **0.038%** |
| 20 µs | 0.090% | 0.033% | **0.017%** |
| 5 µs | 0.027% | 0.005% | **0.001%** |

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

## R1 reference circuits

At least 60 circuits, including: series and parallel lamps, potential divider, internal resistance, lamp and diode I–V curves, capacitor charging, RL and RLC response, resonance, half- and full-wave rectifiers with smoothing, Zener regulator, transistor switch, common-emitter amplifier, op-amp inverting and non-inverting amplifiers, comparator with LDR, 555 astable and monostable, counters and adders.
