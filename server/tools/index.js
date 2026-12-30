// Registro de herramientas: arma la lista según lo que esté configurado y el rol de quien pregunta
import { timeTools } from "./time.js";
import { memoryTools } from "./memoria.js";
import { calendarTools } from "./calendar.js";
import { gmailTools } from "./gmail.js";
import { n8nTools } from "./n8n.js";
import { homeAssistantTools } from "./homeassistant.js";
import { mediaTools } from "./media.js";
import { listaTools } from "./lista.js";
import { temporizadorTools } from "./temporizador.js";
import { climaTools } from "./clima.js";
import { finanzasTools } from "./finanzas.js";
import { recordatorioTools } from "../recordatorios.js";
import { avisosTools } from "../avisos.js";
import { bitacoraTools } from "./bitacora.js";
import { cotizacionesTools } from "./cotizaciones.js";
import { historialTools } from "./historial.js";
import { anotar } from "../registro.js";
import { isConfigured as googleConfigured, isConnected as googleConnected } from "../google.js";

/**
 * Roles:
 *  - admin: la clave principal (celular / computador de Alejandro). Todo.
 *  - panel: la clave de la tablet de la cocina. Es una pantalla compartida y expuesta, así que
 *    NO tiene correo, NO borra eventos y NO toca la memoria permanente. De n8n solo ve el registro de gastos y los flujos con "panel": true.
 */
const PANEL_ALLOWED = new Set([
  "hora_actual", "clima", "consultar_agenda", "crear_evento",
  "lista_mercado", "temporizador", "recordatorio", "gasto_del_mes",
  "casa_estado", "casa_controlar",
  "poner_video", "poner_podcast", "controlar_reproductor",
  "ejecutar_flujo",
]);

// Lo que solo consulta o solo cambia lo que suena en la pantalla no se anota en el registro de acciones.
// Las herramientas con politica "propia" pasan por la puerta de autorización, que las anota con su resultado.
const SIN_REGISTRO = new Set(["hora_actual", "clima", "consultar_agenda", "buscar_correos", "leer_correo", "gasto_del_mes", "poner_video", "poner_podcast", "controlar_reproductor"]);
const SOLO_CONSULTA = new Set(["ver", "consultar", "obras", "resumen"]);
const seAnota = (tool, input) => !tool.politica && !SIN_REGISTRO.has(tool.definition.name) && !SOLO_CONSULTA.has(input?.accion);

export function buildToolset(role = "admin", { canal = "", images = [], sesion = "" } = {}) {
  let tools = [...timeTools, ...climaTools, ...memoryTools, ...listaTools, ...temporizadorTools, ...recordatorioTools, ...historialTools];
  const google = googleConfigured() && googleConnected();
  if (google) tools.push(...calendarTools, ...gmailTools, ...finanzasTools(), ...avisosTools);
  tools.push(...n8nTools(role), ...homeAssistantTools(), ...mediaTools(), ...bitacoraTools(), ...cotizacionesTools());
  if (role === "panel") tools = tools.filter((t) => PANEL_ALLOWED.has(t.definition.name));

  const byName = new Map(tools.map((t) => [t.definition.name, t]));
  return {
    role,
    canal,
    definitions: tools.map((t) => t.definition),
    names: [...byName.keys()],
    status: {
      google,
      n8n: tools.some((t) => t.definition.name === "ejecutar_flujo"),
      homeAssistant: tools.some((t) => t.definition.name === "casa_estado"),
      youtube: tools.some((t) => t.definition.name === "poner_video"),
      finanzas: tools.some((t) => t.definition.name === "gasto_del_mes"),
      bitacora: tools.some((t) => t.definition.name === "bitacora_obra"),
      cotizaciones: tools.some((t) => t.definition.name === "cotizaciones"),
    },
    /** ¿Esta llamada cambia algo (una luz, un evento, la lista) o solo consulta? Lo usa la pantalla para decir «Ejecutando». */
    efecto(name, input) {
      const tool = byName.get(name);
      return Boolean(tool) && (tool.politica === "propia" || seAnota(tool, input));
    },
    async execute(name, input) {
      const tool = byName.get(name);
      if (!tool) return { content: `ERROR: herramienta desconocida '${name}'.`, isError: true };
      const inicio = Date.now();
      const anota = (resultado) => {
        if (seAnota(tool, input)) anotar({ origen: "ia", rol: role, canal: canal || (role === "panel" ? "panel" : "app"), sesion, accion: `jarvis.${name}`, objetivo: typeof input?.accion === "string" ? input.accion : null, resultado, ms: Date.now() - inicio });
      };
      try {
        const out = await tool.execute(input || {}, { role, canal, images, sesion });
        anota("hecha");
        // Las herramientas con efecto en la app devuelven { texto, media }: el texto va a Claude y media a la app.
        // Las que quedan esperando a una persona devuelven { texto, aprobacion }: la tarjeta va a la pantalla.
        if (out && typeof out === "object" && (out.media || out.aprobacion)) {
          return { content: String(out.texto ?? ""), isError: false, media: out.media, aprobacion: out.aprobacion };
        }
        return { content: typeof out === "string" ? out : JSON.stringify(out), isError: false };
      } catch (err) {
        anota("error");
        const msg = err?.response?.data?.error?.message || err?.message || String(err);
        return { content: `ERROR al ejecutar ${name}: ${msg}`, isError: true };
      }
    },
  };
}
