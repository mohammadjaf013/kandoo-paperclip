// Minimal client for Rakazo's API (v0.12): email sign-in with a session cookie, then oRPC calls at
// /rpc/<path> with the body {json: input}. The header x-rakazo-space-id picks the Space.
// No dependencies: Node's fetch only, so the adapter loads from any directory.

export interface RakazoConnection {
  url: string;
  origin: string;
  email: string;
  password: string;
}

export interface RakazoSpace {
  id: string;
  name: string;
}

export interface RakazoBot {
  id: string;
  spaceId: string;
  name: string;
  description?: string;
  archivedAt?: string | null;
}

export type RakazoRunStatus =
  | "queued"
  | "leased"
  | "running"
  | "waiting_input"
  | "waiting_takeover"
  | "completed"
  | "failed"
  | "cancelled";

export interface RakazoRun {
  id: string;
  botId: string;
  threadId: string;
  status: RakazoRunStatus;
  modelProvider: string | null;
  modelId: string | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface RakazoRunSummary {
  runId: string;
  botId: string;
  threadId: string;
  status: RakazoRunStatus;
  agentMessage?: string | null;
  updatedAt?: string;
}

export interface RakazoMessageBlock {
  kind: string;
  text?: string;
  lines?: Array<{ k: string; v: string }>;
  question?: string;
  [key: string]: unknown;
}

export interface RakazoMessage {
  id: string;
  seq: number;
  role: "user" | "bot" | "system";
  blocks: RakazoMessageBlock[];
  botId?: string;
  runId?: string;
  createdAt: string;
}

export interface RakazoThreadSnapshot {
  threadId: string;
  cursor: number;
  messages: RakazoMessage[];
  run: RakazoRun | null;
  activeRuns?: RakazoRun[];
}

export class RakazoError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string,
  ) {
    super(message);
    this.name = "RakazoError";
  }
}

const TERMINAL: ReadonlySet<RakazoRunStatus> = new Set(["completed", "failed", "cancelled"]);
export const isTerminalRunStatus = (status: RakazoRunStatus) => TERMINAL.has(status);

// One session per Rakazo account, shared by every run in this server process.
const cookies = new Map<string, string>();
const sessionKey = (c: RakazoConnection) => `${c.url}|${c.email}`;
// One sign-in at a time per account: a team waking together would otherwise sign in once per run
// and hit Rakazo's sign-in rate limit (429).
const signingIn = new Map<string, Promise<void>>();

export class RakazoClient {
  constructor(
    private readonly conn: RakazoConnection,
    private readonly signal?: AbortSignal,
  ) {}

  private async post(path: string, body: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.conn.url.replace(/\/+$/, "") + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: this.conn.origin,
        cookie: cookies.get(sessionKey(this.conn)) ?? "",
        ...headers,
      },
      body: JSON.stringify(body),
      signal: this.signal,
    });
    const setCookie = res.headers.getSetCookie?.() ?? [];
    if (setCookie.length) {
      cookies.set(sessionKey(this.conn), setCookie.map((c) => c.split(";")[0]).join("; "));
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { res, data, text };
  }

  /** Signs in, sharing one in-flight sign-in between every run of this process. */
  async signIn(): Promise<void> {
    const key = sessionKey(this.conn);
    const pending = signingIn.get(key);
    if (pending) return pending;
    const p = this.doSignIn().finally(() => signingIn.delete(key));
    signingIn.set(key, p);
    return p;
  }

  private async doSignIn(): Promise<void> {
    cookies.delete(sessionKey(this.conn));
    const { res, text } = await this.post("/api/auth/sign-in/email", {
      email: this.conn.email,
      password: this.conn.password,
    });
    if (!res.ok) {
      throw new RakazoError(
        `Rakazo sign-in failed (${res.status}): ${text.slice(0, 200)}`,
        res.status,
        "rakazo_auth_failed",
      );
    }
  }

  /** Calls an oRPC procedure, signing in first or again when the session is missing or expired. */
  async rpc<T>(method: string, input?: unknown, spaceId?: string): Promise<T> {
    if (!cookies.has(sessionKey(this.conn))) await this.signIn();
    const headers: Record<string, string> = spaceId ? { "x-rakazo-space-id": spaceId } : {};
    const body = input === undefined ? {} : { json: input };
    const sentCookie = cookies.get(sessionKey(this.conn));
    let out = await this.post(`/rpc/${method}`, body, headers);
    if (out.res.status === 401) {
      // Another run may have signed in again already.
      if (cookies.get(sessionKey(this.conn)) === sentCookie) await this.signIn();
      out = await this.post(`/rpc/${method}`, body, headers);
    }
    if (!out.res.ok) {
      const json = out.data as { json?: { message?: string; code?: string } } | null;
      throw new RakazoError(
        `Rakazo ${method} failed (${out.res.status}): ${json?.json?.message ?? out.text.slice(0, 300)}`,
        out.res.status,
        json?.json?.code ?? "rakazo_rpc_failed",
      );
    }
    return (out.data as { json: T } | null)?.json as T;
  }

  async listSpaces(): Promise<RakazoSpace[]> {
    const nav = await this.rpc<{ spaces: RakazoSpace[] }>("spaces/list");
    return nav?.spaces ?? [];
  }

  async listBots(spaceId: string): Promise<RakazoBot[]> {
    const bots = (await this.rpc<RakazoBot[]>("bots/list", undefined, spaceId)) ?? [];
    return bots.filter((b) => !b.archivedAt);
  }

  /** Creates a bot in a Space. `spawnKey` makes it idempotent within the Space. */
  async createBot(
    spaceId: string,
    input: { name: string; description?: string; instructions?: string; spawnKey?: string; notifyOnFinish?: boolean; dailyCheckIns?: boolean },
  ): Promise<RakazoBot> {
    return this.rpc<RakazoBot>("bots/create", { notifyOnFinish: false, dailyCheckIns: false, fleetManagement: false, ...input }, spaceId);
  }

  async updateBot(spaceId: string, input: { botId: string; description?: string; instructions?: string }) {
    return this.rpc<RakazoBot>("bots/update", input, spaceId);
  }

  async send(spaceId: string, botId: string, text: string) {
    return this.rpc<{ taskId: string; runId: string; seq: number }>(
      "threads/send",
      { botId, text },
      spaceId,
    );
  }

  async thread(spaceId: string, botId: string): Promise<RakazoThreadSnapshot> {
    return this.rpc<RakazoThreadSnapshot>("threads/get", { botId }, spaceId);
  }

  /**
   * A run's status from the runs list (active first, then recent). threads/get does not reliably
   * carry a finished run, so this is the source of truth for when a run is over.
   */
  async runStatus(spaceId: string, runId: string): Promise<RakazoRunSummary | null> {
    for (const filter of ["active", "recent"] as const) {
      const out = await this.rpc<{ runs: RakazoRunSummary[] }>("runs/list", { filter }, spaceId);
      const hit = out?.runs?.find((r) => r.runId === runId);
      if (hit) return hit;
    }
    return null;
  }

  async stop(spaceId: string, botId: string): Promise<void> {
    await this.rpc("threads/stop", { botId }, spaceId).catch(() => undefined);
  }
}

/** Finds a Space by id or by name (case-insensitive). */
export function pickSpace(spaces: RakazoSpace[], ref: string): RakazoSpace | undefined {
  const want = ref.trim().toLowerCase();
  return spaces.find((s) => s.id === ref) ?? spaces.find((s) => s.name.trim().toLowerCase() === want);
}

/** Finds a bot by id or by name (case-insensitive). */
export function pickBot(bots: RakazoBot[], ref: string): RakazoBot | undefined {
  const want = ref.trim().toLowerCase();
  return bots.find((b) => b.id === ref) ?? bots.find((b) => b.name.trim().toLowerCase() === want);
}

/** Plain text of a bot message: text blocks, card lines and questions. */
export function messageText(message: RakazoMessage): string {
  const parts: string[] = [];
  for (const block of message.blocks) {
    if (block.kind === "text" && typeof block.text === "string") parts.push(block.text);
    else if (block.kind === "card" && Array.isArray(block.lines)) {
      parts.push(block.lines.map((l) => `${l.k}: ${l.v}`).join("\n"));
    } else if (block.kind === "ask" && typeof block.question === "string") parts.push(block.question);
  }
  return parts.join("\n\n").trim();
}
