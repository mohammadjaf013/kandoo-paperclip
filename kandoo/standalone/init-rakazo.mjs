#!/usr/bin/env node
// Prepares Rakazo for the team: connects the model (the `model` service) and makes one Space per
// brand in BRANDS. Idempotent. Runs inside the paperclip container (it has node and the adapter).
import { RakazoClient } from "/opt/kandoo/adapters/rakazo/dist/server/rakazo-client.js";

const rakazo = new RakazoClient({
  url: process.env.RAKAZO_URL ?? "http://api:3100",
  origin: process.env.RAKAZO_ORIGIN ?? "http://localhost:5173",
  email: process.env.RAKAZO_OWNER_EMAIL ?? "",
  password: process.env.RAKAZO_OWNER_PASSWORD ?? "",
});
// MODEL_PROVIDER=claude connects Rakazo straight to Anthropic with ANTHROPIC_API_KEY (Rakazo has the
// provider built in); anything else uses the `model` service (DeepSeek, or demo answers without a key).
// Runs on every start, so changing the provider or the key in .env and rerunning start.sh switches it.
const claude = (process.env.MODEL_PROVIDER ?? "").toLowerCase() === "claude";
const provider = claude ? "anthropic" : "local";
const model = claude ? process.env.CLAUDE_MODEL || "claude-opus-5-5" : process.env.KANDOO_MODEL_ID || "deepseek-chat";
const apiKey = claude ? (process.env.ANTHROPIC_API_KEY ?? "").trim() : process.env.RAKAZO_LOCAL_MODELS_API_KEY || "kandoo-local-model";
if (claude && !apiKey) throw new Error("MODEL_PROVIDER=claude but ANTHROPIC_API_KEY is empty in .env");
const creds = (await rakazo.rpc("models/credentials")) ?? [];
const existing = creds.find((c) => c.provider === provider);
await rakazo.rpc("models/connect", {
  provider,
  apiKey,
  credentialId: existing?.id ?? null,
  modelId: model,
  makeDefault: true,
  scope: "account",
});
// Approval checks fall back to the deployment default (the `model` service) unless set, so point
// both roles at the same model.
for (const role of ["main", "approval"]) {
  await rakazo.rpc("models/setRole", {
    role,
    scope: "account",
    primary: { provider, modelId: model },
  }).catch((e) => console.log(`rakazo: could not set ${role} model: ${e.message}`));
}
console.log(`rakazo: model ${claude ? "Claude " : ""}${model} connected`);
const brands = (process.env.BRANDS ?? "").split(",").map((b) => b.trim()).filter(Boolean);
let spaces = await rakazo.listSpaces();
for (const name of brands) {
  if (spaces.some((s) => s.name.toLowerCase() === name.toLowerCase())) continue;
  await rakazo.rpc("spaces/create", { name });
  console.log(`rakazo: Space ${name} created`);
}
spaces = await rakazo.listSpaces();
console.log(`rakazo: Spaces ${spaces.map((s) => s.name).join(", ")}`);
