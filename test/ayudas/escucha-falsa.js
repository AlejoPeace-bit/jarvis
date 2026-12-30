// Un servicio de transcripción de mentira, con la forma de la API de Whisper (Groq y OpenAI comparten ruta y
// respuesta). Sirve para probar el reconocimiento de voz sin clave ni internet: guarda lo que le piden y
// responde lo que la prueba le diga.
import http from "node:http";

export const CLAVE_STT = "clave-de-transcripcion-de-prueba";

const campo = (cuerpo, nombre) => {
  const m = new RegExp(`name="${nombre}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`).exec(cuerpo);
  return m ? m[1] : null;
};

export async function escuchaFalsa() {
  const pedidos = [];
  const opciones = {
    // Lo que «oye»: una respuesta verbose_json o una función que la arma a partir del pedido
    respuesta: { duration: 2.4, segments: [{ text: " Enciende la luz del pasillo.", avg_logprob: -0.21, no_speech_prob: 0.02, compression_ratio: 1.1 }] },
    estado: 0, // distinto de 0: responde ese error a todo
    mensaje: "",
    sinModelo: [], // modelos que el servicio dice no tener
    limite: [], // modelos que ya gastaron su cuota: responden 429
    demora: 0,
  };
  const servidor = http.createServer((req, res) => {
    const partes = [];
    req.on("data", (d) => partes.push(d));
    req.on("end", async () => {
      const cuerpo = Buffer.concat(partes).toString("latin1");
      const pedido = {
        ruta: req.url, clave: (req.headers.authorization || "").replace(/^Bearer /, ""),
        modelo: campo(cuerpo, "model"), idioma: campo(cuerpo, "language"), formato: campo(cuerpo, "response_format"),
        temperatura: campo(cuerpo, "temperature"), contexto: campo(cuerpo, "prompt") != null ? Buffer.from(campo(cuerpo, "prompt"), "latin1").toString("utf8") : null,
        archivo: /filename="([^"]+)"/.exec(cuerpo)?.[1] || "", bytes: Buffer.concat(partes).length,
      };
      pedidos.push(pedido);
      if (opciones.demora) await new Promise((r) => setTimeout(r, opciones.demora));
      const responder = (estado, json) => { res.writeHead(estado, { "Content-Type": "application/json" }); res.end(JSON.stringify(json)); };
      if (req.method !== "POST" || !/\/audio\/transcriptions$/.test(req.url)) return responder(404, { error: { message: "ruta desconocida" } });
      if (pedido.clave !== CLAVE_STT) return responder(401, { error: { message: "Invalid API Key", type: "invalid_request_error", code: "invalid_api_key" } });
      if (opciones.estado) return responder(opciones.estado, { error: { message: opciones.mensaje || `error ${opciones.estado}` } });
      if (opciones.sinModelo.includes(pedido.modelo)) return responder(404, { error: { message: `The model \`${pedido.modelo}\` does not exist or you do not have access to it.`, code: "model_not_found" } });
      if (opciones.limite.includes(pedido.modelo)) return responder(429, { error: { message: `Rate limit reached for model \`${pedido.modelo}\` on requests per day (RPD): Limit 100, Used 100.`, code: "rate_limit_exceeded" } });
      const r = typeof opciones.respuesta === "function" ? opciones.respuesta(pedido) : opciones.respuesta;
      responder(200, { task: "transcribe", language: "spanish", text: (r.segments || []).map((s) => s.text).join(""), ...r });
    });
  });
  await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${servidor.address().port}`,
    pedidos, opciones,
    cerrar: () => new Promise((ok) => servidor.close(ok)),
  };
}
