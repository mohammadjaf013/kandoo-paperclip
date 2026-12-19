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
import { buildBotMessage, parseBotReply, type TeamContext } from "./prompt.js";
import { MAX_HANDOFFS, parseTeamBlocks, pickMember, type TeamMember } from "./team.js";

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
  standingWork?: string;
  /** Team key (e.g. "gtm"): turns on HANDOFF / LESSON / BRIEF and the shared brief. */
  team?: string;
  briefIssueId?: string;
  canEditBrief: boolean;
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
    standingWork: str(config.standingWork) ?? undefined,
    team: str(config.team) ?? undefined,
    briefIssueId: str(config.briefIssueId) ?? undefined,
    canEditBrief: config.canEditBrief === true,
  };
}

const STATUS_FA: Record<string, string> = { todo: "در صف", in_progress: "در حال انجام", in_review: "منتظر تأیید مدیر", blocked: "گیرکرده" };

/** Open team tasks, oldest first per status, with how long each has waited. */
async function pipelineSummary(api: PaperclipApi, companyId: string, members: TeamMember[], skipId?: string) {
  const names = new Map(members.map((m) => [m.id, m.name]));
  const open = (await api.openIssues(companyId)).filter((i) => i.assigneeAgentId && names.has(i.assigneeAgentId) && i.id !== skipId);
  if (!open.length) return ["(هیچ کار بازی نیست؛ پایپلاین خالی است.)"];
  const days = (at?: string) => (at ? Math.floor((Date.now() - Date.parse(at)) / 86_400_000) : 0);
  const lines: string[] = [];
  const counts = ["todo", "in_progress", "in_review", "blocked"].map((s) => `${STATUS_FA[s]}: ${open.filter((i) => i.status === s).length}`);
  lines.push(counts.join(" | "));
  for (const status of ["blocked", "in_review", "todo", "in_progress"]) {
    const items = open.filter((i) => i.status === status).sort((a, b) => (a.updatedAt ?? "").localeCompare(b.updatedAt ?? ""));
    for (const i of items.slice(0, 8)) {
      lines.push(`- [${STATUS_FA[status]}] ${i.identifier ?? ""} ${i.title} — ${names.get(i.assigneeAgentId!)}، ${days(i.updatedAt)} روز بی‌تغییر`);
    }
  }
  return lines;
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

  // Team members see the brief, recent lessons and the roster on every task.
  let team: TeamContext | null = null;
  let members: TeamMember[] = [];
  if (api && cfg.team) {
    try {
      const all = await api.agents(ctx.agent.companyId);
      members = all
        .filter((a) => a.adapterType === "rakazo" && a.adapterConfig?.team === cfg.team)
        .filter((a) => !["terminated", "archived"].includes(String(a.status ?? "")))
        .map((a) => ({ id: a.id, name: a.name, title: a.title ?? null }));
      let brief: string | null = null;
      let lessons: string[] = [];
      if (cfg.briefIssueId) {
        const [b, c] = await Promise.all([api.issue(cfg.briefIssueId), api.comments(cfg.briefIssueId, 15)]);
        brief = b?.description ?? null;
        lessons = c.map((x) => x.body).reverse();
      }
      const pipeline = cfg.canEditBrief ? await pipelineSummary(api, ctx.agent.companyId, members, issue?.id) : undefined;
      team = {
        pipeline,
        brief,
        lessons,
        roster: members.map((m) => ({ name: m.name, title: m.title, self: m.id === ctx.agent.id })),
        canEditBrief: cfg.canEditBrief,
      };
    } catch (err) {
      await log(`[rakazo] could not load team context: ${(err as Error).message}`);
    }
  }

  const text = buildBotMessage({
    wakeReason: str(ctx.context.wakeReason),
    agentName: ctx.agent.name,
    issue,
    comments,
    agentId: ctx.agent.id,
    extraInstructions: cfg.instructions,
    team,
    standingWork: cfg.standingWork,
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
  const parsed = parseBotReply(reply, waiting ? "blocked" : "in_review");
  const disposition = parsed.disposition;
  let body = parsed.body;

  // 4b. Team actions: hand work to teammates, share lessons, update the brief.
  const created: string[] = [];
  if (api && team && !failed) {
    const blocks = parseTeamBlocks(body);
    body = blocks.rest;
    const notes: string[] = [];
    for (const h of blocks.handoffs.slice(0, MAX_HANDOFFS)) {
      const to = pickMember(members, h.to);
      if (!to || to.id === ctx.agent.id) {
        notes.push(`⚠️ هم‌تیمی «${h.to}» پیدا نشد؛ کار «${h.title}» ساخته نشد.`);
        continue;
      }
      try {
        const from = issue ? ` (از ${issue.identifier ?? issue.title})` : "";
        const made = await api.createIssue(ctx.agent.companyId, {
          title: h.title,
          description: `${h.body}\n\n— سپرده‌شده از طرف ${ctx.agent.name}${from}`,
          assigneeAgentId: to.id,
          parentId: issue?.id ?? null,
          priority: h.priority,
        });
        created.push(`${made.identifier ?? made.id} → ${to.name}`);
        await log(`[rakazo] handoff ${made.identifier ?? made.id} -> ${to.name}: ${h.title}`);
      } catch (err) {
        notes.push(`⚠️ کار «${h.title}» برای ${to.name} ساخته نشد: ${(err as Error).message.slice(0, 200)}`);
      }
    }
    if (blocks.handoffs.length > MAX_HANDOFFS) {
      notes.push(`⚠️ فقط ${MAX_HANDOFFS} کار اول ساخته شد (${blocks.handoffs.length} درخواست).`);
    }
    if (cfg.briefIssueId) {
      for (const lesson of blocks.lessons) {
        await api
          .comment(cfg.briefIssueId, `📌 ${ctx.agent.name}: ${lesson}`)
          .catch((err) => notes.push(`⚠️ درس ثبت نشد: ${(err as Error).message.slice(0, 200)}`));
      }
      if (blocks.brief) {
        if (!cfg.canEditBrief) notes.push("⚠️ فقط مدیر تیم می‌تواند بریف را عوض کند؛ بریف پیشنهادی بالا ثبت نشد.");
        else {
          await api
            .setDescription(cfg.briefIssueId, blocks.brief)
            .then(() => api.comment(cfg.briefIssueId!, `📋 ${ctx.agent.name} بریف را به‌روز کرد.`))
            .catch((err) => notes.push(`⚠️ بریف ذخیره نشد: ${(err as Error).message.slice(0, 200)}`));
          if (!body.includes("📋")) body = `${body}\n\n📋 بریف برند به‌روز شد.`;
          body = body.replace("📋 بریف برند به‌روز شد.", `📋 بریف برند به‌روز شد:\n\n${blocks.brief}`);
        }
      }
    }
    if (created.length) body = `${body}\n\n**کارهای سپرده‌شده:** ${created.join("، ")}`;
    if (notes.length) body = `${body}\n\n${notes.join("\n")}`;
    body = body.trim();
  }

  // 4c. Work the agent started on its own (always-on wake, no task): record it as a task of its own
  // so the board sees it and can approve it. Created already in its final status, so it does not
  // wake the agent again.
  if (api && team && !issue && cfg.writeBack && !failed && disposition !== "idle" && body.trim()) {
    try {
      const title = body.split("\n").find((l) => l.trim())!.replace(/^[#*\s]+|[*\s]+$/g, "").slice(0, 150);
      const status = disposition === "in_progress" ? "done" : disposition;
      const made = await api.createIssue(ctx.agent.companyId, {
        title: title || `${ctx.agent.name}: کار خودجوش`,
        description: body,
        assigneeAgentId: ctx.agent.id,
        status,
        parentId: null,
      });
      await log(`[rakazo] own work recorded as ${made.identifier ?? made.id} (${status})`);
      if (status === "in_review") {
        await api.requestReview(made.id, ctx.runId, "ربات این کار را خودش انجام داد (توضیح کار). تأیید می‌کنی؟").catch(() => undefined);
      }
    } catch (err) {
      await log(`[rakazo] could not record own work: ${(err as Error).message}`);
    }
  }

  // 5. Write the answer back on the issue.
  if (api && issue && cfg.writeBack && !failed) {
    const comment = body || "(ربات جوابی نوشت که متن نداشت.)";
    try {
      if (disposition === "idle") {
        await api.comment(issue.id, comment);
      } else if (disposition === "in_progress") {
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
      handoffs: created,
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
