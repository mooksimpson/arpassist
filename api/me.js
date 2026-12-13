import { requireUser, isAdmin, allowedList, dataOwner } from "../lib/session.js";

export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const u = requireUser(req, res);
  if (!u) return;
  const admin = isAdmin(u.email);
  res.json({ email: u.email, name: u.name, admin, users: admin ? allowedList() : [], viewing: dataOwner(req, u) });
}
