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
    const prods = await gql(`query($q:String!){ products(first:100, query:$q){ nodes{ title status productType tags totalInventory variants(first:1){ nodes{ inventoryItem{ unitCost{ amount } } } } } } }`, { q: "tag:" + tag });
    for (const n of prods.products.nodes) {
      let p = byT.get(norm(n.title));
      if (!p) {
        p = { t: n.title, typ: n.productType || "", klass: n.tags.some((x) => /^noos$/i.test(x)) ? "NOOS" : "Nyhet", u30: null, u60: null, u90: null, utd: 0, netto: 0, ord: 0, ret: 0, u14: 0 };
        (dr.produkter ||= []).push(p); byT.set(norm(n.title), p);
      }
      p.lager = n.totalInventory; p.status = n.status;
      const c = n.variants.nodes[0] && n.variants.nodes[0].inventoryItem.unitCost; if (c) p.kost = num(c.amount);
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
      const rows = table(await q(`FROM sales SHOW net_items_sold WHERE product_tags CONTAINS '${tag}' TIMESERIES day SINCE ${L} UNTIL today`));
      const by = new Map(rows.map((r) => [String(r.day).slice(0, 10), num(r.net_items_sold)]));
      const k = [[0, 0]]; let c = 0;
      for (let i = 1; i <= Math.min(90, dr.dagar); i++) { c += by.get(addDays(L, i - 1)) || 0; k.push([i, c]); }
      dr.kurva = k;
    }
  }
  doc.uppdaterad = D;
  return doc;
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

module.exports = { sellthrough, lager, utfall, table, stockholmDate, norm };
