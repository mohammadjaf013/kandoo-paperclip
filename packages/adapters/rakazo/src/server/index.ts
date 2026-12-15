import type { AdapterConfigSchema, ConfigFieldOption } from "../types.js";
import { execute, resolveConfig } from "./execute.js";
import { RakazoClient } from "./rakazo-client.js";
import { testEnvironment } from "./test.js";

export { execute, testEnvironment };

/** The agent form's fields; Space and bot options are read live from Rakazo when it is reachable. */
export async function getConfigSchema(): Promise<AdapterConfigSchema> {
  const spaces: ConfigFieldOption[] = [];
  const bots: ConfigFieldOption[] = [];
  const cfg = resolveConfig({});
  if (cfg.conn.email && cfg.conn.password) {
    try {
      const rakazo = new RakazoClient(cfg.conn, AbortSignal.timeout(8_000));
      for (const s of await rakazo.listSpaces()) {
        spaces.push({ label: s.name, value: s.name });
        for (const b of await rakazo.listBots(s.id)) bots.push({ label: `${b.name} (${s.name})`, value: b.name, group: s.name });
      }
    } catch {
      // Rakazo is down or not configured: the fields fall back to free text.
    }
  }
  return {
    fields: [
      { key: "space", label: "Rakazo Space (brand)", type: "combobox", options: spaces, required: true, hint: "One Space per brand, e.g. Mayava." },
      { key: "bot", label: "Rakazo bot", type: "combobox", options: bots, required: true, hint: "The bot that does this agent's work." },
      { key: "instructions", label: "Extra instructions", type: "textarea", hint: "Added to every task the bot receives." },
      { key: "timeoutSec", label: "Timeout (seconds)", type: "number", default: 900 },
      { key: "writeBack", label: "Write the bot's answer back on the issue", type: "toggle", default: true },
      { key: "rakazoUrl", label: "Rakazo API URL", type: "text", hint: "Default: RAKAZO_URL or http://api:3100", group: "Advanced" },
      { key: "paperclipApiUrl", label: "Paperclip API URL", type: "text", hint: "Default: PAPERCLIP_API_URL", group: "Advanced" },
    ],
  };
}
