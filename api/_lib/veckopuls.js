/* Veckopulsens siffror: försäljning, ordrar, returer, trafik och Meta för månaden hittills, året hittills och
   förra veckan, mot samma period förra året. Definitionerna är de som rapporten haft sedan tidigare:
     Försäljning   = total_sales i Shopify, alla kanaler. Archive sale = kanalen size-script. E-com = resten.
     Netto         = net_sales (efter rabatter och returer), e-com.
     Snittorder    = (gross_sales + discounts) / ordrar, e-com.
     Returandel    = returer (sales_reversals) / gross_sales, e-com.
     Konvertering  = ordrar / sessioner.
     Återköpsandel = ordrar från återkommande kunder / ordrar, e-com.
   Månaden och året räknas till och med söndagen före rapportens måndag, mot samma datum förra året.
   Veckan jämförs med samma veckonummer förra året. */
const { table } = require("./refresh");

const DAY = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(Date.parse(s + "T00:00:00Z") + n * DAY));
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const ARKIV = "size-script";

function isoWeek(s) {
  const d = new Date(s + "T00:00:00Z"), day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return { ar: d.getUTCFullYear(), vecka: 1 + Math.round(((d - first) / DAY - 3 + ((first.getUTCDay() + 6) % 7)) / 7) };
}
const weekKey = (s) => { const w = isoWeek(s); return w.ar + "-" + String(w.vecka).padStart(2, "0"); };
function mondayOfWeek(ar, vecka) {
  const jan4 = new Date(Date.UTC(ar, 0, 4));
  return addDays(iso(jan4), -((jan4.getUTCDay() + 6) % 7) + (vecka - 1) * 7);
}
const weeksIn = (ar) => isoWeek(ar + "-12-28").vecka;
const lyDate = (s) => { const y = +s.slice(0, 4) - 1, md = s.slice(4); return y + (md === "-02-29" ? "-02-28" : md); };
const lyWeek = (s) => { const w = isoWeek(s), m = mondayOfWeek(w.ar - 1, Math.min(w.vecka, weeksIn(w.ar - 1))); return { fran: m, till: addDays(m, 6) }; };

// alla perioder rapporten behöver, utifrån en dag i rapportveckan (normalt måndagen)
function periods(D) {
  const mon = addDays(D, -((new Date(D + "T00:00:00Z").getUTCDay() + 6) % 7)), t = addDays(mon, -1);
  const man = { fran: t.slice(0, 8) + "01", till: t }, ytd = { fran: t.slice(0, 4) + "-01-01", till: t };
  const v = { fran: addDays(mon, -7), till: t, nr: isoWeek(t).vecka };
  const ly = (p) => ({ fran: lyDate(p.fran), till: lyDate(p.till) });
  const rest = { fran: addDays(lyDate(t), 1), till: lyDate(t.slice(0, 4) + "-12-31") };
  const kommande = [];
  for (let i = 0; i < 8; i++) { const m = addDays(mon, 7 * i); kommande.push(Object.assign({ nr: isoWeek(m).vecka }, lyWeek(m))); }
  return { mandag: mon, t, vecka: isoWeek(mon).vecka, ar: isoWeek(mon).ar, man, manLy: ly(man), ytd, ytdLy: ly(ytd), v, vLy: lyWeek(t), rest, dagarKvar: Math.round((Date.parse(t.slice(0, 4) + "-12-31") - Date.parse(t)) / DAY), kommande };
}

async function period(q, p) {
  const out = { tot: 0, arkiv: 0, ecom: 0, netto: 0, ordrar: 0, brutto: 0, rabatt: 0, ret: 0, sess: null, aterkop: null, meta: null };
  for (const r of table(await q(`FROM sales SHOW gross_sales, discounts, sales_reversals, net_sales, total_sales, orders GROUP BY sales_channel SINCE ${p.fran} UNTIL ${p.till}`))) {
    out.tot += num(r.total_sales);
    if (r.sales_channel === ARKIV) { out.arkiv += num(r.total_sales); continue; }
    out.ecom += num(r.total_sales); out.netto += num(r.net_sales); out.ordrar += num(r.orders);
    out.brutto += num(r.gross_sales); out.rabatt += num(r.discounts); out.ret += -num(r.sales_reversals);
  }
  const s = table(await q(`FROM sessions SHOW sessions SINCE ${p.fran} UNTIL ${p.till}`));
  out.sess = s.length ? num(s[0].sessions) : null;
  let ater = 0, alla = 0;
  for (const r of table(await q(`FROM sales SHOW orders WHERE sales_channel != '${ARKIV}' GROUP BY new_or_returning_customer SINCE ${p.fran} UNTIL ${p.till}`))) { alla += num(r.orders); if (/^returning/i.test(r.new_or_returning_customer || "")) ater += num(r.orders); }
  out.aterkop = alla ? ater / alla : null;
  for (const k of ["tot", "arkiv", "ecom", "netto", "brutto", "rabatt", "ret"]) out[k] = Math.round(out[k]);
  return out;
}

/* q = ShopifyQL, windsor = Windsor (eller null), D = en dag i rapportveckan. */
async function compute(q, windsor, D) {
  const P = periods(D), fel = [];
  const auto = { v: 1, vecka: P.vecka, ar: P.ar, mandag: P.mandag, t: P.t, dagarKvar: P.dagarKvar,
    man: { fran: P.man.fran, till: P.man.till, nu: await period(q, P.man), ly: await period(q, P.manLy) },
    ytd: { fran: P.ytd.fran, till: P.ytd.till, nu: await period(q, P.ytd), ly: await period(q, P.ytdLy) },
    veckan: { nr: P.v.nr, fran: P.v.fran, till: P.v.till, lyFran: P.vLy.fran, lyTill: P.vLy.till, nu: await period(q, P.v), ly: await period(q, P.vLy) } };
  const rest = table(await q(`FROM sales SHOW total_sales SINCE ${P.rest.fran} UNTIL ${P.rest.till}`));
  auto.lyRest = { fran: P.rest.fran, till: P.rest.till, tot: P.rest.fran > P.rest.till || !rest.length ? 0 : Math.round(num(rest[0].total_sales)) };
  // förra årets försäljning per dag för de kommande åtta veckorna: underlag till likviditetsprognosen
  const a = P.kommande[0].fran, b = P.kommande[7].till;
  const dag = new Map(table(await q(`FROM sales SHOW total_sales TIMESERIES day SINCE ${a} UNTIL ${b}`)).map((r) => [String(r.day).slice(0, 10), num(r.total_sales)]));
  auto.kommande = P.kommande.map((w) => { let s = 0; for (let d = w.fran; d <= w.till; d = addDays(d, 1)) s += dag.get(d) || 0; return { nr: w.nr, ly: Math.round(s) }; });
  if (windsor) {
    try {
      const sum = async (from, to, parts) => {
        const rows = await windsor("facebook", ["date", "spend"], from, to);
        for (const [obj, p] of parts) { let s = 0; for (const r of rows) if (r.date >= p.fran && r.date <= p.till) s += num(r.spend); obj.meta = Math.round(s); }
      };
      await sum(P.ytd.fran, P.t, [[auto.man.nu, P.man], [auto.ytd.nu, P.ytd], [auto.veckan.nu, P.v]]);
      await sum(P.ytdLy.fran, P.vLy.till > P.ytdLy.till ? P.vLy.till : P.ytdLy.till, [[auto.man.ly, P.manLy], [auto.ytd.ly, P.ytdLy], [auto.veckan.ly, P.vLy]]);
    } catch (e) { fel.push("Meta: " + e.message); }
  } else fel.push("Meta: WINDSOR_API_KEY saknas");
  auto.fel = fel;
  auto.hamtad = new Date().toISOString();
  return auto;
}

module.exports = { compute, periods, isoWeek, weekKey, mondayOfWeek, addDays };
