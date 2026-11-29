// Run: node extension/bulklib.test.js
const assert = require("assert");
const L = require("./bulklib.js");
const { normalizePhone } = require("./phone.js");

let n = 0;
const test = (name, fn) => { fn(); n++; };
const DAY = 24 * 60 * 60 * 1000;

test("CSV with Hebrew headers, quotes and CRLF", () => {
  const csv = '﻿סדורי,שם,טלפון1,רחוב\r\n1,"גיא פינקו",054-5304433,לוי אשכול\r\n2,"נעם, ""הבעלים""",052-3787713,ניסים אלוני\r\n';
  const { rows, columns } = L.rowsFromCSV(csv);
  assert.strictEqual(rows.length, 2);
  assert.deepStrictEqual(columns, { name: "שם", phone: "טלפון1", street: "רחוב" });
  assert.strictEqual(rows[0].firstName, "גיא");
  assert.strictEqual(rows[1].name, 'נעם, "הבעלים"');
  assert.strictEqual(rows[1].street, "ניסים אלוני");
});

test("CSV with semicolons and English headers", () => {
  const { rows } = L.rowsFromCSV("Name;Phone;Street\nDana Levi;0501234567;Herzl\n");
  assert.deepStrictEqual(rows[0], { name: "Dana Levi", firstName: "Dana", phone: "0501234567", street: "Herzl" });
});

test("CSV without a phone column is an error", () => {
  assert.ok(L.rowsFromCSV("שם,רחוב\nא,ב\n").error);
});

test("prepareRows flags duplicates and bad numbers and unticks them", () => {
  const rows = L.prepareRows([
    { firstName: "א", phone: "050-1234567", street: "x" },
    { firstName: "ב", phone: "0501234567", street: "y" },
    { firstName: "ג", phone: "12", street: "z" },
    { firstName: "", phone: "052-7654321", street: "" },
  ], normalizePhone);
  assert.strictEqual(rows[0].include, true);
  assert.strictEqual(rows[0].digits, "972501234567");
  assert.strictEqual(rows[1].include, false);
  assert.ok(rows[1].issues[0].startsWith("duplicate"));
  assert.strictEqual(rows[2].include, false);
  assert.strictEqual(rows[3].include, true); // missing name/street is fixable, still ticked
  assert.deepStrictEqual(rows[3].issues, ["no street"]);
});

test("fillTemplate substitutes and reports missing values", () => {
  const t = "היי {שם}, הדירה ב{רחוב}?";
  assert.deepStrictEqual(L.fillTemplate(t, { firstName: "נעם", street: "ניסים אלוני" }), { text: "היי נעם, הדירה בניסים אלוני?", missing: [] });
  assert.deepStrictEqual(L.fillTemplate(t, { firstName: "נעם", street: "" }).missing, ["רחוב"]);
});

test("fillTemplate without a name drops it cleanly", () => {
  const f = (t) => L.fillTemplate(t, { firstName: "", street: "הרצל" }, 10);
  assert.deepStrictEqual(f("היי {שם}, מה שלומך? זה קובי זיו"), { text: "היי, מה שלומך? זה קובי זיו", missing: [] });
  assert.strictEqual(f("אהלן {שם}!\nהדירה ב{רחוב}?").text, "אהלן!\nהדירה בהרצל?");
  assert.strictEqual(f("{שם}, היי").text, "היי");
  assert.strictEqual(f("היי {שם} ,מה נשמע").text, "היי,מה נשמע");
});

test("time-of-day greeting fits the hour", () => {
  const t = "היי {שם}, ערב טוב :)";
  const row = { firstName: "נעם", street: "x" };
  assert.strictEqual(L.fillTemplate(t, row, 9).text, "היי נעם, בוקר טוב :)");
  assert.strictEqual(L.fillTemplate(t, row, 14).text, "היי נעם, צהריים טובים :)");
  assert.strictEqual(L.fillTemplate("בוקר טוב {שם}", row, 20).text, "ערב טוב נעם");
  assert.strictEqual(L.fixDayGreeting("לילה טוב", 2), "ערב טוב");
  assert.strictEqual(L.fixDayGreeting("אחר הצהריים טובים", 8), "בוקר טוב");
  assert.strictEqual(L.fixDayGreeting("מה נשמע", 8), "מה נשמע");
});

test("templateProblems", () => {
  assert.deepStrictEqual(L.templateProblems("היי {שם} ב{רחוב}"), []);
  assert.strictEqual(L.templateProblems("היי {שם} {עיר}").length, 2);
});

test("recentDecision: local log, WhatsApp history, uncertain, unavailable", () => {
  const now = Date.UTC(2026, 10, 15);
  const d = "972501234567";
  const base = { digits: d, now, days: 30 };
  const inspectNone = { available: true, chatFound: false };
  assert.strictEqual(L.recentDecision({ ...base, sentLog: { [d]: [{ t: now - 3 * DAY }] }, inspect: inspectNone }).source, "extension");
  assert.strictEqual(L.recentDecision({ ...base, sentLog: { [d]: [{ t: now - 40 * DAY }] }, inspect: inspectNone }).skip, false);
  assert.strictEqual(L.recentDecision({ ...base, inspect: { available: true, chatFound: true, lastFromMe: now - 10 * DAY } }).source, "whatsapp");
  assert.strictEqual(L.recentDecision({ ...base, inspect: { available: true, chatFound: true, lastFromMe: now - 60 * DAY, lastActivity: now - 60 * DAY } }).skip, false);
  const unsure = L.recentDecision({ ...base, inspect: { available: true, chatFound: true, lastFromMe: null, lastActivity: now - DAY, scanComplete: false } });
  assert.deepStrictEqual([unsure.skip, unsure.source], [true, "whatsapp-uncertain"]);
  const sure = L.recentDecision({ ...base, inspect: { available: true, chatFound: true, lastFromMe: null, lastActivity: now - DAY, scanComplete: true } });
  assert.strictEqual(sure.skip, false);
  const off = L.recentDecision({ ...base, inspect: { available: false, error: "modules missing" } });
  assert.deepStrictEqual([off.skip, off.source], [false, "unavailable"]);
});

test("addToSentLog keeps recent entries only", () => {
  const now = Date.now();
  const log = L.addToSentLog({ a: [{ t: now - 400 * DAY }] }, "a", { t: now, runId: "r" }, 365, now);
  assert.deepStrictEqual(log.a, [{ t: now, runId: "r" }]);
});

test("notFoundDelay: default 5s, whole seconds, 0–120", () => {
  assert.strictEqual(L.notFoundDelay(undefined), 5);
  assert.strictEqual(L.notFoundDelay(""), 5);
  assert.strictEqual(L.notFoundDelay("abc"), 5);
  assert.strictEqual(L.notFoundDelay("7.4"), 7);
  assert.strictEqual(L.notFoundDelay(0), 0);
  assert.strictEqual(L.notFoundDelay(999), 120);
});

test("cleanVariants drops broken and repeated variations", () => {
  const base = "היי {שם}, הדירה ב{רחוב}?";
  const { valid, rejected } = L.cleanVariants([
    "אהלן {שם}, הדירה ב{רחוב} פנויה?", "אהלן  {שם}, הדירה ב{רחוב} פנויה?", "שלום {שם}", "היי {שם}, הדירה ב{רחוב}?", "היי {שם} {עיר} {רחוב}", "",
  ], base);
  assert.deepStrictEqual(valid, ["אהלן {שם}, הדירה ב{רחוב} פנויה?"]);
  assert.deepStrictEqual(rejected.map((r) => r.why.split(" ")[0]), ["duplicate", "The", "duplicate", "Unknown", "The"]);
});

test("assignVariants: one each, keeps earlier picks, reuses only when short", () => {
  assert.deepStrictEqual(L.assignVariants(["1", "2"], ["a", "b", "c"]), { 1: "a", 2: "b" });
  assert.deepStrictEqual(L.assignVariants(["1", "2"], ["a", "b", "c"], { 2: "a", 1: "zz" }), { 2: "a", 1: "b" });
  assert.deepStrictEqual(L.assignVariants(["1", "2", "3"], ["a", "b"]), { 1: "a", 2: "b", 3: "a" });
  assert.deepStrictEqual(L.assignVariants(["1"], []), {});
  // rotation: the least-used version goes next, counting owners outside this list too
  assert.deepStrictEqual(L.assignVariants(["2", "3", "4"], ["a", "b"], { 1: "a", 9: "a" }), { 2: "b", 3: "b", 4: "a" });
});

test("gapRange", () => {
  assert.deepStrictEqual(L.gapRange(20, 45), [20, 45]);
  assert.deepStrictEqual(L.gapRange(60, 30), [30, 60]);
  assert.deepStrictEqual(L.gapRange("x", -5), [0, 20]);
  assert.deepStrictEqual(L.gapRange(10.4, 9999), [10, 600]);
});

test("waDay reads WhatsApp's date dividers and message stamps", () => {
  const now = new Date(2026, 10, 29, 14, 0).getTime(); // Sunday 29 Nov 2026
  const day = (y, m, d) => new Date(y, m - 1, d).getTime();
  assert.strictEqual(L.waDay("Today", now), day(2026, 11, 29));
  assert.strictEqual(L.waDay("היום", now), day(2026, 11, 29));
  assert.strictEqual(L.waDay("Yesterday", now), day(2026, 11, 28));
  assert.strictEqual(L.waDay("Thursday", now), day(2026, 11, 26));
  assert.strictEqual(L.waDay("יום חמישי", now), day(2026, 11, 26));
  assert.strictEqual(L.waDay("Sunday", now), day(2026, 11, 22)); // a weekday name is never today
  assert.strictEqual(L.waDay("11/22/2026", now), day(2026, 11, 22));
  assert.strictEqual(L.waDay("22.11.2026", now), day(2026, 11, 22));
  assert.strictEqual(L.waDay("[16:38, 11/26/2026] Kobi: ", now), day(2026, 11, 26));
  assert.strictEqual(L.waDay("[16:38, 26/11/2026] קובי: ", now), day(2026, 11, 26));
  // 5/11 or 11/5: the later one that isn't in the future (to be safe)
  assert.strictEqual(L.waDay("[09:00, 5/11/2026] x: ", now), day(2026, 11, 5));
  assert.strictEqual(L.waDay("11/5/2026", now), day(2026, 11, 5));
  assert.strictEqual(L.waDay("November 22, 2026", now), day(2026, 11, 22));
  assert.strictEqual(L.waDay("22 בנובמבר 2026", now), day(2026, 11, 22));
  assert.strictEqual(L.waDay("You deleted this message", now), null);
  assert.strictEqual(L.waDay("", now), null);
});

test("historyDecision: any message, yours or theirs, in the last N days skips; doubt skips", () => {
  const now = new Date(2026, 10, 29, 14, 0).getTime();
  const d = (items, readable = true) => L.historyDecision({ items, readable, now, days: 30 });
  // the case that went wrong: Thursday's message (+ one deleted today)
  let r = d([{ divider: "Thursday" }, { message: true, stamp: "[16:38, 11/26/2026] Kobi: ", out: true }, { divider: "Today" }, { message: true, out: true }]);
  assert.ok(r.skip && r.source === "chat", r.reason);
  // only their reply is recent
  r = d([{ divider: "10/1/2026" }, { message: true, stamp: "[10:00, 10/1/2026] Kobi: ", out: true }, { divider: "Yesterday" }, { message: true, out: false }]);
  assert.ok(r.skip && /from them/.test(r.reason), r.reason);
  // old chat only: sends
  r = d([{ divider: "9/1/2026" }, { message: true, stamp: "[10:00, 9/1/2026] Kobi: ", out: true }]);
  assert.ok(!r.skip, r.reason);
  // only the bottom message counts: an old last message sends even if older ones look odd
  r = d([{ message: true, out: true }, { divider: "9/1/2026" }, { message: true, out: false }]);
  assert.ok(!r.skip, r.reason);
  // the bottom message has no stamp (deleted / photo): the nearest divider above it gives the day
  r = d([{ divider: "9/1/2026" }, { message: true }, { divider: "Yesterday" }, { message: true, out: false }]);
  assert.ok(r.skip && /from them/.test(r.reason), r.reason);
  // the bottom message with no readable day (no divider, no stamp): skipped to be safe
  r = d([{ message: true, out: true }]);
  assert.ok(r.skip && r.source === "chat-uncertain", r.reason);
  // couldn't read the chat at all: skipped
  assert.ok(d([], false).skip);
  // a new chat (nothing in it): sends
  assert.ok(!d([]).skip);
  // 30 days counts in whole days
  assert.ok(d([{ divider: "10/30/2026" }, { message: true }]).skip);
  assert.ok(!d([{ divider: "10/29/2026" }, { message: true }]).skip);
});

console.log(`bulklib: ${n} tests passed`);
