// WhatsApp Web automation shared by the single-chat panel and bulk sending.
// `var`: this file may be injected again into the same page.
var WA = (() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const digitsOf = (s) => (s || "").replace(/\D/g, "");
  const ourHost = () => document.getElementById("wa-sender-multi-host");
  // Text of a part of WhatsApp's page. In a background tab innerText of the New chat results comes back
  // empty although they're there (real WhatsApp, Chrome, Nov 25 2026), so then textContent is used
  // (which has no line breaks: compare with sameText).
  const textOf = (el) => (el ? (el.innerText || "").trim() || (el.textContent || "").trim() : "");
  const squash = (s) => String(s || "").replace(/\s+/g, "");
  const sameText = (a, b) => squash(a) === squash(b);

  // Timed on the clock, not by counting steps: timers run late in background windows.
  async function waitFor(fn, timeout = 4000, step = 100) {
    const until = Date.now() + timeout;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() >= until) return null;
      await sleep(step);
    }
  }

  function realClick(el) {
    for (const type of ["mousedown", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
  }

  // A whole mouse click on what's shown (the result's text), with the pointer position: WhatsApp
  // opens a search result for this, but ignores bare mouse events on the row's button part
  // (checked on real WhatsApp, Nov 25 2026: 3 of 3 vs 0 of 3).
  function mouseClick(el) {
    // Never a button inside the result (a number that isn't a contact has "Add to contacts").
    const text = [...el.querySelectorAll("span")].find((s) => !s.children.length && textOf(s) && visible(s) && !s.closest("button")) || el;
    const b = text.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2, button: 0, detail: 1 };
    const ptr = { pointerId: 1, pointerType: "mouse", isPrimary: true };
    text.dispatchEvent(new PointerEvent("pointerdown", { ...at, ...ptr, buttons: 1 }));
    text.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
    text.dispatchEvent(new PointerEvent("pointerup", { ...at, ...ptr, buttons: 0 }));
    text.dispatchEvent(new MouseEvent("mouseup", { ...at, buttons: 0 }));
    text.dispatchEvent(new MouseEvent("click", { ...at, buttons: 0 }));
  }
  // Keyboard way to the same thing: select the result and press Enter (also honoured, 3 of 3).
  function pressEnterOn(el) {
    const target = el.matches('[role="button"]') ? el : el.querySelector('[role="button"]') || el;
    target.focus();
    for (const type of ["keydown", "keyup"]) target.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  }

  const isEditable = (el) => el && (el.isContentEditable || el.tagName === "INPUT");
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const notOurs = (el) => { const h = ourHost(); return el && el !== h && !(h && h.contains(el)) && !el.closest("#main"); };

  function findNewChatButton() {
    const selectors = ['[data-icon="new-chat-outline"]', '[data-icon*="new-chat"]', '[data-icon*="chat-plus"]',
      '[aria-label="New chat"]', '[title="New chat"]', '[aria-label="צ\'אט חדש"]', '[title="צ\'אט חדש"]'];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (visible(el) && notOurs(el)) return el.closest('button, [role="button"]') || el;
      }
    }
    return null;
  }

  // The chat list's own search box ("Search or start a new chat").
  function findSearchBox() {
    const editable = 'input:not([type]), input[type="text"], input[type="search"], [contenteditable="true"]';
    const candidates = [
      ...document.querySelectorAll('[aria-label*="Search" i], [placeholder*="Search" i], [aria-label*="חיפוש"], [placeholder*="חיפוש"]'),
      ...document.querySelectorAll("#side input, #side [contenteditable='true']"),
    ];
    for (const el of candidates) {
      if (el.matches(editable) && visible(el) && notOurs(el)) return el;
    }
    return null;
  }

  function typeInto(el, text) {
    el.focus();
    if (el.tagName === "INPUT") {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(el, text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      document.execCommand("selectAll");
      document.execCommand("insertText", false, text);
    }
  }

  // Open the chat through WhatsApp Web's own code (runs in the page via background.js).
  async function openChatDirect(digits) {
    const before = document.querySelector("#main");
    const res = await chrome.runtime.sendMessage({ type: "openChat", digits });
    if (!res || !res.ok) return (res && res.error) || "no response";
    const key = digits.slice(-8);
    const opened = await waitFor(() => {
      const main = document.querySelector("#main");
      if (!main || !main.querySelector('footer [contenteditable="true"]')) return null;
      const header = main.querySelector("header");
      // res.verified: WhatsApp itself confirmed this chat is now the active one.
      return res.verified || main !== before || digitsOf(header && header.textContent).includes(key);
    }, 4000);
    return opened ? true : "chat did not open";
  }

  function clearInto(el) {
    el.focus();
    if (el.tagName === "INPUT") typeInto(el, "");
    else { document.execCommand("selectAll"); document.execCommand("delete"); }
  }

  // Search results, in order: chat and contact rows only. Section titles ("Chats", "Contacts") are
  // skipped, and so is everything from "Messages" on (messages that merely mention the number).
  // {exact}: a row showing the number itself; {top}: the first result (a saved contact shows its name).
  // A number that's on WhatsApp but not a contact is a bare cell, not inside a list item (Nov 26 2026:
  // missing it made every owner look "not on WhatsApp"); a saved contact is still a list item.
  const MESSAGES_TITLE = /^(messages|הודעות)$/i;
  const RESULT = '[role="listitem"], [role="row"], [role="option"], [data-testid="cell-frame-container"]';
  function findResults(key, exclude, scope = document) {
    const h = ourHost();
    let exact = null, top = null;
    const all = [];
    for (const r of scope.querySelectorAll(RESULT)) {
      if (r.contains(exclude) || r.closest("#main") || (h && h.contains(r)) || !visible(r)) continue;
      if (r.parentElement && r.parentElement.closest(RESULT)) continue;
      const text = textOf(r);
      if (MESSAGES_TITLE.test(text)) break;
      const isTitle = !r.querySelector('[role="gridcell"], [role="button"], img, [tabindex]') && text.split("\n").length === 1 && text.length < 40;
      if (isTitle || !text) continue;
      if (!exact && digitsOf(r.textContent).includes(key)) exact = r;
      if (!top) top = r;
      all.push(r);
    }
    return exact || top ? { exact, top, all } : null;
  }
  const findResultRow = (key, exclude) => { const f = findResults(key, exclude); return f && f.exact; };

  async function clickRowAndWait(row, key, before) {
    realClick(row.querySelector('[role="button"], [tabindex]') || row);
    return waitFor(() => {
      const main = document.querySelector("#main");
      if (!main || !main.querySelector('footer [contenteditable="true"]')) return null;
      const header = main.querySelector("header");
      return main !== before || digitsOf(header && header.textContent).includes(key);
    }, 4000);
  }

  // The way a person does it: look for an existing chat in the chat list's search box; if there's
  // none, press + (New chat), type the number in its search box and click the result.
  // log(step, data) records which way it went.
  async function openChatInPlace(digits, log = () => {}, whichChat = null) {
    const key = digits.slice(-8); // matches "+972 50-123-4567", "050-1234567", etc.
    const before = document.querySelector("#main");

    // 1. An existing chat, from the chat list's own search box.
    const search = findSearchBox();
    // Without the number in the row (a saved contact), only WhatsApp itself can confirm the chat.
    const pick = (f) => f && (f.exact || (whichChat ? f.top : null));
    const confirm = async () => {
      if (!whichChat) return { right: true, how: "number in the result" };
      const w = await whichChat().catch((e) => ({ known: false, error: e.message }));
      return w.known ? { right: w.right, how: "WhatsApp", chat: w.id } : { right: false, how: "couldn't ask WhatsApp", error: w.error };
    };
    if (search) {
      typeInto(search, "+" + digits);
      await sleep(1200); // until then the list may still show the usual chats, not the search results
      const found = await waitFor(() => findResults(key, search), 2000);
      const row = pick(found);
      if (row) {
        let opened = await clickRowAndWait(row, key, before);
        // A contact's chat shows its name, not the number, so it can look unchanged: ask WhatsApp.
        if (!opened && whichChat && (await confirm()).right) opened = "confirmed";
        const c = opened ? await confirm() : null;
        log("open:existing-chat", { ok: !!(opened && c.right), byNumber: row === (found && found.exact), opened: !!opened, confirm: c });
        clearInto(search);
        if (opened && c.right) return true;
        // Not this number (or no way to be sure): nothing is typed, and + New chat is tried instead.
      } else {
        log("open:existing-chat", { found: false });
        clearInto(search);
      }
    } else log("open:existing-chat", { error: "chat list search box not found" });

    // 2. No chat yet: + (New chat) → its search box → the number.
    const btn = findNewChatButton();
    if (!btn) return "no existing chat, and the New chat (+) button wasn't found";
    // The drawer's search box: a new visible text box (it may or may not get the focus).
    const editables = () => [...document.querySelectorAll('input:not([type]), input[type="text"], input[type="search"], [contenteditable="true"]')]
      .filter((el) => visible(el) && notOurs(el));
    const old = new Set(editables());
    const drawerBox = () => {
      const a = document.activeElement;
      if (isEditable(a) && notOurs(a) && a !== search && !old.has(a)) return a;
      return editables().find((el) => !old.has(el)) ||
        editables().find((el) => el !== search && /name or number|שם או מספר|search name|חיפוש שם/i.test(
          (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("placeholder") || "") + " " + (el.getAttribute("title") || ""))) || null;
    };
    realClick(btn);
    let box = await waitFor(drawerBox, 2500);
    if (!box) {
      // Some builds of WhatsApp react to pointer events, not mouse events.
      for (const type of ["pointerdown", "pointerup"]) btn.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, view: window }));
      btn.click();
      box = await waitFor(drawerBox, 3000);
    }
    if (!box) {
      const a = document.activeElement;
      log("open:new-chat", { error: "drawer search box not found",
        button: { tag: btn.tagName, aria: btn.getAttribute("aria-label"), title: btn.getAttribute("title"), icon: btn.querySelector("[data-icon]")?.getAttribute("data-icon") || btn.getAttribute("data-icon") },
        active: a && { tag: a.tagName, aria: a.getAttribute("aria-label"), placeholder: a.getAttribute("placeholder"), editable: isEditable(a) },
        editables: editables().map((el) => ({ tag: el.tagName, aria: el.getAttribute("aria-label"), placeholder: el.getAttribute("placeholder"), isMainSearch: el === search })).slice(0, 8) });
      return "the New chat search box didn't open";
    }
    typeInto(box, "+" + digits);
    // WhatsApp looks the number up on its server here, so give it longer.
    // A number in the contacts shows by name; a new one by its number, after a lookup.
    // A name may show before the lookup finishes, so wait a little for the number row to show too.
    let found = await waitFor(() => { const f = findResults(key, box); return f && f.exact ? f : null; }, 8000) || findResults(key, box);
    const row = pick(found);
    if (!row) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      log("open:new-chat", { found: false });
      return "number not found in search results";
    }
    let opened = await clickRowAndWait(row, key, before);
    if (!opened && whichChat && (await confirm()).right) opened = "confirmed";
    const c = opened ? await confirm() : null;
    log("open:new-chat", { ok: !!(opened && c.right), byNumber: row === found.exact, opened: !!opened, confirm: c });
    if (!opened) return "chat did not open after clicking the result";
    return c.right ? true : "the search opened a different chat (" + (c.error || "not this number") + "): nothing typed";
  }

  // UI only, the way a person does it (no WhatsApp code is called):
  //   1. click + (New chat)  2. type the number in its search box  3. wait for the results
  //   4. no result → {noResult}   5. click the result → the chat opens.
  // Picks the row showing the number; a saved contact shows its name instead, so a single result
  // without the number is taken too, but never one of several.
  // Returns {ok: true} | {noResult: true} | {error}.
  const NO_RESULT = /no (results|contacts|chats)|not found|לא נמצא|אין תוצאות/i;
  const MENU_ROW = /^(new (group|contact|community)|קבוצה חדשה|איש קשר חדש|קהילה חדשה)$/i;
  // WhatsApp popups. While one is open WhatsApp ignores + (Nov 26 2026, Safari: "Get notifications for
  // WhatsApp … Continue / Not now" made two owners fail). Only that prompt is closed, with its own "Not
  // now"; nothing else is ever clicked in a popup (a restriction notice, for one, stops the run).
  const popups = () => [...document.querySelectorAll('[role="dialog"], [data-animate-modal-popup]')]
    .filter((d) => notOurs(d) && shown(d) && !(d.parentElement && d.parentElement.closest('[role="dialog"], [data-animate-modal-popup]')));
  // A popup's outer wrapper can have no size of its own: it's on screen if its box or a button is.
  const shown = (d) => visible(d) || [...d.querySelectorAll('[role="dialog"], button, [role="button"]')].some(visible);
  const NOTIFY_PROMPT = /notifications|התראות/i;
  const NOT_NOW = /^(not now|לא עכשיו)$/i;
  async function clearPopups(log) {
    for (let i = 0; i < 3; i++) {
      const d = popups()[0];
      if (!d) return null;
      const text = textOf(d).replace(/\s+/g, " ").slice(0, 160);
      const notNow = NOTIFY_PROMPT.test(text) && !/restrict|מוגבל|הגבלה/i.test(text) &&
        [...d.querySelectorAll('button, [role="button"]')].find((b) => NOT_NOW.test(textOf(b)));
      if (!notNow) { log("ui:popup", { text, closed: false }); return text; }
      mouseClick(notNow);
      const gone = await waitFor(() => !document.body.contains(d) || !shown(d), 2000);
      if (!gone) notNow.click();
      const closed = !!(gone || await waitFor(() => !document.body.contains(d) || !shown(d), 2000));
      log("ui:popup", { text, closed, pressed: textOf(notNow) });
      if (!closed) return text;
    }
    return popups()[0] ? textOf(popups()[0]).slice(0, 160) : null;
  }

  async function openViaNewChat(digits, log = () => {}, { resultWaitMs = 8000 } = {}) {
    const key = digits.slice(-8);
    const before = document.querySelector("#main");
    const blocking = await clearPopups(log);
    if (blocking) return { error: `a WhatsApp popup is open and blocks New chat: "${blocking}"` };
    const btn = findNewChatButton();
    if (!btn) return { error: "the New chat (+) button wasn't found" };
    const search = findSearchBox();
    const editables = () => [...document.querySelectorAll('input:not([type]), input[type="text"], input[type="search"], [contenteditable="true"]')]
      .filter((el) => visible(el) && notOurs(el));
    const old = new Set(editables());
    const drawerBox = () => {
      const a = document.activeElement;
      if (isEditable(a) && notOurs(a) && a !== search && !old.has(a)) return a;
      return editables().find((el) => !old.has(el)) ||
        editables().find((el) => el !== search && /name or number|שם או מספר|search name|חיפוש שם/i.test(
          (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("placeholder") || "") + " " + (el.getAttribute("title") || ""))) || null;
    };
    // 1. + (New chat)
    realClick(btn);
    const box = await waitFor(drawerBox, 4000);
    if (!box) {
      const popup = popups()[0];
      log("ui:new-chat", { error: "its search box didn't open", popup: popup ? textOf(popup).slice(0, 160) : undefined, hidden: document.hidden });
      return { error: "the New chat search box didn't open" + (popup ? `: a WhatsApp popup is open ("${textOf(popup).replace(/\s+/g, " ").slice(0, 80)}")` : "") };
    }
    // 2. the number
    typeInto(box, "+" + digits);
    log("ui:typed", { number: "+" + digits });
    // Only rows inside the New chat panel: the chat list behind it is still on the page (Nov 2026,
    // it was read as 12 "results" when there was one). The panel is the largest block around the box
    // that doesn't hold the chat list or its search box.
    const panel = (() => {
      let p = box;
      while (p.parentElement && p.parentElement !== document.body) {
        const up = p.parentElement;
        if ((search && up.contains(search)) || up.querySelector("#pane-side")) break;
        p = up;
      }
      return p;
    })();
    // 3. the results: WhatsApp looks a new number up on its server, so this can take a few seconds.
    const area = () => panel;
    const close = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
    const candidates = () => {
      const f = findResults(key, box, panel);
      if (!f) return null;
      const rows = f.all.filter((r) => !MENU_ROW.test(textOf(r).split("\n")[0]));
      return rows.length ? { exact: f.exact, rows } : null;
    };
    await sleep(1000);
    const seen = await waitFor(() => {
      const c = candidates();
      if (c && c.exact) return c;
      if (NO_RESULT.test(textOf(area()))) return "none";
      return null;
    }, resultWaitMs) || candidates();
    // 4. nothing found
    if (!seen || seen === "none") {
      log("ui:results", { found: false, said: seen === "none" ? (textOf(area()).match(NO_RESULT) || [""])[0] : "nothing came up",
        panel: seen === "none" ? undefined : textOf(area()).replace(/\s+/g, " ").slice(0, 200) });
      close();
      return { noResult: true };
    }
    const row = seen.exact || (seen.rows.length === 1 ? seen.rows[0] : null);
    log("ui:results", { found: true, rows: seen.rows.length, byNumber: !!seen.exact, texts: seen.rows.slice(0, 5).map((r) => textOf(r).split("\n")[0].slice(0, 40)) });
    if (!row) { close(); return { error: `${seen.rows.length} results and none shows this number, so none was clicked` }; }
    // 5. click it
    // Opened: the New chat panel has closed and a chat with a message box is on screen.
    const isOpen = () => {
      const main = document.querySelector("#main");
      if (!main || !main.querySelector('footer [contenteditable="true"]')) return null;
      return document.body.contains(box) && visible(box) ? null : main;
    };
    mouseClick(row);
    let opened = await waitFor(isOpen, 3000);
    log("ui:clicked", { opened: !!opened });
    if (!opened && document.body.contains(row)) {
      pressEnterOn(row);
      opened = await waitFor(isOpen, 3000);
      log("ui:enter-on-result", { opened: !!opened });
    }
    if (!opened) { close(); return { error: "WhatsApp didn't open the chat when its search result was clicked (or Enter was pressed on it)" }; }
    return { ok: true };
  }

  // Tries the direct way, then search. log(step, data) records each attempt.
  // Returns {ok: true, method} | {ok: false, notOnWhatsApp: true} | {ok: false, error, failures}.
  // uiOnly: search only (chat list search, else New chat → the number → the result). Note: real WhatsApp
  // ignores scripted clicks on the results, so this only works where they're honoured (kept for tests).
  async function openChat(digits, log = () => {}, { uiOnly = false, whichChat = null } = {}) {
    const failures = [];
    const ways = [["direct", openChatDirect], ["search", openChatInPlace]];
    for (const [label, open] of uiOnly ? ways.slice(1) : ways) {
      const t0 = Date.now();
      let result;
      try {
        result = await open(digits, log, whichChat);
      } catch (e) {
        result = e.message;
      }
      log("open:" + label, { result, ms: Date.now() - t0 });
      if (result === true) return { ok: true, method: label };
      if (String(result).includes("isn't on WhatsApp")) return { ok: false, notOnWhatsApp: true, error: String(result) };
      if (uiOnly && result === "number not found in search results") return { ok: false, notOnWhatsApp: true, error: "WhatsApp's search didn't find the number" };
      failures.push(`${label}: ${result}`);
    }
    return { ok: false, error: failures.join(" | "), failures };
  }

  const composer = () => document.querySelector('#main footer [contenteditable="true"]');

  // Empties WhatsApp's message box. Its editor ignores execCommand("selectAll"/"delete") (checked on
  // real WhatsApp, Nov 2026): it takes its own "delete" input event, or a Backspace, on a selection.
  function emptyBox(box) {
    const selectAll = () => { const r = document.createRange(); r.selectNodeContents(box); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); };
    const ways = [
      () => box.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true })),
      () => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", code: "Backspace", keyCode: 8, which: 8, bubbles: true, cancelable: true })),
      () => { document.execCommand("selectAll"); document.execCommand("delete"); }, // plain editable boxes
    ];
    box.focus();
    for (const way of ways) {
      if (!box.textContent.trim()) break;
      selectAll();
      way();
    }
    return !box.textContent.trim();
  }

  async function fillComposer(text) {
    const box = await waitFor(composer, 3000);
    if (!box) throw new Error("composer not found");
    box.focus();
    // Replace any existing draft (otherwise the message would be added after it).
    for (let i = 0; i < 3 && box.textContent.trim(); i++) { emptyBox(box); await sleep(150); }
    if (box.textContent.trim()) throw new Error("couldn't clear the draft already in the message box");
    // Paste keeps line breaks intact in WhatsApp's editor.
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    await sleep(150);
    if (!box.textContent.trim()) document.execCommand("insertText", false, text);
    return box;
  }

  const composerText = () => { const b = composer(); return b ? textOf(b) : null; };

  // WhatsApp's editor may update the box a moment later: wait for it, try again once.
  async function clearComposer() {
    const box = composer();
    if (!box) return false;
    for (let i = 0; i < 3; i++) {
      emptyBox(box);
      if (await waitFor(() => !box.textContent.trim(), 500)) return true;
    }
    return false;
  }

  function findSendButton() {
    const footer = document.querySelector("#main footer");
    if (!footer) return null;
    const sels = ['[data-icon="send"]', '[data-icon="wds-ic-send-filled"]', '[data-icon*="send"]',
      'button[aria-label="Send"]', 'button[aria-label="שליחה"]', '[aria-label="Send"]', '[aria-label="שליחה"]'];
    for (const sel of sels) {
      const el = footer.querySelector(sel);
      if (el && visible(el)) return el.closest('button, [role="button"]') || el;
    }
    return null;
  }

  // Clicks WhatsApp's send button, or presses Enter in the composer if there isn't one.
  function clickSend() {
    const btn = findSendButton();
    if (btn) { realClick(btn); return "button"; }
    const box = composer();
    if (!box) return null;
    box.focus();
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    return "enter";
  }

  // Messages in the open chat, from the page itself. WhatsApp Web (Nov 2026) has no "message-out" class
  // any more: each message is a role="row" with a msg-container, and one of yours carries its status
  // (" Sent ", " Delivered ", " Read ", " Pending ") in its details (msg-meta), and sometimes "You:".
  // The older marks (.message-out, tick icons) are still recognised.
  const STATUS = /\b(pending|sent|delivered|read)\b|ממתין|נשלח|נמסר|נקרא/i;
  const messageRows = () => [...document.querySelectorAll('#main [role="row"], #main .message-out, #main .message-in')]
    .filter((r) => r.matches(".message-out, .message-in") || r.querySelector('[data-testid="msg-container"]'));
  function statusOf(r) {
    const meta = r.querySelector('[data-testid="msg-meta"]') || r;
    for (const el of meta.querySelectorAll("[aria-label]")) { const a = el.getAttribute("aria-label").trim(); if (STATUS.test(a)) return a; }
    return ["msg-time", "msg-check", "msg-dblcheck", "msg-dblcheck-ack"].find((i) => r.querySelector(`[data-icon="${i}"]`)) || null;
  }
  const isOutgoing = (r) => !!(r.matches(".message-out") || r.querySelector('.message-out, [data-icon="tail-out"], [aria-label="You:"]') || statusOf(r));
  // Your messages in the open chat that hold this text (compared without spaces and line breaks).
  // Letters and digits only: WhatsApp shows an emoji as a picture, so it isn't in the message's text
  // (Nov 26 2026: "אהלן אורי 🙂 …" was sent and Delivered but not recognised).
  const bare = (s) => String(s || "").normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
  function sentMessages(text) {
    const key = bare(text).slice(0, 40);
    return messageRows().filter((r) => isOutgoing(r) && bare(r.textContent).includes(key));
  }
  // The open chat from top to bottom, as on screen (Nov 29 2026, real WhatsApp): date dividers
  // ("Today", "Thursday", "11/22/2026") between the messages, and on each text message a stamp
  // data-pre-plain-text="[16:38, 11/26/2026] Kobi: ". System notes (the encryption notice, "This business
  // is now using…") aren't messages; a deleted message or a photo is one, but has no stamp.
  // Waits for the chat to show something; readable: false if it never did.
  const DIVIDER_TEXT = /^(today|yesterday|היום|אתמול|(יום )?(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)'?|sunday|monday|tuesday|wednesday|thursday|friday|saturday|\d{1,4}[./-]\d{1,2}[./-]\d{2,4}|.{0,12}\b\d{4}\b.{0,12}|\d{1,2} ב?[א-ת]+( \d{4})?)$/i;
  async function chatItems(waitMs = 8000) {
    const main = () => document.querySelector("#main");
    const rows = () => (main() ? [...main().querySelectorAll('[role="row"]')] : []);
    // Loaded: something is in the chat and it stopped changing for a second.
    let last = -1, stableSince = 0;
    await waitFor(() => {
      const n = rows().length;
      if (n !== last) { last = n; stableSince = Date.now(); return null; }
      return n > 0 && Date.now() - stableSince >= 1000;
    }, waitMs, 200);
    const m = main();
    if (!m || !rows().length) return { readable: false, items: [] };
    const items = [];
    for (const el of m.querySelectorAll('[role="row"], [tabindex="-1"]')) {
      if (el.getAttribute("role") === "row") {
        if (!el.querySelector("[data-id]") && !el.matches("[data-id]")) continue;
        if (el.querySelector('[data-testid="system_message"]') && !el.querySelector('[data-testid="msg-container"]')) continue;
        const stamp = el.querySelector("[data-pre-plain-text]");
        items.push({ message: true, out: isOutgoing(el), stamp: stamp ? stamp.getAttribute("data-pre-plain-text") : null });
      } else {
        if (el.closest('[role="row"]') || el.querySelector('[role="row"], [data-id]') || el.closest("header, footer")) continue;
        const t = textOf(el).replace(/\s+/g, " ").trim();
        if (t && t.length < 40 && DIVIDER_TEXT.test(t)) items.push({ divider: t });
      }
    }
    return { readable: true, items };
  }
  const describeMessage = (r) => (r ? { text: textOf(r), icon: statusOf(r) } : null);
  function lastOutgoingText() {
    const outs = messageRows().filter(isOutgoing);
    return describeMessage(outs[outs.length - 1]);
  }
  // The last few messages, for the debug log.
  const lastMessages = (n = 3) => messageRows().slice(-n).map((r) => (isOutgoing(r) ? "out: " : "in: ") + textOf(r).slice(0, 160) + (statusOf(r) ? ` [${statusOf(r)}]` : ""));

  return { textOf, sameText, squash, sleep, digitsOf, waitFor, openChat, openViaNewChat, fillComposer, composerText, clearComposer, findSendButton, clickSend, lastOutgoingText, sentMessages, describeMessage, lastMessages, chatItems };
})();
