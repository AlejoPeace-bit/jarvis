// Base de datos de Jarvis (SQLite incluido en Node, archivo DATA_DIR/jarvis.db) y registro de acciones:
// quién pidió qué, cuándo y con qué resultado. No guarda el contenido de correos ni conversaciones.
import path from "node:path";
import { config } from "./config.js";

const DIAS_GUARDADOS = 90;
const MAX_MEMORIA = 500;

let db = null;
const memoria = []; // respaldo si esta versión de Node no trae SQLite: el registro vive hasta el próximo reinicio
try {
  const { DatabaseSync } = await import("node:sqlite");
  db = new DatabaseSync(path.join(config.dataDir, "jarvis.db"));
  db.exec(`
    CREATE TABLE IF NOT EXISTS acciones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      origen TEXT NOT NULL,
      rol TEXT,
      canal TEXT,
      sesion TEXT,
      accion TEXT NOT NULL,
      objetivo TEXT,
      resultado TEXT NOT NULL,
      detalle TEXT,
      ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS acciones_ts ON acciones (ts);
    PRAGMA user_version = 1;
  `);
} catch (err) {
  db = null;
  console.warn("[registro] sin base de datos; el historial de acciones no sobrevivirá a un reinicio:", err.message);
}

const corto = (v, max) => (v == null ? null : String(v).slice(0, max));

/**
 * Anota una acción. resultado: hecha | sin_confirmar | pendiente | rechazada | error | cancelada | vencida.
 * Nunca lanza: un fallo del registro no debe tumbar la acción que se está anotando.
 */
export function anotar({ origen = "ia", rol, canal, sesion, accion, objetivo, resultado, detalle, ms, ts = Date.now() }) {
  const fila = {
    ts,
    origen: String(origen),
    rol: corto(rol, 20),
    canal: corto(canal, 20),
    sesion: corto(sesion, 80),
    accion: String(accion),
    objetivo: corto(objetivo, 300),
    resultado: String(resultado),
    detalle: detalle == null ? null : corto(typeof detalle === "string" ? detalle : JSON.stringify(detalle), 4000),
    ms: Number.isFinite(ms) ? Math.round(ms) : null,
  };
  try {
    if (db) {
      const r = db
        .prepare("INSERT INTO acciones (ts, origen, rol, canal, sesion, accion, objetivo, resultado, detalle, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(fila.ts, fila.origen, fila.rol, fila.canal, fila.sesion, fila.accion, fila.objetivo, fila.resultado, fila.detalle, fila.ms);
      return Number(r.lastInsertRowid);
    }
  } catch (err) {
    console.warn("[registro] no se pudo anotar:", err.message);
  }
  memoria.push({ id: memoria.length + 1, ...fila });
  if (memoria.length > MAX_MEMORIA) memoria.shift();
  return memoria.length;
}

/** Últimas acciones, de la más reciente a la más antigua. `prefijo` filtra por nombre de acción (ej. "casa."). */
export function ultimas({ limite = 20, desde = 0, prefijo = "" } = {}) {
  const n = Math.min(200, Math.max(1, Math.round(Number(limite)) || 20));
  const t = Number(desde) || 0;
  const p = String(prefijo || "");
  let filas;
  try {
    filas = db
      ? db.prepare("SELECT * FROM acciones WHERE ts >= ? AND substr(accion, 1, ?) = ? ORDER BY ts DESC, id DESC LIMIT ?").all(t, p.length, p, n)
      : memoria.filter((f) => f.ts >= t && f.accion.startsWith(p)).sort((x, y) => y.ts - x.ts || y.id - x.id).slice(0, n);
  } catch (err) {
    console.warn("[registro] no se pudo leer:", err.message);
    filas = [];
  }
  return filas.map((f) => {
    let detalle = f.detalle;
    try { if (detalle) detalle = JSON.parse(detalle); } catch {}
    return { ...f, detalle };
  });
}

/** Borra lo que tenga más de 90 días: el registro sirve para revisar, no para acumular vida de la casa. */
export function purgar(ahora = Date.now()) {
  const limite = ahora - DIAS_GUARDADOS * 86_400_000;
  try {
    if (db) return Number(db.prepare("DELETE FROM acciones WHERE ts < ?").run(limite).changes);
  } catch (err) {
    console.warn("[registro] no se pudo limpiar:", err.message);
    return 0;
  }
  const antes = memoria.length;
  for (let i = memoria.length - 1; i >= 0; i--) if (memoria[i].ts < limite) memoria.splice(i, 1);
  return antes - memoria.length;
}

export const estadoRegistro = () => ({ motor: db ? "sqlite" : "memoria", dias: DIAS_GUARDADOS });

/** La base de datos, para los módulos que guardan allí sus propias tablas (el consumo de la voz). Null si no hay SQLite. */
export const baseDeDatos = () => db;
