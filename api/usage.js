// POST: the app reports what the signed-in person did (batched).
// GET: a family admin reads how someone has been using it, to spot what's confusing.
import { requireUser, isAdmin, dataOwner } from "../lib/session.js";
import { loadUsage, saveUsage } from "../lib/store.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const user = requireUser(req, res);
  if (!user) return;
  try {
    if (req.method === "POST") {
      const incoming = Array.isArray(req.body?.events) ? req.body.events.slice(0, 200) : [];
      const clean = incoming
        .filter(e => e && typeof e.type === "string")
        .map(e => ({ t: Number(e.t) || Date.now(), type: e.type.slice(0, 40), d: e.d == null ? "" : String(e.d).slice(0, 300), dev: String(e.dev || "").slice(0, 10) }));
      if (clean.length) {
        // An admin looking after someone else is logged as themselves, never as that person.
        const who = String(user.email).toLowerCase();
        await saveUsage(who, [...(await loadUsage(who)), ...clean]);
      }
      return res.json({ ok: true });
    }
    if (req.method === "GET") {
      if (!isAdmin(user.email)) return res.status(403).json({ error: "admins_only" });
      const owner = dataOwner(req, user);
      const since = Date.now() - 30 * 864e5;
      return res.json({ owner, events: (await loadUsage(owner)).filter(e => e.t >= since) });
    }
    res.status(405).end();
  } catch (e) {
    console.error("usage", e && e.message);
    res.status(500).json({ error: "usage_error" });
  }
}
