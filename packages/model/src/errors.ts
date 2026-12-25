/** Every way a lab file or command can be refused. The app translates each one. */
export const LAB_ERROR_CODES = [
  "file.damaged",
  "file.invalid",
  "file.newer",
  "file.notALab",
  "file.tooLarge",
  "link.damaged",
  "link.hasImages",
  "link.tooLong",
  "command.badValue",
  "command.duplicateId",
  "command.invalid",
  "command.lastScene",
  "command.limit",
  "command.noConnection",
  "command.sameEnds",
  "command.unknownDisplay",
  "command.unknownPart",
  "command.unknownPort",
  "command.unknownProp",
  "command.unknownScene",
  "command.unknownType",
  "run.unknownType",
] as const;

export type LabErrorCode = (typeof LAB_ERROR_CODES)[number];

/** `message` is English, for developers and AI agents. Users see a translation of `code`. */
export class LabError extends Error {
  readonly code: LabErrorCode;
  /** Values for the translated message, such as the name of the part. */
  readonly params: Readonly<Record<string, string>>;

  constructor(code: LabErrorCode, message: string, params: Record<string, string> = {}) {
    super(message);
    this.name = "LabError";
    this.code = code;
    this.params = params;
  }
}
