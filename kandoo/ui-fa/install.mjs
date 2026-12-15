// Kandoo: installs the Persian UI layer into the upstream image's built UI at container start.
// Idempotent; PAPERCLIP_UI_LOCALE=en removes it again. PAPERCLIP_UI_DIR=ltr keeps left-to-right.
import fs from "node:fs";
import path from "node:path";

const src = path.dirname(new URL(import.meta.url).pathname);
const dist = process.env.PAPERCLIP_UI_DIST || "/app/ui/dist";
const index = path.join(dist, "index.html");
const START = "<!-- KANDOO_FA_START -->";
const END = "<!-- KANDOO_FA_END -->";

if (!fs.existsSync(index)) {
  console.warn(`[kandoo-fa] ${index} not found, Persian UI skipped`);
  process.exit(0);
}
let html = fs.readFileSync(index, "utf8");
const at = html.indexOf(START);
if (at >= 0) html = html.slice(0, at) + html.slice(html.indexOf(END) + END.length);

const locale = (process.env.PAPERCLIP_UI_LOCALE || "fa").toLowerCase();
if (locale === "fa") {
  const out = path.join(dist, "kandoo");
  fs.mkdirSync(out, { recursive: true });
  const dict = JSON.parse(fs.readFileSync(path.join(src, "fa.json"), "utf8"));
  const dir = (process.env.PAPERCLIP_UI_DIR || "rtl").toLowerCase() === "ltr" ? "ltr" : "rtl";
  const runtime = fs.readFileSync(path.join(src, "runtime.js"), "utf8");
  const js = `window.__KANDOO_FA__=${JSON.stringify(dict)};\nwindow.__KANDOO_FA_OPTS__=${JSON.stringify({ dir })};\n${runtime}`;
  fs.writeFileSync(path.join(out, "fa.js"), js);
  for (const f of ["fa.css", "Vazirmatn.woff2", "Vazirmatn-OFL.txt"]) fs.copyFileSync(path.join(src, f), path.join(out, f));
  const v = Date.now().toString(36);
  const tag = `${START}<link rel="preload" href="/kandoo/Vazirmatn.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/kandoo/fa.css?v=${v}"><script src="/kandoo/fa.js?v=${v}"></script>${END}`;
  html = html.replace(/<head>/i, (h) => `${h}\n    ${tag}`);
  console.log(`[kandoo-fa] Persian UI on (${Object.keys(dict).length} strings, ${dir})`);
} else {
  console.log("[kandoo-fa] Persian UI off");
}
fs.writeFileSync(index, html);
