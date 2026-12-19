import type {
  AdapterEnvironmentCheck,
  AdapterEnvironmentTestContext,
  AdapterEnvironmentTestResult,
} from "../types.js";
import { pickBot, pickSpace, RakazoClient } from "./rakazo-client.js";
import { resolveConfig } from "./execute.js";

/** Signs in to Rakazo and checks that the configured Space and bot exist. */
export async function testEnvironment(ctx: AdapterEnvironmentTestContext): Promise<AdapterEnvironmentTestResult> {
  const checks: AdapterEnvironmentCheck[] = [];
  const cfg = resolveConfig(ctx.config);
  const done = (): AdapterEnvironmentTestResult => ({
    adapterType: ctx.adapterType,
    status: checks.some((c) => c.level === "error") ? "fail" : checks.some((c) => c.level === "warn") ? "warn" : "pass",
    checks,
    testedAt: new Date().toISOString(),
  });

  if (!cfg.conn.email || !cfg.conn.password) {
    checks.push({
      code: "rakazo_credentials_missing",
      level: "error",
      message: "Rakazo owner email/password are not set on the Paperclip server.",
      hint: "Set RAKAZO_OWNER_EMAIL and RAKAZO_OWNER_PASSWORD in the server's environment.",
    });
    return done();
  }
  const rakazo = new RakazoClient(cfg.conn, AbortSignal.timeout(10_000));
  let spaces;
  try {
    // Reuses the shared session (and one shared sign-in), so verifying a whole team at once does
    // not trip Rakazo's sign-in rate limit.
    spaces = await rakazo.listSpaces();
    checks.push({ code: "rakazo_signed_in", level: "info", message: `Signed in to Rakazo at ${cfg.conn.url}` });
  } catch (err) {
    checks.push({
      code: "rakazo_auth_failed",
      level: "error",
      message: (err as Error).message,
      hint: "Check RAKAZO_URL (from the Paperclip container, e.g. http://api:3100) and the owner credentials.",
    });
    return done();
  }
  if (!cfg.space || !cfg.bot) {
    checks.push({ code: "rakazo_target_missing", level: "error", message: "Pick a Rakazo Space and bot." });
    return done();
  }
  const space = pickSpace(spaces, cfg.space);
  if (!space) {
    checks.push({ code: "rakazo_space_not_found", level: "error", message: `Space "${cfg.space}" not found.` });
    return done();
  }
  const bot = pickBot(await rakazo.listBots(space.id), cfg.bot);
  checks.push(
    bot
      ? { code: "rakazo_bot_found", level: "info", message: `Bot "${bot.name}" in Space "${space.name}"` }
      : { code: "rakazo_bot_not_found", level: "error", message: `Bot "${cfg.bot}" not found in Space "${space.name}".` },
  );
  if (!process.env.PAPERCLIP_API_URL && !ctx.config.paperclipApiUrl) {
    checks.push({
      code: "paperclip_api_url_default",
      level: "warn",
      message: "PAPERCLIP_API_URL is not set; replies are written back via http://localhost:3100.",
    });
  }
  return done();
}
