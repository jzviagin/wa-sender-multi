// Shows, on REAL WhatsApp Web, how an open chat shows its messages and their dates. Opens chats only;
// types nothing into the message box and sends nothing.
//   node probe-history.js +9725XXXXXXXX [+9725YYYYYYYY ...]
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const PROFILE = path.join(os.homedir(), ".wa-sender-multi-test", "profile");
const nums = process.argv.slice(2).filter((a) => a.startsWith("+"));
(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, { channel: "chromium", headless: false, viewport: { width: 1280, height: 860 },
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36" });
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto("https://web.whatsapp.com/");
  if (!(await page.waitForSelector("#side", { timeout: 60000 }).then(() => true, () => false))) { console.error("not linked"); await ctx.close(); process.exit(2); }
  await page.waitForTimeout(5000);
  const out = {};
  for (const n of nums) {
    await page.keyboard.press("Escape"); await page.waitForTimeout(400);
    await page.click('[aria-label="New chat"]'); await page.waitForTimeout(1500);
    await page.keyboard.type(n, { delay: 30 }); await page.waitForTimeout(5000);
    await page.locator('[data-testid="cell-frame-container"]').first().click(); // a real click: probe only
    await page.waitForTimeout(5000);
    out[n] = await page.evaluate(() => {
      const main = document.querySelector("#main");
      if (!main) return { error: "no #main" };
      const pane = main.querySelector('[role="application"]') || main;
      const kids = [];
      // every row-ish element in order, with the date-ish attributes
      for (const el of main.querySelectorAll('[role="row"], [data-pre-plain-text], [data-testid*="date"], [data-testid*="system"], [data-testid*="encrypt"]')) {
        kids.push({ tag: el.tagName, role: el.getAttribute("role"), testid: el.getAttribute("data-testid"), pre: el.getAttribute("data-pre-plain-text"),
          dataId: (el.querySelector("[data-id]") || {}).getAttribute ? el.querySelector("[data-id]")?.getAttribute("data-id")?.slice(0, 14) : null,
          text: (el.innerText || el.textContent || "").replace(/\s+/g, " ").slice(0, 90) });
      }
      const firstRow = main.querySelector('[role="row"]');
      const allRows = [...main.querySelectorAll('[role="row"]')];
      let list = firstRow && firstRow.parentElement;
      while (list && !allRows.every((r) => list.contains(r))) list = list.parentElement;
      const seq = list ? [...list.children].map((c) => ({ tag: c.tagName, role: c.getAttribute("role"), tabindex: c.getAttribute("tabindex"),
        testid: c.getAttribute("data-testid") || (c.querySelector("[data-testid]") || {}).getAttribute?.call(c.querySelector("[data-testid]"), "data-testid"),
        hasDataId: !!c.querySelector("[data-id]"), pre: (c.querySelector("[data-pre-plain-text]") || {}).getAttribute?.call(c.querySelector("[data-pre-plain-text]"), "data-pre-plain-text"),
        text: (c.innerText || c.textContent || "").replace(/\s+/g, " ").slice(0, 50) })) : null;
      return { header: (main.querySelector("header") || {}).innerText, count: kids.length, seq: seq && seq.slice(-30), listChildren: seq && seq.length };
    });
  }
  fs.writeFileSync(path.join(__dirname, "out", "probe-history.json"), JSON.stringify(out, null, 1));
  await page.keyboard.press("Escape");
  await ctx.close();
  console.log("saved out/probe-history.json");
})().catch((e) => { console.error(e); process.exit(1); });
