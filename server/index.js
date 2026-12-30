import express from "express";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { runAgent, estadoWeb, actividadDe } from "./agent.js";
import { sessionStore } from "./memory.js";
import { buildToolset } from "./tools/index.js";
import * as googleAuth from "./google.js";
import { crearFreno } from "./intentos.js";
import { sttAvailable, sttResumen, transcribe, transcribirDetalle } from "./stt.js";
import * as escucha from "./escucha.js";
import { voz } from "./voz/index.js";
import { getWeather } from "./tools/clima.js";
import { readLista, applyLista } from "./tools/lista.js";
import { readTimers, removeTimer } from "./tools/temporizador.js";
import { getMonthSpend } from "./tools/finanzas.js";
import { fotoPath, guardarFoto } from "./casa.js";
import { getEspacios, camaraFoto, haConfigured, conexion, iniciarEnVivo } from "./dispositivos.js";
import { pedir, resolver, pendientesDe } from "./puerta.js";
import { ACCIONES_CASA, accionDeServicio, avisoDe } from "./acciones-casa.js";
import { ultimas, purgar, estadoRegistro } from "./registro.js";
import { calendarTools } from "./tools/calendar.js";
import { todayISO } from "./tools/time.js";
import { paraPanel as recordatoriosPanel, tick as tickRecordatorios, PROMPT_RESUMEN } from "./recordatorios.js";
import { iniciarTelegram, enviar as enviarTelegram, telegramListo } from "./telegram.js";
import { tickAvisos, eventosDeHoy } from "./avisos.js";
import { crear as crearRecordatorio } from "./recordatorios.js";
import { lluviaPorHora } from "./tools/clima.js";
import { cotizacionesListas, registrarDesdeCorreo, pendientesDeMover } from "./tools/cotizaciones.js";
import { horaLocal } from "./tools/time.js";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
const jsonCorto = express.json({ limit: "200kb" });
// /api/chat puede traer una foto: su cuerpo se lee después de comprobar la clave, con un límite mayor
app.use((req, res, next) => (req.path === "/api/chat" ? next() : jsonCorto(req, res, next)));

// ---------- Seguridad ----------
function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}
/** Devuelve el rol de la clave: "admin" (clave principal), "panel" (tablet de la cocina) o null. */
function roleOf(key) {
  key = key || "";
  if (config.password && safeEqual(key, config.password)) return "admin";
  if (config.panelPassword && config.panelPassword.length >= 8 && safeEqual(key, config.panelPassword)) return "panel";
  return null;
}
const freno = crearFreno();
/** Revisa la clave y frena a quien va probando claves. Devuelve { role } o { status, error }. */
function revisarClave(req, key) {
  const minutos = freno.espera(req.ip);
  if (minutos) return { status: 429, error: `Demasiados intentos fallidos. Espera ${minutos} min.` };
  const role = roleOf(key);
  if (role) return { role };
  freno.fallo(req.ip, key);
  return { status: 401, error: "Clave incorrecta." };
}
function requireAuth(req, res, next) {
  if (!config.password) return res.status(500).json({ error: "El servidor no tiene JARVIS_PASSWORD configurada." });
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const { role, status, error } = revisarClave(req, token);
  if (!role) return res.status(status).json({ error });
  req.role = role;
  next();
}
const soloPrincipal = (req, res, next) => (req.role === "admin" ? next() : res.status(403).json({ error: "Eso solo se hace con la clave principal." }));
// Las sesiones del panel viven aparte: la tablet nunca puede leer la conversación del celular
function sessionFor(req, sessionId) {
  const sid = typeof sessionId === "string" && /^[\w-]{1,64}$/.test(sessionId) ? sessionId : crypto.randomUUID();
  return req.role === "panel" ? `panel-${sid}` : sid;
}

// Límite simple: 40 peticiones por minuto por IP
const hits = new Map();
function rateLimit(req, res, next) {
  const now = Date.now();
  const rec = hits.get(req.ip) || { count: 0, reset: now + 60_000 };
  if (now > rec.reset) Object.assign(rec, { count: 0, reset: now + 60_000 });
  rec.count += 1;
  hits.set(req.ip, rec);
  if (rec.count > 40) return res.status(429).json({ error: "Demasiadas peticiones. Espera un momento." });
  next();
}

// ---------- API ----------
app.get("/api/health", requireAuth, (req, res) => {
  const toolset = buildToolset(req.role);
  res.json({
    ok: true,
    rol: req.role,
    nombre: config.assistantName,
    modelo: config.model,
    google: { configurado: googleAuth.isConfigured(), conectado: googleAuth.isConnected() },
    n8n: toolset.status.n8n,
    homeAssistant: toolset.status.homeAssistant,
    casa: conexion(),
    registro: estadoRegistro(),
    youtube: toolset.status.youtube,
    voz: sttAvailable(),
    vozNatural: voz.resumen(),
    telegram: telegramListo(),
    bitacora: toolset.status.bitacora,
    cotizaciones: toolset.status.cotizaciones,
    busquedaWeb: estadoWeb(),
    herramientas: toolset.names,
  });
});

// Voz a texto: el navegador manda el audio grabado (webm/ogg/mp4) como cuerpo crudo
const audioCrudo = express.raw({ type: ["audio/*", "application/octet-stream"], limit: "15mb" });
app.post(
  "/api/transcribe",
  requireAuth,
  rateLimit,
  audioCrudo,
  async (req, res) => {
    if (!sttAvailable()) return res.status(503).json({ error: "La voz del servidor no está configurada." });
    if (!req.body || !req.body.length) return res.status(400).json({ error: "No llegó audio." });
    const tipo = req.get("content-type") || "audio/webm";
    // Etapa A del registro por etapas: llegó un audio. El audio no se guarda, solo su tamaño y lo que midió la pantalla.
    const turno = escucha.abrir({ rol: req.role, A: { bytes: req.body.length, formato: tipo.split(";")[0].slice(0, 30), ...escucha.leerCaptura(req.get("x-captura")) } });
    try {
      const r = await transcribirDetalle(req.body, tipo);
      escucha.anotarB(turno, r);
      res.json({ text: r.text, turno, seguridad: r.seguridad, motivo: r.text ? undefined : r.motivo });
    } catch (err) {
      escucha.anotarB(turno, { error: err.motivo || "servicio" });
      console.error("Error en /api/transcribe:", err.message);
      res.status(500).json({ error: err.message, motivo: err.motivo || "servicio" });
    }
  },
);

// ---------- Diagnóstico de escucha ----------
// Qué motor transcribe, el registro por etapas y la prueba guiada de Ajustes. Nada de esto guarda audio.
app.get("/api/escucha", requireAuth, (req, res) => {
  res.json({ rol: req.role, motor: sttResumen(), ...escucha.estado({ rol: req.role }) });
});
// Guardar el texto de los turnos es decisión de quien tiene la clave principal, y se apaga solo
app.post("/api/escucha/modo", requireAuth, soloPrincipal, rateLimit, (req, res) => {
  res.json({ modo: escucha.fijarModo(req.body?.activo === true) });
});
app.post("/api/escucha/borrar", requireAuth, soloPrincipal, rateLimit, (req, res) => {
  escucha.borrar();
  res.json({ ok: true });
});
// Prueba guiada: transcribe una grabación y la compara con la frase que se pidió leer. `contexto=0` la transcribe
// sin el texto de contexto, para comparar. El texto vuelve a quien hizo la prueba y no se guarda.
app.post("/api/escucha/probar", requireAuth, rateLimit, audioCrudo, async (req, res) => {
  if (!sttAvailable()) return res.status(503).json({ error: "La voz del servidor no está configurada.", motivo: "sin_servicio" });
  if (!req.body || !req.body.length) return res.status(400).json({ error: "No llegó audio.", motivo: "sin_audio" });
  const tipo = req.get("content-type") || "audio/webm";
  const esperado = typeof req.query.esperado === "string" ? req.query.esperado.slice(0, 200) : "";
  const turno = escucha.abrir({ rol: req.role, origen: "prueba", A: { bytes: req.body.length, formato: tipo.split(";")[0].slice(0, 30), ...escucha.leerCaptura(req.get("x-captura")) } });
  try {
    const r = await transcribirDetalle(req.body, tipo, { contexto: req.query.contexto !== "0" });
    escucha.anotarB(turno, r);
    res.json({ texto: r.text, motivo: r.text ? "" : r.motivo, seguridad: r.seguridad, sinVoz: r.sinVoz, tramos: r.tramos, servicio: r.servicio, modelo: r.modelo, ms: r.ms, segundos: r.segundos, bytes: r.bytes, contexto: r.contexto, comparacion: esperado ? escucha.comparar(esperado, r.text) : null });
  } catch (err) {
    escucha.anotarB(turno, { error: err.motivo || "servicio" });
    res.status(err.estado === 429 ? 429 : 502).json({ error: err.message, motivo: err.motivo || "servicio" });
  }
});

// Foto adjunta: llega como data URL (data:image/jpeg;base64,...) ya reducida por la app
function leerFoto(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  return m ? { mediaType: m[1], data: m[2] } : null;
}

app.post("/api/chat", requireAuth, rateLimit, express.json({ limit: "7mb" }), async (req, res) => {
  const { message, sessionId, image, turno } = req.body || {};
  const foto = image && req.role === "admin" ? leerFoto(image) : null;
  if (image && !foto) return res.status(400).json({ error: req.role === "admin" ? "La foto no se pudo leer (usa JPG o PNG)." : "Las fotos solo se envían desde la app principal." });
  const texto = typeof message === "string" ? message.trim() : "";
  if (!texto && !foto) return res.status(400).json({ error: "Falta el mensaje." });
  const sid = sessionFor(req, sessionId);
  const inicio = Date.now();
  try {
    const result = await runAgent({ sessionId: sid, message: texto.slice(0, 4000), role: req.role, images: foto ? [foto] : [] });
    // Etapas C, D y E del registro por etapas: qué se le mandó a la IA, qué herramientas eligió y cómo terminó
    escucha.anotarChat(turno, { rol: req.role, texto, ms: Date.now() - inicio, acciones: result.actions, respuesta: result.reply });
    res.json({ ...result, sessionId: sid.replace(/^panel-/, "") });
  } catch (err) {
    escucha.anotarChat(turno, { rol: req.role, texto, ms: Date.now() - inicio, error: true });
    console.error("Error en /api/chat:", err);
    const raw = err?.error?.error?.message || err?.message || "Error desconocido";
    res.status(500).json({ error: mensajeClaro(raw, err?.status) });
  }
});

// ---------- Identidad de voz ----------
// La pantalla pide aquí el catálogo y el audio; las claves de los servicios no salen del servidor.
const responderVoz = (res, err) => {
  if (!err.motivo) console.error("Error en la voz:", err);
  res.status(err.estado || 500).json({ error: err.motivo ? err.message : "No se pudo generar la voz.", motivo: err.motivo || "servicio" });
};
app.get("/api/voz", requireAuth, async (req, res) => {
  try { res.json(await voz.estado({ rol: req.role })); } catch (err) { responderVoz(res, err); }
});
// Guardar la voz lo puede hacer cualquier pantalla; el respaldo y los límites, solo la clave principal (lo revisa la capa de voz)
app.post("/api/voz/ajustes", requireAuth, rateLimit, async (req, res) => {
  try { res.json(await voz.guardar(req.body && typeof req.body === "object" ? req.body : {}, { rol: req.role })); } catch (err) { responderVoz(res, err); }
});
// Prueba real de un servicio: conexión, clave, voces y un audio corto. Gasta unos 40 caracteres.
app.post("/api/voz/probar", requireAuth, rateLimit, async (req, res) => {
  try {
    const { servicio, voz: id } = req.body || {};
    res.json(await voz.probar(typeof servicio === "string" ? servicio : "", { voz: typeof id === "string" ? id : "" }));
  } catch (err) { responderVoz(res, err); }
});
// Una respuesta se pide por frases, así que este camino tiene su propio límite: 120 peticiones por minuto por equipo
const pedidosDeVoz = new Map();
app.post("/api/voz/hablar", requireAuth, async (req, res) => {
  const ahora = Date.now();
  const recientes = (pedidosDeVoz.get(req.ip) || []).filter((t) => ahora - t < 60_000);
  if (recientes.length >= 120) return res.status(429).json({ error: "Demasiadas peticiones de voz. Espera un momento.", motivo: "limite" });
  recientes.push(ahora); pedidosDeVoz.set(req.ip, recientes);
  if (pedidosDeVoz.size > 500) for (const [ip, ts] of pedidosDeVoz) if (ahora - ts.at(-1) > 60_000) pedidosDeVoz.delete(ip);
  try {
    const { texto, voz: id, ajustes } = req.body || {};
    const { audio, voz: usada, respaldo } = await voz.sintetizar(texto, { voz: typeof id === "string" ? id : "", ajustes: ajustes && typeof ajustes === "object" ? ajustes : undefined });
    res.set({ "Content-Type": "audio/mpeg", "Cache-Control": "no-store", "X-Voz": usada });
    // Si habló el servicio de respaldo, la pantalla lo sabe para avisar; el audio es uno solo
    if (respaldo) res.set({ "X-Voz-Respaldo": respaldo.de, "X-Voz-Aviso": encodeURIComponent(respaldo.mensaje) });
    res.send(audio);
  } catch (err) { responderVoz(res, err); }
});

// Qué hace Jarvis ahora en esta conversación: la pantalla lo consulta mientras espera la respuesta
app.get("/api/actividad", requireAuth, (req, res) => {
  const sid = typeof req.query.sessionId === "string" && /^[\w-]{1,64}$/.test(req.query.sessionId) ? sessionFor(req, req.query.sessionId) : "";
  res.json(sid ? actividadDe(sid) : { fase: "reposo", etiqueta: "" });
});

app.post("/api/reset", requireAuth, (req, res) => {
  const { sessionId } = req.body || {};
  if (sessionId) sessionStore.reset(sessionFor(req, sessionId));
  res.json({ ok: true });
});

// ---------- Panel de la cocina ----------
async function agendaHoy() {
  const day = todayISO();
  const off = new Intl.DateTimeFormat("en-US", { timeZone: config.timezone, timeZoneName: "longOffset" })
    .formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value.replace("GMT", "") || "-05:00";
  const tool = calendarTools.find((t) => t.definition.name === "consultar_agenda");
  const raw = await tool.execute({ desde: `${day}T00:00:00${off}`, hasta: `${day}T23:59:59${off}` });
  if (!raw.startsWith("[")) return [];
  return JSON.parse(raw).map((e) => ({ titulo: e.titulo, inicio: e.inicio, fin: e.fin, lugar: e.lugar }));
}
// Traduce los errores más comunes del servicio de IA a algo que se entienda en la pantalla
function mensajeClaro(raw, status) {
  if (/credit balance/i.test(raw)) return "Se acabó el saldo de la cuenta de Anthropic. Hay que recargar créditos para que pueda responder.";
  if (status === 401 || /invalid x-api-key|authentication/i.test(raw)) return "La clave de Anthropic no es válida. Hay que actualizarla en el servidor.";
  if (status === 429) return "Estoy recibiendo demasiadas peticiones. Intenta de nuevo en un momento.";
  if (status === 529 || /overloaded/i.test(raw)) return "El servicio está saturado en este momento. Intenta de nuevo en un momento.";
  return raw;
}

const settle = (p) => p.then((v) => ({ ok: true, v })).catch((e) => ({ ok: false, e: e.message }));

app.get("/api/panel", requireAuth, async (req, res) => {
  const toolset = buildToolset(req.role);
  const [clima, agenda, gasto, casa] = await Promise.all([
    settle(getWeather()),
    toolset.status.google ? settle(agendaHoy()) : Promise.resolve({ ok: false, e: "Google no conectado" }),
    toolset.status.finanzas ? settle(getMonthSpend()) : Promise.resolve({ ok: true, v: null }),
    haConfigured() ? settle(getEspacios()) : Promise.resolve({ ok: true, v: null }),
  ]);
  res.json({
    ahora: Date.now(),
    nombre: config.assistantName,
    clima: clima.ok ? clima.v : { error: clima.e },
    agenda: agenda.ok ? agenda.v : { error: agenda.e },
    lista: readLista(),
    temporizadores: readTimers(),
    recordatorios: recordatoriosPanel(),
    gasto: gasto.ok ? gasto.v : { error: gasto.e },
    espacios: casa.ok ? casa.v : { error: casa.e },
    voz: sttAvailable(),
    wake: config.picovoiceKey ? { picovoiceKey: config.picovoiceKey } : null,
  });
});

app.post("/api/lista", requireAuth, (req, res) => {
  const { accion, id, items } = req.body || {};
  if (!["agregar", "quitar", "alternar", "marcar", "desmarcar", "limpiar_hechos", "vaciar"].includes(accion)) return res.status(400).json({ error: "Acción inválida." });
  const { items: lista } = applyLista({ accion, id, items: items ? [].concat(items).slice(0, 20).map((t) => String(t).slice(0, 80)) : [] });
  res.json({ lista });
});

app.get("/api/recordatorios", requireAuth, (req, res) => {
  res.json({ recordatorios: recordatoriosPanel() });
});

app.post("/api/temporizador", requireAuth, (req, res) => {
  const { id } = req.body || {};
  res.json({ temporizadores: id ? removeTimer(String(id)) : readTimers() });
});

// Estado de la casa por espacios (el panel lo consulta seguido mientras hay un espacio abierto)
app.get("/api/casa", requireAuth, async (req, res) => {
  try {
    res.json({ espacios: haConfigured() ? await getEspacios() : null, conexion: conexion() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Un botón de la pantalla pide una acción: pasa por la misma puerta de autorización que la voz y la IA.
// Acepta { accion } con nombre fijo o, como las pantallas actuales, { servicio } de Home Assistant, que se traduce.
app.post("/api/casa", requireAuth, rateLimit, async (req, res) => {
  const { accion, servicio, entity_id, entity_ids, datos, valor, modo } = req.body || {};
  const nombre = typeof accion === "string" && Object.hasOwn(ACCIONES_CASA, accion) ? accion : accionDeServicio(servicio);
  if (!nombre) return res.status(400).json({ error: "Acción no permitida." });
  try {
    const r = await pedir(`casa.${nombre}`, { dispositivos: entity_ids ?? entity_id, datos, valor, modo }, { rol: req.role, canal: req.role === "panel" ? "panel" : "app", origen: "boton" });
    if (r.estado === "rechazada") return res.status(400).json({ error: r.texto });
    if (r.estado === "pendiente") return res.status(202).json({ ok: false, aprobacion: r.aprobacion });
    if (r.estado === "error") return res.status(502).json({ error: avisoDe(r) || r.texto });
    res.json({ ok: true, espacios: await getEspacios(), aviso: avisoDe(r) || undefined });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Aprobaciones: lo sensible espera el toque de una persona con la clave principal ----------
async function responderAprobacion(id, decision, ctx) {
  const r = await resolver(id, decision, ctx);
  // La conversación queda enterada de lo que pasó en la pantalla, para que el asistente no lo repita ni lo invente
  if (r.sesion && r.titulo) sessionStore.anotar(r.sesion, `La persona tocó «${decision === "aprobar" ? "Aprobar" : "Cancelar"}» en la pantalla: ${r.titulo}`, r.texto);
  return r;
}
app.get("/api/aprobaciones", requireAuth, soloPrincipal, (req, res) => {
  res.json({ aprobaciones: pendientesDe() });
});
app.post("/api/aprobaciones/:id", requireAuth, soloPrincipal, rateLimit, async (req, res) => {
  const decision = req.body?.decision === "aprobar" ? "aprobar" : "cancelar";
  const r = await responderAprobacion(String(req.params.id), decision, { rol: req.role, canal: "app" });
  if (r.estado === "vencida") return res.status(410).json({ error: r.texto });
  if (r.estado === "rechazada") return res.status(403).json({ error: r.texto });
  if (r.estado === "error") return res.status(502).json({ error: r.texto });
  res.json({ estado: r.estado, texto: r.texto });
});

// Registro de acciones: quién pidió qué, cuándo y con qué resultado
app.get("/api/acciones", requireAuth, soloPrincipal, (req, res) => {
  res.json({ registro: estadoRegistro(), acciones: ultimas({ limite: req.query.limite, desde: req.query.desde, prefijo: req.query.casa ? "casa." : "" }) });
});

app.get("/api/camara", requireAuth, async (req, res) => {
  try {
    const { type, body } = await camaraFoto(String(req.query.entity || ""));
    res.set({ "Content-Type": type, "Cache-Control": "no-store" }).send(body);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Foto de fondo de cada espacio. Verla: cualquier clave. Cambiarla: solo la clave principal.
app.get("/api/espacio/:id/foto", requireAuth, (req, res) => {
  const p = fotoPath(String(req.params.id));
  if (!p) return res.status(404).json({ error: "Sin foto." });
  res.set("Cache-Control", "private, max-age=86400").sendFile(p);
});
app.post("/api/espacio/:id/foto", requireAuth, express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "8mb" }), (req, res) => {
  if (req.role !== "admin") return res.status(403).json({ error: "Las fotos se cambian con la clave principal, no con la del panel." });
  if (!req.body?.length) return res.status(400).json({ error: "No llegó la imagen." });
  try {
    guardarFoto(String(req.params.id), req.get("content-type"), req.body);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---------- OAuth de Google (se hace una sola vez desde el navegador) ----------
app.get("/auth/google", (req, res) => {
  const clave = typeof req.query.key === "string" ? req.query.key : "";
  const { role, status, error } = revisarClave(req, clave);
  if (role !== "admin") return res.status(status || 401).send(status === 429 ? error : "Agrega ?key=TU_CLAVE a la URL.");
  if (!googleAuth.isConfigured()) return res.status(500).send("Faltan GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET o PUBLIC_URL.");
  res.redirect(googleAuth.getAuthUrl());
});

app.get("/auth/google/callback", async (req, res) => {
  try {
    await googleAuth.handleCallback(String(req.query.code || ""), String(req.query.state || ""));
    res.send(page("Google conectado", `Listo. ${config.assistantName} ya puede ver tu agenda y tu correo. Puedes cerrar esta pestaña y volver a la app.`));
  } catch (err) {
    res.status(400).send(page("No se pudo conectar", err.message));
  }
});

function page(title, body) {
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui;background:#0b0f14;color:#e6edf3;display:grid;place-items:center;height:100vh;margin:0;text-align:center;padding:24px"><div><h1 style="color:#4fd1ff">${title}</h1><p>${body}</p><p><a href="/" style="color:#4fd1ff">Volver a la app</a></p></div></body></html>`;
}

// ---------- PWA ----------
app.use(
  express.static(PUBLIC_DIR, {
    setHeaders(res, filePath) {
      if (/sw\.js$|index\.html$|panel\.html$/.test(filePath)) res.setHeader("Cache-Control", "no-cache");
      if (filePath.endsWith(".webmanifest")) res.setHeader("Content-Type", "application/manifest+json");
    },
  }),
);

// ---------- Recordatorios, resumen de la mañana y Telegram ----------
function iniciarSegundoPlano() {
  // La casa en vivo: una conexión permanente con Home Assistant; si se cae, se sigue por consulta directa
  if (haConfigured()) console.log(`Casa: ${iniciarEnVivo() ? "conectando en vivo con Home Assistant" : "por consulta directa (este Node no trae WebSocket)"}`);
  purgar(); voz.mantenimiento();
  setInterval(() => { purgar(); voz.mantenimiento(); }, 24 * 3600_000).unref();
  const notificar = (texto) => (telegramListo() ? enviarTelegram(texto) : Promise.resolve());
  const resumir = async () => {
    sessionStore.reset("resumen");
    const out = await runAgent({ sessionId: "resumen", message: PROMPT_RESUMEN, role: "admin", canal: "telegram" });
    return out.reply;
  };
  setInterval(() => tickRecordatorios(Date.now(), { notificar, resumir }).catch((e) => console.warn("[recordatorios]", e.message)), 15_000);
  // Avisos antes de cada cita: al celular si hay Telegram; si no, suenan en el panel de la casa
  const avisar = (texto) =>
    telegramListo()
      ? enviarTelegram(texto)
      : Promise.resolve(crearRecordatorio({ texto: texto.replace(/^📅\s*/, "").split("\n")[0], cuando: Date.now(), destino: "panel" }));
  setInterval(() => {
    if (!(googleAuth.isConfigured() && googleAuth.isConnected())) return;
    tickAvisos(Date.now(), { eventos: () => eventosDeHoy(googleAuth.calendarApi), lluviaPorHora, notificar: avisar }).catch((e) => console.warn("[avisos]", e.message));
  }, 60_000);
  // Cotizaciones: una vez al día (después de las 8:00) se registran las enviadas por correo y se avisan las quietas
  const ESTADO_COT = path.join(config.dataDir, "cotizaciones-estado.json");
  setInterval(async () => {
    if (!cotizacionesListas() || horaLocal(Date.now()) < "08:00") return;
    let estado = { dia: "", avisadas: {} };
    try { estado = { ...estado, ...JSON.parse(fs.readFileSync(ESTADO_COT, "utf8")) }; } catch {}
    if (estado.dia === todayISO()) return;
    estado.dia = todayISO();
    fs.writeFileSync(ESTADO_COT, JSON.stringify(estado)); // primero se marca el día: si algo falla no se repite en bucle
    try {
      if (googleAuth.isConfigured() && googleAuth.isConnected()) {
        const nuevas = await registrarDesdeCorreo(googleAuth.gmailApi);
        if (nuevas.length) console.log(`[cotizaciones] registradas desde el correo: ${nuevas.join("; ")}`);
      }
      if (!telegramListo()) return;
      const { texto, ids } = await pendientesDeMover(estado.avisadas);
      if (!texto) return;
      await enviarTelegram(texto);
      for (const id of ids) estado.avisadas[id] = Date.now();
      fs.writeFileSync(ESTADO_COT, JSON.stringify(estado));
    } catch (e) {
      console.warn("[cotizaciones]", e.message);
    }
  }, 10 * 60_000);
  iniciarTelegram({
    agente: runAgent,
    transcribir: sttAvailable() ? transcribe : null,
    reset: (sid) => sessionStore.reset(sid),
    resolver: responderAprobacion,
    mensajeClaro: (err) => mensajeClaro(err?.error?.error?.message || err?.message || "Algo falló.", err?.status),
  });
}

app.listen(config.port, () => {
  iniciarSegundoPlano();
  console.log(`${config.assistantName} escuchando en http://localhost:${config.port}`);
  console.log(`Google: ${googleAuth.isConfigured() ? (googleAuth.isConnected() ? "conectado" : "configurado, falta autorizar en /auth/google?key=...") : "no configurado"}`);
  if (!config.password) console.warn("ADVERTENCIA: define JARVIS_PASSWORD; sin ella la API rechaza todo.");
  if (config.panelPassword && config.panelPassword.length < 8) console.warn("ADVERTENCIA: PANEL_PASSWORD debe tener al menos 8 caracteres; el panel queda desactivado.");
  if (config.panelPassword && config.panelPassword === config.password) console.warn("ADVERTENCIA: PANEL_PASSWORD no debe ser igual a JARVIS_PASSWORD.");
  if (!config.anthropicApiKey) console.warn("ADVERTENCIA: falta ANTHROPIC_API_KEY.");
});
