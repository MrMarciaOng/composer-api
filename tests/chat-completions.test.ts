import { describe, expect, it } from "vitest";

import { buildApp } from "../src/server.js";

import { createMockBridge } from "./mock-bridge.js";

function makeApp(opts?: Parameters<typeof createMockBridge>[0]) {
  const bridge = createMockBridge(opts);
  const app = buildApp({ bridge, defaultModel: "composer-2.5", envApiKey: "test-key" });
  return { app, bridge };
}

async function postJson(app: ReturnType<typeof buildApp>, body: unknown, headers: Record<string, string> = {}) {
  return app.fetch(
    new Request("http://localhost/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /v1/chat/completions — modes", () => {
  // Test 4
  it('workspace="local" missing cwd returns 400 with OpenAI-shaped error', async () => {
    const { app } = makeApp();
    const res = await postJson(app, {
      messages: [{ role: "user", content: "hello" }],
      metadata: { cursor: { workspace: "local" } },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { type: string; param: string; message: string } };
    expect(body.error.type).toBe("invalid_request_error");
    expect(body.error.param).toBe("metadata.cursor.cwd");
    expect(body.error.message).toMatch(/cwd/i);

    const res2 = await postJson(app, {
      messages: [{ role: "user", content: "hello" }],
      metadata: { cursor: { workspace: "local", cwd: "/no/such/path/xyz/never" } },
    });
    expect(res2.status).toBe(400);
    const body2 = (await res2.json()) as { error: { param: string } };
    expect(body2.error.param).toBe("metadata.cursor.cwd");
  });

  // Test 6
  it("non-streaming (stream=false) returns a single chat.completion JSON", async () => {
    const { app, bridge } = makeApp({ runResult: { text: "hi", finishReason: "stop" } });
    const res = await postJson(app, {
      messages: [
        { role: "system", content: "You are concise." },
        { role: "user", content: "Say hi." },
      ],
      stream: false,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);

    const body = (await res.json()) as {
      id: string;
      object: string;
      model: string;
      choices: Array<{ message: { role: string; content: string }; finish_reason: string }>;
    };
    expect(body.object).toBe("chat.completion");
    expect(body.id.startsWith("chatcmpl-")).toBe(true);
    expect(body.model).toBe("composer-2.5");
    expect(body.choices[0]!.message.content).toBe("hi");
    expect(body.choices[0]!.message.role).toBe("assistant");
    expect(body.choices[0]!.finish_reason).toBe("stop");

    expect(bridge.calls).toHaveLength(1);
    expect(bridge.calls[0]!.workspace.mode).toBe("plan"); // sandbox default forces plan
    expect(bridge.calls[0]!.prompt.text).toContain("[System]");
    expect(bridge.calls[0]!.prompt.text).toContain("[User]");
    expect(bridge.calls[0]!.prompt.text).toContain("Say hi.");
    bridge.calls[0]!.workspace.cleanup();
  });

  // Test 7
  it("streaming (stream=true) returns SSE chunks ending with finish_reason and [DONE]", async () => {
    const { app, bridge } = makeApp({ streamDeltas: ["Hel", "lo"], finishReason: "stop" });
    const res = await postJson(app, {
      messages: [{ role: "user", content: "say hello in two chunks" }],
      stream: true,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);

    const text = await res.text();
    const dataLines = text
      .split("\n\n")
      .map((b) => b.trim())
      .filter((b) => b.startsWith("data: "))
      .map((b) => b.slice("data: ".length));

    expect(dataLines[dataLines.length - 1]).toBe("[DONE]");

    const chunks = dataLines.slice(0, -1).map((l) => JSON.parse(l)) as Array<{
      object: string;
      choices: Array<{ delta: { content?: string; role?: string }; finish_reason: string | null }>;
    }>;
    for (const c of chunks) expect(c.object).toBe("chat.completion.chunk");

    const contentDeltas = chunks
      .map((c) => c.choices[0]!.delta.content)
      .filter((s): s is string => typeof s === "string");
    expect(contentDeltas.join("")).toBe("Hello");
    expect(contentDeltas.length).toBeGreaterThanOrEqual(2);

    const last = chunks[chunks.length - 1]!;
    expect(last.choices[0]!.finish_reason).toBe("stop");
    expect(last.choices[0]!.delta.content).toBeUndefined();

    expect(bridge.calls).toHaveLength(1);
    bridge.calls[0]!.workspace.cleanup();
  });

  it("missing auth returns 401", async () => {
    const bridge = createMockBridge();
    const app = buildApp({ bridge, defaultModel: "composer-2.5", envApiKey: undefined });
    const res = await app.fetch(
      new Request("http://localhost/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "x" }] }),
      }),
    );
    expect(res.status).toBe(401);
  });
});
