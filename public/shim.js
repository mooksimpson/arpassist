// Connects the page to this app's own server: Google sign-in, calendar, email, Claude,
// saved data, and the browser's own speech recognition. The page asks for these with
// claude.use(name), the same way it did inside Claude.
(() => {
  const tz = () => new Date().getTimezoneOffset();

  // A family admin can look after someone else's projects, notes and settings.
  const actAs = () => { try { return localStorage.getItem("actAs") || ""; } catch { return ""; } };
  const dataHeaders = () => (actAs() ? { "X-Act-As": actAs() } : {});

  async function post(url, body, signal) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(url === "/api/data" ? dataHeaders() : {}) }, body: JSON.stringify(body), signal });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { showSignIn(); }
    if (!r.ok) { const e = new Error(j.error || "request_failed"); e.code = j.error || "request_failed"; throw e; }
    return j;
  }

  /* ---------- sign-in ---------- */
  function showSignIn() {
    if (document.getElementById("signin")) return;
    const d = document.createElement("div");
    d.id = "signin";
    d.style.cssText = "position:fixed;inset:0;z-index:50;background:var(--bg,#fff);color:var(--ink,#0d2440);display:flex;align-items:center;justify-content:center;padding:24px;text-align:center";
    d.innerHTML = '<div style="max-width:440px"><h1 style="font-size:40px;margin:0 0 12px">' + (document.title || "arpassist") + '</h1><p style="font-size:20px;margin:0 0 24px">Sign in with Google once, and this page will stay signed in on this device.</p><a href="/api/auth/login?next=' + encodeURIComponent(location.pathname) + '" style="display:inline-block;background:#ff8a1f;color:#1a0d00;font-weight:700;font-size:22px;padding:16px 28px;border-radius:14px;text-decoration:none">Sign in with Google</a></div>';
    document.body.appendChild(d);
  }
  const me = fetch("/api/me", { headers: dataHeaders(), cache: "no-store" }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  window.appUser = me;
  me.then(u => { if (!u) { if (document.body) showSignIn(); else addEventListener("DOMContentLoaded", showSignIn); } });

  /* ---------- calendar + email ---------- */
  const mcp = {
    async callTool(server, tool, input) {
      return post("/api/google", { tool, input, tzOffset: tz() });
    },
    watchTool(server, tool, input, handler, opts = {}) {
      const run = async () => {
        try { handler({ type: "data", result: await mcp.callTool(server, tool, input) }); }
        catch (e) { handler({ type: "error", error: e }); }
      };
      run();
      const t = setInterval(run, opts.refetchInterval || 600000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) run(); });
      return () => clearInterval(t);
    },
  };

  /* ---------- Claude ---------- */
  const toB64 = blob => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1]);
    r.onerror = no;
    r.readAsDataURL(blob);
  });
  async function sample(input, opts = {}) {
    const prompt = typeof input === "string" ? input : input.map(m => `${m.role}: ${m.content}`).join("\n\n");
    const images = await Promise.all((opts.images || []).map(toB64));
    const j = await post("/api/claude", {
      prompt,
      tools: (opts.tools || []).map(t => t.name),
      images,
      modelTier: opts.modelTier || "default",
      tzOffset: tz(),
      calendarIds: window.__calIds || "auto",
    }, opts.signal);
    if (opts.onText) opts.onText({ text: j.text, delta: j.text });
    return { text: j.text, truncated: false };
  }
  sample.limits = async () => ({ images: true });

  /* ---------- saved data ---------- */
  const DB = { data: null, subs: new Set(), timer: null };
  async function refresh() {
    try {
      const r = await fetch("/api/data?t=" + Date.now(), { cache: "no-store", headers: dataHeaders() });
      if (r.ok) { DB.data = await r.json(); DB.subs.forEach(f => f()); }
    } catch {}
  }
  function startPolling() {
    if (DB.timer) return;
    refresh();
    // check for changes from other devices every 20 seconds while the page is open,
    // and straight away whenever it comes back on screen
    DB.timer = setInterval(() => { if (!document.hidden) refresh(); }, 20000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
    addEventListener("focus", refresh);
    addEventListener("pageshow", refresh);
    addEventListener("online", refresh);
  }
  const snap = (id, d) => ({ id, exists: !!d, data: () => d || {}, metadata: { fromCache: false } });
  const db = {
    collection(name) {
      return {
        onSnapshot(cb) {
          const f = () => cb({ docs: Object.entries((DB.data || {})[name] || {}).map(([id, d]) => snap(id, d)), metadata: { fromCache: false } });
          DB.subs.add(f);
          if (DB.data) f();
          startPolling();
          return () => DB.subs.delete(f);
        },
      };
    },
    doc(path) {
      const [col, id] = path.split("/");
      const write = async (op, data) => {
        DB.data = await post("/api/data", { op, path, data });
        DB.subs.forEach(f => f());
      };
      return {
        set: data => write("set", data),
        delete: () => write("delete"),
        onSnapshot(cb) {
          const f = () => cb(snap(id, ((DB.data || {})[col] || {})[id]));
          DB.subs.add(f);
          if (DB.data) f();
          startPolling();
          return () => DB.subs.delete(f);
        },
      };
    },
  };

  /* ---------- speech recognition (Chrome, Edge, Safari on iPhone) ---------- */
  function makeDictation() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    let rec = null, live = false, partialCb = () => {}, finalCb = () => {}, stateCb = () => {}, stopWait = null;
    return {
      onPartial(f) { partialCb = f; },
      onFinal(f) { finalCb = f; },
      onState(f) { stateCb = f; },
      start() {
        return new Promise((ok, no) => {
          rec = new SR();
          rec.lang = navigator.language || "en-AU";
          rec.interimResults = true;
          rec.continuous = true;
          let started = false, reason = "stopped";
          live = true;
          rec.onstart = () => { started = true; stateCb({ state: "listening" }); ok(); };
          rec.onresult = ev => {
            if (!live) return;
            let guess = "";
            for (let i = ev.resultIndex; i < ev.results.length; i++) {
              const r = ev.results[i];
              if (r.isFinal) finalCb({ text: r[0].transcript });
              else guess += r[0].transcript;
            }
            partialCb({ text: guess });
          };
          rec.onerror = e => {
            reason = e.error || "error";
            if (!started) no({ code: e.error === "not-allowed" || e.error === "service-not-allowed" ? "not_granted" : e.error || "error" });
          };
          rec.onend = () => { live = false; stateCb({ state: "idle", reason }); if (stopWait) { stopWait(); stopWait = null; } };
          try { rec.start(); } catch (e) { no({ code: "busy" }); }
        });
      },
      stop() {
        return new Promise(ok => { stopWait = ok; try { rec && rec.stop(); } catch { ok(); } setTimeout(() => { live = false; }, 1500); });
      },
    };
  }

  const caps = { mcp, sample, db, dictation: makeDictation(), tts: null };
  window.claude = {
    async use(name) {
      const u = await me;
      if (!u && name !== "dictation") return null;
      return caps[name] ?? null;
    },
  };
})();
