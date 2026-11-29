// Pure helpers for bulk sending: CSV import, row preparation, template filling,
// the "messaged recently?" decision. No DOM or chrome.* here, so Node tests can load it.
// `var`: this file may be injected again into the same page.
var BulkLib = (() => {
  const NAME = "שם";
  const STREET = "רחוב";
  const DAY = 24 * 60 * 60 * 1000;

  // ---------- CSV ----------
  // Handles quotes, "" escapes, CRLF, and comma / semicolon / tab separators.
  function parseCSV(text) {
    text = String(text || "").replace(/^﻿/, "");
    const firstLine = text.split(/\r?\n/, 1)[0];
    const sep = [",", ";", "\t"].reduce((best, s) => (count(firstLine, s) > count(firstLine, best) ? s : best), ",");
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && cell === "") quoted = true;
      else if (c === sep) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim() !== ""));
  }
  function count(s, ch) { return s.split(ch).length - 1; }

  // Find the name / phone / street columns by header (Hebrew or English).
  function rowsFromCSV(text) {
    const table = parseCSV(text);
    if (table.length < 2) return { rows: [], error: "The CSV has no data rows." };
    const header = table[0].map((h) => h.trim());
    const find = (re, skip = []) => header.findIndex((h, i) => re.test(h) && !skip.includes(i));
    const street = find(/רחוב|כתובת|street|address/i);
    const phone = find(/טלפון|נייד|פלאפון|phone|mobile|tel/i, [street]);
    const name = find(/^(שם|שם מלא|שם בעלים|בעלים|איש קשר|name|owner|contact)/i, [street, phone]);
    const missing = [[name, "name"], [phone, "phone"], [street, "street"]].filter(([i]) => i < 0).map(([, n]) => n);
    if (missing.includes("phone")) return { rows: [], error: `No phone column found. Headers: ${header.join(", ")}` };
    const rows = table.slice(1).map((r) => {
      const fullName = name >= 0 ? (r[name] || "").trim() : "";
      return { name: fullName, firstName: firstNameOf(fullName), phone: (r[phone] || "").trim(), street: street >= 0 ? (r[street] || "").trim() : "" };
    }).filter((r) => r.phone);
    return { rows, columns: { name: header[name], phone: header[phone], street: header[street] }, missing };
  }

  // "גיא פינקו" -> "גיא". Leaves out anything that doesn't look like a name.
  function firstNameOf(name) {
    const first = String(name || "").trim().split(/\s+/)[0] || "";
    return /\d/.test(first) ? "" : first;
  }

  // ---------- rows ----------
  // Adds number / digits / warning / issues, and whether the row is ticked by default.
  function prepareRows(rows, normalizePhone) {
    const seen = new Map();
    return rows.map((r, i) => {
      const { number, warning } = normalizePhone(r.phone || "");
      const digits = number.replace(/\D/g, "");
      const issues = [];
      if (!digits) issues.push("no phone number");
      else if (warning) issues.push(warning);
      if (digits && seen.has(digits)) issues.push(`duplicate of row ${seen.get(digits) + 1}`);
      else if (digits) seen.set(digits, i);
      // No name is fine: the message is then written without one (see fillTemplate).
      if (!String(r.street || "").trim()) issues.push("no street");
      // Names and streets can be fixed in the table; bad or duplicate numbers can't be sent.
      const blocking = !digits || !!warning || issues.some((x) => x.startsWith("duplicate"));
      return { ...r, number, digits, issues, include: r.include !== undefined ? r.include && !blocking : !blocking };
    });
  }

  // ---------- template ----------
  // `hour` (0-23, default: now): a "בוקר טוב" / "ערב טוב" that doesn't fit the time is swapped for one that does.
  // No name: {שם} is dropped with the space before it ("היי {שם}, מה נשמע" → "היי, מה נשמע"), so it isn't "missing".
  function fillTemplate(template, row, hour) {
    const vals = { [NAME]: String(row.firstName || "").trim(), [STREET]: String(row.street || "").trim() };
    const missing = [];
    let t = String(template || "");
    if (!vals[NAME]) t = dropName(t);
    t = t.replace(/\{([^{}]+)\}/g, (m, key) => {
      if (!(key in vals)) return m;
      if (!vals[key]) { missing.push(key); return m; }
      return vals[key];
    });
    return { text: fixDayGreeting(t, hour), missing };
  }
  function dropName(t) {
    return t
      .replace(/[ \t]*\{שם\}/g, "")
      .replace(/^[ \t]*[,،][ \t]*/gm, "")    // "{שם}, היי" at the start of a line → "היי"
      .replace(/[ \t]+([,.!?:])/g, "$1")      // "היי ," → "היי,"
      .replace(/([,.!?])\1+/g, "$1");
  }

  // Hebrew greetings by time of day. Night counts as evening ("לילה טוב" is a goodbye).
  const GREETING_RE = /אחר[\s-]?ה?צהריים טובים|אחה"צ טובים|צהריים טובים|בוקר טוב|ערב טוב|לילה טוב/g;
  function dayGreeting(hour) {
    if (hour >= 5 && hour < 12) return "בוקר טוב";
    if (hour >= 12 && hour < 17) return "צהריים טובים";
    return "ערב טוב";
  }
  function fixDayGreeting(text, hour) {
    const h = Number.isInteger(hour) ? hour : new Date().getHours();
    return String(text).replace(GREETING_RE, dayGreeting(h));
  }

  function templateProblems(template) {
    const t = String(template || "");
    const problems = [];
    if (!t.trim()) problems.push("The message is empty.");
    if (!t.includes(`{${NAME}}`)) problems.push(`The message doesn't use {${NAME}}.`);
    if (!t.includes(`{${STREET}}`)) problems.push(`The message doesn't use {${STREET}}.`);
    const unknown = [...t.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]).filter((k) => k !== NAME && k !== STREET);
    if (unknown.length) problems.push(`Unknown placeholder: {${unknown.join("}, {")}}`);
    return problems;
  }

  // ---------- "messaged recently?" ----------
  // sentLog: {digits: [{t, runId}]} written by this extension after confirmed sends.
  // inspect: result of inspectNumberInPage (WhatsApp's own chat history), or null.
  // Returns {skip, reason, source, at} - `at` is a ms timestamp.
  function recentDecision({ digits, now, days, sentLog, inspect }) {
    const since = now - days * DAY;
    const local = ((sentLog && sentLog[digits]) || []).filter((e) => e.t >= since).sort((a, b) => b.t - a.t)[0];
    if (local) return { skip: true, source: "extension", at: local.t, reason: `sent by WA Sender Multi on ${fmtDate(local.t)}` };
    if (!inspect || !inspect.available) {
      return { skip: false, source: "unavailable", reason: "WhatsApp history check unavailable" + (inspect && inspect.error ? `: ${inspect.error}` : "") };
    }
    if (inspect.lastFromMe && inspect.lastFromMe >= since) {
      return { skip: true, source: "whatsapp", at: inspect.lastFromMe, reason: `you messaged on ${fmtDate(inspect.lastFromMe)} (WhatsApp history)` };
    }
    // Chat was active recently, but we couldn't see far enough back to rule out a message from us.
    if (inspect.chatFound && inspect.lastActivity >= since && !inspect.scanComplete) {
      return { skip: true, source: "whatsapp-uncertain", at: inspect.lastActivity,
        reason: `chat active on ${fmtDate(inspect.lastActivity)}; couldn't confirm who wrote last, skipped to be safe` };
    }
    return { skip: false, source: "none", reason: inspect.chatFound ? "no message from you in the window" : "no existing chat" };
  }

  // ---------- the open chat's history, as shown on screen (UI only) ----------
  // A day as WhatsApp writes it, in a date divider ("Today", "Thursday", "11/22/2026") or in a message's
  // stamp ("[16:38, 11/26/2026] Kobi: "). Returns the start of that day (ms) or null if it can't be read.
  // Numbers can be month/day or day/month depending on the language: when both are possible, the later
  // date that isn't in the future is taken, so a doubt always counts as more recent (it skips, never sends).
  const WEEKDAYS = [["sunday", "ראשון"], ["monday", "שני"], ["tuesday", "שלישי"], ["wednesday", "רביעי"], ["thursday", "חמישי"], ["friday", "שישי"], ["saturday", "שבת"]];
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
  function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function waDay(text, now = Date.now()) {
    const t = String(text || "").replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim().toLowerCase();
    if (!t) return null;
    const today = startOfDay(now);
    const back = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return d.getTime(); };
    if (/^(today|היום)$/.test(t)) return today;
    if (/^(yesterday|אתמול)$/.test(t)) return back(1);
    const wd = WEEKDAYS.findIndex(([en, he]) => t === en || t === he || t === "יום " + he || t === "יום " + he + "'");
    if (wd >= 0) { const diff = (new Date(today).getDay() - wd + 7) % 7; return back(diff || 7); }
    const ok = (y, m, d) => { if (m < 1 || m > 12 || d < 1 || d > 31) return null; const x = new Date(y, m - 1, d); return x.getMonth() === m - 1 && x.getTime() <= today + DAY ? x.getTime() : null; };
    let m = t.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
    if (m) return ok(+m[1], +m[2], +m[3]);
    m = t.match(/(?:^|[\s,\[])(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(?:$|[\s\]])/) || t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/);
    if (m) {
      const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      const both = [ok(y, +m[1], +m[2]), ok(y, +m[2], +m[1])].filter((x) => x !== null);
      return both.length ? Math.max(...both) : null;
    }
    // "November 22, 2026", "22 November 2026", "22 בנובמבר 2026"
    const mi = MONTHS.findIndex((mo) => new RegExp("\\b" + mo).test(t));
    const hi = HE_MONTHS.findIndex((mo) => t.includes(mo));
    const mon = mi >= 0 ? mi : hi;
    if (mon >= 0) {
      const day = (t.match(/\b(\d{1,2})\b/) || [])[1], year = (t.match(/\b(\d{4})\b/) || [])[1];
      if (day) return ok(year ? +year : new Date(today).getFullYear(), mon + 1, +day);
    }
    return null;
  }
  // items: the open chat from top to bottom, [{divider: "Thursday"} | {message: true, stamp, out}].
  // Only the bottom (most recent) message counts: its day is its own stamp, else the nearest date
  // divider above it. Skips (to be safe) when the chat couldn't be read or that day can't be told.
  function historyDecision({ items, readable, now = Date.now(), days }) {
    if (!readable) return { skip: true, source: "chat-unreadable", reason: "couldn't read this chat's messages, so skipped to be safe" };
    const list = items || [];
    const li = list.map((x) => !!x.message).lastIndexOf(true);
    if (li < 0) return { skip: false, source: "chat", reason: "no messages in this chat" };
    const last = list[li];
    const above = list.slice(0, li).reverse().find((x) => x.divider !== undefined);
    const d = (last.stamp && waDay(last.stamp, now)) ?? (above ? waDay(above.divider, now) : null);
    const who = last.out ? "from you" : "from them";
    if (d === null || d === undefined) return { skip: true, source: "chat-uncertain", reason: `couldn't tell the date of the last message in this chat (${who}), so skipped to be safe` };
    if (d >= startOfDay(now) - days * DAY) return { skip: true, source: "chat", at: d, reason: `last message in this chat on ${fmtDate(d)} (${who})` };
    return { skip: false, source: "chat", at: d, reason: `last message in this chat on ${fmtDate(d)}, more than ${days} days ago` };
  }

  function addToSentLog(sentLog, digits, entry, keepDays = 365, now = Date.now()) {
    const log = { ...(sentLog || {}) };
    log[digits] = [...(log[digits] || []), entry].filter((e) => e.t >= now - keepDays * DAY);
    return log;
  }

  // ---------- misc ----------
  function fmtDate(t) {
    const d = new Date(t);
    return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  }
  function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(16);
  }
  const randomBetween = (min, max, rnd = Math.random) => Math.round(min + rnd() * (max - min));

  // ---------- different wording per owner ----------
  // Keeps the AI-written variations that work as templates and aren't repeats (of each other or of the base).
  // Returns {valid: [template], rejected: [{text, why}]}.
  function cleanVariants(list, base) {
    const key = (s) => String(s || "").replace(/\s+/g, " ").trim();
    const seen = new Set([key(base)]);
    const valid = [], rejected = [];
    for (const v of list || []) {
      const t = String(v || "").trim();
      const problems = templateProblems(t);
      const why = problems.length ? problems.join(" ") : seen.has(key(t)) ? "duplicate" : "";
      if (why) rejected.push({ text: t, why });
      else { valid.push(t); seen.add(key(t)); }
    }
    return { valid, rejected };
  }

  // Gives each owner (by digits) a version, in rotation: always the least-used one so far.
  // Owners who already have a version that's still in the list keep it.
  function assignVariants(digitsList, variants, existing = {}) {
    const out = {};
    const uses = new Map(variants.map((v) => [v, 0]));
    for (const v of Object.values(existing)) if (uses.has(v)) uses.set(v, uses.get(v) + 1);
    for (const d of digitsList) if (uses.has(existing[d])) out[d] = existing[d];
    for (const d of digitsList) {
      if (out[d] || !variants.length) continue;
      let best = variants[0];
      for (const v of variants) if (uses.get(v) < uses.get(best)) best = v;
      out[d] = best;
      uses.set(best, uses.get(best) + 1);
    }
    return out;
  }

  // Pause between live messages, in seconds, from Settings: whole numbers, min <= max, at most 10 minutes.
  function gapRange(min, max) {
    const clamp = (v, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(0, Math.min(600, n)) : d; };
    const a = clamp(min, 20), b = clamp(max, 45);
    return a <= b ? [a, b] : [b, a];
  }

  // Pause after a number New chat found nothing for, in seconds (default 5, at most 2 minutes).
  function notFoundDelay(v) {
    const n = Math.round(Number(v));
    return v === undefined || v === null || v === "" || !Number.isFinite(n) ? 5 : Math.max(0, Math.min(120, n));
  }

  const SAFE_GAP = 120; // seconds: shorter pauses get a warning
  return { SAFE_GAP, NAME, STREET, parseCSV, rowsFromCSV, firstNameOf, prepareRows, fillTemplate, fixDayGreeting, dayGreeting, templateProblems,
           recentDecision, waDay, historyDecision, addToSentLog, fmtDate, hash, randomBetween, cleanVariants, assignVariants, gapRange, notFoundDelay };
})();

if (typeof module !== "undefined") module.exports = BulkLib;
