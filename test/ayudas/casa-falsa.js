// Un Home Assistant de mentira para las pruebas: responde por REST y por WebSocket como el de verdad,
// guarda cada orden que recibe y permite simular aparatos que no responden, lentitud y caídas.
import http from "node:http";
import { WebSocketServer } from "ws";

export async function casaFalsa({ aparatos = [], token = "token-de-prueba" } = {}) {
  const estados = new Map();
  const areas = [];
  for (const a of aparatos) {
    estados.set(a.id, { entity_id: a.id, state: a.estado ?? "off", attributes: { friendly_name: a.nombre, ...(a.atributos || {}) } });
    if (a.area) areas.push([a.id, a.area]);
  }
  const llamadas = []; // órdenes recibidas: { dominio, servicio, datos }
  const pedidos = []; // cada petición REST: "GET /api/states"
  const opciones = { sordos: new Set(), fallan: new Set(), lentoMs: 0, caida: false };
  const clientes = new Map(); // ws -> id de suscripción

  function cambiar(id, state, attributes) {
    const previo = estados.get(id);
    const nuevo = { entity_id: id, state, attributes: { ...(previo?.attributes || {}), ...(attributes || {}) } };
    estados.set(id, nuevo);
    for (const [ws, sub] of clientes) {
      if (sub) ws.send(JSON.stringify({ id: sub, type: "event", event: { event_type: "state_changed", data: { entity_id: id, old_state: previo, new_state: nuevo } } }));
    }
  }

  function aplicar(dominio, servicio, id, datos) {
    if (opciones.sordos.has(id) || !estados.has(id)) return;
    const s = estados.get(id);
    const hacer = () => {
      if (servicio === "turn_on") cambiar(id, dominio === "climate" ? "cool" : dominio === "scene" || dominio === "script" ? s.state : "on", datos.brightness_pct ? { brightness: Math.round(datos.brightness_pct * 2.55) } : undefined);
      else if (servicio === "turn_off") cambiar(id, "off");
      else if (servicio === "toggle") cambiar(id, s.state === "on" ? "off" : "on");
      else if (servicio === "set_percentage") cambiar(id, datos.percentage ? "on" : "off", { percentage: datos.percentage });
      else if (servicio === "set_temperature") cambiar(id, s.state, { temperature: datos.temperature });
      else if (servicio === "set_hvac_mode") cambiar(id, datos.hvac_mode);
      else if (servicio === "lock") cambiar(id, "locked");
      else if (servicio === "unlock") cambiar(id, "unlocked");
      else if (servicio === "open_cover") cambiar(id, "open");
      else if (servicio === "close_cover") cambiar(id, "closed");
    };
    if (opciones.lentoMs) setTimeout(hacer, opciones.lentoMs); else hacer();
  }

  const server = http.createServer((req, res) => {
    if (opciones.caida) return req.socket.destroy();
    let cuerpo = "";
    req.on("data", (d) => { cuerpo += d; }).on("end", () => {
      pedidos.push(`${req.method} ${req.url}`);
      const json = (codigo, obj) => { res.writeHead(codigo, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
      if (req.headers.authorization !== `Bearer ${token}`) return json(401, { message: "Unauthorized" });
      let datos = {};
      try { datos = cuerpo ? JSON.parse(cuerpo) : {}; } catch {}
      if (req.method === "GET" && req.url === "/api/states") return json(200, [...estados.values()]);
      const uno = /^\/api\/states\/([\w.]+)$/.exec(req.url);
      if (req.method === "GET" && uno) return estados.has(uno[1]) ? json(200, estados.get(uno[1])) : json(404, { message: "Entity not found." });
      if (req.method === "POST" && req.url === "/api/template") return json(200, areas);
      const svc = /^\/api\/services\/([a-z_]+)\/([a-z_]+)$/.exec(req.url);
      if (req.method === "POST" && svc) {
        const { entity_id, ...resto } = datos;
        llamadas.push({ dominio: svc[1], servicio: svc[2], ids: [].concat(entity_id), datos: resto });
        if (opciones.fallan.has(svc[1])) return json(500, { message: "Service failed" });
        for (const id of [].concat(entity_id)) aplicar(svc[1], svc[2], id, resto);
        return json(200, []);
      }
      json(404, { message: "Not found" });
    });
  });
  const wss = new WebSocketServer({ server, path: "/api/websocket" });
  wss.on("connection", (ws) => {
    if (opciones.caida) return ws.terminate(); // caída del todo: tampoco acepta conexiones en vivo nuevas
    clientes.set(ws, 0);
    ws.on("close", () => clientes.delete(ws));
    ws.send(JSON.stringify({ type: "auth_required", ha_version: "2026.12.4" }));
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === "auth") {
        if (m.access_token === token) return ws.send(JSON.stringify({ type: "auth_ok", ha_version: "2026.12.4" }));
        ws.send(JSON.stringify({ type: "auth_invalid", message: "Invalid access token" }));
        return ws.close();
      }
      if (m.type === "subscribe_events") { clientes.set(ws, m.id); return ws.send(JSON.stringify({ id: m.id, type: "result", success: true, result: null })); }
      if (m.type === "get_states") return ws.send(JSON.stringify({ id: m.id, type: "result", success: true, result: [...estados.values()] }));
      if (m.type === "ping") return ws.send(JSON.stringify({ id: m.id, type: "pong" }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));

  return {
    url: `http://127.0.0.1:${server.address().port}`,
    token,
    estados,
    llamadas,
    pedidos,
    opciones,
    cambiar,
    estado: (id) => estados.get(id)?.state,
    enVivo: () => [...clientes.values()].filter(Boolean).length,
    /** Corta las conexiones en vivo sin apagar la casa (como un reinicio de red). */
    cortarEnVivo() { for (const ws of clientes.keys()) ws.terminate(); },
    async cerrar() {
      for (const ws of clientes.keys()) ws.terminate();
      wss.close();
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    },
  };
}

/** Una casa de ejemplo: un interruptor de pared por espacio, con los nombres que les da la integración de Tuya. */
export const APARATOS_EJEMPLO = [
  ["Baño Social", "bano_social"], ["Hab. Niños", "hab_ninos"], ["Hab. Principal", "hab_principal"],
  ["Hab. Visitas", "hab_visitas"], ["Lavandería", "lavanderia"], ["Pasillo", "pasillo"],
].map(([area, clave]) => ({ id: `switch.iluminacion_${clave}_interruptor_1`, nombre: `Iluminación ${area} Interruptor 1`, area, estado: "off" }));

export const esperar = async (condicion, ms = 4000) => {
  const limite = Date.now() + ms;
  while (!(await condicion())) {
    if (Date.now() > limite) throw new Error("La condición no se cumplió a tiempo.");
    await new Promise((r) => setTimeout(r, 25));
  }
};
