// How an outgoing message looks in WhatsApp Web's page. Sends nothing.
//   node probe-bubble.js +972547691625 <text in the message>
const { chromium } = require("playwright");
const path = require("path"), os = require("os");
const [num, needle] = [process.argv[2], process.argv[3]];
(async () => {
  const ctx = await chromium.launchPersistentContext(path.join(os.homedir(), ".wa-sender-multi-test", "profile"), { channel: "chromium", headless: true, viewport: { width: 1280, height: 860 },
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36" });
  const page = ctx.pages()[0] || await ctx.newPage();
  await page.goto("https://web.whatsapp.com/");
  await page.waitForSelector("#side", { timeout: 60000 }); await page.waitForTimeout(4000);
  await page.locator('button[aria-label="New chat"]').click();
  await page.locator('input[aria-label^="Search name"]').fill(num);
  await page.waitForTimeout(3000);
  await page.keyboard.press("Enter");
  await page.waitForSelector("#main footer", { timeout: 10000 });
  await page.waitForTimeout(2000);
  const info = await page.evaluate((needle) => {
    const hits = [...document.querySelectorAll("#main *")].filter((e) => e.childElementCount === 0 && e.textContent.includes(needle));
    const leaf = hits[hits.length - 1];
    if (!leaf) return { error: "not found", messageOut: document.querySelectorAll("#main .message-out").length };
    const chain = [];
    for (let e = leaf; e && e.id !== "main"; e = e.parentElement) {
      const a = {}; for (const at of e.attributes) if (at.name !== "class" && at.name !== "style") a[at.name] = at.value.slice(0, 60);
      chain.push({ tag: e.tagName, cls: (e.className && e.className.baseVal === undefined ? e.className : "").split(" ").filter((c) => !/^x[a-z0-9]{3,9}$/.test(c)).join(" ").slice(0, 80), attrs: a });
    }
    const icons = [...new Set([...document.querySelectorAll("#main [data-icon]")].map((e) => e.getAttribute("data-icon")))];
    const rows = [...document.querySelectorAll('#main [role="row"]')].slice(-4).map((r) => ({
      text: r.textContent.slice(0, 50),
      icons: [...r.querySelectorAll("[data-icon]")].map((e) => e.getAttribute("data-icon")),
      arias: [...r.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label").slice(0, 40)),
      testids: [...new Set([...r.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid").replace(/[A-F0-9]{12,}/, "<id>")))],
      pre: (r.querySelector("[data-pre-plain-text]") || { getAttribute: () => null }).getAttribute("data-pre-plain-text"),
    }));
    const firstIn = [...document.querySelectorAll('#main [role="row"]')].find((r) => r.querySelector('[data-icon="tail-in"]'));
    return { rows, anyTailIn: !!firstIn, messageOut: document.querySelectorAll("#main .message-out").length, messageIn: document.querySelectorAll("#main .message-in").length,
      dataId: document.querySelectorAll("#main [data-id]").length, roleRow: document.querySelectorAll('#main [role="row"]').length, icons, };
  }, needle);
  console.log(JSON.stringify(info, null, 1).replace(/\+?972\d{9}/g, "<num>").replace(/(false|true)_\d+@[a-z.]+_[A-F0-9]+/g, "$1_<id>"));
  await ctx.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
