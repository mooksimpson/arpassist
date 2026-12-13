// Sign-in cookie: the Google refresh token, encrypted with SESSION_SECRET.
import crypto from "node:crypto";

const key = () => crypto.createHash("sha256").update(process.env.SESSION_SECRET || "").digest();

export function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64url");
}

export function unseal(s) {
  try {
    const b = Buffer.from(s, "base64url");
    const d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"));
  } catch {
    return null;
  }
}

export function readCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function setCookie(res, name, value, maxAgeSeconds) {
  const c = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
  const prev = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", prev ? [].concat(prev, c) : c);
}

export function allowed(email) {
  const list = (process.env.ALLOWED_EMAILS || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  return !!email && list.includes(String(email).toLowerCase());
}

export function allowedList() {
  return (process.env.ALLOWED_EMAILS || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
}

// Family admins can view and edit another allowed person's data. Defaults to the first allowed email.
export function isAdmin(email) {
  const admins = (process.env.ADMIN_EMAILS || allowedList()[0] || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
  return !!email && admins.includes(String(email).toLowerCase());
}

// Whose data this request is about: the user's own, or (for an admin) the person chosen in Settings.
export function dataOwner(req, user) {
  const want = String(req.headers["x-act-as"] || "").toLowerCase().trim();
  if (want && want !== String(user.email).toLowerCase() && isAdmin(user.email) && allowed(want)) return want;
  return String(user.email).toLowerCase();
}

// Returns the signed-in user, or sends a 401 and returns null.
export function requireUser(req, res) {
  const s = readCookies(req).sess;
  const user = s ? unseal(s) : null;
  if (!user || !user.rt || !allowed(user.email)) {
    res.status(401).json({ error: "signed_out" });
    return null;
  }
  return user;
}

export function baseUrl(req) {
  const proto = req.headers["x-forwarded-proto"] || "https";
  return `${proto}://${req.headers["x-forwarded-host"] || req.headers.host}`;
}
