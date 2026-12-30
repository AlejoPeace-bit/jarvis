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

const { voz, puntaje, MUESTRA } = await import("../server/voz/index.js");
const { azure } = await import("../server/voz/azure.js");
const { google } = await import("../server/voz/google.js");
const { elevenlabs } = await import("../server/voz/elevenlabs.js");
const { consumo } = await import("../server/voz/consumo.js");
const { sinClaves } = await import("../server/voz/comun.js");
const { baseDeDatos } = await import("../server/registro.js");
const { config } = await import("../server/config.js");
test.after(() => falsa.cerrar());

const solo = (...servicios) => {
  config.voz.azureKey = servicios.includes("azure") ? CLAVE : "";
  config.voz.googleKey = servicios.includes("google") ? CLAVE : "";
  config.voz.elevenKey = servicios.includes("elevenlabs") ? CLAVE : "";
  Object.assign(falsa.opciones, { caida: false, caidos: [], fallaAudio: {}, demoras: {}, planEleven: "creator", sinAjustes: false });
  try { fs.rmSync(path.join(config.dataDir, "voz.json")); } catch {}
  voz.reiniciar(); consumo.reiniciar(); falsa.pedidos.length = 0;
  baseDeDatos().exec("DELETE FROM acciones WHERE accion LIKE 'voz.%'");
};
const ids = (e, filtro = () => true) => e.voces.filter(filtro).map((v) => v.id);
const hombre = (v) => v.genero === "masculina";

test("sin ningún servicio configurado no hay voz natural y dice qué variable falta, sin llamar a nadie", async () => {
  solo();
  assert.equal(voz.disponible(), false);
  const e = await voz.estado();
  assert.equal(e.activa, false);
  assert.deepEqual(e.voces, []);
  assert.deepEqual(e.servicios.map((s) => [s.id, s.estado, s.faltan]), [
    ["azure", "sin_configurar", ["AZURE_SPEECH_KEY"]], // la región sí está puesta en esta prueba
    ["google", "sin_configurar", ["GOOGLE_TTS_KEY"]],
    ["elevenlabs", "sin_configurar", ["ELEVENLABS_API_KEY"]],
  ]);
  await assert.rejects(voz.sintetizar("hola"), (err) => err.motivo === "sin_servicio" && err.estado === 503);
  assert.equal(falsa.pedidos.length, 0, "sin clave no se llama a nadie");
});

test("la región de Azure se escribe como venga y se usa bien", () => {
  assert.equal(config.voz.azureRegion, "eastus");
});

test("el orden de las voces: manda la naturalidad; el acento solo desempata", () => {
  const v = (calidad, idioma, nativa = true) => ({ calidad, idioma, nativa });
  assert.ok(puntaje(v(3, "es-US")) > puntaje(v(2, "es-CO")), "una colombiana no pasa por delante de otra claramente más natural");
  assert.ok(puntaje(v(3, "es-ES")) > puntaje(v(2, "es-CO")), "ni siquiera frente a una de España");
  assert.ok(puntaje(v(3, "es-CO")) > puntaje(v(3, "es-MX")), "a igual naturalidad, primero la colombiana");
  assert.ok(puntaje(v(3, "es-MX")) > puntaje(v(3, "es-ES")), "después el resto de Latinoamérica");
  assert.ok(puntaje(v(2, "es-CO")) > puntaje(v(2, "es-MX")));
  assert.ok(puntaje(v(3, "es-MX", true)) > puntaje(v(3, "es-MX", false)), "a igualdad, una nativa antes que una multilingüe");
});

test("cada servicio es un adaptador con el mismo contrato, y todas sus voces traen los mismos datos", async () => {
  solo("azure", "google", "elevenlabs");
  for (const a of [azure, google, elevenlabs]) {
    assert.equal(typeof a.id, "string");
    assert.equal(typeof a.nombre, "string");
    assert.ok(a.variables.length && a.variables.every((n) => /^[A-Z_]+$/.test(n)), `${a.id} declara sus variables por nombre`);
    assert.deepEqual(a.faltan(), []);
    assert.ok(a.limites.dia > 0 && a.limites.mes > a.limites.dia, `${a.id} trae límites internos de fábrica`);
    for (const campo of ["gratis", "cargos", "restricciones", "fuente", "verificado"]) assert.ok(a.oficial[campo], `${a.id} dice ${campo}`);
    assert.match(a.oficial.fuente, /^https:\/\//);
    const voces = await a.voces();
    assert.ok(voces.length > 0);
    for (const v of voces) {
      assert.ok(v.id.startsWith(a.id + ":") && v.servicio === a.id && v.clave && v.nombre, v.id);
      assert.match(v.idioma, /^es(-[A-Z0-9]+)?$/i, v.id);
      assert.ok(["masculina", "femenina", "neutra"].includes(v.genero), v.id);
      assert.ok([2, 3].includes(v.calidad), v.id);
      assert.ok(v.controles.every((c) => ["velocidad", "tono", "estilo", "estabilidad", "expresividad"].includes(c)), v.id);
      assert.ok(["gratis", "creditos", "duda", "no"].includes(v.plan) && v.nota, v.id);
      assert.equal(typeof v.nativa, "boolean");
    }
    assert.equal(typeof a.sintetizar, "function");
  }
});

test("Azure: voces en español de ambos géneros, la HD marcada con su duda, y pide el audio como se documenta", async () => {
  solo("azure");
  const e = await voz.estado();
  // La recomendada encabeza la lista; después, por naturalidad. La HD es la más natural, pero no se propone
  // por defecto lo que quizá no entre en el plan gratuito.
  assert.deepEqual(ids(e), [
    "azure:es-CO-GonzaloNeural", "azure:es-ES-Tristan:DragonHDLatestNeural", "azure:es-CO-SalomeNeural",
    "azure:es-MX-JorgeNeural", "azure:en-US-AndrewMultilingualNeural", "azure:es-ES-AlvaroNeural",
  ]);
  assert.equal(e.recomendada, "azure:es-CO-GonzaloNeural");
  assert.equal(e.colombiana, "azure:es-CO-GonzaloNeural");
  assert.equal(e.principal, "azure");
  const de = (id) => e.voces.find((v) => v.id === id);
  const gonzalo = de("azure:es-CO-GonzaloNeural"), tristan = de("azure:es-ES-Tristan:DragonHDLatestNeural"), andrew = de("azure:en-US-AndrewMultilingualNeural");
  assert.deepEqual([gonzalo.nombre, gonzalo.pais, gonzalo.genero, gonzalo.etiqueta, gonzalo.controles, gonzalo.plan, gonzalo.disponible], ["Gonzalo", "Colombia", "masculina", "Natural", ["velocidad", "tono"], "gratis", true]);
  assert.deepEqual([tristan.etiqueta, tristan.controles, tristan.plan], ["Muy natural", [], "duda"], "una voz HD no ofrece velocidad ni tono, porque no los admite");
  assert.deepEqual([andrew.nombre, andrew.idioma, andrew.nativa, andrew.etiqueta], ["Andrew", "es-MX", false, "Natural"]);
  assert.equal(de("azure:es-CO-SalomeNeural").genero, "femenina");
  assert.ok(!("clave" in gonzalo), "a la pantalla no viaja nada interno del servicio");

  const { audio, voz: usada, respaldo } = await voz.sintetizar('Son las 3 & "media" <ya>.', { ajustes: { velocidad: 1.1, tono: -5 } });
  assert.equal(usada, "azure:es-CO-GonzaloNeural");
  assert.equal(respaldo, null);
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
  // A una voz HD no se le manda velocidad ni tono aunque vengan en los ajustes
  await voz.sintetizar("Hola.", { voz: "azure:es-ES-Tristan:DragonHDLatestNeural", ajustes: { velocidad: 1.2, tono: 8 } });
  assert.match(falsa.hablados("azure")[4].ssml, /<voice name='es-ES-Tristan:DragonHDLatestNeural'>Hola\.<\/voice>/);
});

test("Azure: si una voz rechaza los ajustes, se reintenta con el texto solo en vez de quedarse muda", async () => {
  solo("azure");
  falsa.opciones.sinAjustes = true;
  const { audio } = await voz.sintetizar("Listo.", { ajustes: { velocidad: 1.2 } });
  assert.equal(audio.toString(), "MP3:es-CO-GonzaloNeural:Listo.");
  assert.equal(falsa.hablados("azure").length, 2);
  assert.doesNotMatch(falsa.hablados("azure")[1].ssml, /prosody/);
});

test("Google: las voces de calidad de ambos géneros, con lo que cuesta cada tipo, y la petición documentada", async () => {
  solo("google");
  const e = await voz.estado();
  assert.deepEqual(ids(e), [
    "google:es-US-Chirp3-HD-Algieba", "google:es-US-Chirp3-HD-Charon", "google:es-US-Chirp3-HD-Kore", "google:es-US-Chirp3-HD-Puck",
    "google:es-ES-Chirp3-HD-Charon", "google:es-US-Neural2-B",
  ]);
  assert.equal(e.recomendada, "google:es-US-Chirp3-HD-Algieba");
  assert.equal(e.colombiana, "", "Google no tiene voz colombiana y no se inventa una");
  const [algieba] = e.voces;
  assert.deepEqual([algieba.nombre, algieba.pais, algieba.etiqueta, algieba.controles, algieba.plan], ["Algieba", "Estados Unidos", "Muy natural", ["velocidad"], "gratis"]);
  assert.match(algieba.nota, /1 millón de caracteres gratis al mes; después, 30 USD por millón/);
  assert.match(e.voces.at(-1).nota, /16 USD por millón/);
  await voz.sintetizar("Hace veintiocho grados.", { ajustes: { velocidad: 0.9, tono: 10 } });
  assert.deepEqual(falsa.hablados("google")[0].cuerpo, {
    input: { text: "Hace veintiocho grados." },
    voice: { languageCode: "es-US", name: "es-US-Chirp3-HD-Algieba" },
    audioConfig: { audioEncoding: "MP3", speakingRate: 0.9 }, // esta voz no admite tono: no se envía
  });
});

test("ElevenLabs: voces aptas para español, el plan que informa la cuenta y las voces que ese plan no incluye", async () => {
  solo("elevenlabs");
  let e = await voz.estado();
  assert.deepEqual(e.voces.map((v) => [v.id, v.nombre, v.idioma, v.genero]), [
    ["elevenlabs:v-col", "Andrés", "es-CO", "masculina"], ["elevenlabs:v-fem", "Lucía", "es-CO", "femenina"],
    ["elevenlabs:v-pago", "Mateo", "es-CO", "masculina"], ["elevenlabs:v-mx", "Diego", "es-MX", "masculina"],
  ]);
  assert.deepEqual(e.servicios[2].cuenta, { plan: "creator", usados: 1200, limite: 275000, renueva: 1800000000000 });
  assert.match(e.voces[2].nota, /gasta 2 veces más/);
  // Con el plan gratuito, la voz que su dueño reserva a planes de pago se ve, pero no se puede elegir ni se propone
  solo("elevenlabs");
  falsa.opciones.planEleven = "free";
  e = await voz.estado();
  const mateo = e.voces.find((v) => v.id === "elevenlabs:v-pago");
  assert.deepEqual([mateo.plan, mateo.disponible, e.voces.at(-1).id], ["no", false, "elevenlabs:v-pago"]);
  await assert.rejects(voz.guardar({ voz: "elevenlabs:v-pago" }), (err) => err.motivo === "plan");
  // Y si aun así se pide escucharla, se dice por qué no suena en vez de fallar sin explicación
  await assert.rejects(voz.sintetizar("Hola.", { voz: "elevenlabs:v-pago" }), (err) => err.motivo === "plan" && /plan de pago/.test(err.message));
});

test("ElevenLabs: cambia de modelo si se lo rechazan y recuerda cuál sirvió", async () => {
  solo("elevenlabs");
  falsa.opciones.modelosEleven = ["eleven_flash_v2_5"];
  try {
    const { audio } = await voz.sintetizar("Buenas noches.", { ajustes: { velocidad: 1.3, estabilidad: 0.6 } });
    assert.equal(audio.toString(), "MP3:v-col:Buenas noches.");
    const [uno, dos] = falsa.hablados("elevenlabs");
    assert.equal(uno.cuerpo.model_id, "eleven_v4_turbo");
    assert.deepEqual(dos.cuerpo, { text: "Buenas noches.", model_id: "eleven_flash_v2_5", language_code: "es", voice_settings: { speed: 1.2, stability: 0.6 } });
    assert.equal(dos.formato, "mp3_44100_128");
    await voz.sintetizar("Hasta mañana.");
    assert.equal(falsa.hablados("elevenlabs").length, 3, "la siguiente frase no pierde tiempo probando el modelo rechazado");
  } finally { falsa.opciones.modelosEleven = ["eleven_v4_turbo", "eleven_flash_v2_5", "eleven_multilingual_v2"]; }
});

test("la biblioteca junta las voces de todos los servicios y propone la más natural con el acento más cercano", async () => {
  solo("azure", "google", "elevenlabs");
  const e = await voz.estado();
  assert.equal(e.voces.length, 16);
  assert.deepEqual(ids(e, hombre).slice(0, 4), ["elevenlabs:v-col", "elevenlabs:v-pago", "google:es-US-Chirp3-HD-Algieba", "google:es-US-Chirp3-HD-Charon"]);
  assert.equal(e.recomendada, "elevenlabs:v-col");
  assert.deepEqual(new Set(e.voces.map((v) => v.servicio)), new Set(["azure", "google", "elevenlabs"]));
  assert.equal(e.muestra, MUESTRA);
  // Sin ElevenLabs, la recomendada es la muy natural de Google y la colombiana de Azure queda señalada para comparar de oído
  solo("azure", "google");
  const dos = await voz.estado();
  assert.equal(dos.recomendada, "google:es-US-Chirp3-HD-Algieba");
  assert.equal(dos.colombiana, "azure:es-CO-GonzaloNeural");
});

test("lo ya generado no se paga dos veces, ni cuando dos pantallas piden lo mismo a la vez, y el consumo lo refleja", async () => {
  solo("azure");
  const [a, b] = await Promise.all([voz.sintetizar(MUESTRA), voz.sintetizar(MUESTRA)]);
  await voz.sintetizar(MUESTRA);
  assert.equal(a.audio.toString(), b.audio.toString());
  assert.equal(falsa.hablados("azure").length, 1);
  await voz.sintetizar(MUESTRA, { ajustes: { velocidad: 1.1 } });
  assert.equal(falsa.hablados("azure").length, 2, "otro ajuste es otro audio");
  const c = (await voz.estado()).servicios[0].consumo;
  assert.deepEqual([c.hoy.caracteres, c.hoy.solicitudes, c.hoy.memoria, c.hoy.errores], [MUESTRA.length * 2, 2, 1, 0]);
  assert.equal(c.mes.caracteres, MUESTRA.length * 2);
  assert.ok(c.estimadoMes >= c.mes.caracteres, "el estimado del mes proyecta lo que va al mes entero");
  // Queda en la base de datos de Jarvis, no solo en memoria: sobrevive a un reinicio
  const fila = baseDeDatos().prepare("SELECT caracteres, solicitudes FROM voz_uso WHERE servicio = 'azure'").get();
  assert.deepEqual([fila.caracteres, fila.solicitudes], [MUESTRA.length * 2, 2]);
});

test("límites internos por servicio: el diario y el mensual cortan a tiempo, y solo la clave principal los cambia", async () => {
  solo("azure");
  assert.deepEqual((await voz.estado()).servicios[0].limites, { dia: 2000, mes: 450000 }, "el diario viene de VOZ_LIMITE_DIARIO; el mensual, del adaptador");
  await voz.sintetizar("a".repeat(600));
  await voz.sintetizar("b".repeat(600));
  await voz.sintetizar("c".repeat(600));
  await assert.rejects(voz.sintetizar("d".repeat(600)), (err) => err.motivo === "tope" && err.estado === 429 && /límite diario que Jarvis tiene para Azure/.test(err.message));
  assert.equal(falsa.hablados("azure").length, 3);
  assert.equal((await voz.estado()).servicios[0].consumo.hoy.caracteres, 1800);
  await assert.rejects(voz.sintetizar("e".repeat(701)), (err) => err.motivo === "texto");
  // La tablet no puede subir el límite; la clave principal sí
  await assert.rejects(voz.guardar({ limites: { azure: { dia: 9000 } } }, { rol: "panel" }), (err) => err.motivo === "permiso" && err.estado === 403);
  const e = await voz.guardar({ limites: { azure: { dia: 9000 }, google: { dia: -5, mes: "mucho" }, inventado: { dia: 1 } } }, { rol: "admin" });
  assert.deepEqual(e.servicios[0].limites, { dia: 9000, mes: 450000 });
  assert.deepEqual(e.servicios[1].limites, { dia: 2000, mes: 900000 }, "un límite mal escrito no cambia nada");
  await voz.sintetizar("d".repeat(600));
  // El mensual
  await voz.guardar({ limites: { azure: { mes: 2500 } } }, { rol: "admin" });
  await assert.rejects(voz.sintetizar("f".repeat(600)), (err) => err.motivo === "tope" && /límite mensual/.test(err.message));
  // Cero es «sin límite»
  await voz.guardar({ limites: { azure: { dia: 0, mes: 0 } } }, { rol: "admin" });
  await voz.sintetizar("f".repeat(600));
});

test("las preferencias se guardan en el disco, se recuperan al reiniciar y no aceptan voces inventadas", async () => {
  solo("azure", "google");
  await assert.rejects(voz.guardar({ voz: "azure:no-existe" }), (err) => err.motivo === "voz" && err.estado === 400);
  await assert.rejects(voz.guardar({ respaldo: "elevenlabs" }), (err) => err.motivo === "sin_servicio", "no se autoriza de respaldo un servicio sin conectar");
  let e = await voz.guardar({ voz: "google:es-US-Chirp3-HD-Charon", ajustes: { velocidad: 9, tono: -90, estilo: 5, estabilidad: 0.4 } });
  assert.equal(e.elegida, "google:es-US-Chirp3-HD-Charon");
  assert.deepEqual(e.ajustes, { velocidad: 1.3, tono: -20, estilo: "", estabilidad: 0.4, expresividad: null }, "los ajustes se acotan a lo que tiene sentido");
  e = await voz.guardar({ respaldo: "azure", limites: { google: { dia: 7000 } } });
  assert.deepEqual([e.elegida, e.respaldo.servicio, e.respaldo.voz], ["google:es-US-Chirp3-HD-Charon", "azure", "azure:es-CO-GonzaloNeural"], "guardar el respaldo no toca la voz");
  voz.reiniciar(); falsa.pedidos.length = 0; // como si el servidor se reiniciara
  e = await voz.estado();
  assert.deepEqual([e.elegida, e.principal, e.respaldo.servicio, e.servicios[1].limites.dia, e.ajustes.velocidad], ["google:es-US-Chirp3-HD-Charon", "google", "azure", 7000, 1.3]);
  await voz.sintetizar("Hola.");
  assert.equal(falsa.hablados("google")[0].cuerpo.voice.name, "es-US-Chirp3-HD-Charon");
  assert.equal(falsa.hablados("google")[0].cuerpo.audioConfig.speakingRate, 1.3);
  // Si el servicio de esa voz se desconecta, Jarvis no se queda mudo: usa la recomendada de lo que haya
  config.voz.googleKey = ""; voz.reiniciar();
  assert.equal((await voz.estado()).elegida, "");
  assert.equal((await voz.sintetizar("Hola.")).voz, "azure:es-CO-GonzaloNeural");
});

test("restaurar: vuelve a la voz recomendada; el respaldo y los límites solo los restaura la clave principal", async () => {
  solo("azure", "google");
  await voz.guardar({ voz: "azure:es-MX-JorgeNeural", ajustes: { velocidad: 1.2, estilo: "chat" }, respaldo: "google", limites: { azure: { dia: 100 } } });
  let e = await voz.guardar({ restaurar: true }, { rol: "panel" });
  assert.deepEqual([e.elegida, e.ajustes.velocidad, e.ajustes.estilo, e.respaldo.servicio, e.servicios[0].limites.dia], ["", 1, "", "google", 100]);
  await assert.rejects(voz.guardar({ restaurar: "limites" }, { rol: "panel" }), (err) => err.motivo === "permiso");
  await voz.guardar({ voz: "azure:es-MX-JorgeNeural" });
  e = await voz.guardar({ restaurar: "limites" }, { rol: "admin" });
  assert.deepEqual([e.elegida, e.respaldo.servicio, e.servicios[0].limites.dia], ["azure:es-MX-JorgeNeural", "", 2000], "restaurar los límites no toca la voz");
  e = await voz.guardar({ restaurar: "voz" }, { rol: "admin" });
  assert.equal(e.elegida, "");
  assert.equal((await voz.sintetizar("Hola.")).voz, e.recomendada);
});

test("respaldo: si el servicio principal falla, habla el alterno autorizado, una sola vez y sin repetir", async () => {
  solo("azure", "google");
  await voz.guardar({ voz: "azure:es-CO-GonzaloNeural", ajustes: { velocidad: 1.1, tono: -4 } });
  falsa.opciones.fallaAudio.azure = { estado: 503 };
  // Sin autorización no se usa otro servicio: el error llega a la pantalla, que recurre a la voz del aparato
  await assert.rejects(voz.sintetizar("Uno."), (err) => err.motivo === "servicio" && /Azure respondió con un error \(503\)/.test(err.message));
  assert.equal(falsa.hablados("google").length, 0);

  await voz.guardar({ respaldo: "google" }); // guardar también levanta la pausa de Azure
  falsa.pedidos.length = 0;
  const r = await voz.sintetizar("Dos.");
  assert.equal(r.voz, "google:es-US-Chirp3-HD-Algieba");
  assert.equal(r.audio.toString(), "MP3:es-US-Chirp3-HD-Algieba:Dos.");
  assert.deepEqual([r.respaldo.de, r.respaldo.a, r.respaldo.motivo], ["azure", "google", "servicio"]);
  assert.match(r.respaldo.mensaje, /Azure respondió con un error \(503\)\. Habló la voz de respaldo, de Google\./);
  assert.deepEqual(falsa.pedidos.map((p) => `${p.servicio}:${p.que}`), ["azure:rechazo", "google:hablar"], "un solo audio: el del respaldo");
  assert.deepEqual(falsa.hablados("google")[0].cuerpo.audioConfig, { audioEncoding: "MP3", speakingRate: 1.1 }, "al respaldo solo le llega la velocidad");

  // Azure queda en pausa: la frase siguiente va directo al respaldo, sin volver a esperar a quien acaba de fallar
  falsa.pedidos.length = 0;
  const s = await voz.sintetizar("Tres.");
  assert.equal(s.voz, "google:es-US-Chirp3-HD-Algieba");
  assert.deepEqual(falsa.pedidos.map((p) => `${p.servicio}:${p.que}`), ["google:hablar"]);
  let e = await voz.estado();
  assert.deepEqual([e.servicios[0].estado, e.servicios[1].estado], ["pausa", "listo"]);
  assert.match(e.servicios[0].pausa.mensaje, /503/);
  assert.deepEqual([e.servicios[0].consumo.hoy.errores, e.servicios[1].consumo.hoy.respaldos, e.servicios[0].consumo.hoy.caracteres], [2, 2, 0], "lo que Azure no generó no cuenta como gastado");
  assert.deepEqual(e.eventos.map((x) => `${x.tipo}:${x.servicio}`).filter((x) => /error|respaldo/.test(x)).sort(), ["error:azure", "respaldo:google"], "el fallo y el cambio de proveedor quedan en el registro, una vez");

  // Una muestra pedida a propósito nunca se sustituye: se oye esa voz o se dice por qué no
  await assert.rejects(voz.sintetizar("Cuatro.", { voz: "azure:es-CO-GonzaloNeural" }), (err) => /503/.test(err.message));
  // Cuando Azure vuelve y una prueba sale bien, retoma su lugar
  falsa.opciones.fallaAudio = {};
  assert.equal((await voz.probar("azure")).ok, true);
  assert.equal((await voz.sintetizar("Cinco.")).voz, "azure:es-CO-GonzaloNeural");

  // Si fallan los dos, el error dice qué pasó con cada uno
  falsa.opciones.caidos = ["azure", "google"];
  await assert.rejects(voz.sintetizar("Seis."), (err) => /Azure respondió con un error \(503\)\. El respaldo tampoco pudo: Google respondió con un error \(503\)/.test(err.message));
  // Y si el principal llega a su límite interno, también entra el respaldo
  solo("azure", "google");
  await voz.guardar({ voz: "azure:es-CO-GonzaloNeural", respaldo: "google", limites: { azure: { dia: 10 } } });
  const t = await voz.sintetizar("Esta frase pasa del límite.");
  assert.deepEqual([t.voz, t.respaldo.motivo], ["google:es-US-Chirp3-HD-Algieba", "tope"]);
  e = await voz.estado();
  assert.equal(e.servicios[0].consumo.hoy.errores, 0, "llegar al límite interno no es un fallo del servicio");
});

test("un servicio lento no deja a la pantalla esperando: con respaldo autorizado se le da menos tiempo", async () => {
  solo("azure", "google");
  await voz.guardar({ voz: "azure:es-CO-GonzaloNeural", respaldo: "google" });
  falsa.opciones.demoras.azure = 6000;
  const t0 = Date.now();
  const r = await voz.sintetizar("Hola.");
  assert.equal(r.voz, "google:es-US-Chirp3-HD-Algieba");
  assert.match(r.respaldo.mensaje, /Azure no respondió a tiempo/);
  assert.ok(Date.now() - t0 < 5500, `tardó ${Date.now() - t0} ms`);
});

test("los errores de cada servicio se traducen a su causa: clave, permiso, cuota, ritmo o plan", async () => {
  // Google contesta 400, no 401, cuando la clave no vale (forma comprobada contra el servicio real)
  solo("google");
  config.voz.googleKey = "clave-equivocada";
  let e = await voz.estado();
  assert.deepEqual([e.activa, e.servicios[1].estado, e.servicios[1].error], [false, "error", "Google rechazó la clave."]);
  await assert.rejects(voz.sintetizar("hola"), (err) => err.motivo === "clave");
  // Azure contesta 401 sin cuerpo (también comprobado contra el servicio real)
  solo("azure");
  config.voz.azureKey = "clave-equivocada";
  e = await voz.estado();
  assert.equal(e.servicios[0].error, "Azure rechazó la clave, o la región no es la del recurso.");
  // ElevenLabs contesta 400 con «invalid_api_key» (comprobado contra el servicio real): es un rechazo de clave,
  // no un modelo que no sirve, así que no se reintenta con otros modelos
  solo("elevenlabs");
  config.voz.elevenKey = "clave-equivocada";
  assert.equal((await voz.estado()).servicios[2].error, "ElevenLabs rechazó la clave.");
  falsa.pedidos.length = 0;
  await assert.rejects(elevenlabs.sintetizar({ clave: "v-diego" }, "hola", { velocidad: 1 }, { espera: 3000 }), (err) => err.motivo === "clave" && err.http === 400);
  assert.equal(falsa.pedidos.filter((p) => p.que === "rechazo").length, 1, "una clave rechazada no se reintenta con otro modelo");
  const prueba = await voz.probar("elevenlabs");
  assert.deepEqual(prueba.pasos.map((p) => [p.id, p.ok]), [["configuracion", true], ["conexion", true], ["clave", false]], "la prueba dice que conectó y que falló la clave");

  const casos = [
    ["azure", { estado: 403, cuerpo: { error: { code: "403", message: "Out of call volume quota. Quota will be replenished in 12 days." } } }, "limite", /agotó la cuota del plan/],
    ["azure", { estado: 429 }, "limite", /20 peticiones por minuto/],
    ["google", { estado: 403, cuerpo: { error: { message: "Cloud Text-to-Speech API has not been used in project 1 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] } } }, "permiso", /no está activada/],
    ["google", { estado: 403, cuerpo: { error: { message: "This API method requires billing to be enabled.", details: [{ reason: "BILLING_DISABLED" }] } } }, "permiso", /facturación/],
    ["google", { estado: 429, cuerpo: { error: { status: "RESOURCE_EXHAUSTED" } } }, "limite", /cuota de uso/],
    ["elevenlabs", { estado: 401, cuerpo: { detail: { status: "quota_exceeded", message: "This request exceeds your quota." } } }, "limite", /sin créditos/],
    ["elevenlabs", { estado: 401, cuerpo: { detail: { status: "missing_permissions", message: "The API key is missing the permission text_to_speech" } } }, "permiso", /no tiene permiso/],
  ];
  for (const [id, falla, motivo, mensaje] of casos) {
    solo(id);
    falsa.opciones.fallaAudio[id] = falla;
    await assert.rejects(voz.sintetizar("hola"), (err) => err.motivo === motivo && mensaje.test(err.message), `${id} ${falla.estado} → ${motivo}`);
  }
  solo("azure");
  falsa.opciones.caida = true;
  await assert.rejects(voz.sintetizar("hola"), (err) => /Azure respondió con un error \(503\)/.test(err.message) && err.motivo === "servicio");
});

test("probar un servicio: comprueba de verdad configuración, conexión, clave, voces y audio, y dice en cuál paso falló", async () => {
  solo("azure", "elevenlabs");
  const pasosDe = (r) => r.pasos.map((p) => `${p.id}:${p.ok}`);
  let r = await voz.probar("azure");
  assert.deepEqual([r.ok, r.servicio, r.voz, pasosDe(r)], [true, "azure", "azure:es-CO-GonzaloNeural", ["configuracion:true", "conexion:true", "clave:true", "voces:true", "audio:true"]]);
  assert.match(r.pasos[3].detalle, /6 voces en español, 5 masculinas/);
  assert.ok(Number.isFinite(r.pasos[1].ms) && Number.isFinite(r.pasos[4].ms), "mide cuánto tardó la conexión y el audio");
  // El audio de la prueba queda en memoria: oírlo después en la pantalla no vuelve a gastar
  const antes = falsa.hablados("azure").length;
  await voz.sintetizar(r.frase, { voz: r.voz, ajustes: {} });
  assert.equal(falsa.hablados("azure").length, antes);
  // ElevenLabs informa además el plan
  r = await voz.probar("elevenlabs");
  assert.deepEqual(pasosDe(r), ["configuracion:true", "conexion:true", "clave:true", "voces:true", "plan:null", "audio:true"]);
  assert.match(r.pasos[4].detalle, /Plan creator: 1200 de 275000 créditos usados/);
  // Sin configurar: dice qué variable falta, por su nombre, y no llama a nadie
  falsa.pedidos.length = 0;
  r = await voz.probar("google");
  assert.deepEqual([r.ok, pasosDe(r), r.pasos[0].detalle, falsa.pedidos.length], [false, ["configuracion:false"], "Falta poner en el servidor: GOOGLE_TTS_KEY.", 0]);
  // Clave equivocada: la conexión está bien, lo que falla es la clave
  config.voz.azureKey = "clave-equivocada";
  r = await voz.probar("azure");
  assert.deepEqual([r.ok, pasosDe(r)], [false, ["configuracion:true", "conexion:true", "clave:false"]]);
  // Servicio caído: falla la conexión
  config.voz.azureKey = CLAVE; falsa.opciones.caidos = ["azure"];
  r = await voz.probar("azure");
  assert.deepEqual([r.ok, pasosDe(r)], [false, ["configuracion:true", "conexion:false"]]);
  // Conecta pero no genera audio
  falsa.opciones.caidos = []; falsa.opciones.fallaAudio.azure = { estado: 429 };
  r = await voz.probar("azure");
  assert.deepEqual(pasosDe(r).at(-1), "audio:false");
  await assert.rejects(voz.probar("otro"), (err) => err.motivo === "voz");
  assert.ok((await voz.estado()).eventos.some((x) => x.tipo === "prueba" && x.servicio === "azure" && x.resultado === "error"), "cada prueba queda en el registro");
});

test("ninguna clave sale del servidor: ni en el estado, ni en los errores, ni en las pruebas, ni en el registro", async () => {
  solo("azure", "google", "elevenlabs");
  await voz.guardar({ respaldo: "google" });
  falsa.opciones.fallaAudio.azure = { estado: 500, cuerpo: { error: `la clave ${CLAVE} no sirve` } };
  const error = await voz.sintetizar("hola", { voz: "azure:es-CO-GonzaloNeural" }).catch((err) => err);
  const prueba = await voz.probar("azure");
  const todo = JSON.stringify([await voz.estado(), prueba, error.message, error.detalle, consumo.eventos(50)]);
  assert.ok(!todo.includes(CLAVE));
  assert.equal(sinClaves(`x ${CLAVE} y`), "x [clave] y");
  assert.equal(error.detalle.includes("[clave]"), true, "si un servicio devuelve la clave en su error, se tacha antes de guardarla");
});

test("rutas: piden clave, la tablet elige voz pero no toca límites ni respaldo, y el respaldo se avisa en la respuesta", async (t) => {
  solo("azure", "google");
  const puerto = 3900 + Math.floor(Math.random() * 60);
  const servidor = spawn(process.execPath, ["server/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(puerto), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-voz-e2e-")), PANEL_PASSWORD: "clave-de-la-tablet", ELEVENLABS_API_KEY: "", VOZ_LIMITE_DIARIO: "", HA_URL: "", HA_TOKEN: "", ANTHROPIC_API_KEY: "" },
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
  const principal = { Authorization: "Bearer clave-principal-de-prueba", "Content-Type": "application/json" };
  const enviar = (ruta, cabeceras, cuerpo) => fetch(base + ruta, { method: "POST", headers: cabeceras, body: JSON.stringify(cuerpo) });

  for (const [metodo, ruta] of [["GET", "/api/voz"], ["POST", "/api/voz/hablar"], ["POST", "/api/voz/ajustes"], ["POST", "/api/voz/probar"]]) {
    assert.equal((await fetch(base + ruta, { method: metodo })).status, 401, `${ruta} exige clave`);
  }
  const estado = await (await fetch(base + "/api/voz", { headers: tablet })).json();
  assert.equal(estado.recomendada, "google:es-US-Chirp3-HD-Algieba");
  assert.equal(estado.administra, false);
  assert.deepEqual(estado.servicios.map((s) => [s.id, s.estado]), [["azure", "listo"], ["google", "listo"], ["elevenlabs", "sin_configurar"]]);
  assert.deepEqual(estado.servicios[0].limites, { dia: 15000, mes: 450000 }, "sin VOZ_LIMITE_DIARIO rigen los límites de fábrica de cada servicio");
  assert.ok(!JSON.stringify(estado).includes(CLAVE), "la clave del servicio nunca sale del servidor");

  const guardada = await enviar("/api/voz/ajustes", tablet, { voz: "azure:es-MX-JorgeNeural", ajustes: { velocidad: 1.05, estilo: "chat" } });
  assert.equal((await guardada.json()).elegida, "azure:es-MX-JorgeNeural");
  const res = await enviar("/api/voz/hablar", tablet, { texto: "Buenas noches." });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "audio/mpeg");
  assert.equal(res.headers.get("x-voz"), "azure:es-MX-JorgeNeural");
  assert.equal(res.headers.get("x-voz-respaldo"), null);
  assert.equal(Buffer.from(await res.arrayBuffer()).toString(), "MP3:es-MX-JorgeNeural:Buenas noches.");

  const vacio = await enviar("/api/voz/hablar", tablet, { texto: "  " });
  assert.equal(vacio.status, 400);
  assert.equal((await vacio.json()).motivo, "texto");

  // Límites y respaldo: solo con la clave principal
  for (const cuerpo of [{ limites: { azure: { dia: 1 } } }, { respaldo: "google" }]) {
    const no = await enviar("/api/voz/ajustes", tablet, cuerpo);
    assert.equal(no.status, 403);
    assert.equal((await no.json()).motivo, "permiso");
  }
  const si = await (await enviar("/api/voz/ajustes", principal, { respaldo: "google" })).json();
  assert.deepEqual([si.administra, si.respaldo.servicio, si.elegida], [true, "google", "azure:es-MX-JorgeNeural"]);

  // Prueba de conexión por la ruta
  const prueba = await (await enviar("/api/voz/probar", tablet, { servicio: "azure" })).json();
  assert.deepEqual([prueba.ok, prueba.pasos.map((p) => p.id)], [true, ["configuracion", "conexion", "clave", "voces", "audio"]]);

  // Azure se cae: la respuesta llega con audio del respaldo y lo dice en sus cabeceras
  falsa.opciones.fallaAudio.azure = { estado: 503 };
  const otra = await enviar("/api/voz/hablar", tablet, { texto: "Hola de nuevo." });
  assert.equal(otra.status, 200);
  assert.deepEqual([otra.headers.get("x-voz"), otra.headers.get("x-voz-respaldo")], ["google:es-US-Chirp3-HD-Algieba", "azure"]);
  assert.match(decodeURIComponent(otra.headers.get("x-voz-aviso")), /Habló la voz de respaldo, de Google/);
  assert.equal(Buffer.from(await otra.arrayBuffer()).toString(), "MP3:es-US-Chirp3-HD-Algieba:Hola de nuevo.");
  const salud = await (await fetch(base + "/api/health", { headers: tablet })).json();
  assert.deepEqual(salud.vozNatural, ["Azure", "Google"]);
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
