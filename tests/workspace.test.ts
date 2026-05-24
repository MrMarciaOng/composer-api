import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveWorkspace, WorkspaceValidationError } from "../src/cursor/workspace.js";

describe("resolveWorkspace — modes", () => {
  // Test 1
  it('sandbox (default) returns { local: { cwd: <tempdir> }, mode: "plan" } and cleanup removes the dir', () => {
    const resolved = resolveWorkspace(undefined);

    expect(resolved.mode).toBe("plan");
    expect(resolved.cloud).toBeUndefined();
    expect(resolved.local).toBeDefined();

    const cwd = resolved.local!.cwd;
    expect(cwd.startsWith(tmpdir())).toBe(true);
    expect(existsSync(cwd)).toBe(true);
    expect(readdirSync(cwd)).toEqual([]);

    resolved.cleanup();
    expect(existsSync(cwd)).toBe(false);
  });

  // Test 2
  it("sandbox + explicit mode=agent: explicit mode overrides workspace default", () => {
    const resolved = resolveWorkspace({ workspace: "sandbox", mode: "agent" });
    try {
      expect(resolved.mode).toBe("agent");
      expect(resolved.local).toBeDefined();
    } finally {
      resolved.cleanup();
    }
  });

  // Test 3
  it('local with valid cwd defaults to mode="agent"; mode="plan" override works; cleanup is a no-op', () => {
    const dir = mkdtempSync(join(tmpdir(), "ws-local-"));
    try {
      const agentMode = resolveWorkspace({ workspace: "local", cwd: dir });
      expect(agentMode.mode).toBe("agent");
      expect(agentMode.local?.cwd).toBe(dir);
      expect(agentMode.cloud).toBeUndefined();
      agentMode.cleanup();
      expect(existsSync(dir)).toBe(true); // local cleanup must NOT remove user's cwd

      const planMode = resolveWorkspace({ workspace: "local", cwd: dir, mode: "plan" });
      expect(planMode.mode).toBe("plan");
      planMode.cleanup();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Test 5 (test 4 is in chat-completions.test.ts since it tests the route)
  it("cloud with repo + starting_ref returns cloud config; missing repo throws WorkspaceValidationError", () => {
    const resolved = resolveWorkspace({
      workspace: "cloud",
      repo: "https://github.com/x/y",
      starting_ref: "main",
    });
    expect(resolved.mode).toBe("agent");
    expect(resolved.local).toBeUndefined();
    expect(resolved.cloud).toEqual({
      repos: [{ url: "https://github.com/x/y", startingRef: "main" }],
    });

    expect(() => resolveWorkspace({ workspace: "cloud" })).toThrow(WorkspaceValidationError);
    try {
      resolveWorkspace({ workspace: "cloud" });
    } catch (e) {
      expect(e).toBeInstanceOf(WorkspaceValidationError);
      expect((e as WorkspaceValidationError).param).toBe("metadata.cursor.repo");
    }
  });

  it("local without cwd or with non-existent cwd throws WorkspaceValidationError", () => {
    expect(() => resolveWorkspace({ workspace: "local" })).toThrow(WorkspaceValidationError);
    try {
      resolveWorkspace({ workspace: "local" });
    } catch (e) {
      expect((e as WorkspaceValidationError).param).toBe("metadata.cursor.cwd");
    }
    expect(() => resolveWorkspace({ workspace: "local", cwd: "/this/path/does/not/exist/xyz" })).toThrow(
      WorkspaceValidationError,
    );
  });
});
