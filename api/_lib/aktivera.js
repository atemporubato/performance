/* Samma räkning som sidans sell-through-flik (artifact/budget.html, viewSell), för måndagsmailet:
   vilka produkter som behöver aktiveras, storleksflaggor, historik över aktiveringar och deras effekt.
   Ändras reglerna på sidan (trösklar, prognos, nyckelstorlekar, effekt) ska de ändras här också. */

const n = (v) => (typeof v === "number" && isFinite(v) ? v : 0);
const pos = (v) => Math.max(0, n(v));
const NB = " ";
const MONL = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
function group(x, dec) {
  const neg = x < 0, s = Math.abs(x).toFixed(dec);
  let [i, d] = s.split(".");
  i = i.replace(/\B(?=(\d{3})+(?!\d))/g, NB);
  return (neg && Number(s) !== 0 ? "−" : "") + i + (d ? "," + d : "");
}
const pct = (v) => (v == null || !isFinite(v) ? "–" : group(v * 100, 1) + NB + "%");
const num = (v) => (v == null || !isFinite(v) ? "–" : group(v, 0));
const dnum = (iso) => Math.round(Date.parse(String(iso).slice(0, 10) + "T00:00:00Z") / 86400000);
const dshort = (iso) => { const d = String(iso || "").split("-"); return d.length === 3 ? +d[2] + " " + MONL[+d[1] - 1].slice(0, 3) : ""; };
const dlong = (iso) => { const d = String(iso || "").split("-"); return d.length === 3 ? +d[2] + " " + MONL[+d[1] - 1] : ""; };

const STEG = [0.8, 0.55, 0.3], GIFT_MIN = 10;
const TOP = ["Knitwear", "Shirts", "T-shirt", "Outerwear", "Tailoring"], BOT = ["Trousers"];
const SEG = { Shirts: "köpt skjortor", Knitwear: "köpt stickat", Trousers: "köpt byxor", Outerwear: "köpt ytterplagg", Tailoring: "köpt kavaj eller kostym", "T-shirt": "köpt t-shirts" };
const segment = (p) => { const s = p.typ === "Trousers" && /denim|jeans/i.test(p.t) ? "köpt jeans" : SEG[p.typ]; return s ? "kunder som " + s + " de senaste två åren" : "kunder som handlat det senaste året"; };
const isActive = (p) => !p.status || p.status === "ACTIVE";
const goal = (D) => (n(D.mal90) > 0 ? n(D.mal90) : 80) / 100;

function proj(p, dagar) {
  const avail = pos(p.utd) + pos(p.lager);
  if (dagar >= 90 || dagar < 7) return { units: null, pace: null };
  const pace = p.u14 != null && dagar >= 14 ? Math.max(0, n(p.u14)) / 14 : Math.max(0, n(p.utd)) / dagar;
  return { units: Math.min(avail, pos(p.utd) + pace * (90 - dagar)), pace };
}
function stats(p, dagar) {
  const avail = pos(p.utd) + pos(p.lager), utd = n(p.utd), pr = proj(p, dagar);
  const st90 = dagar >= 90 && avail ? n(p.u90) / avail : null;
  return { avail, utd, lager: pos(p.lager), sttd: avail ? utd / avail : null, prog: dagar >= 90 ? st90 : (dagar < 7 || !avail ? null : n(pr.units) / avail), pace: pr.pace };
}
function candidates(d, g) {
  if (d.dagar < 7) return [];
  // NOOS mäts inte mot målet dag 90, de följs mot sin egen historik (noosCandidates)
  return (Array.isArray(d.produkter) ? d.produkter : []).filter((p) => isActive(p) && pos(p.lager) > 0 && p.klass !== "NOOS").map((p) => {
    const x = stats(p, d.dagar), val = d.dagar >= 90 ? x.sttd : x.prog;
    return { p, x, val, d, gap: g - n(val), behind: Math.max(0, Math.ceil(g * x.avail - n(val) * x.avail - 1e-9)) };
  }).filter((c) => c.val != null && c.gap > 0 && c.behind > 0).sort((a, b) => b.behind - a.behind);
}
// steg: v = lyft i kanalerna, n = nyhetsbrev, c = nyhetsbrev + content + Meta, k = allt och gifting, r = utförsäljning
function action(c, g) {
  const rel = n(c.val) / g;
  if (c.d.dagar >= 90) return rel < STEG[1] ? { label: "Utförsäljning", steg: "r" } : { label: "Newsletter nästa säsong", steg: "n" };
  if (c.behind < 4) return { label: "Lyft i kanalerna", steg: "v", fa: true };
  if (rel >= STEG[0]) return { label: "Lyft i kanalerna", steg: "v" };
  if (rel >= STEG[1]) return { label: "Newsletter", steg: "n" };
  if (rel >= STEG[2] || pos(c.p.lager) < GIFT_MIN) return { label: "Newsletter + Content-push + Meta", steg: "c" };
  return { label: "Newsletter / Content-push / Meta / Gifting", steg: "k" };
}

/* NOOS: sålt de senaste 8 hela veckorna mot samma veckor i fjol. Fanns plagget inte då, eller sålde under 3, jämförs med
   plaggets eget snitt per 8 veckor. p.v = sålda enheter per vecka, äldst först, 60 hela veckor. */
const NOOS_V = 8, NOOS_MIN = 3, NOOS_OK = 0.8;
function noosStats(p) {
  const v = Array.isArray(p.v) ? p.v.map(n) : [], len = v.length;
  if (len < 2 * NOOS_V) return null;
  const sum = (a, b) => { let s = 0; for (let i = Math.max(0, a); i < Math.min(len, b); i++) s += v[i]; return s; };
  const nu = sum(len - NOOS_V, len), fore = sum(len - 2 * NOOS_V, len - NOOS_V), ly = len >= 52 + NOOS_V ? sum(len - 52 - NOOS_V, len - 52) : null;
  let ref = null, src = null;
  if (ly != null && ly >= NOOS_MIN) { ref = ly; src = "fjol"; }
  else {
    const first = v.findIndex((x) => x > 0), w = len - NOOS_V - first;
    if (first >= 0 && w >= NOOS_V) { const s = sum(first, len - NOOS_V) / w * NOOS_V; if (s >= NOOS_MIN) { ref = s; src = "snitt"; } }
  }
  // utan historik att jämföra med: plagg med lager som nästan inte säljer tas ändå med (trog)
  const lager = pos(p.lager), trog = ref == null && lager >= GIFT_MIN && nu < NOOS_MIN;
  return { nu, fore, ly, ref, src, rel: ref ? Math.max(0, nu) / ref : null, lager, trog, behind: ref ? Math.max(0, Math.ceil(ref - nu - 1e-9)) : trog ? NOOS_MIN - Math.max(0, nu) : 0 };
}
const noosList = (D) => (D && D.noos && Array.isArray(D.noos.produkter) ? D.noos.produkter : []).map((p) => ({ p, x: noosStats(p) })).filter((c) => c.x);
// behöver aktiveras: ligger ute, har lager, säljer under 80 % av historiken och minst 3 enheter mindre, eller är trög utan historik
const noosNeed = (c) => isActive(c.p) && c.x.lager > 0 && (c.x.trog || (c.x.rel != null && c.x.rel < NOOS_OK && c.x.behind >= 3));
const noosCandidates = (D) => noosList(D).filter(noosNeed).map((c) => Object.assign(c, { behind: c.x.behind })).sort((a, b) => b.behind - a.behind);
function noosAction(c) {
  if (c.x.trog) return { label: "Newsletter + Content-push + Meta", steg: "c" };
  if (c.behind < 4) return { label: "Lyft i kanalerna", steg: "v", fa: true };
  if (c.x.rel >= STEG[1]) return { label: "Newsletter", steg: "n" };
  if (c.x.rel >= STEG[2] || c.x.lager < GIFT_MIN) return { label: "Newsletter + Content-push + Meta", steg: "c" };
  return { label: "Newsletter / Content-push / Meta / Gifting", steg: "k" };
}
const noosText = (x) => num(Math.max(0, x.nu)) + (x.nu === 1 ? " såld" : " sålda") + " på 8 veckor, " + (x.src === "fjol" ? num(x.ref) + " samma veckor i fjol" : x.src === "snitt" ? "eget snitt " + num(x.ref) : "ingen historik att jämföra med");

/* Plaggfamilj: högst två ur samma familj lyfts fram åt gången (måndagsmailet och NOOS-rutans lista), så att inte alla
   färger och varianter av samma sort fyller listan. Familjen är stilnamnet före " in ", med några sorter hopslagna. */
const FAMILJ = [[/cashmere|cashman/i, "Cashmere"], [/^standard\b/i, "Standard"], [/chino/i, "Chino"], [/denim/i, "Denim"], [/belt/i, "Bälte"]];
const familj = (t) => { const i = String(t).search(/ in /i), s = (i < 0 ? String(t) : String(t).slice(0, i)).replace(/["”“]/g, "").trim(); const f = FAMILJ.find(([re]) => re.test(s)); return f ? f[1] : s; };
// de första max plaggen ur en sorterad lista, högst per (2) ur varje familj; antal delas mellan anrop via samma Map
function urval(list, max, antal = new Map(), per = 2) {
  const out = [];
  for (const c of list) { if (out.length >= max) break; const f = familj(c.p.t), k = antal.get(f) || 0; if (k >= per) continue; antal.set(f, k + 1); out.push(c); }
  return out;
}

function sizes(p, storlekar) {
  const st = Array.isArray(p.st) ? p.st : null; if (!st || st.length < 2) return null;
  const cat = (storlekar || {})[p.typ] || {};
  let w = st.map((x) => Math.max(0, n(cat[x.s]))), tot = w.reduce((a, b) => a + b, 0), src = p.typ || "kategorin";
  if (tot < 20) { w = st.map((x) => Math.max(0, n(x.u))); tot = w.reduce((a, b) => a + b, 0); src = "produkten"; }
  const lager = st.reduce((s, x) => s + Math.max(0, n(x.l)), 0);
  // för lite sålt för att säga vilka storlekar som är nyckelstorlekar (t.ex. kostymer med ett par sålda)
  if (!tot || (src === "produkten" && tot < 10)) return { st, key: [], keyShare: 0, lager, keyL: 0, slut: [], lag: [], src, flag: false };
  const share = w.map((v) => v / tot), order = st.map((x, i) => i).sort((i, j) => share[j] - share[i]);
  const key = []; let acc = 0;
  for (const i of order) { if (key.length >= 3 || (acc >= 0.55 && key.length >= Math.min(2, st.length - 1))) break; key.push(i); acc += share[i]; }
  key.sort((a, b) => a - b);
  const keyL = key.reduce((s, i) => s + Math.max(0, n(st[i].l)), 0);
  const slut = key.filter((i) => n(st[i].l) <= 0).map((i) => st[i].s);
  const lag = key.filter((i) => n(st[i].l) === 1 && lager >= 6).map((i) => st[i].s);
  const skev = lager >= 5 && keyL / lager < 0.5 * acc;
  return { st, key, keyShare: acc, lager, keyL, slut, lag, skev, src, flag: lager > 0 && (slut.length > 0 || skev) };
}
function sizeFlag(z) {
  if (!z || !z.flag) return "";
  const ks = z.key.map((i) => z.st[i].s).join(", ");
  const lost = [z.slut.length ? z.slut.join(" och ") + " slut" : null, z.lag.length ? z.lag.join(" och ") + " har en kvar" : null].filter(Boolean).join(", ");
  return (lost ? "Tappat nyckelstorlek: " + lost + ". " : "Skev storlekskurva. ") + "Nyckelstorlekarna " + ks + " står för " + group(z.keyShare * 100, 0) + " % av försäljningen i " + z.src + (z.lager && z.keyL / z.lager < z.keyShare ? " men bara " + group(z.keyL / z.lager * 100, 0) + " % av lagret som är kvar." : ".");
}

// allt som gjorts för en produkt: loggade aktiveringar (rader ur tabellen aktivering), gifting, Meta-annonser, Instagram och Klaviyo
function events(t, D, AKT) {
  const out = [];
  for (const a of AKT || []) if (a.produkt === t) out.push({ d: String(a.datum).slice(0, 10), typ: a.typ, txt: a.kommentar || "", n: a.antal, vem: a.skapad_namn || "", kalla: "logg" });
  const g = new Map();
  for (const x of D.gifting || []) if (x.t === t) { const k = x.d + x.typ; const e = g.get(k) || { d: x.d, typ: x.typ, n: 0, sz: [], kalla: "Shopify" }; e.n += n(x.n); if (x.s) e.sz.push(x.s); g.set(k, e); }
  for (const e of g.values()) { e.txt = (e.typ === "Gifting" ? "Order med taggen Influencer" : "Order med taggen Giveaway") + (e.sz.length ? ", storlek " + e.sz.join(", ") : ""); out.push(e); }
  for (const m of D.meta || []) if (m.t === t) out.push({ d: m.fran, till: m.till, typ: "Meta", txt: "Annonsen " + m.ad, kalla: "Meta" });
  for (const a of D.auto || []) if (a.t === t && !out.some((e) => e.kalla === "logg" && e.typ === a.typ && Math.abs(dnum(e.d) - dnum(a.d)) <= 1)) out.push({ d: a.d, typ: a.typ, txt: a.txt || "", kalla: a.kalla, url: a.url || null });
  // det som hittats automatiskt mer än en vecka före produktens lansering gäller ett annat plagg med liknande namn
  const L0 = (D.drops || []).filter((d) => (d.produkter || []).some((p) => p.t === t)).map((d) => d.lansering).sort()[0];
  return out.filter((e) => e.kalla === "logg" || !L0 || dnum(e.d) >= dnum(L0) - 7).sort((a, b) => a.d.localeCompare(b.d) || a.typ.localeCompare(b.typ));
}
// takten 14 dagar före en aktivering mot dagarna efter (högst 14), sålda enheter utan gåvor
function effect(p, L, ev) {
  const dag = Array.isArray(p.dag) ? p.dag : null; if (!dag || !L) return null;
  const a = dnum(ev.d) - dnum(L), len = dag.length;
  if (a < 0) return null;
  if (a >= len) return { a, wait: true, na: 0 };
  const sum = (i, j) => { let s = 0; for (let k = Math.max(0, i); k < Math.min(len, j); k++) s += n(dag[k]); return s; };
  const from = Math.max(7, a - 14), nb = Math.max(0, a - from), na = Math.min(14, len - a);
  const before = sum(from, a), after = sum(a, a + na);
  const rb = nb >= 5 ? Math.max(0, before) / nb : null, ra = after / na; // returer kan ge minus före, takten räknas då som noll
  const extra = rb == null ? null : after - rb * na;
  const cls = na < 3 || extra == null ? "" : (extra >= 2 && ra >= 1.5 * rb ? "ok" : extra <= -2 ? "under" : "");
  return { a, nb, na, before, after, rb, ra, extra, wait: na < 3, cls };
}
function effText(e) {
  if (!e) return "";
  if (e.wait) return "Effekten visas tre dagar efter aktiveringen.";
  if (e.rb == null) return "Under lanseringens första dagar, ingen takt att jämföra med. Efter: " + num(Math.max(0, e.after)) + (Math.max(0, Math.round(e.after)) === 1 ? " såld" : " sålda") + " på " + e.na + " dagar.";
  const ex = Math.round(e.extra);
  return "Före " + group(e.rb, 1) + " per dag, efter " + group(e.ra, 1) + " per dag i " + e.na + " dagar" + (e.na < 14 ? " hittills" : "") + ": " + (ex > 0 ? "+" + ex : ex < 0 ? group(ex, 0) : "ingen skillnad") + (ex ? (Math.abs(ex) === 1 ? " enhet" : " enheter") : "") + " mot takten före.";
}

module.exports = { n, pos, group, pct, num, dnum, dshort, dlong, STEG, GIFT_MIN, TOP, BOT, segment, isActive, goal, stats, candidates, action, noosStats, noosList, noosCandidates, noosAction, noosText, familj, urval, sizes, sizeFlag, events, effect, effText };
