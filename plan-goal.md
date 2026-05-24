# Composer 2.5 → OpenAI-Compatible API

## Context

You want to use Cursor's `composer-2.5` model as if it were a normal LLM behind an OpenAI-compatible HTTP endpoint, so any OpenAI SDK client can talk to it by changing only `baseURL`, `apiKey`, and `model`.

**About the API key / subscription:** Cursor doesn't bill the SDK separately. You generate a Cursor API key at *Dashboard → Integrations → API Keys*; that key is tied to your Cursor account and its subscription — so calls made via `@cursor/sdk` consume your subscription's model access (including `composer-2.5`). The wrapper passes that key through to the SDK.

**Key constraint:** The Cursor SDK is fundamentally *agentic*. Every call creates an Agent that can run tools (filesystem, shell, MCP). There is no pure "chat completions" endpoint underneath. We work around this by sandboxing the agent in an empty temp workspace by default, and letting callers opt into a real workspace per request.

**What v1 supports vs. doesn't:**
- ✅ Plain chat use (system + user/assistant turns → text response)
- ✅ Streaming SSE
- ✅ Per-request workspace choice (sandbox / local cwd / cloud repo)
- ✅ Pure text-in/text-out by default: sandbox workspace forces Cursor `mode: "plan"`, so the agent can't write files or run shell commands. The model can *suggest* file content in its text response, but won't perform any real side effects.
- ✅ Cursor agent doing its own file edits server-side **when explicitly pointed at a real cwd** (`workspace: "local"`) — opt-in, not the default
- ✅ Server-side MCP servers passed through `metadata.cursor.mcp_servers`
- ❌ **Client-side OpenAI tool calling** (the `tools: [...]` + `tool_calls` round-trip). This means **OpenCode, Aider, Cline, Continue's agent mode, etc. will not work properly** as v1 clients — they drive edits via client-side tools, which v1 ignores. Their requests will succeed but return text-only responses, so file edits won't propagate back to the CLI. Designing a proper `tools` ↔ MCP bridge with `Agent.resume()` is v2.

The repo `/Users/marciaong/Documents/source-code/personal/composer-api` is currently empty (only `.git`), so this is a greenfield TypeScript project.

---

## Stack

- **Runtime:** Node.js 20+, TypeScript
- **Framework:** [Hono](https://hono.dev) — small, first-class TypeScript types, native SSE streaming, ~zero overhead
- **Core dep:** `@cursor/sdk`
- **Dev tooling:** `tsx` for dev, `tsup` for build, `zod` for request validation
- **No persistence in v1** — every request is independent

---

## Project layout

```
composer-api/
├── package.json
├── tsconfig.json
├── .env.example                  # CURSOR_API_KEY, PORT, DEFAULT_MODEL
├── .gitignore
├── README.md
└── src/
    ├── server.ts                 # Hono app + entry point
    ├── config.ts                 # env loading + defaults
    ├── auth.ts                   # resolves Cursor key (header → env)
    ├── routes/
    │   ├── chat-completions.ts   # POST /v1/chat/completions
    │   └── models.ts             # GET /v1/models
    ├── cursor/
    │   ├── bridge.ts             # builds Agent, runs prompt, returns events
    │   └── workspace.ts          # sandbox vs local vs cloud cwd resolution
    ├── openai/
    │   ├── types.ts              # OpenAI request/response/SSE types (zod)
    │   ├── messages.ts           # OpenAI messages[] → Cursor prompt text
    │   └── stream.ts             # Cursor events → OpenAI SSE chunks
    └── util/
        └── id.ts                 # chatcmpl-<nanoid>
```

---

## Endpoints

### `POST /v1/chat/completions`

Accepts a standard OpenAI Chat Completions request. Cursor-specific knobs go under `metadata.cursor` (preserves drop-in compatibility — unknown fields are tolerated by OpenAI SDKs).

```jsonc
{
  "model": "composer-2.5",            // optional; defaults to DEFAULT_MODEL env
  "messages": [
    { "role": "system",    "content": "You are concise." },
    { "role": "user",      "content": "What does this repo do?" }
  ],
  "stream": true,

  // Silently ignored (kept for SDK compatibility):
  "temperature": 0.7, "max_tokens": 1024, "top_p": 1, ...

  // Cursor-specific (all optional):
  "metadata": {
    "cursor": {
      "params":   [{ "id": "thinking", "value": "high" }],
      "workspace": "sandbox" | "local" | "cloud",   // default: "sandbox"
      "cwd":       "/abs/path",                      // when workspace="local"
      "repo":      "https://github.com/org/repo",    // when workspace="cloud"
      "starting_ref": "main",
      "mcp_servers": { "...": { ... } },
      "mode": "agent" | "plan"
    }
  }
}
```

**Response (non-streaming):**

```jsonc
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "created": 1716600000,
  "model": "composer-2.5",
  "choices": [{
    "index": 0,
    "message": { "role": "assistant", "content": "..." },
    "finish_reason": "stop"
  }],
  "usage": { "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0 }
  // usage zeros: SDK doesn't expose token counts
}
```

**Response (streaming):** SSE stream of `chat.completion.chunk` events, terminated by `data: [DONE]`.

### `GET /v1/models`

Returns Cursor's available models via `Cursor.models.list()` in OpenAI's models-list shape:

```jsonc
{
  "object": "list",
  "data": [
    { "id": "composer-2.5", "object": "model", "owned_by": "cursor", "created": 0 }
  ]
}
```

---

## Implementation details

### Auth (`src/auth.ts`)

Resolve in order, first non-empty wins:
1. `Authorization: Bearer <key>` header (strip prefix)
2. `process.env.CURSOR_API_KEY`

Return 401 if neither present. This satisfies both single-tenant (set env var, clients send anything) and multi-tenant (clients send their own key).

### Message rendering (`src/openai/messages.ts`)

Cursor SDK's `agent.send()` takes a single text string, not a messages array. Render the OpenAI `messages[]` as a labelled transcript:

```
[System]
You are concise.

[User]
What does this repo do?

[Assistant]
...

[User]
And the tests?
```

System messages become a `[System]` block at the top. Images on the final user message are passed through to the SDK's `SDKUserMessage.images` field (base64 or URL).

This is lossy vs. true chat-completions semantics, but it's the cleanest mapping given that the SDK doesn't expose a multi-turn `messages` parameter. Use `Agent.prompt()` (one-shot) per request — no agent state is reused across HTTP calls.

### Workspace resolution (`src/cursor/workspace.ts`)

Returns `{ local?: {...}, cloud?: {...}, mode: "agent" | "plan" }` for `Agent.create()` based on `metadata.cursor.workspace`:

- **`"sandbox"`** (default): `mkdtempSync()` an empty dir under `os.tmpdir()`, return `{ local: { cwd }, mode: "plan" }`. Clean it up in a `finally` block after the run finishes. **`mode: "plan"` is forced here** so the agent provably won't run write/shell tools — guarantees pure text-in/text-out chat behavior. Caller can override by explicitly setting `metadata.cursor.mode: "agent"`.
- **`"local"`**: requires `metadata.cursor.cwd` (absolute path); return `{ local: { cwd }, mode: "agent" }`. Validate the path exists and is a directory; reject with 400 otherwise. Defaults to `agent` mode because if you gave it a real cwd, you presumably want it to act. Override with `metadata.cursor.mode: "plan"` for explore-only.
- **`"cloud"`**: requires `metadata.cursor.repo`; return `{ cloud: { repos: [{ url, startingRef }] } , mode: "agent" }`.

Effective mode precedence: explicit `metadata.cursor.mode` > workspace-derived default.

### Cursor bridge (`src/cursor/bridge.ts`)

```ts
async function runCompletion(req: {
  apiKey: string;
  model: string;
  params?: ModelParameterValue[];
  prompt: SDKUserMessage;
  workspace: WorkspaceOptions;
  mode?: "agent" | "plan";
  mcpServers?: Record<string, McpServerConfig>;
  stream: boolean;
}): Promise<RunResult | AsyncIterable<SDKMessage>>
```

- Builds `AgentOptions` from inputs
- For `stream: false` → `await Agent.prompt(prompt, opts)` → return `RunResult`
- For `stream: true` → `Agent.create(opts)` then `agent.send(prompt)` → return `run.stream()`
- Always cleans up the sandbox tempdir in `finally`

### SSE translation (`src/openai/stream.ts`)

Consume the Cursor event stream; for each `SDKAssistantMessage` event, walk `message.content`. For each `TextBlock`, emit:

```
data: {"id":"chatcmpl-...","object":"chat.completion.chunk","created":...,"model":"composer-2.5","choices":[{"index":0,"delta":{"content":"<chunk>"},"finish_reason":null}]}
```

The SDK emits whole assistant messages, not token-by-token deltas — to get true incremental streaming we'd need `onDelta({ update: { type: "text-delta", text } })` callbacks instead of `run.stream()`. Use `onDelta` for streaming requests; push deltas into an async queue that the SSE writer drains.

On run finish:
```
data: {"id":"...","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}
data: [DONE]
```

On error:
```
data: {"error":{"message":"...","type":"cursor_sdk_error"}}
data: [DONE]
```

`tool_call` events in the stream: ignored in v1 (see below).

### Tool / function calling

Two flavors here, and they map differently:

1. **Server-side MCP servers** (Cursor's native model): pass `metadata.cursor.mcp_servers` straight through to `AgentOptions.mcpServers`. The agent uses them internally; the client doesn't see individual calls. ✅ Implemented in v1.

2. **Client-side OpenAI `tools` / function calling** (the standard `tools: [...]` + `tool_calls` round-trip): this requires bridging into an in-process MCP server that proxies calls back to the HTTP client and pausing the agent until the client returns a `tool` message. It's stateful, complex, and not a clean fit for one-shot `Agent.prompt()`. Mark this **out of scope for v1**; the request schema accepts `tools` but logs a warning and ignores it. We'll design v2 around `Agent.resume()` + a session ID once the v1 shape is validated.

### Unsupported params

`temperature`, `max_tokens`, `top_p`, `presence_penalty`, `frequency_penalty`, `n`, `logprobs`, `seed`: accepted in the request body (zod `.passthrough()`) and silently dropped.

### Configuration (`src/config.ts` + `.env.example`)

```env
CURSOR_API_KEY=        # optional if clients always send Authorization header
PORT=3000
HOST=127.0.0.1
DEFAULT_MODEL=composer-2.5
DEFAULT_WORKSPACE=sandbox
LOG_LEVEL=info
```

### `.gitignore`

```
node_modules/
dist/
.env
.env.local
*.log
.DS_Store
```

`.env` is gitignored; only `.env.example` is checked in.

---

## Open scope notes

- **Token usage:** the SDK doesn't expose token counts, so `usage` fields are zeros. Could add an approximation later via tiktoken on the rendered prompt + result.
- **Cancellation:** if the HTTP client disconnects mid-stream, abort the run via `run.cancel()` (the SDK exposes this).
- **Per-request agent reuse:** v1 is stateless one-shot. Multi-turn with persistent agents (via `Agent.resume()`) is the path to real client-side tool calling — left for v2.

---

## Test plan

Vitest, with one recorded integration test gated behind `INTEGRATION=1` (so it only hits the real Cursor API when explicitly enabled). Each test below targets one of the modes the plan supports.

| # | Mode under test | Type | What it asserts |
|---|---|---|---|
| 1 | Workspace = `sandbox` (default) | unit | `resolveWorkspace({})` returns `{ local: { cwd: <tempdir> }, mode: "plan" }`. The tempdir exists, is empty, and is `os.tmpdir()`-rooted. After the run completes (mocked Cursor bridge), the tempdir is removed. |
| 2 | Conversation mode override: `sandbox` + explicit `agent` | unit | `resolveWorkspace({ workspace: "sandbox", mode: "agent" })` returns `mode: "agent"`. Verifies explicit `metadata.cursor.mode` beats workspace-derived default. |
| 3 | Workspace = `local` happy path | unit | `resolveWorkspace({ workspace: "local", cwd: <existing dir> })` returns `{ local: { cwd }, mode: "agent" }`. Passing `mode: "plan"` flips it back. |
| 4 | Workspace = `local` missing `cwd` (validation) | unit | POST `/v1/chat/completions` with `{ workspace: "local" }` and no `cwd` → 400 with an OpenAI-shaped error body (`{ error: { message, type: "invalid_request_error", param: "metadata.cursor.cwd" } }`). Also covers `cwd` pointing at a non-existent path → 400. |
| 5 | Workspace = `cloud` | unit | `resolveWorkspace({ workspace: "cloud", repo: "https://github.com/x/y", starting_ref: "main" })` returns `{ cloud: { repos: [{ url: "https://github.com/x/y", startingRef: "main" }] }, mode: "agent" }`. Missing `repo` → 400. |
| 6 | Stream = `false` (non-streaming) | unit | Mock the bridge to return a `RunResult` with `result: "hi"`. Handler emits a single JSON body: `object: "chat.completion"`, `choices[0].message.content === "hi"`, `choices[0].finish_reason === "stop"`, `id` starts with `"chatcmpl-"`. `Content-Type: application/json`. |
| 7 | Stream = `true` (SSE) | unit | Mock the bridge's `onDelta` to emit two text-delta updates then finish. Handler writes `Content-Type: text/event-stream`, at least two `data: {...chat.completion.chunk...}` lines whose `choices[0].delta.content` concatenates to the full text, a final chunk with `choices[0].finish_reason === "stop"` and empty `delta`, then `data: [DONE]\n\n`. |
| 8 | Auth mode: header overrides env, end-to-end | **integration** (gated by `INTEGRATION=1` and a real `CURSOR_API_KEY`) | With `process.env.CURSOR_API_KEY = "wrong"` and `Authorization: Bearer <real key>`, send `{ messages: [{ role: "user", content: "Reply with exactly the word OK." }] }`. Expect 200, `choices[0].message.content` contains "OK". Also asserts the wrapper did not 401 (which would mean the header was ignored). Skipped when `INTEGRATION` is not set. |

**Test fixtures / harnesses:**
- A small `mockCursorBridge.ts` returns canned `RunResult` / async-iterable of `SDKMessage` events so tests 1–7 don't touch the network.
- Tests 1, 3, 5 call `resolveWorkspace` directly (pure function).
- Tests 4, 6, 7 use `app.fetch(new Request(...))` (Hono's test pattern) so we exercise the real route handler.
- Test 8 uses the same `app.fetch` flow but with the real bridge.

---

## Verification

1. `pnpm install`
2. Copy `.env.example` → `.env`, set `CURSOR_API_KEY`
3. `pnpm dev` — should boot Hono on `127.0.0.1:3000`
4. Smoke tests with curl:
   ```sh
   # non-streaming
   curl -s -X POST localhost:3000/v1/chat/completions \
     -H 'Content-Type: application/json' \
     -d '{"messages":[{"role":"user","content":"Say hi in one word."}]}' | jq

   # streaming
   curl -N -X POST localhost:3000/v1/chat/completions \
     -H 'Content-Type: application/json' \
     -d '{"stream":true,"messages":[{"role":"user","content":"Count to 5."}]}'

   # models list
   curl -s localhost:3000/v1/models | jq
   ```
5. Drop-in test with the OpenAI Node SDK:
   ```ts
   import OpenAI from "openai";
   const client = new OpenAI({
     baseURL: "http://localhost:3000/v1",
     apiKey: "anything-or-your-cursor-key",
   });
   const r = await client.chat.completions.create({
     model: "composer-2.5",
     messages: [{ role: "user", content: "hello" }],
   });
   console.log(r.choices[0].message.content);
   ```
6. Drop-in test from Python OpenAI SDK with the same `base_url` to confirm cross-language compat.
7. Local-workspace test: pass `metadata.cursor.workspace: "local"` + `cwd` pointing at this repo and ask "what files are in src/" — should list the project tree.
8. Reasoning-effort test: include `metadata.cursor.params: [{"id":"thinking","value":"high"}]` and verify in logs that the param reaches the SDK.
