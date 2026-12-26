import { EngineFailure } from "@lab/engine-client";
import { LabError } from "@lab/model";

/** Something that the agent can put right. The message says how. */
export class Problem extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Problem";
  }
}

export const fail = (message: string): never => {
  throw new Problem(message);
};

/** What to do about each reason for which an engine gives no answer. */
const ENGINE_ADVICE: Readonly<Record<string, string>> = {
  "circuit.badConnection":
    "Remove that wire with disconnect, or use a point that describe_part lists.",
  "circuit.conflict":
    "Give one of these parts a small resistance, for example set internalResistance of a supply to 0.01, or remove a wire.",
  "circuit.tooFast":
    "Something switches back and forth without any delay. Add a resistor and a capacitor, or a delay.",
  "circuit.unsolved":
    "Look for values that are extreme or for supplies that work against each other, and change them.",
  "engine.badInput": "Look at the lab with export_lab and correct it.",
  "engine.badValue": "Set it to a value that describe_part allows.",
  "engine.crashed":
    "This is a mistake in the program, not in the lab. The clock is back at 0. Try again, or change the lab a little.",
  "engine.missingProperty": "Set it with setProp.",
  "engine.notModelled": "There is no number for this. Do not guess one.",
  "engine.unknownPart": "Use other parts. find_parts lists those that exist.",
  "engine.unknownQuantity": "describe_part lists what a part measures.",
  "engine.unknownSubject": "Only circuits can run so far.",
};

/** What to do about each reason for which a lab or a command is refused. */
const LAB_ADVICE: Readonly<Record<string, string>> = {
  "command.duplicateId": "Choose another name, or leave out the id.",
  "command.partLocked": 'Unlock it first with setPart and "locked": false.',
  "command.sceneLocked": 'Unlock it first with setScene and "locked": false.',
  "command.unknownType": "find_parts lists the types that exist.",
  "command.noConnection": "Look at the lab with draw_lab to see which wires there are.",
  "command.sameEnds": "Use two different points.",
  "run.unknownType":
    "Remove that part, or replace it with another type. find_parts lists the types that exist.",
  "file.damaged": "A lab is JSON in the file format, as export_lab returns it.",
  "file.notALab":
    'A lab is JSON that begins with "format": "lab", as export_lab returns it. To build one, leave out "lab" and use edit_lab.',
  "file.invalid": "Correct this place. export_lab shows how a lab looks.",
  "file.newer": "Ask the user to install a newer version of this program.",
};

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
// The engines and the model quote names in their own way.
const plain = (text: string) => sentence(text.replaceAll("'", ""));

/** Names of fields and images in a file could be sentences. Those are not repeated. */
const withoutOddNames = ({ message, params: { place = "" } }: LabError) =>
  /^[\w./[\]-]{0,200}$/.test(place)
    ? message
    : "The lab is not valid: it has a field or an image with a name that is not allowed.";

/** Everything that goes wrong, in words that help an agent to go on. */
export function explain(error: unknown): string {
  if (error instanceof Problem) return error.message;
  if (error instanceof EngineFailure) {
    const about =
      error.part && !error.message.includes(error.part) ? ` This is about ${error.part}.` : "";
    // The text of a crash is for developers.
    const text =
      error.code === "engine.crashed" ? "The calculation stopped unexpectedly." : error.message;
    return [plain(text) + about, ENGINE_ADVICE[error.code]].filter(Boolean).join(" ");
  }
  if (error instanceof LabError) {
    const message = error.code === "file.invalid" ? withoutOddNames(error) : error.message;
    return [sentence(message), LAB_ADVICE[error.code]].filter(Boolean).join(" ");
  }
  throw error;
}
