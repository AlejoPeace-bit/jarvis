// Que Jarvis no arrastre conversaciones viejas en la tablet ni empiece corrigiéndose sin motivo
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-conv-"));
process.env.JARVIS_PASSWORD = "test";
process.env.WEB_SEARCH = "off";
delete process.env.PANEL_CONVERSACION_MIN;

// Una conversación guardada por una versión anterior: sin fecha de último uso
const vieja = [{ role: "user", content: "¿a cómo está el dólar?" }, { role: "assistant", content: [{ type: "text", text: "A cuatro mil pesos." }] }];
fs.writeFileSync(path.join(process.env.DATA_DIR, "sessions.json"), JSON.stringify({ "panel-vieja": vieja, "celular-viejo": vieja }));

const { runAgent } = await import("../server/agent.js");
const { sessionStore } = await import("../server/memory.js");
const { buildSystemPrompt } = await import("../server/prompt.js");
const { config } = await import("../server/config.js");

const MIN = 60_000;
const toolset = (role) => ({ role, canal: "", status: {}, definitions: [], execute: async () => ({ content: "" }) });
/** Un modelo de mentira que anota lo que recibe y responde con lo que se le indique. */
const modelo = (respuestas) => {
  const vistos = [];
  return { vistos, messages: { async create(req) { vistos.push(structuredClone(req.messages)); return { stop_reason: "end_turn", content: [{ type: "text", text: respuestas.shift() || "Listo." }] }; } } };
};

test("las instrucciones explican que lo anterior no se guarda completo y piden no corregirse sin motivo", () => {
  for (const role of ["panel", "admin"]) {
    const texto = buildSystemPrompt(toolset(role));
    assert.match(texto, /LO QUE YA DIJISTE/);
    assert.match(texto, /los resultados de las búsquedas en internet no se guardan/);
    assert.match(texto, /No empieces una respuesta corrigiendo, aclarando ni disculpándote/);
    // Sigue pudiendo corregir cuando hay con qué
    assert.match(texto, /si ahora tienes un dato comprobado que lo contradice/);
  }
});

test("una conversación de la tablet guardada sin fecha empieza limpia; la del celular se conserva", () => {
  assert.equal(sessionStore.get("celular-viejo").length, 2);
  assert.equal(sessionStore.get("panel-vieja", { caducaMs: 30 * MIN }).length, 0);
  assert.equal(sessionStore.get("panel-vieja").length, 0, "queda borrada, no solo oculta");
});

test("la tablet olvida la conversación tras media hora sin hablarle, y no antes", async (t) => {
  assert.equal(config.panelConversacionMin, 30);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-29T20:00:00-05:00") });
  const m = modelo(["El dólar cerró en cuatro mil pesos.", "Hace veintiocho grados.", "Son las nueve."]);
  const deps = { client: m, toolset: toolset("panel"), system: "s" };

  await runAgent({ sessionId: "panel-cocina", message: "¿a cómo está el dólar?", role: "panel" }, deps);
  t.mock.timers.tick(29 * MIN);
  await runAgent({ sessionId: "panel-cocina", message: "¿y el clima?", role: "panel" }, deps);
  assert.equal(m.vistos[1].length, 3, "dentro de la media hora recuerda la pregunta anterior");
  assert.equal(m.vistos[1][1].content[0].text, "El dólar cerró en cuatro mil pesos.");

  t.mock.timers.tick(31 * MIN);
  await runAgent({ sessionId: "panel-cocina", message: "¿qué hora es?", role: "panel" }, deps);
  assert.deepEqual(m.vistos[2], [{ role: "user", content: "¿qué hora es?" }], "pasada la media hora empieza limpia");
});

test("el celular conserva su conversación aunque pasen horas", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-29T08:00:00-05:00") });
  const m = modelo(["Anotado.", "La de las diez."]);
  const deps = { client: m, toolset: toolset("admin"), system: "s" };
  await runAgent({ sessionId: "celular", message: "tengo reunión a las diez", role: "admin" }, deps);
  t.mock.timers.tick(6 * 60 * MIN);
  await runAgent({ sessionId: "celular", message: "¿cuál reunión tenía?", role: "admin" }, deps);
  assert.equal(m.vistos[1].length, 3);
});

test("la fecha de último uso se guarda aparte y nunca se confunde con una conversación", async () => {
  sessionStore.set("panel-sala", [{ role: "user", content: "hola" }, { role: "assistant", content: [{ type: "text", text: "Hola." }] }]);
  await new Promise((ok) => setTimeout(ok, 1000)); // el guardado va con retraso
  const archivo = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, "sessions.json"), "utf8"));
  assert.ok(Array.isArray(archivo["panel-sala"]));
  assert.equal(typeof archivo["@vistos"]["panel-sala"], "number");
  assert.doesNotMatch("@vistos", /^[\w-]{1,64}$/, "ningún nombre de conversación admitido puede pisarla");
});

// ---------- Respuestas que arrancan, se cortan y se corrigen ----------
const { sinPensamiento, paraModelo } = await import("../server/agent.js");
const buscar = (id, consulta) => [
  { type: "server_tool_use", id, name: "web_search", input: { query: consulta } },
  { type: "web_search_tool_result", tool_use_id: id, content: [{ type: "web_search_result", url: "https://ejemplo.co/x", title: "X", encrypted_content: "PESADO" }] },
];
/** Un modelo de mentira que devuelve respuestas completas, una por llamada. */
const guion = (respuestas) => {
  const vistos = [];
  return { vistos, messages: { async create(req) { vistos.push(structuredClone(req.messages)); return respuestas.shift(); } } };
};

test("con búsqueda en internet solo se dice la respuesta final, no lo escrito antes de buscar", async () => {
  config.webSearch = true;
  try {
    const m = guion([
      { stop_reason: "end_turn", content: [
        { type: "text", text: "No tengo ese dato verificado, creo que ronda los cuatro mil cien. Déjame buscarlo." },
        ...buscar("s1", "dólar hoy Colombia"),
        { type: "text", text: "El dólar cerró hoy en " },
        { type: "text", text: "tres mil novecientos cincuenta pesos", citations: [{ type: "web_search_result_location", url: "https://ejemplo.co/x", title: "X", encrypted_index: "i" }] },
        { type: "text", text: "." },
      ] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Hace veintiocho grados." }] },
    ]);
    const deps = { client: m, toolset: toolset("panel"), system: "s" };
    const uno = await runAgent({ sessionId: "panel-busca", message: "¿a cómo está el dólar?", role: "panel" }, deps);
    assert.equal(uno.reply, "El dólar cerró hoy en tres mil novecientos cincuenta pesos.");

    // En el historial queda lo que se dijo y qué se buscó, sin los resultados
    const guardado = sessionStore.get("panel-busca");
    assert.deepEqual(guardado[1], { role: "assistant", content: [{ type: "text", text: "El dólar cerró hoy en tres mil novecientos cincuenta pesos." }], busquedas: ["dólar hoy Colombia"] });
    assert.ok(!JSON.stringify(guardado).includes("PESADO") && !JSON.stringify(guardado).includes("Déjame buscarlo"));

    // En la pregunta siguiente el modelo recibe la nota de que aquello sí se comprobó, y nada que el servicio rechace
    await runAgent({ sessionId: "panel-busca", message: "¿y el clima?", role: "panel" }, deps);
    const enviado = m.vistos[1];
    assert.ok(enviado.every((x) => !("busquedas" in x)), "la anotación propia no viaja al servicio");
    assert.equal(enviado[2].role, "user");
    assert.match(enviado[2].content[0].text, /^\[Nota del sistema.*se apoyó en una búsqueda en internet \(«dólar hoy Colombia»\)/);
    assert.deepEqual(enviado[2].content[1], { type: "text", text: "¿y el clima?" });
    // La nota no se queda pegada a la pregunta en lo guardado
    assert.equal(sessionStore.get("panel-busca")[2].content, "¿y el clima?");
  } finally { config.webSearch = false; }
});

test("una respuesta que llega en dos partes se dice entera y una sola vez", async () => {
  config.webSearch = true;
  try {
    const m = guion([
      { stop_reason: "pause_turn", content: [{ type: "text", text: "Reviso." }, ...buscar("s1", "resultado del partido"), { type: "text", text: "El partido terminó " }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "dos a uno." }] },
    ]);
    const out = await runAgent({ sessionId: "panel-partes", message: "¿cómo quedó el partido?", role: "panel" }, { client: m, toolset: toolset("panel"), system: "s" });
    assert.equal(out.reply, "El partido terminó dos a uno.");
    const guardado = sessionStore.get("panel-partes");
    assert.deepEqual(guardado.at(-1).busquedas, ["resultado del partido"]);
    assert.ok(!JSON.stringify(guardado).includes("Reviso."));
  } finally { config.webSearch = false; }
});

test("si después de buscar no dice nada, vale lo que dijo antes; sin búsqueda nada cambia", () => {
  const soloAntes = sinPensamiento([{ role: "assistant", content: [{ type: "text", text: "No encontré nada." }, ...buscar("s1", "x")] }]);
  assert.deepEqual(soloAntes[0].content, [{ type: "text", text: "No encontré nada." }]);
  const normal = [{ role: "user", content: "hola" }, { role: "assistant", content: [{ type: "text", text: "Hola." }] }];
  assert.deepEqual(sinPensamiento(normal), normal);
  assert.deepEqual(paraModelo(normal), normal);
});

test("la nota de búsqueda espera al siguiente mensaje de la persona y no toca los resultados de herramientas", () => {
  const resultado = { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] };
  const enviado = paraModelo([
    { role: "user", content: "pregunta" },
    { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "clima", input: {} }], busquedas: ["a", "a", "b"] },
    resultado,
    { role: "assistant", content: [{ type: "text", text: "Respuesta." }] },
    { role: "user", content: "otra" },
  ]);
  assert.deepEqual(enviado[2], resultado);
  assert.match(enviado[4].content[0].text, /\(«a», «b»\)/);
  assert.equal(enviado[4].content[1].text, "otra");
});

test("las instrucciones piden consultar primero y hablar una sola vez", () => {
  const texto = buildSystemPrompt(toolset("panel"));
  assert.match(texto, /UNA SOLA RESPUESTA/);
  assert.match(texto, /Primero consulta, después habla/);
  assert.match(texto, /nota del sistema entre corchetes/);
});
