import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CursorMetadata } from "../openai/types.js";

export type Mode = "agent" | "plan";

export interface ResolvedWorkspace {
  local?: { cwd: string };
  cloud?: { repos: Array<{ url: string; startingRef?: string }> };
  mode: Mode;
  cleanup: () => void;
}

export class WorkspaceValidationError extends Error {
  param: string;
  constructor(message: string, param: string) {
    super(message);
    this.name = "WorkspaceValidationError";
    this.param = param;
  }
}

export interface ResolveWorkspaceInput {
  workspace?: "sandbox" | "local" | "cloud";
  cwd?: string;
  repo?: string;
  starting_ref?: string;
  mode?: Mode;
}

export function resolveWorkspace(input: ResolveWorkspaceInput | undefined): ResolvedWorkspace {
  const workspace = input?.workspace ?? "sandbox";
  const explicitMode = input?.mode;

  switch (workspace) {
    case "sandbox": {
      const cwd = mkdtempSync(join(tmpdir(), "composer-api-"));
      return {
        local: { cwd },
        mode: explicitMode ?? "plan",
        cleanup: () => rmSync(cwd, { recursive: true, force: true }),
      };
    }
    case "local": {
      const cwd = input?.cwd;
      if (!cwd || cwd.trim().length === 0) {
        throw new WorkspaceValidationError(
          'workspace="local" requires metadata.cursor.cwd (absolute path)',
          "metadata.cursor.cwd",
        );
      }
      if (!existsSync(cwd)) {
        throw new WorkspaceValidationError(
          `cwd does not exist: ${cwd}`,
          "metadata.cursor.cwd",
        );
      }
      if (!statSync(cwd).isDirectory()) {
        throw new WorkspaceValidationError(
          `cwd is not a directory: ${cwd}`,
          "metadata.cursor.cwd",
        );
      }
      return {
        local: { cwd },
        mode: explicitMode ?? "agent",
        cleanup: () => {},
      };
    }
    case "cloud": {
      const repo = input?.repo;
      if (!repo || repo.trim().length === 0) {
        throw new WorkspaceValidationError(
          'workspace="cloud" requires metadata.cursor.repo',
          "metadata.cursor.repo",
        );
      }
      const repoEntry: { url: string; startingRef?: string } = { url: repo };
      if (input?.starting_ref) repoEntry.startingRef = input.starting_ref;
      return {
        cloud: { repos: [repoEntry] },
        mode: explicitMode ?? "agent",
        cleanup: () => {},
      };
    }
    default: {
      throw new WorkspaceValidationError(
        `unknown workspace: ${workspace}`,
        "metadata.cursor.workspace",
      );
    }
  }
}

export function fromMetadata(meta: CursorMetadata | undefined): ResolvedWorkspace {
  return resolveWorkspace({
    workspace: meta?.workspace,
    cwd: meta?.cwd,
    repo: meta?.repo,
    starting_ref: meta?.starting_ref,
    mode: meta?.mode,
  });
}
