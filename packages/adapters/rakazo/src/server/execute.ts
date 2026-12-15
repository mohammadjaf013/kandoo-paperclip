import type { AdapterExecutionContext, AdapterExecutionResult } from "../types.js";
import {
  isTerminalRunStatus,
  messageText,
  pickBot,
  pickSpace,
  RakazoClient,
  type RakazoConnection,
  type RakazoMessage,
  type RakazoRun,
  type RakazoRunStatus,
} from "./rakazo-client.js";
import { PaperclipApi, type PaperclipComment, type PaperclipIssue } from "./paperclip-api.js";
import { buildBotMessage, parseBotReply, type Disposition } from "./prompt.js";

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    });
  });

export interface ResolvedConfig {
  conn: RakazoConnection;
  space: string;
  bot: string;
  paperclipApiUrl: string;
  timeoutMs: number;
  pollMs: number;
  writeBack: boolean;
  instructions?: string;
}

/** Reads adapterConfig, falling back to the server's environment. The password never lives in config. */
export function resolveConfig(config: Record<string, unknown>, env = process.env): ResolvedConfig {
  const passwordEnv = str(config.passwordEnv) ?? "RAKAZO_OWNER_PASSWORD";
  return {
    conn: {
      url: str(config.rakazoUrl) ?? str(env.RAKAZO_URL) ?? "http://api:3100",
      origin: str(config.rakazoOrigin) ?? str(env.RAKAZO_ORIGIN) ?? "http://localhost:5173",
      email: str(config.email) ?? str(env.RAKAZO_OWNER_EMAIL) ?? "",
      password: str(env[passwordEnv]) ?? "",
    },
    space: str(config.space) ?? "",
    bot: str(config.bot) ?? "",
    paperclipApiUrl: str(config.paperclipApiUrl) ?? str(env.PAPERCLIP_API_URL) ?? "http://localhost:3100",
    timeoutMs: num(config.timeoutSec, 900) * 1000,
    pollMs: Math.max(500, num(config.pollIntervalMs, 2500)),
    writeBack: config.writeBack !== false,
    instructions: str(config.instructions) ?? undefined,
  };
}

function fail(message: string, code: string): AdapterExecutionResult {
  return { exitCode: 1, signal: null, timedOut: false, errorMessage: message, errorCode: code };
}

function findRun(runId: string, snap: { run: RakazoRun | null; activeRuns?: RakazoRun[] }) {
  return snap.activeRuns?.find((r) => r.id === runId) ?? (snap.run?.id === runId ? snap.run : null);
}

export async function execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult> {
  const cfg = resolveConfig(ctx.config);
  if (!cfg.space || !cfg.bot) return fail("Rakazo adapter needs `space` and `bot` in its config.", "rakazo_config_missing");
  if (!cfg.conn.email || !cfg.conn.password) {
    return fail(
      "Rakazo adapter needs RAKAZO_OWNER_EMAIL and RAKAZO_OWNER_PASSWORD on the Paperclip server (or config.email + config.passwordEnv).",
      "rakazo_credentials_missing",
    );
  }

  const log = (line: string) => ctx.onLog("stdout", `${line}\n`);
  const rakazo = new RakazoClient(cfg.conn, ctx.signal);

  // 1. Which Space and bot.
  const space = pickSpace(await rakazo.listSpaces(), cfg.space);
  if (!space) return fail(`Rakazo Space "${cfg.space}" not found.`, "rakazo_space_not_found");
  const bot = pickBot(await rakazo.listBots(space.id), cfg.bot);
  if (!bot) return fail(`Rakazo bot "${cfg.bot}" not found in Space "${space.name}".`, "rakazo_bot_not_found");

  // 2. The issue this wake is about, read with the run's agent token.
  const issueId = str(ctx.context.taskId) ?? str(ctx.context.issueId);
  const api = ctx.authToken ? new PaperclipApi(cfg.paperclipApiUrl, ctx.authToken, ctx.runId) : null;
  let issue: PaperclipIssue | null = null;
  let comments: PaperclipComment[] = [];
  if (api && issueId) {
    try {
      await api.checkout(issueId, ctx.agent.id);
      [issue, comments] = await Promise.all([api.issue(issueId), api.comments(issueId)]);
    } catch (err) {
      await log(`[rakazo] could not read issue ${issueId}: ${(err as Error).message}`);
    }
  }

  const text = buildBotMessage({
    wakeReason: str(ctx.context.wakeReason),
    agentName: ctx.agent.name,
    issue,
    comments,
    agentId: ctx.agent.id,
    extraInstructions: cfg.instructions,
  });

  // 3. Hand it to the bot.
  ctx.onDispatch?.();
  const sent = await rakazo.send(space.id, bot.id, text);
  await log(`[rakazo] sent to ${bot.name} in ${space.name}; Rakazo run ${sent.runId}`);
  await ctx.onMeta?.({
    adapterType: "rakazo",
    command: `rakazo:${space.name}/${bot.name}`,
    commandNotes: [`Rakazo run ${sent.runId}`],
    prompt: text,
  }).catch(() => undefined);

  // 4. Wait for the run, streaming the bot's messages into the Paperclip transcript.
  const deadline = Date.now() + cfg.timeoutMs;
  const seen = new Set<string>();
  const replies: RakazoMessage[] = [];
  let run: RakazoRun | null = null;
  let status: RakazoRunStatus | null = null;
  let threadId: string | null = null;
  let unknownPolls = 0;

  const collect = async () => {
    const snap = await rakazo.thread(space.id, bot.id);
    threadId = snap.threadId;
    for (const m of snap.messages) {
      if (m.role !== "bot" || m.seq <= sent.seq || seen.has(m.id)) continue;
      if (m.runId && m.runId !== sent.runId) continue;
      seen.add(m.id);
      replies.push(m);
      const t = messageText(m);
      if (t) await log(t);
    }
    run = findRun(sent.runId, snap) ?? run;
  };

  while (true) {
    if (ctx.signal?.aborted) {
      await rakazo.stop(space.id, bot.id);
      return { exitCode: null, signal: "SIGTERM", timedOut: false, errorMessage: "Cancelled", errorCode: "cancelled" };
    }
    if (Date.now() > deadline) {
      await rakazo.stop(space.id, bot.id);
      return {
        exitCode: null,
        signal: null,
        timedOut: true,
        errorMessage: `Rakazo bot ${bot.name} did not finish within ${cfg.timeoutMs / 1000}s`,
        errorCode: "timeout",
      };
    }
    await collect();
    const summary = await rakazo.runStatus(space.id, sent.runId).catch(() => null);
    status = summary?.status ?? (run as RakazoRun | null)?.status ?? null;
    if (status && (isTerminalRunStatus(status) || status === "waiting_input")) {
      await collect(); // the last message can land with the status change
      break;
    }
    // Neither list knows the run any more but its reply is here: it finished.
    if (!status && replies.length > 0 && ++unknownPolls >= 3) break;
    await sleep(cfg.pollMs, ctx.signal);
  }

  const reply = replies.map(messageText).filter(Boolean).join("\n\n").trim();
  const finalRun = run as RakazoRun | null;
  const failed = status === "failed" || status === "cancelled";
  const waiting = status === "waiting_input";
  const { body, disposition } = parseBotReply(reply, waiting ? "blocked" : "in_review");

  // 5. Write the answer back on the issue.
  if (api && issue && cfg.writeBack && !failed) {
    const comment = body || "(ربات جوابی نوشت که متن نداشت.)";
    try {
      if (disposition === "in_progress") {
        await api.comment(issue.id, comment);
      } else if (disposition === "in_review") {
        await api.comment(issue.id, comment);
        try {
          await api.requestReview(issue.id, ctx.runId, "ربات کار را انجام داد (کامنت بالا). تأیید می‌کنی؟");
          await api.update(issue.id, { status: "in_review" });
        } catch (err) {
          // No interaction possible: hand the review to the person who opened the issue.
          if (!issue.createdByUserId) throw err;
          await api.update(issue.id, { status: "in_review", assigneeUserId: issue.createdByUserId });
        }
      } else {
        await api.update(issue.id, { status: disposition, comment });
      }
      await log(`[rakazo] issue ${issue.identifier ?? issue.id} -> ${disposition}`);
    } catch (err) {
      await log(`[rakazo] could not update issue: ${(err as Error).message}`);
    }
  }

  const base = {
    signal: null,
    timedOut: false,
    provider: "rakazo",
    model: finalRun?.modelId ?? null,
    summary: body.slice(0, 2000) || null,
    sessionParams: { spaceId: space.id, botId: bot.id, threadId },
    sessionDisplayId: `${space.name}/${bot.name}`,
    resultJson: {
      rakazoRunId: sent.runId,
      rakazoStatus: status ?? "unknown",
      spaceId: space.id,
      botId: bot.id,
      threadId,
      disposition,
      reply: body,
    },
  } satisfies Partial<AdapterExecutionResult>;

  if (failed) {
    return {
      ...base,
      exitCode: 1,
      errorMessage: finalRun?.error ?? `Rakazo run ${status}`,
      errorCode: `rakazo_run_${status}`,
    };
  }
  return { ...base, exitCode: 0 };
}
