// Team protocol for Kandoo agent teams (e.g. the GTM team in kandoo/teams/gtm).
// The Rakazo bot never gets a Paperclip token, so it acts on the team through blocks in its reply,
// which the adapter carries out with the run's agent JWT:
//
//   >>> HANDOFF: <teammate name>       a new task for that teammate (a child of the current task)
//   عنوان: <title>                      (or TITLE:) optional first line, else the first line is the title
//   اولویت: high                        (or PRIORITY:) optional
//   <body: everything the teammate needs>
//   <<<
//
//   >>> LESSON                         a lesson the whole team sees on every task (comment on the brief)
//   <<<
//
//   >>> BRIEF                          replaces the team's brand brief (only agents with canEditBrief)
//   <<<
//
// Every task the bot gets carries the brief, the latest lessons and the team roster.
export const MAX_HANDOFFS = 10;
const OPEN = /^[ \t]*>>>[ \t]*(HANDOFF|LESSON|BRIEF)\b[ \t]*[:：]?[ \t]*(.*)$/i;
const CLOSE = /^[ \t]*<<<[ \t]*$/;
const TITLE = /^\s*(?:عنوان|title)\s*[:：]\s*(.+)$/i;
const PRIORITY = /^\s*(?:اولویت|priority)\s*[:：]\s*(critical|high|medium|low|فوری|بالا|متوسط|پایین)\s*$/i;
const PRIORITY_FA = {
    فوری: "critical",
    بالا: "high",
    متوسط: "medium",
    پایین: "low",
};
/** Pulls HANDOFF / LESSON / BRIEF blocks out of a bot reply. An unclosed block runs to the end. */
export function parseTeamBlocks(reply) {
    const lines = reply.replace(/\r\n/g, "\n").split("\n");
    const out = { handoffs: [], lessons: [], brief: null, rest: "" };
    const rest = [];
    let i = 0;
    while (i < lines.length) {
        const open = lines[i].match(OPEN);
        if (!open) {
            rest.push(lines[i++]);
            continue;
        }
        const kind = open[1].toUpperCase();
        const arg = open[2].trim();
        const body = [];
        i++;
        while (i < lines.length && !CLOSE.test(lines[i]))
            body.push(lines[i++]);
        i++; // the closing line
        // A bot sometimes wraps the block in a ``` fence; drop fence lines inside the block.
        const text = body.filter((l) => !/^\s*```/.test(l)).join("\n").trim();
        if (kind === "LESSON") {
            if (text) {
                out.lessons.push(text);
                rest.push(`📌 درس ثبت شد: ${firstLine(text, 120)}`);
            }
        }
        else if (kind === "BRIEF") {
            if (text) {
                out.brief = text;
                rest.push("📋 بریف برند به‌روز شد.");
            }
        }
        else if (arg) {
            const h = parseHandoff(arg, text);
            out.handoffs.push(h);
            rest.push(`➡️ سپرده شد به ${h.to}: ${h.title}`);
        }
    }
    // Drop fence lines left around removed blocks.
    out.rest = rest
        .join("\n")
        .replace(/```[a-z]*\n\s*```/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    return out;
}
function parseHandoff(to, text) {
    const lines = text.split("\n");
    let title = null;
    let priority = null;
    const body = [];
    for (const line of lines) {
        const t = title ? null : line.match(TITLE);
        if (t) {
            title = t[1].trim();
            continue;
        }
        const p = priority ? null : line.match(PRIORITY);
        if (p) {
            const v = p[1].toLowerCase();
            priority = PRIORITY_FA[v] ?? v;
            continue;
        }
        body.push(line);
    }
    const bodyText = body.join("\n").trim();
    if (!title) {
        title = firstLine(bodyText, 120) || `کار از طرف هم‌تیمی برای ${to}`;
    }
    return { to: to.replace(/[*_`]/g, "").trim(), title: title.slice(0, 200), priority, body: bodyText };
}
function firstLine(text, max) {
    const line = text.split("\n").find((l) => l.trim())?.trim() ?? "";
    return line.length > max ? `${line.slice(0, max)}…` : line;
}
const norm = (s) => s
    .toLowerCase()
    .replace(/[\u200c\s_\-]+/g, "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک");
/**
 * Finds a teammate by the name the bot wrote: exact, then without spaces/case, then without the
 * team prefix ("Researcher" for "GTM Researcher"), then by Persian title.
 */
export function pickMember(members, ref) {
    const want = norm(ref);
    if (!want)
        return undefined;
    return (members.find((m) => norm(m.name) === want) ??
        members.find((m) => norm(m.name).endsWith(want) || want.endsWith(norm(m.name))) ??
        members.find((m) => m.title && norm(m.title) === want) ??
        members.find((m) => m.title && norm(m.title).includes(want)));
}
