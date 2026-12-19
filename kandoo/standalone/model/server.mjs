// The model endpoint Rakazo talks to (OpenAI-compatible, /v1).
// With MODEL_API_KEY set it forwards every call to MODEL_URL (DeepSeek by default) and maps the
// model name to MODEL_ID. Without a key it answers as a scripted demo team, so the whole GTM
// pipeline can be watched end to end with no account; demo answers say «دمو» and are not real work.
import { createServer } from "node:http";

const KEY = process.env.MODEL_API_KEY ?? "";
const URL_ = (process.env.MODEL_URL || "https://api.deepseek.com/v1").replace(/\/+$/, "");
const MODEL_ID = process.env.MODEL_ID || "deepseek-chat";
const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("") : "");

const demo = {
  "GTM Lead": (u) => u.includes("شروع تیم") ? `(دمو) بریف اولیه و کار اول تیم.
>>> BRIEF
(دمو) برند در یک جمله: ...
ICP: کسب‌وکارهای آنلاین ۱۰ تا ۵۰ نفره در تهران.
نشانه‌های خرید: استخدام کارشناس فروش، افتتاح شعبه.
لحن: صمیمی، دقیق، بی‌اغراق.
<<<
>>> HANDOFF: Scout
عنوان: ۱۰ فرصت داغ این هفته
اولویت: high
با معیارهای بریف فرصت پیدا کن.
<<<
>>> HANDOFF: Content
عنوان: تقویم محتوای ۲ هفته
تقویم ۲ هفته بر اساس بریف.
<<<
>>> HANDOFF: AI Search
عنوان: سنجش پایه‌ی دیده‌شدن در جست‌وجوی AI
۲۰ سؤال بساز و بسنج.
<<<
STATUS: in_review` : `(دمو) پایپلاین را مرور کردم؛ گیر جدی نیست.\nSTATUS: done`,
  "GTM Scout": () => {
    const n = Math.floor(Math.random() * 900 + 100);
    return `(دمو) فرصت تازه: شرکت نمونه ${n}
| شرکت | نشانه | امتیاز |
|---|---|---|
| شرکت نمونه ${n} | استخدام ۲ کارشناس فروش | ۸۲ |
>>> HANDOFF: Researcher
عنوان: پرونده‌ی شرکت نمونه ${n} — استخدام فروش
اولویت: high
نشانه: آگهی استخدام (دمو، لینک واقعی ندارد).
<<<
STATUS: done`;
  },
  "GTM Researcher": (u) => `(دمو) پرونده آماده شد.\n>>> HANDOFF: Writer\nعنوان: پیام اول — ${pick(u)}\nقلاب: استخدام اخیر (دمو).\n<<<\nSTATUS: done`,
  "GTM Writer": (u) => `(دمو) دو نسخه نوشتم.\n>>> HANDOFF: Editor\nعنوان: ویرایش — ${pick(u)}\nنسخه ۱: دیدم این ماه برای فروش استخدام دارید...\n<<<\nSTATUS: done`,
  "GTM Editor": (u) => `(دمو) ۲۵٪ کوتاه‌تر شد.\n>>> HANDOFF: Scorer\nعنوان: نمره — ${pick(u)}\nنسخه‌ی نهایی: ...\n<<<\nSTATUS: done`,
  "GTM Scorer": (u) => `(دمو) نمره ۸۴ از ۱۰۰ — قبول.\n>>> HANDOFF: Follow-up\nعنوان: پیگیری — ${pick(u)}\nپیام اول تأییدشده (دمو).\n<<<\nSTATUS: in_review`,
  "GTM Follow-up": () => `(دمو) دنباله‌ی ۴ پیگیری (روز ۳، ۷، ۱۴، ۲۱) آماده است.\nSTATUS: in_review`,
  "GTM Content": () => `(دمو) پست لینکدین: سه اشتباه رایج در فروش آنلاین\nمتن پست...\nSTATUS: in_review`,
  "GTM AI Search": () => `(دمو) برند در ۳ از ۲۰ سؤال آمد.\n>>> LESSON\n(دمو) امتیاز پایه‌ی دیده‌شدن ۱۵٪.\n<<<\nSTATUS: done`,
};
function pick(u) {
  const m = u.match(/## کار: \S+ (.+)/);
  return (m?.[1] ?? "").replace(/^(پرونده‌ی|پیام اول —|ویرایش —|نمره —)\s*/, "").slice(0, 60);
}
const DEMO_NOTICE = `⚠️ حالت دمو: هیچ مدل واقعی وصل نیست (کلید DeepSeek داده نشده)، پس این جواب واقعی نیست و ربات‌ها فکر نمی‌کنند.
برای روشن کردن مغز واقعی، در پوشه‌ی kandoo/standalone یکی از این دو را بزن:
  bash start.sh            (کلید DeepSeek را می‌پرسد و اعمال می‌کند)
یا MODEL_API_KEY=sk-... را در فایل .env بگذار و بزن: docker compose up -d model
STATUS: done`;

/** A person is talking to the bot (chat or a comment), not a teammate handing over work. */
function humanSpoke(last) {
  const conv = last.split("## گفتگو تا اینجا")[1];
  if (!conv) return false;
  const lines = conv.split("\n").filter((l) => /^- (مدیر|خودت|یک عامل دیگر) \(/.test(l));
  return lines.length > 0 && lines.at(-1).startsWith("- مدیر");
}

function demoReply(msgs) {
  const sys = msgs.filter((m) => m.role === "system").map((m) => text(m.content)).join("\n");
  const last = msgs.filter((m) => m.role === "user").map((m) => text(m.content)).at(-1) ?? "";
  const who = (sys.match(/تو «(GTM [^»]+)»/) ?? [])[1];
  if (!who || !demo[who] || !last.includes("[کندو]")) return DEMO_NOTICE;
  if (humanSpoke(last) || (!last.includes("## کار:") && !last.includes("کار همیشگی تو"))) return DEMO_NOTICE;
  if (last.includes("کار همیشگی تو")) {
    if (who === "GTM Scout" || who === "GTM Lead") return demo[who](last);
    if (who === "GTM Content" && Math.random() < 0.5) return demo[who](last);
    return "(دمو) کار تازه‌ای نبود.\nSTATUS: idle";
  }
  return demo[who](last);
}

createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  if (req.url.endsWith("/models")) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ object: "list", data: [{ id: MODEL_ID, object: "model" }] }));
  }
  if (req.url === "/health") return res.end("ok");
  const j = body ? JSON.parse(body) : {};
  if (KEY) {
    j.model = MODEL_ID;
    const up = await fetch(`${URL_}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
      body: JSON.stringify(j),
    }).catch((e) => ({ ok: false, status: 502, headers: new Headers(), body: null, text: async () => String(e) }));
    res.writeHead(up.status, { "content-type": up.headers.get("content-type") ?? "application/json" });
    if (!up.body) return res.end(await up.text());
    for await (const chunk of up.body) res.write(chunk);
    return res.end();
  }
  const reply = demoReply(j.messages ?? []);
  const id = "demo" + Date.now();
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  if (!j.stream) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ id, object: "chat.completion", model: j.model, choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }], usage }));
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
  for (const piece of reply.match(/[\s\S]{1,40}/g)) send({ id, object: "chat.completion.chunk", model: j.model, choices: [{ index: 0, delta: { content: piece } }] });
  send({ id, object: "chat.completion.chunk", model: j.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  send({ id, object: "chat.completion.chunk", model: j.model, choices: [], usage });
  res.end("data: [DONE]\n\n");
}).listen(8080, () => console.log(KEY ? `model: forwarding to ${URL_} as ${MODEL_ID}` : "model: demo mode (no MODEL_API_KEY)"));
