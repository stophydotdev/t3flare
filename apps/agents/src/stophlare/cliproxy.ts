// @effect-diagnostics globalConsole:off globalDate:off
// stophlare: the one CLIProxyAPI of a Deployment, which answers Model endpoints with the Owner's Claude and ChatGPT
// subscriptions. A Worker of its own with no URL: the agents Worker reaches it through its `CLIPROXY` binding
// (fetchHook.ts), the Environment through its `/_stophlare/` routes (apps/environment/stophlare/routes.ts). Every model
// request carries the proxy key, which the Model relay adds outside every Container.
//
// One object (`CLIPROXY_NAME`), one Container. Logins live in R2 under `logins/`, never in the image or a snapshot: a
// start copies them into CLIProxyAPI's auth dir before it starts (start.sh waits for that), and every minute, after a
// `run` and before an idle stop, the files CLIProxyAPI refreshed go back. Two CLIProxyAPIs refreshing one login sign each
// other out, so nothing else may hold these logins.
import { DurableObject } from "cloudflare:workers";

import { keyOf, MODEL_ROUTES, sameText } from "./shared.ts";

const PORT = 8317;
const AUTH_DIR = "/root/.cli-proxy-api";
const PREFIX = "logins/";
const SYNCED = "/tmp/logins-synced";
const CHECK_MS = 60_000;
/** Stops the Container after this long with no model request or command. */
const IDLE_MS = 30 * 60_000;

export interface CliProxyEnv {
  readonly LOGINS: R2Bucket;
  readonly CLIPROXY_KEY: string;
}

const decoder = new TextDecoder();

export class CliProxy extends DurableObject<CliProxyEnv> {
  private starting: Promise<void> | undefined;

  constructor(ctx: DurableObjectState, env: CliProxyEnv) {
    super(ctx, env);
    // Cloudflare's inactivity timeout counts from the object's eviction; set it again whenever the object comes back.
    const { container } = ctx;
    if (container?.running) void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(IDLE_MS * 2));
  }

  private get container() {
    const { container } = this.ctx;
    if (!container) throw new Error("no container is configured for CliProxy");
    return container;
  }

  /** A model request from the Model relay or a Session: the proxy key, a model route, then CLIProxyAPI. */
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!MODEL_ROUTES.has(`${request.method} ${url.pathname}`)) return new Response("not found", { status: 404 });
    if (!sameText(keyOf(request), this.env.CLIPROXY_KEY))
      return Response.json({ error: { type: "authentication_error", message: "invalid proxy key" } }, { status: 401 });
    await this.touch();
    await this.wake();
    const forwarded = new Request(`http://cliproxy${url.pathname}${url.search}`, request);
    forwarded.headers.delete("authorization");
    forwarded.headers.delete("x-api-key");
    return this.forward(forwarded, 20);
  }

  /** A command in the Container (the login commands), then the logins it changed saved to R2. */
  async run(cmd: string[]) {
    await this.touch();
    await this.wake();
    const result = await this.exec(cmd);
    await this.save();
    return result;
  }

  /** Logins from a tar of `*.json` files (`stophlare.sh import`), saved to R2 and loaded by CLIProxyAPI. */
  async importLogins(tar: ReadableStream) {
    await this.touch();
    await this.wake();
    const process = await this.container.exec(["tar", "-x", "--no-same-owner", "-C", AUTH_DIR], { stdin: tar });
    const extract = await process.output();
    if (extract.exitCode !== 0) throw new Error(decoder.decode(extract.stderr));
    await this.save();
    return { logins: (await this.env.LOGINS.list({ prefix: PREFIX })).objects.length };
  }

  async status() {
    return {
      running: this.container.running,
      logins: (await this.env.LOGINS.list({ prefix: PREFIX })).objects.map((o) => o.key.slice(PREFIX.length)),
    };
  }

  override async alarm() {
    if (!this.container.running) return;
    await this.save().catch((error: unknown) =>
      console.log(JSON.stringify({ stophlare: "cliproxy-save", error: String(error) })),
    );
    const activeAt = (await this.ctx.storage.get<number>("activeAt")) ?? 0;
    if (Date.now() - activeAt > IDLE_MS) {
      await this.container.destroy("idle");
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + CHECK_MS);
  }

  private async touch() {
    await this.ctx.storage.put("activeAt", Date.now());
  }

  private async exec(cmd: string[], options?: ContainerExecOptions) {
    const output = await (await this.container.exec(cmd, options)).output();
    return { exitCode: output.exitCode, stdout: decoder.decode(output.stdout), stderr: decoder.decode(output.stderr) };
  }

  private wake() {
    if (!this.starting && !this.container.running) {
      this.starting = this.start().finally(() => {
        this.starting = undefined;
      });
    }
    return this.starting;
  }

  private async start() {
    const image = this.container.images["CliproxyContainer"];
    if (!image) throw new Error("CliProxy has no CliproxyContainer image");
    this.container.start({ image, instance: "standard-1", enableInternet: true });
    await this.container.setInactivityTimeout(IDLE_MS * 2);
    await this.ctx.storage.setAlarm(Date.now() + CHECK_MS);
    for (let tries = 0; tries < 40; tries++) {
      if ((await this.exec(["true"]).catch(() => null))?.exitCode === 0) break;
      await scheduler.wait(250);
    }
    for (const { key } of (await this.env.LOGINS.list({ prefix: PREFIX })).objects) {
      const object = await this.env.LOGINS.get(key);
      if (!object) continue;
      const name = key.slice(PREFIX.length);
      await this.exec(["sh", "-c", 'cat > "$0/$1"', AUTH_DIR, name], { stdin: object.body });
    }
    await this.exec(["sh", "-c", `touch ${SYNCED} /tmp/logins-ready`]);
    // CLIProxyAPI answers `unknown provider for model` until it has loaded the logins.
    for (let tries = 0; tries < 80 && !(await this.hasModels()); tries++) await scheduler.wait(250);
  }

  private async hasModels() {
    const response = await this.container
      .getTcpPort(PORT)
      .fetch("http://cliproxy/v1/models")
      .catch(() => null);
    const body: unknown = response?.ok ? await response.json() : null;
    return (
      typeof body === "object" && body !== null && "data" in body && Array.isArray(body.data) && body.data.length > 0
    );
  }

  /** Copies every login written since the last save to R2. The stamp moves first, so a write during the copy is seen next time. */
  private async save() {
    const listed = await this.exec([
      "sh",
      "-c",
      `touch ${SYNCED}.next && find ${AUTH_DIR} -maxdepth 1 -type f -name '*.json' -size +0 -newer ${SYNCED} -printf '%f\\n'; mv ${SYNCED}.next ${SYNCED}`,
    ]);
    for (const name of listed.stdout.split("\n").filter((line) => line !== "")) {
      const file = await this.exec(["cat", `${AUTH_DIR}/${name}`]);
      if (file.exitCode === 0) await this.env.LOGINS.put(PREFIX + name, file.stdout);
    }
  }

  private async forward(request: Request, attempts: number): Promise<Response> {
    try {
      return await this.container.getTcpPort(PORT).fetch(request.clone());
    } catch (error) {
      if (attempts <= 1) throw error;
      await scheduler.wait(250);
      return this.forward(request, attempts - 1);
    }
  }
}

export default {
  fetch: () => new Response("Not found\n", { status: 404 }),
} satisfies ExportedHandler<CliProxyEnv>;
