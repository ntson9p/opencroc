# 0003 · How the workbench is built

**Decided in M2.** The behaviour itself is in the [specification](../spec/03a-workbench-details.md). This note explains the choices behind it.

## Everything on the bench is a part

Texts, rulers, sliders and number displays are stored in the same list as lamps. The alternative was a list for each kind.

| | One list | Many lists |
|---|---|---|
| Move, copy, align, lock, undo | Written once | Written for each kind |
| Commands for AI agents | A few general ones | Several for each kind |
| Older apps | Keep what they do not know | The same |
| Drawback | The engines must leave them out | – |

Graphs and tables are not on the bench and stay in `displays`.

## Corners of wires are parts too

A connection is a pair of points, and older files must stay readable. So bends cannot be added to it. A corner is a part with one connection point and no size. That also gives branches: a corner with three wires. The circuit engine knows it as a part that does nothing.

## Wires find their own way

The app calculates the way of a wire from its two ends and the parts between. It is not stored. Files stay small, AI agents need not draw wires, and a wire follows a moved part. Where the result does not please, the user adds a corner.

## Recording happens next to the engine

A graph that only gets one value per screen frame shows nonsense for 50 Hz mains. The engine takes at least 60 steps per period, so its steps are the right places to record. `crates/wasm` collects them, because fetching them one by one from JavaScript would cost more time than calculating them. It also averages the values that are drawn, such as the currents that move the dots. Otherwise, 50 Hz seen 60 times per second would look like 10 Hz.

The review of M2 found three mistakes of the first version. A square wave was drawn as a triangle, because only one value was kept where it jumps. Averages over a tenth of a second changed all the time, because this is rarely a whole number of periods. And a 50 Hz current in a wire was shown as almost 0. The engine now tells its host when something has jumped, and which period its supplies have. The host records both sides of a jump, and calculates the averages and effective values that instruments show, over whole periods. Currents in wires that several parts share are sums, which the host forms before it averages, because the effective value of a sum is not the sum of effective values.

The recorded moments do not depend on the speed of the device, because the steps do not either.

## The bench is one canvas

Controls and instruments are drawn on it like everything else, so a picture of the bench shows them too. Their counterparts for the keyboard and screen readers are real form elements in the hidden list of the bench. Only things that must be typed into or read aloud lie above the canvas as HTML: the field for a value, and the messages next to parts.

The same drawing code writes to a canvas or to SVG.

## Labs are saved by themselves

Before M2, unsaved work was lost when another lab was opened, so the app asked first. Now every lab has its own entry in the browser's storage and nothing can replace it. The question only remains where storage is blocked.

The review found ways to lose work all the same: a full storage that nobody noticed, a second tab, a file that was too large to be opened again. So everything that is stored is read back in the tests under these conditions, the app says so as soon as something could not be stored, and a lab that is open elsewhere is opened as a copy.

## The layout follows the letters

At first, the layout changed at fixed widths in pixels, and the bench got what the other areas left over. In low windows that was nothing at all: with an activity and a graph, a bench of 40 pixels. The same happened with larger text. Now limits are in letters, every area has a least height, and the page scrolls when they do not fit. `tests/browser/layout.spec.ts` does one lesson in 12 sizes of windows and with doubled text.

## Requirements and tests

Every test that proves a requirement carries its ID in the title, such as `WB-06`. `npm run check` fails if a requirement for the present stage has no such test.
