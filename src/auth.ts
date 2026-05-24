export interface ResolveApiKeyInput {
  authorizationHeader: string | null | undefined;
  envApiKey: string | undefined;
}

export function resolveApiKey({ authorizationHeader, envApiKey }: ResolveApiKeyInput): string | null {
  if (authorizationHeader) {
    const trimmed = authorizationHeader.trim();
    const match = trimmed.match(/^Bearer\s+(.+)$/i);
    const fromHeader = match ? match[1]!.trim() : trimmed;
    if (fromHeader.length > 0) return fromHeader;
  }
  if (envApiKey && envApiKey.trim().length > 0) return envApiKey.trim();
  return null;
}
