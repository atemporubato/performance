/* Datalager för Rubato Performance.
   Sidan (artifact/budget.html) är skriven mot Claudes plattform: window.claude.use("db") och
   window.claude.use("user"). Den här filen ger samma gränssnitt men läser och skriver i Supabase:
   - varje dokument i collection "budget2027" är en rad i tabellen performance (collection, id, data jsonb)
   - doc.update(patch) slås ihop på djupet i databasen (perf_update), som i Claude
   - alla inloggade med Rubato-konto får läsa, bara admin (anvandare.roll = 'admin') får skriva
   Inloggningen är densamma som i PLM: Microsoft via Supabase, samma användartabell. */
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.58.0/+esm";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const $ = (id) => document.getElementById(id);
const err = (e, code) => { const x = new Error((e && e.message) || "db"); x.code = code || ((e && e.code) === "42501" ? "not_granted" : "unavailable"); return x; };

const listeners = new Map(); // collection -> [{ next, error }]
async function load(coll) {
  const { data, error } = await supabase.from("performance").select("id,data").eq("collection", coll);
  if (error) throw err(error);
  return { docs: data.map((r) => ({ id: r.id, data: () => r.data })), metadata: { fromCache: false } };
}
let timer = null;
function refresh() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    for (const [coll, ls] of listeners) {
      try { const snap = await load(coll); for (const l of ls) l.next(snap); }
      catch (e) { for (const l of ls) l.error && l.error(e); }
    }
  }, 300);
}

const db = {
  collection(coll) {
    return {
      onSnapshot(next, error) {
        if (!listeners.has(coll)) listeners.set(coll, []);
        listeners.get(coll).push({ next, error });
        load(coll).then(next, (e) => error && error(e));
        return () => {};
      },
    };
  },
  doc(path) {
    const [coll, id] = String(path).split("/");
    return {
      async update(patch) {
        const { error } = await supabase.rpc("perf_update", { p_collection: coll, p_id: id, p_patch: patch });
        if (error) throw err(error, /behörighet|permission|42501/i.test(error.message + error.code) ? "not_granted" : undefined);
        refresh();
      },
    };
  },
};

let me = null, roll = null;
const user = {
  async canEdit() { return roll === "admin"; },
  async isOwner() { return roll === "admin"; },
  async id() { return me ? me.id : null; },
};

// Aktiveringar per produkt (tabellen aktivering): alla inloggade läser och lägger till,
// den som lagt till en rad eller admin tar bort.
const aktListeners = [];
const aktiv = {
  async list() {
    const { data, error } = await supabase.from("aktivering").select("id,produkt,typ,datum,kommentar,antal,grupp,skapad_av,skapad_namn,skapad").order("datum");
    if (error) throw err(error);
    return data;
  },
  async add(rows) {
    const grupp = rows.length > 1 ? crypto.randomUUID() : null;
    const namn = (me && me.user_metadata && (me.user_metadata.full_name || me.user_metadata.name)) || ((me && me.email) || "").split("@")[0];
    const { error } = await supabase.from("aktivering").insert(rows.map((r) => Object.assign({}, r, { grupp, skapad_namn: namn })));
    if (error) throw err(error);
  },
  async remove(id) {
    const { error } = await supabase.from("aktivering").delete().eq("id", id);
    if (error) throw err(error);
  },
  onChange(fn) { aktListeners.push(fn); },
  me: () => (me ? me.id : null),
  isAdmin: () => roll === "admin",
};

window.claude = { use: async (name) => (name === "db" ? db : name === "user" ? user : name === "aktiv" ? aktiv : null) };

// Admin kan förhandsvisa måndagsmailet och skicka ett test till sig själv. Det riktiga utskicket görs av servern på måndagar.
function mailPreview() {
  const btn = $("perfMail"), view = $("perfMailView"), info = $("perfMailInfo"), test = $("perfMailTest"), now = $("perfMailNow");
  if (!btn || !view) return;
  const call = async (method, q) => {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch("/api/mandag" + (q || ""), { method, headers: { Authorization: "Bearer " + (session ? session.access_token : "") } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Fel " + res.status);
    return body;
  };
  const close = () => { view.hidden = true; $("perfMailFrame").srcdoc = ""; document.body.style.overflow = ""; btn.focus(); };
  btn.hidden = false;
  btn.addEventListener("click", async () => {
    view.hidden = false; document.body.style.overflow = "hidden"; info.textContent = "Hämtar…"; test.disabled = true; $("perfMailClose").focus();
    try {
      const m = await call("GET");
      $("perfMailFrame").srcdoc = m.html;
      info.textContent = "Ämne: " + m.subject + ". " + (m.aktivt ? "Skickas måndagar 09.00 till " + (m.till || []).join(", ") + "." : "Utskicket är inte påslaget än, saknar " + m.saknas.join(", ") + ". Ska gå måndagar 09.00 till " + (m.till || []).join(", ") + ".") + (m.info ? " " + m.info : "");
      test.disabled = m.saknas.length > 0;
      if (now) { now.disabled = !m.aktivt; now.dataset.till = (m.till || []).join(", "); now.dataset.arm = ""; now.textContent = "Skicka nu till " + now.dataset.till; }
    } catch (e) { info.textContent = "Kunde inte hämta mailet. " + e.message; }
  });
  test.addEventListener("click", async () => {
    test.disabled = true;
    try { const r = await call("POST", "?test=1"); info.textContent = "Testmail skickat till " + r.till + "."; }
    catch (e) { info.textContent = "Kunde inte skicka. " + e.message; }
    test.disabled = false;
  });
  // skicka till mottagaren direkt, utöver måndagens utskick: två klick så att det inte går iväg av misstag
  if (now) now.addEventListener("click", async () => {
    if (now.dataset.arm !== "1") { now.dataset.arm = "1"; now.textContent = "Skicka till " + now.dataset.till + "? Klicka igen"; return; }
    now.disabled = true; now.dataset.arm = "";
    try { const r = await call("POST", "?skicka=1"); info.textContent = "Mailet skickat till " + r.till + "."; }
    catch (e) { info.textContent = "Kunde inte skicka. " + e.message; }
    now.textContent = "Skicka nu till " + now.dataset.till; now.disabled = false;
  });
  $("perfMailClose").addEventListener("click", close);
  view.addEventListener("click", (e) => { if (e.target === view) close(); });
  view.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
}

async function start() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    $("perfLogin").hidden = false;
    $("perfLoginBtn").addEventListener("click", async () => {
      $("perfLoginBtn").disabled = true;
      await supabase.auth.signInWithOAuth({ provider: "azure", options: { scopes: "email openid profile", redirectTo: location.origin + location.pathname } });
    });
    return; // sidan startar efter inloggningen, som laddar om sidan
  }
  me = session.user;
  if (!/@atemporubato\.com$/i.test(me.email || "")) {
    $("perfLogin").hidden = false;
    $("perfLoginText").textContent = "Kontot " + (me.email || "") + " är inget Rubato-konto. Logga in med ditt @atemporubato.com-konto.";
    $("perfLoginBtn").textContent = "Logga ut";
    $("perfLoginBtn").addEventListener("click", async () => { await supabase.auth.signOut(); location.reload(); });
    return;
  }
  const { data } = await supabase.from("anvandare").select("roll").eq("id", me.id).maybeSingle();
  roll = data ? data.roll : null;
  if (roll === "admin") mailPreview();
  // Veckopulsen: veckans ekonomirapport som PDF. Modulen laddas först vid klick.
  const vp = $("perfVp");
  if (vp) { vp.hidden = false; vp.addEventListener("click", async () => { vp.disabled = true; try { const m = await import("./veckopuls.js"); await m.open({ supabase, admin: roll === "admin", email: me.email }); } finally { vp.disabled = false; } }); }
  const out = $("perfLogout");
  if (out) { out.hidden = false; out.title = me.email || ""; out.addEventListener("click", async () => { await supabase.auth.signOut(); location.reload(); }); }
  supabase.channel("performance").on("postgres_changes", { event: "*", schema: "public", table: "performance" }, refresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "aktivering" }, () => { for (const f of aktListeners) f(); }).subscribe();
  supabase.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") location.reload(); });
  window.__perfResolve();
}
start().catch((e) => { console.error(e); window.__perfResolve(); });
