/* Supabase från serverfunktionerna: läser och skriver med den hemliga nyckeln, och kontrollerar vem som anropar. */
const env = (k) => { const v = process.env[k]; if (!v) throw new Error("Saknar miljövariabel " + k); return v; };

async function sb(path, opts = {}) {
  const { headers: extra, ...rest } = opts;
  const res = await fetch(env("SUPABASE_URL") + "/rest/v1/" + path, Object.assign({ headers: Object.assign({ apikey: env("SUPABASE_SECRET_KEY"), Authorization: "Bearer " + env("SUPABASE_SECRET_KEY"), "Content-Type": "application/json" }, extra || {}) }, rest));
  const text = await res.text();
  if (!res.ok) throw new Error("Supabase " + res.status + ": " + text.slice(0, 300));
  return text ? JSON.parse(text) : null;
}
// vem en Supabase-token tillhör: { id, email, admin }, eller null om den inte är ett inloggat Rubato-konto
async function who(token) {
  if (!token) return null;
  const res = await fetch(env("SUPABASE_URL") + "/auth/v1/user", { headers: { apikey: env("SUPABASE_PUBLISHABLE_KEY"), Authorization: "Bearer " + token } });
  if (!res.ok) return null;
  const u = await res.json();
  if (!u || !/@atemporubato\.com$/i.test(u.email || "")) return null;
  const rows = await sb("anvandare?select=roll&id=eq." + encodeURIComponent(u.id));
  return { id: u.id, email: u.email, admin: !!(rows && rows[0] && rows[0].roll === "admin") };
}
const isAdmin = async (token) => { const u = await who(token); return !!(u && u.admin); };

module.exports = { env, sb, who, isAdmin };
