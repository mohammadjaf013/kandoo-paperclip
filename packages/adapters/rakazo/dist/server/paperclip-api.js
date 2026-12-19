// The few Paperclip API calls the adapter makes on the agent's behalf, with the run's agent JWT.
// The Rakazo bot never sees this token: the adapter reads the issue for the bot and writes its
// answer back, so Rakazo stays the brain and Paperclip stays the control plane.
export class PaperclipApi {
    baseUrl;
    token;
    runId;
    constructor(baseUrl, token, runId) {
        this.baseUrl = baseUrl;
        this.token = token;
        this.runId = runId;
    }
    async call(method, path, body) {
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
        if (!res.ok)
            throw new Error(`Paperclip ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
        return (text ? JSON.parse(text) : null);
    }
    issue(id) {
        return this.call("GET", `/issues/${encodeURIComponent(id)}`);
    }
    async comments(id, limit = 20) {
        const out = await this.call("GET", `/issues/${encodeURIComponent(id)}/comments?order=desc&limit=${limit}`);
        const list = Array.isArray(out) ? out : (out?.comments ?? []);
        return list.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }
    /** Best effort: the harness may already hold the checkout for this run. */
    async checkout(id, agentId) {
        await this.call("POST", `/issues/${encodeURIComponent(id)}/checkout`, {
            agentId,
            expectedStatuses: ["todo", "backlog", "blocked", "in_review", "in_progress"],
        }).catch(() => undefined);
    }
    update(id, patch) {
        return this.call("PATCH", `/issues/${encodeURIComponent(id)}`, patch);
    }
    /**
     * Paperclip only lets an agent move an issue to in_review with a review path. This one is a
     * confirmation card for the board: accept closes the loop, a rejection wakes the agent again.
     */
    requestReview(id, runId, prompt) {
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
    async agents(companyId) {
        const out = await this.call("GET", `/companies/${encodeURIComponent(companyId)}/agents`);
        return (Array.isArray(out) ? out : (out?.agents ?? []));
    }
    createIssue(companyId, input) {
        const body = { status: "todo", ...input };
        if (input.parentId === undefined)
            delete body.parentId;
        if (!input.priority)
            delete body.priority;
        return this.call("POST", `/companies/${encodeURIComponent(companyId)}/issues`, body);
    }
    async openIssues(companyId) {
        const out = await this.call("GET", `/companies/${encodeURIComponent(companyId)}/issues?status=todo,in_progress,in_review,blocked&limit=200`);
        return (Array.isArray(out) ? out : (out?.issues ?? []));
    }
    setDescription(id, description) {
        return this.call("PATCH", `/issues/${encodeURIComponent(id)}`, { description });
    }
    comment(id, body) {
        return this.call("POST", `/issues/${encodeURIComponent(id)}/comments`, { body });
    }
}
