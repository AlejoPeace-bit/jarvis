// La voz de Jarvis generada en el servidor: catálogo de voces, elección guardada y síntesis.
// Las claves de los servicios viven solo aquí (variables de entorno); la pantalla pide audio, nunca claves.
// Sin ningún servicio configurado, la pantalla sigue hablando con la voz del aparato.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

const ESPERA_MS = 12_000;
const CATALOGO_MS = 6 * 3600_000; // la lista de voces de cada servicio se vuelve a pedir cada seis horas
const AGENTE = "jarvis-casa";
const ARCHIVO = () => path.join(config.dataDir, "voz.json");
// La muestra no lleva el nombre del asistente, para que no se despierte a sí mismo al oírla
export const MUESTRA = "Hola. Soy la voz de esta casa. Estoy atento a las luces, a la agenda y a lo que necesites. ¿En qué te ayudo?";
export const MAX_TEXTO = 700; // caracteres por petición: la pantalla manda la respuesta por frases

// ---------- utilidades ----------
const PAISES = (() => { try { return new Intl.DisplayNames(["es"], { type: "region" }); } catch { return null; } })();
function pais(idioma) {
  const zona = String(idioma || "").split("-")[1] || "";
  if (!zona) return "";
  try { return PAISES?.of(zona.toUpperCase()) || zona; } catch { return zona; }
}
const LATINA = /^es-(?!ES$)/i;
/** Qué tan cerca está un acento del que se busca: Colombia, resto de Latinoamérica, sin dato, España. */
const acento = (idioma) => (/^es-CO$/i.test(idioma) ? 3 : LATINA.test(idioma) ? 2 : /^es-ES$/i.test(idioma) ? 0 : 1);
const ORDEN_IDIOMA = [/^es-CO$/i, /^es-MX$/i, /^es-US$/i, /^es-419$/i, LATINA, /^es/i];
const mejorIdioma = (lista) => { for (const p of ORDEN_IDIOMA) { const x = lista.find((l) => p.test(l)); if (x) return x; } return ""; };
const entre = (n, min, max, porDefecto) => (Number.isFinite(Number(n)) ? Math.min(max, Math.max(min, Number(n))) : porDefecto);

class ErrorDeVoz extends Error {
  constructor(mensaje, motivo = "servicio", estado = 502) { super(mensaje); this.motivo = motivo; this.estado = estado; }
}

async function pedir(url, opciones = {}, quien = "El servicio de voz") {
  let res;
  try {
    res = await fetch(url, { ...opciones, signal: AbortSignal.timeout(ESPERA_MS) });
  } catch (err) {
    throw new ErrorDeVoz(`${quien} no respondió${err?.name === "TimeoutError" ? " a tiempo" : ""}.`);
  }
  if (res.ok) return res;
  const cuerpo = (await res.text().catch(() => "")).slice(0, 300);
  if (res.status === 401 || res.status === 403) throw new ErrorDeVoz(`${quien} rechazó la clave.`, "clave");
  if (res.status === 429) throw new ErrorDeVoz(`${quien} llegó a su límite de uso.`, "limite");
  const error = new ErrorDeVoz(`${quien} respondió con un error (${res.status}).`);
  error.http = res.status; error.detalle = cuerpo;
  throw error;
}

// ---------- Azure Speech ----------
const xml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const porcentaje = (n) => `${n >= 0 ? "+" : ""}${Math.round(n)}%`;
const azure = {
  id: "azure",
  nombre: "Azure",
  activo: () => Boolean(config.voz.azureKey && config.voz.azureRegion),
  base: () => config.voz.azureUrl || `https://${config.voz.azureRegion}.tts.speech.microsoft.com`,
  async voces() {
    const res = await pedir(`${this.base()}/cognitiveservices/voices/list`, { headers: { "Ocp-Apim-Subscription-Key": config.voz.azureKey } }, "Azure");
    const lista = await res.json();
    const voces = [];
    for (const v of Array.isArray(lista) ? lista : []) {
      if (v.Gender !== "Male" || /deprecat/i.test(v.Status || "")) continue;
      const nativa = /^es-/i.test(v.Locale || "");
      // Las voces multilingües de otro idioma también hablan español, con el acento que se les pida
      const idioma = nativa ? v.Locale : mejorIdioma((v.SecondaryLocaleList || []).map((l) => (typeof l === "string" ? l : l?.Name || "")));
      if (!idioma) continue;
      const alta = /dragonhd|:.*hd/i.test(v.ShortName || "") || /hd/i.test(v.VoiceType || "");
      const multi = /multilingual/i.test(v.ShortName || "");
      voces.push({
        id: `azure:${v.ShortName}`, servicio: "azure", clave: v.ShortName,
        nombre: String(v.LocalName || v.DisplayName || v.ShortName).replace(/\s*Multilingual\s*/i, "").replace(/:.*$/, "").trim(),
        idioma, pais: pais(idioma), nativa,
        calidad: alta || multi ? 3 : 2,
        estilos: Array.isArray(v.StyleList) ? v.StyleList.slice(0, 12) : [],
        controles: alta ? ["velocidad"] : ["velocidad", "tono", ...(v.StyleList?.length ? ["estilo"] : [])],
        modo: alta ? "hd" : multi && !nativa ? "multi" : "normal",
      });
    }
    return voces;
  },
  ssml(voz, texto, a, simple) {
    let dentro = xml(texto);
    if (!simple) {
      const prosodia = [a.velocidad !== 1 ? `rate='${porcentaje((a.velocidad - 1) * 100)}'` : "", voz.controles.includes("tono") && a.tono ? `pitch='${porcentaje(a.tono)}'` : ""].filter(Boolean).join(" ");
      if (prosodia) dentro = `<prosody ${prosodia}>${dentro}</prosody>`;
      if (a.estilo && voz.estilos.includes(a.estilo)) dentro = `<mstts:express-as style='${xml(a.estilo)}'>${dentro}</mstts:express-as>`;
    }
    if (voz.modo === "multi") dentro = `<lang xml:lang='${xml(voz.idioma)}'>${dentro}</lang>`;
    return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xmlns:mstts='https://www.w3.org/2001/mstts' xml:lang='${xml(voz.idioma)}'><voice name='${xml(voz.clave)}'>${dentro}</voice></speak>`;
  },
  async sintetizar(voz, texto, a) {
    const enviar = (simple) => pedir(`${this.base()}/cognitiveservices/v1`, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": config.voz.azureKey, "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3", "User-Agent": AGENTE },
      body: this.ssml(voz, texto, a, simple),
    }, "Azure");
    let res;
    try { res = await enviar(false); } catch (err) {
      // Algunas voces no admiten todos los ajustes: se reintenta una vez con el texto solo
      if (err.http !== 400) throw err;
      res = await enviar(true);
    }
    return Buffer.from(await res.arrayBuffer());
  },
};

// ---------- Google Cloud Text-to-Speech ----------
// Entre las Chirp 3 HD, primero las de timbre más sereno; el resto conserva el orden del servicio.
const GOOGLE_PRIMERO = ["Algieba", "Charon", "Schedar", "Sadaltager", "Iapetus", "Orus"];
const google = {
  id: "google",
  nombre: "Google",
  activo: () => Boolean(config.voz.googleKey),
  base: () => config.voz.googleUrl || "https://texttospeech.googleapis.com",
  cabeceras: () => ({ "X-Goog-Api-Key": config.voz.googleKey, "Content-Type": "application/json" }),
  async voces() {
    const voces = [];
    for (const idioma of ["es-US", "es-ES"]) {
      const res = await pedir(`${this.base()}/v1/voices?languageCode=${idioma}`, { headers: this.cabeceras() }, "Google");
      for (const v of (await res.json()).voices || []) {
        if (v.ssmlGender !== "MALE") continue;
        const chirp = /Chirp3-HD-(.+)$/.exec(v.name || "");
        const neural = /-(Neural2|Studio)-(.+)$/.exec(v.name || "");
        if (!chirp && !neural) continue; // las voces antiguas (Standard, WaveNet) no dan la talla
        voces.push({
          id: `google:${v.name}`, servicio: "google", clave: v.name,
          nombre: chirp ? chirp[1] : `${neural[1]} ${neural[2]}`,
          idioma, pais: pais(idioma), nativa: true,
          calidad: chirp ? 3 : 2, estilos: [],
          controles: chirp ? ["velocidad"] : ["velocidad", "tono"],
          orden: chirp ? (GOOGLE_PRIMERO.indexOf(chirp[1]) + 1 || 50) : 90,
        });
      }
    }
    return voces;
  },
  async sintetizar(voz, texto, a) {
    const audioConfig = { audioEncoding: "MP3", speakingRate: a.velocidad };
    if (voz.controles.includes("tono") && a.tono) audioConfig.pitch = Math.round((a.tono / 100) * 12 * 10) / 10; // semitonos
    const res = await pedir(`${this.base()}/v1/text:synthesize`, {
      method: "POST", headers: this.cabeceras(),
      body: JSON.stringify({ input: { text: texto }, voice: { languageCode: voz.idioma, name: voz.clave }, audioConfig }),
    }, "Google");
    const { audioContent } = await res.json();
    if (!audioContent) throw new ErrorDeVoz("Google respondió sin audio.");
    return Buffer.from(audioContent, "base64");
  },
};

// ---------- ElevenLabs ----------
const ACENTOS = [[/colomb/i, "es-CO"], [/m[eé]xic/i, "es-MX"], [/argent/i, "es-AR"], [/chil/i, "es-CL"], [/per[uú]/i, "es-PE"], [/venez/i, "es-VE"], [/latin|latam|neutr/i, "es-419"], [/spain|españ|peninsular|castil/i, "es-ES"]];
const MODELOS_ELEVEN = ["eleven_flash_v2_5", "eleven_multilingual_v2"]; // respaldo si el modelo configurado no se acepta
let modeloEleven = "";
const eleven = {
  id: "elevenlabs",
  nombre: "ElevenLabs",
  activo: () => Boolean(config.voz.elevenKey),
  base: () => config.voz.elevenUrl || "https://api.elevenlabs.io",
  async voces() {
    const voces = [];
    let pagina = "";
    for (let i = 0; i < 3; i++) { // hasta 300 voces de la cuenta
      const res = await pedir(`${this.base()}/v2/voices?page_size=100${pagina ? `&next_page_token=${encodeURIComponent(pagina)}` : ""}`, { headers: { "xi-api-key": config.voz.elevenKey } }, "ElevenLabs");
      const datos = await res.json();
      for (const v of datos.voices || []) {
        const e = v.labels || {};
        if (e.gender && !/^(male|masculin)/i.test(e.gender)) continue;
        const es = (v.verified_languages || []).filter((l) => /^es/i.test(l.language || "") || /^es/i.test(l.locale || ""));
        const propia = /^(es|spanish|español)/i.test(e.language || "");
        if (!es.length && !propia) continue; // solo voces que su dueño marcó como aptas para español
        const pista = [e.accent, ...es.map((l) => l.accent), v.description].filter(Boolean).join(" ");
        const idioma = es.map((l) => l.locale).find((l) => /^es-/i.test(l || "")) || ACENTOS.find(([p]) => p.test(pista))?.[1] || "es";
        voces.push({
          id: `elevenlabs:${v.voice_id}`, servicio: "elevenlabs", clave: v.voice_id,
          nombre: String(v.name || "Voz").split(/\s+[-–—]\s+/)[0].slice(0, 40),
          idioma, pais: pais(idioma), nativa: propia || /^es-/i.test(idioma),
          calidad: 3, estilos: [], controles: ["velocidad", "estabilidad", "expresividad"],
          orden: /middle|adult|madur/i.test(e.age || "") ? 10 : 50,
        });
      }
      if (!datos.has_more || !datos.next_page_token) break;
      pagina = datos.next_page_token;
    }
    return voces;
  },
  async sintetizar(voz, texto, a) {
    const voice_settings = { speed: entre(a.velocidad, 0.7, 1.2, 1) };
    if (a.estabilidad != null) voice_settings.stability = entre(a.estabilidad, 0, 1, 0.5);
    if (a.expresividad != null) voice_settings.style = entre(a.expresividad, 0, 1, 0);
    const enviar = (modelo) => pedir(`${this.base()}/v1/text-to-speech/${encodeURIComponent(voz.clave)}/stream?output_format=mp3_44100_128`, {
      method: "POST", headers: { "xi-api-key": config.voz.elevenKey, "Content-Type": "application/json" },
      body: JSON.stringify({ text: texto, model_id: modelo, ...(modelo === "eleven_multilingual_v2" ? {} : { language_code: "es" }), voice_settings }),
    }, "ElevenLabs");
    const candidatos = [...new Set([modeloEleven || config.voz.elevenModelo, ...MODELOS_ELEVEN])];
    let ultimo;
    for (const modelo of candidatos) {
      try {
        const res = await enviar(modelo);
        modeloEleven = modelo;
        return Buffer.from(await res.arrayBuffer());
      } catch (err) {
        ultimo = err;
        if (![400, 404, 422].includes(err.http)) throw err; // solo se cambia de modelo si el servicio rechazó la petición
      }
    }
    throw ultimo;
  },
};

const SERVICIOS = [azure, google, eleven];
const servicio = (id) => SERVICIOS.find((s) => s.id === id);

// ---------- catálogo ----------
const catalogos = new Map(); // servicio → { voces, cuando, error }
async function vocesDe(s) {
  const previo = catalogos.get(s.id);
  if (previo && Date.now() - previo.cuando < (previo.error ? 60_000 : CATALOGO_MS)) return previo;
  try {
    const voces = await s.voces();
    catalogos.set(s.id, { voces, cuando: Date.now(), error: "" });
  } catch (err) {
    console.warn(`[voz] ${s.nombre}: ${err.message}`, err.detalle || "");
    // Si ya se tenía la lista, se sigue usando: un tropiezo del servicio no deja a Jarvis sin voz
    catalogos.set(s.id, { voces: previo?.voces || [], cuando: Date.now(), error: err.message });
  }
  return catalogos.get(s.id);
}

/**
 * Orden de las voces. Primero una voz colombiana, pero solo si es de calidad; después manda la calidad y,
 * a igual calidad, el acento más cercano. Nunca gana una voz floja por el solo hecho de ser latina.
 */
export function puntaje(v) {
  const a = acento(v.idioma);
  return (a === 3 && v.calidad >= 2 ? 100 : 0) + v.calidad * 10 + a * 2 + (v.nativa ? 1 : 0);
}
const ordenar = (voces) => [...voces].sort((x, y) => puntaje(y) - puntaje(x) || (x.orden || 50) - (y.orden || 50) || x.nombre.localeCompare(y.nombre, "es"));

async function catalogo() {
  const activos = SERVICIOS.filter((s) => s.activo());
  const listas = await Promise.all(activos.map(vocesDe));
  return {
    voces: ordenar(listas.flatMap((l) => l.voces)),
    servicios: SERVICIOS.map((s) => ({ id: s.id, nombre: s.nombre, activo: s.activo(), error: s.activo() ? catalogos.get(s.id)?.error || "" : "" })),
  };
}

// ---------- elección guardada ----------
const AJUSTES = { velocidad: 1, tono: 0, estilo: "", estabilidad: null, expresividad: null };
function limpiarAjustes(a = {}) {
  return {
    velocidad: entre(a.velocidad, 0.7, 1.3, 1),
    tono: entre(a.tono, -20, 20, 0),
    estilo: typeof a.estilo === "string" ? a.estilo.slice(0, 40) : "",
    estabilidad: a.estabilidad == null ? null : entre(a.estabilidad, 0, 1, null),
    expresividad: a.expresividad == null ? null : entre(a.expresividad, 0, 1, null),
  };
}
let guardado = null;
function leer() {
  if (guardado) return guardado;
  try {
    const crudo = JSON.parse(fs.readFileSync(ARCHIVO(), "utf8"));
    guardado = { voz: typeof crudo.voz === "string" ? crudo.voz : "", ajustes: limpiarAjustes(crudo.ajustes) };
  } catch { guardado = { voz: "", ajustes: { ...AJUSTES } }; }
  return guardado;
}

// ---------- gasto del día ----------
// Tope de caracteres generados por día, para que un descuido no se convierta en una cuenta por pagar.
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(new Date());
let uso = { dia: "", caracteres: 0 };
function gastar(n) {
  if (uso.dia !== hoy()) uso = { dia: hoy(), caracteres: 0 };
  const limite = config.voz.limiteDiario;
  if (limite > 0 && uso.caracteres + n > limite) throw new ErrorDeVoz("Se alcanzó el tope diario de la voz natural.", "tope", 429);
  uso.caracteres += n;
}

// ---------- síntesis ----------
const memoria = new Map(); // audio ya generado (muestras y frases repetidas): no se paga dos veces
const MAX_MEMORIA = 150;
const enCurso = new Map(); // si dos pantallas piden lo mismo a la vez, se genera una sola vez

export const voz = {
  /** ¿Hay al menos un servicio de voz configurado? */
  disponible: () => SERVICIOS.some((s) => s.activo()),
  resumen: () => SERVICIOS.filter((s) => s.activo()).map((s) => s.nombre),

  /** Todo lo que la pantalla necesita para la sección «Identidad de voz». */
  async estado() {
    const { voces, servicios } = await catalogo();
    const { voz: elegida, ajustes } = leer();
    const publicas = voces.map(({ clave, modo, orden, ...v }) => ({ ...v, etiqueta: v.calidad >= 3 ? "Muy natural" : "Natural" }));
    if (uso.dia !== hoy()) uso = { dia: hoy(), caracteres: 0 };
    return {
      activa: voces.length > 0,
      servicios,
      voces: publicas,
      elegida: voces.some((v) => v.id === elegida) ? elegida : "",
      recomendada: voces[0]?.id || "",
      ajustes,
      muestra: MUESTRA,
      uso: { hoy: uso.caracteres, tope: config.voz.limiteDiario },
    };
  },

  /** Guarda la voz y sus ajustes. La voz debe existir en el catálogo; vacía significa «la recomendada». */
  async guardar({ voz: id, ajustes } = {}) {
    const { voces } = await catalogo();
    if (id && !voces.some((v) => v.id === id)) throw new ErrorDeVoz("Esa voz no está disponible.", "voz", 400);
    guardado = { voz: id || "", ajustes: limpiarAjustes(ajustes) };
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(ARCHIVO(), JSON.stringify(guardado, null, 2));
    return this.estado();
  },

  /**
   * Convierte un texto en audio MP3 con la voz indicada, la guardada o la recomendada, en ese orden.
   * Devuelve { audio, voz }. Lanza un error con `motivo` cuando no puede, y la pantalla recurre a la voz del aparato.
   */
  async sintetizar(texto, { voz: id, ajustes } = {}) {
    texto = String(texto || "").replace(/\s+/g, " ").trim();
    if (!texto) throw new ErrorDeVoz("Falta el texto.", "texto", 400);
    if (texto.length > MAX_TEXTO) throw new ErrorDeVoz("El texto es muy largo para una sola petición.", "texto", 400);
    if (!this.disponible()) throw new ErrorDeVoz("No hay un servicio de voz configurado.", "sin_servicio", 503);
    const { voces } = await catalogo();
    const guardada = leer();
    const elegida = voces.find((v) => v.id === id) || (id ? null : voces.find((v) => v.id === guardada.voz) || voces[0]);
    if (!elegida) throw new ErrorDeVoz(id ? "Esa voz no está disponible." : "Ningún servicio de voz entregó sus voces.", id ? "voz" : "servicio", id ? 400 : 502);
    const a = limpiarAjustes(ajustes || guardada.ajustes);
    const llave = crypto.createHash("sha1").update(JSON.stringify([elegida.id, a, texto])).digest("hex");
    const listo = memoria.get(llave);
    if (listo) { memoria.delete(llave); memoria.set(llave, listo); return { audio: listo, voz: elegida.id }; }
    if (!enCurso.has(llave)) {
      enCurso.set(llave, (async () => {
        gastar(texto.length);
        const audio = await servicio(elegida.servicio).sintetizar(elegida, texto, a);
        if (!audio?.length) throw new ErrorDeVoz("El servicio de voz respondió sin audio.");
        memoria.set(llave, audio);
        if (memoria.size > MAX_MEMORIA) memoria.delete(memoria.keys().next().value);
        return audio;
      })().finally(() => enCurso.delete(llave)));
    }
    return { audio: await enCurso.get(llave), voz: elegida.id };
  },

  /** Para las pruebas: olvida catálogos, audio y elección en memoria. */
  reiniciar() { catalogos.clear(); memoria.clear(); enCurso.clear(); guardado = null; uso = { dia: "", caracteres: 0 }; modeloEleven = ""; },
};
