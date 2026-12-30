/* Panel de la casa — tablet en la pared de la cocina, con Jarvis adentro.
   Usa la clave del panel (PANEL_PASSWORD), que solo tiene permisos de casa: nada de correo ni memoria. */
(() => {
  const $ = (id) => document.getElementById(id);
  const orb = $("orb"), statusEl = $("status"), transcript = $("transcript"), dlg = $("settings");

  // ---------- Ajustes (en la tablet) ----------
  const store = {
    get key() { return localStorage.getItem("panel_key") || ""; },
    set key(v) { localStorage.setItem("panel_key", v); },
    get sessionId() {
      let s = localStorage.getItem("panel_session");
      if (!s) { s = crypto.randomUUID(); localStorage.setItem("panel_session", s); }
      return s;
    },
    resetSession() { localStorage.removeItem("panel_session"); },
    get voiceOn() { return localStorage.getItem("panel_voice") !== "0"; },
    set voiceOn(v) { localStorage.setItem("panel_voice", v ? "1" : "0"); },
    get wakeOn() { return localStorage.getItem("panel_wake") !== "0"; },
    set wakeOn(v) { localStorage.setItem("panel_wake", v ? "1" : "0"); },
    get convOn() { return localStorage.getItem("panel_conv") !== "0"; },
    set convOn(v) { localStorage.setItem("panel_conv", v ? "1" : "0"); },
    get rate() { return Number(localStorage.getItem("panel_rate") || 1); },
    set rate(v) { localStorage.setItem("panel_rate", String(v)); },
    get voz() { return localStorage.getItem("panel_voz") || ""; },
    set voz(v) { if (v) localStorage.setItem("panel_voz", v); else localStorage.removeItem("panel_voz"); },
  };

  const BOTON = document.body.dataset.boton || "el orbe"; // cómo llama cada pantalla al botón para hablarle
  const CENTRO = document.body.dataset.pantalla === "centro"; // el centro de control nuevo; el panel anterior no cambia de aspecto
  let assistantName = "Jarvis";
  let busy = false, serverVoice = false, wakeKey = "";
  let panelData = null;

  // Estado visible de Jarvis. `clase` precisa el motivo cuando el aspecto del orbe no alcanza: "desconectado" o "ejecutando".
  // Otras pantallas (el centro de control) lo reciben como evento y dibujan su propio núcleo.
  let ui = { state: "", text: "", clase: "" };
  const avisar = (nombre, detail) => document.dispatchEvent(new CustomEvent("jarvis:" + nombre, { detail }));
  const setState = (state, text, clase = "") => {
    orb.className = "orb" + (state ? " " + state : "");
    if (text !== undefined) statusEl.textContent = text;
    ui = { state: state || "", text: statusEl.textContent, clase };
    avisar("estado", ui);
  };
  // Estado de descanso: "Listo" solo si de verdad hay conexión con la casa
  let casaCaida = false;
  const reposo = (texto = "Listo") => (casaCaida ? setState("error", "Sin conexión con la casa", "desconectado") : setState("", texto));
  const showTranscript = (user, bot, fuentes) => {
    transcript.innerHTML = "";
    if (user) { const u = document.createElement("span"); u.className = "u"; u.textContent = "“" + user + "”  "; transcript.appendChild(u); }
    if (bot) transcript.appendChild(document.createTextNode(bot));
    const src = $("sources");
    const hosts = [...new Set((fuentes || []).map((f) => { try { return new URL(f.url).hostname.replace(/^www\./, ""); } catch { return ""; } }).filter(Boolean))];
    src.hidden = !hosts.length;
    src.textContent = hosts.length ? "Fuentes: " + hosts.join(" · ") : "";
  };

  // ---------- Modo demostración (panel.html?demo): datos de ejemplo, no toca nada real ----------
  const DEMO = new URLSearchParams(location.search).has("demo");
  const demo = DEMO && (() => {
    const L = (id, nombre, on) => ({ entity_id: "light." + id, nombre, dominio: "light", estado: on ? "on" : "off" });
    const data = {
      ahora: Date.now(), nombre: "Jarvis", voz: false, wake: null, gasto: null,
      clima: { lugar: "Ciudad", temperatura: 29, sensacion: 33, humedad: 68, viento: 9, codigo: 2, descripcion: "parcialmente nublado", hoy: { max: 33, min: 23, lluvia: 60, descripcion: "chubascos" }, manana: { max: 31, min: 22, lluvia: 80, descripcion: "lluvia" } },
      agenda: [{ titulo: "Visita de obra", inicio: "08:00", fin: "09:00", lugar: "Bodega" }, { titulo: "Reunión de planos", inicio: "10:30", fin: "11:30" }],
      lista: [{ id: "1", texto: "Leche", hecho: false }, { id: "2", texto: "Huevos", hecho: true }, { id: "3", texto: "Arroz", hecho: false }],
      temporizadores: [],
      recordatorios: [{ id: "r1", texto: "Sacar la basura", cuando: Date.now() + 3 * 3600_000, repetir: "" }, { id: "r2", texto: "Regar las plantas", cuando: Date.now() + 20 * 3600_000, repetir: "semanal" }],
      espacios: [
        { id: "sala-cocina", nombre: "Sala - Cocina", foto: null, dispositivos: [
          { entity_id: "scene.cine", nombre: "Modo cine", dominio: "scene", estado: "" }, { entity_id: "scene.cena", nombre: "Cena", dominio: "scene", estado: "" },
          L("sala", "Luz sala", true), L("barra", "Lámpara barra", true), L("cocina", "Luz cocina", false), L("balcon", "Luz balcón", false),
          { entity_id: "switch.videobeam", nombre: "Video beam", dominio: "switch", estado: "off" },
          { entity_id: "camera.sala", nombre: "Cámara sala", dominio: "camera", estado: "idle" },
          { entity_id: "binary_sensor.gas", nombre: "Detector de gas", dominio: "binary_sensor", clase: "gas", estado: "off" },
          { entity_id: "sensor.t_sala", nombre: "Temperatura", dominio: "sensor", clase: "temperature", estado: "27" },
        ] },
        { id: "alcoba-principal", nombre: "Alcoba principal", foto: null, dispositivos: [
          { entity_id: "scene.dormir", nombre: "Dormir", dominio: "scene", estado: "" },
          L("alcoba", "Luz alcoba", false), L("vestier", "Luz vestier", false), L("bano_ppal", "Luz baño", true),
          { entity_id: "fan.alcoba", nombre: "Ventilador", dominio: "fan", estado: "on", porcentaje: 66 },
          { entity_id: "climate.alcoba", nombre: "Aire acondicionado", dominio: "climate", estado: "cool", objetivo: 22, actual: 25, min: 16, max: 30 },
          { entity_id: "switch.beam_alcoba", nombre: "Video beam", dominio: "switch", estado: "off" },
        ] },
        { id: "habitacion-2", nombre: "Habitación 2", foto: null, dispositivos: [
          L("hab2", "Luz", true), { entity_id: "fan.hab2", nombre: "Ventilador", dominio: "fan", estado: "off", porcentaje: 0 },
          { entity_id: "switch.tv_hab2", nombre: "Televisor", dominio: "switch", estado: "off" },
        ] },
        { id: "habitacion-3", nombre: "Habitación 3", foto: null, dispositivos: [
          L("hab3", "Luz", false), L("hab3_noche", "Luz de noche", true), { entity_id: "fan.hab3", nombre: "Ventilador", dominio: "fan", estado: "on", porcentaje: 33 },
          { entity_id: "camera.hab3", nombre: "Cámara", dominio: "camera", estado: "idle" },
        ] },
        { id: "entrada", nombre: "Entrada", foto: null, dispositivos: [
          L("entrada", "Luz entrada", false), L("pasillo", "Luz pasillo", false),
          { entity_id: "lock.principal", nombre: "Puerta principal", dominio: "lock", estado: "locked" },
          { entity_id: "binary_sensor.puerta", nombre: "Puerta", dominio: "binary_sensor", clase: "door", estado: "off" },
        ] },
      ],
    };
    const all = () => data.espacios.flatMap((e) => e.dispositivos);
    return {
      api(path, body) {
        if (path === "/api/panel") return data;
        if (path === "/api/health") return { rol: "panel", herramientas: ["demostración"] };
        if (path === "/api/casa") {
          if (body) for (const d of all()) {
            if (!body.entity_ids.includes(d.entity_id)) continue;
            const s = body.servicio, x = body.datos || {};
            if (s === "turn_off") d.estado = "off";
            else if (s === "turn_on") { d.estado = d.dominio === "climate" ? "cool" : d.dominio === "scene" ? "" : "on"; if (x.brightness_pct) d.brillo = x.brightness_pct; if (d.dominio === "fan" && !d.porcentaje) d.porcentaje = 66; }
            else if (s === "set_percentage") d.porcentaje = x.percentage;
            else if (s === "set_temperature") d.objetivo = x.temperature;
            else if (s === "lock") d.estado = "locked";
          }
          return { espacios: JSON.parse(JSON.stringify(data.espacios)) };
        }
        if (path === "/api/lista") return { lista: data.lista };
        if (path === "/api/temporizador") return { temporizadores: [] };
        if (path === "/api/recordatorios") return { recordatorios: data.recordatorios };
        throw new Error("En la demostración Jarvis no responde.");
      },
      cam(id) {
        const t = new Date().toLocaleTimeString("es-CO", { hour12: false });
        return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#26323f"/><stop offset="1" stop-color="#0e141b"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><text x="320" y="186" fill="#6b7a8c" font-family="system-ui" font-size="22" text-anchor="middle">Imagen de la cámara</text><circle cx="26" cy="26" r="6" fill="#ff6b6b"/><text x="42" y="32" fill="#e6edf3" font-family="system-ui" font-size="16">EN VIVO  ${t}</text></svg>`);
      },
    };
  })();
  const demoCam = (id) => demo.cam(id);

  // ---------- API ----------
  async function api(path, body) {
    if (DEMO) return demo.api(path, body);
    const res = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + store.key },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `Error ${res.status}`), { status: res.status });
    return data;
  }

  // ---------- Reloj ----------
  function tickClock() {
    const now = new Date();
    $("time").textContent = now.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", hour12: false });
    const d = now.toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long" });
    $("date").textContent = d.charAt(0).toUpperCase() + d.slice(1);
  }
  setInterval(tickClock, 1000); tickClock();

  // ---------- Datos del panel ----------
  const WICON = { 0: "☀️", 1: "🌤", 2: "⛅", 3: "☁️", 45: "🌫", 48: "🌫", 51: "🌦", 53: "🌦", 55: "🌧", 61: "🌧", 63: "🌧", 65: "🌧", 80: "🌦", 81: "🌧", 82: "⛈", 95: "⛈", 96: "⛈", 99: "⛈" };
  const pesos = (n) => "$" + Math.round(n).toLocaleString("es-CO");

  function renderWeather(w) {
    if (!w || w.error) { $("wDesc").textContent = "Clima no disponible"; return; }
    $("wIcon").textContent = WICON[w.codigo] || "🌡";
    $("wTemp").textContent = w.temperatura;
    $("wDesc").textContent = `${w.descripcion} · ${w.lugar}`;
    $("wMax").textContent = w.hoy.max; $("wMin").textContent = w.hoy.min;
    $("wRain").textContent = w.hoy.lluvia ?? "--"; $("wHum").textContent = w.humedad ?? "--";
    $("wTomorrow").textContent = `${w.manana.max}° / ${w.manana.min}°, ${w.manana.descripcion}, lluvia ${w.manana.lluvia}%`;
  }
  function renderAgenda(items) {
    const ul = $("agenda"); ul.innerHTML = "";
    if (!items || items.error) { ul.innerHTML = `<li class="muted">${items?.error || "Sin datos"}</li>`; return; }
    if (!items.length) { ul.innerHTML = '<li class="muted">Nada agendado. Día libre.</li>'; return; }
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    for (const e of items) {
      const li = document.createElement("li");
      const m = String(e.inicio).match(/(\d{2}):(\d{2})/);
      const when = e.inicio.includes("todo el día") ? "Todo el día" : (m ? `${m[1]}:${m[2]}` : "");
      const endM = String(e.fin).match(/(\d{2}):(\d{2})/);
      if (endM && Number(endM[1]) * 60 + Number(endM[2]) < nowMin) li.classList.add("past");
      li.innerHTML = `<span class="when">${when}</span><span class="what"><b></b>${e.lugar ? "<small></small>" : ""}</span>`;
      li.querySelector("b").textContent = e.titulo;
      if (e.lugar) li.querySelector("small").textContent = e.lugar;
      ul.appendChild(li);
    }
  }
  function renderShopping(items) {
    const ul = $("shopping"); ul.innerHTML = "";
    if (!items.length) { ul.innerHTML = '<li class="muted">Lista vacía. “Jarvis, agrega leche a la lista”.</li>'; return; }
    for (const it of [...items].sort((a, b) => a.hecho - b.hecho)) {
      const li = document.createElement("li");
      li.className = it.hecho ? "done" : "";
      li.innerHTML = `<span class="box">${it.hecho ? "✓" : ""}</span><span></span>`;
      li.lastChild.textContent = it.texto;
      li.addEventListener("click", async () => {
        try { renderShopping((await api("/api/lista", { accion: "alternar", id: it.id })).lista); } catch {}
      });
      ul.appendChild(li);
    }
  }
  function renderSpend(g) {
    const card = $("spend");
    if (!g || g.error) { card.hidden = true; return; }
    card.hidden = false;
    $("spendMonth").textContent = g.mes;
    $("spendTotal").textContent = pesos(g.total);
    $("spendCats").innerHTML = Object.entries(g.porCategoria).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([c, v]) => `<span>${c.replace(/</g, "")} ${pesos(v)}</span>`).join("");
  }
  // ---------- La casa por espacios ----------
  const ICONS = {
    light: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.3 1 2.2h5.2c0-.9.4-1.7 1-2.2A6 6 0 0 0 12 3z"/>',
    switch: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
    input_boolean: '<rect x="3" y="8" width="18" height="8" rx="4"/><circle cx="16" cy="12" r="2.2"/>',
    fan: '<circle cx="12" cy="12" r="1.5"/><path d="M12 10.5c-2-2.6-1.8-6.4.7-7.2 2.7-.9 3.8 3-.7 7.2z"/><path d="M12 10.5c-2-2.6-1.8-6.4.7-7.2 2.7-.9 3.8 3-.7 7.2z" transform="rotate(120 12 12)"/><path d="M12 10.5c-2-2.6-1.8-6.4.7-7.2 2.7-.9 3.8 3-.7 7.2z" transform="rotate(240 12 12)"/>',
    climate: '<path d="M12 2v20M4.5 6.5l15 11M19.5 6.5l-15 11M9.5 3.5 12 6l2.5-2.5M9.5 20.5 12 18l2.5 2.5"/>',
    cover: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M4 8h16M4 12h16M4 16h16"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    unlock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.6"/>',
    camera: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="m16 10.5 5-3v9l-5-3z"/>',
    door: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M4 21h16"/><circle cx="14.5" cy="12" r=".9"/>',
    motion: '<circle cx="12" cy="5" r="2"/><path d="m9 21 2-6-2.5-3 1-4 3 1 2 3h3M13 15l2 6"/>',
    alert: '<path d="M12 3 2.5 20h19zM12 10v5M12 17.5v.5"/>',
    scene: '<path d="m12 3 2.4 5.6 6 .5-4.6 4 1.4 5.9L12 15.9 6.8 19l1.4-5.9-4.6-4 6-.5z"/>',
    power: '<path d="M12 3v9M6.3 6.8a8 8 0 1 0 11.4 0"/>',
    home: '<path d="m3 11 9-7 9 7M5.5 9.5V20h13V9.5"/>',
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.switch}</svg>`;
  const sinDato = (d) => d.estado === "unavailable" || d.estado === "unknown";
  const isOn = (d) => (d.dominio === "climate" ? d.estado !== "off" && !sinDato(d) : d.dominio === "cover" ? d.estado === "open" : d.estado === "on");
  const SWITCHABLE = ["light", "switch", "input_boolean", "fan", "climate"];

  let espacios = [], currentRoom = null, casaTimer = null, camTimer = null, idleTimer = null;
  const fotoCache = new Map(); // id@version -> blob URL

  // Sin respuesta de la casa: se conservan los espacios, pero sin afirmar cómo están los aparatos
  const rechazo = (err) => err.status >= 400 && err.status < 500; // clave errada o en espera: la casa no tiene la culpa
  function marcarCaida() {
    casaCaida = true;
    setEspacios(espacios.map((e) => ({ ...e, dispositivos: e.dispositivos.map((d) => ({ ...d, estado: "unavailable" })) })));
    if (!busy && !listening && !synth?.speaking) reposo();
  }
  function casaResponde(list) {
    const volvio = casaCaida;
    casaCaida = false;
    setEspacios(list);
    if (volvio && !busy && !listening && !synth?.speaking) reposo();
  }
  function setEspacios(list) {
    espacios = Array.isArray(list) ? list : [];
    renderNav(); renderHomeCard();
    avisar("casa", { espacios, caida: casaCaida });
    if (currentRoom) {
      if (espacios.some((e) => e.id === currentRoom)) renderRoom(); else showRoom(null);
    }
  }
  const roomById = (id) => espacios.find((e) => e.id === id);
  function resumen(e) {
    const on = e.dispositivos.filter((d) => SWITCHABLE.includes(d.dominio) && isOn(d)).length;
    const sin = e.dispositivos.filter((d) => SWITCHABLE.includes(d.dominio) && sinDato(d)).length;
    if (!sin) return on ? `${on} encendido${on > 1 ? "s" : ""}` : "Todo apagado";
    return on ? `${on} encendido${on > 1 ? "s" : ""}, ${sin} sin conexión` : "Sin conexión";
  }

  function renderNav() {
    const nav = $("roomsNav");
    nav.hidden = !espacios.length;
    nav.innerHTML = "";
    const add = (id, label, ic) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tab" + ((currentRoom || "") === (id || "") ? " active" : "");
      b.innerHTML = (ic ? icon(ic) : "") + "<span></span>";
      b.lastChild.textContent = label;
      b.addEventListener("click", () => showRoom(id));
      nav.appendChild(b);
    };
    add(null, "Inicio", "home");
    for (const e of espacios) add(e.id, e.nombre);
  }

  function renderHomeCard() {
    const card = $("homeCard");
    card.hidden = !espacios.length && !casaCaida;
    $("homeAviso").hidden = !casaCaida;
    $("btnHouseOff").hidden = casaCaida;
    const box = $("homeRooms"); box.innerHTML = "";
    for (const e of espacios) {
      const b = document.createElement("button");
      b.type = "button";
      const on = e.dispositivos.some((d) => SWITCHABLE.includes(d.dominio) && isOn(d));
      b.className = "dev" + (on ? " on" : "");
      b.innerHTML = "<span></span><small></small>";
      b.firstChild.textContent = e.nombre;
      b.lastChild.textContent = resumen(e);
      b.addEventListener("click", () => showRoom(e.id));
      box.appendChild(b);
    }
  }

  function showRoom(id) {
    currentRoom = id && roomById(id) ? id : null;
    document.body.classList.toggle("room-open", Boolean(currentRoom));
    $("room").hidden = !currentRoom;
    clearInterval(casaTimer); clearInterval(camTimer); clearTimeout(idleTimer);
    renderNav();
    if (!currentRoom) return;
    renderRoom(true);
    casaTimer = setInterval(pollCasa, 8000);
    camTimer = setInterval(refreshCams, 5000);
    armIdle();
  }
  // Una tablet de pared vuelve sola al Inicio si nadie la toca en 3 minutos
  function armIdle() {
    clearTimeout(idleTimer);
    if (currentRoom) idleTimer = setTimeout(() => showRoom(null), 180_000);
  }
  document.addEventListener("pointerdown", armIdle);

  async function pollCasa() {
    if (document.hidden || pending) return;
    try { const r = await api("/api/casa"); if (!pending) casaResponde(r.espacios); } catch (err) { if (!pending && !rechazo(err)) marcarCaida(); }
  }

  // Acción sobre uno o varios aparatos: se refleja al instante y luego se confirma con el servidor
  let pending = 0;
  async function act(ids, servicio, datos, optimistic) {
    ids = [].concat(ids);
    if (optimistic) { for (const e of espacios) for (const d of e.dispositivos) if (ids.includes(d.entity_id)) optimistic(d); renderRoom(); renderHomeCard(); avisar("casa", { espacios, caida: casaCaida }); }
    pending++;
    avisar("accion", { pendientes: pending });
    try {
      const r = await api("/api/casa", { entity_ids: ids, servicio, datos });
      pending--;
      avisar("accion", { pendientes: pending });
      if (!pending) casaResponde(r.espacios);
      // El servidor comprueba cada aparato: si alguno no cambió o está sin conexión, se dice en vez de darlo por hecho
      if (r.aviso) { setState("error", r.aviso); setTimeout(() => reposo(), 4000); }
    } catch (err) {
      pending--;
      avisar("accion", { pendientes: pending });
      setState("error", err instanceof TypeError ? "Sin conexión con Jarvis" : err.message, err instanceof TypeError ? "desconectado" : "");
      setTimeout(() => reposo(), 3000);
      pollCasa();
    }
  }
  const toggle = (d) => {
    const on = isOn(d);
    if (d.dominio === "climate") return act(d.entity_id, on ? "turn_off" : "turn_on", null, (x) => { x.estado = on ? "off" : "cool"; });
    act(d.entity_id, on ? "turn_off" : "turn_on", null, (x) => { x.estado = on ? "off" : "on"; });
  };

  function stateText(d) {
    if (sinDato(d)) return "Sin conexión";
    switch (d.dominio) {
      case "light": return isOn(d) ? (d.regulable && d.brillo ? `${d.brillo}%` : "Encendida") : "Apagada";
      case "fan": return isOn(d) ? (d.porcentaje ? `${d.porcentaje}%` : "Encendido") : "Apagado";
      case "climate": return isOn(d) ? `A ${Math.round(d.objetivo ?? 0)}°` : "Apagado";
      case "cover": return d.estado === "open" ? "Abierta" : d.estado === "closed" ? "Cerrada" : d.estado;
      case "lock": return d.estado === "locked" ? "Con seguro" : d.estado === "unlocked" ? "Sin seguro" : d.estado;
      case "binary_sensor": {
        const on = d.estado === "on";
        if (["door", "window", "opening", "garage_door"].includes(d.clase)) return on ? "Abierta" : "Cerrada";
        if (["motion", "occupancy"].includes(d.clase)) return on ? "Movimiento" : "Sin movimiento";
        return on ? "¡Alerta!" : "Normal";
      }
      default: return isOn(d) ? "Encendido" : "Apagado";
    }
  }
  function iconFor(d) {
    if (d.dominio === "lock") return d.estado === "locked" ? "lock" : "unlock";
    if (d.dominio === "binary_sensor") return ["motion", "occupancy"].includes(d.clase) ? "motion" : ["gas", "smoke", "moisture"].includes(d.clase) ? "alert" : "door";
    return d.dominio;
  }
  const mini = (label, title, fn) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "mini"; b.textContent = label; b.title = title;
    b.addEventListener("click", (ev) => { ev.stopPropagation(); fn(); });
    return b;
  };

  // Nombre de un aparato dentro de su espacio: si es la única luz y su nombre solo repite el del espacio
  // («Iluminación Pasillo Interruptor 1», estando en Pasillo), se lee «Luz».
  const llano = (t) => String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  function etiqueta(d, e) {
    if (!CENTRO || !e || d.tipo !== "luz" || e.dispositivos.filter((x) => x.tipo === "luz").length !== 1) return d.nombre;
    const resto = ` ${llano(d.nombre)} `.replace(` ${llano(e.nombre)} `, " ").replace(/\b(iluminacion|luz|luces|lampara|interruptor|switch|\d+)\b/g, " ").trim();
    return resto ? d.nombre : "Luz";
  }

  function tile(d, e) {
    const el = document.createElement("div");
    const esLuz = CENTRO && d.tipo === "luz";
    const off = d.estado === "unavailable";
    const alerta = d.dominio === "binary_sensor" && d.estado === "on" && ["gas", "smoke", "moisture"].includes(d.clase);
    const abierto = (d.dominio === "lock" && d.estado === "unlocked") || (d.dominio === "binary_sensor" && d.estado === "on" && !alerta);
    el.className = "tile" + (isOn(d) && SWITCHABLE.concat("cover").includes(d.dominio) ? " on" : "") + (off ? " off" : "") + (alerta ? " alert" : "") + (abierto ? " warn" : "");
    el.innerHTML = `<div class="t-top">${icon(esLuz ? "light" : iconFor(d))}<span class="t-big"></span></div><div class="t-name"></div><div class="t-state"></div><div class="t-ctl"></div>`;
    el.querySelector(".t-name").textContent = etiqueta(d, e);
    el.querySelector(".t-state").textContent = esLuz && !sinDato(d) ? (isOn(d) ? "Encendida" : "Apagada") : stateText(d);
    const ctl = el.querySelector(".t-ctl");
    if (off) return el;

    if (SWITCHABLE.includes(d.dominio)) {
      el.classList.add("tap");
      el.addEventListener("click", () => toggle(d));
    }
    if (d.dominio === "light" && d.regulable && isOn(d)) {
      const set = (v) => act(d.entity_id, "turn_on", { brightness_pct: v }, (x) => { x.brillo = v; });
      ctl.append(mini("−", "Menos brillo", () => set(Math.max(10, (d.brillo || 50) - 25))), mini("+", "Más brillo", () => set(Math.min(100, (d.brillo || 50) + 25))));
    }
    if (d.dominio === "fan" && d.porcentaje != null && isOn(d)) {
      const set = (v) => act(d.entity_id, "set_percentage", { percentage: v }, (x) => { x.porcentaje = v; });
      ctl.append(mini("−", "Más lento", () => set(Math.max(33, d.porcentaje - 33))), mini("+", "Más rápido", () => set(Math.min(100, d.porcentaje + 33))));
    }
    if (d.dominio === "climate") {
      if (d.actual != null) el.querySelector(".t-big").textContent = `${Math.round(d.actual)}°`;
      if (isOn(d)) {
        const set = (v) => act(d.entity_id, "set_temperature", { temperature: v }, (x) => { x.objetivo = v; });
        const t = Math.round(d.objetivo ?? 24);
        ctl.append(mini("−", "Más frío", () => set(Math.max(d.min ?? 16, t - 1))), mini("+", "Menos frío", () => set(Math.min(d.max ?? 30, t + 1))));
      }
    }
    if (d.dominio === "cover") {
      ctl.append(
        mini("▲", "Abrir", () => act(d.entity_id, "open_cover", null, (x) => { x.estado = "open"; })),
        mini("■", "Detener", () => act(d.entity_id, "stop_cover")),
        mini("▼", "Cerrar", () => act(d.entity_id, "close_cover", null, (x) => { x.estado = "closed"; })),
      );
    }
    if (d.dominio === "lock" && d.estado === "unlocked") {
      ctl.append(mini("Poner seguro", "Cerrar con seguro", () => act(d.entity_id, "lock", null, (x) => { x.estado = "locked"; })));
    }
    return el;
  }

  function camTile(d) {
    const el = document.createElement("button");
    el.type = "button"; el.className = "tile cam";
    el.innerHTML = `<img alt="" data-cam="${d.entity_id}" /><div class="cam-label">${icon("camera")}<span></span></div>`;
    el.querySelector("span").textContent = d.nombre;
    el.addEventListener("click", () => openCam(d));
    return el;
  }
  async function loadCam(img) {
    try {
      const res = DEMO ? null : await fetch("/api/camara?entity=" + encodeURIComponent(img.dataset.cam), { headers: { Authorization: "Bearer " + store.key } });
      if (DEMO) { img.src = demoCam(img.dataset.cam); return; }
      if (!res.ok) throw new Error();
      const url = URL.createObjectURL(await res.blob());
      const old = img.src;
      img.src = url;
      img.classList.remove("nocam");
      if (old.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(old), 1000);
    } catch { img.classList.add("nocam"); }
  }
  function refreshCams() {
    if (document.hidden) return;
    document.querySelectorAll("#room img[data-cam], #camFull img[data-cam]").forEach((img) => { if (img.offsetParent !== null) loadCam(img); });
  }
  function openCam(d) {
    $("camFullImg").dataset.cam = d.entity_id;
    $("camFullImg").removeAttribute("src");
    $("camFullName").textContent = d.nombre;
    $("camFull").hidden = false;
    loadCam($("camFullImg"));
  }
  $("camFull").addEventListener("click", () => { $("camFull").hidden = true; });

  /** Dirección local de la foto de un espacio; se descarga una sola vez por versión. Devuelve "" si no tiene o no cargó. */
  function fotoDe(e) {
    if (!e?.foto) return Promise.resolve("");
    const key = e.id + "@" + e.foto;
    if (!fotoCache.has(key)) {
      fotoCache.set(key, (async () => {
        if (DEMO) return e.foto;
        const res = await fetch(`/api/espacio/${e.id}/foto`, { headers: { Authorization: "Bearer " + store.key } });
        if (!res.ok) throw new Error("sin foto");
        return URL.createObjectURL(await res.blob());
      })().catch(() => { fotoCache.delete(key); return ""; }));
    }
    return fotoCache.get(key);
  }
  async function setBackground(e) {
    const bg = $("roomBg");
    const key = e.id + "@" + (e.foto || "");
    if (bg.dataset.key === key) return;
    bg.dataset.key = key;
    const idx = Math.max(0, espacios.indexOf(e));
    bg.style.backgroundImage = "";
    bg.className = "room-bg g" + (idx % 5);
    const url = await fotoDe(e);
    if (url && bg.dataset.key === key) { bg.style.backgroundImage = `url("${url}")`; bg.classList.add("photo"); }
  }

  function renderRoom(first) {
    const e = roomById(currentRoom);
    if (!e) return;
    setBackground(e);
    $("roomName").textContent = e.nombre;
    const chips = [resumen(e)];
    for (const d of e.dispositivos) {
      if (d.dominio === "sensor" && d.estado !== "unavailable" && !isNaN(Number(d.estado))) chips.push(d.clase === "temperature" ? `${Math.round(Number(d.estado))}°` : `Humedad ${Math.round(Number(d.estado))}%`);
    }
    $("roomChips").innerHTML = "";
    for (const c of chips) { const s = document.createElement("span"); s.textContent = c; $("roomChips").appendChild(s); }

    const onIds = e.dispositivos.filter((d) => SWITCHABLE.includes(d.dominio) && isOn(d)).map((d) => d.entity_id);
    $("btnRoomOff").disabled = !onIds.length;
    $("btnRoomOff").onclick = () => act(onIds, "turn_off", null, (x) => { x.estado = "off"; });

    const scenes = $("roomScenes"); scenes.innerHTML = "";
    for (const d of e.dispositivos.filter((x) => x.dominio === "scene")) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "scene"; b.innerHTML = icon("scene") + "<span></span>";
      b.lastChild.textContent = d.nombre;
      b.addEventListener("click", () => { b.classList.add("fired"); setTimeout(() => b.classList.remove("fired"), 900); act(d.entity_id, "turn_on"); });
      scenes.appendChild(b);
    }

    // Las cámaras conservan su imagen entre repintados para que no parpadeen
    const tiles = $("roomTiles");
    const camsBefore = new Map([...tiles.querySelectorAll("img[data-cam]")].map((i) => [i.dataset.cam, i.src]));
    tiles.innerHTML = "";
    for (const d of e.dispositivos) {
      if (d.dominio === "scene" || d.dominio === "sensor") continue;
      if (d.dominio === "camera") {
        const t = camTile(d); tiles.appendChild(t);
        const img = t.querySelector("img");
        if (camsBefore.get(d.entity_id)) img.src = camsBefore.get(d.entity_id); else loadCam(img);
      } else tiles.appendChild(tile(d, e));
    }
    if (!tiles.children.length) tiles.innerHTML = '<p class="room-empty">Aún no hay aparatos en este espacio.</p>';
    if (first) $("room").querySelector(".room-inner").scrollTop = 0;
  }

  $("btnHouseOff").addEventListener("click", () => {
    const ids = espacios.flatMap((e) => e.dispositivos).filter((d) => SWITCHABLE.includes(d.dominio) && isOn(d)).map((d) => d.entity_id);
    if (ids.length) act(ids, "turn_off", null, (x) => { x.estado = "off"; });
  });

  async function refresh() {
    try {
      panelData = await api("/api/panel");
      assistantName = panelData.nombre || "Jarvis";
      serverVoice = Boolean(panelData.voz);
      wakeKey = panelData.wake?.picovoiceKey || "";
      renderWeather(panelData.clima);
      renderAgenda(panelData.agenda);
      renderShopping(panelData.lista);
      renderSpend(panelData.gasto);
      if (!pending) { if (panelData.espacios?.error) marcarCaida(); else casaResponde(panelData.espacios); }
      timers = panelData.temporizadores || [];
      renderTimers();
      reminders = panelData.recordatorios || [];
      renderReminders();
      avisar("panel", { datos: panelData });
      if (!busy && !listening && !DEMO) reposo();
      ensureWakeWord();
    } catch (err) {
      if (!rechazo(err)) marcarCaida();
      // Sin respuesta del servidor es una desconexión; una clave errada o una espera son errores
      setState("error", err instanceof TypeError ? "Sin conexión con Jarvis" : err.message, err instanceof TypeError ? "desconectado" : "");
      if (/clave/i.test(err.message) || !store.key) dlg.showModal();
    }
  }
  async function refreshPart(que) {
    try {
      if (que === "lista") renderShopping((await api("/api/lista", { accion: "ver" })).lista);
      else if (que === "temporizadores") { timers = (await api("/api/temporizador", {})).temporizadores; renderTimers(); }
      else if (que === "recordatorios") { reminders = (await api("/api/recordatorios")).recordatorios; renderReminders(); }
    } catch {}
  }
  setInterval(refresh, 60_000);

  // Lista: agregar a mano y limpiar comprados
  $("shopForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const t = $("shopInput").value.trim();
    if (!t) return;
    $("shopInput").value = "";
    try { renderShopping((await api("/api/lista", { accion: "agregar", items: [t] })).lista); } catch {}
  });
  $("btnClearDone").addEventListener("click", async () => {
    try { renderShopping((await api("/api/lista", { accion: "limpiar_hechos" })).lista); } catch {}
  });

  // Videos y podcasts: buscador y accesos rápidos (van a Jarvis como si lo dijeras por voz)
  $("mediaForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("mediaInput").value.trim();
    if (!q) return;
    $("mediaInput").value = "";
    unlockAudio();
    send(/podcast|episodio/i.test(q) ? `Pon el podcast ${q}` : `Ponme un video de ${q}`);
  });
  $("mediaQuick").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-q]");
    if (b) { unlockAudio(); send(b.dataset.q); }
  });

  // ---------- Temporizadores ----------
  let timers = [], rung = new Set();
  const mmss = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return (h ? h + ":" : "") + String(m).padStart(h ? 2 : 1, "0") + ":" + String(r).padStart(2, "0");
  };
  function renderTimers() {
    const box = $("timers");
    const now = Date.now();
    const live = timers.filter((t) => t.fin > now - 60_000);
    if (!live.length) { box.innerHTML = '<p class="muted empty">Ninguno activo</p>'; return; }
    box.innerHTML = "";
    for (const t of live) {
      const left = t.fin - now;
      const d = document.createElement("div");
      d.className = "timer" + (left <= 0 ? " done" : left < 60_000 ? " soon" : "");
      d.innerHTML = `<button type="button" class="t-x" title="Cancelar">✕</button><div class="t-name"></div><div class="t-left">${left <= 0 ? "¡Listo!" : mmss(left)}</div>`;
      d.querySelector(".t-name").textContent = t.nombre;
      d.querySelector(".t-x").addEventListener("click", async () => {
        try { timers = (await api("/api/temporizador", { id: t.id })).temporizadores; } catch {}
        rung.delete(t.id); renderTimers();
      });
      box.appendChild(d);
    }
  }
  function checkTimers() {
    const now = Date.now();
    for (const t of timers) {
      if (t.fin <= now && !rung.has(t.id)) { rung.add(t.id); ring(t); }
    }
    if (timers.length) renderTimers();
  }
  setInterval(checkTimers, 1000);

  let audioCtx = null, alarmTimer = null;
  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audioCtx.currentTime;
      [0, 0.18, 0.36].forEach((off) => {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = "sine"; o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, t0 + off); g.gain.exponentialRampToValueAtTime(0.5, t0 + off + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.15);
        o.connect(g).connect(audioCtx.destination); o.start(t0 + off); o.stop(t0 + off + 0.16);
      });
    } catch {}
  }
  let alarmOff = null;
  function showAlarm(titulo, frase) {
    $("alarmTitle").textContent = titulo;
    $("alarm").hidden = false;
    player.pause();
    beep();
    clearInterval(alarmTimer);
    alarmTimer = setInterval(beep, 1500);
    speak(frase);
    clearTimeout(alarmOff);
    alarmOff = setTimeout(stopAlarm, 90_000); // se calla solo a los 90 s si nadie lo apaga
  }
  function ring(t) {
    showAlarm(`${t.nombre}: ¡listo!`, `Terminó el temporizador de ${t.nombre}.`);
    api("/api/temporizador", { id: t.id }).then((r) => { timers = r.temporizadores; }).catch(() => {});
  }

  // ---------- Recordatorios ----------
  let reminders = [];
  const REM_KEY = "panel_rem_rung";
  const remRung = new Set((() => { try { return JSON.parse(localStorage.getItem(REM_KEY) || "[]"); } catch { return []; } })());
  function renderReminders() {
    const box = $("reminders");
    const now = Date.now();
    const next = reminders.filter((r) => r.cuando > now).slice(0, 3);
    box.hidden = !next.length;
    box.innerHTML = "";
    const hoy = new Date().toDateString();
    for (const r of next) {
      const d = new Date(r.cuando);
      const hora = d.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", hour12: false });
      const dia = d.toDateString() === hoy ? "" : d.toLocaleDateString("es-CO", { weekday: "short" }) + " ";
      const li = document.createElement("li");
      li.innerHTML = '<span class="r-when"></span><span class="r-text"></span>';
      li.firstChild.textContent = dia + hora; // la campana la pone la hoja de estilos de cada pantalla
      li.lastChild.textContent = r.texto;
      box.appendChild(li);
    }
  }
  function checkReminders() {
    const now = Date.now();
    for (const r of reminders) {
      for (const due of [r.cuando, r.ultimo]) {
        if (!due || due > now || now - due > 10 * 60_000) continue;
        const k = r.id + ":" + due;
        if (remRung.has(k)) continue;
        remRung.add(k);
        try { localStorage.setItem(REM_KEY, JSON.stringify([...remRung].slice(-50))); } catch {}
        showAlarm(r.texto, `Recordatorio: ${r.texto}.`);
        renderReminders();
      }
    }
  }
  setInterval(checkReminders, 1000);
  function stopAlarm() {
    clearInterval(alarmTimer); alarmTimer = null;
    $("alarm").hidden = true;
    timers = timers.filter((t) => t.fin > Date.now());
    renderTimers();
  }
  $("btnAlarmOk").addEventListener("click", stopAlarm);

  // ---------- Conversación ----------
  async function send(text) {
    text = (text || "").trim();
    if (!text || busy) return;
    busy = true;
    if (!$("alarm").hidden) stopAlarm();
    showTranscript(text, "");
    setState("thinking", "Pensando…");
    const dejarDeSeguir = seguirActividad();
    try {
      const data = await api("/api/chat", { message: text, sessionId: store.sessionId }).finally(dejarDeSeguir);
      showTranscript(text, data.reply, data.fuentes);
      const media = data.media || null;
      const after = (cortada) => {
        if (cortada) { wakeResume(); return; } // otra voz (una alarma) la reemplazó: no sigue la conversación
        if (media) applyMedia(media);
        else if (pausedForListening) { pausedForListening = false; player.resume(); }
        // Conversación continua: tras responder vuelve a escuchar, salvo que haya puesto un video o un podcast
        afterTurn(!(media && ["youtube", "audio"].includes(media.tipo)));
      };
      if (media) pausedForListening = false;
      busy = false; // ya respondió: puede volver a escuchar
      if (store.voiceOn) speak(data.reply, after); else { reposo(); after(); }
    } catch (err) {
      showTranscript(text, "⚠ " + err.message);
      setState("error", err instanceof TypeError ? "Sin conexión con Jarvis" : "Error", err instanceof TypeError ? "desconectado" : "");
      setTimeout(() => { reposo(); afterTurn(); }, 2500);
    } finally {
      busy = false;
    }
  }
  // Mientras Jarvis responde, se le pregunta al servidor qué hace en este momento: pensar o ejecutar una acción.
  // Así el estado que se muestra es el real y no una suposición.
  function seguirActividad() {
    if (DEMO) return () => {};
    const t = setInterval(async () => {
      try {
        const a = await api("/api/actividad?sessionId=" + encodeURIComponent(store.sessionId));
        if (!busy) return;
        if (a.fase === "ejecutando") setState("thinking", (a.etiqueta || "Ejecutando") + "…", "ejecutando");
        else if (a.fase === "procesando") setState("thinking", (a.etiqueta || "Pensando") + "…");
      } catch {}
    }, 700);
    return () => clearInterval(t);
  }
  // cont = true: Jarvis acaba de responder y puede seguir la conversación sin que toquen el orbe.
  // Si en unos segundos nadie habla, vuelve al reposo en silencio.
  let followUp = false, endConv = false;
  function afterTurn(cont) {
    const seguir = cont && store.convOn && !endConv && !DEMO && canRecord && serverVoice && $("alarm").hidden && !player.isPlaying() && !pausedForListening;
    endConv = false;
    if (seguir) { startListening({ followUp: true }); return; }
    followUp = false;
    if (!listening) reposo(wakeActive ? `Di “${assistantName}” o toca ${BOTON}` : `Toca ${BOTON} para hablar`);
    wakeResume();
  }

  // ---------- Voz de respuesta ----------
  const synth = window.speechSynthesis;
  let voices = [];
  // Android entrega el idioma de cada voz como «es_US»; el resto de navegadores, «es-US»
  const idiomaDe = (v) => String(v?.lang || "").replace(/_/g, "-");
  const vozId = (v) => v.voiceURI || v.name;
  const enEspanol = () => voices.filter((v) => /^es(-|$)/i.test(idiomaDe(v)));
  const esLatina = (v) => !/^es(-ES)?$/i.test(idiomaDe(v));
  const loadVoices = () => { voices = synth ? synth.getVoices() : []; pintarVoces(); };
  // Primero la calidad y después el acento: una voz mejorada gana aunque no sea latina; entre voces de la
  // misma calidad, Colombia, luego el resto de Latinoamérica y al final España.
  const ORDEN_VOZ = [/^es-CO/i, /^es-MX/i, /^es-US/i, /^es-419/i, /^es-(?!ES)/i, /^es/i];
  const esMejorada = (v) => /natural|neural|premium|enhanced|mejorad|siri/i.test(v.name || "");
  const puestoDeAcento = (v) => { const i = ORDEN_VOZ.findIndex((p) => p.test(idiomaDe(v))); return i < 0 ? ORDEN_VOZ.length : i; };
  function pickVoice(elegida = store.voz) {
    if (!voices.length) voices = synth ? synth.getVoices() : [];
    const es = enEspanol();
    const fija = elegida && es.find((v) => vozId(v) === elegida);
    if (fija) return fija;
    return [...es].sort((a, b) => esMejorada(b) - esMejorada(a) || puestoDeAcento(a) - puestoDeAcento(b))[0] || null;
  }
  const regiones = (() => { try { return new Intl.DisplayNames(["es"], { type: "region" }); } catch { return null; } })();
  function nombreDeVoz(v) {
    const zona = idiomaDe(v).split("-")[1] || "";
    let region = "";
    try { region = zona ? regiones?.of(zona.toUpperCase()) || zona : ""; } catch { region = zona; }
    return (region ? `Español de ${region}` : "Español") + (v.name && !/^(es|spanish|español)\b/i.test(v.name) ? ` · ${v.name}` : "");
  }
  // La lista de voces de Ajustes: las que este aparato tiene en español, las latinas primero
  function pintarVoces() {
    const sel = $("setVoz");
    if (!sel) return;
    const es = enEspanol().sort((a, b) => esMejorada(b) - esMejorada(a) || puestoDeAcento(a) - puestoDeAcento(b));
    sel.innerHTML = "";
    const auto = document.createElement("option");
    auto.value = ""; auto.textContent = "Automática (la mejor de este aparato, latina si la hay)";
    sel.appendChild(auto);
    for (const v of es) { const o = document.createElement("option"); o.value = vozId(v); o.textContent = nombreDeVoz(v); sel.appendChild(o); }
    sel.value = es.some((v) => vozId(v) === store.voz) ? store.voz : "";
    const aviso = !synth ? "Este navegador no puede hablar."
      : !es.length ? "Este aparato no deja escoger la voz desde aquí. Jarvis le pide la voz latina; si suena de España, instala «Español (Estados Unidos)» en los ajustes del aparato (en Android, en Salida de texto a voz)."
      : !es.some(esLatina) ? "Este aparato solo tiene voz en español de España. Para una latina, instala «Español (Estados Unidos)» en los ajustes del aparato (en Android, en Salida de texto a voz)."
      : "";
    if ($("vozMsg")) $("vozMsg").textContent = aviso;
  }
  if (synth) { loadVoices(); synth.onvoiceschanged = loadVoices; }
  const cleanForSpeech = (t) => t.replace(/https?:\/\/\S+/g, "un enlace").replace(/[*_#`>~]/g, "").replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "").replace(/\s+/g, " ").trim();
  // Parte un texto en frases para decirlas una por una. Un punto dentro de una cifra («3.950») o tras una
  // abreviatura («Sr. Pérez», «p. m.») no corta: partir ahí suena a que la frase arranca dos veces.
  function enFrases(t) {
    const frases = [];
    const corte = /[.!?…]+\s+/g;
    let inicio = 0, m;
    while ((m = corte.exec(t))) {
      const previa = t.slice(inicio, m.index);
      if (m[0].trim() === "." && /(^|\s)\S{1,2}$/.test(previa)) continue;
      if (!/[A-ZÁÉÍÓÚÑ¿¡"«\d]/.test(t[corte.lastIndex] || "")) continue;
      frases.push(t.slice(inicio, corte.lastIndex)); inicio = corte.lastIndex;
    }
    if (inicio < t.length) frases.push(t.slice(inicio));
    return frases.map((f) => f.trim()).filter(Boolean);
  }
  let vozDePrueba = null, velocidadDePrueba = null; // lo elegido en Ajustes mientras se prueba, antes de guardar
  // Cada respuesta lleva su número. Si la interrumpen o llega otra, lo que quedaba de la anterior no sigue
  // hablando. `alCortar` es lo que la respuesta en curso necesita cerrar si la cortan.
  let turnoVoz = 0, alCortar = null;
  function callar({ avisar: avisarCorte = true } = {}) {
    turnoVoz++;
    try { if (synth && (synth.speaking || synth.pending)) synth.cancel(); } catch {}
    const f = alCortar; alCortar = null;
    if (f && avisarCorte) f();
  }
  // `after(cortada)`: se llama una sola vez, al terminar de hablar o, con `cortada = true`, si otra voz la reemplaza
  function speak(text, after) {
    callar();
    const turno = turnoVoz;
    let cerrado = false;
    const done = () => { if (cerrado || turno !== turnoVoz) return; cerrado = true; alCortar = null; reposo(); if (after) after(false); };
    alCortar = () => { if (cerrado) return; cerrado = true; if (after) after(true); };
    if (!synth || !text) { done(); return; }
    const parts = enFrases(cleanForSpeech(text));
    if (!parts.length) { done(); return; }
    const voice = pickVoice(vozDePrueba ?? store.voz);
    let idx = 0;
    setState("speaking", "Hablando…");
    const next = () => {
      if (turno !== turnoVoz) return;
      if (idx >= parts.length) { done(); return; }
      const u = new SpeechSynthesisUtterance(parts[idx++]);
      if (voice) u.voice = voice;
      // Sin lista de voces se pide español latino: con «es-CO», que casi ningún aparato trae, suele salir el de España
      u.lang = (voice && idiomaDe(voice)) || "es-US"; u.rate = velocidadDePrueba ?? store.rate; u.pitch = 0.95;
      // Algunos aparatos avisan dos veces el final de una frase (fin y error): solo cuenta el primero
      let avanzo = false;
      const sigue = () => { if (avanzo) return; avanzo = true; next(); };
      u.onend = sigue; u.onerror = sigue;
      synth.speak(u);
    };
    // Tras cancelar, algunos Android se comen el arranque de la frase siguiente: se les da un respiro
    if (synth.speaking || synth.pending) setTimeout(next, 120); else next();
  }

  // ---------- Micrófono: grabar + Whisper en el servidor ----------
  let listening = false, mediaStream = null, recorder = null, chunks = [], vadTimer = null, discardRecording = false, pausedForListening = false;
  const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  const pickMime = () => ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => window.MediaRecorder.isTypeSupported?.(m)) || "";

  async function startListening(opts = {}) {
    if (listening || busy) return;
    followUp = Boolean(opts.followUp);
    if (DEMO) { setState("", "En la demostración Jarvis no escucha. Abre el panel sin “?demo” para hablarle"); return; }
    if (!canRecord) { setState("error", "Este navegador no deja usar el micrófono"); return; }
    if (!serverVoice) { setState("error", "Falta la voz del servidor (GROQ_API_KEY)"); return; }
    callar({ avisar: false }); // si Jarvis estaba hablando, se calla de verdad: no sigue con la frase siguiente
    if (player.isPlaying()) { player.pause(); pausedForListening = true; }
    wakePause();
    try {
      if (!mediaStream) mediaStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch {
      setState("error", "Sin permiso de micrófono"); wakeResume(); return;
    }
    const mime = pickMime();
    recorder = new MediaRecorder(mediaStream, mime ? { mimeType: mime } : undefined);
    chunks = []; discardRecording = false;
    recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    recorder.onstop = onRecordingStop;
    recorder.start(250);
    listening = true;
    $("btnMic").setAttribute("aria-pressed", "true");
    setState("listening", followUp ? "Te sigo escuchando…" : "Te escucho…");
    startVad();
  }
  function startVad() {
    const started = Date.now();
    let heardVoice = false, lastVoice = Date.now(), voiceMs = 0, floor = 0.02, smooth = 0;
    let analyser = null, data = null;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      audioCtx.resume?.();
      const src = audioCtx.createMediaStreamSource(mediaStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      src.connect(analyser);
      data = new Float32Array(analyser.fftSize);
    } catch { analyser = null; }

    clearInterval(vadTimer);
    vadTimer = setInterval(() => {
      const now = Date.now();
      if (analyser) {
        if (analyser.getFloatTimeDomainData) analyser.getFloatTimeDomainData(data);
        else { const b = new Uint8Array(data.length); analyser.getByteTimeDomainData(b); for (let i = 0; i < b.length; i++) data[i] = (b[i] - 128) / 128; }
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        const rms = Math.sqrt(sum / data.length);
        avisar("voz", { nivel: Math.min(1, rms / 0.12) }); // volumen real, para que el núcleo se mueva con la voz
        // El umbral se adapta al ruido del lugar: en silencio capta voz baja o lejana,
        // con televisor o ventilador no se queda grabando para siempre.
        smooth = smooth ? smooth * 0.7 + rms * 0.3 : rms;
        floor = Math.min(smooth, floor * 1.002 + 0.00001);
        const umbral = Math.min(0.09, Math.max(0.01, floor * 3));
        if (rms > umbral) { voiceMs += 50; if (voiceMs >= 150) { heardVoice = true; lastVoice = now; } }
        else voiceMs = Math.max(0, voiceMs - 25);
        // Pausa para terminar: 1,8 s (da tiempo de pensar a mitad de frase)
        if (heardVoice && now - lastVoice > 1800) return stopRecording();
        if (!heardVoice && now - started > (followUp ? 6000 : 7000)) { discardRecording = true; return stopRecording(); }
      } else if (now - started > 10000) {
        return stopRecording(); // sin medidor de volumen: corta a los 10 s
      }
      if (now - started > 45000) stopRecording();
    }, 50);
  }
  function stopRecording() {
    clearInterval(vadTimer); vadTimer = null;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }
  async function onRecordingStop() {
    listening = false;
    $("btnMic").setAttribute("aria-pressed", "false");
    const type = recorder?.mimeType || chunks[0]?.type || "audio/webm";
    const blob = new Blob(chunks, { type }); chunks = [];
    if (discardRecording || blob.size < 1500) { if (!followUp) setState("", "No te escuché"); if (pausedForListening) { pausedForListening = false; player.resume(); } afterTurn(); return; }
    setState("thinking", "Transcribiendo…");
    try {
      const res = await fetch("/api/transcribe", { method: "POST", headers: { "Content-Type": type.split(";")[0], Authorization: "Bearer " + store.key }, body: blob });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      const text = (data.text || "").trim().replace(/^(oye |hey |ok )?jarvis[,.!]?\s*/i, "");
      if (!text) { if (!followUp) setState("", "No te escuché"); if (pausedForListening) { pausedForListening = false; player.resume(); } afterTurn(); return; }
      // Despedidas cortas cierran la conversación: Jarvis responde y no sigue escuchando
      if (text.split(/\s+/).length <= 6 && /(^|\b)(gracias|eso es todo|nada m[aá]s|hasta luego|chao|adi[oó]s|buenas noches)\b/i.test(text)) endConv = true;
      send(text);
    } catch (err) {
      setState("error", "No pude transcribir: " + err.message);
      setTimeout(afterTurn, 2500);
    }
  }
  $("btnMic").addEventListener("click", () => { unlockAudio(); listening ? stopRecording() : startListening(); });

  // ---------- Palabra de activación “Jarvis” (Picovoice Porcupine, corre en la tablet) ----------
  const PV = {
    porcupine: "https://unpkg.com/@picovoice/porcupine-web@3.0.3/dist/iife/index.js",
    wvp: "https://unpkg.com/@picovoice/web-voice-processor@4.0.9/dist/iife/index.js",
    model: "https://cdn.jsdelivr.net/gh/Picovoice/porcupine@v3.0/lib/common/porcupine_params.pv",
  };
  let wakeWorker = null, wakeActive = false, wakeLoading = false, wakePaused = false;
  const loadScript = (src) => new Promise((ok, fail) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => fail(new Error("No cargó " + src)); document.head.appendChild(s); });

  async function ensureWakeWord() {
    if (wakeActive || wakeLoading || !store.wakeOn || !wakeKey || !serverVoice) return;
    wakeLoading = true;
    try {
      if (!window.PorcupineWeb) await loadScript(PV.porcupine);
      if (!window.WebVoiceProcessor) await loadScript(PV.wvp);
      wakeWorker = await window.PorcupineWeb.PorcupineWorker.create(
        wakeKey,
        [{ builtin: window.PorcupineWeb.BuiltInKeyword.Jarvis, sensitivity: 0.6 }],
        () => { if (!listening && !busy) { beepShort(); startListening(); } },
        { publicPath: PV.model },
      );
      await window.WebVoiceProcessor.WebVoiceProcessor.subscribe(wakeWorker);
      wakeActive = true;
      setState("", `Di “${assistantName}” o toca ${BOTON}`);
    } catch (err) {
      console.warn("Palabra de activación no disponible:", err);
      setState("", `Toca ${BOTON} para hablar`);
    } finally {
      wakeLoading = false;
    }
  }
  async function wakePause() {
    if (!wakeActive || wakePaused) return;
    wakePaused = true;
    try { await window.WebVoiceProcessor.WebVoiceProcessor.unsubscribe(wakeWorker); } catch {}
  }
  async function wakeResume() {
    if (!wakeActive || !wakePaused) return;
    wakePaused = false;
    try { await window.WebVoiceProcessor.WebVoiceProcessor.subscribe(wakeWorker); } catch {}
  }
  function beepShort() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t0 = audioCtx.currentTime;
      o.frequency.value = 1200; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
      o.connect(g).connect(audioCtx.destination); o.start(t0); o.stop(t0 + 0.13);
    } catch {}
  }

  // ---------- Reproductor ----------
  const player = (() => {
    const box = $("player"), vidBox = $("playerVideo"), audio = $("playerAudio");
    let yt = null, ytReady = null, kind = null;
    const loadYT = () => ytReady || (ytReady = new Promise((resolve) => {
      window.onYouTubeIframeAPIReady = () => resolve(window.YT);
      const tag = document.createElement("script"); tag.src = "https://www.youtube.com/iframe_api"; tag.onerror = () => resolve(null); document.head.appendChild(tag);
    }));
    function show(media) {
      $("playerTitle").textContent = media.titulo || ""; $("playerSub").textContent = media.subtitulo || "";
      const img = $("playerImg"); img.hidden = !media.imagen; if (media.imagen) img.src = media.imagen;
      box.hidden = false;
    }
    const stopVideo = () => { try { yt?.stopVideo(); } catch {} vidBox.hidden = true; document.body.classList.remove("video-open"); };
    const stopAudio = () => { audio.pause(); audio.hidden = true; };
    const ended = () => { if (!kind) return; kind = null; afterTurn(); };
    audio.addEventListener("ended", ended);
    return {
      isPlaying() {
        if (kind === "audio") return !audio.paused && !audio.ended;
        if (kind === "youtube") { try { return [1, 3].includes(yt?.getPlayerState()); } catch { return false; } }
        return false;
      },
      pause() { if (kind === "audio") audio.pause(); else if (kind === "youtube") try { yt.pauseVideo(); } catch {} },
      resume() { if (kind === "audio") audio.play().catch(() => {}); else if (kind === "youtube") try { yt.playVideo(); } catch {} },
      seek(d) { if (kind === "audio") audio.currentTime = Math.max(0, audio.currentTime + d); else if (kind === "youtube") try { yt.seekTo(Math.max(0, yt.getCurrentTime() + d), true); } catch {} },
      close() { stopVideo(); stopAudio(); kind = null; box.hidden = true; },
      async playYouTube(media) {
        stopAudio(); show(media); vidBox.hidden = false; document.body.classList.add("video-open"); kind = "youtube";
        const YT = await loadYT();
        if (!YT) { $("ytFrame").outerHTML = `<iframe id="ytFrame" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(media.id)}?autoplay=1&playsinline=1&rel=0" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>`; return; }
        if (yt) { yt.loadVideoById(media.id); return; }
        yt = new YT.Player("ytFrame", { videoId: media.id, playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 }, events: { onReady: (e) => e.target.playVideo(), onStateChange: (e) => { if (e.data === 0) ended(); } } });
      },
      playAudio(media) { stopVideo(); show(media); audio.hidden = false; kind = "audio"; audio.src = media.url; audio.play().catch(() => setState("", "Toca ▶ para reproducir")); },
    };
  })();
  function applyMedia(media) {
    if (!media) return;
    if (media.tipo === "youtube") player.playYouTube(media);
    else if (media.tipo === "audio") player.playAudio(media);
    else if (media.tipo === "refrescar") refreshPart(media.que);
    else if (media.tipo === "control") {
      const s = media.segundos || 30;
      if (media.accion === "pausar") player.pause();
      else if (media.accion === "reanudar") player.resume();
      else if (media.accion === "detener") player.close();
      else if (media.accion === "adelantar") { player.seek(s); player.resume(); }
      else if (media.accion === "retroceder") { player.seek(-s); player.resume(); }
    }
  }
  $("btnPlayerClose").addEventListener("click", () => { player.close(); pausedForListening = false; });

  // Android/Chrome exige un toque antes de poder sonar: lo tomamos del primer toque en la pantalla
  let unlocked = false;
  function unlockAudio() {
    if (unlocked) return; unlocked = true;
    try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume?.(); } catch {}
    try { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; synth?.speak(u); } catch {}
  }
  document.addEventListener("pointerdown", unlockAudio, { once: true });

  // ---------- Ajustes ----------
  $("btnSettings").addEventListener("click", () => {
    $("setKey").value = store.key; $("setWake").checked = store.wakeOn; $("setConv").checked = store.convOn; $("setVoice").checked = store.voiceOn;
    $("setRate").value = store.rate; $("rateLabel").textContent = store.rate.toFixed(2);
    pintarVoces();
    api("/api/health").then((h) => {
      $("photoRow").hidden = h.rol !== "admin" || !espacios.length;
      $("photoRoom").innerHTML = "";
      for (const e of espacios) { const o = document.createElement("option"); o.value = e.id; o.textContent = e.nombre; if (e.id === currentRoom) o.selected = true; $("photoRoom").appendChild(o); }
      $("healthInfo").textContent = (h.rol === "admin" ? "⚠ Estás usando la clave principal. Para la tablet usa PANEL_PASSWORD. " : "Clave del panel (permisos limitados). ") + `Herramientas: ${h.herramientas.join(", ")}.`;
    }).catch(() => { $("healthInfo").textContent = ""; });
    dlg.showModal();
  });
  $("setRate").addEventListener("input", (e) => ($("rateLabel").textContent = Number(e.target.value).toFixed(2)));
  // Probar la voz elegida sin guardarla todavía
  $("btnProbarVoz")?.addEventListener("click", () => {
    if (busy || !synth) return;
    vozDePrueba = $("setVoz")?.value || ""; velocidadDePrueba = Number($("setRate").value) || 1;
    // La frase no lleva el nombre del asistente para que no se despierte a sí mismo
    speak("Hola. Así sueno con esta voz. Dime si te gusta o prueba con otra.", () => { vozDePrueba = null; velocidadDePrueba = null; });
  });
  $("btnSaveSettings").addEventListener("click", () => {
    store.key = $("setKey").value.trim(); store.wakeOn = $("setWake").checked; store.convOn = $("setConv").checked; store.voiceOn = $("setVoice").checked; store.rate = Number($("setRate").value);
    if ($("setVoz")) store.voz = $("setVoz").value;
    if (!store.wakeOn && wakeActive) location.reload();
    refresh();
  });
  // La foto se reduce en el navegador (máx. 1920 px) antes de subirla
  $("photoFile").addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    const id = $("photoRoom").value;
    $("photoMsg").textContent = "Subiendo…";
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.84));
      const res = await fetch(`/api/espacio/${id}/foto`, { method: "POST", headers: { "Content-Type": "image/jpeg", Authorization: "Bearer " + store.key }, body: blob });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `Error ${res.status}`);
      $("photoMsg").textContent = "Foto guardada.";
      $("roomBg").dataset.key = "";
      pollCasa();
    } catch (err) { $("photoMsg").textContent = "No se pudo: " + err.message; }
  });
  $("btnReset").addEventListener("click", async () => {
    try { await api("/api/reset", { sessionId: store.sessionId }); } catch {}
    store.resetSession(); showTranscript("", ""); dlg.close();
  });

  // Mantener la pantalla encendida (si el navegador lo permite; Fully Kiosk lo maneja aparte)
  async function keepAwake() { try { await navigator.wakeLock?.request("screen"); } catch {} }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { keepAwake(); refresh(); } });
  keepAwake();

  // Lo que otra pantalla necesita para dibujar la casa a su manera sin repetir esta lógica
  window.JarvisPanel = {
    get espacios() { return espacios; },
    get caida() { return casaCaida; },
    get datos() { return panelData; },
    get estado() { return ui; },
    get pendientes() { return pending; },
    get demo() { return DEMO; },
    SWITCHABLE, isOn, sinDato, act, toggle, showRoom, send, fotoDe, refresh,
    sondear: pollCasa, // vuelve a preguntar cómo está la casa
    hablar() { unlockAudio(); listening ? stopRecording() : startListening(); },
  };

  if (!store.key && !DEMO) dlg.showModal();
  if (DEMO) setState("", "Demostración: toca los espacios");
  refresh();
})();
