"""Building blocks for the scripts that calculate the reference values.

Nothing here knows how a part behaves. Each circuit states its own equations, so
that one mistake cannot spread to all of them. The helpers only collect scenes and
checks, run ngspice, compare two results and write files.
"""

import json
import math
import subprocess
from pathlib import Path

import numpy as np

# Exact constants of the SI, and the temperature of the model page.
K_BOLTZMANN = 1.380649e-23
Q_ELECTRON = 1.602176634e-19
VT = K_BOLTZMANN * 300.15 / Q_ELECTRON
SUPPLY = 0.01  # default internal resistance of supplies
CONTACT = 0.001  # closed contact

# The tolerances of the specification. A reference must be five times better.
STEADY = 1e-3
CHANGING = 5e-3
MARGIN = 5

CIRCUITS = []

PARTS = Path(__file__).resolve().parents[4] / "data" / "parts"


def default(kind, prop):
    """The default value of a property, from the description of the part."""
    part = json.loads((PARTS / f"circuit.{kind}.json").read_text(encoding="utf-8"))
    return part["props"][prop]["default"]


def circuit(name, topic, about):
    """Registers a function that fills in a Circuit."""

    def register(fill):
        CIRCUITS.append((name, topic, about, fill))
        return fill

    return register


def nanoseconds(seconds):
    whole = round(seconds * 1e9)
    if abs(whole - seconds * 1e9) > 1e-3:
        raise ValueError(f"{seconds} s is not a whole number of nanoseconds")
    return whole


def tidy(value):
    """Ten digits are far more than any tolerance needs."""
    value = float(f"{float(value):.10g}")
    if not math.isfinite(value):
        raise ValueError("a reference value must be finite")
    return int(value) if value == int(value) and abs(value) < 1e15 else value


class Circuit:
    def __init__(self, name, topic, about, spice):
        self.name = name
        self.topic = topic
        self.about = about
        self.spice = spice
        self.settings = {}
        self.parts = []
        self.connections = []
        self.edits = []
        self.checks = []
        self.origin = None
        self.confirmed = {}  # method -> worst difference as a share of the allowed one

    # The scene

    def part(self, name, kind, **props):
        props = {key: value for key, value in props.items() if value != default(kind, key)}
        self.parts.append({"id": name, "type": f"circuit.{kind}", "props": props})
        return name

    def wire(self, *pairs):
        """Each text joins two or more points: "b1.plus r1.a r2.a"."""
        for pair in pairs:
            points = pair.split()
            self.connections += [[points[0], other] for other in points[1:]]

    def edit(self, at, part, prop, value):
        self.edits.append({"at": nanoseconds(at), "part": part, "prop": prop, "value": value})

    # The checks

    def _add(self, quantity, kind, times, values, **extra):
        times = [nanoseconds(t) for t in np.atleast_1d(times)]
        values = [tidy(v) for v in np.atleast_1d(values)]
        if len(times) != len(values) or not times:
            raise ValueError(f"{self.name}: {quantity} needs one value for each time")
        if times != sorted(set(times)) or times[0] < 0:
            raise ValueError(f"{self.name}: the times of {quantity} must ascend")
        check = {"quantity": quantity, "kind": kind, "times": times, "values": values, **extra}
        self.checks.append(check)

    def steady(self, quantity, times, values, scale=None):
        """Values that are zero in theory go into a check of their own, with a scale."""
        times, values = np.atleast_1d(times), np.atleast_1d(values).astype(float)
        zero = values == 0
        if (~zero).any():
            self._add(quantity, "steady", times[~zero], values[~zero])
        if zero.any():
            if scale is None:
                raise ValueError(f"{self.name}: {quantity} needs a scale for its zeros")
            self._add(quantity, "steady", times[zero], values[zero], scale=tidy(scale))

    def changing(self, quantity, times, values, peak):
        peak = float(peak)
        values = np.where(np.abs(values) < 1e-12 * peak, 0, values)
        if peak < np.max(np.abs(values)) * (1 - 1e-9):
            raise ValueError(f"{self.name}: the peak of {quantity} is below one of its values")
        self._add(quantity, "changing", times, values, peak=tidy(peak))

    def logic(self, quantity, times, values):
        self._add(quantity, "logic", times, [int(v) for v in np.atleast_1d(values)])

    def source(self, kind, how, netlist=None):
        self.origin = {"kind": kind, "how": how}
        if netlist is not None:
            self.origin["netlist"] = netlist.strip() + "\n"

    # The second opinion

    def confirm(self, method, quantity, times, values):
        """Compares with the checks of this quantity. Never changes them."""
        wanted = {}
        for check in self.checks:
            if check["quantity"] != quantity:
                continue
            for time, value in zip(check["times"], check["values"]):
                if check["kind"] == "changing":
                    allowed = CHANGING * check["peak"]
                elif check["kind"] == "steady":
                    allowed = STEADY * check.get("scale", abs(value))
                else:
                    allowed = 0.5
                wanted[time] = (value, allowed)
        if not wanted:
            raise ValueError(f"{self.name}: {quantity} has no check to confirm")
        for time, value in zip(np.atleast_1d(times), np.atleast_1d(values)):
            expected, allowed = wanted[nanoseconds(time)]
            share = abs(float(value) - expected) / allowed
            if share > 1 / MARGIN:
                raise ValueError(
                    f"{self.name}: {quantity} at {time} s is {expected}, but {method} gives {value}"
                    f" ({share:.3g} of the tolerance)"
                )
            self.confirmed[method] = max(self.confirmed.get(method, 0), share)

    def times_of(self, quantity):
        times = [t for c in self.checks if c["quantity"] == quantity for t in c["times"]]
        return np.array(sorted(times)) / 1e9

    def confirm_points(self, netlists, times, quantities, control=".op"):
        """Steady values: one netlist for each time. `quantities` maps names to functions."""
        full = [f"{n.strip()}\n{control}\n.end" for n in netlists]
        results = self.spice.run([f"* {self.name}\n{OPTIONS}\n{n}" for n in full])
        for quantity, read in quantities.items():
            values = [float(np.asarray(read(result)).ravel()[-1]) for result in results]
            known = set(self.times_of(quantity))
            pairs = [(t, v) for t, v in zip(times, values) if t in known]
            self.confirm("ngspice", quantity, *zip(*pairs))

    def confirm_run(self, netlist, stop, step, quantities, options=None, start="uic"):
        """Changing values: one run, then another with half the step.

        Both must agree with the checks, and with each other.
        """
        text = f"* {self.name}\n{options or OPTIONS}\n{netlist.strip()}\n"
        runs = self.spice.run(
            [f"{text}.tran {h:.9g} {stop:.9g} 0 {h:.9g} {start}\n.end" for h in (step, step / 2)]
        )
        for quantity, read in quantities.items():
            times = self.times_of(quantity)
            for result in runs:
                self.confirm("ngspice", quantity, times, sample(result, read(result), times))
        return runs[-1]

    # The file

    def file(self):
        if self.origin is None or not self.checks:
            raise ValueError(f"{self.name}: no origin or no checks")
        if ("ngspice" in self.origin["how"]) != bool(self.confirmed):
            raise ValueError(f"{self.name}: the origin must say if ngspice was used, and only then")
        parts = [p if p["props"] else {"id": p["id"], "type": p["type"]} for p in self.parts]
        scene = {
            "subject": "circuit",
            "seed": 1,
            "settings": self.settings,
            "parts": parts,
            "connections": self.connections,
        }
        result = {
            "about": self.about,
            "topic": self.topic,
            "origin": self.origin,
            "scene": scene,
        }
        if self.edits:
            result["edits"] = sorted(self.edits, key=lambda edit: edit["at"])
        result["checks"] = self.checks
        return result


# ngspice

# Circuits with parts that float while diodes block need slightly wider limits.
FLOATING = ".options reltol=1e-6 abstol=1e-12 vntol=1e-7 chgtol=1e-16 gmin=1e-12 numdgt=12"
OPTIONS = ".options reltol=1e-7 abstol=1e-15 vntol=1e-10 chgtol=1e-18 gmin=1e-15 numdgt=12"


def sample(result, values, times):
    """Straight lines between the points of a run, which are very close together.

    ngspice does not report time 0, so the first line is extended to it.
    """
    clock, index = np.unique(np.asarray(result["time"]), return_index=True)
    values = np.asarray(values)[index]
    found = np.interp(times, clock, values)
    slope = (values[1] - values[0]) / (clock[1] - clock[0])
    return np.where(times < clock[0], values[0] + slope * (times - clock[0]), found)


class Spice:
    def __init__(self, package):
        self.package = package
        self.program = None

    def run(self, netlists):
        done = subprocess.run(
            ["node", str(Path(__file__).with_name("spice.mjs")), str(self.package)],
            input=json.dumps(netlists),
            capture_output=True,
            text=True,
            check=False,
            timeout=100,
        )
        if done.returncode != 0:
            raise RuntimeError(done.stderr[-2000:])
        answer = json.loads(done.stdout)
        self.program = answer["program"]
        results = []
        for netlist, result in zip(netlists, answer["results"]):
            if "error" in result:
                raise RuntimeError(f"ngspice: {result['error']}\n{netlist}")
            results.append({k: np.array(v, dtype=float) for k, v in result["vectors"].items()})
        return results
