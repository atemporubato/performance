/* Källorna som serverfunktionerna läser från: Shopify Admin (GraphQL och ShopifyQL) och Windsor.ai. Bara läsning. */
const { env } = require("./supa");
const API = "2026-10"; // samma version som frågorna är skrivna och testade mot (kolumnnamnen i ShopifyQL skiljer mellan versioner)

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
    if (body.errors && JSON.stringify(body.errors).includes("THROTTLED") && attempt < 6) {
      // ShopifyQL har en poängbudget per fönster (en minut). Vänta tills fönstret nollställs, annars en kort stund.
      const reset = body.errors.map((e) => e.extensions && e.extensions.cost && e.extensions.cost.windowResetAt).find(Boolean);
      const ms = reset ? Date.parse(reset) - Date.now() + 1000 : 0;
      await new Promise((r) => setTimeout(r, ms > 0 && ms < 70000 ? ms : 1500 * (attempt + 1)));
      continue;
    }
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

module.exports = { gql, shopifyql, windsor };
