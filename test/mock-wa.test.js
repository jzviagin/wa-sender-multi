// Loads the real extension in Chromium against a mock WhatsApp page and drives the Bulk tab.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const os = require("os");
const EXT = path.join(__dirname, "..", "extension");
const MOCK = fs.readFileSync(path.join(__dirname, "mock-wa.html"), "utf8");
const assert = (c, m) => { if (!c) { throw new Error("ASSERT: " + m); } console.log("  ✓", m); };

(async () => {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "pw-")), {
    channel: "chromium", headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let aiCalls = [];
  await ctx.route("https://web.whatsapp.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: MOCK }));

  let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  await sw.evaluate(() => {
    self.__aiCalls = [];
    self.fetch = async (url, init) => {
      // Like Safari stopping the background mid-request: this request never answers and the job is forgotten.
      if (self.__dropNext) { self.__dropNext = false; self.__dropped = (self.__dropped || 0) + 1; aiJobs.clear(); return new Promise(() => {}); }
      const body = JSON.parse(init.body);
      self.__aiCalls.push({ url, headers: init.headers, body });
      const isImg = body.messages[0].content.some((c) => c.type === "image");
      const isVar = !!body.output_config.format.schema.properties.messages;
      const n = isVar ? Number(body.messages[0].content[0].text.match(/Write (\d+) different/)[1]) : 0;
      self.__varN = (self.__varN || 0);
      // n good ones, plus a duplicate and a broken one that must be thrown away.
      const vs = isVar ? [...Array(n)].map(() => `אהלן {שם} (${++self.__varN}), הדירה ב{רחוב} פנויה?`) : [];
      const isNames = !!body.output_config.format.schema.properties.names;
      if (isNames) {
        const ns = [...body.messages[0].content[0].text.matchAll(/^\d+\. (.+)$/gm)].map((m) => ({ Guy: "גיא", Michal: "מיכל" })[m[1]] || m[1]);
        return new Response(JSON.stringify({ model: body.model, stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify({ names: ns }) }] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      const result = isVar ? { messages: [...vs, vs[0], "שלום {שם} {עיר}"] } : isImg
        ? { rows: [{ name: "נעם", firstName: "נעם", phone: "052-1111111", street: "ניסים אלוני" }], notes: "" }
        : { message: "היי {שם}, זה קובי זיו :)\nהדירה ב{רחוב} פנויה?" };
      return new Response(JSON.stringify({ model: body.model, stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 },
        content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(result) }] }),
        { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } });
    };
  });
  await sw.evaluate(() => chrome.storage.local.set({ apiKey: "sk-test", bulkSettings: { senderName: "קובי זיו", testPhone: "054-9999999", recentDays: 30, gapMin: 2, gapMax: 3 } }));

  const page = await ctx.newPage();
  const logs = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") logs.push(m.type() + ": " + m.text()); });
  page.on("pageerror", (e) => logs.push("pageerror: " + e.message));
  page.on("dialog", (d) => { console.log("  dialog:", d.message().split("\n")[0]); d.accept(); });
  await page.goto("https://web.whatsapp.com/");
  // The first part tests typing + clicking send (the fallback); direct sending is tested further down.
  await page.evaluate(() => { window.MOCK_NO_DIRECT = true; });
  await page.waitForSelector("#wa-sender-multi-host");
  await page.locator("#fab").click();
  await page.locator("#tab-bulk").click();

  // ---- AI path: screenshot extraction + template generation (mocked API) ----
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await page.locator("#b-file").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: png });
  await page.waitForFunction(() => document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-liststatus").textContent.includes("rows read"), null, { timeout: 15000 }).catch(async (e) => {
    console.log("STATUS:", await page.locator("#b-liststatus").textContent(), "aiCalls:", aiCalls.length); throw e; });
  console.log("AI extraction:");
  aiCalls = await sw.evaluate(() => self.__aiCalls);
  assert(aiCalls.length === 1, "one API call for the screenshot");
  const h = aiCalls[0].headers;
  assert(h["x-api-key"] === "sk-test" && h["anthropic-version"] === "2026-10-21" && h["anthropic-dangerous-direct-browser-access"] === "true", "API headers");
  assert(aiCalls[0].body.model === "claude-opus-5-5" && aiCalls[0].body.output_config.format.type === "json_schema", "model + structured output");
  assert((await page.locator("#b-rows tr").count()) === 1, "1 row from screenshot");
  await page.screenshot({ path: path.join(__dirname, "out", "after-extract.png") });
  console.log(await page.evaluate(() => { const h = document.querySelector("#wa-sender-multi-host"); const p = h.shadowRoot.querySelector(".panel"); const r = p.getBoundingClientRect(); return JSON.stringify({host: [h.offsetLeft, h.offsetTop], panel: [r.left, r.top, r.width, r.height], ml: p.style.marginLeft, mh: p.style.maxHeight, vw: innerWidth, vh: innerHeight}); }));
  await page.locator("#b-movein").fill("ינואר");
  await page.locator("#b-gen").click();
  await page.waitForFunction(() => document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-tpl").value.includes("{שם}"));
  const preview = await page.locator("#b-preview").textContent();
  assert(preview.startsWith("היי נעם") && preview.includes("בניסים אלוני"), "preview filled: " + preview.split("\n")[0]);

  console.log("Claude call when the background is stopped mid-request:");
  await page.evaluate(() => { document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-tpl").value = ""; });
  await sw.evaluate(() => { self.__dropNext = true; });
  const t0 = Date.now();
  await page.locator("#b-gen").click();
  await page.waitForFunction(() => document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-tpl").value.includes("{שם}"), null, { timeout: 40000 });
  console.log("     recovered after", Math.round((Date.now() - t0) / 1000) + "s");
  assert((await sw.evaluate(() => self.__dropped)) === 1, "started over and got the message");
  assert((await sw.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith("aiJob:")).length)) === 0, "job results cleaned up");

  // ---- adding to the list instead of replacing it ----
  assert(await page.locator("#b-add").isVisible(), "add-to-list option shown once there's a list");
  await page.locator("#b-add").check();
  const firstPhone = await page.locator("#b-rows tr input[data-k=phone]").first().inputValue();
  await page.locator("#b-file").setInputFiles({ name: "more.csv", mimeType: "text/csv", buffer: Buffer.from(`שם,טלפון,רחוב\nחדש,052-7777777,הרצל\nשוב,${firstPhone},הרצל\n`) });
  await page.waitForFunction(() => document.querySelector("#wa-sender-multi-host").shadowRoot.querySelectorAll("#b-rows tr").length === 2);
  const addNote = await page.locator("#b-liststatus").textContent();
  console.log("    ", addNote);
  assert(/Added 1 to the list \(now 2\); 1 were already in it/.test(addNote), "added the new owner, left out the one already listed");
  await page.locator("#b-add").uncheck();
  // ---- CSV with all scenarios ----
  const csv = "שם,טלפון,רחוב\nנעם כהן,052-1111111,ניסים אלוני\nאין ווטסאפ,050-0000000,הרצל\nכבר שלחתי,053-2222222,פנקס\nישן,054-3333333,ארלוזורוב\nכפול,052-1111111,דיזנגוף\n";
  await page.locator("#b-file").setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.waitForFunction(() => document.querySelector("#wa-sender-multi-host").shadowRoot.querySelectorAll("#b-rows tr").length === 5);
  console.log("CSV:");
  assert((await page.locator("#b-count").textContent()) === "4 of 5 ticked", "duplicate unticked");
  // The header box with a row that can't be ticked (the duplicate): it must untick all, then tick all again.
  assert(await page.locator("#b-all").isChecked(), "header box shows all ticked when every row that can be is");
  await page.locator("#b-all").click();
  assert((await page.locator("#b-count").textContent()) === "0 of 5 ticked", "header box unticks all: " + (await page.locator("#b-count").textContent()));
  await page.locator("#b-all").click();
  assert((await page.locator("#b-count").textContent()) === "4 of 5 ticked", "header box ticks all again (not the duplicate)");
  await page.locator("#b-rows tr input[type=checkbox]").nth(0).click();
  assert(await page.locator("#b-all").evaluate((c) => c.indeterminate && !c.checked), "header box shows part-ticked when some are unticked");
  await page.locator("#b-rows tr input[type=checkbox]").nth(0).click();

  const status = () => page.evaluate(() => [...document.querySelector("#wa-sender-multi-host").shadowRoot.querySelectorAll("#b-rows tr td.s")].map((t) => t.textContent.trim()));
  const runMode = async (mode, timeout = 60000) => {
    await page.locator("#b-mode").selectOption(mode);
    await page.evaluate(() => { document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-progress").textContent = ""; });
    await page.locator("#b-start").click();
    await page.waitForFunction(() => /^(Done|Stopped|⛔)/.test(document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-progress").textContent), null, { timeout });
    return status();
  };

  // UI only (the default) opens chats by clicking a New chat result; the test page honours the same
  // kinds of input real WhatsApp does (see mock-wa.html).
  // Counts every use of WhatsApp's own code (its module loader): UI-only runs must make none.
  await page.evaluate(() => { const req = window.require; window.MOCK_CODE_CALLS = []; window.require = (n) => { window.MOCK_CODE_CALLS.push(n); return req(n); }; });

  console.log("Check only:");
  let s = await runMode("check");
  s.forEach((x) => console.log("    ", x));
  assert(s[0].startsWith("🟢"), "new owner → would send");
  assert(s[1].startsWith("🟢") && s[1].includes("not looked up"), "check only doesn't look numbers up on WhatsApp");
  assert(s[2].startsWith("🟢") && s[2].includes("the chat itself is read when it's opened"), "Check only opens no chats: the chat is read when it's opened (Fill / Live)");
  assert(s[3].startsWith("🟢"), "old owner → would send");
  assert((await page.evaluate(() => MOCK.sent.length)) === 0, "nothing sent");
  assert(!(await page.evaluate(() => !!document.querySelector("#main"))), "no chat opened");
  assert((await page.locator("#b-mode").inputValue()) === "check", "mode reset to check");

  console.log("Fill, don't send:");
  s = await runMode("fill");
  s.forEach((x) => console.log("    ", x));
  assert(s[0].startsWith("📝") && s[0].includes("send button found"), "filled + found send button");
  assert((await page.evaluate(() => MOCK.sent.length)) === 0, "nothing sent");
  assert((await page.evaluate(() => document.querySelector("#main footer .box").textContent)) === "", "draft cleared");

  console.log("Send to myself:");
  s = await runMode("self", 90000);
  s.forEach((x) => console.log("    ", x));
  const sentSelf = await page.evaluate(() => MOCK.sent);
  assert(sentSelf.length === 4 && sentSelf.every((m) => m.to === "972549999999"), "4 messages, all to the test number (UI only: owners' numbers aren't looked up)");
  assert(sentSelf[0].text.startsWith("[בדיקה → נעם"), "test prefix names the owner");
  assert(s[0].startsWith("✅"), "confirmed sent");
  let sentLog = await sw.evaluate(() => chrome.storage.local.get("sentLog"));
  assert(!sentLog.sentLog, "self mode doesn't write sent history");

  console.log("Live (2 rows) + broken send button:");
  // Only row 1 (new) and row 4 (old), and make the send button do nothing for the first.
  await page.evaluate(() => {
    const r = document.querySelector("#wa-sender-multi-host").shadowRoot;
    [1, 2].forEach((i) => r.querySelectorAll("#b-rows tr input[type=checkbox]")[i].click());
  });
  await page.evaluate(() => { window.MOCK_BROKEN_SEND = true; });
  setTimeout(() => page.evaluate(() => { window.MOCK_BROKEN_SEND = false; }).catch(() => {}), 9000);
  s = await runMode("live", 120000);
  s.forEach((x) => console.log("    ", x));
  assert(s[0].startsWith("❌") && s[0].includes("stayed in the box"), "broken send → failed with reason");
  assert(s[3].startsWith("✅"), "second owner sent for real");
  const live = await page.evaluate(() => MOCK.sent.slice(4));
  assert(live.length === 1 && live[0].to === "972543333333" && live[0].text.startsWith("היי ישן"), "live message went to the owner, personalized");
  sentLog = await sw.evaluate(() => chrome.storage.local.get("sentLog"));
  assert(sentLog.sentLog && sentLog.sentLog["972543333333"], "live send recorded in sent history");
  const report = await page.locator("#b-report").textContent();
  assert(report.includes("Retry failed (1)"), "report offers retry");

  console.log("Retry failed:");
  await page.evaluate(() => { document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-progress").textContent = ""; });
  await page.locator("#b-retry").click();
  await page.waitForFunction(() => /^(Done|Stopped|⛔)/.test(document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-progress").textContent), null, { timeout: 60000 });
  s = await status();
  s.filter((x) => x).forEach((x) => console.log("    ", x));
  assert(s[0].startsWith("✅"), "retried row sent");

  console.log("Check again → the owners just messaged are skipped:");
  await page.evaluate(() => {
    const r = document.querySelector("#wa-sender-multi-host").shadowRoot;
    [1, 2].forEach((i) => r.querySelectorAll("#b-rows tr input[type=checkbox]")[i].click());
  });
  s = await runMode("check");
  s.forEach((x) => console.log("    ", x));
  assert(s[0].startsWith("⏭") && s[3].startsWith("⏭"), "both skipped as recently messaged");

  console.log("Run log:");
  const runs = await sw.evaluate(async () => { const { runIndex } = await chrome.storage.local.get("runIndex"); return runIndex; });
  assert(runs.length === 6, "6 runs saved");
  const last = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], runs[2]);
  assert(last.mode === "live" && last.rows[0].steps.some((x) => x.step === "send-click") && last.rows[0].steps.some((x) => x.step === "screenshot"), "live run log has steps + screenshot attempt");
  console.log("    snapshot step:", JSON.stringify(last.rows[0].steps.find((x) => x.step === "page-snapshot").data).slice(0, 200));
  console.log("    screenshot step:", JSON.stringify(last.rows[0].steps.find((x) => x.step === "screenshot").data).slice(0, 120));

  assert(JSON.stringify(last.settings.gapSeconds) === "[2,3]", "live pause comes from Settings");
  assert(last.events.filter((e) => e.event === "wait" && e.secs > 1).every((e) => e.secs >= 2 && e.secs <= 3), "waits within 2–3s");

  console.log("Different wording for each owner:");
  await page.locator("#b-addrow").click();
  const lastRow = () => page.locator("#b-rows tr").last();
  await lastRow().locator("input[data-k=firstName]").fill("Guy"); await lastRow().locator("input[data-k=firstName]").press("Tab");
  await lastRow().locator("input[data-k=phone]").fill("052-8888888"); await lastRow().locator("input[data-k=phone]").press("Tab");
  await lastRow().locator("input[data-k=street]").fill("הרצל"); await lastRow().locator("input[data-k=street]").press("Tab");
  await page.locator("#b-heb").click();
  await page.waitForFunction(() => /Changed 1 names/.test(document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-liststatus").textContent));
  assert((await lastRow().locator("input[data-k=firstName]").inputValue()) === "גיא", "English name → Hebrew");

  await page.locator("#b-vary").check();
  await page.locator("#b-varyn").fill("30");
  const callsBefore = await sw.evaluate(() => self.__aiCalls.length);
  assert((await page.locator("#b-gen").textContent()) === "Write 30 versions", "one button, says what it writes");
  assert(!(await page.locator("#b-tpl").isVisible()), "single message hidden while versions are on");
  await page.locator("#b-gen").click();
  await page.waitForFunction(() => /versions in/.test(document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-genstatus").textContent));
  console.log("    ", await page.locator("#b-genstatus").textContent());
  assert((await page.locator("#b-varylist .ver").count()) === 30, "30 versions listed");
  const vcalls = (await sw.evaluate(() => self.__aiCalls)).slice(callsBefore);
  assert(vcalls.length === 3 && vcalls[2].body.messages[0].content[0].text.includes("batch 2 of 2"), "one click = message + 2 parallel version batches (25 + 5)");
  await page.locator("#b-varylist .ver").first().locator("button").click();
  assert((await page.locator("#b-varylist .ver").count()) === 29, "removed one version");
  const firstLeft = await page.locator("#b-varylist .ver .vt").first().textContent();
  assert(firstLeft.includes("(2)") && firstLeft.includes("נעם"), "versions shown filled in for the first row");

  await page.locator("#b-varylist").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(__dirname, "out", "versions.png") });
  await page.locator("#b-gmin").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(__dirname, "out", "send.png") });
  console.log("  check with the recent-message check off:");
  await page.locator("#b-skiprecent").uncheck();
  await page.waitForTimeout(300);
  s = await runMode("check");
  s.forEach((x) => console.log("    ", x));
  assert(s[0].startsWith("🟢") && s[0].includes("check is off") && s[3].startsWith("🟢"), "recent check off → not skipped");
  let idx = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
  const vrun = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], idx[0]);
  const texts = vrun.rows.map((r) => r.text);
  texts.forEach((t) => console.log("     text:", t.replace(/\n/g, " / ")));
  assert(vrun.rows.length === 5 && new Set(texts).size === 5 && vrun.rows.every((r) => r.version), "each owner got a version");
  assert(vrun.rows.every((r) => r.text.includes(r.firstName) && !r.text.includes("{")), "versions are personalized");
  assert(vrun.vary.versions === 29 && !vrun.settings.skipRecent, "run log records versions + check off");
  await page.locator("#b-skiprecent").check();
  await page.waitForTimeout(300);

  console.log("  send to myself uses the pause and the previewed version:");
  for (let i = 0; i < 5; i++) {
    const b = page.locator("#b-rows tr input[type=checkbox]").nth(i);
    if (await b.isChecked()) await b.click();
  }
  // tick row 1 too, so there's a pause between two sends
  await page.locator("#b-rows tr input[type=checkbox]").nth(0).click();
  await sw.evaluate(async () => { await chrome.storage.local.remove("sentLog"); });
  s = await runMode("self", 60000);
  s.forEach((x) => console.log("    ", x));
  const lastSent = await page.evaluate(() => MOCK.sent[MOCK.sent.length - 1]);
  console.log("     sent:", lastSent.text.replace(/\n/g, " / "));
  assert(lastSent.text.endsWith(texts[4]) && lastSent.to === "972549999999", "sent the previewed version");
  idx = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
  const srun = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], idx[0]);
  console.log("     waits:", JSON.stringify(srun.events.filter((e) => e.event === "wait").map((e) => e.secs)), "gap", JSON.stringify(srun.settings.gapSeconds));
  assert(JSON.stringify(srun.settings.gapSeconds) === "[2,3]", "self mode uses the pause setting");
  assert((await sw.evaluate(() => self.__aiCalls.length)) === callsBefore + 3, "no extra AI calls when sending");
  await page.locator("#b-vary").uncheck();
  assert((await page.locator("#b-tpl").isEditable()) && (await page.locator("#b-varylist .ver").count()) === 0 && (await page.locator("#b-gen").textContent()) === "Write message",
    "unticking clears the versions and brings the single message back");

  const opens = srun.rows.flatMap((r) => r.steps.filter((x) => x.step === "chat-open").map((x) => x.data.method));
  assert(opens.length > 0 && opens.every((m) => m === "new chat (UI)") && (await page.evaluate(() => MOCK.sent.every((m) => !m.direct))),
    "by default every chat is opened through + New chat and the message is sent by clicking Send");
  assert((await page.evaluate(() => window.MOCK_ADD_CONTACT || 0)) === 0, "owners that aren't contacts (a bare result with an Add to contacts button) open, and Add to contacts is never pressed");
  const codeCalls = await page.evaluate(() => window.MOCK_CODE_CALLS);
  assert(codeCalls.length === 0, "UI-only runs made no calls into WhatsApp's code" + (codeCalls.length ? ": " + [...new Set(codeCalls)].join(", ") : ""));
  assert(!srun.rows.some((r) => r.steps.some((x) => x.step === "inspect")) && srun.events.some((e) => e.event === "ui-only") && !srun.events.some((e) => e.event === "page-line"),
    "no number lookups and no page bridge in UI-only runs");
  const allRuns = await sw.evaluate(async () => { const got = await chrome.storage.local.get(null); return Object.keys(got).filter((k) => k.startsWith("run:")).map((k) => got[k]); });
  const notwaWaits = allRuns.flatMap((r) => r.events.filter((e) => e.event === "wait" && (r.rows.find((x) => x.i === e.afterRow) || {}).status === "skip-notwa"));
  console.log("     waits after not-on-WhatsApp rows:", JSON.stringify(notwaWaits.map((e) => e.secs)));
  assert(notwaWaits.length > 0 && notwaWaits.every((e) => e.secs === 5), "a 5-second pause (the default) after a number New chat found nothing for");
  console.log("Direct send (works with the window hidden):");
  assert(!(await page.locator("#b-direct").isChecked()), "background sending is off by default");
  await page.locator("#b-direct").check(); // the warning dialog is accepted
  await page.waitForTimeout(300);
  assert(/without opening the chat/.test(await page.locator("#b-directhint").textContent()) && (await sw.evaluate(async () => (await chrome.storage.local.get("bulkSettings")).bulkSettings.sendDirect)) === true, "turned on after the warning");
  await page.evaluate(() => { window.MOCK_NO_DIRECT = false; });
  await page.evaluate(() => { document.querySelector("#app").replaceChildren(); }); // no chat on screen
  s = await runMode("self", 60000);
  s.forEach((x) => console.log("    ", x));
  const dsent = await page.evaluate(() => MOCK.sent[MOCK.sent.length - 1]);
  assert(dsent.direct && dsent.to === "972549999999" && dsent.text.includes("גיא"), "sent through WhatsApp's own code");
  idx = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
  const drun = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], idx[0]);
  const drow = drun.rows.find((r) => r.status === "sent");
  console.log("     steps:", drow.steps.map((x) => x.step).join(" → "));
  assert(drow.steps.some((x) => x.step === "send-direct" && x.data.ok) && !drow.steps.some((x) => x.step.startsWith("open:")), "no chat opened, no clicking");
  assert(!(await page.evaluate(() => !!document.querySelector("#main"))), "nothing on screen changed");
  const ka = drun.events.find((e) => e.event === "keep-awake");
  console.log("     keep-awake:", JSON.stringify(ka), " wake-lock:", JSON.stringify(drun.events.find((e) => e.event === "wake-lock")));
  assert(ka && ka.ok, "keep-awake requested (Chrome)");

  console.log("  WhatsApp refuses a message (ack -1) → failed, and the run stops:");
  await page.evaluate(() => { window.MOCK_ACK = -1; });
  await page.locator("#b-skiprecent").uncheck(); await page.waitForTimeout(300);
  s = await runMode("self", 60000);
  s.forEach((x) => console.log("    ", x));
  const haltMsg = await page.locator("#b-progress").textContent();
  console.log("     ", haltMsg.slice(0, 120));
  assert(s.filter((x) => x.includes("refused")).length === 1 && s.some((x) => x.includes("stopped before")) && !s.some((x) => x.startsWith("✅")), "refused row failed, the rest not tried");
  assert(haltMsg.startsWith("⛔"), "says why it stopped");
  await page.evaluate(() => { window.MOCK_ACK = undefined; });
  await page.locator("#b-skiprecent").check(); await page.waitForTimeout(300);

  console.log("  with the window hidden (as the extension sees it):");
  // Headless Chrome never hides a page, so make the extension's own world see document.visibilityState = "hidden".
  const cdp = await ctx.newCDPSession(page);
  const worlds = [];
  cdp.on("Runtime.executionContextCreated", (e) => worlds.push(e.context));
  await cdp.send("Runtime.enable");
  await page.waitForTimeout(300);
  const iso = worlds.find((c) => c.auxData && c.auxData.type === "isolated" && /WA Sender/.test(c.name));
  assert(iso, "found the extension's world");
  const setVis = (state) => cdp.send("Runtime.evaluate", { contextId: iso.id, expression:
    `Object.defineProperty(document, "visibilityState", { get: () => "${state}", configurable: true }); document.dispatchEvent(new Event("visibilitychange"));` });
  // rows 1 and Guy are ticked; with the recent check off both are sent (2 owners → one pause)
  await page.locator("#b-skiprecent").uncheck(); await page.waitForTimeout(300);
  await sw.evaluate(async () => { await chrome.storage.local.remove("sentLog"); });
  await sw.evaluate(() => { self.__sleeps = 0; const orig = self.setTimeout; }); 
  let before = await page.evaluate(() => MOCK.sent.length);
  await setVis("hidden");
  // Like Safari with a hidden window: anything the background tries to do in the page never comes back.
  await sw.evaluate(() => { self.__realRunInPage = runInPage; runInPage = () => new Promise(() => {}); });
  s = await runMode("self", 90000);
  await sw.evaluate(() => { runInPage = self.__realRunInPage; });
  idx = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
  let hrun = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], idx[0]);
  let hs = await page.evaluate((b) => MOCK.sent.slice(b), before);
  console.log("     sent:", hs.length, "| rows:", hrun.rows.map((r) => r.status).join(", "), "| events:", hrun.events.map((e) => e.event + (e.state ? ":" + e.state : "") + (e.secs ? ":" + e.secs + "s" : "") + (e.error ? ":" + e.error.slice(0, 40) : "")).join(", "));
  assert(hs.length === 2 && hs.every((m) => m.direct), "both sent directly while hidden, with the background cut off from the page");
  const pl = hrun.events.find((e) => e.event === "page-line");
  console.log("     page-line:", JSON.stringify(pl));
  assert(pl && pl.ok, "panel talks to the page directly");
  const toneEv = hrun.events.find((e) => e.event === "tone");
  console.log("     tone:", JSON.stringify(toneEv));
  assert(toneEv && toneEv.state.startsWith("running"), "keep-alive tone playing during the run: " + (toneEv && toneEv.state));
  assert(hrun.events.some((e) => e.event === "wait" && e.secs >= 2), "paused between them (through the background)");

  console.log("  hidden + no direct send → types it in without waiting for the window:");
  await page.evaluate(() => { window.MOCK_NO_DIRECT = true; });
  await page.locator("#b-rows tr input[type=checkbox]").nth(0).click(); // just one owner
  await page.locator("#b-skiprecent").check(); await page.waitForTimeout(300);
  await sw.evaluate(async () => { await chrome.storage.local.remove("sentLog"); });
  before = await page.evaluate(() => MOCK.sent.length);
  await page.locator("#b-mode").selectOption("self");
  await page.evaluate(() => { document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-progress").textContent = ""; });
  await page.locator("#b-start").click();
  await page.waitForFunction(() => /^(Done|Stopped|⛔)/.test(document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-progress").textContent), null, { timeout: 60000 });
  hs = await page.evaluate((b) => MOCK.sent.slice(b), before);
  idx = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
  hrun = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], idx[0]);
  assert(hs.length === 1 && !hs[0].direct, "typed in and sent while the window stayed hidden");
  assert(!hrun.rows.some((r) => r.steps.some((x) => x.step === "waiting-for-window")), "never waited for the window");
  await setVis("visible");
  await page.evaluate(() => { window.MOCK_NO_DIRECT = false; });

  console.log("  hidden + a failed direct attempt → tries again in the background, no waiting:");
  await sw.evaluate(async () => { await chrome.storage.local.remove("sentLog"); });
  await page.waitForTimeout(2500);
  before = await page.evaluate(() => { window.MOCK_LOOKUP_FAIL = 0; window.__arm = true; return MOCK.sent.length; });
  await setVis("hidden");
  s = await runMode("self", 90000);
  idx = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
  hrun = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], idx[0]);
  hs = await page.evaluate((b) => MOCK.sent.slice(b), before);
  hrun.rows.forEach((r) => console.log("     row", r.i, r.status, r.steps.map((x) => x.step + (x.step.startsWith("send-direct") || x.step === "verify" ? JSON.stringify(x.data).slice(0, 140) : "")).join(" → ")));
  assert(hs.length === 1 && hs[0].direct, "sent once, directly, on the second try");
  assert(hrun.rows.some((r) => r.steps.filter((x) => x.step === "send-direct").length === 2), "first direct attempt failed, second one sent");
  assert(!hrun.rows.some((r) => r.steps.some((x) => x.step === "waiting-for-window")), "never waited for the window");
  await setVis("visible");

  console.log("  account restricted (notice in place of the message box) → the run stops at once:");
  await page.evaluate(() => { window.MOCK_RESTRICTED = true; window.MOCK_NO_DIRECT = true; });
  await sw.evaluate(async () => { await chrome.storage.local.remove("sentLog"); });
  before = await page.evaluate(() => MOCK.sent.length);
  await runMode("self", 90000);
  const rp = await page.locator("#b-progress").textContent();
  console.log("    ", rp.slice(0, 140));
  assert(/^⛔ Stopped: WhatsApp shows: “Your account on linked devices is restricted/.test(rp), "stopped with WhatsApp's restriction notice");
  assert((await page.evaluate(() => MOCK.sent.length)) === before, "nothing sent while restricted");
  idx = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
  hrun = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], idx[0]);
  assert(hrun.rows.filter((r) => r.steps.some((x) => x.step === "start")).length === 1, "only the first owner was tried");
  await page.evaluate(() => { window.MOCK_RESTRICTED = false; window.MOCK_NO_DIRECT = false; });

  console.log("  the message stays on the clock (Pending) → not counted as sent:");
  if (await page.locator("#b-direct").isChecked()) { await page.locator("#b-direct").uncheck(); await page.waitForTimeout(300); }
  // (the restricted chat from the last case is closed first: Start refuses while WhatsApp shows a restriction)
  await page.evaluate(() => { window.MOCK_PENDING = true; window.MOCK_NO_DIRECT = false; document.querySelector("#app").replaceChildren(); });
  s = await runMode("self", 120000);
  const pend = s.find((x) => /Pending/.test(x));
  s.filter((x) => x).forEach((x) => console.log("    ", x));
  { const ix = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
    const pr = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], ix[0]);
    pr.rows.forEach((r) => console.log("     row", r.i, r.status, r.steps.map((x) => x.step + (/^ui:|verify|exception|snapshot/.test(x.step) ? JSON.stringify(x.data).slice(0, 200) : "")).join(" → "))); }
  assert(pend && pend.startsWith("⚠"), "marked not confirmed, saying it's still Pending");
  await page.evaluate(() => { window.MOCK_PENDING = false; });

  console.log("  WhatsApp ignores both the click and Enter on the New chat result → that row fails clearly, nothing typed:");
  if (await page.locator("#b-direct").isChecked()) { await page.locator("#b-direct").uncheck(); await page.waitForTimeout(300); }
  await page.evaluate(() => { window.MOCK_IGNORE_RESULT_INPUT = true; document.querySelector("#app").replaceChildren(); });
  before = await page.evaluate(() => MOCK.sent.length);
  s = await runMode("fill", 60000);
  const ign = s.find((x) => x.startsWith("❌"));
  s.forEach((x) => console.log("    ", x));
  assert(ign && ign.includes("didn't open the chat when its search result was clicked"), "says the click on the result was ignored");
  assert(!(await page.evaluate(() => !!document.querySelector("#main"))) && (await page.evaluate(() => MOCK.sent.length)) === before, "no chat opened, nothing typed or sent");
  await page.evaluate(() => { window.MOCK_IGNORE_RESULT_INPUT = false; });

  console.log("  WhatsApp's \"Get notifications\" popup is open (blocks +) and the message has an emoji:");
  await page.evaluate(() => { document.querySelector("#app").replaceChildren(); window.mockNotifyPrompt(); });
  const tplBefore = await page.locator("#b-tpl").inputValue();
  await page.locator("#b-tpl").fill("אהלן {שם} 🙂\nבדיקה עם סמיילי ברחוב {רחוב}");
  before = await page.evaluate(() => MOCK.sent.length);
  s = await runMode("self", 120000);
  s.filter((x) => x).forEach((x) => console.log("    ", x));
  { const ix = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
    const pr = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], ix[0]);
    pr.rows.forEach((r) => console.log("     row", r.i, r.status, r.steps.map((x) => x.step + (/^ui:popup|verify/.test(x.step) ? JSON.stringify(x.data).slice(0, 160) : "")).join(" → ")));
    const np = await page.evaluate(() => ({ later: window.MOCK_NOTIFY_LATER || 0, cont: window.MOCK_NOTIFY_CONTINUE || 0, open: !!document.querySelector("[data-animate-modal-popup]") }));
    assert(np.later === 1 && np.cont === 0 && !np.open, "the popup was closed with its own \"Not now\" (never Continue)");
    assert(pr.rows.some((r) => r.steps.some((x) => x.step === "ui:popup" && x.data.closed)), "closing it is in the run log");
    const sentNow = (await page.evaluate((b) => MOCK.sent.slice(b), before));
    assert(sentNow.length > 0 && sentNow.every((m) => m.text.includes("🙂")), "messages with an emoji were sent");
    assert(pr.rows.filter((r) => r.steps.some((x) => x.step === "send-click")).every((r) => r.status === "sent"), "and each was confirmed as sent (the emoji shows as a picture in the chat)"); }
  console.log("  a popup the extension doesn't know stays open, and the row says what blocked it:");
  await page.evaluate(() => { document.querySelector("#app").replaceChildren();
    const d = document.createElement("div"); d.setAttribute("data-animate-modal-popup", "true");
    d.innerHTML = '<div role="dialog" style="position:fixed;top:30%;left:30%;background:#fff;border:1px solid;padding:10px">Something new from WhatsApp<br><button>OK</button></div>';
    d.querySelector("button").addEventListener("click", () => { window.MOCK_UNKNOWN_OK = 1; d.remove(); });
    document.body.append(d); });
  before = await page.evaluate(() => MOCK.sent.length);
  s = await runMode("fill", 60000);
  const blk = s.find((x) => x.startsWith("❌"));
  console.log("    ", blk);
  assert(blk && blk.includes("popup is open") && blk.includes("Something new from WhatsApp"), "fails saying which popup blocks New chat");
  assert(!(await page.evaluate(() => window.MOCK_UNKNOWN_OK)) && (await page.evaluate(() => MOCK.sent.length)) === before, "nothing clicked in it, nothing sent");
  await page.evaluate(() => document.querySelector("[data-animate-modal-popup]").remove());
  await page.locator("#b-tpl").fill(tplBefore);

  console.log("  Live with \"Skip owners I've been in touch with\" on: the most recent message in each chat decides:");
  {
    if (await page.locator("#b-direct").isChecked()) { await page.locator("#b-direct").uncheck(); await page.waitForTimeout(300); }
    await page.evaluate(() => { document.querySelector("#app").replaceChildren(); window.MOCK_NO_DIRECT = false; });
    await sw.evaluate(async () => { await chrome.storage.local.remove("sentLog"); });
    await page.locator("#b-skiprecent").check(); await page.waitForTimeout(300);
    const list = "שם,טלפון,רחוב\nענו לי,053-2222222,הרצל\nישן מאוד,052-4444444,הרצל\nמחקתי אתמול,052-5555555,הרצל\nחדש לגמרי,052-6666666,הרצל\n";
    await page.locator("#b-file").setInputFiles({ name: "recent.csv", mimeType: "text/csv", buffer: Buffer.from(list) });
    await page.waitForFunction(() => document.querySelector("#wa-sender-multi-host").shadowRoot.querySelectorAll("#b-rows tr").length === 4);
    const sentBefore = await page.evaluate(() => { window.MOCK_CODE_CALLS = []; return MOCK.sent.length; });
    const st = await runMode("live", 180000);
    st.filter((x) => x).forEach((x) => console.log("    ", x));
    const ix = await sw.evaluate(async () => (await chrome.storage.local.get("runIndex")).runIndex);
    const rr = await sw.evaluate(async (id) => (await chrome.storage.local.get("run:" + id))["run:" + id], ix[0]);
    const by = Object.fromEntries(rr.rows.map((r) => [r.digits.slice(-7), r]));
    rr.rows.forEach((r) => { const h = r.steps.find((x) => x.step === "chat-history"); console.log("     ", r.digits.slice(-7), r.status, "—", r.reason, h ? JSON.stringify({ dividers: h.data.dividers, stamps: h.data.stamps }) : ""); });
    const typed = (r) => r.steps.some((x) => x.step === "fill");
    assert(by["2222222"].status === "skip-recent" && /from them/.test(by["2222222"].reason) && !typed(by["2222222"]), "their reply 4 days ago (a weekday label) → skipped, nothing typed");
    assert(by["5555555"].status === "skip-recent" && !typed(by["5555555"]), "last message deleted yesterday (no date of its own, under \"Yesterday\") → skipped, nothing typed");
    assert(by["4444444"].status === "sent", "last message 45 days ago → sent");
    assert(by["6666666"].status === "sent", "a new chat with no messages → sent");
    const went = (await page.evaluate((b) => MOCK.sent.slice(b), sentBefore)).map((m) => m.to.slice(-7)).sort();
    assert(JSON.stringify(went) === JSON.stringify(["4444444", "6666666"]), "only those two got a message: " + went.join(", "));
    const codeCalls = await page.evaluate(() => window.MOCK_CODE_CALLS || []);
    assert(codeCalls.length === 0, "reading the chats used no WhatsApp code: on-screen only" + (codeCalls.length ? ": " + [...new Set(codeCalls)].join(", ") : ""));
    const { sentLog } = await sw.evaluate(async () => chrome.storage.local.get("sentLog"));
    assert(sentLog && sentLog["972524444444"] && sentLog["972526666666"], "both sends are in the extension's own record");
  }

  console.log("  checkboxes clear of the scrollbar:");
  for (let i = 0; i < 8; i++) await page.locator("#b-addrow").click();
  const geo = await page.evaluate(() => {
    const r = document.querySelector("#wa-sender-multi-host").shadowRoot;
    const w = r.querySelector(".tablewrap"), wr = w.getBoundingClientRect();
    const sb = w.offsetWidth - w.clientWidth;
    const cbs = [...r.querySelectorAll("#b-rows input[type=checkbox]")].map((c) => c.getBoundingClientRect());
    return { scroll: w.scrollHeight > w.clientHeight, sb, sideways: w.scrollWidth > w.clientWidth, wl: wr.left, wr: wr.right,
      minLeft: Math.min(...cbs.map((c) => c.left)), maxRight: Math.max(...cbs.map((c) => c.right)) };
  });
  console.log("    ", JSON.stringify(geo));
  assert(geo.scroll && !geo.sideways && geo.maxRight <= geo.wr - 16 && geo.minLeft > geo.wl + geo.sb + 50, "checkboxes on the right, scrollbar on the left, no sideways scroll");
  await page.locator("#b-rows tr").last().locator("input[type=checkbox]").click({ trial: true });

  // Single tab still works
  console.log("Single tab:");
  await page.locator("#tab-single").click();
  await page.locator("#phone").fill("052-7777777");
  const sentBeforeSingle = await page.evaluate(() => MOCK.sent.length);
  const newChatBefore = await page.evaluate(() => window.MOCK_NEWCHAT_OPENS || 0);
  await page.locator("#go").click();
  await page.waitForFunction(() => (document.querySelector("#main header")?.textContent || "").includes("972527777777"));
  assert((await page.evaluate(() => window.MOCK_NEWCHAT_OPENS || 0)) === newChatBefore + 1, "single tab opened the chat through + New chat");
  await page.waitForTimeout(500);
  assert((await page.evaluate(() => document.querySelector("#main footer .box").textContent)).length > 5, "single tab fills composer");
  assert((await page.evaluate(() => MOCK.sent.length)) === sentBeforeSingle, "single tab didn't send");

  // Options page renders runs
  const opt = await ctx.newPage();
  const extId = sw.url().split("/")[2];
  await opt.goto(`chrome-extension://${extId}/options.html`);
  await opt.waitForSelector("#runList details");
  assert((await opt.locator("#runList > details").count()) === 19, "options page lists runs");
  await opt.screenshot({ path: path.join(__dirname, "out", "options.png"), fullPage: true });

  console.log("Debug file:");
  const readDl = async (dl) => JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
  await page.bringToFront();
  const wasClosed = !(await page.locator("#tab-bulk").isVisible());
  if (wasClosed) await page.locator("#fab").click();
  await page.locator("#tab-bulk").click();
  let [dl] = await Promise.all([page.waitForEvent("download"), page.locator("#b-debug").click()]);
  const fromPanel = await readDl(dl);
  console.log("     from panel:", dl.suggestedFilename(), fromPanel.log.length, "entries,", fromPanel.runs.length, "runs");
  [dl] = await Promise.all([opt.waitForEvent("download"), opt.locator("#saveDebug").click()]);
  const raw = fs.readFileSync(await dl.path(), "utf8");
  const dbg = JSON.parse(raw);
  console.log("     from settings:", (await opt.locator("#debugInfo").textContent()));
  const evs = new Set(dbg.log.map((e) => e.src + ":" + e.event));
  console.log("     kinds:", [...evs].sort().join(" "));
  assert(!raw.includes("sk-test") && dbg.apiKeySet === true, "API key not in the file");
  for (const k of ["background:start", "panel:start", "background:ai-job-start", "background:ai-job-done", "background:claude-request", "background:claude-answer",
                   "panel:ai-job-missing", "panel:ai-result", "panel:run-start", "panel:run-end", "panel:row-step", "panel:page-line", "background:request", "background:answer"])
    assert(evs.has(k), "logged " + k);
  assert(dbg.log.every((e, i) => i === 0 || e.t >= dbg.log[i - 1].t), "in time order");
  assert(dbg.runs.length === 5 && !raw.includes('"dataUrl": "data:'), "latest runs, no screenshots");
  console.log("     problems:", dbg.log.filter((e) => /error|failed|timeout|missing|gave-up/.test(e.event)).map((e) => e.event + " " + JSON.stringify(e.data).slice(0, 120)).join("\n               "));
  if (wasClosed) await page.locator("#fab").click();
  await page.locator("#fab").click();
  await page.locator("#tab-bulk").click();
  console.log("Panel cut off from the extension (Safari, after an update):");
  await sw.evaluate(() => { self.__testSilent = true; });
  const tCut = Date.now();
  await page.locator("#b-file").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: png });
  await page.waitForFunction(() => !document.querySelector("#wa-sender-multi-host").shadowRoot.querySelector("#b-stale").hidden, null, { timeout: 20000 });
  const cutMs = Date.now() - tCut;
  const cutStatus = await page.locator("#b-liststatus").textContent();
  console.log("     after", cutMs, "ms:", cutStatus);
  assert(cutMs < 15000 && /updated or restarted/.test(cutStatus), "a cut-off panel says so within seconds, instead of failing the screenshot after 40s");
  await sw.evaluate(() => { self.__testSilent = false; });
  await Promise.all([page.waitForEvent("load"), page.locator("#b-reload").click()]);
  await page.waitForFunction(() => document.querySelector("#wa-sender-multi-host"), null, { timeout: 10000 });
  await page.locator("#fab").click();
  await page.locator("#tab-bulk").click();
  await page.waitForTimeout(1500);
  assert(await page.locator("#b-stale").isHidden() && (await page.locator("#b-rows tr").count()) > 0, "Reload WhatsApp brings the panel back, with the list kept");
  await page.screenshot({ path: path.join(__dirname, "out", "panel.png") });

  console.log(logs.length ? "Console errors/warnings:\n" + logs.join("\n") : "No console errors.");
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
