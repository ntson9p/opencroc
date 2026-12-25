# 06 · Mechanics (R2)

Covers motion, forces, energy, momentum, circular motion, springs, pendulums and gases as moving particles.

## Parts

| Group | Parts |
|---|---|
| Objects | Ball, block, cart, wheel, custom shape |
| Surfaces | Ground, ramp, wall, curved track, conveyor |
| Connections | Rod, string, spring, damper, pivot, pulley |
| Causes of motion | Force arrow, driving force, motor, starting velocity, rocket thrust |
| Fields | Uniform gravity with planet presets, gravity between objects, air resistance |
| Gas box | Moving particles, piston, heater |
| Measuring | Ruler, stopwatch, light gate, motion sensor, force meter, balance, strobe trace |

## Requirements

| ID | Requirement |
|---|---|
| MEC-01 | Set mass, size, bounciness, friction, velocity and driving force for each object |
| MEC-02 | Set gravity, plus friction and bounciness of the ground |
| MEC-03 | Show arrows for velocity, acceleration, each force and the total force |
| MEC-04 | Plot position, velocity, acceleration, momentum, forces and all forms of energy |
| MEC-05 | Live energy bars, including energy lost to friction and impacts |
| MEC-06 | Compare falling with and without air |
| MEC-07 | Strings go slack; springs follow Hooke's law up to an editable limit, then stretch permanently |
| MEC-08 | Balance beams and turning moments; objects tip over at the correct angle |
| MEC-09 | Orbits under gravity between objects (Advanced) |
| MEC-10 | Forced oscillation and resonance (Advanced) |
| MEC-11 | Gas box shows pressure, volume, temperature and the spread of speeds |

## Method

**No game physics engine.** We tested one common engine (Rapier 0.21) with default settings on a 1 m pendulum released from 60°. This is one test, not a full review of the engine:

| Method | Steps per second | Error in period | Energy lost in 60 s |
|---|---|---|---|
| Rapier | 60 | −2.16% | 47.0% |
| Rapier | 240 | −0.74% | 18.1% |
| Rapier | 1000 | −0.20% | 5.0% |
| Our prototype (RK4) | 240 | < 0.001% | 0.00% |

Game engines aim to look right and stay fast. Ours must also be right.

- Newton's laws in 64-bit numbers. Rods, pivots and strings are exact constraints solved together with the motion.
- Fourth-order Runge–Kutta with error control between events.
- Impacts, slipping, strings going tight and light-gate crossings are **events**: the engine finds the exact moment before continuing.
- Friction follows Coulomb's law, with separate static and moving values.
- When bounces become too small to see (below 1 mm/s), the object is treated as resting.
- Limit: 50 objects per scene, or 500 gas particles. Large piles are not a goal, and the app says so.

## Accuracy targets

| Quantity | Tolerance | Checked against |
|---|---|---|
| Free fall and projectiles | 0.01% | Exact formula |
| Pendulum period at any angle | 0.01% | Exact elliptic formula |
| Spring oscillation period | 0.01% | Exact formula |
| Momentum in collisions | 10⁻⁹ relative | Built-in check |
| Energy without friction, after 60 s | 0.01% | Built-in check |
| Sliding and tipping angles | 0.01° | Exact formula |
| Gas pressure, time-averaged | 2% | Ideal gas law |
