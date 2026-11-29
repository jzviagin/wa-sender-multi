// Shows, on REAL WhatsApp Web, what the New chat panel holds after typing a number. Sends nothing.
//   node probe-results.js +9725XXXXXXXX
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const PROFILE = path.join(os.homedir(), ".wa-sender-multi-test", "profile");
const number = (process.argv[2] || "").replace(/[^\d+]/g, "");
(async () => {
  const ctx = await chromium.launchPersistentContext(PROFILE, { channel: "chromium", headless: false, viewport: { width: 1280, height: 860 },
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36" });
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto("https://web.whatsapp.com/");
  if (!(await page.waitForSelector("#side", { timeout: 60000 }).then(() => true, () => false))) { console.error("not linked"); await ctx.close(); process.exit(2); }
  await page.waitForTimeout(5000);
  await page.click('[aria-label="New chat"]');
  await page.waitForTimeout(1500);
  await page.keyboard.type(number, { delay: 40 });
  await page.waitForTimeout(6000);
  const dump = await page.evaluate(() => {
    const box = document.activeElement;
    const search = document.querySelector('#side input, #side [contenteditable="true"]');
    let p = box;
    while (p.parentElement && p.parentElement !== document.body) { const up = p.parentElement; if ((search && up.contains(search)) || up.querySelector("#pane-side")) break; p = up; }
    const walk = (el, d) => {
      if (d > 30) return "";
      const a = ["role", "tabindex", "aria-label", "data-testid", "data-icon", "aria-selected"].map((k) => el.getAttribute(k) != null ? `${k}=${JSON.stringify(el.getAttribute(k))}` : "").filter(Boolean).join(" ");
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ");
      const r = el.getBoundingClientRect();
      let s = `${"  ".repeat(d)}<${el.tagName.toLowerCase()} ${a}> ${r.width ? "" : "(0w)"} ${own.slice(0, 60)}\n`;
      for (const c of el.children) s += walk(c, d + 1);
      return s;
    };
    return { boxTag: box.tagName, boxAttrs: [...box.attributes].map((x) => x.name + "=" + x.value).join(" "), panelTag: p.tagName, tree: walk(p, 0) };
  });
  fs.writeFileSync(path.join(__dirname, "out", "probe-results.txt"), JSON.stringify({ ...dump, tree: undefined }, null, 1) + "\n" + dump.tree);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await ctx.close();
  console.log("saved out/probe-results.txt");
})().catch((e) => { console.error(e); process.exit(1); });
