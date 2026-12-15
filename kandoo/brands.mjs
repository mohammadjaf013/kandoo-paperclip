#!/usr/bin/env node
// Builds each brand in Paperclip from its Rakazo Space: a company, one agent per Rakazo bot (the
// lead bot on top, the rest reporting to it) and, for a new company, one starter task for the lead.
// Idempotent: run it again after adding bots or Spaces in Rakazo and only the new ones are added.
// Runs inside the paperclip container, which already has the Rakazo login in its env:
//
//   docker compose exec paperclip node /opt/kandoo/brands.mjs            # every Rakazo Space
//   docker compose exec paperclip node /opt/kandoo/brands.mjs Mayava     # only these brands
//
// Signs in to Paperclip as PAPERCLIP_ADMIN_EMAIL / PAPERCLIP_ADMIN_PASSWORD (setup.sh sets them).
import { RakazoClient } from "/opt/kandoo/adapters/rakazo/dist/server/rakazo-client.js";

const wanted = process.argv.slice(2).map((b) => b.toLowerCase());
const PC = process.env.PAPERCLIP_INTERNAL_URL ?? "http://localhost:3100";
const ORIGIN = process.env.PAPERCLIP_PUBLIC_URL ?? "http://localhost:3200";
const ADMIN_EMAIL = process.env.BOARD_EMAIL ?? process.env.PAPERCLIP_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.BOARD_PASSWORD ?? process.env.PAPERCLIP_ADMIN_PASSWORD;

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
const list = (v, key) => (Array.isArray(v) ? v : (v?.[key] ?? []));

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error("Set PAPERCLIP_ADMIN_EMAIL and PAPERCLIP_ADMIN_PASSWORD (the Paperclip admin sign-in).");
  process.exit(1);
}
await pc("POST", "/api/auth/sign-in/email", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });

const rakazo = new RakazoClient({
  url: process.env.RAKAZO_URL ?? "http://api:3100",
  origin: process.env.RAKAZO_ORIGIN ?? "http://localhost:5173",
  email: process.env.RAKAZO_OWNER_EMAIL ?? "",
  password: process.env.RAKAZO_OWNER_PASSWORD ?? "",
});
const spaces = await rakazo.listSpaces();
for (const w of wanted) {
  if (!spaces.some((s) => s.name.toLowerCase() === w)) {
    console.error(`No Rakazo Space named "${w}". Spaces: ${spaces.map((s) => s.name).join(", ")}`);
  }
}
const targets = wanted.length ? spaces.filter((s) => wanted.includes(s.name.toLowerCase())) : spaces;
const companies = list(await pc("GET", "/api/companies"), "companies");

const isLead = (n) => /lead|manager|ceo|مدیر|سرپرست|رهبر/i.test(n);
const roleFor = (n) =>
  /seo|سئو|content|محتوا|social|شبکه|marketing|بازاریابی|crm|ads|تبلیغ/i.test(n) ? "cmo"
  : /analy|تحلیل|data|داده|report|گزارش|finance|مالی/i.test(n) ? "researcher"
  : "general";

async function setupBrand(space) {
  const bots = await rakazo.listBots(space.id);
  if (bots.length === 0) {
    console.log(`${space.name}: no bots in its Rakazo Space yet; skipped`);
    return;
  }
  let company = companies.find((c) => c.name.toLowerCase() === space.name.toLowerCase());
  const newCompany = !company;
  if (!company) {
    company = await pc("POST", "/api/companies", {
      name: space.name,
      description: `برند ${space.name}. ربات‌هایش در Space «${space.name}» راکازو کار می‌کنند.`,
    });
    console.log(`${space.name}: company created`);
  }

  const lead = bots.find((b) => isLead(b.name)) ?? bots[0];
  const existing = list(await pc("GET", `/api/companies/${company.id}/agents`), "agents");
  const byBot = new Map(existing.filter((a) => a.adapterType === "rakazo").map((a) => [a.adapterConfig?.bot, a]));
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
    console.log(`${space.name}: agent ${bot.name}${reportsTo ? "" : " (lead)"}`);
    return agent;
  }
  const leadAgent = await ensureAgent(lead, null);
  for (const bot of bots) if (bot !== lead) await ensureAgent(bot, leadAgent.id);

  if (newCompany && process.env.SKIP_STARTER_TASK !== "1") {
    const issue = await pc("POST", `/api/companies/${company.id}/issues`, {
      title: `گزارش وضعیت ${space.name} و سه کار مهم این هفته`,
      description:
        "با ابزارهای خودت وضعیت این هفته‌ی برند را با عدد خلاصه کن (فروش، ثبت‌نام، بازدید، تیکت‌ها) " +
        "و سه کار مهم هفته را پیشنهاد بده. اگر کاری مال یکی از هم‌تیمی‌هاست، اسمش را بنویس.",
      status: "todo",
      assigneeAgentId: leadAgent.id,
    });
    console.log(`${space.name}: starter task ${issue.identifier} -> ${lead.name}`);
  }
}

let failed = 0;
for (const space of targets) {
  try {
    await setupBrand(space);
  } catch (err) {
    failed++;
    console.error(`${space.name}: ${err.message}`);
  }
}
console.log(`brands: ${targets.length - failed}/${targets.length} ok`);
process.exit(failed ? 1 : 0);
