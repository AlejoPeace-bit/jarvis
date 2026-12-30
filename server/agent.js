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

/** El texto que cuenta de una respuesta: con búsqueda web, solo lo escrito después del último resultado. */
function bloquesFinales(content) {
  const bloques = content || [];
  let desde = 0;
  bloques.forEach((b, i) => { if (SERVIDOR.has(b.type)) desde = i + 1; });
  const finales = bloques.slice(desde).filter((b) => b.type === "text");
  // Si después de buscar no dijo nada, vale lo que haya dicho antes
  return finales.some((b) => b.text?.trim()) ? finales : bloques.filter((b) => b.type === "text");
}

/**
 * Lo que Jarvis dice. Con búsqueda web el modelo a veces escribe antes de buscar («voy a revisar», o un dato
 * de memoria) y luego responde con lo encontrado: dicho en voz alta suena a que arranca, se corta y se
 * corrige. Por eso solo se dice la respuesta final.
 */
function textOf(content) {
  const bloques = content || [];
  // Con búsqueda web el texto llega partido en trozos (uno por cita): se pegan sin saltos
  const pegado = bloques.some((b) => SERVIDOR.has(b.type) || (b.type === "text" && b.citations?.length));
  return bloquesFinales(bloques)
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
 * De cada búsqueda queda anotado qué se buscó (`busquedas`), para que más adelante el modelo sepa que esa
 * respuesta sí se comprobó: sin eso la toma por un dato inventado y empieza la siguiente corrigiéndose.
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
    const finales = new Set(bloquesFinales(m.content));
    const busquedas = [...(m.busquedas || [])];
    const content = [];
    for (const b of m.content) {
      if (b.type === "server_tool_use" && b.name === "web_search") busquedas.push(String(b.input?.query || "").slice(0, 120));
      if (b.type === "thinking" || b.type === "redacted_thinking" || SERVIDOR.has(b.type)) continue;
      if (b.type !== "text") { content.push(b); continue; }
      if (!finales.has(b)) continue; // lo escrito antes de buscar no se dijo: tampoco se guarda
      const previo = content[content.length - 1];
      if (pegar && previo?.type === "text") previo.text += b.text;
      else content.push({ type: "text", text: b.text });
    }
    const { busquedas: _, ...resto } = m;
    return busquedas.length ? { ...resto, content, busquedas } : { ...resto, content };
  });
  // Dos mensajes seguidos del asistente son partes de una misma respuesta (llegó con pausas): se unen en uno
  const salida = [];
  for (const m of limpio) {
    const previo = salida[salida.length - 1];
    if (!(m.role === "assistant" && previo?.role === "assistant" && Array.isArray(previo.content) && Array.isArray(m.content))) { salida.push(m); continue; }
    const content = [...previo.content];
    for (const b of m.content) {
      const ultimo = content[content.length - 1];
      if (b.type === "text" && ultimo?.type === "text") content[content.length - 1] = { ...ultimo, text: ultimo.text + b.text };
      else content.push(b);
    }
    const busquedas = [...(previo.busquedas || []), ...(m.busquedas || [])];
    salida[salida.length - 1] = busquedas.length ? { ...previo, content, busquedas } : { ...previo, content };
  }
  // Un mensaje del asistente no puede quedar vacío: se deja una marca
  return salida.map((m) => (m.role === "assistant" && Array.isArray(m.content) && !m.content.length ? { ...m, content: [{ type: "text", text: "…" }] } : m));
}

const notaDeBusqueda = (consultas) => {
  const que = [...new Set(consultas.filter(Boolean))].slice(0, 3).map((c) => `«${c}»`).join(", ");
  return `[Nota del sistema, no la escribió la persona: tu respuesta anterior se apoyó en una búsqueda en internet${que ? ` (${que})` : ""}. Sus resultados no se guardan en este historial. No la menciones.]`;
};

/**
 * El historial tal como lo recibe el modelo: sin las anotaciones propias (el servicio no las admite) y con
 * una nota en el mensaje siguiente a cada respuesta que se apoyó en una búsqueda.
 */
export function paraModelo(messages) {
  let pendientes = [];
  return (messages || []).map((m) => {
    const { busquedas, ...limpio } = m;
    if (m.role === "assistant") { if (busquedas?.length) pendientes.push(...busquedas); return limpio; }
    const conResultados = Array.isArray(m.content) && m.content.some((b) => b.type === "tool_result");
    if (!pendientes.length || conResultados) return limpio; // la nota espera al siguiente mensaje de la persona
    const nota = { type: "text", text: notaDeBusqueda(pendientes) };
    pendientes = [];
    return { ...limpio, content: Array.isArray(m.content) ? [nota, ...m.content] : [nota, { type: "text", text: String(m.content) }] };
  });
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
  let enPausa = []; // lo ya recibido de una respuesta que llega en varias partes

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const crear = () => client.messages.create({
      model: config.model,
      max_tokens: config.maxTokens,
      system,
      tools: webActiva() ? [...toolset.definitions, herramientaWeb()] : toolset.definitions,
      messages: paraModelo(messages),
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

    // Una búsqueda larga puede llegar en varias partes: se devuelve tal cual y continúa. El texto se arma
    // con todas las partes juntas, para no perder el comienzo ni decir lo escrito antes de buscar.
    const completo = [...enPausa, ...response.content];
    if (response.stop_reason === "pause_turn") { enPausa = completo; finalText = textOf(completo) || finalText; continue; }
    enPausa = [];

    if (response.stop_reason !== "tool_use") {
      finalText = textOf(completo);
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
    finalText = textOf(completo) || finalText;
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
