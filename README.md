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
- `api/uppdatera.js` daglig uppdatering kl. 05.47 svensk vintertid (Vercel cron, se `vercel.json`). Uppdaterar dokumenten `sellthrough`, `lager` och `utfall` från Shopify och Windsor.ai. Admin kan köra den för hand: `/api/uppdatera?token=<Supabase-token>`.
- `api/_lib/refresh.js` logiken för uppdateringen.
- `supabase/migrations/` schema. Körs i Supabase SQL Editor.
- `tools/data-sql.mjs` gör om en export av budgetens dokument (JSON) till SQL för import. Datafilerna checkas inte in.

## Databasen

Allt ligger i PLM:s Supabase-projekt men i en egen tabell, så PLM påverkas inte.

- `performance` (collection, id, data jsonb): budgetens dokument i collection `budget2027`: antaganden, forsaljning, kostnader, inkop, acquisition, referens, sellthrough, lager, utfall.
- Läsa: alla inloggade med @atemporubato.com (`ar_rubato()`). Skriva: bara `anvandare.roll = 'admin'` (`perf_admin()`).
- `perf_update` slår ihop ändringar på djupet, som Claudes databas.

## Miljövariabler (Vercel)

| Namn | Var den kommer ifrån |
|---|---|
| SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY | Samma som i PLM-projektet |
| SHOPIFY_STORE, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET | Samma som i PLM-projektet. Shopify-appen behöver `read_reports`, `read_products` och `read_inventory`, och nivå 2 för skyddad kunddata (krävs av ShopifyQL) |
| WINDSOR_API_KEY | Windsor.ai → Settings → API key |
| CRON_SECRET | Ett nytt, långt slumpat värde |
