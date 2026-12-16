# Rubato Performance

Intern sida på performance.atemporubato.com: budget 2027 mot utfall, likviditet, sell-through per drop, lager och NOOS-täckning, och acquisition från Meta, GA4 och Klaviyo. Hela teamet läser, bara admin ändrar siffror.

## Arbetssätt

Samma princip som PLM: artefakten är kod, sajten är data. Elliot utvecklar sidan i Claude-artefakten "Rubato Budget 2027". En ny version hostas så här:

1. Spara artefaktens HTML som `artifact/budget.html`.
2. `node tools/build.mjs` skriver `web/index.html`. Bygget lägger in `web/platform.js` (Supabase i stället för Claudes databas) och inloggning med Microsoft. Varje byte är en exakt strängmatchning; har artefakten ändrat något stoppar bygget med ett felmeddelande.
3. Commit och push till main, Vercel deployar.

## Struktur

- `artifact/budget.html` sidan som den ser ut i Claude.
- `web/` det som publiceras. `index.html` är byggd (ändra inte för hand), `platform.js` datalagret, `config.js` publik nyckel (samma Supabase-projekt som PLM).
- `api/uppdatera.js` daglig uppdatering kl. 05.00 svensk vintertid, 06.00 sommartid (Vercel cron i UTC, se `vercel.json`). Uppdaterar dokumenten `sellthrough`, `lager` och `utfall` från Shopify och Windsor.ai, och `bokforing` från Fortnox. Admin kan köra den för hand: `/api/uppdatera?token=<Supabase-token>`.
- `api/mandag.js` och `api/_lib/mandag.js` måndagsmailet: veckans produkter att aktivera, två rader per plagg (namn och läge), per produktkategori och högst två ur samma plaggfamilj (`familj` och `urval` i `api/_lib/aktivera.js`). NOOS kommer sist och mäts mot samma 8 veckor i fjol i stället för målet dag 90 (`noosStats`, samma räkning som rutan NOOS på sidan; veckoförsäljningen hämtas av `noos` i `api/_lib/refresh.js`). Mailet pekar inte ut kanaler, sist står några korta rekommendationer. Skickas av cron till `/api/mandag` måndagar 09.00 svensk tid, bara till Jakob (`TILL` i `api/_lib/mandag.js`, eller MAIL_TILL). Admin kan förhandsvisa och skicka ett test till sig själv med knappen Måndagsmail på sajten. `api/_lib/aktivera.js` är samma räkning som sidans sell-through-flik och ska ändras när reglerna på sidan ändras.
- `api/fortnox.js` engångsgodkännande av Fortnox-integrationen, visar företagets TenantId.
- `api/_lib/fortnox.js` hämtar periodsaldon per konto (SIE typ 2) för innevarande och förra räkenskapsåret.
- `api/_lib/refresh.js` logiken för uppdateringen.
- `supabase/migrations/` schema. Körs i Supabase SQL Editor.
- `tools/data-sql.mjs` gör om en export av budgetens dokument (JSON) till SQL för import. Datafilerna checkas inte in.

## Databasen

Allt ligger i PLM:s Supabase-projekt men i en egen tabell, så PLM påverkas inte.

- `performance` (collection, id, data jsonb): budgetens dokument i collection `budget2027`: antaganden, forsaljning, kostnader, inkop, acquisition, referens, sellthrough, lager, utfall.
- Läsa: alla inloggade med @atemporubato.com (`ar_rubato()`). Skriva: bara `anvandare.roll = 'admin'` (`perf_admin()`).
- `perf_update` slår ihop ändringar på djupet, som Claudes databas.
- `aktivering` (schema 0002): aktiveringar per produkt (nyhetsbrev, content, startsida, Meta, gifting, giveaway, övrigt). Alla inloggade med Rubato-konto läser och lägger till; den som lagt till en rad, eller admin, tar bort.

## Sell-through: storlekar, aktiveringar och förra året

- Fliken Marginaler (`viewMarg`, egen sida bredvid Sell-through): alla produkter delade i Aktiva nu och Inte aktiva (Shopifys status), och under det NOOS och varje drop som underkategori med egen summa. Grupperna går att fälla in (`UI.margFold`). Aktiva plagg i dropparna i `DOLJ` (AW26 Drop 1, SS26 Drop 1) visas inte och räknas inte in. Marginalen färgas röd under 65 %, gul 65 till 70 % och grön över 70 % (`margCls`, även i Topp och botten 10). Bruttovinsten räknas som nettoförsäljning minus inpris per såld enhet (`inprisOf`); inpriset är kostnaden per artikel i Shopify eller det rättade i `kostRattning`. NOOS-plaggen räknas på de senaste 12 månaderna (`utd`, `netto`, `bv`, `kost` per plagg i `noos.produkter`, hämtas i `noos()` i `api/_lib/refresh.js`), övriga sedan droppens lansering.

- Lager och sålt per storlek, sålt per dag utan gåvor (ordrar taggade Influencer eller Giveaway räknas bort) och storlekarnas andel av försäljningen per produkttyp senaste året hämtas varje morgon till `sellthrough`.
- Det teamet gör hittas automatiskt där det går, bara genom att läsa: gifting och giveaways från ordrar med taggen Influencer respektive Giveaway i Shopify, Meta-annonser på annonsnamnet (t.ex. `AW26P2 | IMG | R Shirt Indigo Denim`), Instagram-inlägg på bildtexten och skickade Klaviyo-kampanjer på kampanjnamn och ämnesrad (de tre sista via Windsor.ai). Matchningen finns i `matcher()` i `api/_lib/refresh.js`: stilens namn och ett färgord som skiljer produkten från syskonen ska finnas i texten. Allt annat loggas för hand i tabellen `aktivering`.
- Sajten ändrar aldrig något i Shopify, Meta, Instagram eller Klaviyo. Den läser.
- Förra årets motsvarande drop: taggen med året minus ett (AW26DROP2 → AW25DROP2). Finns den inte jämförs med droppens största produkttyp utom NOOS, från samma datum förra året. Räknas en gång per drop och sparas i `drops[].ly`.

## Utfall mot budget och diagrammen

- Överst under Resultat, infälld tills man klickar: vald månad eller kvartal och hittills i år, utfall mot budget med avvikelse (`viewMotBudget`). Öppet eller stängt och vald period sparas i webbläsaren. Nettoförsäljningen e-com kommer från Shopify (`utfall`), resten från Fortnox (`bokforing`). En löpande månad jämförs mot budgeten för de dagar som gått.
- Fortnox-kontona läggs på budgetens rubriker i `BOKMAP` (BAS-intervall, första träffen gäller): Global-E, Gimp och betalavgifter är Frakt & avgifter, 5900–5999 Marketing, 7000–7699 och konsultarvoden 6550–6559 Löner/Konsulter, 4000–4999 KSV, resten Omkostnader och Mariahissen. Ändras kontoplanen ändras `BOKMAP`.
- En månad räknas som bokförd när lönerna är bokförda (personalkostnader minst 50 tkr).
- Diagram: försäljning e-com och resultat per månad (`barChart`), utgående kassa mot kreditgränsen under Inköp & likviditet (`kassaChart`). Hovring visar månadens siffror.

## Veckopulsen

Veckans ekonomirapport som PDF, bakom knappen Veckopuls uppe till höger.

- `api/veckopuls.js` skapar veckans utkast måndagar kl. 11.00 svensk vintertid (12.00 sommartid, Vercel cron i UTC). `api/_lib/veckopuls.js` hämtar siffrorna från Shopify och Meta: månaden och året till och med söndagen, mot samma datum förra året, och förra veckan mot samma veckonummer förra året. Definitionerna står överst i filen.
- Utkastet får förra veckans texter, saldon och utbetalningar som utgångspunkt. Admin skriver om dem i formuläret (`web/veckopuls.js`), markerar rapporten som klar och då ser hela teamet den.
- PDF:en ritas i webbläsaren av `web/veckopuls-pdf.mjs` med pdf-lib och Inter (`web/vendor/`, licenser i `LICENSER.txt`). Samma fil räknar budgetuppföljningen och likviditetsprognosen (`derive`, `likviditet`).
- Tabellen `veckopuls` (schema 0003): en rad per vecka med `auto` (hämtade siffror) och `manuell` (det admin skrivit). Utkast läses bara av admin.

## Miljövariabler (Vercel)

| Namn | Var den kommer ifrån |
|---|---|
| SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY | Samma som i PLM-projektet |
| SHOPIFY_STORE, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET | Samma som i PLM-projektet. Shopify-appen behöver `read_reports`, `read_products` och `read_inventory`, och nivå 2 för skyddad kunddata (krävs av ShopifyQL) |
| WINDSOR_API_KEY | Windsor.ai → Settings → API key |
| CRON_SECRET | Ett nytt, långt slumpat värde |
| FORTNOX_CLIENT_ID, FORTNOX_CLIENT_SECRET | Fortnox Developer Portal → integrationen Rubato Performance |
| FORTNOX_TENANT_ID | Visas efter godkännandet på /api/fortnox |
| MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET | Microsoft Graph för måndagsmailet, samma appregistrering och värden som i PLM (rätten Mail.Send) |
| MAIL_FROM | Brevlådan måndagsmailet skickas från, samma som i PLM |
| MAIL_TILL | Valfri. Byter mottagare av måndagsmailet (adresser med komma emellan). Utan den går mailet bara till Jakob |
