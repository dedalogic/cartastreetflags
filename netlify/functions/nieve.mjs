// Interruptor de la nieve del sitio. GET público; POST { pin, on } solo admin. Sin valor guardado = apagada.
import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";
const J = (c, o) => new Response(JSON.stringify(o), { status: c, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
export async function handle(req, store, env){
  if (req.method === "GET"){ let e = null; try { e = await store.get("nieve", { type: "json" }); } catch (_) {} return J(200, { snow: !!(e && e.on === true) }); }
  if (req.method !== "POST") return J(405, { error: "Método no permitido." });
  let b; try { b = await req.json(); } catch (_) { return J(400, { error: "Datos inválidos." }); }
  const admin = env.ADMIN_PIN || env.ADMIN_KEY;
  if (!admin || typeof b.pin !== "string" || !same(b.pin, admin)) return J(401, { error: "Clave incorrecta." });
  const on = b.on === true;
  await store.setJSON("nieve", { on, t: Date.now() });
  return J(200, { snow: on });
}
export default async (req) => handle(req, getStore({ name: "carta", consistency: "strong" }), process.env);
export const config = { path: "/api/nieve" };
