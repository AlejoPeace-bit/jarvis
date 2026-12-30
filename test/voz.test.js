// La voz natural de Jarvis: catálogo, orden de las voces, síntesis con cada servicio, memoria, tope y rutas.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import vm from "node:vm";
import { vozFalsa, CLAVE } from "./ayudas/voz-falsa.js";

const falsa = await vozFalsa();
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-voz-"));
process.env.JARVIS_PASSWORD = "clave-principal-de-prueba";
process.env.WEB_SEARCH = "off";
Object.assign(process.env, {
  AZURE_SPEECH_KEY: CLAVE, AZURE_SPEECH_REGION: "East US", AZURE_SPEECH_URL: falsa.url,
  GOOGLE_TTS_KEY: CLAVE, GOOGLE_TTS_URL: falsa.url,
  ELEVENLABS_API_KEY: CLAVE, ELEVENLABS_URL: falsa.url,
  VOZ_LIMITE_DIARIO: "2000",
});

const { voz, puntaje, MUESTRA } = await import("../server/voz.js");
const { config } = await import("../server/config.js");
test.after(() => falsa.cerrar());

const solo = (...servicios) => {
  config.voz.azureKey = servicios.includes("azure") ? CLAVE : "";
  config.voz.googleKey = servicios.includes("google") ? CLAVE : "";
  config.voz.elevenKey = servicios.includes("elevenlabs") ? CLAVE : "";
  voz.reiniciar(); falsa.pedidos.length = 0;
};

test("sin ningún servicio configurado no hay voz natural y lo dice con claridad", async () => {
  solo();
  assert.equal(voz.disponible(), false);
  const e = await voz.estado();
  assert.equal(e.activa, false);
  assert.deepEqual(e.voces, []);
  assert.deepEqual(e.servicios.map((s) => s.activo), [false, false, false]);
  await assert.rejects(voz.sintetizar("hola"), (err) => err.motivo === "sin_servicio" && err.estado === 503);
  assert.equal(falsa.pedidos.length, 0, "sin clave no se llama a nadie");
});

test("la región de Azure se escribe como venga y se usa bien", () => {
  assert.equal(config.voz.azureRegion, "eastus");
});

test("el orden de las voces: colombiana de calidad primero, y nunca una floja solo por ser latina", () => {
  const v = (calidad, idioma) => ({ calidad, idioma, nativa: true });
  assert.ok(puntaje(v(2, "es-CO")) > puntaje(v(3, "es-US")), "una colombiana de calidad va antes que una muy natural de otro país");
  assert.ok(puntaje(v(3, "es-CO")) > puntaje(v(2, "es-CO")));
  assert.ok(puntaje(v(3, "es-ES")) > puntaje(v(1, "es-CO")), "una voz floja no gana por ser colombiana");
  assert.ok(puntaje(v(3, "es-ES")) > puntaje(v(1, "es-MX")), "ni por ser latina");
  assert.ok(puntaje(v(3, "es-MX")) > puntaje(v(3, "es-ES")), "a igual calidad, gana el acento más cercano");
  assert.ok(puntaje(v(3, "es-ES")) > puntaje(v(2, "es-MX")), "entre no colombianas manda la calidad");
});

test("Azure: solo voces masculinas en español, con la colombiana primero, y pide el audio como se documenta", async () => {
  solo("azure");
  const e = await voz.estado();
  assert.deepEqual(e.voces.map((v) => v.id), [
    "azure:es-CO-GonzaloNeural", "azure:en-US-AndrewMultilingualNeural", "azure:es-ES-Tristan:DragonHDLatestNeural", "azure:es-MX-JorgeNeural", "azure:es-ES-AlvaroNeural",
  ]);
  assert.equal(e.recomendada, "azure:es-CO-GonzaloNeural");
  const [gonzalo, andrew] = e.voces;
  assert.deepEqual([gonzalo.nombre, gonzalo.pais, gonzalo.etiqueta, gonzalo.controles], ["Gonzalo", "Colombia", "Natural", ["velocidad", "tono"]]);
  assert.deepEqual([andrew.nombre, andrew.idioma, andrew.etiqueta], ["Andrew", "es-MX", "Muy natural"]);
  assert.ok(!("clave" in gonzalo), "a la pantalla no viaja nada interno del servicio");

  const { audio, voz: usada } = await voz.sintetizar('Son las 3 & "media" <ya>.', { ajustes: { velocidad: 1.1, tono: -5 } });
  assert.equal(usada, "azure:es-CO-GonzaloNeural");
  assert.equal(audio.toString(), 'MP3:es-CO-GonzaloNeural:Son las 3 & "media" <ya>.');
  const p = falsa.hablados("azure")[0];
  assert.match(p.ssml, /<speak version='1\.0'[^>]*xml:lang='es-CO'><voice name='es-CO-GonzaloNeural'><prosody rate='\+10%' pitch='-5%'>Son las 3 &amp; &quot;media&quot; &lt;ya&gt;\.<\/prosody><\/voice><\/speak>/);
  assert.deepEqual([p.formato, p.tipo, p.agente], ["audio-24khz-96kbitrate-mono-mp3", "application/ssml+xml", "jarvis-casa"]);

  // Una voz multilingüe habla español con el acento pedido, y un estilo solo se usa si la voz lo tiene
  await voz.sintetizar("Hola.", { voz: "azure:en-US-AndrewMultilingualNeural" });
  assert.match(falsa.hablados("azure")[1].ssml, /<voice name='en-US-AndrewMultilingualNeural'><lang xml:lang='es-MX'>Hola\.<\/lang><\/voice>/);
  await voz.sintetizar("Hola.", { voz: "azure:es-MX-JorgeNeural", ajustes: { estilo: "chat" } });
  assert.match(falsa.hablados("azure")[2].ssml, /<mstts:express-as style='chat'>Hola\.<\/mstts:express-as>/);
  await voz.sintetizar("Hola.", { voz: "azure:es-CO-GonzaloNeural", ajustes: { estilo: "chat" } });
  assert.doesNotMatch(falsa.hablados("azure")[3].ssml, /express-as/);
});

test("Azure: si una voz rechaza los ajustes, se reintenta con el texto solo en vez de quedarse muda", async () => {
  solo("azure");
  falsa.opciones.sinAjustes = true;
  try {
    const { audio } = await voz.sintetizar("Listo.", { ajustes: { velocidad: 1.2 } });
    assert.equal(audio.toString(), "MP3:es-CO-GonzaloNeural:Listo.");
    assert.equal(falsa.hablados("azure").length, 2);
    assert.doesNotMatch(falsa.hablados("azure")[1].ssml, /prosody/);
  } finally { falsa.opciones.sinAjustes = false; }
});

test("Google: solo las voces masculinas de calidad y la petición documentada", async () => {
  solo("google");
  const e = await voz.estado();
  assert.deepEqual(e.voces.map((v) => v.id), [
    "google:es-US-Chirp3-HD-Algieba", "google:es-US-Chirp3-HD-Charon", "google:es-US-Chirp3-HD-Puck", "google:es-ES-Chirp3-HD-Charon", "google:es-US-Neural2-B",
  ]);
  assert.deepEqual([e.voces[0].nombre, e.voces[0].pais, e.voces[0].etiqueta, e.voces[0].controles], ["Algieba", "Estados Unidos", "Muy natural", ["velocidad"]]);
  await voz.sintetizar("Hace veintiocho grados.", { ajustes: { velocidad: 0.9, tono: 10 } });
  assert.deepEqual(falsa.hablados("google")[0].cuerpo, {
    input: { text: "Hace veintiocho grados." },
    voice: { languageCode: "es-US", name: "es-US-Chirp3-HD-Algieba" },
    audioConfig: { audioEncoding: "MP3", speakingRate: 0.9 }, // esta voz no admite tono: no se envía
  });
});

test("ElevenLabs: voces masculinas aptas para español, acento por sus etiquetas, y cambia de modelo si se lo rechazan", async () => {
  solo("elevenlabs");
  const e = await voz.estado();
  assert.deepEqual(e.voces.map((v) => [v.id, v.nombre, v.idioma]), [["elevenlabs:v-col", "Andrés", "es-CO"], ["elevenlabs:v-mx", "Diego", "es-MX"]]);
  falsa.opciones.modelosEleven = ["eleven_flash_v2_5"];
  try {
    const { audio } = await voz.sintetizar("Buenas noches.", { ajustes: { velocidad: 1.3, estabilidad: 0.6 } });
    assert.equal(audio.toString(), "MP3:v-col:Buenas noches.");
    const [uno, dos] = falsa.hablados("elevenlabs");
    assert.equal(uno.cuerpo.model_id, "eleven_v4_turbo");
    assert.deepEqual(dos.cuerpo, { text: "Buenas noches.", model_id: "eleven_flash_v2_5", language_code: "es", voice_settings: { speed: 1.2, stability: 0.6 } });
    assert.equal(dos.formato, "mp3_44100_128");
    // Ya sabe cuál modelo sirve: la siguiente frase no pierde tiempo probando el otro
    await voz.sintetizar("Hasta mañana.");
    assert.equal(falsa.hablados("elevenlabs").length, 3);
  } finally { falsa.opciones.modelosEleven = ["eleven_v4_turbo", "eleven_flash_v2_5", "eleven_multilingual_v2"]; }
});

test("con varios servicios, la lista junta todas las voces y arriba queda la colombiana más natural", async () => {
  solo("azure", "google", "elevenlabs");
  const e = await voz.estado();
  assert.deepEqual(e.voces.slice(0, 3).map((v) => v.id), ["elevenlabs:v-col", "azure:es-CO-GonzaloNeural", "google:es-US-Chirp3-HD-Algieba"]);
  assert.equal(e.voces.length, 12);
  assert.equal(e.muestra, MUESTRA);
});

test("lo ya generado no se paga dos veces, ni cuando dos pantallas piden lo mismo a la vez", async () => {
  solo("azure");
  const [a, b] = await Promise.all([voz.sintetizar(MUESTRA), voz.sintetizar(MUESTRA)]);
  await voz.sintetizar(MUESTRA);
  assert.equal(a.audio.toString(), b.audio.toString());
  assert.equal(falsa.hablados("azure").length, 1);
  await voz.sintetizar(MUESTRA, { ajustes: { velocidad: 1.1 } });
  assert.equal(falsa.hablados("azure").length, 2, "otro ajuste es otro audio");
});

test("el tope diario corta la voz natural antes de que se vuelva una cuenta", async () => {
  solo("azure");
  await voz.sintetizar("a".repeat(600));
  await voz.sintetizar("b".repeat(600));
  await voz.sintetizar("c".repeat(600));
  await assert.rejects(voz.sintetizar("d".repeat(600)), (err) => err.motivo === "tope" && err.estado === 429);
  assert.equal(falsa.hablados("azure").length, 3);
  assert.deepEqual((await voz.estado()).uso, { hoy: 1800, tope: 2000 });
  await assert.rejects(voz.sintetizar("e".repeat(701)), (err) => err.motivo === "texto");
});

test("la voz elegida se guarda en el disco, se recupera al reiniciar y no acepta voces inventadas", async () => {
  solo("azure", "google");
  await assert.rejects(voz.guardar({ voz: "azure:no-existe" }), (err) => err.motivo === "voz" && err.estado === 400);
  const e = await voz.guardar({ voz: "google:es-US-Chirp3-HD-Charon", ajustes: { velocidad: 9, tono: -90, estilo: 5, estabilidad: 0.4 } });
  assert.equal(e.elegida, "google:es-US-Chirp3-HD-Charon");
  assert.deepEqual(e.ajustes, { velocidad: 1.3, tono: -20, estilo: "", estabilidad: 0.4, expresividad: null }, "los ajustes se acotan a lo que tiene sentido");
  voz.reiniciar(); falsa.pedidos.length = 0; // como si el servidor se reiniciara
  assert.equal((await voz.estado()).elegida, "google:es-US-Chirp3-HD-Charon");
  await voz.sintetizar("Hola.");
  assert.equal(falsa.hablados("google")[0].cuerpo.voice.name, "es-US-Chirp3-HD-Charon");
  assert.equal(falsa.hablados("google")[0].cuerpo.audioConfig.speakingRate, 1.3);
  // Si el servicio de esa voz se desconecta, Jarvis no se queda mudo: usa la recomendada de lo que haya
  solo("azure");
  assert.equal((await voz.estado()).elegida, "");
  assert.equal((await voz.sintetizar("Hola.")).voz, "azure:es-CO-GonzaloNeural");
});

test("si un servicio se cae o rechaza la clave, se dice cuál fue y por qué", async () => {
  solo("azure");
  config.voz.azureKey = "clave-equivocada";
  let e = await voz.estado();
  assert.equal(e.activa, false);
  assert.equal(e.servicios[0].error, "Azure rechazó la clave.");
  await assert.rejects(voz.sintetizar("hola"), (err) => err.motivo === "servicio");
  solo("azure");
  await voz.estado();
  falsa.opciones.caida = true;
  try {
    await assert.rejects(voz.sintetizar("hola"), (err) => /Azure respondió con un error \(503\)/.test(err.message) && err.motivo === "servicio");
  } finally { falsa.opciones.caida = false; }
});

test("rutas: piden clave, entregan el catálogo y el audio, y los errores llegan con su motivo", async (t) => {
  const puerto = 3900 + Math.floor(Math.random() * 60);
  const servidor = spawn(process.execPath, ["server/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(puerto), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-voz-e2e-")), PANEL_PASSWORD: "clave-de-la-tablet", ELEVENLABS_API_KEY: "", GOOGLE_TTS_KEY: "", VOZ_LIMITE_DIARIO: "", HA_URL: "", HA_TOKEN: "", ANTHROPIC_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let salida = "";
  servidor.stdout.on("data", (d) => { salida += d; });
  servidor.stderr.on("data", (d) => { salida += d; });
  t.after(() => servidor.kill());
  const limite = Date.now() + 10_000;
  while (!/escuchando/.test(salida)) { assert.ok(Date.now() < limite, "el servidor no arrancó: " + salida); await new Promise((r) => setTimeout(r, 100)); }
  const base = `http://127.0.0.1:${puerto}`;
  const tablet = { Authorization: "Bearer clave-de-la-tablet", "Content-Type": "application/json" };

  for (const [metodo, ruta] of [["GET", "/api/voz"], ["POST", "/api/voz/hablar"], ["POST", "/api/voz/ajustes"]]) {
    assert.equal((await fetch(base + ruta, { method: metodo })).status, 401, `${ruta} exige clave`);
  }
  const estado = await (await fetch(base + "/api/voz", { headers: tablet })).json();
  assert.equal(estado.recomendada, "azure:es-CO-GonzaloNeural");
  assert.ok(!JSON.stringify(estado).includes(CLAVE), "la clave del servicio nunca sale del servidor");

  const res = await fetch(base + "/api/voz/hablar", { method: "POST", headers: tablet, body: JSON.stringify({ texto: "Buenas noches." }) });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "audio/mpeg");
  assert.equal(res.headers.get("x-voz"), "azure:es-CO-GonzaloNeural");
  assert.equal(Buffer.from(await res.arrayBuffer()).toString(), "MP3:es-CO-GonzaloNeural:Buenas noches.");

  const vacio = await fetch(base + "/api/voz/hablar", { method: "POST", headers: tablet, body: JSON.stringify({ texto: "  " }) });
  assert.equal(vacio.status, 400);
  assert.equal((await vacio.json()).motivo, "texto");

  const guardada = await fetch(base + "/api/voz/ajustes", { method: "POST", headers: tablet, body: JSON.stringify({ voz: "azure:es-MX-JorgeNeural", ajustes: { velocidad: 1.05, estilo: "chat" } }) });
  assert.equal((await guardada.json()).elegida, "azure:es-MX-JorgeNeural");
  const otra = await fetch(base + "/api/voz/hablar", { method: "POST", headers: tablet, body: JSON.stringify({ texto: "Hola." }) });
  assert.equal(otra.headers.get("x-voz"), "azure:es-MX-JorgeNeural");
  const salud = await (await fetch(base + "/api/health", { headers: tablet })).json();
  assert.deepEqual(salud.vozNatural, ["Azure"]);
});

// ---------- lo que corre en la pantalla ----------
const raiz = path.resolve(import.meta.dirname, "..");
const leer = (ruta) => fs.readFileSync(path.join(raiz, ruta), "utf8");
const pantalla = (() => { const window = {}; vm.runInNewContext(leer("public/centro/voz.js"), { window, Intl }); return window.JarvisVoz; })();

test("el texto se parte en frases sin cortar cifras ni abreviaturas, y no se pierde nada", () => {
  const { limpiar } = pantalla.texto;
  const enFrases = (t) => Array.from(pantalla.texto.enFrases(t)); // la lista viene de otro contexto de ejecución
  assert.deepEqual(enFrases("El dólar cerró en 3.950 pesos. Subió doce pesos frente a ayer. Mañana abre a las 8 a. m. en Bogotá."),
    ["El dólar cerró en 3.950 pesos.", "Subió doce pesos frente a ayer.", "Mañana abre a las 8 a. m. en Bogotá."]);
  assert.deepEqual(enFrases("El Sr. Pérez llega hoy. ¿Lo agendo? ¡Listo! Queda para las tres…"), ["El Sr. Pérez llega hoy.", "¿Lo agendo?", "¡Listo!", "Queda para las tres…"]);
  assert.equal(limpiar("**Hoy** hace `28` grados ☀️. Mira https://ejemplo.com/clima?x=1 y   listo."), "Hoy hace 28 grados. Mira un enlace y listo.");
  assert.deepEqual(enFrases(""), []);
});

test("los trozos de la voz natural: el primero corto, los demás agrupados, ninguno pasa del máximo del servidor", () => {
  const { enFrases } = pantalla.texto;
  const enTrozos = (...a) => Array.from(pantalla.texto.enTrozos(...a));
  const texto = "Hoy hace veintiocho grados en la ciudad. En la tarde puede llover un poco, así que lleva paraguas si vas a salir. El dólar cerró en 3.950 pesos y subió doce pesos frente a ayer. Mañana amanece despejado y con poco viento. Tienes una cita a las ocho de la mañana y después la tarde libre. En la casa quedó encendida la luz del pasillo desde hace dos horas.";
  const trozos = enTrozos(enFrases(texto));
  assert.equal(trozos.join(" "), texto, "no se pierde ni se repite nada");
  assert.equal(trozos[0], "Hoy hace veintiocho grados en la ciudad.");
  assert.ok(trozos.length >= 2 && trozos.slice(1).every((t) => t.length <= 260 && /[.?!…]$/.test(t)), "cada trozo termina en frase completa");
  // Dos frases cortas al comienzo van juntas: una sola palabra suelta sonaría cortada
  assert.equal(enTrozos(enFrases("Claro. Son las tres y diez. Te aviso cuando sea la hora de salir para la cita, con tiempo de sobra para llegar."))[0], "Claro. Son las tres y diez.");
  // Una muestra de Ajustes va en una sola petición
  assert.equal(enTrozos(enFrases(MUESTRA), 260).length, 1);
  // Una frase interminable se parte en comas o espacios, por debajo del máximo que acepta el servidor
  const eterna = Array.from({ length: 160 }, (_, i) => `palabra${i}`).join(", ") + ".";
  const partes = enTrozos(enFrases(eterna));
  assert.ok(partes.length >= 3 && partes.every((t) => t.length <= 700), partes.map((t) => t.length).join());
  assert.equal(partes.join(" "), eterna);
});

test("las dos pantallas cargan la voz antes que el panel y tienen la sección «Identidad de voz Jarvis»", () => {
  for (const pagina of ["public/centro/index.html", "public/panel.html"]) {
    const html = leer(pagina);
    assert.ok(html.indexOf('src="/centro/voz.js"') > 0 && html.indexOf('src="/centro/voz.js"') < html.indexOf('src="/panel.js"'), `${pagina}: voz.js va antes de panel.js`);
    assert.ok(html.includes('href="/centro/voz.css"'), `${pagina}: carga los estilos de la voz`);
    assert.match(html, /<h3 id="vozTitulo">Identidad de voz Jarvis<\/h3>/, `${pagina}: la sección se llama como se pidió`);
    for (const id of ["vozResumen", "btnVozIdentidad"]) assert.ok(html.includes(`id="${id}"`), `${pagina}: falta #${id}`);
  }
  // La pantalla nunca nombra las claves de los servicios: solo pide audio al servidor de Jarvis
  const codigo = leer("public/centro/voz.js") + leer("public/panel.js");
  assert.doesNotMatch(codigo, /AZURE_SPEECH|GOOGLE_TTS|ELEVENLABS_API|Ocp-Apim|xi-api-key|X-Goog-Api-Key/i);
  assert.doesNotMatch(codigo, /speech\.microsoft\.com|texttospeech\.googleapis\.com|api\.elevenlabs\.io/);
});
