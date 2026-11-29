// Message and fields, stored in Chrome sync storage (edited on the settings page).
var DEFAULT_CONFIG = { // var: the file may be injected again into the same page
  message: "אהלן {שם הלקוח},\nזה קובי זיו, מקווה שהכל טוב אצלך :)\nהדירה ב{רחוב} מתפנה להשכרה בחודשים הקרובים?",
  params: ["שם הלקוח", "רחוב"],
};

async function getConfig() {
  const { config } = await chrome.storage.sync.get("config");
  if (config && typeof config.message === "string" && Array.isArray(config.params)) return config;
  return DEFAULT_CONFIG;
}

function setConfig(config) {
  return chrome.storage.sync.set({ config });
}

// {names} the message uses that aren't fields.
function unknownPlaceholders(config) {
  return [...config.message.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]).filter((n) => !config.params.includes(n));
}

// ---------- Bulk sending ----------
// Kept in local storage (not synced): the API key and run logs stay on this computer.
var BULK_DEFAULTS = { senderName: "קובי זיו", testPhone: "", recentDays: 30, gapMin: 120, gapMax: 240 };

async function getBulkSettings() {
  const { bulkSettings } = await chrome.storage.local.get("bulkSettings");
  return { ...BULK_DEFAULTS, ...(bulkSettings || {}) };
}

// Run logs: each run under "run:<id>", newest-first ids in "runIndex", last 20 kept.
var RUNS_KEPT = 20;

async function saveRun(run) {
  const { runIndex = [] } = await chrome.storage.local.get("runIndex");
  const index = [run.id, ...runIndex.filter((id) => id !== run.id)];
  const dropped = index.slice(RUNS_KEPT);
  await chrome.storage.local.set({ ["run:" + run.id]: run, runIndex: index.slice(0, RUNS_KEPT) });
  if (dropped.length) await chrome.storage.local.remove(dropped.map((id) => "run:" + id));
}

async function listRuns() {
  const { runIndex = [] } = await chrome.storage.local.get("runIndex");
  const keys = runIndex.map((id) => "run:" + id);
  const all = keys.length ? await chrome.storage.local.get(keys) : {};
  return keys.map((k) => all[k]).filter(Boolean);
}

async function deleteRuns() {
  const { runIndex = [] } = await chrome.storage.local.get("runIndex");
  await chrome.storage.local.remove([...runIndex.map((id) => "run:" + id), "runIndex"]);
}
