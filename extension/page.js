// WhatsApp Web automation that runs inside the WhatsApp page itself (MAIN world), through
// WhatsApp's own modules. Used two ways:
//  - the background passes these functions to chrome.scripting.executeScript (imported there);
//  - injected into the page as a file, it also answers the panel directly through DOM events, with
//    no trip through the background. Safari holds back that trip while the window is hidden, which
//    is why sending used to stop once the window went out of sight.
// Each function must stay self-contained: the browser copies its source alone into the page.
// Runs inside the WhatsApp page itself (MAIN world) and asks WhatsApp Web's own
// modules to open the chat for a number. No reload, no UI clicking.
// Returns {ok, verified} or {ok: false, error}.
async function openChatInPage(digits) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const msg = (e) => (e && e.message ? e.message : String(e));
  let step = "modules";
  try {
    if (typeof window.require !== "function") return { ok: false, error: "WhatsApp modules not reachable" };
    const mod = (name) => {
      try { return window.require(name); } catch { return null; }
    };
    const WidFactory = mod("WAWebWidFactory");
    const FindChat = mod("WAWebFindChatAction");
    const CmdMod = mod("WAWebCmd");
    if (!WidFactory || !FindChat || !CmdMod) {
      return { ok: false, error: "WhatsApp modules changed (WidFactory/FindChat/Cmd missing)" };
    }
    const wid = WidFactory.createWid(digits + "@c.us");

    // Look the number up on WhatsApp's servers first. Besides telling us whether
    // it's on WhatsApp, this stores its LID (WhatsApp's newer internal id);
    // without it, opening a chat with a new number fails with "No LID for user".
    step = "lookup";
    const ids = [];
    let lookupError = "";
    const Exists = mod("WAWebQueryExistsJob");
    if (Exists) {
      try {
        const res = typeof Exists.queryWidExists === "function" ? await Exists.queryWidExists(wid)
          : typeof Exists.queryExists === "function" ? await Exists.queryExists(digits) : undefined;
        if (res === null) return { ok: false, error: "this number isn't on WhatsApp" };
        if (res && res.wid) ids.push(res.wid);
        if (res && res.lid) ids.push(res.lid);
      } catch (e) {
        lookupError = " (lookup: " + msg(e) + ")";
      }
    } else {
      lookupError = " (lookup module missing)";
    }
    ids.push(wid);

    step = "find chat";
    let chat = null;
    let findError = null;
    for (const id of ids) {
      try {
        const found = await FindChat.findOrCreateLatestChat(id);
        chat = (found && found.chat) || found;
        if (chat) break;
      } catch (e) {
        findError = e;
      }
    }
    if (!chat) return { ok: false, error: `WhatsApp (find chat): ${findError ? msg(findError) : "no chat"}${lookupError}` };

    step = "open";
    const Cmd = CmdMod.Cmd || CmdMod;
    const isActive = () => chat.active === true;
    try {
      await Cmd.openChatBottom({ chat, chatEntryPoint: "Chatlist" });
    } catch {
      await Cmd.openChatBottom(chat);
    }
    for (let i = 0; i < 20 && !isActive(); i++) await sleep(100);
    return { ok: true, verified: isActive() };
  } catch (e) {
    return { ok: false, error: `WhatsApp (${step}): ${msg(e)}` };
  }
}

// Runs inside the WhatsApp page (MAIN world). Without opening anything, finds out
// whether the number is on WhatsApp and when you last wrote to it.
// Returns {available, onWhatsApp, chatFound, lastFromMe, lastActivity, scanComplete, ...};
// times are ms. Every field it couldn't determine is null, with the reason in `notes`.
async function inspectNumberInPage(digits, days, lookup = true) {
  const out = { available: false, modules: {}, onWhatsApp: null, ids: [], chatFound: false, chatId: null,
    lastFromMe: null, lastActivity: null, scanComplete: false, msgsScanned: 0, oldestScanned: null, loadEarlierCalls: 0, notes: [] };
  const msg = (e) => (e && e.message ? e.message : String(e));
  try {
    if (typeof window.require !== "function") { out.error = "WhatsApp modules not reachable"; return out; }
    const mod = (name) => { try { return window.require(name); } catch { return null; } };
    const M = {};
    for (const n of ["WAWebWidFactory", "WAWebQueryExistsJob", "WAWebCollections", "WAWebChatLoadMessages"]) {
      M[n] = mod(n);
      out.modules[n] = !!M[n];
    }
    if (!M.WAWebWidFactory) { out.error = "WAWebWidFactory missing"; return out; }
    const wid = M.WAWebWidFactory.createWid(digits + "@c.us");
    const ids = [wid];

    // lookup = false: no question to WhatsApp's server (Check only), just this computer's chat history.
    const Exists = M.WAWebQueryExistsJob;
    if (!lookup) out.notes.push("lookup skipped (Check only)");
    else if (Exists) {
      try {
        const res = typeof Exists.queryWidExists === "function" ? await Exists.queryWidExists(wid)
          : typeof Exists.queryExists === "function" ? await Exists.queryExists(digits) : undefined;
        if (res === null) out.onWhatsApp = false;
        else if (res) {
          out.onWhatsApp = true;
          if (res.wid) ids.push(res.wid);
          if (res.lid) ids.push(res.lid);
        } else out.notes.push("lookup: no answer");
      } catch (e) {
        out.notes.push("lookup: " + msg(e));
      }
    } else out.notes.push("lookup module missing");
    out.ids = ids.map((i) => (i && i._serialized) || String(i));

    const Chat = M.WAWebCollections && M.WAWebCollections.Chat;
    if (!Chat) { out.error = "chat collection missing"; return out; }
    let chat = null;
    for (const id of ids) {
      try { chat = Chat.get(id); } catch {}
      if (chat) break;
    }
    if (!chat) {
      // Chats moved to LIDs may not be keyed by phone number: match on the contact's number instead.
      const key = digits.slice(-9);
      chat = Chat.getModelsArray().find((c) => {
        const nums = [c.id && c.id.user, c.contact && c.contact.phoneNumber && c.contact.phoneNumber.user,
          c.contact && c.contact.id && c.contact.id.user].filter(Boolean);
        return nums.some((u) => String(u).endsWith(key));
      }) || null;
      if (chat) out.notes.push("chat matched by contact number");
    }
    out.available = true;
    if (!chat) { out.scanComplete = true; return out; }
    out.chatFound = true;
    out.chatId = chat.id && chat.id._serialized;
    out.lastActivity = chat.t ? chat.t * 1000 : null;

    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const real = (m) => !m.isNotification && !/notification|e2e|gp2|protocol|revoked|ciphertext|call_log/.test(m.type || "");
    const scan = () => {
      const msgs = chat.msgs && chat.msgs.getModelsArray ? chat.msgs.getModelsArray() : [];
      out.msgsScanned = msgs.length;
      out.oldestScanned = msgs.length ? msgs[0].t * 1000 : null;
      const mine = msgs.filter((m) => m.id && m.id.fromMe && real(m));
      out.lastFromMe = mine.length ? Math.max(...mine.map((m) => m.t * 1000)) : null;
      const noEarlier = chat.msgs && chat.msgs.msgLoadState && chat.msgs.msgLoadState.noEarlierMsgs;
      out.scanComplete = !!out.lastFromMe || (out.oldestScanned !== null && out.oldestScanned < since) || !!noEarlier
        || (out.lastActivity !== null && out.lastActivity < since);
    };
    scan();
    // Only the newest messages may be loaded. Load more until we see past the window or find one from us.
    const Loader = M.WAWebChatLoadMessages;
    while (!out.scanComplete && Loader && typeof Loader.loadEarlierMsgs === "function" && out.loadEarlierCalls < 4) {
      out.loadEarlierCalls++;
      const before = out.msgsScanned;
      try { await Loader.loadEarlierMsgs(chat); } catch (e) { out.notes.push("loadEarlierMsgs: " + msg(e)); break; }
      scan();
      if (out.msgsScanned === before) { out.scanComplete = true; out.notes.push("no earlier messages"); }
    }
    return out;
  } catch (e) {
    out.error = msg(e);
    return out;
  }
}

// Runs inside the WhatsApp page (MAIN world): did the chat (by id, or the open one) get an outgoing
// message with this text since `sinceMs`? Returns {found, ack, id, chatId}.
// `exclude`: ids of identical messages that were already in the chat before sending (from a call made
// just before), so an earlier copy is never taken for the new one. Times aren't compared closely:
// WhatsApp stamps messages with its server's clock, which can be a few seconds off this computer's.
// Returns {found, ack, id, chatId, matchIds} (matchIds: every message from me with this text).
function verifySentInPage(text, sinceMs, chatId, digits, exclude) {
  try {
    const Collections = window.require("WAWebCollections");
    let chat = null;
    if (chatId) {
      chat = Collections.Chat.get(chatId) || Collections.Chat.getModelsArray().find((c) => c.id && c.id._serialized === chatId);
    } else if (digits) {
      // The chat may be under the phone number or under a LID, with the number on its contact.
      const num = (c) => [c.id && c.id.user, c.contact && c.contact.phoneNumber && c.contact.phoneNumber.user];
      chat = Collections.Chat.getModelsArray().find((c) => num(c).includes(digits));
      if (!chat) return { found: false, error: "no chat with " + digits + " yet" };
    } else {
      chat = Collections.Chat.getActive ? Collections.Chat.getActive() : Collections.Chat.getModelsArray().find((c) => c.active);
    }
    if (!chat) return { found: false, error: chatId ? "chat not found: " + chatId : "no active chat" };
    const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
    const want = norm(text);
    const skip = new Set(exclude || []);
    const same = chat.msgs.getModelsArray().slice(-50).reverse().filter((x) => x.id && x.id.fromMe && norm(x.body) === want);
    const m = same.find((x) => !skip.has(x.id._serialized) && x.t * 1000 >= sinceMs - 120000);
    return { found: !!m, ack: m ? m.ack : null, id: m && m.id._serialized, chatId: chat.id && chat.id._serialized,
      matchIds: same.map((x) => x.id._serialized) };
  } catch (e) {
    return { found: false, error: e && e.message ? e.message : String(e) };
  }
}

// Runs inside the WhatsApp page (MAIN world): sends a text through WhatsApp Web's own code,
// without opening the chat or touching the page, so it works while the window is hidden.
// Returns {ok, method, chatId} | {ok: false, notOnWhatsApp} | {ok: false, unavailable, error}
// (unavailable: nothing was sent, safe to fall back to typing it in) | {ok: false, error, maybeSent}.
async function sendDirectInPage(digits, text) {
  const msg = (e) => (e && e.message ? e.message : String(e));
  const mod = (name) => { try { return window.require(name); } catch { return null; } };
  let step = "modules";
  try {
    if (typeof window.require !== "function") return { ok: false, unavailable: true, missing: true, error: "WhatsApp modules not reachable" };
    const WidFactory = mod("WAWebWidFactory");
    const FindChat = mod("WAWebFindChatAction");
    const SendText = mod("WAWebSendTextMsgChatAction");
    const send = SendText && (SendText.sendTextMsgToChat || (SendText.default && SendText.default.sendTextMsgToChat));
    if (!WidFactory || !FindChat || typeof send !== "function") {
      return { ok: false, unavailable: true, missing: true, error: "send module missing (" +
        [!WidFactory && "WidFactory", !FindChat && "FindChat", typeof send !== "function" && "SendTextMsgChatAction"].filter(Boolean).join(", ") + ")" };
    }
    const wid = WidFactory.createWid(digits + "@c.us");
    step = "lookup";
    const ids = [];
    const Exists = mod("WAWebQueryExistsJob");
    if (Exists && typeof Exists.queryWidExists === "function") {
      const res = await Exists.queryWidExists(wid);
      if (res === null) return { ok: false, notOnWhatsApp: true, error: "this number isn't on WhatsApp" };
      if (res && res.wid) ids.push(res.wid);
      if (res && res.lid) ids.push(res.lid);
    }
    ids.push(wid);
    step = "find chat";
    let chat = null, findError = null;
    for (const id of ids) {
      try { const f = await FindChat.findOrCreateLatestChat(id); chat = (f && f.chat) || f; if (chat) break; } catch (e) { findError = e; }
    }
    if (!chat) return { ok: false, unavailable: true, error: "find chat: " + (findError ? msg(findError) : "no chat") };
    const chatId = chat.id && chat.id._serialized;
    step = "send";
    // Don't wait for WhatsApp's own promise to settle: it can wait on the server for a long time.
    // The panel checks the chat for the message itself.
    let settled = null;
    const p = Promise.resolve(send(chat, text)).then(() => { settled = "ok"; }, (e) => { settled = "error: " + msg(e); });
    await Promise.race([p, new Promise((r) => setTimeout(r, 3000))]);
    if (settled && settled !== "ok") return { ok: false, maybeSent: true, chatId, error: "WhatsApp send: " + settled.slice(7) };
    return { ok: true, method: "sendTextMsgToChat", chatId, settled: settled || "pending" };
  } catch (e) {
    return { ok: false, unavailable: step !== "send", maybeSent: step === "send", error: `WhatsApp (${step}): ${msg(e)}` };
  }
}

// Which chat is open right now, by WhatsApp's own record (search results show a saved contact's name,
// not the number, so the page alone can't tell). users: the phone number and/or LID behind it.
function activeChatInPage() {
  try {
    const Collections = window.require("WAWebCollections");
    const chat = Collections.Chat.getActive ? Collections.Chat.getActive() : Collections.Chat.getModelsArray().find((c) => c.active);
    if (!chat) return { ok: true, none: true };
    const users = [chat.id && chat.id.user, chat.contact && chat.contact.phoneNumber && chat.contact.phoneNumber.user,
      chat.contact && chat.contact.id && chat.contact.id.user].filter(Boolean);
    return { ok: true, id: chat.id && chat.id._serialized, users: [...new Set(users)] };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

// ---------- direct line to the panel ----------
// The panel (content script, isolated world) fires "wa-sender-multi:call" with a JSON string
// {id, name, args}; the answer comes back as "wa-sender-multi:reply" {id, result} or {id, error}.
if (typeof document !== "undefined") {
  const PAGE_BRIDGE_VERSION = 2;
  const fns = { openChat: openChatInPage, inspectNumber: inspectNumberInPage, verifySent: verifySentInPage, sendDirect: sendDirectInPage, activeChat: activeChatInPage };
  if (window.__waSenderMultiBridge) document.removeEventListener("wa-sender-multi:call", window.__waSenderMultiBridge);
  window.__waSenderMultiBridge = async (e) => {
    let req;
    try { req = JSON.parse(e.detail); } catch { return; }
    const reply = (body) => document.dispatchEvent(new CustomEvent("wa-sender-multi:reply", { detail: JSON.stringify({ id: req.id, ...body }) }));
    if (req.name === "ping") return reply({ result: { ok: true, version: PAGE_BRIDGE_VERSION } });
    const fn = fns[req.name];
    if (!fn) return reply({ error: "unknown call " + req.name });
    try { reply({ result: await fn(...(req.args || [])) }); }
    catch (err) { reply({ error: err && err.message ? err.message : String(err) }); }
  };
  document.addEventListener("wa-sender-multi:call", window.__waSenderMultiBridge);
}
