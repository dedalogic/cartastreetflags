// Endpoint de PRUEBA para mandar un pedido directo a Toteat (exige PRUEBA_KEY). El flujo real pasa por ordenes.mjs.
import { crearPedidoToteat } from "./_toteat.mjs";
const json = (code, obj) => ({ statusCode: code, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, body: JSON.stringify(obj) });
export const handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { ok: false, error: "Solo POST." });
  const e = process.env;
  let b; try { b = JSON.parse(event.body || "{}"); } catch (_) { return json(400, { ok: false, error: "JSON inválido." }); }
  if (!e.PRUEBA_KEY || b.k !== e.PRUEBA_KEY) return json(401, { ok: false, error: "No autorizado." });
  return crearPedidoToteat(b, e);
};
