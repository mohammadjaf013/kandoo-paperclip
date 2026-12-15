import type { PaperclipComment, PaperclipIssue } from "./paperclip-api.js";

export type Disposition = "done" | "blocked" | "in_review" | "in_progress";

const MAX_DESCRIPTION = 6000;
const MAX_COMMENT = 1500;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

export interface WakeInfo {
  wakeReason: string | null;
  agentName: string;
  companyName?: string | null;
  issue: PaperclipIssue | null;
  comments: PaperclipComment[];
  agentId: string;
  extraInstructions?: string;
}

/**
 * The message the Rakazo bot receives. Persian, because Kandoo's bots work in Persian.
 * It asks for one status line at the end, which the adapter turns into the issue's new status.
 */
export function buildBotMessage(w: WakeInfo): string {
  const lines: string[] = [];
  lines.push(`[کندو] یک کار از هیئت‌مدیره‌ی کندو برای ${w.agentName}.`);
  if (w.wakeReason) lines.push(`دلیل بیدار شدن: ${w.wakeReason}`);
  if (w.issue) {
    const id = w.issue.identifier ? `${w.issue.identifier} ` : "";
    lines.push("", `## کار: ${id}${w.issue.title}`);
    if (w.issue.priority) lines.push(`اولویت: ${w.issue.priority}`);
    if (w.issue.description?.trim()) lines.push("", clip(w.issue.description.trim(), MAX_DESCRIPTION));
    if (w.comments.length) {
      lines.push("", "## گفتگو تا اینجا (قدیمی به جدید)");
      for (const c of w.comments) {
        const who = c.authorAgentId === w.agentId ? "خودت" : c.authorAgentId ? "یک عامل دیگر" : "مدیر";
        lines.push(`- ${who} (${c.createdAt.slice(0, 16).replace("T", " ")}): ${clip(c.body.trim(), MAX_COMMENT)}`);
      }
    }
  } else {
    lines.push("", "کار مشخصی به تو سپرده نشده. وضعیت حوزه‌ی خودت را بررسی کن و اگر کاری لازم است انجامش بده.");
  }
  if (w.extraInstructions?.trim()) lines.push("", w.extraInstructions.trim());
  lines.push(
    "",
    "## روش کار",
    "- همین حالا با ابزارهای خودت کار را انجام بده؛ فقط برنامه ننویس مگر اینکه خواسته شده باشد.",
    "- کاری که بیرون از کسب‌وکار اثر دارد (انتشار، پیام به مشتری، پرداخت) فقط با تأیید انجام بده.",
    "- جواب نهایی‌ات کوتاه باشد: چه کردی، نتیجه با عدد، و قدم بعدی. همین جواب به‌عنوان کامنت روی کار ثبت می‌شود.",
    "- خط آخر جوابت دقیقاً یکی از این‌ها باشد:",
    "  STATUS: done        (کار تمام شد)",
    "  STATUS: in_review   (انجام شد و باید مدیر ببیند یا تأیید کند)",
    "  STATUS: blocked     (گیر کردی؛ بنویس چه چیزی لازم است و از چه کسی)",
    "  STATUS: in_progress (هنوز ادامه دارد و دفعه‌ی بعد ادامه می‌دهی)",
  );
  return lines.join("\n");
}

const STATUS_LINE = /^\s*(?:STATUS|وضعیت)\s*[:：]\s*(done|blocked|in_review|in_progress|review)\s*$/im;

/** Splits the bot's reply into the comment body and the status it asked for. */
export function parseBotReply(reply: string, fallback: Disposition): { body: string; disposition: Disposition } {
  const match = reply.match(STATUS_LINE);
  if (!match) return { body: reply.trim(), disposition: fallback };
  const raw = match[1].toLowerCase();
  const disposition = (raw === "review" ? "in_review" : raw) as Disposition;
  const body = reply.replace(STATUS_LINE, "").trim();
  return { body, disposition };
}
