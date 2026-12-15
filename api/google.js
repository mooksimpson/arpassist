// The page calls this for calendar and email, the same way it called the Claude connectors.
import { requireUser, isAdmin } from "../lib/session.js";
import { listEvents, listCalendars, searchThreads, getThread, sendMessage } from "../lib/google.js";
import { load } from "../lib/store.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const user = requireUser(req, res);
  if (!user) return;
  const { tool, input = {}, tzOffset = 0 } = req.body || {};
  try {
    let payload;
    if (tool === "list_events") payload = await listEvents(user.rt, input, tzOffset);
    else if (tool === "list_calendars") payload = await listCalendars(user.rt);
    else if (tool === "search_threads") payload = await searchThreads(user.rt, input);
    else if (tool === "get_thread") payload = await getThread(user.rt, input);
    else if (tool === "send_message") {
      // Only send to people on the family-managed list, whatever the page asks for.
      const legacyOwners = (process.env.LEGACY_OWNERS || "").toLowerCase().split(",").map(x => x.trim());
      const store = await load(user.email, { legacyFallback: legacyOwners.includes(String(user.email).toLowerCase()) || isAdmin(user.email) });
      const ok = new Set(Object.values(store.contacts || {}).map(c => String(c.email).toLowerCase()));
      const to = [].concat(input.to || []).map(s => String(s).toLowerCase().trim());
      if (!to.length || to.some(a => !ok.has(a))) return res.status(403).json({ error: "not_a_contact" });
      const body = String(input.body || "").replace(/\s+$/, "") + "\n\n(sent via arpassist)";
      payload = await sendMessage(user.rt, { ...input, to, body });
    } else return res.status(400).json({ error: "unknown_tool" });
    res.json({ payload });
  } catch (e) {
    console.error("google", tool, e.status, e.message, String(e.detail || "").slice(0, 600));
    res.status(e.status === 401 ? 401 : 502).json({ error: e.message || "google_error", detail: String(e.detail || "").slice(0, 300) });
  }
}
