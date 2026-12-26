# 0004 · How the MCP server is built

**Decided in M3.** The behaviour itself is in the [specification](../spec/10a-mcp-details.md). This note explains the choices behind it.

## Two folders, two licences

The tools are under Apache-2.0, so that anyone may use them in any product. But a picture of a lab needs our artwork, which is under AGPL-3.0, and Apache folders must not use AGPL folders.

| Folder | Contents | Licence |
|---|---|---|
| `packages/mcp-server` | The nine tools and the protocol. Whoever uses it can hand in a way to draw | Apache-2.0 |
| `apps/mcp` | The program that people start. It joins the tools with our drawing, the PNG pictures and the live view | AGPL-3.0 |

The alternative was to put the artwork under Apache-2.0. That would have given away more than the owner decided (D7).

## What the app and the live view share

The live view shows the same bench as the app, with the same words, readings and switches. That code was in `apps/web`. It moved to `packages/bench`, so that it exists once.

## The official library

`@modelcontextprotocol/server` speaks both versions of the protocol from one definition of the tools. We use its lower level, where we write the list of tools and the answers ourselves, for two reasons: our messages for wrong input say what to do next, and the tool that only the live view needs can be left out for apps without views.

## Pictures

| | Own small program from Rust (resvg) | Ready-made npm package | A browser without a window |
|---|---|---|---|
| Works on every system without installing more | Yes | Only as WebAssembly | No |
| Licence fits ours | Yes | No: MPL-2.0 | Yes |
| Size | 3 MB | 2.5 MB | Hundreds of MB |

So `crates/picture` turns SVG into PNG. It has a WebAssembly file of its own, so the app does not get larger. It uses the Noto Sans fonts, which we bring along, so a picture looks the same on every computer. Letters that these fonts do not have, such as Chinese ones, are drawn as empty boxes.

## Who calculates for the live view

Chat apps show a view in a closed frame whose rules do not allow WebAssembly. So the engine cannot run there. The program calculates, and the view asks it for pieces of about a second and plays them. This also means that there is only one lab: what the user switches in the view is what the agent measures next.

A piece has frames of 45 ms. The dots of the current move more smoothly than that, because the view moves them itself, from the average current of each frame. With 25 frames per second, the dots of a 50 Hz current stood still, because the average of whole periods is zero.

A chat may hold many views of the same lab, because each picture of the agent is one. They would push one clock from several sides. So the program counts how often a view has moved the clock, and tells it in each reply. A view that knows an older number does not own the clock any more: it cannot set it back, and it stops.

The view speaks with the chat app through about 150 lines of our own instead of the official App library, which would add about 260 KB to the 440 KB of the view. The tests use the official library on the other side, so they notice if ours gets something wrong.

## A measurement looks ahead

An agent does not see that a lamp is still heating up. If it measures at time 0, it gets the switch-on current, which is several times too high, and reports it. So `measure` looks ahead, first one second and then ten, goes back to the present, and warns if the value will change or if something will break. One second alone missed parts that break after three seconds.

The same look ahead gives average and effective values for alternating currents, because a single moment of a 50 Hz current means nothing.

## Parts find their places

Agents are bad at choosing coordinates, and need many words for it. So `at` may be left out. The parts are then laid out from their wires, again after each edit, until somebody gives them a place.

## Safety

- The program never opens a connection. A test looks through the finished file for everything that could.
- It only reads and writes in one folder, only certain kinds of files, and never through symbolic links.
- Texts that the author of a lab wrote may try to give the agent orders. They only appear in marked places. Everything else names parts by their id, which can only have letters, digits, "-" and "_".
