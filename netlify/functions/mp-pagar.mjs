// POST /api/mp-pagar  { numero, tk, attempt, payment:{ token, payment_method_id, payment_method_type, installments?, payer? } }
// GET  /api/mp-pagar  -> { enabled, public_key }  (para que la carta sepa si mostrar el pago con tarjeta)
import { createHash, randomUUID } from "node:crypto";
import { openPedidos, clean } from "./_pedidos.mjs";
import { envPago, mpOn, mpFetch, amountString, getMpOrder, conciliar, declineMessage } from "./_mp.mjs";

const J = (c, o) => new Response(JSON.stringify(o), { status: c, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export async function handle(req, store, env, deps = {}){
  if (req.method === "GET") return J(200, mpOn(env) ? { enabled: true, public_key: env.MERCADOPAGO_PUBLIC_KEY } : { enabled: false });
  if (req.method !== "POST") return J(405, { ok: false, error: "Método no permitido." });
  if (!mpOn(env)) return J(403, { ok: false, error: "El pago con tarjeta no está disponible por ahora." });
  let b; try { b = await req.json(); } catch (_) { return J(400, { ok: false, error: "Datos inválidos." }); }
  const n = clean(b.numero, 8), tk = clean(b.tk, 40), p = b.payment || {};
  const o = /^\d{4,8}$/.test(n) ? await store.get("o/" + n, { type: "json" }) : null;
  if (!o || o.reservado || o.metodo !== "mp" || !o.tk || o.tk !== tk) return J(404, { ok: false, error: "Pedido no encontrado." });
  if (o.pagoMp) return J(200, { ok: true, paid: true, already: true, numero: o.numero });
  if (o.estado !== "esperando_pago") return J(409, { ok: false, error: "Este pedido ya no admite pago." });
  const type = p.payment_method_type === "debit_card" ? "debit_card" : p.payment_method_type === "credit_card" ? "credit_card" : "";
  if (!type || typeof p.token !== "string" || !p.token || !/^[a-z0-9_]{2,40}$/i.test(String(p.payment_method_id || ""))) return J(400, { ok: false, error: "Revisa los datos de tu tarjeta e inténtalo de nuevo." });
  const attempt = /^[A-Za-z0-9-]{8,64}$/.test(String(b.attempt || "")) ? b.attempt : randomUUID();
  const key = createHash("sha256").update(o.numero + ":" + attempt).digest("hex").slice(0, 48), total = amountString(o.total);
  const EM = /^[^\s@]{1,64}@[^\s@]{1,100}\.[^\s@]{2,}$/;
  const email = EM.test(o.cliente.email || "") ? o.cliente.email : clean(p.payer && p.payer.email, 120).toLowerCase();
  if (!EM.test(email)) return J(400, { ok: false, error: "Escribe un correo válido para tu comprobante." });
  const payer = { email };
  const id = p.payer && p.payer.identification;
  if (id && id.type && id.number) payer.identification = { type: clean(id.type, 20), number: clean(id.number, 30) };
  const mp = await mpFetch("/v1/orders", { method: "POST", idempotencyKey: key, body: {
    type: "online", processing_mode: "automatic", total_amount: total, external_reference: o.numero, description: "Pedido Street Flags " + o.numero, payer,
    transactions: { payments: [{ amount: total, payment_method: { id: p.payment_method_id, type, token: p.token, installments: 1 } }] } } }, env);
  if (!mp.ok || !mp.data || !mp.data.id){
    console.error("MP create order", mp.status, JSON.stringify(mp.data || {}).slice(0, 600));
    const retry = mp.status === 409 || mp.status >= 500;
    return J(mp.status >= 500 ? 502 : 402, { ok: false, retry, error: retry ? "No pudimos conectar con Mercado Pago. Inténtalo de nuevo en un momento." : declineMessage(mp.data && mp.data.status_detail) });
  }
  let m = mp.data; try { m = await getMpOrder(mp.data.id, env); } catch (e) { console.error("reconsulta", e.message); }
  const rec = await conciliar(store, { ...m, external_reference: m.external_reference || o.numero }, env, deps.enviar);
  if (rec.outcome === "paid" || rec.outcome === "already") return J(200, { ok: true, paid: true, numero: o.numero });
  if (["failed", "canceled", "expired", "refunded"].includes(m.status)) return J(402, { ok: false, error: declineMessage(m.status_detail) });
  if (rec.outcome === "mismatch") return J(409, { ok: false, error: "El monto del pago no coincide. Escríbenos por WhatsApp con tu número de pedido." });
  return J(200, { ok: true, paid: false, pending: true, numero: o.numero });   // el cliente sigue el estado; el webhook lo confirma
}
export default async (req) => handle(req, openPedidos(), await envPago(process.env));
export const config = { path: "/api/mp-pagar" };
