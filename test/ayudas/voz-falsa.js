// Servicios de voz de mentira (Azure, Google y ElevenLabs en un solo puerto) para probar sin claves reales.
// Responden con la forma que documenta cada servicio y anotan lo que reciben.
import http from "node:http";

export const CLAVE = "clave-de-voz-de-prueba";

const AZURE = [
  { ShortName: "es-CO-GonzaloNeural", LocalName: "Gonzalo", DisplayName: "Gonzalo", Gender: "Male", Locale: "es-CO", VoiceType: "Neural", Status: "GA" },
  { ShortName: "es-CO-SalomeNeural", LocalName: "Salome", DisplayName: "Salome", Gender: "Female", Locale: "es-CO", VoiceType: "Neural", Status: "GA" },
  { ShortName: "es-MX-JorgeNeural", LocalName: "Jorge", DisplayName: "Jorge", Gender: "Male", Locale: "es-MX", VoiceType: "Neural", Status: "GA", StyleList: ["chat", "cheerful"] },
  { ShortName: "es-ES-AlvaroNeural", LocalName: "Álvaro", DisplayName: "Alvaro", Gender: "Male", Locale: "es-ES", VoiceType: "Neural", Status: "GA" },
  { ShortName: "es-ES-Tristan:DragonHDLatestNeural", LocalName: "Tristan", DisplayName: "Tristan", Gender: "Male", Locale: "es-ES", VoiceType: "Neural", Status: "GA" },
  { ShortName: "en-US-AndrewMultilingualNeural", LocalName: "Andrew Multilingual", DisplayName: "Andrew Multilingual", Gender: "Male", Locale: "en-US", VoiceType: "Neural", Status: "GA", SecondaryLocaleList: ["es-ES", "es-MX", "fr-FR"] },
  { ShortName: "en-US-GuyNeural", LocalName: "Guy", DisplayName: "Guy", Gender: "Male", Locale: "en-US", VoiceType: "Neural", Status: "GA" },
  { ShortName: "es-MX-ViejoNeural", LocalName: "Viejo", DisplayName: "Viejo", Gender: "Male", Locale: "es-MX", VoiceType: "Neural", Status: "Deprecated" },
];
const GOOGLE = {
  "es-US": ["es-US-Chirp3-HD-Charon:MALE", "es-US-Chirp3-HD-Kore:FEMALE", "es-US-Chirp3-HD-Algieba:MALE", "es-US-Chirp3-HD-Puck:MALE", "es-US-Neural2-B:MALE", "es-US-Standard-B:MALE"],
  "es-ES": ["es-ES-Chirp3-HD-Charon:MALE", "es-ES-Standard-B:MALE"],
};
const ELEVEN = [
  { voice_id: "v-col", name: "Andrés - Narrador colombiano", labels: { gender: "male", accent: "colombian", language: "es", age: "middle_aged" }, verified_languages: [{ language: "es", model_id: "eleven_flash_v2_5", accent: "colombian", locale: "es-CO" }] },
  { voice_id: "v-mx", name: "Diego", labels: { gender: "male", accent: "mexican", language: "es" }, verified_languages: [] },
  { voice_id: "v-en", name: "Brian", labels: { gender: "male", accent: "american", language: "en" }, verified_languages: [{ language: "en", model_id: "eleven_flash_v2_5", accent: "american", locale: "en-US" }] },
  { voice_id: "v-fem", name: "Lucía", labels: { gender: "female", accent: "colombian", language: "es" }, verified_languages: [{ language: "es", locale: "es-CO" }] },
];

/**
 * @param {object} o
 * @param {(texto: string, voz: string) => Buffer} [o.audio] el audio que devuelve cada petición
 * @param {string[]} [o.modelosEleven] modelos que ElevenLabs acepta
 * @param {number} [o.demora] milisegundos que tarda cada síntesis
 */
export async function vozFalsa({ audio = (t, v) => Buffer.from(`MP3:${v}:${t}`), modelosEleven = ["eleven_v4_turbo", "eleven_flash_v2_5", "eleven_multilingual_v2"], demora = 0 } = {}) {
  const pedidos = [];
  // caerTras: tras ese número de audios entregados, el servicio deja de responder (para probar una caída a mitad de respuesta)
  const opciones = { caida: false, caerTras: null, sinAjustes: false, modelosEleven, demora };
  const cuerpo = (req) => new Promise((ok) => { const p = []; req.on("data", (d) => p.push(d)); req.on("end", () => ok(Buffer.concat(p).toString("utf8"))); });
  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const json = (estado, dato) => { res.writeHead(estado, { "Content-Type": "application/json" }); res.end(JSON.stringify(dato)); };
    const sonido = async (texto, voz) => { if (opciones.demora) await new Promise((r) => setTimeout(r, opciones.demora)); return audio(texto, voz); };
    const pideAudio = req.method === "POST" && /^\/cognitiveservices\/v1$|^\/v1\/text:synthesize$|^\/v1\/text-to-speech\//.test(url.pathname);
    if (opciones.caida || (pideAudio && opciones.caerTras != null && pedidos.filter((p) => p.que === "hablar").length >= opciones.caerTras)) return json(503, { error: "caído" });
    const texto = req.method === "POST" ? await cuerpo(req) : "";

    // Azure
    if (url.pathname.startsWith("/cognitiveservices/")) {
      if (req.headers["ocp-apim-subscription-key"] !== CLAVE) return json(401, { error: "clave" });
      if (url.pathname.endsWith("/voices/list")) { pedidos.push({ servicio: "azure", que: "voces" }); return json(200, AZURE); }
      pedidos.push({ servicio: "azure", que: "hablar", ssml: texto, formato: req.headers["x-microsoft-outputformat"], tipo: req.headers["content-type"], agente: req.headers["user-agent"] });
      if (opciones.sinAjustes && /<prosody|express-as/.test(texto)) return json(400, { error: "ssml" });
      const dicho = texto.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
      res.writeHead(200, { "Content-Type": "audio/mpeg" });
      return res.end(await sonido(dicho, /name='([^']+)'/.exec(texto)?.[1] || ""));
    }
    // Google
    if (url.pathname === "/v1/voices" || url.pathname === "/v1/text:synthesize") {
      if (req.headers["x-goog-api-key"] !== CLAVE) return json(400, { error: { message: "API key not valid." } });
      if (url.pathname === "/v1/voices") {
        pedidos.push({ servicio: "google", que: "voces", idioma: url.searchParams.get("languageCode") });
        return json(200, { voices: (GOOGLE[url.searchParams.get("languageCode")] || []).map((x) => { const [name, ssmlGender] = x.split(":"); return { name, ssmlGender, languageCodes: [name.slice(0, 5)], naturalSampleRateHertz: 24000 }; }) });
      }
      const dato = JSON.parse(texto);
      pedidos.push({ servicio: "google", que: "hablar", cuerpo: dato });
      return json(200, { audioContent: (await sonido(dato.input.text, dato.voice.name)).toString("base64") });
    }
    // ElevenLabs
    if (url.pathname === "/v2/voices" || url.pathname.startsWith("/v1/text-to-speech/")) {
      if (req.headers["xi-api-key"] !== CLAVE) return json(401, { detail: { status: "invalid_api_key" } });
      if (url.pathname === "/v2/voices") { pedidos.push({ servicio: "elevenlabs", que: "voces" }); return json(200, { voices: ELEVEN, has_more: false, next_page_token: null }); }
      const dato = JSON.parse(texto);
      const id = decodeURIComponent(url.pathname.split("/")[3]);
      pedidos.push({ servicio: "elevenlabs", que: "hablar", voz: id, cuerpo: dato, formato: url.searchParams.get("output_format") });
      if (!opciones.modelosEleven.includes(dato.model_id)) return json(422, { detail: { status: "model_not_found" } });
      res.writeHead(200, { "Content-Type": "audio/mpeg" });
      return res.end(await sonido(dato.text, id));
    }
    json(404, { error: "no existe" });
  });
  await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${servidor.address().port}`,
    pedidos, opciones,
    hablados: (servicio) => pedidos.filter((p) => p.que === "hablar" && (!servicio || p.servicio === servicio)),
    cerrar: () => new Promise((ok) => { servidor.closeAllConnections?.(); servidor.close(ok); }),
  };
}
