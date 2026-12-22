// Mercado Pago (Checkout API + Orders API). El Access Token solo existe aquí, en el servidor.
import { createHmac, timingSafeEqual } from "node:crypto";
import { enviarACocina } from "./_pedidos.mjs";

const API = "https://api.mercadopago.com";
export const mpOn = (env = process.env) => String(env.SF_MP_ENABLED || "").toLowerCase() === "true" && !!env.MERCADOPAGO_ACCESS_TOKEN && !!env.MERCADOPAGO_PUBLIC_KEY;
export const amountString = total => String(Math.round(total));   // CLP sin decimales

export async function mpFetch(path, { method = "GET", body, idempotencyKey } = {}, env = process.env){
  const headers = { Authorization: "Bearer " + env.MERCADOPAGO_ACCESS_TOKEN, "Content-Type": "application/json", Accept: "application/json" };
  if (idempotencyKey) headers["X-Idempotency-Key"] = idempotencyKey;
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(25000) });
  let data = null; try { data = await res.json(); } catch (_) {}
  return { ok: res.ok, status: res.status, data };
}
export async function getMpOrder(id, env){
  const r = await mpFetch("/v1/orders/" + encodeURIComponent(id), {}, env);
  if (!r.ok) throw new Error("Mercado Pago respondió " + r.status);
  return r.data;
}
// Medio con que se pagó (tarjeta crédito/débito, dinero en cuenta, transferencia, etc.), tomado del pago real de Mercado Pago.
export function medioOf(m){
  const p = (m && m.payment_method_id) ? m : (((m && m.transactions && m.transactions.payments) || [])[0] || {});
  const pm = p.payment_method || {};
  return { id: String(p.payment_method_id || pm.id || "").slice(0, 40), tipo: String(p.payment_type_id || pm.type || "").slice(0, 40) };
}
export function paidAmountOf(m){
  if (m && m.total_paid_amount != null && m.total_paid_amount !== "") return Number(m.total_paid_amount);
  const p = (m && m.transactions && m.transactions.payments) || [];
  if (p.length) return p.reduce((a, x) => a + Number(x.paid_amount ?? x.amount ?? 0), 0);
  return Number(m && m.total_amount);
}
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
export function verifySignature({ url, headers }, env = process.env){
  const secret = env.MERCADOPAGO_WEBHOOK_SECRET; if (!secret) return false;
  const parts = Object.fromEntries((headers.get("x-signature") || "").split(",").map(p => p.trim().split("=").map(x => x.trim())).filter(p => p.length === 2));
  if (!parts.ts || !parts.v1) return false;
  let dataId = new URL(url).searchParams.get("data.id") || ""; if (/^[A-Za-z0-9]+$/.test(dataId)) dataId = dataId.toLowerCase();
  const reqId = headers.get("x-request-id") || "";
  const manifest = (dataId ? "id:" + dataId + ";" : "") + (reqId ? "request-id:" + reqId + ";" : "") + "ts:" + parts.ts + ";";
  return safeEq(parts.v1, createHmac("sha256", secret).update(manifest).digest("hex"));
}

// Regla única (webhook y pago directo): solo se da por pagado con processed + accredited y el MISMO monto del pedido.
// Si está pagado, se envía a Toteat solo (una sola vez).
export async function conciliar(store, mpOrder, env, enviar){
  const n = String((mpOrder && mpOrder.external_reference) || "");
  if (!/^\d{4,8}$/.test(n)) return { outcome: "no_reference" };
  const o = await store.get("o/" + n, { type: "json" });
  if (!o || o.reservado || o.metodo !== "mp") return { outcome: "not_found" };
  if (mpOrder.status !== "processed" || mpOrder.status_detail !== "accredited") return { outcome: "ignored", status: mpOrder.status, status_detail: mpOrder.status_detail };
  const paid = paidAmountOf(mpOrder);
  if (Math.round(paid) !== Math.round(o.total)) return { outcome: "mismatch", expected: o.total, paid };
  if (o.pagoMp) return { outcome: "already", pedido: o };
  const claim = await store.setJSON("pago/" + n, { t: Date.now() }, { onlyIfNew: true });   // solo uno (webhook o pago directo) envía a cocina
  if (claim && claim.modified === false) return { outcome: "already", pedido: o };
  o.pagoMp = { id: mpOrder.id, t: Date.now(), monto: paid, medio: mpOrder.medio || medioOf(mpOrder) };
  o.hist = o.hist || []; o.hist.push({ t: Date.now(), who: "Mercado Pago", text: "Pago recibido " + Math.round(paid) });
  await store.setJSON("o/" + n, o);
  await enviarACocina(store, o, env, "Mercado Pago", enviar);
  return { outcome: "paid", pedido: o };
}

// Pago suelto de Checkout Pro (botón Mercado Pago): se consulta el pago real y se concilia con la misma regla.
export async function conciliarPago(store, paymentId, env, deps = {}){
  const r = deps.getPayment ? { ok: true, data: await deps.getPayment(paymentId, env) } : await mpFetch("/v1/payments/" + encodeURIComponent(paymentId), {}, env);
  if (!r.ok || !r.data) throw new Error("Mercado Pago respondió " + r.status);
  return conciliarPagoData(store, r.data, env, deps.enviar);
}
export async function conciliarPagoData(store, pay, env, enviar){
  if (pay.status !== "approved") return { outcome: "ignored", status: pay.status };
  return conciliar(store, { id: pay.id, external_reference: pay.external_reference, status: "processed", status_detail: "accredited", total_paid_amount: pay.transaction_amount, medio: medioOf(pay) }, env, enviar);
}

const DECLINES = {
  cc_rejected_insufficient_amount: "Tu tarjeta no tiene saldo suficiente.",
  cc_rejected_bad_filled_security_code: "El código de seguridad (CVV) no es correcto.",
  cc_rejected_bad_filled_date: "La fecha de vencimiento no es correcta.",
  cc_rejected_bad_filled_other: "Revisa los datos de tu tarjeta.",
  cc_rejected_call_for_authorize: "Tu banco necesita que autorices este pago. Llámalos e inténtalo de nuevo.",
  cc_rejected_card_disabled: "Tu tarjeta está inactiva. Llama a tu banco para activarla.",
  cc_rejected_max_attempts: "Llegaste al límite de intentos. Prueba con otra tarjeta.",
  cc_rejected_high_risk: "No pudimos aprobar este pago. Prueba con otro medio de pago."
};
export const declineMessage = d => DECLINES[d] || "No pudimos procesar el pago. Revisa tus datos o prueba con otra tarjeta.";

// Interruptor del pago online (panel admin): si está apagado, Mercado Pago no se ofrece ni acepta pagos nuevos.
import { getStore as _gs } from "@netlify/blobs";
export async function envPago(env = process.env, soloNuevos = true) {
  try { const e = await _gs({ name: "carta", consistency: "strong" }).get("estado", { type: "json" }); if (e && e.pagoOff === true && soloNuevos) return { ...env, SF_MP_ENABLED: "false" }; } catch (_) {}
  return env;
}
