// Tus flujos de n8n como herramientas de Jarvis.
// Defínelos en la variable N8N_FLOWS (JSON) o en el archivo DATA_DIR/flujos.json:
// [
//   { "nombre": "registrar_gasto", "descripcion": "Registra un gasto en la hoja familiar. Datos: monto, categoria, descripcion", "url": "https://.../webhook/gastos" },
//   Desde la tablet de la casa solo se puede pedir el registro de gastos y los flujos con "panel": true ("panel": false lo quita).
//   { "nombre": "publicar_instagram", "descripcion": "...", "url": "https://.../webhook/ig", "metodo": "POST", "cabeceras": { "x-token": "..." } }
// ]
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { definir, pedir, paraLaIA, ctxDeHerramienta } from "../puerta.js";

export function loadFlows() {
  let flows = [];
  try {
    if (config.n8nFlowsJson) flows = JSON.parse(config.n8nFlowsJson);
  } catch (err) {
    console.warn("N8N_FLOWS no es JSON válido:", err.message);
  }
  const file = path.join(config.dataDir, "flujos.json");
  try {
    if (fs.existsSync(file)) flows = flows.concat(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch (err) {
    console.warn("flujos.json no es JSON válido:", err.message);
  }
  return flows.filter((f) => f && f.nombre && f.url);
}

// Registrar gastos queda activo en la tablet sin tocar la configuración (registrar_gasto, registro-gastos, gastos…)
const REGISTRA_GASTOS = /^(regist\w*[\s_-]*(de[\s_-]*)?)?gastos?$/i;
const enPanel = (f) => f.panel === true || (f.panel !== false && REGISTRA_GASTOS.test(String(f.nombre).trim()));

const flujosPara = (rol) => loadFlows().filter((f) => rol !== "panel" || enPanel(f));

export function n8nTools(role = "admin") {
  const flows = flujosPara(role);
  if (!flows.length) return [];
  const listado = flows.map((f) => `- ${f.nombre}: ${f.descripcion || "(sin descripción)"}${f.aprobar === true ? " (necesita que la persona lo apruebe en la pantalla)" : ""}`).join("\n");
  return [
    {
      politica: "propia", // pasa por la puerta de autorización, que la registra
      definition: {
        name: "ejecutar_flujo",
        description: `Ejecuta una automatización de n8n del usuario enviándole datos. Flujos disponibles:\n${listado}\nPasa en 'datos' los campos que el flujo necesita según su descripción.`,
        input_schema: {
          type: "object",
          properties: {
            nombre: { type: "string", description: "Nombre exacto del flujo", enum: flows.map((f) => f.nombre) },
            datos: { type: "object", description: "Datos a enviar al flujo (JSON)" },
          },
          required: ["nombre"],
        },
      },
      async execute({ nombre, datos }, ctx = {}) {
        return paraLaIA(await pedir("flujo.ejecutar", { nombre, datos }, { ...ctxDeHerramienta(ctx), rol: ctx.role || role }));
      },
    },
  ];
}

// Los flujos de n8n pasan por la puerta: solo los que el rol puede ver y, si el flujo trae "aprobar": true
// (publicar, pagar, escribirle a alguien), esperando la aprobación de una persona.
definir({
  nombre: "flujo.ejecutar",
  validar({ nombre, datos }, ctx) {
    if (!flujosPara(ctx.rol).some((f) => f.nombre === nombre)) throw new Error(`no existe el flujo '${String(nombre).slice(0, 80)}'.`);
    return { nombre, datos: datos && typeof datos === "object" && !Array.isArray(datos) ? datos : {} };
  },
  autorizar: ({ nombre }, ctx) => (flujosPara(ctx.rol).find((f) => f.nombre === nombre)?.aprobar === true ? "aprobacion" : "permitida"),
  resumen: ({ nombre, datos }) => ({ objetivo: nombre, titulo: `Ejecutar la automatización «${nombre}»`, detalle: Object.keys(datos).length ? JSON.stringify(datos, null, 1).slice(0, 1500) : "" }),
  async ejecutar({ nombre, datos }, ctx) {
    const flow = flujosPara(ctx.rol).find((f) => f.nombre === nombre);
    if (!flow) return { estado: "error", texto: `no existe el flujo '${nombre}'.` };
    const metodo = flow.metodo || "POST";
    let res;
    try {
      res = await fetch(flow.url, {
        method: metodo,
        headers: { "Content-Type": "application/json", ...(flow.cabeceras || {}) },
        body: metodo === "GET" ? undefined : JSON.stringify({ origen: "jarvis", ...datos }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      return { estado: "error", texto: `No se pudo llamar el flujo '${nombre}': ${err?.name === "TimeoutError" ? "no respondió a tiempo" : err.message}` };
    }
    const text = (await res.text()).slice(0, 4000);
    return res.ok
      ? { estado: "hecha", texto: `Flujo '${nombre}' ejecutado (HTTP ${res.status}). Respuesta: ${text || "(vacía)"}` }
      : { estado: "error", texto: `El flujo '${nombre}' respondió HTTP ${res.status}: ${text}` };
  },
});
