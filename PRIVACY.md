# WA Sender Privacy Policy

Last updated: November 15, 2026

WA Sender is a Chrome extension that fills a message template into a chat in
WhatsApp Web, so you can review the message and send it yourself. Its Bulk tab can
also send a personalized message to a list of numbers you provide and approve.

## What the extension handles

- **Phone numbers and field values** (for example a customer's name or street)
  that you type into the panel. They are used only inside your WhatsApp Web
  page to open the chat and fill in the message. They are not stored, and are
  not sent to the developer or anyone else.
- **Your message template and field names**, which you set on the settings page.
  They are saved with Chrome's storage, and if Chrome sync is turned on, Chrome
  syncs them to your other computers through your Google account. The developer
  has no access to them.
- **The panel button's position** on the page, saved in your browser.
- **Bulk tab: screenshots and message details.** If you paste a screenshot, it is
  sent to Anthropic's Claude API, using an API key you provide, to read the names,
  phone numbers and streets in it. The customer description, move-in date and note
  you type are sent to the same API to write the message. Anthropic handles this data
  under its own terms for API customers. Nothing is sent to the developer.
- **Bulk tab: your API key, the list, run logs and sent history**, saved in Chrome's
  local storage on this computer only (not synced). Run logs hold the names, numbers,
  messages and results of your last 20 runs, and may include a screenshot of the
  WhatsApp window when a message failed. The sent history holds the numbers the
  extension messaged and when, so it can skip them next time. You can delete both
  in Settings.

## What the extension does not do

- It does not sell or share any personal data, and sends nothing to the developer.
- It has no analytics, tracking or ads, and does not contact any server of its own.
  The only outside service it calls is Anthropic's API, and only from the Bulk tab
  with your own key.
- It does not read your WhatsApp messages or contacts, except that the Bulk tab looks
  at the dates of your recent messages with each number on your list, to skip people
  you messaged recently. Their content is not stored or sent anywhere.
- The Single tab never sends a message: you press send. The Bulk tab sends only
  after you approve the list and the message and press the send button in Live mode.
- It runs only on web.whatsapp.com.

When you open a chat, WhatsApp Web itself checks the phone number with
WhatsApp's servers, just as when you search for a number in WhatsApp yourself.
That is covered by WhatsApp's own privacy policy.

## Contact

For questions, use the support tab on WA Sender's Chrome Web Store page.
