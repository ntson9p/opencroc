# 08 · Chemistry (R4 and R5)

Chemistry is the hardest subject. No program can reliably predict every reaction, colour and rate, so ours combines calculation with a checked data collection, and says "not modelled" for everything else.

## The most important rule

> If a mixture is outside our data, the app says **"We don't have data for this mixture."** It never shows "no reaction" unless our data says so.

## Two calculation modes

| Mode | What it does | Example: 0.1 M ethanoic acid, half neutralised |
|---|---|---|
| Textbook (default for Starter and Standard) | Ignores forces between ions; molar gas volume 24 dm³ at room conditions | pH 4.76 |
| Real (default for Advanced) | Includes forces between ions | pH 4.67 |

The mode is always visible, and one click shows both answers with an explanation.

## Equipment

| Group | Items |
|---|---|
| Containers | Beaker, conical flask, test tube, boiling tube, round-bottomed flask, trough, gas jar, crucible, evaporating basin |
| Measuring | Measuring cylinder, burette, pipette, dropping pipette, gas syringe, balance, thermometer, pH meter, conductivity meter, pressure sensor, colorimeter, stopwatch |
| Heating and cooling | Burner, hotplate, water bath, ice bath |
| Separating | Filter funnel and paper, condenser, separating funnel, chromatography tank |
| Handling | Stand and clamp, test-tube holder, spatula, tongs, stirrer, stopper, delivery tube, splint |
| Test papers | Red and blue litmus, universal indicator paper |
| Electrochemistry (R5) | Electrodes, salt bridge, d.c. supply, voltmeter, ammeter, fuel cell |

Solids come as lumps, granules, powder, wire, ribbon or foil where that makes sense. The form changes the surface area and therefore the rate.

## Chemicals

R4 must have at least 110. Counts are minimums.

| Class | Count | Examples |
|---|---|---|
| Acids | 6 | Hydrochloric, sulfuric, nitric, phosphoric, ethanoic, citric |
| Alkalis and hydroxides | 6 | Sodium, potassium, calcium, barium, magnesium hydroxides; ammonia solution |
| Oxides | 9 | Magnesium, calcium, copper(II), zinc, iron(III), lead(II), aluminium, manganese(IV), silicon |
| Carbonates | 7 | Calcium, magnesium, copper(II), zinc, sodium, potassium, sodium hydrogencarbonate |
| Metals | 14 | Potassium, sodium, lithium, calcium, magnesium, aluminium, zinc, iron, nickel, tin, lead, copper, silver, gold |
| Non-metals | 5 | Carbon, sulfur, iodine, bromine water, chlorine water |
| Chlorides | 13 | Sodium, potassium, lithium, ammonium, calcium, barium, magnesium, copper(II), zinc, iron(II), iron(III), cobalt(II), aluminium |
| Bromides and iodides | 4 | Sodium and potassium bromide, potassium iodide, lead(II) bromide |
| Sulfates | 10 | Sodium, potassium, ammonium, magnesium, copper(II), zinc, iron(II), nickel(II), manganese(II), aluminium |
| Nitrates | 11 | Sodium, potassium, ammonium, silver, lead(II), copper(II), zinc, magnesium, calcium, barium, iron(III) |
| Redox and rate chemicals | 7 | Potassium manganate(VII), potassium dichromate(VI), sodium thiosulfate, hydrogen peroxide, sodium sulfite, potassium iodate, ammonium iron(II) sulfate |
| Gases | 10 | Hydrogen, oxygen, nitrogen, carbon dioxide, chlorine, sulfur dioxide, ammonia, hydrogen chloride, nitrogen dioxide, air |
| Indicators and tests | 7 | Litmus, phenolphthalein, methyl orange, bromothymol blue, thymolphthalein, universal indicator, starch |
| Water | 1 | |

R5 adds at least 24 organic substances (alkanes, alkenes, alcohols, aldehydes, ketones, acids, esters, sugars, halogenoalkanes, phenol, an amine, an amino acid) and at least 28 electrolytes.

## Requirements

| ID | Requirement | Rel. |
|---|---|---|
| CHE-01 | Set amount, concentration, temperature and particle size of any chemical | R4 |
| CHE-02 | Pour, drip, mix, stir, heat, cool, filter, evaporate, crystallise, distil | R4 |
| CHE-03 | Show word, full and ionic equations with state symbols for every reaction that happens | R4 |
| CHE-04 | List the contents of any container: substances, ions, amounts, concentrations | R4 |
| CHE-05 | Show colour, precipitate, bubbles, flame, dissolving, heat; describe smell in words | R4 |
| CHE-06 | A precipitate settles but stays visible for as long as it exists | R4 |
| CHE-07 | Indicator colours match published ranges at every pH | R4 |
| CHE-08 | Titration with a burette that can add single drops; pH curve; choice of indicator | R4 |
| CHE-09 | Rates depend on concentration, temperature, surface area and catalyst | R4 |
| CHE-10 | Collect gases over water or in a syringe; measure volume and pressure | R4 |
| CHE-11 | Standard tests for gases, positive ions and negative ions, including flame tests | R4 |
| CHE-12 | Reactivity series and displacement; extraction with carbon; rusting | R4 |
| CHE-13 | Particle view: a simplified picture of what is in the container, marked "not to scale" | R4 |
| CHE-14 | Reversible reactions, including the effect of temperature and pressure | R4 |
| CHE-15 | Chromatography with Rf values | R4 |
| CHE-20 | Electrolysis of molten and dissolved substances; electroplating | R5 |
| CHE-21 | Cells with salt bridge; cell voltage; half-equations at each electrode | R5 |
| CHE-22 | Organic reactions and tests listed in the target syllabuses | R5 |
| CHE-23 | Partition between two liquids; stability of metal complexes | R5 |

CHE-06 and CHE-07 answer problems that teachers [reported in Crocodile Chemistry](https://vjol.info.vn/tctbgd/article/view/94288).

## How a mixture is calculated

Each step repeats as simulated time moves forward:

1. **Fast changes in solution**: acids, bases, ion pairs, complexes and precipitates reach balance at once.
2. **Listed reactions** run at their own rate. **All redox, gas-forming, dissolving, burning and decomposition reactions belong here**, never in step 1.
3. **Gases** move between solution, container and connected tubes.
4. **Heat** released or absorbed changes the temperature, which changes steps 1–3.
5. **Appearance** is worked out from the contents.

### Why redox is separate

Letting all substances reach full chemical balance gives wrong classroom results. We tested excess zinc in 0.5 M copper(II) sulfate with PHREEQC:

| | Sulfate left | Copper metal | Zinc dissolved |
|---|---|---|---|
| Full balance (PHREEQC default) | 0.38 M; 25% wrongly became sulfide | 0.50 mol | 1.01 M |
| Redox limited to the listed reaction | 0.50 M | 0.50 mol | 0.50 M |
| What happens in class | Unchanged | Forms | Replaces the copper |

### Forces between ions

Published and calculated mean activity coefficients for hydrochloric acid:

| Concentration (mol/kg) | Published | PHREEQC default data | PHREEQC Pitzer data |
|---|---|---|---|
| 0.1 | 0.797 | 0.795 | 0.795 |
| 0.5 | 0.759 | 0.705 | 0.759 |
| 1.0 | 0.811 | 0.673 | 0.812 |
| 2.0 | 1.009 | 0.650 | 1.011 |

Published values, at 25 °C, are from W. J. Hamer and Y.-C. Wu of the US National Bureau of Standards, [*J. Phys. Chem. Ref. Data* 1, 1047 (1972)](https://srd.nist.gov/jpcrdreprint/1.3253108.pdf), table 4. The same tables hold 78 more acids, bases and salts with one charge each.

Schools often use 1–2 M acids, so:

- Use the **Pitzer** equations when every needed parameter has a source.
- Otherwise use the **Davies** equation up to an ionic strength of 0.5 mol/kg.
- Above that, mark the result "trend only" ([11](11-accuracy.md)).
- **Ion pairs must be included.** Our simple prototype differed from PHREEQC by up to 0.098 pH without them. With ion pairs removed from both, the difference was 0.011.
- **Missing data must raise an error.** PHREEQC's Pitzer file has no ammonia, copper, zinc or silver. For 1 M ammonia it returned pH 7.0 without an error; the right answer is about 11.6.

### Rates

- Rate laws use concentration, temperature (Arrhenius) and surface area.
- If a rate law with constants is published, use it and grade it "checked".
- If not, choose a sensible rate and grade it "trend only": hotter, stronger, finer and catalysed must each be faster.

### Electrochemistry (R5)

- Cell voltage uses standard potentials and the Nernst equation.
- Amounts at electrodes follow Faraday's law.
- Which product forms depends on potentials, concentration **and** published overpotentials, because potentials alone predict some wrong products, such as oxygen instead of chlorine from strong salt water.

## Data records

Every substance and reaction is one JSON file. The build rejects a file with a missing field.

| Substance record | Reaction record |
|---|---|
| Names (IUPAC, common, each language) | Balanced equation with states |
| Formula, charge, molar mass | Conditions needed |
| State, density, melting and boiling points | Rate law, constants, grade |
| Solubility against temperature | Heat change |
| Colour as solid and in solution | What is seen, heard or smelled |
| Equilibrium constants and temperature effect | Which particles take part |
| Hazard symbols | Syllabus sections |
| **Source for every value** | **Source for every value** |

### Coverage table

The build creates a table of every pair of chemicals. Each pair must be one of: *reacts*, *no visible change (with source or class rule)*, or *not modelled*. The share of "not modelled" is published. Target for R4: below 20% of pairs, and zero for pairs named in the target syllabuses.

The table asks: what happens if the two are brought together at room temperature, in water if one of them is dissolved, at 0.1 mol/L? `tools/chemistry/coverage.ts` decides in this order, and `tools/chemistry/match.ts` finds the record:

1. A record in `reactions` applies. If it only needs heat, light, a strong solution or a third chemical, namely an acid, the table says so. Of several records, the one that names more of what is there comes first, then the one with more of it. A metal such as sodium reacts with the water of any solution. Rust and the like come last, but in pure water the mildest conditions come first: iron rusts long before there is steam.
2. A calculation with our constants shows that a solid forms, that protons move, or that one metal pushes out another. The forces between ions are estimated with the equation of Davies. Closer to a limit than the constants are good, the pair is "not modelled". The table below gives these margins.
3. A gas or a solid dissolves in pure water.
4. For every particle of one and every particle of the other, a record in `quiet`, a rule for salts or a constant says that nothing happens. **One particle without an answer makes the whole pair "not modelled".**

The margins are our own choice, because no source gives one number for how good the constants are:

| What is decided | Margin |
|---|---|
| Whether a solid forms | A factor of 2. Above an ionic strength of 0.5 mol/L, where the equation of Davies no longer holds, a factor of 8 |
| Whether people see the solid | More than 0.001 mol/L of it |
| Whether an oxide or hydroxide takes hydroxide from the ions of another metal | A factor of 10 for each OH⁻, because metals also form basic salts, which dissolve less |
| Whether one metal pushes out another | 0.2 V |
| Colour of an indicator | The pH must be past the middle of the colour step. From 0.2 before the start of the step to its middle, only a source can say "no visible change" |

More rules, each with a test:

- The table names only what people see first. The app shows everything that happens.
- Two dry chemicals meet as they are. Nothing of them is dissolved.
- Metal ions such as iron(III) make water acidic. That does not count as an acid: a hydroxide may form and cover the solid. Such pairs need their own records.
- Air brings oxygen, and so little carbon dioxide that only a solid, as in limewater, makes it visible.
- A reaction that needs nothing does not run backwards. So what it leaves dissolved shows nothing together.
- A record can name exceptions (`except`), if a source or a school experiment shows that a third particle changes the result. With an exception, the record does not apply. The pair is then "not modelled", unless another record says what happens instead.
- A slow reaction with the water, such as that of magnesium oxide, does not hide what the solid could do with what is dissolved.
- Metal ions such as iron(III) go on making acid while it is used up. So their acid counts from a quarter of the usual amount. Solids that dissolve only in hot acid stay as they are.
- Closer to a limit than the margin, a source can still settle it: Ostwald writes that carbon dioxide gives no solid with lead nitrate.
- Something that only speeds up a reaction with cold water, such as chloride with magnesium, counts only if it is there.
- Two ions of the same metal, such as iron(II) and iron(III), can only trade places, which nobody sees.

Chlorine, bromine or iodine with ammonia or an ammonium salt is always "not modelled", even though there are records: with too little ammonia, explosive compounds can form. The app must say that this is dangerous. The same holds for potassium permanganate with *concentrated* sulfuric acid. The table is about dilute acid, which is common in schools and shows nothing.

Particles that can take electrons and those that can give them count as open until a record says what they do. So do acids and alkalis with anything whose constants we do not know. This makes the share of "not modelled" larger than it could be, and keeps false "no visible change" out.

`tests/chemistry/syllabus.json` lists the pairs that the syllabuses name, and their result. It was written from the syllabuses alone, without looking at the data. A test compares both. It lists every difference and the reason for it.

Universal indicators differ from maker to maker. Ours is a mixture of methyl orange, bromothymol blue and phenolphthalein, whose colour steps are published. Together they give red, orange, yellow, green, blue and violet.

## Safety limits

- Only ordinary school chemistry is included. Reactions that no target syllabus names are marked ([below](#beyond-the-syllabus)).
- No instructions, amounts or routes for explosives, drugs, toxic gases for harm, or other dangerous materials. This applies equally to MCP.
- Each chemical shows its hazard symbols. Every lab carries the note: "This is a simulation. Follow your school's safety rules for real experiments."

## Beyond the syllabus

A reaction may stay in the data without being named by a target syllabus. A beaker does not know the syllabus, and a wrong "nothing happens" would be worse. The app, the reaction tables and the MCP server then say "beyond the syllabus" next to it.

The mark follows from an empty list of syllabus sections. So before R4, a second look at every syllabus must confirm that no section is missing. Until then, no mark may be shown.

## Names of substances

The Vietnamese interface shows the names of the 2018 curriculum first: "sulfuric acid", "sodium hydroxide", "carbon dioxide". Search also finds the older names, such as "axit sunfuric", with or without accents. The details of a substance show both.

The data holds the older names today. The names of the curriculum are added and checked against its published list before R4.

## Accuracy targets

| Quantity | Tolerance | Checked against |
|---|---|---|
| Atoms, mass and charge | Exact to 10⁻⁹ relative | Built-in check |
| pH, same constants | 0.02 | PHREEQC |
| pH of published standard buffers | 0.05 | Published values |
| Activity of common acids and salts up to 2 mol/kg | 3% | Published values |
| Gas volume | 0.1% | Ideal gas law |
| Temperature change without heat loss | 1% | Calculation from heat of reaction |
| Cell voltage | 1 mV | Nernst equation |
| Mass deposited in electrolysis | 0.1% | Faraday's law |
| Colours, bubbling, untested rates | Direction and order only | Two sources |
