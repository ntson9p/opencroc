/** The version of MCP Apps that we speak. */
const VERSION = "2026-01-26";

export interface HostContext {
  readonly theme?: "light" | "dark";
  readonly locale?: string;
  readonly containerDimensions?: {
    readonly height?: number;
    readonly maxHeight?: number;
  };
}

export interface ToolResult {
  readonly isError?: boolean;
  readonly content?: readonly {
    readonly type: string;
    readonly text?: string;
    readonly data?: string;
    readonly mimeType?: string;
  }[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
}

export interface HostEvents {
  /** With what the agent has called the tool that this view belongs to. */
  onInput(input: Readonly<Record<string, unknown>>): void;
  onResult(result: ToolResult): void;
  /** There will be no result. */
  onCancel(): void;
  onContext(context: HostContext): void;
  /** The chat app will remove the view as soon as this is done. */
  onEnd(): Promise<void>;
}

type Data = Readonly<Record<string, unknown>>;

interface Message {
  readonly jsonrpc: "2.0";
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: Data;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

const METHOD_NOT_FOUND = -32601;

/**
 * Talks with the chat app that shows this view, through messages to the page around
 * it. The official library does the same, but is several times larger than our view.
 */
export class Host {
  readonly #events: HostEvents;
  readonly #waiting = new Map<number | string, (reply: Message) => void>();
  #last = 0;
  #capabilities: Data = {};

  constructor(events: HostEvents) {
    this.#events = events;
    window.addEventListener("message", ({ source, data }) => {
      if (source === window.parent && data?.jsonrpc === "2.0") void this.#receive(data as Message);
    });
  }

  /** Has to be the first message. */
  async begin(name: string, version: string): Promise<void> {
    const { hostCapabilities, hostContext } = (await this.#request("ui/initialize", {
      protocolVersion: VERSION,
      appInfo: { name, version },
      appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
    })) as { hostCapabilities?: Data; hostContext?: HostContext };
    this.#capabilities = hostCapabilities ?? {};
    this.#events.onContext(hostContext ?? {});
    this.#notify("ui/notifications/initialized", {});
  }

  can(capability: "serverTools" | "openLinks"): boolean {
    return this.#capabilities[capability] !== undefined;
  }

  callTool(name: string, input: Data): Promise<ToolResult> {
    return this.#request("tools/call", { name, arguments: input }) as Promise<ToolResult>;
  }

  openLink(url: string): Promise<unknown> {
    return this.#request("ui/open-link", { url });
  }

  /** What the agent will know in its next turn. Replaces what was told before. */
  tellAgent(text: string): void {
    // Chat apps may refuse. Then the agent finds out when it measures.
    this.#request("ui/update-model-context", { content: [{ type: "text", text }] }).catch(() => {});
  }

  tellSize(width: number, height: number): void {
    this.#notify("ui/notifications/size-changed", { width, height });
  }

  #post(message: Omit<Message, "jsonrpc">): void {
    // Nobody but the page around us can receive this, and we do not know its address.
    window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  }

  #notify(method: string, params: Data): void {
    this.#post({ method, params });
  }

  #request(method: string, params: Data): Promise<unknown> {
    this.#last += 1;
    const id = this.#last;
    this.#post({ id, method, params });
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, ({ result, error }) =>
        error ? reject(new Error(error.message)) : resolve(result),
      );
    });
  }

  async #receive({ id, method, params = {}, ...reply }: Message): Promise<void> {
    if (method === undefined) {
      if (id === undefined) return;
      this.#waiting.get(id)?.(reply);
      this.#waiting.delete(id);
      return;
    }
    switch (method) {
      case "ui/notifications/tool-input":
        this.#events.onInput((params.arguments ?? {}) as Data);
        break;
      case "ui/notifications/tool-result":
        this.#events.onResult(params as ToolResult);
        break;
      case "ui/notifications/tool-cancelled":
        this.#events.onCancel();
        break;
      case "ui/notifications/host-context-changed":
        this.#events.onContext(params as HostContext);
        break;
      case "ui/resource-teardown":
        await this.#events.onEnd();
        break;
      case "ping":
        break;
      default:
        if (id !== undefined) {
          const error = { code: METHOD_NOT_FOUND, message: `This view does not know ${method}.` };
          this.#post({ id, error });
        }
        return;
    }
    if (id !== undefined) this.#post({ id, result: {} });
  }
}
