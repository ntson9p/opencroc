# 04a · Circuit models (R1)

The exact behaviour of every circuit part. Tests and engine are both written from this page. Names, connection points, properties, limits and default values are in `data/parts/circuit.*.json`; this page gives the equations.

Where this page calls a value *typical*, it is an editable default that we chose within the range of public datasheets. It is not a claim about every real part.

## Conventions

| Topic | Rule |
|---|---|
| Units | SI. Temperatures in kelvin, light in lux, angles in degrees only where stated |
| `voltage` | Potential of the first connection point minus the second, in the order of the data file |
| `current` | Current into the first connection point and through the part |
| `power` | `voltage × current`: power taken from the circuit |
| Supplies | `current` flows **out of** `plus` and `power` is **delivered**, so both are positive in normal use |
| Any connection point *p* | `<p>Potential` is its potential; `<p>Current` is the current into the part there. If the data file lists a quantity with the same name, that one counts: the `baseCurrent` of a `pnp` is positive in normal use |
| Yes/no quantities | 1 means yes, 0 means no. A quantity with the name of a logic output, such as `out` or `q0`, says whether it is high |
| Wires | No resistance. All points joined by wires form one node |
| Zero of potential | `ground` and `rail` parts define 0 V. A separate piece of circuit without them uses the minus point of its first supply (in the order of the file), otherwise its first connection point. Pieces are separate if no part that can conduct joins them. Open switches and the voltage paths of meters do not join. Nor do the two windings of a transformer, or the coil and the contacts of a relay |
| Leakage | Every node has a 10⁻¹² S path to 0 V. Where that is too little for a solution, up to 10⁻⁹ S, as long as no current changes by more than [Kirchhoff's current law](04-circuits.md#accuracy-targets) allows |
| Unconnected points | Carry no current apart from leakage. They are allowed |
| Start | Capacitors hold their `initialVoltage`, inductors their `initialCurrent`, everything else is at rest. Values at time 0 are those just after switching on |
| Unstable balance | See [Unstable balance](#unstable-balance) |
| Coils without a path | If the only path for the current of a coil is cut, the current is 0 at once. Its energy is lost, in reality as a spark. The voltage of the spark is not calculated |
| Edits | See [Edits](#edits) |
| Semiconductors | 27 °C (300.15 K), so V_T = kT/q = 25.8649 mV. No stored charge |
| Exact constants | k = 1.380649 × 10⁻²³ J/K, q = 1.602176634 × 10⁻¹⁹ C |

Scene settings: `protectParts` (default no), `logicVoltage` (default 5 V), `wiredLogicSupply` (default no).

## Edits

A lab can be changed while it runs. The scene after the edit goes on from the state before it.

| Topic | Rule |
|---|---|
| Several edits at the same moment | Act together: only the last scene counts. An edit that is taken back at the same moment leaves no trace. An edit at time 0 is a new start |
| What stays | Charge, coil current, temperature, heat θ, motor speed, the memory of logic, and which parts are broken |
| `initialVoltage`, `initialCurrent` | Only count at the next start |
| Another `capacitance` | The charge stays, so the voltage changes |
| Another inductance | The current stays. This is a simplification: a real coil keeps its flux |
| A path of a transformer is cut | The flux stays, so the other winding takes over: i₂ rises by `coupling` × i₁/n if the primary is cut. If both are cut, the current is lost as in any coil |
| Another `charge` of a cell or battery | A new, full one |
| Another frequency or phase | A supply or `clock` goes on from the phase it has reached. A change of `phase` is added to it |
| `rmsCurrent`, `rmsVoltage`, `averagePower` | If an edit adds, removes or retunes a supply or such a meter, the periods start again at this moment |

## Unstable balance

A flasher or flip-flop made of two equal transistors could, in theory, rest in an exact balance with both half on. No real circuit can: the smallest noise tips it over. So the engine leaves such a balance at once, by rules that give the same result on every device.

| Part | Balance is unstable if | What happens |
|---|---|---|
| `npn`, `pnp`, `darlington`, `nmos`, `pmos` | The loop gain around the transistor is above 1, with charge of capacitors and current of coils unchanged | One of these transistors switches off: the one with less current just before. At time 0, or if these are equal, the one with more current in the balance; it is the one that the circuit pushes off. If these are equal too, the last one in the file. Then the circuit is solved again |
| `opAmpIdeal` | Positive feedback is stronger than negative | The output goes to a rail, see [Analogue chips](#analogue-chips) |
| `opAmp` | The same, with charge of capacitors and current of coils unchanged | If y is within 0.5 mV of the balance, it is disturbed by 1 mV: in the direction in which it already moves, or down if it rests. The rest follows from its equation |

This is checked at the start, after every edit and after every sudden change. An oscillation that must grow slowly out of nothing, as in a Wien bridge oscillator, does not start by itself. It needs a small `initialVoltage` at a capacitor.

## Supplies

In all supplies, `r` is `internalResistance` and `V = E − r × current`. Its default is 0.01 Ω (D11). At 0 Ω the supply is ideal.

| Part | E |
|---|---|
| `cell`, `battery` | `voltage`. If `limitedCharge` is on, E is multiplied by min(1, 20 × q/`charge`), where q is the charge left; at q = 0 it stays 0, even if a stronger supply pushes current back. Before that, such a current adds to q, up to `charge`; what comes after that is lost. Grade B while limited. Without `limitedCharge`, `chargeLeft` stays at `charge` |
| `dcSupply` | `voltage` |
| `acSupply` | √2 × `rmsVoltage` × sin(2π`frequency`t + `phase` in degrees) |
| `signalGenerator` | `offset` + `amplitude` × w(x), with x = the fraction of the period that has passed. Sine: sin 2πx. Square: 1 for x < 0.5, else −1. Triangle: 4x for x < 0.25, 2 − 4x for x < 0.75, else 4x − 4. Pulse: 1 for x < `duty`, else 0 |
| `rail` | `voltage`, measured from 0 V. One connection point, `out` |
| `ground` | Joins its node to 0 V |
| `handGenerator` | `voltsPerTurn` × `speed` (turns per second). Quantity `torque` = `voltsPerTurn` × current / 2π |

| Part | Equation |
|---|---|
| `currentSource` | Delivers `current` while the voltage across it is below `maxVoltage`. Above, delivered current = `current` − (V − `maxVoltage`)/0.01 Ω |
| `solarCell` | Single-diode model without resistances. Delivered current = I_L − I₀ (exp(V/V_T) − 1), with I_L = `shortCircuitCurrent` × `irradiance`/1000 and I₀ = `shortCircuitCurrent`/(exp(`openCircuitVoltage`/V_T) − 1) |

`energy` is the energy delivered since the start.

## Switches

Closed contacts have 1 mΩ. Open contacts do not conduct.

| Part | Behaviour |
|---|---|
| `switch`, `switchDpst` | Closed if `closed` |
| `switchSpdt`, `switchDpdt` | `common` joins `a` or `b`, chosen by `position` |
| `pushToMake`, `pushToBreak` | Closed if `pressed`; closed unless `pressed` |
| `relaySpdt`, `relayDpdt` | Coil: `coilResistance` in series with `coilInductance`. Let I_r = `ratedVoltage`/`coilResistance`. The armature is attracted once \|coil current\| rises to 0.75 I_r and released once it falls to 0.1 I_r. The contacts move `delay` seconds later (`a` attracted, `b` at rest). A change of mind within the delay cancels the move. `attracted` tells what the armature does, so it changes before the contacts |
| `fuse` | `resistance`. Heating follows [Breaking](#breaking) with load (current/`ratedCurrent`)² and τ = `meltingTime`. A fuse works even with `protectParts` |
| `circuitBreaker` | 1 mΩ. Opens as soon as \|current\| reaches `tripCurrent`, and stays open until reset or until `closed` is switched off and on |

## Resistors and sensors

| Part | Resistance |
|---|---|
| `resistor` | `resistance` |
| `variableResistor` | `position` × `maxResistance`, at least 1 mΩ |
| `potentiometer` | a–wiper: `position` × `resistance`; wiper–b: (1 − `position`) × `resistance`; each at least 1 mΩ. `power` and its rating count both halves together |
| `ldr` | 1/R = 1/(`resistanceAt10Lux` × (`illuminance`/10)^−`gamma`) + 1/`darkResistance` |
| `ntcThermistor` | `resistanceAt25C` × exp(`beta` × (1/T − 1/298.15 K)) |
| `ptcThermistor` | `resistanceAt25C` × (1 + AΔ + BΔ² − C(T − 373.15 K)^D), Δ = T − 298.15 K; the C term only above 373.15 K. A = 7.874 × 10⁻³, B = 1.874 × 10⁻⁵, C = 3.42 × 10⁻⁸, D = 3.7 (silicon sensor, KTY81-1 datasheet) |

Self-heating of sensors is not modelled.

## Storage

| Part | Equations |
|---|---|
| `capacitor`, `electrolyticCapacitor` | i = C dv/dt. Quantities `charge` = Cv, `energy` = ½Cv² |
| `inductor` | v = L di/dt + `resistance` × i. `energy` = ½Li² |
| `transformer` | v₁ = R₁i₁ + L₁ di₁/dt + M di₂/dt, v₂ = R₂i₂ + L₂ di₂/dt + M di₁/dt, both currents into the first point of their winding. n = `secondaryTurns`/`primaryTurns`, L₁ = `primaryInductance`, L₂ = n²L₁, M = `coupling` × √(L₁L₂), R₁ = `primaryResistance`, R₂ = n²R₁. `ideal` sets `coupling` to 1 and both resistances to 0 |

The core of a transformer never saturates in this model. Its `power` is the sum over both windings.

## Outputs

**Filament lamp.** With hot temperature T_h = 2700 K, room temperature T₀ = 300 K, P_r = `ratedPower` and R_h = `ratedVoltage`²/P_r:

- R(T) = R_h (T/T_h)^1.2
- σ = P_r/(T_h⁴ − T₀⁴)
- C dT/dt = v²/R(T) − σ(T⁴ − T₀⁴), with C = P_r × `heatingTime`/T_h, starting at T₀

The exponent follows from the measured resistivity of tungsten: 5.00 µΩ cm at 273 K and 117.1 µΩ cm at 3655 K ([Phys. Rev. 28, 202](https://link.aps.org/doi/10.1103/PhysRev.28.202)) give 1.216. Heat lost to the glass and leads is ignored. Quantities: `temperature`, and `brightness` = (T⁴ − T₀⁴)/(T_h⁴ − T₀⁴), the radiated power as a part of P_r (grade B).

**Motor** (permanent magnets). v = Ri + L di/dt + kω and J dω/dt = ki − bω − T_L tanh(ω/ω₀), with ω₀ = 1 rad/s, so a load never pushes the motor backwards. As a result, a motor that is too weak for its load does not stand still, but creeps at well below 1 rad/s. k = `motorConstant`, T_L = `loadTorque`, J = `inertia`, b = `friction`. Quantities: `speed` ω in rad/s, `torque` = ki.

| Part | Electrical behaviour | Shown |
|---|---|---|
| `led` | Diode with ideality 2 that has `forwardVoltage` at 20 mA. `colour` only affects the picture; choosing it in the app also sets a typical `forwardVoltage` | `brightness` = current/20 mA, never below 0 (B) |
| `buzzer` | Resistor `ratedVoltage`/`ratedCurrent` | `loudness` = voltage/`ratedVoltage`, 0 below `minVoltage` (B) |
| `heater` | Resistor `resistance` | `energy`; `temperature` from `heatCapacity` × dT/dt = power − `heatLoss` × (T − 293.15 K), starting at 293.15 K |
| `bell`, `loudspeaker`, `electromagnet`, `solenoid` | `resistance` in series with `inductance` | Bell: `loudness` = \|current\| × `resistance`/`ratedVoltage`, 0 below half (B). Loudspeaker: `soundLevel` = power averaged like RMS values (B). Electromagnet: `field` = μ₀ × `turns` × current/`length` (long coil without core; μ₀ = 1.25663706127 × 10⁻⁶). Solenoid: `pulled` follows the rule of the relay's contacts, so it changes after `delay` |

## Semiconductors

A junction with saturation current I_S and ideality n carries I_S (exp(v/(nV_T)) − 1).

| Part | Model |
|---|---|
| `diode`, `schottkyDiode` | n = 1. I_S follows from `forwardVoltage` at 10 mA |
| `zenerDiode` | As `diode`, minus I_z exp((−v − V_z)/V_T) with I_z = 5 mA, V_z = `zenerVoltage` |
| `bridgeRectifier` | Four such diodes: ac1→plus, ac2→plus, minus→ac1, minus→ac2 |
| `npn`, `pnp` | Ebers–Moll in transport form. I_F = I_S(exp(v_BE/V_T) − 1), I_R = I_S(exp(v_BC/V_T) − 1), i_C = I_F − I_R − I_R/β_R, i_B = I_F/β + I_R/β_R. I_S = 10⁻¹⁴ A, β = `gain`, β_R = 1. PNP: all signs reversed |
| `darlington` | Two NPN transistors, each with gain √(1 + `gain`) − 1 |
| `nmos`, `pmos` | Square law without channel-length modulation, body tied to source. Let u = v_GS − `threshold`. Off for u ≤ 0. For 0 ≤ v_DS < u: i_D = K(u v_DS − v_DS²/2). For v_DS ≥ u: i_D = K u²/2. For v_DS < 0, drain and source swap roles. K = `transconductance`. Plus a body diode from source to drain with I_S = 10⁻¹⁴ A, n = 1. PMOS: all signs reversed, `threshold` given as a positive number |

`current` is the anode, collector or drain current (positive in normal use, also for PNP and PMOS); `baseCurrent` and `gateVoltage` likewise. `voltage` is anode–cathode, |collector–emitter| or |drain–source| with the same sign rule. `power` is the total taken by the part. For the bridge rectifier, `voltage` is plus–minus and `current` flows out of plus. Its rating applies to each diode; the part has one heat θ, with the load of its busiest diode.

## Analogue chips

Supply pins of op-amps and comparators are not drawn: they are powered between `negativeRail` and `positiveRail`, measured from 0 V. `negativeRail` must lie below `positiveRail`.

| Part | Model |
|---|---|
| `opAmpIdeal` | Output = 10⁶ × (v₊ − v₋), limited to the rails. No input current, no output resistance. If feedback makes the middle state unstable, the output goes to a rail and stays there until the input leaves the range that holds it. Which rail: the positive one if the output just before was above the unstable state, the negative one if it was below or equal. At the start the output counts as being at the negative rail |
| `opAmp` | dy/dt = 2πf_T (v₊ − v₋) − (2πf_T/A) y, limited to ±`slewRate`, and y stops at the rails; f_T = `gainBandwidth`, A = `openLoopGain`. Output = y behind `outputResistance`; `inputResistance` between the inputs |
| `comparator` | Inputs without current. Output `positiveRail` if v₊ − v₋ last rose above `hysteresis`/2, `negativeRail` if it last fell below −`hysteresis`/2, `delay` later, behind 50 Ω. At the start: the sign of v₊ − v₋, and low for 0 |
| `timer555` | Three 5 kΩ resistors from `vcc` over `control` and an inner node to `gnd`. Let V_c be the potential of `control` above `gnd`. `trigger` below V_c/2 sets the output; otherwise `threshold` above V_c resets it; `reset` below 0.7 V always resets. Output: `vcc` or `gnd` behind 10 Ω. `discharge` joins `gnd` over 10 Ω while the output is low. `trigger` and `threshold` take no current. Reaction time 100 ns. 100 kΩ from `reset` to `vcc`. Starts low |
| `voltageRegulator` | Let V_t = min(`outputVoltage`, v_in − `dropout`). Output current = 100 S × (V_t − v_out), limited to 0…`maxCurrent`. Input current = output current + 5 mA × min(1, v_in/1 V) for v_in > 0. `voltage` is output–gnd and `current` is delivered at the output; `power` is the heat in the regulator |

## Logic

| Topic | Rule |
|---|---|
| Supply | 0 V and `logicVoltage`, supplied automatically. With `wiredLogicSupply`, from the points `vcc` and `gnd` of each part, which then also supply the current of its outputs. Inside, 1 MΩ joins them. Inputs are then measured from its `gnd`. A part starts to work at 1.5 V and stops below 1 V; then all outputs are at `gnd` and its memory is lost. When it works again, it begins as at time 0: with empty memory, and inputs that are high have not just risen |
| Inputs | No current. High above half the supply, low below; exactly half keeps the last value, and counts as low at the start. Unconnected inputs are low |
| Outputs | Supply or 0 V behind 50 Ω, changing 10 ns after the cause. A pulse shorter than this delay disappears. The outputs of `logicInput` and `clock` have no cause inside the circuit and change without delay |
| `schmittInverter` | Becomes "high" above `upperThreshold` × supply and "low" below `lowerThreshold` × supply. `lowerThreshold` must not exceed `upperThreshold` |
| Start | Logic settles at time 0 without delay: all outputs begin low, memory cells hold 0, and the parts respond one after another in the order of the file until nothing changes. What rises on the way has not just risen, whatever its source, so nothing counts it as an edge. A `schmittInverter` whose input lies between its thresholds starts as "low". If it cannot settle, as in a ring of three inverters, all outputs start low and change with the normal delay |

| Part | Behaviour |
|---|---|
| `not`, `and`, `or`, `nand`, `nor`, `xor`, `xnor` | Usual truth tables. `inputs` chooses 2–4. XOR is high for an odd number of high inputs; XNOR is its opposite |
| `logicInput`, `clock` | Output follows `high`; square wave of `frequency`, high during the first half of each period |
| `logicIndicator` | No current. `lit` if the input is high |
| `srLatch` | S = 1, R = 0 sets; R = 1, S = 0 resets; both 0 keeps. Both 1: `q` and `notQ` are both 0. If both then become 0 at once, `q` = 0 |
| `dFlipFlop`, `jkFlipFlop`, `tFlipFlop` | Change on the rising edge of `clock`. J = K = 1 toggles; T = 1 toggles. `set` and `reset` act at once when high; `reset` wins |
| `binaryCounter`, `decadeCounter` | 4 bits, `q0` lowest. Rising edge of `clock` counts 0–15 or 0–9 and starts again. `carry` is high at the last number. `reset` high clears at once. `count` is the number shown |
| `shiftRegister` | 8 bits. Rising edge of `clock` moves `data` into `q0`, `q0` into `q1` and so on. `reset` as above. `value` takes `q0` as the lowest bit |
| `adder` | 4 bits: s + 16 × `carryOut` = a + b + `carryIn`. `sum` includes the carry, so it goes up to 31 |

Data inputs are read as they were just before the clock edge.

## Meters

| Part | Model |
|---|---|
| `ammeter`, `galvanometer` | Resistor `internalResistance` (default 1 mΩ and 100 Ω). `deflection` = current/`fullScale`, limited to ±1 |
| `voltmeter` | Resistor `internalResistance` (default 10¹² Ω) |
| `ohmmeter` | A 1 V supply behind 1 kΩ, `a` positive. `resistance` = \|voltage/current\|, limited to 10⁹ Ω; `overRange` says if it was limited. Only correct if the circuit has no other supply |
| `wattmeter`, `joulemeter` | Current path `in`–`out` of 1 mΩ; voltage path `plus`–`minus` of 10¹² Ω. `power` is their product; `energy` its sum over time |
| `oscilloscope` | `channel1` and `channel2`, measured from `gnd`, 1 MΩ each |

`rmsCurrent` and `rmsVoltage` are root-mean-square values over the last complete period of the slowest periodic supply in the scene, or over 0.1 s if there is none. The periods follow each other from time 0, whatever the phase; a value changes when a period ends. Before the first period is complete, they cover the time since the periods began. A `clock` is not a supply in this sense. The average power of wattmeters, `averagePower`, uses the same periods.

## Breaking

A part with a rating heats up while it is overloaded, and breaks when it gets too hot (D12):

- load = the largest of value/rating over its ratings, using absolute values
- τ dθ/dt = load − θ, starting at 0, with τ = 1 s unless stated
- at θ ≥ 1 the part breaks: it no longer conducts at any of its points, and `broken` becomes 1 until the lab starts again. Its `voltage` is still the difference of the potentials at its points

A steady load *x* > 1 therefore breaks a part after τ ln(x/(x − 1)). This time is an illustration (grade B). With `protectParts`, θ stays 0 and a notice says which part is overloaded.

| Parts | Ratings |
|---|---|
| Resistors, thermistors, LDR, semiconductors | `maxPower`, and `maxCurrent` or `maxReverseVoltage` where given |
| Lamp | power, up to `maxOverload` × `ratedPower` |
| Capacitors | `maxVoltage`; electrolytic also 1 V in reverse |
| LED | `maxCurrent`, `maxReverseVoltage` |
| Motor, buzzer, heater, coils | `maxCurrent` |
| Supplies, switches, meters, chips, logic | None. Short circuits give a notice |

## Errors and notices

Errors stop the scene. Notices do not.

| Code | When |
|---|---|
| `circuit.conflict` | Ideal supplies, capacitors or meters without resistance leave the currents without one answer, for example two 0 Ω supplies in parallel. Names the parts |
| `circuit.unsolved` | The solver found no answer that meets its own checks |
| `circuit.badConnection` | A wire leads to a point that does not exist |
| `circuit.tooFast` | The circuit changes faster than one nanosecond can resolve |
| Notice `circuit.shortCircuit` | A supply with less than 1 Ω inside delivers more than half of voltage/resistance. An ideal one counts as 0.01 Ω here |
| Notice `circuit.broken` | A part broke; says which rating was exceeded |
| Notice `circuit.overloaded` | As above, but protected |
| Notice `circuit.incomplete` | A supply has nothing connected between its points, so no current flows |
| Notice `circuit.noGround` | A part measured from 0 V (logic, op-amp, rail) shares no ground with a supply |

## Accuracy

The tolerances are in [04](04-circuits.md#accuracy-targets). Limits of the method:

- If the energy that reaches the coils and capacitors differs by more than 0.1% from what they store, all results are graded "trend only". Sudden losses do not count here: a coil that is cut off, charged capacitors that are joined, a part that breaks, an edit.
- A free oscillation without resistance keeps its size to 0.001% over 1,000 cycles, but its rhythm is very slightly off. This adds up to 0.08% of the peak after 1,000 cycles and to 0.5% after about 6,000. Circuits driven by a supply do not drift.
- A node that only leakage ties to the rest has an exact potential in usual circuits. If more than about 500 A flow through a semiconductor next to it, its potential is uncertain.
- If an input creeps towards exactly the value at which something switches, the moment of switching depends on the last digits of the calculation. The result is the same on every device, but not a prediction.
- "Checked" means that the engine solves these equations correctly. It does not mean that a real lamp or motor follows them exactly.
