/* Måndagsmailet: vad som behöver aktiveras den här veckan, i vilka kanaler och hur. Tre rader per plagg, inget annat.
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

// vad som föreslås per kanal för en produkt, efter hur långt från målet prognosen ligger. Kort form, hur man gör står en gång sist i mailet.
function kanaler(c, act, ihop) {
  const p = c.p, seg = A.segment(p).replace(/^kunder som /, "").replace(/ de senaste två åren$/, "");
  const med = ihop ? ", ihop med " + ihop : "";
  if (act.steg === "v") return [["Startsida", "högt på startsidan"], ["Instagram", "stories" + med]];
  const out = [["Nyhetsbrev", "till dem som " + seg]];
  if (act.steg === "n") return out;
  out.push(["Instagram", "nya bilder" + med], ["Meta", "retargeting" + (act.steg === "k" ? " och prospecting" : "")]);
  if (act.steg === "k") {
    const st = (Array.isArray(p.st) ? p.st : []).filter((x) => A.n(x.l) > 0).sort((a, b) => A.n(b.l) - A.n(a.l)).slice(0, 3).map((x) => x.s);
    out.push(["Gifting", st.length ? "storlek " + st.join(", ") : "två till tre plagg"]);
  }
  return out;
}
const HUR = {
  Nyhetsbrev: "segmentet är kunder som köpt kategorin de senaste två åren.",
  Instagram: "nya stylingbilder i flödet (stories där det står), gärna ihop med plagget som anges. Skriv plaggets namn och färg i bildtexten.",
  Meta: "bildannons med produktlänk. Retargeting är Engaged 30d och Visitors 180d. Ha plaggets namn och färg i annonsnamnet.",
  Gifting: "två till tre plagg till profiler som bär dem i sina kanaler. Storlekarna som anges finns det mest av.",
  Startsida: "högt på startsidan och i kategorin.",
};
// kort storleksnotis: bara det som påverkar om en aktivering lönar sig
const storlek = (z) => (!z || !z.flag ? "" : z.slut.length ? "nyckelstorlek " + z.slut.join(" och ") + " slut" : z.lag.length ? "nyckelstorlek " + z.lag.join(" och ") + " har en kvar" : "skev storlekskurva");

/* D = dokumentet sellthrough, akt = rader ur tabellen aktivering, idag = datum (YYYY-MM-DD).
   Returnerar { subject, html, enkel, antal, forslag }. enkel är samma innehåll utan formgivning. */
function build(D, akt, prev, idag) {
  const g = A.goal(D), mal = Math.round(g * 100), w = isoWeek(idag);
  const live = (D.drops || []).filter((d) => d.dagar >= 7 && d.dagar < 90);
  const cand = live.flatMap((d) => A.candidates(d, g)).sort((a, b) => b.behind - a.behind);
  const top = cand.slice(0, 12), antal = cand.length;

  // par av överdel och underdel bland dem som ligger längst från målet, föreslås i Instagram-raden
  const fits = (c, types) => types.includes(c.p.typ) && !/\bsuit\b/i.test(c.p.t);
  const tops = cand.filter((c) => fits(c, A.TOP)), bots = cand.filter((c) => fits(c, A.BOT)), ihop = new Map();
  for (let i = 0; i < Math.min(3, tops.length, bots.length); i++) { ihop.set(tops[i].p.t, bots[i].p.t); ihop.set(bots[i].p.t, tops[i].p.t); }

  const rows = [], E = [], brukade = new Set();
  for (const c of top) {
    const act = A.action(c, g), flag = storlek(A.sizes(c.p, D.storlekar));
    const hist = A.events(c.p.t, D, akt).filter((e) => A.dnum(e.d) >= A.dnum(c.d.lansering)), last = hist[hist.length - 1];
    const kan = kanaler(c, act, ihop.get(c.p.t)); kan.forEach(([k]) => brukade.add(k));
    const saknas = A.num(c.behind) + (c.behind === 1 ? " enhet saknas" : " enheter saknas");
    const lage = `${A.num(c.x.utd)} av ${A.num(c.x.avail)} sålda, prognos ${Math.round(A.n(c.val) * 100)} % · ${c.d.namn}, dag ${c.d.dagar} · ${last ? "senast " + last.typ + " " + A.dshort(last.d) : "inget gjort än"}`;
    rows.push(`<tr><td style="padding:11px 0 10px;border-bottom:1px solid ${C.line}">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="font:700 16px/1.3 ${F};color:${C.ink}">${esc(c.p.t)}</td><td align="right" style="font:700 11px/1.6 ${FL};letter-spacing:.06em;text-transform:uppercase;color:${C.ink};white-space:nowrap;vertical-align:top;padding-left:12px">${esc(saknas)}</td></tr></table>
      <div style="font:13px/1.45 ${F};color:${C.muted};padding:1px 0 4px">${esc(lage)}${flag ? ` · <span style="color:${C.late}">${esc(flag)}</span>` : ""}</div>
      <div style="font:14px/1.45 ${F};color:${C.ink}">${kan.map(([k, t]) => `<b>${esc(k)}</b> ${esc(t)}`).join(` <span style="color:${C.muted}">·</span> `)}</div>
    </td></tr>`);
    E.push(`<p><b>${esc(c.p.t)}</b> · ${esc(saknas)}<br>${esc(lage)}${flag ? " · " + esc(flag) : ""}<br>${kan.map(([k, t]) => `<b>${esc(k)}:</b> ${esc(t)}`).join(" · ")}</p>`);
  }
  const fler = antal > top.length ? `Och ${antal - top.length} till, alla finns under Sell-through på sajten.` : "";
  const hur = Object.keys(HUR).filter((k) => brukade.has(k));

  const subject = "Aktiveringar vecka " + w.vecka + ": " + (antal ? antal + (antal === 1 ? " produkt" : " produkter") + " att aktivera" : "inget under målet");
  const lead = !antal ? "Inget plagg i de aktuella dropparna ligger under målet i nuvarande takt."
    : `${antal} ${antal === 1 ? "produkt ligger" : "produkter ligger"} under målet ${mal}&nbsp;% i nuvarande takt.` + (antal > top.length ? ` Här är de ${top.length} som ligger längst ifrån.` : "");
  const fot = `Förslag, inget skickas eller ändras automatiskt. Siffror från ${esc(A.dlong(D.uppdaterad || idag))}.`;
  const html = `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.paper}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper}"><tr><td align="center" style="padding:24px 16px 32px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;text-align:left">
<tr><td style="font:700 10px ${FL};letter-spacing:.14em;text-transform:uppercase;color:${C.muted}">Rubato Performance · vecka ${w.vecka}</td></tr>
<tr><td style="font:700 26px/1.15 ${F};color:${C.ink};padding:6px 0 0">Aktiveringar ${esc(A.dlong(idag))}</td></tr>
<tr><td style="font:15px/1.5 ${F};color:${C.ink};padding:8px 0 10px;border-bottom:2px solid ${C.ink}">${lead}</td></tr>
${rows.join("\n")}
${fler ? `<tr><td style="padding:10px 0 0;font:13px/1.5 ${F};color:${C.muted}">${fler}</td></tr>` : ""}
${hur.length ? `<tr><td style="padding:22px 0 6px;border-bottom:2px solid ${C.ink};font:700 11px ${FL};letter-spacing:.12em;text-transform:uppercase;color:${C.ink}">Så gör ni</td></tr>
<tr><td style="padding:8px 0 0;font:13px/1.55 ${F};color:${C.ink}">${hur.map((k) => `<b>${esc(k)}:</b> ${esc(HUR[k])}`).join("<br>")}</td></tr>` : ""}
<tr><td style="padding:18px 0 0;font:12px/1.5 ${F};color:${C.muted}">${fot} <a href="${SITE}" style="color:${C.ink}">performance.atemporubato.com</a></td></tr>
</table></td></tr></table></body></html>`;
  const enkel = `<h1>Aktiveringar ${esc(A.dlong(idag))}</h1><p>${lead.replace(/&nbsp;/g, " ")}</p>${E.join("\n")}${fler ? `<p>${fler}</p>` : ""}`
    + (hur.length ? `<h2>Så gör ni</h2><ul>${hur.map((k) => `<li><b>${esc(k)}:</b> ${esc(HUR[k])}</li>`).join("")}</ul>` : "")
    + `<hr><p>${fot} <a href="${SITE}">performance.atemporubato.com</a></p>`;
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
