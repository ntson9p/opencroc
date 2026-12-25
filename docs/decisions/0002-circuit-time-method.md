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

## Result

With the step sizes that the engine chooses itself, all reference circuits are within a tenth of their tolerance. A free oscillation without resistance needs about 130 cycles to be off by 0.5% of its peak.

## Limits

- Each step needs three solutions. Circuits that switch very often, such as fast oscillators, spend most of their time on short steps after each change.
- The delay of a free oscillation adds up. After several hundred cycles it is visible next to an exact curve.
