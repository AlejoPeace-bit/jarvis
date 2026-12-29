// Gestor de dispositivos: la ÚNICA entrada de Jarvis a Home Assistant.
// Mantiene el estado de la casa en vivo (WebSocket), arma el catálogo por espacios, ejecuta órdenes
// y comprueba que el aparato de verdad cambió antes de darlas por hechas.
// Quién puede pedir qué se decide antes, en la puerta de autorización (puerta.js y acciones-casa.js).
import { config } from "./config.js";
import { slug, fotoPath, fotoVersion } from "./casa.js";

export function haConfigured() {
  const { url, token } = config.homeAssistant;
  return Boolean(url && token);
}

/** Llamada REST a Home Assistant con tiempo límite. */
export async function ha(method, endpoint, body) {
  const { url, token } = config.homeAssistant;
  let res;
  try {
    res = await fetch(`${url}/api${endpoint}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      // Sin límite, un Home Assistant trabado dejaba colgado todo el panel. Las órdenes pueden tardar más que una consulta.
      signal: AbortSignal.timeout(endpoint.startsWith("/services/") ? 15_000 : 8_000),
    });
  } catch (err) {
    throw new Error(err?.name === "TimeoutError" ? "Home Assistant no respondió a tiempo." : "No hay conexión con Home Assistant.");
  }
  if (!res.ok) throw new Error(`Home Assistant respondió ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

// ---------- Estado en vivo ----------
// Una sola conexión permanente: Home Assistant avisa cada cambio y Jarvis no tiene que preguntar todo cada vez.
// Si la conexión se cae (o este Node no trae WebSocket), todo sigue funcionando por consulta directa.
const vivo = {
  activo: false,
  ws: null,
  listo: false,
  estados: new Map(),
  oyentes: new Set(),
  motivo: "",
  desde: 0,
  ultimoEvento: 0,
  seq: 10,
  espera: 1000,
  reintento: null,
  latido: null,
  pong: null,
};

function cerrarVivo() {
  clearInterval(vivo.latido);
  clearTimeout(vivo.pong);
  vivo.latido = vivo.pong = null;
  vivo.listo = false;
  const ws = vivo.ws;
  vivo.ws = null;
  try { ws?.close(); } catch {}
}

function reconectar(ms) {
  if (!vivo.activo) return;
  clearTimeout(vivo.reintento);
  vivo.reintento = setTimeout(conectar, ms ?? vivo.espera);
  vivo.reintento.unref?.();
  vivo.espera = Math.min(vivo.espera * 2, 60_000);
}

function conectar() {
  if (!vivo.activo || vivo.ws) return;
  let ws;
  try {
    ws = new WebSocket(config.homeAssistant.url.replace(/^http/i, "ws") + "/api/websocket");
  } catch (err) {
    vivo.motivo = err.message;
    return reconectar();
  }
  vivo.ws = ws;
  const enviar = (obj) => { try { ws.send(JSON.stringify(obj)); } catch {} };
  ws.addEventListener("message", (ev) => {
    if (vivo.ws !== ws) return;
    let m;
    try { m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8")); } catch { return; }
    if (m.type === "auth_required") return enviar({ type: "auth", access_token: config.homeAssistant.token });
    if (m.type === "auth_invalid") {
      vivo.motivo = "Home Assistant rechazó el token.";
      cerrarVivo();
      return reconectar(5 * 60_000);
    }
    if (m.type === "auth_ok") {
      enviar({ id: 1, type: "subscribe_events", event_type: "state_changed" });
      enviar({ id: 2, type: "get_states" });
      clearInterval(vivo.latido);
      vivo.latido = setInterval(() => {
        enviar({ id: ++vivo.seq, type: "ping" });
        clearTimeout(vivo.pong);
        vivo.pong = setTimeout(() => { if (vivo.ws === ws) { vivo.motivo = "Home Assistant dejó de responder."; cerrarVivo(); reconectar(); } }, 10_000);
        vivo.pong.unref?.();
      }, 30_000);
      vivo.latido.unref?.();
      return;
    }
    if (m.type === "pong") return clearTimeout(vivo.pong);
    if (m.type === "result" && m.id === 2) {
      if (!m.success || !Array.isArray(m.result)) { vivo.motivo = "Home Assistant no entregó los estados."; cerrarVivo(); return reconectar(); }
      vivo.estados = new Map(m.result.map((s) => [s.entity_id, s]));
      vivo.listo = true;
      vivo.motivo = "";
      vivo.desde = Date.now();
      vivo.espera = 1000;
      return;
    }
    if (m.type === "event" && m.event?.event_type === "state_changed") {
      const { entity_id, new_state } = m.event.data || {};
      if (!entity_id) return;
      if (new_state) vivo.estados.set(entity_id, new_state);
      else vivo.estados.delete(entity_id);
      vivo.ultimoEvento = Date.now();
      for (const o of [...vivo.oyentes]) o(entity_id, new_state);
    }
  });
  const caida = () => {
    if (vivo.ws !== ws) return;
    if (!vivo.motivo) vivo.motivo = "Se perdió la conexión con Home Assistant.";
    cerrarVivo();
    reconectar();
  };
  ws.addEventListener("close", caida);
  ws.addEventListener("error", caida);
}

/** Abre la conexión en vivo con Home Assistant. Devuelve false si no hay con qué (sin configurar o Node sin WebSocket). */
export function iniciarEnVivo() {
  if (!haConfigured() || typeof WebSocket !== "function") return false;
  if (vivo.activo) return true;
  vivo.activo = true;
  vivo.espera = 1000;
  conectar();
  return true;
}

export function detenerEnVivo() {
  vivo.activo = false;
  clearTimeout(vivo.reintento);
  cerrarVivo();
  vivo.estados = new Map();
  vivo.motivo = "";
}

/** Cómo está hablando Jarvis con la casa ahora mismo. */
export function conexion() {
  if (!haConfigured()) return { modo: "sin_configurar" };
  if (vivo.listo) return { modo: "en_vivo", desde: vivo.desde, ultimoCambio: vivo.ultimoEvento || null };
  return { modo: "consulta", motivo: vivo.activo ? vivo.motivo || "Conectando con Home Assistant." : "" };
}

async function estadosActuales() {
  if (vivo.listo) return [...vivo.estados.values()];
  return ha("GET", "/states");
}

// ---------- Catálogo por espacios ----------
const DOMINIOS = new Set(["light", "switch", "input_boolean", "fan", "climate", "cover", "lock", "camera", "scene", "binary_sensor", "sensor"]);
const SENSORES = new Set(["temperature", "humidity"]);
const BINARIOS = new Set(["door", "window", "opening", "motion", "occupancy", "gas", "smoke", "moisture", "garage_door"]);
const TIPOS = { light: "luz", fan: "ventilador", climate: "clima", cover: "persiana", lock: "cerradura", camera: "camara", scene: "escena", script: "rutina", sensor: "sensor", binary_sensor: "sensor" };
// Un interruptor de pared que maneja un bombillo es, para la familia, una luz
const ES_LUZ = /ilumin|luz|luces|lampara|lámpara|bombill|foco|light/i;

// Home Assistant no expone las áreas por REST; se obtienen renderizando una plantilla.
const AREA_TEMPLATE =
  "{% set ns = namespace(o=[]) %}{% for s in states %}{% set a = area_name(s.entity_id) %}{% if a %}{% set ns.o = ns.o + [[s.entity_id, a]] %}{% endif %}{% endfor %}{{ ns.o | tojson }}";
const AREAS_VIGENCIA = 5 * 60_000;
let areas = { mapa: new Map(), leidas: 0 };

async function areaMap() {
  if (areas.leidas && Date.now() - areas.leidas < AREAS_VIGENCIA) return areas.mapa;
  try {
    const pairs = await ha("POST", "/template", { template: AREA_TEMPLATE });
    areas = { mapa: new Map(Array.isArray(pairs) ? pairs : []), leidas: Date.now() };
  } catch {} // si falla, sirven las últimas conocidas (sin ninguna, todo cae en "Casa")
  return areas.mapa;
}
/** Olvida las áreas guardadas (al cambiar de Home Assistant o en pruebas). */
export function olvidarAreas() {
  areas = { mapa: new Map(), leidas: 0 };
}

function tipoDe(dominio, s) {
  if (TIPOS[dominio]) return TIPOS[dominio];
  return ES_LUZ.test(`${s.entity_id} ${s.attributes?.friendly_name || ""}`) ? "luz" : "interruptor";
}

function toDevice(s, area, { rutinas = false } = {}) {
  const dominio = s.entity_id.split(".")[0];
  const a = s.attributes || {};
  if (!DOMINIOS.has(dominio) && !(rutinas && dominio === "script")) return null;
  if (dominio === "sensor" && !SENSORES.has(a.device_class)) return null;
  if (dominio === "binary_sensor" && !BINARIOS.has(a.device_class)) return null;
  const base = { entity_id: s.entity_id, nombre: a.friendly_name || s.entity_id, dominio, tipo: tipoDe(dominio, s), area };
  if (s.state === "unavailable" && dominio !== "camera") return { ...base, estado: "unavailable" };
  return {
    ...base,
    estado: s.state,
    clase: a.device_class,
    unidad: a.unit_of_measurement,
    brillo: a.brightness != null ? Math.round((a.brightness / 255) * 100) : undefined,
    regulable: Array.isArray(a.supported_color_modes) ? a.supported_color_modes.some((m) => m !== "onoff") : undefined,
    porcentaje: a.percentage,
    objetivo: a.temperature,
    actual: a.current_temperature,
    min: a.min_temp,
    max: a.max_temp,
    modos: a.hvac_modes,
  };
}

/** Todos los aparatos conocidos, con su espacio. `rutinas` incluye los scripts de Home Assistant. */
export async function catalogo({ rutinas = false } = {}) {
  if (!haConfigured()) return [];
  const [states, mapa] = await Promise.all([estadosActuales(), areaMap()]);
  const out = [];
  for (const s of states) {
    const d = toDevice(s, mapa.get(s.entity_id) || "Casa", { rutinas });
    if (d) out.push(d);
  }
  return out;
}

/** Devuelve [{ id, nombre, foto, dispositivos: [...] }] ordenado por nombre; "Casa" agrupa lo que no tiene área. */
export async function getEspacios() {
  if (!haConfigured()) return null;
  const byArea = new Map();
  for (const d of await catalogo()) {
    if (!byArea.has(d.area)) byArea.set(d.area, []);
    byArea.get(d.area).push(d);
  }
  const orden = { scene: 0, light: 1, switch: 2, input_boolean: 2, fan: 3, climate: 4, cover: 5, lock: 6, camera: 7, binary_sensor: 8, sensor: 9 };
  return [...byArea.entries()]
    .map(([nombre, dispositivos]) => ({
      id: slug(nombre),
      nombre,
      foto: fotoPath(slug(nombre)) ? fotoVersion(slug(nombre)) : null,
      dispositivos: dispositivos.sort((a, b) => (orden[a.dominio] - orden[b.dominio]) || a.nombre.localeCompare(b.nombre, "es")),
    }))
    .sort((a, b) => (a.nombre === "Casa") - (b.nombre === "Casa") || a.nombre.localeCompare(b.nombre, "es"));
}

// ---------- Entender cómo llama la familia a cada espacio ----------
const SINONIMOS = { hab: "habitacion", cuarto: "habitacion", alcoba: "habitacion", pieza: "habitacion", dormitorio: "habitacion", recamara: "habitacion", lavadero: "lavanderia", corredor: "pasillo", hall: "pasillo" };
const VACIAS = new Set(["de", "del", "la", "el", "los", "las", "en", "y", "a", "al", "mi", "luz", "luces", "lampara", "lamparas", "bombillo", "bombillos", "foco", "focos", "interruptor", "interruptores", "iluminacion", "switch", "light", "casa", "apartamento", "toda", "todo", "todas", "todos"]);

/**
 * Palabras que identifican un espacio o aparato, sin tildes, plurales ni relleno:
 * "Hab. Principal", "la habitación principal" y "habitaciones principales" dan lo mismo.
 */
export function fichas(texto) {
  const out = [];
  for (let t of slug(texto).split("-")) {
    if (!t || t === "otros" || VACIAS.has(t) || /^\d+$/.test(t)) continue;
    // Raíz sin plural: habitaciones → habitacion, baños → bano, garajes y garaje → garaj
    if (t.length > 4 && t.endsWith("es")) t = t.slice(0, -2);
    else if (t.length > 3 && t.endsWith("s")) t = t.slice(0, -1);
    if (t.length > 4 && t.endsWith("e")) t = t.slice(0, -1);
    t = SINONIMOS[t] || t;
    if (!VACIAS.has(t) && !out.includes(t)) out.push(t);
  }
  return out;
}
const contiene = (lote, pedidas) => pedidas.every((p) => lote.includes(p));

/**
 * Busca en el catálogo lo que nombra `texto`: primero como espacio y, si no hay ninguno, como aparato.
 * Un texto sin palabras propias ("las luces") nombra toda la casa.
 */
export function buscar(lista, texto) {
  const pedidas = fichas(texto);
  if (!pedidas.length) return lista;
  const porEspacio = lista.filter((d) => contiene(fichas(d.area), pedidas));
  if (porEspacio.length) return porEspacio;
  return lista.filter((d) => contiene(fichas(`${d.area} ${d.nombre} ${d.entity_id.split(".")[1]}`), pedidas));
}

// ---------- Ejecutar y comprobar ----------
const prendido = (s) => Boolean(s) && !["off", "unavailable", "unknown"].includes(s.state);

/** Qué debe verse en el aparato para dar la orden por cumplida. null = no hay cómo comprobarlo (escenas, rutinas). */
function esperado(dominio, servicio, extra, previo) {
  if (dominio === "scene" || dominio === "script") return null;
  switch (servicio) {
    case "turn_on": return prendido;
    case "turn_off": return (s) => s?.state === "off";
    case "toggle": return previo === "off" ? prendido : (s) => s?.state === "off";
    case "set_percentage": return (s) => (extra.percentage === 0 ? s?.state === "off" : Number(s?.attributes?.percentage) === extra.percentage);
    case "set_temperature": return (s) => Number(s?.attributes?.temperature) === extra.temperature;
    case "set_hvac_mode": return (s) => s?.state === extra.hvac_mode;
    case "open_cover": return (s) => ["open", "opening"].includes(s?.state);
    case "close_cover": return (s) => ["closed", "closing"].includes(s?.state);
    case "lock": return (s) => ["locked", "locking"].includes(s?.state);
    case "unlock": return (s) => ["unlocked", "unlocking", "open", "opening"].includes(s?.state);
    default: return null;
  }
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const leerUno = (id) => ha("GET", `/states/${id}`).catch(() => null);

/** Espera a que el aparato muestre el estado pedido. Devuelve ese estado, o null si no llegó a tiempo. */
async function esperarEstado(id, cumple, ms) {
  if (vivo.listo) {
    const ya = vivo.estados.get(id);
    if (cumple(ya)) return ya;
    const visto = await new Promise((resolve) => {
      const fin = (s) => { clearTimeout(t); vivo.oyentes.delete(oyente); resolve(s); };
      const oyente = (eid, s) => { if (eid === id && cumple(s)) fin(s); };
      const t = setTimeout(() => fin(null), ms);
      vivo.oyentes.add(oyente);
    });
    if (visto) return visto;
    const ultimo = await leerUno(id); // por si el aviso en vivo se perdió
    return cumple(ultimo) ? ultimo : null;
  }
  const limite = Date.now() + ms;
  for (;;) {
    const s = await leerUno(id);
    if (cumple(s)) return s;
    if (Date.now() >= limite) return null;
    await dormir(400);
  }
}

/**
 * Ejecuta `servicio` sobre los aparatos dados (objetos del catálogo) y comprueba el resultado de cada uno.
 * Devuelve [{ entity_id, nombre, area, resultado, estado, error? }] con resultado:
 *   confirmada (el aparato cambió) · sin_confirmar (se envió y no cambió a tiempo) · enviada (no se puede comprobar)
 *   sin_conexion (el aparato no responde; no se envió) · error (Home Assistant la rechazó)
 */
export async function ejecutar(objetivos, servicio, extra = {}, { esperaMs = config.homeAssistant.esperaMs } = {}) {
  const salida = new Map();
  const porDominio = new Map();
  for (const o of objetivos) {
    const base = { entity_id: o.entity_id, nombre: o.nombre, area: o.area };
    if (o.estado === "unavailable") { salida.set(o.entity_id, { ...base, resultado: "sin_conexion", estado: "unavailable" }); continue; }
    salida.set(o.entity_id, base);
    if (!porDominio.has(o.dominio)) porDominio.set(o.dominio, []);
    porDominio.get(o.dominio).push(o);
  }
  await Promise.all([...porDominio].map(async ([dominio, lista]) => {
    const ids = lista.map((o) => o.entity_id);
    try {
      await ha("POST", `/services/${dominio}/${servicio}`, { entity_id: ids.length === 1 ? ids[0] : ids, ...extra });
    } catch (err) {
      for (const o of lista) Object.assign(salida.get(o.entity_id), { resultado: "error", error: err.message, estado: o.estado });
      return;
    }
    await Promise.all(lista.map(async (o) => {
      const r = salida.get(o.entity_id);
      const cumple = esperado(dominio, servicio, extra, o.estado);
      if (!cumple) return Object.assign(r, { resultado: "enviada", estado: o.estado });
      const visto = await esperarEstado(o.entity_id, cumple, esperaMs);
      if (visto) return Object.assign(r, { resultado: "confirmada", estado: visto.state });
      const ahora = vivo.listo ? vivo.estados.get(o.entity_id) : await leerUno(o.entity_id);
      Object.assign(r, { resultado: "sin_confirmar", estado: ahora?.state ?? o.estado });
    }));
  }));
  return objetivos.map((o) => salida.get(o.entity_id));
}

// ---------- Cámaras: foto actual a través del servidor (el token de Home Assistant nunca llega a la tablet) ----------
export async function camaraFoto(entityId) {
  if (!/^camera\.[a-z0-9_]+$/.test(entityId)) throw new Error("Cámara inválida.");
  const { url, token } = config.homeAssistant;
  let res;
  try {
    res = await fetch(`${url}/api/camera_proxy/${entityId}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new Error("La cámara no respondió.");
  }
  if (!res.ok) throw new Error(`La cámara respondió ${res.status}`);
  return { type: res.headers.get("content-type") || "image/jpeg", body: Buffer.from(await res.arrayBuffer()) };
}
