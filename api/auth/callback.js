import { readCookies, setCookie, seal, allowed, baseUrl } from "../../lib/session.js";

const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const page = (res, msg) =>
  res
    .status(400)
    .setHeader("Content-Type", "text/html; charset=utf-8")
    .send(`<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:20px/1.5 system-ui;padding:24px;max-width:600px;margin:auto"><h1>Couldn't sign in</h1><p>${esc(msg)}</p><p><a href="/">Back</a></p>`);

export default async function handler(req, res) {
  const { code, state, error } = req.query;
  if (error) return page(res, "Sign-in was cancelled.");
  if (!code || !state || state !== readCookies(req).oauth_state) return page(res, "The sign-in link expired. Please try again.");

  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${baseUrl(req)}/api/auth/callback`,
      grant_type: "authorization_code",
    }),
  });
  const tok = await r.json();
  if (!r.ok || !tok.refresh_token) console.error("oauth token", r.status, JSON.stringify(tok).slice(0, 300), "scopes:", tok.scope);
  if (!r.ok || !tok.refresh_token) return page(res, "Google didn't give the app permission. Please try again and tick every box.");

  const who = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tok.access_token}` },
  }).then(x => x.json());

  console.log("signed in", who.email, "scopes:", tok.scope);
  const need = ["calendar.readonly", "gmail.readonly", "gmail.send"];
  const missing = need.filter(n => !String(tok.scope || "").includes(n));
  if (missing.length) {
    return res
      .status(400)
      .setHeader("Content-Type", "text/html; charset=utf-8")
      .send(`<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:20px/1.5 system-ui;padding:24px;max-width:600px;margin:auto"><h1>One more step</h1><p>Google asked which things the app may use, and some boxes weren't ticked. The app needs all of them: reading your calendar, reading your email, and sending email.</p><p>Tap the button, and on Google's screen tick <b>every</b> box (or tap <b>Select all</b>) before Continue.</p><p><a href="/api/auth/login" style="display:inline-block;background:#ff8a1f;color:#1a0d00;font-weight:700;padding:14px 24px;border-radius:12px;text-decoration:none">Try again</a></p>`);
  }
  if (!allowed(who.email)) return page(res, `${who.email} isn't on the list of people allowed to use this app.`);

  setCookie(res, "sess", seal({ rt: tok.refresh_token, email: who.email, name: who.given_name || who.name || "" }), 60 * 60 * 24 * 400);
  setCookie(res, "oauth_state", "", 0);
  const next = readCookies(req).after_login || "/";
  setCookie(res, "after_login", "", 0);
  res.redirect(302, /^\/(?!\/)[\w\-\/]*$/.test(next) ? next : "/");
}
