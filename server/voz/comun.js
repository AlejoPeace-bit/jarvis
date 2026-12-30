// Lo que comparten los adaptadores de voz: el contrato que cumplen, los errores y la forma de pedir.
// La capa de voz (index.js) solo conoce este contrato; lo propio de cada servicio vive en su adaptador.
import { config } from "../config.js";

/**
 * CONTRATO DE UN ADAPTADOR. Un archivo por servicio; para sumar otro basta escribirlo y añadirlo a la lista de index.js.
 *
 * @typedef {object} Adaptador
 * @property {string} id                 identificador estable ("azure", "google", "elevenlabs")
 * @property {string} nombre             cómo se le dice en pantalla
 * @property {string[]} variables        nombres de las variables de entorno que necesita (nunca sus valores)
 * @property {() => string[]} faltan     cuáles de esas variables no están puestas; vacío = configurado
 * @property {() => Promise<Voz[]>} voces                      las voces en español de la cuenta
 * @property {(voz: Voz, texto: string, ajustes: Ajustes, o: { espera: number }) => Promise<Buffer>} sintetizar   devuelve MP3
 * @property {() => Promise<Cuenta|null>} [cuenta]             plan y consumo que informa el propio servicio, si lo informa
 * @property {{ dia: number, mes: number }} limites            límites internos de fábrica, en caracteres (0 = sin límite)
 * @property {Oficial} oficial           condiciones comerciales de referencia: no las mide Jarvis
 *
 * @typedef {object} Voz
 * @property {string} id                 "<servicio>:<clave>"
 * @property {string} servicio
 * @property {string} clave              nombre de la voz dentro del servicio (no viaja a la pantalla)
 * @property {string} nombre
 * @property {string} idioma             es-CO, es-MX, es-US, es-ES… («es» si no se sabe)
 * @property {string} pais
 * @property {boolean} nativa            false = voz multilingüe que habla español con ese acento
 * @property {"masculina"|"femenina"|"neutra"} genero
 * @property {1|2|3} calidad             2 = natural, 3 = muy natural
 * @property {string[]} estilos
 * @property {string[]} controles        qué se le puede ajustar de verdad: velocidad, tono, estilo, estabilidad, expresividad
 * @property {"gratis"|"creditos"|"duda"|"no"} plan            cómo encaja en el plan contratado
 * @property {string} nota               esa compatibilidad, dicha en una frase
 * @property {number} [orden]            desempate dentro del servicio
 *
 * @typedef {{ velocidad: number, tono: number, estilo: string, estabilidad: number|null, expresividad: number|null }} Ajustes
 * @typedef {{ plan: string, usados: number|null, limite: number|null, renueva: number|null }} Cuenta
 * @typedef {{ gratis: string, cargos: string, restricciones: string, fuente: string, verificado: string }} Oficial
 */

export const ESPERA_MS = 12_000;
export const AGENTE = "jarvis-casa";

const PAISES = (() => { try { return new Intl.DisplayNames(["es"], { type: "region" }); } catch { return null; } })();
export function pais(idioma) {
  const zona = String(idioma || "").split("-")[1] || "";
  if (!zona) return "";
  try { return PAISES?.of(zona.toUpperCase()) || zona; } catch { return zona; }
}
const LATINA = /^es-(?!ES$)/i;
/** Qué tan cerca está un acento del que se busca: Colombia, resto de Latinoamérica, sin dato, España. */
export const acento = (idioma) => (/^es-CO$/i.test(idioma) ? 3 : LATINA.test(idioma) ? 2 : /^es-ES$/i.test(idioma) ? 0 : 1);
const ORDEN_IDIOMA = [/^es-CO$/i, /^es-MX$/i, /^es-US$/i, /^es-419$/i, LATINA, /^es/i];
export const mejorIdioma = (lista) => { for (const p of ORDEN_IDIOMA) { const x = lista.find((l) => p.test(l)); if (x) return x; } return ""; };
export const entre = (n, min, max, porDefecto) => (Number.isFinite(Number(n)) ? Math.min(max, Math.max(min, Number(n))) : porDefecto);
export const genero = (g) => (/^(male|masc)/i.test(g || "") ? "masculina" : /^(female|fem)/i.test(g || "") ? "femenina" : "neutra");

/**
 * Por qué no se pudo. `motivo`:
 *   sin_servicio · clave (la rechazaron) · permiso (la clave no alcanza o el servicio no está activado) ·
 *   plan (el plan contratado no incluye eso) · limite (cuota o ritmo del servicio) · tope (límite interno de Jarvis) ·
 *   voz · texto · servicio (caído, lento o respuesta rara)
 */
export class ErrorDeVoz extends Error {
  constructor(mensaje, motivo = "servicio", estado = 502) { super(mensaje); this.motivo = motivo; this.estado = estado; }
}

/** Ninguna clave debe aparecer en un mensaje, un registro o una respuesta, ni siquiera si un servicio la devuelve en su error. */
export function sinClaves(texto) {
  let t = String(texto ?? "");
  for (const clave of [config.voz.azureKey, config.voz.googleKey, config.voz.elevenKey]) {
    if (clave && clave.length >= 6) t = t.split(clave).join("[clave]");
  }
  return t;
}

/**
 * Hace una petición a un servicio de voz y traduce sus fallos a un ErrorDeVoz.
 * `explicar(estado, cuerpo)` es del adaptador: devuelve { mensaje, motivo, pausa? } cuando reconoce el error, o nada.
 */
export async function pedir(url, opciones = {}, { quien = "El servicio de voz", explicar, espera = ESPERA_MS, pista = "" } = {}) {
  let res;
  try {
    res = await fetch(url, { ...opciones, signal: AbortSignal.timeout(espera) });
  } catch (err) {
    const tarde = err?.name === "TimeoutError";
    const e = new ErrorDeVoz(`${quien} no respondió${tarde ? " a tiempo" : ""}.${!tarde && pista ? " " + pista : ""}`);
    e.sinConexion = !tarde;
    throw e;
  }
  if (res.ok) return res;
  const cuerpo = sinClaves((await res.text().catch(() => "")).slice(0, 600));
  const propio = explicar?.(res.status, cuerpo);
  let error;
  if (propio) error = new ErrorDeVoz(propio.mensaje, propio.motivo);
  else if (res.status === 401 || res.status === 403) error = new ErrorDeVoz(`${quien} rechazó la clave.`, "clave");
  else if (res.status === 429) error = new ErrorDeVoz(`${quien} llegó a su límite de uso.`, "limite");
  else error = new ErrorDeVoz(`${quien} respondió con un error (${res.status}).`);
  if (propio?.pausa) error.pausa = propio.pausa;
  error.http = res.status; error.detalle = cuerpo;
  throw error;
}
