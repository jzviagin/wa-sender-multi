// Installed in the page itself, before WhatsApp's code: blocks anything that would send.
function sendGuard() {
  window.__sendBlocked = [];
  const sendButton = (t) => {
    const el = t && t.closest && t.closest('#main footer button, #main footer [role="button"], #main footer [data-icon*="send"]');
    if (!el) return null;
    const label = (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "");
    return el.matches('[data-icon*="send"]') || el.querySelector('[data-icon*="send"]') || /send|שליחה/i.test(label) ? el : null;
  };
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "touchstart", "touchend"]) {
    window.addEventListener(type, (e) => {
      if (sendButton(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); window.__sendBlocked.push(type); }
    }, true);
  }
  window.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && e.target && e.target.closest && e.target.closest("#main footer")) {
      e.preventDefault(); e.stopImmediatePropagation(); window.__sendBlocked.push("Enter");
    }
  }, true);
}

module.exports = sendGuard;
