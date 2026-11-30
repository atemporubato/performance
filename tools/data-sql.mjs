// Gör om en export av budgetens dokument (en JSON-fil per dokument) till SQL som läggs in i
// tabellen performance. Kör SQL:en i Supabase (SQL Editor → New query → klistra in → Run).
//   node tools/data-sql.mjs <mapp med acquisition.json, antaganden.json …> > supabase/data/budget2027.sql
// Befintliga dokument skrivs över. Filen innehåller budgetens siffror och ska inte checkas in.
import { readdirSync, readFileSync } from "node:fs";
import { join, basename } from "node:path";

const dir = process.argv[2];
if (!dir) { console.error("Ange mappen med JSON-filerna."); process.exit(1); }
const COLL = process.argv[3] || "budget2027";
const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
const out = ["-- Rubato Performance: budgetens dokument (" + files.length + " st)", "begin;"];
for (const f of files) {
  const id = basename(f, ".json");
  const json = JSON.stringify(JSON.parse(readFileSync(join(dir, f), "utf8")));
  if (json.includes("$perf$")) throw new Error("Oväntad text i " + f);
  out.push(`insert into public.performance (collection, id, data) values ('${COLL}', '${id}', $perf$${json}$perf$::jsonb)\n  on conflict (collection, id) do update set data = excluded.data;`);
}
out.push("commit;");
process.stdout.write(out.join("\n") + "\n");
