// stophlare: what the CLIProxyAPI Worker (cliproxy.ts) and the Environment's `/_stophlare/` routes share. No Workers
// types, so the Environment's Node-typed program can import it.

/** The one CliProxy object of a Deployment. */
export const CLIPROXY_NAME = "main";

/** The base URL to give a Model endpoint at CLIProxyAPI: Anthropic Messages at it, OpenAI Responses at `/v1` under it. */
export const CLIPROXY_HOST = "cliproxy.stophlare";
export const CLIPROXY_BASE_URL = `https://${CLIPROXY_HOST}`;

/** The CLIProxyAPI routes a caller may reach; its management API stays out of reach. */
export const MODEL_ROUTES: ReadonlySet<string> = new Set([
  "GET /v1/models",
  "POST /v1/messages",
  "POST /v1/messages/count_tokens",
  "POST /v1/responses",
  "POST /v1/responses/compact",
  "POST /v1/chat/completions",
]);

/** Compares two secrets in time that depends only on their lengths. */
export const sameText = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

/** The key a request carries: `x-api-key` (Anthropic) or a bearer (OpenAI). */
export const keyOf = (request: Request): string =>
  request.headers.get("x-api-key") ?? request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? "";
