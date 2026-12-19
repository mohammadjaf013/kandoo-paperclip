/* Kandoo: Persian layer for the upstream Paperclip UI.
 * install.mjs prepends `window.__KANDOO_FA__ = {...}` (fa.json) and serves this as /kandoo/fa.js.
 * It translates the UI's own English labels in place; user and bot text is left as written. */
(function () {
  "use strict";
  var dict = window.__KANDOO_FA__ || {};
  var opts = window.__KANDOO_FA_OPTS__ || {};
  var lower = Object.create(null);
  Object.keys(dict).forEach(function (k) { lower[k.toLowerCase()] = dict[k]; });

  var SKIP = "script,style,textarea,input,code,pre,kbd,samp,[contenteditable=''],[contenteditable='true'],.ProseMirror,.cm-editor,[data-kandoo-notr]";
  var ATTRS = ["placeholder", "title", "aria-label", "aria-description", "data-tooltip"];
  var MONTHS = { Jan: "ژانویه", Feb: "فوریه", Mar: "مارس", Apr: "آوریل", May: "مه", Jun: "ژوئن", Jul: "ژوئیه", Aug: "اوت", Sep: "سپتامبر", Oct: "اکتبر", Nov: "نوامبر", Dec: "دسامبر" };
  var UNITS = { s: "ثانیه", m: "دقیقه", h: "ساعت", d: "روز", w: "هفته", mo: "ماه", y: "سال",
    sec: "ثانیه", second: "ثانیه", seconds: "ثانیه", min: "دقیقه", mins: "دقیقه", minute: "دقیقه", minutes: "دقیقه",
    hr: "ساعت", hrs: "ساعت", hour: "ساعت", hours: "ساعت", day: "روز", days: "روز", week: "هفته", weeks: "هفته",
    month: "ماه", months: "ماه", year: "سال", years: "سال" };

  function word(s) {
    if (s == null) return s;
    var t = s.trim();
    if (!t) return s;
    return look(t) || t;
  }
  // Exact match; a lowercase string may also use a capitalised entry ("done" -> "Done").
  function look(t) {
    return dict[t] || (t === t.toLowerCase() ? lower[t] : null) || null;
  }
  // A name or short label (not an English sentence) is safe to keep inside a Persian frame.
  function nameLike(s) {
    return !!look(s) || (!/[.!?]$/.test(s) && !/(^|\s)(a|an|the|to|and|or|with|for|of|your|in|on|from|by|is|are)\s/i.test(" " + s + " "));
  }
  function ago(n, u) { return n + " " + (UNITS[u] || u) + " پیش"; }
  function count(n, fa) { return n + " " + fa; }

  // Dynamic labels: the UI builds these from names and numbers.
  var ROLES = "CEO|CMO|CTO|CFO|COO|Researcher|Engineer|General|Designer|PM|QA|DevOps";
  var PATTERNS = [
    [/^Open (.+) organization switcher$/, function (m) { return "تغییر سازمان (" + m[1] + ")"; }],
    [new RegExp("^(" + ROLES + ") - (.+)$"), function (m) { return word(m[1]) + " · " + m[2]; }],
    [/^(\d+) more active\/recent runs?$/, function (m) { return m[1] + " اجرای فعال یا اخیر دیگر"; }],
    [/^for (\d+) (seconds?|minutes?|hours?|days?)$/, function (m) { return "به مدت " + m[1] + " " + UNITS[m[2].toLowerCase()]; }],
    [/^Open task (\S+) \((.+)\)$/, function (m) { return "باز کردن کار " + m[1] + " (" + word(m[2]) + ")"; }],
    [/^(Pin|Unpin) (.+) (to|from) sidebar$/, function (m) { return (m[1] === "Pin" ? "سنجاق کردن " : "برداشتن سنجاق ") + m[2] + " در نوار کناری"; }],
    [/^Change status \(current: (.+)\)$/, function (m) { return "تغییر وضعیت (اکنون: " + word(m[1]) + ")"; }],
    [/^Change priority \(current: (.+)\)$/, function (m) { return "تغییر اولویت (اکنون: " + word(m[1]) + ")"; }],
    [/^Group (.+) \(currently (.+)\)$/, function (m) { return "گروه‌بندی " + word(m[1]) + " (اکنون: " + word(m[2]) + ")"; }],
    [/^Open (.+) harness settings$/, function (m) { return "تنظیمات اجرای " + m[1]; }],
    [/^(\d+)\s*(s|m|h|d|w|mo|y|sec|mins?|minutes?|hrs?|hours?|days?|weeks?|months?|years?) ago$/i, function (m) { return ago(m[1], m[2].toLowerCase()); }],
    [/^in (\d+)\s*(s|m|h|d|w|mo|y|mins?|minutes?|hrs?|hours?|days?|weeks?|months?|years?)$/i, function (m) { return m[1] + " " + (UNITS[m[2].toLowerCase()] || m[2]) + " دیگر"; }],
    [/^(a|an|one) (minute|hour|day|week|month|year) ago$/i, function (m) { return ago(1, m[2].toLowerCase()); }],
    [/^(Finished|Started|Updated|Created|Completed|Failed|Queued|Last run|Last active|Edited) (.+)$/, function (m) {
      if (!nameLike(m[2])) return null;
      var v = { Finished: "پایان", Started: "شروع", Updated: "به‌روزرسانی", Created: "ایجاد", Completed: "تکمیل", Failed: "شکست", Queued: "در صف،", "Last run": "آخرین اجرا", "Last active": "آخرین فعالیت", Edited: "ویرایش" }[m[1]];
      return v + " " + tr0(m[2]);
    }],
    [/^changed status from (.+) to (.+?)( on)?$/, function (m) { return "وضعیت را از «" + word(m[1]) + "» به «" + word(m[2]) + "» تغییر داد" + (m[3] ? " در" : ""); }],
    [/^changed priority from (.+) to (.+?)( on)?$/, function (m) { return "اولویت را از «" + word(m[1]) + "» به «" + word(m[2]) + "» تغییر داد" + (m[3] ? " در" : ""); }],
    [/^(commented on|checked out|created|updated|assigned|reassigned|closed|reopened|mentioned you in|requested review on|approved|rejected|completed|started)$/, function (m) {
      return { "commented on": "نظر داد در", "checked out": "برداشت", created: "ساخت", updated: "به‌روز کرد", assigned: "واگذار کرد", reassigned: "دوباره واگذار کرد", closed: "بست", reopened: "دوباره باز کرد", "mentioned you in": "شما را نام برد در", "requested review on": "بازبینی خواست برای", approved: "تأیید کرد", rejected: "رد کرد", completed: "تکمیل کرد", started: "شروع کرد" }[m[1]];
    }],
    [/^Change view — currently (.+)$/, function (m) { return "تغییر نما (اکنون: " + word(m[1]) + ")"; }],
    [/^(Open chat with|Chat with|Work with|Message|Talk to) (.+)$/, function (m) { if (!nameLike(m[2])) return null; return "گفتگو با " + m[2]; }],
    [/^(Select|Pin|Unpin|Open|Edit|Delete|Remove|Archive|Configure|Pause|Resume|Wake|Assign to) (.+)$/, function (m) {
      if (!nameLike(m[2])) return null;
      var v = { Select: "انتخاب", Pin: "سنجاق", Unpin: "برداشتن سنجاق", Open: "باز کردن", Edit: "ویرایش", Delete: "حذف", Remove: "حذف", Archive: "بایگانی", Configure: "پیکربندی", Pause: "توقف", Resume: "ادامه", Wake: "بیدار کردن", "Assign to": "واگذاری به" }[m[1]];
      return v + " " + tr0(m[2]);
    }],
    [/^(Connect|Add key|See all|Install|Manage) (.+)$/, function (m) {
      if (!nameLike(m[2])) return null;
      return { Connect: "اتصال", "Add key": "افزودن کلید", "See all": "همه‌ی", Install: "نصب", Manage: "مدیریت" }[m[1]] + " " + word(m[2]);
    }],
    [/^(Drag to reorder|Reorder pinned) (.+)$/, function (m) { return "جابه‌جایی " + word(m[2]); }],
    [/^(.+) costs$/, function (m) { if (!nameLike(m[1])) return null; return "هزینه‌های " + m[1]; }],
    [/^(.+): sort (ascending|descending)$/, function (m) { return word(m[1]) + ": مرتب‌سازی " + (m[2] === "ascending" ? "صعودی" : "نزولی"); }],
    [/^Filter (.+?) by (.+?), (.+)$/, function (m) { return "فیلتر " + word(m[1]) + " بر اساس " + word(m[2]) + "، " + word(m[3]); }],
    [/^Group (.+?), (.+)$/, function (m) { return "گروه‌بندی " + word(m[1]) + "، " + word(m[2]); }],
    [/^(.+) — (Succeeded|Failed|Running|Queued|Cancelled|Timed out)([.·] ?)(.*)$/, function (m) { return m[1] + " — " + word(m[2]) + (m[4] ? " · " + tr0(m[4]) : ""); }],
    [/^\$([\d.,]+) estimated in range$/, function (m) { return "$" + m[1] + " برآورد در این بازه"; }],
    [/^(\d+) total events in range$/, function (m) { return m[1] + " رویداد در این بازه"; }],
    [/^(\d+) runs? cost unavailable$/, function (m) { return "هزینه‌ی " + m[1] + " اجرا در دسترس نیست"; }],
    [/^(\d+) (agents?|runs?|issues?|tasks?|projects?|goals?|routines?|comments?|members?|companies|company|approvals?|decisions?|events?|items?|selected|more|unread|open|done|failed|active|pending|tools?|skills?|files?|days?|hours?|minutes?)$/i, function (m) {
      var k = m[2].toLowerCase().replace(/s$/, "");
      var w = { agent: "ایجنت", run: "اجرا", issue: "کار", task: "کار", project: "پروژه", goal: "هدف", routine: "روال", comment: "نظر", member: "عضو", companie: "سازمان", company: "سازمان", approval: "تأیید", decision: "تصمیم", event: "رویداد", item: "مورد", selected: "انتخاب‌شده", more: "مورد دیگر", unread: "خوانده‌نشده", open: "باز", done: "انجام‌شده", failed: "ناموفق", active: "فعال", pending: "در انتظار", tool: "ابزار", skill: "مهارت", file: "فایل", day: "روز", hour: "ساعت", minute: "دقیقه" }[k] || m[2];
      return count(m[1], w);
    }],
    [/^(\d{4}-\d{2}-\d{2}): (\d+) (runs?|issues?)$/, function (m) { return m[1] + ": " + m[2] + " " + (/^run/.test(m[3]) ? "اجرا" : "کار"); }],
    [/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})(, (\d{4}))?$/, function (m) { return m[2] + " " + MONTHS[m[1]] + (m[4] ? " " + m[4] : ""); }],
    [/^(.+) task group$/, function (m) { return "گروه کار " + m[1]; }],
    [/^(.+) · (.+)$/, function (m) { var a = tr0(m[1]), b = tr0(m[2]); return (a === m[1] && b === m[2]) ? null : a + " · " + b; }],
    [/^(.+): (.+)$/, function (m) { var a = look(m[1]); return a ? a + ": " + tr0(m[2]) : null; }]
  ];

  // Translate one trimmed string; returns it unchanged when nothing applies.
  // Text that starts with a number or a Latin name but reads as Persian gets a right-to-left mark,
  // so it also reads right inside left-to-right boxes ("41 دقیقه پیش").
  function rtl(s) {
    return /[\u0600-\u06FF]/.test(s) && !/^[^A-Za-z0-9]*[\u0600-\u06FF]/.test(s) && s.charAt(0) !== "\u200F" ? "\u200F" + s : s;
  }
  function tr(t) { return rtl(tr0(t)); }
  function tr0(t) {
    var hit = look(t);
    if (hit) return hit;
    var tail = /^(.*?)(\s*(?:…|\.\.\.|:|\?|!|\.))$/.exec(t);
    if (tail && tail[1]) {
      var h = look(tail[1]);
      if (h) return h + tail[2].trim().replace("?", "؟");
    }
    if (!/[A-Za-z]/.test(t)) return t;
    for (var i = 0; i < PATTERNS.length; i++) {
      var m = PATTERNS[i][0].exec(t);
      if (m) { var r = PATTERNS[i][1](m); if (r != null && r !== t) return r; }
    }
    return t;
  }

  function trKeepSpace(s) {
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    if (!m[2] || m[2].length > 400) return s;
    var norm = m[2].replace(/\s+/g, " ");
    var out = tr(norm);
    return out === norm ? s : m[1] + out + m[3];
  }

  function skipped(el) { return !el || (el.closest && el.closest(SKIP)); }

  function doText(node) {
    var v = node.nodeValue;
    if (!v || !/[A-Za-z]/.test(v) || skipped(node.parentElement)) return;
    var out = trKeepSpace(v);
    if (out !== v) node.nodeValue = out;
  }
  function doAttrs(el) {
    if (skipped(el) && !(el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i], v = el.getAttribute(a);
      if (v && /[A-Za-z]/.test(v)) { var out = trKeepSpace(v); if (out !== v) el.setAttribute(a, out); }
    }
    if ((el.tagName === "INPUT") && (el.type === "button" || el.type === "submit") && el.value) {
      var o = trKeepSpace(el.value); if (o !== el.value) el.value = o;
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    if (root.nodeType === 1) doAttrs(root);
    var w = document.createTreeWalker(root, 5 /* element | text */);
    var n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }

  function setRoot() {
    var html = document.documentElement;
    if (html.getAttribute("lang") !== "fa") html.setAttribute("lang", "fa");
    var dir = opts.dir || "rtl";
    if (html.getAttribute("dir") !== dir) html.setAttribute("dir", dir);
  }

  setRoot();
  var obs = new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.type === "characterData") doText(r.target);
      else if (r.type === "attributes") {
        if (r.target === document.documentElement) setRoot(); else doAttrs(r.target);
      } else for (var j = 0; j < r.addedNodes.length; j++) walk(r.addedNodes[j]);
    }
  });
  obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS.concat(["lang", "dir", "value"]) });
  function full() { walk(document.documentElement); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", full); else full();
  window.__kandooFa = { tr: tr, rescan: full };
})();
