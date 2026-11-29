// REAL sending, but only ever to the test number: a "Send to myself" run on real WhatsApp Web, UI only
// (+ New chat → the number → click the result → paste → Send), for a few made-up owners. Every message
// goes to the test number; the owners' numbers are never typed.
//
//   node real-send.test.js +972547691625 [--owners=3] [--gap=10,15]
//
// Uses the test browser (npm run login). Checks each message was sent and shows in the test number's
// chat, with its own tag so earlier runs can't be mistaken for this one.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const os = require("os");

const EXT = path.join(__dirname, "..", "extension");
const PROFILE = path.join(os.homedir(), ".wa-sender-multi-test", "profile");
const OUT = path.join(__dirname, "out");
const arg = (name, d) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.split("=")[1] : d; };
const to = (process.argv[2] || "").replace(/[^\d+]/g, "");
const owners = Number(arg("owners", "3"));
const [gapMin, gapMax] = arg("gap", "10,15").split(",").map(Number);
if (!/^\+9725\d{8}$/.test(to)) { console.error("usage: node real-send.test.js +9725XXXXXXXX (the test number)"); process.exit(2); }
const toDigits = to.slice(1);

let failures = 0;
const check = (ok, msg) => { console.log((ok ? "  ✓ " : "  ✗ ") + msg); if (!ok) failures++; };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium", headless: !process.argv.includes("--show"), viewport: { width: 1280, height: 860 },
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  const done = async (code) => { await ctx.close().catch(() => {}); process.exit(code); };
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.on("dialog", (d) => { console.log("  (dialog) " + d.message().split("\n")[0]); d.accept(); });
  await page.goto("https://web.whatsapp.com/");
  if (!(await page.waitForSelector("#side", { timeout: 60000 }).then(() => true, () => false))) { console.error("✗ the test browser isn't linked (npm run login)"); return done(2); }
  await page.waitForTimeout(4000);

  await sw.evaluate(async ({ to, gapMin, gapMax }) => {
    const { bulkSettings } = await chrome.storage.local.get("bulkSettings");
    await chrome.storage.local.set({ bulkSettings: { senderName: "בדיקה", recentDays: 30, ...(bulkSettings || {}), testPhone: to, skipRecent: false, sendDirect: false, gapMin, gapMax, notFoundDelay: 5 } });
  }, { to, gapMin, gapMax });
  const st = await sw.evaluate(async () => (await chrome.storage.local.get("bulkSettings")).bulkSettings);
  if (st.testPhone !== to || st.sendDirect !== false) { console.error("✗ settings didn't take: not sending"); return done(1); }

  await page.waitForSelector("#wa-sender-multi-host", { timeout: 20000 });
  const P = (sel) => page.locator(sel);
  if (!(await P("#tab-bulk").isVisible())) await P("#fab").click();
  await P("#tab-bulk").click();
  await page.waitForTimeout(500);
  if (await P("#b-add").isChecked().catch(() => false)) await P("#b-add").uncheck();
  const tag = "T" + Date.now().toString(36);
  console.log(`Real WhatsApp, Send to myself (UI only), ${owners} owners → ${to.slice(0, 4)}…${to.slice(-3)}, tag ${tag}:`);
  // Made-up owners: in this mode their numbers are never typed or contacted.
  const csv = "שם,טלפון,רחוב\n" + Array.from({ length: owners }, (_, i) => `בעלים${i + 1},05200000${10 + i},הרצל`).join("\n") + "\n";
  await P("#b-file").setInputFiles({ name: "owners.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.waitForFunction((n) => document.querySelector("#wa-sender-multi-host").shadowRoot.querySelectorAll("#b-rows tr").length >= n, owners, { timeout: 10000 });
  if (await P("#b-vary").isChecked()) await P("#b-vary").uncheck();
  await P("#b-tpl").fill(`אהלן {שם} 🙂\nבדיקת שליחה ${tag} — ברחוב {רחוב}`);
  await P("#b-mode").selectOption("self");
  if ((await P("#b-mode").inputValue()) !== "self") { console.error("✗ couldn't select Send to myself: not sending"); return done(1); }
  const runsBefore = await sw.evaluate(async () => ((await chrome.storage.local.get("runIndex")).runIndex || [])[0] || null);
  const t0 = Date.now();
  await P("#b-progress").evaluate((el) => { el.textContent = ""; });
  await P("#b-start").click();
  await page.waitForFunction(() => /^(Done|Stopped|⛔)/.test(document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-progress").textContent),
    null, { timeout: 120000 + owners * (gapMax + 60) * 1000 }).catch(() => {});
  console.log(`  run took ${Math.round((Date.now() - t0) / 1000)}s: ${(await P("#b-progress").textContent()).split("\n")[0].slice(0, 120)}`);
  await page.screenshot({ path: path.join(OUT, "real-send-after.png") });

  const run = await sw.evaluate(async () => { const { runIndex } = await chrome.storage.local.get("runIndex"); const id = (runIndex || [])[0]; return id ? (await chrome.storage.local.get("run:" + id))["run:" + id] : null; });
  if (!run || run.id === runsBefore) { console.error("✗ the run didn't start"); return done(1); }
  fs.writeFileSync(path.join(OUT, "real-send-run.json"), JSON.stringify(run, null, 2));
  check(run.mode === "self" && run.settings.testPhone === to, "Send to myself, to the test number");
  for (const r of run.rows) {
    const steps = r.steps.map((s) => s.step);
    const open = r.steps.find((s) => s.step === "chat-open");
    r.firstName = r.firstName || r.name;
    console.log(`  ${r.firstName}: ${r.status} — ${r.reason}`);
    console.log("      " + r.steps.filter((s) => /^ui:|send-click|verify/.test(s.step)).map((s) => s.step + JSON.stringify(s.data)).join(" → ").replace(/\+?972\d{9}/g, "<num>").slice(0, 400));
    check(open && open.data.target === toDigits, `${r.firstName}: the chat opened was the test number's`);
    check(!steps.includes("inspect"), `${r.firstName}: no number lookup`);
    check(r.status === "sent", `${r.firstName}: sent and seen in the chat`);
  }
  check(run.events.some((e) => e.event === "ui-only") && !run.events.some((e) => e.event === "page-line"), "UI only: WhatsApp's code wasn't used");
  const waits = run.events.filter((e) => e.event === "wait").map((e) => e.secs);
  check(waits.length === owners - 1 && waits.every((s) => s >= gapMin && s <= gapMax), `paused ${gapMin}–${gapMax}s between messages (${waits.join(", ")})`);
  // In the chat itself: one bubble per owner with this run's tag.
  const bubbles = await page.evaluate((tag) => [...document.querySelectorAll('#main [role="row"]')].filter((r) => r.querySelector('[data-testid="msg-container"]') && r.textContent.includes(tag)).length, tag);
  check(bubbles === owners, `the chat shows ${bubbles} of ${owners} messages with tag ${tag}`);
  console.log(failures ? `✗ ${failures} check(s) failed. Details: ${path.join(OUT, "real-send-run.json")}` : "✓ All real send checks passed.");
  await done(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
