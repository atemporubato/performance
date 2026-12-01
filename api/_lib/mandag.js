/* Måndagsmailet: vad som behöver aktiveras den här veckan, med förslag per kanal, och uppföljning av det som gjorts.
   Mailet är ett underlag. Inget publiceras, skickas eller ändras i Klaviyo, Meta, Instagram eller Shopify härifrån. */
const A = require("./aktivera");

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const SITE = "https://performance.atemporubato.com";
const C = { paper: "#F8F7F0", surface: "#FDFCF7", ink: "#212121", muted: "#6B6B66", line: "#DAD9D2", late: "#9B2C1F", ok: "#2F5E3F", tint: "#ECEBE2" };
const F = "Georgia, 'Times New Roman', serif", FL = "'Helvetica Neue', Helvetica, Arial, sans-serif";

function isoWeek(iso) {
  const d = new Date(iso + "T00:00:00Z"), day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return { ar: d.getUTCFullYear(), vecka: 1 + Math.round(((d - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7) };
}
const weekKey = (iso) => { const w = isoWeek(iso); return w.ar + "-" + String(w.vecka).padStart(2, "0"); };

// vad som föreslås per kanal för en produkt, efter hur långt från målet prognosen ligger
function kanaler(c, act, z, ihop) {
  const p = c.p, seg = A.segment(p), i = p.t.search(/ in /i);
  const kort = (i < 0 ? p.t : p.t.slice(0, i) + " " + p.t.slice(i + 4)).replace(/["”“]/g, "");
  const out = [];
  if (act.steg === "v") {
    out.push(["Startsida", "Lägg högt på startsidan och i kategorin."], ["Instagram", "Visa plagget i stories" + (ihop ? ", gärna ihop med " + ihop : "") + "." + (act.fa ? " Få enheter saknas, eget utskick behövs inte." : "")]);
    return out;
  }
  out.push(["Nyhetsbrev", "Segment: " + seg + "."]);
  if (act.steg === "n") return out;
  out.push(["Instagram", "Nya stylingbilder i flödet" + (ihop ? ", gärna ihop med " + ihop : "") + "."]);
  out.push(["Meta", "Bildannons med produktlänk i retargeting (Engaged 30d och Visitors 180d)" + (act.steg === "k" ? " och i prospecting" : "") + ". Annonsnamn: " + c.d.namn + " | IMG | " + kort + " | v1"]);
  if (act.steg === "k") {
    const st = (Array.isArray(p.st) ? p.st : []).filter((x) => A.n(x.l) > 0).sort((a, b) => A.n(b.l) - A.n(a.l)).slice(0, 3).map((x) => x.s + " (" + A.num(x.l) + " st)");
    out.push(["Gifting", "Två till tre plagg till profiler som bär dem i sina kanaler." + (st.length ? " Mest i lager: " + st.join(", ") + "." : "")]);
  }
  return out;
}

/* D = dokumentet sellthrough, akt = rader ur tabellen aktivering, prev = dokumentet mandagsmail (förra måndagens förslag),
   idag = datum (YYYY-MM-DD). Returnerar { subject, html, forslag } där forslag sparas till nästa veckas uppföljning. */
function build(D, akt, prev, idag) {
  const g = A.goal(D), mal = Math.round(g * 100), today = A.dnum(idag), w = isoWeek(idag);
  const drops = (D.drops || []).slice().sort((a, b) => A.n(a.dagar) - A.n(b.dagar));
  const live = drops.filter((d) => d.dagar >= 7 && d.dagar < 90);
  const cand = live.flatMap((d) => A.candidates(d, g)).sort((a, b) => b.behind - a.behind);
  // varje produkt en gång, i den yngsta droppen den finns i
  const seen = new Set(), prods = [];
  for (const d of drops) for (const p of d.produkter || []) if (!seen.has(p.t)) { seen.add(p.t); prods.push({ d, p }); }
  const ev = prods.flatMap(({ d, p }) => A.events(p.t, D, akt).filter((e) => A.dnum(e.d) >= A.dnum(d.lansering)).map((e) => ({ d, p, e, ef: A.effect(p, d.lansering, e), age: today - A.dnum(e.d) })));
  const vecka = ev.filter((x) => x.age >= 1 && x.age <= 7).sort((a, b) => b.e.d.localeCompare(a.e.d));
  const tidigare = ev.filter((x) => x.age > 7 && x.age <= 35 && x.ef && !x.ef.wait && x.ef.rb != null).sort((a, b) => b.e.d.localeCompare(a.e.d)).slice(0, 15);
  const gjorda = new Set(vecka.map((x) => x.p.t));
  const forra = prev && Array.isArray(prev.forslag) && prev.datum && today - A.dnum(prev.datum) <= 8 ? prev.forslag : [];
  const ejGjorda = forra.filter((f) => !gjorda.has(f.t));

  const h2 = (t) => `<tr><td style="padding:28px 0 8px;border-bottom:2px solid ${C.ink};font:700 12px ${FL};letter-spacing:.12em;text-transform:uppercase;color:${C.ink}">${esc(t)}</td></tr>`;
  const para = (t, col) => `<tr><td style="padding:10px 0 0;font:15px/1.5 ${F};color:${col || C.muted}">${t}</td></tr>`;
  const chip = (t, dark) => `<span style="display:inline-block;font:700 9px ${FL};letter-spacing:.1em;text-transform:uppercase;padding:3px 7px;border:1px solid ${C.ink};${dark ? `background:${C.ink};color:${C.paper};` : `color:${C.ink};`}">${esc(t)}</span>`;
  const rows = [];
  // samma innehåll utan formgivning (rubriker, stycken och listor), för mejlprogram och tjänster som tar bort stilar
  const E = [];

  // par av överdel och underdel, de som ligger längst från målet
  const fits = (c, types) => types.includes(c.p.typ) && !/\bsuit\b/i.test(c.p.t);
  const tops = cand.filter((c) => fits(c, A.TOP)), bots = cand.filter((c) => fits(c, A.BOT));
  const par = [], ihop = new Map();
  for (let i = 0; i < Math.min(3, tops.length, bots.length); i++) { par.push(tops[i].p.t + " + " + bots[i].p.t); ihop.set(tops[i].p.t, bots[i].p.t); ihop.set(bots[i].p.t, tops[i].p.t); }

  // 1. Att aktivera
  const top = cand.slice(0, 12);
  rows.push(h2("Att aktivera den här veckan"));
  E.push("<h2>Att aktivera den här veckan</h2>");
  if (!top.length) { rows.push(para("Inget plagg i de aktuella dropparna ligger under målet i nuvarande takt.")); E.push("<p>Inget plagg i de aktuella dropparna ligger under målet i nuvarande takt.</p>"); }
  for (const c of top) {
    const act = A.action(c, g), z = A.sizes(c.p, D.storlekar), hist = A.events(c.p.t, D, akt).filter((e) => A.dnum(e.d) >= A.dnum(c.d.lansering)), last = hist[hist.length - 1];
    const ef = last ? A.effect(c.p, c.d.lansering, last) : null;
    const kan = kanaler(c, act, z, ihop.get(c.p.t)), lines = kan.map(([k, t]) => `<tr><td style="padding:3px 10px 3px 0;font:700 10px ${FL};letter-spacing:.08em;text-transform:uppercase;color:${C.ink};vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:2px 0;font:14px/1.45 ${F};color:${C.ink}">${esc(t)}</td></tr>`).join("");
    rows.push(`<tr><td style="padding:16px 0 14px;border-bottom:1px solid ${C.line}">
      <div style="font:700 17px/1.3 ${F};color:${C.ink}">${esc(c.p.t)}</div>
      <div style="font:14px/1.5 ${F};color:${C.muted};padding:2px 0 8px">${esc(c.d.namn)}, dag ${c.d.dagar} · ${A.num(c.x.utd)} av ${A.num(c.x.avail)} sålda · prognos dag 90 ${A.pct(c.val)} mot målet ${mal}&nbsp;% · ${A.num(c.behind)} enheter saknas</div>
      <div style="padding:0 0 8px">${chip(act.label, act.steg === "k")}</div>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0">${lines}</table>
      ${z && z.flag ? `<div style="font:14px/1.45 ${F};color:${C.late};padding:8px 0 0">${esc(A.sizeFlag(z))} Aktivering hjälper mindre när storlekarna som säljer saknas.</div>` : ""}
      ${last ? `<div style="font:13px/1.45 ${F};color:${C.muted};padding:8px 0 0">Senast: ${esc(last.typ)} ${esc(A.dshort(last.d))}${hist.length > 1 ? " (" + hist.length + " aktiveringar)" : ""}. ${esc(A.effText(ef))}</div>` : `<div style="font:13px/1.45 ${F};color:${C.muted};padding:8px 0 0">Ingen aktivering gjord än.</div>`}
    </td></tr>`);
    E.push(`<h3>${esc(c.p.t)}</h3><p>${esc(c.d.namn)}, dag ${c.d.dagar} · ${A.num(c.x.utd)} av ${A.num(c.x.avail)} sålda · prognos dag 90 ${A.pct(c.val)} mot målet ${mal} % · ${A.num(c.behind)} enheter saknas<br><b>${esc(act.label)}</b></p><ul>${kan.map(([k, t]) => `<li><b>${esc(k)}:</b> ${esc(t)}</li>`).join("")}</ul>`
      + (z && z.flag ? `<p><b>Storlekar:</b> ${esc(A.sizeFlag(z))} Aktivering hjälper mindre när storlekarna som säljer saknas.</p>` : "")
      + `<p><i>${last ? "Senast: " + esc(last.typ) + " " + esc(A.dshort(last.d)) + (hist.length > 1 ? " (" + hist.length + " aktiveringar)" : "") + ". " + esc(A.effText(ef)) : "Ingen aktivering gjord än."}</i></p>`);
  }
  if (cand.length > top.length) { rows.push(para(`Och ${cand.length - top.length} till. Alla finns under Sell-through på <a href="${SITE}" style="color:${C.ink}">performance.atemporubato.com</a>.`)); E.push(`<p>Och ${cand.length - top.length} till. Alla finns under Sell-through på <a href="${SITE}">performance.atemporubato.com</a>.</p>`); }

  if (par.length) E.push("<h2>Kombinera överdel och underdel</h2><ul>" + par.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul><p>De plagg som ligger längst från målet, parade för nyhetsbrev, content eller startsida.</p>");
  if (par.length) { rows.push(h2("Kombinera överdel och underdel")); rows.push(para(par.map(esc).join("<br>"), C.ink)); rows.push(para("De plagg som ligger längst från målet, parade för nyhetsbrev, content eller startsida.")); }

  // 2. Uppföljning
  // en rad per aktivering (ett inlägg eller nyhetsbrev kan gälla flera plagg), med effekten per plagg under
  const grupper = [];
  for (const x of vecka) { const k = [x.e.d, x.e.typ, x.e.kalla, x.e.txt].join("|"); let gp = grupper.find((y) => y.k === k); if (!gp) grupper.push(gp = { k, e: x.e, rader: [] }); gp.rader.push(x); }
  const varifran = (e) => (e.kalla === "logg" ? (e.vem || "loggad") : "från " + e.kalla);
  const farg = (ef) => (ef && ef.cls === "ok" ? C.ok : ef && ef.cls === "under" ? C.late : C.muted);
  rows.push(h2("Gjort senaste veckan"));
  if (!vecka.length) rows.push(para("Ingen aktivering syns de senaste sju dagarna, varken loggad eller hittad i Shopify, Meta, Instagram eller Klaviyo."));
  for (const gp of grupper) rows.push(`<tr><td style="padding:10px 0;border-bottom:1px solid ${C.line};font:14px/1.5 ${F};color:${C.ink}"><b>${esc(gp.e.typ)} ${esc(A.dshort(gp.e.d))}</b> <span style="color:${C.muted}">· ${esc(varifran(gp.e))}${gp.e.txt ? " · " + esc(gp.e.txt) : ""}</span>${gp.rader.map((x) => `<br>${esc(x.p.t)}: <span style="color:${farg(x.ef)}">${esc(A.effText(x.ef))}</span>`).join("")}</td></tr>`);

  E.push("<h2>Gjort senaste veckan</h2>" + (vecka.length ? grupper.map((gp) => `<p><b>${esc(gp.e.typ)} ${esc(A.dshort(gp.e.d))}</b> · ${esc(varifran(gp.e))}${gp.e.txt ? " · " + esc(gp.e.txt) : ""}</p><ul>${gp.rader.map((x) => `<li>${esc(x.p.t)}: ${esc(A.effText(x.ef))}</li>`).join("")}</ul>`).join("") : "<p>Ingen aktivering syns de senaste sju dagarna, varken loggad eller hittad i Shopify, Meta, Instagram eller Klaviyo.</p>"));
  if (ejGjorda.length) E.push("<h2>Föreslogs förra veckan, ingen aktivering syns</h2><ul>" + ejGjorda.map((f) => `<li>${esc(f.t)} (${esc(f.label)})</li>`).join("") + "</ul><p>Är något av det gjort? Logga det på sajten, så räknas effekten.</p>");
  if (tidigare.length) E.push("<h2>Effekt av tidigare aktiveringar</h2><ul>" + tidigare.map((x) => `<li><b>${esc(x.p.t)}</b> · ${esc(x.e.typ)} ${esc(A.dshort(x.e.d))}<br>${esc(A.effText(x.ef))}</li>`).join("") + "</ul>");
  if (ejGjorda.length) {
    rows.push(h2("Föreslogs förra veckan, ingen aktivering syns"));
    rows.push(para(ejGjorda.map((f) => esc(f.t) + ` <span style="color:${C.muted}">(${esc(f.label)})</span>`).join("<br>"), C.ink));
    rows.push(para("Är något av det gjort? Logga det på sajten, så räknas effekten."));
  }
  if (tidigare.length) {
    rows.push(h2("Effekt av tidigare aktiveringar"));
    for (const x of tidigare) rows.push(`<tr><td style="padding:8px 0;border-bottom:1px solid ${C.line};font:14px/1.5 ${F};color:${C.ink}"><b>${esc(x.p.t)}</b> · ${esc(x.e.typ)} ${esc(A.dshort(x.e.d))}<br><span style="color:${x.ef.cls === "ok" ? C.ok : x.ef.cls === "under" ? C.late : C.muted}">${esc(A.effText(x.ef))}</span></td></tr>`);
  }

  // 3. Storlekar: plagg i aktuella droppar som tappat nyckelstorlekar
  const flags = live.flatMap((d) => (d.produkter || []).filter((p) => A.isActive(p) && A.pos(p.lager) > 0).map((p) => ({ p, d, z: A.sizes(p, D.storlekar) }))).filter((x) => x.z && x.z.flag);
  if (flags.length) E.push("<h2>Tappade nyckelstorlekar</h2><ul>" + flags.slice(0, 12).map((x) => `<li><b>${esc(x.p.t)}</b> · ${esc(x.d.namn)} · ${A.num(x.z.lager)} i lager<br>${esc(A.sizeFlag(x.z))}</li>`).join("") + "</ul>");
  if (flags.length) {
    rows.push(h2("Tappade nyckelstorlekar"));
    for (const x of flags.slice(0, 12)) rows.push(`<tr><td style="padding:8px 0;border-bottom:1px solid ${C.line};font:14px/1.5 ${F};color:${C.ink}"><b>${esc(x.p.t)}</b> <span style="color:${C.muted}">· ${esc(x.d.namn)} · ${A.num(x.z.lager)} i lager</span><br><span style="color:${C.late}">${esc(A.sizeFlag(x.z))}</span></td></tr>`);
  }

  const antal = cand.length;
  const subject = "Aktiveringar vecka " + w.vecka + ": " + (antal ? antal + (antal === 1 ? " produkt" : " produkter") + " att aktivera" : "inget under målet");
  const lead = (antal ? `${antal} ${antal === 1 ? "produkt ligger" : "produkter ligger"} under målet ${mal}&nbsp;% i nuvarande takt` : "Inget plagg ligger under målet i nuvarande takt") + `. ${grupper.length ? grupper.length + (grupper.length === 1 ? " aktivering" : " aktiveringar") + " gjordes" : "Ingen aktivering gjordes"} den senaste veckan.`;
  const html = `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.paper}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper}"><tr><td align="center" style="padding:28px 16px 40px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;text-align:left">
<tr><td style="font:700 10px ${FL};letter-spacing:.14em;text-transform:uppercase;color:${C.muted}">Rubato Performance · vecka ${w.vecka}</td></tr>
<tr><td style="font:700 28px/1.15 ${F};color:${C.ink};padding:6px 0 0">Aktiveringar ${esc(A.dlong(idag))}</td></tr>
<tr><td style="font:16px/1.5 ${F};color:${C.ink};padding:10px 0 0">${lead}</td></tr>
${rows.join("\n")}
${h2("Så loggas det ni gör")}
${para("Det här kommer in av sig självt, utan att någon loggar: ett nyhetsbrev med plaggets namn i kampanjnamnet eller ämnesraden, ett Instagram-inlägg med plaggets namn och färg i bildtexten (inga produkttaggar behövs), en Meta-annons med plagget och färgen i annonsnamnet, och en order med taggen Influencer eller Giveaway i Shopify. Allt annat, till exempel stories, startsidan eller ett nyhetsbrev där plagget bara finns med i innehållet, loggas med knappen Logga aktivering på sajten.")}
<tr><td style="padding:28px 0 0;font:13px/1.5 ${F};color:${C.muted}">Allt här är förslag. Inget skickas, publiceras eller ändras automatiskt i Klaviyo, Meta, Instagram eller Shopify. Siffrorna är hämtade ${esc(A.dlong(D.uppdaterad || idag))}. Storlekar, historik och kurvor per produkt finns på <a href="${SITE}" style="color:${C.ink}">performance.atemporubato.com</a> under Sell-through.</td></tr>
</table></td></tr></table></body></html>`;
  const LOGG = "Det här kommer in av sig självt, utan att någon loggar: ett nyhetsbrev med plaggets namn i kampanjnamnet eller ämnesraden, ett Instagram-inlägg med plaggets namn och färg i bildtexten (inga produkttaggar behövs), en Meta-annons med plagget och färgen i annonsnamnet, och en order med taggen Influencer eller Giveaway i Shopify. Allt annat, till exempel stories, startsidan eller ett nyhetsbrev där plagget bara finns med i innehållet, loggas med knappen Logga aktivering på sajten.";
  const enkel = `<h1>Aktiveringar ${esc(A.dlong(idag))}</h1><p>${lead.replace(/&nbsp;/g, " ")}</p>${E.join("\n")}<h2>Så loggas det ni gör</h2><p>${LOGG}</p><hr><p>Allt här är förslag. Inget skickas, publiceras eller ändras automatiskt i Klaviyo, Meta, Instagram eller Shopify. Siffrorna är hämtade ${esc(A.dlong(D.uppdaterad || idag))}. Storlekar, historik och kurvor per produkt finns på <a href="${SITE}">performance.atemporubato.com</a> under Sell-through.</p>`;
  return { subject, html, enkel, antal, forslag: top.map((c) => ({ t: c.p.t, label: A.action(c, g).label })) };
}

// Utskick via Resend. RESEND_API_KEY, MAIL_FRAN (t.ex. "Rubato Performance <performance@atemporubato.com>") och MAIL_TILL (adresser med komma emellan).
const config = () => {
  const till = String(process.env.MAIL_TILL || "").split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  const saknas = ["RESEND_API_KEY", "MAIL_FRAN", "MAIL_TILL"].filter((k) => !process.env[k]);
  return { till, saknas, aktivt: !saknas.length && till.length > 0 };
};
async function send(to, subject, html) {
  const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ from: process.env.MAIL_FRAN, to, subject, html }) });
  const text = await res.text();
  if (!res.ok) throw new Error("Resend " + res.status + ": " + text.slice(0, 200));
  return true;
}

module.exports = { build, send, config, isoWeek, weekKey };
