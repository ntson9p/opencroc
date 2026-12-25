# 09 · File format

One open format is used for saving, sharing, lessons and MCP. The schema and its reader are Apache-2.0, so other tools may use it.

## Container

| Form | Use |
|---|---|
| `.lab` | ZIP file with `lab.json` and an `assets/` folder |
| `.lab.json` | The JSON alone, when there are no images |
| Link | The JSON, compressed, with a checksum, placed after `#` in the address. A damaged link is refused and never opens a different lab |

Limits: 20 MB per file, 500 parts per scene, 20 scenes. Links hold up to 8,000 characters.

## Example

```json
{
  "format": "lab",
  "version": 1,
  "title": { "en": "One lamp", "vi": "Một bóng đèn" },
  "level": "starter",
  "seed": 1,
  "scenes": [
    {
      "id": "s1",
      "subject": "circuit",
      "settings": { "view": "symbol", "protectParts": false },
      "parts": [
        { "id": "b1", "type": "circuit.battery", "at": [0, 0], "props": { "voltage": 6, "internalResistance": 0.5 } },
        { "id": "sw1", "type": "circuit.switch", "at": [80, -60], "props": { "closed": true } },
        { "id": "l1", "type": "circuit.lamp", "at": [160, 0], "props": { "ratedVoltage": 6, "ratedPower": 1.2 } }
      ],
      "connections": [
        ["b1.plus", "sw1.a"],
        ["sw1.b", "l1.a"],
        ["l1.b", "b1.minus"]
      ],
      "displays": [
        { "id": "g1", "type": "graph", "x": "time", "y": ["l1.current"] }
      ]
    }
  ]
}
```

## Contents

| Field | Where | Meaning |
|---|---|---|
| `title`, `level`, `seed` | Lab | Texts are stored by language: `{ "en": "One lamp", "vi": "Một bóng đèn" }` |
| `activity` | Lab, optional | `author`, `licence`, `syllabus` and `steps`, see [03a](03a-workbench-details.md#activities) |
| `title`, `locked`, `tray` | Scene, optional | `tray` lists the part types that the library shows |
| `settings` | Scene | Only what differs from the usual, see below |
| `id`, `type`, `at`, `props` | Part | `at` is the centre |
| `rotation`, `flipped`, `locked` | Part, optional | Degrees clockwise. A flipped part is mirrored first and then turned |
| `text` | Part, optional | The contents of a text, the description of an image, or a name that the user gave to a part |
| `connections` | Scene | Pairs of connection points, such as `["b1.plus", "sw1.a"]`. Corners of wires are parts of the type `circuit.junction` |
| `displays` | Scene | Graphs (`x`, `y`, `theory`, `fit`) and tables (`columns`, `rows`). A graph may show columns of a table, such as `table1.c2` |

| Setting | Values | Usual |
|---|---|---|
| `view` | `picture`, `symbol` | By level |
| `current` | `none`, `conventional`, `electrons` | `conventional` |
| `wireColours` | `none`, `voltage` | `none` |
| `protectParts`, `wiredLogicSupply` | yes, no | no |
| `logicVoltage` | 1 to 100 V | 5 V |
| `systematicError`, `randomError` | −0.2 to 0.2, 0 to 0.2 | 0 |

Parts that refer to something else name it: `"quantity": "l1.current"` in a display, `"target": "sw1.closed"` in a control, `"image": "assets/a1b2.png"` in an image.

## Rules

1. Values are plain numbers in SI units. Positions are bench units (1 unit = 1 mm on the bench at 100% zoom). Units and number formats are only for display.
2. Part types are permanent. A renamed part keeps its old type as an alias.
3. Properties equal to the default may be left out, but defaults never change within a version.
4. A file never contains code, web addresses to load, or personal data.
5. Unknown parts are kept and shown as a labelled placeholder. They are never deleted silently.
6. `version` goes up only when old files need converting. Every old version stays readable forever, and one example of each is kept as a test.
7. Saving, opening and saving again gives an identical file.

## Commands

Every edit is a command, whether it comes from the mouse, keyboard, undo or MCP:

`addPart` · `removePart` · `movePart` · `setPart` · `replacePart` · `setProp` · `connect` · `disconnect` · `addDisplay` · `setDisplay` · `removeDisplay` · `addScene` · `removeScene` · `setScene` · `setLab`

Commands of one list are applied together. Removing a part also removes its wires, its lines in graphs, and the displays and controls that belong to it.

`replacePart` puts another part in the place of an old one and keeps the wires: a new one of a given `type`, or, `with` its name, one that lies in the scene and has no wires yet.

A command either works completely or changes nothing and returns a clear error.
