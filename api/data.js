// Projects, contacts and settings. GET returns everything; POST sets or deletes one item.
import { requireUser } from "../lib/session.js";
import { load, save } from "../lib/store.js";

const COLLECTIONS = new Set(["projects", "contacts", "settings", "notes"]);

// One-time starter list of key people, added once and then editable in Settings.
const SEED = [
  { id: "seed-ml", name: "ML", phone: "0419812160", email: "marysimpson39@gmail.com" },
  { id: "seed-mark", name: "Mark", phone: "0406470964", email: "mooksimpson@gmail.com" },
  { id: "seed-adam", name: "Adam", phone: "0425223263", email: "" },
];
async function seedOnce(store) {
  if (store.settings?.seeded?.people1) return store;
  store.contacts = store.contacts || {};
  const have = Object.values(store.contacts);
  const norm = s => String(s || "").toLowerCase().trim();
  for (const { id, ...p } of SEED) {
    const same = have.find(c => norm(c.name) === norm(p.name) || (p.email && norm(c.email) === p.email));
    if (same) Object.assign(same, { phone: same.phone || p.phone, email: same.email || p.email });
    else store.contacts[id] = p;
  }
  store.settings = store.settings || {};
  store.settings.seeded = { people1: true };
  await save(store);
  return store;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const user = requireUser(req, res);
  if (!user) return;
  try {
    if (req.method === "GET") return res.json(await seedOnce(await load()));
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
