# 0002 · How circuits move through time

**Decided in M1. ESDIRK3(2) replaces the trapezoidal method that we planned first.**

## Question

Every moment of a circuit follows from the one before. Which method calculates the next one most accurately for the same work?

Two situations matter most in school circuits, and they ask for opposite things:

- **Almost no resistance.** Our supplies have 0.01 Ω (D11). A 100 µF capacitor on such a supply settles within 1 µs, but a step is about 100 µs long. A good method skips over this.
- **Free oscillation.** A coil and a capacitor swing for a long time. A good method neither damps nor delays this.

## Measurements

Both cases have exact formulas. All methods got the same number of solutions of the circuit per cycle, because those take nearly all the time.

- A: current of a 100 µF capacitor on a 50 Hz supply through 0.011 Ω; largest error as a share of the peak
- B: free oscillation; error after 10 cycles as a share of the peak

| Solutions per cycle | Trapezoidal A | B | TR-BDF2 A | B | ESDIRK3(2) A | B |
|---|---|---|---|---|---|---|
| 120 | **3.97%** | 1.40% | 0.07% | 2.71% | 0.19% | 0.62% |
| 200 | 0.021% | 0.50% | 0.027% | 0.98% | 0.069% | **0.14%** |
| 300 | 0.004% | 0.22% | 0.012% | 0.43% | 0.030% | **0.04%** |

The trapezoidal method rings when its steps are long, as the first value shows. It then needs special steps after every sudden change. TR-BDF2 does not ring, but delays oscillations most.

## Decision

ESDIRK3(2)4L[2]SA by Kennedy and Carpenter:

- third order, so shorter steps pay off quickly
- damps very fast changes instead of ringing, so sudden changes need no special steps
- the difference from a built-in second-order result shows the error of every step, which chooses the length of the next one

Its coefficients follow from published equations. A test checks them.

## Added later: a correction to fourth order

The method takes 0.006% of the energy out of a free oscillation in every cycle. After 170 cycles the peak is 0.5% too low. The four slopes of a step already contain what is needed to remove this error in linear circuits, at no cost.

The correction is added to the charges and currents with which the *next* step begins, not to the result itself. The next step then damps it like everything else, so the method stays stable. It is never larger than the estimated error, because for oscillations far too fast for the step it would be too strong.

| Free oscillation, step chosen by the engine | Without | With |
|---|---|---|
| Energy lost in 200 cycles | 1.2% | none (0.0005% gained) |
| Cycles until it is off by 0.5% of the peak | about 170 | about 6,000 |

## Why it is fast enough

Three solutions per step are expensive, so the engine avoids work that does not change the result:

- It guesses each solution from the slopes before it. The guess is usually so good that one round of Newton's method is enough.
- It keeps the factors of the matrix while the conductances hardly change. If the conductance at a node has changed by more than four times, they are not used. If the currents do not balance at the end of a step, the last solution is repeated with fresh factors.
- It uses two orders of elimination: one for steps, one for sudden changes. A capacitor is like a resistor in a step, but like an ideal supply at a single moment.
- The heat of a part that is far from breaking is calculated once per step instead of three times.
- It stores the steps of the elimination as one flat list and replays it.
- It has its own exponential function. This needs fewer operations than the one of the maths library and agrees with it to 10⁻¹⁵. Diodes and transistors need it all the time.
- The formulas of the parts are built into the main loop instead of being called. In WebAssembly this saves about a twentieth.
- It calculates the current of a resistor once, from the difference of the potentials, and adds it to one node and takes it from the other. This costs less, and the rounding errors cancel exactly.

## Circuits that switch over

An implicit method with long steps has a dangerous side: it also rests in states in which a real circuit cannot rest. A flasher would stop with both transistors half on. This happens exactly when a disturbance grows faster than the step can follow, and then the determinant of the step's matrix changes its sign.

- After each step, the engine compares the signs of the pivots with those of the last stable step. This costs almost nothing. Only if they differ does it calculate the loop gains.
- An unstable step is shortened, down to 1 ns. Then the circuit falls: each node gets the same small capacitance, which shrinks in controlled parts until it has no effect any more.
- A solution far from what the last steps suggest is a jump to another state. Its moment is found in the same way.

## Between the steps

The error estimate only looks at the ends of the steps. Where curves are smooth, the steps are so long that a straight line between their ends is wrong by up to a few percent of the bend. A square wave on a coil, for example, needs only one or two steps per half period.

- What adds up inside the engine (energy, effective values of meters) uses the slopes of each step, so it is right.
- Averages for the app and for agents only know the values. They use a parabola through each step and the one before it.
- For both, and for oscilloscopes, the engine makes at least 12 steps between two corners or jumps of a wave if something can bend the curves between them. In our speed tests, this costs no time that we can measure. Effective values and powers of all waves are then right to 0.01%.

## Result

- All 232 reference circuits are within 40% of their tolerance, nearly all within a tenth.
- Of 60,000 random circuits, 78 (0.13%) are valid but end with the named error that no solution was found or that they are too fast. The others are solved, or are not valid circuits.
- 5,371 of them could be compared with a calculation that allows a hundredth of the error per step. In 10 (0.2%) a value is off by more than 0.5% of its peak, in 21 by more than 0.1%, in 55 by more than 0.01%.
- The large differences have few causes: an input that creeps towards exactly the value at which something switches, or more than 500 A through a semiconductor next to a point that only leakage holds.
- The same comparison checks the ±x of all readings that are graded "checked". 1,032 of 7.3 million (0.014%) are further off than that. In 37 of the 49 circuits concerned, these values are practically zero (off by less than 10⁻⁸ in their unit). In 7 of the other 12, the worst value is the energy of a supply.

Tried without gain: a better starting guess from the change of the slopes, holding the length of steps, limiting falling diode voltages, a larger tolerance, and `wasm-opt`.

## Limits

- A MOSFET with a very large transconductance on a high voltage, such as 20 A/V² on 1,000 V, may not be solved if hardly any current flows. Its resistance is then so small that the last digit of the potential is worth more than the 10⁻⁹ A to which the currents must balance. The engine gives a named error.
- Circuits that switch very often, such as fast oscillators, spend most of their time on short steps after each change.
- The rhythm of a free oscillation is still very slightly off, and this adds up.
