#!/usr/bin/env node
// Sets up one brand in Paperclip from its Rakazo Space: a company, one agent per Rakazo bot (the
// lead bot on top, the rest reporting to it) and one starter task. Idempotent: existing agents are
// kept. Runs inside the paperclip container, which already has the Rakazo login in its env:
//
//   docker compose exec -e BOARD_EMAIL=you@x -e BOARD_PASSWORD=... paperclip \
//     node /opt/kandoo/pilot-brand.mjs Mayava
//
// BOARD_EMAIL / BOARD_PASSWORD are your Paperclip sign-in (the first admin).
import { RakazoClient } from "/opt/kandoo/adapters/rakazo/dist/server/rakazo-client.js";

const brand = process.argv[2] ?? "Mayava";
const PC = process.env.PAPERCLIP_INTERNAL_URL ?? "http://localhost:3100";
const ORIGIN = process.env.PAPERCLIP_PUBLIC_URL ?? "http://localhost:3200";
const budgetCents = Number(process.env.BRAND_MONTHLY_BUDGET_CENTS ?? 0);

let cookie = "";
async function pc(method, path, body) {
  const res = await fetch(PC + path, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

if (!process.env.BOARD_EMAIL || !process.env.BOARD_PASSWORD) {
  console.error("Set BOARD_EMAIL and BOARD_PASSWORD (your Paperclip sign-in).");
  process.exit(1);
}
await pc("POST", "/api/auth/sign-in/email", { email: process.env.BOARD_EMAIL, password: process.env.BOARD_PASSWORD });

// 1. Rakazo: the brand's Space and its bots.
const rakazo = new RakazoClient({
  url: process.env.RAKAZO_URL ?? "http://api:3100",
  origin: process.env.RAKAZO_ORIGIN ?? "http://localhost:5173",
  email: process.env.RAKAZO_OWNER_EMAIL ?? "",
  password: process.env.RAKAZO_OWNER_PASSWORD ?? "",
});
const spaces = await rakazo.listSpaces();
const space = spaces.find((s) => s.name.toLowerCase() === brand.toLowerCase());
if (!space) {
  console.error(`No Rakazo Space named "${brand}". Spaces: ${spaces.map((s) => s.name).join(", ")}`);
  process.exit(1);
}
const bots = await rakazo.listBots(space.id);
if (bots.length === 0) {
  console.error(`Space "${space.name}" has no bots yet. Create them in Rakazo first.`);
  process.exit(1);
}

// 2. Paperclip: the company.
const companies = await pc("GET", "/api/companies");
let company = companies.find((c) => c.name.toLowerCase() === brand.toLowerCase());
if (!company) {
  company = await pc("POST", "/api/companies", {
    name: space.name,
    description: `Brand ${space.name}: its bots run in Rakazo Space "${space.name}".`,
    ...(budgetCents > 0 ? { budgetMonthlyCents: budgetCents } : {}),
  });
  console.log(`company created: ${company.name}`);
}

// 3. One agent per bot. The lead (name contains lead / مدیر / سرپرست, else the first bot) is on top.
const isLead = (n) => /lead|manager|مدیر|سرپرست|رهبر/i.test(n);
const lead = bots.find((b) => isLead(b.name)) ?? bots[0];
const roleFor = (n) =>
  /seo|سئو|content|محتوا|social|شبکه|marketing|بازاریابی|crm/i.test(n) ? "cmo"
  : /analy|تحلیل|data|داده|report|گزارش/i.test(n) ? "researcher"
  : "general";
const existing = await pc("GET", `/api/companies/${company.id}/agents`);
const byBot = new Map(
  (Array.isArray(existing) ? existing : existing.agents ?? [])
    .filter((a) => a.adapterType === "rakazo")
    .map((a) => [a.adapterConfig?.bot, a]),
);
async function ensureAgent(bot, reportsTo) {
  const have = byBot.get(bot.name) ?? byBot.get(bot.id);
  if (have) return have;
  const agent = await pc("POST", `/api/companies/${company.id}/agents`, {
    name: bot.name,
    role: bot === lead ? "ceo" : roleFor(bot.name),
    title: bot.description?.slice(0, 80) || bot.name,
    adapterType: "rakazo",
    adapterConfig: { space: space.name, bot: bot.name },
    ...(reportsTo ? { reportsTo } : {}),
  });
  console.log(`agent created: ${bot.name}${reportsTo ? " (reports to lead)" : " (lead)"}`);
  return agent;
}
const leadAgent = await ensureAgent(lead, null);
for (const bot of bots) if (bot !== lead) await ensureAgent(bot, leadAgent.id);

// 4. A starter task for the lead, so the loop runs once end to end.
if (process.env.SKIP_STARTER_TASK !== "1") {
  const issue = await pc("POST", `/api/companies/${company.id}/issues`, {
    title: `گزارش وضعیت ${space.name} و سه کار مهم این هفته`,
    description:
      "با ابزارهای خودت وضعیت این هفته‌ی برند را با عدد خلاصه کن (فروش، ثبت‌نام، بازدید، تیکت‌ها) " +
      "و سه کار مهم هفته را پیشنهاد بده. اگر کاری مال یکی از هم‌تیمی‌هاست، اسمش را بنویس.",
    status: "todo",
    assigneeAgentId: leadAgent.id,
  });
  console.log(`starter task: ${issue.identifier} -> ${lead.name}`);
}
console.log(`done: ${PC.replace("localhost:3100", "localhost:3200")} (company ${company.name})`);
