// stophlare: the routes `stophlare.sh` uses, under `/_stophlare/`, each needing `Authorization: Bearer <STOPHLARE_TOKEN>`
// (a Worker secret; Access stays on `/_t3flare`). Without the secret every one answers 404.
//
//   POST /_stophlare/cliproxy/run      a JSON array of strings, run in CLIProxyAPI's Container (the logins)
//   POST /_stophlare/cliproxy/import   a tar of CLIProxyAPI login files
//   GET  /_stophlare/cliproxy/status   running, and the login files in R2
//   POST /_stophlare/pair              opens pairing for 15 minutes; answers the first client's pairing link
//   *    /_stophlare/cli/v1/…          laptops' CLIs, with a key derived from the token (`GET /_stophlare/laptop-key`)
import { CLIPROXY_NAME, keyOf, MODEL_ROUTES, sameText } from "../../agents/src/stophlare/shared.ts";

/** What these routes reach of the CliProxy object (apps/agents/src/stophlare/cliproxy.ts), over its binding. */
interface CliProxyStub {
  fetch(request: Request): Promise<Response>;
  run(cmd: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  importLogins(tar: ReadableStream): Promise<{ logins: number }>;
  status(): Promise<{ running: boolean; logins: string[] }>;
}

export interface StophlareEnv {
  readonly STOPHLARE_TOKEN?: string;
  readonly CLIPROXY_KEY?: string;
  readonly T3_BOOTSTRAP_TOKEN?: string;
  readonly CLIPROXY?: { getByName(name: string): CliProxyStub };
  readonly ENVIRONMENT: { getByName(name: string): { arm(minutes: number): Promise<Date> } };
}

export const STOPHLARE_PREFIX = "/_stophlare/";
const CLI_PREFIX = "/_stophlare/cli";
/** What a laptop's key signs: `hmac(STOPHLARE_TOKEN, CLI_CONTEXT)` in hex. The same as the old stophlare's. */
const CLI_CONTEXT = "stophlare-cli-v1";

const encoder = new TextEncoder();
const notFound = () => new Response("Not found\n", { status: 404 });

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((part) => typeof part === "string");

const laptopKey = async (token: string) => {
  const key = await crypto.subtle.importKey("raw", encoder.encode(token), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(CLI_CONTEXT)));
  return [...signature].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

export const stophlareRoute = async (request: Request, url: URL, env: StophlareEnv): Promise<Response> => {
  const token = env.STOPHLARE_TOKEN;
  const cliproxy = env.CLIPROXY?.getByName(CLIPROXY_NAME);
  if (!token || !cliproxy || !env.CLIPROXY_KEY) return notFound();

  if (url.pathname.startsWith(`${CLI_PREFIX}/`)) {
    const path = url.pathname.slice(CLI_PREFIX.length);
    if (!MODEL_ROUTES.has(`${request.method} ${path}`)) return notFound();
    if (!sameText(keyOf(request), await laptopKey(token))) return new Response("unauthorized", { status: 401 });
    const forwarded = new Request(`https://cliproxy${path}${url.search}`, request);
    forwarded.headers.set("x-api-key", env.CLIPROXY_KEY);
    forwarded.headers.delete("authorization");
    return cliproxy.fetch(forwarded);
  }

  if (!sameText(request.headers.get("authorization")?.replace(/^Bearer /u, "") ?? "", token)) return notFound();
  switch (`${request.method} ${url.pathname}`) {
    case "POST /_stophlare/cliproxy/run": {
      const cmd: unknown = await request.json();
      if (!isStrings(cmd)) return new Response("body must be a JSON array of strings", { status: 400 });
      return Response.json(await cliproxy.run(cmd));
    }
    case "POST /_stophlare/cliproxy/import":
      if (!request.body) return new Response("body must be a tar of login files", { status: 400 });
      return Response.json(await cliproxy.importLogins(request.body));
    case "GET /_stophlare/cliproxy/status":
      return Response.json(await cliproxy.status());
    case "GET /_stophlare/laptop-key":
      return Response.json({ key: await laptopKey(token) });
    case "POST /_stophlare/pair": {
      const until = await env.ENVIRONMENT.getByName("environment").arm(15);
      return Response.json({ pairUrl: `${url.origin}/pair#token=${env.T3_BOOTSTRAP_TOKEN}`, until });
    }
    default:
      return notFound();
  }
};
