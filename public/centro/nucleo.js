/* Núcleo de Jarvis: anillos animados que muestran en qué está el asistente.
   Siete estados: reposo, escuchando, procesando, respondiendo, ejecutando, error y desconectado.
   Este archivo solo dibuja. Quien decide el estado es la pantalla, a partir de lo que de verdad ocurre. */
(() => {
  const ESTADOS = ["reposo", "escuchando", "procesando", "respondiendo", "ejecutando", "error", "desconectado"];
  // Velocidad de giro de los anillos en cada estado (vueltas relativas)
  const VELOCIDAD = { reposo: 0.16, escuchando: 0.4, procesando: 2.4, respondiendo: 0.5, ejecutando: 1, error: 0, desconectado: 0.04 };
  const CIAN = [79, 227, 255], AZUL = [47, 125, 255], CORAL = [255, 111, 97], BRASA = [140, 58, 52], GRIS = [128, 142, 156], CENIZA = [52, 60, 70];
  const VUELTA = Math.PI * 2;
  const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function montar(lienzo) {
    const x = lienzo.getContext("2d");
    const peso = Object.fromEntries(ESTADOS.map((e) => [e, e === "reposo" ? 1 : 0])); // cuánto pesa cada estado en el dibujo (se mezclan al cambiar)
    const giro = [0, 0, 0];
    let estado = "reposo", S = 0, antes = 0, cuadro = 0, voz = 0, vozMeta = 0, entro = 0, visible = true;

    const medir = () => {
      const w = lienzo.clientWidth, d = Math.min(2, devicePixelRatio || 1);
      S = w;
      lienzo.width = lienzo.height = Math.max(1, Math.round(w * d));
      x.setTransform(d, 0, 0, d, 0, 0);
    };
    // Mezcla dos colores según el peso del error (e) y de la desconexión (d)
    const tinte = (base, e, d, alfa) => {
      const c = base.map((v, i) => v + ((base === AZUL ? BRASA : CORAL)[i] - v) * e);
      const g = base === AZUL ? CENIZA : GRIS;
      return `rgba(${c.map((v, i) => Math.round(v + (g[i] - v) * d)).join()},${alfa})`;
    };
    const arco = (r, a, largo, grosor, color) => { x.beginPath(); x.arc(0, 0, r * S, a, a + largo); x.lineWidth = grosor; x.strokeStyle = color; x.stroke(); };
    const radio = (an, r1, r2, grosor, color) => {
      x.beginPath(); x.moveTo(Math.cos(an) * r1 * S, Math.sin(an) * r1 * S); x.lineTo(Math.cos(an) * r2 * S, Math.sin(an) * r2 * S);
      x.lineWidth = grosor; x.strokeStyle = color; x.stroke();
    };
    // Varias rayas radiales en un solo trazo: mucho más liviano que pintarlas una por una
    const rayas = (n, desde, r1, r2, grosor, color, cual) => {
      x.beginPath();
      for (let i = 0; i < n; i++) {
        if (cual && !cual(i)) continue;
        const an = (i / n) * VUELTA + desde, b = typeof r2 === "function" ? r2(i) : r2;
        x.moveTo(Math.cos(an) * r1 * S, Math.sin(an) * r1 * S); x.lineTo(Math.cos(an) * b * S, Math.sin(an) * b * S);
      }
      x.lineWidth = grosor; x.strokeStyle = color; x.stroke();
    };
    const onda = (i, t) => Math.abs(Math.sin(i * 0.55 + t * 5) * Math.sin(i * 0.21 - t * 3.1) * Math.sin(t * 2.3 + i * 0.09));

    function dibujar(ms) {
      requestAnimationFrame(dibujar);
      if (!S || !visible) return;
      // Los estados tranquilos se dibujan con un tercio de los cuadros: menos trabajo para una tablet que pasa el día encendida
      cuadro += 1;
      const calmado = peso.reposo > 0.98 || peso.desconectado > 0.98 || peso.error > 0.98;
      if (calmado && cuadro % 3) return;

      const t = quieto ? 1.4 : ms / 1000, dt = quieto ? 0 : Math.min(0.1, t - antes);
      antes = t;
      let vel = 0;
      for (const e of ESTADOS) {
        peso[e] += ((e === estado) - peso[e]) * (quieto ? 1 : Math.min(1, dt * 8));
        vel += peso[e] * VELOCIDAD[e];
      }
      giro[0] += vel * dt; giro[1] -= vel * 1.6 * dt; giro[2] += vel * 0.35 * dt;
      voz += (vozMeta - voz) * (quieto ? 1 : Math.min(1, dt * 14));
      vozMeta *= 0.9; // si deja de llegar sonido, la onda se aquieta sola

      const e = peso.error, d = peso.desconectado;
      const c = (alfa) => tinte(CIAN, e, d, alfa), a = (alfa) => tinte(AZUL, e, d, alfa);
      const fino = Math.max(1.5, S * 0.008), grande = S > 110;
      // Un error entra con una sacudida corta
      const sacude = quieto ? 0 : Math.max(0, 1 - (t - entro) * 3.2) * e * Math.sin(t * 60) * S * 0.012;

      x.clearRect(0, 0, S, S);
      x.save();
      x.translate(S / 2 + sacude, S / 2);
      x.lineCap = "round";

      // Resplandor de fondo
      let g = x.createRadialGradient(0, 0, S * 0.05, 0, 0, S * 0.5);
      g.addColorStop(0, a(0.36 - 0.2 * d)); g.addColorStop(0.6, a(0.09)); g.addColorStop(1, a(0));
      x.fillStyle = g; x.beginPath(); x.arc(0, 0, S * 0.5, 0, VUELTA); x.fill();

      // Anillo exterior de marcas
      if (grande) {
        rayas(96, giro[2], 0.485, 0.473, 1, c(0.3 * (1 - 0.55 * d)), (i) => i % 8);
        rayas(96, giro[2], 0.485, 0.455, 1.5, c(0.85 * (1 - 0.55 * d)), (i) => !(i % 8));
      }
      // Arcos azules. Sin conexión se ven partidos: el circuito está abierto
      if (d > 0.01) x.setLineDash([S * 0.03, S * 0.035]);
      for (const [p, largo] of [[0, 1.9], [2.5, 0.75], [3.9, 1.35]]) {
        arco(0.44, giro[0] + p, largo, S * 0.03, a(0.16 * (1 - d)));
        arco(0.44, giro[0] + p, largo, fino * 1.3, a(1 - 0.35 * d));
      }
      x.setLineDash([]);
      arco(0.395, 0, VUELTA, 1, c(0.18));
      for (const [p, largo] of [[0.4, 0.5], [2.8, 1.1], [5, 0.32]]) arco(0.395, giro[1] + p, largo, fino, c(0.95 - 0.45 * d));
      if (grande) { x.setLineDash([1, S * 0.022]); arco(0.345, giro[2] * 3, VUELTA, Math.max(1.5, S * 0.006), c(0.55 - 0.3 * d)); x.setLineDash([]); }

      // Escuchando: una onda que sigue el volumen real del micrófono
      if (peso.escuchando > 0.01) {
        x.globalAlpha = peso.escuchando;
        const fuerza = 0.018 + 0.075 * Math.min(1, voz);
        x.beginPath();
        for (let i = 0; i <= 140; i++) {
          const an = (i / 140) * VUELTA, r = (0.262 + fuerza * onda(i % 140, t)) * S;
          x[i ? "lineTo" : "moveTo"](Math.cos(an) * r, Math.sin(an) * r);
        }
        x.closePath(); x.lineWidth = fino * 1.2; x.strokeStyle = c(1); x.stroke();
      }
      // Respondiendo: barras que laten mientras habla
      if (peso.respondiendo > 0.01) {
        x.globalAlpha = peso.respondiendo;
        // Con la voz natural llega su volumen real y las barras laten con ella; sin ese dato, laten solas
        const largo = (i) => 0.262 + (0.06 + 0.07 * Math.min(1, voz)) * onda(i, t * 0.9), ancho = Math.max(1.5, S * 0.012);
        rayas(60, 0, 0.25, largo, ancho, c(1), (i) => i % 2);
        rayas(60, 0, 0.25, largo, ancho, a(1), (i) => !(i % 2));
      }
      // Procesando: tres puntos en órbita rápida
      if (peso.procesando > 0.01) {
        x.globalAlpha = peso.procesando;
        for (let i = 0; i < 3; i++) {
          const an = t * 3.2 + (i * VUELTA) / 3;
          arco(0.27, an - 0.6, 0.6, fino, c(0.45));
          x.beginPath(); x.arc(Math.cos(an) * 0.27 * S, Math.sin(an) * 0.27 * S, 0.02 * S, 0, VUELTA); x.fillStyle = c(1); x.fill();
        }
      }
      // Ejecutando: un arco que se va completando, como una orden en curso
      if (peso.ejecutando > 0.01) {
        x.globalAlpha = peso.ejecutando;
        arco(0.27, 0, VUELTA, S * 0.022, a(0.28));
        arco(0.27, -VUELTA / 4, VUELTA * (quieto ? 0.7 : (t % 1.5) / 1.5), S * 0.022, c(1));
      }
      // Desconectado: una señal que sale a buscar y se pierde
      if (d > 0.01 && !quieto) {
        const k = (t % 2.6) / 2.6;
        x.globalAlpha = d * (1 - k) * 0.55;
        arco(0.2 + 0.26 * k, 0, VUELTA, 1.5, tinte(CIAN, 0, 0.5, 1));
      }
      x.globalAlpha = 1;

      // Centro: lleno cuando hay vida, hueco cuando no hay conexión
      const rc = (0.15 + 0.012 * Math.sin(t * 1.6) * peso.reposo + 0.03 * Math.min(1, voz) * peso.escuchando + 0.012 * peso.escuchando - 0.03 * peso.procesando) * S;
      g = x.createRadialGradient(0, 0, 0, 0, 0, rc * 1.75);
      const blanco = [240, 253, 255].map((v, i) => Math.round(v + ([255, 222, 216][i] - v) * e));
      g.addColorStop(0, `rgba(${blanco.join()},${(1 - 0.45 * e) * (1 - 0.9 * d)})`);
      g.addColorStop(0.3, c((0.95 - 0.5 * e) * (1 - 0.82 * d)));
      g.addColorStop(0.62, a((0.6 - 0.35 * e) * (1 - 0.6 * d)));
      g.addColorStop(1, a(0));
      x.fillStyle = g; x.beginPath(); x.arc(0, 0, rc * 1.75, 0, VUELTA); x.fill();
      arco(0.215, 0, VUELTA, 1 + d, c(0.32 + 0.4 * d));
      if (grande) rayas(24, giro[1] * 0.5, 0.222, 0.238, 1, c(0.4 * (1 - 0.6 * d)));

      // Señales: admiración para el error, enlace cortado para la desconexión
      if (e > 0.01) {
        x.globalAlpha = e;
        radio(Math.PI / 2, -0.075, 0.015, Math.max(2, S * 0.022), "#fff");
        x.beginPath(); x.arc(0, 0.065 * S, S * 0.014, 0, VUELTA); x.fillStyle = "#fff"; x.fill();
      }
      if (d > 0.01) {
        x.globalAlpha = d;
        const grosor = Math.max(2, S * 0.018), blancoGris = "rgba(214,224,233,.95)";
        x.lineWidth = grosor; x.strokeStyle = blancoGris;
        x.beginPath(); x.moveTo(-0.085 * S, 0); x.lineTo(-0.028 * S, 0); x.stroke();
        x.beginPath(); x.moveTo(0.028 * S, 0); x.lineTo(0.085 * S, 0); x.stroke();
        x.lineWidth = Math.max(1.5, S * 0.012);
        x.beginPath(); x.moveTo(-0.012 * S, 0.04 * S); x.lineTo(0.012 * S, -0.04 * S); x.stroke();
      }
      x.restore();
    }

    new ResizeObserver(medir).observe(lienzo);
    document.addEventListener("visibilitychange", () => { visible = !document.hidden; });
    medir();
    requestAnimationFrame(dibujar);

    return {
      /** Cambia el estado que se dibuja. Un nombre desconocido se ignora. */
      estado(nombre) {
        if (!ESTADOS.includes(nombre) || nombre === estado) return;
        estado = nombre;
        if (nombre === "error") entro = antes;
      },
      /** Volumen real de la voz (0 a 1) mientras escucha. */
      voz(nivel) { vozMeta = Math.max(0, Math.min(1, Number(nivel) || 0)); },
      get actual() { return estado; },
    };
  }

  window.Nucleo = { ESTADOS, montar };
})();
