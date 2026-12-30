# Registro de evolución

Cada fase deja aquí qué se hizo, qué archivos cambiaron, qué se decidió, cómo se probó y qué queda pendiente.

## Diagnóstico de escucha (diciembre de 2026)

Encargo: auditar el reconocimiento de voz, porque desde la tablet, a uno o dos metros, Jarvis capta la voz pero no reconoce bien lo que se dice. Primero el diagnóstico con evidencia; después, solo las correcciones aprobadas. Esta entrega es la parte de **medición**: no cambia cómo escucha Jarvis ni el motor.

### Qué entrega

- **Diagnóstico de escucha** en Ajustes (centro de control y panel anterior): micrófono en vivo, prueba guiada a distintas distancias y registro por etapas. Guía en `docs/escucha.md`.
- **Registro por etapas** de cada turno: A audio recibido, B texto reconocido, C texto enviado a la IA, D herramienta elegida, E acción o respuesta. Vive en la memoria del servidor, guarda 40 turnos y nunca audio.
- **El texto solo se guarda con un modo de diagnóstico** que enciende la clave principal, dura 30 minutos y al apagarse borra el texto.
- **El registro del servidor ya no escribe lo que se dijo**: antes anotaba los primeros 160 caracteres de cada transcripción.
- La transcripción informa la **seguridad del motor** y el motivo cuando descarta algo; los fallos del servicio llegan con su causa (límite, clave, sin respuesta).
- Si el servicio retira el modelo que venía funcionando, se sigue con el siguiente sin reiniciar el servidor.

### Archivos

Nuevos: `server/escucha.js`, `public/centro/escucha.js`, `public/centro/escucha.css`, `test/escucha.test.js`, `test/ayudas/escucha-falsa.js`, `docs/escucha.md`.
Cambian: `server/stt.js` (`transcribirDetalle`, `sttResumen`, el filtro informa seguridad y tramos, registro sin texto), `server/index.js` (rutas `/api/escucha…`; `/api/transcribe` devuelve el turno; `/api/chat` lo recibe), `server/config.js` (`STT_URL`, solo para pruebas), `public/panel.js` (mide cada grabación, la envía con sus medidas, y ofrece al diagnóstico el medidor y la grabación de prueba), `public/centro/index.html` y `public/panel.html` (la sección en Ajustes).

### Decisiones

- **No se cambia el motor todavía.** Sin medir en la tablet no se sabe si el problema está en la captura o en el reconocimiento; la ventana existe para separarlo.
- **La escucha de siempre no cambia**: mismos filtros del micrófono, mismos tiempos (1,8 s de silencio, 7 s sin voz, 45 s de tope) y mismo motor. Se comprobó repitiendo el ensayo de captura antes y después: mismas duraciones y mismos cortes en las siete escenas.
- **La prueba usa el camino real** (micrófono, detector y grabadora de siempre) y el motor real, pero no llega a la IA: no ejecuta nada.
- **Sin audio guardado y sin texto por defecto.** Guardar texto es decisión de quien tiene la clave principal, es temporal y solo cubre turnos de voz.
- **Las pruebas de la visita viven en la pantalla**, no en el aparato ni en el servidor.
- **Las frases de prueba no llevan números ni nombres**: un número puede escribirse de varias maneras y falsearía la cuenta.
- **El ruido del lugar** se toma como el volumen del quinto más callado de la grabación, la misma medida con la que se analizaron los audios en el ensayo.
- **Con la ventana abierta, la palabra de activación queda en pausa.**

### Pruebas

- 86 pruebas automáticas en Node 22 y Node 24 (13 nuevas): qué se le pide al motor, el registro sin texto, la privacidad del registro por etapas (sin modo no hay texto; al apagar o vencer se borra; la tablet no ve lo del celular ni puede encender el modo), la comparación palabra por palabra, las rutas con un servidor de verdad y un motor simulado, y que los tiempos de la escucha siguen iguales.
- Ensayo en navegador con micrófono simulado, motor e IA simulados: 40 comprobaciones en tablet horizontal (1280×800), vertical (800×1280), celular (390×844) y panel anterior.
- Ensayo de captura repetido antes y después del cambio: mismos resultados.

No probado: la tablet, el motor real con una voz real, ni la palabra de activación en pausa (el ensayo no la tiene).

### Pendiente

- La prueba en la tablet a 1 y 2 m, que es la que dice dónde está el problema.
- Las correcciones propuestas en el diagnóstico, a la espera de aprobación: usar la seguridad del motor para preguntar antes de actuar, no perder lo que sigue a una pausa, guardar el segundo anterior a la activación, respaldo al llegar al límite del servicio y, como interruptores de prueba, perfil de micrófono, contexto neutro, escucha automática más corta y un segundo motor.

## Voz con varios proveedores (diciembre de 2026)

Encargo: que la voz de Jarvis no dependa de un solo proveedor. Una capa de voz independiente con un adaptador por servicio (Azure, Google y, opcional, ElevenLabs), biblioteca unificada de voces, elección de proveedor desde Ajustes, respaldo automático, panel de consumo con límites internos, claves solo en el servidor y pruebas que distingan lo simulado de lo real. Antes de cambiar nada se revisó lo ya construido en la entrega anterior. Guía completa en `docs/voz.md`.

### Qué se conservó y qué cambió

Se conservó sin tocar su comportamiento: el motor de voz de la pantalla (trozos, turnos, interrupción, voz del aparato), la memoria de audio, el guardado en `/data/voz.json`, las rutas existentes y la sección de Ajustes. Lo que faltaba frente al encargo:

- Los tres servicios vivían en un solo archivo. Ahora hay **una capa** (`server/voz/index.js`) y **un adaptador por servicio** con un contrato común (`server/voz/comun.js`). Sumar un servicio es escribir un archivo.
- La lista solo traía voces masculinas y no decía nada del plan. Ahora es una **biblioteca unificada**: proveedor, idioma, país o acento, género, naturalidad, disponibilidad, compatibilidad con el plan y los ajustes que cada voz admite de verdad.
- **El orden cambió**: la naturalidad manda sobre el acento. Antes una voz colombiana de calidad iba primero; ahora una colombiana no pasa por delante de otra claramente más natural, y se señala aparte para compararla de oído. No se recomienda por defecto una voz cuyo encaje en el plan gratuito esté en duda.
- Si el servicio fallaba, hablaba la voz del aparato. Ahora hay **respaldo entre servicios**: principal, servicio de respaldo autorizado y, al final, la voz del aparato. Un solo audio por trozo, sin repetir lo que ya sonó.
- El tope era uno solo, diario y global. Ahora hay **límites internos diario y mensual por servicio** y una **cuenta de consumo** guardada en la base de datos.
- La ventana de Ajustes ganó tres pestañas: **Voz**, **Proveedores** (estado de conexión y prueba real paso a paso) y **Consumo**.

### Archivos

Nuevos: `server/voz/comun.js`, `server/voz/azure.js`, `server/voz/google.js`, `server/voz/elevenlabs.js`, `server/voz/consumo.js`.
Movido y reescrito: `server/voz.js` pasa a `server/voz/index.js`.
Cambian: `server/index.js` (ruta nueva `POST /api/voz/probar`; el rol viaja a la capa de voz; cabeceras `X-Voz-Respaldo` y `X-Voz-Aviso`; limpieza diaria del consumo), `server/config.js` (`VOZ_LIMITE_DIARIO` pasa a ser opcional), `server/registro.js` (expone la base de datos para la tabla `voz_uso`), `public/centro/voz.js` y `voz.css` (ventana con pestañas, filtros, avisos de respaldo), `test/voz.test.js`, `test/ayudas/voz-falsa.js`, `.env.example`, `README.md`, `docs/voz.md`, `docs/arquitectura.md`.

### Decisiones

- **El respaldo hay que autorizarlo.** Que un servicio tenga su clave puesta no lo convierte en respaldo: se elige en Ajustes con la clave principal. Así ningún servicio que pueda cobrar entra a hablar sin permiso. De fábrica no hay respaldo.
- **El respaldo y los límites solo los cambia la clave principal.** La tablet puede elegir voz y ajustes, probar la conexión y ver el consumo.
- **Límites de fábrica por debajo de la cuota gratuita de cada servicio** (Azure 15.000 al día y 450.000 al mes; Google 30.000 y 900.000; ElevenLabs 2.000 y 9.000). Son de Jarvis y no reemplazan los del proveedor; la ventana lo dice.
- **Al servicio que falla no se le insiste**: queda en pausa uno o diez minutos según el motivo, para que las frases siguientes no vuelvan a esperarlo. Con respaldo, al principal se le esperan 4,5 s y no 12.
- **Una muestra nunca se sustituye por otra voz**: si se pide oír una voz y falla, se dice por qué.
- **Las voces HD de Azure** no admiten velocidad ni tono y no figuran en la cuota gratuita: se muestran con «Plan por confirmar», sin controles, y no se recomiendan por defecto.
- **Streaming**: la respuesta ya se genera y suena por fragmentos. Recibir cada trozo en flujo continuo se evaluó y se dejó fuera: pediría un reproductor distinto por servicio, un corte dejaría una palabra a medias y el respaldo no podría retomar limpio, a cambio de una ganancia pequeña. El punto para añadirlo quedó aislado en cada adaptador.
- **No se activó ningún servicio de pago ni se conectó ninguna clave.** Las condiciones comerciales se revisaron en las páginas oficiales el 30 de diciembre de 2026 y están en `docs/voz.md`.

### Pruebas

Simuladas, con los tres servicios imitados:

- Pruebas automáticas: 73 (50 anteriores y 23 en `test/voz.test.js`), en Node 22 y 24.
- En navegador con **audio real** y dos servicios simulados, en `/centro/` y `/panel.html`: 92 comprobaciones, todas bien. Sin respaldo autorizado no se llama a nadie más; el principal cae a mitad de respuesta y el respaldo sigue desde el trozo justo, en orden y sin repetir; principal caído desde antes; principal colgado; los dos caídos (lo que falta lo dice la voz del aparato); límite interno; filtros, muestras, guardar, volver a abrir, restaurar; estado de conexión y «Probar conexión» con un servicio sano, uno caído y uno que vuelve; consumo y límites con la clave de la tablet y con la principal; las tres pestañas en 1280×800, 800×1280 y 390×844; sin errores de consola.
- Los ensayos de la entrega anterior, repetidos sobre el código nuevo: 99 con audio real y un solo servicio, 51 con la voz del aparato y 49 de los estados del núcleo, todos bien.
- Medido: con el principal caído y respaldo autorizado, la voz empezó entre 0,2 y 0,3 s después de la respuesta de la IA; con el principal colgado, a los 4,7 s la primera vez y a los 0,2 s en la respuesta siguiente.

Con servicios reales:

- Con claves inventadas y pasando por el propio código de Jarvis, se llamó a los tres servicios de verdad. Los tres respondieron y rechazaron la clave, cada uno a su manera: Azure con 401 sin cuerpo, Google con 400 (`API_KEY_INVALID`), ElevenLabs con 400 (`invalid_api_key`). La prueba de conexión lo informa bien en los tres: conexión correcta, clave rechazada.
- **Nada más se ha probado con servicios reales**: ni autenticación con una clave válida, ni la lista de voces, ni la generación de audio, ni la tablet. La integración no se da por terminada.

### Errores encontrados y corregidos en el camino

- Con la respuesta real de Google a una clave inválida, Jarvis habría dicho «el servicio falló» en vez de «clave rechazada». Corregido, y el servicio simulado ahora responde igual que el real.
- A las voces HD de Azure se les mandaba velocidad y tono, que no admiten.
- La prueba de conexión daba por bueno un audio que ya estaba en memoria, aunque el servicio estuviera caído. Ahora siempre lo genera de nuevo.
- Cambiar el límite mensual de un servicio borraba su límite diario guardado.
- Una muestra que fallaba dejaba en pausa al servicio entero.
- En pantallas angostas el control de velocidad se salía dos puntos de su columna, y el campo del límite mensual no dejaba ver la cifra completa.

### Pendiente

- **Conectar los servicios y probarlos de verdad**: las claves las crea y las pega el dueño de la casa. Después, «Probar conexión» en cada servicio desde la tablet, que comprueba conexión, clave, voces, audio y que suene en ese aparato.
- Oír las voces reales y elegir; medir la espera real; probar el respaldo entre dos servicios reales.
- Confirmar si el plan gratuito de Azure sirve las voces HD, y el precio por carácter del plan Standard de Azure, que la página oficial no mostró.
- La app del celular sigue con la voz del aparato.

## Identidad de voz de Jarvis (diciembre de 2026)

Encargo: una identidad vocal propia. Voz masculina adulta, natural y serena; español latinoamericano, colombiana si hay una de calidad; conversacional; sin repeticiones ni reinicios; que se pueda interrumpir hablándole; sin esperas innecesarias; y una sección en Ajustes para escuchar, elegir, ajustar, guardar y recuperar la voz. Guía completa en `docs/voz.md`.

### Qué entrega

- **Voz natural generada en el servidor** (`server/voz.js`), con Azure Speech, Google Cloud Text-to-Speech o ElevenLabs, el que esté conectado. Las claves viven solo en variables de entorno; la pantalla pide audio. Sin ninguna clave todo sigue como antes, con la voz del aparato.
- **Un solo motor de voz en la pantalla** (`public/centro/voz.js`) para el centro de control y el panel anterior. El motor que estaba en `public/panel.js` (`speak`, `callar`, `enFrases`) se mudó allí sin cambiar su comportamiento. La respuesta se pide por trozos: el primero corto para arrancar pronto, tres por delante mientras suena uno. Si la voz natural falla o tarda, lo que falta lo dice la voz del aparato.
- **Sección «Identidad de voz Jarvis» en Ajustes**: muestras, elección, velocidad y los demás ajustes que cada voz admite de verdad, guardar y recuperar. La voz natural se guarda en el servidor (`/data/voz.json`): es la misma en todas las pantallas y sobrevive a reinicios y despliegues.
- **Orden de las voces**: colombiana primero solo si es de calidad; después manda la calidad y, a igual calidad, el acento. Nunca gana una voz floja por ser latina.
- **Interrumpir hablándole**, opcional por aparato y desactivada de fábrica. Al activarla, Jarvis mide cómo se oye a sí mismo por el micrófono de ese aparato para no interrumpirse solo. La grabación arranca con el primer sonido.
- El núcleo del centro de control late con el volumen real de la voz natural.

### Archivos

Nuevos: `server/voz.js`, `public/centro/voz.js`, `public/centro/voz.css`, `docs/voz.md`, `test/voz.test.js`, `test/ayudas/voz-falsa.js`.
Cambian: `server/index.js` (rutas `/api/voz`, `/api/voz/ajustes`, `/api/voz/hablar`; `vozNatural` en `/api/health`), `server/config.js`, `public/panel.js`, `public/panel.html`, `public/panel.css`, `public/centro/index.html`, `public/centro/centro.css`, `public/centro/nucleo.js`, `.env.example`, `README.md`, `docs/arquitectura.md`.

### Decisiones

- **Servicios**: se integraron los tres que aceptan una clave sencilla y tienen voces masculinas en español. Azure es el único con voz colombiana nativa y tiene nivel gratuito; Google Chirp 3 HD suena más natural pero solo trae español de Estados Unidos y de España; ElevenLabs es el más natural y es de pago pasado un cupo de prueba. Gemini-TTS no se integró (español latino en vista previa, sin capa gratuita, otra credencial, modelos que se retiran en 2027) y OpenAI se descartó (sus modelos de voz se apagan en enero de 2027). La comparación está en `docs/voz.md`.
- **No se elige un servicio por el usuario**: con varios conectados, las voces de todos aparecen juntas para compararlas de oído en la tablet. La recomendada es solo el punto de partida.
- **Respuesta por trozos y no audio en un solo archivo**: así la voz arranca con la primera frase. Los trozos siguientes agrupan varias frases para que la entonación no suene cortada.
- **Sin dependencias nuevas**: las peticiones a los servicios usan `fetch` y la reproducción usa el audio del navegador.
- **Tope diario de caracteres** (`VOZ_LIMITE_DIARIO`, 15.000 por defecto) para que un descuido no se vuelva una cuenta.
- **La interrupción por voz viene desactivada**: en un lugar con televisor o conversación, cualquier voz cortaría a Jarvis, y eso se parecería a la falla que se acababa de corregir.
- **La muestra no dice «Jarvis»**, para que no se despierte a sí mismo.

### Pruebas

- Pruebas automáticas: 66 (50 anteriores y 16 nuevas en `test/voz.test.js`), en Node 22 y 24.
- En navegador, con la voz del aparato simulada, en `/centro/` y `/panel.html`: 51 comprobaciones (las de la entrega anterior, ahora sobre la sección nueva).
- En navegador, con **audio real**: un servicio de voz simulado entrega MP3 de verdad (un tono distinto por trozo y por voz), el servidor de Jarvis los pide y el navegador los decodifica y los reproduce, mientras un medidor en la salida de audio registra qué suena y cuándo. 99 comprobaciones en las dos pantallas, todas bien: orden y unicidad de los trozos, que cada uno suene entero, pausas, arranque, repetición sin volver a gastar, interrupción al toque, reemplazo por una respuesta nueva, caída del servicio a mitad de respuesta, muestras con la voz y los ajustes elegidos, guardado y recuperación, interrupción hablando, eco propio, ruidos cortos y tamaño de la ventana.
- Medido en ese ensayo: la voz empezó a sonar entre 0,2 y 0,4 s después de la respuesta de la IA con un servicio que tarda 140 ms por trozo; menos de 0,1 s con audio ya generado; Jarvis se calló unos 0,3 s después de que le hablaron encima.

### Errores encontrados y corregidos en el camino

- Al abrir la ventana se borraba el aviso de que la voz natural había fallado. Ahora se conserva hasta que la voz natural vuelve a sonar.
- Solo se pedía el trozo siguiente al terminar el anterior. Ahora, mientras suena uno, los tres siguientes ya vienen en camino.
- Al quitar un emoji quedaba su marca invisible y un espacio antes del punto. Ahora el texto queda limpio.
- En el panel anterior un botón oculto seguía viéndose.

### Pendiente

- **Conectar un servicio de voz**: las claves las crea y las pega el dueño de la casa (pasos en `docs/voz.md`). Hasta entonces Jarvis habla con la voz del aparato y la sección lo dice.
- **No probado con un servicio real ni en la tablet.** Falta oír las voces reales, confirmar que la tablet reproduce el audio y medir la espera real. El sistema de voz no se da por terminado hasta esa comprobación.
- En el nivel gratuito de Azure las voces HD pueden no estar incluidas; si una no suena, la ventana lo dice y suena la del aparato.
- La interrupción por voz depende del micrófono y del parlante de cada aparato: hay que probarla en la tablet, en su sitio.
- La app del celular sigue con la voz del aparato; adoptar la voz natural es el paso siguiente.
- Privacidad: lo que Jarvis dice en voz alta viaja como texto al servicio de voz que se conecte.

## Voz y conversación de la tablet (diciembre de 2026)

Tras probar la pantalla nueva en la tablet se reportó que las respuestas se reiniciaban o se corregían al comenzar («se está corrigiendo de una información sin verificar cada vez que le pregunto algo nuevo») y que la voz no sonaba latina.

### Causas encontradas y qué cambia

No se pudo oír la tablet ni reproducir con el modelo real, así que se cerraron todas las causas que el código permitía:

1. **Se decía lo escrito antes de buscar.** Con la búsqueda en internet, la respuesta trae en un solo bloque lo que el modelo escribe antes de buscar («déjame revisar», o un dato de memoria) y la respuesta ya comprobada. Se decían las dos cosas seguidas. Ahora solo se dice y se guarda la respuesta final (`textOf` y `sinPensamiento` en `server/agent.js`), también cuando llega en varias partes.
2. **El historial perdía la prueba de la búsqueda.** Los resultados de la búsqueda no se guardan (pesan mucho) y el modelo veía sus respuestas anteriores sin respaldo. Ahora queda anotado qué se buscó (`busquedas`) y el mensaje siguiente lleva una nota del sistema (`paraModelo`). Las instrucciones lo explican y piden consultar primero y hablar una sola vez (`server/prompt.js`).
3. **La conversación de la tablet no se olvidaba nunca.** Ahora empieza limpia tras 30 minutos sin hablarle (`PANEL_CONVERSACION_MIN`, 0 para nunca). El celular y Telegram conservan la suya.
4. **El motor de voz de la pantalla podía cortar y rearrancar.** En el ensayo con un aparato simulado, la versión anterior: cortaba la primera frase si el aparato tiene el vicio de matar la frase siguiente a una cancelación en vacío; partía «3.950 pesos» en dos frases («…en 3.» y «950 pesos.»); y al tocar para interrumpir seguía hablando con la frase siguiente mientras el micrófono grababa. Ahora cada respuesta lleva su número, no se cancela en vacío, una cifra o una abreviatura no parten la frase y una respuesta interrumpida no sigue (`speak`, `callar` y `enFrases` en `public/panel.js`).
5. **La voz salía de España.** Android entrega el idioma de cada voz como `es_US` y el código comparaba con `es-US`: no coincidía ninguna y quedaba la primera voz en español de la lista. Confirmado en el ensayo con la versión anterior. Ahora se compara bien y se elige primero por calidad y después por acento (Colombia, resto de Latinoamérica, España). Sin lista de voces se pide `es-US`.
6. **Ajustes permite escoger y probar la voz del aparato** en las dos pantallas.

### Archivos

`server/agent.js`, `server/prompt.js`, `server/memory.js`, `server/config.js`, `public/panel.js`, `public/app.js`, `public/panel.html`, `public/panel.css`, `public/centro/index.html`, `public/centro/centro.css`, `.env.example`, `test/conversacion.test.js`.

### Pruebas

- Pruebas automáticas: 50 (40 anteriores y 10 nuevas en `test/conversacion.test.js`), en Node 22 y 24.
- En navegador, con un sintetizador simulado que imita los vicios de los aparatos reales, en `/centro/` y `/panel.html`: 45 comprobaciones. Las del motor de voz fallan con la versión anterior y pasan con esta.

### Pendiente

- **Confirmar en la tablet** que las respuestas ya no se reinician. Si vuelve a pasar, anotar la frase exacta que dice Jarvis.
- No se sabe qué voces tiene instaladas la tablet; se ve al abrir Ajustes.
- La voz natural generada en el servidor llegó en la entrega siguiente: ver «Identidad de voz de Jarvis».

## Fase 2. Identidad visual (diciembre de 2026)

### Qué entrega

- **Pantalla nueva en `/centro/`**, con la identidad descrita en `docs/identidad.md`: negro grafito, azul eléctrico y cian, vidrio moderado, tipografías propias e iconos de línea. Se diseñó primero para la tablet en horizontal y se adapta a vertical y a celular.
- **Núcleo animado con siete estados reales:** reposo, escuchando, procesando, respondiendo, ejecutando, error y desconectado. «Error» y «Desconectado» quedan separados.
- **El servidor informa qué hace Jarvis.** Mientras se espera una respuesta, la pantalla sabe si Jarvis piensa o ejecuta una acción con efecto, y qué acción es.
- **La casa en la pantalla de inicio:** una tarjeta por espacio con su foto (atenuada si la luz está apagada), botón de lámpara para encender o apagar, cuántas luces hay encendidas y «Apagar todo».
- **Las pantallas anteriores no cambian.** `/panel.html` y la app siguen igual; el panel solo gana un enlace a la pantalla nueva en Ajustes.

### Archivos

| Archivo | Cambio |
|---|---|
| `public/centro/index.html`, `centro.css`, `centro.js` | Nuevos. La pantalla, sus estilos y lo que pinta con los datos reales. |
| `public/centro/nucleo.js` | Nuevo. Dibujo del núcleo y sus siete estados. |
| `public/centro/fuentes/` | Nuevo. Figtree y Saira (SIL OFL 1.1), servidas por Jarvis. |
| `public/panel.js` | Avisa a quien lo escuche de cada cambio de estado, de la casa, de las órdenes en curso y del volumen del micrófono, y publica `window.JarvisPanel`. Consulta `/api/actividad` mientras espera una respuesta. El aspecto del panel anterior no cambia. |
| `public/panel.css`, `public/panel.html` | La campana de los recordatorios pasa a la hoja de estilos; enlace a la pantalla nueva en Ajustes. |
| `public/sw.js` | `/centro` queda fuera de la copia sin conexión, igual que `/panel`. |
| `server/agent.js` | Lleva la actividad de cada conversación (`actividadDe`). |
| `server/tools/index.js` | `efecto()`: dice si una herramienta cambia algo. |
| `server/index.js` | `GET /api/actividad`. |
| `test/fase2.test.js` | Nuevo. Cinco pruebas. |
| `test/ayudas/casa-falsa.js` | La caída simulada tampoco acepta conexiones en vivo nuevas. |
| `docs/identidad.md` | Nuevo. |

### Decisiones

- **Una dirección aparte.** La pantalla nueva se puede probar sin tocar la que está en uso; el cambio en la tablet es abrir otra dirección.
- **No se duplicó la lógica.** La pantalla nueva carga el mismo `panel.js` (voz, casa, listas, reproductor, alarmas) y solo cambia lo que se ve. Así un arreglo sirve para las dos y la pantalla nueva hereda lo ya probado en la casa.
- **El estado «ejecutando» lo define el servidor, no el texto de la respuesta.** Sale de la misma clasificación que usa el registro de acciones.
- **Sin controles que todavía no existen.** La propuesta visual traía modos (Mañana, Noche, Salida) y barras de lluvia por hora; no se incluyen porque hoy no hay rutinas ni ese dato. Tampoco hay botón de lámpara donde no hay luces conectadas.
- **Consulta cada 5 s en el inicio.** El servidor responde de memoria (no llama a Home Assistant), así que un interruptor tocado en la pared se ve en la pantalla en pocos segundos. Los avisos en vivo quedan para la fase 3.
- **Tipografías locales.** La pantalla no pide nada a terceros para dibujarse. La palabra de activación y YouTube siguen cargando lo suyo, como antes.

### Pruebas

`npm test`: 40 pruebas, todas pasan en Node 22.24 y en Node 24.24 (35 anteriores y 5 nuevas).

- Nuevas: la actividad pasa por procesando y ejecutando y vuelve a reposo aunque la respuesta falle; solo cuenta como ejecutar lo que cambia algo; la página nueva tiene todos los elementos que la lógica compartida busca; no carga nada de terceros; el servidor la entrega y `/api/actividad` exige clave.
- En navegador (Playwright) con el servidor real y un Home Assistant simulado, 49 comprobaciones en 1280 × 800, 800 × 1280 y 390 × 844: los siete estados aparecen con su causa real (micrófono del navegador, orden lenta, interruptor que no responde, casa caída, tablet sin red); la lámpara de una tarjeta cambia la luz en la casa y un interruptor que no responde no queda encendido en la pantalla; un cambio hecho por fuera aparece solo; con la casa caída no se afirma el estado de las luces y la pantalla se recupera sola; abrir un espacio, apagar desde ahí y «Apagar todo» llegan a la casa. El panel anterior carga y enciende una luz igual que antes.
- Tamaños revisados además: 960 × 600, 1024 × 768, 1180 × 820, 1366 × 1024 y 1920 × 1080, con seis y con ocho espacios, con y sin fotos, y con una respuesta larga. Nada se desborda.
- Consola: sin errores, salvo el aviso del navegador cuando se simula la caída de la casa (la respuesta de error es la esperada).
- Rendimiento medido en el navegador de pruebas (sin tarjeta gráfica): en reposo el núcleo usa cerca del 5 % de un núcleo de procesador; los archivos propios de la pantalla pesan 167 KB.

**No probado todavía:** la pantalla nueva no se ha abierto en la tablet real. Falta ver ahí la fluidez del núcleo, el tamaño de los textos a la distancia de uso y la voz de punta a punta. La conversación se probó con respuestas simuladas, porque el entorno de pruebas no tiene clave del modelo.

### Errores encontrados y corregidos en el camino

- En el inicio la casa solo se consultaba cada 60 s: un cambio hecho en la pared tardaba en verse. Ahora, en la pantalla nueva, cada 5 s.
- El núcleo se deformaba en tablets angostas. Ahora es siempre redondo.
- Durante una orden dada con un botón el texto decía «Listo» mientras el núcleo mostraba «Ejecutando». Ahora dice «Enviando la orden a la casa…».

### Pendiente

- Prueba en la tablet real (ver arriba) y decidir cuándo pasa a ser la pantalla de inicio.
- Fotos de los espacios que aún no tienen.
- La app del celular conserva su aspecto; adoptará esta identidad más adelante.

### Siguiente

Fase 3, panel principal: organizar los módulos por importancia y disponibilidad real, notificaciones y avisos en vivo desde el servidor.

## Fase 1. Arquitectura del cerebro (diciembre de 2026)

### Qué entrega

- **Puerta de autorización.** Toda acción con efecto entra por un solo lugar con nombre fijo. Las herramientas de la casa solo aceptan acciones de una lista y aparatos del catálogo.
- **Aprobación humana.** Enviar un correo, borrar un evento y abrir una cerradura quedan en una tarjeta y solo se ejecutan cuando una persona toca «Aprobar». Antes la confirmación se pedía dentro de la conversación.
- **Gestor de dispositivos único.** Antes había dos caminos a Home Assistant con reglas distintas (botones y voz). Ahora hay uno, con catálogo por espacios, estado en vivo y comprobación del resultado.
- **Resultado real.** Jarvis y el panel dicen si un aparato no cambió o no tiene conexión, en vez de «listo».
- **Base de datos y registro de acciones.** SQLite incluido en Node, en el mismo volumen.
- **Luces por nombre de espacio.** «Apaga las habitaciones menos el pasillo» funciona aunque los interruptores sean `switch` en Home Assistant y el área se llame «Hab. Principal».

### Archivos

| Archivo | Cambio |
|---|---|
| `server/puerta.js` | Nuevo. Puerta de autorización y tarjetas de aprobación. |
| `server/acciones-casa.js` | Nuevo. Acciones de la casa con nombre fijo. |
| `server/dispositivos.js` | Nuevo. Gestor de dispositivos (recibe lo que estaba en `casa.js` y `tools/homeassistant.js`). |
| `server/registro.js` | Nuevo. Base de datos y registro de acciones. |
| `server/tools/historial.js` | Nuevo. Herramienta `historial_acciones`. |
| `server/tools/homeassistant.js` | `casa_estado` y `casa_controlar` reescritas sobre el gestor y la puerta. |
| `server/tools/gmail.js`, `calendar.js`, `n8n.js` | Enviar correo, borrar evento y ejecutar flujo pasan por la puerta. |
| `server/tools/index.js`, `server/agent.js`, `server/memory.js` | Llevan la sesión y las tarjetas de aprobación; anotan lo que hace la IA. |
| `server/index.js` | `/api/casa` por la puerta; rutas de aprobaciones y registro; arranque de la conexión en vivo. |
| `server/telegram.js` | Botones «Aprobar» y «Cancelar». |
| `server/prompt.js` | Reglas nuevas sobre aprobación y sobre decir el resultado comprobado. |
| `server/casa.js` | Queda solo con el identificador y la foto de cada espacio. |
| `public/app.js`, `public/styles.css` | Tarjeta de aprobación. |
| `public/panel.js` | Aviso cuando un aparato no respondió. |
| `Dockerfile`, `package.json` | Node 24. `ws` solo para pruebas. `body-parser` 2.4.0. |
| `test/fase1.test.js`, `test/ayudas/casa-falsa.js` | Nuevas pruebas con un Home Assistant simulado. |

### Decisiones

- **Home Assistant sigue siendo el núcleo de la casa.** Jarvis no habla con los aparatos directamente.
- **Sin MQTT.** Hoy no hay ningún aparato que lo use; agregarlo sería un servicio más que mantener.
- **WebSocket para leer, REST para ordenar.** El estado llega en vivo y las órdenes siguen por el camino que ya funcionaba.
- **SQLite incluido en Node (`node:sqlite`).** No agrega dependencias ni otro servicio. Por eso la imagen pasa de Node 20 (sin soporte desde abril de 2026) a Node 24.
- **Las tarjetas pendientes viven en memoria.** Un reinicio las cancela y el cuerpo de un correo nunca toca el disco.
- **El registro guarda lo mínimo.** Quién, qué, sobre qué y resultado, durante 90 días.
- **La aprobación es un toque, no una frase.** Un «sí» dicho en la conversación lo interpreta la IA, y eso es justo lo que se quería evitar.
- **Se conserva el formato de los botones del panel actual.** El servidor lo traduce a acciones con nombre fijo, así la tablet no necesita cambios para seguir funcionando.

### Pruebas

`npm test`: 35 pruebas, todas pasan en Node 22.24 y en Node 24.24.

- 22 pruebas anteriores. Cuatro se reescribieron porque describían el contrato anterior de la casa.
- 13 pruebas nuevas contra un Home Assistant simulado que responde por REST y WebSocket: registro, nombres de espacios, catálogo, órdenes por espacio con excepción, aparato que no cambia, aparato sin conexión, Home Assistant caído, rechazo de servicios y aparatos que no están en la lista, cerradura (tablet, Telegram, aprobación, cancelación y vencimiento), correo, botones de Telegram, estado en vivo con caída y reconexión, y el servidor completo por HTTP.
- En navegador (Playwright, 390 × 844 y 1280 × 800): la tarjeta de aprobación aparece, aprueba y muestra el resultado; el panel muestra el aviso cuando un interruptor no responde. Sin errores de consola.
- Medido con la casa simulada: consultar la casa tarda 1,1 ms de mediana y ya no hace llamadas a Home Assistant (antes, dos por consulta); encender y comprobar una luz, 27 ms. Memoria en reposo: unos 20 MB más por el código nuevo y unos 25 MB más por pasar a Node 24.
- En Node 20 arranca igual, sin base de datos (registro en memoria) y por consulta directa.
- Imagen de Docker construida con `node:24-alpine` y ejercitada contra la casa simulada: casa en vivo, base de datos en el volumen, botones del panel, rechazos y registro que sobrevive a un reinicio. En reposo usa unos 134 MB.

**Probado en la casa real (29 de diciembre de 2026, ya publicado):** encender una luz desde la tablet, preguntar qué luces están encendidas y una pregunta de actualidad con búsqueda en internet. Las tres funcionaron.

**No probado todavía:** la tarjeta de aprobación de un correo (se prueba desde la app del celular, porque la tablet no tiene correo) y cuánto tardan los interruptores Tuya en confirmar (si pasan de 5 segundos hay que subir `HA_ESPERA_MS`).

### Errores encontrados y corregidos en el camino

- `casa_estado` con dominio `light` no encontraba nada porque los interruptores son `switch`. Ahora se busca por tipo y por espacio.
- La búsqueda por nombre exigía coincidencia exacta («habitación principal» no encontraba «Hab. Principal»).
- El destinatario de un correo ahora se valida como dirección completa.
- La consulta de una cámara no tenía tiempo límite.
- `body-parser` se actualizó a 2.4.0 (`npm audit` queda en cero).

### Pendiente

- Lo que falta de la prueba real en la casa (ver arriba).
- Las cámaras y la cerradura siguen sin controles en Home Assistant: Jarvis responde que están pendientes de conexión.
- Sesiones por aparato, cabeceras de seguridad, usuario sin privilegios en la imagen y quitar los datos personales del texto por defecto: fase 9.
- Avisos en vivo hacia las pantallas (hoy el panel sigue consultando cada 8 segundos): fase 3, con la interfaz nueva.
- Migrar listas, recordatorios y memoria a la base de datos: fases 6 y 7, de a uno y con copia previa.

### Siguiente

Fase 2, identidad visual (arriba).

## Búsqueda en internet (diciembre de 2026)

El registro del servicio mostraba «búsqueda web desactivada: Country code CO is not supported». El servicio de búsqueda no admite todos los códigos de país y Jarvis, al recibir el rechazo, apagaba la búsqueda hasta el siguiente reinicio.

- Archivos: `server/agent.js`, `server/config.js`, `server/index.js`, `.env.example`, `README.md`, `test/agent.test.js`.
- Decisión: no enviar país por defecto (la ciudad y la zona horaria ubican los resultados) y, si el servicio rechaza la ubicación, buscar sin ella en vez de apagar la búsqueda. El estado se informa en `/api/health` (`busquedaWeb`).
- Pruebas: la prueba de internet cubre el rechazo del país, el de la ubicación y la organización sin búsqueda.
- Confirmado en la instalación el 29 de diciembre de 2026 con una pregunta de actualidad.

## Arreglos previos (diciembre de 2026)

Freno a quien prueba claves (10 claves distintas equivocadas, 15 minutos de espera), permisos de la tablet por voz iguales a los de sus botones, tiempo límite en las llamadas a Home Assistant, y avisos claros cuando la casa no responde en vez de «todo apagado». De n8n, la tablet solo ve el registro de gastos y los flujos con `"panel": true`.

## Fase 0. Auditoría (diciembre de 2026)

Matriz de 51 funcionalidades con evidencia por archivo y línea, riesgos, y la arquitectura que esta fase 1 empieza a construir. El documento completo se entregó aparte. Lo marcado como crítico queda resuelto entre los arreglos previos y la fase 1.
