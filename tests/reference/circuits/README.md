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

Where `how` mentions ngspice, the main values were calculated a second time with it. Changing values are run twice, the second time with half the step. All must agree with the file within a fifth of the tolerance, or the file is not written. This was done for 76 of the 135 circuits; 53 of them agree within a thousandth of the tolerance. ngspice never changes a value. Voltages and currents were compared most often; quantities that follow from them, such as power, usually were not.

Some ngspice netlists replace a part by simpler ones: a switch with hysteresis for the inside of the 555 timer, and formula sources for lamps, motors, Zener diodes and regulators.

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

The first command takes about a minute and prints, for every circuit, the largest difference from ngspice as a share of the tolerance. Add names of circuits to calculate only those. The last one compares all files with `data/parts` and needs no packages.

## Left out on purpose

These cases are not in the files because the model page does not settle them:

- Opening a switch in series with a coil that has no other path for its current
- Which way a circuit with positive feedback starts if both ways are possible
- Whether a clock that is high at time 0 counts as a rising edge. The counters here are held in reset at the start
- Brightness of a lamp while it warms up
- Whether `attracted` and `pulled` change before or after the delay
- `gateVoltage` of a P-channel MOSFET, `power` of a potentiometer, `value` of the shift register, and `sum` of the adder when there is a carry
- R.m.s. values that differ from one period to the next

## Which files check which part

The files listed measure at least one quantity of a part of that type. `python3 tools/validate.py --table` prints this list.

| Part | Files |
|---|---|
| `acSupply` | ac-power, bridge-rectifier |
| `adder` | eight-bit-adder, four-bit-adder |
| `ammeter` | ac-power, bridge-rectifier-smoothed, capacitor-discharge, lamp-current-voltage-curve, loudspeaker, ohms-law and 3 more |
| `and` | count-to-six, gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs, logic-drives-led |
| `battery` | capacitor-charging, circuit-breaker, ground-as-return-path, lamps-in-parallel, lamps-in-series, limited-charge and 6 more |
| `bell` | bell |
| `binaryCounter` | binary-counter, count-to-six |
| `bridgeRectifier` | bridge-rectifier, bridge-rectifier-smoothed |
| `buzzer` | buzzer |
| `capacitor` | capacitor-charging, comparator-pulse-width, lc-oscillation, op-amp-integrator, op-amp-oscillator, parallel-resonance and 11 more |
| `cell` | charging-a-cell, internal-resistance |
| `circuitBreaker` | circuit-breaker |
| `clock` | binary-counter, clock-signal, decade-counter |
| `comparator` | comparator-hysteresis, comparator-light-switch, comparator-pulse-width |
| `currentSource` | current-source |
| `darlington` | darlington-touch-switch |
| `dcSupply` | charging-a-cell, motor-with-load, series-and-parallel-resistors, voltage-regulator, zener-regulator |
| `decadeCounter` | decade-counter, two-digit-counter |
| `dFlipFlop` | d-flip-flop |
| `diode` | coil-with-protection-diode, diode-current-voltage-curve, half-wave-rectifier, half-wave-rectifier-smoothed, relay-driver |
| `electrolyticCapacitor` | bridge-rectifier-smoothed, capacitor-discharge, capacitor-overvoltage-breaks, mains-power-supply, timer-555-monostable |
| `electromagnet` | electromagnet |
| `fuse` | fuse, protected-parts |
| `galvanometer` | wheatstone-bridge |
| `ground` | ground-as-return-path, two-batteries-two-loops, voltage-rails |
| `handGenerator` | hand-generator |
| `heater` | heater-temperature |
| `inductor` | coil-current-growth, coil-with-protection-diode, lc-oscillation, parallel-resonance, rlc-critically-damped, rlc-overdamped and 1 more |
| `jkFlipFlop` | jk-flip-flop |
| `joulemeter` | ac-power, heater-temperature |
| `lamp` | lamp-current-voltage-curve, lamp-overload-breaks, lamp-switch-on, lamps-in-parallel, lamps-in-series |
| `ldr` | ldr-divider, night-light |
| `led` | comparator-light-switch, led-overload-breaks, led-with-resistor, logic-drives-led, night-light, npn-switch |
| `logicIndicator` | clock-signal, gates-with-two-inputs |
| `logicInput` | gates-with-two-inputs, logic-output-under-load, wired-logic-supply |
| `loudspeaker` | loudspeaker |
| `motor` | motor-speed-control, motor-start, motor-with-load |
| `nand` | gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs, logic-output-under-load, wired-logic-supply |
| `nmos` | cmos-inverter, nmos-body-diode, nmos-output-curves, semiconductor-overload-breaks |
| `nor` | gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs, latch-from-nor-gates, logic-output-under-load |
| `not` | gates-with-two-inputs, logic-input-threshold, logic-output-under-load |
| `npn` | common-emitter-amplifier, current-mirror, night-light, npn-switch, push-pull-output, transistor-bias-point |
| `ntcThermistor` | ntc-thermistor |
| `ohmmeter` | ohmmeter |
| `opAmp` | op-amp-input-resistance, op-amp-limited-bandwidth, op-amp-output-limits, op-amp-slew-rate |
| `opAmpIdeal` | op-amp-buffer, op-amp-difference, op-amp-integrator, op-amp-inverting, op-amp-non-inverting, op-amp-oscillator and 2 more |
| `or` | full-adder-from-gates, gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs |
| `oscilloscope` | oscilloscope |
| `pmos` | pmos-high-side-switch |
| `pnp` | pnp-switch, push-pull-output |
| `potentiometer` | emitter-follower, potential-divider |
| `ptcThermistor` | ptc-thermistor |
| `pushToBreak` | switches |
| `pushToMake` | switches |
| `rail` | voltage-rails |
| `relayDpdt` | relay-that-holds-itself, relay-thresholds |
| `relaySpdt` | relay-driver, relay-short-pulse |
| `resistor` | capacitor-discharge, circuit-breaker, clock-signal, cmos-inverter, common-emitter-amplifier, comparator-hysteresis and 46 more |
| `schmittInverter` | schmitt-inverter, schmitt-oscillator |
| `schottkyDiode` | diode-current-voltage-curve, semiconductor-overload-breaks |
| `shiftRegister` | johnson-counter, shift-register |
| `signalGenerator` | waveforms, zener-clipper |
| `solarCell` | solar-cell |
| `solenoid` | solenoid |
| `srLatch` | sr-latch |
| `switch` | switches |
| `switchDpdt` | polarity-reversal |
| `switchDpst` | double-pole-switch |
| `switchSpdt` | two-way-switching |
| `tFlipFlop` | ripple-counter |
| `timer555` | timer-555-astable, timer-555-control-and-reset, timer-555-monostable |
| `transformer` | ideal-transformer, mains-power-supply, transformer |
| `variableResistor` | internal-resistance |
| `voltageRegulator` | mains-power-supply, voltage-regulator |
| `voltmeter` | ac-power, capacitor-discharge, ohms-law, potential-divider, rlc-above-resonance, rlc-resonance and 1 more |
| `wattmeter` | ac-power, heater-temperature |
| `xnor` | gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs |
| `xor` | full-adder-from-gates, gates-with-four-inputs, gates-with-three-inputs, gates-with-two-inputs |
| `zenerDiode` | zener-clipper, zener-diode-curve, zener-regulator |
