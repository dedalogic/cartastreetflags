// Horario de pedidos online (hora de Chile): abre 12:00, cierra 23:45 todos los días.
// Pausa manual: máximo 25 minutos por día, solo dentro del horario. El tiempo corre mientras está pausado.
export const TZ = "America/Santiago", ABRE = 12 * 60, CIERRA = 23 * 60 + 45, PAUSA_MS = 25 * 60000;
// Excepciones por fecha (feriados, cierres especiales): EXC["AAAA-MM-DD"] = { abre, cierra } en minutos.
const EXC = {
  "2026-12-24": { cierra: 16 * 60 + 30 },
  "2026-12-25": { abre: 18 * 60 + 30 },
};
const hh = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const reglas = dia => ({ abre: ABRE, cierra: CIERRA, ...(EXC[dia] || {}) });
function diaSig(dia) { const [y, m, d] = dia.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); }

export function chile(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(now)).map(x => [x.type, x.value]));
  return { dia: p.year + "-" + p.month + "-" + p.day, min: (+p.hour) * 60 + (+p.minute) };
}

// Pausa de hoy ya asentada: si venció (30 min) se da por terminada.
function pausaHoy(est, now) {
  const c = chile(now), q = est && est.pausa && est.pausa.dia === c.dia ? est.pausa : null;
  const p = { dia: c.dia, usado: q ? Math.max(0, +q.usado || 0) : 0, desde: q && q.desde ? +q.desde : null };
  if (p.desde && p.usado + Math.max(0, now - p.desde) >= PAUSA_MS) { p.usado = PAUSA_MS; p.desde = null; }
  return p;
}

export function servicio(est, now = Date.now()) {
  const c = chile(now), r = reglas(c.dia), sig = reglas(diaSig(c.dia)), enHorario = c.min >= r.abre && c.min < r.cierra, p = pausaHoy(est, now);
  const usado = p.usado + (p.desde ? Math.max(0, now - p.desde) : 0), resta = Math.max(0, PAUSA_MS - usado);
  const pausado = !!p.desde && enHorario;
  return { abierto: enHorario && !pausado, enHorario, pausado, pausaResta: resta, pausaFin: pausado ? now + resta : 0, pausaAgotada: resta <= 0, abre: hh(r.abre), cierra: hh(r.cierra), hoyAbre: c.min < r.abre, abreManana: hh(sig.abre) };
}

// Enciende o apaga la pausa. Devuelve { ok, pausa } para guardar en el estado, o { error }.
export function cambiarPausa(est, on, now = Date.now()) {
  const s = servicio(est, now), p = pausaHoy(est, now);
  if (on) {
    if (!s.enHorario) return { error: "Los pedidos ya están cerrados por horario." };
    if (s.pausado) return { ok: true, pausa: p, servicio: s };
    if (s.pausaAgotada) return { error: "Ya usaste los 25 minutos de pausa de hoy." };
    p.desde = now;
  } else if (p.desde) { p.usado = Math.min(PAUSA_MS, p.usado + Math.max(0, now - p.desde)); p.desde = null; }
  const e2 = { ...(est || {}), pausa: p };
  return { ok: true, pausa: p, servicio: servicio(e2, now) };
}

export function mensajeCierre(s) {
  if (s.pausado) return "Pausa breve de pedidos. Volvemos pronto.";
  return s.hoyAbre ? "Pedidos cerrados. Abrimos a las " + s.abre + " (hora de Chile)." : "Pedidos cerrados por hoy. Abrimos mañana a las " + s.abreManana + " (hora de Chile).";
}
