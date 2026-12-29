// Pedidos web de Street Flags.
//   POST /api/orden   (público)  Crea un pedido "por aprobar" (transferencia por WhatsApp). Valida precios en el servidor.
//   GET  /api/orden?n=0001&tk=…  (público) Estado del pedido para el cliente (no muestra datos personales).
//   POST /api/ordenes (personal) { pin, op } con clave de admin (ADMIN_PIN / ADMIN_KEY) o de cajera (CAJA_PASSWORD).
//        op: login | list | aprobar | rechazar | listo | entregado | recuperar (admin)
//   Al aprobar, el pedido se envía a Toteat y se imprime la comanda.
import { getStore } from "@netlify/blobs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { PRECIOS, FEES } from "./_precios.mjs";
import { servicio, cambiarPausa, mensajeCierre } from "./_horario.mjs";
import { crearPedidoToteat } from "./_toteat.mjs";
import { enviarACocina } from "./_pedidos.mjs";
import { mpFetch, conciliarPagoData } from "./_mp.mjs";

const J = (c, o) => new Response(JSON.stringify(o), { status: c, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const ESTADOS = ["esperando_pago", "por_aprobar", "enviando", "error_toteat", "en_cocina", "listo", "entregado", "rechazado"];
const VIGENTE_MS = 36 * 3600 * 1000;

const promoPrice = (v, pct) => Math.round(v * (100 - pct) / 1000) * 10;

// Precios que se aceptan para un producto: base, editado en /admin y con descuento general encendido.
function preciosValidos(id, estado) {
  const base = new Set(PRECIOS[id] || []);
  const s = estado || {}, set = new Set(base);
  for (const [k, v] of Object.entries(s.prices || {})) if (k === id || k.startsWith(id + "|")) set.add(v);
  if (s.promo && s.promo.on && Number.isInteger(s.promo.pct)) for (const v of [...set]) set.add(promoPrice(v, s.promo.pct));
  return set;
}

export function validarPedido(b, estado) {
  const L = Array.isArray(b.lineas) ? b.lineas : [];
  if (!L.length || L.length > 40) return { error: "Pedido vacío o demasiado grande." };
  const lineas = [];
  for (const l of L) {
    const id = clean(l && l.id, 61), qty = Number(l && l.qty), price = Number(l && l.price);
    if (!ID.test(id) || !PRECIOS[id]) return { error: "Producto no válido." };
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) return { error: "Cantidad no válida." };
    if (!Number.isInteger(price) || !preciosValidos(id, estado).has(price)) return { error: "El precio cambió. Actualiza la carta e inténtalo de nuevo." };
    lineas.push({ id, name: clean(l.name, 260), qty, price, pick: clean(l.pick, 60), pickKind: l.pickKind === "side" ? "side" : (l.pickKind === "sauce" ? "sauce" : ""), sin: Array.isArray(l.sin) ? l.sin.slice(0, 8).map(x => clean(x, 30)).filter(Boolean) : [], bundle: Array.isArray(l.bundle) ? l.bundle.slice(0, 8).map(x => clean(x, 40)) : [], inst: String(l.inst || "").replace(/[^a-z0-9]/gi, "").slice(0, 12), paraInst: String(l.paraInst || "").replace(/[^a-z0-9]/gi, "").slice(0, 12), para: clean(l.para, 60), paraId: ID.test(clean(l.paraId, 61)) ? clean(l.paraId, 61) : "" });
  }
  if (lineas.every(l => l.id.startsWith("e-"))) return { error: "Los extras acompañan tu burger. Agrega algo de la carta para continuar." };
  const delivery = b.tipo === "delivery";
  let fee = 0;
  if (delivery) { fee = Number(b.fee) || 0; if (fee !== 0 && !FEES.includes(fee)) return { error: "Delivery no válido." }; }
  const c = b.cliente || {};
  const nombre = clean(c.nombre, 80);
  if (nombre.length < 2) return { error: "Escribe tu nombre." };
  let tel = String(c.telefono || "").replace(/\D/g, "");
  if (tel.length === 9) tel = "56" + tel; else if (tel.length === 8) tel = "569" + tel;
  if (tel.length < 10 || tel.length > 13) return { error: "Escribe tu teléfono." };
  const direccion = clean(c.direccion, 160);
  if (delivery && direccion.length < 5) return { error: "Escribe tu dirección." };
  const lat = Number.isFinite(Number(c.lat)) && c.lat !== null ? Number(c.lat) : null, lon = Number.isFinite(Number(c.lon)) && c.lon !== null ? Number(c.lon) : null;
  const total = lineas.reduce((a, l) => a + l.qty * l.price, 0) + fee;
  return { ok: { lineas, tipo: delivery ? "delivery" : "retiro", fee, total, cliente: { nombre, telefono: tel, direccion: delivery ? direccion : "", detalle: clean(c.detalle, 80), lat: delivery ? lat : null, lon: delivery ? lon : null, nota: clean(c.nota, 200), email: clean(c.email, 120).toLowerCase() } } };
}

const pad = n => String(n).padStart(4, "0");
async function nuevoNumero(store) {
  let n = Number(await store.get("seq")) || 0;
  for (let i = 0; i < 40; i++) {
    n += 1;
    const r = await store.setJSON("o/" + pad(n), { numero: pad(n), reservado: true }, { onlyIfNew: true });
    if (!r || r.modified !== false) { await store.set("seq", String(n)); return pad(n); }
  }
  throw new Error("No se pudo numerar el pedido.");
}
const vista = o => ({ pagado: !!o.pagoMp, numero: o.numero, estado: o.estado, tipo: o.tipo, total: o.total, t: o.t, metodo: o.metodo, fee: o.fee || 0,
  direccion: o.tipo === "delivery" && o.cliente ? o.cliente.direccion : "", calif: o.calif || null, lineas: (o.lineas || []).map(l => ({ id: l.id, name: l.name, qty: l.qty, price: l.price })) });
const completo = o => ({ ...vista(o), tk: o.tk, fee: o.fee, metodo: o.metodo, cliente: o.cliente, lineas: o.lineas, hist: o.hist, error: o.error || "", toteat: o.toteat || null, verificar: !!o.verificar, avisado: !!o.avisado, pagoMp: o.pagoMp ? { id: o.pagoMp.id, t: o.pagoMp.t } : null });

async function listar(store) {
  const idx = (await store.get("idx", { type: "json" })) || [];
  const now = Date.now(), out = [];
  for (const n of idx) {
    const o = await store.get("o/" + n, { type: "json" });
    if (o && !o.reservado && now - o.t < VIGENTE_MS) out.push(o);
  }
  return out.sort((a, b) => b.t - a.t);
}

export async function handle(req, store, env, deps = {}) {
  const url = new URL(req.url), enviar = deps.enviar || crearPedidoToteat, leerEstado = deps.estado || (async () => null);
  const ahora = () => (deps.ahora ? deps.ahora() : Date.now());
  const staff = /\/ordenes\/?$/.test(url.pathname);

  if (!staff) {
    if (req.method === "GET") {
      const n = clean(url.searchParams.get("n"), 8), tk = clean(url.searchParams.get("tk"), 40);
      const o = /^\d{4,8}$/.test(n) ? await store.get("o/" + n, { type: "json" }) : null;
      if (!o || o.reservado || !o.tk || !same(tk, o.tk)) return J(404, { ok: false, error: "No encontramos ese pedido." });
      return J(200, { ok: true, ...vista(o) });
    }
    if (req.method !== "POST") return J(405, { ok: false, error: "Método no permitido." });
    let b; try { b = await req.json(); } catch (_) { return J(400, { ok: false, error: "Datos inválidos." }); }
    const est = await leerEstado();
    const sv = servicio(est, ahora());
    if (!sv.abierto) return J(409, { ok: false, cerrado: true, error: mensajeCierre(sv), servicio: sv });
    const v = validarPedido(b || {}, est);
    if (v.error) return J(400, { ok: false, error: v.error });
    const idx = (await store.get("idx", { type: "json" })) || [];
    const tel = v.ok.cliente.telefono, now = Date.now();
    let pend = 0;
    for (const n of idx.slice(0, 40)) { const o = await store.get("o/" + n, { type: "json" }); if (o && o.cliente && o.cliente.telefono === tel && o.estado === "por_aprobar" && now - o.t < 30 * 60000) pend++; }
    if (pend >= 4) return J(429, { ok: false, error: "Ya tienes pedidos esperando confirmación. Escríbenos por WhatsApp." });
    const mp = b.metodo === "mp";
    if (mp && v.ok.cliente.email && !/^[^\s@]{1,64}@[^\s@]{1,100}\.[^\s@]{2,}$/.test(v.ok.cliente.email)) return J(400, { ok: false, error: "Escribe un correo válido." });
    if (mp && est && est.pagoOff === true) return J(403, { ok: false, error: "El pago con tarjeta no está disponible por ahora." });
    if (mp && !(env.SF_MP_ENABLED === "true" && env.MERCADOPAGO_ACCESS_TOKEN)) return J(403, { ok: false, error: "El pago con tarjeta no está disponible por ahora." });
    const numero = await nuevoNumero(store), tk = randomBytes(12).toString("hex");
    const o = { numero, tk, t: now, estado: mp ? "esperando_pago" : "por_aprobar", metodo: mp ? "mp" : "transferencia", ...v.ok, hist: [{ t: now, who: "cliente", text: "Pedido creado" }] };
    await store.setJSON("o/" + numero, o);
    idx.unshift(numero); await store.setJSON("idx", idx.slice(0, 400));
    return J(200, { ok: true, numero, tk, total: o.total });
  }

  // ---- personal ----
  if (req.method !== "POST") return J(405, { ok: false, error: "Método no permitido." });
  let b; try { b = await req.json(); } catch (_) { return J(400, { ok: false, error: "Datos inválidos." }); }
  const admin = env.ADMIN_PIN || env.ADMIN_KEY, caja = env.CAJA_PASSWORD;
  if (!admin && !caja) return J(503, { ok: false, error: "Faltan las claves en Netlify (ADMIN_PIN y CAJA_PASSWORD)." });
  const pin = typeof (b && b.pin) === "string" ? b.pin : "";
  const rol = pin && admin && same(pin, admin) ? "admin" : (pin && caja && same(pin, caja) ? "caja" : "");
  if (!rol) { await sleep(700); return J(401, { ok: false, error: "Clave incorrecta." }); }
  const who = clean(b.who, 30) || (rol === "admin" ? "Admin" : "Caja");
  if (b.op === "login") return J(200, { ok: true, rol });
  if (b.op === "informe") {   // historial liviano para Resumen, Clientes y Sin terminar (todos los pedidos guardados)
    const idx = (await store.get("idx", { type: "json" })) || [], out = [];
    for (const n of idx) {
      const o = await store.get("o/" + n, { type: "json" });
      if (!o || o.reservado) continue;
      const hl = (o.hist || []).filter(h => h.text === "Marcó listo").pop(), he = (o.hist || []).filter(h => h.text === "Marcó entregado").pop();   // para el tiempo de entrega del Resumen
      out.push({ t0: (o.pagoMp && o.pagoMp.t) || o.t, tl: hl ? hl.t : 0, te: he ? he.t : 0, numero: o.numero, t: o.t, estado: o.estado, metodo: o.metodo, tipo: o.tipo, fee: o.fee || 0, total: o.total, pagado: !!o.pagoMp || ["en_cocina", "listo", "entregado"].includes(o.estado),
        cliente: { nombre: (o.cliente || {}).nombre || "", telefono: (o.cliente || {}).telefono || "" }, lineas: (o.lineas || []).map(l => ({ id: l.id, name: l.name, qty: l.qty, price: l.price })) });
    }
    return J(200, { ok: true, rol, ahora: Date.now(), pedidos: out });
  }
  if (b.op === "cuentas") {   // registro de clientes con Google (solo admin)
    if (rol !== "admin") return J(403, { ok: false, error: "Solo el administrador." });
    return J(200, { ok: true, cuentas: deps.cuentas ? await deps.cuentas() : [] });
  }
  if (b.op === "pausa") {   // pausa de pedidos: máx 30 min por día (admin y caja)
    if (typeof b.on !== "boolean") return J(400, { ok: false, error: "Valor inválido." });
    const est = (await leerEstado()) || {}, r = cambiarPausa(est, b.on, ahora());
    if (r.error) return J(409, { ok: false, error: r.error, servicio: servicio(est, ahora()) });
    est.pausa = r.pausa; est.t = ahora();
    if (deps.guardarEstado) await deps.guardarEstado(est);
    if (deps.logCarta) await deps.logCarta({ t: ahora(), who, text: b.on ? "Pausó los pedidos" : "Reanudó los pedidos" });
    return J(200, { ok: true, servicio: r.servicio });
  }
  if (b.op === "recuperar") {   // rescate: consulta Mercado Pago y marca pagado un pedido cuyo aviso no llegó (solo admin)
    if (rol !== "admin") return J(403, { ok: false, error: "Solo el administrador." });
    const nn = clean(b.n, 8); if (!/^\d{4,8}$/.test(nn)) return J(400, { ok: false, error: "Número de pedido inválido." });
    try {
      const d = deps.search ? await deps.search(nn) : (await mpFetch("/v1/payments/search?external_reference=" + nn + "&sort=date_created&criteria=desc", {}, env)).data, list = (d && d.results) || [];
      if (!list.length) return J(200, { ok: false, message: "No hay pagos en Mercado Pago para este pedido." });
      for (const pay of list) { const r = await conciliarPagoData(store, { ...pay, external_reference: pay.external_reference || nn }, env, enviar); if (r.outcome === "paid") return J(200, { ok: true, message: "Listo: el pedido quedó pagado y se envió a cocina." }); if (r.outcome === "already") return J(200, { ok: true, message: "Ese pedido ya estaba pagado." }); if (r.outcome === "mismatch") return J(200, { ok: false, message: "El monto cobrado no coincide con el del pedido. Revísalo en Mercado Pago." }); }
      return J(200, { ok: false, message: "Mercado Pago no lo tiene aprobado y acreditado todavía." });
    } catch (e) { return J(502, { ok: false, error: "No se pudo consultar Mercado Pago." }); }
  }
  if (b.op === "list" && Number.isFinite(Number(b.desde)) && Number.isFinite(Number(b.hasta))) {   // pedidos de un día (historial por fecha)
    const d = Number(b.desde), h = Math.min(Number(b.hasta), d + 3 * 864e5), idx = (await store.get("idx", { type: "json" })) || [], out = [];
    for (const n of idx) {   // idx va del más nuevo al más antiguo
      const o = await store.get("o/" + n, { type: "json" });
      if (!o || o.reservado) continue;
      if (o.t >= h) continue;
      if (o.t < d) break;
      out.push(o);
    }
    return J(200, { ok: true, rol, ahora: Date.now(), pedidos: out.sort((a, b) => b.t - a.t).map(completo) });
  }
  if (b.op === "list") return J(200, { ok: true, rol, ahora: Date.now(), pedidos: (await listar(store)).map(completo) });

  const n = clean(b.n, 8), o = /^\d{4,8}$/.test(n) ? await store.get("o/" + n, { type: "json" }) : null;
  if (!o || o.reservado) return J(404, { ok: false, error: "Pedido no encontrado." });
  const log = text => { o.hist = o.hist || []; o.hist.push({ t: Date.now(), who, text }); };

  if (b.op === "aprobar") {
    if (o.metodo === "mp" && !o.pagoMp) return J(409, { ok: false, error: "Este pedido espera el pago con tarjeta." });
    if (!["por_aprobar", "error_toteat"].includes(o.estado) && !(o.estado === "en_cocina" && (o.verificar || b.forzar)) && !(o.estado === "enviando" && Date.now() - (o.lock || 0) > 60000)) return J(409, { ok: false, error: "Este pedido ya fue procesado.", estado: o.estado });
    await enviarACocina(store, o, env, who, enviar);
    if (o.estado === "en_cocina" && !o.avisado){ o.avisado = true; await store.setJSON("o/" + n, o); }   // la cajera ya avisó al aceptar
    return J(o.estado === "en_cocina" ? 200 : 502, { ok: o.estado === "en_cocina", pedido: completo(o) });
  }
  if (b.op === "entoteat") {   // la cajera confirma que el pedido YA está en Toteat (no se vuelve a enviar)
    if (!(o.verificar || o.estado === "error_toteat")) return J(409, { ok: false, error: "Este pedido no necesita verificación.", estado: o.estado });
    if (o.estado === "error_toteat" && !o.pagoMp && o.metodo === "mp") return J(409, { ok: false, error: "Este pedido no está pagado." });
    o.estado = "en_cocina"; o.error = ""; delete o.verificar; log("Confirmó que el pedido ya está en Toteat"); await store.setJSON("o/" + n, o);
    return J(200, { ok: true, pedido: completo(o) });
  }
  if (b.op === "rechazar") {
    if (o.pagoMp) return J(409, { ok: false, error: "Este pedido ya fue pagado con Mercado Pago. Se devuelve desde Mercado Pago." });
    if (!["por_aprobar", "error_toteat"].includes(o.estado)) return J(409, { ok: false, error: "Este pedido ya fue procesado.", estado: o.estado });
    o.estado = "rechazado"; log("Rechazó el pedido" + (clean(b.motivo, 80) ? ": " + clean(b.motivo, 80) : "")); await store.setJSON("o/" + n, o);
    return J(200, { ok: true, pedido: completo(o) });
  }
  if (b.op === "avisar") {   // pedidos pagados en línea entran directo a preparación: la cajera avisa al cliente con un botón
    if (!["en_cocina", "listo", "entregado"].includes(o.estado)) return J(409, { ok: false, error: "El pedido aún no está en preparación.", estado: o.estado });
    o.avisado = true; log("Avisó al cliente"); await store.setJSON("o/" + n, o);
    return J(200, { ok: true, pedido: completo(o) });
  }
  if (b.op === "listo" || b.op === "entregado") {
    const desde = b.op === "listo" ? ["en_cocina"] : ["en_cocina", "listo"];
    if (!desde.includes(o.estado)) return J(409, { ok: false, error: "El pedido no está en preparación.", estado: o.estado });
    o.estado = b.op; log(b.op === "listo" ? "Marcó listo" : "Marcó entregado"); await store.setJSON("o/" + n, o);
    return J(200, { ok: true, pedido: completo(o) });
  }
  if (b.op === "retroceder") {
    // Devolver un pedido a una columna anterior (solo entre Preparación, Listos y Entregados: lo de Toteat ya se envió).
    const a = clean(b.a, 20), orden = { en_cocina: 1, listo: 2, entregado: 3 };
    if (!orden[o.estado] || !orden[a] || orden[a] >= orden[o.estado]) return J(409, { ok: false, error: "No se puede devolver a esa columna.", estado: o.estado });
    o.estado = a; log("Devolvió a " + (a === "en_cocina" ? "preparación" : "listos")); await store.setJSON("o/" + n, o);
    return J(200, { ok: true, pedido: completo(o) });
  }
  return J(400, { ok: false, error: "Operación desconocida." });
}

export default async (req) => {
  const cartaStore = getStore({ name: "carta", consistency: "strong" });
  const cuentasStore = getStore({ name: "cuentas", consistency: "strong" });
  return handle(req, getStore({ name: "pedidos", consistency: "strong" }), process.env, { cuentas: async () => { const out = []; const { blobs } = await cuentasStore.list({ prefix: "c/" }); for (const x of blobs) { const a = await cuentasStore.get(x.key, { type: "json" }); if (a) out.push({ email: a.email || "", nombre: a.name || "", creado: a.creado || 0, pedidos: (a.pedidos || []).map(p => p.n) }); } return out; }, estado: async () => (await cartaStore.get("estado", { type: "json" })) || null, guardarEstado: async e => { await cartaStore.setJSON("estado", e); }, logCarta: async e => { const lg = (await cartaStore.get("log", { type: "json" })) || []; lg.unshift(e); await cartaStore.setJSON("log", lg.slice(0, 500)); } });
};
export const config = { path: ["/api/orden", "/api/ordenes"] };
export { ESTADOS };
