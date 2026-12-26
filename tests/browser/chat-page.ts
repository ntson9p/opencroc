import type { CallToolResult } from "@modelcontextprotocol/client";
import {
  AppBridge,
  type McpUiHostCapabilities,
  type McpUiHostContext,
  PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";

/** What the tests hand in, and what they are told. */
export interface Chat {
  readonly html: string;
  readonly capabilities: McpUiHostCapabilities;
  readonly context: McpUiHostContext;
  readonly input: Record<string, unknown>;
  readonly result: CallToolResult;
  /** There is no result. */
  readonly isCancelled: boolean;
}

declare global {
  interface Window {
    callTool(name: string, input: unknown): Promise<CallToolResult>;
    tell(kind: string, data: unknown): Promise<void>;
    show(chat: Chat): Promise<void>;
    bridge: AppBridge;
    /** Texts on the canvas. */
    written: Set<string>;
  }
}

/** What MCP Apps allows a view if it asks for nothing. */
const POLICY =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'";

/** A small chat app: it shows one view in a closed frame, with the official library. */
window.show = async ({ html, capabilities, context, input, result, isCancelled }) => {
  const frame = document.querySelector("iframe") as HTMLIFrameElement;
  const bridge = new AppBridge(null, { name: "chat", version: "1" }, capabilities, {
    hostContext: context,
  });
  window.bridge = bridge;
  bridge.oncalltool = ({ name, arguments: given }) => window.callTool(name, given);
  bridge.onopenlink = async ({ url }) => {
    await window.tell("link", url);
    return {};
  };
  bridge.onupdatemodelcontext = async ({ content }) => {
    const [first] = content ?? [];
    await window.tell("context", first?.type === "text" ? first.text : undefined);
    return {};
  };
  bridge.onsizechange = ({ height }) => {
    void window.tell("size", height);
    const isFixed = context.containerDimensions && "height" in context.containerDimensions;
    if (height !== undefined && !isFixed) frame.style.height = `${height}px`;
  };
  const { containerDimensions } = context;
  if (containerDimensions && "height" in containerDimensions) {
    frame.style.height = `${containerDimensions.height}px`;
  }
  const isReady = new Promise<void>((resolve) => {
    bridge.oninitialized = () => resolve();
  });
  // The view may speak as soon as it is there, so the bridge listens before.
  frame.srcdoc = "";
  await bridge.connect(
    new PostMessageTransport(frame.contentWindow as Window, frame.contentWindow as Window),
  );
  frame.srcdoc = html.replace(
    "<head>",
    `<head><meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
  );
  await isReady;
  await bridge.sendToolInput({ arguments: input });
  if (isCancelled) await bridge.sendToolCancelled({ reason: "The user has stopped it." });
  else await bridge.sendToolResult(result);
};
