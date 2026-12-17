import crypto from "node:crypto";
import { setCookie, baseUrl } from "../../lib/session.js";

const SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
].join(" ");

export default function handler(req, res) {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return res
      .status(503)
      .setHeader("Content-Type", "text/html; charset=utf-8")
      .send('<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:20px/1.5 system-ui;padding:24px;max-width:600px;margin:auto"><h1>Not set up yet</h1><p>Google sign-in hasn\'t been connected. Family need to add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel, then redeploy.</p><p><a href="/">Back</a></p>');
  }
  const state = crypto.randomBytes(16).toString("hex");
  setCookie(res, "oauth_state", state, 600);
  const next = String(req.query.next || "/");
  setCookie(res, "after_login", /^\/(?!\/)[\w\-\/]*$/.test(next) ? next : "/", 600);
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: `${baseUrl(req)}/api/auth/callback`,
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    prompt: "consent",
    state,
  });
  res.redirect(302, `https://accounts.google.com/o/oauth2/v2/auth?${p}`);
}
