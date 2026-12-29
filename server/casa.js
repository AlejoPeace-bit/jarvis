// La casa por espacios para el panel: lee Home Assistant, agrupa los aparatos por área y
// aplica una lista blanca de acciones. Abrir cerraduras NUNCA está permitido desde aquí.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { ha } from "./tools/homeassistant.js";

const DOMINIOS = new Set(["light", "switch", "input_boolean", "fan", "climate", "cover", "lock", "camera", "scene", "binary_sensor", "sensor"]);
const SENSORES = new Set(["temperature", "humidity"]);
const BINARIOS = new Set(["door", "window", "opening", "motion", "occupancy", "gas", "smoke", "moisture", "garage_door"]);

// Home Assistant no expone las áreas por REST; se obtienen renderizando una plantilla.
const AREA_TEMPLATE =
  "{% set ns = namespace(o=[]) %}{% for s in states %}{% set a = area_name(s.entity_id) %}{% if a %}{% set ns.o = ns.o + [[s.entity_id, a]] %}{% endif %}{% endfor %}{{ ns.o | tojson }}";

export function slug(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "otros";
}

export function haConfigured() {
  const { url, token } = config.homeAssistant;
  return Boolean(url && token);
}

let ultimasAreas = new Map();
async function areaMap() {
  try {
    const pairs = await ha("POST", "/template", { template: AREA_TEMPLATE });
    ultimasAreas = new Map(Array.isArray(pairs) ? pairs : []);
  } catch {} // si falla, sirven las últimas conocidas (sin ninguna, todo cae en "Casa")
  return ultimasAreas;
}

function toDevice(s, area) {
  const dominio = s.entity_id.split(".")[0];
  const a = s.attributes || {};
  if (!DOMINIOS.has(dominio)) return null;
  if (dominio === "sensor" && !SENSORES.has(a.device_class)) return null;
  if (dominio === "binary_sensor" && !BINARIOS.has(a.device_class)) return null;
  if (s.state === "unavailable" && dominio !== "camera") return { entity_id: s.entity_id, nombre: a.friendly_name || s.entity_id, dominio, area, estado: "unavailable" };
  return {
    entity_id: s.entity_id,
    nombre: a.friendly_name || s.entity_id,
    dominio,
    area,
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

/** Devuelve [{ id, nombre, foto, dispositivos: [...] }] ordenado por nombre; "Casa" agrupa lo que no tiene área. */
export async function getEspacios() {
  if (!haConfigured()) return null;
  const [states, areas] = await Promise.all([ha("GET", "/states"), areaMap()]);
  const byArea = new Map();
  for (const s of states) {
    const area = areas.get(s.entity_id) || "Casa";
    const d = toDevice(s, area);
    if (!d) continue;
    if (!byArea.has(area)) byArea.set(area, []);
    byArea.get(area).push(d);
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

// ---------- Acciones permitidas ----------
const ACCIONES = {
  light: ["turn_on", "turn_off", "toggle"],
  switch: ["turn_on", "turn_off", "toggle"],
  input_boolean: ["turn_on", "turn_off", "toggle"],
  fan: ["turn_on", "turn_off", "toggle", "set_percentage"],
  climate: ["turn_on", "turn_off", "set_temperature", "set_hvac_mode"],
  cover: ["open_cover", "close_cover", "stop_cover"],
  scene: ["turn_on"],
  lock: ["lock"], // cerrar sí; abrir (unlock / open) nunca
};

/** Valida y ejecuta una acción del panel. ids: uno o varios entity_id del mismo tipo de acción. */
export async function controlar({ entity_id, entity_ids, servicio, datos }) {
  const ids = [].concat(entity_ids || entity_id || []).map(String).filter((id) => /^[a-z_]+\.[a-z0-9_]+$/.test(id)).slice(0, 40);
  if (!ids.length) throw new Error("Falta el dispositivo.");
  const extra = {};
  if (datos && typeof datos === "object") {
    if (datos.temperature != null) extra.temperature = Math.min(30, Math.max(16, Number(datos.temperature)));
    if (datos.percentage != null) extra.percentage = Math.min(100, Math.max(0, Math.round(Number(datos.percentage))));
    if (datos.brightness_pct != null) extra.brightness_pct = Math.min(100, Math.max(1, Math.round(Number(datos.brightness_pct))));
    if (typeof datos.hvac_mode === "string" && /^[a-z_]{2,12}$/.test(datos.hvac_mode)) extra.hvac_mode = datos.hvac_mode;
  }
  const porDominio = new Map();
  for (const id of ids) {
    const dom = id.split(".")[0];
    if (!ACCIONES[dom]?.includes(servicio)) throw new Error(dom === "lock" ? "Abrir la puerta no se puede desde el panel. Usa la huella, el código o la app." : "Acción no permitida.");
    if (!porDominio.has(dom)) porDominio.set(dom, []);
    porDominio.get(dom).push(id);
  }
  for (const [dom, list] of porDominio) {
    await ha("POST", `/services/${dom}/${servicio}`, { entity_id: list.length === 1 ? list[0] : list, ...extra });
  }
}

// ---------- Cámaras: foto actual a través del servidor (el token de Home Assistant nunca llega a la tablet) ----------
export async function camaraFoto(entityId) {
  if (!/^camera\.[a-z0-9_]+$/.test(entityId)) throw new Error("Cámara inválida.");
  const { url, token } = config.homeAssistant;
  const res = await fetch(`${url}/api/camera_proxy/${entityId}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`La cámara respondió ${res.status}`);
  return { type: res.headers.get("content-type") || "image/jpeg", body: Buffer.from(await res.arrayBuffer()) };
}

// ---------- Fotos de fondo de cada espacio (DATA_DIR/espacios/<id>.jpg) ----------
const FOTOS_DIR = path.join(config.dataDir, "espacios");
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export function fotoPath(id) {
  if (!/^[a-z0-9-]{1,60}$/.test(id)) return null;
  for (const ext of Object.values(EXT)) {
    const p = path.join(FOTOS_DIR, `${id}.${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}
function fotoVersion(id) {
  try { return String(Math.round(fs.statSync(fotoPath(id)).mtimeMs)); } catch { return null; }
}
export function guardarFoto(id, mime, buffer) {
  const ext = EXT[String(mime).split(";")[0]];
  if (!ext) throw new Error("Usa una imagen JPG, PNG o WebP.");
  if (!/^[a-z0-9-]{1,60}$/.test(id)) throw new Error("Espacio inválido.");
  fs.mkdirSync(FOTOS_DIR, { recursive: true });
  for (const e of Object.values(EXT)) fs.rmSync(path.join(FOTOS_DIR, `${id}.${e}`), { force: true });
  fs.writeFileSync(path.join(FOTOS_DIR, `${id}.${ext}`), buffer);
}
