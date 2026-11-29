# WA Sender Multi

A Chrome and Safari extension that adds a small panel inside your open WhatsApp Web app
window. It has two tabs:

- **Single:** paste a phone number (any format), fill in the fields, and click
  **Open chat**. The chat opens in the same window and the message is typed into
  the box. **Nothing is sent**: you review it and press Enter yourself.
- **Bulk:** paste a screenshot (or CSV) of a list of apartment owners. Claude reads
  the names, phones and streets, writes one Hebrew message, and the extension sends
  each owner a personalized copy, skipping numbers that aren't on WhatsApp and
  owners you messaged recently. See [Bulk sending](#bulk-sending).

## Install

**From the Chrome Web Store** (no Developer mode): open the store link for
WA Sender and click **Add to Chrome**. Publishing steps are in [STORE.md](STORE.md).

**From this folder** (for testing changes): in `chrome://extensions`, turn on
**Developer mode**, click **Load unpacked**, and choose the `extension` folder.
Don't keep both installed at once, or they'll fight over the panel.

**Safari** (Mac, Safari 16.4 or later): Safari extensions come inside a small Mac
app, built from the same `extension` folder.

1. Open `safari/WA Sender/WA Sender.xcodeproj` in Xcode.
2. Select the **WA Sender** project → each of the two targets → *Signing & Capabilities*,
   and pick your Apple ID as the **Team** (a free account works).
3. Press **Run**. In Safari → *Settings* → *Extensions*, turn on **WA Sender**
   and allow it on `web.whatsapp.com`.
4. If WA Sender isn't listed there, turn on *Develop* → *Developer Settings* →
   **Allow unsigned extensions**. Safari turns this off when it quits, so you'd
   need it again after restarting Safari.

After changing the extension, press **Run** again (or run `./safari.sh`).

Differences in Safari:

- Settings stay on that Mac; they don't sync to your other Macs.
- Cmd+E is also Safari's *Use Selection for Find*. If it doesn't open the panel,
  use the toolbar icon or the green button.

## Opening the panel

Any of these opens or closes the panel in your WhatsApp window:

- Click the **WA Sender** icon in Chrome's toolbar. If you're on another tab,
  it switches to WhatsApp first.
- Press **Cmd+E** on Mac (Ctrl+Shift+S on Windows). You can change this in
  `chrome://extensions/shortcuts`.
- Click the green button next to the "WhatsApp" title at the top of the chat list.
  If it isn't where you want it, **drag it** anywhere and it stays there.
  *Reset button position* at the bottom of the panel moves it back.

It only runs on `web.whatsapp.com`.

## Using the panel

- **Enter** moves to the next field. On the last field it opens the chat.
- After the chat opens with the message, the fields clear for the next customer.
  If the chat couldn't be opened, they stay filled so you can try again.

## Setting the message

Click **Settings** at the bottom of the panel (or right-click the toolbar icon
→ **Options**).

- **Fields:** one per line. Each becomes an input in the panel, in that order,
  with its name as the label. Add as many as you want. The phone number always
  has its own field and isn't one of them.
- **Message:** put `{field name}` wherever a value goes. Click a field's button
  to insert it at the cursor.

Settings sync to every computer where you're signed in to Chrome. If the panel
is open when you save, it updates right away. The panel's preview highlights
fields you haven't filled in yet.

## Bulk sending

**Setup (once):** in Settings → *Bulk sending*, paste an **Anthropic API key**
(console.anthropic.com → API keys), check your name, and enter a **test number**
(your own, or a second phone) for test runs. The key stays on this computer.

**1. Owners list.** Click the dashed box and paste a screenshot of the search
results (Cmd+V), or drop an image or a CSV file on it. Screenshots are read by
Claude (about 10–30 seconds, a few cents). CSV files are read locally; the name,
phone and street columns are found by their headers (שם / טלפון / רחוב, or English).
To add owners from another screenshot (or CSV), tick **Add to the current list instead of
replacing it** under the box and paste again: the new rows go under the old ones, and owners
already in the list are left out. Check the table against the screenshot: you can fix any cell, untick rows, or add
rows. Duplicate numbers and numbers with the wrong length are unticked and highlighted.
The name column is the name used in the greeting (the first name).
**English names → עברית** rewrites names written in English letters in Hebrew
(Guy → גיא), using Claude. Names already in Hebrew are left as they are.

**2. Message.** Enter the customer description (optional), the apartment they're looking
for (optional, e.g. "3 חדרים בלב העיר"; left out when blank) and the move-in date,
then **Write message**. Pressing it again writes a different wording (or a new message,
if you changed the inputs). You can also edit the text yourself. `{שם}` and `{רחוב}` are replaced for each owner; the preview
shows the first ticked row. The message is worded to fit a man or a woman.
Owners with no name get the same message without it ("היי {שם}, מה שלומך?" → "היי, מה שלומך?").
A time-of-day greeting always fits the hour each message goes out: a "ערב טוב" written in the
evening becomes "בוקר טוב" when it's sent in the morning (צהריים טובים from 12:00, ערב טוב from 17:00).

**Different wording for each owner** (checkbox above the button): choose how many
versions you want (1–100); the button becomes **Write N versions**. Claude writes the message
from the inputs and then that many versions of it, with the same content in different words.
While it's ticked, the versions replace the single message (which is hidden); unticking it
throws the versions away and brings the single message back. All the versions are listed,
filled in for the first row. Remove any you don't like with ✕. When you send, owners get
the versions in rotation (always the least-used one next), and each owner keeps their
version, so *Check only* shows exactly what *Send to myself* and *Live* will send. Up to 25
versions are written per request, in parallel, so 100 take about as long as 25.

**3. Send.** Pick a mode and press Start. The mode always goes back to *Check only*
after a run and whenever you open the panel, so you never send by accident.

| Mode | Opens chats | Sends | Use it to |
|---|---|---|---|
| **Check only** | no | no | See who would be messaged, who is skipped and why, and each owner's exact message. |
| **Fill, don't send** | yes | no | Test the WhatsApp automation: it types each message, finds the send button, then deletes the draft. |
| **Send to myself** | yes | to your test number | Test real sending: each message goes to your test number, prefixed with the owner it was meant for. |
| **Live** | yes | to the owners | The real thing. |

For each owner, in order:

1. **Not on WhatsApp** → skipped (⏭ 🚫).
2. **Messaged in the last 30 days** → skipped (⏭), unless you untick *Skip owners I
   messaged in the last … days* in the panel. This is checked in two places:
   the extension's own record of what it sent (Live runs only), and your chat history
   in WhatsApp itself. If the chat was active in the window but the older messages
   can't be loaded to see who wrote, the owner is skipped to be safe and the reason
   says so. The number of days is in Settings.
3. Otherwise the chat is opened with WhatsApp's own open-chat command (what clicking a chat does),
   any old draft in it is deleted, the message is pasted in, Send is clicked, and the extension waits
   until WhatsApp shows it as sent (✅). If the message box emptied but the message
   can't be found in the chat, the row is marked ⚠️ *not confirmed*: check that chat
   yourself. Never retried automatically, so nobody gets it twice.

Live and *Send to myself* runs wait a random number of seconds between messages:
**120–240** (2–4 minutes) unless you change *Pause between messages* in the panel (or in Settings).
At that pace, 10 owners take about half an hour. The pause applies only after a message went out (or was tried): skipped owners and numbers
that aren't on WhatsApp don't wait. Keep the WhatsApp tab open; you can use other tabs and apps. **Stop** finishes
the current step and stops. Closing or reloading WhatsApp stops the run; the log up to
that point is kept.

**Sending method.** By default everything is done through WhatsApp's screen, one owner at a time,
like a person would, and nothing calls WhatsApp's code or servers directly:

1. click **+** (*New chat*);
2. type the number in its search box;
3. wait for the results (up to 8 seconds, while WhatsApp looks the number up);
4. no result: the owner is marked *not on WhatsApp*, and after a short pause (*After a number New chat
   finds nothing*, 5 seconds by default) the next owner starts;
5. click the result to open the chat (the one showing the number; a saved contact shows its name, so a
   single result is taken, but never one of several);
6. paste the message and click Send;
7. once the message shows in the chat, the usual pause, then the next owner.

There are no number lookups. *Skip owners I've been in touch with in the last N days* is checked in step 5,
after the chat opens and before anything is typed: it looks at the most recent message in the chat (the
bottom one, yours or theirs) and its date as shown on screen (the date on the message, else the date label
above it: "Today", "Yesterday", "Thursday", "11/22/2026"). If that's within N days, the owner is skipped.
It also skips when the chat can't be read or that date can't be told: a doubt never sends. Messages
this extension clicked Send on are also kept in its own record, confirmed or not. (Send to myself doesn't
open the owner's chat, so there only the extension's record counts; use Fill, don't send to see what a
live run would skip.) If WhatsApp ignores the click on the result (it did in Chrome in
a test; in Safari it worked), that owner fails with "WhatsApp didn't open the chat when its search result
was clicked" and nothing is typed.
*Send in the background (WhatsApp's internal code)* in the panel is the exception: it looks each number
up and sends through WhatsApp Web's own code without opening chats. It asks first, because it isn't how
a person uses WhatsApp and WhatsApp may treat it as automation.

Pauses under 2 minutes are shown with a warning, and Start asks again before using them.

**Hidden window and sleep.** The pauses are timed by the extension's background, which the
browser doesn't slow down.
Safari and macOS still nearly freeze a page whose window is out of sight, except while it
plays sound. So during a run the panel plays a 30 Hz tone at 0.1% volume, too low and quiet
to hear (*Keep sending when the window is hidden*, on by default; Safari may show a speaker
icon). Playing sound also keeps a Mac from idle-sleeping.
During a run the extension also keeps the Mac awake. In Chrome this works even with the screen
off. Safari has no way to do that, so it only keeps the screen on while the window is
visible. For long Safari runs, keep the Mac on power and run `caffeinate -i` in Terminal
(Ctrl+C when done). Closing the lid or choosing Sleep still pauses everything. After
waking, the run picks up where it was (after waiting for WhatsApp to reconnect).

If WhatsApp restricts the account (its "Your account … is restricted" popup), or refuses a
message (a red "!" next to it), the run stops at once and says so, and Start refuses to send
while the popup is showing. A refused message is marked failed, not sent.

> **WhatsApp may restrict or ban a number** that sends many messages to people who
> haven't saved it, especially if they report it as spam. Keep batches small and the
> messages personal, and use a business number you can afford to have restricted.

**After the run**, a report lists everyone by result: sent, skipped (with the date
you last messaged them), not on WhatsApp, not confirmed, failed (with the reason).
**Retry failed** runs just the failed rows again.

### When something goes wrong

- **"WA Sender was updated or restarted after this WhatsApp page was opened"** (red box at the top
  of the Bulk tab): Safari doesn't reconnect a WhatsApp page that was already open when the extension
  was updated (for example after `./safari.sh`). Click **Reload WhatsApp**; the list and message are kept.
- Click a row's status in the table to see every step for that row with timings:
  the WhatsApp lookup, the history check, how the chat was opened, what was typed,
  whether the send button was found, and how the send was confirmed.
- Settings → **Runs** keeps the last 20 runs with the same detail, plus the inputs,
  the message, Claude's calls (timing, tokens, request ids), and the browser and
  page state. **Download JSON** gives you one file to send for debugging.
- When a row fails, the log records what WhatsApp was showing (chat header, the
  message box, the last messages, any popup). A screenshot is also saved if you
  opened the panel with the **toolbar icon or Cmd+E**; Chrome doesn't allow it
  when the panel was opened with the green button.
- *Forget sent history* in Settings clears the extension's record of who it messaged
  (WhatsApp's own history is still checked).
- For problems outside a run (a screenshot that won't read, a run that stalls),
  click **Save debug file** under the Bulk tab, or in Settings → **Debug log**. It saves
  one JSON file to Downloads with:
  - the step-by-step debug log from the background, the panel and Settings, in time order:
    every request with its answer and timing, each Claude call and its outcome,
    each time the background started, the window going to the background and back,
    and errors with their stack;
  - the last 5 runs, and your settings.

  The log keeps the last 2000 entries of each part. The file has the names, numbers
  and messages of your recent runs, but never your API key or the screenshots.

## How it opens the chat

It never reloads WhatsApp. The Single tab and bulk runs (unless *Send in the background* is ticked)
click **+** (*New chat*), type the number and click the result, as above. If that doesn't work:

- **Single tab:** it copies the message to the clipboard and shows why it
  failed (the *Details* line). Open the chat yourself and paste.
- **Bulk:** that owner is marked failed with the reason, and the run moves on.

## Phone normalization

Any of these become `+972501234567`:
`050-123-4567`, `0501234567`, `501234567`, `(050) 123 4567`,
`+972 50-123-4567`, `+972-050-1234567`, `00972501234567`.
Landlines work too (`03-1234567` → `+97231234567`). A number with a `+` and a
different country code is left alone. The panel warns you if the length looks wrong.

## Development

- Build the store upload: `./package.sh` (creates `dist/wa-sender-<version>.zip`)
- Build the Safari app: `./safari.sh` (prints the path to `WA Sender.app`).
  The Xcode project points at the files in `extension/` rather than copying them.
  If you add a new file to `extension/`, also add it in Xcode: drag it into the
  project without *Copy items if needed*, and tick the **WA Sender Extension** target.
- Tests: `./check.sh` runs all of them, and nothing is ever sent:
  1. the unit tests (`extension/*.test.js`);
  2. the extension in Chromium against a stand-in WhatsApp page (`test/mock-wa.test.js`, `test/mock-wa.html`);
  3. the extension against **real WhatsApp Web**, *Fill, don't send* (`test/real-wa.test.js`). It opens each
     test number's chat the way a run does, fills the message, checks the send button, and deletes the draft.
     Every Send click and Enter in the message box is also blocked in the page, and the check fails if
     any were tried. One-time setup: `cd test && npm run login` and scan the QR code with a **separate test
     phone** (Linked devices → Link a device). Then put the numbers to open in
     `~/.wa-sender-multi-test/config.json`: `{"numbers": ["054…", "052…"]}`. Use one the test account has
     a chat with, and one it has never written to.
  4. the same real check with the WhatsApp tab **in the background** (`test/hidden-wa.test.js`; `--long` first
     leaves it there for 5.5 minutes, when Chrome slows background pages down further). This one doesn't use
     Playwright, because a page Playwright controls always counts as visible.
  5. **real sending, to your test number only** (not part of `./check.sh`, run it when sending changed):
     `node test/real-send.test.js +9725XXXXXXXX` (window visible) and
     `node test/hidden-wa.test.js --send=+9725XXXXXXXX` (tab in the background). Both do a *Send to myself*
     run of made-up owners, so every message goes to that number, and check each one shows in the chat
     with WhatsApp's Delivered/Sent status (one stuck on the clock counts as not confirmed).
- Regenerate icons: `python3 make_icon.py` (needs Pillow)
