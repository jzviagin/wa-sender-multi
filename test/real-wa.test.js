// Sanity check against the REAL WhatsApp Web, without sending anything.
//
// Runs the extension from ../extension in a Chrome test browser that is linked (once) to a separate
// test WhatsApp account, and does a "Fill, don't send" run: for each number it opens the chat the
// way the extension really does (chat list search, else + New chat), puts the message in the box,
// checks the send button is there, and deletes the draft.
//
// Nothing can be sent: Fill mode never clicks Send, and on top of that every click on WhatsApp's send
// button and every Enter in the message box is blocked in the page and counted (the check fails if
// any were attempted).
//
//   npm run login   once: opens the test browser; scan the QR code with the TEST phone
//                   (WhatsApp → Settings → Linked devices → Link a device)
//   npm run real    after every change
//
// Settings: ~/.wa-sender-multi-test/config.json  {"numbers": ["0541234567", ...]}
//   "noResult": ["0500000000"]  numbers NOT on WhatsApp (checks the "no result" skip and its pause)
//   Numbers to open chats with: ideally one the test account already has a chat with (checks the chat
//   list search) and one it has never written to (checks + New chat). They get nothing.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const os = require("os");

const EXT = path.join(__dirname, "..", "extension");
const HOME = path.join(os.homedir(), ".wa-sender-multi-test");
const PROFILE = path.join(HOME, "profile");
const CONFIG = path.join(HOME, "config.json");
const OUT = path.join(__dirname, "out");
const login = process.argv.includes("--login");
const show = login || process.argv.includes("--show");
const mock = process.argv.includes("--mock"); // tries this script itself against the test page (mock-wa.html)

const fail = (msg, code = 1) => { console.error("✗ " + msg); process.exit(code); };
let failures = 0;
const check = (ok, msg) => { console.log((ok ? "  ✓ " : "  ✗ ") + msg); if (!ok) failures++; };

const sendGuard = require("./send-guard");

(async () => {
  const profile = mock ? fs.mkdtempSync(path.join(os.tmpdir(), "wa-real-mock-")) : PROFILE;
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  let config = {};
  try { config = JSON.parse(fs.readFileSync(CONFIG, "utf8")); } catch {}
  // --numbers=054…,050…: these instead of the ones in config.json
  const given = (process.argv.find((x) => x.startsWith("--numbers=")) || "").split("=")[1];
  // --no-result=050…: numbers expected NOT to be on WhatsApp (New chat finds nothing; skipped after a short pause)
  //   (config.json "noResult": the same, added before the regular numbers)
  const noResultList = given ? ((process.argv.find((x) => x.startsWith("--no-result=")) || "").split("=")[1] || "").split(",").filter(Boolean) : (config.noResult || []);
  const noResult = noResultList.map((n) => n.replace(/\D/g, "").replace(/^0/, "972"));
  const numbers = mock ? ["0541112222", "0543333333"] : given ? given.split(",").filter(Boolean) : [...noResultList, ...(config.numbers || [])].filter(Boolean);
  if (!login && !numbers.length) fail(`No numbers to check. Put them in ${CONFIG}: {"numbers": ["054…"]}`, 2);

  const ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: !show,
    viewport: { width: 1280, height: 860 },
    // WhatsApp Web won't run in a browser that calls itself headless.
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  const done = async (code) => { await ctx.close().catch(() => {}); process.exit(code); };
  await ctx.addInitScript(sendGuard);
  if (mock) {
    const html = fs.readFileSync(path.join(__dirname, "mock-wa.html"), "utf8");
    await ctx.route("https://web.whatsapp.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
  }
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));

  const page = ctx.pages()[0] || (await ctx.newPage());
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  // Only Fill mode is ever started, so any question the panel asks is about that run.
  page.on("dialog", (d) => { console.log("  (dialog) " + d.message().split("\n")[0]); d.accept(); });
  await page.goto("https://web.whatsapp.com/");

  // Linked? The chat list (#side) appears; otherwise the QR code page.
  const linked = await page.waitForSelector("#side", { timeout: login ? 900000 : 60000 }).then(() => true, () => false);
  if (!linked) {
    await page.screenshot({ path: path.join(OUT, "real-not-linked.png") });
    fail(login ? "Not linked after 15 minutes." : "The test browser isn't linked to WhatsApp. Run: cd test && npm run login", 2);
  }
  if (login) { console.log("✓ Linked. From now on run: npm run real"); await page.waitForTimeout(5000); return done(0); }
  await page.waitForTimeout(4000); // let the chat list settle

  // Settings for the run, Fill mode only. Normally the recent-message skip is off (the test numbers are
  // reused). --skip-recent=054…,050…: it's on, and these numbers (chats with messages in the last 30
  // days) must be skipped with nothing typed; the others must still be filled.
  const skipArg = process.argv.find((x) => x.startsWith("--skip-recent"));
  const expectSkip = skipArg ? (skipArg.split("=")[1] || "").split(",").filter(Boolean).map((n) => n.replace(/\D/g, "").replace(/^0/, "972")) : [];
  await sw.evaluate(async (skipRecent) => {
    const { bulkSettings } = await chrome.storage.local.get("bulkSettings");
    await chrome.storage.local.set({ bulkSettings: { senderName: "בדיקה", ...(bulkSettings || {}), recentDays: 30, skipRecent, sendDirect: false } });
  }, !!skipArg);
  if (skipArg) await sw.evaluate(async () => { await chrome.storage.local.remove("sentLog"); }); // only the chat itself counts

  await page.waitForSelector("#wa-sender-multi-host", { timeout: 20000 });
  const P = (sel) => page.locator(sel);
  if (!(await P("#tab-bulk").isVisible())) await P("#fab").click();
  await P("#tab-bulk").click();
  if (await P("#b-add").isChecked().catch(() => false)) await P("#b-add").uncheck();

  console.log("Real WhatsApp, Fill, don't send:");
  const csv = "שם,טלפון,רחוב\n" + numbers.map((n, i) => `בדיקה${i + 1},${n},הרצל`).join("\n") + "\n";
  await P("#b-file").setInputFiles({ name: "test.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.waitForFunction((n) => document.querySelector("#wa-sender-multi-host").shadowRoot.querySelectorAll("#b-rows tr").length >= n, numbers.length, { timeout: 10000 });
  if (await P("#b-vary").isChecked()) await P("#b-vary").uncheck();
  await P("#b-tpl").fill("בדיקה אוטומטית {שם} — ההודעה הזו נמחקת ולא נשלחת");
  await P("#b-mode").selectOption("fill");
  if ((await P("#b-mode").inputValue()) !== "fill") fail("couldn't select Fill mode, stopping before anything happens");
  // An old draft in the first number's chat: the run must replace it, not add the message after it.
  const draftLeft = mock ? true : await page.evaluate(async (num) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      const digits = num.replace(/\D/g, "").replace(/^0/, "972");
      const W = window.require("WAWebWidFactory"), F = window.require("WAWebFindChatAction"), Cmd = window.require("WAWebCmd").Cmd;
      await Cmd.openChatBottom({ chat: (await F.findOrCreateLatestChat(W.createWid(digits + "@c.us"))).chat });
      await sleep(1500);
      const b = document.querySelector('#main footer [contenteditable="true"]');
      b.focus();
      const dt = new DataTransfer(); dt.setData("text/plain", "OLD DRAFT");
      b.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      await sleep(400);
      return b.innerText.includes("OLD DRAFT");
    } catch (e) { return "couldn't leave a draft: " + e.message; }
  }, numbers.find((n) => !noResult.includes(n.replace(/\D/g, "").replace(/^0/, "972"))));
  check(draftLeft === true, "left an old draft in the first chat, to check it gets replaced" + (draftLeft === true ? "" : ` (${draftLeft})`));
  const runsBefore = await sw.evaluate(async () => ((await chrome.storage.local.get("runIndex")).runIndex || [])[0] || null);
  await P("#b-progress").evaluate((el) => { el.textContent = ""; });
  await P("#b-start").click();
  await page.waitForFunction(() => /^(Done|Stopped|⛔)/.test(document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-progress").textContent),
    null, { timeout: 60000 + numbers.length * 40000 }).catch(() => {});
  await page.screenshot({ path: path.join(OUT, "real-after-run.png") });

  const run = await sw.evaluate(async () => { const { runIndex } = await chrome.storage.local.get("runIndex"); const id = (runIndex || [])[0]; return id ? (await chrome.storage.local.get("run:" + id))["run:" + id] : null; });
  if (!run || run.id === runsBefore) fail("the run didn't start: " + (await P("#b-progress").textContent()));
  check(run.mode === "fill", "the run was Fill, don't send");
  fs.writeFileSync(path.join(OUT, "real-run.json"), JSON.stringify(run, null, 2));

  const methods = new Set();
  for (const r of run.rows) {
    const step = (name) => r.steps.filter((s) => s.step === name).pop();
    const opens = r.steps.filter((s) => s.step.startsWith("open:")).map((s) => s.step.slice(5) + " " + JSON.stringify(s.data));
    console.log(`  ${r.number}: ${r.status} — ${r.reason}`);
    for (const o of opens) console.log("      " + o.slice(0, 300));
    if (step("chat-open")) methods.add(step("chat-open").data.method);
    if (noResult.includes(r.digits)) {
      check(r.status === "skip-notwa" && !r.steps.some((s) => s.step === "fill"), `${r.number}: New chat found nothing, so it was skipped and nothing was typed`);
      const w = run.events.find((e) => e.event === "wait" && e.afterRow === r.i);
      if (r !== run.rows[run.rows.length - 1]) check(w && w.secs === 5, `${r.number}: then a 5-second pause (${w ? w.secs + "s" : "none"})`);
      continue;
    }
    const hist = step("chat-history");
    if (skipArg) console.log("      chat-history " + JSON.stringify(hist && hist.data).replace(/\+?972\d{9}/g, "<num>").slice(0, 300));
    if (expectSkip.includes(r.digits)) {
      check(r.status === "skip-recent" && hist && hist.data.skip && !r.steps.some((s) => s.step === "fill"),
        `${r.number}: has recent messages, so it was skipped after reading the chat, nothing typed`);
      continue;
    }
    if (skipArg) check(hist && !hist.data.skip, `${r.number}: the chat was read and nothing recent was found`);
    check(r.status === "filled", `${r.number}: chat opened and the message was filled`);
    if (r.status !== "filled") continue;
    check(step("fill") && step("fill").data.matches, `${r.number}: the box holds exactly the message`);
    check(step("send-button") && step("send-button").data.found, `${r.number}: the send button was found (not clicked)`);
    check(step("clear-draft") && step("clear-draft").data.cleared, `${r.number}: the draft was deleted afterwards`);
  }
  if (mock) {
    // The block itself: type something and click Send / press Enter on purpose; the test page must get nothing.
    const r = await page.evaluate(async () => {
      const box = document.querySelector('#main footer [contenteditable="true"]');
      box.focus(); document.execCommand("insertText", false, "guard test");
      const btn = document.querySelector('#main footer [data-icon*="send"]');
      if (btn) for (const t of ["mousedown", "mouseup", "click"]) (btn.closest("button,[role=button]") || btn).dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true }));
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((res) => setTimeout(res, 300));
      const out = { hadButton: !!btn, sent: MOCK.sent.length, blocked: window.__sendBlocked.slice() };
      document.execCommand("selectAll"); document.execCommand("delete");
      window.__sendBlocked = [];
      return out;
    });
    check(r.hadButton && r.sent === 0 && r.blocked.includes("click") && r.blocked.includes("Enter"), "the send block works (a deliberate Send click and Enter sent nothing): " + JSON.stringify(r));
  }
  const blocked = await page.evaluate(() => window.__sendBlocked || []);
  check(blocked.length === 0, "nothing tried to send" + (blocked.length ? ` (blocked: ${blocked.join(", ")})` : ""));
  const leftover = await page.evaluate(() => { const b = document.querySelector('#main footer [contenteditable="true"]'); return b ? b.innerText.trim() : ""; });
  check(!leftover, "no draft left in the open chat");
  console.log("  chats were opened by: " + ([...methods].join(", ") || "nothing"));
  if (pageErrors.length) console.log("  page errors:\n    " + pageErrors.slice(0, 5).join("\n    "));
  console.log(failures ? `✗ ${failures} check(s) failed. Details: ${path.join(OUT, "real-run.json")}` : "✓ All real-WhatsApp checks passed.");
  await done(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
