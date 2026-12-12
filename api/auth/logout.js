import { setCookie } from "../../lib/session.js";

export default function handler(req, res) {
  setCookie(res, "sess", "", 0);
  res.redirect(302, "/");
}
