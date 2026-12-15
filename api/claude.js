// Asks Claude. The page sends the prompt it built; tools run here against the user's Google account.
import Anthropic from "@anthropic-ai/sdk";
import { requireUser } from "../lib/session.js";
import { listEvents, searchThreads, getThread } from "../lib/google.js";

const MODELS = { quick: "claude-haiku-5-5", default: "claude-sonnet-5-5", complex: "claude-sonnet-5-5" };

const TOOLS = {
  get_events: {
    description: "List Google Calendar events between two local times, e.g. startTime 2026-12-15T00:00:00. Use for dates beyond today and tomorrow.",
    input_schema: { type: "object", properties: { startTime: { type: "string" }, endTime: { type: "string" } }, required: ["startTime", "endTime"] },
    run: (u, i, tz, ctx) => listEvents(u.rt, { startTime: i.startTime, endTime: i.endTime, pageSize: 100, calendarIds: ctx.calendarIds }, tz),
  },
  search_email: {
    description: "Search Gmail with Gmail query syntax, e.g. 'from:adam newer_than:7d'. Returns thread ids, subjects, senders and snippets. Don't copy email addresses from these previews.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    run: (u, i) => searchThreads(u.rt, { query: i.query, pageSize: 15 }),
  },
  read_thread: {
    description: "Read one email thread in full by its thread id. Copy email addresses only from here.",
    input_schema: { type: "object", properties: { threadId: { type: "string" } }, required: ["threadId"] },
    run: (u, i) => getThread(u.rt, { threadId: i.threadId }),
  },
};


export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const user = requireUser(req, res);
  if (!user) return;
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "no_api_key" });

  const { prompt, tools = [], images = [], modelTier = "default", tzOffset = 0, calendarIds = "auto" } = req.body || {};
  if (!prompt || typeof prompt !== "string") return res.status(400).json({ error: "no_prompt" });

  const client = new Anthropic();
  const toolDefs = tools.filter(n => TOOLS[n]).map(n => ({ name: n, description: TOOLS[n].description, input_schema: TOOLS[n].input_schema }));
  const content = [
    ...images.slice(0, 2).map(b64 => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } })),
    { type: "text", text: prompt },
  ];
  const messages = [{ role: "user", content }];

  try {
    for (let turn = 0; turn < 8; turn++) {
      const r = await client.messages.create({
        model: MODELS[modelTier] || MODELS.default,
        max_tokens: 1200,
        messages,
        ...(toolDefs.length ? { tools: toolDefs } : {}),
      });
      if (r.stop_reason !== "tool_use") {
        const text = r.content.filter(b => b.type === "text").map(b => b.text).join("\n").trim();
        return res.json({ text });
      }
      messages.push({ role: "assistant", content: r.content });
      const results = [];
      for (const b of r.content) {
        if (b.type !== "tool_use") continue;
        let out;
        try {
          out = JSON.stringify(await TOOLS[b.name].run(user, b.input || {}, tzOffset, { calendarIds })).slice(0, 15000);
        } catch (e) {
          out = JSON.stringify({ error: e.message || "tool_failed" });
        }
        results.push({ type: "tool_result", tool_use_id: b.id, content: out });
      }
      messages.push({ role: "user", content: results });
    }
    res.json({ text: "Sorry, that took too many steps. Try asking a simpler question." });
  } catch (e) {
    const code = e.status === 429 ? "rate_limited" : "claude_error";
    res.status(e.status === 429 ? 429 : 502).json({ error: code });
  }
}
