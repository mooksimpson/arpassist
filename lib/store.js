// Projects, contacts and notes, kept as one encrypted file in a private Vercel Blob store.
import { put, get } from "@vercel/blob";
import { seal, unseal } from "./session.js";

const PATH = "data/store.bin";
const empty = () => ({ projects: {}, contacts: {}, settings: {}, notes: {} });

export async function load() {
  try {
    const r = await get(PATH, { access: "private", useCache: false });
    if (!r) return empty();
    const txt = await new Response(r.stream).text();
    return { ...empty(), ...(unseal(txt) || {}) };
  } catch (e) {
    if (String(e && e.message).match(/not.?found/i)) return empty();
    throw e;
  }
}

export async function save(data) {
  await put(PATH, seal(data), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "text/plain",
  });
}
