// Finds out, on REAL WhatsApp Web, which code-generated input opens a chat from the New chat
// search results. Sends nothing: it only opens chats and closes them again.
//
//   node probe-open.js +972547691625
//
// For each way: press + (New chat), type the number, wait for the result, try that way, and check
// whether the chat opened. A real (trusted) click from Playwright is tried last as the control.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const os = require("os");

const PROFILE = path.join(os.homedir(), ".wa-sender-multi-test", "profile");
const OUT = path.join(__dirname, "out");
const number = (process.argv[2] || "").replace(/[^\d+]/g, "");
if (!/^\+\d{10,15}$/.test(number)) { console.error("usage: node probe-open.js +9725XXXXXXXX"); process.exit(2); }
const key = number.slice(-8);

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium", headless: false, viewport: { width: 1280, height: 860 },
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto("https://web.whatsapp.com/");
  if (!(await page.waitForSelector("#side", { timeout: 60000 }).then(() => true, () => false))) { console.error("not linked"); await ctx.close(); process.exit(2); }
  await page.waitForTimeout(5000);

  // Helpers that run in the page. They only use DOM events, the same as the extension can.
  await page.evaluate(`
    window.__probe = {
      vis: (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; },
      panel: null, box: null,
      async openNewChat(num) {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const btn = document.querySelector('button[aria-label="New chat"], [aria-label="New chat"], [data-icon*="new-chat"]');
        if (!btn) return "no New chat button";
        const before = new Set(document.querySelectorAll("input"));
        for (const t of ["mousedown", "mouseup", "click"]) btn.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
        let box = null;
        for (let i = 0; i < 40 && !box; i++) { await sleep(100); box = [...document.querySelectorAll("input")].find((el) => !before.has(el) && this.vis(el)) || document.querySelector('input[aria-label^="Search name"]'); }
        if (!box) return "drawer box not found";
        box.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(box, num);
        box.dispatchEvent(new Event("input", { bubbles: true }));
        const search = document.querySelector('#side input[aria-label="Search or start a new chat"]');
        let p = box;
        while (p.parentElement && p.parentElement !== document.body && !(search && p.parentElement.contains(search)) && !p.parentElement.querySelector("#pane-side")) p = p.parentElement;
        this.panel = p; this.box = box;
        return "ok";
      },
      rows() {
        return [...this.panel.querySelectorAll('[role="listitem"], [role="row"], [role="option"]')]
          .filter((r) => this.vis(r) && !(r.parentElement && r.parentElement.closest('[role="listitem"], [role="row"], [role="option"]')) && r.innerText.trim() && !/^(new (group|contact|community))$/i.test(r.innerText.trim()));
      },
      describe(r) {
        const pick = (el) => el && { tag: el.tagName, role: el.getAttribute("role"), tabindex: el.getAttribute("tabindex"), aria: el.getAttribute("aria-label"), testid: el.getAttribute("data-testid") };
        return { text: r.innerText.trim().split("\\n").slice(0, 2).join(" | "), row: pick(r), inner: [...r.querySelectorAll('[role], [tabindex], [data-testid]')].slice(0, 6).map(pick) };
      },
      header() { const h = document.querySelector("#main header"); return h ? h.innerText.slice(0, 80) : null; },
    };`);

  const ways = {
    "mouse events on the row's button": (r) => { const el = r.querySelector('[role="button"], [tabindex]') || r; for (const t of ["mousedown", "mouseup", "click"]) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); },
    "pointer+mouse events with coordinates on the innermost text": (r) => {
      const spans = [...r.querySelectorAll("span")].filter((s) => s.innerText.trim() && !s.children.length);
      const el = spans[0] || r; const b = el.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, view: window, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2, button: 0, buttons: 1, detail: 1 };
      el.dispatchEvent(new PointerEvent("pointerdown", { ...o, pointerId: 1, pointerType: "mouse", isPrimary: true }));
      el.dispatchEvent(new MouseEvent("mousedown", o));
      el.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0, pointerId: 1, pointerType: "mouse", isPrimary: true }));
      el.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
      el.dispatchEvent(new MouseEvent("click", { ...o, buttons: 0 }));
    },
    "element.click() on every focusable part": (r) => { for (const el of [r, ...r.querySelectorAll('[role="button"], [role="gridcell"], [tabindex]')]) el.click(); },
    "focus the row, Enter": (r) => { const el = r.querySelector("[tabindex]") || r; el.focus(); for (const t of ["keydown", "keypress", "keyup"]) el.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true })); },
    "Enter in the search box": () => { const b = window.__probe.box; b.focus(); for (const t of ["keydown", "keypress", "keyup"]) b.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true })); },
    "ArrowDown then Enter from the search box": async () => {
      const b = window.__probe.box; b.focus();
      const key = (el, k, code, kc) => { for (const t of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(t, { key: k, code, keyCode: kc, which: kc, bubbles: true, cancelable: true })); };
      key(b, "ArrowDown", "ArrowDown", 40);
      await new Promise((r) => setTimeout(r, 400));
      const a = document.activeElement;
      window.__probe.afterArrow = a && { tag: a.tagName, role: a.getAttribute("role"), text: (a.innerText || "").slice(0, 40) };
      key(a || b, "Enter", "Enter", 13);
    },
  };

  const results = [];
  const closeChat = async () => { await page.keyboard.press("Escape"); await page.waitForTimeout(400); await page.keyboard.press("Escape"); await page.waitForTimeout(600); };
  const tryWay = async (name, fn, trusted = false) => {
    await closeChat();
    const opened0 = await page.evaluate(() => window.__probe.header());
    const st = await page.evaluate((n) => window.__probe.openNewChat(n), number);
    if (st !== "ok") return results.push({ name, error: st });
    // wait for the result (WhatsApp may look the number up on its server)
    let rows = 0;
    for (let i = 0; i < 40 && !rows; i++) { await page.waitForTimeout(250); rows = await page.evaluate(() => window.__probe.rows().length); }
    const desc = await page.evaluate(() => window.__probe.rows().slice(0, 3).map((r) => window.__probe.describe(r)));
    if (!rows) return results.push({ name, error: "no result came up", opened0 });
    const t0 = Date.now();
    if (trusted) {
      const box = await page.evaluateHandle(() => window.__probe.rows()[0]);
      await box.asElement().click();
    } else {
      await page.evaluate(`(${fn.toString()})(window.__probe.rows()[0])`);
    }
    let header = null;
    for (let i = 0; i < 20; i++) { await page.waitForTimeout(150); header = await page.evaluate(() => window.__probe.header()); if (header && header !== opened0) break; }
    const opened = !!header && header !== opened0;
    const extra = await page.evaluate(() => window.__probe.afterArrow || null);
    results.push({ name, opened, ms: Date.now() - t0, header: opened ? "(a chat opened)" : header ? "(unchanged)" : null, rows, firstRow: desc[0], afterArrow: extra || undefined });
    console.log(`${opened ? "✓ OPENED " : "✗ ignored"}  ${name}`);
  };

  // Several rounds in a rotating order, so no way is always the first one tried.
  const rounds = Number((process.argv.find((x) => x.startsWith("--rounds=")) || "--rounds=1").split("=")[1]);
  const list = Object.entries(ways);
  for (let k = 0; k < rounds; k++) {
    const order = list.slice(k % list.length).concat(list.slice(0, k % list.length)).reverse();
    for (const [name, fn] of order) await tryWay(name, fn);
  }
  await tryWay("CONTROL: a real (trusted) mouse click", null, true);
  await closeChat();
  fs.writeFileSync(path.join(OUT, "probe-open.json"), JSON.stringify(results, null, 2));
  console.log("details: " + path.join(OUT, "probe-open.json"));
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
