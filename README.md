# Jarvis — tu asistente personal por voz

App propia (PWA instalable) + servidor Node con Claude como cerebro. Le hablas y actúa sobre tu agenda de Google, tu Gmail, tus flujos de n8n y, cuando lo conectes, tu casa con Home Assistant.

```
Celular / PC ──voz──▶ PWA (public/) ──HTTPS──▶ Servidor (server/) ──▶ Claude (API)
                                                     │
                       Google Calendar + Gmail ◀─────┼─────▶ n8n (webhooks)
                                                     └─────▶ Home Assistant
```

## Lo que necesitas

- Tu VPS con EasyPanel (o cualquier sitio donde corra Docker / Node 20+).
- Tu API key de Anthropic.
- Un cliente OAuth de Google (gratis) para Calendar y Gmail.
- Un dominio o subdominio con HTTPS (EasyPanel lo da). El micrófono del navegador solo funciona en HTTPS.

## 1. Google Cloud (10 minutos, una sola vez)

1. Entra a [console.cloud.google.com](https://console.cloud.google.com) y crea un proyecto `Jarvis` (o reutiliza el que usas con n8n).
2. **APIs y servicios → Biblioteca**: habilita **Google Calendar API** y **Gmail API**.
3. **Pantalla de consentimiento OAuth**: tipo *Externo*, nombre `Jarvis`, y en **Usuarios de prueba** agrega tu correo (el de la agenda y el Gmail que quieres usar).
4. **Credenciales → Crear credencial → ID de cliente OAuth** → tipo *Aplicación web*.
   - URI de redirección autorizada: `https://TU-DOMINIO/auth/google/callback`
5. Copia el **Client ID** y el **Client Secret**.

## 2. Desplegar en EasyPanel

1. Sube esta carpeta a un repositorio de GitHub (privado está bien).
2. En EasyPanel: **Create Service → App** → fuente *GitHub* → tu repo → Build: *Dockerfile*.
3. **Environment**: pega el contenido de `.env.example` con tus valores. Obligatorias:
   `JARVIS_PASSWORD`, `ANTHROPIC_API_KEY`, `PUBLIC_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
4. **Mounts → Volume**: nombre `jarvis-data`, ruta de montaje `/data` (ahí viven la memoria, las sesiones y el token de Google; sin esto se pierden en cada despliegue).
5. **Domains**: agrega tu subdominio con HTTPS, puerto `3000`.
6. Deploy.

Sin Docker: `npm ci && cp .env.example .env` (edítalo) `&& npm start`.

## 3. Primer arranque

1. Abre `https://TU-DOMINIO` → en **Ajustes** escribe la clave (`JARVIS_PASSWORD`) y guarda.
2. Conecta Google una sola vez: abre `https://TU-DOMINIO/auth/google?key=TU_CLAVE`, acepta los permisos. Verás "Google conectado".
3. Vuelve a la app: el chip **Google conectado** debe estar en verde.
4. Instálala: en Android/Chrome *Agregar a pantalla de inicio*; en iPhone/Safari *Compartir → Agregar a inicio*; en PC el ícono de instalar en la barra de direcciones.

Pruébalo: *"¿Qué tengo mañana?"*, *"Agéndame visita de obra el martes a las diez en la bodega"*, *"¿Tengo correos importantes?"*, *"Recuerda que el contador es Jorge, su correo es…"*.

## Voz

- **Micrófono**: si el servidor tiene `GROQ_API_KEY` (gratis en console.groq.com) u `OPENAI_API_KEY`, la app graba tu voz y la transcribe con Whisper en el servidor: funciona en iPhone, en la app instalada y en Fully Kiosk. Toca el micrófono, habla, y se envía solo cuando haces una pausa (o toca otra vez para enviar). Sin esa clave usa el reconocimiento del navegador.
- **Manos libres** (icono de audífonos): al terminar de responder vuelve a escuchar. Ideal con el celular en un soporte o una tablet en la pared.
- **Voz de respuesta**: en la app del celular, en Ajustes puedes elegir la voz del sistema (las "Google español" en Android y las "Mónica/Paulina/Jorge" en Apple suenan bien) y la velocidad.
- **Diagnóstico de escucha** (tablet): en Ajustes, una ventana para saber por qué Jarvis oye mal. Muestra el nivel del micrófono en vivo, hace pruebas a distintas distancias (qué entendió el motor, cuánto acertó y cuánto tardó) y lleva un registro por etapas de cada turno, sin guardar audio. Guía: [`docs/escucha.md`](docs/escucha.md).
- **Identidad de voz Jarvis** (tablet): Jarvis puede hablar con una voz natural generada en el servidor, sin depender de un solo proveedor (Azure, Google o ElevenLabs). En Ajustes, la sección «Identidad de voz Jarvis» junta las voces de los servicios conectados, deja escuchar muestras, elegir, ajustar lo que cada voz permita y guardar; muestra el estado de conexión de cada servicio con una prueba real, y lleva la cuenta del consumo con límites propios. Si el servicio principal falla, habla el de respaldo que se haya autorizado y, si no, la voz del aparato. Cómo conectarlo y qué cuesta: `docs/voz.md`.
- En escritorio, mantén presionada la **barra espaciadora** para hablar.

## Videos y podcasts

- **Podcasts** (sin configurar nada): *"pon el último episodio de La Silla Vacía"*. Usa el buscador de Apple Podcasts y suena dentro de la app.
- **YouTube**: agrega `YOUTUBE_API_KEY` (Google Cloud → APIs y servicios → Biblioteca → *YouTube Data API v3* → Habilitar; luego Credenciales → Crear credencial → Clave de API). Después: *"ponme una receta de ajiaco"*, *"otro"*, *"pausa"*, *"adelanta un minuto"*, *"cierra el video"*.
- Mientras algo suena, el modo manos libres no escucha; toca el micrófono para hablarle (pausa lo que suena y lo retoma si no pediste nada del reproductor).
- En iPhone, Safari no deja arrancar un video de YouTube con sonido sin un toque: toca ▶ en el video. Los podcasts sí arrancan solos.

## Panel de la casa (tablet en la pared)

`https://TU-DOMINIO/panel.html`: hora, clima, agenda de hoy, lista de mercado (tocable), temporizadores, gasto del mes y botones de la casa, con Jarvis dentro. Pensado para una tablet Android con **Fully Kiosk Browser**.

**Espacios:** arriba hay una pestaña por cada *área* de Home Assistant. Cada una abre un tablero con la foto o el render del cuarto de fondo y un botón grande por aparato: luces, enchufes, ventilador (velocidad), aire (temperatura), persianas, cámaras (imagen que se actualiza; toca para verla en grande), sensores, escenas y "Apagar todo". Para que un aparato salga en su espacio, asígnale el área en Home Assistant (Ajustes → Dispositivos → el aparato → Área). La foto de fondo se sube desde Ajustes del panel **entrando con la clave principal** (desde el celular o el computador, no desde la tablet). `panel.html?demo` muestra una casa de ejemplo sin tocar nada real.

**Cerraduras:** el panel y la voz del panel pueden *poner el seguro*, nunca abrir. Desde la app principal, abrir exige confirmación explícita.

**Seguridad (importante, es una pantalla que ve todo el mundo):**
- Usa `PANEL_PASSWORD`, nunca la clave principal. Esa clave solo puede: agenda (ver y crear), lista, temporizadores, clima, gasto del mes, casa y medios. **No** lee ni envía correo, **no** borra eventos y **no** toca la memoria permanente. Su conversación va aparte de la del celular.
- Si se pierde la tablet, cambia `PANEL_PASSWORD` y Deploy: la tablet queda fuera sin afectar tu celular.
- La palabra de activación corre dentro de la tablet (Picovoice): el micrófono no sale de la casa hasta que dices "Jarvis"; luego el audio va solo a tu servidor y a Whisper.

Variables: `PANEL_PASSWORD` (obligatoria para el panel), `WEATHER_LAT/LON/PLACE`, `FINANCE_SHEET_ID` (gasto del mes; requiere volver a autorizar Google una vez, porque añade permiso de solo lectura a Sheets), `PICOVOICE_ACCESS_KEY` (palabra "Jarvis"; sin ella se usa el orbe para hablar).

**Fully Kiosk recomendado:** URL de inicio `/panel.html`; activar "Autoplay media", "Enable Microphone"; "Keep screen on"; "Screen off schedule" de noche o "Motion detection" para encender la pantalla; PIN de administrador; desactivar barra de direcciones y gestos de salida.

## Centro de control (pantalla nueva)

`https://TU-DOMINIO/centro/`: la misma información y los mismos controles del panel, con la identidad visual nueva (ver `docs/identidad.md`). Usa la misma `PANEL_PASSWORD` y los mismos permisos. Está pensada para la tablet en horizontal y se adapta a vertical y a celular.

- El núcleo de Jarvis muestra siete estados reales: en reposo, escuchando, procesando, respondiendo, ejecutando, error y desconectado. Tócalo para hablarle.
- Cada espacio es una tarjeta con su foto. El botón de lámpara enciende o apaga sus luces; tocar la tarjeta abre el espacio con todos sus aparatos.
- `centro/?demo` muestra una casa de ejemplo sin tocar nada real.
- El panel anterior sigue en `/panel.html`. Para que la tablet abra la pantalla nueva, cambia la URL de inicio de Fully Kiosk a `/centro/`.

## Conectar tus flujos de n8n

Cada flujo con un *Webhook* en n8n puede ser una herramienta. Defínelos en la variable `N8N_FLOWS` (JSON) o en el archivo `/data/flujos.json`:

```json
[
  {
    "nombre": "registrar_gasto",
    "descripcion": "Registra un gasto en la hoja familiar. Datos: monto (número en pesos), categoria, descripcion",
    "url": "https://TU-N8N/webhook/registrar-gasto"
  },
  {
    "nombre": "publicar_instagram",
    "descripcion": "Programa una publicación. Datos: marca (paz_puerto | 3p | consultorio), texto",
    "url": "https://TU-N8N/webhook/publicar",
    "cabeceras": { "x-jarvis-token": "algo-secreto" }
  }
]
```

Desde la tablet (`PANEL_PASSWORD`) solo se puede pedir el registro de gastos (`registrar_gasto`) y los flujos que lleven `"panel": true`. Con `"panel": false` se quita.

A los flujos que publican, pagan o le escriben a alguien ponles `"aprobar": true`: Jarvis los deja en una tarjeta y solo los ejecuta cuando tocas «Aprobar» en la app (o el botón en Telegram).

Jarvis envía un `POST` con JSON `{ "origen": "jarvis", ...datos }`. Lo que el webhook responda, Jarvis se lo cuenta al usuario. Reinicia el servicio después de cambiar la variable.

## Conectar la casa (Home Assistant)

Cuando tengas Home Assistant:

1. En HA: **Perfil → Seguridad → Tokens de acceso de larga duración → Crear**.
2. Variables: `HA_URL=https://tu-home-assistant` (debe ser alcanzable desde el VPS: Nabu Casa, Cloudflare Tunnel o un túnel propio) y `HA_TOKEN=...`.
3. Reinicia. Aparecen las herramientas `casa_estado` y `casa_controlar`: *"apaga las luces de las habitaciones menos la del pasillo"*, *"pon el aire a veintidós"*, *"¿quedó algo encendido?"*.

Cómo trabaja Jarvis con la casa (detalle en [docs/arquitectura.md](docs/arquitectura.md)):

- **Estado en vivo.** Mantiene una conexión permanente con Home Assistant y se entera de cada cambio, también de los que se hacen en la pared. Si esa conexión se cae, sigue funcionando por consulta directa y se reconecta sola.
- **Acciones con nombre fijo.** Ni la IA ni un botón pueden llamar un servicio cualquiera de Home Assistant: solo `encender`, `apagar`, `alternar`, `brillo`, `velocidad`, `temperatura`, `modo_clima`, persianas y cerraduras, y solo sobre aparatos que existen en Home Assistant.
- **Resultado comprobado.** Después de cada orden lee el estado del aparato. Si no cambió o no tiene conexión, lo dice en vez de responder «listo».
- **Registro.** Cada acción queda anotada: quién la pidió, desde dónde, sobre qué y con qué resultado. Pregúntale *"¿qué se hizo hoy en la casa?"* o consulta `GET /api/acciones` con la clave principal.

## Estructura

```
server/
  index.js        API, autenticación, OAuth de Google, archivos estáticos
  agent.js        bucle de tool use con Claude
  prompt.js       personalidad e instrucciones de Jarvis
  memory.js       historial por sesión + memoria permanente (/data/memoria.md)
  google.js       OAuth2 y clientes de Calendar y Gmail
  puerta.js       puerta de autorización: toda acción con efecto entra por aquí y lo sensible espera a una persona
  acciones-casa.js  las acciones de la casa que la puerta conoce (nombre fijo, tipo de aparato, quién puede)
  dispositivos.js gestor de dispositivos: única entrada a Home Assistant, estado en vivo, ejecutar y comprobar
  registro.js     base de datos (SQLite en /data/jarvis.db) y registro de acciones
  casa.js         identificador y foto de fondo de cada espacio
  voz/            voz natural de Jarvis: la capa de voz (index.js), un adaptador por servicio (azure, google, elevenlabs) y la cuenta de consumo
  tools/          una herramienta por archivo (agenda, correo, n8n, casa, hora, memoria, historial)
public/           la PWA (index.html, app.js, styles.css, sw.js, manifest, íconos)
docs/             arquitectura, identidad visual, voz y registro de evolución
test/             pruebas automáticas (npm test), con un Home Assistant simulado
```

Necesita Node 22.13 o superior (la imagen usa Node 24), porque la base de datos y la conexión en vivo vienen incluidas en Node y no agregan dependencias.

Para añadir una herramienta nueva: crea un archivo en `server/tools/` con `definition` (nombre, descripción, `input_schema`) y `execute(input)`, y agrégala en `server/tools/index.js`. Nada más.

## Seguridad

- Toda la API exige la clave (`Authorization: Bearer`). Úsala larga; el navegador la guarda en el dispositivo.
- La API key de Anthropic y el token de Google nunca llegan al celular: viven en el servidor y en el volumen `/data`.
- Enviar correos, borrar eventos y abrir una cerradura no los decide la IA: quedan en una tarjeta con el detalle exacto y solo se ejecutan cuando una persona toca «Aprobar» con la clave principal (o el botón en el chat autorizado de Telegram). La tarjeta vence a los 10 minutos. Desde la tablet y por Telegram nunca se abre una cerradura.
- La IA no puede llamar servicios de Home Assistant por su cuenta: solo acciones con nombre fijo sobre aparatos del catálogo, por la misma puerta que los botones.
- Cada acción queda en el registro (`/data/jarvis.db`, 90 días). No se guarda el contenido de correos ni de conversaciones.
- Límite de 40 peticiones por minuto por IP.
- Tras 10 claves equivocadas distintas desde la misma conexión, hay que esperar 15 minutos (reiniciar el servicio lo borra).

## Próximas fases (ideas)

- Notas de voz con Whisper para transcripción más precisa que la del navegador.
- Briefing automático de la mañana (agenda + correos) enviado a Telegram o al celular.
- Palabra de activación "Jarvis" con un parlante en casa (Home Assistant Assist + wake word).
- Voz premium (ElevenLabs) para el efecto completo.

## Recordatorios, resumen de la mañana y Telegram

- **Recordatorios**: "recuérdame a las 5 llamar al proveedor", "todos los lunes a las 8 recuérdame la nómina". Se guardan en `DATA_DIR/recordatorios.json`. Los personales llegan al celular por Telegram; los de la casa ("recuérdenle a todos…") suenan además en el panel, que los muestra bajo los temporizadores. El panel nunca muestra los que son solo del celular.
- **Resumen de la mañana**: "mándame el resumen todos los días a las 6:30". A esa hora Jarvis arma agenda, clima, correos importantes y recordatorios del día y lo envía por Telegram.
- **Telegram**: con `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` se le puede escribir o mandar notas de voz desde cualquier parte. Solo responde a los chats autorizados; a cualquier otro le dice una vez que es privado. Usa *long polling* (no hay que abrir puertos). Por Telegram no se abren cerraduras. Usa un bot exclusivo para Jarvis: si el mismo bot ya tiene un webhook (por ejemplo en n8n), no podrá recibir mensajes.

## Internet y fotos

- **Búsqueda en internet**: Jarvis busca cuando la respuesta depende de información actual (noticias, precios, el dólar, horarios). Usa la herramienta de búsqueda de Anthropic, que se cobra aparte por búsqueda; `WEB_SEARCH=off` la apaga. Si la organización de Anthropic la tiene desactivada, Jarvis lo detecta y sigue funcionando sin ella. Si el servicio rechaza la ubicación (no admite todos los países), Jarvis busca sin ella en vez de apagar la búsqueda. El estado se ve en `/api/health` (`busquedaWeb`). Las fuentes se muestran bajo la respuesta (app y panel) o como enlaces (Telegram).
- **Fotos**: desde la app principal (botón de cámara) o por Telegram se le puede mandar una foto: una factura para anotar el gasto, la nevera para una receta, una obra para dejar una observación. La foto se reduce en el celular antes de subir y no se guarda en el historial. El panel de la casa no recibe fotos.

## Bitácora de obra y avisos de agenda

- **Bitácora de obra (Notion)**: "anota en la obra tal que falta impermeabilizar la terraza", "¿qué pendientes tengo en la bodega?", "ya se resolvió lo de la terraza". Cada nota queda en una base de Notion con obra, tipo (Observación, Pendiente, Avance, Compra, Seguridad, Acuerdo), fecha y, si se mandó, la foto. El nombre de la obra se empareja con las que ya existen; si no coincide con ninguna se crea y Jarvis lo avisa. Solo desde la app principal o Telegram, no desde el panel. Requiere `NOTION_TOKEN` y `NOTION_BITACORA_DS`.
- **Avisos de agenda**: 30 minutos antes de cada cita con hora (configurable por voz: "avísame una hora antes") llega un aviso con el lugar y, si la cita es por fuera (tiene dirección o es una visita, obra, recorrido…), la probabilidad de lluvia a esa hora. Va por Telegram; si no está conectado, suena en el panel de la casa. Cada cita se avisa una sola vez.

## Cotizaciones

Tablero en Notion con las cotizaciones que se deben, las enviadas y cómo terminaron (campos: Cotización, Cliente, Contacto, Empresa, Estado, Valor, Canal, Fecha solicitud, Fecha envío, Vigencia hasta, Último seguimiento, Notas, Ref). Requiere `NOTION_TOKEN` y `NOTION_COTIZACIONES_DS`.

- **Por voz o Telegram**: "Fulano me pidió cotización de una cubierta" (queda *Por cotizar*), "registra una cotización para el centro comercial por 29 millones", "¿a quién le debo cotización?", "marca la de tal como perdida", "ya le hice seguimiento a tal", "¿cuánto hay cotizado?". También se le puede mandar el PDF o una foto de la cotización y saca los datos.
- **Automático**: una vez al día registra las cotizaciones enviadas por correo (asunto con "Cotización" y adjunto), con valor y vigencia si están en el cuerpo, sin duplicar.
- **Avisos**: cada mañana manda por Telegram las que se deben hace 2 días o más y las enviadas sin movimiento hace `COTIZACION_SEGUIMIENTO_DIAS` (5) o más; cada una se recuerda como mucho una vez por semana y las de más de 90 días no se persiguen.
- **Seguimiento**: "prepara el seguimiento de…" redacta el mensaje según el canal (correo formal o WhatsApp corto para copiar). Jarvis no envía WhatsApp ni manda correos sin aprobación.

