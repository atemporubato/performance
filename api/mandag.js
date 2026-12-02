/* Måndagsmailet.
   GET  /api/mandag           – cron (Authorization: Bearer CRON_SECRET): skickar veckans mail måndagar 09.00 svensk tid, en gång per vecka
   GET  /api/mandag           – admin (Authorization: Bearer <Supabase-token>): förhandsvisning (JSON med ämne och HTML) av mailet som det ser ut i dag
   POST /api/mandag?test=1    – admin: skickar mailet till den inloggade adminens egen adress
   POST /api/mandag?skicka=1  – admin: skickar mailet till mottagaren nu, utöver måndagens utskick
   Cron går 07.00 och 08.00 UTC på måndagar; bara den som infaller 09 svensk tid skickar (sommar- och vintertid). */
const { sb, who } = require("./_lib/supa");
const M = require("./_lib/mandag");
const { stockholmDate } = require("./_lib/refresh");
const COLL = "budget2027";

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const auth = String(req.headers.authorization || "");
    const cron = !!process.env.CRON_SECRET && auth === "Bearer " + process.env.CRON_SECRET;
    const u = cron ? null : await who(auth.replace(/^Bearer\s+/i, ""));
    if (!cron && !(u && u.admin)) { res.status(401).json({ error: "Ingen behörighet" }); return; }
    const rows = await sb(`performance?select=id,data&collection=eq.${COLL}&id=in.(sellthrough,mandagsmail)`);
    const docs = Object.fromEntries(rows.map((r) => [r.id, r.data]));
    if (!docs.sellthrough) { res.status(404).json({ error: "Sell-through saknas i databasen" }); return; }
    let akt = [], info = "";
    try { akt = await sb("aktivering?select=produkt,typ,datum,kommentar,antal,skapad_namn&order=datum"); } catch (e) { info = "Tabellen aktivering går inte att läsa. Loggade aktiveringar är inte med."; }
    const idag = stockholmDate(), mm = docs.mandagsmail || {};
    const mail = M.build(docs.sellthrough, akt, null, idag);
    const cfg = M.config();
    if (cron) {
      const tim = +new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", hour: "2-digit", hourCycle: "h23" }).format(new Date());
      const vecka = M.weekKey(idag), mandag = new Date(idag + "T12:00:00Z").getUTCDay() === 1;
      const skal = !mandag || tim !== 9 ? "inte måndag 09 svensk tid" : !cfg.aktivt ? "utskicket är inte påslaget, saknar " + cfg.saknas.join(", ") : mm.skickad === vecka ? "redan skickat den här veckan" : "";
      if (skal) { console.log("måndagsmail: inte skickat, " + skal); res.status(200).json({ skickat: false, skal }); return; }
      await M.send(cfg.till, mail.subject, mail.html);
      await sb("performance", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ collection: COLL, id: "mandagsmail", data: { vecka, datum: idag, skickad: vecka, forslag: mail.forslag } }) });
      console.log("måndagsmail skickat till " + cfg.till.length);
      res.status(200).json({ skickat: true, mottagare: cfg.till.length }); return;
    }
    if (req.method === "POST" && String((req.query || {}).skicka || "") === "1") {
      if (!cfg.aktivt) { res.status(400).json({ error: "Utskick är inte påslaget. Saknar " + cfg.saknas.join(", ") + " i Vercel." }); return; }
      await M.send(cfg.till, mail.subject, mail.html);
      console.log("måndagsmail skickat för hand till " + cfg.till.length);
      res.status(200).json({ ok: true, till: cfg.till.join(", ") }); return;
    }
    if (req.method === "POST" && String((req.query || {}).test || "") === "1") {
      if (cfg.saknas.length) { res.status(400).json({ error: "Utskick är inte påslaget. Saknar " + cfg.saknas.join(", ") + " i Vercel (samma värden som i PLM)." }); return; }
      await M.send([u.email], "[Test] " + mail.subject, mail.html);
      res.status(200).json({ ok: true, till: u.email }); return;
    }
    res.status(200).json({ subject: mail.subject, html: mail.html, enkel: mail.enkel, mottagare: cfg.till.length, till: cfg.till, aktivt: cfg.aktivt, saknas: cfg.saknas, senast: (docs.mandagsmail || {}).skickad || null, info });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
};
