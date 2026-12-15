#!/usr/bin/env node
// Registers Kandoo's external adapters (mounted under /opt/kandoo/adapters) in Paperclip's adapter
// plugin store, $PAPERCLIP_HOME/adapter-plugins.json, before the server starts. Idempotent.
import fs from "node:fs";
import path from "node:path";

const home = process.env.PAPERCLIP_HOME || "/paperclip";
const store = path.join(home, "adapter-plugins.json");
const adapters = [
  { packageName: "@kandoo/paperclip-adapter-rakazo", localPath: "/opt/kandoo/adapters/rakazo", type: "rakazo" },
];

let records = [];
try {
  records = JSON.parse(fs.readFileSync(store, "utf8"));
  if (!Array.isArray(records)) records = [];
} catch {
  records = [];
}
for (const a of adapters) {
  if (!fs.existsSync(path.join(a.localPath, "dist/index.js"))) {
    console.error(`kandoo: adapter ${a.type} is not built at ${a.localPath}/dist; skipping`);
    continue;
  }
  const i = records.findIndex((r) => r.type === a.type);
  const rec = { ...a, installedAt: i >= 0 ? records[i].installedAt : new Date().toISOString() };
  if (i >= 0) records[i] = { ...records[i], ...rec };
  else records.push(rec);
}
fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(store, JSON.stringify(records, null, 2) + "\n");
console.log(`kandoo: adapters registered: ${records.map((r) => r.type).join(", ")}`);
