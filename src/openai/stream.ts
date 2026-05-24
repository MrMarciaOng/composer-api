import type { ChatCompletionChunk } from "./types.js";

export function chunkJSON(id: string, model: string, content: string | null, finishReason: ChatCompletionChunk["choices"][0]["finish_reason"], includeRole = false): string {
  const delta: ChatCompletionChunk["choices"][0]["delta"] = {};
  if (includeRole) delta.role = "assistant";
  if (content !== null) delta.content = content;
  const chunk: ChatCompletionChunk = {
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
  return JSON.stringify(chunk);
}

export function sseLine(json: string): string {
  return `data: ${json}\n\n`;
}

export const SSE_DONE = "data: [DONE]\n\n";
