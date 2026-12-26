# How well AI agents manage with the tools

This is the [acceptance test](../../docs/spec/10-mcp.md#acceptance-test) of the MCP program. An agent gets one task, our tools, and nothing else. A program judges what it leaves behind. At least 9 of 10 attempts must pass for each task.

## Results

26 December 2026, with a mid-size and a small AI model of that time. Each attempt was a new conversation.

| Task | Mid-size model | Small model |
|---|---|---|
| Two lamps in parallel | 10 of 10 | 10 of 10 |
| A resistor for an LED | 10 of 10 | 10 of 10 |
| The time constant of an RC circuit | 9 of 10 | 10 of 10 |
| A broken circuit | 10 of 10 | 10 of 10 |

An attempt took 4 to 9 calls and 8 to 16 seconds on average. Of all 526 calls, 3 were refused, and the agents then corrected them. In the attempt that failed, the agent had measured the right time and saved the circuit, but ended the conversation without its last two lines. The mid-size model did such a thing once in each of its last four runs.

The judge looks only for certain words in explanations, so all 20 of the broken circuits were also read. Each names the right cause.

### Earlier runs, and what they changed

There were more runs on the same day, with changes after them. Their worst result was 8 of 10, for the broken circuit. The tools were at fault three times:

- A new lamp in the place of a broken one had the usual rating, not that of the old one. The agent did not notice, and reported a wrong rating. Now it is like the old one.
- The description of a lab said what is joined, but not by which wires. So the agent had to guess which wire to remove. Now it says both, and warns about a part whose points are joined.
- Four agents asked for 201 moments, which gives round distances, but at most 200 were allowed. Now it is 201.

The judge was too strict four times:

- It only accepted a time constant that was measured at the capacitor itself, not with a voltmeter.
- It did not accept a new lamp, because that has another name.
- It did not accept "both points are on the plus side of the battery" as an explanation of a short circuit across the lamp.
- It did not accept "15 kΩ instead of 15 Ω, so far too little current reached the lamp".

An independent review found that it was also too kind: it accepted "the lamp was broken" for a missing wire, "too small" for a resistor that is too large, and a repair that leaves the switch and the ammeter outside the circuit. All of that was corrected before the results at the top.

## The tasks

The exact words are in [tasks.ts](tasks.ts). Each task has five versions with different values or faults, so 10 attempts use each version twice.

| Task | What the judge checks |
|---|---|
| Two lamps in parallel | One battery and two lamps with the right values. Each lamp has its rated current. If one is taken out, the other one stays as it is. The answer is the current of the battery, within 2% |
| A resistor for an LED | The right battery and LED. The LED has 15 mA within 3%, with the resistor in the lab and with the one in the answer |
| The time constant of an RC circuit | The right parts. The measured value is within 3% of what the judge measures, and the theory within 1%. The agent has really measured, not only calculated |
| A broken circuit | The lamp or LED works, for at least a minute and without warnings. No part is gone or outside the circuit, and at most one is new. The explanation names the cause, and no other one |

The five faults: an LED the wrong way round, a missing wire, a wire around the lamp, a resistor that is far too large, and a lamp for a much lower voltage.

The judge asks the engine directly, not through our tools. Otherwise the agent and the judge would believe the same mistake. Tests in [agents.test.ts](../node/agents.test.ts) try it with right answers and with the wrong ones that we could think of.

Read the explanations after each run, because the judge only looks for certain words. A sentence with the right words can still be wrong, and a right one can have other words. If the judge was wrong, add the sentence to those tests.

## Running it

This needs [Claude Code](https://code.claude.com/docs) with an account. All 40 attempts with a mid-size model cost about 2 US dollars. They do not run in our automatic checks, because AI models do not always do the same, and need that account.

```bash
npm run build
```

```bash
node tests/agents/run.ts
```

| Option | Meaning |
|---|---|
| `--model` | The model, as Claude Code names it. Default: the one that you use there |
| `--task` | Only this task, from 1 to 4. May be repeated |
| `--attempts` | For each task. Default: 10 |
| `--parallel` | At the same time. Default: 4 |

All conversations and saved labs are then in `test-results/agents`. Run it before each release and after changes to the tools, and write the results here.
