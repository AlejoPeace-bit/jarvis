// El cerebro: bucle de tool use con Claude
import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import { sessionStore } from "./memory.js";
import { buildToolset } from "./tools/index.js";
import { buildSystemPrompt } from "./prompt.js";

const MAX_ITERATIONS = 8;

let defaultClient = null;
function getClient() {
  if (!config.anthropicApiKey) throw new Error("Falta ANTHROPIC_API_KEY en el servidor.");
  if (!defaultClient) defaultClient = new Anthropic({ apiKey: config.anthropicApiKey });
  return defaultClient;
}

const ACTION_LABELS = {
  consultar_agenda: "Agenda consultada",
  crear_evento: "Evento creado",
  eliminar_evento: "Evento eliminado",
  buscar_correos: "Correo revisado",
  leer_correo: "Correo leído",
  enviar_correo: "Correo enviado",
  ejecutar_flujo: "Automatización ejecutada",
  casa_estado: "Casa consultada",
  casa_controlar: "Casa controlada",
  recordatorio: "Recordatorio",
  bitacora_obra: "Bitácora de obra",
  cotizaciones: "Cotizaciones",
  avisos_agenda: "Avisos de agenda",
  resumen_diario: "Resumen de la mañana",
  recordar: "Guardado en memoria",
  olvidar: "Memoria actualizada",
  historial_acciones: "Historial consultado",
  hora_actual: "Hora consultada",
  clima: "Clima",
  lista_mercado: "Lista de mercado",
  temporizador: "Temporizador",
  gasto_del_mes: "Finanzas",
  poner_video: "Video",
  poner_podcast: "Podcast",
  controlar_reproductor: "Reproductor",
};

// Lo que Jarvis está haciendo en cada conversación mientras responde. La pantalla lo consulta para que el
// núcleo muestre «Procesando» o «Ejecutando» cuando de verdad ocurre, no por adivinanza.
const EN_CURSO = {
  casa_controlar: "Controlando la casa",
  casa_estado: "Consultando la casa",
  consultar_agenda: "Consultando la agenda",
  crear_evento: "Agendando",
  eliminar_evento: "Preparando el borrado",
  buscar_correos: "Revisando el correo",
  leer_correo: "Revisando el correo",
  enviar_correo: "Preparando el correo",
  ejecutar_flujo: "Ejecutando una automatización",
  lista_mercado: "Actualizando la lista",
  temporizador: "Ajustando el temporizador",
  recordatorio: "Guardando el recordatorio",
  clima: "Consultando el clima",
  gasto_del_mes: "Consultando los gastos",
  poner_video: "Buscando el video",
  poner_podcast: "Buscando el podcast",
  controlar_reproductor: "Controlando el reproductor",
  historial_acciones: "Consultando el historial",
};
const actividad = new Map(); // sessionId → { fase: "procesando" | "ejecutando", etiqueta, desde }
const marcar = (sessionId, fase, etiqueta = "") => actividad.set(sessionId, { fase, etiqueta, desde: Date.now() });
/** Qué hace Jarvis ahora mismo en una conversación: { fase: "reposo" | "procesando" | "ejecutando", etiqueta }. */
export function actividadDe(sessionId) {
  const a = actividad.get(sessionId);
  // Una respuesta nunca tarda tanto: si quedó una marca vieja (proceso interrumpido), no se muestra
  if (!a || Date.now() - a.desde > 180_000) return { fase: "reposo", etiqueta: "" };
  return { fase: a.fase, etiqueta: a.etiqueta };
}

const SERVIDOR = new Set(["server_tool_use", "web_search_tool_result"]);

function textOf(content) {
  const bloques = content || [];
  // Con búsqueda web el texto llega partido en trozos (uno por cita): se pegan sin saltos
  const pegado = bloques.some((b) => SERVIDOR.has(b.type) || (b.type === "text" && b.citations?.length));
  return bloques
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join(pegado ? "" : "\n")
    .trim();
}

/** Fuentes citadas en una respuesta con búsqueda web (sin repetir, máximo 3). */
function fuentesDe(content) {
  const vistas = new Map();
  for (const b of content || []) {
    for (const c of (b.type === "text" && b.citations) || []) {
      if (c.url && !vistas.has(c.url)) vistas.set(c.url, { titulo: c.title || c.url, url: c.url });
    }
  }
  return [...vistas.values()].slice(0, 3);
}

/**
 * Deja el historial en lo que vale la pena guardar: lo dicho y las herramientas propias.
 * Se quitan los bloques de razonamiento (van firmados para el turno que los creó), los resultados de la
 * búsqueda web (pesan mucho y solo sirven dentro del turno) y las fotos (se cambian por una nota).
 */
export function sinPensamiento(messages) {
  const limpio = (messages || []).map((m) => {
    if (!Array.isArray(m.content)) return m;
    if (m.role === "user") {
      if (!m.content.some((b) => b.type === "image" || b.type === "document")) return m;
      const texto = m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      const que = m.content.some((b) => b.type === "document") ? "un documento PDF" : "una foto";
      return { ...m, content: `[El usuario envió ${que}] ${texto}`.trim() };
    }
    // Con búsqueda web el texto llega partido en trozos de una misma frase: se vuelven a unir
    const pegar = m.content.some((b) => SERVIDOR.has(b.type) || (b.type === "text" && b.citations?.length));
    const content = [];
    for (const b of m.content) {
      if (b.type === "thinking" || b.type === "redacted_thinking" || SERVIDOR.has(b.type)) continue;
      if (b.type !== "text") { content.push(b); continue; }
      const previo = content[content.length - 1];
      if (pegar && previo?.type === "text") previo.text += b.text;
      else content.push({ type: "text", text: b.text });
    }
    return { ...m, content };
  });
  // Un mensaje del asistente que quedó vacío sobra si el siguiente también es suyo; si no, se deja una marca
  return limpio
    .filter((m, i) => !(m.role === "assistant" && Array.isArray(m.content) && !m.content.length && limpio[i + 1]?.role === "assistant"))
    .map((m) => (m.role === "assistant" && Array.isArray(m.content) && !m.content.length ? { ...m, content: [{ type: "text", text: "…" }] } : m));
}

// Búsqueda en internet: la hace el propio servicio de Anthropic. Si la organización la tiene desactivada,
// se apaga sola para no tumbar el resto de Jarvis. La ubicación solo sirve para afinar los resultados y el
// servicio no admite todos los países: si la rechaza, se quita primero el país y luego la ubicación entera,
// y la búsqueda sigue activa.
let webDisponible = true;
let ubicacionWeb = 2; // 2: ciudad, zona horaria y país · 1: sin país · 0: sin ubicación
const webActiva = () => config.webSearch && webDisponible;
const herramientaWeb = () => {
  const herramienta = { type: "web_search_20250305", name: "web_search", max_uses: 3 };
  if (ubicacionWeb > 0) {
    herramienta.user_location = { type: "approximate", city: config.weather.lugar, timezone: config.timezone };
    if (ubicacionWeb > 1 && config.country) herramienta.user_location.country = config.country;
  }
  return herramienta;
};
/** Estado de la búsqueda en internet, para que una caída se vea en /api/health y no pase inadvertida. */
export const estadoWeb = () => (!config.webSearch ? "apagada" : webDisponible ? "activa" : "rechazada por el servicio");
const TIPOS_IMAGEN = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"]);
const bloqueAdjunto = (f) =>
  f.mediaType === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data } }
    : { type: "image", source: { type: "base64", media_type: f.mediaType, data: f.data } };

/**
 * Procesa un mensaje del usuario y devuelve la respuesta final.
 * `deps` permite inyectar cliente/herramientas en pruebas.
 */
export async function runAgent({ sessionId, message, role = "admin", canal = "", images = [] }, deps = {}) {
  const client = deps.client || getClient();
  const fotos = (images || []).filter((f) => TIPOS_IMAGEN.has(f?.mediaType) && f.data).slice(0, 3);
  const toolset = deps.toolset || buildToolset(role, { canal, images: fotos, sesion: sessionId });
  const system = deps.system || buildSystemPrompt(toolset);

  // La tablet la usa toda la casa: pasado un rato sin hablarle, la conversación empieza limpia
  const caducaMs = role === "panel" ? config.panelConversacionMin * 60_000 : 0;
  const history = sinPensamiento(sessionStore.get(sessionId, { caducaMs }));
  const entrada = {
    role: "user",
    content: fotos.length
      ? [...fotos.map(bloqueAdjunto), { type: "text", text: message || (fotos.some((f) => f.mediaType === "application/pdf") ? "Revisa este documento." : "Mira esta foto.") }]
      : message,
  };
  let messages = [...history, entrada];
  marcar(sessionId, "procesando");
  try {
    return await conversar();
  } finally {
    actividad.delete(sessionId);
  }

  async function conversar() {
  const actions = [];
  let fuentes = [];
  let media = null; // último video/audio/control pedido: lo ejecuta la app
  const aprobaciones = new Map(); // acciones que esperan el toque de una persona: la app las muestra como tarjeta
  let finalText = "";

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const crear = () => client.messages.create({
      model: config.model,
      max_tokens: config.maxTokens,
      system,
      tools: webActiva() ? [...toolset.definitions, herramientaWeb()] : toolset.definitions,
      messages,
    });
    const pedir = async () => {
      // Cada vuelta quita algo (el país, la ubicación o la búsqueda), así que termina en tres reintentos como mucho
      for (;;) {
        try {
          return await crear();
        } catch (err) {
          const detalle = String(err?.error?.error?.message || err?.message || "");
          if (!(webActiva() && err?.status === 400 && /web.?search/i.test(detalle))) throw err;
          if (ubicacionWeb > 0 && /country|location|city|region|timezone/i.test(detalle)) {
            ubicacionWeb -= 1;
            console.warn(`[agente] búsqueda web sin ${ubicacionWeb ? "país" : "ubicación"}:`, detalle);
          } else {
            webDisponible = false;
            console.warn("[agente] búsqueda web desactivada:", detalle);
          }
        }
      }
    };
    let response;
    try {
      response = await pedir();
    } catch (err) {
      // Si el historial guardado quedó inservible (p. ej. tras cambiar de clave), se descarta y se reintenta una vez
      const historialMalo = i === 0 && history.length && (err?.status === 400 || /invalid_request/i.test(String(err?.message)));
      if (!historialMalo) throw err;
      console.warn("[agente] historial descartado:", err?.error?.error?.message || err?.message);
      messages = [entrada];
      response = await pedir();
    }

    messages.push({ role: "assistant", content: response.content });

    const busquedas = response.content.filter((b) => b.type === "server_tool_use" && b.name === "web_search").length;
    if (busquedas) actions.push({ tool: "web_search", label: "Búsqueda en internet", ok: true, ms: 0 });
    const citadas = fuentesDe(response.content);
    if (citadas.length) fuentes = citadas;

    // Una búsqueda larga puede llegar en dos partes: se devuelve tal cual y continúa
    if (response.stop_reason === "pause_turn") { finalText = textOf(response.content) || finalText; continue; }

    if (response.stop_reason !== "tool_use") {
      finalText = textOf(response.content);
      break;
    }

    const toolUses = response.content.filter((b) => b.type === "tool_use");
    const results = await Promise.all(
      toolUses.map(async (tu) => {
        const started = Date.now();
        // Una acción con efecto se anuncia como «ejecutando»; una consulta sigue siendo parte de pensar la respuesta
        marcar(sessionId, toolset.efecto?.(tu.name, tu.input) ? "ejecutando" : "procesando", EN_CURSO[tu.name] || "");
        const { content, isError, media: m, aprobacion } = await toolset.execute(tu.name, tu.input);
        if (m) media = m;
        if (aprobacion) aprobaciones.set(aprobacion.id, aprobacion);
        actions.push({
          tool: tu.name,
          label: ACTION_LABELS[tu.name] || tu.name,
          ok: !isError,
          ms: Date.now() - started,
        });
        return { type: "tool_result", tool_use_id: tu.id, content, is_error: isError || undefined };
      }),
    );
    messages.push({ role: "user", content: results });
    marcar(sessionId, "procesando");

    // Si el modelo escribió texto junto con la llamada, lo conservamos por si no hay más iteraciones
    finalText = textOf(response.content) || finalText;
  }

  if (!finalText) finalText = "Hice lo que pediste, pero me quedé sin palabras para resumirlo. ¿Quieres que lo repase?";

  // Guardar historial: si la última entrada quedó siendo tool_result (se agotaron iteraciones), cerramos con texto
  const last = messages[messages.length - 1];
  if (last.role === "user") {
    messages.push({ role: "assistant", content: [{ type: "text", text: finalText }] });
  }
  sessionStore.set(sessionId, sinPensamiento(messages));

  return { reply: finalText, actions, media, fuentes, aprobaciones: [...aprobaciones.values()] };
  }
}
