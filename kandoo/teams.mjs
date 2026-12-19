#!/usr/bin/env node
// Installs an agent team (kandoo/teams/<team>/team.json) into a brand, live:
//   - one Rakazo bot per member in the brand's Space, its instructions = the team playbook + its
//     own skill (re-running updates the instructions, so editing a skill file and re-running is how
//     the team learns a new rule),
//   - one Paperclip agent per bot (rakazo adapter, one run at a time), the lead on top,
//   - the skills in the company's skill library, attached to their agents (best effort),
//   - always on: every agent wakes by itself every few minutes (team.json everyMin) and does its
//     standing work when nothing is assigned; PACE=2 halves the rhythm, ALWAYS_ON=0 turns it off,
//   - a project for the team, a "brand brief" task the whole team reads on every task, and the
//     team's routines on Tehran time (only the Lead's weekly report),
//   - on the first install, a kickoff task for the lead.
// Idempotent. Runs inside the paperclip container:
//
//   docker compose exec paperclip node /opt/kandoo/teams.mjs gtm Mayava
//   docker compose exec paperclip node /opt/kandoo/teams.mjs gtm Mayava Plexit
//   NO_KICKOFF=1 ... / NO_ROUTINES=1 ...   to skip those
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RakazoClient } from "/opt/kandoo/adapters/rakazo/dist/server/rakazo-client.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const [teamKey, ...brands] = process.argv.slice(2);
if (!teamKey || brands.length === 0) {
  console.error("Usage: teams.mjs <team> <Brand> [Brand...]   e.g. teams.mjs gtm Mayava");
  process.exit(1);
}
const teamDir = path.join(here, "teams", teamKey);
const team = JSON.parse(fs.readFileSync(path.join(teamDir, "team.json"), "utf8"));
const read = (rel) => fs.readFileSync(path.join(teamDir, rel), "utf8");
const stripFront = (md) => md.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
const front = (md, key) => md.match(new RegExp(`^${key}:\\s*(.+)$`, "m"))?.[1]?.trim() ?? null;
const TZ = process.env.KANDOO_TIMEZONE ?? "Asia/Tehran";

// ---------- Paperclip (board session) ----------
const PC = process.env.PAPERCLIP_INTERNAL_URL ?? "http://localhost:3100";
const ORIGIN = process.env.PAPERCLIP_PUBLIC_URL ?? "http://localhost:3200";
let cookie = "";
async function pc(method, p, body, { soft = false } = {}) {
  const res = await fetch(PC + p, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`${method} ${p} -> ${res.status}: ${text.slice(0, 300)}`);
    if (soft) return { __error: err };
    throw err;
  }
  return text ? JSON.parse(text) : null;
}
const list = (v, key) => (Array.isArray(v) ? v : (v?.[key] ?? v?.items ?? []));
const email = process.env.BOARD_EMAIL ?? process.env.PAPERCLIP_ADMIN_EMAIL;
const password = process.env.BOARD_PASSWORD ?? process.env.PAPERCLIP_ADMIN_PASSWORD;
if (!email || !password) {
  console.error("Set PAPERCLIP_ADMIN_EMAIL and PAPERCLIP_ADMIN_PASSWORD (the Paperclip admin sign-in).");
  process.exit(1);
}
await pc("POST", "/api/auth/sign-in/email", { email, password });

const rakazo = new RakazoClient({
  url: process.env.RAKAZO_URL ?? "http://api:3100",
  origin: process.env.RAKAZO_ORIGIN ?? "http://localhost:5173",
  email: process.env.RAKAZO_OWNER_EMAIL ?? "",
  password: process.env.RAKAZO_OWNER_PASSWORD ?? "",
});

const playbook = stripFront(read(team.shared));
const BRIEF_TITLE = `بریف برند — ${team.name}`;

function instructionsFor(member, brand) {
  const skill = stripFront(read(member.skill));
  return [
    `تو «${member.bot}» هستی، ${member.title} در ${team.name} برند ${brand}.`,
    `کارها از پنل کندو به تو می‌رسد. همیشه فارسی جواب بده.`,
    "",
    playbook,
    "",
    "---",
    "",
    "# مهارت تو",
    "",
    skill,
  ].join("\n");
}

async function ensureBot(spaceId, member, brand, bots) {
  const instructions = instructionsFor(member, brand);
  const description = `${member.title} — ${team.name}`;
  const have = bots.find((b) => b.name.trim().toLowerCase() === member.bot.toLowerCase());
  if (have) {
    await rakazo.updateBot(spaceId, { botId: have.id, description, instructions });
    return { bot: have, created: false };
  }
  const bot = await rakazo.createBot(spaceId, {
    name: member.bot,
    description,
    instructions,
    spawnKey: `kandoo-team:${team.key}:${member.key}`,
  });
  return { bot, created: true };
}

async function ensureProject(companyId) {
  const projects = list(await pc("GET", `/api/companies/${companyId}/projects`), "projects");
  const have = projects.find((p) => p.name === team.project);
  if (have) return have;
  return pc("POST", `/api/companies/${companyId}/projects`, { name: team.project, description: team.description });
}

async function findIssue(companyId, title) {
  const q = encodeURIComponent(title);
  const out = await pc("GET", `/api/companies/${companyId}/issues?q=${q}&limit=50`, undefined, { soft: true });
  return list(out, "issues").find((i) => i.title === title) ?? null;
}

async function ensureBrief(companyId, projectId, brand) {
  const have = await findIssue(companyId, BRIEF_TITLE);
  if (have) return { issue: have, created: false };
  const slug = brand.toLowerCase();
  const seed = fs.existsSync(path.join(teamDir, "brands", `${slug}.md`))
    ? read(path.join("brands", `${slug}.md`))
    : "";
  const issue = await pc("POST", `/api/companies/${companyId}/issues`, {
    title: BRIEF_TITLE,
    description:
      seed ||
      "(خالی) مدیر تیم این بریف را در اولین کار می‌سازد. می‌توانی خودت هم بنویسی: مشتری ایده‌آل، پیشنهاد، لحن، کانال‌ها، ممنوعه‌ها.\n" +
        "کامنت‌های این کار «درس‌های تیم» هستند و همه‌ی اعضا در هر کار می‌بینند.",
    status: "backlog",
    priority: "low",
    projectId,
  });
  return { issue, created: true };
}

async function ensureSkill(companyId, member, skills) {
  const md = read(member.skill);
  const slug = front(md, "name") ?? `${team.key}-${member.key}`;
  const have = skills.find((s) => s.slug === slug || s.key === slug || s.name === slug);
  if (have) return have;
  const out = await pc(
    "POST",
    `/api/companies/${companyId}/skills`,
    { name: slug, slug, description: front(md, "description"), markdown: md, categories: [team.key] },
    { soft: true },
  );
  if (out?.__error) {
    console.log(`  skill ${slug}: not added (${out.__error.message.slice(0, 120)})`);
    return null;
  }
  skills.push(out);
  return out;
}

async function ensureRoutine(companyId, projectId, agentId, r, routines) {
  if (routines.some((x) => x.title === r.title)) return false;
  const routine = await pc("POST", `/api/companies/${companyId}/routines`, {
    title: r.title,
    description: r.description,
    assigneeAgentId: agentId,
    projectId,
    priority: "medium",
    status: "active",
    concurrencyPolicy: "skip_if_active",
    catchUpPolicy: "skip_missed",
  });
  await pc("POST", `/api/routines/${routine.id}/triggers`, {
    kind: "schedule",
    label: r.title,
    cronExpression: r.cron,
    timezone: TZ,
  });
  return true;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitReady(companyId, ids, brand) {
  const rechecked = new Set();
  for (let i = 0; i < 40; i++) {
    const agents = list(await pc("GET", `/api/companies/${companyId}/agents`), "agents").filter((a) => ids.includes(a.id));
    const failed = agents.filter((a) => a.lifecycleError);
    const pending = agents.filter((a) => a.lifecycleState !== "ready" && !a.lifecycleError);
    for (const a of failed) {
      if (rechecked.has(a.id)) continue;
      rechecked.add(a.id);
      console.log(`${brand}: ${a.name} failed its check (${a.lifecycleError.slice(0, 80)}); checking again`);
      await pc("PATCH", `/api/agents/${a.id}`, { adapterConfig: { ...a.adapterConfig, checkedAt: new Date().toISOString() } });
    }
    const stillFailed = failed.filter((a) => rechecked.has(a.id) && i > 0);
    if (pending.length === 0 && failed.length === 0) {
      console.log(`${brand}: all ${agents.length} agents verified`);
      return;
    }
    if (pending.length === 0 && stillFailed.length === failed.length && i > 8) break;
    await sleep(3000);
  }
  const agents = list(await pc("GET", `/api/companies/${companyId}/agents`), "agents").filter((a) => ids.includes(a.id));
  for (const a of agents.filter((x) => x.lifecycleState !== "ready")) {
    console.log(`${brand}: ${a.name} not ready (${a.lifecycleState}): ${a.lifecycleError ?? "still checking"}. Open it in Paperclip and press Retry.`);
  }
}

async function install(brand, spaces, companies) {
  const space = spaces.find((s) => s.name.toLowerCase() === brand.toLowerCase());
  if (!space) throw new Error(`no Rakazo Space "${brand}". Spaces: ${spaces.map((s) => s.name).join(", ")}`);
  let company = companies.find((c) => c.name.toLowerCase() === brand.toLowerCase());
  if (!company) {
    company = await pc("POST", "/api/companies", { name: space.name, description: `برند ${space.name}` });
    console.log(`${brand}: company created`);
  }

  // 1. Rakazo bots with the team's knowledge.
  const bots = await rakazo.listBots(space.id);
  const botFor = {};
  for (const m of team.members) {
    const { bot, created } = await ensureBot(space.id, m, space.name, bots);
    botFor[m.key] = bot;
    console.log(`${brand}: Rakazo bot ${m.bot} ${created ? "created" : "updated"}`);
  }

  // 2. Project and the shared brief.
  const project = await ensureProject(company.id);
  const { issue: brief, created: briefCreated } = await ensureBrief(company.id, project.id, space.name);

  // 3. Paperclip agents, lead first.
  const agents = list(await pc("GET", `/api/companies/${company.id}/agents`), "agents");
  const ceo = agents.find((a) => a.role === "ceo" && a.status !== "terminated");
  const skills = list(await pc("GET", `/api/companies/${company.id}/skills`, undefined, { soft: true }), "skills");
  const ordered = [...team.members].sort((a, b) => Number(!!b.lead) - Number(!!a.lead));
  const agentFor = {};
  for (const m of ordered) {
    const adapterConfig = {
      space: space.name,
      bot: m.bot,
      team: team.key,
      briefIssueId: brief.id,
      canEditBrief: !!m.canEditBrief,
      timeoutSec: 1800,
      ...(m.standing ? { standingWork: m.standing } : {}),
    };
    const lead = team.members.find((x) => x.lead);
    const reportsTo = m.lead ? (ceo?.id ?? null) : (agentFor[lead.key]?.id ?? null);
    const have = agents.find((a) => a.adapterType === "rakazo" && a.adapterConfig?.bot === m.bot);
    const fields = {
      name: m.bot,
      role: m.role,
      title: m.title,
      adapterType: "rakazo",
      adapterConfig,
      // Always on: the agent wakes by itself every `everyMin` minutes (ALWAYS_ON=0 turns it off) and
      // does its standing work when nothing is assigned. One run at a time: one Rakazo thread per bot.
      runtimeConfig: {
        heartbeat: {
          maxConcurrentRuns: 1,
          enabled: process.env.ALWAYS_ON !== "0" && !!m.everyMin,
          intervalSec: Math.round((m.everyMin ?? 0) * 60 * Number(process.env.PACE ?? 1)),
          wakeOnAssignment: true,
          wakeOnDemand: true,
        },
      },
      ...(reportsTo && (!have || have.id !== reportsTo) ? { reportsTo } : {}),
    };
    let agent;
    if (have) {
      agent = await pc("PATCH", `/api/agents/${have.id}`, fields);
      console.log(`${brand}: agent ${m.bot} updated`);
    } else {
      agent = await pc("POST", `/api/companies/${company.id}/agents`, fields);
      console.log(`${brand}: agent ${m.bot} created${m.lead ? " (lead)" : ""}`);
    }
    agentFor[m.key] = agent;

    const skill = await ensureSkill(company.id, m, skills);
    const shared = await ensureSkill(company.id, { key: "playbook", skill: team.shared }, skills);
    const desired = [shared, skill].filter(Boolean).map((s) => s.key ?? s.slug ?? s.id);
    if (desired.length) {
      const out = await pc("POST", `/api/agents/${agent.id}/skills/sync`, { mode: "add", desiredSkills: desired }, { soft: true });
      if (out?.__error) console.log(`  ${m.bot}: skills not attached (${out.__error.message.slice(0, 120)})`);
    }
  }

  // 3b. Paperclip verifies each new agent (signs in to Rakazo, finds the bot). Wait for it, and
  // re-check any that failed once, e.g. after a Rakazo restart or a sign-in rate limit.
  await waitReady(company.id, Object.values(agentFor).map((a) => a.id), brand);

  // 4. Routines.
  if (process.env.NO_ROUTINES !== "1") {
    const routines = list(await pc("GET", `/api/companies/${company.id}/routines`), "routines");
    for (const m of team.members) {
      for (const r of [...(m.routines ?? []), ...(m.routine ? [m.routine] : [])]) {
        if (await ensureRoutine(company.id, project.id, agentFor[m.key].id, r, routines)) {
          console.log(`${brand}: routine "${r.title}" (${r.cron}, ${TZ}) -> ${m.bot}`);
        }
      }
    }
  }

  // 5. Kickoff, once.
  if (briefCreated && team.kickoff && process.env.NO_KICKOFF !== "1") {
    const lead = team.members.find((x) => x.lead);
    const issue = await pc("POST", `/api/companies/${company.id}/issues`, {
      title: team.kickoff.title,
      description: team.kickoff.description,
      status: "todo",
      priority: "high",
      projectId: project.id,
      assigneeAgentId: agentFor[lead.key].id,
    });
    console.log(`${brand}: kickoff ${issue.identifier ?? issue.id} -> ${lead.bot}`);
  }
  console.log(`${brand}: ${team.name} ready (${team.members.length} agents, brief ${brief.identifier ?? brief.id})`);
}

const spaces = await rakazo.listSpaces();
const companies = list(await pc("GET", "/api/companies"), "companies");
let failed = 0;
for (const brand of brands) {
  try {
    await install(brand, spaces, companies);
  } catch (err) {
    failed++;
    console.error(`${brand}: ${err.message}`);
  }
}
process.exit(failed ? 1 : 0);
