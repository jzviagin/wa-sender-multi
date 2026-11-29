// Debug log: a step-by-step record of what the extension did, kept on this computer so a problem
// can be looked into after it happened. Each part writes its own list (background, panel, settings
// page), so they never overwrite each other's entries; the debug file puts them back in time order.
// The API key is never written here.
// `var`: this file may be injected again into the same page.
var DebugLog = (() => {
  const KEEP = 2000;          // entries per part
  const MAX_DATA = 3000;      // characters of detail per entry
  let src = "unknown", key = "debug:unknown", boot = "";
  let queue = [], timer = null, writing = Promise.resolve();

  // Call once per part: "background", "panel" or "settings". `boot` tells startups apart,
  // so the file shows when Safari shut the background down and started it again.
  function init(source) {
    src = source;
    key = "debug:" + source;
    boot = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    add("start", { boot, version: chrome.runtime.getManifest().version, userAgent: navigator.userAgent });
    const where = typeof window !== "undefined" ? window : self;
    where.addEventListener("error", (e) => add("error", { message: e.message, at: `${e.filename}:${e.lineno}:${e.colno}`, stack: e.error && e.error.stack }, true));
    where.addEventListener("unhandledrejection", (e) => add("error", { message: "unhandled promise rejection: " + text(e.reason), stack: e.reason && e.reason.stack }, true));
  }

  function text(v) {
    if (v instanceof Error) return v.message;
    try { return typeof v === "string" ? v : JSON.stringify(v); } catch { return String(v); }
  }
  function clip(data) {
    if (data === undefined) return undefined;
    let s;
    try { s = JSON.stringify(data, (k, v) => (k === "apiKey" || k === "x-api-key" ? "[hidden]" : k === "data" && typeof v === "string" && v.length > 200 ? `[${v.length} chars]` : v)); }
    catch (e) { return "[can't record: " + e.message + "]"; }
    return s && s.length > MAX_DATA ? s.slice(0, MAX_DATA) + "…[cut]" : s && JSON.parse(s);
  }

  // `now`: write at once (errors), so it isn't lost if the page or background stops right after.
  function add(event, data, now = false) {
    queue.push({ t: Date.now(), src, boot, event, ...(data !== undefined ? { data: clip(data) } : {}) });
    if (now) flush();
    else if (!timer) timer = setTimeout(flush, 700);
  }
  function flush() {
    clearTimeout(timer); timer = null;
    const batch = queue; queue = [];
    if (!batch.length) return writing;
    writing = writing.then(async () => {
      const list = ((await chrome.storage.local.get(key))[key] || []).concat(batch);
      await chrome.storage.local.set({ [key]: list.slice(-KEEP) });
    }).catch(() => {});
    return writing;
  }

  async function all() {
    await flush();
    const got = await chrome.storage.local.get(null);
    return Object.keys(got).filter((k) => k.startsWith("debug:")).flatMap((k) => got[k]).sort((a, b) => a.t - b.t);
  }
  async function clear() {
    const got = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(Object.keys(got).filter((k) => k.startsWith("debug:") || k.startsWith("aiJob:")));
  }

  // Everything needed to look into a problem, in one file: the log, the latest runs, the settings
  // (without the API key) and leftover Claude results.
  async function bundle() {
    const got = await chrome.storage.local.get(null);
    const { apiKey, ...rest } = got;
    const runs = (got.runIndex || []).slice(0, 5).map((id) => got["run:" + id]).filter(Boolean);
    const leftovers = Object.keys(rest).filter((k) => k.startsWith("aiJob:")).map((k) => ({ key: k, ...rest[k] }));
    return {
      exportedAt: new Date().toISOString(),
      version: chrome.runtime.getManifest().version,
      userAgent: navigator.userAgent,
      apiKeySet: !!apiKey,
      settings: { config: rest.config, bulkSettings: rest.bulkSettings },
      log: await all(),
      runs,
      unclaimedClaudeResults: leftovers,
    };
  }
  const isSafari = () => /Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg\//.test(navigator.userAgent);
  const fileName = (b) => `wa-sender-multi-debug-${b.exportedAt.slice(0, 19).replace(/[T:]/g, "-")}.json`;

  // Safari (and its web apps) can't download a file from the extension, so the Safari app's
  // native side writes it into Downloads (see SafariWebExtensionHandler.swift), in parts.
  // The parts go into "<name>.partial", which becomes <name> only after the last part, so a save that
  // stops halfway never leaves a cut-off file behind. One save at a time: two saves writing the same
  // file in turns is what cut the file off before.
  let nativeQueue = Promise.resolve();
  function writeNative(name, text) {
    const PART = 200000;
    const job = nativeQueue.then(async () => {
      let path = null;
      for (let i = 0; i === 0 || i < text.length; i += PART) {
        const r = await withTimeout(chrome.runtime.sendNativeMessage("application.id",
          { cmd: "writeDebugFile", name, text: text.slice(i, i + PART), first: i === 0, last: i + PART >= text.length }), 20000, "the WA Sender app didn't answer");
        if (!r || !r.ok) throw new Error((r && r.error) || "no answer from the WA Sender app");
        path = r.path;
      }
      return path;
    });
    nativeQueue = job.catch(() => {});
    return job;
  }
  const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(what)), ms))]);

  // Saves the debug file to Downloads. Returns {path?, entries, runs}.
  // `latest`: overwrite one fixed file, "wa-sender-multi-debug-latest.json" (the automatic saves).
  async function save({ latest = false, reason } = {}) {
    if (isSafari() && typeof chrome.runtime.sendNativeMessage !== "function") {
      // A content script can't reach the native side: the background writes the file.
      const r = await withTimeout(chrome.runtime.sendMessage({ type: "saveDebugFile", latest, reason }), 30000,
        "the extension's background didn't answer. Use Copy instead and paste it.");
      if (!r || !r.ok) throw new Error((r && r.error) || "the extension's background didn't answer");
      return r;
    }
    const b = await bundle();
    b.savedBecause = reason || "Save debug file clicked";
    const text = JSON.stringify(b, null, 2);
    const info = { ok: true, entries: b.log.length, runs: b.runs.length };
    if (isSafari()) return { ...info, path: await writeNative(latest ? "wa-sender-multi-debug-latest.json" : fileName(b), text) };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = fileName(b);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return { ...info, path: "Downloads/" + fileName(b) };
  }
  // Fallback when nothing else works: the same file on the clipboard (call it from a click).
  async function copy() {
    const b = await bundle();
    await navigator.clipboard.writeText(JSON.stringify(b));
    return { ok: true, entries: b.log.length, runs: b.runs.length };
  }

  // Safari only (a silent write; in Chrome it would be a download each time): keeps
  // "wa-sender-multi-debug-latest.json" in Downloads up to date, at most every 20s.
  let autoTimer = null, autoLast = 0, autoReason = "";
  function autoSave(reason) {
    if (!isSafari()) return;
    autoReason = autoReason ? autoReason + "; " + reason : reason;
    if (autoTimer) return;
    autoTimer = setTimeout(async () => {
      const why = autoReason; autoReason = ""; autoLast = Date.now();
      try { await save({ latest: true, reason: why }); } catch (e) { add("autosave-failed", { message: e.message }); }
      autoTimer = null;
    }, Math.max(1500, 20000 - (Date.now() - autoLast)));
  }

  return { init, add, flush, all, clear, bundle, save, copy, autoSave, text };
})();

if (typeof module !== "undefined") module.exports = DebugLog;
