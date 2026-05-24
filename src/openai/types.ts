import { z } from "zod";

const ImageUrlSchema = z.object({
  url: z.string(),
  detail: z.enum(["auto", "low", "high"]).optional(),
});

const ContentPartSchema = z.union([
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("image_url"), image_url: ImageUrlSchema }),
]);

const MessageContentSchema = z.union([z.string(), z.array(ContentPartSchema)]);

const SystemMessageSchema = z.object({
  role: z.literal("system"),
  content: MessageContentSchema,
  name: z.string().optional(),
});
const UserMessageSchema = z.object({
  role: z.literal("user"),
  content: MessageContentSchema,
  name: z.string().optional(),
});
const AssistantMessageSchema = z.object({
  role: z.literal("assistant"),
  content: MessageContentSchema.nullable().optional(),
  name: z.string().optional(),
  tool_calls: z.array(z.unknown()).optional(),
});
const ToolMessageSchema = z.object({
  role: z.literal("tool"),
  content: MessageContentSchema,
  tool_call_id: z.string(),
});

export const ChatMessageSchema = z.union([
  SystemMessageSchema,
  UserMessageSchema,
  AssistantMessageSchema,
  ToolMessageSchema,
]);

export const CursorParamSchema = z.object({
  id: z.string(),
  value: z.string(),
});

export const CursorMetadataSchema = z
  .object({
    params: z.array(CursorParamSchema).optional(),
    workspace: z.enum(["sandbox", "local", "cloud"]).optional(),
    cwd: z.string().optional(),
    repo: z.string().optional(),
    starting_ref: z.string().optional(),
    mcp_servers: z.record(z.unknown()).optional(),
    mode: z.enum(["agent", "plan"]).optional(),
  })
  .strict();

export const ChatCompletionRequestSchema = z
  .object({
    model: z.string().optional(),
    messages: z.array(ChatMessageSchema).min(1),
    stream: z.boolean().optional().default(false),
    metadata: z
      .object({
        cursor: CursorMetadataSchema.optional(),
      })
      .passthrough()
      .optional(),
    tools: z.array(z.unknown()).optional(),
  })
  .passthrough();

export type ChatCompletionRequest = z.infer<typeof ChatCompletionRequestSchema>;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type CursorMetadata = z.infer<typeof CursorMetadataSchema>;

export interface ChatCompletionResponse {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: Array<{
    index: 0;
    message: { role: "assistant"; content: string };
    finish_reason: "stop" | "length" | "content_filter" | null;
  }>;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

export interface ChatCompletionChunk {
  id: string;
  object: "chat.completion.chunk";
  created: number;
  model: string;
  choices: Array<{
    index: 0;
    delta: { role?: "assistant"; content?: string };
    finish_reason: "stop" | "length" | "content_filter" | null;
  }>;
}

export interface OpenAIError {
  error: {
    message: string;
    type: "invalid_request_error" | "authentication_error" | "cursor_sdk_error" | "server_error";
    param?: string;
    code?: string;
  };
}
