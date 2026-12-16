// El cliente califica los productos de su pedido (1 a 5 estrellas + comentario opcional). Solo cuando el pedido está listo o entregado.
// POST /api/calificar { n, tk, ratings:[{ i, stars, comment }] }
import { openPedidos, clean } from "./_pedidos.mjs";
import { timingSafeEqual } from "node:crypto";
const J = (c, o) => new Response(JSON.stringify(o), { status: c, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
export async function handle(req, store){
  if (req.method !== "POST") return J(405, { ok: false, error: "Método no permitido." });
  let b; try { b = await req.json(); } catch (_) { return J(400, { ok: false, error: "Datos inválidos." }); }
  const n = clean(b.n, 8), tk = clean(b.tk, 40);
  const o = /^\d{4,8}$/.test(n) ? await store.get("o/" + n, { type: "json" }) : null;
  if (!o || o.reservado || !o.tk || !same(tk, o.tk)) return J(404, { ok: false, error: "Pedido no encontrado." });
  if (!["listo", "entregado"].includes(o.estado)) return J(409, { ok: false, error: "Podrás opinar cuando tu pedido esté listo." });
  if (o.calif) return J(409, { ok: false, error: "Ya recibimos tu opinión.", calif: o.calif });
  const ls = o.lineas || [], seen = new Set(), items = [];
  for (const r of Array.isArray(b.ratings) ? b.ratings : []){
    const i = Number(r && r.i), stars = Number(r && r.stars);
    if (!Number.isInteger(i) || i < 0 || i >= ls.length || seen.has(i)) continue;
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) continue;
    seen.add(i); items.push({ i, name: ls[i].name, stars, comment: clean(r && r.comment, 300) });
  }
  if (!items.length) return J(400, { ok: false, error: "Elige al menos una calificación." });
  o.calif = { t: Date.now(), items }; o.hist = o.hist || []; o.hist.push({ t: Date.now(), who: "Cliente", text: "Dejó su opinión (" + items.map(x => x.stars + "★").join(" ") + ")" });
  await store.setJSON("o/" + n, o);
  return J(200, { ok: true, calif: o.calif });
}
export default async (req) => handle(req, openPedidos());
export const config = { path: "/api/calificar" };
