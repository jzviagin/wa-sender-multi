const $ = (id) => document.getElementById(id);

function current() {
  return {
    message: $("message").value,
    params: [...new Set($("params").value.split("\n").map((s) => s.trim()).filter(Boolean))],
  };
}

function render() {
  const cfg = current();
  $("chips").replaceChildren(...cfg.params.map((name) => {
    const b = document.createElement("button");
    b.textContent = `{${name}}`;
    b.dir = "auto";
    b.addEventListener("click", () => {
      const m = $("message");
      m.setRangeText(`{${name}}`, m.selectionStart, m.selectionEnd, "end");
      m.focus();
      render();
    });
    return b;
  }));
  // Preview with each field shown as [field name].
  $("preview").textContent = cfg.message.replace(/\{([^{}]+)\}/g, (m, n) => (cfg.params.includes(n) ? `[${n}]` : m));
  const unknown = unknownPlaceholders(cfg);
  const unused = cfg.params.filter((p) => !cfg.message.includes(`{${p}}`));
  $("warn").textContent = [
    unknown.length ? `⚠ The message uses {${unknown.join("}, {")}}, which isn't a field.` : "",
    unused.length ? `⚠ Not used in the message: ${unused.join(", ")}.` : "",
  ].filter(Boolean).join("\n");
  $("saved").textContent = "";
}

function show(cfg) {
  $("message").value = cfg.message;
  $("params").value = cfg.params.join("\n");
  render();
}

$("message").addEventListener("input", render);
$("params").addEventListener("input", render);
$("save").addEventListener("click", async () => {
  await setConfig(current());
  $("saved").textContent = "Saved ✓";
});
$("reset").addEventListener("click", () => show(DEFAULT_CONFIG));
getConfig().then(show);

// ---------- Bulk sending ----------
async function showBulk() {
  const s = await getBulkSettings();
  const { apiKey = "" } = await chrome.storage.local.get("apiKey");
  $("apiKey").value = apiKey;
  $("senderName").value = s.senderName;
  $("testPhone").value = s.testPhone;
  $("recentDays").value = s.recentDays;
  [$("gapMin").value, $("gapMax").value] = BulkLib.gapRange(s.gapMin, s.gapMax);
  gapWarn();
}
function gapWarn() {
  const [a] = BulkLib.gapRange($("gapMin").value, $("gapMax").value);
  $("gapWarn").textContent = a < BulkLib.SAFE_GAP ? `⚠ Pauses under ${BulkLib.SAFE_GAP / 60} minutes make a restriction by WhatsApp more likely.` : "";
}
$("gapMin").addEventListener("input", gapWarn);
$("saveBulk").addEventListener("click", async () => {
  const days = Math.max(0, Math.min(365, parseInt($("recentDays").value, 10) || 0));
  const { bulkSettings: cur } = await chrome.storage.local.get("bulkSettings");
  await chrome.storage.local.set({
    apiKey: $("apiKey").value.trim(),
    bulkSettings: { ...(cur || {}), senderName: $("senderName").value.trim() || BULK_DEFAULTS.senderName, testPhone: $("testPhone").value.trim(), recentDays: days,
      ...(([gapMin, gapMax]) => ({ gapMin, gapMax }))(BulkLib.gapRange($("gapMin").value, $("gapMax").value)) },
  });
  $("savedBulk").textContent = "Saved ✓";
  showBulk();
});
showBulk();

// ---------- Runs ----------
const MODE_NAMES = { check: "Check only", fill: "Fill, don't send", self: "Send to myself", live: "Live" };
const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function rowDetail(run, rr) {
  const lines = [];
  if (rr.text) lines.push("message:\n" + rr.text + "\n");
  for (const s of rr.steps || []) {
    lines.push(`+${((s.t - (rr.startedAt || run.startedAt)) / 1000).toFixed(1)}s  ${s.step}  ${s.data === undefined ? "" : JSON.stringify(s.data)}`);
  }
  return lines.join("\n");
}

function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function showRuns() {
  const runs = await listRuns();
  const { sentLog = {} } = await chrome.storage.local.get("sentLog");
  $("sentInfo").textContent = `${Object.keys(sentLog).length} numbers in sent history`;
  const list = $("runList");
  list.replaceChildren();
  if (!runs.length) list.textContent = "No runs yet.";
  for (const run of runs) {
    const d = document.createElement("details");
    d.className = "run";
    const counts = Object.entries(run.summary || {}).map(([k, v]) => `${k}: ${v}`).join(", ") || (run.endedAt ? "" : "unfinished (WhatsApp closed or reloaded?)");
    d.innerHTML = `<summary><b>${new Date(run.startedAt).toLocaleString()}</b> — ${MODE_NAMES[run.mode] || run.mode} — ${run.rows.length} rows — ${esc(counts)}${run.stoppedByUser ? " — stopped" : ""}</summary>
      <div class="row"><button class="small dl">Download JSON</button><button class="small cp">Copy JSON (no screenshots)</button></div>
      <pre class="meta"></pre><table><thead><tr><th>#</th><th>Name</th><th>Number</th><th>Street</th><th>Result</th></tr></thead><tbody></tbody></table>`;
    d.querySelector(".meta").textContent = JSON.stringify({ id: run.id, version: run.version, settings: run.settings, inputs: run.inputs,
      template: run.template, source: run.source, events: run.events, env: run.env,
      ai: (run.ai || []).map((a) => a && { purpose: a.purpose, model: a.servedModel || a.model, ms: a.ms, status: a.httpStatus, usage: a.usage, requestId: a.requestId, error: a.error }) }, null, 2);
    const tb = d.querySelector("tbody");
    for (const rr of run.rows) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${rr.i + 1}</td><td dir="auto">${esc(rr.firstName || rr.name)}</td><td dir="ltr">${esc(rr.number)}</td><td dir="auto">${esc(rr.street)}</td>
        <td><details><summary>${esc(rr.status)} — ${esc(rr.reason)}</summary><pre></pre>${rr.screenshot ? `<img src="${rr.screenshot}">` : ""}</details></td>`;
      tr.querySelector("pre").textContent = rowDetail(run, rr);
      tb.append(tr);
    }
    d.querySelector(".dl").addEventListener("click", () => download(`wa-sender-run-${run.id}.json`, JSON.stringify(run, null, 2)));
    d.querySelector(".cp").addEventListener("click", async (e) => {
      const lite = { ...run, rows: run.rows.map(({ screenshot, ...x }) => ({ ...x, hadScreenshot: !!screenshot })) };
      await navigator.clipboard.writeText(JSON.stringify(lite, null, 2));
      e.target.textContent = "Copied ✓";
    });
    list.append(d);
  }
}
$("refreshRuns").addEventListener("click", showRuns);
$("clearRuns").addEventListener("click", async () => {
  if (!confirm("Delete all run logs?")) return;
  await deleteRuns();
  showRuns();
});
$("clearSent").addEventListener("click", async () => {
  if (!confirm("Forget which numbers WA Sender Multi already messaged? Future runs will no longer skip them based on this history (WhatsApp's own chat history is still checked).")) return;
  await chrome.storage.local.remove("sentLog");
  showRuns();
});
showRuns();

// ---------- debug log ----------
DebugLog.init("settings");
async function showDebugInfo() {
  const log = await DebugLog.all();
  const errors = log.filter((e) => /error|failed|timeout|missing|gave-up/.test(e.event)).length;
  const starts = log.filter((e) => e.src === "background" && e.event === "start").length;
  $("debugInfo").textContent = log.length
    ? `${log.length} entries since ${new Date(log[0].t).toLocaleString()} · ${errors} problems · background started ${starts} times`
    : "empty";
}
$("saveDebug").addEventListener("click", async () => {
  $("debugInfo").textContent = "Saving…";
  try { const r = await DebugLog.save(); $("debugInfo").textContent = `Saved${r.path ? ": " + r.path : ""} (${r.entries} entries)`; }
  catch (e) { $("debugInfo").textContent = "Couldn't save: " + e.message; }
});
$("copyDebug").addEventListener("click", async () => {
  try { const r = await DebugLog.copy(); $("debugInfo").textContent = `Copied ${r.entries} entries. Paste them into a file or a message.`; }
  catch (e) { $("debugInfo").textContent = "Couldn't copy: " + e.message; }
});
$("clearDebug").addEventListener("click", async () => {
  if (!confirm("Clear the debug log?")) return;
  await DebugLog.clear();
  showDebugInfo();
});
showDebugInfo();
