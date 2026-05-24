import type { RenderedPrompt } from "../openai/messages.js";
import type { ResolvedWorkspace } from "./workspace.js";

export interface ModelParam {
  id: string;
  value: string;
}

export interface BridgeRunInput {
  apiKey: string;
  model: string;
  params?: ModelParam[];
  prompt: RenderedPrompt;
  workspace: ResolvedWorkspace;
  mcpServers?: Record<string, unknown>;
}

export interface NonStreamingResult {
  text: string;
  finishReason: "stop" | "length" | "content_filter";
}

export interface StreamingHandle {
  /**
   * Emits incremental text deltas. Resolves when the run finishes; rejects on error.
   * The bridge guarantees finishReason is reported via the resolved value.
   */
  forEach(onDelta: (delta: string) => void): Promise<{ finishReason: "stop" | "length" | "content_filter" }>;
}

export interface Bridge {
  run(input: BridgeRunInput): Promise<NonStreamingResult>;
  stream(input: BridgeRunInput): Promise<StreamingHandle>;
}

/**
 * Real bridge that defers loading @cursor/sdk until first use. This keeps the
 * module importable in test environments that don't have @cursor/sdk installed
 * (the unit tests inject a mock instead).
 */
export class CursorSdkBridge implements Bridge {
  private sdkPromise: Promise<typeof import("@cursor/sdk")> | null = null;

  private loadSdk(): Promise<typeof import("@cursor/sdk")> {
    this.sdkPromise ??= import("@cursor/sdk");
    return this.sdkPromise;
  }

  private buildAgentOptions(input: BridgeRunInput): Record<string, unknown> {
    const opts: Record<string, unknown> = {
      apiKey: input.apiKey,
      model: { id: input.model, ...(input.params ? { params: input.params } : {}) },
      mode: input.workspace.mode,
    };
    if (input.workspace.local) opts.local = input.workspace.local;
    if (input.workspace.cloud) opts.cloud = input.workspace.cloud;
    if (input.mcpServers) opts.mcpServers = input.mcpServers;
    return opts;
  }

  private buildUserMessage(input: BridgeRunInput): unknown {
    const msg: Record<string, unknown> = { text: input.prompt.text };
    if (input.prompt.images.length > 0) msg.images = input.prompt.images;
    return msg;
  }

  async run(input: BridgeRunInput): Promise<NonStreamingResult> {
    const sdk = await this.loadSdk();
    const opts = this.buildAgentOptions(input);
    const message = this.buildUserMessage(input);
    try {
      const result: unknown = await (sdk as unknown as { Agent: { prompt: (m: unknown, o: unknown) => Promise<unknown> } })
        .Agent.prompt(message, opts);
      const r = result as { result?: string; status?: string };
      return {
        text: r.result ?? "",
        finishReason: r.status === "finished" ? "stop" : "stop",
      };
    } finally {
      input.workspace.cleanup();
    }
  }

  async stream(input: BridgeRunInput): Promise<StreamingHandle> {
    const sdk = await this.loadSdk();
    const opts = this.buildAgentOptions(input);
    const message = this.buildUserMessage(input);
    const cleanup = input.workspace.cleanup;
    return {
      async forEach(onDelta) {
        try {
          const agent: any = await (sdk as any).Agent.create(opts);
          const deltas: string[] = [];
          let resolveDone: (v: { finishReason: "stop" | "length" | "content_filter" }) => void;
          let rejectDone: (e: unknown) => void;
          const done = new Promise<{ finishReason: "stop" | "length" | "content_filter" }>((res, rej) => {
            resolveDone = res;
            rejectDone = rej;
          });
          const run = await agent.send(message, {
            onDelta: ({ update }: { update: { type: string; text?: string } }) => {
              if (update.type === "text-delta" && update.text) {
                deltas.push(update.text);
                onDelta(update.text);
              }
            },
          });
          run.wait()
            .then((r: { status?: string }) => {
              resolveDone({ finishReason: r.status === "finished" ? "stop" : "stop" });
            })
            .catch(rejectDone!);
          return await done;
        } finally {
          cleanup();
        }
      },
    };
  }
}
