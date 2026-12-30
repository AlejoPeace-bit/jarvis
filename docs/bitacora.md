# Registro de evolución

Cada fase deja aquí qué se hizo, qué archivos cambiaron, qué se decidió, cómo se probó y qué queda pendiente.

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
- La voz sigue siendo la del aparato hasta que exista la voz natural generada en el servidor.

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
