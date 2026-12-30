// La capa de voz de Jarvis. Es lo único que el resto del servidor conoce: recibe un texto y devuelve audio.
// Detrás hay un adaptador por servicio (azure.js, google.js, elevenlabs.js) con un contrato común (comun.js),
// una biblioteca unificada de voces, la elección guardada, el respaldo entre servicios y los límites internos.
// El cerebro conversacional, los comandos y la pantalla no saben qué servicio habló.
// Las claves viven solo en variables de entorno del servidor; la pantalla pide audio, nunca claves.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { azure } from "./azure.js";
import { google } from "./google.js";
import { elevenlabs } from "./elevenlabs.js";
import { consumo } from "./consumo.js";
import { ErrorDeVoz, ESPERA_MS, acento, entre, sinClaves } from "./comun.js";

const CATALOGO_MS = 6 * 3600_000; // la lista de voces de cada servicio se vuelve a pedir cada seis horas
const CUENTA_MS = 10 * 60_000;
const ESPERA_CON_RESPALDO = 4500; // si hay otro servicio autorizado detrás, no se espera tanto al primero
const VETO_MS = 6 * 3600_000;
const ARCHIVO = () => path.join(config.dataDir, "voz.json");
// La muestra no lleva el nombre del asistente, para que no se despierte a sí mismo al oírla
export const MUESTRA = "Hola. Soy la voz de esta casa. Estoy atento a las luces, a la agenda y a lo que necesites. ¿En qué te ayudo?";
const FRASE_PRUEBA = "Conexión comprobada. Así suena esta voz.";
export const MAX_TEXTO = 700; // caracteres por petición: la pantalla manda la respuesta por frases

/** Los adaptadores, en el orden en que se muestran. Para sumar un servicio basta añadirlo aquí. */
const SERVICIOS = [azure, google, elevenlabs];
const servicio = (id) => SERVICIOS.find((s) => s.id === id);
const activo = (s) => s.faltan().length === 0;

// ---------- biblioteca de voces ----------
const catalogos = new Map(); // servicio → { voces, cuando, error, motivo }
async function vocesDe(s, { fresco = false } = {}) {
  const previo = catalogos.get(s.id);
  if (!fresco && previo && Date.now() - previo.cuando < (previo.error ? 60_000 : CATALOGO_MS)) return previo;
  try {
    const voces = await s.voces();
    catalogos.set(s.id, { voces, cuando: Date.now(), error: "", motivo: "" });
  } catch (err) {
    console.warn(`[voz] ${s.nombre}: ${sinClaves(err.message)}`, sinClaves(err.detalle || ""));
    // Si ya se tenía la lista, se sigue usando: un tropiezo del servicio no deja a Jarvis sin voz
    catalogos.set(s.id, { voces: previo?.voces || [], cuando: Date.now(), error: err.message, motivo: err.motivo || "servicio", fallo: err });
  }
  return catalogos.get(s.id);
}

/**
 * Orden de las voces. Manda la naturalidad; a igual naturalidad gana el acento más cercano (Colombia,
 * Latinoamérica, sin dato, España) y, después, una voz nativa sobre una multilingüe.
 * Una voz colombiana no pasa por delante de otra claramente más natural.
 */
export function puntaje(v) {
  return v.calidad * 100 + acento(v.idioma) * 10 + (v.nativa ? 1 : 0);
}
const ordenar = (voces) => [...voces].sort((x, y) =>
  Number(y.disponible) - Number(x.disponible) || puntaje(y) - puntaje(x) || (x.orden || 50) - (y.orden || 50) || x.nombre.localeCompare(y.nombre, "es"));

// Voces que el servicio rechazó por el plan o porque ya no existen: se marcan un tiempo para no insistir
const vetos = new Map(); // id de voz → { mensaje, hasta }
const vetada = (id) => { const v = vetos.get(id); if (v && v.hasta < Date.now()) { vetos.delete(id); return null; } return v || null; };

async function catalogo() {
  const listas = await Promise.all(SERVICIOS.filter(activo).map((s) => vocesDe(s)));
  const voces = listas.flatMap((l) => l.voces).map((v) => {
    const veto = vetada(v.id);
    return { ...v, disponible: v.plan !== "no" && !veto, nota: veto ? veto.mensaje : v.nota };
  });
  return ordenar(voces);
}
// La voz que Jarvis propone: la mejor masculina disponible cuyo encaje en el plan no esté en duda. Si no hay
// ninguna así, la mejor masculina; si tampoco, la mejor que haya. No se propone por defecto lo que quizá no suene.
const mejor = (voces, filtro = () => true) => {
  const aptas = voces.filter((v) => v.disponible && filtro(v));
  const hombres = aptas.filter((v) => v.genero === "masculina");
  return hombres.find((v) => v.plan !== "duda") || hombres[0] || aptas.find((v) => v.plan !== "duda") || aptas[0] || null;
};

// ---------- preferencias guardadas ----------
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
const MAX_LIMITE = 50_000_000;
const limite = (n) => (Number.isFinite(Number(n)) && Number(n) >= 0 ? Math.min(MAX_LIMITE, Math.round(Number(n))) : null);
function limpiarLimites(crudo = {}) {
  const limpio = {};
  for (const s of SERVICIOS) {
    const l = crudo?.[s.id];
    if (!l || typeof l !== "object") continue;
    const dia = limite(l.dia), mes = limite(l.mes);
    if (dia != null || mes != null) limpio[s.id] = { ...(dia != null ? { dia } : {}), ...(mes != null ? { mes } : {}) };
  }
  return limpio;
}
let guardado = null;
function leer() {
  if (guardado) return guardado;
  let crudo = {};
  try { crudo = JSON.parse(fs.readFileSync(ARCHIVO(), "utf8")) || {}; } catch {}
  guardado = {
    voz: typeof crudo.voz === "string" ? crudo.voz : "",
    ajustes: limpiarAjustes(crudo.ajustes),
    // Qué otro servicio puede hablar si el principal falla. Vacío = ninguno: nadie lo autorizó.
    respaldo: servicio(crudo.respaldo) ? crudo.respaldo : "",
    limites: limpiarLimites(crudo.limites),
  };
  return guardado;
}
function escribir() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(ARCHIVO(), JSON.stringify(guardado, null, 2));
}

// ---------- límites internos ----------
// Son de Jarvis, para que un descuido no se vuelva una cuenta por pagar. No son la facturación del servicio.
function limitesDe(s) {
  const propios = leer().limites[s.id] || {};
  return {
    dia: propios.dia ?? config.voz.limiteDiario ?? s.limites.dia,
    mes: propios.mes ?? s.limites.mes,
  };
}
function revisarLimites(s, caracteres) {
  const l = limitesDe(s), u = consumo.de(s.id);
  if (l.dia > 0 && u.hoy.caracteres + caracteres > l.dia) throw new ErrorDeVoz(`Se alcanzó el límite diario que Jarvis tiene para ${s.nombre}.`, "tope", 429);
  if (l.mes > 0 && u.mes.caracteres + caracteres > l.mes) throw new ErrorDeVoz(`Se alcanzó el límite mensual que Jarvis tiene para ${s.nombre}.`, "tope", 429);
}

// ---------- pausas ----------
// Tras un fallo, el servicio descansa un rato: las frases siguientes van directo al respaldo en vez de
// esperar otra vez a quien acaba de fallar. Una prueba o una muestra que suene bien lo reactiva.
const pausas = new Map(); // servicio → { hasta, mensaje, motivo }
const enPausa = (id) => { const p = pausas.get(id); if (p && p.hasta < Date.now()) { pausas.delete(id); return null; } return p || null; };
const PAUSA = { clave: 600_000, permiso: 600_000, limite: 60_000, servicio: 60_000 };

function anotarFallo(s, voz, err, { pausar = true } = {}) {
  consumo.sumar(s.id, { errores: 1 });
  consumo.evento("error", s.id, "error", { motivo: err.motivo || "servicio", mensaje: sinClaves(err.message), voz: voz.nombre });
  console.warn(`[voz] ${s.nombre} falló (${err.motivo || "servicio"}): ${sinClaves(err.message)}`, sinClaves(err.detalle || ""));
  if (err.motivo === "plan" || err.motivo === "voz") { vetos.set(voz.id, { mensaje: err.message, hasta: Date.now() + VETO_MS }); return; }
  const ms = pausar && (err.pausa || PAUSA[err.motivo]);
  if (ms) pausas.set(s.id, { hasta: Date.now() + ms, mensaje: err.message, motivo: err.motivo || "servicio" });
}

// ---------- síntesis ----------
const memoria = new Map(); // audio ya generado (muestras y frases repetidas): no se paga dos veces
const MAX_MEMORIA = 150;
const enCurso = new Map(); // si dos pantallas piden lo mismo a la vez, se genera una sola vez

/** Pide el audio a un servicio, con memoria, límites y cuenta del consumo. Lanza ErrorDeVoz si no puede. */
async function generar(s, voz, texto, ajustes, espera, { fresco = false } = {}) {
  const llave = crypto.createHash("sha1").update(JSON.stringify([voz.id, ajustes, texto])).digest("hex");
  const listo = fresco ? null : memoria.get(llave); // una prueba de conexión no se conforma con lo que hay en memoria
  if (listo) { memoria.delete(llave); memoria.set(llave, listo); consumo.sumar(s.id, { memoria: 1 }); return listo; }
  if (!enCurso.has(llave)) {
    enCurso.set(llave, (async () => {
      revisarLimites(s, texto.length);
      // Se aparta el gasto antes de pedir, para que dos peticiones a la vez no se salten el límite
      consumo.sumar(s.id, { caracteres: texto.length, solicitudes: 1 });
      try {
        const audio = await s.sintetizar(voz, texto, ajustes, { espera });
        if (!audio?.length) throw new ErrorDeVoz(`${s.nombre} respondió sin audio.`);
        memoria.set(llave, audio);
        if (memoria.size > MAX_MEMORIA) memoria.delete(memoria.keys().next().value);
        pausas.delete(s.id);
        return audio;
      } catch (err) {
        consumo.sumar(s.id, { caracteres: -texto.length }); // lo que no se generó no cuenta como gastado
        throw err;
      }
    })().finally(() => enCurso.delete(llave)));
  }
  return enCurso.get(llave);
}

const cuentas = new Map(); // servicio → { dato, cuando }
async function cuentaDe(s) {
  if (!s.cuenta || !activo(s)) return null;
  const previa = cuentas.get(s.id);
  if (previa && Date.now() - previa.cuando < CUENTA_MS) return previa.dato;
  const dato = await s.cuenta().catch(() => null);
  cuentas.set(s.id, { dato, cuando: Date.now() });
  return dato;
}

/** La voz que hablaría si falla el servicio de `principal`: la mejor del servicio de respaldo autorizado. */
function respaldoPara(voces, principal) {
  const id = leer().respaldo;
  if (!id || id === principal.servicio || !activo(servicio(id))) return null;
  return mejor(voces, (v) => v.servicio === id);
}

const PASOS = { configuracion: "la configuración", conexion: "la conexión", clave: "la clave", voces: "las voces", audio: "el audio" };
const publica = ({ clave, modo, orden, ...v }) => ({ ...v, etiqueta: v.calidad >= 3 ? "Muy natural" : "Natural" });

export const voz = {
  /** ¿Hay al menos un servicio de voz configurado? */
  disponible: () => SERVICIOS.some(activo),
  resumen: () => SERVICIOS.filter(activo).map((s) => s.nombre),

  /** Todo lo que la pantalla necesita para la sección «Identidad de voz». `rol` decide qué se puede cambiar. */
  async estado({ rol = "admin" } = {}) {
    const voces = await catalogo();
    const g = leer();
    const cuentasDe = await Promise.all(SERVICIOS.map(cuentaDe));
    const elegida = voces.find((v) => v.id === g.voz && v.disponible) || null;
    const recomendada = mejor(voces);
    const enUso = elegida || recomendada;
    const respaldo = enUso ? respaldoPara(voces, enUso) : null;
    return {
      activa: voces.some((v) => v.disponible),
      servicios: SERVICIOS.map((s, i) => {
        const configurado = activo(s), c = catalogos.get(s.id), p = enPausa(s.id);
        return {
          id: s.id, nombre: s.nombre, activo: configurado, faltan: s.faltan(),
          estado: !configurado ? "sin_configurar" : c?.error ? "error" : p ? "pausa" : "listo",
          error: configurado ? c?.error || "" : "",
          pausa: configurado && p ? { hasta: p.hasta, mensaje: p.mensaje } : null,
          voces: configurado ? voces.filter((v) => v.servicio === s.id).length : 0,
          cuenta: cuentasDe[i],
          oficial: s.oficial,
          limites: limitesDe(s),
          consumo: consumo.de(s.id),
        };
      }),
      // La recomendada encabeza la lista; las demás siguen por naturalidad, acento y nombre
      voces: [...(recomendada ? [recomendada] : []), ...voces.filter((v) => v !== recomendada)].map(publica),
      elegida: elegida?.id || "",
      recomendada: recomendada?.id || "",
      // La mejor voz masculina con acento colombiano, para compararla de oído con la recomendada
      colombiana: mejor(voces, (v) => /^es-CO$/i.test(v.idioma))?.id || "",
      principal: enUso?.servicio || "",
      ajustes: g.ajustes,
      respaldo: { servicio: g.respaldo, voz: respaldo?.id || "" },
      eventos: consumo.eventos(12),
      administra: rol === "admin",
      muestra: MUESTRA,
    };
  },

  /**
   * Guarda las preferencias. Solo cambia lo que venga: { voz, ajustes }, { respaldo }, { limites } o { restaurar }.
   * El respaldo y los límites pueden costar dinero, así que solo se cambian con la clave principal.
   */
  async guardar(cambios = {}, { rol = "admin" } = {}) {
    const voces = await catalogo();
    const g = { ...leer() };
    const sensible = "respaldo" in cambios || "limites" in cambios;
    if (sensible && rol !== "admin") throw new ErrorDeVoz("El respaldo y los límites solo se cambian con la clave principal.", "permiso", 403);
    // restaurar: "voz" (la recomendada y sus ajustes normales), "limites" (los de fábrica y sin respaldo) o true (todo).
    // Lo que puede costar dinero solo lo restaura la clave principal.
    const que = cambios.restaurar === true ? "todo" : cambios.restaurar;
    if (que === "limites" && rol !== "admin") throw new ErrorDeVoz("El respaldo y los límites solo se cambian con la clave principal.", "permiso", 403);
    if (que === "voz" || que === "todo") { g.voz = ""; g.ajustes = { ...AJUSTES }; }
    if ((que === "limites" || que === "todo") && rol === "admin") { g.respaldo = ""; g.limites = {}; }
    if ("voz" in cambios) {
      // Vacía significa «la recomendada»
      const id = typeof cambios.voz === "string" ? cambios.voz : "";
      const v = id ? voces.find((x) => x.id === id) : null;
      if (id && !v) throw new ErrorDeVoz("Esa voz no está disponible.", "voz", 400);
      if (v && !v.disponible) throw new ErrorDeVoz(`Esa voz no se puede usar: ${v.nota}`, "plan", 400);
      g.voz = id;
    }
    if ("voz" in cambios || "ajustes" in cambios) g.ajustes = limpiarAjustes(cambios.ajustes);
    if ("respaldo" in cambios) {
      const id = typeof cambios.respaldo === "string" ? cambios.respaldo : "";
      if (id && !servicio(id)) throw new ErrorDeVoz("Ese servicio de voz no existe.", "voz", 400);
      if (id && !activo(servicio(id))) throw new ErrorDeVoz(`${servicio(id).nombre} no está conectado todavía.`, "sin_servicio", 400);
      g.respaldo = id;
    }
    if ("limites" in cambios) {
      // Cambiar el límite diario de un servicio no borra su límite mensual, ni al revés
      const nuevos = limpiarLimites(cambios.limites);
      g.limites = { ...g.limites };
      for (const [id, l] of Object.entries(nuevos)) g.limites[id] = { ...g.limites[id], ...l };
    }
    guardado = g;
    escribir();
    pausas.clear(); // guardar es pedir que se intente de nuevo
    consumo.evento("ajustes", g.voz ? g.voz.split(":")[0] : "", "hecha", { mensaje: cambios.restaurar ? "Se restauró la configuración recomendada." : "Se guardaron las preferencias de voz." });
    return this.estado({ rol });
  },

  /**
   * Convierte un texto en audio MP3. Sin `voz`, habla la guardada (o la recomendada) y, si su servicio falla,
   * el servicio de respaldo autorizado. Con `voz` (una muestra de Ajustes) suena esa voz o se dice por qué no.
   * Devuelve { audio, voz, respaldo }. Si nadie pudo, lanza un error con `motivo` y la pantalla usa la voz del aparato.
   */
  async sintetizar(texto, { voz: id, ajustes } = {}) {
    texto = String(texto || "").replace(/\s+/g, " ").trim();
    if (!texto) throw new ErrorDeVoz("Falta el texto.", "texto", 400);
    if (texto.length > MAX_TEXTO) throw new ErrorDeVoz("El texto es muy largo para una sola petición.", "texto", 400);
    if (!this.disponible()) throw new ErrorDeVoz("No hay un servicio de voz configurado.", "sin_servicio", 503);
    const voces = await catalogo();
    const g = leer();
    const directa = Boolean(id);
    const principal = directa ? voces.find((v) => v.id === id) : voces.find((v) => v.id === g.voz && v.disponible) || mejor(voces);
    if (!principal) {
      const fallo = [...catalogos.values()].find((c) => c.fallo)?.fallo;
      if (directa) throw new ErrorDeVoz("Esa voz no está disponible.", "voz", 400);
      throw new ErrorDeVoz(fallo?.message || "Ningún servicio de voz entregó sus voces.", fallo?.motivo || "servicio", 502);
    }
    const a = limpiarAjustes(ajustes || g.ajustes);
    const candidatos = [{ voz: principal, ajustes: a }];
    const otra = directa ? null : respaldoPara(voces, principal);
    // La voz de respaldo es de otro servicio: de los ajustes solo se le pasa la velocidad, que todos entienden
    if (otra) candidatos.push({ voz: otra, ajustes: limpiarAjustes({ velocidad: a.velocidad }) });

    let primero = null;
    for (const [n, c] of candidatos.entries()) {
      const s = servicio(c.voz.servicio);
      const pausa = directa ? null : enPausa(s.id);
      try {
        if (pausa) throw Object.assign(new ErrorDeVoz(pausa.mensaje, pausa.motivo), { yaAnotado: true });
        const audio = await generar(s, c.voz, texto, c.ajustes, n < candidatos.length - 1 ? ESPERA_CON_RESPALDO : ESPERA_MS);
        if (!primero) return { audio, voz: c.voz.id, respaldo: null };
        consumo.sumar(s.id, { respaldos: 1 });
        const de = servicio(candidatos[0].voz.servicio);
        // Llegar al límite interno no es un fallo del servicio: se dice distinto
        const porque = primero.motivo === "tope" ? `Habló ${s.nombre} en lugar de ${de.nombre}.` : `${de.nombre} falló y habló ${s.nombre}.`;
        consumo.evento("respaldo", s.id, "hecha", { motivo: primero.motivo, mensaje: `${porque} ${sinClaves(primero.message)}` });
        return { audio, voz: c.voz.id, respaldo: { de: de.id, a: s.id, motivo: primero.motivo, mensaje: `${primero.message} Habló la voz de respaldo, de ${s.nombre}.` } };
      } catch (err) {
        if (err.motivo === "texto") throw err;
        // Una muestra que falla habla de esa voz, no del servicio entero: no lo pone en pausa
        if (!err.yaAnotado && err.motivo !== "tope") anotarFallo(s, c.voz, err, { pausar: !directa });
        if (!primero) primero = err;
        else primero = Object.assign(new ErrorDeVoz(`${primero.message} El respaldo tampoco pudo: ${err.message}`, primero.motivo, primero.estado), { http: primero.http });
      }
    }
    throw primero;
  },

  /**
   * Prueba real de un servicio, paso a paso: configuración, conexión, clave, voces y un audio corto.
   * No deja el resultado en suposiciones: cada paso se hace contra el servicio y se mide.
   */
  async probar(id, { voz: pedida } = {}) {
    const s = servicio(id);
    if (!s) throw new ErrorDeVoz("Ese servicio de voz no existe.", "voz", 400);
    const pasos = [];
    const paso = (clave, ok, detalle, ms) => { pasos.push({ id: clave, ok, detalle, ...(ms != null ? { ms: Math.round(ms) } : {}) }); return ok; };
    const cerrar = (extra = {}) => {
      const ok = pasos.every((p) => p.ok !== false);
      const malos = pasos.filter((p) => p.ok === false).map((p) => PASOS[p.id] || p.id);
      consumo.evento("prueba", s.id, ok ? "hecha" : "error", { mensaje: ok ? "Todo bien: conexión, clave, voces y audio." : `Falló en ${malos.join(" y ")}: ${sinClaves(pasos.find((p) => p.ok === false)?.detalle || "")}` });
      return { servicio: s.id, nombre: s.nombre, ok, pasos, ...extra };
    };
    const faltan = s.faltan();
    if (!paso("configuracion", !faltan.length, faltan.length ? `Falta poner en el servidor: ${faltan.join(" y ")}.` : "Las variables del servidor están puestas.")) return cerrar();

    let t = performance.now();
    const c = await vocesDe(s, { fresco: true });
    const ms = performance.now() - t;
    if (c.error) {
      // Si el servicio contestó «esa clave no», la conexión está bien y lo que falla es la clave o su permiso
      const deClave = ["clave", "permiso"].includes(c.motivo);
      paso("conexion", deClave, deClave ? `${s.nombre} respondió.` : c.error, ms);
      if (deClave) paso("clave", false, c.error);
      return cerrar();
    }
    paso("conexion", true, `${s.nombre} respondió.`, ms);
    paso("clave", true, "Aceptó la clave.");
    const voces = (await catalogo()).filter((v) => v.servicio === s.id);
    const masculinas = voces.filter((v) => v.genero === "masculina").length;
    if (!paso("voces", voces.length > 0, voces.length ? `${voces.length} voces en español, ${masculinas} masculinas.` : "La cuenta no tiene voces en español.")) return cerrar();

    cuentas.delete(s.id);
    const cuenta = await cuentaDe(s);
    if (cuenta) paso("plan", null, `Plan ${cuenta.plan}${cuenta.limite ? `: ${cuenta.usados ?? "?"} de ${cuenta.limite} créditos usados` : ""}.`);

    const elegida = voces.find((v) => v.id === pedida) || voces.find((v) => v.id === leer().voz && v.disponible) || mejor(voces);
    if (!elegida) { paso("audio", false, "Ninguna voz de este servicio se puede usar con el plan contratado."); return cerrar(); }
    t = performance.now();
    try {
      const audio = await generar(s, elegida, FRASE_PRUEBA, limpiarAjustes(), ESPERA_MS, { fresco: true });
      paso("audio", true, `Generó audio con la voz ${elegida.nombre} (${Math.round(audio.length / 1024)} KB).`, performance.now() - t);
      return cerrar({ voz: elegida.id, frase: FRASE_PRUEBA });
    } catch (err) {
      if (err.motivo !== "tope") anotarFallo(s, elegida, err);
      paso("audio", false, err.message, performance.now() - t);
      return cerrar();
    }
  },

  /** Limpieza diaria: el consumo de hace más de trece meses se borra. */
  mantenimiento: () => consumo.purgar(),

  /** Para las pruebas: olvida catálogos, audio, pausas y preferencias en memoria. */
  reiniciar() {
    catalogos.clear(); memoria.clear(); enCurso.clear(); cuentas.clear(); vetos.clear(); pausas.clear(); guardado = null;
    elevenlabs.reiniciar();
  },
};
