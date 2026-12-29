// Acciones de la casa que la puerta de autorización conoce. Cada una tiene nombre fijo ("casa.apagar"),
// vale solo para ciertos tipos de aparato y solo sobre aparatos que existen en el catálogo de Home Assistant.
// Ni la IA ni un botón pueden pedir un servicio de Home Assistant por su cuenta: solo estas acciones.
import { definir } from "./puerta.js";
import { catalogo, buscar, ejecutar } from "./dispositivos.js";

const CONMUTABLES = ["light", "switch", "input_boolean", "fan", "climate"];
export const ACCIONES_CASA = {
  encender: { servicio: "turn_on", dominios: [...CONMUTABLES, "scene", "script"], tipo: "luz", verbo: "Encender" },
  apagar: { servicio: "turn_off", dominios: CONMUTABLES, tipo: "luz", verbo: "Apagar" },
  alternar: { servicio: "toggle", dominios: ["light", "switch", "input_boolean", "fan"], tipo: "luz", verbo: "Alternar" },
  brillo: { servicio: "turn_on", dominios: ["light"], verbo: "Ajustar el brillo de" },
  velocidad: { servicio: "set_percentage", dominios: ["fan"], verbo: "Ajustar la velocidad de" },
  temperatura: { servicio: "set_temperature", dominios: ["climate"], verbo: "Ajustar la temperatura de" },
  modo_clima: { servicio: "set_hvac_mode", dominios: ["climate"], verbo: "Cambiar el modo de" },
  abrir_persiana: { servicio: "open_cover", dominios: ["cover"], verbo: "Abrir" },
  cerrar_persiana: { servicio: "close_cover", dominios: ["cover"], verbo: "Cerrar" },
  detener_persiana: { servicio: "stop_cover", dominios: ["cover"], verbo: "Detener" },
  cerrar_cerradura: { servicio: "lock", dominios: ["lock"], verbo: "Poner el seguro de" },
  abrir_cerradura: { servicio: "unlock", dominios: ["lock"], verbo: "Abrir la cerradura" },
};

// El panel y la app antiguos piden por servicio de Home Assistant; se traduce a la acción con nombre fijo
const POR_SERVICIO = { turn_on: "encender", turn_off: "apagar", toggle: "alternar", set_percentage: "velocidad", set_temperature: "temperatura", set_hvac_mode: "modo_clima", open_cover: "abrir_persiana", close_cover: "cerrar_persiana", stop_cover: "detener_persiana", lock: "cerrar_cerradura", unlock: "abrir_cerradura", open: "abrir_cerradura" };
export const accionDeServicio = (servicio) => (Object.hasOwn(POR_SERVICIO, String(servicio)) ? POR_SERVICIO[String(servicio)] : null);

const MAX_APARATOS = 40;
const lista = (v) => (v == null ? [] : [].concat(v).map((x) => String(x).trim()).filter(Boolean)).slice(0, 60);
const acotar = (v, min, max) => Math.min(max, Math.max(min, Math.round(Number(v))));
const nombreDe = (o) => (o.area && o.area !== "Casa" && !o.nombre.toLowerCase().includes(o.area.toLowerCase()) ? `${o.nombre} (${o.area})` : o.nombre);

export function estadoEnPalabras(dominio, estado) {
  if (estado == null || estado === "unavailable" || estado === "unknown") return "sin conexión";
  if (dominio === "lock") return estado === "locked" ? "con seguro" : estado === "unlocked" ? "sin seguro" : estado;
  if (dominio === "cover") return estado === "open" ? "abierta" : estado === "closed" ? "cerrada" : estado;
  return estado === "off" ? "apagado" : estado === "on" ? "encendido" : estado;
}

async function validar(accion, datos) {
  const regla = ACCIONES_CASA[accion];
  const cat = await catalogo({ rutinas: true });
  if (!cat.length) throw new Error("La casa no tiene aparatos conectados en Home Assistant.");
  const elegidos = new Map();
  const tipo = typeof datos.tipo === "string" ? datos.tipo : "";
  const sirve = (d) => regla.dominios.includes(d.dominio);
  // Al nombrar un espacio se entienden sus luces, salvo que la acción sea de otro tipo de aparato o se pida "todo"
  const delTipo = (d) => sirve(d) && d.dominio !== "scene" && d.dominio !== "script" && (tipo === "todo" || !(tipo || regla.tipo) || d.tipo === (tipo || regla.tipo));

  for (const id of lista(datos.dispositivos ?? datos.entity_ids ?? datos.entity_id)) {
    const d = cat.find((x) => x.entity_id === id);
    if (!d) throw new Error(`No existe el aparato '${id.slice(0, 80)}' en la casa. Consulta el catálogo antes de pedirlo.`);
    if (!sirve(d)) throw new Error(accion === "brillo" && d.tipo === "luz" ? `'${d.nombre}' solo enciende y apaga; no tiene brillo regulable.` : `'${d.nombre}' no admite la acción ${accion}.`);
    elegidos.set(d.entity_id, d);
  }
  for (const nombre of lista(datos.espacios)) {
    const hallados = buscar(cat, nombre);
    if (!hallados.length) throw new Error(`No encontré '${nombre.slice(0, 60)}' en la casa. Espacios: ${[...new Set(cat.map((d) => d.area))].join(", ")}.`);
    const utiles = hallados.filter(delTipo);
    if (!utiles.length) throw new Error(`En '${nombre.slice(0, 60)}' no hay aparatos para ${accion}. Lo que hay: ${hallados.map((d) => `${d.nombre} (${d.tipo})`).slice(0, 8).join(", ")}.`);
    for (const d of utiles) elegidos.set(d.entity_id, d);
  }
  if (datos.todas_las_luces === true) for (const d of cat) if (d.tipo === "luz" && sirve(d)) elegidos.set(d.entity_id, d);
  for (const fuera of lista(datos.excepto)) {
    if (elegidos.delete(fuera)) continue;
    for (const d of buscar([...elegidos.values()], fuera)) elegidos.delete(d.entity_id);
  }
  if (!elegidos.size) throw new Error("Falta el dispositivo: no quedó ningún aparato para esa orden.");
  if (elegidos.size > MAX_APARATOS) throw new Error(`Son demasiados aparatos en una sola orden (máximo ${MAX_APARATOS}).`);

  const extra = {};
  const d0 = datos.datos && typeof datos.datos === "object" ? datos.datos : {};
  const valor = datos.valor ?? d0.percentage ?? d0.temperature ?? (accion === "brillo" ? d0.brightness_pct : undefined);
  const brillo = accion === "brillo" ? valor : datos.brillo ?? d0.brightness_pct;
  if (accion === "brillo" || (accion === "encender" && brillo != null)) {
    if (!Number.isFinite(Number(brillo))) throw new Error("Falta el brillo (de 1 a 100).");
    extra.brightness_pct = acotar(brillo, 1, 100);
  }
  if (accion === "velocidad") {
    if (!Number.isFinite(Number(valor))) throw new Error("Falta la velocidad (de 0 a 100).");
    extra.percentage = acotar(valor, 0, 100);
  }
  if (accion === "temperatura") {
    if (!Number.isFinite(Number(valor))) throw new Error("Falta la temperatura (entre 16 y 30 grados).");
    extra.temperature = acotar(valor, 16, 30);
  }
  if (accion === "modo_clima") {
    const modo = String(datos.modo ?? d0.hvac_mode ?? "");
    if (!/^[a-z_]{2,12}$/.test(modo)) throw new Error("Falta el modo del aire (por ejemplo cool, fan_only u off).");
    extra.hvac_mode = modo;
  }
  // El brillo solo llega a las luces que lo admiten; en un interruptor de pared no significa nada
  const objetivos = [...elegidos.values()].map((d) => ({ entity_id: d.entity_id, nombre: d.nombre, area: d.area, dominio: d.dominio, tipo: d.tipo, estado: d.estado, regulable: d.regulable }));
  if (extra.brightness_pct != null && !objetivos.some((o) => o.dominio === "light" && o.regulable !== false)) {
    if (accion === "brillo") throw new Error("Esa luz solo enciende y apaga; no tiene brillo regulable.");
    delete extra.brightness_pct;
  }
  return { accion, objetivos, extra };
}

function autorizar({ accion, objetivos }, ctx) {
  if (accion === "abrir_cerradura") {
    if (ctx.rol === "panel") return { prohibida: "Abrir la puerta no está permitido desde el panel de la casa. Se abre con la huella, el código o la app del celular." };
    if (ctx.canal === "telegram") return { prohibida: "Abrir la puerta no está permitido por Telegram. Se abre con la huella, el código o desde la app de Jarvis." };
    return "aprobacion";
  }
  if (ctx.rol !== "admin" && objetivos.some((o) => o.dominio === "script")) return { prohibida: "Las rutinas de Home Assistant solo se ejecutan desde la app principal." };
  return "permitida";
}

function resumen({ accion, objetivos, extra }) {
  const nombres = objetivos.map(nombreDe).join(", ");
  const dato = Object.values(extra)[0];
  return { objetivo: nombres, titulo: `${ACCIONES_CASA[accion].verbo} ${nombres}${dato != null ? ` (${dato})` : ""}`, detalle: "" };
}

async function correr({ accion, objetivos, extra }) {
  const regla = ACCIONES_CASA[accion];
  // El brillo va solo a las luces regulables; el resto recibe la misma orden sin ese dato
  const conBrillo = extra.brightness_pct != null ? objetivos.filter((o) => o.dominio === "light" && o.regulable !== false) : [];
  const resto = objetivos.filter((o) => !conBrillo.includes(o));
  const { brightness_pct, ...sinBrillo } = extra;
  const partes = await Promise.all([
    conBrillo.length ? ejecutar(conBrillo, regla.servicio, extra) : [],
    resto.length ? ejecutar(resto, regla.servicio, sinBrillo) : [],
  ]);
  const porId = new Map(partes.flat().map((r) => [r.entity_id, r]));
  const resultados = objetivos.map((o) => ({ ...porId.get(o.entity_id), dominio: o.dominio }));

  const bien = resultados.filter((r) => r.resultado === "confirmada" || r.resultado === "enviada");
  const dudosas = resultados.filter((r) => r.resultado === "sin_confirmar");
  const estado = bien.length === resultados.length ? "hecha" : bien.length || dudosas.length ? "sin_confirmar" : "error";
  const lineas = resultados.map((r) => {
    const n = nombreDe(r);
    if (r.resultado === "confirmada") return `- ${n}: ${estadoEnPalabras(r.dominio, r.estado)} (comprobado)`;
    if (r.resultado === "enviada") return `- ${n}: orden enviada (este aparato no informa su estado)`;
    if (r.resultado === "sin_confirmar") return `- ${n}: se envió la orden pero NO cambió; sigue ${estadoEnPalabras(r.dominio, r.estado)}`;
    if (r.resultado === "sin_conexion") return `- ${n}: sin conexión; no se le pudo enviar la orden`;
    return `- ${n}: la orden falló (${r.error || "error"})`;
  });
  const cabeza = estado === "hecha" ? "Hecho y comprobado en la casa:" : estado === "error" ? "No se pudo hacer:" : "ATENCIÓN, no todo se cumplió. Resultado real:";
  return {
    estado,
    texto: `${cabeza}\n${lineas.join("\n")}`,
    detalle: resultados.map((r) => ({ id: r.entity_id, nombre: nombreDe(r), resultado: r.resultado, estado: r.estado })),
  };
}

for (const accion of Object.keys(ACCIONES_CASA)) {
  definir({
    nombre: `casa.${accion}`,
    validar: (datos) => validar(accion, datos),
    autorizar,
    resumen,
    ejecutar: correr,
  });
}

/** Frase corta para la pantalla cuando algo no se cumplió (null si todo salió bien). */
export function avisoDe(r) {
  if (r.estado === "hecha" || !Array.isArray(r.detalle)) return null;
  const fallas = r.detalle.filter((d) => d.resultado !== "confirmada" && d.resultado !== "enviada");
  if (!fallas.length) return null;
  const sin = fallas.filter((d) => d.resultado === "sin_conexion").map((d) => d.nombre);
  const otras = fallas.filter((d) => d.resultado !== "sin_conexion").map((d) => d.nombre);
  return [sin.length ? `Sin conexión: ${sin.join(", ")}.` : "", otras.length ? `No respondió: ${otras.join(", ")}.` : ""].filter(Boolean).join(" ");
}
