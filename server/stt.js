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
  const con = (nombre, key) => ({ nombre, ...PROVIDERS[nombre], url: s.url ? `${s.url}/audio/transcriptions` : PROVIDERS[nombre].url, key });
  if (s.provider === "openai" && s.openaiKey) return con("openai", s.openaiKey);
  if (s.groqKey) return con("groq", s.groqKey);
  if (s.openaiKey) return con("openai", s.openaiKey);
  return null;
}

export function sttAvailable() {
  return Boolean(provider());
}

/** Qué motor transcribe y con qué ajustes, para mostrarlo en el diagnóstico de escucha. Sin claves. */
export function sttResumen() {
  const p = provider();
  if (!p) return { disponible: false, faltan: ["GROQ_API_KEY"] };
  return {
    disponible: true,
    servicio: p.nombre,
    modelo: config.stt.model || modeloOk || p.models[0],
    modelos: config.stt.model ? [config.stt.model] : p.models,
    comprobado: Boolean(modeloOk), // falso hasta que el servicio responde una vez con ese modelo
    idioma: "es",
    contexto: true,
    vocabulario: Boolean((config.stt.vocab || "").trim()),
  };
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

const numero = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);

// Por qué se descarta un tramo, o "" si se conserva
function descarte(s, t, ctxNorm) {
  if (s.no_speech_prob > 0.6 && (s.avg_logprob ?? 0) < -0.7) return "sin voz";
  if ((s.avg_logprob ?? 0) < -1.4) return "muy dudoso";
  if (s.compression_ratio > 2.6) return "repetición";
  if (FANTASMAS.some((re) => re.test(t))) return "frase fantasma";
  const n = norm(t);
  // Eco del contexto: solo si además Whisper dudaba (una orden real puede coincidir con un ejemplo)
  const dudoso = (s.avg_logprob ?? 0) < -0.8 || (s.no_speech_prob ?? 0) > 0.4;
  if (dudoso && n.length > 12 && ctxNorm.includes(n)) return "eco del contexto";
  return "";
}

/**
 * Limpia la respuesta de Whisper (formato verbose_json): descarta tramos sin voz, frases fantasma
 * y el eco del propio contexto. Devuelve { text, motivo } (motivo solo si se descartó todo) y, para el
 * diagnóstico, qué tan seguro quedó el motor: `seguridad` es la del tramo conservado más dudoso
 * (0 es certeza; por debajo de −0,5 conviene desconfiar) y `tramos` trae cada tramo sin su texto.
 */
export function limpiar(data, ctx = "") {
  const segs = Array.isArray(data?.segments) && data.segments.length ? data.segments : [{ text: data?.text || "" }];
  const ctxNorm = norm(ctx);
  const buenos = [], tramos = [];
  let motivo = "";
  for (const s of segs) {
    const t = String(s.text || "").trim();
    if (!t) continue;
    const fuera = descarte(s, t, ctxNorm);
    tramos.push({ seguridad: numero(s.avg_logprob), sinVoz: numero(s.no_speech_prob), repeticion: numero(s.compression_ratio), caracteres: t.length, descartado: fuera });
    if (fuera) { motivo ||= fuera; continue; }
    buenos.push(t);
  }
  const text = buenos.join(" ").replace(/\s+/g, " ").trim();
  const medidos = tramos.filter((x) => !x.descartado && x.seguridad != null);
  return {
    text,
    motivo: text ? "" : motivo || "vacío",
    seguridad: medidos.length ? Math.min(...medidos.map((x) => x.seguridad)) : null,
    sinVoz: medidos.length ? Math.max(...medidos.map((x) => x.sinVoz ?? 0)) : null,
    tramos,
  };
}

async function pedir(p, model, buffer, base, ext, conContexto) {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: base || "audio/webm" }), `voz.${ext}`);
  form.append("model", model);
  form.append("language", "es");
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");
  if (conContexto) form.append("prompt", contexto());
  const res = await fetch(p.url, { method: "POST", headers: { Authorization: `Bearer ${p.key}` }, body: form });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

let modeloOk = ""; // el primer modelo que funcionó se recuerda para no reintentar en cada frase

// Por qué falló el servicio, en una palabra, para que la pantalla lo diga claro
const motivoDe = (estado) => (estado === 429 ? "limite" : estado === 401 || estado === 403 ? "clave" : "servicio");
const fallo = (mensaje, estado = 0, motivo = motivoDe(estado)) => Object.assign(new Error(mensaje), { estado, motivo });

/**
 * Transcribe un audio y cuenta cómo le fue: texto, seguridad del motor, modelo, tiempos y tramos.
 * `contexto: false` omite el texto de contexto (lo usa el diagnóstico para comparar). No guarda nada.
 * Si falla, lanza un error con `estado` (el del servicio) y `motivo` (limite, clave, servicio, sin_servicio).
 */
export async function transcribirDetalle(buffer, mimeType = "audio/webm", { contexto: conContexto = true } = {}) {
  const p = provider();
  if (!p) throw fallo("No hay servicio de voz configurado (falta GROQ_API_KEY u OPENAI_API_KEY).", 0, "sin_servicio");
  const base = String(mimeType).split(";")[0].trim().toLowerCase();
  const ext = EXT[base] || "webm";
  // El modelo que ya funcionó va primero; si el servicio lo retira, se sigue con los demás sin reiniciar el servidor
  const candidatos = config.stt.model ? [config.stt.model] : [...new Set([modeloOk, ...p.models].filter(Boolean))];

  let ultimo = "", estado = 0;
  for (const model of candidatos) {
    const t0 = Date.now();
    let res, data;
    try { ({ res, data } = await pedir(p, model, buffer, base, ext, conContexto)); } catch (err) { throw fallo("El servicio de voz no respondió: " + (err?.cause?.code || err?.message || "sin conexión"), 0); }
    if (!res.ok) {
      ultimo = data?.error?.message || `Error ${res.status} del servicio de voz`; estado = res.status;
      // Modelo inexistente o retirado: probar el siguiente. Otros errores (clave, límite) se reportan.
      if ([400, 404].includes(res.status) && /model/i.test(ultimo) && candidatos.length > 1) continue;
      throw fallo(ultimo, res.status);
    }
    modeloOk = model;
    const limpio = limpiar(data, conContexto ? contexto() : "");
    const ms = Date.now() - t0;
    // Registro para diagnosticar «no me entiende» sin escribir lo que se dijo: tamaño, duración, tiempo y seguridad
    console.log(`[voz] ${model} ${Math.round(buffer.length / 1024)}KB ${data.duration ? data.duration.toFixed(1) + "s" : ""} ${ms}ms → ${limpio.text ? `${limpio.text.length} caracteres, seguridad ${limpio.seguridad ?? "sin dato"}` : "(descartado: " + limpio.motivo + ")"}`);
    return { ...limpio, servicio: p.nombre, modelo: model, ms, segundos: numero(data.duration), bytes: buffer.length, contexto: conContexto };
  }
  throw fallo(ultimo || "No se pudo transcribir.", estado);
}

/** Solo el texto: lo usan las notas de voz de Telegram. */
export async function transcribe(buffer, mimeType = "audio/webm") {
  return (await transcribirDetalle(buffer, mimeType)).text;
}
