export interface Config {
  cursorApiKey: string | undefined;
  port: number;
  host: string;
  defaultModel: string;
  defaultWorkspace: "sandbox" | "local" | "cloud";
  logLevel: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const defaultWorkspace = (env.DEFAULT_WORKSPACE ?? "sandbox") as Config["defaultWorkspace"];
  if (!["sandbox", "local", "cloud"].includes(defaultWorkspace)) {
    throw new Error(`Invalid DEFAULT_WORKSPACE: ${defaultWorkspace}`);
  }
  return {
    cursorApiKey: env.CURSOR_API_KEY,
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? "127.0.0.1",
    defaultModel: env.DEFAULT_MODEL ?? "composer-2.5",
    defaultWorkspace,
    logLevel: env.LOG_LEVEL ?? "info",
  };
}
