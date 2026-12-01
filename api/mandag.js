/* Måndagsmailet, för admin:
   GET  /api/mandag           – förhandsvisning (JSON med ämne och HTML) av mailet som det skulle se ut i dag
   POST /api/mandag?test=1    – skickar mailet till den inloggade adminens egen adress
   Båda kräver Authorization: Bearer <Supabase-token> för en admin. Det riktiga utskicket görs av
   /api/uppdatera på måndagar, efter att siffrorna är hämtade. */
const { sb, who } = require("./_lib/supa");
const M = require("./_lib/mandag");
const { stockholmDate } = require("./_lib/refresh");
const COLL = "budget2027";

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const u = await who(String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
    if (!u || !u.admin) { res.status(401).json({ error: "Ingen behörighet" }); return; }
    const rows = await sb(`performance?select=id,data&collection=eq.${COLL}&id=in.(sellthrough,mandagsmail)`);
    const docs = Object.fromEntries(rows.map((r) => [r.id, r.data]));
    if (!docs.sellthrough) { res.status(404).json({ error: "Sell-through saknas i databasen" }); return; }
    let akt = [], info = "";
    try { akt = await sb("aktivering?select=produkt,typ,datum,kommentar,antal,skapad_namn&order=datum"); } catch (e) { info = "Tabellen aktivering går inte att läsa. Loggade aktiveringar är inte med."; }
    const idag = stockholmDate(), mm = docs.mandagsmail || {};
    // uppföljningen gäller förra måndagens förslag; samma måndag som listan skrevs är det listan före den
    const mail = M.build(docs.sellthrough, akt, mm.datum === idag ? { forslag: mm.forra, datum: mm.forraDatum } : mm, idag);
    const cfg = M.config();
    if (req.method === "POST" && String((req.query || {}).test || "") === "1") {
      if (!process.env.RESEND_API_KEY || !process.env.MAIL_FRAN) { res.status(400).json({ error: "Utskick är inte påslaget. Lägg in RESEND_API_KEY och MAIL_FRAN i Vercel." }); return; }
      await M.send([u.email], "[Test] " + mail.subject, mail.html);
      res.status(200).json({ ok: true, till: u.email }); return;
    }
    res.status(200).json({ subject: mail.subject, html: mail.html, enkel: mail.enkel, mottagare: cfg.till.length, aktivt: cfg.aktivt, saknas: cfg.saknas, senast: (docs.mandagsmail || {}).skickad || null, info });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
};
