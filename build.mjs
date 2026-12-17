// Makes /notes (Arpassist Reminders): the same page as the main app, opened in notes-only mode,
// with its own name and home-screen icon.
import fs from "node:fs";
let h = fs.readFileSync("public/index.html", "utf8");
const swap = (a, b) => { if (!h.includes(a)) throw new Error("build: missing " + a); h = h.replace(a, b); };
swap("<title>arpassist</title>", "<title>Arpassist Reminders</title>");
swap('<meta name="apple-mobile-web-app-title" content="arpassist">', '<meta name="apple-mobile-web-app-title" content="Arpassist Reminders">');
h = h.replaceAll("/img/icon-arpassist.png", "/img/icon-arpreminders.png");
swap('<script src="/shim.js"></script>', '<script>window.NOTES_ONLY = true;</script>\n<script src="/shim.js"></script>');
fs.mkdirSync("public/notes", { recursive: true });
fs.writeFileSync("public/notes/index.html", h);
console.log("built public/notes/index.html");
