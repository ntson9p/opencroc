# The yardstick

This is the engine of 25 December 2026, exactly as built for the app, together with a circuit. The speed test lets it take turns with the present engine. Both run on the same computer at the same moment, so the result does not depend on how fast that computer is, or on what else it does.

**Never change these files.** They do not have to follow the engine: the worker, the engine and the messages belong together.

| File | Content |
|---|---|
| `engine.wasm.gz`, `worker.js` | The files `lab-….wasm` and `worker-….js` of `npm run build` at commit `bb72976`. In the second one, only the name of the first is changed |
| `requests.json` | The messages that open the ordinary circuit of `circuits.ts` and advance it by 0.1 s |

It needs about 48% of one core of the reference laptop. This is an estimate from PassMark's ratings of six processors. Converted with them, the same calculation came to these shares:

| Processor | Rating | Share |
|---|---|---|
| AMD EPYC 7763 | 2369 | 50% |
| AMD EPYC 9V74 | 2881 | 48% |
| AMD EPYC 9V45 | 3538 | 41% |
| Intel Xeon 6973P | 3398 | 45% |
| Intel Xeon 6975P | 3398 | 52% |
| Intel Xeon 8370C | 2404 | 50% |

The laptop's rating is 1122. Once somebody has run the test on such a laptop, with `LAPTOP_SLOWDOWN=1`, the measured share replaces the estimate in `circuits.spec.ts`.
