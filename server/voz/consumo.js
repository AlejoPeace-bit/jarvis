// Consumo de la voz natural: cuántos caracteres y solicitudes se han pedido a cada servicio, por día.
// Es la cuenta interna de Jarvis, no la factura del servicio: sirve para ver el uso y para cortar a tiempo.
// Vive en la base de datos de Jarvis (tabla voz_uso); los fallos y los cambios de proveedor van al registro de acciones.
import { config } from "../config.js";
import { anotar, baseDeDatos, ultimas } from "../registro.js";

const CAMPOS = ["caracteres", "solicitudes", "memoria", "errores", "respaldos"];
const MESES_GUARDADOS = 13;
const vacio = () => ({ caracteres: 0, solicitudes: 0, memoria: 0, errores: 0, respaldos: 0 });

const db = baseDeDatos();
try {
  db?.exec(`CREATE TABLE IF NOT EXISTS voz_uso (
    dia TEXT NOT NULL, servicio TEXT NOT NULL,
    caracteres INTEGER NOT NULL DEFAULT 0, solicitudes INTEGER NOT NULL DEFAULT 0, memoria INTEGER NOT NULL DEFAULT 0,
    errores INTEGER NOT NULL DEFAULT 0, respaldos INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (dia, servicio)
  )`);
} catch (err) { console.warn("[voz] no se pudo preparar la tabla de consumo:", err.message); }

const sinBase = new Map(); // "dia|servicio" → contadores, si esta versión de Node no trae SQLite
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(new Date());

// Los totales de hoy y del mes se llevan también en memoria: se consultan en cada frase que se dice
let cache = { dia: "", porServicio: new Map() };
function totales(servicio) {
  const dia = hoy();
  if (cache.dia !== dia) cache = { dia, porServicio: new Map() };
  let t = cache.porServicio.get(servicio);
  if (t) return t;
  t = { hoy: vacio(), mes: vacio() };
  const mes = dia.slice(0, 7);
  try {
    if (db) {
      const sumas = CAMPOS.map((c) => `COALESCE(SUM(${c}), 0) AS ${c}`).join(", ");
      Object.assign(t.hoy, db.prepare(`SELECT ${sumas} FROM voz_uso WHERE servicio = ? AND dia = ?`).get(servicio, dia));
      Object.assign(t.mes, db.prepare(`SELECT ${sumas} FROM voz_uso WHERE servicio = ? AND substr(dia, 1, 7) = ?`).get(servicio, mes));
    } else {
      for (const [llave, fila] of sinBase) {
        const [d, s] = llave.split("|");
        if (s !== servicio || !d.startsWith(mes)) continue;
        for (const c of CAMPOS) { t.mes[c] += fila[c]; if (d === dia) t.hoy[c] += fila[c]; }
      }
    }
    for (const parte of [t.hoy, t.mes]) for (const c of CAMPOS) parte[c] = Number(parte[c]) || 0;
  } catch (err) { console.warn("[voz] no se pudo leer el consumo:", err.message); }
  cache.porServicio.set(servicio, t);
  return t;
}

const recientes = new Map(); // para no anotar cien veces el mismo fallo en un minuto

export const consumo = {
  /** Suma (o resta, si un valor es negativo) a los contadores de hoy de un servicio. Nunca lanza. */
  sumar(servicio, campos) {
    const t = totales(servicio);
    const fila = vacio();
    for (const c of CAMPOS) {
      const n = Math.round(Number(campos[c]) || 0);
      fila[c] = n; t.hoy[c] = Math.max(0, t.hoy[c] + n); t.mes[c] = Math.max(0, t.mes[c] + n);
    }
    try {
      if (db) {
        db.prepare(`INSERT INTO voz_uso (dia, servicio, ${CAMPOS.join(", ")}) VALUES (?, ?, ${CAMPOS.map(() => "?").join(", ")})
          ON CONFLICT (dia, servicio) DO UPDATE SET ${CAMPOS.map((c) => `${c} = MAX(0, ${c} + excluded.${c})`).join(", ")}`)
          .run(cache.dia, servicio, ...CAMPOS.map((c) => fila[c]));
      } else {
        const llave = `${cache.dia}|${servicio}`;
        const previa = sinBase.get(llave) || vacio();
        for (const c of CAMPOS) previa[c] = Math.max(0, previa[c] + fila[c]);
        sinBase.set(llave, previa);
      }
    } catch (err) { console.warn("[voz] no se pudo anotar el consumo:", err.message); }
  },

  /** Lo que va de hoy y del mes en un servicio, y cuánto sería el mes entero si el ritmo sigue igual. */
  de(servicio) {
    const t = totales(servicio);
    const [anio, mes, dia] = cache.dia.split("-").map(Number);
    const diasDelMes = new Date(anio, mes, 0).getDate();
    return {
      hoy: { ...t.hoy }, mes: { ...t.mes },
      estimadoMes: Math.round((t.mes.caracteres / Math.max(1, dia)) * diasDelMes),
      dia: cache.dia,
    };
  },

  /** Anota un fallo, un cambio de proveedor o una prueba en el registro de acciones de Jarvis. */
  evento(tipo, servicio, resultado, detalle = {}) {
    const llave = `${tipo}|${servicio}|${detalle.motivo || ""}`;
    const ahora = Date.now();
    if (tipo !== "prueba" && ahora - (recientes.get(llave) || 0) < 60_000) return;
    recientes.set(llave, ahora);
    anotar({ origen: "voz", accion: `voz.${tipo}`, objetivo: servicio, resultado, detalle });
  },

  /** Los últimos fallos, cambios de proveedor y pruebas, del más reciente al más antiguo. */
  eventos(limite = 12) {
    return ultimas({ prefijo: "voz.", limite }).map((f) => ({
      cuando: f.ts, tipo: f.accion.slice(4), servicio: f.objetivo || "", resultado: f.resultado,
      mensaje: typeof f.detalle === "object" && f.detalle ? String(f.detalle.mensaje || "") : String(f.detalle || ""),
      motivo: typeof f.detalle === "object" && f.detalle ? String(f.detalle.motivo || "") : "",
    }));
  },

  /** Borra lo que tenga más de trece meses. */
  purgar() {
    const limite = new Date(); limite.setMonth(limite.getMonth() - MESES_GUARDADOS);
    const desde = limite.toISOString().slice(0, 10);
    try { return db ? Number(db.prepare("DELETE FROM voz_uso WHERE dia < ?").run(desde).changes) : 0; } catch { return 0; }
  },

  /** Para las pruebas: olvida todo el consumo. */
  reiniciar() {
    cache = { dia: "", porServicio: new Map() }; sinBase.clear(); recientes.clear();
    try { db?.exec("DELETE FROM voz_uso"); } catch {}
  },
};
