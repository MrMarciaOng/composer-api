# composer-api

OpenAI-compatible HTTP wrapper around Cursor's `composer-2.5` model via [`@cursor/sdk`](https://cursor.com/docs/sdk/typescript).

Point any OpenAI SDK client at `http://localhost:3000/v1` with your Cursor API key and use composer-2.5 like a normal LLM. Calls are billed against your Cursor subscription.

## Quick start

```sh
pnpm install
cp .env.example .env       # set CURSOR_API_KEY (or send it as a header)
pnpm dev                   # boots on 127.0.0.1:3000
```

> **Note:** `@cursor/sdk` depends on a native `sqlite3` module. pnpm blocks build scripts by default, so install needs `pnpm.onlyBuiltDependencies` to include `sqlite3` and `esbuild` (already configured in `package.json`). If you see "Could not locate the bindings file" at runtime, re-run `pnpm install` to trigger the postinstall builds.

## Try it

### curl

```sh
# non-streaming chat (uses the API key from .env)
curl -s -X POST http://127.0.0.1:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Which model are you?"}]}' | jq

# streaming
curl -N -X POST http://127.0.0.1:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"stream":true,"messages":[{"role":"user","content":"Count 1 to 5."}]}'

# models list
curl -s http://127.0.0.1:3000/v1/models | jq

# health
curl -s http://127.0.0.1:3000/health
```

### OpenAI SDK (drop-in)

See [`test-client.mjs`](./test-client.mjs):

```ts
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://localhost:3000/v1",
  apiKey: process.env.CURSOR_API_KEY,
});

const r = await client.chat.completions.create({
  model: "composer-2.5",
  messages: [{ role: "user", content: "Hello which model and version are you?" }],
});
console.log(r.choices[0].message.content);
```

```sh
pnpm test:client                                  # loads .env automatically
# or
CURSOR_API_KEY=cur_... node test-client.mjs       # explicit env var
```

## Authentication

The server resolves the Cursor API key with this precedence:
1. `Authorization: Bearer <key>` request header
2. `CURSOR_API_KEY` environment variable (loaded from `.env`)

If neither is set, the server responds `401`.

## Modes

Cursor's SDK is fundamentally agentic — every call creates an Agent that can run tools. The wrapper exposes three workspace modes via `metadata.cursor.workspace`:

| Workspace | Default conversation mode | What the agent can do |
|---|---|---|
| `sandbox` (default) | `plan` | Pure text-in/text-out. Agent runs in a disposable tempdir and can't write/exec anything real. |
| `local` (requires `cwd`) | `agent` | Agent has read/write/exec access to the given `cwd`. Composer 2.5 can actually edit your files. |
| `cloud` (requires `repo`) | `agent` | Runs in Cursor's cloud against a GitHub repo, can create PRs. |

Override the conversation mode explicitly with `metadata.cursor.mode: "agent" | "plan"`.

Example — let the agent edit a real project:
```sh
curl -s -X POST http://127.0.0.1:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "messages":[{"role":"user","content":"List files in src/"}],
    "metadata":{"cursor":{"workspace":"local","cwd":"/abs/path/to/repo"}}
  }' | jq
```

Other Cursor-specific knobs (all under `metadata.cursor`):
- `params`: e.g. `[{"id":"thinking","value":"high"}]` for reasoning effort
- `mcp_servers`: pass-through to `AgentOptions.mcpServers`
- `starting_ref`: branch to start cloud agents from

## Scope

**Supported:**
- OpenAI `chat.completions` (streaming + non-streaming)
- `GET /v1/models`
- Multi-turn `messages` rendered as a transcript
- Image inputs via `image_url` content parts
- Server-side MCP servers

**Not yet supported:**
- Client-side OpenAI tool/function calling (`tools` + `tool_calls` round-trip). This means **OpenCode, Aider, Cline, Continue's agent mode, etc. won't work** as v1 clients — they need client-side tool calls. v2 will bridge OpenAI `tools` into an in-process MCP server with `Agent.resume()`.
- Token usage counting (the SDK doesn't expose token counts; `usage` fields are zeros).

See [`plan-goal.md`](./plan-goal.md) for the full design.

## Tests

```sh
pnpm test                  # 13 unit tests, no network
INTEGRATION=1 pnpm test    # also runs the integration test (needs CURSOR_API_KEY)
pnpm typecheck             # tsc --noEmit
```

The 8 plan-spec tests cover each supported mode (sandbox / sandbox+agent / local / local-validation / cloud / non-streaming / streaming / auth precedence end-to-end).

## Project layout

```
src/
├── server.ts                 # Hono app + entry
├── config.ts                 # env loading
├── auth.ts                   # API key resolution
├── routes/
│   ├── chat-completions.ts   # POST /v1/chat/completions
│   └── models.ts             # GET /v1/models
├── cursor/
│   ├── workspace.ts          # sandbox / local / cloud resolver
│   └── bridge.ts             # @cursor/sdk Agent.create + Agent.prompt
├── openai/
│   ├── types.ts              # zod schemas + response types
│   ├── messages.ts           # messages[] → Cursor prompt text
│   └── stream.ts             # SSE chunk emitter
└── util/id.ts                # chatcmpl-<nanoid>
```
