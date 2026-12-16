/* Daglig uppdatering av sidans data: sell-through, lager och utfall.
   Samma logik som Claudes dagliga körning mot artefakten, men mot Shopify Admin API (ShopifyQL),
   Windsor.ai (Meta, GA4, Klaviyo) och tabellen performance i Supabase.
   Varje del körs för sig: misslyckas en källa behålls det dokumentets gamla värden. */

const DAY = 86400000;
const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(Date.parse(s + "T00:00:00Z") + n * DAY));
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);
const MONL = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
const EU = new Set(["Germany", "France", "Denmark", "Netherlands", "Belgium", "Italy", "Spain", "Austria", "Luxembourg", "Ireland", "Poland", "Cyprus", "Greece", "Latvia", "Finland", "Bulgaria", "Portugal", "Hungary", "Czech Republic", "Czechia", "Romania", "Lithuania", "Croatia", "Slovenia", "Slovakia", "Estonia", "Malta"]);
const market = (c) => (c === "Sweden" ? "Sverige" : c === "United Kingdom" ? "UK" : c === "United States" ? "USA" : EU.has(c) ? "Övriga EU" : "Övriga världen");
const MARKETS = ["Sverige", "Övriga EU", "UK", "USA", "Övriga världen"];
const TAG = { SS26D1: "SS26DROP1", SS26D2: "SS26DROP2", AW26D1: "AW26DROP1", AW26D2: "AW26DROP2", AW26COATS: "AW26COATS" };
const tagOf = (d) => d.tag || TAG[d.id] || d.id;
// gåvor till influencers och giveaways räknas inte som försäljning i kurvor och effektmätning
const NOGIFT = "order_tags NOT CONTAINS 'Influencer' AND order_tags NOT CONTAINS 'Giveaway'";
const GIFTTAGS = [["Influencer", "Gifting"], ["Giveaway", "Giveaway"]];
const lyTagOf = (tag) => tag.replace(/(\d\d)/, (m) => String(+m - 1).padStart(2, "0"));
const toks = (s) => norm(s).toLowerCase().replace(/["'’”“]/g, "").split(/[^a-z0-9åäöéü]+/).filter((x) => x && !["in", "the", "and", "of", "a", "i"].includes(x));
/* Vilka produkter nämns i en text (annonsnamn i Meta, bildtext på Instagram, kampanjnamn och ämnesrad i Klaviyo)?
   Titlar är "Stil in Färg". Stilen ska finnas i texten: alla stilens ord, eller ett namn som bara den stilen har
   ("Geelongora", "Roper"; inte material och plaggord). Finns stilen i flera färger ska texten ha ett färgord som
   skiljer produkten från vart och ett av syskonen, annars minst hälften av färgorden. */
const GENERIC = new Set("cotton linen wool silk cashmere denim suede leather flannel tweed moleskin corduroy twill oxford chambray mohair alpaca camelhair shetland merino cable brushed heavy light woven classic standard single double breasted pleat pocket crew neck roll turtleneck shirt coat jacket suit slack trouser chino jean belt polo cardigan blazer knit weight dress short long sleeve".split(" "));
const ALIAS = { cord: "corduroy", cords: "corduroy", mole: "moleskin", chalkstripe: "chalk stripe", pinstripe: "pin stripe", gray: "grey", tee: "t shirt" };
const stem = (w) => (w.length >= 5 && w.endsWith("s") ? w.slice(0, -1) : w);
const mtoks = (s) => toks(toks(s).map((w) => ALIAS[w] || w).join(" ")).map(stem);
function matcher(titles) {
  const P = titles.map((t) => { const i = t.search(/ in /i); return { t, s: mtoks(i < 0 ? t : t.slice(0, i)), c: i < 0 ? [] : mtoks(t.slice(i + 4)) }; });
  const styles = new Map(); // stilord -> antal olika stilar som har det
  const byStyle = new Map();
  for (const p of P) { const k = p.s.join(" "); if (!byStyle.has(k)) { byStyle.set(k, []); for (const w of new Set(p.s)) styles.set(w, (styles.get(w) || 0) + 1); } byStyle.get(k).push(p); }
  return (text) => {
    const words = mtoks(text), W = new Set(words), sq = " " + words.join(" ") + " ";
    const has = (w) => (w.length < 4 ? W.has(w) : sq.includes(w));
    return P.filter((p) => {
      if (!p.s.length) return false;
      if (!p.s.every(has) && !p.s.some((w) => w.length >= 5 && !GENERIC.has(w) && styles.get(w) === 1 && has(w))) return false;
      if (!p.c.length) return true;
      const sib = byStyle.get(p.s.join(" ")).filter((x) => x !== p);
      if (!sib.length) return p.c.filter(has).length >= Math.ceil(p.c.length / 2);
      // syskon i samma stil: något av färgorden som skiljer dem åt ska finnas med. Är färgen en del av syskonets färg
      // ("Black" mot "Black Cotton/Silk") får syskonets egna ord inte finnas i texten.
      if (p.c.filter(has).length < Math.ceil(p.c.length / 2)) return false; // ett enstaka färgord som råkar stå i texten räcker inte
      return sib.every((x) => { const d = p.c.filter((w) => !x.c.includes(w)); return d.length ? d.some(has) : p.c.every(has) && !x.c.filter((w) => !p.c.includes(w)).some(has); });
    }).map((p) => p.t);
  };
}
const CHANNELS = { "Organic Search": "Organisk sök", Email: "Mejl", Direct: "Direkt", Referral: "Hänvisning", "Paid Social": "Betald social", "Organic Social": "Organisk social", "Paid Search": "Betald sök", Unassigned: "Ej tilldelad" };

// Stockholm-datum (YYYY-MM-DD) för en tidpunkt
const stockholmDate = (t = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);

/* ---------- ShopifyQL-svar till rader med kolumnnamn ---------- */
function table(res) {
  const t = res && res.tableData;
  if (!t) throw new Error("ShopifyQL: " + JSON.stringify((res && res.parseErrors) || res).slice(0, 300));
  const cols = (t.columns || []).map((c) => c.name);
  return (t.rows || []).map((r) => (Array.isArray(r) ? Object.fromEntries(cols.map((c, i) => [c, r[i]])) : r));
}

async function sellthrough(doc, q, gql, D) {
  for (const dr of doc.drops || []) {
    const tag = tagOf(dr), L = dr.lansering;
    dr.dagar = daysBetween(L, D) + 1;
    const byT = new Map((dr.produkter || []).map((p) => [norm(p.t), p]));
    const nodes = []; let after = null;
    for (let page = 0; page < 8; page++) { // 25 produkter per sida håller frågans kostnad under Shopifys gräns
      const d = await gql(`query($q:String!,$a:String){ products(first:25, after:$a, query:$q){ nodes{ title status productType tags totalInventory variants(first:30){ nodes{ title inventoryQuantity inventoryItem{ unitCost{ amount } } } } } pageInfo{ hasNextPage endCursor } } }`, { q: "tag:" + tag, a: after });
      nodes.push(...d.products.nodes);
      if (!d.products.pageInfo.hasNextPage) break;
      after = d.products.pageInfo.endCursor;
    }
    for (const n of nodes) {
      let p = byT.get(norm(n.title));
      if (!p) {
        p = { t: n.title, typ: n.productType || "", klass: n.tags.some((x) => /^noos$/i.test(x)) ? "NOOS" : "Nyhet", u30: null, u60: null, u90: null, utd: 0, netto: 0, ord: 0, ret: 0, u14: 0 };
        (dr.produkter ||= []).push(p); byT.set(norm(n.title), p);
      }
      if (n.tags.some((x) => /^noos$/i.test(x))) p.klass = "NOOS"; // taggen NOOS gäller även plagg som lagts in som nyhet tidigare
      p.lager = n.totalInventory; p.status = n.status;
      const c = n.variants.nodes[0] && n.variants.nodes[0].inventoryItem.unitCost; if (c) p.kost = num(c.amount);
      // lager per storlek; sålt per storlek fylls i nedan
      const vs = n.variants.nodes.filter((v) => v.title && v.title !== "Default Title");
      if (vs.length > 1) { const old = new Map((p.st || []).map((x) => [x.s, x])); p.st = vs.map((v) => ({ s: v.title, l: num(v.inventoryQuantity), u: old.has(v.title) ? old.get(v.title).u : 0 })); }
    }
    if (dr.dagar <= 400) {
      const sz = table(await q(`FROM sales SHOW net_items_sold WHERE product_tags CONTAINS '${tag}' GROUP BY product_title, product_variant_title SINCE ${L} UNTIL today LIMIT 5000`));
      const m = new Map(sz.map((r) => [norm(r.product_title) + "|" + r.product_variant_title, num(r.net_items_sold)]));
      for (const p of dr.produkter) for (const x of p.st || []) x.u = m.get(norm(p.t) + "|" + x.s) || 0;
      // sålda enheter per dag sedan lansering, utan gåvor: underlag för produktkurvor och effekt av aktiveringar
      const dd = table(await q(`FROM sales SHOW net_items_sold WHERE product_tags CONTAINS '${tag}' AND ${NOGIFT} GROUP BY product_title TIMESERIES day SINCE ${L} UNTIL today LIMIT 10000`));
      const dm = new Map();
      for (const r of dd) { const i = daysBetween(L, String(r.day).slice(0, 10)); if (i < 0 || i >= dr.dagar || !r.product_title) continue; const k = norm(r.product_title); if (!dm.has(k)) dm.set(k, new Array(dr.dagar).fill(0)); dm.get(k)[i] += num(r.net_items_sold); }
      for (const p of dr.produkter) p.dag = dm.get(norm(p.t)) || new Array(dr.dagar).fill(0);
    }
    if (dr.dagar < 120) {
      const rows = table(await q(`FROM sales SHOW net_items_sold, quantity_ordered, quantity_returned, net_sales, gross_profit WHERE product_tags CONTAINS '${tag}' GROUP BY product_title SINCE ${L} UNTIL today LIMIT 300`));
      const m = new Map(rows.map((r) => [norm(r.product_title), r]));
      for (const p of dr.produkter) {
        const r = m.get(norm(p.t));
        p.utd = r ? num(r.net_items_sold) : 0; p.ord = r ? num(r.quantity_ordered) : 0; p.ret = r ? Math.abs(num(r.quantity_returned)) : 0;
        p.netto = r ? Math.round(num(r.net_sales)) : 0; p.bv = r ? Math.round(num(r.gross_profit)) : 0;
      }
    }
    if (dr.dagar >= 14 && dr.dagar < 90) {
      const rows = table(await q(`FROM sales SHOW net_items_sold WHERE product_tags CONTAINS '${tag}' GROUP BY product_title SINCE -14d UNTIL today LIMIT 300`));
      const m = new Map(rows.map((r) => [norm(r.product_title), num(r.net_items_sold)]));
      for (const p of dr.produkter) p.u14 = m.get(norm(p.t)) || 0;
    }
    for (const N of [30, 60, 90]) {
      const k = "u" + N;
      if (dr.dagar >= N && dr.produkter.some((p) => p[k] == null)) {
        const rows = table(await q(`FROM sales SHOW net_items_sold WHERE product_tags CONTAINS '${tag}' GROUP BY product_title SINCE ${L} UNTIL ${addDays(L, N - 1)} LIMIT 300`));
        const m = new Map(rows.map((r) => [norm(r.product_title), num(r.net_items_sold)]));
        for (const p of dr.produkter) if (p[k] == null) p[k] = m.get(norm(p.t)) || 0;
      }
    }
    if (dr.dagar <= 91) {
      // NOOS mäts inte mot målet dag 90 och räknas därför inte in i droppens kurva
      const rows = table(await q(`FROM sales SHOW net_items_sold WHERE product_tags CONTAINS '${tag}' AND product_tags NOT CONTAINS 'NOOS' TIMESERIES day SINCE ${L} UNTIL today`));
      const by = new Map(rows.map((r) => [String(r.day).slice(0, 10), num(r.net_items_sold)]));
      const k = [[0, 0]]; let c = 0;
      for (let i = 1; i <= Math.min(90, dr.dagar); i++) { c += by.get(addDays(L, i - 1)) || 0; k.push([i, c]); }
      dr.kurva = k; dr.kurvaUtanNoos = true;
    }
  }
  doc.uppdaterad = D;
  return doc;
}

/* NOOS: aktiva produkter med taggen NOOS, lager per storlek och sålda enheter per vecka de senaste 60 hela veckorna
   (utan gåvor). Sidan jämför de senaste 8 veckorna med samma veckor i fjol. */
const NOOS_VECKOR = 60;
async function noos(doc, q, gql, D) {
  const wd = (new Date(D + "T00:00:00Z").getUTCDay() + 6) % 7, mon = addDays(D, -wd); // måndagen i innevarande vecka
  const weeks = []; for (let k = NOOS_VECKOR; k >= 1; k--) weeks.push(addDays(mon, -7 * k));
  const nodes = []; let after = null;
  for (let page = 0; page < 8; page++) {
    const d = await gql(`query($a:String){ products(first:25, after:$a, query:"tag:NOOS status:active"){ nodes{ title status productType totalInventory variants(first:30){ nodes{ title inventoryQuantity } } forst: variants(first:1){ nodes{ inventoryItem{ unitCost{ amount } } } } } pageInfo{ hasNextPage endCursor } } }`, { a: after });
    nodes.push(...d.products.nodes);
    if (!d.products.pageInfo.hasNextPage) break;
    after = d.products.pageInfo.endCursor;
  }
  const rows = table(await q(`FROM sales SHOW net_items_sold WHERE product_tags CONTAINS 'NOOS' AND ${NOGIFT} GROUP BY product_title, week SINCE ${weeks[0]} UNTIL ${addDays(mon, -1)} LIMIT 6000`));
  const idx = new Map(weeks.map((w, i) => [w, i])), by = new Map();
  for (const r of rows) { const i = idx.get(String(r.week).slice(0, 10)); if (i == null || !r.product_title) continue; const k = norm(r.product_title); if (!by.has(k)) by.set(k, new Array(NOOS_VECKOR).fill(0)); by.get(k)[i] += num(r.net_items_sold); }
  doc.noos = { sista: addDays(mon, -1), produkter: nodes.map((p) => {
    const vs = p.variants.nodes.filter((v) => v.title && v.title !== "Default Title");
    const c = p.forst && p.forst.nodes[0] && p.forst.nodes[0].inventoryItem && p.forst.nodes[0].inventoryItem.unitCost;
    return { t: p.title, typ: p.productType || "", klass: "NOOS", status: p.status, lager: p.totalInventory, kost: c ? num(c.amount) : undefined, st: vs.length > 1 ? vs.map((v) => ({ s: v.title, l: num(v.inventoryQuantity), u: 0 })) : undefined, v: by.get(norm(p.title)) || new Array(NOOS_VECKOR).fill(0) };
  }) };
  // marginalen på fliken Marginaler: sålt, nettoförsäljning och bruttovinst de senaste 12 månaderna, alla ordrar. Fel här stoppar inte NOOS-listan.
  try {
    const m = new Map();
    for (const r of table(await q(`FROM sales SHOW net_items_sold, net_sales, gross_profit WHERE product_tags CONTAINS 'NOOS' GROUP BY product_title SINCE -365d UNTIL today LIMIT 1000`))) if (r.product_title) m.set(norm(r.product_title), r);
    for (const p of doc.noos.produkter) { const r = m.get(norm(p.t)); p.utd = r ? num(r.net_items_sold) : 0; p.netto = r ? Math.round(num(r.net_sales)) : 0; if (r && r.gross_profit != null) p.bv = Math.round(num(r.gross_profit)); }
    doc.noos.margDagar = 365;
  } catch (e) { doc.noos.margFel = String(e.message || e).slice(0, 200); }
  return doc.noos;
}

/* Storlekar som säljer mest per produkttyp senaste året, gifting och giveaways från Shopify, produktannonser i Meta
   och förra årets motsvarande drop. Varje del för sig: fel i en del stoppar inte de andra. */
async function sellthroughExtra(doc, q, windsor, D) {
  const errors = [];
  // NOOS-plaggen följs också, även de som inte hör till någon drop
  const drops = doc.drops || [], titles = drops.flatMap((d) => (d.produkter || []).map((p) => p.t)).concat(((doc.noos && doc.noos.produkter) || []).map((p) => p.t));
  const known = new Set(titles.map(norm)), match = matcher([...new Set(titles)]);
  // en träff mer än en vecka före produktens lansering gäller ett annat plagg med liknande namn
  const launch = new Map();
  for (const d of drops) for (const p of d.produkter || []) if (!launch.has(p.t) || d.lansering < launch.get(p.t)) launch.set(p.t, d.lansering);
  const mentions = (text, datum) => match(text).filter((t) => !datum || !launch.has(t) || String(datum).slice(0, 10) >= addDays(launch.get(t), -7));
  const first = drops.map((d) => d.lansering).sort()[0] || addDays(D, -365);
  try {
    const st = {};
    for (const r of table(await q(`FROM sales SHOW net_items_sold WHERE sales_channel != 'size-script' AND ${NOGIFT} GROUP BY product_type, product_variant_title SINCE -365d UNTIL today LIMIT 2000`))) {
      if (!r.product_type || !r.product_variant_title || r.product_variant_title === "Default Title") continue;
      (st[r.product_type] ||= {})[r.product_variant_title] = num(r.net_items_sold);
    }
    doc.storlekar = st;
  } catch (e) { errors.push("storlekar: " + e.message); }
  try {
    const g = [];
    for (const [tag, typ] of GIFTTAGS) for (const r of table(await q(`FROM sales SHOW quantity_ordered WHERE order_tags CONTAINS '${tag}' GROUP BY day, product_title, product_variant_title SINCE ${first} UNTIL today LIMIT 5000`)))
      if (r.product_title && known.has(norm(r.product_title)) && num(r.quantity_ordered) > 0) g.push({ t: r.product_title, s: r.product_variant_title || "", n: num(r.quantity_ordered), d: String(r.day).slice(0, 10), typ });
    doc.gifting = g.sort((a, b) => a.d.localeCompare(b.d));
  } catch (e) { errors.push("gifting: " + e.message); }
  if (windsor) {
    try {
      const ads = new Map();
      for (const r of await windsor("facebook", ["date", "ad_name", "spend"], first, addDays(D, -1))) {
        if (!r.ad_name || num(r.spend) <= 0) continue;
        const a = ads.get(r.ad_name) || { ad: r.ad_name, fran: r.date, till: r.date, kr: 0 };
        if (r.date < a.fran) a.fran = r.date; if (r.date > a.till) a.till = r.date; a.kr += num(r.spend); ads.set(r.ad_name, a);
      }
      const out = [];
      for (const a of ads.values()) for (const t of mentions(a.ad, a.till)) out.push({ t, ad: a.ad, fran: a.fran, till: a.till, kr: Math.round(a.kr) });
      doc.meta = out.sort((a, b) => a.fran.localeCompare(b.fran));
    } catch (e) { errors.push("Meta-annonser: " + e.message); }
    // det teamet själva publicerat: inlägg på Instagram och skickade kampanjer i Klaviyo som nämner en produkt
    const keep = (kalla, rows) => { doc.auto = (doc.auto || []).filter((x) => x.kalla !== kalla).concat(rows).sort((a, b) => a.d.localeCompare(b.d)); };
    const kort = (x) => { const v = norm(x).replace(/\s*#\w+/g, "").replace(/^Rubato\s*[-–]\s*/i, ""); return v.length > 110 ? v.slice(0, 107).trimEnd() + "…" : v; };
    try {
      const rows = [];
      for (const r of await windsor("instagram", ["date", "media_caption", "media_permalink", "media_product_type"], first, D)) {
        if (!r.media_caption || /STORY|AD/.test(r.media_product_type || "")) continue;
        for (const t of mentions(r.media_caption, r.date)) rows.push({ t, typ: "Content", d: String(r.date).slice(0, 10), kalla: "Instagram", url: /^https:\/\/www\.instagram\.com\//.test(r.media_permalink || "") ? r.media_permalink : null, txt: kort(r.media_caption) });
      }
      keep("Instagram", rows);
    } catch (e) { errors.push("Instagram: " + e.message); }
    try {
      const rows = [], seen = new Set();
      for (const r of await windsor("klaviyo", ["campaign", "subject", "sent_at", "status"], first, D)) {
        if (r.status !== "Sent" || !r.sent_at) continue;
        const d = String(r.sent_at).slice(0, 10);
        for (const t of mentions((r.campaign || "") + " " + (r.subject || ""), d)) { const k = t + d; if (seen.has(k)) continue; seen.add(k); rows.push({ t, typ: "Nyhetsbrev", d, kalla: "Klaviyo", txt: "Kampanjen " + norm(r.subject || r.campaign) }); }
      }
      keep("Klaviyo", rows);
    } catch (e) { errors.push("Klaviyo-kampanjer: " + e.message); }
  }
  for (const dr of drops) {
    if (dr.ly && dr.ly.v === 1) continue;
    try { dr.ly = await lastYear(dr, q); } catch (e) { errors.push("förra året " + dr.namn + ": " + e.message); }
  }
  doc.fel = errors;
  return errors;
}

// Förra årets motsvarande drop: samma tagg med året minus ett (AW26DROP2 -> AW25DROP2), lansering = första dagen med
// minst tre sålda enheter runt samma datum förra året. Finns ingen sådan drop jämförs med samma produkttyp under samma period.
async function lastYear(dr, q) {
  const tag = tagOf(dr), L = dr.lansering, c = addDays(L, -364), lyTag = lyTagOf(tag);
  const series = async (where, from, to) => { const by = new Map(table(await q(`FROM sales SHOW net_items_sold WHERE ${where} AND ${NOGIFT} TIMESERIES day SINCE ${from} UNTIL ${to}`)).map((r) => [String(r.day).slice(0, 10), num(r.net_items_sold)])); return by; };
  const build = async (where, launch, invWhere) => {
    const by = await series(where, launch, addDays(launch, 89));
    const k = [[0, 0]]; let s = 0;
    for (let i = 1; i <= 90; i++) { s += by.get(addDays(launch, i - 1)) || 0; k.push([i, s]); }
    const inv = table(await q(`FROM inventory SHOW ending_inventory_units WHERE ${invWhere} SINCE ${addDays(launch, 89)} UNTIL ${addDays(launch, 89)}`));
    const lager90 = inv.length ? num(inv[0].ending_inventory_units) : 0;
    return { kurva: k, u30: k[30][1], u60: k[60][1], u90: k[90][1], avail: k[90][1] + Math.max(0, lager90), lansering: launch };
  };
  if (lyTag !== tag) {
    const by = await series(`product_tags CONTAINS '${lyTag}'`, addDays(c, -90), addDays(c, 90));
    let launch = null;
    for (let i = -90; i <= 90 && !launch; i++) {
      const d = addDays(c, i); if ((by.get(d) || 0) < 3) continue;
      let prev = 0; for (let j = 1; j <= 14; j++) prev += by.get(addDays(d, -j)) || 0;
      if (prev < 3) launch = d;
    }
    if (launch) return Object.assign({ v: 1, kalla: "tag", tag: lyTag, namn: String(dr.namn).replace(/(\d\d)/, (m) => String(+m - 1).padStart(2, "0")) },
      await build(`product_tags CONTAINS '${lyTag}'`, launch, `product_tags CONTAINS '${lyTag}'`));
  }
  const ty = new Map();
  for (const p of dr.produkter || []) if (p.typ) ty.set(p.typ, (ty.get(p.typ) || 0) + Math.max(0, num(p.utd)) + Math.max(0, num(p.lager)));
  const typ = [...ty.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!typ) return { v: 1, kalla: "ingen" };
  const w = `product_type = '${typ[0].replace(/'/g, "")}' AND product_tags NOT CONTAINS 'NOOS'`;
  return Object.assign({ v: 1, kalla: "typ", typ: typ[0], namn: typ[0] + " förra året" }, await build(w, c, w));
}

async function lager(doc, q, gql, D, launchByTag) {
  const month0 = D.slice(0, 8) + "01", ly = String(+D.slice(0, 4) - 1) + D.slice(4);
  const inv = async (since, until) => table(await q(`FROM inventory SHOW ending_inventory_units, ending_inventory_value GROUP BY product_type SINCE ${since} UNTIL ${until} TIMESERIES month`));
  const now = await inv(month0, "today"), last = await inv(ly.slice(0, 8) + "01", ly);
  const kat = new Map();
  for (const r of now) { const k = r.product_type || ""; if (!k) continue; const x = kat.get(k) || { typ: k, enheter: 0, varde: 0, enheterLY: 0, vardeLY: 0 }; x.enheter = num(r.ending_inventory_units); x.varde = Math.round(num(r.ending_inventory_value)); kat.set(k, x); }
  for (const r of last) { const k = r.product_type || ""; if (!k) continue; const x = kat.get(k) || { typ: k, enheter: 0, varde: 0, enheterLY: 0, vardeLY: 0 }; x.enheterLY = num(r.ending_inventory_units); x.vardeLY = Math.round(num(r.ending_inventory_value)); kat.set(k, x); }
  doc.kategorier = [...kat.values()]; doc.lyDatum = ly;

  // NOOS: täckning per produkt
  const noosP = await gql(`{ products(first:100, query:"tag:NOOS status:active"){ nodes{ title productType totalInventory variants(first:12){ nodes{ title inventoryQuantity } } } } }`);
  const s8 = new Map(table(await q(`FROM sales SHOW net_items_sold WHERE product_tags CONTAINS 'NOOS' GROUP BY product_title SINCE -56d UNTIL today LIMIT 300`)).map((r) => [norm(r.product_title), num(r.net_items_sold)]));
  const paVag = new Map((doc.noos || []).filter((x) => x.paVag).map((x) => [norm(x.t), x.paVag]));
  doc.noos = noosP.products.nodes.map((p) => ({ t: p.title, typ: p.productType, lager: p.totalInventory, s8v: s8.get(norm(p.title)) || 0, storlekar: p.variants.nodes.length, slut: p.variants.nodes.filter((v) => v.inventoryQuantity <= 0).map((v) => v.title), paVag: paVag.get(norm(p.title)) || null }));

  // Lagrets ålder och produkter som står still
  const all = []; let after = null;
  for (let page = 0; page < 10; page++) {
    const d = await gql(`query($a:String){ products(first:100, after:$a, query:"inventory_total:>0"){ nodes{ title status createdAt totalInventory tags variants(first:1){ nodes{ inventoryItem{ unitCost{ amount } } } } } pageInfo{ hasNextPage endCursor } } }`, { a: after });
    all.push(...d.products.nodes);
    if (!d.products.pageInfo.hasNextPage) break;
    after = d.products.pageInfo.endCursor;
  }
  const s30 = new Map(table(await q(`FROM sales SHOW net_items_sold WHERE sales_channel != 'size-script' GROUP BY product_title SINCE -30d UNTIL today LIMIT 1000`)).map((r) => [norm(r.product_title), num(r.net_items_sold)]));
  const B = [["0–90 dagar", 0, 90], ["91–180 dagar", 91, 180], ["181–365 dagar", 181, 365], ["Över ett år", 366, 1e9]];
  const alder = B.map(([namn]) => ({ namn, enheter: 0, varde: 0, styles: 0 })), noos = { namn: "NOOS", enheter: 0, varde: 0, styles: 0 };
  const stilla = []; let tot = 0;
  for (const p of all) {
    const tags = p.tags.map((t) => t.toUpperCase());
    const tagged = tags.map((t) => launchByTag[t]).filter(Boolean).sort();
    const launch = tagged[0] || String(p.createdAt).slice(0, 10);
    const age = daysBetween(launch, D);
    const c = p.variants.nodes[0] && p.variants.nodes[0].inventoryItem.unitCost ? num(p.variants.nodes[0].inventoryItem.unitCost.amount) : 0;
    const v = p.totalInventory * c; tot += v;
    const isNoos = tags.includes("NOOS");
    const b = isNoos ? noos : alder[B.findIndex(([, lo, hi]) => age >= lo && age <= hi)];
    b.enheter += p.totalInventory; b.varde += v; b.styles += 1;
    if (p.status !== "ARCHIVED" && age > 30 && (s30.get(norm(p.title)) || 0) <= 0) stilla.push({ t: p.title, status: p.status, noos: isNoos, lansering: launch, dagar: age, lager: p.totalInventory, varde: Math.round(v) });
  }
  for (const b of [...alder, noos]) b.varde = Math.round(b.varde);
  doc.alder = [...alder, noos]; doc.alderTotal = Math.round(tot);
  doc.stilla = stilla.sort((a, b) => b.varde - a.varde);
  doc.uppdaterad = D;
  return doc;
}

async function utfall(doc, q, windsor, D) {
  const yr = +D.slice(0, 4), m0 = yr + "-01-01", cur = +D.slice(5, 7) - 1;
  if ((doc.ar || 2026) !== yr) { doc.ar = yr; doc.man = {}; doc.kanaler = []; }
  const M = (doc.man ||= {});
  const arr = (k) => (M[k] = Array.from({ length: 12 }, (_, i) => (i <= cur ? (M[k] && M[k][i] != null ? M[k][i] : 0) : null)));
  const put = (k, i, v) => { if (!Array.isArray(M[k])) arr(k); if (i >= 0 && i <= cur) M[k][i] = Math.round(num(v)); };
  const mi = (s) => +String(s).slice(5, 7) - 1;
  const errors = [];

  try {
    for (const r of table(await q(`FROM sales SHOW net_sales, orders, customers, new_customers, returning_customers WHERE sales_channel != 'size-script' TIMESERIES month SINCE ${m0} UNTIL today`))) {
      const i = mi(r.month); put("netto", i, r.net_sales); put("ordrar", i, r.orders); put("kunder", i, r.customers); put("nya", i, r.new_customers); put("aterk", i, r.returning_customers);
    }
    for (const r of table(await q(`FROM sales SHOW gross_sales, orders WHERE sales_channel != 'size-script' AND new_or_returning_customer = 'New' TIMESERIES month SINCE ${m0} UNTIL today`))) {
      const i = mi(r.month); put("nyaBrutto", i, r.gross_sales); put("nyaOrdrar", i, r.orders);
    }
    for (const r of table(await q(`FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout TIMESERIES month SINCE ${m0} UNTIL today`))) {
      const i = mi(r.month); put("sessions", i, r.sessions); put("varukorg", i, r.sessions_with_cart_additions); put("kassa", i, r.sessions_that_reached_checkout); put("kop", i, r.sessions_that_completed_checkout);
    }
    const mk = Object.fromEntries(MARKETS.map((n) => [n, { namn: n, netto: 0, ordrar: 0, nya: 0, nyaBrutto: 0, nyaOrdrar: 0, sessions: 0, varukorg: 0, kassa: 0, kop: 0 }]));
    for (const r of table(await q(`FROM sales SHOW net_sales, orders, new_customers WHERE sales_channel != 'size-script' GROUP BY billing_country SINCE ${m0} UNTIL today LIMIT 300`))) { const x = mk[market(r.billing_country)]; x.netto += Math.round(num(r.net_sales)); x.ordrar += num(r.orders); x.nya += num(r.new_customers); }
    for (const r of table(await q(`FROM sales SHOW gross_sales, orders WHERE sales_channel != 'size-script' AND new_or_returning_customer = 'New' GROUP BY billing_country SINCE ${m0} UNTIL today LIMIT 300`))) { const x = mk[market(r.billing_country)]; x.nyaBrutto += Math.round(num(r.gross_sales)); x.nyaOrdrar += num(r.orders); }
    for (const r of table(await q(`FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout GROUP BY session_country SINCE ${m0} UNTIL today LIMIT 300`))) { const x = mk[market(r.session_country)]; x.sessions += num(r.sessions); x.varukorg += num(r.sessions_with_cart_additions); x.kassa += num(r.sessions_that_reached_checkout); x.kop += num(r.sessions_that_completed_checkout); }
    doc.marknader = MARKETS.map((n) => mk[n]);
    const DEV = { mobile: "Mobil", desktop: "Dator", tablet: "Surfplatta" };
    doc.enheter = table(await q(`FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout GROUP BY session_device_type SINCE ${m0} UNTIL today`))
      .filter((r) => DEV[r.session_device_type]).map((r) => ({ namn: DEV[r.session_device_type], sessions: num(r.sessions), varukorg: num(r.sessions_with_cart_additions), kassa: num(r.sessions_that_reached_checkout), kop: num(r.sessions_that_completed_checkout) }));
  } catch (e) { errors.push("Shopify: " + e.message); }

  const yday = addDays(D, -1);
  if (windsor) {
    try {
      for (const k of ["metaSpend", "metaVisn", "metaKlick", "metaKop", "metaVarde"]) arr(k).fill(0, 0, cur + 1);
      for (const r of await windsor("facebook", ["month", "spend", "impressions", "clicks", "actions_omni_purchase", "action_values_omni_purchase"], m0, yday)) {
        const i = +r.month - 1; put("metaSpend", i, r.spend); put("metaVisn", i, r.impressions); put("metaKlick", i, r.clicks); put("metaKop", i, r.actions_omni_purchase); put("metaVarde", i, r.action_values_omni_purchase);
      }
    } catch (e) { errors.push("Meta: " + e.message); }
    try {
      for (const r of await windsor("klaviyo", ["month", "flow_conversion_value"], m0, yday)) put("klaviyoFlow", +r.month - 1, r.flow_conversion_value);
      for (const r of await windsor("klaviyo", ["month", "campaign_report_conversion_value"], m0, yday)) put("klaviyoKamp", +r.month - 1, r.campaign_report_conversion_value);
      for (const r of await windsor("klaviyo", ["month", "klaviyo_subscribed_to_email_marketing", "klaviyo_unsubscribed_from_email_marketing"], m0, yday)) { put("listNya", +r.month - 1, r.klaviyo_subscribed_to_email_marketing); put("listAvreg", +r.month - 1, r.klaviyo_unsubscribed_from_email_marketing); }
    } catch (e) { errors.push("Klaviyo: " + e.message); }
    try {
      const K = new Map();
      for (const r of await windsor("googleanalytics4", ["year_month", "session_default_channel_group", "sessions", "ecommerce_purchases", "purchase_revenue"], m0, yday)) {
        const namn = CHANNELS[r.session_default_channel_group] || "Övrigt";
        const k = K.get(namn) || { namn, sessions: Array(12).fill(null), kop: Array(12).fill(null), intakt: Array(12).fill(null) };
        const i = +String(r.year_month).slice(4, 6) - 1;
        for (const [f, v] of [["sessions", r.sessions], ["kop", r.ecommerce_purchases], ["intakt", r.purchase_revenue]]) k[f][i] = (k[f][i] || 0) + Math.round(num(v));
        K.set(namn, k);
      }
      const order = [...Object.values(CHANNELS), "Övrigt"];
      doc.kanaler = [...K.values()].sort((a, b) => order.indexOf(a.namn) - order.indexOf(b.namn));
    } catch (e) { errors.push("GA4: " + e.message); }
  } else errors.push("WINDSOR_API_KEY saknas, Meta, GA4 och Klaviyo uppdaterades inte");

  doc.period = "1 jan–" + +D.slice(8, 10) + " " + MONL[cur] + " " + yr;
  doc.uppdaterad = D;
  return { doc, errors };
}

module.exports = { sellthrough, sellthroughExtra, noos, lastYear, matcher, lager, utfall, table, stockholmDate, norm };
