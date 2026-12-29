// Consulta del registro de acciones: qué se hizo, quién lo pidió y con qué resultado comprobado.
import { config } from "../config.js";
import { ultimas } from "../registro.js";

const ORIGEN = { boton: "botón", ia: "voz o chat", aprobacion: "aprobación en pantalla", rutina: "rutina" };
const hora = (ts) =>
  new Intl.DateTimeFormat("es-CO", { timeZone: config.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ts));

export const historialTools = [
  {
    politica: "lectura",
    definition: {
      name: "historial_acciones",
      description:
        "Registro de lo que se ha hecho con Jarvis y en la casa: cuándo, desde dónde se pidió (botón, voz o chat, Telegram, aprobación en pantalla), qué acción, sobre qué y con qué resultado (hecha, sin_confirmar, pendiente, rechazada, error, cancelada, vencida). Úsala para '¿quién apagó la luz del pasillo?', '¿qué se hizo hoy?', '¿sí se envió el correo?'. No inventes nada que no esté aquí.",
      input_schema: {
        type: "object",
        properties: {
          desde: { type: "string", description: "Solo lo ocurrido desde esta fecha y hora (ISO 8601 con zona horaria). Opcional." },
          solo_casa: { type: "boolean", description: "true = solo las acciones sobre aparatos de la casa" },
          limite: { type: "number", description: "Cuántas traer, de la más reciente a la más antigua (por defecto 20, máximo 50)" },
        },
        required: [],
      },
    },
    async execute({ desde, solo_casa, limite }) {
      const t = desde ? Date.parse(desde) : 0;
      const filas = ultimas({ limite: Math.min(50, Number(limite) || 20), desde: Number.isFinite(t) ? t : 0, prefijo: solo_casa ? "casa." : "" });
      if (!filas.length) return "No hay acciones registradas con ese filtro.";
      return JSON.stringify(
        filas.map((f) => ({
          cuando: hora(f.ts),
          desde: `${ORIGEN[f.origen] || f.origen}${f.canal ? ` (${f.canal})` : ""}`,
          accion: f.accion,
          sobre: f.objetivo || undefined,
          resultado: f.resultado,
          detalle: Array.isArray(f.detalle) ? f.detalle.map((d) => `${d.nombre}: ${d.resultado}`).join("; ") : f.detalle?.motivo,
        })),
      );
    },
  },
];
