"""Checks every reference file against the part descriptions in data/parts.

Usage: python validate.py [--table]
With --table it prints the list of part types and the files that check them.
"""

import json
import math
import re
import sys
from pathlib import Path

FOLDER = Path(__file__).resolve().parent.parent
PARTS = FOLDER.parents[2] / "data" / "parts"
SETTINGS = {"protectParts": bool, "logicVoltage": (int, float), "wiredLogicSupply": bool}
KEYS = {"about", "topic", "origin", "scene", "edits", "checks"}
MOST_STEPS = 20000
EDGE = 2000  # nanoseconds to stay away from an edit

types = {}
for path in PARTS.glob("circuit.*.json"):
    part = json.loads(path.read_text(encoding="utf-8"))
    types[part["type"]] = part


def value_problem(prop, value):
    if prop["kind"] == "flag":
        return None if isinstance(value, bool) else "must be true or false"
    if prop["kind"] == "choice":
        return None if value in prop["choices"] else f"has no choice {value}"
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return "must be a number"
    if not prop["min"] <= value <= prop["max"]:
        return f"must be from {prop['min']} to {prop['max']}, not {value}"
    return None


def check_file(path, covered):
    problems = []
    data = json.loads(path.read_text(encoding="utf-8"))
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", path.stem):
        problems.append("the name must be in lower case with hyphens")
    if extra := set(data) - KEYS or KEYS - {"edits"} - set(data):
        problems.append(f"wrong or missing keys {sorted(extra)}")
        return problems
    origin = data["origin"]
    if origin["kind"] not in ("exact", "ngspice", "logic", "numeric") or not origin["how"].strip():
        problems.append("the origin is incomplete")
    if ("netlist" in origin) != (origin["kind"] == "ngspice"):
        problems.append("a netlist belongs to ngspice values, and only to them")

    scene = data["scene"]
    if scene["subject"] != "circuit" or scene["seed"] != 1:
        problems.append("the subject or seed is wrong")
    for key, value in scene["settings"].items():
        if key not in SETTINGS or not isinstance(value, SETTINGS[key]):
            problems.append(f"setting {key} is wrong")
    kinds = {}
    for part in scene["parts"]:
        if part["id"] in kinds or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,63}", part["id"]):
            problems.append(f"the id {part['id']} is repeated or not allowed")
        if part["type"] not in types:
            problems.append(f"{part['id']} has the unknown type {part['type']}")
            return problems
        kinds[part["id"]] = types[part["type"]]
        for name, value in part.get("props", {}).items():
            prop = kinds[part["id"]]["props"].get(name)
            wrong = "does not exist" if prop is None else value_problem(prop, value)
            if wrong is None and value == prop["default"]:
                wrong = "is the default and can be left out"
            if wrong:
                problems.append(f"{part['id']}.{name} {wrong}")
    wired = set()
    for pair in scene["connections"]:
        for point in pair:
            name, _, port = point.partition(".")
            if name not in kinds or port not in kinds[name]["ports"]:
                problems.append(f"the point {point} does not exist")
            wired.add(name)
        if len(pair) != 2 or pair[0] == pair[1]:
            problems.append(f"the wire {pair} is wrong")
    for name in kinds:
        if name not in wired:
            problems.append(f"{name} is not connected to anything")

    edits = data.get("edits", [])
    if [e["at"] for e in edits] != sorted(e["at"] for e in edits):
        problems.append("the edits are not in order")
    for edit in edits:
        prop = kinds.get(edit["part"], {"props": {}})["props"].get(edit["prop"])
        wrong = "does not exist" if prop is None else value_problem(prop, edit["value"])
        if wrong or not isinstance(edit["at"], int) or edit["at"] <= 0:
            problems.append(f"the edit of {edit['part']}.{edit['prop']} is wrong: {wrong}")

    moments = sorted({edit["at"] for edit in edits})
    last = 0
    for check in data["checks"]:
        quantity, times, values = check["quantity"], check["times"], check["values"]
        name, _, key = quantity.partition(".")
        if name not in kinds:
            problems.append(f"{quantity}: no such part")
            continue
        ports = kinds[name]["ports"]
        known = set(kinds[name]["quantities"])
        known |= {f"{port}{what}" for port in ports for what in ("Potential", "Current")}
        if key not in known:
            problems.append(f"{quantity}: no such quantity")
        covered.setdefault(kinds[name]["type"], set()).add(path.stem)
        if len(times) != len(values) or not times or times != sorted(set(times)) or times[0] < 0:
            problems.append(f"{quantity}: the times are wrong")
        if not all(isinstance(t, int) for t in times):
            problems.append(f"{quantity}: times must be whole nanoseconds")
        if any(abs(t - edit) < EDGE for t in times for edit in moments):
            problems.append(f"{quantity}: a sample is too close to an edit")
        if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in values):
            problems.append(f"{quantity}: a value is not a finite number")
        allowed = {"quantity", "kind", "times", "values"}
        if check["kind"] == "steady":
            allowed |= {"scale"}
            if any(v == 0 for v in values) != ("scale" in check) or check.get("scale", 1) <= 0:
                problems.append(f"{quantity}: a scale belongs to values of zero, and only to them")
        elif check["kind"] == "changing":
            allowed |= {"peak"}
            if check.get("peak", 0) <= 0 or max(map(abs, values)) > check["peak"] * (1 + 1e-9):
                problems.append(f"{quantity}: the peak is wrong")
        elif check["kind"] == "logic":
            if not all(isinstance(v, int) for v in values):
                problems.append(f"{quantity}: logic values must be whole numbers")
        else:
            problems.append(f"{quantity}: unknown kind")
        if extra := set(check) - allowed:
            problems.append(f"{quantity}: unknown keys {sorted(extra)}")
        last = max(last, times[-1])
    if edits and last <= moments[-1]:
        problems.append("an edit comes after the last sample")

    fastest = 0
    for part in scene["parts"]:
        if part["type"] in ("circuit.acSupply", "circuit.signalGenerator"):
            default = types[part["type"]]["props"]["frequency"]["default"]
            fastest = max(fastest, part.get("props", {}).get("frequency", default))
    if last / 1e9 * fastest * 200 > MOST_STEPS:
        problems.append("the simulated time is too long")
    return problems


def main():
    covered, failed, checks, samples = {}, 0, 0, 0
    paths = sorted(FOLDER.glob("*.json"))
    for path in paths:
        for problem in check_file(path, covered):
            failed += 1
            print(f"{path.name}: {problem}")
        data = json.loads(path.read_text(encoding="utf-8"))
        checks += len(data["checks"])
        samples += sum(len(check["times"]) for check in data["checks"])
    for missing in sorted(set(types) - set(covered)):
        failed += 1
        print(f"no check of {missing}")
    if "--table" in sys.argv:
        print("| Part | Files |\n|---|---|")
        for kind in sorted(types, key=str.lower):
            names = sorted(covered.get(kind, []))
            more = f" and {len(names) - 6} more" if len(names) > 6 else ""
            print(f"| `{kind.removeprefix('circuit.')}` | {', '.join(names[:6])}{more} |")
    print(f"{len(paths)} circuits, {checks} checks, {samples} samples, {len(covered)} of {len(types)} part types, {failed} problems", file=sys.stderr)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
