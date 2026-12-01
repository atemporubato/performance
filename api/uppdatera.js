/* Daglig uppdatering av sidans data (Vercel cron, se vercel.json).
   GET /api/uppdatera                 – cron (Authorization: Bearer CRON_SECRET)
   GET /api/uppdatera?token=<token>   – admin kan köra den för hand med sin Supabase-token
   Läser sellthrough, lager och utfall ur tabellen performance, uppdaterar dem från Shopify och
   Windsor.ai och skriver tillbaka. Resten av budgeten (antaganden, kostnader, inköp …) rörs inte.
   Miljövariabler: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, SHOPIFY_STORE,
   SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, WINDSOR_API_KEY, CRON_SECRET, och för bokföringen
   FORTNOX_CLIENT_ID, FORTNOX_CLIENT_SECRET, FORTNOX_TENANT_ID. */

const R = require("./_lib/refresh");
const FX = require("./_lib/fortnox");
const M = require("./_lib/mandag");
const COLL = "budget2027";
const API = "2025-10"; // shopifyqlQuery kräver 2025-10 eller senare
const { env, sb, isAdmin } = require("./_lib/supa");

/* ---------- Shopify Admin (client credentials, samma app som PLM) ---------- */
let tokenCache = null;
async function shopifyToken() {
  if (tokenCache && tokenCache.exp > Date.now()) return tokenCache.token;
  const res = await fetch(`https://${env("SHOPIFY_STORE")}/admin/oauth/access_token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grant_type: "client_credentials", client_id: env("SHOPIFY_CLIENT_ID"), client_secret: env("SHOPIFY_CLIENT_SECRET") }) });
  const body = await res.json();
  if (!body.access_token) throw new Error("Shopify-inloggningen misslyckades: " + JSON.stringify(body).slice(0, 200));
  tokenCache = { token: body.access_token, exp: Date.now() + 20 * 60 * 1000 };
  return body.access_token;
}
async function gql(query, variables = {}) {
  const token = await shopifyToken();
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://${env("SHOPIFY_STORE")}/admin/api/${API}/graphql.json`, { method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token }, body: JSON.stringify({ query, variables }) });
    const body = await res.json();
    if (body.errors && JSON.stringify(body.errors).includes("THROTTLED") && attempt < 5) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue; }
    if (body.errors) throw new Error("Shopify: " + JSON.stringify(body.errors).slice(0, 400));
    return body.data;
  }
}
async function shopifyql(q) {
  const d = await gql(`query($q:String!){ shopifyqlQuery(query:$q){ tableData{ columns{ name dataType } rows } parseErrors } }`, { q });
  const r = d.shopifyqlQuery;
  if (r.parseErrors && r.parseErrors.length) throw new Error("ShopifyQL: " + JSON.stringify(r.parseErrors).slice(0, 300) + " i " + q);
  return r;
}

/* ---------- Windsor.ai (Meta, GA4, Klaviyo) ---------- */
async function windsor(connector, fields, from, to) {
  const u = new URL("https://connectors.windsor.ai/" + connector);
  u.searchParams.set("api_key", env("WINDSOR_API_KEY"));
  u.searchParams.set("date_from", from); u.searchParams.set("date_to", to);
  u.searchParams.set("fields", fields.join(","));
  const res = await fetch(u);
  const text = await res.text();
  if (!res.ok) throw new Error("Windsor " + connector + " " + res.status + ": " + text.slice(0, 200));
  const body = JSON.parse(text);
  return Array.isArray(body) ? body : body.data || [];
}

module.exports = async (req, res) => {
  try {
    const auth = String(req.headers.authorization || "");
    const ok = (process.env.CRON_SECRET && auth === "Bearer " + process.env.CRON_SECRET) || (await isAdmin(String((req.query || {}).token || auth.replace(/^Bearer\s+/i, ""))));
    if (!ok) { res.status(401).json({ error: "Ingen behörighet" }); return; }

    const D = R.stockholmDate();
    const rows = await sb(`performance?select=id,data&collection=eq.${COLL}&id=in.(sellthrough,lager,utfall,bokforing,mandagsmail)`);
    const docs = Object.fromEntries(rows.map((r) => [r.id, r.data]));
    const out = { datum: D, uppdaterat: [], fel: [] };
    const save = async (id, data) => { await sb(`performance?collection=eq.${COLL}&id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ data }) }); out.uppdaterat.push(id); };

    // drop-taggar och lanseringsdatum för lagrets ålder
    const launchByTag = { SS26DROP1: "2026-03-26", SS26DROP2: "2026-05-07", AW26DROP1: "2026-09-17", AW26DROP2: "2026-11-05", AW26COATS: "2026-11-26" };

    if (docs.sellthrough) {
      try {
        const st = await R.sellthrough(docs.sellthrough, shopifyql, gql, D);
        const extra = await R.sellthroughExtra(st, shopifyql, process.env.WINDSOR_API_KEY ? windsor : null, D);
        out.fel.push(...extra.map((x) => "sellthrough: " + x));
        for (const d of st.drops || []) if (d.tag) launchByTag[String(d.tag).toUpperCase()] = d.lansering;
        await save("sellthrough", st);
      } catch (e) { out.fel.push("sellthrough: " + e.message); }
    }
    if (docs.lager) {
      try { await save("lager", await R.lager(docs.lager, shopifyql, gql, D, launchByTag)); }
      catch (e) { out.fel.push("lager: " + e.message); }
    }
    if (docs.utfall) {
      try {
        const { doc, errors } = await R.utfall(docs.utfall, shopifyql, process.env.WINDSOR_API_KEY ? windsor : null, D);
        out.fel.push(...errors.map((x) => "utfall: " + x));
        await save("utfall", doc);
      } catch (e) { out.fel.push("utfall: " + e.message); }
    }
    if (process.env.FORTNOX_TENANT_ID && process.env.FORTNOX_CLIENT_ID) {
      try {
        const bok = await FX.bokforing(docs.bokforing || {}, D);
        await sb("performance", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ collection: COLL, id: "bokforing", data: bok }) });
        out.uppdaterat.push("bokforing");
      } catch (e) { out.fel.push("bokforing: " + e.message); }
    } else out.fel.push("bokforing: Fortnox är inte kopplat än (FORTNOX_CLIENT_ID, FORTNOX_CLIENT_SECRET, FORTNOX_TENANT_ID)");
    // Måndagar: mailet med veckans aktiveringar, efter att siffrorna är hämtade. Skickas en gång per vecka.
    if (docs.sellthrough && new Date(D + "T12:00:00Z").getUTCDay() === 1) {
      try {
        const prev = docs.mandagsmail || {}, vecka = M.weekKey(D), cfg = M.config();
        let akt = [];
        try { akt = await sb("aktivering?select=produkt,typ,datum,kommentar,antal,skapad_namn&order=datum"); } catch (e) { out.fel.push("måndagsmail: tabellen aktivering går inte att läsa"); }
        // förra måndagens förslag följs upp i mailet; körs uppdateringen om samma måndag används samma lista igen
        const roll = prev.vecka !== vecka, skicka = cfg.aktivt && prev.skickad !== vecka;
        const fg = roll ? { forslag: prev.forslag, datum: prev.datum } : { forslag: prev.forra, datum: prev.forraDatum };
        if (roll || skicka) {
          const mail = M.build(docs.sellthrough, akt, fg, D);
          const doc = { vecka, datum: D, forslag: mail.forslag, forra: fg.forslag || null, forraDatum: fg.datum || null, skickad: prev.skickad || null };
          if (skicka) { await M.send(cfg.till, mail.subject, mail.html); doc.skickad = vecka; out.uppdaterat.push("måndagsmail till " + cfg.till.length); }
          await sb("performance", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ collection: COLL, id: "mandagsmail", data: doc }) });
        }
        if (!cfg.aktivt) out.fel.push("måndagsmail: inte skickat, saknar " + (cfg.saknas.join(", ") || "giltiga adresser i MAIL_TILL"));
      } catch (e) { out.fel.push("måndagsmail: " + e.message); }
    }
    console.log(JSON.stringify(out));
    res.status(out.fel.length && !out.uppdaterat.length ? 500 : 200).json(out);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
};
