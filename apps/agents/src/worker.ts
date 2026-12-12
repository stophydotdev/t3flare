// The agents Worker (ADR-0014): the Session DOs, the Workspace DOs with their Container, and the Container budget. It
// has no public URL: the environment Worker reaches it through Durable Object bindings only. Its entry also exports
// computer's proxies: `WorkspaceServiceProxy`, through which the Worker Shell's loaded Worker reaches its Workspace DO,
// and `WorkspaceProxy`, which carries the Container's egress back (`ctx.exports`).
import "./stophlare/fetchHook.ts";
export { WorkspaceServiceProxy } from "@cloudflare/computer";
export { WorkspaceProxy } from "./workspaceProxy.ts";

export { ContainerBudget } from "./budget.ts";
export { SessionDO } from "./session/SessionDO.ts";
export { WorkspaceDO } from "./workspace/WorkspaceDO.ts";
// G11 (ADR-0031): Container previews, reached only by the Environment Worker's service binding.
export { WorkspaceContainerPreviews } from "./workspacePreviews.ts";
// SPI-1163: text generation on a Model endpoint's model, reached only by the Environment Worker's service binding.
export { EndpointTextGeneration } from "./endpointTextGeneration.ts";
// stophlare: the Deployment's CLIProxyAPI is a Worker of its own (alchemy.run.ts) whose main is stophlare/cliproxy.ts.

export default {
  fetch(): Response {
    return new Response("Not found\n", { status: 404 });
  },
};
