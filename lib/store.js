// Each person's projects, notes, key people and settings, kept as one encrypted file
// per person in a private Vercel Blob store.
import crypto from "node:crypto";
import { put, get } from "@vercel/blob";
import { seal, unseal } from "./session.js";

const LEGACY = "data/store.bin"; // the single shared file used before per-person data
const empty = () => ({ projects: {}, contacts: {}, settings: {}, notes: {} });
const pathFor = email =>
  `data/u-${crypto.createHash("sha256").update(String(email).toLowerCase().trim()).digest("hex").slice(0, 32)}.bin`;

async function read(path) {
  try {
    const r = await get(path, { access: "private", useCache: false });
    if (!r) return null;
    const txt = await new Response(r.stream).text();
    return { ...empty(), ...(unseal(txt) || {}) };
  } catch (e) {
    if (String(e && e.message).match(/not.?found/i)) return null;
    throw e;
  }
}

export async function load(email, { legacyFallback = false } = {}) {
  const own = await read(pathFor(email));
  if (own) return own;
  if (legacyFallback) {
    const old = await read(LEGACY);
    if (old) return old;
  }
  return empty();
}

export const loadLegacy = () => read(LEGACY);

// How each person uses the app: a rolling list of small events, kept separately from their data.
const usagePath = email => pathFor(email).replace("data/u-", "data/usage-");
export async function loadUsage(email) {
  try {
    const r = await get(usagePath(email), { access: "private", useCache: false });
    if (!r) return [];
    return (unseal(await new Response(r.stream).text()) || {}).events || [];
  } catch (e) {
    if (String(e && e.message).match(/not.?found/i)) return [];
    throw e;
  }
}
export async function saveUsage(email, events) {
  await put(usagePath(email), seal({ events: events.slice(-3000) }), { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "text/plain" });
}

export async function save(email, data) {
  await put(pathFor(email), seal(data), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "text/plain",
  });
}
