import { describe, expect, it } from "vitest";

import { resolveApiKey } from "../src/auth.js";

describe("resolveApiKey — auth modes", () => {
  it("header (Bearer) takes precedence over env", () => {
    expect(
      resolveApiKey({ authorizationHeader: "Bearer header-key", envApiKey: "env-key" }),
    ).toBe("header-key");
  });

  it("raw header without Bearer prefix is also accepted", () => {
    expect(resolveApiKey({ authorizationHeader: "raw-key", envApiKey: "env-key" })).toBe(
      "raw-key",
    );
  });

  it("falls back to env when header is missing/empty", () => {
    expect(resolveApiKey({ authorizationHeader: null, envApiKey: "env-key" })).toBe("env-key");
    expect(resolveApiKey({ authorizationHeader: "", envApiKey: "env-key" })).toBe("env-key");
  });

  it("returns null when both are absent", () => {
    expect(resolveApiKey({ authorizationHeader: null, envApiKey: undefined })).toBeNull();
    expect(resolveApiKey({ authorizationHeader: "", envApiKey: "" })).toBeNull();
  });
});
