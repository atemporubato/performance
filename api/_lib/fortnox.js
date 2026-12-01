/* Fortnox: periodsaldon per konto ur SIE typ 2, för utfall mot budget.
   Inloggning med client credentials (Fortnox serviceintegration): FORTNOX_CLIENT_ID, FORTNOX_CLIENT_SECRET och
   FORTNOX_TENANT_ID. TenantId fås en gång via /api/fortnox (godkännande i Fortnox), se README. */

const TOKEN_URL = "https://apps.fortnox.se/oauth-v1/token";
const API = "https://api.fortnox.se/3";
const env = (k) => { const v = process.env[k]; if (!v) throw new Error("Saknar miljövariabel " + k); return v; };
const basic = () => "Basic " + Buffer.from(env("FORTNOX_CLIENT_ID") + ":" + env("FORTNOX_CLIENT_SECRET")).toString("base64");

async function token() {
  const res = await fetch(TOKEN_URL, { method: "POST", headers: { Authorization: basic(), TenantId: env("FORTNOX_TENANT_ID"), "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error("Fortnox-inloggningen misslyckades (" + res.status + "): " + JSON.stringify(body).slice(0, 200));
  return body.access_token;
}

async function get(tok, path, raw) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(API + path, { headers: { Authorization: "Bearer " + tok, Accept: raw ? "*/*" : "application/json" } });
    if (res.status === 429 && attempt < 4) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue; }
    if (!res.ok) throw new Error("Fortnox " + path + " " + res.status + ": " + (await res.text()).slice(0, 200));
    return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
  }
}

// SIE-filer är i teckentabell 437; bara å, ä, ö, é och versalerna behövs för kontonamnen
const CP437 = { 0x86: "å", 0x84: "ä", 0x94: "ö", 0x8f: "Å", 0x8e: "Ä", 0x99: "Ö", 0x82: "é", 0x90: "É", 0x81: "ü", 0x9a: "Ü" };
const decode = (buf) => { let s = ""; for (const b of buf) s += b < 0x80 ? String.fromCharCode(b) : CP437[b] || "?"; return s; };

/* SIE typ 2: #PSALDO årsnr period konto {objekt} saldo. Resultatkontonas periodsaldo är antingen periodens
   förändring eller ackumulerat sedan årets början, beroende på program; vilket det är avgörs mot #RES (årets resultat). */
function parseSie(text) {
  const namn = {}, ps = {}, res = {};
  for (const line of text.split(/\r?\n/)) {
    let m;
    if ((m = line.match(/^#KONTO\s+(\d+)\s+"?([^"]*)"?/))) namn[m[1]] = m[2].trim();
    else if ((m = line.match(/^#PSALDO\s+0\s+(\d{6})\s+(\d+)\s+\{\s*\}\s+(-?[\d.]+)/))) (ps[m[2]] ||= {})[m[1]] = Number(m[3]);
    else if ((m = line.match(/^#RES\s+0\s+(\d+)\s+(-?[\d.]+)/))) res[m[1]] = Number(m[2]);
  }
  // ackumulerat eller per period: jämför summan av perioderna med årets resultat
  let mov = 0, acc = 0;
  for (const k of Object.keys(res)) {
    const p = ps[k]; if (!p) continue;
    const per = Object.keys(p).sort(), sum = per.reduce((s, x) => s + p[x], 0), last = p[per[per.length - 1]];
    if (Math.abs(sum - res[k]) < 1) mov++; else if (Math.abs(last - res[k]) < 1) acc++;
  }
  const konton = {};
  for (const [k, p] of Object.entries(ps)) {
    if (+k < 3000 || +k > 8999) continue;
    const per = Object.keys(p).sort(); let prev = 0;
    konton[k] = {};
    for (const x of per) { const v = acc > mov ? p[x] - prev : p[x]; prev = p[x]; konton[k][x] = Math.round(v); }
  }
  return { namn, konton, ackumulerat: acc > mov };
}

async function bokforing(doc, D) {
  const tok = await token();
  const fy = await get(tok, "/financialyears?date=" + D);
  const cur = (fy.FinancialYears || [])[0];
  if (!cur) throw new Error("Hittar inget räkenskapsår för " + D);
  const all = await get(tok, "/financialyears");
  const prev = (all.FinancialYears || []).find((y) => y.ToDate < cur.FromDate && y.ToDate >= addYears(cur.FromDate, -1));
  const out = { namn: {}, konton: {} };
  for (const y of [prev, cur].filter(Boolean)) {
    const sie = parseSie(decode(await get(tok, "/sie/2?financialyear=" + y.Id, true)));
    Object.assign(out.namn, sie.namn);
    for (const [k, p] of Object.entries(sie.konton)) Object.assign((out.konton[k] ||= {}), p);
  }
  doc.namn = out.namn; doc.konton = out.konton;
  doc.rakenskapsar = { fran: cur.FromDate, till: cur.ToDate };
  doc.uppdaterad = D;
  return doc;
}
const addYears = (iso, n) => String(+iso.slice(0, 4) + n) + iso.slice(4);

/* Engångsgodkännande: /api/fortnox skickar en Fortnox-admin till Fortnox, som godkänner integrationen som
   serviceintegration och skickar tillbaka hit med en kod. Koden byts mot en token, och företagets TenantId
   (databasnumret) visas så att det kan läggas in i Vercel. */
function authUrl(redirect, state) {
  const u = new URL("https://apps.fortnox.se/oauth-v1/auth");
  u.searchParams.set("client_id", env("FORTNOX_CLIENT_ID"));
  u.searchParams.set("redirect_uri", redirect);
  u.searchParams.set("scope", "bookkeeping companyinformation");
  u.searchParams.set("state", state);
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("response_type", "code");
  u.searchParams.set("account_type", "service");
  return u.toString();
}
async function tenantFromCode(code, redirect) {
  const res = await fetch(TOKEN_URL, { method: "POST", headers: { Authorization: basic(), "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect }).toString() });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error("Fortnox svarade " + res.status + ": " + JSON.stringify(body).slice(0, 200));
  const ci = await get(body.access_token, "/companyinformation");
  return { tenant: ci.CompanyInformation && ci.CompanyInformation.DatabaseNumber, namn: ci.CompanyInformation && ci.CompanyInformation.CompanyName };
}

module.exports = { bokforing, parseSie, decode, authUrl, tenantFromCode };
