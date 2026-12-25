import codes from "../../../data/engine-errors.json" with { type: "json" };

/** Every reason an engine can give for not answering. The app translates each one. */
export const ENGINE_ERROR_CODES: readonly string[] = codes;

export interface EngineErrorData {
  readonly code: string;
  /** English, for developers and AI agents. */
  readonly message: string;
  /** The part responsible, if there is one. */
  readonly part?: string;
}

export class EngineFailure extends Error {
  readonly code: string;
  readonly part: string | undefined;

  constructor({ code, message, part }: EngineErrorData) {
    super(message);
    this.name = "EngineFailure";
    this.code = code;
    this.part = part;
  }

  toData(): EngineErrorData {
    const { code, message, part } = this;
    return { code, message, ...(part === undefined ? {} : { part }) };
  }
}
