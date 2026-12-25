"""Calculates every reference circuit and writes its file.

Usage: python generate.py <folder of the npm package eecircuit-engine> [names...]
Then run `npx biome format --write tests/reference/circuits` to lay out the JSON.
"""

import importlib
import json
import sys
from pathlib import Path

from common import CIRCUITS, Circuit, Spice

MODULES = ["steady", "outputs", "changing", "diodes", "transistors", "analogue", "logic", "gaps_breaking", "gaps_outputs", "gaps_supplies", "gaps_chips", "gaps_logic", "settled_balance", "settled_edits"]
FOLDER = Path(__file__).resolve().parent.parent


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    spice = Spice(sys.argv[1])
    names = set(sys.argv[2:])
    for module in MODULES:
        if (Path(__file__).parent / f"{module}.py").exists():
            importlib.import_module(module)
    failed = 0
    for name, topic, about, fill in CIRCUITS:
        if names and name not in names:
            continue
        one = Circuit(name, topic, about, spice)
        try:
            fill(one)
            text = json.dumps(one.file(), indent=2, ensure_ascii=False)
        except Exception as error:  # noqa: BLE001 - report every circuit, then fail
            failed += 1
            print(f"FAILED {name}: {type(error).__name__}: {error}")
            continue
        (FOLDER / f"{name}.json").write_text(text + "\n", encoding="utf-8")
        ways = ", ".join(f"{m} {s:.1e}" for m, s in one.confirmed.items()) or "one way"
        samples = sum(len(check["times"]) for check in one.checks)
        print(f"{name}: {len(one.checks)} checks, {samples} samples; {ways}")
    print(f"{len(CIRCUITS)} circuits, {failed} failed; {spice.program or 'ngspice not used'}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
