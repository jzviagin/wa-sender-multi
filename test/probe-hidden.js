// What WhatsApp's New chat panel shows while the tab is in the background. Sends nothing.
//   node probe-hidden.js +972547691625
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path"), os = require("os");
const PROFILE = path.join(os.homedir(), ".wa-sender-multi-test", "profile");
const PORT = 9300 + Math.floor(Math.random() * 600);
const number = (process.argv[2] || "").replace(/[^\d+]/g, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const http = (u, m = "GET") => fetch(`http://127.0.0.1:${PORT}${u}`, { method: m }).then((r) => r.text()).then((t) => { try { return JSON.parse(t); } catch { return t; } });
(async () => {
  const proc = spawn(chromium.executablePath(), [`--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check", ...require("./quit-browser").SAME_STORAGE, "--window-size=1280,900", "https://web.whatsapp.com/"], { stdio: "ignore" });
  let target; for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = ((await http("/json/list").catch(() => [])) || []).find((t) => t.type === "page" && t.url.includes("whatsapp")); }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0; const wait = {}; ws.onmessage = (m) => { const d = JSON.parse(m.data); if (wait[d.id]) wait[d.id](d.result); };
  const ev = async (expr) => { const r = await new Promise((res) => { wait[++id] = res; ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: expr, awaitPromise: true, returnByValue: true } })); }); return r && r.result && r.result.value; };
  for (let i = 0; i < 60 && !(await ev(`!!document.querySelector("#side")`)); i++) await sleep(1000);
  await sleep(4000);
  const snap = `(() => {
    const box = window.__box; if (!box) return "no box";
    let p = box; const s = document.querySelector('#side input[aria-label="Search or start a new chat"]');
    while (p.parentElement && p.parentElement !== document.body && !(s && p.parentElement.contains(s)) && !p.parentElement.querySelector("#pane-side")) p = p.parentElement;
    const rows = [...p.querySelectorAll('[role="listitem"], [role="row"], [role="option"]')];
    return { vis: document.visibilityState, boxValue: box.value, rows: rows.length, rowTexts: rows.slice(0, 4).map((r) => r.innerText.trim().slice(0, 40)), rowTextContent: rows.slice(0, 4).map((r) => r.textContent.trim().slice(0, 60)), rowHtml: rows.slice(0, 1).map((r) => r.innerHTML.length + ":" + r.innerHTML.replace(/class="[^"]*"/g, "").slice(0, 400)), spans: rows.slice(0, 1).map((r) => [...r.querySelectorAll("span")].filter((x) => !x.children.length && x.textContent.trim()).map((x) => { const b = x.getBoundingClientRect(); return x.textContent.slice(0, 20) + "@" + Math.round(b.width) + "x" + Math.round(b.height) + " vis:" + getComputedStyle(x).visibility; })), rowSizes: rows.slice(0, 4).map((r) => { const b = r.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; }), panelText: p.innerText.replace(/\\s+/g, " ").slice(0, 300) };
  })()`;
  const t = await http("/json/new?about:blank", "PUT"); await http("/json/activate/" + t.id); await sleep(1500);
  console.log("visibility:", await ev("document.visibilityState"));
  console.log("open:", await ev(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const btn = document.querySelector('button[aria-label="New chat"]');
    const before = new Set(document.querySelectorAll("input"));
    for (const t of ["mousedown", "mouseup", "click"]) btn.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
    let box = null; for (let i = 0; i < 40 && !box; i++) { await sleep(100); box = [...document.querySelectorAll("input")].find((el) => !before.has(el)); }
    if (!box) return "no drawer box";
    window.__box = box; box.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(box, ${JSON.stringify(number)});
    box.dispatchEvent(new Event("input", { bubbles: true }));
    return "typed";
  })()`));
  for (const s of [2, 5]) { await sleep(s === 2 ? 2000 : (s - [2, 5, 10, 20][[2, 5, 10, 20].indexOf(s) - 1]) * 1000); console.log(`hidden +${s}s:`, JSON.stringify(await ev(snap)).replace(/\+?972\d{9}/g, "<num>")); }
  await http("/json/activate/" + target.id); await sleep(1500);
  console.log("shown again:", JSON.stringify(await ev(snap)).replace(/\+?972\d{9}/g, "<num>"));
  await ev(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await require("./quit-browser")(PORT, proc);
})().catch((e) => { console.error(e); process.exit(1); });
