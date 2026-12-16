// Small wrappers around the Google Calendar and Gmail APIs.
// Shapes returned match what the page already expects.

const tokens = new Map(); // refresh token -> { at, exp }

export async function accessToken(rt) {
  const hit = tokens.get(rt);
  if (hit && hit.exp > Date.now() + 60_000) return hit.at;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: rt,
      grant_type: "refresh_token",
    }),
  });
  const j = await r.json();
  if (!r.ok) {
    const e = new Error("google_auth");
    e.status = 401;
    throw e;
  }
  tokens.set(rt, { at: j.access_token, exp: Date.now() + j.expires_in * 1000 });
  return j.access_token;
}

async function gapi(rt, url, opts = {}) {
  const at = await accessToken(rt);
  const r = await fetch(url, {
    ...opts,
    headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  if (!r.ok) {
    const e = new Error(`google_${r.status}`);
    e.status = r.status;
    e.detail = await r.text().catch(() => "");
    throw e;
  }
  return r.json();
}

// "2026-12-15T00:00:00" (local, no zone) + browser offset -> RFC 3339
export function withOffset(s, tzOffsetMin) {
  if (!s) return s;
  if (/[zZ]|[+-]\d\d:\d\d$/.test(s)) return s;
  const off = -(tzOffsetMin || 0); // getTimezoneOffset is minutes behind UTC
  const sign = off >= 0 ? "+" : "-";
  const a = Math.abs(off);
  const full = s.length === 16 ? s + ":00" : s;
  return `${full}${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

// Calendars this person can see in Google Calendar (their own and any shared with them).
export async function listCalendars(rt) {
  const j = await gapi(rt, "https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=250");
  return {
    calendars: (j.items || []).map(c => ({
      id: c.id,
      name: c.summaryOverride || c.summary || c.id,
      primary: !!c.primary,
      shownInGoogle: c.selected !== false,
      colour: c.backgroundColor || "",
    })),
  };
}

// Calendars that are noise by default: public holidays, birthdays, week numbers.
const NOISE = /#holiday@|#contacts@|#weeknum@|addressbook#/;

// "auto" = his main calendar plus every calendar he has ticked in Google Calendar, minus the noise.
async function resolveCalendars(rt, calendarIds) {
  const { calendars } = await listCalendars(rt);
  if (Array.isArray(calendarIds) && calendarIds.length) {
    const byId = new Map(calendars.map(c => [c.id, c]));
    return calendarIds.map(id => byId.get(id) || { id, name: "" });
  }
  return calendars.filter(c => c.primary || (c.shownInGoogle && !NOISE.test(c.id)));
}

export async function listEvents(rt, { startTime, endTime, pageSize = 50, calendarIds = "auto" }, tzOffset) {
  const cals = await resolveCalendars(rt, calendarIds);
  const lists = await Promise.all(
    cals.map(async c => {
      const p = new URLSearchParams({
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: String(Math.min(pageSize, 250)),
        timeMin: withOffset(startTime, tzOffset) || new Date().toISOString(),
      });
      if (endTime) p.set("timeMax", withOffset(endTime, tzOffset));
      try {
        const j = await gapi(rt, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events?${p}`);
        return (j.items || [])
          .filter(e => e.status !== "cancelled")
          .map(e => ({
            summary: e.summary || "",
            location: e.location || "",
            start: e.start,
            end: e.end,
            calendar: c.primary ? "" : c.name,
            colour: c.colour || "",
          }));
      } catch {
        return []; // one calendar failing shouldn't hide the rest
      }
    })
  );
  const key = e => e.start?.dateTime || e.start?.date || "";
  return { events: lists.flat().sort((a, b) => key(a).localeCompare(key(b))) };
}

const header = (m, name) =>
  ((m.payload && m.payload.headers) || []).find(h => h.name.toLowerCase() === name.toLowerCase())?.value || "";

export async function searchThreads(rt, { query, pageSize = 10 }) {
  const p = new URLSearchParams({ q: query || "", maxResults: String(Math.min(pageSize, 20)) });
  const j = await gapi(rt, `https://gmail.googleapis.com/gmail/v1/users/me/threads?${p}`);
  const ids = (j.threads || []).map(t => t.id);
  const threads = await Promise.all(
    ids.map(async id => {
      const t = await gapi(
        rt,
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`
      );
      const last = (t.messages || [])[t.messages.length - 1] || {};
      return { id, subject: header(last, "Subject"), sender: header(last, "From"), date: header(last, "Date"), snippet: last.snippet || "" };
    })
  );
  return { threads };
}

const b64 = s => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

function bodyText(part) {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) return b64(part.body.data);
  let html = "";
  for (const p of part.parts || []) {
    const t = bodyText(p);
    if (t && p.mimeType !== "text/html") return t;
    if (p.mimeType === "text/html" && p.body?.data) html = b64(p.body.data);
  }
  if (!html && part.mimeType === "text/html" && part.body?.data) html = b64(part.body.data);
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function getThread(rt, { threadId }) {
  const t = await gapi(rt, `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}?format=full`);
  return {
    id: t.id,
    messages: (t.messages || []).map(m => ({
      id: m.id,
      sender: header(m, "From"),
      subject: header(m, "Subject"),
      date: header(m, "Date"),
      messageId: header(m, "Message-ID"),
      plaintextBody: bodyText(m.payload).slice(0, 20000),
    })),
  };
}

const enc = s => `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;

export async function sendMessage(rt, { to, subject, body, replyThreadId }) {
  const lines = [
    `To: ${to.join(", ")}`,
    `Subject: ${enc(subject || "")}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  if (replyThreadId) {
    const t = await getThread(rt, { threadId: replyThreadId });
    const last = t.messages[t.messages.length - 1];
    if (last?.messageId) lines.push(`In-Reply-To: ${last.messageId}`, `References: ${last.messageId}`);
  }
  const raw = lines.join("\r\n") + "\r\n\r\n" + Buffer.from(body || "", "utf8").toString("base64");
  const payload = { raw: Buffer.from(raw, "utf8").toString("base64url") };
  if (replyThreadId) payload.threadId = replyThreadId;
  return gapi(rt, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
