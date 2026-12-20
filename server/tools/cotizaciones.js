// Tablero de cotizaciones en Notion: las que se deben (Por cotizar), las enviadas y cómo terminaron.
// Jarvis las registra por voz, las consulta, las actualiza, y avisa cuando una lleva días sin moverse.
// Las que salen por correo con "Cotización" en el asunto se registran solas.
import { config } from "../config.js";
import { todayISO } from "./time.js";
import { notion, norm, corto, texto } from "./bitacora.js";
import { extractBody } from "./gmail.js";

const ESTADOS = ["Por cotizar", "Enviada", "En seguimiento", "Ganada", "Perdida"];
const ABIERTOS = ["Por cotizar", "Enviada", "En seguimiento"];
const EMPRESAS = ["3P Cubiertas", "La Compuerta", "Paz Puerto", "Personal"];
const CANALES = ["Correo", "WhatsApp", "Otro"];
const DIA = 86_400_000;

export const cotizacionesListas = () => Boolean(config.notion.token && config.notion.cotizaciones);

const esFecha = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const dias = (fecha, hoy = todayISO()) => (fecha ? Math.round((Date.parse(hoy) - Date.parse(fecha.slice(0, 10))) / DIA) : null);
const pesos = (n) => (Number.isFinite(n) ? "$" + Math.round(n).toLocaleString("es-CO") : "sin valor");
const rich = (p) => (p?.rich_text || []).map((t) => t.plain_text).join("");

function fila(p) {
  const pr = p.properties || {};
  return {
    id: p.id,
    asunto: (pr["Cotización"]?.title || []).map((t) => t.plain_text).join(""),
    cliente: rich(pr.Cliente),
    contacto: rich(pr.Contacto),
    empresa: pr.Empresa?.select?.name || "",
    estado: pr.Estado?.select?.name || "",
    valor: pr.Valor?.number ?? null,
    canal: pr.Canal?.select?.name || "",
    solicitud: pr["Fecha solicitud"]?.date?.start || "",
    envio: pr["Fecha envío"]?.date?.start || "",
    vigencia: pr["Vigencia hasta"]?.date?.start || "",
    seguimiento: pr["Último seguimiento"]?.date?.start || "",
    notas: rich(pr.Notas),
    ref: rich(pr.Ref),
  };
}

async function consultar(filtros, deps) {
  const cuerpo = { page_size: 100 };
  if (filtros.length) cuerpo.filter = filtros.length === 1 ? filtros[0] : { and: filtros };
  const data = await notion("POST", `/data_sources/${config.notion.cotizaciones}/query`, cuerpo, deps);
  return (data.results || []).map(fila);
}
const filtroAbiertos = { or: ABIERTOS.map((e) => ({ property: "Estado", select: { equals: e } })) };

/** Días que lleva quieta una cotización: desde la solicitud si se debe, o desde el envío / último seguimiento. */
export function quieta(c, hoy = todayISO()) {
  if (c.estado === "Por cotizar") return dias(c.solicitud, hoy);
  return dias([c.envio, c.seguimiento].filter(Boolean).sort().pop(), hoy);
}
function linea(c, hoy = todayISO()) {
  const d = quieta(c, hoy);
  const tiempo = d === null ? "" : c.estado === "Por cotizar" ? `, pedida hace ${d} día${d === 1 ? "" : "s"}` : ABIERTOS.includes(c.estado) ? `, ${d} día${d === 1 ? "" : "s"} sin movimiento` : "";
  return `${c.cliente || "(sin cliente)"} — ${c.asunto} · ${c.estado}${c.empresa ? ` · ${c.empresa}` : ""} · ${pesos(c.valor)} · ${c.canal || "?"}${tiempo}${c.notas ? ` · Nota: ${corto(c.notas, 160)}` : ""}`;
}

function propiedades({ cliente, asunto, estado, empresa, valor, canal, contacto, fecha, vigencia_dias, notas, ref }, { nuevo = false } = {}) {
  const p = {};
  if (asunto) p["Cotización"] = { title: texto(corto(asunto, 200)) };
  if (cliente) p.Cliente = { rich_text: texto(corto(cliente, 200)) };
  if (contacto) p.Contacto = { rich_text: texto(corto(contacto, 200)) };
  if (ESTADOS.includes(estado)) p.Estado = { select: { name: estado } };
  if (EMPRESAS.includes(empresa)) p.Empresa = { select: { name: empresa } };
  if (CANALES.includes(canal)) p.Canal = { select: { name: canal } };
  if (Number.isFinite(valor) && valor >= 0) p.Valor = { number: Math.round(valor) };
  if (notas) p.Notas = { rich_text: texto(notas) };
  if (ref) p.Ref = { rich_text: texto(ref) };
  const f = esFecha(fecha) ? fecha : nuevo ? todayISO() : "";
  if (f) {
    const est = estado || "Enviada";
    if (est === "Por cotizar") p["Fecha solicitud"] = { date: { start: f } };
    else if (nuevo || est === "Enviada") {
      p["Fecha envío"] = { date: { start: f } };
      if (Number.isFinite(vigencia_dias) && vigencia_dias > 0) {
        p["Vigencia hasta"] = { date: { start: new Date(Date.parse(f) + Math.round(vigencia_dias) * DIA).toISOString().slice(0, 10) } };
      }
    }
  }
  return p;
}

export function cotizacionesTools(deps = {}) {
  if (!cotizacionesListas()) return [];
  return [
    {
      definition: {
        name: "cotizaciones",
        description:
          "Tablero de cotizaciones en Notion. Acciones: registrar (cliente + asunto; estado 'Por cotizar' si alguien la pidió y aún no se envía, 'Enviada' si ya salió; opcional empresa, valor en pesos, canal, contacto, fecha YYYY-MM-DD, vigencia_dias, notas), consultar (por defecto las abiertas: por cotizar, enviadas y en seguimiento; o por estado, cliente o empresa), actualizar (busca por cliente o asunto y cambia estado, valor, notas o marca seguimiento_hoy cuando el usuario ya le escribió al cliente), resumen (cuántas y cuánto dinero hay por estado). Úsala para \"registra una cotización para el centro comercial por 18 millones\", \"Laura me pidió cotización de una cubierta\", \"¿qué cotizaciones tengo pendientes?\", \"¿a quién le debo cotización?\", \"marca la de la clínica como perdida\", \"ya le hice seguimiento a Marta\", \"¿cuánto hay cotizado?\". Si llega un PDF o una foto de una cotización, saca cliente, asunto, valor y vigencia y regístrala.",
        input_schema: {
          type: "object",
          properties: {
            accion: { type: "string", enum: ["registrar", "consultar", "actualizar", "resumen"] },
            cliente: { type: "string", description: "Cliente o empresa cliente. Al consultar o actualizar: parte del nombre." },
            asunto: { type: "string", description: "De qué es la cotización, en pocas palabras. Al actualizar sirve para distinguir entre varias del mismo cliente." },
            estado: { type: "string", enum: ESTADOS },
            empresa: { type: "string", enum: EMPRESAS, description: "Con cuál de las empresas del usuario se cotiza" },
            valor: { type: "number", description: "Valor total en pesos colombianos, sin puntos (18 millones = 18000000)" },
            canal: { type: "string", enum: CANALES },
            contacto: { type: "string", description: "Persona de contacto y cargo" },
            fecha: { type: "string", description: "YYYY-MM-DD. Fecha de solicitud si es 'Por cotizar', de envío si es 'Enviada'. Por defecto hoy." },
            vigencia_dias: { type: "number", description: "Días de vigencia de la propuesta" },
            notas: { type: "string" },
            seguimiento_hoy: { type: "boolean", description: "Al actualizar: el usuario ya hizo seguimiento hoy" },
          },
          required: ["accion"],
        },
      },
      async execute(input) {
        const { accion, cliente, asunto, estado, seguimiento_hoy } = input;

        if (accion === "registrar") {
          if (!corto(cliente, 2) || !corto(asunto, 2)) return "ERROR: faltan el cliente y de qué es la cotización.";
          const est = ESTADOS.includes(estado) ? estado : "Enviada";
          const props = propiedades({ ...input, estado: est }, { nuevo: true });
          // Si ya había una abierta del mismo cliente y asunto parecido (p. ej. estaba "Por cotizar"), se actualiza en vez de duplicar
          const abiertas = (await consultar([filtroAbiertos], deps)).filter((c) => norm(c.cliente).includes(norm(cliente)) || norm(cliente).includes(norm(c.cliente)));
          const misma = abiertas.find((c) => c.estado === "Por cotizar" && est !== "Por cotizar") || abiertas.find((c) => norm(c.asunto) === norm(asunto));
          if (misma) {
            await notion("PATCH", `/pages/${misma.id}`, { properties: props }, deps);
            return `Actualicé la que ya estaba en el tablero — ${cliente}: ${asunto} · ${est} · ${pesos(input.valor)}.`;
          }
          await notion("POST", "/pages", { parent: { type: "data_source_id", data_source_id: config.notion.cotizaciones }, properties: props }, deps);
          return `Registrada — ${cliente}: ${asunto} · ${est} · ${pesos(input.valor)}.`;
        }

        if (accion === "resumen") {
          const todas = await consultar([], deps);
          const mes = todayISO().slice(0, 7);
          const partes = ESTADOS.map((e) => {
            const l = todas.filter((c) => c.estado === e);
            return l.length ? `${e}: ${l.length} (${pesos(l.reduce((s, c) => s + (c.valor || 0), 0))})` : null;
          }).filter(Boolean);
          const delMes = todas.filter((c) => c.envio.startsWith(mes));
          const sinValor = todas.filter((c) => c.valor === null && c.estado !== "Por cotizar").length;
          return `${partes.join(" · ") || "El tablero está vacío."} Enviadas este mes: ${delMes.length} (${pesos(delMes.reduce((s, c) => s + (c.valor || 0), 0))}).${sinValor ? ` Ojo: ${sinValor} no tienen valor registrado, así que los totales están incompletos.` : ""}`;
        }

        // consultar / actualizar: se filtra por cliente y asunto en el servidor (Notion no ignora tildes)
        const filtros = [];
        if (accion === "consultar") {
          if (ESTADOS.includes(estado)) filtros.push({ property: "Estado", select: { equals: estado } });
          else filtros.push(filtroAbiertos);
          if (EMPRESAS.includes(input.empresa)) filtros.push({ property: "Empresa", select: { equals: input.empresa } });
        }
        let lista = await consultar(filtros, deps);
        if (cliente) lista = lista.filter((c) => norm(`${c.cliente} ${c.contacto}`).includes(norm(cliente)));
        if (accion === "actualizar" && asunto && lista.length > 1) {
          const porAsunto = lista.filter((c) => norm(c.asunto).includes(norm(asunto)));
          if (porAsunto.length) lista = porAsunto;
        }

        if (accion === "consultar") {
          if (!lista.length) return "No hay cotizaciones con esos criterios.";
          const orden = (c) => (c.estado === "Por cotizar" ? 0 : 1) * 1000 - (quieta(c) ?? 0);
          return lista.sort((a, b) => orden(a) - orden(b)).slice(0, 25).map((c) => linea(c)).join("\n");
        }

        // actualizar
        if (!cliente && !asunto) return "ERROR: di de qué cliente o cotización se trata.";
        if (!cliente && asunto) lista = lista.filter((c) => norm(c.asunto).includes(norm(asunto)));
        const abiertas = lista.filter((c) => ABIERTOS.includes(c.estado));
        const candidatas = abiertas.length ? abiertas : lista;
        if (!candidatas.length) return "No encontré esa cotización en el tablero.";
        if (candidatas.length > 1) return `Hay varias; pregunta cuál:\n${candidatas.slice(0, 6).map((c) => linea(c)).join("\n")}`;
        const c = candidatas[0];
        const props = propiedades({ ...input, cliente: undefined, asunto: undefined, notas: input.notas ? `${c.notas ? c.notas + " | " : ""}${todayISO()}: ${input.notas}` : undefined });
        if (seguimiento_hoy) {
          props["Último seguimiento"] = { date: { start: todayISO() } };
          if (!props.Estado && c.estado === "Enviada") props.Estado = { select: { name: "En seguimiento" } };
        }
        if (!Object.keys(props).length) return "ERROR: no dijiste qué cambiar.";
        await notion("PATCH", `/pages/${c.id}`, { properties: props }, deps);
        return `Actualizada — ${c.cliente}: ${c.asunto} · ${props.Estado?.select?.name || c.estado} · ${pesos(props.Valor?.number ?? c.valor)}.`;
      },
    },
  ];
}

// ---------- Trabajo diario: registrar las que salieron por correo y avisar las que están quietas ----------

/** Registra en el tablero las cotizaciones enviadas por correo (asunto con "Cotización" y adjunto) que aún no estén. */
export async function registrarDesdeCorreo(gmailApi, deps = {}) {
  const gmail = gmailApi();
  const res = await gmail.users.threads.list({ userId: "me", q: "in:sent subject:(cotización OR cotizacion) has:attachment newer_than:4d", maxResults: 10 });
  const nuevas = [];
  for (const t of res.data.threads || []) {
    const ya = await consultar([{ property: "Ref", rich_text: { equals: t.id } }], deps);
    if (ya.length) continue;
    const hilo = await gmail.users.threads.get({ userId: "me", id: t.id, format: "full" });
    const m = (hilo.data.messages || [])[0];
    if (!m) continue;
    const h = (n) => (m.payload?.headers || []).find((x) => x.name.toLowerCase() === n)?.value || "";
    const para = h("to").split(",")[0].trim();
    const nombre = para.replace(/<.*>/, "").replace(/"/g, "").trim();
    const dominio = (para.match(/@([^>\s]+)/) || [])[1] || "";
    const cuerpo = extractBody(m.payload).body || "";
    const valor = Number(((cuerpo.match(/valor total[^$\n]{0,60}\$\s?([\d.]{5,})/i) || [])[1] || "").replace(/\./g, "")) || undefined;
    const vig = Number((cuerpo.match(/vigencia[^\d\n]{0,40}(\d{1,3})\s*d[ií]as/i) || [])[1]) || undefined;
    const fecha = new Date(Number(m.internalDate)).toISOString().slice(0, 10);
    const asunto = h("subject").replace(/^(re|rv|fwd?):\s*/i, "").replace(/^cotizaci[oó]n\s*(de|para|:|-|–)?\s*/i, "") || h("subject");
    const props = propiedades({ cliente: nombre && !nombre.includes("@") ? nombre : dominio || para, asunto, estado: "Enviada", canal: "Correo", valor, fecha, vigencia_dias: vig, ref: t.id, notas: `Registrada automáticamente desde el correo enviado a ${para}.` }, { nuevo: true });
    await notion("POST", "/pages", { parent: { type: "data_source_id", data_source_id: config.notion.cotizaciones }, properties: props }, deps);
    nuevas.push(asunto);
  }
  return nuevas;
}

/**
 * Arma el aviso de las cotizaciones que hay que mover. `avisadas` guarda cuándo se avisó cada una
 * para no repetir la misma todos los días (se vuelve a recordar a la semana).
 */
export async function pendientesDeMover(avisadas = {}, ahora = Date.now(), deps = {}) {
  const hoy = todayISO();
  const abiertas = await consultar([filtroAbiertos], deps);
  const tocan = abiertas.filter((c) => {
    const d = quieta(c, hoy);
    if (d === null || d > 90) return false; // las muy viejas no se persiguen: se cierran a mano
    const umbral = c.estado === "Por cotizar" ? 2 : config.notion.diasSeguimiento;
    return d >= umbral && ahora - (avisadas[c.id] || 0) > 6.5 * DIA;
  });
  if (!tocan.length) return { texto: "", ids: [] };
  const debo = tocan.filter((c) => c.estado === "Por cotizar");
  const seguir = tocan.filter((c) => c.estado !== "Por cotizar");
  const l = [];
  if (debo.length) l.push("Cotizaciones que debes:", ...debo.map((c) => `- ${c.cliente}: ${c.asunto} (pedida hace ${quieta(c, hoy)} días)`));
  if (seguir.length) l.push("Enviadas sin movimiento:", ...seguir.map((c) => `- ${c.cliente}: ${c.asunto}, ${pesos(c.valor)} (${quieta(c, hoy)} días)`));
  l.push('Dime "prepara el seguimiento de…" o "marca la de… como ganada/perdida".');
  return { texto: `📋 ${l.join("\n")}`, ids: tocan.map((c) => c.id) };
}
