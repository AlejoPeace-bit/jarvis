# Arquitectura de Jarvis

Jarvis es un solo servidor (Node y Express) organizado por capas. Ninguna capa se salta a la siguiente: la interfaz solo habla con el servidor, la IA solo pide acciones a la puerta de autorización, y la única pieza que habla con Home Assistant es el gestor de dispositivos.

```
 Pantallas (app, panel)     Telegram        IA (Claude)        Rutinas (fase 7)
          │                    │                │                    │
          └──── botón ─────────┴──── voz/chat ──┴──── herramienta ───┘
                                       │
                         ┌─────────────▼─────────────┐
                         │   Puerta de autorización   │  server/puerta.js
                         │ nombre fijo · valida datos │  server/acciones-casa.js
                         │ permitida / aprobación /   │
                         │ prohibida                  │
                         └──────┬──────────────┬──────┘
                    aprobación  │              │ registro
                 humana (tarjeta)│              ▼
                                │      server/registro.js  →  /data/jarvis.db (SQLite)
                                ▼
                  ┌──────────────────────────┐
                  │  Gestor de dispositivos   │  server/dispositivos.js
                  │ catálogo · estado en vivo │
                  │ ejecutar · comprobar      │
                  └────────────┬─────────────┘
                               ▼
                        Home Assistant  →  aparatos
```

## Las capas

| Capa | Archivos | Qué hace |
|---|---|---|
| Interfaz | `public/` | App de conversación, panel de la tablet y centro de control (`/centro/`, la pantalla nueva; ver `docs/identidad.md`). El panel y el centro comparten la lógica de `panel.js`. No guardan claves de servicios. |
| Cerebro conversacional | `server/agent.js`, `server/prompt.js` | Bucle de herramientas con Claude. Entiende la petición y elige una herramienta. |
| Puerta de autorización | `server/puerta.js`, `server/acciones-casa.js` | Decide si una acción se hace, se rechaza o espera a una persona, y la anota. |
| Gestor de dispositivos | `server/dispositivos.js` | Única entrada a Home Assistant: catálogo, estado en vivo, ejecución y comprobación. |
| Servicios externos | `server/tools/`, `server/google.js`, `server/telegram.js`, `server/stt.js` | Agenda, correo, n8n, Notion, clima, voz a texto. |
| Voz de Jarvis | `server/voz/` (`index.js` es la capa de voz; `azure.js`, `google.js` y `elevenlabs.js`, un adaptador por servicio; `consumo.js`, la cuenta interna), `public/centro/voz.js` | Voz natural generada en el servidor, independiente del proveedor: biblioteca unificada de voces, respaldo automático entre servicios y, al final, la voz del aparato; límites internos y consumo; sección «Identidad de voz Jarvis». El cerebro conversacional entrega texto y no sabe qué servicio lo dice. Ver `docs/voz.md`. |
| Base de datos | `server/registro.js` | SQLite incluido en Node (`/data/jarvis.db`). Hoy guarda el registro de acciones. |
| Seguridad y acceso | `server/index.js`, `server/intentos.js` | Claves y roles, freno a claves erradas, límite de peticiones. |

## Cómo viaja una acción

1. Llega una petición por un botón (`POST /api/casa`), por voz o chat (la IA llama una herramienta) o por Telegram.
2. Se convierte en una acción con **nombre fijo** (`casa.apagar`, `correo.enviar`…) y unos datos.
3. La puerta **valida** los datos. En la casa, cada aparato pedido debe existir en el catálogo de Home Assistant y admitir esa acción.
4. La puerta **decide** según quién pide y qué pide: permitida, necesita aprobación o prohibida.
5. Si necesita aprobación, queda una **tarjeta** con el detalle exacto. Se ejecuta solo cuando alguien toca «Aprobar» con la clave principal (`POST /api/aprobaciones/:id`) o el botón en el chat autorizado de Telegram. Vence a los 10 minutos.
6. El gestor de dispositivos **ejecuta** en Home Assistant y **comprueba** leyendo el estado del aparato.
7. La acción queda en el **registro** con su resultado real, y ese mismo resultado es el que se le devuelve a la pantalla o a la IA.

## Qué decide la puerta

| Acción | Clave principal (app) | Telegram | Tablet |
|---|---|---|---|
| `casa.encender`, `apagar`, `alternar`, `brillo`, `velocidad`, `temperatura`, `modo_clima`, persianas | Permitida | Permitida | Permitida |
| `casa.cerrar_cerradura` | Permitida | Permitida | Permitida |
| `casa.abrir_cerradura` | Con aprobación | Prohibida | Prohibida |
| Rutinas de Home Assistant (`script.*`, con `casa.encender`) | Permitida | Permitida | Prohibida |
| `correo.enviar` | Con aprobación | Con aprobación | Prohibida |
| `agenda.eliminar_evento` | Con aprobación | Con aprobación | Prohibida |
| `flujo.ejecutar` (n8n) | Permitida, o con aprobación si el flujo trae `"aprobar": true` | Igual | Solo el registro de gastos y los flujos con `"panel": true` |
| Cualquier servicio de Home Assistant que no esté en esta lista | No existe | No existe | No existe |

La IA no aprueba nada. Las herramientas `enviar_correo`, `eliminar_evento` y `casa_controlar` solo dejan la tarjeta; lo que se ejecuta es exactamente lo que la tarjeta mostró.

## Gestor de dispositivos

- **Catálogo.** Sale de Home Assistant: cada aparato con su espacio (área), tipo y estado. Un interruptor de pared cuyo nombre habla de iluminación cuenta como luz. Lo que no está en Home Assistant no existe para Jarvis.
- **Nombres.** `fichas()` reduce un nombre a sus palabras propias, sin tildes ni plurales y con sinónimos (cuarto, alcoba y hab. son habitación). Así «la habitación principal» encuentra «Hab. Principal» y «las habitaciones» encuentra todas.
- **Estado en vivo.** Una conexión WebSocket permanente con Home Assistant (`/api/websocket`) recibe cada cambio. Hay latido cada 30 segundos y reconexión con espera creciente. Sin esa conexión, todo sigue por consulta REST.
- **Ejecutar y comprobar.** Tras cada orden espera hasta `HA_ESPERA_MS` (5 segundos) a que el aparato muestre el estado pedido. Cada aparato termina en uno de estos resultados:

| Resultado | Significa |
|---|---|
| `confirmada` | El aparato cambió. |
| `sin_confirmar` | La orden se envió y el aparato no cambió a tiempo. |
| `enviada` | No hay cómo comprobarlo (escenas y rutinas). |
| `sin_conexion` | El aparato no responde; no se le envió nada. |
| `error` | Home Assistant rechazó la orden. |

## Registro de acciones

Tabla `acciones` en `/data/jarvis.db`: fecha, origen (`boton`, `ia`, `aprobacion`, `rutina`), rol, canal, sesión, acción, objetivo, resultado (`hecha`, `sin_confirmar`, `pendiente`, `rechazada`, `error`, `cancelada`, `vencida`), detalle por aparato y duración.

- Se conserva 90 días.
- No guarda el cuerpo de los correos ni las conversaciones. De un correo queda solo el destinatario.
- Las tarjetas pendientes viven en memoria: un reinicio las cancela.
- Se consulta con la herramienta `historial_acciones` («¿qué se hizo hoy en la casa?») o con `GET /api/acciones` (clave principal).

## Rutas nuevas

| Ruta | Quién | Para qué |
|---|---|---|
| `POST /api/casa` | Cualquier clave | Botones. Acepta `{ accion, entity_ids, valor, modo }` o el formato anterior `{ servicio, entity_ids, datos }`. Responde `aviso` si algún aparato no cumplió. |
| `GET /api/aprobaciones` | Clave principal | Tarjetas que siguen esperando. |
| `POST /api/aprobaciones/:id` | Clave principal | `{ "decision": "aprobar" }` o `"cancelar"`. |
| `GET /api/acciones` | Clave principal | Registro. Parámetros: `limite`, `desde` (milisegundos), `casa=1`. |
| `GET /api/health` | Cualquier clave | Ahora incluye `casa` (en vivo o por consulta) y `registro` (motor de la base de datos). |
| `GET /api/actividad?sessionId=` | Cualquier clave | Qué hace Jarvis ahora en esa conversación: `{ fase: "reposo" \| "procesando" \| "ejecutando", etiqueta }`. La pantalla lo consulta mientras espera la respuesta. La tablet solo ve sus propias conversaciones. |
| `GET /api/voz`, `POST /api/voz/ajustes`, `POST /api/voz/probar`, `POST /api/voz/hablar` | Cualquier clave; el servicio de respaldo y los límites de consumo, solo la clave principal | Estado de cada servicio de voz, biblioteca de voces, guardar la voz elegida, probar la conexión de un servicio y convertir un texto en audio. Detalle en `docs/voz.md`. |

## Agregar una acción nueva

1. Defínela con `definir({ nombre, validar, autorizar, resumen, ejecutar })` en el módulo al que pertenece.
2. `autorizar` devuelve `"permitida"`, `"aprobacion"` o `{ prohibida: "motivo" }`.
3. `ejecutar` devuelve `{ estado, texto }` con el resultado real.
4. Si la IA debe poder pedirla, crea la herramienta en `server/tools/` y que su `execute` llame `pedir()`; márcala con `politica: "propia"` para que no se anote dos veces.
5. Agrega una prueba en `test/`.
