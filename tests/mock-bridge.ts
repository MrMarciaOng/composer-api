import type {
  Bridge,
  BridgeRunInput,
  NonStreamingResult,
  StreamingHandle,
} from "../src/cursor/bridge.js";

export interface MockBridgeOptions {
  runResult?: NonStreamingResult;
  streamDeltas?: string[];
  finishReason?: "stop" | "length" | "content_filter";
}

export interface MockBridge extends Bridge {
  calls: BridgeRunInput[];
}

export function createMockBridge(opts: MockBridgeOptions = {}): MockBridge {
  const calls: BridgeRunInput[] = [];
  return {
    calls,
    async run(input) {
      calls.push(input);
      return opts.runResult ?? { text: "hi", finishReason: "stop" };
    },
    async stream(input): Promise<StreamingHandle> {
      calls.push(input);
      const deltas = opts.streamDeltas ?? ["Hel", "lo"];
      const finishReason = opts.finishReason ?? "stop";
      return {
        async forEach(onDelta) {
          for (const d of deltas) await onDelta(d);
          return { finishReason };
        },
      };
    },
  };
}
