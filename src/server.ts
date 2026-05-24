import { serve } from "@hono/node-server";
import { Hono } from "hono";

import { loadConfig } from "./config.js";
import type { Bridge } from "./cursor/bridge.js";
import { CursorSdkBridge } from "./cursor/bridge.js";
import { buildChatCompletionsRoute } from "./routes/chat-completions.js";
import { buildModelsRoute } from "./routes/models.js";

export interface BuildAppOptions {
  bridge: Bridge;
  defaultModel: string;
  envApiKey: string | undefined;
}

export function buildApp(opts: BuildAppOptions): Hono {
  const app = new Hono();
  app.route("/", buildChatCompletionsRoute(opts));
  app.route("/", buildModelsRoute({ defaultModel: opts.defaultModel }));
  app.get("/health", (c) => c.json({ ok: true }));
  return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const bridge = new CursorSdkBridge();
  const app = buildApp({
    bridge,
    defaultModel: config.defaultModel,
    envApiKey: config.cursorApiKey,
  });
  serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
    console.log(`composer-api listening at http://${info.address}:${info.port}`);
  });
}
