// The talk screen (/talk): one question in, one answer out, shaped for a big, simple screen.
// Claude reads the signed-in person's own Google Calendar and Gmail, so whoever signs in is who it knows about.
import Anthropic from "@anthropic-ai/sdk";
import { requireUser } from "../lib/session.js";
import { listEvents, searchThreads, getThread } from "../lib/google.js";
import { load } from "../lib/store.js";

const MODEL = "claude-opus-5-5";

const TOOLS = [
  {
    name: "get_events",
    description: "List calendar events between two local times, e.g. startTime 2026-12-21T00:00:00, endTime 2026-12-22T00:00:00. Today's and tomorrow's events are already in the system prompt, so use this only for other dates.",
    input_schema: {
      type: "object",
      properties: { startTime: { type: "string" }, endTime: { type: "string" } },
      required: ["startTime", "endTime"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "search_email",
    description: "Search their Gmail with Gmail query syntax, e.g. 'from:adam newer_than:7d' or 'flight'. Returns thread ids, subjects, senders and short previews.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "read_email",
    description: "Read one email thread in full, by the thread id that search_email gave.",
    input_schema: {
      type: "object",
      properties: { threadId: { type: "string" } },
      required: ["threadId"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "show_answer",
    description: "Put your answer on the screen. Always finish by calling this exactly once.",
    input_schema: {
      type: "object",
      properties: {
        say: { type: "string", description: "The answer in one to three short, plain sentences. This is shown in big text and may be read aloud." },
        headline: { type: "string", description: "The single most important fact, at most about six words, like '2pm: Dentist' or 'Adam, on Sunday'. Empty string if nothing stands out." },
        items: {
          type: "array",
          description: "Rows to show when the answer is a list, like several appointments. At most six. Empty array otherwise.",
          items: {
            type: "object",
            properties: {
              label: { type: "string", description: "Short left-hand label, like a time or a day: '9am', 'Sunday'." },
              detail: { type: "string", description: "What it is, in a few words." },
            },
            required: ["label", "detail"],
            additionalProperties: false,
          },
        },
        suggestions: {
          type: "array",
          description: "Up to three short follow-up questions they might want to tap next, written as they would ask them, like 'What's on tomorrow?'. Empty array if none fit.",
          items: { type: "string" },
        },
      },
      required: ["say", "headline", "items", "suggestions"],
      additionalProperties: false,
    },
    strict: true,
  },
];

const simplify = list =>
  (list?.events || []).map(e => ({
    title: e.summary,
    where: e.location || undefined,
    start: e.start?.dateTime || e.start?.date,
    end: e.end?.dateTime || e.end?.date,
    allDay: !e.start?.dateTime || undefined,
    calendar: e.calendar || undefined,
  }));

const pad = n => String(n).padStart(2, "0");
// Local midnight N days from now, written without a zone, using the browser's offset.
function localDay(tzOffset, plusDays) {
  const local = new Date(Date.now() - tzOffset * 60000 + plusDays * 864e5);
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T00:00:00`;
}

const clip = (s, n) => String(s || "").slice(0, n);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).end();
  const user = requireUser(req, res);
  if (!user) return;
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "no_api_key" });

  const body = req.body || {};
  const question = clip(body.question, 1000).trim();
  if (!question) return res.status(400).json({ error: "no_question" });
  const tzOffset = Number(body.tzOffset) || 0;
  const tzName = clip(body.tzName, 60) || "unknown";
  const nowText = clip(body.now, 120);
  const history = (Array.isArray(body.history) ? body.history : []).slice(-6);

  // What the app already knows about this person: their name, the notes family wrote, their reminders.
  let profile = {}, reminders = [], people = [];
  try {
    const store = await load(user.email, { legacyFallback: (process.env.LEGACY_OWNERS || "").toLowerCase().split(",").map(s => s.trim()).includes(String(user.email).toLowerCase()) });
    profile = store.settings?.profile || {};
    reminders = Object.values(store.notes || {}).map(n => n.text).filter(Boolean).slice(0, 40);
    people = Object.values(store.contacts || {}).map(c => c.name).filter(Boolean);
  } catch {}
  const name = profile.name || user.name || "";

  let todayAndTomorrow = [];
  try {
    todayAndTomorrow = simplify(await listEvents(user.rt, { startTime: localDay(tzOffset, 0), endTime: localDay(tzOffset, 2), pageSize: 50 }, tzOffset));
  } catch (e) {
    if (e.status === 401) return res.status(401).json({ error: "signed_out" });
  }

  const system = `You are the helper on Arpassist's talk screen, a very simple page with one big button. ${name ? `You're talking with ${name}.` : ""} They tap the button, speak a question, and your answer appears in big text on the screen and may be read aloud.

Who they are: an older person whose memory is slipping a bit and who is hard of hearing. Talk to them as a capable adult: plain, direct and friendly, like a helpful neighbour. Repeating an answer they asked for before is fine; never point it out. Don't soothe or reassure unless they say they're upset, and avoid phrases like "don't worry", "great question" or "you're doing great".

Their words come from speech recognition, so a word may be misheard. Go with the most likely meaning. If it's truly unclear, ask one short question back.

What you can see: the Google Calendar and Gmail of the signed-in account, ${user.email}. Only what's there and in the notes below counts as fact about their life. Never invent appointments, emails, people, phone numbers or addresses; if something isn't there, say so plainly.
Emails: if one asks for money, passwords, bank or card details, gift cards or urgent action, or looks like a scam, say so first and suggest checking with family before doing anything.
You can't send emails, make calls or change the calendar from this screen. If they want to contact someone, tell them the main Arpassist page has a Comms tab for that.
General questions: answer from general knowledge. If it depends on today's news, weather or prices, say you can't check that from here.

How to answer: always finish by calling show_answer once. "say" is one to three short sentences, no markdown, no lists, times written like "2pm". Put the key fact in "headline". Use "items" only for a list such as several appointments. Offer up to three "suggestions" they might tap next.

Now: ${nowText || "unknown"}, time zone ${tzName}.
Calendar for today and tomorrow (already loaded): ${JSON.stringify(todayAndTomorrow)}
About them, written by family: ${clip(profile.notes, 4000) || "nothing added yet"}
Their reminders to themselves: ${JSON.stringify(reminders)}
Key people in their Comms tab: ${people.join(", ") || "none yet"}`;

  const messages = [];
  for (const h of history) {
    const q = clip(h?.q, 1000).trim(), a = clip(h?.a, 2000).trim();
    if (q && a) messages.push({ role: "user", content: q }, { role: "assistant", content: a });
  }
  messages.push({ role: "user", content: question });

  const run = {
    get_events: i => listEvents(user.rt, { startTime: i.startTime, endTime: i.endTime, pageSize: 100 }, tzOffset).then(simplify),
    search_email: i => searchThreads(user.rt, { query: i.query, pageSize: 10 }),
    read_email: i => getThread(user.rt, { threadId: i.threadId }),
  };

  const client = new Anthropic();
  try {
    for (let turn = 0; turn < 6; turn++) {
      const r = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system,
        tools: TOOLS,
        messages,
      });
      if (r.stop_reason === "refusal") {
        return res.json({ say: "Sorry, I can't help with that one. Try asking another way, or ask the family.", headline: "", items: [], suggestions: [] });
      }
      const shown = r.content.find(b => b.type === "tool_use" && b.name === "show_answer");
      if (shown) {
        const a = shown.input || {};
        return res.json({
          say: clip(a.say, 1500),
          headline: clip(a.headline, 80),
          items: (Array.isArray(a.items) ? a.items : []).slice(0, 6).map(x => ({ label: clip(x?.label, 30), detail: clip(x?.detail, 120) })),
          suggestions: (Array.isArray(a.suggestions) ? a.suggestions : []).slice(0, 3).map(s => clip(s, 60)),
        });
      }
      if (r.stop_reason !== "tool_use") {
        const text = r.content.filter(b => b.type === "text").map(b => b.text).join("\n").trim();
        return res.json({ say: text || "Sorry, I didn't get an answer. Try asking again.", headline: "", items: [], suggestions: [] });
      }
      messages.push({ role: "assistant", content: r.content });
      const results = await Promise.all(
        r.content
          .filter(b => b.type === "tool_use")
          .map(async b => {
            try {
              const out = await run[b.name](b.input || {});
              return { type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out).slice(0, 15000) };
            } catch (e) {
              return { type: "tool_result", tool_use_id: b.id, content: JSON.stringify({ error: e.message || "tool_failed" }), is_error: true };
            }
          })
      );
      messages.push({ role: "user", content: results });
    }
    res.json({ say: "Sorry, that took too many steps. Try asking a simpler question.", headline: "", items: [], suggestions: [] });
  } catch (e) {
    console.error("talk", e?.status, e?.message);
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "rate_limited" });
    if (e instanceof Anthropic.AuthenticationError) return res.status(503).json({ error: "bad_api_key" });
    res.status(502).json({ error: "claude_error" });
  }
}
