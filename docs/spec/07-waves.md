# 07 · Waves and electromagnetism (R3)

## Waves

| Scene type | Shows |
|---|---|
| Ripple tank (2D, from above) | Reflection, refraction, diffraction, interference |
| String (1D) | Fixed and free ends, standing waves, harmonics |
| Sound | Loudness, pitch, speed, ultrasound echo, standing waves in pipes |
| Particle view | Transverse and longitudinal motion side by side |

| ID | Requirement |
|---|---|
| WAV-01 | Point, plane and moving sources. Set frequency, phase, amplitude, speed and direction |
| WAV-02 | Obstacles, reflectors, single, double and multiple slits; set size, angle, spacing and damping |
| WAV-03 | Regions with different wave speed, for refraction |
| WAV-04 | Choose water, sound or electromagnetic waves. This sets units and typical speeds |
| WAV-05 | Detectors show displacement over time and average intensity |
| WAV-06 | Show wavefronts, a colour map or a side profile |
| WAV-07 | Doppler effect; a clear warning at or above wave speed |
| WAV-08 | Hear the sound, with a safe volume limit |
| WAV-09 | Interactive map of the electromagnetic spectrum |
| WAV-10 | Diffraction grating and double-slit intensity compared with theory |

**Method**

- Two-dimensional wave equation, second-order leapfrog on a grid, 32-bit numbers with SIMD.
- At least 15 cells per wavelength; 20 by default. If the user's wavelength is too short, the app refines the grid or explains the limit.
- Tank edges absorb waves. Reflected amplitude must stay below 1%.

Calculated error in wave speed along the grid:

| Cells per wavelength | Error |
|---|---|
| 10 | −1.24% |
| 15 | −0.55% |
| 20 | −0.31% |

A 512 × 512 grid took 0.29 ms per step on our test machine, which leaves enough margin for the reference laptop.

| Quantity | Tolerance | Checked against |
|---|---|---|
| Wave speed | 0.5% at the default grid | Exact value |
| Refraction angle | 0.5° | Snell's law |
| Double-slit maxima | 1° | Theory |
| Doppler frequency | 1% | Exact formula |
| String harmonics | 0.1% | Exact formula |

## Electromagnetism and power grid

| ID | Requirement |
|---|---|
| EM-01 | Move a magnet through a coil; set speed, magnet strength, turns and coil diameter. The voltage appears in a connected circuit |
| EM-02 | Field patterns around magnets, wires and coils |
| EM-03 | Force on a wire, simple d.c. motor and a.c. generator |
| EM-04 | Power grid: power stations, transformers with a chosen ratio, lines, homes, factories and towns |
| EM-05 | Line losses depend on material, thickness, length and voltage. Aluminium and copper are included |
| EM-06 | Electric field between plates and around charges; path of a charged particle (Advanced) |

Induction and the grid feed the circuit engine through a **link**: the magnet scene supplies a voltage, and the circuit returns the current. Target: 1% against exact cases.
