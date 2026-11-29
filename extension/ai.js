// Claude API calls, made from the background worker so the API key never enters the WhatsApp page.
// Every call returns {ok, result, meta} or {ok: false, error, meta}; meta goes into the run log.
const AI_MODEL = "claude-opus-5-5";
const AI_URL = "https://api.anthropic.com/v1/messages";

async function callClaude({ system, content, schema, effort, maxTokens = 8000, purpose }) {
  const { apiKey } = await chrome.storage.local.get("apiKey");
  const meta = { purpose, model: AI_MODEL, effort, startedAt: Date.now() };
  if (!apiKey) return { ok: false, error: "No Anthropic API key. Add it in Settings.", meta };
  const body = {
    model: AI_MODEL,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content }],
    output_config: { effort, format: { type: "json_schema", schema } },
    fallbacks: "default", // if the model declines, the API retries on a fallback model
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    meta.attempts = attempt;
    const log = (event, data) => typeof DebugLog !== "undefined" && DebugLog.add(event, { purpose, attempt, ms: Date.now() - meta.startedAt, ...data }, true);
    log("claude-request", { model: AI_MODEL, effort, maxTokens, bytes: JSON.stringify(body).length });
    let res, data;
    try {
      // A request that never answers would otherwise hang the job forever.
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 240000);
      res = await fetch(AI_URL, {
        signal: abort.signal,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2026-10-21",
          "anthropic-beta": "server-side-fallback-2026-07-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify(body),
      });
      data = await res.json().catch(() => null);
      clearTimeout(timer);
    } catch (e) {
      if (e && e.name === "AbortError") e = new Error("no answer from the Claude API after 4 minutes");
      log("claude-network-error", { message: e.message, name: e.name });
      meta.ms = Date.now() - meta.startedAt;
      if (attempt < 3) { await new Promise((r) => setTimeout(r, 2000 * attempt)); continue; }
      return { ok: false, error: "Network error reaching the Claude API: " + e.message, meta };
    }
    meta.ms = Date.now() - meta.startedAt;
    meta.httpStatus = res.status;
    meta.requestId = res.headers.get("request-id");
    log("claude-answer", { status: res.status, requestId: meta.requestId, stopReason: data && data.stop_reason, usage: data && data.usage,
      error: !res.ok ? (data && data.error) || res.statusText : undefined });
    if (!res.ok) {
      const msg = (data && data.error && data.error.message) || res.statusText;
      meta.error = data && data.error;
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 3000 * attempt));
        continue;
      }
      if (res.status === 401) return { ok: false, error: "The Anthropic API key was rejected (401). Check it in Settings.", meta };
      return { ok: false, error: `Claude API error ${res.status}: ${msg}`, meta };
    }
    meta.usage = data.usage;
    meta.stopReason = data.stop_reason;
    meta.servedModel = data.model;
    const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    meta.rawText = text.length > 4000 ? text.slice(0, 4000) + "…[truncated]" : text;
    if (data.stop_reason === "refusal") {
      meta.stopDetails = data.stop_details;
      return { ok: false, error: "Claude declined this request" + (data.stop_details && data.stop_details.explanation ? ": " + data.stop_details.explanation : "."), meta };
    }
    if (data.stop_reason === "max_tokens") return { ok: false, error: "Claude's answer was cut off (too long).", meta };
    try {
      return { ok: true, result: JSON.parse(text), meta };
    } catch (e) {
      return { ok: false, error: "Claude's answer wasn't valid JSON: " + e.message, meta };
    }
  }
}

const ROWS_SCHEMA = {
  type: "object",
  properties: {
    rows: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          firstName: { type: "string" },
          phone: { type: "string" },
          street: { type: "string" },
        },
        required: ["name", "firstName", "phone", "street"],
        additionalProperties: false,
      },
    },
    notes: { type: "string" },
  },
  required: ["rows", "notes"],
  additionalProperties: false,
};

async function extractRows({ data, mediaType }) {
  return callClaude({
    purpose: "extractRows",
    effort: "low",
    schema: ROWS_SCHEMA,
    system:
      "You read screenshots of Israeli real-estate listing tables (Hebrew, right-to-left) and transcribe them exactly. " +
      "Never invent or guess characters you can't read.",
    content: [
      { type: "image", source: { type: "base64", media_type: mediaType, data } },
      {
        type: "text",
        text:
          "Transcribe every data row of the table in this screenshot, top to bottom. For each row return:\n" +
          "- name: the owner's name exactly as shown in the name column (usually headed שם).\n" +
          "- firstName: just the first name to greet them with (the first word of the name, e.g. 'גיא פינקו' -> 'גיא'). " +
          "If the name isn't a person's name, return an empty string.\n" +
          "- phone: the phone number exactly as shown (usually headed טלפון or טלפון1), digits and dashes only.\n" +
          "- street: the street name from the street column (usually headed רחוב), without the house number.\n" +
          "Include every row, even if a cell is empty (use an empty string). Skip header rows. " +
          "In notes, mention anything uncertain (e.g. a cell that was hard to read, or a cut-off row); otherwise an empty string.",
      },
    ],
  });
}

const TEMPLATE_SCHEMA = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"],
  additionalProperties: false,
};

// The greeting that fits the hour the message goes out (the panel also corrects it when sending).
function dayGreeting(hour) {
  if (hour >= 5 && hour < 12) return "בוקר טוב";
  if (hour >= 12 && hour < 17) return "צהריים טובים";
  return "ערב טוב";
}

async function generateTemplate({ customer, apartment, moveIn, note, senderName, previous, hour }) {
  hour = Number.isInteger(hour) ? hour : new Date().getHours();
  const lines = [
    "Write a short, warm WhatsApp message in Hebrew from a real-estate agent to the owner of an apartment that was listed for rent.",
    `The agent's name: ${senderName}.`,
    "The message must:",
    "- Greet the owner by first name using the exact placeholder {שם} (e.g. 'היי {שם},' or 'אהלן {שם},').",
    "- Say hope all is well, introduce the agent by name, and say they're looking for a rental for a client.",
    customer ? `- Describe the client in a natural way: ${customer}.` : "- Don't describe the client; just say 'לקוח/ה' or 'לקוחות שלי'.",
    apartment ? `- Say what kind of apartment the client is looking for: ${apartment}. Work it into the sentence about the client, e.g. 'יש לי זוג מדהים שמחפש דירת 3 חדרים בלב העיר'.` : "",
    moveIn ? `- Mention the desired move-in time: ${moveIn}.` : "",
    note ? `- Also include this: ${note}.` : "",
    "- Ask whether their apartment on the street is or will be available, using the exact placeholder {רחוב} for the street name (e.g. 'הדירה שלך ברחוב {רחוב}').",
    "- Be written so it fits a man or a woman: avoid any wording that is gendered toward the owner (no אתה/את, no gendered verbs or adjectives addressed to them). Phrases like 'מקווה שהכל טוב' work.",
    "- Sound like a person typing on WhatsApp: casual, polite, 3-5 short lines, at most one emoji, no hashtags, no signature block.",
    "- Use only the two placeholders {שם} and {רחוב}, each exactly once, with nothing else in curly braces.",
    `- It's now ${String(hour).padStart(2, "0")}:00 where the agent is. If you greet with a time of day, use only '${dayGreeting(hour)}'; never another one (no 'ערב טוב' in the morning). Greeting without a time of day is also fine.`,
    "- {שם} may be left empty for owners whose name isn't known, and is then removed with the space before it ('היי {שם},' becomes 'היי,'). So put it right after the greeting word, and make sure the message still reads naturally without it.",
    "For tone, this is a message the agent wrote before: \"אהלן {שם},\\nזה קובי זיו, מקווה שהכל טוב אצלך :)\\nהדירה ב{רחוב} מתפנה להשכרה בחודשים הקרובים?\"",
  ];
  if (previous && previous.length) {
    lines.push("Write a different version from these earlier ones (different wording and structure):");
    for (const p of previous.slice(-3)) lines.push("---\n" + p);
  }
  lines.push("Return only the message text in the `message` field.");
  return callClaude({
    purpose: "generateTemplate",
    effort: "medium",
    maxTokens: 4000,
    schema: TEMPLATE_SCHEMA,
    system: "You write natural, idiomatic Israeli Hebrew.",
    content: [{ type: "text", text: lines.filter(Boolean).join("\n") }],
  });
}

const VARIANTS_SCHEMA = {
  type: "object",
  properties: { messages: { type: "array", items: { type: "string" } } },
  required: ["messages"],
  additionalProperties: false,
};

// Rewrites one approved message into `count` (1-100) versions that say the same thing in different words.
// Owners get them in rotation. Asked in batches of up to 25 at once (in parallel), so 100 versions take
// about as long as 25 and no single answer is long enough to time out; each batch leans on different openings.
const VARIANT_BATCH = 25;
const OPENINGS = [
  "היי / אהלן / שלום", "a greeting with the time of day", "a question first, then the introduction",
  "the introduction first, then the question", "short and to the point", "a little warmer and chattier",
];

async function generateVariants({ template, count, hour }) {
  hour = Number.isInteger(hour) ? hour : new Date().getHours();
  count = Math.max(1, Math.min(100, Math.round(count) || 1));
  const batches = [];
  for (let left = count; left > 0; left -= VARIANT_BATCH) batches.push(Math.min(VARIANT_BATCH, left));
  const results = await Promise.all(batches.map((n, k) => variantBatch(template, n, k, batches.length, hour)));
  const meta = { purpose: "generateVariants", count, batches: results.map((r) => r.meta) };
  const failed = results.find((r) => !r.ok);
  const messages = results.filter((r) => r.ok).flatMap((r) => r.result.messages || []);
  if (failed && !messages.length) return { ok: false, error: failed.error, meta };
  // A failed batch leaves fewer versions; the panel says how many came back.
  return { ok: true, result: { messages }, meta: { ...meta, partialError: failed ? failed.error : undefined } };
}

function variantBatch(template, count, k, total, hour) {
  const lines = [
    "Here is a WhatsApp message in Hebrew that a real-estate agent sends to apartment owners:",
    "<message>\n" + template + "\n</message>",
    `Write ${count} different versions of it, as if the agent typed each one fresh for a different owner.`,
    "Every version must:",
    "- Say the same things: same agent name, same client description, same kind of apartment wanted, same move-in time, same question. Add no new facts, offers or promises, and drop nothing important.",
    "- Keep the placeholders {שם} (owner's first name) and {רחוב} (street) exactly as written, each one at least once, and nothing else in curly braces.",
    "- Stay gender-neutral toward the owner (no אתה/את, no gendered verbs or adjectives addressed to them).",
    `- If it greets with a time of day, use only '${dayGreeting(hour)}' (it's now ${String(hour).padStart(2, "0")}:00); never another one.`,
    "- Put {שם} right after the greeting word. For owners whose name isn't known it's removed with the space before it ('היי {שם},' becomes 'היי,'), so the version must still read naturally without it.",
    "- Sound natural and casual, like the original: similar length (give or take a line), at most one emoji.",
    "Make the versions really differ from each other and from the original: vary the greeting, " +
      "the order of the sentences, the phrasing of the question, line breaks and small touches. Don't just swap one word.",
  ];
  if (total > 1) lines.push(`This is batch ${k + 1} of ${total}; other batches are written separately, so lean toward this style for most versions: ${OPENINGS[k % OPENINGS.length]}.`);
  lines.push(`Return exactly ${count} messages in the \`messages\` array.`);
  return callClaude({
    purpose: "generateVariants",
    effort: "low",
    maxTokens: 4000 + count * 400,
    schema: VARIANTS_SCHEMA,
    system: "You write natural, idiomatic Israeli Hebrew.",
    content: [{ type: "text", text: lines.join("\n") }],
  });
}

const NAMES_SCHEMA = {
  type: "object",
  properties: { names: { type: "array", items: { type: "string" } } },
  required: ["names"],
  additionalProperties: false,
};

// First names written in English letters -> how an Israeli would write them in Hebrew. Same order and count.
async function translateNames({ names }) {
  return callClaude({
    purpose: "translateNames",
    effort: "low",
    maxTokens: 4000,
    schema: NAMES_SCHEMA,
    system: "You know how Israelis write names in Hebrew.",
    content: [{
      type: "text",
      text:
        "These are first names of Israeli apartment owners, written in English letters. For each one, write it the way " +
        "it's normally written in Hebrew (e.g. Guy → גיא, Michal → מיכל, Yossi → יוסי, Itzik → איציק, John → ג'ון). " +
        "Transliterate, don't translate meanings. If a name is already in Hebrew, return it unchanged. " +
        `Return exactly ${names.length} names in the same order.\n\n` + names.map((n, i) => `${i + 1}. ${n}`).join("\n"),
    }],
  });
}
