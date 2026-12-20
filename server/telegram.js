// Jarvis en Telegram: se le escribe o se le manda una nota de voz, y él también puede escribir primero
// (recordatorios, resumen de la mañana). Usa "long polling": no necesita abrir ningún puerto ni webhook.
import { config } from "./config.js";

const API = "https://api.telegram.org";
const MAX = 3900; // Telegram corta en 4096

export const telegramListo = () => Boolean(config.telegram.token && config.telegram.chatIds.length);
const autorizado = (chatId) => config.telegram.chatIds.includes(String(chatId));

async function tg(metodo, cuerpo, { fetchImpl = fetch, timeoutMs = 20_000 } = {}) {
  const r = await fetchImpl(`${API}/bot${config.telegram.token}/${metodo}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await r.json().catch(() => ({}));
  if (!data.ok) throw Object.assign(new Error(data.description || `Telegram respondió ${r.status}`), { code: data.error_code || r.status });
  return data.result;
}

function trozos(texto) {
  const out = [];
  let resto = String(texto || "").trim();
  while (resto.length > MAX) {
    let corte = resto.lastIndexOf("\n", MAX);
    if (corte < MAX / 2) corte = resto.lastIndexOf(" ", MAX);
    if (corte < MAX / 2) corte = MAX;
    out.push(resto.slice(0, corte));
    resto = resto.slice(corte).trim();
  }
  if (resto) out.push(resto);
  return out;
}

/** Envía un mensaje. Sin chatId va al dueño (el primer chat autorizado). */
export async function enviar(texto, chatId, deps = {}) {
  if (!config.telegram.token) throw new Error("Telegram no está configurado.");
  const destino = chatId || config.telegram.chatIds[0];
  if (!destino) throw new Error("Falta TELEGRAM_CHAT_ID.");
  for (const t of trozos(texto)) await tg("sendMessage", { chat_id: destino, text: t, disable_web_page_preview: false }, deps);
}

async function descargar(fileId, deps = {}) {
  const f = await tg("getFile", { file_id: fileId }, deps);
  if (f.file_size > 15 * 1024 * 1024) throw new Error("El archivo es demasiado grande.");
  const r = await (deps.fetchImpl || fetch)(`${API}/file/bot${config.telegram.token}/${f.file_path}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error("No pude descargar el archivo.");
  return Buffer.from(await r.arrayBuffer());
}

const avisados = new Map(); // chats ajenos: se les responde una sola vez por hora

/**
 * Atiende un mensaje entrante. `deps` trae lo que hace el trabajo (agente, transcripción) y permite probarlo.
 */
export async function atender(msg, deps) {
  const chatId = msg?.chat?.id;
  if (!chatId) return;
  const responder = (t) => enviar(t, chatId, deps);

  if (!autorizado(chatId)) {
    if (msg.chat.type !== "private") return; // en grupos ajenos, silencio
    const ultimo = avisados.get(chatId) || 0;
    if (Date.now() - ultimo < 3600_000) return;
    avisados.set(chatId, Date.now());
    return responder(
      config.telegram.chatIds.length
        ? `Este es un asistente privado y este chat no está autorizado. (ID de este chat: ${chatId})`
        : `Hola. Para activarme falta autorizar este chat: agrega TELEGRAM_CHAT_ID=${chatId} en la configuración del servidor y vuelve a desplegar.`,
    );
  }

  const sessionId = `tg-${chatId}`;
  let texto = (msg.text || msg.caption || "").trim();

  if (/^\/start\b/.test(texto)) return responder(`A la orden. Escríbeme o mándame una nota de voz, igual que en la app. Con /nuevo empiezo una conversación limpia.`);
  if (/^\/(nuevo|reset)\b/.test(texto)) { deps.reset?.(sessionId); return responder("Conversación nueva. ¿En qué te ayudo?"); }

  const voz = msg.voice || msg.audio || msg.video_note;
  try {
    if (voz) {
      if (!deps.transcribir) return responder("La voz no está configurada en el servidor; escríbeme el mensaje.");
      tg("sendChatAction", { chat_id: chatId, action: "typing" }, deps).catch(() => {});
      const audio = await descargar(voz.file_id, deps);
      texto = (await deps.transcribir(audio, voz.mime_type || "audio/ogg")).trim();
      if (!texto) return responder("No alcancé a entender el audio. ¿Me lo repites?");
      await responder(`🎙 ${texto}`);
    }
    // Foto (o imagen enviada como archivo): se le pasa al asistente junto con el texto que la acompañe
    const images = [];
    const foto = msg.photo?.length ? msg.photo[msg.photo.length - 1] : /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(msg.document?.mime_type || "") ? msg.document : null;
    if (msg.document && !foto) return responder("Ese tipo de archivo todavía no lo puedo abrir. Me sirven fotos y PDF.");
    if (foto) {
      if (foto.file_size > 8 * 1024 * 1024) return responder("Ese archivo pesa demasiado (máximo 8 MB).");
      const datos = await descargar(foto.file_id, deps);
      images.push({ mediaType: msg.document?.mime_type || "image/jpeg", data: datos.toString("base64") });
    }
    if (!texto && !images.length) return responder("Por ahora entiendo texto, notas de voz, fotos y PDF.");

    tg("sendChatAction", { chat_id: chatId, action: "typing" }, deps).catch(() => {});
    const out = await deps.agente({ sessionId, message: texto.slice(0, 4000), role: "admin", canal: "telegram", ...(images.length ? { images } : {}) });
    let respuesta = out.reply || "Hecho.";
    if (out.fuentes?.length) respuesta += "\n\nFuentes:\n" + out.fuentes.map((f) => `- ${f.titulo}: ${f.url}`).join("\n");
    if (out.media?.tipo === "youtube") respuesta += `\nhttps://youtu.be/${out.media.id}`;
    else if (out.media?.tipo === "audio" && out.media.url) respuesta += `\n${out.media.url}`;
    await responder(respuesta);
  } catch (err) {
    console.error("[telegram] error atendiendo:", err?.message || err);
    await responder(`⚠ ${deps.mensajeClaro ? deps.mensajeClaro(err) : err?.message || "Algo falló."}`).catch(() => {});
  }
}

/** Arranca el bucle de escucha. Devuelve una función para detenerlo. */
export function iniciarTelegram(deps) {
  if (!config.telegram.token) return () => {};
  let vivo = true, offset = 0, espera = 1000;
  (async () => {
    try {
      const yo = await tg("getMe", {}, deps);
      console.log(`Telegram: conectado como @${yo.username}${config.telegram.chatIds.length ? "" : " (falta TELEGRAM_CHAT_ID: escríbele al bot y te dirá tu ID)"}`);
    } catch (err) {
      console.warn("Telegram: el token no funciona:", err.message);
      return;
    }
    while (vivo) {
      try {
        const updates = await tg("getUpdates", { offset, timeout: 50, allowed_updates: ["message"] }, { ...deps, timeoutMs: 65_000 });
        espera = 1000;
        for (const u of updates) {
          offset = u.update_id + 1;
          if (u.message) await atender(u.message, deps); // de a uno: mantiene el orden de la conversación
        }
      } catch (err) {
        if (!vivo) break;
        if (err.code === 409) console.warn("Telegram: este bot ya lo está usando otro servicio (un webhook u otra copia). Usa un bot solo para Jarvis.");
        else if (err.name !== "TimeoutError") console.warn("Telegram:", err.message);
        await new Promise((r) => setTimeout(r, espera));
        espera = Math.min(espera * 2, 60_000);
      }
    }
  })();
  return () => { vivo = false; };
}
