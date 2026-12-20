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
  resumen_diario: "Resumen de la mañana",
  recordar: "Guardado en memoria",
  olvidar: "Memoria actualizada",
  hora_actual: "Hora consultada",
  clima: "Clima",
  lista_mercado: "Lista de mercado",
  temporizador: "Temporizador",
  gasto_del_mes: "Finanzas",
  poner_video: "Video",
  poner_podcast: "Podcast",
  controlar_reproductor: "Reproductor",
};

function textOf(content) {
  return (content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

// Los bloques de razonamiento solo valen dentro del turno en curso (y van firmados para la clave que los creó):
// no se guardan en el historial.
export function sinPensamiento(messages) {
  return (messages || []).map((m) => {
    if (m.role !== "assistant" || !Array.isArray(m.content)) return m;
    const content = m.content.filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking");
    return { ...m, content: content.length ? content : [{ type: "text", text: "…" }] };
  });
}

/**
 * Procesa un mensaje del usuario y devuelve la respuesta final.
 * `deps` permite inyectar cliente/herramientas en pruebas.
 */
export async function runAgent({ sessionId, message, role = "admin", canal = "" }, deps = {}) {
  const client = deps.client || getClient();
  const toolset = deps.toolset || buildToolset(role, { canal });
  const system = deps.system || buildSystemPrompt(toolset);

  const history = sinPensamiento(sessionStore.get(sessionId));
  let messages = [...history, { role: "user", content: message }];
  const actions = [];
  let media = null; // último video/audio/control pedido: lo ejecuta la app
  let finalText = "";

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const pedir = () => client.messages.create({
      model: config.model,
      max_tokens: config.maxTokens,
      system,
      tools: toolset.definitions,
      messages,
    });
    let response;
    try {
      response = await pedir();
    } catch (err) {
      // Si el historial guardado quedó inservible (p. ej. tras cambiar de clave), se descarta y se reintenta una vez
      const historialMalo = i === 0 && history.length && (err?.status === 400 || /invalid_request/i.test(String(err?.message)));
      if (!historialMalo) throw err;
      console.warn("[agente] historial descartado:", err?.error?.error?.message || err?.message);
      messages = [{ role: "user", content: message }];
      response = await pedir();
    }

    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      finalText = textOf(response.content);
      break;
    }

    const toolUses = response.content.filter((b) => b.type === "tool_use");
    const results = await Promise.all(
      toolUses.map(async (tu) => {
        const started = Date.now();
        const { content, isError, media: m } = await toolset.execute(tu.name, tu.input);
        if (m) media = m;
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

    // Si el modelo escribió texto junto con la llamada, lo conservamos por si no hay más iteraciones
    finalText = textOf(response.content) || finalText;
  }

  if (!finalText) finalText = "Hice lo que pediste, pero me quedé sin palabras para resumirlo. ¿Quieres que lo repase?";

  // Guardar historial: si la última entrada quedó siendo tool_result (se agotaron iteraciones), cerramos con texto
  const last = messages[messages.length - 1];
  if (last.role === "user" && Array.isArray(last.content)) {
    messages.push({ role: "assistant", content: [{ type: "text", text: finalText }] });
  }
  sessionStore.set(sessionId, sinPensamiento(messages));

  return { reply: finalText, actions, media };
}
