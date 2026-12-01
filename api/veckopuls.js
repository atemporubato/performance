/* Veckopulsens mall.
   GET /api/veckopuls                 – cron måndagar (Authorization: Bearer CRON_SECRET): skapar veckans utkast
   GET /api/veckopuls?vecka=2026-49   – admin (Authorization: Bearer <Supabase-token>): hämtar siffrorna på nytt för en vecka
   Ett nytt utkast får förra veckans texter, saldon och utbetalningar som utgångspunkt. En rapport som är
   markerad som klar rörs inte. */
const { sb, who } = require("./_lib/supa");
const { shopifyql, windsor } = require("./_lib/kallor");
const { stockholmDate } = require("./_lib/refresh");
const V = require("./_lib/veckopuls");

const MON = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
// rubrikraden under titeln: vecka, datum och när rapporten gås igenom (ekonomimötet är tisdagar 09.30)
const undertitel = (mon) => { const d = new Date(mon + "T00:00:00Z"), ti = new Date(d.getTime() + 86400000); return "Vecka " + V.isoWeek(mon).vecka + " · " + d.getUTCDate() + " " + MON[d.getUTCMonth()] + " " + d.getUTCFullYear() + " · genomgång tisdag " + ti.getUTCDate() + " " + MON[ti.getUTCMonth()].slice(0, 3) + " 09:30"; };

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const auth = String(req.headers.authorization || "");
    const cron = !!process.env.CRON_SECRET && auth === "Bearer " + process.env.CRON_SECRET;
    const u = cron ? null : await who(auth.replace(/^Bearer\s+/i, ""));
    if (!cron && !(u && u.admin)) { res.status(401).json({ error: "Ingen behörighet" }); return; }

    const q = String((req.query || {}).vecka || "");
    const m = q.match(/^(\d{4})-(\d{2})$/);
    if (q && !m) { res.status(400).json({ error: "Ange veckan som ÅÅÅÅ-VV" }); return; }
    const D = m ? V.mondayOfWeek(+m[1], +m[2]) : stockholmDate();
    const key = V.weekKey(D), mon = V.mondayOfWeek(+key.slice(0, 4), +key.slice(5));
    if (mon > stockholmDate()) { res.status(400).json({ error: "Veckan har inte börjat" }); return; }

    const cur = (await sb("veckopuls?select=vecka,klar&vecka=eq." + key))[0];
    if (cur && cur.klar) { res.status(200).json({ vecka: key, klar: true, info: "Rapporten är markerad som klar och ändras inte." }); return; }
    const auto = await V.compute(shopifyql, process.env.WINDSOR_API_KEY ? windsor : null, mon);
    if (cur) {
      await sb("veckopuls?vecka=eq." + key, { method: "PATCH", body: JSON.stringify({ auto, andrad: new Date().toISOString(), andrad_av: u ? u.email : "automatiskt" }) });
    } else {
      const prev = (await sb("veckopuls?select=manuell&vecka=lt." + key + "&order=vecka.desc&limit=1"))[0];
      const manuell = Object.assign({}, prev ? prev.manuell : {}, { undertitel: undertitel(mon) });
      await sb("veckopuls", { method: "POST", body: JSON.stringify({ vecka: key, datum: mon, auto, manuell, klar: false, andrad_av: u ? u.email : "automatiskt" }) });
    }
    console.log(JSON.stringify({ veckopuls: key, skapad: !cur, fel: auto.fel }));
    res.status(200).json({ vecka: key, skapad: !cur, fel: auto.fel });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
};
