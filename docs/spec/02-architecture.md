# 02 · Architecture

## Overview

```
 Browser tab                                        AI agent
┌───────────────────────────────┐                ┌──────────────┐
│ App (TypeScript, React)       │                │ MCP server   │
│  workbench · graphs · lessons │                │ (TypeScript, │
│              │                │                │  Node.js)    │
│   Lab model + commands  ◄─────┼── same code ───┼──►           │
│              │ messages       │                │              │
│ ┌────────────▼─────────────┐  │                │              │
│ │ Web Worker               │  │                │              │
│ │  engines (Rust → WASM) ◄─┼──┼── same file ───┼──►           │
│ └──────────────────────────┘  │                └──────────────┘
│ Browser storage · offline copy│
└───────────────────────────────┘
        ▲ static files only
```

The server only hands out files. No lab data leaves the device unless the user shares it.

## Languages

| Layer | Choice | Reason |
|---|---|---|
| Engines | Rust → WebAssembly | One source for web and MCP, repeatable numbers, strict compiler. Speed alone is not the reason (see below) |
| App, lab model, MCP server | TypeScript (strict) | Best browser, accessibility and text-input support |
| Interface | React + Vite | Widely known by contributors and AI agents |
| Data and lessons | JSON and Markdown, checked by schemas | Readable, easy to review |

Measured on one cloud machine, Rust compared with JavaScript for the same calculation:

| Test | Speed-up |
|---|---|
| Circuit, 10 nodes | 1.0× |
| Circuit, 30 nodes | 1.4× |
| Circuit, 100 nodes | 1.5× |
| Waves, 512 × 512 grid | 1.2×; 5.3× with SIMD |

## Repository layout

| Folder | Contents | Licence |
|---|---|---|
| `crates/num` | Repeatable maths, sparse solver, units | Apache-2.0 |
| `crates/engine` | The engine interface, and tests that every engine must pass | Apache-2.0 |
| `crates/placeholder` | A minimal engine for testing everything around it | Apache-2.0 |
| `crates/circuit`, `optics`, `mechanics`, `waves`, `chemistry` | One engine each | Apache-2.0 |
| `crates/wasm` | The engines as one WebAssembly file, for the app and the MCP server | Apache-2.0 |
| `crates/picture` | Turns drawings into PNG pictures, as a WebAssembly file of its own. Only the MCP server needs it | Apache-2.0 |
| `packages/model` | Lab file schema, commands, undo, validation | Apache-2.0 |
| `packages/engine-client` | Starts engines, passes messages | Apache-2.0 |
| `packages/mcp-server` | MCP tools | Apache-2.0 |
| `packages/render` | Draws parts and scenes | AGPL-3.0 |
| `packages/bench` | Words, readings and switches of the bench, for the app and the live view | AGPL-3.0 |
| `apps/web` | The application | AGPL-3.0 |
| `apps/mcp` | The MCP server as a program: tools, drawing and live view ([why](../decisions/0004-mcp-server.md)) | AGPL-3.0 |
| `data/` | Part definitions with their names in every language, chemistry data with sources | Apache-2.0 |
| `lessons/` | Example labs and activities | CC BY-SA 4.0 |
| `i18n/` | Translations of the app. Part names are in `data/`, so that MCP can use them too | AGPL-3.0 |
| `tests/reference/` | Trusted values and how each was obtained | Apache-2.0 |

Apache folders must never import from AGPL folders. An automated check enforces this.

## Engine interface

Every engine offers the same operations:

| Operation | Purpose |
|---|---|
| `load(scene)` | Build the internal model; return errors and warnings |
| `apply(scene)` | Continue with an edited scene. Parts that stay keep their state |
| `advance(nanoseconds)` | Move simulated time forward by a whole number of nanoseconds. It can be told to stop earlier after a number of steps, so that a busy circuit never blocks the worker for long |
| `read(quantities)` | Return values for display and graphs |
| `snapshot()` / `restore()` | Save and reload the exact state. A damaged one is refused |
| `explain(quantity)` | Return grade, tolerance, method and sources |

Rules:

1. An engine never reads the clock, the network or the browser.
2. An engine chooses its own internal step size. Callers only ask for a length of time, and **dividing that time differently must not change a single bit of the result**. Slow devices divide it into more pieces than fast ones.
3. If an engine cannot answer, it returns a named error. It never returns a guess, zero or `NaN`.
4. All values cross the boundary in SI units.
5. One message per frame crosses the JavaScript–Rust boundary, not one per part.

Some experiments need two engines, such as a motor lifting a load. A **link** passes agreed quantities between engines at fixed times. Each link is specified in the subject document that owns it. R1 has none.

## Repeatable results

The same lab and the same actions must give the same numbers on every device. This makes shared labs, tests and MCP results trustworthy.

- 64-bit numbers in every engine except the wave grid (32-bit).
- Functions such as sine and exponential come from our Rust code, not the browser's, because browsers may differ.
- No multithreading inside an engine and no "relaxed" SIMD.
- Random numbers use a seed saved in the lab file.
- User actions are applied at recorded simulation times.

## Time

- The app asks for enough simulated time to fill the next frame, multiplied by the chosen speed.
- If the device is too slow, **simulated time slows down and the app shows it** ("running at 0.4×"). Accuracy never drops silently.

## Drawing

- Part artwork is stored as SVG and drawn on a Canvas 2D surface.
- Wave fields use WebGL2, with a Canvas fallback.
- A hidden, structured copy of the scene is kept for screen readers and keyboard use.
- 200 moving parts must draw at 60 frames per second on the reference laptop. M0 reached this on a browser slowed down four times ([decision 0001](../decisions/0001-drawing.md)); a real laptop must still confirm it. If it fails there, the drawing layer moves to WebGL behind the same interface.
- While only time goes on, everything that stands still is painted once, and only what moves is painted for each picture.

## Supported browsers

| Browser | Oldest version | Note |
|---|---|---|
| Chrome, Edge | 109 | Last Chrome version for Windows 7 and 8.1 |
| Firefox | 115 ESR | |
| Safari (Mac, iPad, iPhone) | 16.4 | First Safari version with WebAssembly SIMD |

`SharedArrayBuffer` must not be required: it needs special server headers that some free hosts and school platforms cannot set.

## Performance budgets

Reference laptop: 2-core Intel Celeron N4020 class, 4 GB memory, 1366 × 768 screen.

| Measure | Budget |
|---|---|
| First download (app + circuits), compressed | ≤ 1.5 MB |
| Each further lab, loaded when opened | ≤ 0.8 MB |
| Ready to use on a 10 Mbit/s connection | ≤ 5 s first time, ≤ 2 s later |
| Drag and wiring response | ≤ 50 ms |
| Frame rate, 100 parts | ≥ 30 per second; 60 on a typical laptop |
| Memory | ≤ 300 MB |
| 50-node circuit on 50 Hz mains | Real time, using ≤ 50% of one core |

The last line needs a **sparse** solver. Our dense prototype took 10.6 µs per step at 30 nodes and 98 µs at 100 nodes on a fast machine. At 10,000 steps per second, 100 nodes would already use a whole core there, and a cheap laptop is several times slower.

It is measured with a circuit as built in class: a power supply on 50 Hz mains with a bridge rectifier and a regulator, which feeds LEDs, lamps, a motor and transistor switches (45 nodes, 75 parts). A second circuit with many more diodes and transistors (50 nodes, 97 parts) has no budget, but must not get slower. [Decision 0002](../decisions/0002-circuit-time-method.md) lists the results.

Automated tests run budgets with slowed-down browser settings. They notice when our own code gets slower, but they cannot replace a real device. The scene of 200 moving parts is slowed down four times. A circuit of 100 parts with coloured wires, moving dots and a graph must reach 30 pictures per second, follow the mouse within 50 ms, and use less than 300 MB. For it both the page and the calculation, which has its own thread, are slowed down to the reference laptop, using PassMark's ratings of one core: 1,122 for the [reference laptop](https://www.cpubenchmark.net/cpu.php?id=3683), and [2,369 to 3,538](https://runs-on.com/benchmarks/github-actions-cpu-performance/) for the test computers.

Calculation is compared with a [yardstick](../../tests/speed/yardstick/README.md): an unchanging copy of the engine of December 2026, which takes turns with the present one. So the result does not depend on the computer, or on who else uses it. The yardstick needs about 48% of the laptop's core. This is an estimate: converted with the ratings, it came to between 41% and 52% on six processors. A release also needs one manual run on a real low-end device.

## Storage and offline use

- Labs save automatically in the browser (IndexedDB). Users can save and open files at any time.
- Saving happens shortly after every change, never only when the page closes. The warning about unsaved work is not reliable: iPhones and iPads never show it, and Safari's engine closes a page without asking if the page is busy at that moment. Measured on a Mac: it always asked when the page was idle, skipped 7 of 25 warnings when the page was busy for 100 ms, and skipped all of them from 300 ms.
- A service worker keeps the app and every opened lab available offline. Updates install on the next start, never during use.
- The app warns that clearing browser data deletes saved labs, and offers a "download all" button.

## Where the site lives

GitHub Pages (D17). The app only uses relative addresses, so it works in any folder. Other sites of the same account share the browser's storage with it. Therefore all names there begin with `virtual-lab`. They never change, not even with the name of the product, because people would lose their labs.

## Security and privacy

- No accounts, cookies, analytics, ads or third-party requests.
- A strict content security policy blocks unknown scripts and connections.
- Lab files are untrusted input: check the schema, limit sizes, escape text, and accept only PNG, JPEG and WebP images. SVG import is not allowed.
- Lab files contain no executable code.
- The build puts a list of everything that a program contains into it, with the text of each licence: npm packages, what these have built into themselves, Rust crates with the notices in their single files, and the standard library of Rust. If a text is missing, the build fails. In the app it is the page `licences.html`, which the settings lead to; in the MCP program it is `licences.md`.
