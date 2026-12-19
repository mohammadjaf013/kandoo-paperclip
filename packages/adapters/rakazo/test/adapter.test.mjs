// End-to-end test of the built adapter against a fake Rakazo and a fake Paperclip API.
// Run: npm run build && node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServerAdapter } from "../dist/index.js";
import { parseBotReply } from "../dist/server/prompt.js";

function listen(handler) {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const c of req) body += c;
      const out = await handler(req, body ? JSON.parse(body) : null);
      res.writeHead(out.status ?? 200, { "content-type": "application/json", ...(out.headers ?? {}) });
      res.end(JSON.stringify(out.body ?? null));
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

function fakeRakazo({ reply, finalStatus = "completed" }) {
  const state = { sent: [], polls: 0 };
  const handler = async (req, body) => {
    if (req.url === "/api/auth/sign-in/email") {
      return body.password === "pw" ? { headers: { "set-cookie": "s=1; Path=/" }, body: {} } : { status: 401, body: {} };
    }
    if (!String(req.headers.cookie).includes("s=1")) return { status: 401, body: {} };
    const space = req.headers["x-rakazo-space-id"];
    switch (req.url) {
      case "/rpc/spaces/list":
        return { body: { json: { spaces: [{ id: "sp1", name: "Holding" }, { id: "sp2", name: "Mayava" }] } } };
      case "/rpc/bots/list":
        assert.equal(space, "sp2");
        return { body: { json: [{ id: "b1", spaceId: "sp2", name: "Mayava SEO", archivedAt: null }] } };
      case "/rpc/threads/send":
        state.sent.push(body.json);
        return { body: { json: { taskId: "t1", runId: "r1", seq: 10 } } };
      case "/rpc/threads/get": {
        state.polls++;
        const done = state.polls >= 2;
        const run = { id: "r1", botId: "b1", threadId: "th1", status: done ? finalStatus : "running", modelProvider: "local", modelId: "deepseek-chat", error: finalStatus === "failed" ? "boom" : null, startedAt: null, completedAt: null };
        const messages = [{ id: "m0", seq: 9, role: "bot", blocks: [{ kind: "text", text: "old" }], createdAt: "x" }];
        if (done) messages.push({ id: "m1", seq: 11, role: "bot", runId: "r1", blocks: [{ kind: "text", text: reply }], createdAt: "x" });
        return { body: { json: { threadId: "th1", cursor: 11, messages, run, activeRuns: done ? [] : [run] } } };
      }
      case "/rpc/runs/list": {
        const done = state.polls >= 2;
        const want = done ? "recent" : "active";
        return { body: { json: { runs: body.json.filter === want ? [{ runId: "r1", botId: "b1", threadId: "th1", status: done ? finalStatus : "running" }] : [] } } };
      }
      case "/rpc/threads/stop":
        return { body: { json: {} } };
    }
    return { status: 404, body: {} };
  };
  return { state, handler };
}

function fakePaperclip() {
  const state = { patches: [], comments: [], interactions: [], created: [], briefPatches: [], briefComments: [] };
  const handler = async (req, body) => {
    assert.equal(req.headers.authorization, "Bearer jwt");
    if (req.method === "GET" && req.url === "/api/companies/co1/agents") {
      return { body: [
        { id: "a1", name: "GTM Scout", title: "شکارچی فرصت", adapterType: "rakazo", adapterConfig: { team: "gtm" }, status: "idle" },
        { id: "a2", name: "GTM Researcher", title: "محقق حساب", adapterType: "rakazo", adapterConfig: { team: "gtm" }, status: "idle" },
        { id: "a3", name: "Other", adapterType: "rakazo", adapterConfig: {}, status: "idle" },
      ] };
    }
    if (req.method === "GET" && req.url.startsWith("/api/companies/co1/issues?status=")) {
      return { body: [
        { id: "x1", identifier: "MAY-20", title: "پیام اول به الف", status: "blocked", assigneeAgentId: "a2", updatedAt: "2026-01-01T00:00:00Z" },
        { id: "x2", identifier: "MAY-21", title: "کار غیرتیمی", status: "todo", assigneeAgentId: "a3" },
        { id: "i1", identifier: "MAY-1", title: "خود همین کار", status: "in_progress", assigneeAgentId: "a1" },
      ] };
    }
    if (req.method === "POST" && req.url === "/api/companies/co1/issues") { state.created.push(body); return { body: { id: `n${state.created.length}`, identifier: `MAY-${10 + state.created.length}` } }; }
    if (req.method === "GET" && req.url === "/api/issues/brief") return { body: { id: "brief", title: "بریف", description: "ICP: فروشگاه‌های آنلاین تهران", status: "backlog" } };
    if (req.method === "GET" && req.url.startsWith("/api/issues/brief/comments")) return { body: [{ id: "l1", body: "📌 جابینجا منبع خوبی است", createdAt: "2026-12-15T08:00:00Z" }] };
    if (req.method === "PATCH" && req.url === "/api/issues/brief") { state.briefPatches.push(body); return { body: {} }; }
    if (req.method === "POST" && req.url === "/api/issues/brief/comments") { state.briefComments.push(body); return { body: {} }; }
    if (req.method === "GET" && req.url === "/api/issues/i1") return { body: { id: "i1", identifier: "MAY-1", title: "سئوی صفحه‌ی سریال", description: "عنوان و متا را بهتر کن", status: "todo" } };
    if (req.method === "GET" && req.url.startsWith("/api/issues/i1/comments")) return { body: [{ id: "c1", body: "زود", authorUserId: "u", createdAt: "2026-12-15T08:00:00Z" }] };
    if (req.method === "POST" && req.url === "/api/issues/i1/checkout") return { body: {} };
    if (req.method === "PATCH" && req.url === "/api/issues/i1") { state.patches.push(body); return { body: {} }; }
    if (req.method === "POST" && req.url === "/api/issues/i1/comments") { state.comments.push(body); return { body: {} }; }
    if (req.method === "POST" && /^\/api\/issues\/n\d+\/interactions$/.test(req.url)) { state.interactions.push({ on: req.url, ...body }); return { body: {} }; }
    if (req.method === "POST" && req.url === "/api/issues/i1/interactions") { state.interactions.push(body); return { body: {} }; }
    return { status: 404, body: {} };
  };
  return { state, handler };
}

async function run(reply, finalStatus, extraConfig = {}, context = { issueId: "i1", wakeReason: "assignment" }) {
  const rk = fakeRakazo({ reply, finalStatus });
  const pc = fakePaperclip();
  const r = await listen(rk.handler);
  const p = await listen(pc.handler);
  process.env.RAKAZO_OWNER_PASSWORD = "pw";
  const logs = [];
  try {
    const result = await createServerAdapter().execute({
      runId: "run1",
      agent: { id: "a1", companyId: "co1", name: "SEO", adapterType: "rakazo", adapterConfig: {} },
      config: { rakazoUrl: r.url, email: "o@x", space: "mayava", bot: "Mayava SEO", paperclipApiUrl: p.url, pollIntervalMs: 500, ...extraConfig },
      context,
      authToken: "jwt",
      onLog: async (_s, c) => { logs.push(c); },
    });
    return { result, rk: rk.state, pc: pc.state, logs };
  } finally {
    r.server.close();
    p.server.close();
  }
}

test("runs the issue through the Rakazo bot and writes the answer back", async () => {
  const { result, rk, pc } = await run("متای ۱۲ صفحه را عوض کردم.\nSTATUS: done");
  assert.equal(result.exitCode, 0);
  assert.equal(rk.sent.length, 1);
  assert.equal(rk.sent[0].botId, "b1");
  assert.match(rk.sent[0].text, /سئوی صفحه‌ی سریال/);
  assert.match(rk.sent[0].text, /عنوان و متا را بهتر کن/);
  assert.deepEqual(pc.patches, [{ status: "done", comment: "متای ۱۲ صفحه را عوض کردم." }]);
  assert.equal(result.resultJson.rakazoRunId, "r1");
  assert.equal(result.model, "deepseek-chat");
});

test("in_progress only comments", async () => {
  const { pc } = await run("نصفش ماند.\nSTATUS: in_progress");
  assert.deepEqual(pc.patches, []);
  assert.deepEqual(pc.comments, [{ body: "نصفش ماند." }]);
});

test("no status line goes to review through a confirmation card", async () => {
  const { pc } = await run("تمام.");
  assert.deepEqual(pc.comments, [{ body: "تمام." }]);
  assert.equal(pc.interactions.length, 1);
  assert.equal(pc.interactions[0].kind, "request_confirmation");
  assert.equal(pc.interactions[0].idempotencyKey, "rakazo:i1:run1");
  assert.deepEqual(pc.patches, [{ status: "in_review" }]);
});

test("a failed Rakazo run fails the Paperclip run and leaves the issue alone", async () => {
  const { result, pc } = await run("x", "failed");
  assert.equal(result.exitCode, 1);
  assert.equal(result.errorMessage, "boom");
  assert.deepEqual(pc.patches, []);
});

test("parseBotReply accepts the Persian label", () => {
  assert.deepEqual(parseBotReply("ok\nوضعیت: blocked", "in_review"), { body: "ok", disposition: "blocked" });
});

const TEAM = { team: "gtm", briefIssueId: "brief" };

test("team: the bot sees the brief, lessons and roster; HANDOFF and LESSON blocks are carried out", async () => {
  const reply = [
    "۳ فرصت پیدا شد، ۲ تا داغ.",
    "",
    ">>> HANDOFF: Researcher",
    "عنوان: پرونده‌ی دیجی‌نمونه — استخدام ۳ فروشنده",
    "اولویت: high",
    "لینک آگهی: https://example.com/job",
    "<<<",
    ">>> HANDOFF: محقق حساب",
    "پرونده‌ی شرکت دوم",
    "<<<",
    ">>> HANDOFF: Nobody",
    "عنوان: x",
    "<<<",
    ">>> LESSON",
    "آگهی‌های جاب‌ویژن تاریخ دقیق دارند.",
    "<<<",
    ">>> BRIEF",
    "بریف جدید",
    "<<<",
    "STATUS: done",
  ].join("\n");
  const { result, rk, pc } = await run(reply, "completed", TEAM);
  assert.equal(result.exitCode, 0);
  const sent = rk.sent[0].text;
  assert.match(sent, /ICP: فروشگاه‌های آنلاین تهران/);
  assert.match(sent, /جابینجا منبع خوبی است/);
  assert.match(sent, /GTM Researcher — محقق حساب/);
  assert.match(sent, /GTM Scout — شکارچی فرصت \(خودت\)/);
  assert.doesNotMatch(sent, /Other/);
  assert.doesNotMatch(sent, />>> BRIEF/); // only the lead may edit the brief
  assert.doesNotMatch(sent, /وضعیت پایپلاین/);
  assert.equal(pc.created.length, 2);
  assert.deepEqual(
    { ...pc.created[0], description: undefined },
    { status: "todo", title: "پرونده‌ی دیجی‌نمونه — استخدام ۳ فروشنده", assigneeAgentId: "a2", parentId: "i1", priority: "high", description: undefined },
  );
  assert.match(pc.created[0].description, /لینک آگهی/);
  assert.match(pc.created[0].description, /از طرف SEO \(از MAY-1\)/);
  assert.equal(pc.created[1].title, "پرونده‌ی شرکت دوم");
  assert.equal(pc.created[1].priority, undefined);
  assert.deepEqual(pc.briefComments, [{ body: "📌 SEO: آگهی‌های جاب‌ویژن تاریخ دقیق دارند." }]);
  assert.deepEqual(pc.briefPatches, []);
  const comment = pc.patches[0].comment;
  assert.equal(pc.patches[0].status, "done");
  assert.match(comment, /۳ فرصت پیدا شد/);
  assert.match(comment, /MAY-11 → GTM Researcher، MAY-12 → GTM Researcher/);
  assert.match(comment, /«Nobody» پیدا نشد/);
  assert.match(comment, /فقط مدیر تیم/);
  assert.doesNotMatch(comment, />>>|<<</);
});

test("team: the lead can replace the brief and sees the open pipeline", async () => {
  const { pc, rk } = await run(">>> BRIEF\nICP: کافه‌ها\n<<<\nSTATUS: in_progress", "completed", { ...TEAM, canEditBrief: true });
  assert.deepEqual(pc.briefPatches, [{ description: "ICP: کافه‌ها" }]);
  const sent = rk.sent[0].text;
  assert.match(sent, /وضعیت پایپلاین تیم/);
  assert.match(sent, /\[گیرکرده\] MAY-20 پیام اول به الف — GTM Researcher/);
  assert.doesNotMatch(sent, /کار غیرتیمی|خود همین کار/);
  assert.match(pc.comments[0].body, /ICP: کافه‌ها/);
});

test("without a team, blocks are left as text", async () => {
  const { pc } = await run(">>> HANDOFF: Researcher\nx\n<<<\nSTATUS: done");
  assert.equal(pc.created.length, 0);
  assert.match(pc.patches[0].comment, /HANDOFF/);
});

test("runs that start together share one Rakazo sign-in", async () => {
  const { RakazoClient } = await import("../dist/server/rakazo-client.js");
  let signIns = 0;
  const r = await listen(async (req) => {
    if (req.url === "/api/auth/sign-in/email") {
      signIns++;
      await new Promise((ok) => setTimeout(ok, 50));
      return { headers: { "set-cookie": "s=2; Path=/" }, body: {} };
    }
    return { body: { json: { spaces: [{ id: "sp", name: "X" }] } } };
  });
  try {
    const clients = Array.from({ length: 9 }, () => new RakazoClient({ url: r.url, origin: "o", email: "e", password: "p" }));
    const out = await Promise.all(clients.map((c) => c.listSpaces()));
    assert.equal(out.length, 9);
    assert.equal(signIns, 1);
  } finally {
    r.server.close();
  }
});

const STANDING = { ...TEAM, standingWork: "فرصت تازه پیدا کن." };
const TIMER = { wakeReason: "timer" };

test("always-on: a timer wake with no task does the standing work and records it as a task", async () => {
  const reply = "۳ فرصت تازه\nجزئیات...\n>>> HANDOFF: Researcher\nعنوان: پرونده‌ی ج\n<<<\nSTATUS: in_review";
  const { rk, pc } = await run(reply, "completed", STANDING, TIMER);
  const sent = rk.sent[0].text;
  assert.match(sent, /کار همیشگی تو/);
  assert.match(sent, /فرصت تازه پیدا کن\./);
  assert.match(sent, /STATUS: idle/);
  assert.equal(pc.created.length, 2);
  assert.equal(pc.created[0].title, "پرونده‌ی ج");
  assert.equal("parentId" in pc.created[0] ? pc.created[0].parentId : null, null);
  assert.equal(pc.created[1].title, "۳ فرصت تازه");
  assert.equal(pc.created[1].status, "in_review");
  assert.equal(pc.created[1].assigneeAgentId, "a1");
  assert.match(pc.created[1].description, /MAY-11 → GTM Researcher/);
  assert.equal(pc.interactions.length, 1);
  assert.deepEqual(pc.patches, []);
});

test("always-on: STATUS: idle records nothing", async () => {
  const { pc } = await run("کار تازه‌ای نبود.\nSTATUS: idle", "completed", STANDING, TIMER);
  assert.equal(pc.created.length, 0);
  assert.deepEqual(pc.patches, []);
  assert.deepEqual(pc.comments, []);
});
