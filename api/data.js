// Projects, contacts and settings. GET returns everything; POST sets or deletes one item.
import { requireUser, isAdmin, dataOwner } from "../lib/session.js";
import { load, save, loadLegacy } from "../lib/store.js";

const COLLECTIONS = new Set(["projects", "contacts", "settings", "notes"]);

// One-time starter list of key people, added once and then editable in Settings.
const SEED = [
  { id: "seed-ml", name: "ML", phone: "0419812160", email: "marysimpson39@gmail.com" },
  { id: "seed-mark", name: "Mark", phone: "0406470964", email: "mooksimpson@gmail.com" },
  { id: "seed-adam", name: "Adam", phone: "0425223263", email: "" },
];
async function seedOnce(owner, store) {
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
  await save(owner, store);
  return store;
}

// One-time: copy in anything from the old shared file that this person's own file doesn't have yet.
async function mergeLegacyOnce(owner, store, legacyOwner) {
  if (!legacyOwner || store.settings?.migrated?.legacy1) return store;
  const old = await loadLegacy();
  if (old) {
    for (const col of ["projects", "contacts", "notes"]) {
      store[col] = store[col] || {};
      for (const [id, item] of Object.entries(old[col] || {})) if (!store[col][id]) store[col][id] = item;
    }
    const mine = store.settings?.profile, theirs = old.settings?.profile;
    if (theirs && (!mine || (!mine.name && !mine.notes))) store.settings = { ...(store.settings || {}), profile: theirs };
  }
  store.settings = { ...(store.settings || {}), migrated: { legacy1: true } };
  await save(owner, store);
  return store;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const user = requireUser(req, res);
  if (!user) return;
  try {
    const owner = dataOwner(req, user);
    // People who used the app before everyone had their own data start from that shared copy.
    const legacyOwners = (process.env.LEGACY_OWNERS || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
    const legacyFallback = legacyOwners.includes(owner) || (!legacyOwners.length && isAdmin(owner));
    if (req.method === "GET") {
      const store = await mergeLegacyOnce(owner, await load(owner, { legacyFallback }), legacyOwners.includes(owner));
      // Starter key people only for the people being looked after, not for family admins.
      return res.json(isAdmin(owner) ? store : await seedOnce(owner, store));
    }
    if (req.method !== "POST") return res.status(405).end();
    const { op, path, data } = req.body || {};
    const [col, id] = String(path || "").split("/");
    if (!COLLECTIONS.has(col) || !id || !/^[\w-]{1,64}$/.test(id)) return res.status(400).json({ error: "bad_path" });
    const store = await mergeLegacyOnce(owner, await load(owner, { legacyFallback }), legacyOwners.includes(owner));
    store[col] = store[col] || {};
    if (op === "set") {
      if (!data || typeof data !== "object") return res.status(400).json({ error: "bad_data" });
      store[col][id] = data;
    } else if (op === "delete") delete store[col][id];
    else return res.status(400).json({ error: "bad_op" });
    await save(owner, store);
    res.json(store);
  } catch (e) {
    console.error("data", e && e.message);
    res.status(500).json({ error: "store_error" });
  }
}
