/* Centro de control: dibuja la casa y el estado de Jarvis con la identidad nueva.
   La lógica (voz, casa, listas, reproductor) es la misma del panel anterior y vive en /panel.js; aquí no se repite.
   Esta pantalla escucha sus avisos y pinta. Nada de lo que muestra es simulado: si un dato no llega, lo dice. */
(() => {
  const $ = (id) => document.getElementById(id);
  const P = () => window.JarvisPanel; // lo publica /panel.js, que carga después de este archivo
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const NUBE = '<path d="M7 15h10a4 4 0 0 0 .7-7.94A6 6 0 0 0 6.1 8.2 3.5 3.5 0 0 0 7 15z"/>';
  const I = {
    lampara: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.3 1 2.2h5.2c0-.9.4-1.7 1-2.2A6 6 0 0 0 12 3z"/>',
    ajustes: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    cerrar: '<path d="M6 6l12 12M18 6 6 18"/>',
    play: '<path d="M8 5.5v13l10.5-6.5z"/>',
    musica: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
    podcast: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
    noticias: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M7 9h5v4H7zM15 9h2.5M15 13h2.5M7 16h10.5"/>',
    receta: '<path d="M5 10h14v6a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM3 12h2M19 12h2M9.5 6.5c0-1 1-1 1-2M14 6.5c0-1 1-1 1-2"/>',
    // Clima
    sol: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>',
    solnube: '<path d="M8 3.5V5M3 9.5h1.5M4.6 6.1l1 1M11.4 6.1l-1 1M5.8 10.6a3 3 0 0 1 5-2.6"/><path d="M8.5 19.5h8a3.5 3.5 0 0 0 .6-6.95 5 5 0 0 0-9.5 1.05 3 3 0 0 0 .9 5.9z"/>',
    nube: '<path d="M7 18.5h10a4 4 0 0 0 .7-7.94A6 6 0 0 0 6.1 11.7 3.5 3.5 0 0 0 7 18.5z"/>',
    niebla: '<path d="M6.5 13h11a3.5 3.5 0 0 0 .2-6.99A5.5 5.5 0 0 0 7.2 7.2 3 3 0 0 0 6.5 13z"/><path d="M4 16.5h16M6 20h12"/>',
    lluvia: NUBE + '<path d="m8.5 18-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/>',
    tormenta: NUBE + '<path d="m12.5 15-2.5 3.5h3L11.5 22"/>',
    // Espacios, según su nombre
    cama: '<path d="M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M3 15.5h18M3 18v1.5M21 18v1.5M6 10V7.5A1.5 1.5 0 0 1 7.5 6h9A1.5 1.5 0 0 1 18 7.5V10"/>',
    gota: '<path d="M12 3.5c3 3.6 5.5 6.6 5.5 10a5.5 5.5 0 0 1-11 0c0-3.4 2.5-6.4 5.5-10z"/>',
    lavadora: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="13.5" r="4"/><path d="M8 6.5h2M15.5 6.5h.5"/>',
    puerta: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M4 21h16"/><circle cx="14.5" cy="12" r=".9"/>',
    sofa: '<path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3zM6 18v2M18 18v2"/>',
    casa: '<path d="m3 11 9-7 9 7M5.5 9.5V20h13V9.5"/>',
  };
  const iconoDeEspacio = (nombre) => {
    const n = String(nombre).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (/ban|ducha/.test(n)) return "gota";
    if (/hab|alcoba|cuarto|dormitorio/.test(n)) return "cama";
    if (/lavand|ropas|lavadero/.test(n)) return "lavadora";
    if (/cocina/.test(n)) return "receta";
    if (/sala|salon|comedor|estar|estudio/.test(n)) return "sofa";
    if (/pasillo|corredor|entrada|hall/.test(n)) return "puerta";
    return "casa";
  };
  const iconoDeClima = (c) => (c === 0 ? "sol" : c <= 2 ? "solnube" : c === 3 ? "nube" : c <= 48 ? "niebla" : c >= 95 ? "tormenta" : (c >= 51 && c <= 67) || (c >= 80 && c <= 82) ? "lluvia" : "nube");
  const plural = (n, uno, varios) => (n === 1 ? uno : varios.replace("#", n));

  // ---------- Botones con icono ----------
  $("btnSettings").innerHTML = svg(I.ajustes);
  $("cierra").innerHTML = svg(I.cerrar);
  $("btnPlayerClose").innerHTML = svg(I.cerrar);
  $("mediaForm").querySelector("button").innerHTML = svg(I.play);
  for (const b of $("mediaQuick").querySelectorAll("button[data-i]")) b.insertAdjacentHTML("afterbegin", svg(I[b.dataset.i]));

  // ---------- El núcleo y sus siete estados ----------
  // El estado sale de señales reales: lo que hace el micrófono, lo que el servidor dice que Jarvis hace,
  // las órdenes a la casa que siguen en curso y la conexión.
  const ETIQUETA = { reposo: "En reposo", escuchando: "Escuchando", procesando: "Procesando", respondiendo: "Respondiendo", ejecutando: "Ejecutando", error: "Error", desconectado: "Desconectado" };
  const nucleo = window.Nucleo.montar($("cv"));
  const jarvis = $("jarvis");
  let ui = { state: "", text: "", clase: "" }, pendientes = 0, faseActual = "", ejecutaDesde = 0, relojFase = null, relojCierre = null, relojOlvido = null;

  function faseReal() {
    if (!navigator.onLine || ui.clase === "desconectado") return "desconectado";
    if (ui.state === "error") return "error";
    if (ui.state === "listening") return "escuchando";
    if (ui.clase === "ejecutando" || pendientes > 0) return "ejecutando";
    if (ui.state === "thinking") return "procesando";
    if (ui.state === "speaking") return "respondiendo";
    return "reposo";
  }
  function pintarFase() {
    let f = faseReal();
    // Una orden a la casa puede durar un instante: se deja ver al menos medio segundo para que se alcance a leer
    clearTimeout(relojFase);
    const falta = 600 - (performance.now() - ejecutaDesde);
    if (faseActual === "ejecutando" && (f === "reposo" || f === "procesando") && falta > 0) { relojFase = setTimeout(pintarFase, falta); f = "ejecutando"; }
    pintarConexion();
    document.body.classList.toggle("orden", f === "ejecutando" && ui.clase !== "ejecutando"); // orden dada con un botón: se dice qué pasa
    if (f === faseActual) return;
    if (f === "ejecutando") ejecutaDesde = performance.now();
    faseActual = f;
    nucleo.estado(f);
    $("fase").textContent = ETIQUETA[f];
    for (const e of window.Nucleo.ESTADOS) document.body.classList.toggle("est-" + e, e === f);
    // Acoplado: la hoja se abre sola mientras hay conversación y se recoge un rato después
    clearTimeout(relojCierre); clearTimeout(relojOlvido);
    if (["escuchando", "procesando", "respondiendo"].includes(f) || (f === "ejecutando" && ui.clase === "ejecutando")) abrir();
    else if (f === "reposo") {
      relojCierre = setTimeout(cerrar, 15_000);
      // Tras tres minutos en calma, la última conversación deja paso al saludo
      relojOlvido = setTimeout(() => { $("transcript").textContent = ""; $("sources").hidden = true; }, 180_000);
    }
  }
  document.addEventListener("jarvis:estado", (e) => { ui = e.detail; pintarFase(); });
  document.addEventListener("jarvis:accion", (e) => { pendientes = e.detail.pendientes; pintarFase(); });
  document.addEventListener("jarvis:voz", (e) => nucleo.voz(e.detail.nivel));
  addEventListener("online", pintarFase);
  addEventListener("offline", pintarFase);

  // ---------- Jarvis acoplado (pantallas angostas y dentro de un espacio) ----------
  const angosto = matchMedia("(max-width: 899px), (orientation: portrait)");
  function acoplar() {
    const si = angosto.matches || document.body.classList.contains("room-open");
    jarvis.classList.toggle("acoplado", si);
    if (!si) jarvis.classList.remove("ab");
  }
  const abrir = () => { if (jarvis.classList.contains("acoplado")) jarvis.classList.add("ab"); };
  const cerrar = () => jarvis.classList.remove("ab");
  angosto.addEventListener("change", acoplar);
  new MutationObserver(acoplar).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  $("btnMic").addEventListener("click", abrir);
  $("habla").addEventListener("click", abrir);
  $("cierra").addEventListener("click", (e) => { e.stopPropagation(); clearTimeout(relojCierre); cerrar(); });
  document.addEventListener("pointerdown", (e) => { if (!jarvis.contains(e.target)) cerrar(); });
  acoplar();

  // ---------- Conexión ----------
  function pintarConexion() {
    const p = P();
    let texto = "Conectando…", clase = "";
    if (!navigator.onLine) { texto = "Sin internet"; clase = "con-mal"; }
    else if (ui.clase === "desconectado" && /Jarvis/.test(ui.text)) { texto = "Sin conexión con Jarvis"; clase = "con-mal"; }
    else if (p?.caida) { texto = "La casa no responde"; clase = "con-mal"; }
    else if (p?.datos) { texto = p.espacios.length ? "Casa conectada" : "Jarvis conectado"; clase = "con-ok"; }
    $("con").textContent = texto;
    document.body.classList.toggle("con-ok", clase === "con-ok");
    document.body.classList.toggle("con-mal", clase === "con-mal");
  }

  // ---------- La casa: una tarjeta por espacio ----------
  const esLuz = (d) => d.tipo === "luz" || d.dominio === "light";
  const columnas = (n) => (n <= 3 ? Math.max(1, n) : n === 4 ? 2 : n <= 6 ? 3 : n <= 8 ? 4 : 5);
  const tarjetas = new Map(); // id del espacio -> { el, foto }

  function crearTarjeta(e) {
    const el = document.createElement("div");
    el.className = "c nf";
    el.innerHTML = `<div class="f"></div><div class="ic">${svg(I[iconoDeEspacio(e.nombre)])}</div><button type="button" class="n"><span></span><small></small></button><button type="button" class="l">${svg(I.lampara)}</button>`;
    el.querySelector(".n span").textContent = e.nombre;
    const actual = () => P().espacios.find((x) => x.id === e.id);
    el.querySelector(".n").addEventListener("click", () => P().showRoom(e.id));
    // La lámpara enciende o apaga las luces del espacio. La orden sale por el mismo camino comprobado del panel.
    el.querySelector(".l").addEventListener("click", () => {
      const p = P(), esp = actual();
      if (!esp) return;
      const luces = esp.dispositivos.filter((d) => esLuz(d) && !p.sinDato(d));
      const encendidas = luces.filter(p.isOn);
      if (encendidas.length) p.act(encendidas.map((d) => d.entity_id), "turn_off", null, (x) => { x.estado = "off"; });
      else if (luces.length) p.act(luces.map((d) => d.entity_id), "turn_on", null, (x) => { x.estado = "on"; });
    });
    tarjetas.set(e.id, { el, foto: undefined });
    return el;
  }
  function actualizarTarjeta(e) {
    const p = P(), t = tarjetas.get(e.id), el = t.el;
    const manejables = e.dispositivos.filter((d) => p.SWITCHABLE.includes(d.dominio));
    const luces = manejables.filter(esLuz), otros = manejables.filter((d) => !esLuz(d));
    const lucesOn = luces.filter(p.isOn).length, otrosOn = otros.filter(p.isOn).length;
    const sin = manejables.filter(p.sinDato).length;
    const todoSin = manejables.length > 0 && sin === manejables.length;
    const encendido = luces.length ? lucesOn > 0 : otrosOn > 0;
    el.classList.toggle("on", encendido);
    el.classList.toggle("sin", todoSin);

    // Corto, para que quepa en una línea de la tarjeta
    let texto = lucesOn && otrosOn ? `${lucesOn + otrosOn} encendidos`
      : lucesOn ? plural(lucesOn, "Luz encendida", "# luces encendidas")
      : otrosOn ? plural(otrosOn, "1 aparato encendido", "# aparatos encendidos") : "";
    if (todoSin) texto = "Sin conexión";
    else if (!manejables.length) texto = plural(e.dispositivos.length, "1 equipo", "# equipos");
    else if (!texto) texto = luces.length && !otros.length ? (luces.length === 1 ? "Luz apagada" : "Luces apagadas") : "Todo apagado";
    else if (sin) texto += ` · ${sin} sin conexión`;
    el.querySelector(".n small").textContent = texto;
    el.querySelector(".n").setAttribute("aria-label", `${e.nombre}: ${texto}. Abrir`);

    const boton = el.querySelector(".l");
    const disponibles = luces.filter((d) => !p.sinDato(d)).length;
    boton.hidden = !luces.length; // sin luces conectadas no hay botón: nada de interruptores de mentira
    boton.disabled = !disponibles;
    boton.setAttribute("aria-pressed", String(lucesOn > 0));
    boton.setAttribute("aria-label", `${lucesOn ? "Apagar" : "Encender"} ${luces.length === 1 ? "la luz" : "las luces"} de ${e.nombre}`);

    if (t.foto !== e.foto) {
      t.foto = e.foto;
      p.fotoDe(e).then((url) => {
        if (t.foto !== e.foto) return;
        el.classList.toggle("nf", !url);
        el.querySelector(".f").style.backgroundImage = url ? `url("${url}")` : "";
      });
    }
  }
  function pintarCasa() {
    const p = P();
    if (!p) return;
    const lista = p.espacios, caja = $("cuartos");
    const ids = lista.map((e) => e.id).join("|");
    if (caja.dataset.ids !== ids) {
      caja.dataset.ids = ids;
      caja.textContent = ""; tarjetas.clear();
      for (const e of lista) caja.appendChild(crearTarjeta(e));
      caja.style.setProperty("--cols", columnas(lista.length));
    }
    for (const e of lista) actualizarTarjeta(e);
    caja.dataset.vacio = p.caida ? "La casa no responde. Mientras vuelve, usa los interruptores de la pared." : p.datos ? "Aún no hay espacios con aparatos conectados." : "Conectando con la casa…";

    // Resumen: solo lo que la casa informa
    const todos = lista.flatMap((e) => e.dispositivos).filter((d) => p.SWITCHABLE.includes(d.dominio));
    const lucesOn = todos.filter((d) => esLuz(d) && p.isOn(d)).length, otrosOn = todos.filter((d) => !esLuz(d) && p.isOn(d)).length;
    const sin = todos.filter(p.sinDato).length;
    let titulo;
    if (p.caida) titulo = "La casa no responde";
    else if (!lista.length) titulo = p.datos ? "Sin espacios conectados" : "\u00a0";
    else if (lucesOn) titulo = plural(lucesOn, "1 luz encendida", "# luces encendidas");
    else if (otrosOn) titulo = plural(otrosOn, "1 aparato encendido", "# aparatos encendidos");
    else titulo = sin === todos.length && todos.length ? "Sin conexión con los equipos" : "Todo apagado";
    $("cuenta").textContent = titulo;
    const detalle = [];
    if (lista.length) detalle.push(plural(lista.length, "1 espacio", "# espacios"));
    if (lucesOn && otrosOn) detalle.push(plural(otrosOn, "1 aparato más encendido", "# aparatos más encendidos"));
    if (sin && !p.caida) detalle.push(plural(sin, "1 equipo sin conexión", "# equipos sin conexión"));
    if (p.caida) detalle.push("No se sabe cómo están los equipos");
    $("equipos").textContent = detalle.join(" · ") || "\u00a0";
    $("btnHouseOff").disabled = !(lucesOn + otrosOn);
    pintarConexion();
  }
  document.addEventListener("jarvis:casa", pintarCasa);

  // ---------- Saludo, frases y clima ----------
  function pintarDatos() {
    const d = P()?.datos;
    const hora = new Date().getHours();
    const partes = [hora < 12 ? "Buenos días." : hora < 19 ? "Buenas tardes." : "Buenas noches."];
    const agenda = Array.isArray(d?.agenda) ? d.agenda : null, clima = d?.clima && !d.clima.error ? d.clima : null;
    if (agenda) {
      const ahora = hora * 60 + new Date().getMinutes();
      const sigue = agenda.find((e) => { const m = String(e.inicio).match(/(\d{2}):(\d{2})/); return m && Number(m[1]) * 60 + Number(m[2]) >= ahora; });
      if (sigue) partes.push(`Sigue en la agenda: ${sigue.titulo}, a las ${String(sigue.inicio).match(/\d{2}:\d{2}/)[0]}.`);
      else if (!agenda.length) partes.push("No hay nada en la agenda de hoy.");
    }
    if (clima && clima.hoy?.lluvia >= 50) partes.push(`Hay ${clima.hoy.lluvia} % de probabilidad de lluvia.`);
    $("saludo").textContent = partes.join(" ");

    // Frases para probar: solo de lo que de verdad está conectado
    const frases = [];
    if (P()?.espacios.length) frases.push("¿Qué luces están encendidas?");
    if (agenda) frases.push("¿Qué hay en la agenda de mañana?");
    if (clima) frases.push("¿Va a llover hoy?");
    if (frases.length < 3) frases.push("Pon un temporizador de diez minutos");
    const caja = $("frases");
    if (caja.dataset.f !== frases.join("|")) {
      caja.dataset.f = frases.join("|");
      caja.textContent = "";
      for (const f of frases.slice(0, 3)) {
        const b = document.createElement("button");
        b.type = "button"; b.textContent = `«${f}»`;
        b.addEventListener("click", () => P().send(f));
        caja.appendChild(b);
      }
    }
    $("wIco").innerHTML = clima ? svg(I[iconoDeClima(Number(clima.codigo))]) : "";
    $("weather").classList.toggle("sin-clima", !clima); // sin dato del clima no se muestran guiones sueltos
    pintarConexion();
  }
  document.addEventListener("jarvis:panel", () => { pintarDatos(); pintarCasa(); });
  setInterval(pintarDatos, 60_000);
  // En el inicio la casa se consulta cada 5 s, para que un interruptor tocado en la pared se vea pronto.
  // (Dentro de un espacio ya lo hace la lógica compartida. El servidor responde de memoria: no carga a Home Assistant.)
  setInterval(() => { if (!document.body.classList.contains("room-open")) P()?.sondear(); }, 5000);

  document.addEventListener("DOMContentLoaded", () => { ui = P()?.estado || ui; pintarFase(); pintarDatos(); pintarCasa(); });
})();
