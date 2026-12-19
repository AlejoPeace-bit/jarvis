// Voz a texto en el servidor (Whisper vía Groq u OpenAI, misma API)
import { config } from "./config.js";

// Se prueba primero el modelo más preciso; si el proveedor no lo tiene, se usa el siguiente.
const PROVIDERS = {
  groq: { url: "https://api.groq.com/openai/v1/audio/transcriptions", models: ["whisper-large-v3", "whisper-large-v3-turbo"] },
  openai: { url: "https://api.openai.com/v1/audio/transcriptions", models: ["whisper-1"] },
};

// El "prompt" de Whisper funciona como texto anterior: frases naturales con los nombres propios le enseñan
// cómo se escriben. Una lista suelta de palabras hace que las repita cuando el audio es corto o confuso.
const CONTEXTO_BASE =
  "Jarvis, ¿qué tengo mañana en la agenda? Anota un gasto de ochenta mil pesos en materiales. " +
  "Agrega leche y huevos a la lista de mercado. Pon diez minutos para el arroz. Apaga la luz de la sala. " +
  "Reunión de Farmatodo en Villavicencio sobre la licencia de construcción en la curaduría. " +
  "Cotización de impermeabilización para Paz Puerto, La Compuerta y 3P Cubiertas.";

function contexto() {
  const extra = (config.stt.vocab || "").trim();
  // Whisper solo usa el final del prompt (unos 200 tokens): lo propio del usuario va al final
  return extra ? `${CONTEXTO_BASE} ${extra}` : CONTEXTO_BASE;
}

function provider() {
  const s = config.stt;
  if (s.provider === "openai" && s.openaiKey) return { ...PROVIDERS.openai, key: s.openaiKey };
  if (s.groqKey) return { ...PROVIDERS.groq, key: s.groqKey };
  if (s.openaiKey) return { ...PROVIDERS.openai, key: s.openaiKey };
  return null;
}

export function sttAvailable() {
  return Boolean(provider());
}

const EXT = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/aac": "m4a" };

// Frases que Whisper inventa cuando solo hay silencio o ruido
const FANTASMAS = [
  /subt[ií]tulos? (realizados|creados|hechos)? ?(por|de) (la comunidad de )?amara/i,
  /amara\.org/i,
  /gracias por ver (el|este) v[ií]deo/i,
  /suscr[ií]bete (al|a nuestro) canal/i,
  /no olvides suscribirte/i,
  /^\W*(gracias|chao|adi[oó]s|m[uú]sica|aplausos)\W*$/i,
  /^\W*\[?(m[uú]sica|silencio|aplausos|risas)\]?\W*$/i,
];

function norm(s) {
  return String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Limpia la respuesta de Whisper (formato verbose_json): descarta tramos sin voz, frases fantasma
 * y el eco del propio contexto. Devuelve { text, motivo } (motivo solo si se descartó todo).
 */
export function limpiar(data, ctx = "") {
  const segs = Array.isArray(data?.segments) && data.segments.length ? data.segments : [{ text: data?.text || "" }];
  const ctxNorm = norm(ctx);
  const buenos = [];
  let motivo = "";
  for (const s of segs) {
    const t = String(s.text || "").trim();
    if (!t) continue;
    if (s.no_speech_prob > 0.6 && (s.avg_logprob ?? 0) < -0.7) { motivo ||= "sin voz"; continue; }
    if ((s.avg_logprob ?? 0) < -1.4) { motivo ||= "muy dudoso"; continue; }
    if (s.compression_ratio > 2.6) { motivo ||= "repetición"; continue; }
    if (FANTASMAS.some((re) => re.test(t))) { motivo ||= "frase fantasma"; continue; }
    const n = norm(t);
    // Eco del contexto: solo si además Whisper dudaba (una orden real puede coincidir con un ejemplo)
    const dudoso = (s.avg_logprob ?? 0) < -0.8 || (s.no_speech_prob ?? 0) > 0.4;
    if (dudoso && n.length > 12 && ctxNorm.includes(n)) { motivo ||= "eco del contexto"; continue; }
    buenos.push(t);
  }
  const text = buenos.join(" ").replace(/\s+/g, " ").trim();
  return { text, motivo: text ? "" : motivo || "vacío" };
}

async function pedir(p, model, buffer, base, ext) {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: base || "audio/webm" }), `voz.${ext}`);
  form.append("model", model);
  form.append("language", "es");
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");
  form.append("prompt", contexto());
  const res = await fetch(p.url, { method: "POST", headers: { Authorization: `Bearer ${p.key}` }, body: form });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

let modeloOk = ""; // el primer modelo que funcionó se recuerda para no reintentar en cada frase

export async function transcribe(buffer, mimeType = "audio/webm") {
  const p = provider();
  if (!p) throw new Error("No hay servicio de voz configurado (falta GROQ_API_KEY u OPENAI_API_KEY).");
  const base = String(mimeType).split(";")[0].trim().toLowerCase();
  const ext = EXT[base] || "webm";
  const candidatos = config.stt.model ? [config.stt.model] : modeloOk ? [modeloOk] : p.models;

  let ultimo = "";
  for (const model of candidatos) {
    const t0 = Date.now();
    const { res, data } = await pedir(p, model, buffer, base, ext);
    if (!res.ok) {
      ultimo = data?.error?.message || `Error ${res.status} del servicio de voz`;
      // Modelo inexistente o retirado: probar el siguiente. Otros errores (clave, límite) se reportan.
      if ([400, 404].includes(res.status) && /model/i.test(ultimo) && candidatos.length > 1) continue;
      throw new Error(ultimo);
    }
    modeloOk = model;
    const { text, motivo } = limpiar(data, contexto());
    // Registro para diagnosticar "no me entiende": qué se oyó, cuánto duró y si se descartó
    console.log(`[voz] ${model} ${Math.round(buffer.length / 1024)}KB ${data.duration ? data.duration.toFixed(1) + "s" : ""} ${Date.now() - t0}ms → ${text ? JSON.stringify(text.slice(0, 160)) : "(descartado: " + motivo + ")"}`);
    return text;
  }
  throw new Error(ultimo || "No se pudo transcribir.");
}
