// The real-WhatsApp "Fill, don't send" check again, but with the WhatsApp tab in the BACKGROUND
// (another tab in front of it), the way it is when the user works in another window during a run.
//
// Why not Playwright: a page Playwright controls always counts as visible and at full speed, so a
// background tab can't be tested with it. This script starts the same test browser itself and talks to
// it over Chrome's debugging connection, which leaves background tabs as a normal Chrome would:
// hidden, with timers slowed down.
//
// Nothing can be sent: Fill mode never clicks Send, and the same send block as real-wa.test.js runs
// in the page (any attempt is counted and fails the check).
//
//   node hidden-wa.test.js            the run starts as soon as the tab is in the background
//   node hidden-wa.test.js --long     first leaves the tab in the background for 5.5 minutes, when
//                                     Chrome slows background timers down much more
// Uses the test browser profile and numbers of real-wa.test.js (npm run login, once).
const { chromium } = require("playwright"); // only for the path to its Chromium
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const sendGuard = require("./send-guard");

const EXT = path.join(__dirname, "..", "extension");
const HOME = path.join(os.homedir(), ".wa-sender-multi-test");
const PROFILE = path.join(HOME, "profile");
const OUT = path.join(__dirname, "out");
const PORT = 9300 + Math.floor(Math.random() * 600);
const long = process.argv.includes("--long");
// --send=+9725XXXXXXXX: instead of Fill, a REAL "Send to myself" run of 2 made-up owners, every message
// to that number only (nothing is blocked then).
const sendTo = ((process.argv.find((x) => x.startsWith("--send=")) || "").split("=")[1] || "").replace(/[^\d+]/g, "");
if (sendTo && !/^\+9725\d{8}$/.test(sendTo)) { console.error("--send needs a number like +9725XXXXXXXX"); process.exit(2); }
const tag = "H" + Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0, proc = null;
const check = (ok, msg) => { console.log((ok ? "  ✓ " : "  ✗ ") + msg); if (!ok) failures++; };
const quitBrowser = require("./quit-browser");
let exiting = null;
const done = (code) => (exiting = exiting || quitBrowser(PORT, proc).then(() => process.exit(code)));
const STOP = "stopped";
const fail = (msg, code = 1) => { console.error("✗ " + msg); done(code); throw new Error(STOP); };

const http = (u, method = "GET") => fetch(`http://127.0.0.1:${PORT}${u}`, { method }).then((r) => r.text()).then((t) => { try { return JSON.parse(t); } catch { return t; } });

// One debugging connection to one page or worker.
async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error("can't connect to " + target.url)); });
  let id = 0;
  const waiting = {}, handlers = {};
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting[d.id]) { waiting[d.id](d); delete waiting[d.id]; }
    else if (d.method && handlers[d.method]) handlers[d.method](d.params);
  };
  const send = (method, params = {}) => new Promise((ok, no) => {
    waiting[++id] = (d) => (d.error ? no(new Error(method + ": " + d.error.message)) : ok(d.result));
    ws.send(JSON.stringify({ id, method, params }));
  });
  // Runs `fn(arg)` there and returns the result (awaits promises).
  const evaluate = async (fn, arg) => {
    const r = await send("Runtime.evaluate", { expression: `(${fn})(${JSON.stringify(arg)})`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, evaluate, on: (ev, fn) => { handlers[ev] = fn; }, close: () => ws.close() };
}

async function waitUntil(fn, ms, what) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > until) throw new Error("timed out waiting for " + what);
    await sleep(500);
  }
}

(async () => {
  let numbers = [];
  try { numbers = (JSON.parse(fs.readFileSync(path.join(HOME, "config.json"), "utf8")).numbers || []).filter(Boolean); } catch {}
  if (!numbers.length || !fs.existsSync(PROFILE)) fail("The test browser isn't set up. Run: cd test && npm run login", 2);
  fs.mkdirSync(OUT, { recursive: true });

  proc = spawn(chromium.executablePath(), [
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check", ...require("./quit-browser").SAME_STORAGE,
    `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--window-size=1280,900", "about:blank",
  ], { stdio: "ignore" });
  proc.on("exit", (c) => { if (c && !failures) console.error("(the test browser stopped: " + c + ")"); });

  const list = () => http("/json/list").catch(() => null);
  const first = await waitUntil(async () => { const l = await list(); return l && l.find((t) => t.type === "page"); }, 20000, "the test browser");
  const page = await connect(first);
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  const pageErrors = [];
  page.on("Runtime.exceptionThrown", (p) => pageErrors.push(p.exceptionDetails.exception ? p.exceptionDetails.exception.description.split("\n")[0] : p.exceptionDetails.text));
  page.on("Page.javascriptDialogOpening", (p) => { console.log("  (dialog) " + p.message.split("\n")[0]); page.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {}); });
  if (!sendTo) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${sendGuard})()` });
  await page.send("Page.navigate", { url: "https://web.whatsapp.com/" });

  const swTarget = await waitUntil(async () => { const l = await list(); return l && l.find((t) => t.type === "service_worker" && t.url.startsWith("chrome-extension://") && t.url.endsWith("/background.js")); }, 20000, "the extension's background");
  const sw = await connect(swTarget);
  const linked = await waitUntil(() => page.evaluate(() => !!document.querySelector("#side")), 60000, "WhatsApp to load").catch(() => false);
  if (!linked) {
    fs.writeFileSync(path.join(OUT, "hidden-not-linked.png"), Buffer.from((await page.send("Page.captureScreenshot")).data, "base64"));
    fail("WhatsApp didn't open its chat list (is the test browser linked? cd test && npm run login). Screenshot: " + path.join(OUT, "hidden-not-linked.png"), 2);
  }
  await sleep(4000);

  await sw.evaluate(async (sendTo) => {
    const { bulkSettings } = await chrome.storage.local.get("bulkSettings");
    await chrome.storage.local.set({ bulkSettings: { senderName: "בדיקה", recentDays: 30, ...(bulkSettings || {}), skipRecent: false, sendDirect: false,
      ...(sendTo ? { testPhone: sendTo, gapMin: 10, gapMax: 15 } : {}) } });
  }, sendTo);
  await waitUntil(() => page.evaluate(() => !!document.querySelector("#wa-sender-multi-host")), 20000, "the panel");

  console.log(sendTo ? `Real WhatsApp in a background tab, SEND to myself (${sendTo.slice(0, 4)}…${sendTo.slice(-3)} only), tag ${tag}:` : "Real WhatsApp in a background tab, Fill, don't send:");
  // Load the list and the message through the panel's own controls (the same steps as a person).
  // Sending: made-up owners (their numbers are never typed; every message goes to sendTo).
  const owners = sendTo ? ["0520000020", "0520000021"] : numbers;
  const csv = "שם,טלפון,רחוב\n" + owners.map((n, i) => `בדיקה${i + 1},${n},הרצל`).join("\n") + "\n";
  const mode = sendTo ? "self" : "fill";
  const tpl = sendTo ? `בדיקת רקע ${tag} — {שם} ברחוב {רחוב}` : "בדיקה אוטומטית {שם} ברחוב {רחוב} — ההודעה הזו נמחקת ולא נשלחת";
  const setup = await page.evaluate(async ({ csv, n, mode, tpl }) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const R = document.querySelector("#wa-sender-multi-host").shadowRoot;
    const $ = (id) => R.getElementById(id);
    if ($("tab-bulk").offsetParent === null) $("fab").click();
    await sleep(300);
    $("tab-bulk").click();
    if ($("b-add").checked) $("b-add").click();
    const dt = new DataTransfer();
    dt.items.add(new File([csv], "test.csv", { type: "text/csv" }));
    $("b-file").files = dt.files;
    $("b-file").dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 50 && R.querySelectorAll("#b-rows tr").length < n; i++) await sleep(200);
    if ($("b-vary").checked) $("b-vary").click();
    $("b-tpl").value = tpl;
    $("b-tpl").dispatchEvent(new Event("input", { bubbles: true }));
    $("b-mode").value = mode;
    $("b-mode").dispatchEvent(new Event("change", { bubbles: true }));
    return { rows: R.querySelectorAll("#b-rows tr").length, mode: $("b-mode").value };
  }, { csv, n: owners.length, mode, tpl });
  if (setup.mode !== mode) fail(`couldn't select the ${mode} mode, stopping before anything happens`);
  if (sendTo) {
    const st = await sw.evaluate(async () => (await chrome.storage.local.get("bulkSettings")).bulkSettings);
    if (st.testPhone !== sendTo || st.sendDirect !== false) fail("the test number setting didn't take: not sending");
  }
  check(setup.rows >= owners.length, `the list was loaded (${setup.rows} rows)`);

  // An old draft in the first chat: it must be replaced, not added to.
  const draftLeft = sendTo ? true : await page.evaluate(async (num) => {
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
  }, numbers[0]);
  check(draftLeft === true, "left an old draft in the first chat" + (draftLeft === true ? "" : ` (${draftLeft})`));

  // Put another tab in front.
  const cover = await http("/json/new?about:blank", "PUT");
  await http("/json/activate/" + cover.id);
  await sleep(1500);
  const vis = await page.evaluate(() => document.visibilityState);
  check(vis === "hidden", `the WhatsApp tab is in the background (${vis})`);
  if (vis !== "hidden") return done(1);
  if (long) { console.log("  waiting 5.5 minutes in the background…"); await sleep(330000); }
  const speed = await page.evaluate(() => new Promise((r) => { const t = Date.now(); let n = 0; const tick = () => (++n < 5 ? setTimeout(tick, 50) : r(Date.now() - t)); setTimeout(tick, 50); }));
  console.log(`  (5 short timers in the background took ${speed} ms; in front they take ~250 ms)`);

  const runsBefore = await sw.evaluate(async () => ((await chrome.storage.local.get("runIndex")).runIndex || [])[0] || null);
  const t0 = Date.now();
  await page.evaluate(() => { const R = document.querySelector("#wa-sender-multi-host").shadowRoot; R.getElementById("b-progress").textContent = ""; R.getElementById("b-start").click(); });
  const end = await waitUntil(() => page.evaluate(() => { const t = document.querySelector("#wa-sender-multi-host").shadowRoot.getElementById("b-progress").textContent; return /^(Done|Stopped|⛔)/.test(t) ? t : null; }),
    120000 + numbers.length * 60000, "the run to finish").catch(async (e) => {
    // Where it got stuck: the panel's progress line and the last log entries.
    const where = await page.evaluate(() => document.querySelector("#wa-sender-multi-host").shadowRoot.getElementById("b-progress").textContent).catch(() => "?");
    const log = await sw.evaluate(async () => { const g = await chrome.storage.local.get(null); return Object.keys(g).filter((k) => k.startsWith("debug:")).flatMap((k) => g[k]).sort((a, b) => a.t - b.t).slice(-25); }).catch(() => []);
    fs.writeFileSync(path.join(OUT, "hidden-stuck.json"), JSON.stringify({ progress: where, log }, null, 2));
    console.log("  progress: " + where.slice(0, 200));
    for (const l of log.slice(-12)) console.log(`    ${new Date(l.t).toISOString().slice(11, 23)} ${l.src} ${l.event} ${JSON.stringify(l.data || "").slice(0, 160)}`);
    throw e;
  });
  console.log(`  run finished in ${Math.round((Date.now() - t0) / 1000)}s: ${end.split("\n")[0].slice(0, 120)}`);
  check(await page.evaluate(() => document.visibilityState) === "hidden", "the tab stayed in the background for the whole run");

  const run = await sw.evaluate(async () => { const { runIndex } = await chrome.storage.local.get("runIndex"); const id = (runIndex || [])[0]; return id ? (await chrome.storage.local.get("run:" + id))["run:" + id] : null; });
  if (!run || run.id === runsBefore) fail("the run didn't start");
  fs.writeFileSync(path.join(OUT, "hidden-run.json"), JSON.stringify(run, null, 2));
  check(run.mode === mode && (!sendTo || run.settings.testPhone === sendTo), sendTo ? "the run was Send to myself, to the test number" : "the run was Fill, don't send");
  if (sendTo) {
    for (const r of run.rows) {
      const open = r.steps.find((s) => s.step === "chat-open"), v = r.steps.find((s) => s.step === "verify");
      console.log(`  ${r.firstName || r.name}: ${r.status} — ${r.reason}`);
      console.log("      " + r.steps.filter((s) => /^ui:|send-click|verify/.test(s.step)).map((s) => s.step + JSON.stringify(s.data)).join(" → ").replace(/\+?972\d{9}/g, "<num>").slice(0, 400));
      check(open && open.data.target === sendTo.slice(1), "the chat opened was the test number's");
      check(r.status === "sent" && v && v.data.dom && !/pending/i.test(v.data.dom.icon || ""), `sent, and WhatsApp took it (${v && v.data.dom ? v.data.dom.icon : "not seen"})`);
    }
    const shown = await page.evaluate((tag) => [...document.querySelectorAll('#main [role="row"]')].filter((r) => r.querySelector('[data-testid="msg-container"]') && r.textContent.includes(tag)).length, tag);
    check(shown === run.rows.length, `the chat shows ${shown} of ${run.rows.length} messages with tag ${tag}`);
    console.log(failures ? `✗ ${failures} check(s) failed. Details: ${path.join(OUT, "hidden-run.json")}` : "✓ All background-tab send checks passed.");
    return done(failures ? 1 : 0);
  }
  for (const r of run.rows) {
    const step = (name) => r.steps.filter((s) => s.step === name).pop();
    console.log(`  ${r.number}: ${r.status} — ${r.reason}`);
    for (const s of r.steps.filter((s) => s.step.startsWith("open:"))) console.log("      " + (s.step.slice(5) + " " + JSON.stringify(s.data)).slice(0, 300));
    check(r.status === "filled", `${r.number}: chat opened and the message was filled`);
    if (r.status !== "filled") continue;
    check(step("fill") && step("fill").data.matches, `${r.number}: the box holds exactly the message`);
    check(step("send-button") && step("send-button").data.found, `${r.number}: the send button was found (not clicked)`);
    check(step("clear-draft") && step("clear-draft").data.cleared, `${r.number}: the draft was deleted afterwards`);
  }
  const blocked = await page.evaluate(() => window.__sendBlocked || []);
  check(blocked.length === 0, "nothing tried to send" + (blocked.length ? ` (blocked: ${blocked.join(", ")})` : ""));
  const leftover = await page.evaluate(() => { const b = document.querySelector('#main footer [contenteditable="true"]'); return b ? b.innerText.trim() : ""; });
  check(!leftover, "no draft left in the open chat");
  if (pageErrors.length) console.log("  page errors:\n    " + pageErrors.slice(0, 5).join("\n    "));
  console.log(failures ? `✗ ${failures} check(s) failed. Details: ${path.join(OUT, "hidden-run.json")}` : "✓ All background-tab checks passed.");
  await done(failures ? 1 : 0);
})().catch((e) => { if (e.message !== STOP) console.error("✗ " + e.message); done(1); });
