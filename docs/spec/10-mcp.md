# 10 · MCP server (R1)

Lets an AI agent build a lab, run it and read the results, using the same engines as the app. The exact behaviour is in [10a](10a-mcp-details.md).

## How it runs

- A local program started by the user's AI app through Node.js. No account or internet is needed.
- Targets the [2026-07-28 MCP specification](https://modelcontextprotocol.io/specification/2026-07-28/changelog) and must also work with clients on the 2025-11-25 version.
- That specification removed protocol sessions, so `create_lab` returns a `lab` handle that later calls pass back.
- A hosted version would need a server. It is not planned before R5.

## Tools

| Tool | Input | Output |
|---|---|---|
| `find_parts` | Search text, subject, level | Matching part types |
| `describe_part` | Part type | Properties with units and limits, connection points, measurable quantities |
| `create_lab` | Lab JSON, or empty | Lab handle, warnings |
| `edit_lab` | Handle, list of commands | New version, warnings. All commands succeed or none do |
| `run_lab` | Handle, seconds, quantities to record, sample count | Values over time, events, errors |
| `measure` | Handle, quantities | Value, unit, grade, tolerance |
| `sweep` | Handle, one property, list of values, quantities | One row per value |
| `draw_lab` | Handle, PNG or SVG | Picture and text description |
| `export_lab` | Handle | Lab JSON and a link that opens in the app |

## Rules

1. Units are always stated. Input accepts `"4.7 kΩ"` or a number in SI.
2. Every measured value includes its grade and tolerance. "Not modelled" is an error, never a number.
3. Error messages say what to do next, for example: "`l1.b` is not connected. Connect it to complete the circuit."
4. Replies stay small: at most 200 samples per quantity by default, with minimum, maximum, average and final value.
5. The server reads and writes only inside a folder the user chose, and never uses the network.
6. Limits per call: 500 parts, 60 s of calculation, 100 sweep values.
7. Text inside a lab file is returned as data and marked as untrusted.
8. The chemistry safety limits apply ([08](08-chemistry.md#safety-limits)).

## Interactive view

[MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) lets supporting chat apps show a live lab inside the conversation. `draw_lab` offers this view and always includes the picture and text for apps that do not support it. The view "should" ship in R1.

WebMCP, which lets a browser agent use an open web page, is still a Chrome trial. We will look at it again after R2.

## Acceptance test

An agent that has only the tool descriptions must complete these tasks in at least 9 of 10 attempts each:

1. Build two lamps in parallel and report the battery current.
2. Find the resistor that gives an LED 15 mA from 9 V.
3. Measure the time constant of an RC circuit and compare it with theory.
4. Explain why a given broken circuit does not work, and fix it.

A program judges the attempts, not an agent: it reads the final number, runs the saved lab again, and checks that the circuit is what was asked for. Each attempt is a new conversation. The agent has no other tools and no other text from us. AI models are not repeatable and need an account, so this test runs by hand before a release and after changes to the tools. [Results](../../tests/agents/README.md).
