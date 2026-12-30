// Diagnóstico de escucha: la ventana de Ajustes para saber por qué Jarvis oye mal.
// Tres partes: el micrófono en vivo (nivel, ruido del lugar, voz detectada), una prueba guiada a distintas
// distancias (qué entendió el motor, cuánto acertó, cuánto tardó) y el registro por etapas de los últimos
// turnos (audio, texto reconocido, texto enviado a la IA, herramienta elegida, resultado).
// No guarda audio. El texto de las pruebas vuelve a esta pantalla y no se guarda en el servidor.
// La comparten el centro de control y el panel anterior; el micrófono lo maneja /panel.js (JarvisPanel.escucha).
(() => {
  "use strict";

  const h = (etiqueta, props = {}, ...hijos) => {
    const el = document.createElement(etiqueta);
    for (const [k, v] of Object.entries(props)) {
      if (k === "clase") el.className = v; else if (k === "texto") el.textContent = v;
      else if (/^al[A-Z]/.test(k)) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) el.setAttribute(k, ""); else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const x of hijos.flat()) if (x != null && x !== false) el.append(x);
    return el;
  };

  // Frases de prueba: órdenes y preguntas como las de todos los días, sin nombres de personas ni números
  // (un número puede escribirse de varias maneras y falsearía la cuenta de aciertos).
  const FRASES = [
    "Enciende la luz del pasillo",
    "Apaga todas las luces de la casa",
    "¿Qué luces están encendidas?",
    "Agrega leche, huevos y pan a la lista de mercado",
    "¿Cómo va a estar el clima mañana por la tarde?",
    "Pon una alarma para mañana temprano",
    "Recuérdame sacar la basura esta noche",
    "Pon música tranquila para trabajar",
    "¿Qué tengo en la agenda para mañana?",
    "Cuéntame las noticias más importantes de hoy",
  ];
  const DISTANCIAS = [["0.5", "0,5 m"], ["1", "1 m"], ["2", "2 m"], ["3", "3 m"]];
  const PERFILES = {
    todos: ["Todos", "Como escucha Jarvis hoy: cancelación de eco, supresión de ruido y ganancia automática."],
    sin_ruido: ["Sin supresión de ruido", "Deja el eco y la ganancia, y quita el filtro de ruido, que a distancia puede recortar la voz."],
    ninguno: ["Ninguno", "El micrófono tal como suena, sin ningún filtro del aparato."],
  };
  const PESTANAS = [["microfono", "Micrófono"], ["prueba", "Prueba"], ["registro", "Registro"]];
  const SERVICIO = { groq: "Groq", openai: "OpenAI" };
  const CORTE = { silencio: "terminó tras el silencio de espera", toque: "la terminó un toque", tope: "llegó al tope de 45 s", sin_voz: "no oyó voz y se descartó sin enviarla", sin_medidor: "sin medidor de volumen, cortó a los 10 s" };
  const FALLO = { limite: "El servicio de transcripción llegó a su límite de uso. Espera un momento y vuelve a intentar.", clave: "El servicio de transcripción rechazó la clave del servidor.", servicio: "El servicio de transcripción no respondió.", sin_servicio: "El servidor no tiene un servicio de transcripción configurado.", sin_audio: "No llegó audio al servidor." };
  const NO_SE_PUDO = { ocupado: "Jarvis está ocupado con otra cosa. Espera a que termine y vuelve a intentar.", permiso: "Este aparato no dio permiso para usar el micrófono.", sin_microfono: "Este navegador no deja usar el micrófono." };

  const num = (v, dec = 1) => (v == null || !Number.isFinite(v) ? "sin dato" : v.toLocaleString("es-CO", { maximumFractionDigits: dec }));
  const dB = (v) => (v == null || !Number.isFinite(v) ? "sin dato" : num(v, 1) + " dB");
  const tiempo = (ms) => (ms == null || !Number.isFinite(ms) ? "sin dato" : ms < 1000 ? Math.round(ms) + " ms" : num(ms / 1000, 1) + " s");
  const aDb = (lineal) => (lineal > 0 ? Math.max(-100, 20 * Math.log10(lineal)) : -100); // por debajo de −100 dB es silencio digital
  const enBarra = (db) => Math.max(0, Math.min(100, ((db + 70) / 70) * 100)); // la barra va de −70 dB a 0 dB
  const modelo = (m) => String(m || "").replace(/^whisper-/, "Whisper ").replace(/-/g, " ");
  const siNo = (v) => (v === true ? "sí" : v === false ? "no" : "sin dato");
  // La seguridad la informa el propio motor: 0 es total y baja hacia números negativos. Los cortes son orientativos.
  const seguridad = (v) => (v == null ? "sin dato" : `${v >= -0.35 ? "alta" : v >= -0.6 ? "media" : "baja"} (${num(v, 2)})`);
  const margenDe = (voz, ruido) => (voz != null && ruido != null ? voz - ruido : null);
  const consejoDe = (voz, ruido) => {
    const m = margenDe(voz, ruido);
    if (m == null) return "Habla como le hablarías a Jarvis, desde donde sueles estar.";
    const nota = " Es una orientación, no una medida de precisión.";
    if (m < 10) return "El ruido del lugar casi tapa la voz: así es difícil que el motor acierte." + nota;
    if (m < 20) return "La voz llega con poco margen sobre el ruido: puede fallar con frases largas o voz baja." + nota;
    return "La voz llega clara al micrófono." + nota;
  };

  let mic = null, dlg = null, p = {};
  let pestana = "microfono", perfil = "todos", distancia = "1", indice = 0, libre = false, conComparacion = false;
  let servidor = null, falloServidor = "";
  let detenerMedidor = null, midiendo = false, falloMic = "", grabando = false, enviando = false;
  let vivo = nuevoVivo(), ticks = 0;
  let ultimo = null, resultados = []; // las pruebas de esta visita: viven en esta página y se pierden al recargarla

  function nuevoVivo() { return { ahora: null, ruido: null, voz: null, umbral: null, hayVoz: false, historia: [] }; }
  // Más de 60 dB de margen es todo lo que hace falta saber: por encima, el número ya no dice nada
  const margenTexto = (voz, ruido) => { const m = margenDe(voz, ruido); return m == null ? "sin dato" : m > 60 ? "más de 60 dB" : num(m, 0) + " dB"; };

  // ---------- servidor ----------
  async function pedir(ruta, { metodo = "GET", cuerpo, cabeceras = {} } = {}) {
    const res = await fetch(ruta, { method: metodo, headers: { Authorization: "Bearer " + mic.clave, ...cabeceras }, body: cuerpo });
    const datos = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(datos.error || `Error ${res.status}`), { estado: res.status, motivo: datos.motivo });
    return datos;
  }
  async function cargar() {
    try { servidor = await pedir("/api/escucha"); falloServidor = ""; }
    catch (err) { falloServidor = err.estado === 404 ? "El servidor todavía no tiene el diagnóstico de escucha." : err instanceof TypeError ? "Sin conexión con Jarvis." : err.message; }
    if (dlg?.open) pintar();
  }

  // ---------- micrófono en vivo ----------
  function nivel(n) {
    const ahora = aDb(n.rms);
    vivo.ahora = ahora; vivo.umbral = aDb(n.umbral); vivo.hayVoz = Boolean(n.voz);
    // Ruido del lugar: el volumen del quinto más callado de los últimos seis segundos (hacen falta dos para decirlo)
    vivo.historia.push(n.rms); if (vivo.historia.length > 120) vivo.historia.shift();
    if (ticks % 5 === 0 && vivo.historia.length >= 40) { const orden = [...vivo.historia].sort((a, b) => a - b); vivo.ruido = Math.max(-100, aDb(orden[Math.floor(orden.length * 0.2)])); }
    // La voz se promedia solo mientras hay voz, y se queda con el último valor al callar
    if (n.voz) vivo.voz = vivo.voz == null || !vivo.conVoz ? ahora : vivo.voz * 0.85 + ahora * 0.15;
    vivo.conVoz = Boolean(n.voz);
    p.barra.style.width = enBarra(ahora) + "%";
    p.umbral.style.left = enBarra(vivo.umbral) + "%";
    if (ticks++ % 5 === 0) pintarVivo(); // los números, cuatro veces por segundo: más rápido no se alcanzan a leer
  }
  async function arrancarMedidor() {
    if (midiendo || grabando || !dlg?.open || pestana === "registro" || !mic.disponible) return;
    midiendo = true; falloMic = "";
    try {
      const parar = await mic.medir(perfil, nivel);
      if (!midiendo || !dlg.open) { parar(); return; } // la cerraron mientras se abría el micrófono
      detenerMedidor = parar;
    } catch (err) {
      midiendo = false;
      falloMic = err?.name === "NotAllowedError" || err?.name === "SecurityError" ? NO_SE_PUDO.permiso : err?.name === "NotFoundError" ? "Este aparato no tiene un micrófono disponible." : "No se pudo abrir el micrófono: " + (err?.message || "error");
    }
    pintar();
  }
  function pararMedidor() {
    midiendo = false;
    detenerMedidor?.(); detenerMedidor = null;
  }

  // ---------- prueba guiada ----------
  const enviar = (r, frase, conContexto) => pedir(`/api/escucha/probar?contexto=${conContexto ? 1 : 0}&esperado=${encodeURIComponent(frase)}`, {
    metodo: "POST", cuerpo: r.blob, cabeceras: { "Content-Type": String(r.tipo || "audio/webm").split(";")[0], "X-Captura": JSON.stringify(r.captura || {}) },
  });
  function probar() {
    if (grabando) { mic.parar(); return; }
    if (enviando) return;
    pararMedidor();
    grabando = true; ultimo = null; vivo = nuevoVivo();
    const base = { frase: libre ? "" : FRASES[indice], distancia, perfil, cuando: Date.now() };
    pintar();
    mic.probar({
      perfil, alNivel: nivel,
      async alTerminar(r) {
        grabando = false;
        if (!dlg.open) return;
        if (r.error) { ultimo = { ...base, error: NO_SE_PUDO[r.error] || "No se pudo grabar.", sinGrabar: true }; pintar(); arrancarMedidor(); return; }
        const prueba = { ...base, captura: r.captura || {} };
        if (!r.blob) {
          prueba.error = "No se oyó voz: la grabación se descartó sin enviarla, igual que haría Jarvis.";
        } else {
          enviando = true; pintar(); arrancarMedidor();
          try {
            const t0 = performance.now();
            prueba.con = await enviar(r, prueba.frase, true);
            prueba.idaMs = performance.now() - t0;
            if (conComparacion) prueba.sin = await enviar(r, prueba.frase, false).catch((err) => ({ error: FALLO[err.motivo] || err.message }));
          } catch (err) {
            prueba.error = err instanceof TypeError ? "Sin conexión con Jarvis." : FALLO[err.motivo] || err.message;
          }
          enviando = false;
        }
        ultimo = prueba; resultados.unshift(prueba);
        if (!libre && !prueba.error) indice = (indice + 1) % FRASES.length; // la siguiente prueba trae otra frase
        pintar(); arrancarMedidor();
        cargar(); // el motor pudo cambiar de modelo y el registro tiene un turno nuevo
      },
    });
  }

  // ---------- registro por etapas ----------
  async function fijarModo(activo) {
    try { await pedir("/api/escucha/modo", { metodo: "POST", cuerpo: JSON.stringify({ activo }), cabeceras: { "Content-Type": "application/json" } }); }
    catch (err) { falloServidor = err.message; }
    await cargar();
  }
  async function borrarRegistro() {
    try { await pedir("/api/escucha/borrar", { metodo: "POST" }); } catch (err) { falloServidor = err.message; }
    await cargar();
  }

  // ---------- la ventana ----------
  const ficha = (texto, activa, alClick, datos = {}) => h("button", { type: "button", clase: "vz-ficha", "aria-pressed": String(activa), texto, alClick, ...datos });
  const dato = (nombre, valor) => [h("dt", { texto: nombre }), h("dd", {}, valor)];

  function construir() {
    p.motor = h("p", { clase: "vz-nota es-motor" });
    p.barra = h("div", { clase: "es-barra" });
    p.umbral = h("div", { clase: "es-umbral", title: "Umbral de voz" });
    p.pill = h("span", { clase: "es-pill" });
    p.numeros = h("dl", { clase: "es-numeros" });
    p.consejo = h("p", { clase: "vz-nota" });
    p.tira = h("section", { clase: "es-tira", "aria-label": "Nivel de entrada del micrófono" },
      h("div", { clase: "es-tira-cab" }, h("h3", { texto: "Nivel de entrada" }), p.pill),
      h("div", { clase: "es-medidor", "aria-hidden": "true" }, p.barra, p.umbral),
      h("div", { clase: "es-escala", "aria-hidden": "true" }, h("span", { texto: "−70 dB" }), h("span", { texto: "−35" }), h("span", { texto: "0 dB" })),
      p.numeros);

    // Micrófono
    p.micEstado = h("dl", { clase: "es-datos" });
    p.perfiles = h("div", { clase: "vz-fichas", role: "group", "aria-label": "Filtros del aparato para las pruebas" });
    p.perfilNota = h("p", { clase: "vz-nota" });
    const microfono = h("div", { clase: "vz-panel", id: "esPanelMicrofono", role: "tabpanel", "aria-labelledby": "esTabMicrofono" },
      h("div", { clase: "vz-cols" },
        h("div", { clase: "vz-col" }, h("h3", { texto: "Estado del micrófono" }), p.micEstado, p.consejo),
        h("div", { clase: "vz-col" }, h("h3", { texto: "Filtros del aparato" }), p.perfiles, p.perfilNota,
          h("p", { clase: "vz-nota", texto: "Solo cambia las mediciones y pruebas de esta ventana. Jarvis sigue escuchando con todos los filtros, como hasta ahora." }))));

    // Prueba
    p.distancias = h("div", { clase: "vz-fichas", role: "group", "aria-label": "Distancia a la tablet" });
    p.frase = h("p", { clase: "es-frase" });
    p.otra = h("button", { type: "button", clase: "vz-b vz-chico", texto: "Otra frase", alClick: () => { indice = (indice + 1) % FRASES.length; pintar(); } });
    p.libre = h("input", { type: "checkbox", id: "esLibre", alChange: (e) => { libre = e.target.checked; pintar(); } });
    p.comparar = h("input", { type: "checkbox", id: "esComparar", alChange: (e) => { conComparacion = e.target.checked; pintar(); } });
    p.grabar = h("button", { type: "button", clase: "vz-b vz-si es-grabar", id: "esGrabar", alClick: probar });
    p.pruebaEstado = h("p", { clase: "vz-nota es-prueba-estado", role: "status" });
    p.resultado = h("div", { clase: "es-resultado" });
    p.tabla = h("div", { clase: "es-historial" });
    const prueba = h("div", { clase: "vz-panel", id: "esPanelPrueba", role: "tabpanel", "aria-labelledby": "esTabPrueba" },
      h("div", { clase: "vz-cols" },
        h("div", { clase: "vz-col" },
          h("div", { clase: "es-paso" }, h("h3", { texto: "1. Distancia a la tablet" }), p.distancias),
          h("h3", { texto: "2. Di esta frase con tu voz de siempre" }),
          h("div", { clase: "es-frase-caja" }, p.frase, p.otra),
          h("div", { clase: "es-opciones" },
            h("label", { clase: "vz-fila", for: "esLibre" }, p.libre, "Frase libre"),
            h("label", { clase: "vz-fila", for: "esComparar" }, p.comparar, "Comparar sin el texto de contexto")),
          p.grabar, p.pruebaEstado),
        h("div", { clase: "vz-col" }, h("h3", { texto: "Resultado" }), p.resultado, p.tabla)));

    // Registro
    p.modo = h("div", { clase: "es-modo" });
    p.turnos = h("div", { clase: "es-turnos" });
    const registro = h("div", { clase: "vz-panel", id: "esPanelRegistro", role: "tabpanel", "aria-labelledby": "esTabRegistro" }, p.modo, p.turnos);

    p.paneles = { microfono, prueba, registro };
    p.pestanas = PESTANAS.map(([id, nombre]) => h("button", { type: "button", role: "tab", clase: "vz-pestana", id: "esTab" + id[0].toUpperCase() + id.slice(1), "aria-controls": "esPanel" + id[0].toUpperCase() + id.slice(1), texto: nombre,
      alClick: () => { pestana = id; if (id === "registro") { pararMedidor(); cargar(); } else arrancarMedidor(); pintar(); } }));
    p.msg = h("p", { clase: "vz-nota vz-msg", role: "status" });
    dlg = h("dialog", { id: "escuchaDiagnostico", clase: "vz es", "aria-labelledby": "esTitulo" },
      h("div", { clase: "vz-caja" },
        h("div", { clase: "vz-cab" },
          h("h2", { id: "esTitulo", texto: "Diagnóstico de escucha" }),
          h("button", { type: "button", clase: "vz-x", "aria-label": "Cerrar", texto: "✕", alClick: () => dlg.close() })),
        p.motor,
        h("div", { clase: "vz-pestanas", role: "tablist", "aria-label": "Secciones del diagnóstico" }, p.pestanas),
        p.tira, microfono, prueba, registro, p.msg));
    dlg.addEventListener("close", () => {
      if (grabando) mic.parar();
      pararMedidor();
      mic.reservar(false); // vuelve la palabra de activación y el micrófono a sus filtros de siempre
    });
    document.body.append(dlg);
  }

  function pintarVivo() {
    const escuchando = midiendo || grabando;
    p.pill.textContent = !escuchando ? "Micrófono en pausa" : vivo.hayVoz ? "Voz detectada" : "En silencio";
    p.pill.className = "es-pill" + (escuchando && vivo.hayVoz ? " es-si" : "");
    p.numeros.replaceChildren(
      ...dato("Ahora", dB(escuchando ? vivo.ahora : null)),
      ...dato("Ruido del lugar", dB(vivo.ruido)),
      ...dato("Tu voz", dB(vivo.voz)),
      ...dato("Margen", margenTexto(vivo.voz, vivo.ruido)));
    p.consejo.textContent = falloMic ? "" : consejoDe(vivo.voz, vivo.ruido);
  }

  function pintarMotor() {
    const m = servidor?.motor;
    p.motor.textContent = falloServidor ? falloServidor
      : !m ? "Consultando el motor de reconocimiento…"
      : !m.disponible ? "El servidor no tiene un servicio de transcripción configurado: Jarvis no puede oír."
      : `Motor de reconocimiento: ${modelo(m.modelo)} en ${SERVICIO[m.servicio] || m.servicio}${m.comprobado ? "" : " (aún sin usar desde el último arranque)"}. Idioma: español. ${m.contexto ? "Con texto de contexto" : "Sin texto de contexto"}${m.vocabulario ? " y vocabulario propio" : ""}.`;
  }

  function pintarMicrofono() {
    const a = mic.microfono || {};
    const estado = !mic.disponible ? "Este navegador no deja usar el micrófono" : falloMic ? falloMic : grabando ? "Grabando una prueba" : midiendo && detenerMedidor ? "Abierto y midiendo" : midiendo ? "Abriendo…" : "En pausa";
    p.micEstado.replaceChildren(
      ...dato("Estado", estado),
      ...dato("Micrófono", a.nombre || "sin dato"),
      ...dato("Muestreo", a.hz ? `${num(a.hz, 0)} Hz, ${a.canales === 1 ? "un canal" : a.canales ? a.canales + " canales" : "canales sin dato"}` : "sin dato"),
      ...dato("Cancelación de eco", siNo(a.filtros?.eco)),
      ...dato("Supresión de ruido", siNo(a.filtros?.ruido)),
      ...dato("Ganancia automática", siNo(a.filtros?.ganancia)),
      ...dato("Palabra «Jarvis»", mic.activacion ? "activa (en pausa mientras esta ventana esté abierta)" : "apagada o sin configurar: se le habla tocando el botón"));
    p.perfiles.replaceChildren(...Object.entries(PERFILES).map(([id, [nombre]]) => ficha(nombre, perfil === id, () => {
      if (grabando || enviando || perfil === id) return;
      perfil = id; vivo = nuevoVivo(); pararMedidor(); pintar(); arrancarMedidor();
    }, { "data-perfil": id })));
    p.perfilNota.textContent = PERFILES[perfil][1] + " Arriba se ve lo que el aparato concedió de verdad: algunos ignoran lo que se les pide.";
  }

  const marcas = (c) => h("p", { clase: "es-marcas" }, c.marcas.flatMap((m) => [h("span", { clase: "es-palabra " + (m.ok ? "es-ok" : "es-mal"), title: m.ok ? "" : m.oyo ? `Entendió «${m.oyo}»` : "No la oyó", texto: m.palabra }), " "]));
  const entendido = (r) => (r.texto ? `«${r.texto}»` : `nada (${r.motivo ? "el filtro del servidor lo descartó: " + r.motivo : "vacío"})`);
  const aciertos = (c) => (c ? `${c.aciertos} de ${c.palabras} palabras${c.sobrantes ? ` y ${c.sobrantes} de más` : ""}` : "sin contar");

  function pintarResultado() {
    const r = ultimo;
    if (!r) { p.resultado.replaceChildren(h("p", { clase: "vz-nota", texto: "Aquí aparece qué entendió el motor, cuánto acertó y cuánto tardó. La prueba no le llega a Jarvis: no ejecuta nada." })); return; }
    const c = r.captura || {}, con = r.con;
    const errores = [];
    if (r.error) errores.push(r.error);
    if (con && !con.texto) errores.push("El motor no devolvió texto" + (con.motivo ? `: ${con.motivo}.` : "."));
    if (con?.tramos?.some((t) => t.descartado) && con.texto) errores.push("El filtro del servidor descartó una parte de lo dicho: " + [...new Set(con.tramos.filter((t) => t.descartado).map((t) => t.descartado))].join(", ") + ".");
    if (con?.comparacion && !con.comparacion.exacta && con.texto) errores.push("El texto no coincide con la frase pedida.");
    if (c.corte === "tope") errores.push("La grabación llegó al tope de 45 s.");
    const filas = [];
    if (!r.sinGrabar) {
      if (r.frase && con?.comparacion) filas.push(...dato("Frase pedida", marcas(con.comparacion)));
      if (con) filas.push(...dato("Jarvis entendió", entendido(con)));
      if (con?.comparacion) filas.push(...dato("Acertó", aciertos(con.comparacion)));
      if (con) filas.push(...dato("Seguridad del motor", seguridad(con.seguridad)));
      if (r.sin) filas.push(...dato("Sin contexto entendió", r.sin.error ? r.sin.error : `${entendido(r.sin)} · ${aciertos(r.sin.comparacion)} · seguridad ${seguridad(r.sin.seguridad)}`));
      filas.push(...dato("Tu voz", `${dB(c.nivel)} · ruido del lugar ${dB(c.ruido)} · margen ${margenTexto(c.nivel, c.ruido)}`));
      filas.push(...dato("Grabación", `${tiempo(c.duraMs)}${c.arranqueMs != null ? `, empezó ${tiempo(c.arranqueMs)} después del toque` : ""}${c.corte ? `, ${CORTE[c.corte] || c.corte}` : ""}`));
      if (con) filas.push(...dato("Tiempo de respuesta", `${tiempo((c.colaMs || 0) + r.idaMs)} desde que callaste hasta tener el texto: ${tiempo(c.colaMs || 0)} de espera de silencio y ${tiempo(r.idaMs)} de envío y transcripción (el motor tardó ${tiempo(con.ms)})`));
      if (con) filas.push(...dato("Motor", `${modelo(con.modelo)} en ${SERVICIO[con.servicio] || con.servicio}`));
    }
    filas.push(...dato("Errores", errores.length ? h("ul", { clase: "vz-pasos" }, errores.map((e) => h("li", { clase: "vz-mal", texto: e }))) : "ninguno"));
    p.resultado.replaceChildren(h("dl", { clase: "es-datos", id: "esUltimo" }, filas));
  }

  function pintarHistorial() {
    const hechas = resultados.filter((r) => !r.sinGrabar);
    if (!hechas.length) { p.tabla.replaceChildren(); return; }
    const porDistancia = DISTANCIAS.map(([id, nombre]) => {
      const suyas = hechas.filter((r) => r.distancia === id && r.frase);
      return suyas.length ? `${nombre}: ${suyas.filter((r) => r.con?.comparacion?.exacta).length} de ${suyas.length} frases exactas` : "";
    }).filter(Boolean);
    const nombreDe = (id) => DISTANCIAS.find(([d]) => d === id)?.[1] || id;
    p.tabla.replaceChildren(
      h("h3", { texto: "Pruebas de esta visita" }),
      porDistancia.length ? h("p", { clase: "es-resumen", id: "esResumen", texto: porDistancia.join(" · ") }) : null,
      h("div", { clase: "es-tabla-caja" },
        h("table", { clase: "es-tabla" },
          h("thead", {}, h("tr", {}, ["Distancia", "Filtros", "Acertó", "Seguridad", "Voz", "Margen", "Respuesta"].map((t) => h("th", { scope: "col", texto: t })))),
          h("tbody", {}, hechas.slice(0, 30).map((r) => {
            const c = r.captura || {};
            return h("tr", { clase: r.error || (r.con && !r.con.texto) ? "es-fila-mal" : "" },
              h("td", { texto: nombreDe(r.distancia) }), h("td", { texto: PERFILES[r.perfil]?.[0] || r.perfil }),
              h("td", { texto: r.error ? "falló" : r.con?.comparacion ? `${r.con.comparacion.aciertos}/${r.con.comparacion.palabras}` : "libre" }),
              h("td", { texto: r.con ? seguridad(r.con.seguridad) : "sin dato" }),
              h("td", { texto: dB(c.nivel) }), h("td", { texto: margenTexto(c.nivel, c.ruido) }),
              h("td", { texto: r.con ? tiempo((c.colaMs || 0) + r.idaMs) : "sin dato" }));
          })))),
      h("button", { type: "button", clase: "vz-b vz-chico", texto: "Borrar estas pruebas", alClick: () => { resultados = []; ultimo = null; pintar(); } }),
      h("p", { clase: "vz-nota", texto: "Estas pruebas solo están en esta pantalla: se pierden al cerrarla o recargarla." }));
  }

  function pintarPrueba() {
    p.distancias.replaceChildren(...DISTANCIAS.map(([id, nombre]) => ficha(nombre, distancia === id, () => { distancia = id; pintar(); }, { "data-distancia": id })));
    p.frase.textContent = libre ? "Di lo que quieras, como se lo dirías a Jarvis." : `«${FRASES[indice]}»`;
    p.otra.disabled = libre || grabando || enviando;
    p.libre.checked = libre; p.comparar.checked = conComparacion;
    const sinMotor = servidor && !servidor.motor?.disponible;
    p.grabar.disabled = enviando || !mic.disponible || Boolean(sinMotor) || Boolean(falloMic);
    p.grabar.textContent = grabando ? "■ Terminar ahora" : enviando ? "Transcribiendo…" : "● Grabar la prueba";
    p.grabar.setAttribute("aria-pressed", String(grabando));
    p.pruebaEstado.textContent = grabando ? "Te escucho. Di la frase y quédate en silencio: la grabación termina sola, como cuando le hablas a Jarvis."
      : enviando ? "Enviando la grabación al motor de reconocimiento…"
      : sinMotor ? "Sin servicio de transcripción no se puede probar el reconocimiento, pero el micrófono sí se puede medir en la primera pestaña."
      : `${libre ? "Con frase libre no se cuentan aciertos. " : ""}Cada prueba gasta una transcripción del servicio${conComparacion ? " (dos, por la comparación)" : ""}. Llevas ${resultados.reduce((n, r) => n + (r.con ? 1 : 0) + (r.sin ? 1 : 0), 0)} en esta visita.`;
    pintarResultado();
    pintarHistorial();
  }

  const hora = (ts) => new Date(ts).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit", second: "2-digit" });
  const etapa = (letra, nombre, ...lineas) => h("div", { clase: "es-etapa" }, h("b", { texto: letra, "aria-hidden": "true" }), h("div", {}, h("strong", { texto: nombre }), lineas.flat().filter(Boolean).map((l) => (typeof l === "string" ? h("span", { texto: l }) : l))));
  const dicho = (t) => (t ? h("q", { clase: "es-dicho", texto: t }) : null);

  function tarjetaDeTurno(t) {
    const A = t.A, B = t.B, C = t.C, D = t.D, E = t.E;
    const origen = t.origen === "prueba" ? "Prueba de escucha" : t.origen === "texto" ? "Mensaje escrito" : "Voz";
    const mal = B?.error || (B && !B.caracteres) || E?.resultado === "error";
    const lineaA = !A ? "No hubo audio: el mensaje llegó escrito."
      : [`${A.duraMs != null ? tiempo(A.duraMs) : B?.segundos != null ? num(B.segundos, 1) + " s" : "duración sin dato"} · ${num(A.bytes / 1024, 0)} KB${A.formato ? " · " + A.formato.replace("audio/", "") : ""}`,
        A.nivel != null || A.ruido != null ? `Voz ${dB(A.nivel)} · ruido ${dB(A.ruido)} · margen ${margenTexto(A.nivel, A.ruido)}` : "Esta pantalla no midió el volumen.",
        [A.corte ? CORTE[A.corte] || A.corte : "", A.arranqueMs != null ? `empezó a grabar a los ${tiempo(A.arranqueMs)}` : "", A.seguimiento ? "escucha automática tras una respuesta" : ""].filter(Boolean).join(" · ")];
    const lineaB = !B ? (A ? "Sin respuesta del motor todavía." : "No aplica.")
      : B.error ? "Falló: " + (FALLO[B.error] || B.error)
      : !B.caracteres ? `El filtro del servidor no dejó pasar texto: ${B.motivo || "vacío"}.`
      : [`${B.caracteres} caracteres · seguridad ${seguridad(B.seguridad)} · ${modelo(B.modelo)} · ${tiempo(B.ms)}${B.descartados ? ` · ${B.descartados} de ${B.tramos} tramos descartados` : ""}${B.contexto === false ? " · sin contexto" : ""}`, dicho(B.texto)];
    const lineaC = !C ? (t.origen === "prueba" ? "Las pruebas no se le envían a la IA." : "No se envió nada a la IA.")
      : [`${C.caracteres} caracteres${B?.caracteres ? (C.caracteres === B.caracteres ? " · igual de largo que lo reconocido" : ` · ${Math.abs(B.caracteres - C.caracteres)} caracteres ${C.caracteres < B.caracteres ? "menos" : "más"} que lo reconocido (se quita «Jarvis» del comienzo)`) : ""}`, dicho(C.texto)];
    const lineaD = !D ? "No aplica." : D.herramientas.length ? "Herramientas que eligió el modelo: " + D.herramientas.join(", ") + "." : "Ninguna herramienta: respondió conversando.";
    const lineaE = !E ? "No aplica."
      : [E.resultado === "error" ? "La IA falló al responder." : E.resultado === "accion" ? "Acciones: " + E.acciones.map((a) => `${a.herramienta} (${a.ok ? "bien" : "falló"}${a.ms != null ? ", " + tiempo(a.ms) : ""})`).join(", ") + "." : "Respuesta hablada, sin acciones.",
        `${E.caracteres} caracteres de respuesta · ${tiempo(E.ms)}`, dicho(E.texto)];
    return h("article", { clase: "es-turno" + (mal ? " es-turno-mal" : ""), "data-turno": t.id },
      h("header", {}, h("b", { texto: `${hora(t.ts)} · ${origen}` }), h("small", { texto: t.canal === "panel" ? "desde la tablet" : "con la clave principal" })),
      etapa("A", "Audio recibido", lineaA), etapa("B", "Texto reconocido", lineaB), etapa("C", "Texto enviado a la IA", lineaC),
      etapa("D", "Intención", lineaD), etapa("E", "Acción o respuesta", lineaE));
  }

  function pintarRegistro() {
    const modo = servidor?.modo, admin = servidor?.rol === "admin";
    const restan = modo?.activo ? Math.max(1, Math.round((modo.hasta - Date.now()) / 60000)) : 0;
    p.modo.replaceChildren(
      h("h3", { texto: "Qué se guarda" }),
      h("p", { clase: "es-modo-estado", id: "esModo", texto: modo?.activo
        ? `Modo de diagnóstico encendido: durante ${restan} min más se guarda también el texto de lo que se le dice a Jarvis por voz. Al apagarse, ese texto se borra.`
        : "De cada turno se guardan solo medidas (duración, volumen, seguridad, tiempos y resultado). El texto de lo que se dice no se guarda, y el audio nunca." }),
      admin
        ? h("div", { clase: "es-botones" },
          h("button", { type: "button", clase: "vz-b vz-chico" + (modo?.activo ? "" : " vz-si"), id: "esBotonModo", texto: modo?.activo ? "Dejar de guardar y borrar el texto" : "Guardar también el texto durante 30 minutos", alClick: () => fijarModo(!modo?.activo) }),
          h("button", { type: "button", clase: "vz-b vz-chico", id: "esBorrar", texto: "Borrar el registro", alClick: borrarRegistro }))
        : h("p", { clase: "vz-nota", texto: modo?.activo ? "Lo encendió alguien con la clave principal." : "Para ver también el texto de cada etapa durante 30 minutos, abre esta ventana con la clave principal (por ejemplo desde el celular) y enciende el modo de diagnóstico." }),
      h("button", { type: "button", clase: "vz-b vz-chico", id: "esActualizar", texto: "Actualizar", alClick: cargar }));
    const turnos = servidor?.turnos || [];
    p.turnos.replaceChildren(
      ...(turnos.length ? turnos.map(tarjetaDeTurno) : [h("p", { clase: "vz-nota", texto: falloServidor ? "" : "Todavía no hay turnos. Háblale a Jarvis y vuelve aquí." })]),
      h("p", { clase: "vz-nota", texto: "El registro vive en la memoria del servidor: guarda los últimos 40 turnos y se vacía cuando Jarvis se reinicia. Jarvis no tiene un clasificador de intención aparte: la intención es la herramienta que el modelo elige." }));
  }

  function pintar() {
    if (!dlg) return;
    pintarMotor();
    for (const [id] of PESTANAS) p.paneles[id].hidden = id !== pestana;
    p.pestanas.forEach((b, i) => b.setAttribute("aria-selected", String(PESTANAS[i][0] === pestana)));
    p.tira.hidden = pestana === "registro";
    if (pestana === "microfono") pintarMicrofono();
    if (pestana === "prueba") pintarPrueba();
    if (pestana === "registro") pintarRegistro();
    pintarVivo();
  }

  /** Abre la ventana. `microfono` es JarvisPanel.escucha: quien de verdad abre el micrófono y graba. */
  function abrir(microfono) {
    mic = microfono;
    if (!dlg) construir();
    pestana = "microfono"; vivo = nuevoVivo(); falloMic = ""; ultimo = null; p.msg.textContent = "";
    mic.reservar(true); // con la ventana abierta, decir «Jarvis» en una prueba no dispara una orden de verdad
    pintar();
    dlg.showModal();
    arrancarMedidor();
    cargar();
  }

  window.JarvisEscucha = { abrir, FRASES };
})();
