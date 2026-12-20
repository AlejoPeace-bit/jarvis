// Avisos por iniciativa propia: antes de cada cita del calendario Jarvis avisa al celular ("en 30 minutos: visita de obra"),
// con el lugar y, si la cita es fuera de la oficina, la probabilidad de lluvia a esa hora.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { horaLocal, tzOffset, todayISO, fechaLocal } from "./tools/time.js";

const FILE = path.join(config.dataDir, "avisos.json");
const DEFECTO = { activo: true, minutos: 30, lluvia: true, avisados: {} };
const AFUERA = /visita|obra|recorrido|inspecci|terreno|lote|cubierta|impermeab|entrega|medici|levantamiento/i;

export function leerAvisos() {
  try {
    return { ...DEFECTO, ...(fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {}) };
  } catch {
    return { ...DEFECTO };
  }
}
function guardar(c) {
  fs.writeFileSync(FILE, JSON.stringify(c, null, 2));
}
export function configurarAvisos({ activo, minutos, lluvia }) {
  const c = leerAvisos();
  if (typeof activo === "boolean") c.activo = activo;
  if (typeof lluvia === "boolean") c.lluvia = lluvia;
  if (Number.isFinite(minutos)) c.minutos = Math.min(180, Math.max(5, Math.round(minutos)));
  guardar(c);
  return c;
}

/** Texto del aviso de una cita. `lluvia` es la probabilidad (0-100) a esa hora, si se conoce. */
export function textoAviso(ev, faltan, lluvia) {
  const cuando = faltan >= 60 ? `${Math.floor(faltan / 60)} h${faltan % 60 ? ` ${faltan % 60} min` : ""}` : `${faltan} min`;
  let t = `📅 En ${cuando}: ${ev.titulo} (${horaLocal(ev.inicio)})`;
  if (ev.lugar) t += `\n📍 ${ev.lugar}`;
  if (Number.isFinite(lluvia) && lluvia >= 50) t += `\n🌧 Probabilidad de lluvia a esa hora: ${lluvia}%. Lleva con qué cubrirte.`;
  return t;
}

/**
 * Revisa las citas de hoy y avisa las que están por empezar. Cada cita se avisa una sola vez.
 * deps: eventos() → [{id,titulo,inicio(ms),lugar}], lluviaPorHora() → {"YYYY-MM-DDTHH": %}, notificar(texto)
 */
export async function tickAvisos(ahora = Date.now(), deps = {}) {
  const c = leerAvisos();
  if (!c.activo || !deps.eventos || !deps.notificar) return [];
  const eventos = await deps.eventos();
  const pendientes = eventos.filter((e) => {
    const falta = e.inicio - ahora;
    return falta > 0 && falta <= c.minutos * 60_000 && !c.avisados[`${e.id}:${e.inicio}`];
  });
  // limpieza: se olvidan los avisos de hace más de dos días
  for (const [k, t] of Object.entries(c.avisados)) if (ahora - t > 2 * 86_400_000) delete c.avisados[k];
  if (!pendientes.length) return [];
  for (const e of pendientes) c.avisados[`${e.id}:${e.inicio}`] = ahora;
  guardar(c); // primero se marca, luego se avisa: nunca dos veces la misma cita

  let horas = null;
  if (c.lluvia && deps.lluviaPorHora && pendientes.some((e) => e.lugar || AFUERA.test(e.titulo))) {
    horas = await deps.lluviaPorHora().catch(() => null);
  }
  const enviados = [];
  for (const e of pendientes) {
    const clave = `${fechaLocal(e.inicio)}T${horaLocal(e.inicio).slice(0, 2)}`;
    const lluvia = horas && (e.lugar || AFUERA.test(e.titulo)) ? horas[clave] : undefined;
    const texto = textoAviso(e, Math.max(1, Math.round((e.inicio - ahora) / 60_000)), lluvia);
    try {
      await deps.notificar(texto, e);
      enviados.push(texto);
    } catch (err) {
      console.warn("[avisos] no se pudo avisar:", err?.message || err);
    }
  }
  return enviados;
}

/** Citas con hora de hoy (las de día completo no se avisan). Se consulta el calendario como mucho cada 5 minutos. */
let cacheEventos = { at: 0, data: [] };
export async function eventosDeHoy(calendarApi) {
  if (Date.now() - cacheEventos.at < 5 * 60_000) return cacheEventos.data;
  const dia = todayISO();
  const off = tzOffset();
  const res = await calendarApi().events.list({
    calendarId: "primary",
    timeMin: new Date(`${dia}T00:00:00${off}`).toISOString(),
    timeMax: new Date(Date.parse(`${dia}T23:59:59${off}`) + 4 * 3600_000).toISOString(), // incluye la madrugada siguiente
    singleEvents: true, orderBy: "startTime", maxResults: 30,
  });
  const data = (res.data.items || [])
    .filter((e) => e.start?.dateTime && e.status !== "cancelled")
    .map((e) => ({ id: e.id, titulo: e.summary || "(sin título)", inicio: Date.parse(e.start.dateTime), lugar: e.location || "" }));
  cacheEventos = { at: Date.now(), data };
  return data;
}

export const avisosTools = [
  {
    definition: {
      name: "avisos_agenda",
      description:
        "Avisos automáticos antes de cada cita del calendario (llegan al celular por Telegram, con el lugar y la probabilidad de lluvia si la cita es por fuera). Acciones: ver (cómo están configurados), configurar (activo true/false, minutos_antes entre 5 y 180, lluvia true/false). Úsala para \"avísame una hora antes de cada reunión\", \"deja de avisarme las citas\", \"¿me estás avisando las reuniones?\".",
      input_schema: {
        type: "object",
        properties: {
          accion: { type: "string", enum: ["ver", "configurar"] },
          activo: { type: "boolean" },
          minutos_antes: { type: "number" },
          lluvia: { type: "boolean", description: "Incluir la probabilidad de lluvia en las citas por fuera" },
        },
        required: ["accion"],
      },
    },
    async execute({ accion, activo, minutos_antes, lluvia }) {
      const c = accion === "configurar" ? configurarAvisos({ activo, minutos: minutos_antes, lluvia }) : leerAvisos();
      return c.activo
        ? `Avisos de agenda activos: ${c.minutos} minutos antes de cada cita${c.lluvia ? ", con aviso de lluvia en las citas por fuera" : ""}.`
        : "Avisos de agenda desactivados.";
    },
  },
];
