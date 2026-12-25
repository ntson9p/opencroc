# Reference circuits

Trusted values for the circuit engine. Each file describes one circuit, the changes made while it runs, and what must come out. They were calculated from [the model page](../../../docs/spec/04a-circuit-models.md) alone, by somebody who has not seen the engine or its results.

## Format

| Key | Meaning |
|---|---|
| `about`, `topic` | What the circuit shows |
| `origin` | `kind`: `exact` (formula or linear equations), `numeric` (equations solved with high precision), `logic` (truth or state table) or `ngspice`. `how`: the method in words |
| `scene` | The circuit as in a lab file. Properties and settings that are left out have their default values |
| `edits` | Changes of properties. `at` is in nanoseconds |
| `checks` | `quantity` is a part and one of its quantities. `times` (nanoseconds) and `values` belong together |

| Kind of check | Tolerance ([04](../../../docs/spec/04-circuits.md#accuracy-targets)) |
|---|---|
| `steady` | 0.1% of each value. Values that are zero in theory are in a check of their own with a `scale`; there it is 0.1% of `scale` |
| `changing` | 0.5% of `peak`, the largest absolute value of the quantity during the run |
| `logic` | Exact |

Times ascend within each check. Different checks of a file may use the same or different times.

## Where the values come from

| Step | Tool |
|---|---|
| Values | Python 3.13 with NumPy 2.5.5 and SciPy 1.18.1. Every circuit states its own equations in `tools/` |
| Second opinion | ngspice 45.2, as WebAssembly in the npm package `eecircuit-engine` 1.9.0, run by Node.js 22 |

Where `how` mentions ngspice, the main values were calculated a second time with it. Changing values are run twice, the second time with half the step. All must agree with the file within a fifth of the tolerance, or the file is not written. This was done for 113 of the 203 circuits; 80 of them agree within a thousandth of the tolerance. ngspice never changes a value. Voltages and currents were compared most often; quantities that follow from them, such as power, usually were not.

Some ngspice netlists replace a part by simpler ones: a switch with hysteresis for the inside of the 555 timer, and formula sources for lamps, motors, Zener diodes and regulators. The moment at which a part breaks was compared as well, with its heat as the voltage of a capacitor.

## Repeat the calculation

In a new folder outside the project:

```bash
npm install eecircuit-engine@1.9.0
python3 -m venv venv && venv/bin/pip install numpy==2.5.5 scipy==1.18.1
```

Then, in the project, with the paths of that folder:

```bash
path/to/venv/bin/python tests/reference/circuits/tools/generate.py path/to/node_modules/eecircuit-engine
npx biome format --write tests/reference/circuits
python3 tests/reference/circuits/tools/validate.py
```

The first command takes about two minutes and prints, for every circuit, the largest difference from ngspice as a share of the tolerance. Add names of circuits to calculate only those. The last one compares all files with `data/parts` and needs no packages.

## Left out on purpose

These cases are not in the files because the model page does not settle them:

- What happens in the other winding when one winding of a transformer loses its path
- The voltage of a coil at the moment when it loses its path, and the voltage across a broken part
- What logic with memory remembers after its supply wired by hand was too low
- Whether a gate that is high at time 0, although nothing that drives it is, makes a rising edge. The same for the state of two gates that feed each other, if both states are possible
- Whether the output of a `logicInput` or a `clock` also comes 10 ns late. The samples here allow both
- A `clock` that gets another frequency
- From which point the input of a chip is measured if its `gnd` is not at 0 V
- An op-amp that gets positive feedback while its output lies between 0 V and the state that is not stable
- Whether charging can lift the charge left in a cell above `charge`
- The speed of a motor when one of its properties changes
- The heat in a bridge rectifier on a.c.: one for each diode, or one for the whole part
- R.m.s. values between a new frequency and the end of the first new period

## Which files check which part

The files listed measure at least one quantity of a part of that type. `python3 tools/validate.py --table` prints this list.

| Part | Files |
|---|---|
| `acSupply` | ac-power, ac-supply-with-coil, bridge-rectifier, new-frequency-keeps-phase |
| `adder` | adder-sum-with-carry, eight-bit-adder, four-bit-adder, logic-settles-at-the-start |
| `ammeter` | ac-power, bridge-rectifier-smoothed, capacitor-discharge, hand-generator-and-ammeter, lamp-current-voltage-curve, loudspeaker and 7 more |
| `and` | count-to-six, gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs, logic-drives-led, wired-logic-supply-current |
| `battery` | battery-runs-empty, capacitor-charging, circuit-breaker, coil-loses-its-path, ground-as-return-path, lamps-in-parallel and 8 more |
| `bell` | bell, bell-behind-a-resistor, coils-overload-break |
| `binaryCounter` | binary-counter, clock-high-at-the-start, count-to-six, gate-delays, short-pulses-disappear |
| `bridgeRectifier` | bridge-rectifier, bridge-rectifier-smoothed, bridge-rectifiers-overload-break |
| `buzzer` | buzzer, buzzer-for-12-volts, heater-and-buzzer-overload-break |
| `capacitor` | capacitor-changed-while-charged, capacitor-charging, capacitor-overload-on-current-source, capacitor-power, comparator-pulse-width, lc-oscillation and 15 more |
| `cell` | cell-runs-down-and-is-charged, charging-a-cell, energy-from-supplies, internal-resistance |
| `circuitBreaker` | circuit-breaker, circuit-breaker-and-coil, edits-at-the-same-moment, losses-in-contacts |
| `clock` | binary-counter, clock-signal, decade-counter |
| `comparator` | comparator-hysteresis, comparator-light-switch, comparator-pulse-width, comparator-start |
| `currentSource` | capacitor-overload-on-current-source, current-source, energy-from-supplies |
| `darlington` | darlington-touch-switch, darlingtons-overload-break |
| `dcSupply` | charging-a-cell, energy-from-supplies, motor-with-load, overload-with-a-pause, series-and-parallel-resistors, voltage-regulator and 3 more |
| `decadeCounter` | clock-high-at-the-start, decade-counter, two-digit-counter |
| `dFlipFlop` | clock-high-at-the-start, d-flip-flop, logic-settles-at-the-start |
| `diode` | coil-with-protection-diode, diode-current-voltage-curve, diodes-overload-break, diodes-with-other-forward-voltages, half-wave-rectifier, half-wave-rectifier-smoothed and 1 more |
| `electrolyticCapacitor` | bridge-rectifier-smoothed, capacitor-discharge, capacitor-overvoltage-breaks, capacitor-power, mains-power-supply, timer-555-monostable |
| `electromagnet` | coils-overload-break, electromagnet, electromagnet-with-parallel-resistor |
| `fuse` | fuse, protected-parts, slow-fuse |
| `galvanometer` | wheatstone-bridge |
| `ground` | ground-as-return-path, two-batteries-two-loops, voltage-rails |
| `handGenerator` | hand-generator, hand-generator-and-ammeter |
| `heater` | heater-and-buzzer-overload-break, heater-loses-heat, heater-temperature |
| `inductor` | ac-supply-with-coil, circuit-breaker-and-coil, coil-changed-while-running, coil-current-growth, coil-loses-its-path, coil-with-protection-diode and 5 more |
| `jkFlipFlop` | clock-high-at-the-start, jk-flip-flop, logic-settles-at-the-start |
| `joulemeter` | ac-power, heater-temperature |
| `lamp` | lamp-changed-while-hot, lamp-current-voltage-curve, lamp-overload-breaks, lamp-overload-limit, lamp-switch-on, lamp-warms-up and 2 more |
| `ldr` | ldr-divider, night-light, sensors-overload-break |
| `led` | comparator-light-switch, diodes-overload-break, diodes-with-other-forward-voltages, led-overload-breaks, led-with-resistor, logic-drives-led and 2 more |
| `logicIndicator` | clock-signal, gates-with-two-inputs, logic-input-at-half-the-supply, wired-logic-supply-current |
| `logicInput` | gates-with-two-inputs, logic-output-under-load, wired-logic-split-supply, wired-logic-supply, wired-logic-supply-current |
| `loudspeaker` | coils-overload-break, loudspeaker, loudspeaker-power |
| `motor` | motor-overload-breaks, motor-speed-control, motor-start, motor-with-friction, motor-with-load |
| `nand` | gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs, logic-output-under-load, wired-logic-supply |
| `nmos` | cmos-inverter, mosfets-overload-break, nmos-body-diode, nmos-output-curves, semiconductor-overload-breaks |
| `nor` | gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs, latch-from-nor-gates, logic-output-under-load |
| `not` | gate-delays, gates-with-two-inputs, logic-input-at-half-the-supply, logic-input-threshold, logic-output-under-load, logic-settles-at-the-start and 5 more |
| `npn` | bipolar-transistors-overload-break, common-emitter-amplifier, current-mirror, night-light, npn-switch, push-pull-output and 1 more |
| `ntcThermistor` | ntc-thermistor, sensors-overload-break |
| `ohmmeter` | ohmmeter |
| `opAmp` | op-amp-input-resistance, op-amp-limited-bandwidth, op-amp-output-limits, op-amp-slew-rate, op-amp-uneven-rails |
| `opAmpIdeal` | op-amp-buffer, op-amp-difference, op-amp-feedback-reversed, op-amp-integrator, op-amp-inverting, op-amp-non-inverting and 4 more |
| `or` | full-adder-from-gates, gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs |
| `oscilloscope` | oscilloscope |
| `pmos` | mosfets-overload-break, pmos-high-side-switch, pmos-in-both-directions |
| `pnp` | bipolar-transistors-overload-break, pnp-switch, push-pull-output |
| `potentiometer` | emitter-follower, potential-divider, potentiometer-overload-breaks, potentiometer-power |
| `ptcThermistor` | ptc-thermistor, sensors-overload-break |
| `pushToBreak` | losses-in-contacts, switches |
| `pushToMake` | losses-in-contacts, switches |
| `rail` | energy-from-supplies, voltage-rails |
| `relayDpdt` | relay-that-holds-itself, relay-thresholds, relay-without-protection-diode, relays-overload-break |
| `relaySpdt` | relay-driver, relay-reaction-time, relay-short-pulse, relays-overload-break |
| `resistor` | bridge-rectifiers-overload-break, capacitor-discharge, circuit-breaker, clock-signal, cmos-inverter, common-emitter-amplifier and 60 more |
| `schmittInverter` | schmitt-inverter, schmitt-inverter-start, schmitt-oscillator |
| `schottkyDiode` | diode-current-voltage-curve, diodes-overload-break, diodes-with-other-forward-voltages, semiconductor-overload-breaks |
| `shiftRegister` | clock-high-at-the-start, johnson-counter, shift-register, shift-register-value |
| `signalGenerator` | new-frequency-keeps-phase, signal-generator-energy, waveforms, zener-clipper |
| `solarCell` | energy-from-supplies, solar-cell |
| `solenoid` | coils-overload-break, solenoid, solenoid-reaction-time |
| `srLatch` | logic-settles-at-the-start, sr-latch |
| `switch` | coil-loses-its-path, losses-in-contacts, switches |
| `switchDpdt` | polarity-reversal |
| `switchDpst` | double-pole-switch |
| `switchSpdt` | two-way-switching |
| `tFlipFlop` | clock-high-at-the-start, logic-settles-at-the-start, ripple-counter |
| `timer555` | timer-555-astable, timer-555-control-and-reset, timer-555-monostable, timer-555-reaction-time, timer-555-reset-level |
| `transformer` | ideal-transformer, mains-power-supply, transformer, transformer-with-loose-coupling |
| `variableResistor` | internal-resistance, sensors-overload-break, timer-555-reset-level |
| `voltageRegulator` | mains-power-supply, voltage-regulator, voltage-regulator-for-3-volts |
| `voltmeter` | ac-power, capacitor-discharge, ohms-law, potential-divider, rlc-above-resonance, rlc-resonance and 4 more |
| `wattmeter` | ac-power, heater-temperature, rms-of-two-frequencies, rms-without-supply |
| `xnor` | gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs |
| `xor` | full-adder-from-gates, gate-delays, gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs |
| `zenerDiode` | diodes-with-other-forward-voltages, zener-clipper, zener-diode-curve, zener-diodes-overload-break, zener-regulator |
