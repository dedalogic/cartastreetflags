// Lógica compartida de pedidos (la usan ordenes.mjs, mp-pagar.mjs y mp-webhook.mjs).
import { getStore } from "@netlify/blobs";
import { crearPedidoToteat } from "./_toteat.mjs";

export const openPedidos = () => getStore({ name: "pedidos", consistency: "strong" });
export const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

// Envía el pedido a Toteat y lo deja "en cocina". Si Toteat falla queda en error_toteat (la cajera puede reintentar).
export async function enviarACocina(store, o, env, who, enviar = crearPedidoToteat){
  o.estado = "enviando"; o.lock = Date.now(); await store.setJSON("o/" + o.numero, o);
  const pagoTxt = o.metodo === "mp" ? "Mercado Pago pagado" : "transferencia aprobada";
  let res;
  try { res = await enviar({ prueba: false, tipo: o.tipo, fee: o.fee, cliente: o.cliente, lineas: o.lineas, numero: o.numero, pagoTxt, pagado: true }, env); }
  catch (e) { res = { statusCode: 500, body: JSON.stringify({ ok: false, error: "No se pudo contactar a Toteat." }) }; }
  let j = {}; try { j = JSON.parse(res.body); } catch (_) {}
  o.hist = o.hist || [];
  if (res.statusCode === 200 && j.ok) { o.estado = "en_cocina"; o.error = ""; delete o.verificar; o.toteat = { ref: j.ref, variante: j.variante }; if (j.sinCodigo && j.sinCodigo.length) { o.verificar = true; o.hist.push({ t: Date.now(), who: "Sistema", text: "Producto sin código en Toteat, revisar la comanda: " + j.sinCodigo.join(", ") }); } o.hist.push({ t: Date.now(), who, text: o.metodo === "mp" ? "Pago Mercado Pago recibido y enviado a cocina" : "Aprobó el pago y envió a cocina" }); }
  else if (j.lento) {
    // Toteat recibe el pedido pero tarda en responder: se da por enviado (no se reintenta solo, para no duplicar) y se pide verificar.
    o.estado = "en_cocina"; o.error = ""; o.verificar = true; o.toteat = { ref: j.ref, variante: "sin-confirmar" };
    o.hist.push({ t: Date.now(), who, text: (o.metodo === "mp" ? "Pago Mercado Pago recibido. " : "") + "Enviado a Toteat; Toteat no confirmó a tiempo. Verificar que esté en Toteat." });
  }
  else {
    o.estado = "error_toteat"; o.error = String((j.toteat && j.toteat.intentos && j.toteat.intentos[0]) || j.error || "Toteat no recibió el pedido").slice(0, 300);
    o.hist.push({ t: Date.now(), who, text: "Toteat no recibió el pedido: " + o.error });
  }
  delete o.lock; await store.setJSON("o/" + o.numero, o);
  return o;
}
