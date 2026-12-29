// Puerta de autorización: toda acción con efecto real (un botón, la voz, Telegram, la IA o una rutina)
// entra por aquí con un NOMBRE FIJO. La puerta valida los datos, decide si está permitida, prohibida o si
// necesita la aprobación de una persona, la ejecuta y deja constancia en el registro.
//
// La IA nunca aprueba: una acción sensible queda pendiente hasta que alguien toca «Aprobar» en una pantalla
// con la clave principal (o el botón en el chat autorizado de Telegram). Lo que se ejecuta es exactamente
// lo que se mostró en esa tarjeta, no lo que la IA diga después.
import crypto from "node:crypto";
import { anotar } from "./registro.js";

const VIGENCIA = 10 * 60_000;
const MAX_PENDIENTES = 20;

const acciones = new Map();
const pendientes = new Map();

/**
 * Registra una acción. def = {
 *   nombre,                       // fijo, ej. "casa.apagar" o "correo.enviar"
 *   validar(datos, ctx),          // devuelve los datos limpios o lanza un Error con un mensaje para la persona
 *   autorizar(limpio, ctx),       // "permitida" | "aprobacion" | { prohibida: "motivo" }   (por defecto, permitida)
 *   resumen(limpio),              // { objetivo, titulo, detalle }: objetivo va al registro; titulo y detalle, a la tarjeta
 *   ejecutar(limpio, ctx),        // { estado: "hecha" | "sin_confirmar" | "error", texto, detalle? }
 * }
 */
export function definir(def) {
  for (const campo of ["nombre", "validar", "resumen", "ejecutar"]) if (!def?.[campo]) throw new Error(`A la acción le falta '${campo}'.`);
  acciones.set(def.nombre, def);
}
export const nombresDeAcciones = () => [...acciones.keys()];

const publica = (p) => ({ id: p.id, accion: p.accion, titulo: p.titulo, detalle: p.detalle, vence: p.vence });

function barrer(ahora = Date.now()) {
  for (const [id, p] of pendientes) {
    if (p.vence > ahora) continue;
    pendientes.delete(id);
    anotar({ origen: "aprobacion", rol: p.rol, canal: p.canal, sesion: p.sesion, accion: p.accion, objetivo: p.objetivo, resultado: "vencida" });
  }
}

async function correr(def, limpio, ctx, quien, objetivo, inicio) {
  let r;
  try {
    r = await def.ejecutar(limpio, ctx);
  } catch (err) {
    r = { estado: "error", texto: err?.response?.data?.error?.message || err?.message || String(err) };
  }
  anotar({ ...quien, objetivo, resultado: r.estado, detalle: r.detalle ?? (r.estado === "error" ? { motivo: r.texto } : undefined), ms: Date.now() - inicio });
  return { estado: r.estado, texto: r.texto, detalle: r.detalle };
}

/**
 * Pide una acción. ctx = { rol, canal, sesion, origen } con origen "boton" | "ia" | "rutina".
 * Devuelve { estado, texto, detalle?, aprobacion? } con estado:
 *   hecha · sin_confirmar · pendiente (espera aprobación humana) · rechazada (prohibida o datos inválidos) · error
 */
export async function pedir(nombre, datos, ctx = {}) {
  barrer();
  const inicio = Date.now();
  const quien = { origen: ctx.origen || "ia", rol: ctx.rol || null, canal: ctx.canal || null, sesion: ctx.sesion || null, accion: String(nombre) };
  const rechazo = (objetivo, motivo) => {
    anotar({ ...quien, objetivo, resultado: "rechazada", detalle: { motivo } });
    return { estado: "rechazada", texto: motivo };
  };

  const def = acciones.get(nombre);
  if (!def) return rechazo(null, `La acción '${nombre}' no existe.`);
  let limpio;
  try {
    limpio = await def.validar(datos || {}, ctx);
  } catch (err) {
    return rechazo(null, err?.message || "Los datos de la acción no son válidos.");
  }
  const { objetivo, titulo, detalle } = def.resumen(limpio);
  const permiso = def.autorizar ? def.autorizar(limpio, ctx) : "permitida";
  if (permiso === "permitida") return correr(def, limpio, ctx, quien, objetivo, inicio);
  if (permiso !== "aprobacion") return rechazo(objetivo, permiso?.prohibida || "Esa acción no está permitida.");

  // Solo una persona con la clave principal puede aprobar: sin ella no hay a quién preguntarle
  if (ctx.rol !== "admin" || quien.origen === "rutina") return rechazo(objetivo, "Eso necesita la aprobación de una persona y solo se puede pedir desde la app principal.");

  const huella = JSON.stringify([nombre, quien.sesion, limpio]);
  let p = [...pendientes.values()].find((x) => x.huella === huella);
  if (p) {
    p.vence = Date.now() + VIGENCIA; // la misma petición repetida no llena la pantalla de tarjetas
  } else {
    if (pendientes.size >= MAX_PENDIENTES) return rechazo(objetivo, "Hay demasiadas aprobaciones esperando. Resuelve o cancela las que están en pantalla.");
    p = { id: crypto.randomBytes(16).toString("hex"), huella, accion: nombre, limpio, objetivo, titulo, detalle, rol: quien.rol, canal: quien.canal, sesion: quien.sesion, creada: Date.now(), vence: Date.now() + VIGENCIA };
    pendientes.set(p.id, p);
    anotar({ ...quien, objetivo, resultado: "pendiente" });
  }
  return {
    estado: "pendiente",
    texto: "PENDIENTE DE APROBACIÓN: todavía NO se ha hecho. En la pantalla aparece una tarjeta con el detalle y el botón «Aprobar»; se hará solo cuando la persona lo toque. Dile en una frase que lo revise y lo apruebe. No digas que ya quedó hecho.",
    aprobacion: publica(p),
  };
}

/**
 * Una persona responde una tarjeta de aprobación. decision: "aprobar" | cualquier otra cosa cancela.
 * ctx = { rol, canal, sesion } de quien tocó el botón: lo verifica el servidor, no la IA.
 */
export async function resolver(id, decision, ctx = {}) {
  barrer();
  const p = pendientes.get(String(id || ""));
  if (!p) return { estado: "vencida", texto: "Esa aprobación ya no está vigente. Pídelo de nuevo." };
  if (ctx.rol !== "admin") return { estado: "rechazada", texto: "Solo se aprueba con la clave principal." };
  if (p.canal === "telegram" && ctx.canal === "telegram" && ctx.sesion !== p.sesion) return { estado: "rechazada", texto: "Esa aprobación es de otro chat." };
  pendientes.delete(p.id);
  const quien = { origen: "aprobacion", rol: ctx.rol, canal: ctx.canal || p.canal, sesion: p.sesion, accion: p.accion };
  if (decision !== "aprobar") {
    anotar({ ...quien, objetivo: p.objetivo, resultado: "cancelada" });
    return { estado: "cancelada", texto: "Cancelado. No se hizo nada.", sesion: p.sesion, titulo: p.titulo };
  }
  const r = await correr(acciones.get(p.accion), p.limpio, { ...ctx, sesion: p.sesion, origen: "aprobacion" }, quien, p.objetivo, Date.now());
  return { ...r, sesion: p.sesion, titulo: p.titulo };
}

/** Tarjetas que siguen esperando, para volver a mostrarlas al abrir la app. */
export function pendientesDe({ sesion } = {}) {
  barrer();
  return [...pendientes.values()].filter((p) => !sesion || p.sesion === sesion).map(publica);
}

/** Solo para pruebas: deja la puerta sin tarjetas pendientes. */
export function olvidarPendientes() {
  pendientes.clear();
}

/** Contexto de una petición que llega por una herramienta de la IA. */
export const ctxDeHerramienta = (ctx = {}) => ({ rol: ctx.role, canal: ctx.canal || (ctx.role === "panel" ? "panel" : "app"), sesion: ctx.sesion, origen: "ia" });

/** Convierte la respuesta de la puerta en lo que recibe la IA: un rechazo o un fallo llegan como error, nunca como "listo". */
export function paraLaIA(r) {
  if (r.estado === "rechazada" || r.estado === "error") throw new Error(r.texto);
  return r.aprobacion ? { texto: r.texto, aprobacion: r.aprobacion } : r.texto;
}
