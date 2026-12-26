import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface ToolTrace {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  ms: number;
}

export class TwiggyMcpClient {
  private client: Client | null = null;
  private transport: StreamableHTTPClientTransport | null = null;
  traces: ToolTrace[] = [];

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  async connect(): Promise<void> {
    this.client = new Client({ name: "twiggy-genie", version: "1.0.0" });
    this.transport = new StreamableHTTPClientTransport(new URL("/mcp", this.baseUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.token}`,
        },
      },
    });
    await this.client.connect(this.transport);
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<{ data: any; isError: boolean }> {
    if (!this.client) await this.connect();
    const started = Date.now();
    const result = await this.client!.callTool({ name, arguments: args });
    const structured = (result as { structuredContent?: unknown }).structuredContent;
    const text = Array.isArray(result.content)
      ? result.content
          .filter((part): part is { type: "text"; text: string } => part.type === "text")
          .map((part) => part.text)
          .join("\n")
      : "";
    let data: unknown = structured ?? text;
    if (!structured && text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { text };
      }
    }
    const isError = Boolean(result.isError);
    this.traces.push({ name, args, result: data, isError, ms: Date.now() - started });
    return { data, isError };
  }

  async close(): Promise<void> {
    await this.transport?.close();
    this.client = null;
    this.transport = null;
  }
}
