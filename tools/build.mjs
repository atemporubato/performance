// Bygger den hostade sidan från Elliots artefakt.
//   node tools/build.mjs                 (läser artifact/budget.html)
//   node tools/build.mjs artifact/vN.html
// Artefakten är skriven mot Claudes plattform (window.claude.use("db"/"user")). Bygget lägger in
// web/platform.js, som ger samma gränssnitt mot Supabase, plus inloggning med Microsoft.
// Varje byte är en exakt strängmatchning som måste träffa precis en gång, så att en ny
// artefaktversion som ändrat något stoppar bygget i stället för att tyst bli fel.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(process.argv[2] || join(ROOT, "artifact", "budget.html"), "utf8");

function rep(s, old, neu) {
  const n = s.split(old).length - 1;
  if (n !== 1) throw new Error(`Bygget stoppat: väntade 1 träff på "${old.slice(0, 80)}" men hittade ${n}. Artefakten har ändrats, uppdatera tools/build.mjs.`);
  return s.split(old).join(neu);
}

let page = src.replace(/^<meta name="claude:viewport-fit-sides"[^>]*>\n/, "");
const title = (page.match(/<title>([^<]*)<\/title>/) || [])[1] || "Rubato Budget 2027";
page = page.replace(/<title>[^<]*<\/title>\n?/, "");

// Sidan väntar på plattformen (inloggning och databas) innan den startar.
page = rep(page, '  (async () => {\n    if (!window.claude || typeof window.claude.use !== "function")',
  '  (async () => {\n    await window.__perfReady;\n    if (!window.claude || typeof window.claude.use !== "function")');
page = rep(page, '"Budgeten visas inte här", "Siffrorna ligger i budgetens databas, som inte går att nå i den här vyn. Öppna sidan inloggad i Claude."',
  '"Budgeten visas inte här", "Databasen gick inte att nå. Ladda om sidan, eller logga ut och in igen."');
page = rep(page, '"Budgeten är inte ifylld ännu", "Databasen saknar budgetens underlag. Be Claude lägga in försäljning, kostnader, inköp och antaganden, så visas tabellerna här',
  '"Budgeten är inte ifylld ännu", "Databasen saknar budgetens underlag, eller så har ditt konto inte läsbehörighet. Hör av dig till Elliot');

// Utloggning i sidhuvudet.
page = rep(page, '  <header class="top">\n', '  <header class="top">\n    <div class="perf-tools"><button class="perf-mail" id="perfVp" type="button" hidden>Veckopuls</button><button class="perf-mail" id="perfMail" type="button" hidden>Måndagsmail</button><button class="perf-logout" id="perfLogout" type="button" hidden>Logga ut</button></div>\n');

const css = readFileSync(join(ROOT, "tools", "hosted.css"), "utf8");
page = rep(page, "</style>", css + "\n</style>");

const login = `
<div class="perf-login" id="perfLogin" hidden>
  <div class="perf-login-card">
    <p class="label muted" style="margin:0">Rubato · Dannefalk &amp; Pers AB</p>
    <h1>Performance</h1>
    <p id="perfLoginText">Budget, sell-through, lager och acquisition. Logga in med ditt Rubato-konto.</p>
    <button class="perf-btn" id="perfLoginBtn" type="button">Logga in med Microsoft</button>
  </div>
</div>
`;

// Förhandsvisning av måndagsmailet (bara admin, se web/platform.js).
const mailview = `
<div class="perf-mailview" id="perfMailView" hidden>
  <div class="perf-mailcard" role="dialog" aria-modal="true" aria-labelledby="perfMailTitle">
    <div class="perf-mailhead">
      <div><h2 id="perfMailTitle">Måndagsmail</h2><p id="perfMailInfo"></p></div>
      <div class="perf-mailbtns"><button type="button" id="perfMailNow" disabled>Skicka nu</button><button type="button" id="perfMailTest">Skicka test till mig</button><button type="button" id="perfMailClose">Stäng</button></div>
    </div>
    <iframe id="perfMailFrame" title="Förhandsvisning av måndagsmailet" sandbox=""></iframe>
  </div>
</div>
`;

const html = `<!doctype html>
<html lang="sv">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta name="robots" content="noindex">
<link rel="icon" type="image/png" sizes="64x64" href="/favicon.png">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:title" content="Rubato Performance">
<meta property="og:image" content="https://performance.atemporubato.com/icon-512.png">
<script>window.__perfReady = new Promise(function (r) { window.__perfResolve = r; });</script>
<script type="module" src="./platform.js"></script>
</head>
<body>
${login}${mailview}${page}
</body>
</html>
`;
writeFileSync(join(ROOT, "web", "index.html"), html);
console.log("Byggt web/index.html (" + html.length + " tecken).");
