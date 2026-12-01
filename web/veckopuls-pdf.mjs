/* Veckopulsen som PDF. Ritas i webbläsaren med pdf-lib och typsnittet Inter, från en rad i tabellen veckopuls:
   auto = siffrorna från Shopify och Meta (se api/_lib/veckopuls.js), manuell = det admin skrivit.
   derive() räknar fram alla tal och färdiga texter; renderPdf() lägger ut dem på A4. */

const NB = " ", MINUS = "−";
const MON = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
const n = (v) => (typeof v === "number" && isFinite(v) ? v : 0);
const has = (v) => typeof v === "number" && isFinite(v);

/* ---------- tal ---------- */
function group(x, dec) {
  const neg = x < 0, s = Math.abs(x).toFixed(dec);
  let [i, d] = s.split(".");
  i = i.replace(/\B(?=(\d{3})+(?!\d))/g, NB);
  return (neg && Number(s) !== 0 ? MINUS : "") + i + (d ? "," + d : "");
}
const sign = (x, dec) => (x > 0 && Number(x.toFixed(dec)) !== 0 ? "+" : "") + group(x, dec);
export const fmt = {
  tkr: (kr) => (has(kr) ? group(kr / 1000, 0) + NB + "tkr" : "–"),
  tal: (v) => (has(v) ? group(v, 0) : "–"),
  mkr: (kr, dec = 1) => (has(kr) ? group(kr / 1e6, dec) + NB + "Mkr" : "–"),
  kr10: (kr) => (has(kr) ? group(Math.round(kr / 10) * 10, 0) + NB + "kr" : "–"),
  kr: (kr) => (has(kr) ? group(kr, 0) + NB + "kr" : "–"),
  pct: (v, dec = 0) => (has(v) ? group(v * 100, dec) + NB + "%" : "–"),
  diff: (nu, ly, dec = 0) => (has(nu) && has(ly) && ly !== 0 ? sign((nu / ly - 1) * 100, dec) + NB + "%" : "–"),
  pp: (nu, ly, dec = 1) => (has(nu) && has(ly) ? sign((nu - ly) * 100, dec) + NB + "pp" : "–"),
};
const dkort = (iso) => { const d = String(iso || "").split("-"); return d.length === 3 ? +d[2] + " " + MON[+d[1] - 1].slice(0, 3) : ""; };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// nyckeltal för en period (P ur auto)
function kpi(P) {
  if (!P) return {};
  const efterRabatt = n(P.brutto) + n(P.rabatt);
  return { tot: P.tot, arkiv: P.arkiv, ecom: P.ecom, netto: P.netto, ordrar: P.ordrar, sess: P.sess, meta: P.meta, aterkop: P.aterkop,
    snitt: P.ordrar ? efterRabatt / P.ordrar : null, ret: P.brutto ? n(P.ret) / P.brutto : null,
    konv: P.sess ? P.ordrar / P.sess : null, nettoSess: P.sess ? P.netto / P.sess : null, marknad: has(P.meta) && P.netto ? P.meta / P.netto : null };
}

export const DEFAULTS = { arsmal: 23, faktor: 1.178, metaAndel: 3, tillvaxt: 10, lopande: 186, kreditram: 0, nyttjad: 0, start: 0 };

/* Likviditet kommande åtta veckor. In = förra årets försäljning samma veckor gånger tillväxten. Ut = löpande kostnader
   per vecka och de utbetalningar som lagts på en vecka. En utbetalning på kredit ökar nyttjad kredit i stället för att
   minska kassan. Belopp i tkr, minus = utbetalning. */
export function likviditet(auto, man) {
  const L = Object.assign({}, DEFAULTS, (man && man.lik) || {}), utb = (man && Array.isArray(man.utb) ? man.utb : []);
  const veckor = (auto && Array.isArray(auto.kommande) ? auto.kommande : []);
  let kassa = n(L.start), nyttjad = n(L.nyttjad);
  const punkter = [{ etikett: "nu", kassa, total: kassa + n(L.kreditram) - nyttjad, poster: [] }];
  let inSumma = 0;
  for (const w of veckor) {
    const inn = n(w.ly) / 1000 * (1 + n(L.tillvaxt) / 100); inSumma += inn;
    const poster = utb.filter((u) => +u.vecka === w.nr && has(+u.belopp) && +u.belopp !== 0);
    kassa += inn - n(L.lopande);
    for (const u of poster) { if (u.kredit) nyttjad += Math.abs(+u.belopp); else kassa += +u.belopp; }
    punkter.push({ etikett: "v." + w.nr, nr: w.nr, kassa, total: kassa + n(L.kreditram) - nyttjad, poster });
  }
  const lagst = punkter.slice(1).reduce((a, b) => (b.kassa < a.kassa ? b : a), punkter[1] || punkter[0]);
  return { punkter, lagst, inSumma, L };
}

export function derive(row) {
  const A = row.auto || {}, M = row.manuell || {};
  const B = Object.assign({ arsmal: DEFAULTS.arsmal, faktor: DEFAULTS.faktor, metaAndel: DEFAULTS.metaAndel }, M.budget || {});
  const man = A.man || {}, ytd = A.ytd || {}, vk = A.veckan || {};
  const mn = kpi(man.nu), ml = kpi(man.ly), yn = kpi(ytd.nu), yl = kpi(ytd.ly), vn = kpi(vk.nu), vl = kpi(vk.ly);
  const t = String(A.t || row.datum || ""), ar = +t.slice(0, 4), manad = MON[+t.slice(5, 7) - 1] || "", dag = +t.slice(8, 10);
  const spann = cap(manad.slice(0, 3)) + " 1–" + dag, vnr = "v." + (vk.nr || "");
  const mal = n(B.arsmal) * 1e6, f = n(B.faktor), g = n((M.lik || {}).tillvaxt != null ? M.lik.tillvaxt : DEFAULTS.tillvaxt) / 100;
  const budMan = has(ml.tot) ? ml.tot * f : null, budYtd = has(yl.tot) ? yl.tot * f : null;
  const kvar = has(yn.tot) ? mal - yn.tot : null, perVecka = has(kvar) && A.dagarKvar > 0 ? kvar / (A.dagarKvar / 7) : null;
  const lyRest = A.lyRest ? n(A.lyRest.tot) : null, land = (k) => (has(yn.tot) && has(lyRest) ? yn.tot + lyRest * (1 + k) : null);
  const metaBud = has(mn.netto) ? mn.netto * n(B.metaAndel) / 100 : null;
  const kom = B.kom || {};
  const restSpann = dkort(new Date(Date.parse(t + "T00:00:00Z") + 864e5).toISOString().slice(0, 10)) + "–31 dec";

  const brickor = [
    { t: "Försäljning " + manad.slice(0, 3), v: fmt.tkr(mn.tot), s: "LY " + fmt.tal(n(ml.tot) / 1000) + " (" + fmt.diff(mn.tot, ml.tot) + ") · " + vnr + " " + fmt.tal(n(vn.tot) / 1000) },
    { t: "Ordrar", v: fmt.tal(mn.ordrar), s: "LY " + fmt.tal(ml.ordrar) + " (" + fmt.diff(mn.ordrar, ml.ordrar) + ") · " + vnr + " " + fmt.tal(vn.ordrar) },
    { t: "Snittorder", v: fmt.kr10(mn.snitt), s: "LY " + fmt.kr10(ml.snitt) + " (" + fmt.diff(mn.snitt, ml.snitt) + ")" },
    { t: "Returandel", v: fmt.pct(mn.ret), s: "LY " + fmt.pct(ml.ret) + " · " + vnr + " " + fmt.pct(vn.ret) },
    { t: "YTD vs " + (ar - 1), v: fmt.diff(yn.tot, yl.tot), s: group(n(yn.tot) / 1e6, 1) + " mot " + fmt.mkr(yl.tot) },
    { t: "YTD vs budget", v: has(yn.tot) && has(budYtd) ? sign((yn.tot - budYtd) / 1e6, 1) + NB + "Mkr" : "–", s: "mot " + group(n(B.arsmal), n(B.arsmal) % 1 ? 1 : 0) + " Mkr" },
  ];
  const period = {
    head: ["", spann + " " + ar, spann + " " + (ar - 1), "±", "YTD " + ar, "YTD " + (ar - 1), "±"],
    rows: [
      { fet: true, c: ["Försäljning totalt", fmt.tkr(mn.tot), fmt.tkr(ml.tot), fmt.diff(mn.tot, ml.tot), fmt.mkr(yn.tot), fmt.mkr(yl.tot), fmt.diff(yn.tot, yl.tot)] },
      { c: ["varav archive sale (offline)", mn.arkiv ? fmt.tkr(mn.arkiv) : "—", ml.arkiv ? fmt.tkr(ml.arkiv) : "—", "", yn.arkiv ? fmt.tkr(yn.arkiv) : "—", yl.arkiv ? fmt.tkr(yl.arkiv) : "—", ""] },
      { c: ["Försäljning e-com", fmt.tkr(mn.ecom), fmt.tkr(ml.ecom), fmt.diff(mn.ecom, ml.ecom), fmt.mkr(yn.ecom), fmt.mkr(yl.ecom), fmt.diff(yn.ecom, yl.ecom)] },
      { c: ["Netto efter returer e-com", fmt.tkr(mn.netto), fmt.tkr(ml.netto), fmt.diff(mn.netto, ml.netto), fmt.mkr(yn.netto), fmt.mkr(yl.netto), fmt.diff(yn.netto, yl.netto)] },
      { c: ["Ordrar e-com", fmt.tal(mn.ordrar), fmt.tal(ml.ordrar), fmt.diff(mn.ordrar, ml.ordrar), fmt.tal(yn.ordrar), fmt.tal(yl.ordrar), fmt.diff(yn.ordrar, yl.ordrar)] },
      { c: ["Snittorder e-com", fmt.kr10(mn.snitt), fmt.kr10(ml.snitt), fmt.diff(mn.snitt, ml.snitt), fmt.kr10(yn.snitt), fmt.kr10(yl.snitt), fmt.diff(yn.snitt, yl.snitt)] },
      { c: ["Returandel e-com", fmt.pct(mn.ret, 1), fmt.pct(ml.ret, 1), fmt.pp(mn.ret, ml.ret), fmt.pct(yn.ret, 1), fmt.pct(yl.ret, 1), fmt.pp(yn.ret, yl.ret)] },
    ] };
  const veckoNot = vk.fran ? vnr + " (" + (+vk.fran.slice(8)) + "–" + dkort(vk.till) + ") mot samma vecka " + (ar - 1) + ": " + fmt.tal(n(vn.tot) / 1000) + " mot " + fmt.tkr(vl.tot) + " (" + fmt.diff(vn.tot, vl.tot) + "), " + fmt.tal(vn.ordrar) + " mot " + fmt.tal(vl.ordrar) + " ordrar, snittorder " + fmt.tal(Math.round(n(vn.snitt) / 10) * 10) + " mot " + fmt.kr10(vl.snitt) + ", returer " + fmt.pct(vn.ret) + " mot " + fmt.pct(vl.ret) + "." : "";
  const trafik = {
    head: ["", vnr, spann + " " + ar, spann + " " + (ar - 1), "±", "YTD " + ar, "YTD " + (ar - 1), "±"],
    rows: [
      { c: ["Sessioner", fmt.tal(vn.sess), fmt.tal(mn.sess), fmt.tal(ml.sess), fmt.diff(mn.sess, ml.sess), fmt.tal(yn.sess), fmt.tal(yl.sess), fmt.diff(yn.sess, yl.sess)] },
      { c: ["Konvertering (ordrar/sessioner)", fmt.pct(vn.konv, 2), fmt.pct(mn.konv, 2), fmt.pct(ml.konv, 2), fmt.pp(mn.konv, ml.konv, 2), fmt.pct(yn.konv, 2), fmt.pct(yl.konv, 2), fmt.pp(yn.konv, yl.konv, 2)] },
      { c: ["Netto/session (e-com)", fmt.kr(vn.nettoSess), fmt.kr(mn.nettoSess), fmt.kr(ml.nettoSess), fmt.diff(mn.nettoSess, ml.nettoSess), fmt.kr(yn.nettoSess), fmt.kr(yl.nettoSess), fmt.diff(yn.nettoSess, yl.nettoSess)] },
      { c: ["Meta Ads", fmt.tkr(vn.meta), fmt.tkr(mn.meta), fmt.tkr(ml.meta), fmt.diff(mn.meta, ml.meta), fmt.tkr(yn.meta), fmt.tkr(yl.meta), fmt.diff(yn.meta, yl.meta)] },
      { c: ["Marknad % (Meta/netto e-com)", fmt.pct(vn.marknad, 1), fmt.pct(mn.marknad, 1), fmt.pct(ml.marknad, 1), fmt.pp(mn.marknad, ml.marknad), fmt.pct(yn.marknad, 1), fmt.pct(yl.marknad, 1), fmt.pp(yn.marknad, yl.marknad)] },
      { c: ["Återköpsandel", fmt.pct(vn.aterkop), fmt.pct(mn.aterkop), fmt.pct(ml.aterkop), fmt.pp(mn.aterkop, ml.aterkop, 0), fmt.pct(yn.aterkop), fmt.pct(yl.aterkop), fmt.pp(yn.aterkop, yl.aterkop, 0)] },
    ] };
  const malTxt = group(n(B.arsmal), n(B.arsmal) % 1 ? 1 : 0) + " Mkr";
  const budget = {
    intro: M.budgetIntro || "Budgeten för " + ar + " är " + malTxt + " total försäljning (Shopify total_sales inkl. archive sale). Den följs som förra årets försäljning samma period × " + String(f).replace(".", ",") + ".",
    head: ["", "Utfall", "Budget", "±", "Kommentar"],
    rows: [
      { c: [cap(manad) + " 1–" + dag, fmt.tkr(mn.tot), fmt.tkr(budMan), has(budMan) ? sign((mn.tot - budMan) / 1000, 0) + " (" + fmt.diff(mn.tot, budMan) + ")" : "–", kom.man || ""] },
      { c: ["YTD 1 jan–" + dkort(t), fmt.mkr(yn.tot, 2), fmt.mkr(budYtd, 2), has(budYtd) ? sign((yn.tot - budYtd) / 1e6, 2) + NB + "Mkr" : "–", kom.ytd || ""] },
      { c: ["Kvar till " + malTxt + ", " + restSpann, "", fmt.mkr(kvar, 2), has(perVecka) ? fmt.tal(perVecka / 1000) + NB + "tkr/v" : "–", kom.kvar || (has(lyRest) && lyRest > 0 && has(kvar) ? "Samma " + A.dagarKvar + " dagar " + (ar - 1) + ": " + fmt.mkr(lyRest, 2) + " – målet kräver " + group(kvar / lyRest, 2) + " × förra året" : "")] },
      { fet: true, c: ["Landning helår, resten LY " + sign(g * 100, 0) + NB + "%", fmt.mkr(land(g)), fmt.mkr(mal), has(land(g)) ? sign((land(g) - mal) / 1e6, 1) + NB + "Mkr" : "–", kom.landning || "LY +0 %: " + fmt.mkr(land(0)) + " · LY +30 %: " + fmt.mkr(land(0.3))] },
      { c: ["Meta Ads " + manad, fmt.tkr(mn.meta), fmt.tkr(metaBud), has(mn.meta) && has(metaBud) ? sign((mn.meta - metaBud) / 1000, 0) + NB + "tkr" : "–", kom.meta || (has(mn.marknad) ? fmt.pct(mn.marknad, 1) + " av nettot mot " + group(n(B.metaAndel), 0) + " %-regeln" : "")] },
      ...((Array.isArray(B.rader) ? B.rader : []).filter((r) => r && r.t).map((r) => ({ c: [r.t, r.utfall || "", r.budget || "", r.diff || "", r.kom || ""] }))),
    ] };
  return { ar, manad, dag, spann, vnr, brickor, period, veckoNot, trafik, budget, lik: likviditet(A, M),
    rubrikManad: cap(manad) + " i siffror", rubrikManadSub: "1–" + dag + " " + manad.slice(0, 3) + " mot " + (ar - 1), rubrikBudget: ar + " mot " + malTxt };
}

/* ---------- PDF ---------- */
const W = 595.28, H = 841.89, L = 42, R = 42, TOP = 44, BOTTOM = 48, CW = W - L - R;

export async function renderPdf(row, env) {
  const { PDFDocument, rgb } = env.PDFLib;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(env.fontkit);
  const F = await pdf.embedFont(env.fonts.regular, { subset: true }), FB = await pdf.embedFont(env.fonts.bold, { subset: true });
  const ok = new Set(F.getCharacterSet());
  const SUB = { "≈": "~", "→": "–", "←": "–", "≥": ">=", "≤": "<=", "­": "", "​": "", "\t": " " };
  const clean = (s) => Array.from(String(s == null ? "" : s)).map((ch) => (ok.has(ch.codePointAt(0)) ? ch : SUB[ch] != null ? SUB[ch] : ch === "\n" ? "\n" : "?")).join("");
  const INK = rgb(0.13, 0.13, 0.13), MUT = rgb(0.43, 0.43, 0.41), LINE = rgb(0.82, 0.81, 0.78), TINT = rgb(0.953, 0.949, 0.918), SOFT = rgb(0.62, 0.62, 0.6);
  const M = row.manuell || {}, D = derive(row), vnrRapport = (row.auto && row.auto.vecka) || +String(row.vecka).slice(5);
  pdf.setTitle("Rubato Veckopuls v." + vnrRapport); pdf.setAuthor("Rubato"); pdf.setLanguage("sv-SE");

  let page, y;
  const newPage = () => { page = pdf.addPage([W, H]); y = H - TOP; };
  const ensure = (h) => { if (y - h < BOTTOM) newPage(); };
  const width = (s, size, font = F) => font.widthOfTextAtSize(s, size);
  const draw = (s, x, yb, o = {}) => { if (s) page.drawText(s, { x, y: yb, size: o.size || 8.6, font: o.font || F, color: o.color || INK }); };
  // text med spärrning (versaler i små etiketter), från vänster eller högerställd
  const spaced = (s, x, yb, o = {}) => { const size = o.size || 6.2, font = o.font || F, sp = o.sp == null ? 1.1 : o.sp; let cx = x; for (const ch of s) { page.drawText(ch, { x: cx, y: yb, size, font, color: o.color || MUT }); cx += font.widthOfTextAtSize(ch, size) + sp; } return cx - x - sp; };
  const spacedW = (s, o = {}) => { const size = o.size || 6.2, font = o.font || F, sp = o.sp == null ? 1.1 : o.sp; let w = 0; for (const ch of s) w += font.widthOfTextAtSize(ch, size) + sp; return Math.max(0, w - sp); };
  const wrap = (text, size, maxW, font = F) => {
    const out = [];
    for (const par of clean(text).split("\n")) {
      let line = "";
      for (const word of par.split(/ +/)) {
        const t = line ? line + " " + word : word;
        if (width(t, size, font) <= maxW || !line) line = t; else { out.push(line); line = word; }
      }
      out.push(line);
    }
    return out;
  };
  const hr = (yy, x1 = L, x2 = W - R, th = 0.5, color = LINE) => page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: th, color });
  const para = (text, o = {}) => {
    if (!text || !String(text).trim()) return;
    const size = o.size || 8.6, lead = o.lead || size * 1.5, x = o.x || L, w = o.w || CW;
    for (const ln of wrap(text, size, w, o.font || F)) { ensure(lead); if (ln) draw(ln, x, y - size, { size, font: o.font, color: o.color }); y -= ln ? lead : lead * 0.45; }
    y -= o.gap == null ? 4 : o.gap;
  };
  const label = (s, o = {}) => { ensure(16); spaced(clean(s).toUpperCase(), o.x || L, y - 7, { size: 6.2 }); y -= 13; };
  const section = (nr, title, sub) => {
    ensure(70); y -= 12;
    draw(String(nr), L, y - 12, { size: 7, color: MUT });
    draw(clean(title), L + 13, y - 14, { size: 15 });
    if (sub) { const tw = width(clean(title), 15); draw("·  " + clean(sub), L + 13 + tw + 8, y - 14, { size: 11, color: MUT }); }
    y -= 21; hr(y, L, W - R, 0.8, INK); y -= 9;
  };
  // tabell: cols = [{w: andel, h: "r"|"l"}], head = [..], rows = [{c: [..], fet}]
  const tabell = (cols, head, rows, o = {}) => {
    const size = o.size || 7.6, lead = size * 1.42, pad = 3.4, tot = cols.reduce((s, c) => s + c.w, 0);
    const xs = []; let cx = L; for (const c of cols) { const cw = CW * c.w / tot; xs.push([cx, cw]); cx += cw; }
    const cell = (s, i, yb, font, color) => { const [x, cw] = xs[i]; const t = s; draw(t, cols[i].h === "r" ? x + cw - 4 - width(t, size, font) : x + (i ? 4 : 0), yb, { size, font, color }); };
    ensure(40);
    head.forEach((s, i) => { const [x, cw] = xs[i], t = clean(s).toUpperCase(), tw = spacedW(t, { size: 5.4, sp: 0.8 }); spaced(t, cols[i].h === "r" ? x + cw - 4 - tw : x + (i ? 4 : 0), y - 8, { size: 5.4, sp: 0.8 }); });
    y -= 12; hr(y, L, W - R, 0.6, SOFT);
    for (const r of rows) {
      const font = r.fet ? FB : F, lines = r.c.map((s, i) => wrap(s, size, xs[i][1] - 8, font)), hgt = Math.max(...lines.map((l) => l.length)) * lead + pad * 2;
      ensure(hgt);
      if (r.fet) page.drawRectangle({ x: L, y: y - hgt, width: CW, height: hgt, color: TINT });
      lines.forEach((ls, i) => ls.forEach((ln, k) => cell(ln, i, y - pad - size - k * lead + 0.6, font, r.dampad ? MUT : INK)));
      y -= hgt; hr(y);
    }
    y -= 6;
  };
  // rader i en ruta (Kassa, Skatteverket): {t, v, stil}. Mäter om rita = false.
  const rutRader = (rader, x, w, top, rita) => {
    let yy = top;
    for (const r of rader) {
      if (!r || (!r.t && !r.v)) continue;
      const stil = r.stil || "";
      if (stil === "not") { for (const ln of wrap(r.t, 6.4, w)) { if (rita) draw(ln, x, yy - 7.4, { size: 6.4, color: MUT }); yy -= 9.6; } yy -= 1.5; continue; }
      const font = stil === "fet" ? FB : F, color = stil === "gra" ? MUT : INK, v = clean(r.v || ""), vw = width(v, 8.2, font);
      if (stil === "fet") { yy -= 2.5; if (rita) hr(yy, x, x + w, 0.5, SOFT); yy -= 2.5; }
      const ls = wrap(r.t || "", 8.2, w - vw - 10, font);
      ls.forEach((ln, k) => { if (rita) draw(ln, x, yy - 9 - k * 11.6, { size: 8.2, font, color }); });
      if (rita && v) draw(v, x + w - vw, yy - 9, { size: 8.2, font, color });
      yy -= Math.max(1, ls.length) * 11.6 + 2.4;
    }
    return top - yy;
  };

  /* ---- sidhuvud ---- */
  newPage();
  spaced("RUBATO", L, y - 16, { size: 13.5, sp: 5.2, color: INK });
  { const a = "Veckopuls", b = " · ekonomi", wb = width(b, 19), wa = width(a, 19); draw(a, W - R - wb - wa, y - 17, { size: 19 }); draw(b, W - R - wb, y - 17, { size: 19, color: MUT }); }
  y -= 26;
  spaced(clean(M.undertitel || "Vecka " + vnrRapport).toUpperCase(), L, y - 6, { size: 5.8, sp: 1.25 });
  y -= 12; hr(y, L, W - R, 0.8, INK); y -= 2;

  /* ---- 1 Pengar ---- */
  section(1, "Pengar");
  if (M.leverantorer) { label("Större leverantörsfakturor"); para(M.leverantorer, { gap: 6 }); }
  {
    const gap = 12, bw = (CW - gap) / 2, padX = 9, a = Array.isArray(M.kassa) ? M.kassa : [], b = Array.isArray(M.skatt) ? M.skatt : [];
    if (a.length || b.length) {
      const hgt = Math.max(rutRader(a, 0, bw - 2 * padX, 0, false), rutRader(b, 0, bw - 2 * padX, 0, false)) + 30;
      ensure(hgt + 6);
      [[a, M.kassaTitel || "Kassa", L], [b, M.skattTitel || "Skatteverket", L + bw + gap]].forEach(([rader, titel, x]) => {
        page.drawRectangle({ x, y: y - hgt, width: bw, height: hgt, color: TINT });
        spaced(clean(titel).toUpperCase(), x + padX, y - 14, { size: 5.8 });
        rutRader(rader, x + padX, bw - 2 * padX, y - 20, true);
      });
      y -= hgt + 10;
    }
  }
  /* likviditetsdiagram */
  {
    const P = D.lik.punkter;
    if (P.length > 1) {
      const ch = 150, under = 46;
      ensure(ch + under + 40);
      label("Likviditet kommande " + (P.length - 1) + " veckor  ·  prognos, tkr vid veckans slut");
      const x0 = L + 30, x1 = W - R - 62, top = y - 6, bot = y - ch;
      const vals = P.flatMap((p) => [p.kassa, p.total]), lo0 = Math.min(0, ...vals), hi0 = Math.max(0, ...vals);
      const stepRaw = (hi0 - lo0) / 6 || 100, pow = Math.pow(10, Math.floor(Math.log10(stepRaw))), step = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((s) => s >= stepRaw) || stepRaw;
      const lo = Math.floor(lo0 / step) * step, hi = Math.ceil(hi0 / step) * step || step;
      const X = (i) => x0 + (x1 - x0) * i / (P.length - 1), Y = (v) => bot + (top - bot) * (v - lo) / (hi - lo);
      page.drawRectangle({ x: L, y: bot - 4, width: CW, height: top - bot + 12, color: rgb(0.985, 0.983, 0.968) });
      for (let v = lo; v <= hi + 1e-6; v += step) { hr(Y(v), x0, x1, v === 0 ? 0.7 : 0.35, v === 0 ? SOFT : LINE); const t = group(v, 0); draw(t, x0 - 6 - width(t, 6), Y(v) - 2, { size: 6, color: MUT }); }
      // yta under kassan ned till noll
      const area = "M " + X(0) + " " + (H - Y(0)) + " " + P.map((p, i) => "L " + X(i) + " " + (H - Y(p.kassa))).join(" ") + " L " + X(P.length - 1) + " " + (H - Y(0)) + " Z";
      page.drawSvgPath(area, { x: 0, y: H, color: TINT, opacity: 0.9 });
      for (let i = 1; i < P.length; i++) {
        page.drawLine({ start: { x: X(i - 1), y: Y(P[i - 1].total) }, end: { x: X(i), y: Y(P[i].total) }, thickness: 0.9, color: MUT, dashArray: [3, 2.5] });
        page.drawLine({ start: { x: X(i - 1), y: Y(P[i - 1].kassa) }, end: { x: X(i), y: Y(P[i].kassa) }, thickness: 1.6, color: INK });
      }
      P.forEach((p, i) => { const t = p.etikett; draw(t, X(i) - width(t, 6.4) / 2, bot - 14, { size: 6.4, color: MUT }); });
      const last = P[P.length - 1];
      draw("Kassa", x1 + 7, Y(last.kassa) + 2, { size: 6.6, font: FB }); draw(group(last.kassa, 0) + " tkr", x1 + 7, Y(last.kassa) - 6, { size: 6.6, font: FB });
      if (Math.abs(Y(last.total) - Y(last.kassa)) > 18) { draw("Kassa + kredit", x1 + 7, Y(last.total) + 2, { size: 6.2, color: MUT }); draw(group(last.total, 0) + " tkr", x1 + 7, Y(last.total) - 6, { size: 6.2, color: MUT }); }
      draw(group(P[0].kassa, 0), X(0) - 4, Y(P[0].kassa) + 4, { size: 6, color: MUT });
      const lg = D.lik.lagst; if (lg && lg !== last) { const i = P.indexOf(lg), t = "Lägst " + group(lg.kassa, 0); draw(t, X(i) + 4, Y(lg.kassa) - 8, { size: 6, font: FB }); }
      y = bot - 20;
      // utbetalningarna som ligger i prognosen, per vecka
      const med = P.filter((p) => p.poster && p.poster.length);
      if (med.length) {
        const txt = med.map((p) => p.etikett + ": " + p.poster.map((u) => (u.kort || u.post) + " " + group(Math.abs(+u.belopp), 0) + (u.kredit ? " (på kredit)" : +u.belopp > 0 ? " in" : "")).join(", ")).join("   ·   ");
        para("I prognosen: " + txt, { size: 6.6, lead: 9.4, color: MUT, gap: 3 });
      }
      const lg2 = D.lik.lagst, L2 = D.lik.L;
      para("Lägst " + group(lg2.kassa, 0) + " tkr i " + lg2.etikett + ", " + group(last.kassa, 0) + " tkr efter " + last.etikett + ". In = förra årets försäljning samma veckor " + sign(n(L2.tillvaxt), 0) + " % (" + group(D.lik.inSumma, 0) + " tkr på " + (P.length - 1) + " veckor). Ut = löpande kostnader " + group(n(L2.lopande), 0) + " tkr/vecka och betalningarna ovan. " + (M.lik && M.lik.kommentar ? M.lik.kommentar : ""), { size: 7.2, lead: 10.6, color: MUT, gap: 2 });
    }
  }

  /* ---- 2 Läget ---- */
  if (M.laget && M.laget.trim()) { section(2, "Läget"); for (const p of M.laget.split(/\n+/)) para(p, { gap: 3 }); }

  /* ---- 3 Månaden i siffror ---- */
  const harTal = !!(row.auto && row.auto.man && row.auto.ytd);
  if (!harTal) { section(3, "Siffrorna"); para("Veckans siffror från Shopify och Meta är inte hämtade än. Avsnitten Månaden i siffror, Trafik och marknad och Budgetuppföljning fylls i när de finns."); }
  if (harTal) {
  section(3, D.rubrikManad, D.rubrikManadSub);
  {
    const k = D.brickor.length, tw = CW / k, hgt = 52;
    ensure(hgt + 8);
    page.drawRectangle({ x: L, y: y - hgt, width: CW, height: hgt, color: TINT });
    D.brickor.forEach((b, i) => {
      const x = L + tw * i + 8;
      spaced(clean(b.t).toUpperCase(), x, y - 11, { size: 5.2, sp: 0.7 });
      draw(clean(b.v), x, y - 29, { size: 15 });
      wrap(b.s, 5.8, tw - 14).slice(0, 2).forEach((ln, j) => draw(ln, x, y - 39 - j * 7.6, { size: 5.8, color: MUT }));
    });
    y -= hgt + 10;
  }
  label("Period mot period  ·  samma dagar förra året och hittills i år");
  tabell([{ w: 2.5 }, { w: 1.2, h: "r" }, { w: 1.2, h: "r" }, { w: 0.9, h: "r" }, { w: 1.2, h: "r" }, { w: 1.2, h: "r" }, { w: 0.9, h: "r" }], D.period.head, D.period.rows);
  para([D.veckoNot, M.komManad || ""].filter(Boolean).join(" "), { size: 7.2, lead: 10.6, color: MUT });

  /* ---- 4 Trafik och marknad ---- */
  section(4, "Trafik och marknad");
  tabell([{ w: 2.5 }, { w: 0.9, h: "r" }, { w: 1.2, h: "r" }, { w: 1.2, h: "r" }, { w: 0.9, h: "r" }, { w: 1.1, h: "r" }, { w: 1.1, h: "r" }, { w: 0.9, h: "r" }], D.trafik.head, D.trafik.rows);
  para(M.komTrafik, { size: 7.2, lead: 10.6, color: MUT });

  /* ---- 5 Budgetuppföljning ---- */
  section(5, "Budgetuppföljning", D.rubrikBudget);
  para(D.budget.intro, { gap: 5 });
  tabell([{ w: 2.4 }, { w: 1, h: "r" }, { w: 1, h: "r" }, { w: 1.15, h: "r" }, { w: 3.3 }], D.budget.head, D.budget.rows);
  para(M.komBudget, { size: 7.2, lead: 10.6, color: MUT });
  }

  /* ---- 6 Beslut på mötet ---- */
  const beslut = (Array.isArray(M.beslut) ? M.beslut : []).filter((b) => b && (b.rubrik || b.text));
  if (beslut.length) {
    section(6, "Beslut på mötet");
    beslut.forEach((b, i) => {
      const ls = wrap(b.text || "", 7.8, CW - 44), hgt = Math.max(30, 14 + ls.length * 11 + 8);
      ensure(hgt + 4);
      page.drawRectangle({ x: L, y: y - hgt, width: 26, height: hgt, color: TINT });
      draw(String(i + 1), L + 13 - width(String(i + 1), 12) / 2, y - hgt / 2 - 4, { size: 12 });
      draw(clean(b.rubrik || ""), L + 36, y - 11, { size: 8.4, font: FB });
      ls.forEach((ln, k) => draw(ln, L + 36, y - 23 - k * 11, { size: 7.8 }));
      y -= hgt; hr(y); y -= 3;
    });
  }

  /* ---- Bilaga ---- */
  const utb = (Array.isArray(M.utb) ? M.utb : []).filter((u) => u && (u.post || u.datum));
  if (utb.length || M.kallor || M.betalt) {
    y -= 8; label("Bilaga");
    para(M.kallor, { size: 7.2, lead: 10.6, color: MUT, gap: 6 });
    if (utb.length) {
      ensure(60);
      draw("A", L, y - 12, { size: 7, color: MUT }); draw("Kända utbetalningar framåt", L + 13, y - 13, { size: 12 }); y -= 22;
      tabell([{ w: 1.1 }, { w: 4.6 }, { w: 1.1, h: "r" }, { w: 2.6 }], ["Datum", "Post", "Belopp", "Kommentar"],
        utb.map((u) => ({ c: [u.datum || "", u.post || "", has(+u.belopp) && u.belopp !== "" && u.belopp != null ? (+u.belopp > 0 ? "+" : "") + group(Math.abs(+u.belopp), 0) + NB + "tkr" : "", [u.kommentar, u.kredit ? "på kredit" : "", !u.vecka && has(+u.belopp) && u.belopp != null && u.belopp !== "" ? "ej i prognosen" : ""].filter(Boolean).join("; ")] })), { size: 7.2 });
    }
    para(M.betalt, { size: 7.2, lead: 10.6, color: MUT });
  }

  /* sidfot */
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const t = "Rubato · Veckopuls v." + vnrRapport + (row.klar ? "" : " · utkast") + " · " + (i + 1) + "/" + pages.length;
    p.drawText(clean(t), { x: W - R - width(clean(t), 6), y: 26, size: 6, font: F, color: MUT });
  });
  return pdf.save();
}
