import { config } from "../config.js";

export function nowText() {
  const now = new Date();
  const fecha = new Intl.DateTimeFormat("es-CO", {
    timeZone: config.timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);
  const hora = new Intl.DateTimeFormat("es-CO", {
    timeZone: config.timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
  return `${fecha}, ${hora} (${config.timezone})`;
}

/** Fecha ISO local (YYYY-MM-DD) en la zona horaria configurada. */
export function todayISO() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: config.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export const timeTools = [
  {
    definition: {
      name: "hora_actual",
      description: "Devuelve la fecha y hora actual en la zona horaria del usuario. Úsala si necesitas confirmar qué día es hoy antes de calcular fechas.",
      input_schema: { type: "object", properties: {}, required: [] },
    },
    async execute() {
      return `Ahora es ${nowText()}. Fecha ISO de hoy: ${todayISO()}.`;
    },
  },
];

// ---------- Ayudas de fecha para recordatorios ----------
function partes(ms, tz = config.timezone) {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(new Date(ms));
  const get = (t) => p.find((x) => x.type === t).value;
  return { fecha: `${get("year")}-${get("month")}-${get("day")}`, hora: `${get("hour")}:${get("minute")}`, dia: get("weekday") };
}
/** Desfase de la zona horaria en ese instante, ej. "-05:00". */
export function tzOffset(ms = Date.now(), tz = config.timezone) {
  const v = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
    .formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value.replace("GMT", "");
  return v || "+00:00";
}
/** "YYYY-MM-DD" local de un instante. */
export const fechaLocal = (ms, tz = config.timezone) => partes(ms, tz).fecha;
/** "HH:MM" local de un instante. */
export const horaLocal = (ms, tz = config.timezone) => partes(ms, tz).hora;
/** Texto corto para leer: "hoy a las 17:00", "mañana a las 06:30", "lun 21 dic, 09:00". */
export function cuandoTexto(ms, ahora = Date.now(), tz = config.timezone) {
  const a = partes(ms, tz), h = partes(ahora, tz), m = partes(ahora + 86_400_000, tz);
  if (a.fecha === h.fecha) return `hoy a las ${a.hora}`;
  if (a.fecha === m.fecha) return `mañana a las ${a.hora}`;
  const f = new Intl.DateTimeFormat("es-CO", { timeZone: tz, weekday: "short", day: "numeric", month: "short" }).format(new Date(ms));
  return `${f}, ${a.hora}`;
}
/**
 * Próximo instante (ms) en que el reloj local marca hhmm, estrictamente después de `desde`.
 * Con laborales: true se salta sábados y domingos.
 */
export function proximaHora(hhmm, { desde = Date.now(), laborales = false, tz = config.timezone } = {}) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error("Hora inválida (usa HH:MM).");
  const hh = m[1].padStart(2, "0"), mm = m[2];
  for (let i = 0; i < 9; i++) {
    const ref = desde + i * 86_400_000;
    const { fecha } = partes(ref, tz);
    const t = Date.parse(`${fecha}T${hh}:${mm}:00${tzOffset(ref, tz)}`);
    if (t <= desde) continue;
    if (laborales && ["Sat", "Sun"].includes(partes(t, tz).dia)) continue;
    return t;
  }
  throw new Error("No se pudo calcular la próxima hora.");
}
