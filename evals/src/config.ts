export interface Config {
  readonly apiKey: string;
  readonly workspaceId: string;
  readonly apiUrl: string;
  readonly apiV2Url: string;
  readonly hostUrl: string;
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const missing = ["LANGSMITH_API_KEY", "LANGSMITH_WORKSPACE_ID"].filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.join(" and ")}. Locally they come from agent/.env and mise.local.toml; in CI, from repo secrets and variables.`,
    );
  }
  const endpoint = env.LANGSMITH_ENDPOINT ?? "https://api.smith.langchain.com";
  return {
    apiKey: env.LANGSMITH_API_KEY!,
    workspaceId: env.LANGSMITH_WORKSPACE_ID!,
    apiUrl: `${endpoint}/api/v1`,
    apiV2Url: `${endpoint}/api/v2`,
    hostUrl: env.LANGSMITH_HOST_URL ?? "https://api.host.langchain.com",
  };
}
