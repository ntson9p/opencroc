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
| `npm run build` | Builds everything into `apps/web/dist` |
| `npm run check` | Types, style, repository rules, download size. Needs a build first |
| `npm test` | Tests in Node.js |
| `npm run test:rust` | Tests of the engines |
| `npm run test:browser` | Tests in Chromium, Firefox, WebKit and a phone layout. `BROWSERS=chromium` runs one |
| `npm run test:speed` | 200 moving parts on a slowed-down browser. Close other programs first |
| `npm run fix` | Corrects formatting |

Browser tests need the browsers once: `npx playwright install`. They test the last build, so build first.

## Where things are

| Folder | Contents |
|---|---|
| `crates/num` | Maths that gives the same bits on every device |
| `crates/engine` | What every engine must offer, and tests that all engines share |
| `crates/placeholder` | A small engine that only exists to test the rest |
| `crates/wasm` | The border between Rust and JavaScript |
| `packages/model` | Lab files, commands, undo, links |
| `packages/engine-client` | Runs engines in the background and controls time |
| `packages/render` | Artwork and drawing |
| `apps/web` | The app |
| `data/parts` | One file per part: names, properties, limits |
| `i18n` | Every text of the app |
| `tests/reference` | Trusted values |
| `tests/files` | Old lab files that must stay readable |

## Rules

Checked automatically:

1. Folders under Apache-2.0 never use folders under AGPL-3.0.
2. A pull request changes an engine **or** existing trusted values, not both.
3. Engines use the functions in `crates/num`, not those of the Rust standard library, because results must be equal everywhere.
4. Every text exists in English and Vietnamese.
5. The codename appears only in `brand.json` and in documents.
6. Files in `tests/files` never change. New versions add new files.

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
