// Bitácora de obra en Notion: notas dictadas (observaciones, pendientes, avances, compras, acuerdos) por obra y fecha.
// Necesita NOTION_TOKEN (integración interna) y NOTION_BITACORA_DS (ID de la base, compartida con la integración).
import { config } from "../config.js";
import { todayISO } from "./time.js";

const API = "https://api.notion.com/v1";
const VERSION = "2025-09-03";
const TIPOS = ["Observación", "Pendiente", "Avance", "Compra", "Seguridad", "Acuerdo"];

export const bitacoraLista = () => Boolean(config.notion.token && config.notion.bitacora);

export const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
export const corto = (s, n) => String(s || "").trim().slice(0, n);
export const texto = (s) => [{ type: "text", text: { content: corto(s, 1900) } }];

export async function notion(metodo, ruta, cuerpo, deps = {}) {
  const r = await (deps.fetchImpl || fetch)(`${API}${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${config.notion.token}`, "Notion-Version": VERSION, "Content-Type": "application/json" },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(
      r.status === 401 ? "El token de Notion no es válido."
      : r.status === 404 ? "Notion no encuentra la base: falta compartirla con la integración de Jarvis."
      : data.message || `Notion respondió ${r.status}`,
    );
    e.status = r.status;
    throw e;
  }
  return data;
}

/** Obras que ya existen en la bitácora (las opciones del campo Obra). */
async function obrasExistentes(deps) {
  const ds = await notion("GET", `/data_sources/${config.notion.bitacora}`, null, deps);
  return (ds.properties?.Obra?.select?.options || []).map((o) => o.name);
}
/** Empareja lo que se dijo con una obra existente: igual, o una contiene a la otra. */
export function emparejarObra(dicha, existentes) {
  const n = norm(dicha);
  if (!n) return null;
  return existentes.find((o) => norm(o) === n) || existentes.find((o) => norm(o) !== "general" && (norm(o).includes(n) || n.includes(norm(o)))) || null;
}

async function consultar(filtros, deps) {
  const cuerpo = { page_size: 25, sorts: [{ property: "Fecha", direction: "descending" }] };
  if (filtros.length) cuerpo.filter = filtros.length === 1 ? filtros[0] : { and: filtros };
  const ruta = `/data_sources/${config.notion.bitacora}/query`;
  let data;
  try {
    data = await notion("POST", ruta, cuerpo, deps);
  } catch (err) {
    if (![400, 404, 405].includes(err.status)) throw err;
    data = await notion("PATCH", ruta, cuerpo, deps); // algunas versiones de la API usan PATCH aquí
  }
  return (data.results || []).map((p) => ({
    id: p.id,
    nota: (p.properties?.Nota?.title || []).map((t) => t.plain_text).join(""),
    obra: p.properties?.Obra?.select?.name || "General",
    tipo: p.properties?.Tipo?.select?.name || "",
    estado: p.properties?.Estado?.select?.name || "",
    fecha: p.properties?.Fecha?.date?.start || "",
    detalle: (p.properties?.Detalle?.rich_text || []).map((t) => t.plain_text).join(""),
  }));
}

/** Sube una foto a Notion y devuelve el bloque de imagen para la página. Si falla, la nota se guarda sin foto. */
async function bloqueFoto(foto, deps) {
  const ext = foto.mediaType.split("/")[1].replace("jpeg", "jpg");
  const subida = await notion("POST", "/file_uploads", { mode: "single_part", filename: `obra.${ext}`, content_type: foto.mediaType }, deps);
  const form = new FormData();
  form.append("file", new Blob([Buffer.from(foto.data, "base64")], { type: foto.mediaType }), `obra.${ext}`);
  const r = await (deps.fetchImpl || fetch)(`${API}/file_uploads/${subida.id}/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.notion.token}`, "Notion-Version": VERSION },
    body: form,
    signal: AbortSignal.timeout(40_000),
  });
  if (!r.ok) throw new Error(`Notion no recibió la foto (${r.status})`);
  return { object: "block", type: "image", image: { type: "file_upload", file_upload: { id: subida.id } } };
}

const linea = (n) => `${n.fecha.slice(0, 10)} · ${n.obra} · ${n.tipo}${n.tipo === "Pendiente" ? ` (${n.estado || "Abierto"})` : ""}: ${n.nota}${n.detalle ? ` — ${corto(n.detalle, 200)}` : ""}`;

export function bitacoraTools(deps = {}) {
  if (!bitacoraLista()) return [];
  return [
    {
      definition: {
        name: "bitacora_obra",
        description:
          "Bitácora de obra en Notion. Acciones: anotar (obra + nota; opcional tipo, detalle, fecha y adjuntar_foto si el usuario acaba de mandar una foto), consultar (por obra, tipo, solo pendientes abiertos, últimos N días), resolver (marca como resuelto un pendiente, por parte de su texto), obras (lista las obras que ya existen). Úsala para \"anota en la obra tal que…\", \"¿qué pendientes tengo en la bodega?\", \"¿qué anoté esta semana en la casa 19?\", \"ya se resolvió lo de la terraza\". Tipos: Observación (por defecto), Pendiente (algo por hacer), Avance, Compra, Seguridad, Acuerdo. Escribe la nota como una frase corta y clara; lo demás va en detalle.",
        input_schema: {
          type: "object",
          properties: {
            accion: { type: "string", enum: ["anotar", "consultar", "resolver", "obras"] },
            obra: { type: "string", description: "Nombre de la obra o proyecto, como lo dice el usuario" },
            nota: { type: "string", description: "Para anotar: la nota en una frase. Para resolver: parte del texto del pendiente." },
            detalle: { type: "string", description: "Información adicional: medidas, responsables, lo que se ve en la foto" },
            tipo: { type: "string", enum: TIPOS },
            fecha: { type: "string", description: "Fecha YYYY-MM-DD (por defecto hoy)" },
            adjuntar_foto: { type: "boolean", description: "Guardar en la nota la foto que el usuario mandó en este mensaje" },
            solo_abiertos: { type: "boolean", description: "Al consultar: solo pendientes sin resolver" },
            dias: { type: "number", description: "Al consultar: cuántos días hacia atrás (por defecto 30)" },
          },
          required: ["accion"],
        },
      },
      async execute({ accion, obra, nota, detalle, tipo, fecha, adjuntar_foto, solo_abiertos, dias }, ctx = {}) {
        if (accion === "obras") {
          const obras = (await obrasExistentes(deps)).filter((o) => o !== "General");
          return obras.length ? `Obras en la bitácora: ${obras.join(", ")}.` : "Aún no hay obras en la bitácora.";
        }

        if (accion === "anotar") {
          if (!corto(nota, 5)) return "ERROR: falta la nota.";
          const existentes = await obrasExistentes(deps);
          const dicha = corto(obra, 80).replace(/,/g, " ");
          const encontrada = emparejarObra(dicha, existentes);
          const nombreObra = encontrada || dicha || "General";
          const t = TIPOS.includes(tipo) ? tipo : "Observación";
          const properties = {
            Nota: { title: texto(corto(nota, 200)) },
            Obra: { select: { name: nombreObra } },
            Tipo: { select: { name: t } },
            Fecha: { date: { start: /^\d{4}-\d{2}-\d{2}$/.test(fecha || "") ? fecha : todayISO() } },
            Origen: { select: { name: ctx.canal === "telegram" ? "Telegram" : "App" } },
          };
          if (t === "Pendiente") properties.Estado = { select: { name: "Abierto" } };
          if (detalle) properties.Detalle = { rich_text: texto(detalle) };

          let children, avisoFoto = "";
          const foto = adjuntar_foto ? (ctx.images || []).find((f) => f.mediaType.startsWith("image/")) : null;
          if (adjuntar_foto && !foto) avisoFoto = " No había ninguna foto en este mensaje para adjuntar.";
          if (foto) {
            try { children = [await bloqueFoto(foto, deps)]; avisoFoto = " Con la foto adjunta."; }
            catch (err) { avisoFoto = ` La foto no se pudo adjuntar (${err.message}).`; }
          }
          await notion("POST", "/pages", { parent: { type: "data_source_id", data_source_id: config.notion.bitacora }, properties, ...(children ? { children } : {}) }, deps);
          const nueva = !encontrada && dicha ? ` OJO: "${nombreObra}" es una obra NUEVA en la bitácora (las que había: ${existentes.filter((o) => o !== "General").join(", ") || "ninguna"}). Díselo al usuario por si entendiste mal el nombre.` : "";
          return `Anotado en la bitácora — ${nombreObra} · ${t}: ${corto(nota, 200)}.${avisoFoto}${nueva}`;
        }

        // consultar / resolver
        const filtros = [];
        if (obra) {
          const encontrada = emparejarObra(obra, await obrasExistentes(deps));
          if (!encontrada) return `No hay ninguna obra parecida a "${obra}" en la bitácora.`;
          filtros.push({ property: "Obra", select: { equals: encontrada } });
        }

        if (accion === "resolver") {
          if (!corto(nota, 3)) return "ERROR: di qué pendiente se resolvió.";
          filtros.push({ property: "Tipo", select: { equals: "Pendiente" } }, { property: "Estado", select: { equals: "Abierto" } });
          const n = norm(nota);
          const abiertos = await consultar(filtros, deps);
          const palabras = n.split(" ").filter((w) => w.length > 3);
          const candidatos = abiertos.filter((p) => norm(p.nota).includes(n) || (palabras.length && palabras.every((w) => norm(`${p.nota} ${p.detalle}`).includes(w))));
          if (!candidatos.length) return abiertos.length ? `No encontré ese pendiente. Abiertos:\n${abiertos.slice(0, 8).map(linea).join("\n")}` : "No hay pendientes abiertos.";
          if (candidatos.length > 1) return `Hay varios pendientes parecidos; pregunta cuál:\n${candidatos.slice(0, 6).map(linea).join("\n")}`;
          await notion("PATCH", `/pages/${candidatos[0].id}`, { properties: { Estado: { select: { name: "Resuelto" } } } }, deps);
          return `Marcado como resuelto — ${candidatos[0].obra}: ${candidatos[0].nota}.`;
        }

        if (TIPOS.includes(tipo)) filtros.push({ property: "Tipo", select: { equals: tipo } });
        if (solo_abiertos) filtros.push({ property: "Tipo", select: { equals: "Pendiente" } }, { property: "Estado", select: { equals: "Abierto" } });
        else {
          const desde = new Date(Date.now() - Math.min(365, Math.max(1, Number(dias) || 30)) * 86_400_000).toISOString().slice(0, 10);
          filtros.push({ property: "Fecha", date: { on_or_after: desde } });
        }
        const notas = await consultar(filtros, deps);
        return notas.length ? notas.map(linea).join("\n") : "No hay notas con esos criterios.";
      },
    },
  ];
}
