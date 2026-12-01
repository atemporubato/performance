/* Veckopulsen på sajten: lista över veckornas rapporter, PDF och, för admin, formuläret där texter, saldon och
   utbetalningar skrivs in. Siffrorna (auto) hämtas av servern måndagar 11.00, se api/veckopuls.js.
   Laddas först när någon klickar på knappen Veckopuls (web/platform.js). */
import { renderPdf, derive, likviditet, DEFAULTS } from "./veckopuls-pdf.mjs";

const MON = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
const dlong = (iso) => { const d = String(iso || "").slice(0, 10).split("-"); return d.length === 3 ? +d[2] + " " + MON[+d[1] - 1] + " " + d[0] : ""; };
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) { if (v == null || v === false) continue; if (k === "class") el.className = v; else if (k === "text") el.textContent = v; else if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else if (k in el && k !== "list") el[k] = v; else el.setAttribute(k, v); }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const group0 = (x) => (x < 0 ? "−" : "") + String(Math.abs(Math.round(x))).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

let libs = null;
function loadLibs() {
  if (libs) return libs;
  const script = (src) => new Promise((ok, fail) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => fail(new Error("Kunde inte ladda " + src)); document.head.append(s); });
  const font = async (f) => { const r = await fetch("./vendor/" + f); if (!r.ok) throw new Error("Kunde inte ladda typsnittet"); return r.arrayBuffer(); };
  libs = (async () => {
    await script("./vendor/pdf-lib.min.js"); await script("./vendor/fontkit.umd.min.js");
    const [regular, bold] = await Promise.all([font("inter-latin-400-normal.woff"), font("inter-latin-700-normal.woff")]);
    return { PDFLib: window.PDFLib, fontkit: window.fontkit, fonts: { regular, bold } };
  })();
  libs.catch(() => { libs = null; });
  return libs;
}

let ctx = null, root = null, rows = [], cur = null, editing = false, pdfUrl = null, opener = null;

export async function open(c) {
  ctx = c; opener = document.activeElement;
  if (!root) {
    root = h("div", { class: "vp", role: "dialog", "aria-modal": "true", "aria-labelledby": "vpTitle" });
    root.addEventListener("keydown", (e) => { if (e.key === "Escape" && !editing) close(); });
    document.body.append(root);
  }
  root.hidden = false; document.body.style.overflow = "hidden";
  editing = false; cur = null;
  await reload();
}
function close() { root.hidden = true; document.body.style.overflow = ""; if (pdfUrl) { URL.revokeObjectURL(pdfUrl); pdfUrl = null; } if (opener && document.contains(opener)) opener.focus(); }

async function reload(keep) {
  shell(h("p", { class: "vp-msg", text: "Hämtar…" }));
  const { data, error } = await ctx.supabase.from("veckopuls").select("vecka,datum,auto,manuell,klar,andrad,andrad_av").order("vecka", { ascending: false }).limit(60);
  if (error) { shell(h("p", { class: "vp-msg", text: /relation|does not exist|schema cache/i.test(error.message) ? "Tabellen veckopuls finns inte i databasen än. Kör supabase/migrations/0003_veckopuls.sql i Supabase." : "Kunde inte hämta rapporterna. " + error.message })); return; }
  rows = data || [];
  cur = rows.find((r) => keep && r.vecka === keep) || rows[0] || null;
  view();
}

function shell(main, side) {
  root.replaceChildren(h("div", { class: "vp-card" },
    h("div", { class: "vp-head" }, h("h2", { id: "vpTitle", text: "Veckopuls" }), h("button", { type: "button", class: "vp-x", onclick: () => { if (!editing || confirmLeave()) { editing = false; close(); } }, text: "Stäng" })),
    h("div", { class: "vp-body" }, side || null, h("div", { class: "vp-main" }, main))));
  const x = root.querySelector(".vp-x"); if (x && !root.contains(document.activeElement)) x.focus();
}
// inbyggd fråga i stället för confirm(): andra klicket inom några sekunder lämnar formuläret
let leaveArmed = 0;
function confirmLeave() { if (Date.now() - leaveArmed < 4000) return true; leaveArmed = Date.now(); const m = root.querySelector(".vp-status"); if (m) m.textContent = "Ändringarna är inte sparade. Klicka igen för att stänga utan att spara."; return false; }

const api = async (q) => {
  const { data: { session } } = await ctx.supabase.auth.getSession();
  const res = await fetch("/api/veckopuls" + (q || ""), { headers: { Authorization: "Bearer " + (session ? session.access_token : "") } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Fel " + res.status);
  return body;
};

function side() {
  return h("nav", { class: "vp-side", "aria-label": "Veckor" }, rows.map((r) => h("button", { type: "button", class: r === cur ? "on" : null, "aria-current": r === cur ? "true" : null,
    onclick: () => { if (editing && !confirmLeave()) return; editing = false; cur = r; view(); } },
    h("b", { text: "Vecka " + +r.vecka.slice(5) }), h("small", { text: dlong(r.datum).replace(/ \d{4}$/, "") + (r.klar ? "" : " · utkast") }))));
}

function view() {
  if (!cur) {
    const btn = ctx.admin ? h("button", { type: "button", class: "vp-pri", text: "Skapa veckans mall", onclick: async (e) => { e.target.disabled = true; status("Hämtar siffrorna från Shopify och Meta. Det tar upp till en minut."); try { const r = await api(""); await reload(r.vecka); } catch (x) { status("Kunde inte skapa mallen. " + x.message); e.target.disabled = false; } } }) : null;
    shell([h("p", { class: "vp-msg", text: ctx.admin ? "Ingen rapport finns än. Mallen skapas automatiskt måndagar kl. 11.00, eller nu med knappen." : "Ingen rapport är klar än." }), btn, h("p", { class: "vp-status", role: "status" })]);
    return;
  }
  if (editing) return edit();
  const r = cur, a = r.auto || {};
  const fel = Array.isArray(a.fel) && a.fel.length ? " Saknas: " + a.fel.join("; ") + "." : "";
  const frame = h("iframe", { class: "vp-pdf", title: "Veckopuls vecka " + +r.vecka.slice(5) });
  const dl = h("button", { type: "button", class: "vp-pri", text: "Ladda ner PDF", disabled: true });
  const bar = h("div", { class: "vp-bar" }, dl,
    ctx.admin && !r.klar ? h("button", { type: "button", text: "Redigera", onclick: () => { editing = true; view(); } }) : null,
    ctx.admin && !r.klar ? h("button", { type: "button", text: "Hämta siffrorna på nytt", onclick: async (e) => { e.target.disabled = true; status("Hämtar siffrorna. Det tar upp till en minut."); try { await api("?vecka=" + r.vecka); await reload(r.vecka); } catch (x) { status("Kunde inte hämta. " + x.message); e.target.disabled = false; } } }) : null,
    ctx.admin ? h("button", { type: "button", text: r.klar ? "Öppna för ändring" : "Markera som klar", onclick: async (e) => { e.target.disabled = true; const { error } = await ctx.supabase.from("veckopuls").update({ klar: !r.klar, andrad: new Date().toISOString(), andrad_av: ctx.email }).eq("vecka", r.vecka); if (error) { status("Kunde inte spara. " + error.message); e.target.disabled = false; } else await reload(r.vecka); } }) : null);
  shell([h("p", { class: "vp-meta", text: "Vecka " + +r.vecka.slice(5) + " · " + dlong(r.datum) + " · " + (r.klar ? "klar, syns för hela teamet" : "utkast, syns bara för admin") + (a.hamtad ? " · siffror hämtade " + dlong(a.hamtad) : "") + "." + fel }),
    bar, h("p", { class: "vp-status", role: "status" }), frame], side());
  make(r).then((bytes) => {
    if (cur !== r || editing) return;
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    frame.src = pdfUrl + "#view=FitH";
    dl.disabled = false;
    dl.onclick = () => { const l = h("a", { href: pdfUrl, download: "Rubato_Veckopuls_v" + +r.vecka.slice(5) + ".pdf" }); document.body.append(l); l.click(); l.remove(); };
  }, (e) => status("Kunde inte skapa PDF:en. " + e.message));
}
const status = (t) => { const el = root.querySelector(".vp-status"); if (el) el.textContent = t; };
const make = async (r) => renderPdf(r, await loadLibs());

/* ---------- formuläret ---------- */
// tabell med en rad per post; cols = [{k, t, typ: "text"|"lang"|"tal"|"val"|"kryss", val: [[värde, text]], w}]
function grid(cols, data, ny) {
  const body = h("tbody");
  const row = (d) => {
    const tr = h("tr", null, cols.map((c) => h("td", { class: c.typ === "kryss" ? "c" : null },
      c.typ === "val" ? h("select", { "data-k": c.k, "aria-label": c.t }, c.val.map(([v, t]) => h("option", { value: v, text: t, selected: (d[c.k] || "") === v })))
      : c.typ === "kryss" ? h("input", { type: "checkbox", "data-k": c.k, checked: !!d[c.k], "aria-label": c.t })
      : c.typ === "lang" ? h("textarea", { "data-k": c.k, rows: 2, value: d[c.k] == null ? "" : String(d[c.k]), "aria-label": c.t })
      : h("input", { type: "text", inputMode: c.typ === "tal" ? "decimal" : null, "data-k": c.k, value: d[c.k] == null ? "" : String(d[c.k]).replace(".", c.typ === "tal" ? "," : "."), "aria-label": c.t }))),
      h("td", { class: "ops" }, h("button", { type: "button", title: "Flytta upp", "aria-label": "Flytta upp", text: "↑", onclick: () => { if (tr.previousElementSibling) tr.previousElementSibling.before(tr); } }),
        h("button", { type: "button", title: "Ta bort raden", "aria-label": "Ta bort raden", text: "×", onclick: () => tr.remove() })));
    return tr;
  };
  for (const d of data || []) body.append(row(d));
  const el = h("div", { class: "vp-grid" }, h("table", null, h("colgroup", null, cols.map((c) => h("col", { style: c.w ? "width:" + c.w : null })), h("col", { style: "width:58px" })),
    h("thead", null, h("tr", null, cols.map((c) => h("th", { scope: "col", text: c.t })), h("th", null))), body),
    h("button", { type: "button", class: "vp-add", text: "Lägg till rad", onclick: () => { const tr = row(ny || {}); body.append(tr); const f = tr.querySelector("input,textarea,select"); if (f) f.focus(); } }));
  el.read = () => [...body.children].map((tr) => { const o = {}; for (const f of tr.querySelectorAll("[data-k]")) { const c = cols.find((x) => x.k === f.dataset.k); o[c.k] = c.typ === "kryss" ? f.checked : c.typ === "tal" ? tal(f.value) : f.value.trim(); } return o; });
  return el;
}
const tal = (s) => { const t = String(s == null ? "" : s).replace(/[\s ]/g, "").replace("−", "-").replace(",", "."); if (t === "") return null; const v = Number(t); return isFinite(v) ? v : null; };
const STIL = [["", "Vanlig"], ["fet", "Summa, fet"], ["gra", "Grå"], ["not", "Notering"]];

function edit() {
  const r = cur, M = JSON.parse(JSON.stringify(r.manuell || {})), D = derive(r);
  const L = Object.assign({}, DEFAULTS, M.lik || {}), B = Object.assign({ arsmal: DEFAULTS.arsmal, faktor: DEFAULTS.faktor, metaAndel: DEFAULTS.metaAndel }, M.budget || {}), K = B.kom || {};
  const f = {};
  const field = (id, label, el, hint) => { f[id] = el; el.id = "vp-" + id; return h("div", { class: "vp-f" }, h("label", { htmlFor: "vp-" + id, text: label }), el, hint ? h("p", { class: "vp-hint", text: hint }) : null); };
  const inp = (v, o) => h("input", Object.assign({ type: "text", value: v == null ? "" : String(v) }, o || {}));
  const area = (v, rws) => h("textarea", { rows: rws || 3, value: v || "" });
  const numIn = (v) => inp(v == null ? "" : String(v).replace(".", ","), { inputMode: "decimal", class: "num" });
  const rad = [{ k: "t", t: "Text" }, { k: "v", t: "Värde", w: "110px" }, { k: "stil", t: "Stil", typ: "val", val: STIL, w: "120px" }];
  const gKassa = grid(rad, M.kassa), gSkatt = grid(rad, M.skatt);
  const gUtb = grid([{ k: "datum", t: "Datum", w: "100px" }, { k: "post", t: "Post" }, { k: "kort", t: "Kort namn", w: "110px" }, { k: "belopp", t: "Belopp tkr", typ: "tal", w: "84px" }, { k: "kommentar", t: "Kommentar" }, { k: "vecka", t: "Vecka", typ: "tal", w: "62px" }, { k: "kredit", t: "Kredit", typ: "kryss", w: "54px" }], M.utb);
  const gBud = grid([{ k: "t", t: "Rad" }, { k: "utfall", t: "Utfall", w: "90px" }, { k: "budget", t: "Budget", w: "90px" }, { k: "diff", t: "±", w: "90px" }, { k: "kom", t: "Kommentar" }], B.rader);
  const gBes = grid([{ k: "rubrik", t: "Rubrik", w: "30%" }, { k: "text", t: "Text", typ: "lang" }], M.beslut);
  const likInfo = h("p", { class: "vp-hint", role: "status" });
  const collect = () => ({
    undertitel: f.undertitel.value.trim(), leverantorer: f.leverantorer.value.trim(),
    kassaTitel: f.kassaTitel.value.trim(), kassa: gKassa.read(), skattTitel: f.skattTitel.value.trim(), skatt: gSkatt.read(),
    lik: { start: tal(f.start.value) || 0, kreditram: tal(f.kreditram.value) || 0, nyttjad: tal(f.nyttjad.value) || 0, tillvaxt: tal(f.tillvaxt.value) || 0, lopande: tal(f.lopande.value) || 0, kommentar: f.likKom.value.trim() },
    utb: gUtb.read(), betalt: f.betalt.value.trim(), laget: f.laget.value.trim(), komManad: f.komManad.value.trim(), komTrafik: f.komTrafik.value.trim(),
    budget: { arsmal: tal(f.arsmal.value) || DEFAULTS.arsmal, faktor: tal(f.faktor.value) || DEFAULTS.faktor, metaAndel: tal(f.metaAndel.value) == null ? DEFAULTS.metaAndel : tal(f.metaAndel.value),
      kom: { man: f.kMan.value.trim(), ytd: f.kYtd.value.trim(), kvar: f.kKvar.value.trim(), landning: f.kLand.value.trim(), meta: f.kMeta.value.trim() }, rader: gBud.read() },
    budgetIntro: f.budgetIntro.value.trim(), komBudget: f.komBudget.value.trim(), beslut: gBes.read(), kallor: f.kallor.value.trim(),
  });
  const likUpd = () => { const x = likviditet(r.auto, collect()), last = x.punkter[x.punkter.length - 1]; likInfo.textContent = x.punkter.length > 1 ? "Prognosen ger lägst " + group0(x.lagst.kassa) + " tkr i " + x.lagst.etikett + " och " + group0(last.kassa) + " tkr efter " + last.etikett + ". Kassa plus kreditutrymme då: " + group0(last.total) + " tkr." : "Prognosen ritas när siffrorna är hämtade."; };
  const auto = r.auto && r.auto.man ? h("dl", { class: "vp-auto" }, D.brickor.map((b) => h("div", null, h("dt", { text: b.t }), h("dd", { text: b.v }), h("small", { text: b.s }))))
    : h("p", { class: "vp-hint", text: "Veckans siffror är inte hämtade än. Spara texterna och välj Hämta siffrorna på nytt." });
  const sec = (t, ...kids) => h("fieldset", null, h("legend", { text: t }), kids);
  const rowKom = (id, label, val, autoTxt) => field(id, label, inp(val, { placeholder: autoTxt || "" }));
  const br = D.budget.rows;
  const form = h("form", { class: "vp-form", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); const btn = form.querySelector("button[type=submit]"); btn.disabled = true; status("Sparar…");
    const manuell = collect();
    const { error } = await ctx.supabase.from("veckopuls").update({ manuell, andrad: new Date().toISOString(), andrad_av: ctx.email }).eq("vecka", r.vecka);
    if (error) { status("Kunde inte spara. " + error.message); btn.disabled = false; return; }
    editing = false; await reload(r.vecka);
  } },
    h("p", { class: "vp-meta", text: "Vecka " + +r.vecka.slice(5) + " · " + dlong(r.datum) + ". Siffrorna nedan är hämtade och fylls i av sig själva i rapporten. Texterna kommer från förra veckan och skrivs om här." }),
    auto,
    sec("Rubrikrad", field("undertitel", "Raden under titeln", inp(M.undertitel))),
    sec("1 Pengar", field("leverantorer", "Större leverantörsfakturor", area(M.leverantorer, 4)),
      field("kassaTitel", "Rubrik, kassarutan", inp(M.kassaTitel || "Kassa")), h("div", { class: "vp-f" }, h("span", { class: "vp-l", text: "Rader i kassarutan" }), gKassa),
      field("skattTitel", "Rubrik, Skatteverket", inp(M.skattTitel || "Skatteverket")), h("div", { class: "vp-f" }, h("span", { class: "vp-l", text: "Rader i Skatteverket-rutan" }), gSkatt)),
    sec("Likviditet kommande åtta veckor", h("div", { class: "vp-row" },
      field("start", "Kassa nu, tkr", numIn(L.start)), field("kreditram", "Kreditutrymme, tkr", numIn(L.kreditram)), field("nyttjad", "Nyttjad kredit, tkr", numIn(L.nyttjad)),
      field("tillvaxt", "Försäljning mot förra året, %", numIn(L.tillvaxt)), field("lopande", "Löpande kostnader, tkr per vecka", numIn(L.lopande))),
      likInfo, field("likKom", "Kommentar under diagrammet", area(L.kommentar, 2))),
    sec("Kända utbetalningar framåt", h("p", { class: "vp-hint", text: "Belopp i tkr, minus för utbetalning och plus för inbetalning. Vecka = veckonumret posten ska räknas in i prognosen, tomt om den inte ska med. Kredit = läggs på Treyd eller SEB och ökar nyttjad kredit i stället för att minska kassan. Kort namn används under diagrammet." }), gUtb,
      field("betalt", "Betalt sedan förra rapporten", area(M.betalt, 2))),
    sec("2 Läget", field("laget", "Läget, ett stycke per rad", area(M.laget, 6))),
    sec("3 och 4 Kommentarer", field("komManad", "Under tabellen Period mot period", area(M.komManad, 2), "Raden om förra veckan mot samma vecka förra året skrivs automatiskt."), field("komTrafik", "Under Trafik och marknad", area(M.komTrafik, 3))),
    sec("5 Budgetuppföljning", h("div", { class: "vp-row" }, field("arsmal", "Årsmål, Mkr", numIn(B.arsmal)), field("faktor", "Budget = förra året gånger", numIn(B.faktor)), field("metaAndel", "Meta, % av nettot", numIn(B.metaAndel))),
      field("budgetIntro", "Inledning", area(M.budgetIntro, 2), "Tom = standardtexten om årsmålet."),
      rowKom("kMan", "Kommentar: " + br[0].c[0], K.man), rowKom("kYtd", "Kommentar: " + br[1].c[0], K.ytd), rowKom("kKvar", "Kommentar: kvar till målet", K.kvar, br[2].c[4]), rowKom("kLand", "Kommentar: landning helår", K.landning, br[3].c[4]), rowKom("kMeta", "Kommentar: Meta Ads", K.meta, br[4].c[4]),
      h("div", { class: "vp-f" }, h("span", { class: "vp-l", text: "Egna rader i budgettabellen" }), gBud), field("komBudget", "Under budgettabellen", area(M.komBudget, 3))),
    sec("6 Beslut på mötet", gBes),
    sec("Bilaga", field("kallor", "Källor och kurser", area(M.kallor, 2))),
    h("div", { class: "vp-save" }, h("p", { class: "vp-status", role: "status" }), h("button", { type: "button", text: "Avbryt", onclick: () => { if (confirmLeave()) { editing = false; view(); } } }), h("button", { type: "submit", class: "vp-pri", text: "Spara och visa PDF" })));
  for (const k of ["start", "kreditram", "nyttjad", "tillvaxt", "lopande"]) f[k].addEventListener("input", likUpd);
  gUtb.addEventListener("input", likUpd); gUtb.addEventListener("change", likUpd);
  shell(form, side());
  likUpd();
}
