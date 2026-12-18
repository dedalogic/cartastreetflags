// Botón "Mercado Pago" (Checkout Pro): el cliente paga en Mercado Pago (app o web) y vuelve a la carta.
// POST /api/mp-billetera { numero, tk } -> { ok, init_point }
// GET  /api/mp-billetera?n=&tk=        -> consulta los pagos del pedido en Mercado Pago y concilia (al volver del pago)
import { openPedidos, clean } from "./_pedidos.mjs";
import { envPago, mpOn, mpFetch, amountString, conciliarPagoData } from "./_mp.mjs";

const J = (c, o) => new Response(JSON.stringify(o), { status: c, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const origen = (req, env) => String(env.SF_PUBLIC_URL || new URL(req.url).origin).replace(/\/+$/, "");

async function pedido(store, n, tk){
  const o = /^\d{4,8}$/.test(n) ? await store.get("o/" + n, { type: "json" }) : null;
  return o && !o.reservado && o.metodo === "mp" && o.tk && o.tk === tk ? o : null;
}
export async function handle(req, store, env, deps = {}){
  if (!mpOn(env)) return J(403, { ok: false, error: "El pago con Mercado Pago no está disponible por ahora." });
  const u = new URL(req.url);
  if (req.method === "GET"){
    const o = await pedido(store, clean(u.searchParams.get("n"), 8), clean(u.searchParams.get("tk"), 40));
    if (!o) return J(404, { ok: false });
    if (o.pagoMp) return J(200, { ok: true, paid: true });
    const f = deps.search || (async () => (await mpFetch("/v1/payments/search?external_reference=" + o.numero + "&sort=date_created&criteria=desc", {}, env)).data);
    const d = await f(o.numero), list = (d && d.results) || [];
    for (const pay of list){ const r = await conciliarPagoData(store, { ...pay, external_reference: pay.external_reference || o.numero }, env, deps.enviar); if (r.outcome === "paid" || r.outcome === "already") return J(200, { ok: true, paid: true }); }
    const st = x => String(x.status || "");
    const pay_state = list.some(x => ["in_process", "pending", "authorized", "in_mediation", "approved"].includes(st(x))) ? "review"
      : list.length && list.every(x => ["rejected", "cancelled", "refunded", "charged_back"].includes(st(x))) ? "rejected" : "none";
    return J(200, { ok: true, paid: false, pay_state });
  }
  if (req.method !== "POST") return J(405, { ok: false, error: "Método no permitido." });
  let b; try { b = await req.json(); } catch (_) { return J(400, { ok: false, error: "Datos inválidos." }); }
  const o = await pedido(store, clean(b.numero, 8), clean(b.tk, 40));
  if (!o) return J(404, { ok: false, error: "Pedido no encontrado." });
  if (o.pagoMp) return J(200, { ok: true, paid: true, already: true });
  if (o.estado !== "esperando_pago") return J(409, { ok: false, error: "Este pedido ya no admite pago." });
  const base = origen(req, env), email = /^[^\s@]{1,64}@[^\s@]{1,100}\.[^\s@]{2,}$/.test(o.cliente.email || "") ? o.cliente.email : undefined;
  const q = "&n=" + encodeURIComponent(o.numero) + "&tk=" + encodeURIComponent(o.tk);
  const pref = {
    items: [{ id: o.numero, title: "Pedido Street Flags " + o.numero, quantity: 1, currency_id: "CLP", unit_price: Number(amountString(o.total)) }],
    external_reference: o.numero,
    notification_url: base + "/.netlify/functions/mp-webhook?topic=payment",
    back_urls: { success: base + "/delivery?mp=success" + q, failure: base + "/delivery?mp=failure" + q, pending: base + "/delivery?mp=pending" + q },
    auto_return: "approved", binary_mode: false,
    payer: { ...(email ? { email } : {}), name: o.cliente.nombre },
    payment_methods: { installments: 1, excluded_payment_types: [{ id: "ticket" }, { id: "atm" }] },
    statement_descriptor: "STREET FLAGS"
  };
  const r = await mpFetch("/checkout/preferences", { method: "POST", body: pref }, env);
  if (!r.ok || !r.data || !r.data.init_point){ console.error("MP preferencia", r.status, JSON.stringify(r.data || {}).slice(0, 500)); return J(502, { ok: false, error: "No pudimos abrir Mercado Pago. Inténtalo de nuevo." }); }
  return J(200, { ok: true, init_point: r.data.init_point });
}
export default async (req) => handle(req, openPedidos(), await envPago(process.env, req.method === "POST"));
export const config = { path: "/api/mp-billetera" };
