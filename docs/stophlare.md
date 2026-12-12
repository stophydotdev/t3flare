# stophlare

stophlare is this fork's Deployment: stage `stophlare` of t3flare, with one CLIProxyAPI that serves the Owner's Claude and
ChatGPT subscriptions as Model endpoints. Our changes live in these places:

- `apps/agents/src/stophlare/`: the `CliProxy` Durable Object (a Worker of its own, `t3flare-cliproxy-<stage>`, no URL),
  and the fetch hook that sends `https://cliproxy.stophlare` to it.
- `apps/environment/stophlare/`: the CLIProxyAPI image and the `/_stophlare/*` routes.
- `apps/environment/alchemy.run.ts`: the CLIProxyAPI Worker (only with `STOPHLARE_TOKEN`), and `T3FLARE_ACCESS=bearer`.
- `apps/environment/src/worker.ts`: bearer mode, where the admin token alone admits.
- `stophlare.sh`: `deploy`, `login claude|codex`, `import`, `status`, `pair`, `laptop-key`.

## Deploy

`./stophlare.sh deploy` runs `stage.ts deploy stophlare` with the wrangler login's token. alchemy tags each image by a
hash of its build context and builds only when that tag is missing from the registry, so a Worker-only deploy builds
nothing. The Deployment's values and secrets live in `~/.config/stophlare-new/`, never in the source.

## No Access

The stage has no Cloudflare Access (`T3FLARE_ACCESS=bearer`): `/_t3flare/*`, the Settings API and `/_stophlare/*` take
`Authorization: Bearer <STOPHLARE_TOKEN>` (also the admin token). T3 Code apps use T3's own pairing. The Settings page
cannot be opened in a browser; use its API.

## Model endpoints

Two `api-key` endpoints, both with the proxy key (`CLIPROXY_KEY` in `secrets.env`):

- `cliproxy`: Anthropic Messages at `https://cliproxy.stophlare`, for Claude Code and Pi.
- `cliproxy-openai`: OpenAI Responses at `https://cliproxy.stophlare/v1`, for Codex.

Type their models: the Environment Worker's own fetch is not hooked, so Read the list fails. The relay swaps each process's
handle for the key outside the workspace container; the subscription OAuth exists only in R2 and the CLIProxyAPI
container.

## Logins

R2 bucket `t3flare-cliproxy-stophlare-logins`, key `logins/<file>.json`, as CLIProxyAPI names its files. A start copies
them in; changed files go back every minute, after every `run`, and before an idle stop (30 minutes).

## Restarts and deploys

- **Environment restart** (a deploy of the Environment Worker, an in-app Update, or arming pairing with `pair`): t3's
  recovery cancels every open run and re-prompts it (ADR-0004). A CLI agent's process belongs to the old Environment epoch
  and is killed when its Workspace next starts a process (ADR-0015). The conversation survives; the turn in flight
  (partial output, a running tool call) is lost and re-run from a re-prompt.
- **Agents Worker deploy**: Session and Workspace DOs keep their old code for up to 5 minutes, then reset. The container
  and the CLI keep running, but the exec stream that ties a CLI to its Workspace DO breaks, so that turn fails and t3
  re-prompts it.
- **Image deploy**: a running container keeps its image until it stops; the next start uses the new one.
- **CLIProxyAPI Worker deploy**: its DO resets and its container keeps running; a model request in flight may fail once and
  is retried by the CLI.

What would fix it: a supervisor in the container that owns the CLI and replays its output after a DO reset (ADR-0015's
considered option), and re-attaching live turns in t3's recovery instead of cancelling them (ADR-0004). Neither is cheap.
Meanwhile, deploy the Environment and agents Workers when no turn runs.

## Cutover

Two CLIProxyAPIs refreshing one login sign each other out. Until cutover, the new one holds only fresh test logins.

1. Stop the old proxy: wait for no running turns, then stop its container (`Proxy` DO). Keep its R2 and snapshots.
2. Copy the logins: `./stophlare.sh import ~/.cli-proxy-api` from a copy of the old proxy's auth dir (exported with the old
   `stophlare.sh`'s `proxy/run` `tar`), or sign in fresh with `login claude` and `login codex`.
3. Start the new one: `./stophlare.sh status` shows the logins, and a model request starts it.
4. Pair every device with the new Environment: `./stophlare.sh pair` for the first, then each client's Settings → Sharing.
5. Point laptops' CLIs at `<url>/_stophlare/cli` with `./stophlare.sh laptop-key`.
6. Retire the old stophlare: stop its workspace and helpers. Deleting its Worker, DOs and buckets is Hussein's call.
