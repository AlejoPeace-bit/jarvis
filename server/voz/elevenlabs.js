// Adaptador de ElevenLabs. Opcional y de pago: sus voces son las más naturales y gastan créditos del plan.
import { config } from "../config.js";
import { entre, genero, pais, pedir } from "./comun.js";

const ACENTOS = [[/colomb/i, "es-CO"], [/m[eé]xic/i, "es-MX"], [/argent/i, "es-AR"], [/chil/i, "es-CL"], [/per[uú]/i, "es-PE"], [/venez/i, "es-VE"], [/latin|latam|neutr/i, "es-419"], [/spain|españ|peninsular|castil/i, "es-ES"]];
const MODELOS = ["eleven_flash_v2_5", "eleven_multilingual_v2"]; // respaldo si el modelo configurado no se acepta
let modelo = "";
let plan = ""; // el plan de la cuenta, cuando el servicio lo informa: decide qué voces se pueden usar
const base = () => config.voz.elevenUrl || "https://api.elevenlabs.io";

function explicar(estado, cuerpo) {
  let codigo = "", mensaje = "";
  try {
    const d = JSON.parse(cuerpo).detail;
    codigo = String(d?.status || "");
    mensaje = String(d?.message || (typeof d === "string" ? d : ""));
  } catch { mensaje = cuerpo; }
  const todo = `${codigo} ${mensaje}`;
  if (/quota_exceeded|exceeds? your quota|credits? remaining/i.test(todo)) return { mensaje: "ElevenLabs se quedó sin créditos en el plan contratado.", motivo: "limite", pausa: 600_000 };
  if (/invalid_api_key|invalid api key/i.test(todo)) return { mensaje: "ElevenLabs rechazó la clave.", motivo: "clave" };
  if (/missing_permissions|permission/i.test(todo)) return { mensaje: "La clave de ElevenLabs no tiene permiso para esto; necesita texto a voz y lectura de voces.", motivo: "permiso" };
  if (estado === 402 || /free users|paid_plan|payment_required|subscription|upgrade/i.test(todo)) return { mensaje: "El plan de ElevenLabs no incluye esa voz; requiere un plan de pago.", motivo: "plan" };
  if (/voice_not_found|voice .*not .*found/i.test(todo)) return { mensaje: "Esa voz ya no está en la cuenta de ElevenLabs.", motivo: "voz" };
  if (estado === 429) return { mensaje: "ElevenLabs está atendiendo demasiadas peticiones a la vez.", motivo: "limite", pausa: 20_000 };
  return null;
}
const opciones = (espera) => ({ quien: "ElevenLabs", explicar, espera });

/** @type {import("./comun.js").Adaptador} */
export const elevenlabs = {
  id: "elevenlabs",
  nombre: "ElevenLabs",
  variables: ["ELEVENLABS_API_KEY"],
  faltan: () => (config.voz.elevenKey ? [] : ["ELEVENLABS_API_KEY"]),
  // Por debajo de los 10.000 caracteres del plan gratuito; con un plan de pago se sube desde Ajustes
  limites: { dia: 2_000, mes: 9_000 },
  oficial: {
    gratis: "Unos 10.000 caracteres al mes en el plan gratuito, para uso no comercial y sin las voces que sus dueños reservan a planes de pago.",
    cargos: "Planes de pago desde 6 USD al mes (75.000 caracteres) y 22 USD (275.000). Al acabarse los créditos deja de responder, salvo que la cuenta tenga créditos de pago por uso.",
    restricciones: "Algunas voces de la biblioteca gastan más créditos o exigen plan de pago. Cada voz debe agregarse primero a la cuenta.",
    fuente: "https://elevenlabs.io/pricing/api",
    verificado: "2026-12-30",
  },

  /** Plan y créditos, tal como los informa ElevenLabs. Si la clave no tiene ese permiso, simplemente no hay dato. */
  async cuenta() {
    try {
      const res = await pedir(`${base()}/v1/user/subscription`, { headers: { "xi-api-key": config.voz.elevenKey } }, opciones(8000));
      const d = await res.json();
      plan = String(d.tier || "");
      return {
        plan: plan || "sin dato",
        usados: Number.isFinite(d.character_count) ? d.character_count : null,
        limite: Number.isFinite(d.character_limit) ? d.character_limit : null,
        renueva: Number.isFinite(d.next_character_count_reset_unix) ? d.next_character_count_reset_unix * 1000 : null,
      };
    } catch { return null; }
  },

  async voces() {
    if (!plan) await this.cuenta();
    const gratis = /^free$/i.test(plan);
    const voces = [];
    let pagina = "";
    for (let i = 0; i < 3; i++) { // hasta 300 voces de la cuenta
      const res = await pedir(`${base()}/v2/voices?page_size=100${pagina ? `&next_page_token=${encodeURIComponent(pagina)}` : ""}`, { headers: { "xi-api-key": config.voz.elevenKey } }, opciones());
      const datos = await res.json();
      for (const v of datos.voices || []) {
        const e = v.labels || {};
        const es = (v.verified_languages || []).filter((l) => /^es/i.test(l.language || "") || /^es/i.test(l.locale || ""));
        const propia = /^(es|spanish|español)/i.test(e.language || "");
        if (!es.length && !propia) continue; // solo voces que su dueño marcó como aptas para español
        const pista = [e.accent, ...es.map((l) => l.accent), v.description].filter(Boolean).join(" ");
        const idioma = es.map((l) => l.locale).find((l) => /^es-/i.test(l || "")) || ACENTOS.find(([p]) => p.test(pista))?.[1] || "es";
        const reservada = gratis && v.sharing?.free_users_allowed === false;
        const veces = Number(v.sharing?.rate) > 1 ? Number(v.sharing.rate) : 0;
        voces.push({
          id: `elevenlabs:${v.voice_id}`, servicio: "elevenlabs", clave: v.voice_id,
          nombre: String(v.name || "Voz").split(/\s+[-–—]\s+/)[0].slice(0, 40),
          idioma, pais: pais(idioma), nativa: propia || /^es-/i.test(idioma), genero: genero(e.gender),
          calidad: 3, estilos: [], controles: ["velocidad", "estabilidad", "expresividad"],
          orden: /middle|adult|madur/i.test(e.age || "") ? 10 : 50,
          plan: reservada ? "no" : "creditos",
          nota: reservada ? "Su dueño la reserva a planes de pago de ElevenLabs."
            : `Gasta créditos del plan de ElevenLabs${veces ? ` (esta voz gasta ${String(veces).replace(".", ",")} veces más)` : ""}.`,
        });
      }
      if (!datos.has_more || !datos.next_page_token) break;
      pagina = datos.next_page_token;
    }
    return voces;
  },

  async sintetizar(voz, texto, a, { espera } = {}) {
    const voice_settings = { speed: entre(a.velocidad, 0.7, 1.2, 1) };
    if (a.estabilidad != null) voice_settings.stability = entre(a.estabilidad, 0, 1, 0.5);
    if (a.expresividad != null) voice_settings.style = entre(a.expresividad, 0, 1, 0);
    const enviar = (m) => pedir(`${base()}/v1/text-to-speech/${encodeURIComponent(voz.clave)}/stream?output_format=mp3_44100_128`, {
      method: "POST", headers: { "xi-api-key": config.voz.elevenKey, "Content-Type": "application/json" },
      body: JSON.stringify({ text: texto, model_id: m, ...(m === "eleven_multilingual_v2" ? {} : { language_code: "es" }), voice_settings }),
    }, opciones(espera));
    const candidatos = [...new Set([modelo || config.voz.elevenModelo, ...MODELOS])];
    let ultimo;
    for (const m of candidatos) {
      try {
        const res = await enviar(m);
        modelo = m;
        return Buffer.from(await res.arrayBuffer());
      } catch (err) {
        ultimo = err;
        if (![400, 404, 422].includes(err.http) || err.motivo !== "servicio") throw err; // solo se cambia de modelo si el servicio rechazó la petición
      }
    }
    throw ultimo;
  },

  /** Para las pruebas */
  reiniciar() { modelo = ""; plan = ""; },
};
