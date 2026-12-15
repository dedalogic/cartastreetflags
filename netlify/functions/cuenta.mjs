// Cuenta del cliente con Google: sus pedidos quedan guardados y se ven desde cualquier aparato.
//   POST /api/cuenta { op:"login", credential, pedidos? }   verifica el token de Google; devuelve sesión + pedidos
//   POST /api/cuenta { op:"me", token }                      perfil y pedidos de la sesión
//   POST /api/cuenta { op:"vincular", token, pedidos }       agrega pedidos ({n, tk}) a la cuenta
// Solo se guarda: id de Google, correo, nombre y los pedidos vinculados.
import { getStore } from "@netlify/blobs";
import { createHmac, timingSafeEqual } from "node:crypto";

const CLIENT_ID = "581103414357-t7g02g2gfllag0gcgejapp0nikk3qtf7.apps.googleusercontent.com";
const J = (c, o) => new Response(JSON.stringify(o), { status: c, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const SESION_MS = 60 * 864e5, MAX = 40;
const b64 = s => Buffer.from(s).toString("base64url");
const firmar = (p, key) => { const x = b64(JSON.stringify(p)); return x + "." + createHmac("sha256", key).update(x).digest("base64url"); };
function leer(token, key, now) {
  const [x, s] = String(token || "").split("."); if (!x || !s) return null;
  const e = createHmac("sha256", key).update(x).digest("base64url");
  if (e.length !== s.length || !timingSafeEqual(Buffer.from(e), Buffer.from(s))) return null;
  try { const p = JSON.parse(Buffer.from(x, "base64url").toString()); return p.exp > now ? p : null; } catch (_) { return null; }
}
async function verificarGoogle(credential, id) {
  const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credential));
  if (!r.ok) return null;
  const p = await r.json();
  if (p.aud !== id || !/^(https:\/\/)?accounts\.google\.com$/.test(p.iss || "") || String(p.email_verified) !== "true" || !p.sub) return null;
  return { sub: p.sub, email: p.email, name: p.name || p.given_name || "" };
}
const vista = o => ({ estado: o.estado, pagado: !!o.pagoMp || ["en_cocina", "listo", "entregado"].includes(o.estado), tipo: o.tipo, metodo: o.metodo, total: o.total, t: o.t });

export async function handle(req, cuentas, pedidos, env, deps = {}) {
  if (req.method !== "POST") return J(405, { ok: false, error: "Método no permitido." });
  let b; try { b = await req.json(); } catch (_) { return J(400, { ok: false, error: "Datos inválidos." }); }
  const key = env.SESSION_SECRET || env.ADMIN_PIN || env.ADMIN_KEY;
  if (!key) return J(503, { ok: false, error: "Falta configurar el servidor." });
  const now = deps.ahora ? deps.ahora() : Date.now(), id = env.GOOGLE_CLIENT_ID || CLIENT_ID;
  let sub, acc;
  if (b.op === "login") {
    const g = await (deps.verificar || verificarGoogle)(String(b.credential || ""), id);
    if (!g) return J(401, { ok: false, error: "No se pudo iniciar sesión con Google." });
    sub = g.sub; acc = (await cuentas.get("c/" + sub, { type: "json" })) || { pedidos: [] };
    if (!acc.creado) acc.creado = now;
    acc.email = g.email; acc.name = g.name;
  } else if (b.op === "me" || b.op === "vincular") {
    const s = leer(b.token, key, now); if (!s) return J(401, { ok: false, error: "Sesión vencida." });
    sub = s.sub; acc = (await cuentas.get("c/" + sub, { type: "json" })) || { pedidos: [] };
  } else return J(400, { ok: false, error: "Operación desconocida." });

  if (b.op === "login" || b.op === "vincular") {   // vincula pedidos del aparato (se comprueba el código de seguimiento)
    for (const p of (Array.isArray(b.pedidos) ? b.pedidos : []).slice(0, MAX)) {
      const n = String(p && p.n || ""); if (!/^\d{4,8}$/.test(n) || acc.pedidos.some(x => x.n === n)) continue;
      const o = await pedidos.get("o/" + n, { type: "json" });
      if (o && !o.reservado && o.tk && o.tk === p.tk) acc.pedidos.push({ n, tk: o.tk, t: o.t });
    }
    acc.pedidos = acc.pedidos.sort((a, z) => z.t - a.t).slice(0, 100);
    await cuentas.setJSON("c/" + sub, acc);
  }
  const out = [];
  for (const p of acc.pedidos.slice(0, 20)) { const o = await pedidos.get("o/" + p.n, { type: "json" }); if (o && !o.reservado) out.push({ n: p.n, tk: p.tk, t: p.t, d: vista(o) }); }
  const res = { ok: true, nombre: acc.name || "", email: acc.email || "", pedidos: out };
  if (b.op === "login") res.token = firmar({ sub, exp: now + SESION_MS }, key);
  return J(200, res);
}

export default async (req) => handle(req, getStore({ name: "cuentas", consistency: "strong" }), getStore({ name: "pedidos", consistency: "strong" }), process.env);
export const config = { path: "/api/cuenta" };
