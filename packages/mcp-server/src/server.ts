import {
  type CallToolResult,
  CLIENT_CAPABILITIES_META_KEY,
  type ClientCapabilities,
  ResourceNotFoundError,
  Server,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import type { Reply, Tools } from "./tools.ts";

/** A page that chat apps can show next to the reply of `draw_lab`. */
export interface LiveView {
  readonly name: string;
  /** A complete page that loads nothing else. */
  html(): Promise<string>;
}

export interface ServerOptions {
  readonly tools: Tools;
  readonly name: string;
  readonly version: string;
  readonly view?: LiveView | undefined;
  readonly onError?: (error: unknown) => void;
}

/** See https://modelcontextprotocol.io/extensions/apps/overview */
const VIEWS = "io.modelcontextprotocol/ui";
const VIEW_TYPE = "text/html;profile=mcp-app";
const VIEW_ADDRESS = "ui://lab/live.html";

/** Labs can have 20 MB, and more as JSON inside of a message. */
const MOST_BYTES = 64 * 1024 * 1024;
/** Tools stay the same as long as the program runs. */
const LASTING = { ttlMs: 3_600_000, cacheScope: "private" } as const;

const INSTRUCTIONS = [
  "A laboratory for school physics: build electric circuits, let them run, and measure them.",
  "Usual way: find_parts for the types and connection points, create_lab, then edit_lab with all parts and wires in one call. Read the warnings in its reply: they say what is not connected or impossible. Then measure, run_lab or sweep. draw_lab shows the result.",
  "Take every number from the tools. Do not calculate results yourself, except to compare them with theory, and say which is which.",
].join("\n");

/** What this chat app can do. New versions of the protocol say it with each request. */
function showsViews(server: Server, { mcpReq }: ServerContext): boolean {
  const envelope = mcpReq.envelope as Record<string, unknown> | undefined;
  const own = envelope?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;
  const capabilities = own ?? server.getClientCapabilities();
  const support = capabilities?.extensions?.[VIEWS] as { mimeTypes?: unknown } | undefined;
  return Array.isArray(support?.mimeTypes) && support.mimeTypes.includes(VIEW_TYPE);
}

function resultOf({ isError, text, data, picture }: Reply): CallToolResult {
  return {
    content: [
      { type: "text", text },
      ...(picture
        ? [
            {
              type: "image" as const,
              data: Buffer.from(picture).toString("base64"),
              mimeType: "image/png",
            },
          ]
        : []),
    ],
    ...(data ? { structuredContent: data } : {}),
    ...(isError ? { isError } : {}),
  };
}

/** One connection to an AI app. It only translates: everything else is in the tools. */
export function createServer({ tools, name, version, view, onError }: ServerOptions): Server {
  const server = new Server(
    { name, version },
    {
      capabilities: {
        tools: {},
        ...(view ? { resources: {}, extensions: { [VIEWS]: {} } } : {}),
      },
      instructions: INSTRUCTIONS,
      cacheHints: { "tools/list": LASTING, "resources/list": LASTING, "resources/read": LASTING },
    },
  );
  if (onError) server.onerror = onError;

  server.setRequestHandler("tools/list", (_, context) => {
    const withView = view !== undefined && showsViews(server, context);
    return {
      tools: tools.list({ views: withView }).map(({ use, inputSchema, ...tool }) => ({
        ...tool,
        inputSchema: inputSchema as { type: "object" },
        ...(withView && use === "draws" ? { _meta: { ui: { resourceUri: VIEW_ADDRESS } } } : {}),
        ...(use === "view" ? { _meta: { ui: { visibility: ["app"] } } } : {}),
      })),
    };
  });

  server.setRequestHandler("tools/call", async ({ params }, { mcpReq }) => {
    const reply = await tools.call(params.name, params.arguments, mcpReq.signal);
    return server.projectCallToolResult(resultOf(reply), undefined);
  });

  if (view) {
    const about = { uri: VIEW_ADDRESS, name: view.name, mimeType: VIEW_TYPE };
    server.setRequestHandler("resources/list", () => ({ resources: [about] }));
    server.setRequestHandler("resources/read", async ({ params }) => {
      if (params.uri !== VIEW_ADDRESS) {
        throw new ResourceNotFoundError(params.uri);
      }
      return {
        contents: [
          { ...about, text: await view.html(), _meta: { ui: { csp: {}, prefersBorder: true } } },
        ],
      };
    });
  }
  return server;
}

/** Talks through standard input and output, until the input ends. */
export function serve(options: ServerOptions): void {
  const transport = new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: MOST_BYTES,
  });
  serveStdio(() => createServer(options), {
    transport,
    ...(options.onError ? { onerror: options.onError } : {}),
  });
}
