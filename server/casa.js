// Lo propio de cada espacio que no depende de Home Assistant: su identificador y su foto de fondo.
// El estado y el control de los aparatos viven en dispositivos.js (gestor de dispositivos).
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

export function slug(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "otros";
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
export function fotoVersion(id) {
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
