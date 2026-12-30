// Registro por etapas de lo que Jarvis oye, para saber dónde se tuerce una frase:
//   A audio recibido · B texto reconocido · C texto enviado a la IA · D herramientas elegidas · E acción o respuesta.
// Vive solo en la memoria del servidor y nunca guarda audio. De cada turno conserva siempre datos sin contenido
// (duración, nivel, seguridad, tiempos, resultado). El texto de lo que se dijo solo se conserva mientras esté
// encendido el modo de diagnóstico, que enciende la clave principal y se apaga solo: al apagarse, el texto se borra.
import crypto from "node:crypto";

const MAX_TURNOS = 40;
export const MODO_MINUTOS = 30;

let turnos = []; // el más reciente al final
let modo = { hasta: 0 };
let reloj = null;

const acotar = (v, min, max) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : null);
const redondo = (v, min, max, dec = 0) => { const n = acotar(Number(v), min, max); return n == null ? null : Math.round(n * 10 ** dec) / 10 ** dec; };
const siNo = (v) => (v === true ? true : v === false ? false : null);
const CORTES = new Set(["silencio", "toque", "tope", "sin_voz", "sin_medidor"]);

/** ¿Está encendido el modo de diagnóstico? Si ya venció, lo apaga y borra el texto guardado. */
export function modoActivo() {
  if (modo.hasta && Date.now() >= modo.hasta) fijarModo(false);
  return modo.hasta > Date.now();
}

/** Enciende o apaga el modo de diagnóstico. Al apagarlo (o al vencer) se borra el texto de todos los turnos. */
export function fijarModo(activo) {
  clearTimeout(reloj); reloj = null;
  if (activo) {
    modo = { hasta: Date.now() + MODO_MINUTOS * 60_000 };
    reloj = setTimeout(() => fijarModo(false), MODO_MINUTOS * 60_000);
    reloj.unref?.();
  } else {
    modo = { hasta: 0 };
    for (const t of turnos) for (const etapa of ["B", "C", "E"]) if (t[etapa]) delete t[etapa].texto;
  }
  return estadoDelModo();
}
const estadoDelModo = () => ({ activo: modoActivo(), hasta: modoActivo() ? modo.hasta : 0, minutos: MODO_MINUTOS });

/**
 * Lo que la pantalla cuenta de la grabación (cabecera X-Captura). Viene de un navegador, así que solo se
 * aceptan números dentro de rango, síes y noes, y palabras de una lista: nunca texto libre.
 */
export function leerCaptura(cabecera) {
  let c;
  try { c = JSON.parse(String(cabecera || "").slice(0, 600)); } catch { return {}; }
  if (!c || typeof c !== "object") return {};
  const f = c.filtros && typeof c.filtros === "object" ? c.filtros : {};
  const limpio = {
    nivel: redondo(c.nivel, -120, 0, 1), // volumen medio de la voz, en dBFS
    pico: redondo(c.pico, -120, 0, 1),
    ruido: redondo(c.ruido, -120, 0, 1), // ruido del lugar, en dBFS
    vozMs: redondo(c.vozMs, 0, 60_000),
    duraMs: redondo(c.duraMs, 0, 120_000),
    arranqueMs: redondo(c.arranqueMs, 0, 60_000), // de la activación a que la grabadora empieza
    colaMs: redondo(c.colaMs, 0, 60_000), // silencio grabado después de la última voz
    hz: redondo(c.hz, 0, 384_000),
    canales: redondo(c.canales, 0, 8),
    corte: CORTES.has(c.corte) ? c.corte : null,
    seguimiento: siNo(c.seguimiento),
    filtros: { eco: siNo(f.eco), ruido: siNo(f.ruido), ganancia: siNo(f.ganancia) },
  };
  return Object.fromEntries(Object.entries(limpio).filter(([, v]) => v != null));
}

function guardar(turno) {
  turnos.push(turno);
  if (turnos.length > MAX_TURNOS) turnos = turnos.slice(-MAX_TURNOS);
  return turno;
}
const buscar = (id) => (typeof id === "string" ? turnos.find((t) => t.id === id) : null);

/** Etapa A: llegó un audio. Devuelve el número del turno, que la pantalla repite al mandar el texto a la IA. */
export function abrir({ rol = "", origen = "voz", A = {} } = {}) {
  const t = guardar({ id: crypto.randomBytes(6).toString("hex"), ts: Date.now(), origen, canal: rol === "panel" ? "panel" : "app", A, B: null, C: null, D: null, E: null });
  return t.id;
}

/** Etapa B: lo que devolvió el motor (resultado de `transcribirDetalle`) o por qué falló. */
export function anotarB(id, r = {}) {
  const t = buscar(id);
  if (!t) return;
  if (r.error) { t.B = { error: String(r.error).slice(0, 20), ms: redondo(r.ms, 0, 600_000) }; return; }
  const tramos = Array.isArray(r.tramos) ? r.tramos : [];
  t.B = {
    servicio: r.servicio || null, modelo: r.modelo || null, contexto: r.contexto !== false,
    ms: redondo(r.ms, 0, 600_000), segundos: redondo(r.segundos, 0, 3600, 1),
    seguridad: redondo(r.seguridad, -20, 0, 2), sinVoz: redondo(r.sinVoz, 0, 1, 2),
    tramos: tramos.length, descartados: tramos.filter((x) => x.descartado).length,
    motivo: r.text ? "" : String(r.motivo || "vacío").slice(0, 30),
    caracteres: String(r.text || "").length,
  };
  if (modoActivo() && r.text) t.B.texto = String(r.text).slice(0, 600);
}

/**
 * Etapas C, D y E: lo que se le mandó a la IA, qué herramientas eligió y cómo terminó. Si el texto no vino de
 * un audio (alguien escribió), se abre un turno sin etapas A ni B y nunca se guarda su contenido.
 */
export function anotarChat(id, { rol = "", texto = "", ms, acciones = [], respuesta = "", error = false } = {}) {
  let t = buscar(id);
  // Un turno ya respondido no se pisa: un número repetido abre otro
  if (t?.E) t = null;
  if (!t) t = guardar({ id: crypto.randomBytes(6).toString("hex"), ts: Date.now(), origen: "texto", canal: rol === "panel" ? "panel" : "app", A: null, B: null, C: null, D: null, E: null });
  const conTexto = modoActivo() && t.origen === "voz";
  t.C = { caracteres: String(texto || "").length };
  if (conTexto) t.C.texto = String(texto || "").slice(0, 600);
  const usadas = (Array.isArray(acciones) ? acciones : []).slice(0, 12).map((a) => ({ herramienta: String(a.tool || "").slice(0, 40), ok: a.ok !== false, ms: redondo(a.ms, 0, 600_000) }));
  t.D = { herramientas: usadas.map((a) => a.herramienta) };
  t.E = { resultado: error ? "error" : usadas.length ? "accion" : "respuesta", acciones: usadas, ms: redondo(ms, 0, 600_000), caracteres: String(respuesta || "").length };
  if (conTexto && respuesta) t.E.texto = String(respuesta).slice(0, 600);
  return t.id;
}

/**
 * Lo que ve la pantalla. El texto solo sale con el modo de diagnóstico encendido: la clave principal ve el de
 * todos los turnos de voz; la tablet, el de sus propios turnos (es lo mismo que ya mostró en pantalla).
 */
export function estado({ rol = "" } = {}) {
  const activo = modoActivo();
  const ve = (t) => activo && (rol === "admin" || t.canal === "panel");
  const etapa = (e, conTexto) => { if (!e) return null; const { texto, ...resto } = e; return conTexto && texto != null ? { ...resto, texto } : resto; };
  return {
    modo: estadoDelModo(),
    turnos: [...turnos].reverse().map((t) => ({ id: t.id, ts: t.ts, origen: t.origen, canal: t.canal, A: t.A, B: etapa(t.B, ve(t)), C: etapa(t.C, ve(t)), D: t.D, E: etapa(t.E, ve(t)) })),
  };
}

export function borrar() { turnos = []; }

// ---------- prueba guiada: comparar lo leído con lo reconocido ----------
const NUMEROS = { cero: "0", un: "1", uno: "1", una: "1", dos: "2", tres: "3", cuatro: "4", cinco: "5", seis: "6", siete: "7", ocho: "8", nueve: "9", diez: "10" };
const palabras = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ñ ]+/g, " ").split(/\s+/).filter(Boolean).map((p) => NUMEROS[p] || p);

/**
 * Compara la frase que se pidió leer con la que reconoció el motor, palabra por palabra, sin contar tildes,
 * mayúsculas ni signos. Devuelve cuántas palabras de la frase acertó y cuáles falló.
 */
export function comparar(esperado, reconocido) {
  const a = palabras(esperado), b = palabras(reconocido);
  // Distancia de edición entre las dos listas de palabras, guardando el camino
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  const marcas = [];
  let i = a.length, j = b.length, sobrantes = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && d[i][j] === d[i - 1][j - 1]) { marcas.unshift({ palabra: a[i - 1], ok: true }); i--; j--; }
    else if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + 1) { marcas.unshift({ palabra: a[i - 1], ok: false, oyo: b[j - 1] }); i--; j--; }
    else if (i > 0 && d[i][j] === d[i - 1][j] + 1) { marcas.unshift({ palabra: a[i - 1], ok: false, oyo: "" }); i--; }
    else { sobrantes++; j--; }
  }
  const aciertos = marcas.filter((m) => m.ok).length;
  return { palabras: a.length, aciertos, sobrantes, exacta: a.length > 0 && aciertos === a.length && sobrantes === 0, marcas };
}

/** Solo para pruebas: deja el registro como recién arrancado. */
export function reiniciar() { clearTimeout(reloj); reloj = null; turnos = []; modo = { hasta: 0 }; }
