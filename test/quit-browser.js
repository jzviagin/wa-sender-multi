// Closes the test browser the normal way (like quitting it), so WhatsApp's saved login isn't cut off
// mid-write; only if it doesn't quit within 10s is it stopped.
async function quitBrowser(port, proc) {
  if (!proc || proc.exitCode !== null) return;
  try {
    const { webSocketDebuggerUrl } = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json());
    const ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    ws.send(JSON.stringify({ id: 1, method: "Browser.close" }));
  } catch {}
  const exited = await Promise.race([new Promise((r) => proc.once("exit", () => r(true))), new Promise((r) => setTimeout(() => r(false), 10000))]);
  if (!exited) proc.kill();
}
// Playwright starts Chromium with a stand-in keychain. A browser started here on the same profile must
// do the same: with the real macOS keychain it can't read the login WhatsApp saved under Playwright
// (and vice versa), so switching between the two kinds of test logged WhatsApp out.
quitBrowser.SAME_STORAGE = ["--use-mock-keychain", "--password-store=basic"];
module.exports = quitBrowser;
