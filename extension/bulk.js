// Bulk tab: owners list from a screenshot (Claude) or CSV, one AI-written message,
// then a paced run that sends a personalized copy to each owner, with a full run log.
// mountBulk(box, ctx) builds the tab inside `box` (in the panel's shadow root). Returns {onOpen}.
function mountBulk(box, { alive, STALE }) {
  const L = BulkLib;
  DebugLog.init("panel");
  DebugLog.autoSave("panel opened"); // also catches whatever happened before this page was reloaded
  const MODES = {
    check: { label: "Check only — nothing is opened or sent", gap: [1, 2],
      hint: "Checks each number on WhatsApp and your history with it, and shows exactly what would be sent. Opens no chats." },
    fill: { label: "Fill, don't send — opens chats, never sends", gap: [2, 3],
      hint: "Opens each chat and types the message, finds the send button, then deletes the draft. Nothing is sent." },
    self: { label: "Send to myself — every message goes to my test number", gap: null, // the pause set below
      hint: "Really sends, but all messages go to the test number in Settings, with the same pauses as Live. Owners get nothing." },
    live: { label: "Live — send to the owners", gap: null, // from Settings
      hint: "Sends to every ticked owner, with a random pause between messages." },
  };
  const ICON = { pending: "·", working: "⏳", sent: "✅", unconfirmed: "⚠️", "would-send": "🟢", filled: "📝",
    "skip-recent": "⏭", "skip-notwa": "🚫", failed: "❌", "not-reached": "⏹" };
  const MAX_SHOTS = 6;

  box.innerHTML = `
    <style>
      .sec { border-top: 1px solid #eee; padding-top: 6px; margin-top: 8px; }
      .sec:first-of-type { border-top: 0; margin-top: 0; }
      .h { font-weight: 600; margin: 4px 0; }
      .drop { border: 2px dashed #bbb; border-radius: 8px; padding: 12px; text-align: center; color: #666; font-size: 12px; cursor: text; outline: none; }
      .drop:focus, .drop.over { border-color: #25d366; background: #f2fcf5; }
      .drop img { max-width: 100%; max-height: 90px; display: block; margin: 6px auto 0; border-radius: 4px; }
      .st { font-size: 12px; margin-top: 4px; white-space: pre-wrap; color: #555; }
      /* rtl: the scrollbar goes on the left, away from the checkboxes; fixed layout: no sideways scrolling */
      .tablewrap { max-height: 260px; overflow-y: auto; overflow-x: hidden; margin-top: 6px; border: 1px solid #eee; border-radius: 6px; direction: rtl; }
      table { border-collapse: collapse; width: 100%; font-size: 12px; table-layout: fixed; }
      col.c-chk { width: 44px; } col.c-name { width: 22%; } col.c-ph { width: 25%; } col.c-st { width: 22%; }
      /* room on the right edge too, in case the browser draws an overlay scrollbar there (Safari) */
      th:first-child, td:first-child { text-align: center; padding: 2px 16px 2px 4px; }
      td input[type=checkbox], th input[type=checkbox] { margin: 0; width: 15px; height: 15px; }
      th, td { padding: 2px 3px; border-bottom: 1px solid #f0f0f0; text-align: start; vertical-align: middle; }
      th { position: sticky; top: 0; background: #fafafa; font-size: 11px; color: #555; z-index: 1; }
      td input[type=text] { width: 100%; padding: 3px 4px; font-size: 12px; border: 1px solid #ddd; border-radius: 4px; }
      td.ph input { direction: ltr; text-align: right; }
      td.s { white-space: nowrap; cursor: pointer; max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
      tr.bad td input[type=text] { background: #fff6e5; }
      tr.off td:not(:first-child) { opacity: .5; }
      td.det { background: #fafafa; }
      td.det pre { margin: 0; font: 11px ui-monospace, monospace; white-space: pre-wrap; direction: ltr; text-align: left; max-height: 200px; overflow: auto; }
      .rowbtns { display: flex; gap: 6px; align-items: center; margin-top: 6px; font-size: 12px; color: #555; }
      .rowbtns button, .mini { padding: 3px 8px; font-size: 12px; border-radius: 5px; border: 1px solid #ccc; background: #f5f5f5; cursor: pointer; }
      textarea { width: 100%; height: 110px; padding: 7px 8px; border: 1px solid #ccc; border-radius: 6px; resize: vertical; }
      select { width: 100%; padding: 6px; border: 1px solid #ccc; border-radius: 6px; background: #fff; }
      .hint { font-size: 11px; color: #777; margin-top: 3px; }
      .w { color: #b36b00; font-size: 12px; white-space: pre-wrap; }
      .e { color: #c62828; font-size: 12px; white-space: pre-wrap; }
      .progress { font-size: 12px; margin-top: 8px; white-space: pre-wrap; }
      .report { margin-top: 8px; padding: 8px; border-radius: 8px; background: #f6f6f6; font-size: 12px; }
      .report b { display: block; margin-top: 6px; }
      .report ul { margin: 2px 0; padding-inline-start: 18px; }
      .live { background: #e53935 !important; border-color: #c62828 !important; }
      button:disabled { opacity: .5; cursor: default; }
      label.chk { display: flex; gap: 6px; align-items: center; font-weight: 600; margin-top: 8px; cursor: pointer; }
      label.chk input { width: auto; margin: 0; }
      .vrow { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 6px; font-size: 12px; }
      .vrow input[type=number] { width: 64px; padding: 4px 6px; }
      .vlist { max-height: 320px; overflow-y: auto; margin-top: 6px; border: 1px solid #eee; border-radius: 6px; }
      .ver { display: flex; gap: 6px; align-items: flex-start; padding: 6px; border-bottom: 1px solid #f0f0f0; font-size: 12px; }
      .ver:last-child { border-bottom: 0; }
      .ver .n { color: #999; min-width: 22px; }
      .ver .vt { flex: 1; white-space: pre-wrap; }
      .ver .u { color: #999; font-size: 11px; white-space: nowrap; }
      .ver button { border: 0; background: none; cursor: pointer; color: #c62828; font-size: 13px; padding: 0 4px; }
      .stale { background: #fdecea; color: #8a1c13; border: 1px solid #f5c2bd; border-radius: 8px; padding: 8px; font-size: 12px; margin-bottom: 8px; }
      .stale[hidden] { display: none; }
      .stale button { margin-top: 6px; }
    </style>
    <div class="stale" id="b-stale" hidden>
      ⚠ WA Sender was updated or restarted after this WhatsApp page was opened, so this panel can't reach it.
      Reload WhatsApp to continue; your list and message are kept.
      <div><button id="b-reload">Reload WhatsApp</button></div>
    </div>
    <div class="sec">
      <div class="h">1. Owners list</div>
      <div class="drop" id="b-drop" tabindex="0">
        Click here and paste a screenshot (Cmd+V / Ctrl+V), drop an image or a CSV file, or <a href="#" id="b-pick">choose a file</a>
        <div id="b-thumb"></div>
      </div>
      <input type="file" id="b-file" accept="image/*,.csv,text/csv" hidden>
      <label class="chk" id="b-addbox" hidden><input type="checkbox" id="b-add"> Add to the current list instead of replacing it</label>
      <div class="st" id="b-liststatus"></div>
      <div class="tablewrap"><table dir="rtl">
        <colgroup><col class="c-chk"><col class="c-name"><col class="c-ph"><col class="c-st"><col></colgroup>
        <thead><tr><th><input type="checkbox" id="b-all" title="Tick all"></th><th>שם (לפנייה)</th><th>טלפון</th><th>רחוב</th><th>סטטוס</th></tr></thead>
        <tbody id="b-rows"></tbody>
      </table></div>
      <div class="rowbtns"><button id="b-addrow">+ Row</button><button id="b-clearlist">Clear list</button><button id="b-heb" title="Writes English first names in Hebrew letters (Claude)">English names → עברית</button><span id="b-count"></span></div>
    </div>
    <div class="sec">
      <div class="h">2. Message</div>
      <label>Customer description (optional)</label><input id="b-customer" dir="auto" placeholder="e.g. זוג צעיר ונחמד, משפחה עם שני ילדים">
      <label>Apartment they're looking for (optional)</label><input id="b-apt" dir="auto" placeholder="e.g. 3 חדרים בלב העיר">
      <label>Move-in date or month</label><input id="b-movein" dir="auto" placeholder="e.g. תחילת ינואר">
      <label>Anything else to mention (optional)</label><input id="b-note" dir="auto">
      <label class="chk"><input type="checkbox" id="b-vary"> Different wording for each owner</label>
      <div class="vrow" id="b-varybox" hidden>Versions: <input type="number" id="b-varyn" min="1" max="100" value="10"></div>
      <div class="row"><button class="b primary" id="b-gen">Write message</button></div>
      <div class="st" id="b-genstatus"></div>
      <div id="b-onebox">
        <label>Message — you can edit it. {שם} and {רחוב} are filled in for each owner.</label>
        <textarea id="b-tpl" dir="auto"></textarea>
      </div>
      <div class="w" id="b-tplwarn"></div>
      <div class="vlist" id="b-varylist" hidden></div>
      <label>Preview (first ticked row)</label>
      <div class="preview" id="b-preview" dir="auto"></div>
    </div>
    <div class="sec">
      <div class="h">3. Send</div>
      <label>Mode</label>
      <select id="b-mode">${Object.entries(MODES).map(([k, m]) => `<option value="${k}">${m.label}</option>`).join("")}</select>
      <div class="hint" id="b-modehint"></div>
      <label class="chk"><input type="checkbox" id="b-direct"> Send in the background (WhatsApp's internal code)</label>
      <div class="hint" id="b-directhint"></div>
      <label class="chk"><input type="checkbox" id="b-tone"> Keep sending when the window is hidden</label>
      <div class="hint">Plays a sound too quiet and too low to hear during a run, so the browser keeps the extension at full speed and the Mac stays awake. Safari may show a speaker icon.</div>
      <label class="chk"><input type="checkbox" id="b-skiprecent"> Skip owners I've been in touch with in the last <span id="b-days">30</span> days</label>
      <div class="hint">After the owner's chat opens, and before typing, it looks at the most recent message: if it's from that time (yours or theirs), the owner is skipped. If its date can't be read, it's skipped too.</div>
      <div class="vrow">Pause between messages: <input type="number" id="b-gmin" min="0" max="600"> to <input type="number" id="b-gmax" min="0" max="600"> seconds
        <span class="hint">(Live and Send to myself)</span></div>
      <div class="vrow">After a number New chat finds nothing: <input type="number" id="b-nfdelay" min="0" max="120"> seconds</div>
      <div class="w" id="b-gapwarn"></div>
      <div class="row"><button class="b" id="b-stop" disabled>Stop</button><button class="b primary" id="b-start">Start</button></div>
      <div class="progress" id="b-progress"></div>
      <div id="b-report"></div>
      <div class="hint"><a href="#" id="b-logs">Run logs</a> (Settings → Runs) · <a href="#" id="b-debug" title="Saves a file to Downloads with what the extension did, to look into a problem">Save debug file</a> (<a href="#" id="b-debugcopy" title="Copies the same thing to the clipboard, for when saving doesn't work">copy</a>)</div>
    </div>`;

  const $ = (id) => box.querySelector("#" + id);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // Every request to the background gets a time limit: if the background is stopped mid-request
  // (Safari does this), the answer never comes and the run would hang forever.
  const AI_TYPES = new Set(["extractRows", "generateTemplate", "generateVariants", "translateNames"]);
  const send = (msg) => (AI_TYPES.has(msg.type) ? sendAI(msg) : sendRaw(msg, 45000));
  let reqSeq = 0;
  const sendRaw = async (msg, limit) => {
    msg = { ...msg, reqId: `${msg.type}#${++reqSeq}` };
    const t0 = Date.now();
    const res = await sendRawInner(msg, limit);
    const ms = Date.now() - t0;
    const bad = !res || res.timedOut || (res.ok === false && !res.notOnWhatsApp && !res.started);
    if (bad || (ms > 5000 && msg.type !== "sleep")) {
      DebugLog.add(bad ? "request-failed" : "request-slow", { id: msg.reqId, ms, hidden: document.visibilityState === "hidden",
        error: res && res.error, timedOut: res && res.timedOut, answer: res }, bad);
    }
    return res;
  };
  const sendRawInner = async (msg, limit) => {
    let timer;
    const timeout = new Promise((r) => { timer = setTimeout(() => r({ ok: false, timedOut: true,
      error: `no answer from the extension after ${limit / 1000}s (${msg.type})` }), limit); });
    try { return (await Promise.race([chrome.runtime.sendMessage(msg), timeout])) || { ok: false, error: "no response" }; }
    catch (e) { return { ok: false, error: e.message }; }
    finally { clearTimeout(timer); }
  };
  // A Claude call runs as a job in the background; its result arrives in storage (see background.js).
  // If the background was shut down mid-call (Safari does this), the job is gone and it's started once more.
  let aiWaiting = 0;
  async function sendAI(msg) {
    aiWaiting++;
    try { return await sendAIInner(msg); }
    finally { aiWaiting--; DebugLog.autoSave("Claude call ended (" + msg.type + ")"); }
  }
  // Safari doesn't reconnect a WhatsApp page that was open when the extension was updated (or
  // restarted for good): the panel's messages then go nowhere. A quick ping finds that out at once,
  // instead of a screenshot waiting 40 seconds for nothing.
  const STALE_ERROR = "WA Sender was updated or restarted after this WhatsApp page was opened. Reload WhatsApp (the button at the top of this tab) and try again.";
  let staleShown = false;
  async function reachable() {
    if (!chrome.runtime || !chrome.runtime.id) return false;
    for (let i = 0; i < 2; i++) {
      const r = await sendRawInner({ type: "ping" }, 5000);
      if (r && r.ok) return true;
    }
    return false;
  }
  function showStale(why) {
    if (staleShown) return;
    staleShown = true;
    $("b-stale").hidden = false;
    try { DebugLog.add("panel-cut-off", { why }, true); } catch {}
  }
  let lastCheck = 0;
  async function checkReachable(why) {
    if (staleShown || running || Date.now() - lastCheck < 20000) return;
    lastCheck = Date.now();
    if (!(await reachable())) showStale(why);
  }
  async function sendAIInner(msg) {
    if (!(await reachable())) { showStale("before " + msg.type); return { ok: false, error: STALE_ERROR }; }
    const deadline = Date.now() + 300000;
    let why = "no answer from the extension after 300s";
    for (let attempt = 1; attempt <= 2; attempt++) {
      const jobId = Date.now().toString(36) + Math.random().toString(36).slice(2);
      const key = "aiJob:" + jobId;
      const take = async () => {
        const got = (await chrome.storage.local.get(key))[key];
        if (got) await chrome.storage.local.remove(key);
        return got;
      };
      const t0 = Date.now();
      DebugLog.add("ai-ask", { type: msg.type, jobId, attempt, hidden: document.visibilityState === "hidden" }, true);
      const started = await sendRaw({ ...msg, jobId }, 20000);
      DebugLog.add("ai-started", { jobId, ms: Date.now() - t0, answer: started });
      if (!started.started) {
        if (attempt < 2) continue;
        if (!started.timedOut) return started;
        DebugLog.add("ai-background-silent", { type: msg.type }, true);
        showStale("no answer to " + msg.type);
        return { ...started, error: STALE_ERROR };
      }
      let lost = 0;
      while (Date.now() < deadline) {
        await WA.sleep(3000);
        const got = await take().catch(() => null);
        if (got) {
          if (attempt > 1) (got.meta || (got.meta = {})).restartedAfterBackgroundStopped = true;
          DebugLog.add("ai-result", { jobId, ms: Date.now() - t0, ok: got.ok, error: got.error }, true);
          return got;
        }
        const st = await sendRaw({ type: "jobStatus", jobId }, 10000);
        if (!st.ok) DebugLog.add("ai-status-no-answer", { jobId, ms: Date.now() - t0, error: st.error });
        if (st.ok && !st.running) {
          const late = await take().catch(() => null); // finished between the two checks
          if (late) { DebugLog.add("ai-result", { jobId, ms: Date.now() - t0, ok: late.ok, error: late.error }, true); return late; }
          DebugLog.add("ai-job-missing", { jobId, ms: Date.now() - t0, times: lost + 1 }, true);
          if (++lost >= 2) { why = "the extension's background was stopped during the Claude request"; break; } // it restarted and forgot the job
        } else lost = 0;
      }
      if (Date.now() >= deadline) break;
    }
    DebugLog.add("ai-gave-up", { type: msg.type, why }, true);
    return { ok: false, error: `${why} (${msg.type}), twice. Try again.` };
  }
  // Direct line to page.js inside the WhatsApp page, used for the WhatsApp checks and sending.
  // Asking through the background instead means a trip Safari holds back while the window is
  // hidden, so a run went quiet as soon as the window was out of sight.
  const PAGE_ARGS = {
    inspectNumber: (m) => [m.digits, m.days, m.lookup !== false],
    verifySent: (m) => [m.text, m.since, m.chatId || null, m.digits || null, m.exclude || null],
    sendDirect: (m) => [m.digits, m.text],
    activeChat: () => [],
  };
  const PAGE_BRIDGE_WANTED = 2; // page.js's PAGE_BRIDGE_VERSION: an older copy left in the page is replaced
  let pageLine = false;
  const callPage = (name, args, limit, quiet) => new Promise((resolve) => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
    let timer;
    const done = (v) => { document.removeEventListener("wa-sender-multi:reply", onReply); clearTimeout(timer); resolve(v); };
    const onReply = (e) => {
      let r; try { r = JSON.parse(e.detail); } catch { return; }
      if (r && r.id === id) done(r.error ? { ok: false, error: r.error } : r.result);
    };
    document.addEventListener("wa-sender-multi:reply", onReply);
    timer = setTimeout(() => {
      if (!quiet) DebugLog.add("page-call-timeout", { name, limit, hidden: document.visibilityState === "hidden" }, true);
      done({ ok: false, timedOut: true, error: `no answer from the WhatsApp page after ${limit / 1000}s (${name})` });
    }, limit);
    document.dispatchEvent(new CustomEvent("wa-sender-multi:call", { detail: JSON.stringify({ id, name, args }) }));
  });
  async function connectPage() {
    let ping = await callPage("ping", [], 1500, true); // no answer just means it isn't installed yet
    let install = null;
    if (!ping || !ping.ok || (ping.version || 0) < PAGE_BRIDGE_WANTED) { install = await send({ type: "installBridge" }); ping = await callPage("ping", [], 3000); }
    pageLine = !!(ping && ping.ok);
    DebugLog.add("page-line", { ok: pageLine, install, ping }, !pageLine);
    return { ok: pageLine, install, ping };
  }
  const ask = (msg) => (pageLine && PAGE_ARGS[msg.type] ? callPage(msg.type, PAGE_ARGS[msg.type](msg), 45000) : send(msg));

  let rows = [];        // {name, firstName, phone, street, include, number, digits, issues, run?, open?}
  let previous = [];    // earlier generated messages, for Regenerate
  // The inputs the message was written from. Versions are rewrites of the message, not of the inputs,
  // so a change here only reaches the owners after "Write message" again.
  let writtenFrom = null;
  const msgInputs = () => ({ customer: $("b-customer").value.trim(), apartment: $("b-apt").value.trim(), moveIn: $("b-movein").value.trim(), note: $("b-note").value.trim() });
  const INPUT_LABEL = { customer: "customer description", apartment: "apartment", moveIn: "move-in date", note: "anything else" };
  function inputsChanged() {
    if (!writtenFrom || !$("b-tpl").value.trim()) return [];
    const now = msgInputs();
    return Object.keys(now).filter((k) => (writtenFrom[k] || "") !== now[k]).map((k) => INPUT_LABEL[k]);
  }
  const changedNote = (c) => `You changed the ${c.join(", ")} after the message${$("b-vary").checked ? " and versions were" : " was"} written, so ${$("b-vary").checked ? "they don't" : "it doesn't"} include it. Press ${$("b-gen").textContent} to write again.`;
  let aiLog = [];       // meta of every AI call since the list was loaded
  let source = null;    // where the list came from
  let running = false, stopRequested = false;
  // Set when WhatsApp itself stops us (account restricted, messages refused): the run ends at once,
  // because every further try counts against the account.
  let haltReason = "";
  let run = null;
  // "Different wording for each owner": AI-written versions of the current message (tplHash),
  // and which owner (digits) gets which. Kept until the message changes, so Check only shows what Live sends.
  let variants = { tplHash: null, list: [], byDigits: {} };

  // ---------- draft (survives closing the panel / reloading WhatsApp) ----------
  let draftTimer = null;
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      const strip = rows.map(({ name, firstName, phone, street, include }) => ({ name, firstName, phone, street, include }));
      chrome.storage.local.set({ bulkDraft: { rows: strip, previous, source, template: $("b-tpl").value, vary: $("b-vary").checked, varyN: $("b-varyn").value, variants,
        customer: $("b-customer").value, apartment: $("b-apt").value, moveIn: $("b-movein").value, note: $("b-note").value, writtenFrom } }).catch(() => {});
    }, 400);
  }
  // Older versions counted a message WhatsApp refused (ack -1) as sent, and recorded the owner as
  // messaged, so later runs skipped them. Corrects those rows and forgets the wrong records.
  (async () => {
    const { runIndex = [], sentLog = {} } = await chrome.storage.local.get(["runIndex", "sentLog"]);
    let fixedLog = false;
    for (const id of runIndex) {
      const key = "run:" + id;
      const r = (await chrome.storage.local.get(key))[key];
      const bad = r ? r.rows.filter((rr) => rr.status === "sent" && /^ack -/.test(rr.reason || "")) : [];
      if (!bad.length) continue;
      for (const rr of bad) {
        rr.status = "failed"; rr.reason = "WhatsApp refused the message (ack -1): not sent (corrected later)";
        if (sentLog[rr.digits]) { sentLog[rr.digits] = sentLog[rr.digits].filter((e) => e.runId !== r.id); fixedLog = true; }
        if (sentLog[rr.digits] && !sentLog[rr.digits].length) delete sentLog[rr.digits];
      }
      r.summary = summarize(r);
      await chrome.storage.local.set({ [key]: r });
      DebugLog.add("corrected-refused-rows", { run: r.id, rows: bad.map((rr) => rr.number) });
    }
    if (fixedLog) await chrome.storage.local.set({ sentLog });
  })().catch((e) => DebugLog.add("error", { message: "correcting refused rows: " + e.message }));

  chrome.storage.local.get("bulkDraft").then(({ bulkDraft: d }) => {
    if (!d) return;
    rows = L.prepareRows(d.rows || [], normalizePhone);
    previous = d.previous || [];
    // Drafts from before this was recorded: assume the message was written without the apartment field.
    writtenFrom = d.writtenFrom || (d.template ? { customer: (d.customer || "").trim(), apartment: "", moveIn: (d.moveIn || "").trim(), note: (d.note || "").trim() } : null);
    source = d.source || null;
    $("b-tpl").value = d.template || "";
    $("b-customer").value = d.customer || "";
    $("b-apt").value = d.apartment || "";
    $("b-movein").value = d.moveIn || "";
    $("b-note").value = d.note || "";
    $("b-vary").checked = !!d.vary;
    if (d.varyN) $("b-varyn").value = d.varyN;
    if (d.variants && Array.isArray(d.variants.list)) variants = d.variants;
    if (rows.length) listStatus(`${rows.length} rows (restored from last time).`);
    render();
  }).catch(() => {});

  // ---------- 1. list ----------
  const listStatus = (t, cls = "st") => { $("b-liststatus").textContent = t; $("b-liststatus").className = cls; };

  async function loadFile(file) {
    if (running) return;
    if (!file) return;
    if (/\.csv$/i.test(file.name || "") || file.type === "text/csv") {
      const text = await file.text();
      const res = L.rowsFromCSV(text);
      if (res.error) return listStatus(res.error, "e");
      const added = setRows(res.rows, { kind: "csv", file: file.name, columns: res.columns });
      const miss = res.missing && res.missing.length ? `\n⚠ No ${res.missing.join(" / ")} column found — fill them in below.` : "";
      return listStatus(`${res.rows.length} rows from ${file.name} (columns: ${Object.values(res.columns).filter(Boolean).join(", ")}).${added}${miss}`, miss ? "w" : "st");
    }
    if (!file.type.startsWith("image/")) return listStatus(`Can't read ${file.type || file.name}. Use a screenshot or a CSV file.`, "e");
    if (!alive()) return listStatus(STALE, "e");
    const img = await prepareImage(file);
    $("b-thumb").innerHTML = `<img src="${img.dataUrl}">`;
    const t0 = Date.now();
    const tick = setInterval(() => listStatus(`Reading the screenshot with Claude… ${Math.round((Date.now() - t0) / 1000)}s`), 500);
    const res = await send({ type: "extractRows", data: img.dataUrl.split(",")[1], mediaType: img.mediaType });
    clearInterval(tick);
    const meta = { ...res.meta, image: { width: img.width, height: img.height, bytes: img.bytes, resized: img.resized } };
    aiLog = appending() ? [...aiLog, meta] : [meta];
    console.info("WA Sender Multi: extractRows", res);
    if (!res.ok) return listStatus("Couldn't read the screenshot: " + res.error, "e");
    const added = setRows(res.result.rows, { kind: "screenshot", file: file.name || "pasted image", width: img.width, height: img.height });
    const bad = rows.filter((r) => r.issues.length).length;
    listStatus(`${res.result.rows.length} rows read in ${Math.round((Date.now() - t0) / 1000)}s.${added} Check them against the screenshot before sending.` +
      (bad ? `\n⚠ ${bad} rows need a look (highlighted).` : "") + (res.result.notes ? `\nClaude's notes: ${res.result.notes}` : ""), bad || res.result.notes ? "w" : "st");
  }

  // Large screenshots are scaled down (longest side 2400px) to stay within the API's image limits.
  function prepareImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("not an image"));
        img.onload = () => {
          const max = 2400;
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const okType = ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type);
          if (scale === 1 && file.size < 3.5e6 && okType) {
            return resolve({ dataUrl: reader.result, mediaType: file.type, width: img.width, height: img.height, bytes: file.size, resized: false });
          }
          const c = document.createElement("canvas");
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          const dataUrl = c.toDataURL("image/png");
          resolve({ dataUrl, mediaType: "image/png", width: c.width, height: c.height, bytes: Math.round(dataUrl.length * 0.75), resized: true });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  const appending = () => rows.length > 0 && $("b-add").checked;

  // Replaces the list, or with "Add to the current list" ticked, adds the new rows under it.
  // Owners already in the list are left out, rather than added as duplicates. Returns a note for the status line.
  function setRows(list, src) {
    let fresh = list.map((r) => ({ name: r.name || "", firstName: r.firstName || L.firstNameOf(r.name), phone: r.phone || "", street: r.street || "" }));
    let note = "";
    if (appending()) {
      const have = new Set(rows.map((r) => r.digits).filter(Boolean));
      const digitsOf = (r) => (normalizePhone(r.phone).number || "").replace(/\D/g, "");
      const already = fresh.filter((r) => digitsOf(r) && have.has(digitsOf(r)));
      fresh = fresh.filter((r) => !already.includes(r));
      const strip = rows.map(({ name, firstName, phone, street, include, run }) => ({ name, firstName, phone, street, include, run }));
      rows = L.prepareRows([...strip, ...fresh], normalizePhone);
      source = { kind: "several", parts: [...(source && source.kind === "several" ? source.parts : source ? [source] : []), src] };
      note = ` Added ${fresh.length} to the list (now ${rows.length})` + (already.length ? `; ${already.length} were already in it and were left out.` : ".");
    } else {
      rows = L.prepareRows(fresh, normalizePhone);
      source = src;
      $("b-report").innerHTML = "";
    }
    render();
    saveDraft();
    return note;
  }

  const drop = $("b-drop");
  drop.addEventListener("paste", (e) => {
    const file = [...(e.clipboardData.files || [])][0] ||
      [...e.clipboardData.items].filter((i) => i.kind === "file").map((i) => i.getAsFile())[0];
    if (file) { e.preventDefault(); loadFile(file); }
    else {
      const text = e.clipboardData.getData("text/plain");
      if (text && text.includes("\n")) { e.preventDefault(); loadFile(new File([text], "pasted.csv", { type: "text/csv" })); }
    }
  });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); loadFile(e.dataTransfer.files[0]); });
  $("b-pick").addEventListener("click", (e) => { e.preventDefault(); $("b-file").click(); });
  $("b-file").addEventListener("change", () => { loadFile($("b-file").files[0]); $("b-file").value = ""; });
  $("b-addrow").addEventListener("click", () => {
    rows = L.prepareRows([...rows, { name: "", firstName: "", phone: "", street: "", include: true }], normalizePhone);
    render(); saveDraft();
  });
  $("b-clearlist").addEventListener("click", () => {
    if (rows.length && !confirm("Clear the whole list?")) return;
    rows = []; source = null; $("b-thumb").innerHTML = ""; listStatus(""); $("b-report").innerHTML = "";
    render(); saveDraft();
  });
  $("b-heb").addEventListener("click", async () => {
    if (running) return;
    const latin = rows.filter((r) => /[A-Za-z]/.test(r.firstName));
    if (!latin.length) return listStatus("No names in English letters.");
    if (!alive()) return listStatus(STALE, "e");
    $("b-heb").disabled = true;
    listStatus(`Writing ${latin.length} names in Hebrew…`);
    const res = await send({ type: "translateNames", names: latin.map((r) => r.firstName) });
    $("b-heb").disabled = false;
    aiLog.push(res.meta);
    console.info("WA Sender Multi: translateNames", res);
    if (!res.ok) return listStatus("Couldn't translate the names: " + res.error, "e");
    const out = res.result.names || [];
    if (out.length !== latin.length) return listStatus(`Couldn't translate the names: got ${out.length} back for ${latin.length}.`, "e");
    const changes = [];
    latin.forEach((r, i) => {
      const h = String(out[i] || "").trim();
      if (h && h !== r.firstName) { changes.push(`${r.firstName} → ${h}`); r.firstName = h; }
    });
    render(); saveDraft();
    listStatus(changes.length ? `Changed ${changes.length} names: ${changes.join(", ")}. You can still edit them.` : "No names changed.");
  });
  $("b-all").addEventListener("change", () => {
    const on = $("b-all").checked;
    rows.forEach((r) => { r.include = on; });
    rows = L.prepareRows(rows, normalizePhone);
    render(); saveDraft();
  });

  function render() {
    $("b-addbox").hidden = !rows.length;
    const tb = $("b-rows");
    tb.replaceChildren();
    rows.forEach((r, i) => {
      const tr = document.createElement("tr");
      tr.className = (r.issues.length ? "bad " : "") + (r.include ? "" : "off");
      const st = r.run ? `${ICON[r.run.status] || ""} ${r.run.reason || r.run.status}` : r.issues.length ? "⚠ " + r.issues.join("; ") : "";
      tr.innerHTML = `<td><input type="checkbox" ${r.include ? "checked" : ""}></td>
        <td><input type="text" data-k="firstName" dir="auto" value="${esc(r.firstName)}" title="${esc(r.name)}"></td>
        <td class="ph"><input type="text" data-k="phone" value="${esc(r.phone)}" title="${esc(r.number)}"></td>
        <td><input type="text" data-k="street" dir="auto" value="${esc(r.street)}"></td>
        <td class="s" dir="auto" title="${esc(st)}">${esc(st)}</td>`;
      tr.querySelectorAll("input").forEach((inp) => { inp.disabled = running; });
      tr.querySelector("input[type=checkbox]").addEventListener("change", (e) => {
        r.include = e.target.checked;
        rows = L.prepareRows(rows, normalizePhone);
        if (e.target.checked && !rows[i].include) alert(`Row ${i + 1} can't be sent: ${rows[i].issues.join("; ")}`);
        render(); saveDraft();
      });
      tr.querySelectorAll("input[data-k]").forEach((inp) => {
        inp.addEventListener("input", () => { r[inp.dataset.k] = inp.value; refreshPreview(); saveDraft(); });
        inp.addEventListener("change", () => {
          const wasOk = !rows[i].issues.length;
          rows = L.prepareRows(rows.map((x) => ({ ...x, include: x.include || (x === r && !wasOk) })), normalizePhone);
          render(); saveDraft();
        });
      });
      tr.querySelector("td.s").addEventListener("click", () => { r.open = !r.open; render(); });
      tb.append(tr);
      if (r.open && r.run) {
        const d = document.createElement("tr");
        d.innerHTML = `<td colspan="5" class="det"><pre></pre></td>`;
        d.querySelector("pre").textContent = describeRow(r.run);
        tb.append(d);
      }
    });
    const n = rows.filter((r) => r.include).length;
    $("b-count").textContent = rows.length ? `${n} of ${rows.length} ticked` : "";
    // Rows that can't be sent (no or bad number, duplicate) never get ticked, so "all" means all the others.
    const tickable = L.prepareRows(rows.map((r) => ({ ...r, include: true })), normalizePhone).filter((r) => r.include).length;
    $("b-all").checked = n > 0 && n >= tickable;
    $("b-all").indeterminate = n > 0 && n < tickable;
    $("b-all").disabled = running;
    refreshPreview();
  }

  function describeRow(rr) {
    const lines = [`${rr.status}: ${rr.reason}`, `number: ${rr.number}  (digits ${rr.digits})`];
    if (rr.text) lines.push((rr.version ? `message (version ${rr.version}):\n` : "message:\n") + rr.text);
    for (const s of rr.steps) {
      const data = s.data === undefined ? "" : " " + JSON.stringify(s.data);
      lines.push(`+${((s.t - rr.startedAt) / 1000).toFixed(1)}s ${s.step}${data.length > 600 ? data.slice(0, 600) + "…" : data}`);
    }
    return lines.join("\n");
  }

  // ---------- 2. message ----------
  function refreshPreview() {
    const tpl = $("b-tpl").value;
    const first = rows.find((r) => r.include) || rows[0];
    const problems = tpl.trim() ? L.templateProblems(tpl) : [];
    const changed = inputsChanged();
    if (changed.length) problems.push(changedNote(changed));
    $("b-tplwarn").textContent = problems.map((p) => "⚠ " + p).join("\n");
    renderVersions();
    if (!tpl.trim()) { $("b-preview").textContent = ""; return; }
    const own = $("b-vary").checked && first && variants.byDigits[first.digits];
    const { text, missing } = L.fillTemplate(own || tpl, first || {});
    $("b-preview").textContent = text + (missing.length ? `\n\n(⚠ this row has no ${missing.join(", ")})` : "") +
      ($("b-vary").checked ? (own ? "\n\n(the version this owner gets)" : "\n\n(owners get one of the versions)") : "");
  }

  // ---------- different wording: versions written up front, used in rotation ----------
  const varyStatus = (t, cls = "st") => genStatus(t, cls);
  const versionsN = () => Math.max(1, Math.min(100, parseInt($("b-varyn").value, 10) || 10));

  function renderVersions() {
    const on = $("b-vary").checked;
    $("b-varybox").hidden = !on;
    // One message or the versions, never both: with versions on, the single message isn't sent or editable.
    $("b-onebox").hidden = on;
    $("b-tpl").disabled = on || running;
    $("b-gen").textContent = on ? `Write ${versionsN()} versions` : "Write message";
    const list = $("b-varylist");
    list.hidden = !on || !variants.list.length;
    if (list.hidden) return list.replaceChildren();
    const first = rows.find((r) => r.include) || rows[0] || {};
    const uses = {};
    for (const v of Object.values(variants.byDigits)) uses[v] = (uses[v] || 0) + 1;
    list.replaceChildren();
    variants.list.forEach((v, i) => {
      const d = document.createElement("div");
      d.className = "ver";
      d.innerHTML = `<span class="n">${i + 1}.</span><div class="vt" dir="auto"></div>` +
        `<span class="u">${uses[v] ? `${uses[v]} owner${uses[v] === 1 ? "" : "s"}` : ""}</span><button title="Remove this version">✕</button>`;
      d.querySelector(".vt").textContent = L.fillTemplate(v, first).text;
      d.querySelector("button").disabled = running;
      d.querySelector("button").addEventListener("click", () => {
        variants.list = variants.list.filter((x) => x !== v);
        for (const k of Object.keys(variants.byDigits)) if (variants.byDigits[k] === v) delete variants.byDigits[k];
        varyStatus(`${variants.list.length} versions.`);
        refreshPreview(); saveDraft();
      });
      list.append(d);
    });
  }

  // Versions: a base message is written from the inputs (hidden), then rewritten n times.
  async function writeVersions(t0) {
    const tpl = $("b-tpl").value.trim();
    const problems = L.templateProblems(tpl);
    if (problems.length) return varyStatus("The message came out wrong: " + problems.join(" ") + " Press the button again.", "e");
    const n = versionsN();
    $("b-varyn").value = n;
    const tick = setInterval(() => varyStatus(`Writing ${n} versions… ${Math.round((Date.now() - t0) / 1000)}s`), 500);
    const res = await send({ type: "generateVariants", template: tpl, count: n, hour: new Date().getHours() });
    clearInterval(tick);
    aiLog.push(res.meta);
    console.info("WA Sender Multi: generateVariants", res);
    if (!res.ok) return varyStatus("Couldn't write the versions: " + res.error, "e");
    const c = L.cleanVariants(res.result.messages, tpl);
    variants = { tplHash: L.hash(tpl), list: c.valid.slice(0, n), byDigits: {} };
    varyStatus(`${variants.list.length} versions in ${Math.round((Date.now() - t0) / 1000)}s.` +
      (variants.list.length < n ? ` (Asked for ${n}; ${c.rejected.length} came out broken or repeated and were dropped.)` : "") +
      " Remove any you don't like with ✕.", variants.list.length < n ? "w" : "st");
    refreshPreview(); saveDraft();
  }
  $("b-varyn").addEventListener("change", () => { $("b-varyn").value = versionsN(); renderVersions(); saveDraft(); });
  $("b-varyn").addEventListener("input", () => { $("b-gen").textContent = `Write ${versionsN()} versions`; });

  // The one "Write" button. Pressing it again writes a different one. With versions on, it writes the
  // message and then the versions from it.
  async function generate() {
    if (!alive()) { genStatus(STALE, "e"); return false; }
    const vary = $("b-vary").checked;
    if (vary && variants.list.length && !confirm(`Replace the ${variants.list.length} versions you have with ${versionsN()} new ones?`)) return false;
    // Same inputs as last time: a different wording of the same thing. New inputs: start fresh.
    const again = !inputsChanged().length && !!$("b-tpl").value.trim();
    const moveIn = $("b-movein").value.trim();
    if (!moveIn && !confirm("No move-in date given. Write the message without it?")) return false;
    const settings = await getBulkSettings();
    const cur = $("b-tpl").value.trim();
    if (again && cur && !previous.includes(cur)) previous.push(cur);
    $("b-gen").disabled = $("b-vary").disabled = $("b-varyn").disabled = true;
    const done = () => { $("b-gen").disabled = $("b-vary").disabled = $("b-varyn").disabled = false; };
    const t0 = Date.now();
    const tick = setInterval(() => genStatus(`Writing${vary ? " the message" : ""}… ${Math.round((Date.now() - t0) / 1000)}s`), 500);
    const sent = msgInputs();
    const res = await send({ type: "generateTemplate", ...sent, senderName: settings.senderName, previous: again ? previous : [], hour: new Date().getHours() });
    clearInterval(tick);
    aiLog.push(res.meta);
    console.info("WA Sender Multi: generateTemplate", res);
    if (!res.ok) { done(); genStatus(res.error, "e"); return false; }
    $("b-tpl").value = res.result.message.trim();
    writtenFrom = sent;
    if (!again) previous = [];
    genStatus("");
    if (vary) { variants = { tplHash: null, list: [], byDigits: {} }; await writeVersions(t0); }
    done();
    refreshPreview();
    saveDraft();
    return true;
  }
  const genStatus = (t, cls = "st") => { $("b-genstatus").textContent = t; $("b-genstatus").className = cls; };
  $("b-gen").addEventListener("click", () => generate());
  $("b-vary").addEventListener("change", () => {
    // Unticked: the versions are thrown away and the single message is used (and editable) again.
    if (!$("b-vary").checked) { variants = { tplHash: null, list: [], byDigits: {} }; varyStatus(""); }
    else if (!variants.list.length) varyStatus(`Press “Write ${versionsN()} versions”.`);
    refreshPreview(); saveDraft();
  });
  for (const id of ["b-tpl", "b-customer", "b-apt", "b-movein", "b-note"]) {
    $(id).addEventListener("input", () => { refreshPreview(); saveDraft(); });
  }

  // ---------- 3. run ----------
  const modeSel = $("b-mode");
  function onMode() {
    $("b-modehint").textContent = MODES[modeSel.value].hint;
    const [a, b] = L.gapRange($("b-gmin").value, $("b-gmax").value);
    if (modeSel.value === "live") $("b-modehint").textContent = `Sends to every ticked owner, with a random ${a}–${b} second pause between messages.`;
    if (modeSel.value === "self") $("b-modehint").textContent = `Really sends, but all messages go to the test number in Settings, with the same ${a}–${b} second pauses as Live. Owners get nothing.`;
    $("b-start").classList.toggle("live", modeSel.value === "live");
    $("b-start").textContent = modeSel.value === "live" ? "Send to owners" : "Start";
  }
  modeSel.addEventListener("change", onMode);

  // Skip-recent and the pause live in bulkSettings (shared with the Settings page).
  async function loadRunSettings() {
    const st = await getBulkSettings();
    $("b-skiprecent").checked = st.skipRecent !== false;
    $("b-tone").checked = st.keepAliveTone !== false;
    $("b-direct").checked = st.sendDirect === true;
    directHint();
    $("b-days").textContent = st.recentDays;
    [$("b-gmin").value, $("b-gmax").value] = L.gapRange(st.gapMin, st.gapMax);
    $("b-nfdelay").value = L.notFoundDelay(st.notFoundDelay);
    gapWarn();
    if (!running) onMode();
  }
  function gapWarn() {
    const [a] = L.gapRange($("b-gmin").value, $("b-gmax").value);
    $("b-gapwarn").textContent = a < L.SAFE_GAP ? `⚠ Pauses under ${L.SAFE_GAP / 60} minutes make a restriction by WhatsApp more likely (this account was restricted after ~40-second pauses).` : "";
  }
  function directHint() {
    $("b-directhint").textContent = $("b-direct").checked
      ? "Messages are sent without opening the chat, also while the window is hidden. ⚠ Not how a person uses WhatsApp."
      : "Off (UI only): for each owner it clicks + New chat, types the number, clicks the result, pastes the message and clicks Send. Nothing calls WhatsApp's code or servers directly.";
  }
  $("b-direct").addEventListener("change", async () => {
    if ($("b-direct").checked && !confirm("Send in the background?\n\nMessages go out through WhatsApp Web's internal code: no chat is opened and nothing is clicked. " +
      "It works while the window is hidden, but it isn't how a person uses WhatsApp, and WhatsApp may treat it as automation and restrict or ban the number.\n\nTurn it on anyway?")) {
      $("b-direct").checked = false;
    }
    directHint();
    await saveRunSettings();
  });
  async function saveRunSettings() {
    const [gapMin, gapMax] = L.gapRange($("b-gmin").value, $("b-gmax").value);
    const { bulkSettings: cur } = await chrome.storage.local.get("bulkSettings");
    await chrome.storage.local.set({ bulkSettings: { ...(cur || {}), skipRecent: $("b-skiprecent").checked, keepAliveTone: $("b-tone").checked, sendDirect: $("b-direct").checked, gapMin, gapMax, notFoundDelay: L.notFoundDelay($("b-nfdelay").value) } });
    onMode();
  }
  $("b-skiprecent").addEventListener("change", saveRunSettings);
  $("b-tone").addEventListener("change", saveRunSettings);
  for (const id of ["b-gmin", "b-gmax", "b-nfdelay"]) {
    $(id).addEventListener("input", gapWarn);
    $(id).addEventListener("change", async () => { await saveRunSettings(); loadRunSettings(); });
  }
  loadRunSettings().catch(() => {});
  onMode();
  $("b-start").addEventListener("click", () => startWithTone());

  // Keeping the page at full speed when its window is hidden: Safari (and macOS App Nap) nearly freeze
  // a hidden page, but not one that is playing sound, and a Mac doesn't idle-sleep while sound plays.
  // So during a run we play a 30 Hz tone at 0.1% volume: too low and too quiet to hear.
  // It has to start inside the click (browsers only allow sound after a click).
  // Keep-alive sound: Safari (and macOS) nearly freeze a hidden page, unless it's playing sound.
  // Two sources, so one being cut off doesn't freeze the run: a Web Audio tone, and an <audio>
  // element looping a generated clip. Both are far too low and too quiet to hear.
  // Every change is logged; if either stops during a run, it's restarted right away.
  const tone = (() => {
    let ctx = null, el = null, url = null;
    const note = (what, data) => {
      DebugLog.add("tone", { what, ...data, ctx: ctx ? ctx.state : null, el: el ? (el.paused ? "paused" : "playing") : null, hidden: document.visibilityState === "hidden" });
      if (running && run) run.events.push({ t: Date.now(), event: "tone-" + what, ...data, ctx: ctx ? ctx.state : null, el: el ? (el.paused ? "paused" : "playing") : null });
    };
    // 2s of a 25Hz wave at about 0.1% volume, as a WAV file.
    function clip() {
      const rate = 8000, n = rate * 2, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
      const str = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
      str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
      v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 25 * i) / rate) * 32), true);
      return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    }
    const self = {
      start() {
        if (ctx || el || !$("b-tone").checked) return;
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            ctx = new AC();
            const osc = ctx.createOscillator(), gain = ctx.createGain();
            osc.frequency.value = 30;
            gain.gain.value = 0.001; // not 0: silence counts as "not playing" and gets frozen like any other page
            osc.connect(gain).connect(ctx.destination);
            osc.start();
            ctx.onstatechange = () => { note("ctx-" + ctx.state); if (running && ctx && ctx.state !== "running" && ctx.state !== "closed") self.resume("ctx " + ctx.state); };
            ctx.resume().catch((e) => note("ctx-resume-failed", { error: e.message }));
          }
        } catch (e) { note("ctx-failed", { error: e.message }); ctx = null; }
        try {
          url = clip();
          el = new Audio(url);
          el.loop = true;
          el.volume = 1;
          for (const ev of ["pause", "playing", "stalled", "suspend", "error"]) {
            el.addEventListener(ev, () => {
              if (ev !== "suspend") note("el-" + ev, ev === "error" && el.error ? { error: el.error.message || el.error.code } : undefined);
              if (running && el && el.paused && ev !== "playing") self.resume("audio " + ev);
            });
          }
          el.play().catch((e) => note("el-play-failed", { error: e.message }));
        } catch (e) { note("el-failed", { error: e.message }); el = null; }
      },
      // Restart whichever source isn't playing. Called after the confirmation popup, when the
      // window comes back, while waiting between messages, and whenever one of them stops.
      resume(why) {
        if (ctx && ctx.state !== "running" && ctx.state !== "closed") {
          ctx.resume().then(() => note("ctx-resumed", { why }), (e) => note("ctx-resume-failed", { why, error: e.message }));
        }
        if (el && el.paused) el.play().then(() => note("el-resumed", { why }), (e) => note("el-play-failed", { why, error: e.message }));
      },
      stop() {
        if (ctx) { ctx.onstatechange = null; ctx.close().catch(() => {}); ctx = null; }
        if (el) { const e = el; el = null; e.pause(); e.removeAttribute("src"); e.load(); }
        if (url) { URL.revokeObjectURL(url); url = null; }
      },
      // "running" if at least one source is playing.
      state: () => {
        if (!ctx && !el) return $("b-tone").checked ? "unavailable" : "off";
        const parts = [ctx && "audio " + ctx.state, el && "clip " + (el.paused ? "paused" : "playing")].filter(Boolean).join(", ");
        return ((ctx && ctx.state === "running") || (el && !el.paused) ? "running" : "stopped") + " (" + parts + ")";
      },
      playing: () => !!((ctx && ctx.state === "running") || (el && !el.paused)),
    };
    return self;
  })();
  async function startWithTone(only) {
    tone.start();
    try { await start(only); } finally { if (!running) tone.stop(); }
  }
  $("b-stop").addEventListener("click", () => {
    stopRequested = true;
    wakeUp();
    $("b-stop").disabled = true;
    progress("Stopping after the current step…");
  });
  $("b-logs").addEventListener("click", (e) => { e.preventDefault(); chrome.runtime.sendMessage({ type: "openSettings" }); });
  const debugDone = (r) => progress(`Debug file saved${r.path ? ": " + r.path : " to Downloads"} (${r.entries} log entries, ${r.runs} runs). ` +
    "It has the names, numbers and messages of your recent runs, but not your API key.");
  $("b-debug").addEventListener("click", async (e) => {
    e.preventDefault();
    progress("Saving the debug file…");
    try { debugDone(await DebugLog.save()); }
    catch (err) { progress("Couldn't save the debug file: " + err.message); }
  });
  $("b-debugcopy").addEventListener("click", async (e) => {
    e.preventDefault();
    try { const r = await DebugLog.copy(); progress(`Debug info copied (${r.entries} log entries). Paste it into a file or a message.`); }
    catch (err) { progress("Couldn't copy: " + err.message); }
  });
  const progress = (t) => { $("b-progress").textContent = t; };
  $("b-reload").addEventListener("click", () => location.reload());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkReachable("window back on screen"); });
  $("b-drop").addEventListener("focus", () => checkReachable("owners box clicked"));
  checkReachable("panel loaded");
  const hiddenNote = () => (document.visibilityState === "hidden"
    ? "\n⚠ This WhatsApp window is in the background, so the browser slows the extension down (Safari may pause it). Bring the window back to continue at full speed." : "");
  // Record when the window goes to the background and back, for the run log.
  document.addEventListener("visibilitychange", () => {
    DebugLog.add("visibility", { state: document.visibilityState, running, tone: tone.state() });
    if (document.visibilityState === "visible" && (running || aiWaiting)) DebugLog.autoSave("window back on screen during " + (running ? "a run" : "a Claude call"));
    if (running && run) run.events.push({ t: Date.now(), event: "visibility", state: document.visibilityState, tone: tone.state() });
    if (document.visibilityState === "hidden") hiddenSince = hiddenSince || Date.now();
    if (running && document.visibilityState === "visible") tone.resume("window back on screen");
    if (running && document.visibilityState === "visible") grabWakeLock();
    if (document.visibilityState === "visible") wakeUp();
  });

  // Pauses that keep going in a hidden window: there the browser holds back this page's timers,
  // so the background does the waiting (in chunks of up to 15s) and answers when it's time.
  async function pause(ms) {
    if (document.visibilityState === "visible") return WA.sleep(ms);
    // Whichever comes first: the background's timer (not slowed for hidden pages), or the page's own
    // (in case Safari holds the background back).
    await Promise.race([send({ type: "sleep", ms }), WA.sleep(ms)]);
  }
  // Waiting for an event (window shown, back online) or for Stop.
  let waiters = [];
  const wakeUp = () => { const w = waiters; waiters = []; w.forEach((f) => f()); };
  const waitUntil = (test) => new Promise((resolve) => {
    const check = () => (test() || stopRequested ? resolve() : waiters.push(check));
    check();
  });
  addEventListener("online", wakeUp);

  // Keep the computer awake during a run: a screen wake lock while the window is visible (Chrome and
  // Safari), plus a system keep-awake from the background (Chrome only) that also works when it's hidden.
  let wakeLock = null;
  let hiddenSince = null; // set while the window has been hidden since the last pause
  async function grabWakeLock() {
    if (!running || wakeLock || !navigator.wakeLock || document.visibilityState !== "visible") return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
      run.events.push({ t: Date.now(), event: "wake-lock", ok: true });
    } catch (e) {
      run.events.push({ t: Date.now(), event: "wake-lock", error: e.message });
    }
  }
  async function releaseAwake() {
    if (wakeLock) { try { await wakeLock.release(); } catch {} wakeLock = null; }
    await send({ type: "keepAwake", on: false });
  }
  const fmtMin = (s) => (s < 90 ? `${Math.round(s)}s` : `${Math.round(s / 60)} min`);
  addEventListener("beforeunload", (e) => { if (running) { e.preventDefault(); e.returnValue = ""; } });

  async function start(only) {
    if (running) return;
    if (!alive()) return progress(STALE);
    const mode = modeSel.value;
    const restricted = mode !== "check" && restrictionShown();
    if (restricted) return progress(`⛔ WhatsApp shows: “${restricted}”. Wait until the restriction is lifted before sending.`);
    const settings = await getBulkSettings();
    const targets = only || rows.filter((r) => r.include);
    if (!targets.length) return progress("Nothing ticked.");
    const tpl = $("b-tpl").value.trim();
    if (!tpl) return progress("Write the message first (step 2).");
    const problems = L.templateProblems(tpl);
    if (problems.length && !confirm(problems.join("\n") + "\n\nContinue anyway?")) return;
    const changed = inputsChanged();
    if (changed.length && !confirm(changedNote(changed) + "\n\nSend the message as it is anyway?")) return;
    const missing = targets.filter((r) => L.fillTemplate(tpl, r).missing.length);
    if (missing.length && !confirm(`${missing.length} rows have no street:\n` +
      missing.slice(0, 8).map((r) => `• ${r.firstName || "?"} ${r.number}`).join("\n") +
      "\n\nTheir messages would contain {רחוב} as-is. Continue anyway?")) return;
    let testDigits = "";
    if (mode === "self") {
      const t = normalizePhone(settings.testPhone || "");
      if (!t.number) return progress("Set your test number in Settings first (Settings → Bulk sending).");
      testDigits = t.number.replace(/\D/g, "");
    }
    const [gmin, gmax] = MODES[mode].gap || L.gapRange(settings.gapMin, settings.gapMax);
    let varyInfo = null;
    if ($("b-vary").checked) {
      if (!variants.list.length) return progress(`Press “${$("b-gen").textContent}” first (step 2), or untick “Different wording for each owner”.`);
      if (variants.tplHash !== L.hash(tpl) && !confirm("The message changed after the versions were written. Send the versions anyway?")) return;
      const digits = [...new Set(targets.map((r) => r.digits).filter(Boolean))];
      variants.byDigits = { ...variants.byDigits, ...L.assignVariants(digits, variants.list, variants.byDigits) };
      varyInfo = { on: true, versions: variants.list.length, list: variants.list.slice() };
      saveDraft();
      refreshPreview();
    }
    const est = targets.length * ((gmin + gmax) / 2 + (mode === "check" ? 1 : 6));
    const owners = `${targets.length} owner${targets.length === 1 ? "" : "s"}`;
    const wording = varyInfo ? `\nOwners get ${variants.list.length} different versions in rotation.` : "";
    const how = settings.sendDirect === true
      ? "\n\n⚠ Sending in the background (WhatsApp's internal code), which WhatsApp may treat as automation."
      : "\n\nEach chat is opened and Send is clicked (this also works while the window is hidden).";
    if (mode === "live" && !confirm(`Send to ${owners} for real?${wording}${how}\n\nTakes up to about ${fmtMin(est)} (owners skipped as recent or not on WhatsApp go faster). Keep this WhatsApp tab open.`)) return;
    if (mode === "self" && !confirm(`Test with ${owners}? Each message that would go to an owner is sent to ${settings.testPhone} instead.`)) return;
    // Short pauses: asked every time, since a restriction can't be undone.
    if ((mode === "live" || mode === "self") && gmin < L.SAFE_GAP && !confirm(`The pause between messages is only ${gmin}–${gmax} seconds.\n\n` +
      `WhatsApp restricted this account after ~40-second pauses. Pauses of at least ${L.SAFE_GAP / 60} minutes (and fewer owners per day) make that less likely.\n\nStart with ${gmin}–${gmax} seconds anyway?`)) return;
    tone.resume("after the confirmation popup"); // a popup can cut the sound off

    run = {
      id: new Date().toISOString().replace(/[:.]/g, "-") + "-" + mode,
      version: chrome.runtime.getManifest().version,
      mode, startedAt: Date.now(), endedAt: null, stoppedByUser: false,
      settings: { skipRecent: settings.skipRecent !== false, recentDays: settings.recentDays, testPhone: mode === "self" ? settings.testPhone : undefined, gapSeconds: [gmin, gmax],
        sendDirect: settings.sendDirect === true, notFoundDelay: L.notFoundDelay(settings.notFoundDelay) },
      inputs: { customer: $("b-customer").value, apartment: $("b-apt").value, moveIn: $("b-movein").value, note: $("b-note").value },
      template: tpl, source, ai: aiLog, vary: varyInfo,
      env: { userAgent: navigator.userAgent, url: location.href, lang: document.documentElement.lang, dir: document.documentElement.dir,
        viewport: `${innerWidth}x${innerHeight}`, visible: document.visibilityState },
      events: [], rows: [], summary: null,
    };
    const rowTemplate = (r) => (varyInfo && variants.byDigits[r.digits]) || tpl;
    for (const r of targets) {
      r.run = { i: rows.indexOf(r), name: r.name, firstName: r.firstName, phone: r.phone, number: r.number, digits: r.digits,
        street: r.street, text: L.fillTemplate(rowTemplate(r), r).text, version: varyInfo ? variants.list.indexOf(rowTemplate(r)) + 1 || null : null, status: "pending", reason: "", startedAt: null, endedAt: null, steps: [] };
      r.run.textHash = L.hash(r.run.text);
      run.rows.push(r.run);
    }
    rows.filter((r) => !targets.includes(r)).forEach((r) => { delete r.run; });
    running = true; stopRequested = false; haltReason = ""; let commsFails = 0;
    $("b-start").disabled = true; $("b-stop").disabled = false; modeSel.disabled = true;
    $("b-gen").disabled = $("b-tpl").disabled = $("b-vary").disabled = $("b-varyn").disabled = $("b-heb").disabled = true;
    $("b-report").innerHTML = "";
    render();
    await saveRun(run).catch((e) => console.warn("WA Sender Multi: can't save run log", e));
    console.info("WA Sender Multi: run started", run.id, run);
    DebugLog.add("run-start", { run: run.id, mode: run.mode, rows: run.rows.length }, true);

    const awake = await send({ type: "keepAwake", on: true });
    run.events.push({ t: Date.now(), event: "keep-awake", ...awake });
    // The page bridge runs WhatsApp's own code: only for "Send in the background".
    if (settings.sendDirect === true) run.events.push({ t: Date.now(), event: "page-line", ...(await connectPage()) });
    else { pageLine = false; run.events.push({ t: Date.now(), event: "ui-only" }); }
    run.events.push({ t: Date.now(), event: "tone", state: tone.state() });
    hiddenSince = null;
    grabWakeLock();

    let shots = 0;
    const capture = async (rr, why) => {
      // A text snapshot of what WhatsApp shows always works; the image needs activeTab (see background.js).
      const main = document.querySelector("#main");
      const dialogs = [...document.querySelectorAll('[role="dialog"], [data-animate-modal-popup]')].map((d) => WA.textOf(d).slice(0, 300));
      log(rr, "page-snapshot", {
        why, visibility: document.visibilityState, chatHeader: main && main.querySelector("header") ? WA.textOf(main.querySelector("header")).slice(0, 120) : null,
        composer: WA.composerText(), sendButton: !!WA.findSendButton(),
        lastBubbles: main ? WA.lastMessages(3) : null,
        footerHtml: main && main.querySelector("footer") ? main.querySelector("footer").outerHTML.slice(0, 1500) : null,
        dialogs,
      });
      if (shots >= MAX_SHOTS) return log(rr, "screenshot", { skipped: "limit reached" });
      shots++;
      const res = await send({ type: "capture" });
      if (res.ok) { rr.screenshot = res.dataUrl; log(rr, "screenshot", { why, bytes: Math.round(res.dataUrl.length * 0.75) }); }
      else log(rr, "screenshot", { why, error: res.error });
    };

    try {
      for (let k = 0; k < targets.length; k++) {
        if (stopRequested) break;
        const r = targets[k];
        if (!navigator.onLine) {
          run.events.push({ t: Date.now(), event: "offline" });
          progress("No internet connection. Waiting for it to come back…");
          await waitUntil(() => navigator.onLine);
          if (stopRequested) break;
          run.events.push({ t: Date.now(), event: "online" });
          await pause(5000);
        }
        progress(`Row ${k + 1} of ${targets.length}: ${r.firstName || r.number}…`);
        const touchedChat = await processRow(r.run, mode, testDigits, settings, capture);
        render();
        persist();
        // WhatsApp's own signs that it's blocking this account.
        commsFails = /startComms/.test(JSON.stringify(r.run.steps.slice(-12))) && r.run.status === "failed" ? commsFails + 1 : 0;
        const restricted = restrictionShown();
        if (restricted) haltReason = `WhatsApp shows: “${restricted}”`;
        else if (commsFails >= 2) haltReason = "WhatsApp stopped talking to its server for two rows in a row (“sendIq called before startComms”), which is what happens when it restricts the account";
        if (haltReason) {
          run.events.push({ t: Date.now(), event: "halted", reason: haltReason });
          DebugLog.add("run-halted", { run: run.id, reason: haltReason }, true);
          break;
        }
        if (k < targets.length - 1 && !stopRequested) {
          // The long pause is only needed after a real WhatsApp action.
          const secs = touchedChat ? L.randomBetween(gmin, gmax) : r.run.noResult ? L.notFoundDelay(settings.notFoundDelay) : 1;
          run.events.push({ t: Date.now(), event: "wait", secs, afterRow: r.run.i });
          // Counted on the clock: in a background window the browser runs timers late (Chrome: up to
          // once a minute, Safari may pause them), so counting ticks would stretch the pause for hours.
          const until = Date.now() + secs * 1000;
          while (!stopRequested && Date.now() < until) {
            progress(`Row ${k + 1} of ${targets.length} done. Next in ${Math.ceil((until - Date.now()) / 1000)}s…` + hiddenNote());
            if (!tone.playing() && $("b-tone").checked) tone.resume("waiting between messages");
            // A heartbeat while hidden: if the page is frozen, the debug log shows exactly when it stopped.
            if (document.visibilityState === "hidden") DebugLog.add("waiting", { row: k + 1, leftSecs: Math.round((until - Date.now()) / 1000), tone: tone.state() });
            await pause(Math.min(document.visibilityState === "visible" ? 250 : 15000, Math.max(0, until - Date.now())));
          }
          const late = Date.now() - until;
          if (late > 5000) run.events.push({ t: Date.now(), event: "wait-overran", lateMs: late, visibility: document.visibilityState });
          if (late > 60000 && !stopRequested) {
            // The browser froze this page (hidden window) or the Mac slept: give WhatsApp a moment to reconnect.
            const why = hiddenSince ? "the browser paused the extension while the window was out of sight" : "the Mac was probably asleep";
            run.events.push({ t: Date.now(), event: "resumed", afterMs: late, why, tone: tone.state() });
            progress(`Resuming: there was a ${fmtMin(late / 1000)} gap (${why})…`);
            await pause(15000);
          }
          hiddenSince = document.visibilityState === "hidden" ? hiddenSince || Date.now() : null;
        }
      }
    } catch (e) {
      run.events.push({ t: Date.now(), event: "run-error", error: e.message, stack: e.stack });
      console.error("WA Sender Multi: run error", e);
    } finally {
      await releaseAwake().catch(() => {});
      tone.stop();
      run.stoppedByUser = stopRequested;
      for (const rr of run.rows) if (rr.status === "pending") { rr.status = "not-reached"; rr.reason = "stopped before this row"; }
      run.endedAt = Date.now();
      run.summary = summarize(run);
      await persist(true);
      running = false;
      $("b-start").disabled = false; $("b-stop").disabled = true; modeSel.disabled = false;
      $("b-gen").disabled = $("b-vary").disabled = $("b-varyn").disabled = $("b-heb").disabled = false;
      $("b-tpl").disabled = $("b-vary").checked;
      modeSel.value = "check"; onMode(); // never stays on a sending mode
      run.haltReason = haltReason || undefined;
      progress(haltReason
        ? `⛔ Stopped: ${haltReason}. Nothing more was sent. Don't start another run until WhatsApp lifts the restriction: each try while restricted counts against the account.`
        : `${run.stoppedByUser ? "Stopped" : "Done"} after ${fmtMin((run.endedAt - run.startedAt) / 1000)}.`);
      render();
      showReport(run, targets);
      console.info("WA Sender Multi: run finished", run.summary, run);
      DebugLog.add("run-end", { run: run.id, summary: run.summary, stoppedByUser: run.stoppedByUser }, true);
      DebugLog.autoSave("run ended");
    }
  }

  function log(rr, step, data) {
    rr.steps.push({ t: Date.now(), step, data });
    DebugLog.add("row-step", { run: run.id, row: rr.i + 1, step, data });
    if (running && rr.status === "working") progress(`Row ${rr.i + 1}: ${rr.firstName || rr.number} — ${step}…` + hiddenNote());
    console.debug(`WA Sender Multi [row ${rr.i + 1}] ${step}`, data === undefined ? "" : data);
    persist();
  }
  let saveTimer = null;
  function persist(now) {
    clearTimeout(saveTimer);
    const doSave = () => saveRun(run).catch((e) => console.warn("WA Sender Multi: can't save run log", e));
    if (now) return doSave();
    saveTimer = setTimeout(doSave, 1000);
  }
  const finish = (rr, status, reason, extra) => {
    rr.status = status; rr.reason = reason; rr.endedAt = Date.now();
    if (extra) Object.assign(rr, extra);
    log(rr, "result", { status, reason });
    DebugLog.autoSave("row done");
  };
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();

  // WhatsApp's "Your account ... is restricted" notice (English or Hebrew), or null: as a popup, or in
  // place of the message box ("Your account on linked devices is restricted. You can't start new chats
  // right now.", seen Nov 2026).
  function restrictionShown() {
    for (const d of document.querySelectorAll('[role="dialog"], [data-animate-modal-popup], #main footer [data-testid="block-message"]')) {
      const t = WA.textOf(d).replace(/\s+/g, " ");
      if (/restricted|spam, automated or bulk|מוגבל|הגבלה/i.test(t)) return t.slice(0, 120);
    }
    return null;
  }

  // Identical messages already in the chat before sending, so they're never taken for the new one.
  async function alreadyInChat(rr, text, chatId, digits) {
    const v = await ask({ type: "verifySent", text, since: 0, chatId, digits });
    const ids = (v && v.matchIds) || [];
    if (ids.length) log(rr, "same-text-already-in-chat", { count: ids.length });
    return ids;
  }
  // Polls WhatsApp for our message in the chat (by id, or the open chat): 40 tries, about 20s.
  async function confirmSent(text, since, chatId, digits, tries = 40, exclude = null) {
    let v = null;
    for (let i = 0; i < tries; i++) {
      v = await ask({ type: "verifySent", text, since, chatId, digits, exclude });
      if (v.found && (v.ack >= 1 || v.ack < 0)) break; // sent, or refused (no point waiting)
      await pause(500);
    }
    return v;
  }
  async function recordSent(rr, mode, since, v, dom) {
    // ack -1: WhatsApp refused it (the red "!" next to the message). Not sent, and the run stops.
    if (v && v.found && v.ack < 0) {
      haltReason = "WhatsApp refused the message (error mark, ack -1); the account is probably restricted";
      return finish(rr, "failed", "WhatsApp refused the message (ack -1): not sent");
    }
    const ackName = v && v.found ? ["pending (clock)", "sent ✓", "delivered ✓✓", "read ✓✓"][v.ack] || `ack ${v.ack}` : `seen in chat (${(dom && dom.icon) || "no tick yet"})`;
    finish(rr, "sent", ackName);
    if (mode === "live") await noteSent(rr, since);
  }
  async function noteSent(rr, since) {
    const { sentLog: cur } = await chrome.storage.local.get("sentLog");
    if (((cur && cur[rr.digits]) || []).some((e) => e.runId === run.id && e.textHash === rr.textHash)) return;
    await chrome.storage.local.set({ sentLog: L.addToSentLog(cur, rr.digits, { t: since, runId: run.id, textHash: rr.textHash }) });
  }

  // UI only, one message at a time: + New chat → the number → the result → paste → Send.
  // Returns true after a send (the full pause follows) and false otherwise; a number with no result
  // sets rr.noResult (the short pause follows).
  async function sendViaUI(rr, mode, target, text, settings, capture) {
    const opened = await WA.openViaNewChat(target, (step, data) => log(rr, step, data), { resultWaitMs: 8000 });
    if (opened.noResult) {
      rr.noResult = true;
      finish(rr, mode === "self" ? "failed" : "skip-notwa", mode === "self" ? "your test number wasn't found in New chat" : "no result in New chat (not on WhatsApp)");
      return false;
    }
    if (!opened.ok) {
      await capture(rr, "open failed");
      finish(rr, "failed", "couldn't open the chat: " + opened.error);
      return false;
    }
    log(rr, "chat-open", { method: "new chat (UI)", target });
    const restricted = restrictionShown();
    if (restricted) { haltReason = `WhatsApp shows: “${restricted}”`; finish(rr, "failed", "WhatsApp shows a restriction: nothing typed"); return false; }

    // "Skip owners I've been in touch with": read the owner's chat as it's shown, before anything is
    // typed. Any message in the last N days, yours or theirs, skips; so does a chat that can't be read
    // or a message whose day can't be told. (Nov 29 2026: a message sent by hand on Thursday wasn't
    // seen, because only this extension's own log was checked, and the owner got a second message.)
    if (settings.skipRecent !== false && mode !== "self") {
      const chat = await WA.chatItems();
      const dec = L.historyDecision({ ...chat, now: Date.now(), days: settings.recentDays || 30 });
      const msgs = chat.items.filter((x) => x.message);
      log(rr, "chat-history", { ...dec, readable: chat.readable, messages: msgs.length, dividers: chat.items.filter((x) => x.divider).map((x) => x.divider).slice(-6),
        stamps: msgs.map((x) => x.stamp).filter(Boolean).slice(-3) });
      if (dec.skip) { finish(rr, "skip-recent", dec.reason, { recent: dec }); return false; }
    }

    await WA.fillComposer(text);
    const inBox = WA.composerText();
    log(rr, "fill", { expectedLength: text.length, composerLength: inBox ? inBox.length : null, matches: WA.sameText(inBox, text) });
    if (!inBox) { await capture(rr, "composer empty after fill"); finish(rr, "failed", "the message didn't go into the message box"); return false; }
    const btn = WA.findSendButton();
    log(rr, "send-button", { found: !!btn, html: btn ? btn.outerHTML.slice(0, 200) : null });
    if (mode === "fill") {
      const cleared = await WA.clearComposer();
      log(rr, "clear-draft", { cleared });
      finish(rr, "filled", (btn ? "filled OK, send button found (not clicked)" : "filled OK, send button NOT found — would press Enter") + (cleared ? "" : "; ⚠ draft not cleared"));
      return false;
    }
    if (stopRequested) { await WA.clearComposer(); finish(rr, "not-reached", "stopped before sending"); return false; }

    // Confirmed from the page only: one more of your messages with this text than before the click.
    const before = WA.sentMessages(text).length;
    const since = Date.now();
    const how = WA.clickSend();
    log(rr, "send-click", { how });
    const emptied = await WA.waitFor(() => WA.composerText() === "", 5000);
    log(rr, "composer-emptied", { emptied: !!emptied });
    // The message left the box, so it may have gone out: recorded now, confirmed or not, so later runs
    // skip this owner too. (One that stayed in the box wasn't sent and can be retried.)
    if (mode === "live" && emptied) await noteSent(rr, since);
    let dom = null;
    for (let i = 0; i < 40 && !dom; i++) {
      const mine = WA.sentMessages(text);
      if (mine.length > before) dom = WA.describeMessage(mine[mine.length - 1]);
      else await pause(500);
    }
    // It shows at once with a clock (Pending); wait for WhatsApp's server to take it (Sent / Delivered / Read).
    const pending = (d) => !d.icon || /pending|ממתין|msg-time/i.test(d.icon);
    const failedMark = (d) => /fail|error|לא נשלח|נכשל/i.test(d.icon || "");
    for (let i = 0; i < 40 && dom && pending(dom) && !failedMark(dom); i++) {
      await pause(500);
      const mine = WA.sentMessages(text);
      if (mine.length > before) dom = WA.describeMessage(mine[mine.length - 1]);
    }
    log(rr, "verify", { before, dom: dom && { icon: dom.icon, matches: true }, last: dom ? undefined : WA.lastMessages(2) });
    if (dom && failedMark(dom)) {
      haltReason = `WhatsApp marked the message as not sent (${dom.icon}); the account may be restricted`;
      await capture(rr, "message failed");
      finish(rr, "failed", `WhatsApp marked it as not sent (${dom.icon})`);
      return true;
    }
    if (dom && pending(dom)) {
      await capture(rr, "still pending");
      finish(rr, "unconfirmed", "the message is in the chat but still has the clock (Pending) after 20s: WhatsApp's server hasn't taken it yet — check this chat");
      return true;
    }
    if (dom) { await recordSent(rr, mode, since, null, dom); return true; }
    await capture(rr, "not confirmed");
    if (!emptied) {
      const cleared = await WA.clearComposer();
      finish(rr, "failed", `clicked send (${how}) but the message stayed in the box` + (cleared ? "; draft cleared" : ""));
      return false;
    }
    finish(rr, "unconfirmed", "the box emptied but the message wasn't seen in the chat — check this chat yourself");
    return true;
  }

  // Returns true if it opened a chat (so the next row should wait the full gap).
  async function processRow(rr, mode, testDigits, settings, capture) {
    rr.startedAt = Date.now();
    rr.status = "working";
    render();
    try {
      // A long run can cross from morning to afternoon: the greeting is fitted to the hour this row goes out.
      const fitted = L.fixDayGreeting(rr.text);
      if (fitted !== rr.text) { log(rr, "greeting-fitted", { hour: new Date().getHours() }); rr.text = fitted; rr.textHash = L.hash(fitted); }
      log(rr, "start", { mode, number: rr.number, textLength: rr.text.length, textHash: rr.textHash });
      if (!rr.digits) { finish(rr, "failed", "no valid phone number"); return false; }

      // UI only (the default): nothing is asked of WhatsApp's code or servers here. Whether the number is
      // on WhatsApp shows when it's typed into New chat, and "messaged recently" comes only from this
      // extension's own log. Only "Send in the background" looks the number and its chat up in WhatsApp.
      const uiOnly = settings.sendDirect !== true;
      let inspect = {};
      if (!uiOnly) {
        inspect = await ask({ type: "inspectNumber", digits: rr.digits, days: settings.recentDays, lookup: mode !== "check" });
        log(rr, "inspect", inspect);
        if (inspect.onWhatsApp === false) { finish(rr, "skip-notwa", "not on WhatsApp"); return false; }
      }
      const { sentLog } = await chrome.storage.local.get("sentLog");
      let dec = settings.skipRecent === false
        ? { skip: false, source: "off", reason: "recent-message check is off" }
        : L.recentDecision({ digits: rr.digits, now: Date.now(), days: settings.recentDays, sentLog, inspect: uiOnly ? null : inspect });
      if (uiOnly && !dec.skip && dec.source === "unavailable") dec = { skip: false, source: "extension-log",
        reason: mode === "check" ? "not in this extension's sent log; the chat itself is read when it's opened (Fill / Live)"
          : mode === "self" ? "not in this extension's sent log (Send to myself doesn't open the owner's chat, so it isn't read)"
          : "not in this extension's sent log; reading the chat next" };
      log(rr, "recent-check", dec);
      if (dec.skip) { finish(rr, "skip-recent", dec.reason, { recent: dec }); return false; }

      if (mode === "check") {
        const notes = [inspect.onWhatsApp ? "on WhatsApp" : "not looked up on WhatsApp (only when sending)", dec.reason];
        finish(rr, "would-send", "would send — " + notes.join("; "));
        return false;
      }
      if (stopRequested) { finish(rr, "not-reached", "stopped"); return false; }

      const target = mode === "self" ? testDigits : rr.digits;
      const text = mode === "self" ? `[בדיקה → ${rr.firstName || rr.name} ${rr.number}]\n${rr.text}` : rr.text;

      // Send through WhatsApp's own code first: it doesn't need the chat on screen, so it also works
      // while the window is hidden. Only if that isn't possible is the message typed in and sent by clicking.
      if (mode !== "fill" && settings.sendDirect === true) {
        const before = await alreadyInChat(rr, text, null, target);
        const since = Date.now();
        let d = await ask({ type: "sendDirect", digits: target, text });
        log(rr, "send-direct", d);
        // No clear answer (the browser froze the hidden page, or the extension was restarted):
        // the message may or may not have gone. Look in the chat before trying again, so it's never sent twice.
        for (let attempt = 2; attempt <= 3 && !d.ok && !d.maybeSent && !d.notOnWhatsApp && !d.missing; attempt++) {
          const v = await confirmSent(text, since, null, target, 4, before);
          log(rr, "verify", { whatsapp: v, method: "direct, after no answer" });
          if (v && v.found) { await recordSent(rr, mode, since, v); return true; }
          if (stopRequested) { finish(rr, "not-reached", "stopped"); return true; }
          progress(`Row ${rr.i + 1}: no answer from WhatsApp (${d.error}), trying again (${attempt}/3)…` + hiddenNote());
          await pause(5000);
          d = await ask({ type: "sendDirect", digits: target, text });
          log(rr, "send-direct", { attempt, ...d });
        }
        if (d.notOnWhatsApp) {
          finish(rr, mode === "self" ? "failed" : "skip-notwa", mode === "self" ? "your test number isn't on WhatsApp" : "not on WhatsApp");
          return false; // nothing was sent: no long pause
        }
        if (d.ok || d.maybeSent) {
          const v = await confirmSent(text, since, d.chatId, target, 40, before);
          log(rr, "verify", { whatsapp: v, method: "direct" });
          if (v && v.found) { await recordSent(rr, mode, since, v); return true; }
          if (d.ok) finish(rr, "unconfirmed", "sent through WhatsApp, but the message wasn't seen in the chat — check this chat yourself");
          else finish(rr, "failed", d.error + " (nothing in the chat, so it wasn't sent)");
          return true;
        }
        // A direct send with no answer may still arrive late: check once more before typing it in.
        if (!d.unavailable) {
          const v = await confirmSent(text, since, null, target, 4, before);
          if (v && v.found) { await recordSent(rr, mode, since, v); return true; }
        }
        log(rr, "send-direct-fallback", { reason: d.error });
      }

      if (uiOnly) return await sendViaUI(rr, mode, target, text, settings, capture);

      // The chat is opened with WhatsApp's own open-chat command: WhatsApp ignores scripted clicks on chats
      // and search results (only a real mouse click opens them; checked on real WhatsApp, Nov 2026).
      // If that isn't possible, search is tried; its results show a saved contact's name, not the number,
      // so WhatsApp itself is asked which chat opened, and nothing is typed unless it's this number.
      const expect = new Set([target, ...(target === rr.digits ? (inspect.ids || []).map((x) => String(x).split("@")[0]) : [])]);
      const whichChat = async () => {
        const a = pageLine ? await callPage("activeChat", [], 5000) : null;
        if (!a || !a.ok || a.none) return { known: false, ...(a || {}) };
        return { known: true, right: a.users.some((u) => expect.has(u)), id: a.id, users: a.users };
      };
      const opened = await WA.openChat(target, (step, data) => log(rr, step, data), { whichChat });
      if (!opened.ok) {
        if (opened.notOnWhatsApp) { finish(rr, mode === "self" ? "failed" : "skip-notwa", mode === "self" ? "your test number wasn't found on WhatsApp" : "not on WhatsApp"); return false; } // nothing was sent: no long pause
        await capture(rr, "open failed");
        finish(rr, "failed", "couldn't open the chat: " + opened.error);
        return true;
      }
      log(rr, "chat-open", { method: opened.method, target });

      await WA.fillComposer(text);
      const inBox = WA.composerText();
      log(rr, "fill", { expectedLength: text.length, composerLength: inBox ? inBox.length : null,
        matches: WA.sameText(inBox, text) });
      if (!inBox) { await capture(rr, "composer empty after fill"); finish(rr, "failed", "the message didn't go into the message box"); return true; }

      const btn = WA.findSendButton();
      log(rr, "send-button", { found: !!btn, html: btn ? btn.outerHTML.slice(0, 200) : null });

      if (mode === "fill") {
        const cleared = await WA.clearComposer();
        log(rr, "clear-draft", { cleared });
        finish(rr, "filled", (btn ? "filled OK, send button found (not clicked)" : "filled OK, send button NOT found — would press Enter") +
          (cleared ? "" : "; ⚠ draft not cleared"));
        return true;
      }
      if (stopRequested) { await WA.clearComposer(); finish(rr, "not-reached", "stopped before sending"); return true; }

      const beforeClick = await alreadyInChat(rr, text, null, null);
      const since = Date.now();
      const how = WA.clickSend();
      log(rr, "send-click", { how });
      const emptied = await WA.waitFor(() => WA.composerText() === "", 5000);
      log(rr, "composer-emptied", { emptied: !!emptied });

      const v = await confirmSent(text, since, null, null, 40, beforeClick);
      const dom = WA.lastOutgoingText();
      const domMatch = !!dom && WA.squash(dom.text).includes(WA.squash(text).slice(0, 40));
      log(rr, "verify", { whatsapp: v, dom: dom && { icon: dom.icon, matches: domMatch } });

      if ((v && v.found) || domMatch) { await recordSent(rr, mode, since, v, dom); return true; }
      await capture(rr, "not confirmed");
      if (!emptied) {
        const cleared = await WA.clearComposer();
        finish(rr, "failed", `clicked send (${how}) but the message stayed in the box` + (cleared ? "; draft cleared" : ""));
      } else {
        finish(rr, "unconfirmed", "the box emptied but the message wasn't seen in the chat — check this chat yourself");
      }
      return true;
    } catch (e) {
      log(rr, "exception", { message: e.message, stack: e.stack });
      await capture(rr, "exception").catch(() => {});
      finish(rr, "failed", "error: " + e.message);
      return true;
    }
  }

  function summarize(r) {
    const s = {};
    for (const rr of r.rows) s[rr.status] = (s[rr.status] || 0) + 1;
    return s;
  }

  function showReport(r, targets) {
    const groups = [
      ["sent", r.mode === "self" ? "Sent to your test number" : "Sent"],
      ["would-send", "Would send"],
      ["filled", "Filled without sending"],
      ["skip-recent", "Skipped — messaged recently"],
      ["skip-notwa", "Skipped — not on WhatsApp"],
      ["unconfirmed", "Not confirmed — check these chats yourself"],
      ["failed", "Failed"],
      ["not-reached", "Not reached (stopped)"],
    ];
    const head = `<div><b style="display:inline">${r.stoppedByUser ? "Stopped" : "Finished"}</b> — ${MODES[r.mode].label.split(" — ")[0]} · ` +
      groups.filter(([k]) => r.summary[k]).map(([k, label]) => `${ICON[k]} ${label.split(" — ")[0]}: ${r.summary[k]}`).join(" · ") + "</div>";
    const body = groups.filter(([k]) => r.summary[k]).map(([k, label]) => {
      const items = r.rows.filter((rr) => rr.status === k)
        .map((rr) => `<li dir="auto">${esc(rr.firstName || rr.name || "?")} · <span dir="ltr">${esc(rr.number || rr.phone)}</span>` +
          (k === "sent" || k === "not-reached" ? "" : ` — ${esc(rr.reason)}`) + "</li>").join("");
      return `<b>${ICON[k]} ${label} (${r.summary[k]})</b><ul>${items}</ul>`;
    }).join("");
    const failed = targets.filter((t) => t.run && t.run.status === "failed");
    $("b-report").innerHTML = `<div class="report">${head}${body}
      <div class="rowbtns">${failed.length ? `<button id="b-retry">Retry failed (${failed.length})</button>` : ""}
      <button id="b-copylog">Copy log</button><span class="hint">Run id: ${esc(r.id)}</span></div></div>`;
    if (failed.length) {
      $("b-retry").addEventListener("click", () => {
        modeSel.value = r.mode; onMode();
        startWithTone(rows.filter((x) => x.run && x.run.status === "failed"));
      });
    }
    $("b-copylog").addEventListener("click", async () => {
      const lite = { ...r, rows: r.rows.map(({ screenshot, ...x }) => ({ ...x, screenshot: screenshot ? "[in Settings → Runs]" : undefined })) };
      await navigator.clipboard.writeText(JSON.stringify(lite, null, 2));
      $("b-copylog").textContent = "Copied ✓";
    });
  }

  return {
    onOpen() {
      if (!running) { modeSel.value = "check"; onMode(); loadRunSettings().catch(() => {}); }
    },
  };
}
