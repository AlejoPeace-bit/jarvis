/* Identidad de voz de Jarvis: con qué voz habla, cómo suena y cómo se le interrumpe.
   Dos motores. La voz natural se genera en el servidor (las claves de los servicios no salen de allí) y
   llega por trozos, para que empiece a sonar sin esperar la respuesta entera. Si no está conectada o falla,
   habla la voz del aparato, sin quedarse muda. Lo usan el centro de control y el panel anterior. */
(() => {
  "use strict";

  // ---------- lo que este aparato recuerda ----------
  const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const anotar = (k, v) => { try { if (v === "" || v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch {} };
  const local = {
    get voz() { return leer("panel_voz") || ""; }, set voz(v) { anotar("panel_voz", v); },
    get velocidad() { return Number(leer("panel_rate")) || 1; }, set velocidad(v) { anotar("panel_rate", v); },
    get tono() { return Number(leer("panel_tono")) || 0; }, set tono(v) { anotar("panel_tono", v || ""); },
    // "natural": la voz del servidor siempre que esté conectada. "aparato": este equipo prefiere su propia voz.
    get motor() { return leer("panel_motor") === "aparato" ? "aparato" : "natural"; }, set motor(v) { anotar("panel_motor", v === "aparato" ? "aparato" : ""); },
    get interrumpir() { return leer("panel_interrumpir") === "1"; }, set interrumpir(v) { anotar("panel_interrumpir", v ? "1" : ""); },
    get eco() { return Number(leer("panel_eco")) || 0; }, set eco(v) { anotar("panel_eco", v || ""); },
  };

  // ---------- el texto: limpiarlo y partirlo ----------
  const limpiar = (t) => String(t || "").replace(/https?:\/\/\S+/g, "un enlace").replace(/[*_#`>~]/g, "").replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "").replace(/\s+/g, " ").replace(/\s+([.,;:!?…])/g, "$1").trim();
  // Parte un texto en frases. Un punto dentro de una cifra («3.950») o tras una abreviatura («Sr. Pérez»,
  // «p. m.») no corta: partir ahí suena a que la frase arranca dos veces.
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
  const PRIMER_TROZO = 90, TROZO = 260, FRASE_MAX = 600;
  function partirLarga(frase, max) {
    const partes = [];
    let resto = frase;
    while (resto.length > max) {
      let corte = resto.lastIndexOf(", ", max);
      if (corte < max * 0.4) corte = resto.lastIndexOf(" ", max);
      corte = corte < max * 0.4 ? max : corte + 1;
      partes.push(resto.slice(0, corte).trim()); resto = resto.slice(corte).trim();
    }
    if (resto) partes.push(resto);
    return partes;
  }
  // Para la voz natural las frases se agrupan en trozos: el primero es corto, para que la voz arranque
  // pronto; los demás son más largos, para que suenen de corrido y no frase por frase.
  function enTrozos(frases, primero = PRIMER_TROZO) {
    const trozos = [];
    for (const f of frases.flatMap((x) => (x.length > FRASE_MAX ? partirLarga(x, FRASE_MAX) : [x]))) {
      const i = trozos.length - 1;
      if (i >= 0 && (trozos[i] + " " + f).length <= (i === 0 ? primero : TROZO)) trozos[i] += " " + f;
      else trozos.push(f);
    }
    return trozos;
  }

  // ---------- las voces del aparato ----------
  const synth = window.speechSynthesis;
  let vocesAparato = [];
  // Android entrega el idioma de cada voz como «es_US»; el resto de navegadores, «es-US»
  const idiomaDe = (v) => String(v?.lang || "").replace(/_/g, "-");
  const idDe = (v) => v.voiceURI || v.name;
  const esMejorada = (v) => /natural|neural|premium|enhanced|mejorad|siri/i.test(v.name || "");
  const ORDEN = [/^es-CO/i, /^es-MX/i, /^es-US/i, /^es-419/i, /^es-(?!ES)/i, /^es/i];
  const puesto = (v) => { const i = ORDEN.findIndex((p) => p.test(idiomaDe(v))); return i < 0 ? ORDEN.length : i; };
  // Primero la calidad y después el acento: una voz mejorada gana aunque no sea latina
  const enEspanol = () => {
    if (!vocesAparato.length && synth) vocesAparato = synth.getVoices();
    return vocesAparato.filter((v) => /^es(-|$)/i.test(idiomaDe(v))).sort((a, b) => esMejorada(b) - esMejorada(a) || puesto(a) - puesto(b));
  };
  const esLatina = (v) => !/^es(-ES)?$/i.test(idiomaDe(v));
  const vozDelAparato = (elegida = local.voz) => { const es = enEspanol(); return (elegida && es.find((v) => idDe(v) === elegida)) || es[0] || null; };
  const regiones = (() => { try { return new Intl.DisplayNames(["es"], { type: "region" }); } catch { return null; } })();
  function paisDe(v) {
    const zona = idiomaDe(v).split("-")[1] || "";
    try { return zona ? regiones?.of(zona.toUpperCase()) || zona : ""; } catch { return zona; }
  }

  const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const decodificar = (ctx, datos) => new Promise((ok, mal) => { const p = ctx.decodeAudioData(datos, ok, mal); if (p?.catch) p.catch(mal); });
  const coma = (n, d = 1) => n.toFixed(d).replace(".", ",");
  // Las frases de muestra no llevan el nombre del asistente, para que no se despierte a sí mismo al oírlas
  const MUESTRA = "Hola. Soy la voz de esta casa. Estoy atento a las luces, a la agenda y a lo que necesites. ¿En qué te ayudo?";
  const FRASE_ECO = "Estoy midiendo cómo me escucho en este lugar. Un momento, ya casi termino.";

  /**
   * @param {object} o lo que la pantalla le presta a la voz
   * @param {() => string} o.clave la clave con la que la pantalla habla con el servidor
   * @param {() => AudioContext|null} o.contexto el contexto de audio de la pantalla
   * @param {(estado: string, texto: string) => void} o.estado para mostrar «Hablando…»
   * @param {() => void} o.reposo vuelve al estado de descanso
   * @param {(n: number) => void} [o.nivel] volumen real de la voz, de 0 a 1
   * @param {boolean} [o.demo] sin servidor
   * @param {() => MediaStream|null} [o.microfono] el micrófono, si ya está abierto
   * @param {() => Promise<MediaStream>} [o.pedirMicrofono] abre el micrófono
   * @param {() => object|null} [o.grabar] empieza a grabar por si quien habla es una persona
   * @param {(grabacion: object|null) => void} [o.alInterrumpir] alguien habló encima de Jarvis
   * @param {() => boolean} [o.puedeEscuchar] ¿esta pantalla puede escuchar?
   */
  function crear(o) {
    const nivel = o.nivel || (() => {});
    let turno = 0, alCortar = null, hablandoAhora = false;
    let fuentes = [], abortar = null, pararVigia = null, relojNivel = null, guardiaAparato = 0;
    let servidor = null, cargando = null;
    let enfriar = 0, ultima = null, fallo = "";

    // ---------- estado del servidor ----------
    const cabeceras = () => ({ "Content-Type": "application/json", Authorization: "Bearer " + o.clave() });
    let ultimaCarga = 0;
    function cargar() {
      if (o.demo || !o.clave()) { servidor = null; return Promise.resolve(null); }
      if (cargando) return cargando;
      ultimaCarga = Date.now();
      cargando = fetch("/api/voz", { headers: cabeceras() })
        .then((r) => (r.ok ? r.json() : null))
        .then((e) => { servidor = e; return e; })
        .catch(() => servidor)
        .finally(() => { cargando = null; pintarResumen(); });
      return cargando;
    }
    const naturalLista = () => local.motor === "natural" && Boolean(servidor?.activa) && Date.now() > enfriar;
    const vozNatural = (id) => servidor?.voces?.find((v) => v.id === id) || null;
    const enUso = () => vozNatural(servidor?.elegida) || vozNatural(servidor?.recomendada);

    // ---------- salida de audio ----------
    let cadena = null;
    function salida(ctx) {
      if (cadena?.ctx === ctx) return cadena;
      const entrada = ctx.createGain(), medidor = ctx.createAnalyser();
      medidor.fftSize = 1024;
      entrada.connect(medidor); medidor.connect(ctx.destination);
      cadena = { ctx, entrada, medidor, datos: new Float32Array(medidor.fftSize) };
      return cadena;
    }
    function rms(medidor, datos) {
      if (medidor.getFloatTimeDomainData) medidor.getFloatTimeDomainData(datos);
      else { const b = new Uint8Array(datos.length); medidor.getByteTimeDomainData(b); for (let i = 0; i < b.length; i++) datos[i] = (b[i] - 128) / 128; }
      let suma = 0;
      for (let i = 0; i < datos.length; i++) suma += datos[i] * datos[i];
      return Math.sqrt(suma / datos.length);
    }
    async function despertar(ctx) {
      if (ctx.state === "running") return;
      try { await Promise.race([ctx.resume(), espera(600)]); } catch {}
      if (ctx.state !== "running") { const e = new Error("El navegador no dejó sonar el audio. Toca la pantalla una vez."); e.motivo = "bloqueado"; throw e; }
    }

    // ---------- callar ----------
    function soltar() {
      for (const f of fuentes) { clearTimeout(f.guardia); try { f.onended = null; f.stop(); } catch {} }
      fuentes = [];
      clearTimeout(guardiaAparato);
      if (abortar) { abortar(); abortar = null; }
      if (pararVigia) { pararVigia(); pararVigia = null; }
      clearInterval(relojNivel); relojNivel = null;
    }
    /** Calla a Jarvis. Devuelve si el aparato estaba hablando de verdad (algunos Android necesitan un respiro después). */
    function callar({ avisar = true } = {}) {
      turno++;
      hablandoAhora = false;
      let cortando = false;
      try { cortando = Boolean(synth && (synth.speaking || synth.pending)); if (cortando) synth.cancel(); } catch {}
      soltar();
      const f = alCortar; alCortar = null;
      if (f && avisar) f();
      return cortando;
    }

    // ---------- hablar ----------
    /**
     * Dice un texto. `after(cortada)` se llama una sola vez: al terminar o, con `cortada = true`, si otra voz la reemplaza.
     * `extra` es para las muestras de Ajustes: { motor, voz, ajustes, vozAparato, velocidad, tono, sinVigia }.
     */
    function hablar(texto, after, extra = {}) {
      const respiro = callar();
      const mio = turno, t0 = performance.now();
      let cerrado = false, marcada = false;
      const fin = () => {
        if (cerrado || mio !== turno) return;
        cerrado = true; alCortar = null; hablandoAhora = false;
        soltar(); o.reposo();
        if (after) after(false);
      };
      alCortar = () => { if (cerrado) return; cerrado = true; if (after) after(true); };
      const frases = enFrases(limpiar(texto));
      if (!frases.length) { fin(); return; }
      hablandoAhora = true;
      o.estado("speaking", "Hablando…");
      // Si la voz natural no está, cada tanto se vuelve a preguntar por ella sin demorar esta respuesta
      if (!servidor?.activa && Date.now() - ultimaCarga > 300_000) cargar();
      // Cuánto tardó en empezar a sonar: es la espera que de verdad se nota
      const marcar = (motor) => { if (marcada || extra.motor) return; marcada = true; ultima = { ms: Math.round(performance.now() - t0), motor }; };
      const conAparato = (lista, pausa) => decirConAparato(lista, mio, fin, extra, marcar, pausa);
      if (extra.motor ? extra.motor === "natural" : naturalLista()) {
        // Una muestra de Ajustes va en una sola petición: suena más pareja y gasta menos peticiones del servicio
        decirNatural(enTrozos(frases, extra.motor ? TROZO : PRIMER_TROZO), mio, fin, extra, marcar, (resto) => conAparato(enFrases(resto.join(" ")), false));
      } else conAparato(frases, respiro);
      if (!extra.sinVigia) pararVigia = vigilar(mio);
    }

    function decirConAparato(frases, mio, fin, extra, marcar, respiro) {
      if (!synth) { fin(); return; }
      const voz = vozDelAparato(extra.vozAparato ?? local.voz);
      const velocidad = extra.velocidad ?? local.velocidad, tono = extra.tono ?? local.tono;
      let i = 0;
      const sigue = () => {
        if (mio !== turno) return;
        if (i >= frases.length) { fin(); return; }
        const u = new SpeechSynthesisUtterance(frases[i++]);
        if (voz) u.voice = voz;
        // Sin lista de voces se pide español latino: con «es-CO», que casi ningún aparato trae, suele salir el de España
        u.lang = (voz && idiomaDe(voz)) || "es-US";
        u.rate = velocidad; u.pitch = Math.min(1.4, Math.max(0.6, 0.95 * (1 + tono / 100)));
        // Algunos aparatos avisan dos veces el final de una frase (fin y error): solo cuenta el primero
        let avanzo = false;
        const otra = () => { if (avanzo) return; avanzo = true; clearTimeout(guardiaAparato); sigue(); };
        u.onstart = () => marcar("aparato");
        u.onend = otra; u.onerror = otra;
        // Algunos aparatos a veces no avisan el final: pasado un tiempo de sobra, se sigue con la frase siguiente
        clearTimeout(guardiaAparato);
        guardiaAparato = setTimeout(otra, Math.max(8000, (u.text.length * 160) / Math.max(0.5, velocidad)));
        synth.speak(u);
      };
      // Tras cancelar, algunos Android se comen el arranque de la frase siguiente: se les da un respiro
      if (respiro) setTimeout(sigue, 120); else sigue();
    }

    async function audioDe(ctx, texto, extra, corte, esperaMs) {
      const propio = new AbortController();
      const reloj = setTimeout(() => propio.abort(), esperaMs);
      const enlazar = () => propio.abort();
      corte.addEventListener("abort", enlazar, { once: true });
      try {
        const res = await fetch("/api/voz/hablar", {
          method: "POST", headers: cabeceras(), signal: propio.signal,
          body: JSON.stringify({ texto, ...(extra.voz ? { voz: extra.voz } : {}), ...(extra.ajustes ? { ajustes: extra.ajustes } : {}) }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          const e = new Error(j.error || `El servidor respondió ${res.status}.`); e.motivo = j.motivo || "servicio"; throw e;
        }
        return await decodificar(ctx, await res.arrayBuffer());
      } catch (err) {
        if (err?.name === "AbortError" && !corte.aborted) { const e = new Error("La voz natural tardó demasiado."); e.motivo = "lenta"; throw e; }
        throw err;
      } finally { clearTimeout(reloj); corte.removeEventListener("abort", enlazar); }
    }

    function decirNatural(trozos, mio, fin, extra, marcar, respaldo) {
      const ctx = o.contexto();
      if (!ctx) { respaldo(trozos); return; }
      const control = new AbortController();
      abortar = () => control.abort();
      const pedidos = [];
      // Se piden hasta tres trozos por delante: mientras suena uno, el siguiente ya viene en camino
      const pedir = (k) => pedidos[k] || (pedidos[k] = audioDe(ctx, trozos[k], extra, control.signal, k === 0 ? 7000 : 12000));
      const adelantar = (k) => { for (let j = k; j < Math.min(trozos.length, k + 3); j++) pedir(j).catch(() => {}); };
      const { entrada, medidor, datos } = salida(ctx);
      clearInterval(relojNivel);
      relojNivel = setInterval(() => nivel(Math.min(1, rms(medidor, datos) / 0.16)), 60);
      let i = 0;
      const sigue = async () => {
        if (mio !== turno) return;
        if (i >= trozos.length) { fin(); return; }
        adelantar(i);
        let audio;
        try {
          audio = await pedir(i);
          await despertar(ctx);
        } catch (err) {
          if (mio !== turno) return;
          control.abort(); abortar = null;
          clearInterval(relojNivel); relojNivel = null;
          // Lo que faltaba se dice con la voz del aparato; un tropiezo no deja la respuesta a medias
          fallo = err.message || "La voz natural no respondió.";
          if (!extra.motor && err.motivo !== "bloqueado") enfriar = Date.now() + (["tope", "clave", "sin_servicio"].includes(err.motivo) ? 600_000 : 60_000);
          if (extra.alFallar) extra.alFallar(fallo);
          respaldo(trozos.slice(i));
          return;
        }
        if (mio !== turno) return;
        const f = ctx.createBufferSource();
        f.buffer = audio; f.connect(entrada);
        fuentes.push(f);
        let avanzo = false;
        const otro = () => {
          if (avanzo) return; avanzo = true;
          clearTimeout(f.guardia); fuentes = fuentes.filter((x) => x !== f);
          if (mio !== turno) return;
          i++; setTimeout(sigue, 90);
        };
        f.onended = otro;
        // Si el navegador nunca avisa que el trozo terminó, no se queda en «Hablando…» para siempre
        f.guardia = setTimeout(() => { try { f.onended = null; f.stop(); } catch {} otro(); }, audio.duration * 1000 + 2500);
        f.start();
        if (i === 0) { fallo = ""; enfriar = 0; marcar("natural"); } // sonó: la voz natural está bien
        adelantar(i + 1); // mientras suena este trozo, los tres siguientes ya vienen en camino
      };
      sigue();
    }

    // ---------- interrumpir a Jarvis hablándole ----------
    let oido = null;
    function oidoDe(ctx, stream) {
      if (oido?.stream === stream && oido.ctx === ctx) return oido;
      const medidor = ctx.createAnalyser();
      medidor.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(medidor);
      oido = { ctx, stream, medidor, datos: new Float32Array(medidor.fftSize) };
      return oido;
    }
    // Mientras Jarvis habla, se escucha el micrófono. Si alguien habla más fuerte que el eco de la propia voz
    // de Jarvis durante un cuarto de segundo, Jarvis se calla y escucha. La grabación arranca con el primer
    // sonido, para no perder el comienzo de lo que le dicen.
    function vigilar(mio) {
      if (!local.interrumpir || !o.alInterrumpir || (o.puedeEscuchar && !o.puedeEscuchar())) return null;
      const ctx = o.contexto(), stream = o.microfono?.();
      if (!ctx || !stream) return null;
      const { medidor, datos } = oidoDe(ctx, stream);
      const piso = local.eco || 0.06, inicio = Date.now();
      let lento = 0, sobre = 0, candidata = null;
      const parar = () => { clearInterval(reloj); if (candidata) { candidata.descartar(); candidata = null; } };
      const reloj = setInterval(() => {
        if (mio !== turno) { parar(); return; }
        const r = rms(medidor, datos);
        if (Date.now() - inicio < 300) { lento = lento ? lento * 0.8 + r * 0.2 : r; return; }
        if (r > Math.max(piso, lento * 2.2)) {
          sobre += 50;
          if (!candidata && o.grabar) candidata = o.grabar();
        } else {
          sobre = Math.max(0, sobre - 50);
          lento = lento * 0.97 + r * 0.03;
          if (!sobre && candidata) { candidata.descartar(); candidata = null; }
        }
        if (sobre >= 250) {
          const g = candidata; candidata = null;
          parar();
          o.alInterrumpir(g);
        }
      }, 50);
      return parar;
    }
    // Mide cuánto se oye Jarvis a sí mismo por el micrófono de este aparato, para no interrumpirse solo
    async function calibrar(extra = {}) {
      const ctx = o.contexto();
      let stream = null;
      try { stream = await o.pedirMicrofono?.(); } catch {}
      if (!ctx || !stream) return { ok: false, mensaje: "Este aparato no dio permiso para usar el micrófono." };
      const { medidor, datos } = oidoDe(ctx, stream);
      const medidas = [];
      const reloj = setInterval(() => medidas.push(rms(medidor, datos)), 50);
      const cortada = await new Promise((ok) => hablar(FRASE_ECO, ok, { ...extra, sinVigia: true }));
      clearInterval(reloj);
      if (cortada || medidas.length < 12) return { ok: false, mensaje: "No se alcanzó a medir. Intenta de nuevo." };
      medidas.sort((a, b) => a - b);
      const eco = medidas[Math.floor(medidas.length * 0.95)];
      local.eco = Math.min(0.6, Math.max(0.03, eco * 1.8));
      return { ok: true, eco, fuerte: eco > 0.15 };
    }

    // ---------- la sección «Identidad de voz Jarvis» ----------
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
    const SERVICIO = { azure: "Azure", google: "Google", elevenlabs: "ElevenLabs" };
    const ESTILOS = { chat: "Conversación", cheerful: "Alegre", calm: "Sereno", friendly: "Cercano", hopeful: "Optimista", sad: "Triste", excited: "Entusiasta", serious: "Serio", gentle: "Suave", empathetic: "Empático", newscast: "Noticiero", customerservice: "Atención al cliente", assistant: "Asistente", whispering: "Susurro" };
    const AJUSTES = { velocidad: 1, tono: 0, estilo: "", estabilidad: null, expresividad: null };
    let dlg = null, piezas = {}, borrador = null, verTodas = false, verAparato = false, sonando = "", tocado = false;

    // Una voz multilingüe no es de ese país: habla español con ese acento. Se dice tal cual.
    const dondeDe = (v) => (v.nativa === false ? `Multilingüe, acento de ${v.pais || "Latinoamérica"}` : v.pais || "Español");
    function resumen() {
      const v = servidor?.activa && local.motor === "natural" ? enUso() : null;
      if (v) return `${v.nombre} · ${dondeDe(v)} · ${v.etiqueta} (${SERVICIO[v.servicio] || v.servicio})`;
      const a = vozDelAparato();
      const base = a && paisDe(a) ? `Voz de este aparato · Español de ${paisDe(a)}` : "Voz de este aparato";
      return servidor?.activa ? base : `${base}. La voz natural no está conectada.`;
    }
    function pintarResumen() {
      const el = document.getElementById("vozResumen");
      if (el) el.textContent = resumen();
    }

    function borradorInicial() {
      if (servidor?.activa && local.motor === "natural") return { tipo: "natural", id: servidor.elegida || servidor.recomendada, ajustes: { ...AJUSTES, ...servidor.ajustes } };
      return { tipo: "aparato", id: local.voz, ajustes: { ...AJUSTES, velocidad: local.velocidad, tono: local.tono } };
    }
    const extraDe = (b) => (b.tipo === "natural"
      ? { motor: "natural", voz: b.id, ajustes: b.ajustes }
      : { motor: "aparato", vozAparato: b.id, velocidad: b.ajustes.velocidad, tono: b.ajustes.tono });

    function construir() {
      const p = piezas;
      p.estado = h("p", { clase: "vz-nota", id: "vzEstado" });
      p.lista = h("div", { clase: "vz-lista", id: "vzLista" });
      p.ajustes = h("div", { clase: "vz-ajustes", id: "vzAjustes" });
      p.interrumpir = h("input", { type: "checkbox", id: "vzInterrumpir", alChange: alCambiarInterrumpir });
      p.notaInterrumpir = h("p", { clase: "vz-nota", id: "vzInterrumpirNota" });
      p.calibrar = h("button", { type: "button", clase: "vz-b vz-chico", id: "vzCalibrar", texto: "Medir de nuevo", alClick: () => medirEco() });
      p.demora = h("p", { clase: "vz-nota", id: "vzDemora" });
      p.msg = h("p", { clase: "vz-nota vz-msg", id: "vzMsg", role: "status" });
      p.probar = h("button", { type: "button", clase: "vz-b", id: "vzProbar", texto: "Escuchar la muestra", alClick: () => escuchar("prueba") });
      p.guardar = h("button", { type: "button", clase: "vz-b vz-si", id: "vzGuardar", texto: "Guardar", alClick: guardar });
      dlg = h("dialog", { id: "vozIdentidad", clase: "vz", "aria-labelledby": "vzTitulo" },
        h("div", { clase: "vz-caja" },
          h("div", { clase: "vz-cab" },
            h("h2", { id: "vzTitulo", texto: "Identidad de voz Jarvis" }),
            h("button", { type: "button", clase: "vz-x", "aria-label": "Cerrar", texto: "✕", alClick: () => dlg.close() })),
          p.estado,
          h("div", { clase: "vz-cols" },
            h("div", { clase: "vz-col" }, h("h3", { texto: "Voces" }), p.lista),
            h("div", { clase: "vz-col" },
              h("h3", { texto: "Cómo suena" }), p.ajustes,
              h("h3", { texto: "Interrupción" }),
              h("label", { clase: "vz-fila" }, p.interrumpir, h("span", { texto: "Callar a Jarvis cuando le hable encima" })),
              p.notaInterrumpir, p.calibrar,
              p.demora,
              h("div", { clase: "vz-pie" }, p.probar, p.guardar),
              p.msg))));
      dlg.addEventListener("close", () => { if (sonando) callar(); sonando = ""; });
      document.body.append(dlg);
    }

    function tarjeta({ tipo, id, nombre, detalle, recomendada }) {
      const elegida = borrador.tipo === tipo && borrador.id === id;
      const clave = tipo + ":" + id;
      return h("div", { clase: "vz-voz" + (elegida ? " vz-elegida" : "") },
        h("button", { type: "button", clase: "vz-sel", role: "radio", "aria-checked": String(elegida), "data-voz": clave, alClick: () => elegir(tipo, id) },
          h("span", { clase: "vz-marca", "aria-hidden": "true" }),
          h("span", { clase: "vz-quien" },
            h("b", { texto: nombre }), recomendada ? h("em", { texto: "Recomendada" }) : null,
            h("small", { texto: detalle }))),
        // Escuchar una voz también la deja elegida: lo que se guarda es la última que se oyó
        h("button", { type: "button", clase: "vz-oir", "data-oir": clave, "aria-label": sonando === clave ? `Parar a ${nombre}` : `Escuchar a ${nombre}`, texto: sonando === clave ? "■ Parar" : "▶ Escuchar",
          alClick: () => { elegir(tipo, id); escuchar(clave); } }));
    }

    function pintar() {
      if (!dlg) return;
      const p = piezas, s = servidor;
      // Estado: qué hay conectado y qué falta
      const activos = (s?.servicios || []).filter((x) => x.activo);
      const errores = activos.filter((x) => x.error).map((x) => x.error);
      p.estado.textContent = s?.activa
        ? `Voz natural conectada con ${activos.filter((x) => !x.error).map((x) => x.nombre).join(" y ")}. La voz que guardes suena en todas las pantallas de Jarvis.${errores.length ? " " + errores.join(" ") : ""}${s.uso?.tope ? ` Hoy van ${s.uso.hoy.toLocaleString("es-CO")} de ${s.uso.tope.toLocaleString("es-CO")} caracteres.` : ""}`
        : activos.length ? `La voz natural no está disponible ahora. ${errores.join(" ")} Mientras tanto Jarvis habla con la voz de este aparato.`
        : o.demo ? "En la demostración solo se oye la voz de este aparato."
        : "La voz natural no está conectada todavía, así que Jarvis habla con la voz de este aparato, que es básica. Para conectarla hay que poner en el servidor la clave de un servicio de voz (Azure, Google o ElevenLabs).";

      // Voces: las naturales primero, en el orden que recomienda el servidor; después las del aparato
      p.lista.replaceChildren();
      const naturales = s?.activa ? s.voces : [];
      if (naturales.length) {
        const visibles = verTodas ? naturales : naturales.filter((v, i) => i < 6 || (borrador.tipo === "natural" && v.id === borrador.id));
        p.lista.append(h("div", { clase: "vz-grupo", role: "radiogroup", "aria-label": "Voces naturales" },
          visibles.map((v) => tarjeta({ tipo: "natural", id: v.id, nombre: v.nombre, detalle: [dondeDe(v), v.etiqueta, SERVICIO[v.servicio] || v.servicio].join(" · "), recomendada: v.id === s.recomendada }))));
        if (naturales.length > visibles.length) p.lista.append(h("button", { type: "button", clase: "vz-mas", id: "vzMas", texto: `Ver las ${naturales.length} voces`, alClick: () => { verTodas = true; pintar(); } }));
      }
      const delAparato = enEspanol();
      const propias = [{ tipo: "aparato", id: "", nombre: "Voz de este aparato", detalle: (delAparato[0] ? `${paisDe(delAparato[0]) ? "Español de " + paisDe(delAparato[0]) : "Español"} · ` : "") + "Básica · La elige el aparato" },
        ...delAparato.map((v) => ({ tipo: "aparato", id: idDe(v), nombre: paisDe(v) ? `Español de ${paisDe(v)}` : "Español", detalle: [v.name, esMejorada(v) ? "Mejorada" : "Básica", "Este aparato"].filter(Boolean).join(" · ") }))];
      const mostrar = !naturales.length || verAparato || borrador.tipo === "aparato";
      if (naturales.length) p.lista.append(h("h3", { texto: "En este aparato" }));
      if (mostrar) p.lista.append(h("div", { clase: "vz-grupo", role: "radiogroup", "aria-label": "Voces de este aparato" }, propias.map(tarjeta)));
      else p.lista.append(h("button", { type: "button", clase: "vz-mas", id: "vzAparato", texto: "Ver las voces de este aparato (básicas)", alClick: () => { verAparato = true; pintar(); } }));
      if (!synth) p.lista.append(h("p", { clase: "vz-nota", texto: "Este navegador no trae voz propia." }));
      else if (!delAparato.length) p.lista.append(h("p", { clase: "vz-nota", texto: "Este aparato no deja escoger su voz desde aquí. Si suena de España, instala «Español (Estados Unidos)» en los ajustes del aparato (en Android, en Salida de texto a voz)." }));
      else if (!delAparato.some(esLatina) && mostrar) p.lista.append(h("p", { clase: "vz-nota", texto: "Este aparato solo trae voz en español de España. Para una latina, instala «Español (Estados Unidos)» en los ajustes del aparato (en Android, en Salida de texto a voz)." }));

      // Ajustes: solo los que la voz elegida admite de verdad
      const v = borrador.tipo === "natural" ? vozNatural(borrador.id) : null;
      const controles = borrador.tipo === "natural" ? v?.controles || ["velocidad"] : ["velocidad", "tono"];
      const a = borrador.ajustes;
      const deslizador = (clave, etiqueta, min, max, paso, valor, mostrar) => {
        const num = h("span", { texto: mostrar(valor) });
        return h("label", { clase: "vz-control" }, h("span", {}, etiqueta + " · ", num),
          h("input", { type: "range", id: "vz-" + clave, min, max, step: paso, value: valor, alInput: (e) => { a[clave] = Number(e.target.value); num.textContent = mostrar(a[clave]); } }));
      };
      p.ajustes.replaceChildren();
      if (controles.includes("velocidad")) p.ajustes.append(deslizador("velocidad", "Velocidad", 0.7, 1.3, 0.05, Math.min(1.3, a.velocidad), (n) => coma(n, 2)));
      if (controles.includes("tono")) p.ajustes.append(deslizador("tono", "Tono (más grave o más agudo)", -20, 20, 1, a.tono, (n) => (n > 0 ? "+" : "") + n));
      if (controles.includes("estilo") && v?.estilos?.length) {
        p.ajustes.append(h("label", { clase: "vz-control" }, h("span", { texto: "Estilo" }),
          h("select", { id: "vz-estilo", alChange: (e) => { a.estilo = e.target.value; } },
            h("option", { value: "", texto: "Natural" }),
            v.estilos.map((e) => h("option", { value: e, selected: a.estilo === e, texto: ESTILOS[e] || e })))));
      }
      if (controles.includes("estabilidad")) p.ajustes.append(deslizador("estabilidad", "Estabilidad (más parejo o más variado)", 0, 1, 0.05, a.estabilidad ?? 0.5, (n) => coma(n, 2)));
      if (controles.includes("expresividad")) p.ajustes.append(deslizador("expresividad", "Expresividad", 0, 1, 0.05, a.expresividad ?? 0, (n) => coma(n, 2)));
      if (controles.length === 1) p.ajustes.append(h("p", { clase: "vz-nota", texto: "Esta voz solo permite ajustar la velocidad." }));

      // Interrupción
      const puede = !o.puedeEscuchar || o.puedeEscuchar();
      p.interrumpir.disabled = !puede || !o.alInterrumpir;
      p.interrumpir.checked = local.interrumpir && !p.interrumpir.disabled;
      p.calibrar.hidden = !p.interrumpir.checked;
      if (!p.notaInterrumpir.dataset.fija) {
        p.notaInterrumpir.textContent = p.interrumpir.disabled ? "Esta pantalla no puede escuchar, así que solo se le interrumpe tocando el botón."
          : p.interrumpir.checked ? "Activa. Si Jarvis se corta solo, mide de nuevo o desactívala; siempre puedes interrumpirlo tocando el botón."
          : "Desactivada: se le interrumpe tocando el botón. Al activarla, Jarvis se calla y te escucha cuando le hablas mientras responde.";
      }

      // Cuánto tardó la última respuesta en empezar a sonar
      p.demora.textContent = fallo ? `La voz natural falló hace poco (${fallo.replace(/\.$/, "")}), así que por ahora suena la voz del aparato. Jarvis lo vuelve a intentar solo en unos minutos; si la escuchas aquí y suena, vuelve de inmediato.`
        : ultima ? `La última respuesta empezó a sonar en ${coma(ultima.ms / 1000)} s con la voz ${ultima.motor === "natural" ? "natural" : "del aparato"}.` : "";
      p.probar.textContent = sonando === "prueba" ? "■ Parar" : "Escuchar la muestra";
    }

    function elegir(tipo, id) {
      tocado = true;
      if (borrador.tipo === tipo && borrador.id === id) return;
      // Al cambiar de voz se conservan la velocidad y el tono; lo demás vuelve a lo normal de esa voz
      borrador = { tipo, id, ajustes: { ...AJUSTES, velocidad: Math.min(1.3, borrador.ajustes.velocidad), tono: borrador.ajustes.tono } };
      piezas.msg.textContent = "";
      pintar();
    }
    // `clave` dice qué botón pidió la muestra, para que ese mismo botón sirva para pararla
    function escuchar(clave) {
      if (sonando === clave) { callar(); return; }
      sonando = clave;
      piezas.msg.textContent = "";
      hablar(servidor?.muestra || MUESTRA, () => { if (sonando === clave) { sonando = ""; pintar(); } },
        { ...extraDe(borrador), sinVigia: true, alFallar: (m) => { piezas.msg.textContent = `No se pudo oír esa voz: ${m} Sonó la del aparato.`; } });
      pintar();
    }
    async function guardar() {
      const p = piezas;
      p.guardar.disabled = true;
      try {
        if (borrador.tipo === "natural") {
          const res = await fetch("/api/voz/ajustes", { method: "POST", headers: cabeceras(), body: JSON.stringify({ voz: borrador.id, ajustes: borrador.ajustes }) });
          const j = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(j.error || `El servidor respondió ${res.status}.`);
          servidor = j; local.motor = "natural"; enfriar = 0; fallo = "";
          p.msg.textContent = `Guardado. Jarvis habla con la voz de ${vozNatural(borrador.id)?.nombre || "esa voz"}.`;
        } else {
          local.voz = borrador.id; local.velocidad = borrador.ajustes.velocidad; local.tono = borrador.ajustes.tono;
          local.motor = servidor?.activa ? "aparato" : "natural";
          p.msg.textContent = "Guardado. Este aparato habla con su propia voz.";
        }
      } catch (err) {
        p.msg.textContent = "No se pudo guardar: " + (err instanceof TypeError ? "sin conexión con Jarvis." : err.message);
      } finally { p.guardar.disabled = false; pintarResumen(); pintar(); }
    }
    async function alCambiarInterrumpir() {
      const p = piezas;
      delete p.notaInterrumpir.dataset.fija;
      local.interrumpir = p.interrumpir.checked;
      if (p.interrumpir.checked && !local.eco) await medirEco(); else pintar();
    }
    async function medirEco() {
      const p = piezas;
      p.notaInterrumpir.dataset.fija = "1";
      p.notaInterrumpir.textContent = "Guarda silencio un momento: Jarvis mide cómo se oye a sí mismo en este aparato, para no interrumpirse solo.";
      p.calibrar.disabled = true;
      const r = await calibrar(extraDe(borrador));
      p.calibrar.disabled = false;
      p.notaInterrumpir.textContent = !r.ok ? r.mensaje
        : r.fuerte ? "Listo. En este aparato Jarvis se oye fuerte por el micrófono: para interrumpirlo tendrás que hablarle alto o de cerca."
        : "Listo. Jarvis casi no se oye a sí mismo en este aparato: háblale mientras responde y se calla para escucharte.";
      if (!r.ok && !local.eco) { local.interrumpir = false; }
      pintar();
    }

    function abrir() {
      if (!dlg) construir();
      borrador = borradorInicial(); verTodas = false; verAparato = false; sonando = ""; tocado = false;
      piezas.msg.textContent = ""; delete piezas.notaInterrumpir.dataset.fija;
      pintar();
      dlg.showModal();
      // Se vuelve a preguntar al servidor por si conectaron un servicio; lo que la persona ya tocó no se pisa
      cargar().then(() => { if (!dlg.open) return; if (!tocado) borrador = borradorInicial(); pintar(); });
    }

    if (synth) {
      const alCambiar = () => { vocesAparato = synth.getVoices(); pintarResumen(); if (dlg?.open) pintar(); };
      alCambiar();
      if (synth.addEventListener) synth.addEventListener("voiceschanged", alCambiar); else synth.onvoiceschanged = alCambiar;
    }
    cargar();

    return {
      hablar, callar, cargar, abrir, resumen, pintarResumen, calibrar,
      hablando: () => hablandoAhora,
      /** Android y Chrome exigen un toque antes de sonar: se aprovecha el primero que haya */
      desbloquear() {
        try { o.contexto()?.resume?.(); } catch {}
        try { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; synth?.speak(u); } catch {}
      },
      get ultima() { return ultima; },
      get fallo() { return fallo; },
      get estado() { return servidor; },
    };
  }

  window.JarvisVoz = { crear, texto: { limpiar, enFrases, enTrozos }, local };
})();
