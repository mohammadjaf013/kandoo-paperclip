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
  const state = { patches: [], comments: [], interactions: [] };
  const handler = async (req, body) => {
    assert.equal(req.headers.authorization, "Bearer jwt");
    if (req.method === "GET" && req.url === "/api/issues/i1") return { body: { id: "i1", identifier: "MAY-1", title: "سئوی صفحه‌ی سریال", description: "عنوان و متا را بهتر کن", status: "todo" } };
    if (req.method === "GET" && req.url.startsWith("/api/issues/i1/comments")) return { body: [{ id: "c1", body: "زود", authorUserId: "u", createdAt: "2026-12-15T08:00:00Z" }] };
    if (req.method === "POST" && req.url === "/api/issues/i1/checkout") return { body: {} };
    if (req.method === "PATCH" && req.url === "/api/issues/i1") { state.patches.push(body); return { body: {} }; }
    if (req.method === "POST" && req.url === "/api/issues/i1/comments") { state.comments.push(body); return { body: {} }; }
    if (req.method === "POST" && req.url === "/api/issues/i1/interactions") { state.interactions.push(body); return { body: {} }; }
    return { status: 404, body: {} };
  };
  return { state, handler };
}

async function run(reply, finalStatus) {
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
      config: { rakazoUrl: r.url, email: "o@x", space: "mayava", bot: "Mayava SEO", paperclipApiUrl: p.url, pollIntervalMs: 500 },
      context: { issueId: "i1", wakeReason: "assignment" },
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
