// Adaptador de Google Cloud Text-to-Speech. Sus voces Chirp 3 HD son las más naturales con cuota gratuita;
// en español solo existen con acento de Estados Unidos (latino neutro) y de España.
import { config } from "../config.js";
import { ErrorDeVoz, genero, pais, pedir } from "./comun.js";

// Entre las Chirp 3 HD, primero las de timbre más sereno; el resto conserva el orden del servicio.
const PRIMERO = ["Algieba", "Charon", "Schedar", "Sadaltager", "Iapetus", "Orus"];
const FAMILIAS = [
  { patron: /Chirp3-HD-(.+)$/, calidad: 3, controles: ["velocidad"], nombre: (m) => m[1], nota: "1 millón de caracteres gratis al mes; después, 30 USD por millón." },
  { patron: /-(Neural2)-(.+)$/, calidad: 2, controles: ["velocidad", "tono"], nombre: (m) => `${m[1]} ${m[2]}`, nota: "1 millón de caracteres gratis al mes; después, 16 USD por millón." },
  { patron: /-(Studio)-(.+)$/, calidad: 2, controles: ["velocidad", "tono"], nombre: (m) => `${m[1]} ${m[2]}`, nota: "1 millón de caracteres gratis al mes; después, 160 USD por millón." },
];
const base = () => config.voz.googleUrl || "https://texttospeech.googleapis.com";
const cabeceras = () => ({ "X-Goog-Api-Key": config.voz.googleKey, "Content-Type": "application/json" });

// Google contesta 400 (no 401) cuando la clave no es válida, y 403 cuando la API no está activada o falta facturación.
function explicar(estado, cuerpo) {
  let razon = "", mensaje = "";
  try {
    const e = JSON.parse(cuerpo).error || {};
    mensaje = String(e.message || "");
    razon = (e.details || []).map((d) => d?.reason).find(Boolean) || "";
  } catch { mensaje = cuerpo; }
  const todo = `${razon} ${mensaje}`;
  if (/API_KEY_INVALID|API key not valid|API_KEY_EXPIRED/i.test(todo)) return { mensaje: "Google rechazó la clave.", motivo: "clave" };
  if (/SERVICE_DISABLED|has not been used|is disabled/i.test(todo)) return { mensaje: "La API «Cloud Text-to-Speech» no está activada en el proyecto de Google.", motivo: "permiso" };
  if (/BILLING|billing/i.test(todo)) return { mensaje: "El proyecto de Google no tiene la facturación activa, y este servicio la exige aunque no cobre.", motivo: "permiso" };
  if (/API_KEY_SERVICE_BLOCKED|API_KEY_(HTTP_REFERRER|IP_ADDRESS)_BLOCKED|are blocked/i.test(todo)) return { mensaje: "La clave de Google está restringida y no admite este uso de Text-to-Speech.", motivo: "permiso" };
  if (estado === 429 || /RESOURCE_EXHAUSTED|RATE_LIMIT/i.test(todo)) return { mensaje: "Google llegó a su cuota de uso por ahora.", motivo: "limite" };
  if (estado === 401 || estado === 403) return { mensaje: "Google no autorizó la petición con esa clave.", motivo: "permiso" };
  return null;
}
const opciones = (espera) => ({ quien: "Google", explicar, espera });

/** @type {import("./comun.js").Adaptador} */
export const google = {
  id: "google",
  nombre: "Google",
  variables: ["GOOGLE_TTS_KEY"],
  faltan: () => (config.voz.googleKey ? [] : ["GOOGLE_TTS_KEY"]),
  // 30.000 al día y 900.000 al mes quedan por debajo de la cuota gratuita de cada tipo de voz (1 millón al mes)
  limites: { dia: 30_000, mes: 900_000 },
  oficial: {
    gratis: "1 millón de caracteres al mes en las voces Chirp 3 HD, y otro millón en las Neural2.",
    cargos: "Pasada la cuota gratuita cobra solo: 30 USD por millón de caracteres en Chirp 3 HD, 16 USD en Neural2 y 160 USD en Studio. Cuenta espacios y saltos de línea.",
    restricciones: "El proyecto debe tener la facturación activa aunque no llegue a cobrar. En español solo hay voces de Estados Unidos y de España.",
    fuente: "https://cloud.google.com/text-to-speech/pricing",
    verificado: "2026-12-30",
  },

  async voces() {
    const voces = [];
    for (const idioma of ["es-US", "es-ES"]) {
      const res = await pedir(`${base()}/v1/voices?languageCode=${idioma}`, { headers: cabeceras() }, opciones());
      for (const v of (await res.json()).voices || []) {
        let m = null;
        const familia = FAMILIAS.find((f) => (m = f.patron.exec(v.name || "")));
        if (!familia) continue; // las voces antiguas (Standard, WaveNet) no dan la talla
        const chirp = familia.calidad === 3;
        voces.push({
          id: `google:${v.name}`, servicio: "google", clave: v.name,
          nombre: familia.nombre(m),
          idioma, pais: pais(idioma), nativa: true, genero: genero(v.ssmlGender),
          calidad: familia.calidad, estilos: [], controles: familia.controles,
          orden: chirp ? (PRIMERO.indexOf(m[1]) + 1 || 50) : 90,
          plan: "gratis", nota: familia.nota,
        });
      }
    }
    return voces;
  },

  async sintetizar(voz, texto, a, { espera } = {}) {
    const audioConfig = { audioEncoding: "MP3", speakingRate: a.velocidad };
    if (voz.controles.includes("tono") && a.tono) audioConfig.pitch = Math.round((a.tono / 100) * 12 * 10) / 10; // semitonos
    const res = await pedir(`${base()}/v1/text:synthesize`, {
      method: "POST", headers: cabeceras(),
      body: JSON.stringify({ input: { text: texto }, voice: { languageCode: voz.idioma, name: voz.clave }, audioConfig }),
    }, opciones(espera));
    const { audioContent } = await res.json();
    if (!audioContent) throw new ErrorDeVoz("Google respondió sin audio.");
    return Buffer.from(audioContent, "base64");
  },
};
