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
  const state = crypto.randomBytes(16).toString("hex");
  setCookie(res, "oauth_state", state, 600);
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
