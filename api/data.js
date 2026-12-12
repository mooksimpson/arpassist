// Projects, contacts and settings. GET returns everything; POST sets or deletes one item.
import { requireUser } from "../lib/session.js";
import { load, save } from "../lib/store.js";

const COLLECTIONS = new Set(["projects", "contacts", "settings"]);

export default async function handler(req, res) {
  const user = requireUser(req, res);
  if (!user) return;
  try {
    if (req.method === "GET") return res.json(await load());
    if (req.method !== "POST") return res.status(405).end();
    const { op, path, data } = req.body || {};
    const [col, id] = String(path || "").split("/");
    if (!COLLECTIONS.has(col) || !id || !/^[\w-]{1,64}$/.test(id)) return res.status(400).json({ error: "bad_path" });
    const store = await load();
    store[col] = store[col] || {};
    if (op === "set") {
      if (!data || typeof data !== "object") return res.status(400).json({ error: "bad_data" });
      store[col][id] = data;
    } else if (op === "delete") delete store[col][id];
    else return res.status(400).json({ error: "bad_op" });
    await save(store);
    res.json(store);
  } catch (e) {
    res.status(500).json({ error: "store_error" });
  }
}
