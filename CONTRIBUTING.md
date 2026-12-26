# Contributing

People and AI agents follow the same rules. The [specification](docs/spec/README.md) says what to build and why.

## Start

You need Node.js 22.18 or newer and [Rust](https://rustup.rs). The right Rust version installs itself.

```bash
npm ci
```

```bash
npm run dev
```

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Builds the engines and starts the app |
| `npm run build` | Builds the app into `apps/web/dist` and the MCP program into `apps/mcp/dist` |
| `npm run build:mcp` | Builds only the MCP program |
| `npm run check` | Types, style, repository rules, download size. Needs a build first |
| `npm test` | Tests in Node.js. They also test the built MCP program, so build first |
| `npm run test:rust` | Tests of the engines |
| `npm run test:browser` | Tests in Chromium, Firefox, WebKit and a phone layout. `BROWSERS=chromium` runs one |
| `npm run test:speed` | Drawing 200 moving parts, and calculating circuits, on a slow computer. Close other programs first |
| `npm run fix` | Corrects formatting |

Browser tests need the browsers once: `npx playwright install`. They test the last build, so build first.

For the chemistry data:

| Command | What it does |
|---|---|
| `npm run check:chemistry` | Complete, balanced, sources agree. With `-- --all`, lists what is missing or not confirmed |
| `node tools/verify-chemistry.ts <folder>` | Downloads the sources and finds every quoted value in them again |

To try the MCP program, build it and add it to an AI app as a local server with this command:

```bash
node apps/mcp/dist/server.js --folder <a folder for labs and pictures>
```

`--help` lists all options. AI apps that support MCP Apps also show the live view. `npm run test:browser` shows it in a small chat app, `tests/browser/chat.ts`.

For the circuit engine:

| Command | What it does |
|---|---|
| `cargo test --profile checked -p lab-circuit` | All its tests, about ten times faster than `npm run test:rust` |
| `RANDOM_CIRCUITS=10000 cargo test --profile checked -p lab-circuit random -- --nocapture` | 10,000 random circuits, as every night |
| `cargo test --profile checked -p lab-circuit margins -- --ignored --nocapture` | How close each reference circuit comes to its tolerance |
| `CIRCUITS=73 cargo test --profile checked -p lab-circuit smallest -- --ignored --nocapture` | Removes everything from random circuit 73 that does not matter for its result |
| `cargo test --profile checked -p lab-circuit record -- --ignored` | Records the exact results again, and the errors that the accuracy page shows |

Recording again is needed after every change that affects the last digits. Do it only when all other tests pass, and say in the change why the digits differ. If an error on the accuracy page became larger, say why that is acceptable.

## Where things are

| Folder | Contents |
|---|---|
| `crates/num` | Maths that gives the same bits on every device |
| `crates/engine` | What every engine must offer, and tests that all engines share |
| `crates/circuit` | The circuit engine |
| `crates/placeholder` | A small engine that only exists to test the rest |
| `crates/wasm` | The border between Rust and JavaScript |
| `crates/picture` | Turns drawings into PNG pictures, for the MCP program |
| `packages/model` | Lab files, commands, undo, links |
| `packages/engine-client` | Runs engines in the background and controls time |
| `packages/render` | Artwork and drawing |
| `packages/bench` | What the app and the live view share: words, readings, switches, the moving stage |
| `packages/mcp-server` | The tools for AI agents |
| `apps/web` | The app. `pages` has the pages beside it: accuracy and licences |
| `apps/mcp` | The MCP program, with its drawing and its live view for chat apps |
| `data/parts` | One file per part: names, properties, limits |
| `data/chemistry` | Substances, ions and constants, with a source for every value. [How to add one](data/chemistry/README.md) |
| `i18n` | Every text of the app |
| `tests/reference` | Trusted values |
| `tests/recorded` | Exact results of our own engines, to notice any difference between devices, and how far they are off |
| `lessons` | The activities in the app. `order.json` lists them by level. `tests/lessons/solutions.ts` works through each one |
| `tests/files` | Old lab files that must stay readable |
| `tests/agents` | How well AI agents manage with the tools |

## Rules

Checked automatically:

1. Folders under Apache-2.0 never use folders under AGPL-3.0.
2. A pull request changes an engine **or** existing trusted values, not both.
3. Engines use the functions in `crates/num`, not those of the Rust standard library, because results must be equal everywhere.
4. Every text exists in English and Vietnamese.
5. The codename appears only in `brand.json` and in documents.
6. Files in `tests/files` never change. New versions add new files.
7. Every value in `data/chemistry` has a source and a quotation from it.

Checked by review:

1. An engine that cannot answer returns an error. It never returns a guess, zero or "not a number".
2. Every edit goes through a command in `packages/model`, so it can be undone and used by AI agents.
3. Default values of parts never change after release. Labs that rely on them would change silently.
4. Nobody skips, weakens or deletes a test to make a build pass.
5. Names, artwork and texts are our own. See the [originality rules](docs/spec/01-product.md#originality-rules).
6. Large design changes get a short note in `docs/decisions`.

## Adding a part

1. Describe it in `data/parts/<type>.json` and register it in `packages/model/src/registry.ts`.
2. Draw it in `packages/render/art/<type>.svg` and register it in `standard-art.ts`. Use the named colours, and put 0 0 in the centre.
3. Teach the engine about it, with a test against an exact answer or a trusted program.
