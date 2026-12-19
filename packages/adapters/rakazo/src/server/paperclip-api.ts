// The few Paperclip API calls the adapter makes on the agent's behalf, with the run's agent JWT.
// The Rakazo bot never sees this token: the adapter reads the issue for the bot and writes its
// answer back, so Rakazo stays the brain and Paperclip stays the control plane.

export interface PaperclipIssue {
  id: string;
  identifier?: string | null;
  title: string;
  description?: string | null;
  status: string;
  priority?: string | null;
  createdByUserId?: string | null;
}

export interface PaperclipComment {
  id: string;
  body: string;
  authorAgentId?: string | null;
  authorUserId?: string | null;
  createdAt: string;
}

export class PaperclipApi {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly runId: string,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl.replace(/\/+$/, "").replace(/\/api$/, "")}/api${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        "x-paperclip-run-id": this.runId,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Paperclip ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    return (text ? JSON.parse(text) : null) as T;
  }

  issue(id: string) {
    return this.call<PaperclipIssue>("GET", `/issues/${encodeURIComponent(id)}`);
  }

  async comments(id: string, limit = 20): Promise<PaperclipComment[]> {
    const out = await this.call<PaperclipComment[] | { comments?: PaperclipComment[] }>(
      "GET",
      `/issues/${encodeURIComponent(id)}/comments?order=desc&limit=${limit}`,
    );
    const list = Array.isArray(out) ? out : (out?.comments ?? []);
    return list.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** Best effort: the harness may already hold the checkout for this run. */
  async checkout(id: string, agentId: string): Promise<void> {
    await this.call("POST", `/issues/${encodeURIComponent(id)}/checkout`, {
      agentId,
      expectedStatuses: ["todo", "backlog", "blocked", "in_review", "in_progress"],
    }).catch(() => undefined);
  }

  update(id: string, patch: { status?: string; comment?: string; assigneeUserId?: string }) {
    return this.call("PATCH", `/issues/${encodeURIComponent(id)}`, patch);
  }

  /**
   * Paperclip only lets an agent move an issue to in_review with a review path. This one is a
   * confirmation card for the board: accept closes the loop, a rejection wakes the agent again.
   */
  requestReview(id: string, runId: string, prompt: string) {
    return this.call("POST", `/issues/${encodeURIComponent(id)}/interactions`, {
      kind: "request_confirmation",
      idempotencyKey: `rakazo:${id}:${runId}`,
      sourceRunId: runId,
      title: "بررسی کار ربات",
      continuationPolicy: "wake_assignee",
      payload: {
        version: 1,
        prompt: prompt.slice(0, 1000),
        acceptLabel: "تأیید",
        rejectLabel: "نیاز به اصلاح",
        allowDeclineReason: true,
      },
    });
  }

  async agents(companyId: string): Promise<Array<{ id: string; name: string; title?: string | null; status?: string; adapterType?: string; adapterConfig?: Record<string, unknown> | null }>> {
    const out = await this.call<unknown>("GET", `/companies/${encodeURIComponent(companyId)}/agents`);
    return (Array.isArray(out) ? out : ((out as { agents?: unknown[] })?.agents ?? [])) as never;
  }

  createIssue(
    companyId: string,
    input: { title: string; description: string; assigneeAgentId: string; parentId?: string | null; priority?: string | null; status?: string },
  ) {
    const body: Record<string, unknown> = { status: "todo", ...input };
    if (input.parentId === undefined) delete body.parentId;
    if (!input.priority) delete body.priority;
    return this.call<PaperclipIssue>("POST", `/companies/${encodeURIComponent(companyId)}/issues`, body);
  }

  async openIssues(companyId: string): Promise<Array<PaperclipIssue & { assigneeAgentId?: string | null; updatedAt?: string }>> {
    const out = await this.call<unknown>(
      "GET",
      `/companies/${encodeURIComponent(companyId)}/issues?status=todo,in_progress,in_review,blocked&limit=200`,
    );
    return (Array.isArray(out) ? out : ((out as { issues?: unknown[] })?.issues ?? [])) as never;
  }

  setDescription(id: string, description: string) {
    return this.call("PATCH", `/issues/${encodeURIComponent(id)}`, { description });
  }

  comment(id: string, body: string) {
    return this.call("POST", `/issues/${encodeURIComponent(id)}/comments`, { body });
  }
}
