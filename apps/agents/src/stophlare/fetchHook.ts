// @effect-diagnostics globalFetch:off
// stophlare: a Model endpoint at `CLIPROXY_BASE_URL` is the Deployment's CLIProxyAPI (cliproxy.ts), reached through the
// agents Worker's `CLIPROXY` binding, never over the internet. The Model relay, the Sessions' pi-ai and text generation
// all call the global `fetch`, so this one hook covers them. Imported first by the agents Worker's entry. (The
// Environment Worker's fetch is not hooked: on the Settings page, type the endpoint's models; Read the list fails.)
import { env } from "cloudflare:workers";

import { CLIPROXY_HOST } from "./shared.ts";

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

const urlOf = (input: RequestInfo | URL) =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

const original = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const cliproxy = (env as { CLIPROXY?: Fetcher }).CLIPROXY;
  if (cliproxy === undefined || URL.parse(urlOf(input))?.hostname !== CLIPROXY_HOST) return original(input, init);
  return cliproxy.fetch(new Request(input, init));
};
