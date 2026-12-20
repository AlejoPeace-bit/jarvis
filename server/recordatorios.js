// Recordatorios y resumen de la mañana. Se guardan en DATA_DIR/recordatorios.json; un reloj en el servidor
// los dispara: al celular por Telegram y/o al panel de la casa (que suena y lo dice en voz alta).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.js";
import { cuandoTexto, horaLocal, proximaHora } from "./tools/time.js";
import { telegramListo } from "./telegram.js";

const FILE = path.join(config.dataDir, "recordatorios.json");
const DIA = 86_400_000;
const VISIBLE_TRAS_SONAR = 10 * 60_000; // el panel puede ir unos segundos atrás: se le sigue mostrando 10 min

function leer() {
  try {
    return fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : [];
  } catch {
    return [];
  }
}
function guardar(items) {
  fs.writeFileSync(FILE, JSON.stringify(items, null, 2));
}
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
const activos = (items) => items.filter((r) => !r.hecho);

function siguiente(r, ahora) {
  if (r.repetir === "semanal") {
    let t = r.cuando;
    while (t <= ahora) t += 7 * DIA;
    return t;
  }
  return proximaHora(horaLocal(r.cuando), { desde: ahora, laborales: r.repetir === "laborales" });
}

export function crear({ texto, cuando, repetir = "", destino = "celular", tipo = "aviso" }) {
  const items = leer();
  if (activos(items).length >= 100) throw new Error("Hay demasiados recordatorios activos (máximo 100).");
  const r = { id: crypto.randomUUID().slice(0, 8), tipo, texto: String(texto || "").trim().slice(0, 300), cuando, repetir, destino, creado: Date.now() };
  items.push(r);
  guardar(items);
  return r;
}
export function listar({ soloPanel = false } = {}) {
  return activos(leer())
    .filter((r) => !soloPanel || (r.tipo === "aviso" && r.destino !== "celular"))
    .sort((a, b) => a.cuando - b.cuando);
}
export function cancelar(fragmento, { soloPanel = false } = {}) {
  const n = norm(fragmento);
  const items = leer();
  const quitar = new Set(
    listar({ soloPanel }).filter((r) => r.tipo === "aviso" && (!n || r.id === fragmento || norm(r.texto).includes(n))).map((r) => r.id),
  );
  guardar(items.filter((r) => !quitar.has(r.id)));
  return quitar.size;
}
/** Lo que el panel necesita para sonar a tiempo: los próximos y los que acaban de vencer. */
export function paraPanel(ahora = Date.now()) {
  return leer()
    .filter((r) => r.tipo === "aviso" && r.destino !== "celular")
    .filter((r) => !r.hecho || ahora - r.hecho < VISIBLE_TRAS_SONAR)
    .map((r) => ({ id: r.id, texto: r.texto, cuando: r.cuando, ultimo: r.ultimo || null, repetir: r.repetir || "" }))
    .sort((a, b) => a.cuando - b.cuando);
}

// ---------- Resumen de la mañana ----------
export function resumenActual() {
  return leer().find((r) => r.tipo === "resumen" && !r.hecho) || null;
}
export function programarResumen(hora, dias = "todos") {
  const cuando = proximaHora(hora, { laborales: dias === "laborales" });
  const items = leer().filter((r) => r.tipo !== "resumen");
  const r = { id: "resumen", tipo: "resumen", texto: "Resumen de la mañana", cuando, repetir: dias === "laborales" ? "laborales" : "diario", destino: "celular", creado: Date.now() };
  items.push(r);
  guardar(items);
  return r;
}
export function quitarResumen() {
  const items = leer();
  const sin = items.filter((r) => r.tipo !== "resumen");
  guardar(sin);
  return items.length !== sin.length;
}

// ---------- Reloj ----------
let corriendo = false;
/**
 * Dispara lo vencido. `notificar(texto)` lo manda al celular; `resumir()` devuelve el texto del resumen.
 * Primero se guarda el nuevo estado y después se avisa, para no repetir un aviso si algo falla a medias.
 */
export async function tick(ahora = Date.now(), { notificar, resumir } = {}) {
  if (corriendo) return [];
  corriendo = true;
  try {
    const items = leer();
    const vencidos = items.filter((r) => !r.hecho && r.cuando <= ahora);
    const limpio = items.filter((r) => !r.hecho || ahora - r.hecho < VISIBLE_TRAS_SONAR);
    if (!vencidos.length) {
      if (limpio.length !== items.length) guardar(limpio);
      return [];
    }
    const disparos = vencidos.map((r) => ({ ...r, atraso: ahora - r.cuando }));
    for (const r of vencidos) {
      r.ultimo = r.cuando;
      if (r.repetir) r.cuando = siguiente(r, ahora);
      else r.hecho = ahora;
    }
    guardar(limpio);

    for (const d of disparos) {
      // Uno repetitivo que quedó muy atrasado (servidor apagado) no se manda tarde: ya viene el siguiente
      if (d.repetir && d.atraso > 2 * 3600_000) continue;
      try {
        if (d.tipo === "resumen") {
          if (resumir && notificar) await notificar(await resumir());
        } else if (d.destino !== "panel" && notificar) {
          await notificar(`⏰ Recordatorio: ${d.texto}${d.atraso > 10 * 60_000 ? ` (era para ${cuandoTexto(d.cuando, ahora)})` : ""}`);
        }
      } catch (err) {
        console.warn("[recordatorios] no se pudo avisar:", err?.message || err);
      }
    }
    return disparos;
  } finally {
    corriendo = false;
  }
}

// ---------- Herramientas para el asistente ----------
const REPETIR = { diario: "todos los días", laborales: "de lunes a viernes", semanal: "cada semana" };
const describir = (r) => `${r.texto} — ${cuandoTexto(r.cuando)}${r.repetir ? `, ${REPETIR[r.repetir]}` : ""}${r.destino === "panel" ? " (solo en el panel)" : r.destino === "ambos" ? " (celular y panel)" : ""}`;

export const recordatorioTools = [
  {
    definition: {
      name: "recordatorio",
      description:
        "Recordatorios con fecha y hora (\"recuérdame a las 5 llamar al proveedor\", \"todos los lunes a las 8 recuérdame la nómina\"). Acciones: crear (texto + cuando en ISO 8601 con zona horaria; opcional repetir y destino), ver (lista los activos), cancelar (por parte del texto; sin texto cancela todos). Al llegar la hora avisa al celular por Telegram y/o suena en el panel de la casa. Para algo de pocos minutos en la cocina usa mejor 'temporizador'. Destino: 'celular' (por defecto para cosas personales o de trabajo), 'panel' (para toda la casa: \"recuérdenle a los niños…\"), 'ambos'.",
      input_schema: {
        type: "object",
        properties: {
          accion: { type: "string", enum: ["crear", "ver", "cancelar"] },
          texto: { type: "string", description: "Qué hay que recordar, en una frase corta que se pueda leer en voz alta. Para cancelar: parte del texto." },
          cuando: { type: "string", description: "Fecha y hora ISO 8601 con zona horaria, ej. 2026-12-21T17:00:00-05:00. Si repite, la primera vez." },
          repetir: { type: "string", enum: ["no", "diario", "laborales", "semanal"] },
          destino: { type: "string", enum: ["celular", "panel", "ambos"] },
        },
        required: ["accion"],
      },
    },
    async execute({ accion, texto, cuando, repetir, destino }, ctx = {}) {
      const soloPanel = ctx.role === "panel";
      const refrescar = { tipo: "refrescar", que: "recordatorios" };
      if (accion === "crear") {
        if (!texto || !String(texto).trim()) return "ERROR: falta qué hay que recordar.";
        const t = Date.parse(cuando || "");
        if (!Number.isFinite(t)) return "ERROR: falta la fecha y hora (cuando) en formato ISO 8601 con zona horaria.";
        if (t < Date.now() - 60_000) return "ERROR: esa hora ya pasó. Confirma la fecha con el usuario.";
        if (t > Date.now() + 366 * DIA) return "ERROR: máximo a un año.";
        let dest = ["celular", "panel", "ambos"].includes(destino) ? destino : soloPanel ? "ambos" : "celular";
        let nota = "";
        if (!telegramListo() && dest !== "panel") {
          dest = "panel";
          nota = " Telegram aún no está conectado, así que sonará solo en el panel de la casa.";
        }
        const r = crear({ texto, cuando: t, repetir: REPETIR[repetir] ? repetir : "", destino: dest });
        return { texto: `Recordatorio creado: ${describir(r)}.${nota}`, media: refrescar };
      }
      if (accion === "cancelar") {
        const q = cancelar(texto, { soloPanel });
        return { texto: q ? `Cancelé ${q} recordatorio${q > 1 ? "s" : ""}.` : "No encontré ningún recordatorio con ese texto.", media: refrescar };
      }
      const lista = listar({ soloPanel }).filter((r) => r.tipo === "aviso");
      if (!lista.length) return "No hay recordatorios pendientes.";
      return lista.map(describir).join("\n");
    },
  },
  {
    definition: {
      name: "resumen_diario",
      description:
        "Programa el resumen de la mañana: a la hora indicada Jarvis manda por Telegram la agenda del día, el clima, los correos importantes y los recordatorios. Acciones: activar (hora HH:MM en 24 h; dias 'todos' o 'laborales'), desactivar, ver. Si el usuario pide el resumen AHORA, no uses esta herramienta: arma el resumen tú con agenda, clima, correo y recordatorios.",
      input_schema: {
        type: "object",
        properties: {
          accion: { type: "string", enum: ["activar", "desactivar", "ver"] },
          hora: { type: "string", description: "Hora local en 24 h, ej. 06:30" },
          dias: { type: "string", enum: ["todos", "laborales"] },
        },
        required: ["accion"],
      },
    },
    async execute({ accion, hora, dias }) {
      if (accion === "activar") {
        if (!telegramListo()) return "ERROR: el resumen llega por Telegram y todavía no está conectado (faltan TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID en el servidor).";
        if (!hora) return "ERROR: falta la hora (HH:MM).";
        const r = programarResumen(hora, dias === "laborales" ? "laborales" : "todos");
        return `Listo: resumen de la mañana a las ${horaLocal(r.cuando)}, ${REPETIR[r.repetir]}. El próximo llega ${cuandoTexto(r.cuando)}.`;
      }
      if (accion === "desactivar") return quitarResumen() ? "Resumen de la mañana desactivado." : "No había resumen programado.";
      const r = resumenActual();
      return r ? `Resumen programado a las ${horaLocal(r.cuando)}, ${REPETIR[r.repetir]}. El próximo llega ${cuandoTexto(r.cuando)}.` : "No hay resumen de la mañana programado.";
    },
  },
];

export const PROMPT_RESUMEN =
  "Prepara mi resumen de la mañana para leerlo en Telegram. Consulta la agenda de hoy, el clima, los correos importantes sin leer de las últimas 24 horas (ignora publicidad y boletines), los recordatorios de hoy y, si tienes el tablero de cotizaciones, cuántas debes y cuántas enviadas siguen sin respuesta. Escribe un saludo corto y luego cada tema en una o dos líneas; si un tema no tiene novedades dilo en pocas palabras. Máximo doce líneas. No hagas preguntas ni ofrezcas nada al final.";
