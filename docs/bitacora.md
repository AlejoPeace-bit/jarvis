# Registro de evolución

Cada fase deja aquí qué se hizo, qué archivos cambiaron, qué se decidió, cómo se probó y qué queda pendiente.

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

**No probado todavía:** nada de esto se ha ejecutado contra la casa real. Falta comprobar en la instalación: que la conexión en vivo se establece con la dirección interna de Home Assistant, cuánto tardan los interruptores Tuya en confirmar (si pasan de 5 segundos hay que subir `HA_ESPERA_MS`) y el envío real de un correo aprobado.

### Errores encontrados y corregidos en el camino

- `casa_estado` con dominio `light` no encontraba nada porque los interruptores son `switch`. Ahora se busca por tipo y por espacio.
- La búsqueda por nombre exigía coincidencia exacta («habitación principal» no encontraba «Hab. Principal»).
- El destinatario de un correo ahora se valida como dirección completa.
- La consulta de una cámara no tenía tiempo límite.
- `body-parser` se actualizó a 2.4.0 (`npm audit` queda en cero).

### Pendiente

- Prueba real en la casa (ver arriba).
- Las cámaras y la cerradura siguen sin controles en Home Assistant: Jarvis responde que están pendientes de conexión.
- Sesiones por aparato, cabeceras de seguridad, usuario sin privilegios en la imagen y quitar los datos personales del texto por defecto: fase 9.
- Avisos en vivo hacia las pantallas (hoy el panel sigue consultando cada 8 segundos): fase 3, con la interfaz nueva.
- Migrar listas, recordatorios y memoria a la base de datos: fases 6 y 7, de a uno y con copia previa.

### Siguiente

Fase 2, identidad visual: aplicar la propuesta aprobada, con el núcleo de siete estados (falta separar «Error» de «Desconectado»).

## Búsqueda en internet (diciembre de 2026)

El registro del servicio mostraba «búsqueda web desactivada: Country code CO is not supported». El servicio de búsqueda no admite todos los códigos de país y Jarvis, al recibir el rechazo, apagaba la búsqueda hasta el siguiente reinicio.

- Archivos: `server/agent.js`, `server/config.js`, `server/index.js`, `.env.example`, `README.md`, `test/agent.test.js`.
- Decisión: no enviar país por defecto (la ciudad y la zona horaria ubican los resultados) y, si el servicio rechaza la ubicación, buscar sin ella en vez de apagar la búsqueda. El estado se informa en `/api/health` (`busquedaWeb`).
- Pruebas: la prueba de internet cubre el rechazo del país, el de la ubicación y la organización sin búsqueda.
- Pendiente: confirmarlo contra el servicio real con una pregunta de actualidad.

## Arreglos previos (diciembre de 2026)

Freno a quien prueba claves (10 claves distintas equivocadas, 15 minutos de espera), permisos de la tablet por voz iguales a los de sus botones, tiempo límite en las llamadas a Home Assistant, y avisos claros cuando la casa no responde en vez de «todo apagado». De n8n, la tablet solo ve el registro de gastos y los flujos con `"panel": true`.

## Fase 0. Auditoría (diciembre de 2026)

Matriz de 51 funcionalidades con evidencia por archivo y línea, riesgos, y la arquitectura que esta fase 1 empieza a construir. El documento completo se entregó aparte. Lo marcado como crítico queda resuelto entre los arreglos previos y la fase 1.
