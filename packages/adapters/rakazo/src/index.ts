// Rakazo adapter: a Paperclip agent whose work is done by a Rakazo bot.
// Paperclip (Kandoo's control plane) owns issues, org chart, budgets and approvals;
// Rakazo is the brain: chat, per-brand Spaces, tools and bot execution.
import { execute, getConfigSchema, testEnvironment } from "./server/index.js";

export const type = "rakazo";
export const label = "Rakazo bot";
export const models: Array<{ id: string; label: string }> = [];

export const agentConfigurationDoc = `# rakazo agent configuration

Adapter: rakazo. Each wake sends the issue (title, description, latest comments) to a Rakazo bot in
its brand's Space, waits for the bot's run, then writes the bot's answer back as a comment and moves
the issue to the status the bot's last line asks for (STATUS: done | in_review | blocked | in_progress).

Fields:
- space (string, required): Rakazo Space name or id (one per brand, e.g. "Mayava")
- bot (string, required): bot name or id in that Space
- instructions (string, optional): extra text added to every task
- timeoutSec (number, optional, default 900)
- writeBack (boolean, optional, default true)
- rakazoUrl, rakazoOrigin, email, passwordEnv, paperclipApiUrl (optional; default from the server env
  RAKAZO_URL, RAKAZO_ORIGIN, RAKAZO_OWNER_EMAIL, RAKAZO_OWNER_PASSWORD, PAPERCLIP_API_URL)
`;

export function createServerAdapter() {
  return {
    type,
    execute,
    testEnvironment,
    getConfigSchema,
    models,
    agentConfigurationDoc,
    supportsLocalAgentJwt: true,
    runtimeToolDelivery: "invocation_context" as const,
  };
}
