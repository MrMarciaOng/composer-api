import { Hono } from "hono";
import { stream } from "hono/streaming";

import { resolveApiKey } from "../auth.js";
import type { Bridge } from "../cursor/bridge.js";
import { fromMetadata, WorkspaceValidationError } from "../cursor/workspace.js";
import { renderMessages } from "../openai/messages.js";
import { SSE_DONE, chunkJSON, sseLine } from "../openai/stream.js";
import {
  ChatCompletionRequestSchema,
  type ChatCompletionResponse,
  type OpenAIError,
} from "../openai/types.js";
import { chatCompletionId } from "../util/id.js";

export interface ChatCompletionsDeps {
  bridge: Bridge;
  defaultModel: string;
  envApiKey: string | undefined;
}

function errorBody(message: string, type: OpenAIError["error"]["type"], param?: string): OpenAIError {
  const err: OpenAIError = { error: { message, type } };
  if (param) err.error.param = param;
  return err;
}

export function buildChatCompletionsRoute(deps: ChatCompletionsDeps): Hono {
  const app = new Hono();

  app.post("/v1/chat/completions", async (c) => {
    const apiKey = resolveApiKey({
      authorizationHeader: c.req.header("Authorization") ?? null,
      envApiKey: deps.envApiKey,
    });
    if (!apiKey) {
      return c.json(
        errorBody("Missing API key. Provide via Authorization: Bearer <key> or CURSOR_API_KEY env.", "authentication_error"),
        401,
      );
    }

    const rawBody = await c.req.json().catch(() => null);
    if (rawBody === null) {
      return c.json(errorBody("Invalid JSON body", "invalid_request_error"), 400);
    }
    const parsed = ChatCompletionRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return c.json(
        errorBody(first?.message ?? "Invalid request", "invalid_request_error", first?.path.join(".")),
        400,
      );
    }
    const body = parsed.data;

    let workspace;
    try {
      workspace = fromMetadata(body.metadata?.cursor);
    } catch (e) {
      if (e instanceof WorkspaceValidationError) {
        return c.json(errorBody(e.message, "invalid_request_error", e.param), 400);
      }
      throw e;
    }

    const model = body.model ?? deps.defaultModel;
    const prompt = renderMessages(body.messages);
    const params = body.metadata?.cursor?.params;
    const mcpServers = body.metadata?.cursor?.mcp_servers;
    const id = chatCompletionId();

    if (body.tools && body.tools.length > 0) {
      console.warn("[composer-api] client-side `tools` are not supported in v1; ignoring.");
    }

    if (!body.stream) {
      try {
        const result = await deps.bridge.run({
          apiKey,
          model,
          params,
          prompt,
          workspace,
          ...(mcpServers ? { mcpServers } : {}),
        });
        const response: ChatCompletionResponse = {
          id,
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: result.text },
              finish_reason: result.finishReason,
            },
          ],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        };
        return c.json(response);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return c.json(errorBody(message, "cursor_sdk_error"), 502);
      }
    }

    return stream(c, async (sse) => {
      c.header("Content-Type", "text/event-stream");
      c.header("Cache-Control", "no-cache");
      c.header("Connection", "keep-alive");

      await sse.write(sseLine(chunkJSON(id, model, "", null, true)));

      try {
        const handle = await deps.bridge.stream({
          apiKey,
          model,
          params,
          prompt,
          workspace,
          ...(mcpServers ? { mcpServers } : {}),
        });
        const { finishReason } = await handle.forEach(async (delta) => {
          await sse.write(sseLine(chunkJSON(id, model, delta, null)));
        });
        await sse.write(sseLine(chunkJSON(id, model, null, finishReason)));
        await sse.write(SSE_DONE);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        await sse.write(`data: ${JSON.stringify(errorBody(message, "cursor_sdk_error"))}\n\n`);
        await sse.write(SSE_DONE);
      }
    });
  });

  return app;
}
