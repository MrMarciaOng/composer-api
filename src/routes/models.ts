import { Hono } from "hono";

export interface ModelsDeps {
  defaultModel: string;
}

export function buildModelsRoute(deps: ModelsDeps): Hono {
  const app = new Hono();

  app.get("/v1/models", (c) => {
    return c.json({
      object: "list",
      data: [
        {
          id: deps.defaultModel,
          object: "model",
          owned_by: "cursor",
          created: 0,
        },
      ],
    });
  });

  return app;
}
