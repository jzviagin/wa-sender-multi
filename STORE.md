# Publishing to the Chrome Web Store

## Upload

1. Run `./package.sh`. It creates `dist/wa-sender-<version>.zip`.
2. Open the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole),
   click **New item**, and upload the zip.
3. Fill in the tabs using the text below, then **Submit for review**.

For updates: raise `"version"` in `extension/manifest.json`, run `./package.sh`,
and upload the new zip on the item's **Package** tab.

## Store listing tab

**Description**

> Send the same templated WhatsApp message to many customers without retyping it.
>
> Click the WA Sender button in WhatsApp Web, paste the customer's phone number in
> any format (it's converted to international format), and fill in your custom
> fields, such as the customer's name or street. WA Sender opens that chat in your
> existing WhatsApp Web window and types the message for you. Nothing is sent
> automatically: you review the message and press Enter yourself.
>
> Set your message and fields on the settings page.
>
> The Bulk tab sends a personalized message to a list of owners: paste a screenshot
> or CSV of the list, let Claude (your own Anthropic API key) write the message, check
> the list and the message, and press send. Numbers not on WhatsApp and people you
> messaged recently are skipped, and messages are spaced out.

- **Category:** Workflow & Planning (or Tools)
- **Language:** Hebrew (or English)
- **Screenshot:** `store/screenshot-1280x800.png`. A real screenshot of the panel
  in your own WhatsApp looks better; it must be 1280x800 or 640x400.
- **Icon:** `extension/icons/128.png`

## Privacy practices tab

**Single purpose**

> Sends user-approved, personalized messages to phone numbers in WhatsApp Web: one at
> a time for the user to review and send, or to a list the user has checked.

**Permission justifications**

- **scripting:** Opens the requested chat inside the already-open WhatsApp Web
  page. It also loads the panel into a WhatsApp Web tab that was open before the
  extension was installed, so the user doesn't have to reload WhatsApp.
- **storage:** Saves the user's message template and field names so they persist
  and sync across the user's computers, plus the Bulk tab's API key, list draft,
  run logs and sent history on the local computer.
- **unlimitedStorage:** Run logs can include failure screenshots, which may exceed
  the default local storage quota.
- **power:** Keeps the computer from going to sleep while a bulk run the user started is
  sending (released when the run ends or the WhatsApp tab closes).
- **activeTab:** Takes a screenshot of the WhatsApp tab when a bulk message fails,
  for the run log.
- **Host permission (api.anthropic.com):** Calls Claude with the user's own API key
  to read a pasted screenshot and write the message.
- **Host permission (web.whatsapp.com):** The extension only works on WhatsApp
  Web, where it shows its panel and opens chats. It runs on no other site.
- **Remote code:** No. All code is included in the package.

**Data usage**

Tick **Personally identifiable information** (names and phone numbers in a pasted
screenshot are sent to Anthropic's API with the user's own key, and kept in local
run logs) and **Personal communications** (the extension reads the dates of the
user's recent WhatsApp messages with listed numbers, locally only). Then tick
the three certification boxes (no selling or transfer of data, no unrelated use,
no creditworthiness use).

## Distribution tab

- **Visibility:** **Unlisted**. Only people with the link can find and install it.
- **Regions:** all regions, or just Israel.
