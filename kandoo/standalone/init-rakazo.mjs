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
const model = process.env.KANDOO_MODEL_ID || "deepseek-chat";
const creds = (await rakazo.rpc("models/credentials")) ?? [];
if (!creds.some((c) => c.provider === "local")) {
  await rakazo.rpc("models/connect", {
    provider: "local",
    apiKey: process.env.RAKAZO_LOCAL_MODELS_API_KEY || "kandoo-local-model",
    credentialId: null,
    modelId: model,
    makeDefault: true,
  });
  console.log(`rakazo: model ${model} connected`);
}
const brands = (process.env.BRANDS ?? "").split(",").map((b) => b.trim()).filter(Boolean);
let spaces = await rakazo.listSpaces();
for (const name of brands) {
  if (spaces.some((s) => s.name.toLowerCase() === name.toLowerCase())) continue;
  await rakazo.rpc("spaces/create", { name });
  console.log(`rakazo: Space ${name} created`);
}
spaces = await rakazo.listSpaces();
console.log(`rakazo: Spaces ${spaces.map((s) => s.name).join(", ")}`);
