// Freno a quien intenta adivinar la clave: tras varias claves distintas equivocadas, esa conexión espera.
// Cuentan claves DISTINTAS: una tablet que quedó con una clave vieja repite siempre la misma y no bloquea la casa.
import crypto from "node:crypto";
import { isIPv6 } from "node:net";

const MAX_CLAVES = 10;
const VENTANA = 15 * 60_000;
const MAX_ORIGENES = 5000; // tope de memoria

// En IPv6 una sola conexión tiene millones de direcciones: se agrupan por red (/64)
export function origen(ip) {
  const s = String(ip || "").replace(/^::ffff:(?=\d+\.)/i, "");
  if (!isIPv6(s)) return s;
  const [izq, der] = s.split("%")[0].split("::");
  const a = izq ? izq.split(":") : [];
  const b = der ? der.split(":") : [];
  const grupos = der === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return grupos.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":");
}

const huella = (clave) => crypto.createHash("sha256").update(clave).digest("hex");

export function crearFreno({ max = MAX_CLAVES, ventana = VENTANA } = {}) {
  const fallos = new Map(); // origen -> { claves: Set, hasta }
  const vigente = (ip, ahora) => {
    const id = origen(ip);
    const r = fallos.get(id);
    if (r && r.hasta <= ahora) { fallos.delete(id); return null; }
    return r || null;
  };
  return {
    /** Minutos que faltan para poder intentar de nuevo (0 = puede). */
    espera(ip, ahora = Date.now()) {
      const r = vigente(ip, ahora);
      return r && r.claves.size >= max ? Math.max(1, Math.ceil((r.hasta - ahora) / 60_000)) : 0;
    },
    fallo(ip, clave, ahora = Date.now()) {
      if (!clave) return; // abrir la app sin clave no es un intento
      let r = vigente(ip, ahora);
      if (!r) {
        if (fallos.size >= MAX_ORIGENES) {
          for (const [k, v] of fallos) if (v.hasta <= ahora) fallos.delete(k);
          if (fallos.size >= MAX_ORIGENES) fallos.delete(fallos.keys().next().value);
        }
        r = { claves: new Set(), hasta: ahora + ventana };
        fallos.set(origen(ip), r);
      }
      r.claves.add(huella(String(clave)));
      if (r.claves.size >= max) r.hasta = ahora + ventana;
    },
  };
}
