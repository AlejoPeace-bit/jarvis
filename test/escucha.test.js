// El reconocimiento de voz y su diagnóstico: qué se le pide al motor, qué se guarda de cada turno y qué no.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawn } from "node:child_process";
import { escuchaFalsa, CLAVE_STT } from "./ayudas/escucha-falsa.js";

const falsa = await escuchaFalsa();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-escucha-"));
process.env.JARVIS_PASSWORD = "clave-principal-de-prueba";
process.env.WEB_SEARCH = "off";
Object.assign(process.env, { GROQ_API_KEY: CLAVE_STT, OPENAI_API_KEY: "", STT_PROVIDER: "", STT_MODEL: "", STT_VOCAB: "", STT_URL: falsa.url });

const { transcribirDetalle, transcribe, limpiar, sttResumen } = await import("../server/stt.js");
const escucha = await import("../server/escucha.js");
const { config } = await import("../server/config.js");
test.after(() => falsa.cerrar());

const AUDIO = Buffer.from("audio de mentira, no es voz");
const clara = { duration: 2.4, segments: [{ text: " Enciende la luz del pasillo.", avg_logprob: -0.21, no_speech_prob: 0.02, compression_ratio: 1.1 }] };
const limpio = () => { Object.assign(falsa.opciones, { respuesta: clara, estado: 0, mensaje: "", sinModelo: [], limite: [], demora: 0 }); falsa.pedidos.length = 0; escucha.reiniciar(); };

test("el filtro informa la seguridad del motor y cada tramo, sin guardar el texto de los tramos", () => {
  const r = limpiar({ segments: [
    { text: " Agrega leche a la lista", avg_logprob: -0.3, no_speech_prob: 0.02, compression_ratio: 1.2 },
    { text: " y recuérdame llamar.", avg_logprob: -0.95, no_speech_prob: 0.3, compression_ratio: 1.2 },
    { text: " Gracias.", avg_logprob: -0.4, no_speech_prob: 0.1 },
  ] }, "");
  assert.equal(r.text, "Agrega leche a la lista y recuérdame llamar.");
  assert.equal(r.seguridad, -0.95, "la frase vale lo que su tramo más dudoso");
  assert.equal(r.sinVoz, 0.3);
  assert.deepEqual(r.tramos.map((t) => t.descartado), ["", "", "frase fantasma"]);
  assert.ok(r.tramos.every((t) => !("texto" in t) && !("text" in t)), "los tramos no llevan texto");
  // Sin datos del motor (respuesta simple) no se inventa una seguridad
  assert.equal(limpiar({ text: "Hola Jarvis" }).seguridad, null);
});

test("al motor se le pide español, temperatura cero y el contexto; el diagnóstico puede pedirlo sin contexto", async () => {
  limpio();
  const r = await transcribirDetalle(AUDIO, "audio/webm;codecs=opus");
  assert.equal(r.text, "Enciende la luz del pasillo.");
  assert.deepEqual([r.servicio, r.modelo, r.seguridad, r.segundos, r.bytes, r.contexto], ["groq", "whisper-large-v3", -0.21, 2.4, AUDIO.length, true]);
  assert.ok(r.ms >= 0);
  const p = falsa.pedidos[0];
  assert.deepEqual([p.modelo, p.idioma, p.formato, p.temperatura, p.archivo], ["whisper-large-v3", "es", "verbose_json", "0", "voz.webm"]);
  assert.match(p.contexto, /Apaga la luz de la sala/, "el contexto viaja por defecto");

  const sin = await transcribirDetalle(AUDIO, "audio/webm", { contexto: false });
  assert.equal(sin.contexto, false);
  assert.equal(falsa.pedidos[1].contexto, null, "sin contexto no se manda el campo");
  assert.equal(await transcribe(AUDIO, "audio/ogg"), "Enciende la luz del pasillo.", "las notas de voz siguen recibiendo solo el texto");

  const m = sttResumen();
  assert.deepEqual([m.disponible, m.servicio, m.modelo, m.idioma, m.comprobado], [true, "groq", "whisper-large-v3", "es", true]);
  assert.ok(!JSON.stringify(m).includes(CLAVE_STT), "el resumen del motor no lleva la clave");
});

test("el registro del servidor ya no escribe lo que se dijo", async (t) => {
  limpio();
  const lineas = [];
  t.mock.method(console, "log", (...a) => lineas.push(a.join(" ")));
  await transcribirDetalle(AUDIO, "audio/webm");
  falsa.opciones.respuesta = { duration: 1, segments: [{ text: " Gracias.", avg_logprob: -0.4, no_speech_prob: 0.1 }] };
  await transcribirDetalle(AUDIO, "audio/webm");
  const voz = lineas.filter((l) => l.startsWith("[voz]"));
  assert.equal(voz.length, 2);
  assert.match(voz[0], /^\[voz\] whisper-large-v3 0KB 2\.4s \d+ms → 28 caracteres, seguridad -0\.21$/);
  assert.match(voz[1], /\(descartado: frase fantasma\)$/);
  assert.ok(!voz.join("\n").toLowerCase().includes("pasillo") && !voz.join("\n").includes("Gracias"), "ni una palabra de lo dicho");
});

test("si el servicio falla se dice por qué: límite, clave, modelo retirado o sin conexión", async () => {
  limpio();
  falsa.opciones.limite = ["whisper-large-v3"];
  await assert.rejects(transcribirDetalle(AUDIO), (e) => e.motivo === "limite" && e.estado === 429 && /Rate limit/.test(e.message));
  limpio();
  falsa.opciones.estado = 401;
  await assert.rejects(transcribirDetalle(AUDIO), (e) => e.motivo === "clave" && e.estado === 401);
  limpio();
  falsa.opciones.estado = 503;
  await assert.rejects(transcribirDetalle(AUDIO), (e) => e.motivo === "servicio");
  // Un modelo que el servicio retira con el servidor andando: se sigue con el siguiente y se recuerda
  limpio();
  falsa.opciones.sinModelo = ["whisper-large-v3"];
  const r = await transcribirDetalle(AUDIO);
  assert.equal(r.modelo, "whisper-large-v3-turbo");
  assert.deepEqual(falsa.pedidos.map((p) => p.modelo), ["whisper-large-v3", "whisper-large-v3-turbo"]);
  await transcribirDetalle(AUDIO);
  assert.equal(falsa.pedidos[2].modelo, "whisper-large-v3-turbo", "el que funcionó va primero la próxima vez");
  // Nadie escucha en esa dirección: se informa como servicio sin respuesta, no como clave ni límite
  const guardado = config.stt.url;
  config.stt.url = "http://127.0.0.1:9";
  try {
    await assert.rejects(transcribirDetalle(AUDIO), (e) => e.motivo === "servicio" && e.estado === 0 && /no respondió/.test(e.message));
  } finally { config.stt.url = guardado; }
});

test("lo que cuenta la pantalla de la grabación se acepta solo si son números en rango, síes y noes", () => {
  const c = escucha.leerCaptura(JSON.stringify({ nivel: -31.94, pico: -12, ruido: -74.26, vozMs: 1980, duraMs: 4800, arranqueMs: 86, colaMs: 1820, hz: 48000, canales: 1, corte: "silencio", seguimiento: false, filtros: { eco: true, ruido: true, ganancia: "sí" }, nota: "texto libre que no debe guardarse" }));
  assert.deepEqual(c, { nivel: -31.9, pico: -12, ruido: -74.3, vozMs: 1980, duraMs: 4800, arranqueMs: 86, colaMs: 1820, hz: 48000, canales: 1, corte: "silencio", seguimiento: false, filtros: { eco: true, ruido: true, ganancia: null } });
  assert.deepEqual(escucha.leerCaptura('{"nivel":"alto","corte":"<script>","vozMs":-5,"hz":1e12}'), { vozMs: 0, hz: 384000, filtros: { eco: null, ruido: null, ganancia: null } });
  assert.deepEqual(escucha.leerCaptura("esto no es json"), {});
  assert.deepEqual(escucha.leerCaptura(undefined), {});
  assert.deepEqual(escucha.leerCaptura('"hola"'), {});
});

test("registro por etapas: sin el modo de diagnóstico no queda ni una palabra de lo dicho", async () => {
  limpio();
  const id = escucha.abrir({ rol: "panel", A: { bytes: 77681, formato: "audio/webm", nivel: -24.8 } });
  const oido = await transcribirDetalle(AUDIO);
  escucha.anotarB(id, oido);
  escucha.anotarChat(id, { rol: "panel", texto: "Enciende la luz del pasillo.", ms: 1200, acciones: [{ tool: "casa_controlar", label: "Casa", ok: true, ms: 310 }], respuesta: "Listo, encendí la luz del pasillo." });
  for (const rol of ["panel", "admin"]) {
    const e = escucha.estado({ rol });
    assert.equal(e.modo.activo, false);
    assert.equal(e.turnos.length, 1);
    const t = e.turnos[0];
    assert.deepEqual([t.origen, t.canal, t.A.bytes, t.A.nivel], ["voz", "panel", 77681, -24.8]);
    assert.deepEqual([t.B.servicio, t.B.modelo, t.B.seguridad, t.B.caracteres, t.B.tramos, t.B.descartados, t.B.motivo], ["groq", oido.modelo, -0.21, 28, 1, 0, ""]);
    assert.deepEqual([t.C.caracteres, t.D.herramientas, t.E.resultado, t.E.ms, t.E.caracteres], [28, ["casa_controlar"], "accion", 1200, 34]);
    assert.deepEqual(t.E.acciones, [{ herramienta: "casa_controlar", ok: true, ms: 310 }]);
    assert.ok(!/pasillo|encend/i.test(JSON.stringify(e)), `para ${rol} no sale texto`);
  }
});

test("registro por etapas: con el modo encendido guarda el texto de los turnos de voz, y al apagarlo lo borra", async (t) => {
  limpio();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  assert.deepEqual(escucha.fijarModo(true).activo, true);
  const voz = escucha.abrir({ rol: "panel", A: { bytes: 1000 } });
  escucha.anotarB(voz, { text: "Enciende la luz del pasillo.", seguridad: -0.2, tramos: [{}], servicio: "groq", modelo: "whisper-large-v3", ms: 400 });
  escucha.anotarChat(voz, { rol: "panel", texto: "Enciende la luz del pasillo.", ms: 900, acciones: [], respuesta: "Listo." });
  // Lo que alguien escribe en el celular no es parte de la escucha: nunca se guarda su contenido
  escucha.anotarChat(undefined, { rol: "admin", texto: "un mensaje escrito y privado", ms: 700, acciones: [], respuesta: "una respuesta privada" });
  // Un audio del celular: lo ve la clave principal, no la tablet
  const celular = escucha.abrir({ rol: "admin", A: { bytes: 900 } });
  escucha.anotarB(celular, { text: "qué tengo mañana", seguridad: -0.3, tramos: [{}] });

  const admin = escucha.estado({ rol: "admin" });
  assert.equal(admin.turnos.length, 3);
  const [deCelular, escrito, deTablet] = admin.turnos; // del más reciente al más antiguo
  assert.deepEqual([deTablet.B.texto, deTablet.C.texto, deTablet.E.texto], ["Enciende la luz del pasillo.", "Enciende la luz del pasillo.", "Listo."]);
  assert.equal(deCelular.B.texto, "qué tengo mañana");
  assert.deepEqual([escrito.origen, escrito.A, escrito.B, escrito.C.caracteres, escrito.E.resultado], ["texto", null, null, 28, "respuesta"]);
  assert.ok(!JSON.stringify(escrito).includes("privad"), "lo escrito no se guarda ni con el modo encendido");

  const tablet = escucha.estado({ rol: "panel" });
  assert.equal(tablet.turnos[2].B.texto, "Enciende la luz del pasillo.", "la tablet ve el texto de sus propios turnos");
  assert.ok(!JSON.stringify(tablet).includes("qué tengo mañana"), "la tablet no ve lo dicho desde el celular");

  // Vence solo a los 30 minutos y borra el texto de todo lo guardado
  t.mock.timers.tick(escucha.MODO_MINUTOS * 60_000 + 1);
  const despues = escucha.estado({ rol: "admin" });
  assert.equal(despues.modo.activo, false);
  assert.ok(!/pasillo|mañana|Listo/.test(JSON.stringify(despues)), "al vencer no queda texto");
  assert.equal(despues.turnos.length, 3, "los datos sin contenido siguen ahí");

  // Apagarlo a mano hace lo mismo
  escucha.fijarModo(true);
  const otro = escucha.abrir({ rol: "panel", A: {} });
  escucha.anotarB(otro, { text: "apaga todo", tramos: [{}] });
  assert.equal(escucha.estado({ rol: "admin" }).turnos[0].B.texto, "apaga todo");
  escucha.fijarModo(false);
  assert.ok(!JSON.stringify(escucha.estado({ rol: "admin" })).includes("apaga todo"));
  escucha.borrar();
  assert.equal(escucha.estado({ rol: "admin" }).turnos.length, 0);
});

test("registro por etapas: guarda los fallos del motor y de la IA, y no pasa de 40 turnos", () => {
  limpio();
  const a = escucha.abrir({ rol: "panel", A: { bytes: 10 } });
  escucha.anotarB(a, { error: "limite" });
  const b = escucha.abrir({ rol: "panel", A: { bytes: 10 } });
  escucha.anotarB(b, { text: "", motivo: "sin voz", tramos: [{ descartado: "sin voz" }] });
  const c = escucha.abrir({ rol: "panel", A: { bytes: 10 } });
  escucha.anotarB(c, { text: "pon música", tramos: [{}] });
  escucha.anotarChat(c, { rol: "panel", texto: "pon música", ms: 50, error: true });
  // Un número de turno repetido o inventado no pisa nada: abre otro
  const repetido = escucha.anotarChat(c, { rol: "panel", texto: "otra cosa", ms: 5 });
  assert.notEqual(repetido, c);
  escucha.anotarChat("no-existe", { rol: "panel", texto: "x" });
  const t = escucha.estado({ rol: "admin" }).turnos;
  assert.deepEqual(t.map((x) => x.origen), ["texto", "texto", "voz", "voz", "voz"]);
  assert.deepEqual([t[4].B.error, t[3].B.motivo, t[3].B.descartados, t[2].E.resultado], ["limite", "sin voz", 1, "error"]);
  for (let i = 0; i < 60; i++) escucha.abrir({ rol: "panel", A: {} });
  assert.equal(escucha.estado({ rol: "admin" }).turnos.length, 40);
});

test("prueba guiada: compara palabra por palabra sin contar tildes, mayúsculas ni signos", () => {
  const frase = "¿Cómo va a estar el clima mañana por la tarde?";
  assert.deepEqual((({ palabras, aciertos, sobrantes, exacta }) => [palabras, aciertos, sobrantes, exacta])(escucha.comparar(frase, "como va a estar el clima mañana por la tarde")), [10, 10, 0, true]);
  const mal = escucha.comparar("Enciende la luz del pasillo", "Enciende la luz de la sala");
  assert.deepEqual([mal.palabras, mal.aciertos, mal.exacta], [5, 3, false]);
  assert.deepEqual(mal.marcas.filter((m) => !m.ok).map((m) => m.palabra), ["del", "pasillo"]);
  const corta = escucha.comparar("Agrega leche, huevos y pan a la lista de mercado", "Agrega leche a la lista");
  assert.deepEqual([corta.palabras, corta.aciertos], [10, 5]);
  assert.deepEqual(corta.marcas.filter((m) => !m.ok).map((m) => [m.palabra, m.oyo]), [["huevos", ""], ["y", ""], ["pan", ""], ["de", ""], ["mercado", ""]]);
  const demas = escucha.comparar("Apaga todas las luces", "Jarvis apaga todas las luces de la casa");
  assert.deepEqual([demas.aciertos, demas.sobrantes, demas.exacta], [4, 4, false]);
  assert.equal(escucha.comparar("Pon dos minutos", "pon 2 minutos").exacta, true, "un número dicho y el mismo en cifras cuentan igual");
  assert.deepEqual((({ palabras, aciertos, exacta }) => [palabras, aciertos, exacta])(escucha.comparar("Qué hora es", "")), [3, 0, false]);
  assert.equal(escucha.comparar("", "algo").exacta, false);
});

test("rutas: la transcripción devuelve el turno, el diagnóstico exige clave y el texto solo sale con el modo que enciende la clave principal", async (t) => {
  limpio();
  const puerto = 3960 + Math.floor(Math.random() * 30);
  const servidor = spawn(process.execPath, ["server/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(puerto), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-escucha-e2e-")), PANEL_PASSWORD: "clave-de-la-tablet", HA_URL: "", HA_TOKEN: "", ANTHROPIC_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let salida = "";
  servidor.stdout.on("data", (d) => { salida += d; });
  servidor.stderr.on("data", (d) => { salida += d; });
  t.after(() => servidor.kill());
  const limite = Date.now() + 10_000;
  while (!/escuchando/.test(salida)) { assert.ok(Date.now() < limite, "el servidor no arrancó: " + salida); await new Promise((r) => setTimeout(r, 100)); }
  const base = `http://127.0.0.1:${puerto}`;
  const tablet = { Authorization: "Bearer clave-de-la-tablet" }, principal = { Authorization: "Bearer clave-principal-de-prueba" };
  const json = async (r) => ({ estado: r.status, ...(await r.json().catch(() => ({}))) });
  const audio = (ruta, cabeceras, extra = {}) => fetch(base + ruta, { method: "POST", headers: { ...cabeceras, "Content-Type": "audio/webm", ...extra }, body: AUDIO }).then(json);
  const ver = (cabeceras) => fetch(base + "/api/escucha", { headers: cabeceras }).then(json);

  for (const [metodo, ruta] of [["GET", "/api/escucha"], ["POST", "/api/escucha/modo"], ["POST", "/api/escucha/borrar"], ["POST", "/api/escucha/probar"]]) {
    assert.equal((await fetch(base + ruta, { method: metodo })).status, 401, `${ruta} exige clave`);
  }

  // Una frase normal desde la tablet: responde como antes (text) y ahora también el turno y la seguridad
  const captura = JSON.stringify({ nivel: -31.9, ruido: -74.5, vozMs: 1980, corte: "silencio", arranqueMs: 86, hz: 48000, canales: 1, filtros: { eco: true, ruido: true, ganancia: true } });
  const r = await audio("/api/transcribe", tablet, { "X-Captura": captura });
  assert.deepEqual([r.estado, r.text, r.seguridad], [200, "Enciende la luz del pasillo.", -0.21]);
  assert.match(r.turno, /^[0-9a-f]{12}$/);

  let e = await ver(tablet);
  assert.deepEqual([e.estado, e.rol, e.modo.activo, e.motor.servicio, e.motor.modelo, e.motor.idioma], [200, "panel", false, "groq", "whisper-large-v3", "es"]);
  assert.deepEqual([e.turnos[0].id, e.turnos[0].A.bytes, e.turnos[0].A.nivel, e.turnos[0].A.corte, e.turnos[0].A.filtros.ruido, e.turnos[0].B.seguridad], [r.turno, AUDIO.length, -31.9, "silencio", true, -0.21]);
  assert.ok(!/pasillo/i.test(JSON.stringify(e)), "sin el modo, ni la tablet ni nadie recibe el texto");

  // La tablet no puede encender el modo ni borrar el registro; la clave principal sí
  for (const ruta of ["/api/escucha/modo", "/api/escucha/borrar"]) {
    assert.equal((await fetch(base + ruta, { method: "POST", headers: { ...tablet, "Content-Type": "application/json" }, body: JSON.stringify({ activo: true }) })).status, 403);
  }
  const modo = await fetch(base + "/api/escucha/modo", { method: "POST", headers: { ...principal, "Content-Type": "application/json" }, body: JSON.stringify({ activo: true }) }).then(json);
  assert.deepEqual([modo.estado, modo.modo.activo, modo.modo.minutos], [200, true, 30]);

  // Con el modo encendido, el turno siguiente guarda su texto; el anterior no lo recupera
  const r2 = await audio("/api/transcribe", tablet);
  // La IA no está configurada en esta prueba: la etapa E queda como error, enlazada al mismo turno
  const chat = await fetch(base + "/api/chat", { method: "POST", headers: { ...tablet, "Content-Type": "application/json" }, body: JSON.stringify({ message: r2.text, sessionId: "s1", turno: r2.turno }) });
  assert.equal(chat.status, 500);
  e = await ver(tablet);
  assert.deepEqual(e.turnos.map((x) => x.id), [r2.turno, r.turno]);
  assert.deepEqual([e.turnos[0].B.texto, e.turnos[0].C.texto, e.turnos[0].E.resultado, e.turnos[1].B.texto], ["Enciende la luz del pasillo.", "Enciende la luz del pasillo.", "error", undefined]);

  // Prueba guiada: compara con la frase pedida y puede ir sin contexto. Si el motor oyó otra cosa, lo marca.
  falsa.pedidos.length = 0;
  const bien = await audio("/api/escucha/probar?esperado=" + encodeURIComponent("Enciende la luz del pasillo"), tablet, { "X-Captura": captura });
  assert.deepEqual([bien.estado, bien.texto, bien.contexto, bien.comparacion.aciertos, bien.comparacion.palabras, bien.comparacion.exacta, bien.modelo], [200, "Enciende la luz del pasillo.", true, 5, 5, true, "whisper-large-v3"]);
  const sin = await audio("/api/escucha/probar?contexto=0&esperado=" + encodeURIComponent("Apaga la luz de la sala"), tablet);
  assert.deepEqual([sin.contexto, sin.comparacion.aciertos, sin.comparacion.palabras, sin.comparacion.exacta], [false, 2, 6, false]);
  assert.deepEqual(falsa.pedidos.map((p) => p.contexto != null), [true, false]);
  const libre = await audio("/api/escucha/probar", tablet);
  assert.equal(libre.comparacion, null, "sin frase pedida no hay comparación");
  e = await ver(principal);
  assert.deepEqual(e.turnos.slice(0, 3).map((x) => x.origen), ["prueba", "prueba", "prueba"]);
  assert.equal(e.turnos[2].A.nivel, -31.9);

  // Si el servicio llegó a su límite, la prueba lo dice con su motivo; la escucha normal conserva su respuesta de error
  falsa.opciones.limite = ["whisper-large-v3"];
  const tope = await audio("/api/escucha/probar", tablet);
  assert.deepEqual([tope.estado, tope.motivo], [429, "limite"]);
  const normal = await audio("/api/transcribe", tablet);
  assert.deepEqual([normal.estado, normal.motivo], [500, "limite"]);
  assert.match(normal.error, /Rate limit/);
  falsa.opciones.limite = [];
  assert.equal((await audio("/api/escucha/probar", tablet, { "Content-Type": "audio/webm" })).estado, 200);
  assert.equal((await fetch(base + "/api/escucha/probar", { method: "POST", headers: { ...tablet, "Content-Type": "audio/webm" } })).status, 400, "sin audio no hay prueba");

  // Apagar el modo borra el texto; borrar el registro lo deja vacío
  await fetch(base + "/api/escucha/modo", { method: "POST", headers: { ...principal, "Content-Type": "application/json" }, body: JSON.stringify({ activo: false }) });
  e = await ver(principal);
  assert.equal(e.modo.activo, false);
  assert.ok(!/pasillo/i.test(JSON.stringify(e)), "al apagar el modo no queda texto");
  assert.equal((await fetch(base + "/api/escucha/borrar", { method: "POST", headers: principal })).status, 200);
  assert.equal((await ver(principal)).turnos.length, 0);

  assert.ok(!/pasillo/i.test(salida), "el registro del servidor no escribió lo que se dijo:\n" + salida);
  assert.match(salida, /\[voz\] whisper-large-v3 0KB 2\.4s \d+ms → 28 caracteres, seguridad -0\.21/);
});

// ---------- lo que corre en la pantalla ----------
const raiz = path.resolve(import.meta.dirname, "..");
const leer = (ruta) => fs.readFileSync(path.join(raiz, ruta), "utf8");

test("las dos pantallas tienen la sección «Diagnóstico de escucha» y cargan su ventana antes que el panel", () => {
  for (const pagina of ["public/centro/index.html", "public/panel.html"]) {
    const html = leer(pagina);
    assert.ok(html.indexOf('src="/centro/escucha.js"') > 0 && html.indexOf('src="/centro/escucha.js"') < html.indexOf('src="/panel.js"'), `${pagina}: escucha.js va antes de panel.js`);
    assert.ok(html.includes('href="/centro/escucha.css"'), `${pagina}: carga los estilos del diagnóstico`);
    assert.match(html, /<h3 id="escuchaTitulo">Diagnóstico de escucha<\/h3>/, `${pagina}: la sección se llama como se pidió`);
    assert.ok(html.includes('id="btnEscucha"'), `${pagina}: falta #btnEscucha`);
  }
  // La pantalla no habla con el servicio de transcripción ni nombra su clave: solo con el servidor de Jarvis
  const codigo = leer("public/centro/escucha.js") + leer("public/panel.js");
  assert.doesNotMatch(codigo, /api\.groq\.com|api\.openai\.com|OPENAI_API_KEY|STT_URL/);
  // Y no guarda las pruebas en el aparato: viven en la página y se pierden al recargarla
  assert.doesNotMatch(leer("public/centro/escucha.js"), /localStorage|sessionStorage|indexedDB/);
});

test("las frases de prueba no llevan números ni la palabra de activación, y cada una coincide consigo misma", () => {
  const window = {};
  vm.runInNewContext(leer("public/centro/escucha.js"), { window });
  const frases = Array.from(window.JarvisEscucha.FRASES);
  assert.equal(frases.length, 10);
  for (const f of frases) {
    assert.doesNotMatch(f, /\d|jarvis/i, f);
    const c = escucha.comparar(f, f.replace(/[¿?,]/g, "").toLowerCase() + ".");
    assert.ok(c.exacta && c.palabras >= 4, `«${f}» debe poder acertarse entera`);
  }
});

test("la pantalla mide la grabación por el mismo camino de siempre y manda solo números", () => {
  const panel = leer("public/panel.js");
  // La escucha normal sigue pidiendo los tres filtros del aparato: los otros perfiles son solo del diagnóstico
  assert.match(panel, /todos: \{ echoCancellation: true, noiseSuppression: true, autoGainControl: true \}/);
  assert.match(panel, /async function abrirMicrofono\(perfil = "todos"\)/);
  // Los tiempos de la escucha no cambiaron: 1,8 s de silencio, 7 s sin voz (6 en seguimiento), tope de 45 s
  assert.match(panel, /now - lastVoice > 1800\) return stopRecording\("silencio"\)/);
  assert.match(panel, /now - started > \(followUp \? 6000 : 7000\)/);
  assert.match(panel, /now - started > 45000\) stopRecording\("tope"\)/);
  // Lo que viaja con el audio pasa por el filtro del servidor: una medida como la de la pantalla queda intacta
  const medida = { nivel: -24.8, pico: -4.6, ruido: -80.7, vozMs: 1950, duraMs: 4852, colaMs: 1849, arranqueMs: 62, corte: "silencio", seguimiento: false, hz: 48000, canales: 1, filtros: { eco: true, ruido: true, ganancia: true } };
  assert.deepEqual(escucha.leerCaptura(JSON.stringify(medida)), medida);
});
