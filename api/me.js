import { requireUser } from "../lib/session.js";

export default function handler(req, res) {
  const u = requireUser(req, res);
  if (!u) return;
  res.json({ email: u.email, name: u.name });
}
