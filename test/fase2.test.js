import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-fase2-"));
process.env.JARVIS_PASSWORD = "clave-principal-de-prueba";
process.env.WEB_SEARCH = "off";

const { runAgent, actividadDe } = await import("../server/agent.js");
const { buildToolset } = await import("../server/tools/index.js");

test("actividad: la pantalla sabe cuándo Jarvis piensa y cuándo ejecuta, y vuelve a reposo al terminar", async () => {
  const vistas = [];
  const toolset = {
    definitions: [],
    efecto: (name) => name === "lista_mercado",
    async execute(name) {
      vistas.push([name, actividadDe("s1")]);
      return { content: "ok" };
    },
  };
  let vuelta = 0;
  const client = { messages: { async create() {
    vistas.push(["modelo", actividadDe("s1")]);
    vuelta += 1;
    if (vuelta === 1) return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "consultar_agenda", input: {} }] };
    if (vuelta === 2) return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t2", name: "lista_mercado", input: { accion: "agregar" } }] };
    return { stop_reason: "end_turn", content: [{ type: "text", text: "Listo." }] };
  } } };

  assert.deepEqual(actividadDe("s1"), { fase: "reposo", etiqueta: "" });
  const out = await runAgent({ sessionId: "s1", message: "agrega leche" }, { client, toolset, system: "x" });
  assert.equal(out.reply, "Listo.");
  assert.deepEqual(vistas, [
    ["modelo", { fase: "procesando", etiqueta: "" }],
    ["consultar_agenda", { fase: "procesando", etiqueta: "Consultando la agenda" }], // consultar no es ejecutar
    ["modelo", { fase: "procesando", etiqueta: "" }],
    ["lista_mercado", { fase: "ejecutando", etiqueta: "Actualizando la lista" }],
    ["modelo", { fase: "procesando", etiqueta: "" }],
  ]);
  assert.deepEqual(actividadDe("s1"), { fase: "reposo", etiqueta: "" });
  // Otra conversación no ve la actividad de esta
  assert.deepEqual(actividadDe("otra"), { fase: "reposo", etiqueta: "" });

  // Si la respuesta falla, no queda marcado como ocupado
  const roto = { messages: { async create() { throw Object.assign(new Error("caído"), { status: 500 }); } } };
  await assert.rejects(runAgent({ sessionId: "s2", message: "hola" }, { client: roto, toolset, system: "x" }));
  assert.deepEqual(actividadDe("s2"), { fase: "reposo", etiqueta: "" });
});

test("actividad: solo cuenta como ejecutar lo que cambia algo", () => {
  const t = buildToolset("panel");
  assert.equal(t.efecto("lista_mercado", { accion: "agregar", items: ["leche"] }), true);
  assert.equal(t.efecto("lista_mercado", { accion: "ver" }), false);
  assert.equal(t.efecto("temporizador", { accion: "crear" }), true);
  assert.equal(t.efecto("clima", {}), false);
  assert.equal(t.efecto("consultar_agenda", {}), false);
  assert.equal(t.efecto("no_existe", {}), false);
});

// ---------- La pantalla nueva (centro de control) ----------
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const leer = (ruta) => fs.readFileSync(path.join(RAIZ, ruta), "utf8");

test("centro: tiene todo lo que la lógica compartida con el panel busca en la página", () => {
  const ids = [...new Set([...leer("public/panel.js").matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1]))];
  assert.ok(ids.length > 50, "se esperaban los elementos que usa panel.js");
  for (const pagina of ["public/centro/index.html", "public/panel.html"]) {
    const html = leer(pagina);
    const faltan = ids.filter((id) => !html.includes(`id="${id}"`));
    assert.deepEqual(faltan, [], `${pagina} no tiene: ${faltan.join(", ")}`);
  }
  // El núcleo conoce los siete estados del encargo
  const nucleo = leer("public/centro/nucleo.js");
  for (const estado of ["reposo", "escuchando", "procesando", "respondiendo", "ejecutando", "error", "desconectado"]) assert.ok(nucleo.includes(`"${estado}"`), estado);
});

test("centro: no carga nada de terceros ni trae claves", () => {
  for (const archivo of ["index.html", "centro.css", "centro.js", "nucleo.js"]) {
    const texto = leer(`public/centro/${archivo}`);
    assert.equal(/https?:\/\//.test(texto), false, `${archivo} no debe pedir nada fuera de Jarvis`);
    assert.equal(/api[_-]?key|token|password\s*[:=]/i.test(texto.replace(/PANEL_PASSWORD del servidor/, "")), false, `${archivo} no debe traer credenciales`);
  }
});

test("centro: el servidor entrega la pantalla y la actividad exige clave", async (t) => {
  const puerto = await new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
  const servidor = spawn(process.execPath, ["server/index.js"], {
    cwd: RAIZ,
    env: {
      ...process.env, PORT: String(puerto), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-fase2-e2e-")),
      JARVIS_PASSWORD: "clave-principal-de-prueba", PANEL_PASSWORD: "clave-de-la-tablet", HA_URL: "", HA_TOKEN: "",
      ANTHROPIC_API_KEY: "", TELEGRAM_BOT_TOKEN: "", GOOGLE_CLIENT_ID: "", N8N_FLOWS: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let salida = "";
  servidor.stdout.on("data", (d) => { salida += d; });
  servidor.stderr.on("data", (d) => { salida += d; });
  t.after(() => servidor.kill());
  const limite = Date.now() + 10_000;
  while (!/escuchando/.test(salida)) {
    assert.ok(Date.now() < limite, "el servidor no arrancó: " + salida);
    await new Promise((r) => setTimeout(r, 50));
  }
  const base = `http://127.0.0.1:${puerto}`;

  const pagina = await fetch(`${base}/centro/`);
  assert.equal(pagina.status, 200);
  assert.equal(pagina.headers.get("cache-control"), "no-cache"); // la tablet siempre recibe la versión publicada
  assert.match(await pagina.text(), /id="btnMic"[\s\S]+src="\/panel\.js"/);
  for (const [ruta, tipo] of [["centro.css", /text\/css/], ["centro.js", /javascript/], ["nucleo.js", /javascript/], ["fuentes/figtree-latin.woff2", /font\/woff2/], ["fuentes/saira-latin.woff2", /font\/woff2/]]) {
    const r = await fetch(`${base}/centro/${ruta}`);
    assert.equal(r.status, 200, ruta);
    assert.match(r.headers.get("content-type"), tipo, ruta);
  }
  // Las pantallas anteriores siguen en su sitio
  assert.equal((await fetch(`${base}/panel.html`)).status, 200);
  assert.equal((await fetch(`${base}/`)).status, 200);

  const actividad = (clave, sesion = "abc") => fetch(`${base}/api/actividad?sessionId=${sesion}`, { headers: clave ? { Authorization: `Bearer ${clave}` } : {} });
  assert.equal((await actividad("")).status, 401);
  assert.equal((await actividad("otra-clave")).status, 401);
  const r = await actividad("clave-de-la-tablet");
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { fase: "reposo", etiqueta: "" });
  assert.deepEqual(await (await actividad("clave-de-la-tablet", "../../x")).json(), { fase: "reposo", etiqueta: "" });
});
