/* Engångsgodkännande av Fortnox-integrationen.
   Öppna https://performance.atemporubato.com/api/fortnox inloggad som admin i Rubatos Fortnox och godkänn.
   Sidan visar sedan företagets TenantId, som läggs in i Vercel som FORTNOX_TENANT_ID. */
const crypto = require("node:crypto");
const F = require("./_lib/fortnox");

const page = (title, body) => `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<style>body{font:16px/1.5 Georgia,serif;background:#F8F7F0;color:#212121;margin:0;padding:40px 16px}main{max-width:560px;margin:0 auto}h1{font-size:26px;margin:0 0 12px}code{font:22px/1.4 ui-monospace,Menlo,monospace;background:#ECEBE2;padding:4px 8px;user-select:all}</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

module.exports = async (req, res) => {
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const redirect = "https://" + host + "/api/fortnox";
  const q = req.query || {};
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!q.code && !q.error) {
      const state = crypto.randomBytes(16).toString("hex");
      res.setHeader("Set-Cookie", `fx_state=${state}; Path=/api/fortnox; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
      res.statusCode = 302; res.setHeader("Location", F.authUrl(redirect, state)); res.end(); return;
    }
    if (q.error) { res.status(400).send(page("Fortnox godkändes inte", "<p>" + esc(q.error_description || q.error) + "</p>")); return; }
    const cookie = String(req.headers.cookie || "").match(/(?:^|;\s*)fx_state=([a-f0-9]+)/);
    if (!cookie || cookie[1] !== q.state) { res.status(400).send(page("Försök igen", "<p>Länken har gått ut. Öppna /api/fortnox igen.</p>")); return; }
    const { tenant, namn } = await F.tenantFromCode(String(q.code), redirect);
    res.status(200).send(page("Fortnox är godkänt", `<p>${esc(namn)} har godkänt integrationen.</p><p>Lägg in det här värdet i Vercel som <b>FORTNOX_TENANT_ID</b> och gör en Redeploy:</p><p><code>${esc(tenant)}</code></p><p>Därefter hämtas bokföringen varje morgon tillsammans med resten.</p>`));
  } catch (e) {
    console.error(e);
    res.status(500).send(page("Något gick fel", "<p>" + esc(e.message) + "</p>"));
  }
};
