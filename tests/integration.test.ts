import { describe, expect, it } from "vitest";

import { CursorSdkBridge } from "../src/cursor/bridge.js";
import { buildApp } from "../src/server.js";

const integration = process.env.INTEGRATION === "1";
const realKey = process.env.CURSOR_API_KEY;

const describeOrSkip = integration && realKey ? describe : describe.skip;

describeOrSkip("integration — auth header overrides env, end-to-end via real composer-2.5", () => {
  // Test 8
  it('header key reaches composer-2.5 and returns a non-error response containing "OK"', async () => {
    const app = buildApp({
      bridge: new CursorSdkBridge(),
      defaultModel: "composer-2.5",
      envApiKey: "wrong-env-key",
    });
    const res = await app.fetch(
      new Request("http://localhost/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${realKey}`,
        },
        body: JSON.stringify({
          model: "composer-2.5",
          messages: [
            {
              role: "user",
              content: "Reply with exactly the word OK and nothing else.",
            },
          ],
        }),
      }),
    );

    expect(res.status).not.toBe(401);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    expect(body.choices[0]!.message.content.toUpperCase()).toContain("OK");
  });
});

if (!integration) {
  // Surface a single visible "skipped" line so it's clear the integration test exists
  describe("integration (skipped — set INTEGRATION=1 and CURSOR_API_KEY to enable)", () => {
    it.skip("test 8: header overrides env, end-to-end real call", () => {});
  });
}
