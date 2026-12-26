import { parseArgs } from "node:util";

export interface Options {
  /** The only place for files. */
  readonly folder?: string | undefined;
  /** Where the app can be opened. */
  readonly app?: string | undefined;
  readonly help: boolean;
  readonly version: boolean;
}

export const help = (name: string) => `${name}: a virtual lab for AI agents (MCP server)

AI apps start this program themselves and talk to it through standard input and
output. Add it to the settings of your AI app, for example:

  { "command": "node", "args": ["server.js", "--folder", "/home/me/labs"] }

  --folder <path>   the only folder in which labs and pictures may be read and
                    written. Without it, files cannot be used
  --app <address>   where the app can be opened, for links to labs
  --help            show this text
  --version         show the version
`;

const KNOWN = {
  folder: { type: "string" },
  app: { type: "string" },
  help: { type: "boolean" },
  version: { type: "boolean" },
} as const;

const SEE = "Use --help to see all options.";

/** Reads what stands behind the name of the program. Throws in plain words. */
export function readOptions(args: readonly string[]): Options {
  // Not strict, because the messages of Node.js are for programmers.
  const { tokens } = parseArgs({ args: [...args], options: KNOWN, strict: false, tokens: true });
  const values = new Map<string, string>();
  for (const token of tokens) {
    if (token.kind === "option-terminator") continue;
    const given = token.kind === "option" ? token.rawName : token.value;
    const known =
      token.kind === "option" && Object.hasOwn(KNOWN, token.name) && given.startsWith("--")
        ? KNOWN[token.name as keyof typeof KNOWN]
        : undefined;
    if (token.kind !== "option" || !known) throw new Error(`"${given}" is not an option. ${SEE}`);
    if (values.has(token.name)) throw new Error(`${given} is given twice. ${SEE}`);
    const { value } = token;
    if (known.type === "boolean") {
      if (value !== undefined) throw new Error(`${given} takes no value. ${SEE}`);
    } else if (!value || (!token.inlineValue && value.startsWith("--"))) {
      throw new Error(`${given} needs a value. ${SEE}`);
    }
    values.set(token.name, value ?? "");
  }
  const app = values.get("app");
  if (app !== undefined && !(/^https?:\/\//.test(app) && URL.canParse(app))) {
    throw new Error(`"${app}" is not an address. It must begin with http:// or https://.`);
  }
  return {
    folder: values.get("folder"),
    app,
    help: values.has("help"),
    version: values.has("version"),
  };
}
