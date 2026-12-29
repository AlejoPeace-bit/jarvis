// Fase 1 de Jarvis 2.0: registro de acciones, gestor de dispositivos y puerta de autorización,
// probados contra un Home Assistant de mentira que se comporta como el real (REST y WebSocket).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { casaFalsa, APARATOS_EJEMPLO, esperar } from "./ayudas/casa-falsa.js";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-fase1-"));
process.env.JARVIS_PASSWORD = "clave-principal-de-prueba";
process.env.WEB_SEARCH = "off";

const { config } = await import("../server/config.js");
const D = await import("../server/dispositivos.js");
const P = await import("../server/puerta.js");
const R = await import("../server/registro.js");
await import("../server/acciones-casa.js");
const { gmailTools } = await import("../server/tools/gmail.js");
const { buildToolset } = await import("../server/tools/index.js");
const { runAgent } = await import("../server/agent.js");
const { sessionStore } = await import("../server/memory.js");
const T = await import("../server/telegram.js");

const luz = (clave) => `switch.iluminacion_${clave}_interruptor_1`;
const LUCES = ["bano_social", "hab_ninos", "hab_principal", "hab_visitas", "lavanderia", "pasillo"].map(luz);
const OTROS = [
  { id: "lock.puerta_principal", nombre: "Puerta principal", area: "Pasillo", estado: "locked" },
  { id: "script.apagar_todas_las_luces", nombre: "Apagar todas las luces", estado: "off" },
  { id: "light.lampara_sala", nombre: "Lámpara sala", area: "Sala", estado: "off", atributos: { supported_color_modes: ["brightness"] } },
  { id: "fan.ventilador_principal", nombre: "Ventilador", area: "Hab. Principal", estado: "off" },
  { id: "sensor.temperatura_sala", nombre: "Temperatura sala", area: "Sala", estado: "27.5", atributos: { device_class: "temperature", unit_of_measurement: "°C" } },
];
const casa = await casaFalsa({ aparatos: [...APARATOS_EJEMPLO, ...OTROS] });
Object.assign(config.homeAssistant, { url: casa.url, token: casa.token, esperaMs: 300 });

const ADMIN = { rol: "admin", canal: "app", sesion: "sesion-admin", origen: "ia" };
const PANEL = { rol: "panel", canal: "panel", sesion: "panel-1", origen: "ia" };

function reiniciar({ luces = "off" } = {}) {
  casa.opciones.sordos.clear();
  casa.opciones.fallan.clear();
  casa.opciones.caida = false;
  casa.opciones.lentoMs = 0;
  for (const id of LUCES) casa.cambiar(id, luces);
  casa.cambiar("lock.puerta_principal", "locked");
  casa.cambiar("light.lampara_sala", "off");
  casa.cambiar("fan.ventilador_principal", "off");
  casa.llamadas.length = 0;
  casa.pedidos.length = 0;
  P.olvidarPendientes();
}

test.after(async () => {
  D.detenerEnVivo();
  await casa.cerrar();
});

test("registro: anota, filtra, guarda en la base de datos y borra lo viejo", () => {
  assert.equal(R.estadoRegistro().motor, "sqlite");
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, "jarvis.db")));
  const ahora = Date.now();
  R.anotar({ origen: "boton", rol: "panel", canal: "panel", accion: "casa.apagar", objetivo: "Pasillo", resultado: "hecha", detalle: [{ nombre: "Pasillo", resultado: "confirmada" }], ms: 120, ts: ahora - 1000 });
  R.anotar({ origen: "ia", rol: "admin", canal: "app", accion: "correo.enviar", objetivo: "a@b.co", resultado: "pendiente", ts: ahora });
  R.anotar({ origen: "ia", accion: "casa.encender", resultado: "hecha", ts: ahora - 100 * 86_400_000 });

  const todas = R.ultimas({ limite: 10 });
  assert.equal(todas[0].accion, "correo.enviar"); // la más reciente primero
  assert.deepEqual(R.ultimas({ prefijo: "casa.", desde: ahora - 5000 }).map((f) => f.objetivo), ["Pasillo"]);
  assert.deepEqual(R.ultimas({ prefijo: "casa.", desde: ahora - 5000 })[0].detalle, [{ nombre: "Pasillo", resultado: "confirmada" }]);
  assert.equal(R.purgar(ahora), 1); // lo de hace 100 días se va
  assert.equal(R.ultimas({ limite: 50 }).some((f) => f.ts < ahora - 91 * 86_400_000), false);
});

test("espacios: entiende cómo los nombra la familia", async () => {
  assert.deepEqual(D.fichas("la habitación principal"), D.fichas("Hab. Principal"));
  assert.deepEqual(D.fichas("el cuarto de los niños"), ["habitacion", "nino"]);
  assert.deepEqual(D.fichas("las luces"), []);
  const cat = await D.catalogo();
  const areas = (texto) => [...new Set(D.buscar(cat, texto).map((d) => d.area))].sort();
  assert.deepEqual(areas("habitación principal"), ["Hab. Principal"]);
  assert.deepEqual(areas("las habitaciones"), ["Hab. Niños", "Hab. Principal", "Hab. Visitas"]);
  assert.deepEqual(areas("el baño"), ["Baño Social"]);
  assert.deepEqual(areas("lavadero"), ["Lavandería"]);
  assert.deepEqual(areas("el garaje"), []);
  assert.equal(D.buscar(cat, "las luces").length, cat.length);
});

test("catálogo: los interruptores de pared cuentan como luces y cada aparato queda en su espacio", async () => {
  reiniciar();
  const cat = await D.catalogo({ rutinas: true });
  assert.equal(cat.filter((d) => d.tipo === "luz").length, 7); // seis interruptores y una lámpara
  assert.equal(cat.find((d) => d.entity_id === luz("pasillo")).area, "Pasillo");
  assert.equal(cat.find((d) => d.entity_id === "script.apagar_todas_las_luces").tipo, "rutina");
  const espacios = await D.getEspacios();
  assert.deepEqual(espacios.map((e) => e.nombre), ["Baño Social", "Hab. Niños", "Hab. Principal", "Hab. Visitas", "Lavandería", "Pasillo", "Sala"]);
  assert.equal(espacios.flatMap((e) => e.dispositivos).some((d) => d.dominio === "script"), false); // las rutinas no son botones del panel

  // La IA pregunta por luces y las encuentra aunque en Home Assistant sean "switch"
  const admin = buildToolset("admin");
  const vista = JSON.parse((await admin.execute("casa_estado", { espacio: "habitación principal", tipo: "luz" })).content);
  assert.deepEqual(vista.espacios, [{ espacio: "Hab. Principal", aparatos: [{ id: luz("hab_principal"), nombre: "Iluminación Hab. Principal Interruptor 1", tipo: "luz", estado: "apagado" }] }]);
  assert.match((await admin.execute("casa_estado", { espacio: "la piscina" })).content, /No hay aparatos conectados/);
});

test("órdenes por espacio: apaga las habitaciones y deja el pasillo, con el resultado comprobado y registrado", async () => {
  reiniciar({ luces: "on" });
  const r = await P.pedir("casa.apagar", { espacios: ["las habitaciones"] }, ADMIN);
  assert.equal(r.estado, "hecha");
  assert.equal((r.texto.match(/\(comprobado\)/g) || []).length, 3);
  assert.deepEqual(casa.llamadas, [{ dominio: "switch", servicio: "turn_off", ids: [luz("hab_ninos"), luz("hab_principal"), luz("hab_visitas")], datos: {} }]);
  assert.equal(casa.estado(luz("pasillo")), "on");
  assert.equal(casa.estado(luz("hab_visitas")), "off");

  const r2 = await P.pedir("casa.apagar", { todas_las_luces: true, excepto: ["el pasillo"] }, { ...PANEL, origen: "boton" });
  assert.equal(r2.estado, "hecha");
  assert.equal(casa.estado(luz("pasillo")), "on");
  assert.equal(LUCES.filter((id) => casa.estado(id) === "on").length, 1);

  const [ultima, anterior] = R.ultimas({ prefijo: "casa.", limite: 2 });
  assert.deepEqual([ultima.origen, ultima.rol, ultima.accion, ultima.resultado], ["boton", "panel", "casa.apagar", "hecha"]);
  assert.deepEqual([anterior.origen, anterior.rol, anterior.sesion, anterior.resultado], ["ia", "admin", "sesion-admin", "hecha"]);
  assert.equal(anterior.detalle.every((d) => d.resultado === "confirmada"), true);
});

test("resultado real: no dice «listo» si el aparato no cambió, no tiene conexión o la casa no responde", async () => {
  reiniciar();
  casa.opciones.sordos.add(luz("pasillo"));
  casa.cambiar(luz("lavanderia"), "unavailable");
  const r = await P.pedir("casa.encender", { dispositivos: [luz("pasillo"), luz("lavanderia"), luz("bano_social")] }, ADMIN);
  assert.equal(r.estado, "sin_confirmar");
  assert.match(r.texto, /ATENCIÓN/);
  assert.match(r.texto, /Pasillo.*NO cambió; sigue apagado/);
  assert.match(r.texto, /Lavandería.*sin conexión/);
  assert.match(r.texto, /Baño Social.*encendido \(comprobado\)/);
  assert.deepEqual(casa.llamadas[0].ids, [luz("pasillo"), luz("bano_social")]); // al aparato sin conexión no se le envía nada
  assert.equal(R.ultimas({ limite: 1 })[0].resultado, "sin_confirmar");

  // Home Assistant rechaza la orden
  reiniciar();
  casa.opciones.fallan.add("switch");
  const falla = await P.pedir("casa.encender", { dispositivos: [luz("pasillo")] }, ADMIN);
  assert.equal(falla.estado, "error");
  assert.match(falla.texto, /No se pudo hacer/);
  const admin = buildToolset("admin");
  assert.equal((await admin.execute("casa_controlar", { accion: "encender", dispositivos: [luz("pasillo")] })).isError, true);

  // Home Assistant caído
  reiniciar();
  casa.opciones.caida = true;
  const caida = await P.pedir("casa.encender", { dispositivos: [luz("pasillo")] }, ADMIN);
  assert.notEqual(caida.estado, "hecha");
  assert.match(caida.texto, /No hay conexión con Home Assistant/);
  casa.opciones.caida = false;
});

test("puerta: solo acciones con nombre fijo y solo sobre aparatos del catálogo", async () => {
  reiniciar();
  const admin = buildToolset("admin", { sesion: "s1" });
  const panel = buildToolset("panel", { sesion: "p1" });
  assert.equal((await P.pedir("casa.reiniciar", { dispositivos: [luz("pasillo")] }, ADMIN)).estado, "rechazada");
  assert.match((await P.pedir("casa.encender", { dispositivos: ["homeassistant.restart"] }, ADMIN)).texto, /No existe el aparato/);
  assert.match((await P.pedir("casa.encender", { dispositivos: ["lock.puerta_principal"] }, ADMIN)).texto, /no admite/);
  assert.match((await P.pedir("casa.brillo", { dispositivos: [luz("pasillo")], valor: 40 }, ADMIN)).texto, /solo enciende y apaga/);
  // La herramienta solo acepta acciones de la lista y aparatos del catálogo, también con la clave principal
  for (const entrada of [
    { dominio: "homeassistant", servicio: "stop", entity_id: "x" },
    { accion: "restart", dispositivos: [luz("pasillo")] },
    { accion: "encender", dispositivos: ["homeassistant.restart"] },
    { accion: "encender", dispositivos: ["../etc"] },
  ]) {
    for (const juego of [admin, panel]) assert.equal((await juego.execute("casa_controlar", entrada)).isError, true);
  }
  assert.equal(casa.llamadas.length, 0);
  assert.equal(R.ultimas({ limite: 1 })[0].resultado, "rechazada");

  // Lo permitido sí llega, con el brillo solo donde existe
  assert.equal((await panel.execute("casa_controlar", { accion: "apagar", dispositivos: [luz("pasillo")] })).isError, false);
  assert.equal((await admin.execute("casa_controlar", { accion: "brillo", dispositivos: ["light.lampara_sala"], valor: 40 })).isError, false);
  assert.deepEqual(casa.llamadas.at(-1), { dominio: "light", servicio: "turn_on", ids: ["light.lampara_sala"], datos: { brightness_pct: 40 } });

  // Las rutinas de Home Assistant: la clave principal sí, la tablet no
  const rutina = await admin.execute("casa_controlar", { accion: "encender", dispositivos: ["script.apagar_todas_las_luces"] });
  assert.match(rutina.content, /orden enviada/);
  const antes = casa.llamadas.length;
  const desdeTablet = await panel.execute("casa_controlar", { accion: "encender", dispositivos: ["script.apagar_todas_las_luces"] });
  assert.equal(desdeTablet.isError, true);
  assert.match(desdeTablet.content, /solo se ejecutan desde la app principal/);
  assert.equal(casa.llamadas.length, antes);
});

test("cerradura: el panel y Telegram nunca abren; la app principal necesita el toque de una persona", async (t) => {
  reiniciar();
  const abrir = { accion: "abrir_cerradura", dispositivos: ["lock.puerta_principal"] };
  const panel = await buildToolset("panel", { sesion: "p1" }).execute("casa_controlar", abrir);
  assert.match(panel.content, /no está permitido desde el panel/);
  const telegram = await buildToolset("admin", { canal: "telegram", sesion: "tg-1" }).execute("casa_controlar", abrir);
  assert.match(telegram.content, /no está permitido por Telegram/);
  // Cerrar sí se puede desde la tablet
  casa.cambiar("lock.puerta_principal", "unlocked");
  assert.equal((await buildToolset("panel", { sesion: "p1" }).execute("casa_controlar", { accion: "cerrar_cerradura", dispositivos: ["lock.puerta_principal"] })).isError, false);
  assert.equal(casa.estado("lock.puerta_principal"), "locked");
  casa.llamadas.length = 0;

  // Desde la app principal: la IA la pide, pero no se abre
  const app = buildToolset("admin", { sesion: "s1" });
  const pedido = await app.execute("casa_controlar", { ...abrir, confirmado: true });
  assert.equal(pedido.isError, false);
  assert.match(pedido.content, /PENDIENTE DE APROBACIÓN/);
  assert.match(pedido.aprobacion.titulo, /Abrir la cerradura Puerta principal/);
  assert.equal(casa.llamadas.length, 0);
  assert.equal(casa.estado("lock.puerta_principal"), "locked");
  // Repetir la petición no crea otra tarjeta
  assert.equal((await app.execute("casa_controlar", abrir)).aprobacion.id, pedido.aprobacion.id);
  assert.equal(P.pendientesDe().length, 1);

  // La tablet no puede aprobar; la clave principal sí, una sola vez
  assert.equal((await P.resolver(pedido.aprobacion.id, "aprobar", { rol: "panel", canal: "panel" })).estado, "rechazada");
  assert.equal(casa.llamadas.length, 0);
  const hecho = await P.resolver(pedido.aprobacion.id, "aprobar", { rol: "admin", canal: "app" });
  assert.equal(hecho.estado, "hecha");
  assert.equal(casa.estado("lock.puerta_principal"), "unlocked");
  assert.deepEqual(casa.llamadas, [{ dominio: "lock", servicio: "unlock", ids: ["lock.puerta_principal"], datos: {} }]);
  assert.equal((await P.resolver(pedido.aprobacion.id, "aprobar", { rol: "admin", canal: "app" })).estado, "vencida");
  assert.equal(casa.llamadas.length, 1);
  const [fila] = R.ultimas({ limite: 1 });
  assert.deepEqual([fila.origen, fila.accion, fila.resultado], ["aprobacion", "casa.abrir_cerradura", "hecha"]);

  // Cancelar no hace nada
  casa.cambiar("lock.puerta_principal", "locked");
  const otro = await app.execute("casa_controlar", abrir);
  assert.equal((await P.resolver(otro.aprobacion.id, "cancelar", { rol: "admin", canal: "app" })).estado, "cancelada");
  assert.equal(casa.estado("lock.puerta_principal"), "locked");

  // Una tarjeta que nadie toca vence a los diez minutos
  const tercero = await app.execute("casa_controlar", abrir);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.timers.tick(11 * 60_000);
  assert.equal(P.pendientesDe().length, 0);
  assert.equal((await P.resolver(tercero.aprobacion.id, "aprobar", { rol: "admin", canal: "app" })).estado, "vencida");
  t.mock.timers.reset();
  assert.equal(R.ultimas({ limite: 1 })[0].resultado, "vencida");
  assert.equal(casa.estado("lock.puerta_principal"), "locked");
});

test("correo: el envío espera la tarjeta de aprobación y muestra exactamente lo que se enviará", async () => {
  reiniciar();
  const enviar = gmailTools.find((x) => x.definition.name === "enviar_correo");
  assert.equal("confirmado" in enviar.definition.input_schema.properties, false);
  const borrador = { para: "Marta Ruiz <marta@ejemplo.co>, obra@ejemplo.co", asunto: "Cotización\r\nBcc: otro@ejemplo.co", cuerpo: "Cordial saludo.\nAdjunto la cotización." };
  const r = await enviar.execute({ ...borrador, confirmado: true }, { role: "admin", sesion: "s1" });
  assert.match(r.texto, /PENDIENTE DE APROBACIÓN/);
  assert.equal(r.aprobacion.titulo, "Enviar correo a marta@ejemplo.co, obra@ejemplo.co");
  assert.equal(r.aprobacion.detalle, "Asunto: Cotización Bcc: otro@ejemplo.co\n\nCordial saludo.\nAdjunto la cotización."); // sin saltos que inventen cabeceras
  const [fila] = R.ultimas({ limite: 1, prefijo: "correo." });
  assert.deepEqual([fila.accion, fila.objetivo, fila.resultado, fila.detalle], ["correo.enviar", "marta@ejemplo.co, obra@ejemplo.co", "pendiente", null]); // el cuerpo no se guarda

  await assert.rejects(enviar.execute({ ...borrador, para: "marta@ejemplo.co\nBcc: x@y.co" }, { role: "admin" }), /destinatario válido/);
  await assert.rejects(enviar.execute({ ...borrador, para: "marta" }, { role: "admin" }), /destinatario válido/);
  await assert.rejects(enviar.execute(borrador, { role: "panel" }), /solo se puede pedir desde la app principal/);

  // Aprobado sin Google conectado: el fallo se dice y se registra; nunca queda como enviado
  const fin = await P.resolver(r.aprobacion.id, "aprobar", { rol: "admin", canal: "app" });
  assert.equal(fin.estado, "error");
  assert.equal(R.ultimas({ limite: 1, prefijo: "correo." })[0].resultado, "error");
});

test("puerta: una acción sensible ejecuta exactamente lo aprobado y las rutinas no pueden pedirla", async () => {
  reiniciar();
  const hechos = [];
  P.definir({
    nombre: "prueba.sensible",
    validar: ({ texto }) => ({ texto: String(texto).trim() }),
    autorizar: () => "aprobacion",
    resumen: ({ texto }) => ({ objetivo: texto, titulo: `Publicar «${texto}»`, detalle: texto }),
    ejecutar: async ({ texto }) => { hechos.push(texto); return { estado: "hecha", texto: `Publicado: ${texto}` }; },
  });
  const r = await P.pedir("prueba.sensible", { texto: "  hola  " }, ADMIN);
  assert.equal(r.estado, "pendiente");
  assert.deepEqual(hechos, []);
  assert.equal((await P.pedir("prueba.sensible", { texto: "otra" }, { rol: "admin", origen: "rutina" })).estado, "rechazada");
  // Una aprobación pedida por Telegram solo la cierra ese mismo chat
  const tg = await P.pedir("prueba.sensible", { texto: "desde telegram" }, { rol: "admin", canal: "telegram", sesion: "tg-111", origen: "ia" });
  assert.equal((await P.resolver(tg.aprobacion.id, "aprobar", { rol: "admin", canal: "telegram", sesion: "tg-222" })).estado, "rechazada");
  const fin = await P.resolver(r.aprobacion.id, "aprobar", { rol: "admin", canal: "app" });
  assert.deepEqual([fin.estado, fin.texto, fin.sesion], ["hecha", "Publicado: hola", "sesion-admin"]);
  assert.deepEqual(hechos, ["hola"]);
});

test("asistente: la tarjeta de aprobación llega a la pantalla y la conversación se entera del resultado", async () => {
  reiniciar();
  let vuelta = 0;
  const client = {
    messages: {
      async create(req) {
        vuelta += 1;
        if (vuelta === 1) return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_1", name: "casa_controlar", input: { accion: "abrir_cerradura", dispositivos: ["lock.puerta_principal"] } }] };
        assert.match(req.messages.at(-1).content[0].content, /PENDIENTE DE APROBACIÓN/);
        return { stop_reason: "end_turn", content: [{ type: "text", text: "Quedó esperando tu aprobación en la pantalla." }] };
      },
    },
  };
  const out = await runAgent({ sessionId: "s-tarjeta", message: "abre la puerta", role: "admin" }, { client, system: "sys" });
  assert.equal(out.aprobaciones.length, 1);
  assert.equal(out.actions[0].ok, true);
  assert.equal(casa.estado("lock.puerta_principal"), "locked");
  const fin = await P.resolver(out.aprobaciones[0].id, "aprobar", { rol: "admin", canal: "app" });
  sessionStore.anotar(fin.sesion, `La persona tocó «Aprobar» en la pantalla: ${fin.titulo}`, fin.texto);
  const historial = sessionStore.get("s-tarjeta");
  assert.equal(historial.at(-2).role, "user");
  assert.match(historial.at(-1).content[0].text, /Hecho y comprobado/);
  assert.equal(casa.estado("lock.puerta_principal"), "unlocked");
});

test("telegram: lo sensible llega con botones y solo cuenta el toque del chat autorizado", async () => {
  config.telegram.token = "TEST";
  config.telegram.chatIds = ["111"];
  const llamadas = [];
  const fetchImpl = async (url, opts) => {
    llamadas.push({ metodo: url.split("/").pop(), body: opts?.body ? JSON.parse(opts.body) : {} });
    return { status: 200, json: async () => ({ ok: true, result: {} }) };
  };
  const resueltas = [];
  const id = "a".repeat(32);
  const deps = {
    fetchImpl,
    agente: async () => ({ reply: "Quedó esperando tu aprobación.", aprobaciones: [{ id, titulo: "Enviar correo a marta@ejemplo.co", detalle: "Asunto: Hola" }] }),
    resolver: async (...args) => { resueltas.push(args); return { estado: "hecha", texto: "Correo enviado a marta@ejemplo.co." }; },
  };
  await T.atender({ chat: { id: 111, type: "private" }, text: "envíale el correo a Marta" }, deps);
  const tarjeta = llamadas.at(-1).body;
  assert.equal(tarjeta.text, "Enviar correo a marta@ejemplo.co\n\nAsunto: Hola");
  assert.deepEqual(tarjeta.reply_markup.inline_keyboard[0].map((b) => b.callback_data), [`ap:${id}:si`, `ap:${id}:no`]);

  await T.atenderBoton({ id: "cq1", data: `ap:${id}:si`, message: { message_id: 7, chat: { id: 999 } } }, deps); // chat ajeno
  await T.atenderBoton({ id: "cq2", data: "ap:xyz:si", message: { message_id: 7, chat: { id: 111 } } }, deps); // dato inventado
  assert.equal(resueltas.length, 0);
  await T.atenderBoton({ id: "cq3", data: `ap:${id}:si`, message: { message_id: 7, chat: { id: 111 } } }, deps);
  assert.deepEqual(resueltas, [[id, "aprobar", { rol: "admin", canal: "telegram", sesion: "tg-111" }]]);
  assert.equal(llamadas.at(-1).body.text, "Correo enviado a marta@ejemplo.co.");
  assert.ok(llamadas.some((l) => l.metodo === "editMessageReplyMarkup"));
  config.telegram.token = "";
  config.telegram.chatIds = [];
});

test("casa en vivo: los cambios llegan solos, las órdenes se comprueban con el aviso y una caída no deja a Jarvis ciego", async () => {
  reiniciar();
  assert.equal(D.conexion().modo, "consulta");
  assert.equal(D.iniciarEnVivo(), true);
  await esperar(() => D.conexion().modo === "en_vivo");
  casa.pedidos.length = 0;

  // Alguien enciende la luz con el interruptor de la pared: Jarvis lo sabe sin preguntar
  casa.cambiar(luz("pasillo"), "on");
  await esperar(async () => (await D.catalogo()).find((d) => d.entity_id === luz("pasillo")).estado === "on");
  assert.equal(casa.pedidos.filter((p) => p.startsWith("GET /api/states")).length, 0);

  casa.opciones.lentoMs = 80; // el aparato tarda un momento, como uno real
  const r = await P.pedir("casa.apagar", { espacios: ["pasillo"] }, ADMIN);
  assert.equal(r.estado, "hecha");
  assert.match(r.texto, /apagado \(comprobado\)/);
  assert.equal(casa.pedidos.filter((p) => p.startsWith("GET /api/states")).length, 0); // se comprobó con el aviso, sin volver a preguntar
  casa.opciones.lentoMs = 0;

  // Se cae la conexión en vivo: sigue funcionando por consulta directa y se reconecta sola
  casa.cortarEnVivo();
  await esperar(() => D.conexion().modo === "consulta");
  assert.match(D.conexion().motivo, /perdió la conexión/);
  assert.equal((await P.pedir("casa.encender", { espacios: ["pasillo"] }, ADMIN)).estado, "hecha");
  await esperar(() => D.conexion().modo === "en_vivo", 5000);
  assert.equal((await D.catalogo()).find((d) => d.entity_id === luz("pasillo")).estado, "on");

  // Con un token que Home Assistant rechaza no insiste sin parar y lo dice
  D.detenerEnVivo();
  config.homeAssistant.token = "token-vencido";
  D.iniciarEnVivo();
  await esperar(() => /rechazó el token/.test(D.conexion().motivo || ""));
  D.detenerEnVivo();
  config.homeAssistant.token = casa.token;
  assert.equal(D.conexion().modo, "consulta");
});

test("servidor completo: los botones de la tablet y de la app pasan por la puerta y quedan en el registro", async (t) => {
  reiniciar();
  const puerto = await new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
  const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const servidor = spawn(process.execPath, ["server/index.js"], {
    cwd: raiz,
    env: {
      ...process.env, PORT: String(puerto), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-fase1-e2e-")),
      JARVIS_PASSWORD: "clave-principal-de-prueba", PANEL_PASSWORD: "clave-de-la-tablet", HA_URL: casa.url, HA_TOKEN: casa.token, HA_ESPERA_MS: "500",
      ANTHROPIC_API_KEY: "", TELEGRAM_BOT_TOKEN: "", GOOGLE_CLIENT_ID: "", N8N_FLOWS: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let salida = "";
  servidor.stdout.on("data", (d) => { salida += d; });
  servidor.stderr.on("data", (d) => { salida += d; });
  t.after(() => servidor.kill());
  await esperar(() => /escuchando/.test(salida), 10_000);

  const pedir = async (ruta, clave, cuerpo) => {
    const res = await fetch(`http://127.0.0.1:${puerto}${ruta}`, {
      method: cuerpo ? "POST" : "GET",
      headers: { Authorization: `Bearer ${clave}`, "Content-Type": "application/json" },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    return { status: res.status, ...(await res.json()) };
  };
  const TABLET = "clave-de-la-tablet", PRINCIPAL = "clave-principal-de-prueba";

  await esperar(async () => (await pedir("/api/health", PRINCIPAL)).casa?.modo === "en_vivo", 8000);
  const salud = await pedir("/api/health", PRINCIPAL);
  assert.equal(salud.registro.motor, "sqlite");
  assert.ok(salud.herramientas.includes("historial_acciones"));
  assert.equal((await pedir("/api/health", TABLET)).herramientas.includes("historial_acciones"), false);

  // La tablet enciende una luz con el formato que ya usa el panel
  const on = await pedir("/api/casa", TABLET, { entity_ids: [luz("pasillo")], servicio: "turn_on" });
  assert.equal(on.status, 200);
  assert.equal(on.aviso, undefined);
  assert.equal(on.espacios.find((e) => e.nombre === "Pasillo").dispositivos.find((d) => d.entity_id === luz("pasillo")).estado, "on");
  assert.equal(casa.estado(luz("pasillo")), "on");

  // Lo que la tablet no puede
  const abrir = await pedir("/api/casa", TABLET, { entity_ids: ["lock.puerta_principal"], servicio: "unlock" });
  assert.equal(abrir.status, 400);
  assert.match(abrir.error, /no está permitido desde el panel/);
  assert.equal((await pedir("/api/casa", TABLET, { entity_ids: [luz("pasillo")], servicio: "restart" })).status, 400);
  assert.equal((await pedir("/api/casa", TABLET, { entity_ids: ["../etc"], servicio: "turn_on" })).status, 400);
  assert.equal((await pedir("/api/casa", TABLET, { entity_ids: ["homeassistant.core"], servicio: "turn_off" })).status, 400);
  assert.equal((await pedir("/api/aprobaciones", TABLET)).status, 403);
  assert.equal((await pedir("/api/acciones", TABLET)).status, 403);
  assert.equal(casa.estado("lock.puerta_principal"), "locked");

  // Un aparato que no responde: la pantalla recibe el aviso en vez de un «listo»
  casa.opciones.sordos.add(luz("hab_visitas"));
  const sordo = await pedir("/api/casa", TABLET, { entity_ids: [luz("hab_visitas")], servicio: "turn_on" });
  assert.equal(sordo.status, 200);
  assert.match(sordo.aviso, /No respondió: .*Hab\. Visitas/);

  // La app principal pide abrir: queda la tarjeta y solo se abre al aprobar
  const pedido = await pedir("/api/casa", PRINCIPAL, { entity_ids: ["lock.puerta_principal"], servicio: "unlock" });
  assert.equal(pedido.status, 202);
  assert.equal(casa.estado("lock.puerta_principal"), "locked");
  assert.equal((await pedir("/api/aprobaciones", PRINCIPAL)).aprobaciones[0].id, pedido.aprobacion.id);
  assert.equal((await pedir(`/api/aprobaciones/${pedido.aprobacion.id}`, TABLET, { decision: "aprobar" })).status, 403);
  const aprobado = await pedir(`/api/aprobaciones/${pedido.aprobacion.id}`, PRINCIPAL, { decision: "aprobar" });
  assert.deepEqual([aprobado.status, aprobado.estado], [200, "hecha"]);
  assert.equal(casa.estado("lock.puerta_principal"), "unlocked");
  assert.equal((await pedir(`/api/aprobaciones/${pedido.aprobacion.id}`, PRINCIPAL, { decision: "aprobar" })).status, 410);

  // Todo quedó anotado con quién lo pidió y qué pasó
  const { acciones } = await pedir("/api/acciones?casa=1&limite=20", PRINCIPAL);
  const resumen = acciones.map((a) => `${a.origen}/${a.rol}/${a.accion}/${a.resultado}`);
  assert.ok(resumen.includes("boton/panel/casa.encender/hecha"));
  assert.ok(resumen.includes("boton/panel/casa.encender/sin_confirmar"));
  assert.ok(resumen.includes("boton/panel/casa.abrir_cerradura/rechazada"));
  assert.ok(resumen.includes("boton/admin/casa.abrir_cerradura/pendiente"));
  assert.ok(resumen.includes("aprobacion/admin/casa.abrir_cerradura/hecha"));
});
