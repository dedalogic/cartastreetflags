// Webhook de Mercado Pago (evento "Order"). Firma verificada; el monto y el estado se vuelven a consultar a Mercado Pago.
import { openPedidos } from "./_pedidos.mjs";
import { verifySignature, getMpOrder, conciliar, conciliarPago } from "./_mp.mjs";

export async function handle(req, store, env, deps = {}){
  if (req.method !== "POST") return new Response("ok", { status: 200 });
  let b = {}; try { b = await req.json(); } catch (_) {}
  const u = new URL(req.url), topic = String(b.type || b.topic || u.searchParams.get("type") || u.searchParams.get("topic") || "");
  if (topic === "payment"){
    // Botón "Mercado Pago" (Checkout Pro): no se confía en el aviso; el pago se consulta directo a Mercado Pago y se concilia por monto.
    const pid = String((b.data && b.data.id) || u.searchParams.get("data.id") || u.searchParams.get("id") || "");
    if (!/^\d{3,20}$/.test(pid)) return new Response("ok", { status: 200 });
    try { const r = await conciliarPago(store, pid, env, deps); console.log("mp-webhook pago", pid, r.outcome); }
    catch (e) { console.error("mp-webhook pago", e.message); return new Response("reintentar", { status: 500 }); }
    return new Response("ok", { status: 200 });
  }
  if (!verifySignature({ url: req.url, headers: req.headers }, env)) return new Response("firma inválida", { status: 401 });
  const id = (b.data && b.data.id) || new URL(req.url).searchParams.get("data.id");
  if (!id) return new Response("ok", { status: 200 });
  try {
    const m = await (deps.getOrder || getMpOrder)(id, env);
    const r = await conciliar(store, m, env, deps.enviar);
    console.log("mp-webhook", id, r.outcome);
  } catch (e) { console.error("mp-webhook", e.message); return new Response("reintentar", { status: 500 }); }
  return new Response("ok", { status: 200 });
}
export default async (req) => handle(req, openPedidos(), process.env);
