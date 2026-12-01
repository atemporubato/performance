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

- Lager och sålt per storlek, sålt per dag utan gåvor (ordrar taggade Influencer eller Giveaway räknas bort) och storlekarnas andel av försäljningen per produkttyp senaste året hämtas varje morgon till `sellthrough`.
- Gifting och giveaways läses från ordrar med taggen Influencer respektive Giveaway i Shopify. Meta-annonser kopplas till en produkt när annonsnamnet innehåller produktens namn och minst hälften av färgorden, t.ex. `AW26P2 | IMG | R Shirt Indigo Denim`.
- Förra årets motsvarande drop: taggen med året minus ett (AW26DROP2 → AW25DROP2). Finns den inte jämförs med droppens största produkttyp utom NOOS, från samma datum förra året. Räknas en gång per drop och sparas i `drops[].ly`.

## Miljövariabler (Vercel)

| Namn | Var den kommer ifrån |
|---|---|
| SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY | Samma som i PLM-projektet |
| SHOPIFY_STORE, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET | Samma som i PLM-projektet. Shopify-appen behöver `read_reports`, `read_products` och `read_inventory`, och nivå 2 för skyddad kunddata (krävs av ShopifyQL) |
| WINDSOR_API_KEY | Windsor.ai → Settings → API key |
| CRON_SECRET | Ett nytt, långt slumpat värde |
| FORTNOX_CLIENT_ID, FORTNOX_CLIENT_SECRET | Fortnox Developer Portal → integrationen Rubato Performance |
| FORTNOX_TENANT_ID | Visas efter godkännandet på /api/fortnox |
