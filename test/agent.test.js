import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-test-"));
process.env.JARVIS_PASSWORD = "test";
process.env.WEB_SEARCH = "off"; // las pruebas la encienden donde hace falta

const { runAgent } = await import("../server/agent.js");
const { trimHistory, notes } = await import("../server/memory.js");
const { extractBody } = await import("../server/tools/gmail.js");

test("bucle de herramientas: ejecuta la herramienta y devuelve la respuesta final", async () => {
  const calls = [];
  const client = {
    messages: {
      async create(req) {
        calls.push(req);
        if (calls.length === 1) {
          return {
            stop_reason: "tool_use",
            content: [
              { type: "text", text: "Reviso la agenda." },
              { type: "tool_use", id: "tu_1", name: "consultar_agenda", input: { desde: "a", hasta: "b" } },
            ],
          };
        }
        const last = req.messages[req.messages.length - 1];
        assert.equal(last.role, "user");
        assert.equal(last.content[0].type, "tool_result");
        assert.equal(last.content[0].tool_use_id, "tu_1");
        assert.match(last.content[0].content, /Reunión de obra/);
        return { stop_reason: "end_turn", content: [{ type: "text", text: "Tienes reunión de obra a las diez." }] };
      },
    },
  };
  const toolset = {
    definitions: [{ name: "consultar_agenda", description: "x", input_schema: { type: "object", properties: {} } }],
    status: { google: true, n8n: false, homeAssistant: false },
    async execute(name, input) {
      assert.equal(name, "consultar_agenda");
      return { content: JSON.stringify([{ titulo: "Reunión de obra", inicio: "10:00" }]), isError: false };
    },
  };
  const out = await runAgent({ sessionId: "s1", message: "¿qué tengo hoy?" }, { client, toolset, system: "sys" });
  assert.equal(out.reply, "Tienes reunión de obra a las diez.");
  assert.equal(out.actions.length, 1);
  assert.equal(out.actions[0].label, "Agenda consultada");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].tools.length, 1);
});

test("el historial se conserva entre mensajes de la misma sesión", async () => {
  let seen = 0;
  const client = {
    messages: {
      async create(req) {
        seen = req.messages.length;
        return { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] };
      },
    },
  };
  const toolset = { definitions: [], status: {}, async execute() { return { content: "", isError: false }; } };
  await runAgent({ sessionId: "s2", message: "hola" }, { client, toolset, system: "sys" });
  await runAgent({ sessionId: "s2", message: "otra" }, { client, toolset, system: "sys" });
  assert.equal(seen, 3); // user, assistant, user
});

test("trimHistory nunca deja un tool_result huérfano al inicio", () => {
  const msgs = [
    { role: "user", content: "a" },
    { role: "assistant", content: [{ type: "tool_use", id: "1", name: "x", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "1", content: "r" }] },
    { role: "assistant", content: [{ type: "text", text: "b" }] },
    { role: "user", content: "c" },
    { role: "assistant", content: [{ type: "text", text: "d" }] },
  ];
  const out = trimHistory(msgs, 4);
  assert.equal(out[0].role, "user");
  assert.equal(out[0].content, "c");
});

test("memoria permanente: agregar y olvidar", () => {
  notes.add("el contador se llama Jorge");
  notes.add("la reunión de obra es los lunes");
  assert.match(notes.read(), /Jorge/);
  assert.equal(notes.remove("jorge"), 1);
  assert.doesNotMatch(notes.read(), /Jorge/);
  assert.match(notes.read(), /lunes/);
});

test("extractBody: prefiere texto plano, limpia HTML y lista adjuntos", () => {
  const b64 = (s) => Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
  const htmlOnly = { mimeType: "text/html", body: { data: b64("<p>Hola <b>Alejandro</b></p><p>Adjunto la cotizaci&oacute;n</p>") } };
  const r1 = extractBody(htmlOnly);
  assert.match(r1.body, /Hola Alejandro/);
  const multi = {
    mimeType: "multipart/mixed",
    parts: [
      { mimeType: "multipart/alternative", parts: [
        { mimeType: "text/plain", body: { data: b64("Texto plano ✔") } },
        { mimeType: "text/html", body: { data: b64("<p>html</p>") } },
      ] },
      { mimeType: "application/pdf", filename: "planos.pdf", body: { attachmentId: "att1" } },
    ],
  };
  const r2 = extractBody(multi);
  assert.equal(r2.body, "Texto plano ✔");
  assert.deepEqual(r2.attachments, ["planos.pdf"]);
});

test("podcasts: lee episodios de un feed RSS", async () => {
  const { parseFeed } = await import("../server/tools/media.js");
  const xml = `<rss><channel><title>Show</title>
    <item><title><![CDATA[Episodio 2: Finanzas &amp; obra]]></title><pubDate>Mon, 26 Oct 2026 10:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.com/ep2.mp3?a=1&amp;b=2" type="audio/mpeg"/></item>
    <item><title>Sin audio</title></item>
    <item><title>Episodio 1</title><enclosure url='https://cdn.example.com/ep1.mp3'/></item>
  </channel></rss>`;
  const eps = parseFeed(xml);
  assert.equal(eps.length, 2);
  assert.equal(eps[0].titulo, "Episodio 2: Finanzas & obra");
  assert.equal(eps[0].url, "https://cdn.example.com/ep2.mp3?a=1&b=2");
  assert.equal(eps[1].url, "https://cdn.example.com/ep1.mp3");
});

test("medios: la herramienta pasa el video a la app y el texto a Claude", async () => {
  const { buildToolset } = await import("../server/tools/index.js");
  const toolset = buildToolset();
  assert.ok(toolset.names.includes("poner_podcast"));
  assert.ok(toolset.names.includes("controlar_reproductor"));
  const r = await toolset.execute("controlar_reproductor", { accion: "pausar" });
  assert.equal(r.isError, false);
  assert.match(r.content, /pausar/);
  assert.deepEqual(r.media, { tipo: "control", accion: "pausar", segundos: 30 });

  let n = 0;
  const client = { messages: { async create() {
    n++;
    if (n === 1) return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "controlar_reproductor", input: { accion: "detener" } }] };
    return { stop_reason: "end_turn", content: [{ type: "text", text: "Listo, lo cerré." }] };
  } } };
  const out = await runAgent({ sessionId: "media-test", message: "para el video" }, { client, toolset, system: "x" });
  assert.equal(out.reply, "Listo, lo cerré.");
  assert.equal(out.media.tipo, "control");
  assert.equal(out.media.accion, "detener");
});

test("roles: el panel no tiene correo, memoria ni borrar eventos", async () => {
  const { buildToolset } = await import("../server/tools/index.js");
  const panel = buildToolset("panel");
  for (const n of ["buscar_correos", "leer_correo", "enviar_correo", "eliminar_evento", "recordar", "olvidar"]) assert.ok(!panel.names.includes(n), n);
  for (const n of ["lista_mercado", "temporizador", "clima", "hora_actual"]) assert.ok(panel.names.includes(n), n);
  const admin = buildToolset("admin");
  assert.ok(admin.names.includes("recordar"));
  assert.equal(panel.role, "panel");
});

test("lista de mercado: agregar, marcar y limpiar", async () => {
  const { applyLista } = await import("../server/tools/lista.js");
  applyLista({ accion: "vaciar" });
  let r = applyLista({ accion: "agregar", items: ["Leche", "huevos"] });
  assert.equal(r.items.length, 2);
  r = applyLista({ accion: "marcar", items: ["leche"] });
  assert.equal(r.items.find((i) => i.texto === "Leche").hecho, true);
  r = applyLista({ accion: "limpiar_hechos" });
  assert.deepEqual(r.items.map((i) => i.texto), ["huevos"]);
});

test("temporizadores: crear, ver y cancelar", async () => {
  const { temporizadorTools, readTimers } = await import("../server/tools/temporizador.js");
  const t = temporizadorTools[0];
  const r = await t.execute({ accion: "crear", nombre: "arroz", minutos: 12 });
  assert.match(r.texto, /arroz/);
  assert.equal(readTimers().length, 1);
  assert.match(await t.execute({ accion: "ver" }), /arroz: faltan/);
  const c = await t.execute({ accion: "cancelar", nombre: "arroz" });
  assert.match(c.texto, /Cancelé 1/);
  assert.equal(readTimers().length, 0);
});

test("cerraduras: el panel nunca abre y la app principal exige confirmación", async () => {
  process.env.HA_URL = process.env.HA_URL || "http://127.0.0.1:9";
  const { homeAssistantTools } = await import("../server/tools/homeassistant.js");
  const { config } = await import("../server/config.js");
  config.homeAssistant.url ||= "http://127.0.0.1:9";
  config.homeAssistant.token ||= "x";
  const tool = homeAssistantTools().find((t) => t.definition.name === "casa_controlar");
  const args = { dominio: "lock", servicio: "unlock", entity_id: "lock.puerta" };
  assert.match(await tool.execute({ ...args, confirmado: true }, { role: "panel" }), /no está permitido desde el panel/);
  assert.match(await tool.execute(args, { role: "admin" }), /requiere confirmación/);
});

test("panel: la lista blanca de acciones rechaza abrir cerraduras y servicios ajenos", async () => {
  const { controlar, slug } = await import("../server/casa.js");
  await assert.rejects(controlar({ entity_id: "lock.puerta", servicio: "unlock" }), /Abrir la puerta/);
  await assert.rejects(controlar({ entity_id: "light.sala", servicio: "restart" }), /no permitida/);
  await assert.rejects(controlar({ entity_id: "../etc", servicio: "turn_on" }), /Falta/);
  assert.equal(slug("Habitación Niños"), "habitacion-ninos");
});

test("voz: descarta silencio, frases fantasma y eco dudoso, pero conserva órdenes reales", async () => {
  const { limpiar } = await import("../server/stt.js");
  const ctx = "Apaga la luz de la sala. Agrega leche y huevos a la lista de mercado.";
  assert.equal(limpiar({ segments: [{ text: " Subtítulos realizados por la comunidad de Amara.org", avg_logprob: -0.3, no_speech_prob: 0.2 }] }, ctx).text, "");
  assert.equal(limpiar({ segments: [{ text: " Gracias.", avg_logprob: -0.4, no_speech_prob: 0.1 }] }, ctx).text, "");
  assert.equal(limpiar({ segments: [{ text: " algo raro", avg_logprob: -1.0, no_speech_prob: 0.9 }] }, ctx).motivo, "sin voz");
  // Eco del contexto con baja confianza: fuera. La misma frase dicha con claridad: se conserva.
  assert.equal(limpiar({ segments: [{ text: " Apaga la luz de la sala.", avg_logprob: -1.1, no_speech_prob: 0.5 }] }, ctx).text, "");
  assert.equal(limpiar({ segments: [{ text: " Apaga la luz de la sala.", avg_logprob: -0.2, no_speech_prob: 0.01 }] }, ctx).text, "Apaga la luz de la sala.");
  assert.equal(limpiar({ segments: [{ text: " Anota un gasto", avg_logprob: -0.2 }, { text: " de cincuenta mil.", avg_logprob: -0.3 }] }, ctx).text, "Anota un gasto de cincuenta mil.");
  assert.equal(limpiar({ text: "Hola Jarvis" }, ctx).text, "Hola Jarvis");
});

test("historial: no guarda bloques de razonamiento y se recupera si el historial quedó inservible", async () => {
  const { sinPensamiento } = await import("../server/agent.js");
  const { sessionStore } = await import("../server/memory.js");
  const toolset = { definitions: [], execute: async () => ({ content: "ok" }) };

  // 1) El razonamiento no queda en el historial
  let client = { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "…", signature: "firma" }, { type: "text", text: "Listo." }] }) } };
  await runAgent({ sessionId: "th1", message: "hola" }, { client, toolset, system: "x" });
  assert.ok(!JSON.stringify(sessionStore.get("th1")).includes("firma"));
  assert.deepEqual(sinPensamiento([{ role: "assistant", content: [{ type: "thinking", thinking: "a", signature: "b" }] }])[0].content, [{ type: "text", text: "…" }]);

  // 2) Si el historial guardado provoca un error 400, se descarta y se responde igual
  sessionStore.set("th2", [{ role: "user", content: "antes" }, { role: "assistant", content: [{ type: "text", text: "viejo" }] }]);
  const vistos = [];
  client = { messages: { create: async ({ messages }) => {
    vistos.push(messages.length);
    if (messages.length > 1) throw Object.assign(new Error("400 invalid_request_error"), { status: 400 });
    return { stop_reason: "end_turn", content: [{ type: "text", text: "Aquí estoy." }] };
  } } };
  const out = await runAgent({ sessionId: "th2", message: "receta de carne" }, { client, toolset, system: "x" });
  assert.equal(out.reply, "Aquí estoy.");
  assert.deepEqual(vistos, [3, 1]);
  assert.equal(sessionStore.get("th2").length, 2);
});

test("recordatorios: crear, sonar una vez, repetir y respetar el destino", async () => {
  const R = await import("../server/recordatorios.js");
  const { proximaHora, horaLocal } = await import("../server/tools/time.js");
  const ahora = Date.now();

  // Próxima hora local: siempre en el futuro y a la hora pedida
  const p = proximaHora("06:30", { desde: ahora });
  assert.ok(p > ahora && p - ahora <= 86_400_000);
  assert.equal(horaLocal(p), "06:30");
  const lab = proximaHora("06:30", { desde: Date.parse("2026-12-18T20:00:00-05:00"), laborales: true }); // viernes en la noche
  assert.equal(new Date(lab).toISOString(), "2026-12-21T11:30:00.000Z"); // lunes 06:30 de Bogotá
  assert.throws(() => proximaHora("25:00"));

  const uno = R.crear({ texto: "Llamar al proveedor", cuando: ahora - 1000, destino: "celular" });
  const casa = R.crear({ texto: "Sacar la basura", cuando: ahora - 1000, destino: "ambos", repetir: "diario" });
  R.crear({ texto: "Solo panel", cuando: ahora - 1000, destino: "panel" });
  R.crear({ texto: "Futuro", cuando: ahora + 3600_000, destino: "celular" });

  const enviados = [];
  const d1 = await R.tick(ahora, { notificar: async (t) => enviados.push(t) });
  assert.equal(d1.length, 3);
  assert.deepEqual(enviados, ["⏰ Recordatorio: Llamar al proveedor", "⏰ Recordatorio: Sacar la basura"]); // "Solo panel" no va al celular
  assert.equal((await R.tick(ahora + 1000, { notificar: async (t) => enviados.push(t) })).length, 0); // no repite

  // El panel ve los suyos (también el que acaba de sonar), nunca los que son solo del celular
  const panel = R.paraPanel(ahora + 1000);
  assert.deepEqual(panel.map((r) => r.texto).sort(), ["Sacar la basura", "Solo panel"]);
  const rep = panel.find((r) => r.id === casa.id);
  assert.ok(rep.cuando > ahora && rep.ultimo === casa.cuando); // el diario quedó para mañana

  // Herramienta: el panel no ve ni cancela lo personal
  const tool = R.recordatorioTools[0];
  assert.ok(!(await tool.execute({ accion: "ver" }, { role: "panel" })).includes("Futuro"));
  assert.ok((await tool.execute({ accion: "ver" }, { role: "admin" })).includes("Futuro"));
  await tool.execute({ accion: "cancelar" }, { role: "panel" });
  assert.ok((await tool.execute({ accion: "ver" }, { role: "admin" })).includes("Futuro"));
  assert.match(await tool.execute({ accion: "crear", texto: "x", cuando: "2020-01-01T10:00:00-05:00" }, {}), /ya pasó/);
  // Sin Telegram, lo personal cae al panel y se avisa
  const sinTg = await tool.execute({ accion: "crear", texto: "Pagar la luz", cuando: new Date(ahora + 7200_000).toISOString() }, { role: "admin" });
  assert.match(sinTg.texto, /solo en el panel/);
  assert.ok(uno.id);
});

test("telegram: solo responde a chats autorizados, transcribe notas de voz y no abre cerraduras", async () => {
  const { config } = await import("../server/config.js");
  const T = await import("../server/telegram.js");
  config.telegram.token = "TEST";
  config.telegram.chatIds = ["111"];
  const llamadas = [];
  const fetchImpl = async (url, opts) => {
    const metodo = url.split("/").pop();
    if (url.includes("/file/bot")) return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
    const body = opts?.body ? JSON.parse(opts.body) : {};
    llamadas.push({ metodo, body });
    return { status: 200, json: async () => ({ ok: true, result: metodo === "getFile" ? { file_path: "voice/a.oga", file_size: 3 } : {} }) };
  };
  const pedidos = [];
  const deps = {
    fetchImpl,
    agente: async (p) => { pedidos.push(p); return { reply: "Hecho.", media: { tipo: "youtube", id: "abc" } }; },
    transcribir: async () => "qué tengo mañana",
  };

  await T.atender({ chat: { id: 999, type: "private" }, text: "hola" }, deps);
  assert.equal(pedidos.length, 0);
  assert.match(llamadas.at(-1).body.text, /no está autorizado/);
  const n = llamadas.length;
  await T.atender({ chat: { id: 999, type: "private" }, text: "hola otra vez" }, deps); // no se le insiste
  assert.equal(llamadas.length, n);

  await T.atender({ chat: { id: 111, type: "private" }, voice: { file_id: "f1", mime_type: "audio/ogg" } }, deps);
  assert.deepEqual(pedidos[0], { sessionId: "tg-111", message: "qué tengo mañana", role: "admin", canal: "telegram" });
  const textos = llamadas.filter((l) => l.metodo === "sendMessage" && l.body.chat_id === 111).map((l) => l.body.text);
  assert.deepEqual(textos, ["🎙 qué tengo mañana", "Hecho.\nhttps://youtu.be/abc"]);

  // Foto con pie de foto: llega al asistente como imagen, y las fuentes de una búsqueda se mandan como enlaces
  deps.agente = async (p) => { pedidos.push(p); return { reply: "Es una factura.", fuentes: [{ titulo: "Sitio", url: "https://ejemplo.co/x" }] }; };
  await T.atender({ chat: { id: 111, type: "private" }, caption: "anota este gasto", photo: [{ file_id: "p1", file_size: 100 }, { file_id: "p2", file_size: 900 }] }, deps);
  assert.equal(pedidos.at(-1).message, "anota este gasto");
  assert.deepEqual(pedidos.at(-1).images, [{ mediaType: "image/jpeg", data: "AQID" }]);
  assert.equal(llamadas.at(-1).body.text, "Es una factura.\n\nFuentes:\n- Sitio: https://ejemplo.co/x");

  // Por Telegram no se abre la puerta, ni con confirmación
  const { homeAssistantTools } = await import("../server/tools/homeassistant.js");
  config.homeAssistant.url = config.homeAssistant.url || "http://ha.test";
  config.homeAssistant.token = config.homeAssistant.token || "x";
  const ctrl = homeAssistantTools().find((t) => t.definition.name === "casa_controlar");
  assert.match(await ctrl.execute({ dominio: "lock", servicio: "unlock", entity_id: "lock.puerta", confirmado: true }, { role: "admin", canal: "telegram" }), /no está permitido por Telegram/);
  config.telegram.token = ""; config.telegram.chatIds = [];
});

test("internet y fotos: pega el texto citado, devuelve fuentes, continúa pausas y guarda un historial liviano", async () => {
  const { config } = await import("../server/config.js");
  const { sessionStore } = await import("../server/memory.js");
  const toolset = { definitions: [], execute: async () => ({ content: "ok" }) };
  config.webSearch = true;
  try {
    const reqs = [];
    const busqueda = [
      { type: "server_tool_use", id: "srv1", name: "web_search", input: { query: "dólar hoy" } },
      { type: "web_search_tool_result", tool_use_id: "srv1", content: [{ type: "web_search_result", url: "https://ejemplo.co/dolar", title: "Dólar hoy", encrypted_content: "XXXX" }] },
    ];
    let client = { messages: { create: async (req) => {
      reqs.push(JSON.parse(JSON.stringify(req)));
      if (reqs.length === 1) return { stop_reason: "pause_turn", content: busqueda };
      return { stop_reason: "end_turn", content: [
        { type: "text", text: "El dólar está en " },
        { type: "text", text: "cuatro mil pesos", citations: [{ type: "web_search_result_location", url: "https://ejemplo.co/dolar", title: "Dólar hoy", encrypted_index: "i" }] },
        { type: "text", text: "." },
      ] };
    } } };
    const out = await runAgent({ sessionId: "web1", message: "¿a cómo está el dólar?" }, { client, toolset, system: "x" });
    assert.equal(out.reply, "El dólar está en cuatro mil pesos.");
    assert.deepEqual(out.fuentes, [{ titulo: "Dólar hoy", url: "https://ejemplo.co/dolar" }]);
    assert.equal(out.actions[0].label, "Búsqueda en internet");
    assert.equal(reqs[0].tools.at(-1).type, "web_search_20250305");
    assert.deepEqual(reqs[1].messages.at(-1).content, busqueda); // la pausa se devuelve tal cual
    const guardado = JSON.stringify(sessionStore.get("web1"));
    assert.ok(!guardado.includes("encrypted") && !guardado.includes("srv1") && guardado.includes("El dólar está en cuatro mil pesos."));

    // Foto: viaja como imagen en el turno y en el historial queda solo una nota
    let visto;
    client = { messages: { create: async (req) => { visto = req.messages.at(-1).content; return { stop_reason: "end_turn", content: [{ type: "text", text: "Es una factura de ferretería por ochenta mil." }] }; } } };
    await runAgent({ sessionId: "foto1", message: "anota este gasto", images: [{ mediaType: "image/jpeg", data: "QUJD" }, { mediaType: "text/html", data: "x" }] }, { client, toolset, system: "x" });
    assert.deepEqual(visto.map((b) => b.type), ["image", "text"]);
    assert.equal(sessionStore.get("foto1")[0].content, "[El usuario envió una foto] anota este gasto");
    // Un PDF viaja como documento
    await runAgent({ sessionId: "pdf1", message: "registra esta cotización", images: [{ mediaType: "application/pdf", data: "JVBERg==" }] }, { client, toolset, system: "x" });
    assert.deepEqual(visto.map((b) => b.type), ["document", "text"]);
    assert.equal(sessionStore.get("pdf1")[0].content, "[El usuario envió un documento PDF] registra esta cotización");

    // Si el servicio rechaza el país, se busca sin él: la búsqueda NO se apaga
    const { estadoWeb } = await import("../server/agent.js");
    const ubicaciones = [];
    config.country = "CO";
    client = { messages: { create: async (req) => {
      const web = req.tools.find((t) => t.name === "web_search");
      ubicaciones.push(web ? (web.user_location ? Object.keys(web.user_location).sort().join(",") : "sin ubicación") : "sin búsqueda");
      if (web?.user_location?.country) throw Object.assign(new Error("400"), { status: 400, error: { error: { message: "tools.13.web_search_20250305: Country code CO is not supported." } } });
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Busco sin país." }] };
    } } };
    assert.equal((await runAgent({ sessionId: "web-pais", message: "hola" }, { client, toolset, system: "x" })).reply, "Busco sin país.");
    await runAgent({ sessionId: "web-pais", message: "otra" }, { client, toolset, system: "x" });
    assert.deepEqual(ubicaciones, ["city,country,timezone,type", "city,timezone,type", "city,timezone,type"]);
    assert.equal(estadoWeb(), "activa");

    // Si tampoco admite la ubicación, se busca sin ubicación
    client = { messages: { create: async (req) => {
      const web = req.tools.find((t) => t.name === "web_search");
      ubicaciones.push(web ? (web.user_location ? "con ubicación" : "sin ubicación") : "sin búsqueda");
      if (web?.user_location) throw Object.assign(new Error("400"), { status: 400, error: { error: { message: "tools.13.web_search_20250305.user_location: location is not supported." } } });
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Busco igual." }] };
    } } };
    assert.equal((await runAgent({ sessionId: "web-lugar", message: "hola" }, { client, toolset, system: "x" })).reply, "Busco igual.");
    assert.deepEqual(ubicaciones.slice(3), ["con ubicación", "sin ubicación"]);
    assert.equal(estadoWeb(), "activa");

    // Si la organización no tiene la búsqueda activa, se apaga sola y Jarvis sigue respondiendo
    const intentos = [];
    client = { messages: { create: async (req) => {
      intentos.push(req.tools.length);
      if (req.tools.some((t) => t.name === "web_search")) throw Object.assign(new Error("400"), { status: 400, error: { error: { message: "Web search is not enabled for this organization" } } });
      return { stop_reason: "end_turn", content: [{ type: "text", text: "Aquí sigo." }] };
    } } };
    assert.equal((await runAgent({ sessionId: "web2", message: "hola" }, { client, toolset, system: "x" })).reply, "Aquí sigo.");
    await runAgent({ sessionId: "web2", message: "otra" }, { client, toolset, system: "x" });
    assert.deepEqual(intentos, [1, 0, 0]);
    assert.equal(estadoWeb(), "rechazada por el servicio");
  } finally {
    config.webSearch = false;
    config.country = "";
  }
});

test("avisos de agenda: avisa una sola vez, con lugar y lluvia solo en citas por fuera", async () => {
  const A = await import("../server/avisos.js");
  const { fechaLocal, horaLocal } = await import("../server/tools/time.js");
  const ahora = Date.now();
  const visita = { id: "e1", titulo: "Visita de obra", inicio: ahora + 20 * 60_000, lugar: "Calle 10 # 5-20" };
  const llamada = { id: "e2", titulo: "Llamada con el contador", inicio: ahora + 25 * 60_000, lugar: "" };
  const tarde = { id: "e3", titulo: "Almuerzo", inicio: ahora + 3 * 3600_000, lugar: "Restaurante" };
  const horas = { [`${fechaLocal(visita.inicio)}T${horaLocal(visita.inicio).slice(0, 2)}`]: 70, [`${fechaLocal(llamada.inicio)}T${horaLocal(llamada.inicio).slice(0, 2)}`]: 70 };
  const enviados = [];
  const deps = { eventos: async () => [visita, llamada, tarde], lluviaPorHora: async () => horas, notificar: async (t) => enviados.push(t) };

  await A.tickAvisos(ahora, deps);
  assert.equal(enviados.length, 2);
  assert.match(enviados[0], /En 20 min: Visita de obra/);
  assert.match(enviados[0], /Calle 10/);
  assert.match(enviados[0], /lluvia a esa hora: 70%/);
  assert.ok(!/lluvia/.test(enviados[1])); // una llamada no necesita aviso de lluvia
  await A.tickAvisos(ahora + 60_000, deps);
  assert.equal(enviados.length, 2); // no repite

  const tool = A.avisosTools[0];
  assert.match(await tool.execute({ accion: "configurar", minutos_antes: 500 }), /180 minutos/);
  assert.match(await tool.execute({ accion: "configurar", activo: false }), /desactivados/);
  await A.tickAvisos(ahora + 2.9 * 3600_000, deps);
  assert.equal(enviados.length, 2); // desactivados: no avisa el almuerzo
  A.configurarAvisos({ activo: true, minutos: 30 });
});

test("bitácora de obra: empareja la obra, avisa si es nueva, abre y resuelve pendientes y adjunta la foto", async () => {
  const { config } = await import("../server/config.js");
  const B = await import("../server/tools/bitacora.js");
  assert.equal(B.bitacoraTools().length, 0); // sin configurar no aparece
  config.notion.token = "secreto"; config.notion.bitacora = "ds1";
  try {
    assert.equal(B.emparejarObra("la bodega incb", ["General", "Bodega INCB", "Casa 19"]), "Bodega INCB");
    assert.equal(B.emparejarObra("casa diecinueve", ["General", "Casa 19"]), null);

    const llamadas = [];
    const filas = [{ id: "p1", properties: { Nota: { title: [{ plain_text: "Impermeabilizar la terraza" }] }, Obra: { select: { name: "Casa 19" } }, Tipo: { select: { name: "Pendiente" } }, Estado: { select: { name: "Abierto" } }, Fecha: { date: { start: "2026-12-18" } }, Detalle: { rich_text: [] } } }];
    const fetchImpl = async (url, opts = {}) => {
      const ruta = url.replace("https://api.notion.com/v1", "");
      const body = typeof opts.body === "string" ? JSON.parse(opts.body) : opts.body;
      llamadas.push({ metodo: opts.method, ruta, body, auth: opts.headers.Authorization });
      const ok = (data) => ({ ok: true, status: 200, json: async () => data });
      if (opts.method === "GET") return ok({ properties: { Obra: { select: { options: [{ name: "General" }, { name: "Casa 19" }] } } } });
      if (ruta.endsWith("/query") && opts.method === "POST") return { ok: false, status: 405, json: async () => ({ message: "método no permitido" }) };
      if (ruta.endsWith("/query")) return ok({ results: filas });
      if (ruta === "/file_uploads") return ok({ id: "up1" });
      return ok({ id: "nuevo" });
    };
    const [tool] = B.bitacoraTools({ fetchImpl });

    // Obra existente dicha de otra forma + foto adjunta
    let r = await tool.execute({ accion: "anotar", obra: "la casa 19", nota: "Fisura en el muro del patio", tipo: "Pendiente", adjuntar_foto: true }, { canal: "telegram", images: [{ mediaType: "image/jpeg", data: "QUJD" }] });
    assert.match(r, /Casa 19 · Pendiente: Fisura en el muro del patio\. Con la foto adjunta\.$/);
    const pagina = llamadas.find((l) => l.ruta === "/pages").body;
    assert.deepEqual(pagina.parent, { type: "data_source_id", data_source_id: "ds1" });
    assert.equal(pagina.properties.Obra.select.name, "Casa 19");
    assert.equal(pagina.properties.Estado.select.name, "Abierto");
    assert.equal(pagina.properties.Origen.select.name, "Telegram");
    assert.equal(pagina.children[0].image.file_upload.id, "up1");
    assert.ok(llamadas.every((l) => l.auth === "Bearer secreto"));

    // Obra que no existe: se crea y se avisa
    r = await tool.execute({ accion: "anotar", obra: "Edificio Altos", nota: "Llegó el acero" }, {});
    assert.match(r, /obra NUEVA/);

    // Consultar (cae a PATCH si POST no existe) y resolver
    r = await tool.execute({ accion: "consultar", obra: "casa 19", solo_abiertos: true }, {});
    assert.match(r, /2026-12-18 · Casa 19 · Pendiente \(Abierto\): Impermeabilizar la terraza/);
    r = await tool.execute({ accion: "resolver", nota: "terraza" }, {});
    assert.match(r, /Marcado como resuelto — Casa 19/);
    const parche = llamadas.find((l) => l.ruta === "/pages/p1");
    assert.equal(parche.metodo, "PATCH");
    assert.equal(parche.body.properties.Estado.select.name, "Resuelto");
    assert.match(await tool.execute({ accion: "consultar", obra: "torre norte" }, {}), /No hay ninguna obra parecida/);
  } finally {
    config.notion.token = ""; config.notion.bitacora = "";
  }
});

test("cotizaciones: registra sin duplicar, lista las abiertas, actualiza y avisa las que llevan días quietas", async () => {
  const { config } = await import("../server/config.js");
  const C = await import("../server/tools/cotizaciones.js");
  const { todayISO } = await import("../server/tools/time.js");
  assert.equal(C.cotizacionesTools().length, 0);
  config.notion.token = "secreto"; config.notion.cotizaciones = "dsC";
  const hace = (n) => new Date(Date.parse(todayISO()) - n * 86_400_000).toISOString().slice(0, 10);
  const pagina = (id, o) => ({ id, properties: {
    "Cotización": { title: [{ plain_text: o.asunto }] }, Cliente: { rich_text: [{ plain_text: o.cliente }] }, Contacto: { rich_text: [] },
    Estado: { select: { name: o.estado } }, Empresa: { select: o.empresa ? { name: o.empresa } : null }, Valor: { number: o.valor ?? null }, Canal: { select: { name: o.canal || "WhatsApp" } },
    "Fecha solicitud": { date: o.solicitud ? { start: o.solicitud } : null }, "Fecha envío": { date: o.envio ? { start: o.envio } : null },
    "Vigencia hasta": { date: null }, "Último seguimiento": { date: o.seguimiento ? { start: o.seguimiento } : null }, Notas: { rich_text: [] }, Ref: { rich_text: [] },
  } });
  const filas = [
    pagina("c1", { cliente: "C.C. Central", asunto: "Canal y cubierta", estado: "Enviada", valor: 18500300, envio: hace(8), canal: "Correo" }),
    pagina("c2", { cliente: "Arq. Laura Gil", asunto: "Cubierta bodega", estado: "Por cotizar", solicitud: hace(3) }),
    pagina("c3", { cliente: "Marta Ríos", asunto: "Cubierta casa campestre", estado: "Enviada", envio: hace(2) }),
    pagina("c4", { cliente: "C.C. Norte", asunto: "Membrana PVC", estado: "Enviada", envio: hace(200) }),
  ];
  const llamadas = [];
  const fetchImpl = async (url, opts = {}) => {
    const ruta = url.replace("https://api.notion.com/v1", "");
    const body = opts.body ? JSON.parse(opts.body) : null;
    llamadas.push({ metodo: opts.method, ruta, body });
    return { ok: true, status: 200, json: async () => (ruta.endsWith("/query") ? { results: filas } : { id: "x" }) };
  };
  try {
    const [tool] = C.cotizacionesTools({ fetchImpl });

    const lista = await tool.execute({ accion: "consultar" });
    assert.match(lista.split("\n")[0], /Laura Gil — Cubierta bodega · Por cotizar.*pedida hace 3 días/); // primero lo que se debe
    assert.match(lista, /Central — Canal y cubierta · Enviada · \$18\.500\.300 · Correo, 8 días sin movimiento/);

    // Laura ya estaba "Por cotizar": al enviarla se actualiza la misma fila (con o sin tilde en el nombre)
    let r = await tool.execute({ accion: "registrar", cliente: "laura gil", asunto: "Cubierta bodega", valor: 12000000, vigencia_dias: 15 });
    assert.match(r, /Actualicé la que ya estaba/);
    const parche = llamadas.at(-1);
    assert.equal(parche.ruta, "/pages/c2");
    assert.equal(parche.body.properties.Estado.select.name, "Enviada");
    assert.equal(parche.body.properties.Valor.number, 12000000);
    assert.equal(parche.body.properties["Fecha envío"].date.start, todayISO());

    r = await tool.execute({ accion: "registrar", cliente: "Colegio Los Pinos", asunto: "Impermeabilización terraza", estado: "Por cotizar" });
    assert.match(r, /Registrada — Colegio Los Pinos/);
    assert.equal(llamadas.at(-1).body.properties["Fecha solicitud"].date.start, todayISO());

    r = await tool.execute({ accion: "actualizar", cliente: "marta", seguimiento_hoy: true });
    assert.match(r, /Marta Ríos: Cubierta casa campestre · En seguimiento/);
    r = await tool.execute({ accion: "actualizar", cliente: "norte", estado: "Perdida" });
    assert.equal(llamadas.at(-1).body.properties.Estado.select.name, "Perdida");
    assert.match(await tool.execute({ accion: "actualizar", cliente: "c.c." , estado: "Ganada" }), /Hay varias/);

    assert.match(await tool.execute({ accion: "resumen" }), /Por cotizar: 1 .*Enviada: 3 \(\$18\.500\.300\).*no tienen valor registrado/);

    // Aviso diario: lo que se debe hace 2+ días y lo enviado hace 5+; lo de ayer y lo muy viejo no; y no se repite al día siguiente
    const aviso = await C.pendientesDeMover({}, Date.now(), { fetchImpl });
    assert.deepEqual(aviso.ids.sort(), ["c1", "c2"]);
    assert.match(aviso.texto, /Cotizaciones que debes:\n- Arq\. Laura Gil: Cubierta bodega \(pedida hace 3 días\)/);
    assert.match(aviso.texto, /Enviadas sin movimiento:\n- C\.C\. Central: Canal y cubierta, \$18\.500\.300 \(8 días\)/);
    const otra = await C.pendientesDeMover({ c1: Date.now() - 86_400_000, c2: Date.now() - 86_400_000 }, Date.now(), { fetchImpl });
    assert.equal(otra.texto, "");
  } finally {
    config.notion.token = ""; config.notion.cotizaciones = "";
  }
});

test("cotizaciones: las enviadas por correo se registran solas una sola vez, con valor y vigencia", async () => {
  const { config } = await import("../server/config.js");
  const C = await import("../server/tools/cotizaciones.js");
  config.notion.token = "secreto"; config.notion.cotizaciones = "dsC";
  const b64 = (t) => Buffer.from(t, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
  const cuerpo = "Señores\nCentro Comercial\n\nValor total de la propuesta: $18.500.300 (incluye AIU e IVA sobre la\nutilidad).\nTiempo de ejecución: 30 días hábiles.\nVigencia de la propuesta: 20 días calendario.";
  const gmailApi = () => ({ users: { threads: {
    list: async () => ({ data: { threads: [{ id: "hilo1" }, { id: "hilo2" }] } }),
    get: async ({ id }) => ({ data: { messages: [{ internalDate: String(Date.parse("2026-10-23T14:41:07Z")), payload: {
      headers: [{ name: "To", value: '"Operaciones Centro" <operaciones@centro.example>, otro@centro.example' }, { name: "Subject", value: "Cotización reemplazo de canal y cubierta – Empresa" }],
      mimeType: "text/plain", body: { data: b64(cuerpo) } } }] } }),
  } } });
  const creadas = [];
  const fetchImpl = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (url.endsWith("/query")) return { ok: true, status: 200, json: async () => ({ results: body.filter.rich_text.equals === "hilo2" ? [{ id: "ya", properties: {} }] : [] }) };
    creadas.push(body);
    return { ok: true, status: 200, json: async () => ({ id: "n" }) };
  };
  try {
    const nuevas = await C.registrarDesdeCorreo(gmailApi, { fetchImpl });
    assert.deepEqual(nuevas, ["reemplazo de canal y cubierta – Empresa"]);
    assert.equal(creadas.length, 1); // hilo2 ya estaba en el tablero
    const p = creadas[0].properties;
    assert.equal(p.Cliente.rich_text[0].text.content, "Operaciones Centro");
    assert.equal(p.Valor.number, 18500300);
    assert.equal(p["Fecha envío"].date.start, "2026-10-23");
    assert.equal(p["Vigencia hasta"].date.start, "2026-11-12");
    assert.equal(p.Ref.rich_text[0].text.content, "hilo1");
    assert.equal(p.Canal.select.name, "Correo");
  } finally {
    config.notion.token = ""; config.notion.cotizaciones = "";
  }
});

test("clave: tras varias claves distintas hay que esperar, pero repetir la misma clave vieja no bloquea", async () => {
  const { crearFreno, origen } = await import("../server/intentos.js");
  const f = crearFreno({ max: 3, ventana: 60_000 });
  for (let i = 0; i < 50; i++) f.fallo("1.1.1.1", "clave-vieja", 0);
  f.fallo("1.1.1.1", "", 0);
  assert.equal(f.espera("1.1.1.1", 0), 0);
  f.fallo("1.1.1.1", "b", 0);
  f.fallo("1.1.1.1", "c", 0);
  assert.equal(f.espera("1.1.1.1", 0), 1);
  assert.equal(f.espera("2.2.2.2", 0), 0); // otra conexión no se afecta
  assert.equal(f.espera("1.1.1.1", 60_000), 0); // pasado el tiempo, puede volver a intentar
  assert.equal(origen("2001:db8:1:2:3:4:5:6"), origen("2001:db8:1:2::9"));
  assert.notEqual(origen("2001:db8:1:2::9"), origen("2001:db8:1:3::9"));
  assert.equal(origen("::ffff:1.2.3.4"), "1.2.3.4");
});

test("panel por voz: solo acciones de la lista blanca y solo flujos marcados para la tablet", async () => {
  const { config } = await import("../server/config.js");
  const { buildToolset } = await import("../server/tools/index.js");
  config.homeAssistant.url ||= "http://127.0.0.1:9";
  config.homeAssistant.token ||= "x";
  const previo = config.n8nFlowsJson;
  const fetchReal = globalThis.fetch;
  const llamadas = [];
  globalThis.fetch = async (url) => { llamadas.push(String(url)); return new Response("[]", { status: 200 }); };
  try {
    const panel = buildToolset("panel");
    for (const [dominio, servicio, entity_id] of [["homeassistant", "restart", "x"], ["homeassistant", "restart", "light.sala"], ["script", "turn_on", "script.algo"], ["light", "unlock", "lock.puerta"]]) {
      const r = await panel.execute("casa_controlar", { dominio, servicio, entity_id });
      assert.equal(r.isError, true);
    }
    assert.equal(llamadas.length, 0);
    assert.equal((await panel.execute("casa_controlar", { dominio: "switch", servicio: "turn_off", entity_id: "switch.pasillo" })).isError, false);
    assert.match(llamadas[0], /\/services\/switch\/turn_off$/);

    config.n8nFlowsJson = JSON.stringify([{ nombre: "publicar", url: "http://x/a" }, { nombre: "gasto", url: "http://x/b", panel: true }]);
    const conFlujos = buildToolset("panel");
    const def = conFlujos.definitions.find((d) => d.name === "ejecutar_flujo");
    assert.deepEqual(def.input_schema.properties.nombre.enum, ["gasto"]);
    assert.match((await conFlujos.execute("ejecutar_flujo", { nombre: "publicar" })).content, /no existe el flujo/);
    config.n8nFlowsJson = JSON.stringify([{ nombre: "publicar", url: "http://x/a" }]);
    assert.ok(!buildToolset("panel").names.includes("ejecutar_flujo"));
    const enTablet = (f) => { config.n8nFlowsJson = JSON.stringify([{ url: "http://x/a", ...f }]); return buildToolset("panel").names.includes("ejecutar_flujo"); };
    for (const nombre of ["registrar_gasto", "Registro de gastos", "registrar-gastos", "gastos"]) assert.ok(enTablet({ nombre }), nombre);
    for (const nombre of ["borrar_gasto", "publicar_instagram"]) assert.ok(!enTablet({ nombre }), nombre);
    assert.ok(!enTablet({ nombre: "registrar_gasto", panel: false }));
    assert.ok(buildToolset("admin").names.includes("ejecutar_flujo"));
  } finally {
    globalThis.fetch = fetchReal;
    config.n8nFlowsJson = previo;
  }
});
