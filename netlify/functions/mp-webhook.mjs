// Webhook de Mercado Pago (evento "Order"). Firma verificada; el monto y el estado se vuelven a consultar a Mercado Pago.
import { openPedidos } from "./_pedidos.mjs";
import { verifySignature, getMpOrder, conciliar } from "./_mp.mjs";

export async function handle(req, store, env, deps = {}){
  if (req.method !== "POST") return new Response("ok", { status: 200 });
  if (!verifySignature({ url: req.url, headers: req.headers }, env)) return new Response("firma inválida", { status: 401 });
  let b = {}; try { b = await req.json(); } catch (_) {}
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
