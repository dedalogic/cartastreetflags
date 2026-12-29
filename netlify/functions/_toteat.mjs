// Recibe un pedido de la carta y lo crea en Toteat (se imprime la comanda en el local).
// SOLO MODO PRUEBA: exige PRUEBA_KEY. El token de Toteat nunca sale de este archivo.
// Variables en Netlify: TOTEAT_BASE_URL, TOTEAT_XIR, TOTEAT_XIL, TOTEAT_XIU, TOTEAT_TOKEN, PRUEBA_KEY
import CODIGOS from "./codigos.js";
import DATA from "./toteat-data.js"; // extras por grupo y grupos que ofrece cada producto (CSV de Toteat)
const MODIF = new Set(["e-palta", "e-notmeat", "e-notchicken", "e-smash", "e-chicken", "e-cheddar", "e-lettuce", "e-tomato", "e-jalapeno", "e-pickle", "e-slaw", "e-bacon", "e-bbq", "e-crispy-onion"]);
const AUTO = { "picky-chicken": "BA.300", "picky-meat": "BA.300" }; // incluyen papas sin elegir
// Combos: lo que elige el cliente va como modificadores del combo (códigos de Toteat, CSV de extras)
const PICKY_COMBO = { BA200: { "2:0": "UE20", "1:1": "UE21", "0:2": "UE22" }, BA202: { "3:0": "UF10", "2:1": "UF11", "1:2": "UF12", "0:3": "UF13" } }; // "n carnes:n pollos"
const BEB = { // bebida mini elegida -> código, por grupo de bebida del combo
  "BA.201": { "Coca-Cola Original": "UE13", "Coca-Cola Zero": "UE14", "Fanta": "UE15", "Sprite": "UE16", "Fanta Zero": "UE17", "Sprite Zero": "UE18" },
  "BA.205": { "Coca-Cola Original": "UG13", "Coca-Cola Zero": "UG14", "Fanta": "UG15", "Sprite": "UG16", "Fanta Zero": "UG17", "Sprite Zero": "UG18" },
  "BA.203": { "Coca-Cola Original": "UF03", "Coca-Cola Zero": "UF04", "Sprite": "UF05", "Sprite Zero": "UF06", "Fanta": "UF07" },   // Fanta Zero (UF08) está inactiva en Toteat: va como observación
  "BA.206": { "Coca-Cola Original": "UH03", "Coca-Cola Zero": "UH04", "Fanta": "UH05", "Sprite": "UH06", "Fanta Zero": "UH07", "Sprite Zero": "UH08" },
  "BA.207": { "Coca-Cola Original": "UI03", "Coca-Cola Zero": "UI04", "Fanta": "UI05", "Sprite": "UI06", "Fanta Zero": "UI07", "Sprite Zero": "UI08" }
};
const COMBOS = { "combo-picky": { nP: 2, pg: "BA200", bebs: ["BA.201", "BA.205"] }, "combo-familiar": { nP: 3, pg: "BA202", bebs: ["BA.203", "BA.206", "BA.207"] } };
function modsCombo(id, bundle, qty) {
  const cfg = COMBOS[id]; if (!cfg || !Array.isArray(bundle)) return null;
  const mods = [], obs = [], pk = bundle.slice(0, cfg.nP), bs = bundle.slice(cfg.nP);
  const carnes = pk.filter(x => /meat/i.test(x)).length, pollos = pk.filter(x => /chicken/i.test(x)).length;
  const cp = carnes + pollos === cfg.nP ? PICKY_COMBO[cfg.pg][carnes + ":" + pollos] : null;
  const rot = (c, n) => ({ productCode: c, quantity: qty, name: n, price: 0, comment: "" });
  if (cp) mods.push(rot(cp, [carnes ? carnes + " Picky Meat" : "", pollos ? pollos + " Picky Chicken" : ""].filter(Boolean).join(" + "))); else obs.push("Picky: " + pk.join(" + "));
  bs.forEach((b, i) => { const c = (BEB[cfg.bebs[i]] || {})[b]; if (c) mods.push(rot(c, b)); else obs.push("Bebida " + (i + 1) + ": " + b); });
  return { mods, obs };
}
const norm = s => String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const SALSAS = [[/honey/, /honey/], [/street/, /street/], [/chipotle/, /chipotle/], [/chick/, /chick/], [/bbq/, /bbq/], [/cheddar/, /cheddar/], [/ranch|jalape/, /jalape/], [/alioli/, /alioli/]];
// Modificador de Toteat que corresponde a lo que eligió el cliente. Solo si el producto ofrece ese grupo y cuesta $0 (incluido en el plato).
function modificador(code, tipo, pick) {
  const grupos = DATA.grupos[code] || [], libre = g => (DATA.extras[g] || []).filter(x => x.price === 0);
  if (tipo === "side") {
    const rx = /mac/.test(norm(pick)) ? /mac/ : /papas/;
    for (const g of ["BA.060", "BA.040"]) if (grupos.includes(g)) { const m = libre(g).find(x => rx.test(norm(x.name))); if (m) return m; }
  } else if (tipo === "sauce") {
    const par = SALSAS.find(x => x[0].test(norm(pick)));
    if (par && grupos.includes("BA.070")) return libre("BA.070").find(x => par[1].test(norm(x.name))) || null;
  } else if (tipo === "auto" && grupos.includes("BA.300")) return libre("BA.300")[0] || null;
  return null;
}
const json = (code, obj) => ({ statusCode: code, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, body: JSON.stringify(obj) });
// Bebidas: en la carta es un solo producto con selector; en Toteat cada bebida tiene su código.
const BEBIDAS = {
  "drink-350": [[/con gas/i, "850"], [/agua/i, "1400"], [/zero/i, "1310"], [/coca/i, "1300"], [/sprite/i, "1330"], [/fanta/i, "1320"], [/durazno/i, "JD1"]],
  "drink-225": [[/zero/i, "L021"], [/coca/i, "L02"], [/sprite/i, "L023"], [/fanta/i, "L022"]],
  // Bebida Mini: Sprite Zero y Fanta Zero aún no tienen código en Toteat (van como observación)
  "drink-mini": [[/coca.*zero|zero.*coca/i, "L021"], [/coca/i, "L02"], [/sprite(?!.*zero)/i, "L023"], [/fanta(?!.*zero)/i, "L022"]]
};
const codigoBebida = (id, name) => { const t = BEBIDAS[id]; if (!t) return null; const m = t.find(x => x[0].test(String(name))); return m ? m[1] : null; };
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);
const ahora = () => { // hora de Chile, formato 2026-10-12T17:30:00
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + ":" + p.second;
};

export async function crearPedidoToteat(b, e) {
  const falta = ["TOTEAT_BASE_URL", "TOTEAT_XIR", "TOTEAT_XIL", "TOTEAT_XIU", "TOTEAT_TOKEN"].filter(k => !e[k]);
  if (falta.length) return json(500, { ok: false, error: "Faltan variables en Netlify: " + falta.join(", ") });

  // validación del pedido
  const L = Array.isArray(b.lineas) ? b.lineas : [];
  if (!L.length || L.length > 40) return json(400, { ok: false, error: "Pedido vacío o demasiado grande." });
  const principales = [], extrasQ = [], sinCodigo = [], extrasDe = {}, vistos = {};
  for (const l of L) {
    const qty = Number(l.qty), price = Number(l.price);
    if (!Number.isInteger(qty) || qty < 1 || qty > 20 || !Number.isFinite(price) || price < 0 || price > 200000) return json(400, { ok: false, error: "Línea inválida: " + clean(l.name, 40) });
    const id = clean(l.id, 60), pick = clean(l.pick, 60), tipo = l.pickKind === "side" ? "side" : (l.pickKind === "sauce" ? "sauce" : "");
    const code = (typeof CODIGOS[id] === "object" ? CODIGOS[id][String(price)] : CODIGOS[id]) || codigoBebida(id, l.name) || "TOTEATDVYERROR";
    const nombre = clean(l.name, 260) + (code === "TOTEATDVYERROR" ? " [SIN CODIGO]" : "");
    if (MODIF.has(id) && code !== "TOTEATDVYERROR") {
      const para = clean(l.para, 60).toUpperCase(), pid = l.paraId || "", nom = nombre.replace(/ · para .*$/i, "");
      if (para && pid) { (extrasDe[pid] = extrasDe[pid] || []).push(id === "e-smash" ? "DOBLE CARNE + DOBLE CHEDDAR" : nom.toUpperCase()); }
      const pc = ""; // los extras van debajo de su burger; solo dicen "PARA <burger>" si hay dos burgers iguales (se completa más abajo)
      if (id === "e-smash" && CODIGOS["e-cheddar"]) { // "Hazla doble" siempre lleva queso cheddar (doble burger + doble queso; el queso va incluido, $0)
        extrasQ.push({ productCode: code, quantity: qty, name: "Doble carne", price, comment: pc, pid, para });
        extrasQ.push({ productCode: CODIGOS["e-cheddar"], quantity: qty, name: "Doble cheddar", price: 0, comment: pc, pid, para });
      } else extrasQ.push({ productCode: code, quantity: qty, name: nom, price, comment: pc, pid, para });
      continue;
    }
    const base = { productCode: code, quantity: qty, name: nombre, price, comment: code === "TOTEATDVYERROR" ? nombre : "" }, mods = [];
    const cb = modsCombo(id, l.bundle, qty);
    if (cb) { mods.push(...cb.mods); if (cb.obs.length) base.comment = cb.obs.join(" | "); }
    const m = DATA.grupos[code] ? (tipo ? modificador(code, tipo, pick) : (AUTO[id] ? modificador(code, "auto") : null)) : null;
    if (m) mods.push({ productCode: m.code, quantity: qty, name: m.name, price: 0, comment: "" });
    else if (tipo) base.comment = (tipo === "side" ? "con " : "salsa ") + pick; // sin modificador en Toteat: va como observación
    if (Array.isArray(l.sin) && l.sin.length) base.comment = (base.comment ? base.comment + " | " : "") + l.sin.slice(0, 8).map(x => "SIN " + clean(x, 30).toUpperCase()).join(", "); // ingredientes quitados: salen en la comanda
    if (/plancha/i.test(String(l.name))) base.comment = (base.comment ? base.comment + " | " : "") + "POLLO A LA PLANCHA"; // el pollo apanado es el estándar
    if (code === "TOTEATDVYERROR") sinCodigo.push(clean(l.name, 60));
    principales.push({ id, base, mods, ofreceExtras: (DATA.grupos[code] || []).includes("BA.010"), plano: clean(l.name, 260) });
  }
  // los extras van justo después del último plato que los acepta (Toteat los asocia al producto anterior)
  let destino = -1; principales.forEach((p, k) => { if (p.ofreceExtras) destino = k; });
  principales.forEach(p => { vistos[p.id] = (vistos[p.id] || 0) + 1; });
  principales.forEach(p => { const x = extrasDe[p.id]; if (x && vistos[p.id] === 1) p.base.comment = (p.base.comment ? p.base.comment + " | " : "") + "EXTRAS: " + x.join(", "); }); // la burger dice qué extras lleva (solo si no hay dos iguales)
  extrasQ.forEach(x => { if (x.para && vistos[x.pid] > 1) x.comment = "PARA " + x.para; });
  // cada burger lleva sus extras justo debajo; los que no son de ninguna burger (salsas, papas, etc.) van al final como antes
  const propios = {}, resto = [];
  extrasQ.forEach(x => { const i = principales.findIndex(p => p.id === x.pid && p.ofreceExtras); if (i >= 0) (propios[i] = propios[i] || []).push(x); else resto.push(x); });
  extrasQ.forEach(x => { delete x.pid; delete x.para; });
  const lineas = [], lineasPlano = [];
  principales.forEach((p, k) => { lineas.push(p.base, ...p.mods, ...(propios[k] || [])); if (k === destino) lineas.push(...resto); lineasPlano.push({ ...p.base, comment: p.plano }, ...(propios[k] || [])); });
  if (destino < 0) lineas.push(...resto);
  lineasPlano.push(...resto);
  const delivery = b.tipo === "delivery";
  const fee = delivery ? Number(b.fee) || 0 : 0;
  if (fee < 0 || fee > 20000) return json(400, { ok: false, error: "Delivery inválido." });
  if (fee > 0) { const f = { productCode: e.TOTEAT_DELIVERY_CODE || "TOTEATDVYCOST", quantity: 1, name: "Costo Delivery", price: fee, comment: "" }; lineas.push(f); lineasPlano.push(f); }

  const ref = String(Date.now());
  const c = b.cliente || {};
  const total = lineas.reduce((a, l) => a + l.quantity * l.price, 0);
  const comentario = [
    b.prueba ? "*** PRUEBA - NO PREPARAR ***" : "", "Pedido web SF" + (b.numero ? " #" + clean(b.numero, 10) : ref), c.telefono ? "Tel: +" + String(c.telefono).replace(/\D/g, "") : "", delivery ? "DELIVERY" : "RETIRO EN LOCAL",
    delivery ? "Direccion: " + clean(c.direccion, 160) + (c.detalle ? ", " + clean(c.detalle, 80) : "") : "",
    delivery && Number.isFinite(c.lat) && Number.isFinite(c.lon) ? "Mapa: https://www.google.com/maps?q=" + c.lat.toFixed(6) + "," + c.lon.toFixed(6) : "",
    c.nota ? "Nota: " + clean(c.nota, 200) : "", "Pago: " + (b.pagoTxt ? clean(b.pagoTxt, 60) : "transferencia pendiente")
  ].filter(Boolean).join(" | ").slice(0, 900);

  const hora = ahora();
  const r2 = n => Math.round(n * 100) / 100;
  const aT = arr => arr.map((l, i) => { // formato de línea según la documentación de Toteat (IVA 19% incluido en el precio)
    const despues = l.price * l.quantity, antes = r2(despues / 1.19);
    return { lineNumber: i + 1, quantity: l.quantity, comment: l.comment || "", amountBeforeTax: antes, tax: [{ name: "IVA", value: r2(despues - antes) }], amountAfterTax: despues, productCode: l.productCode, productName: l.name.replace(/ \[SIN CODIGO\]$/, ""), category: "Carta web", discount: 0 };
  });
  const lineasT = aT(lineas), lineasPlanoT = aT(lineasPlano);
  const payType = Number(String(e.TOTEAT_PAYTYPE_TRANSFER || "").trim()) || 0;   // código de "Transferencia" en Toteat (variable de Netlify)
  const pago = [{ id: Number(ref), ref: Number(ref.slice(-6)), amount: total, amountPaid: total, tip: 0, commission: [], paymentType: payType || 9001, operationDate: hora, discount: [], pending: !(b.pagado && payType) }];   // pedido ya pagado (tarjeta o transferencia aprobada): llega con el medio de pago puesto y se puede cerrar
  const cliente = { name: clean(c.nombre, 80) || "Cliente web" };
  const tel = Number(String(c.telefono || "").replace(/\D/g, ""));
  if (tel > 0 && tel < 1e13) cliente.phoneNumber = tel;
  if (delivery) cliente.delivery = { address: clean(c.direccion, 160) + (c.detalle ? ", " + clean(c.detalle, 80) : ""), city: "Iquique", country: "Chile" };
  const armar = (pagos, refv, lt = lineasT) => ({
    restaurantId: Number(e.TOTEAT_XIR), localNumber: Number(e.TOTEAT_XIL), orderId: 0, orderReference: refv,
    status: String(e.TOTEAT_STATUS||"").trim() || "preparing",   /* new = espera confirmación en Toteat; preparing = entra a cocina */ type: delivery ? "delivery" : "takeaway", channel: "webstore", vendorName: "Street Flags Carta Web",
    comment: comentario,
    document: { deliveryDate: hora, comment: comentario, payments: pagos, line: lt, customer: cliente, dispatcher: {} },
    operationDate: hora, modifiedDate: hora
  });
  const payload = armar(pago, ref);
  if (b.simular) return json(200, { ok: true, simulacion: true, ref, payload, sinCodigo });

  const V = { xir: String(e.TOTEAT_XIR).trim(), xil: String(e.TOTEAT_XIL).trim(), xiu: String(e.TOTEAT_XIU).trim(), tok: String(e.TOTEAT_TOKEN).trim() };
  const diag = { xir: V.xir, xil: V.xil, xiu: V.xiu, largoToken: V.tok.length, host: e.TOTEAT_BASE_URL.replace(/^https?:\/\//, "").split("/")[0] };
  const base = e.TOTEAT_BASE_URL.trim().replace(/\/+$/, "");
  const mk = (detail) => base + "/orders?" + new URLSearchParams(Object.assign({ xir: V.xir, xil: V.xil, xiu: V.xiu, xapitoken: V.tok }, detail ? { orderDetail: "true" } : {}));
  const variantes = [
    ["con-pago-pendiente", mk(true), payload],
    ["sin-pago", mk(true), armar([], ref)],
    ["ref-numerico-sin-pago", mk(false), armar([], Number(ref))],
    ["sin-modificadores", mk(true), armar(pago, ref, lineasPlanoT)]
  ];
  const intentos = []; let lentoFlag = false, limite = false;
  for (let n = 0; n < variantes.length; n++) {
    const [nombre, url, body] = variantes[n];
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
    try {
      if (n) await new Promise(r => setTimeout(r, 1050)); // límite de Toteat: 1 pedido por segundo
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(body), signal: ctl.signal });
      const raw = await r.text(); let j; try { j = JSON.parse(raw); } catch (_) { j = { raw: raw.slice(0, 300) }; }
      const ok = r.ok && j.ok !== false;
      console.log("pedido", ref, nombre, r.status, ok ? "OK" : JSON.stringify(j).slice(0, 300));
      if (ok) return json(200, { ok: true, ref, variante: nombre, status: r.status, toteat: j, sinCodigo });
      const txt = typeof j.msg === "string" ? j.msg : ((j.msg && j.msg.texto) || j.raw || "");
      intentos.push(nombre + " [HTTP " + r.status + "]: " + String(txt || JSON.stringify(j) || "sin detalle").slice(0, 160) + " / " + String((j.errors && j.errors[0]) || "").slice(0, 60));
      if (r.status === 429){ limite = true; break; }   // Toteat limita las solicitudes: no probar otra variante, esperar y reintentar
      if (j && j.msg && /authoriz/i.test(String(j.msg.texto))) break; // credenciales mal: no sirve reintentar
    } catch (err) {
      const lento = err && err.name === "AbortError";
      intentos.push(nombre + ": " + (lento ? "sin respuesta a tiempo" : "sin conexión"));
      if (lento) { lentoFlag = true; break; }   // Toteat pudo haber recibido el pedido: no se prueba otra variante (evita duplicados)
    } finally { clearTimeout(t); }
  }
  if (limite) intentos.push("Toteat pidió esperar un momento. Espera 1 minuto y reintenta.");
  return json(lentoFlag ? 504 : (limite ? 429 : 502), { ok: false, lento: lentoFlag, ref, toteat: { intentos } });
}
