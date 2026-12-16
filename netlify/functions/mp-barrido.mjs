// Red de seguridad: cada 5 minutos revisa los pedidos con Mercado Pago que siguen esperando pago (últimas 3 horas)
// y los concilia con la misma regla de siempre (aprobado, acreditado y mismo monto). Cubre avisos perdidos y clientes que cerraron la página.
import { openPedidos } from "./_pedidos.mjs";
import { mpOn, mpFetch, conciliarPagoData } from "./_mp.mjs";

export async function barrer(store, env, deps = {}){
  if (!mpOn(env)) return { revisados: 0, pagados: 0 };
  const idx = ((await store.get("idx", { type: "json" })) || []).slice(-40), desde = Date.now() - 3 * 3600e3;
  let revisados = 0, pagados = 0;
  for (const n of idx){
    const o = await store.get("o/" + n, { type: "json" });
    if (!o || o.reservado || o.metodo !== "mp" || o.pagoMp || o.estado !== "esperando_pago" || (o.t || 0) < desde) continue;
    revisados++;
    const d = deps.search ? await deps.search(o.numero) : (await mpFetch("/v1/payments/search?external_reference=" + o.numero + "&sort=date_created&criteria=desc", {}, env)).data;
    for (const pay of (d && d.results) || []){
      const r = await conciliarPagoData(store, { ...pay, external_reference: pay.external_reference || o.numero }, env, deps.enviar);
      if (r.outcome === "paid"){ pagados++; break; }
      if (r.outcome === "already") break;
    }
  }
  return { revisados, pagados };
}
export default async () => { try { console.log("mp-barrido", JSON.stringify(await barrer(openPedidos(), process.env))); } catch (e) { console.error("mp-barrido", e.message); } };
export const config = { schedule: "*/5 * * * *" };
