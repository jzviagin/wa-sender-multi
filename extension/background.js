// Toolbar icon / keyboard shortcut: toggle the panel in the WhatsApp window.
// Also opens chats on request from the panel (the page-side code is in page.js).
const WA_URL = "https://web.whatsapp.com/";
const PAGE_FILES = ["config.js", "phone.js", "bulklib.js", "debuglog.js", "wa.js", "bulk.js", "content.js"];
importScripts("debuglog.js", "ai.js", "page.js");
DebugLog.init("background"); // each startup is logged, so the debug file shows when the background was restarted

async function togglePanel(tab) {
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "toggle" });
  } catch {
    // Page was open before the extension was installed/reloaded: inject now.
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: PAGE_FILES });
    await chrome.tabs.sendMessage(tab.id, { type: "toggle" });
  }
}

async function handleClick(tab) {
  if (tab && tab.url && tab.url.startsWith(WA_URL)) return togglePanel(tab);
  // Clicked somewhere else: jump to the open WhatsApp window instead.
  const [wa] = await chrome.tabs.query({ url: WA_URL + "*" });
  if (!wa) return chrome.tabs.create({ url: WA_URL });
  await chrome.windows.update(wa.windowId, { focused: true });
  await chrome.tabs.update(wa.id, { active: true });
  return togglePanel(wa);
}

chrome.action.onClicked.addListener(handleClick);
self.handleClick = handleClick; // for tests

// After install/update, swap the panel in open WhatsApp tabs for the new
// version (the old copy is cut off from the extension and can't work).
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: WA_URL + "*" });
  for (const tab of tabs) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: PAGE_FILES }).catch(() => {});
  }
});

// Keeps the computer from idle-sleeping during a run (Chrome only: Safari has no chrome.power).
// Released when the run ends, or if its WhatsApp tab closes or reloads.
let keepAwakeTab = null;
function keepAwake(on, tabId) {
  if (!chrome.power) return { ok: false, error: "not supported in this browser" };
  if (on) { chrome.power.requestKeepAwake("system"); keepAwakeTab = tabId; }
  else { chrome.power.releaseKeepAwake(); keepAwakeTab = null; }
  return { ok: true };
}
chrome.tabs.onRemoved.addListener((tabId) => { if (tabId === keepAwakeTab) keepAwake(false); });
chrome.tabs.onUpdated.addListener((tabId, info) => { if (tabId === keepAwakeTab && info.status === "loading") keepAwake(false); });

// The useful part of a request or answer for the debug log: no screenshots, no long texts.
function summarize(v) {
  if (!v || typeof v !== "object") return { value: v };
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === "type" || k === "reqId") continue;
    if (k === "data" || k === "dataUrl") out[k] = typeof x === "string" ? `[${x.length} chars]` : typeof x;
    else if (k === "meta" && x) { const { rawText, ...m } = x; out.meta = m; }
    else if (k === "result" && x && typeof x === "object") out.result = Object.fromEntries(Object.entries(x).map(([a, b]) => [a, Array.isArray(b) ? `[${b.length} items]` : b]));
    else out[k] = typeof x === "string" && x.length > 300 ? x.slice(0, 300) + "…" : x;
  }
  return out;
}

function runInPage(sender, func, args) {
  return chrome.scripting
    .executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId] }, world: "MAIN", func, args })
    // Older Safari returns the value itself instead of [{ result }].
    .then((res) => (Array.isArray(res) ? res[0].result : res));
}

// Claude calls take up to a minute or more. Safari may shut the background down in that time, and
// an answer held open over sendMessage is then lost. So a call with a jobId is answered at once,
// and its result is written to storage ("aiJob:<id>") when it's ready; the panel keeps asking
// "jobStatus" meanwhile, which also keeps the background awake, and starts over if the job is gone.
const AI_WORK = { extractRows, generateTemplate, generateVariants, translateNames };
const aiJobs = new Set();
function startAiJob(msg) {
  const key = "aiJob:" + msg.jobId;
  aiJobs.add(msg.jobId);
  const t0 = Date.now();
  DebugLog.add("ai-job-start", { jobId: msg.jobId, type: msg.type, running: aiJobs.size });
  Promise.resolve()
    .then(() => AI_WORK[msg.type](msg))
    .catch((e) => ({ ok: false, error: e && e.message ? e.message : String(e), stack: e && e.stack }))
    .then(async (res) => {
      const { rawText, ...meta } = res.meta || {};
      DebugLog.add("ai-job-done", { jobId: msg.jobId, type: msg.type, ms: Date.now() - t0, ok: res.ok, error: res.error, meta,
        rawText: res.ok ? undefined : rawText && rawText.slice(0, 1500) }, true);
      await chrome.storage.local.set({ [key]: { ...res, finishedAt: Date.now() } });
      DebugLog.add("ai-job-saved", { jobId: msg.jobId });
    })
    .catch((e) => DebugLog.add("ai-job-error", { jobId: msg.jobId, message: e.message, stack: e.stack }, true))
    .finally(() => aiJobs.delete(msg.jobId));
  return { ok: true, started: true };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (self.__testSilent) return; // tests: act like a background Safari has cut the page off from
  if (msg.type === "ping") return void sendResponse({ ok: true });
  if (msg.type === "openSettings") return void chrome.runtime.openOptionsPage();
  let work;
  if (AI_WORK[msg.type] && msg.jobId) work = Promise.resolve(startAiJob(msg));
  else if (AI_WORK[msg.type]) work = AI_WORK[msg.type](msg);
  else if (msg.type === "saveDebugFile") work = DebugLog.save({ latest: msg.latest, reason: msg.reason });
  else if (msg.type === "jobStatus") work = Promise.resolve({ ok: true, running: aiJobs.has(msg.jobId) });
  else if (!sender.tab) return;
  else if (msg.type === "openChat") work = runInPage(sender, openChatInPage, [msg.digits]);
  else if (msg.type === "inspectNumber") work = runInPage(sender, inspectNumberInPage, [msg.digits, msg.days, msg.lookup !== false]);
  else if (msg.type === "verifySent") work = runInPage(sender, verifySentInPage, [msg.text, msg.since, msg.chatId || null, msg.digits || null, msg.exclude || null]);
  else if (msg.type === "sendDirect") work = runInPage(sender, sendDirectInPage, [msg.digits, msg.text]);
  // Puts page.js into the WhatsApp page so the panel can call it directly (see page.js).
  else if (msg.type === "installBridge") work = chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId] }, world: "MAIN", files: ["page.js"] }).then(() => ({ ok: true }));
  else if (msg.type === "keepAwake") work = Promise.resolve(keepAwake(msg.on, sender.tab.id));
  // Pauses for a hidden WhatsApp window: the browser holds back the page's own timers, not this answer.
  else if (msg.type === "sleep") work = new Promise((r) => setTimeout(() => r({ ok: true }), Math.min(15000, Math.max(0, msg.ms | 0))));
  else if (msg.type === "capture") {
    // Needs the WhatsApp tab to be the visible one, and activeTab (granted by the toolbar icon / shortcut).
    work = chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: "jpeg", quality: 45 }).then((dataUrl) => ({ ok: true, dataUrl }));
  } else return;
  // Every request and its answer go into the debug log, except the frequent, uneventful ones.
  const t0 = Date.now();
  const quiet = msg.type === "sleep" || msg.type === "jobStatus";
  if (!quiet) DebugLog.add("request", { type: msg.type, id: msg.reqId, tab: sender.tab && sender.tab.id, ...summarize(msg) });
  work.then((res) => {
    const ms = Date.now() - t0;
    if (!quiet || ms > (msg.ms || 0) + 3000) DebugLog.add("answer", { type: msg.type, id: msg.reqId, ms, ...summarize(res) });
    sendResponse(res);
  }, (e) => {
    DebugLog.add("answer-error", { type: msg.type, id: msg.reqId, ms: Date.now() - t0, message: e.message, stack: e.stack }, true);
    sendResponse({ ok: false, error: e.message });
  });
  return true; // async response
});
