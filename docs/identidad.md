# Identidad visual de Jarvis

La pantalla nueva vive en `/centro/`. Usa la misma clave y la misma lógica que el panel anterior (`/panel.html`), que sigue en su sitio sin cambios de aspecto.

## Principios

- **Lo que se ve es lo que pasa.** El núcleo y los textos salen de señales reales: el micrófono, lo que el servidor dice que Jarvis hace, las órdenes a la casa que siguen en curso y la conexión. Ninguna animación se dispara por decoración.
- **Nada de controles de mentira.** Un espacio sin luces conectadas no muestra botón de lámpara. Si la casa no responde, la pantalla lo dice y no afirma cómo están las luces. Las frases de ejemplo solo aparecen para lo que está conectado.
- **Poco y claro.** Una sola pantalla, sin menús. Los temporizadores solo ocupan sitio cuando hay alguno corriendo.
- **Primero la tablet en horizontal.** En vertical y en celular pasa a una columna, con Jarvis acoplado abajo.

## Paleta

| Uso | Color |
|---|---|
| Fondo (negro grafito) | `#0b0d10` |
| Azul eléctrico (acción principal, arcos del núcleo) | `#2f7dff` |
| Cian luminoso (encendido, estado, acentos) | `#4fe3ff` |
| Texto | `#eaf1f6` |
| Texto secundario | `#95a2ae` |
| Error | `#ff6f61` |
| Aviso | `#ffb547` |
| Vidrio (tarjetas y franjas) | blanco al 6 %, con borde blanco al 10 % |

El desenfoque de fondo se usa solo donde algo flota sobre una foto: la ficha de un espacio, las pestañas y la barra de Jarvis.

## Tipografía e iconos

- **Figtree** para el texto y **Saira** para números, títulos y rótulos. Las dos van dentro de Jarvis (`public/centro/fuentes/`, licencia SIL OFL 1.1): la pantalla no pide tipografías a terceros.
- Iconos de línea de 24 px, trazo de 1,7, sin relleno. El clima y los espacios usan iconos de línea en vez de emojis. El icono de un espacio sin foto se elige por su nombre (baño, habitación, lavandería, cocina, sala, pasillo).
- Botones táctiles de 44 px o más; el botón de lámpara mide 56 px.

## El núcleo y sus siete estados

`public/centro/nucleo.js` dibuja; `public/centro/centro.js` decide el estado.

| Estado | Cuándo aparece (señal real) | Cómo se ve |
|---|---|---|
| En reposo | Nada en curso y hay conexión | Anillos que giran despacio, centro que respira |
| Escuchando | El micrófono está grabando | Una onda que sigue el volumen real de la voz |
| Procesando | Se espera la respuesta y el servidor informa que Jarvis piensa o consulta | Tres puntos en órbita rápida |
| Ejecutando | El servidor informa que Jarvis ejecuta una acción con efecto, o hay una orden a la casa sin confirmar | Un arco que se completa |
| Respondiendo | Jarvis está hablando | Barras que laten |
| Error | Un aparato no respondió, la clave es incorrecta, falló el micrófono o la respuesta | Coral, signo de admiración y una sacudida corta |
| Desconectado | La tablet no tiene red, el servidor no responde o la casa no responde | Gris, anillos partidos, centro hueco y enlace cortado |

Cómo se distingue «procesando» de «ejecutando»: mientras espera la respuesta, la pantalla consulta `GET /api/actividad` cada 0,7 s. El servidor marca `ejecutando` solo cuando la herramienta en curso cambia algo (una acción de la puerta o una herramienta que se anota en el registro); consultar la agenda o el clima sigue siendo `procesando`.

Una orden muy rápida se deja ver al menos 0,6 s para que se alcance a leer. Con «reducir movimiento» activado en el sistema, el núcleo queda quieto y solo cambia de forma y color.

## Distribución

- **Horizontal (desde 900 px de ancho):** a la izquierda, hora, fecha, conexión, núcleo, estado, conversación y frases para probar. A la derecha, resumen de la casa con «Apagar todo», una tarjeta por espacio y la franja de agenda, clima, mercado y entretenimiento.
- **Vertical y celular:** una columna. Jarvis queda en una barra abajo; al tocarla o al hablarle sube como una hoja con el núcleo grande y la conversación.
- **Un espacio:** su foto a pantalla completa, los controles en una ficha de vidrio y Jarvis acoplado abajo.

Cada tarjeta de espacio muestra su foto, atenuada si la luz está apagada y a todo color si está encendida. El botón de lámpara enciende o apaga las luces del espacio; tocar el resto de la tarjeta lo abre.

## Lo que queda para otras fases

- Tocar la lámpara sobre la foto y la lista de equipos «pendientes de conexión» (cámaras, cerradura): fase 4.
- Modos y rutinas (Mañana, Noche, Salida): fase 7. Hoy no hay botones de modos porque no existen.
- Avisos en vivo desde el servidor en lugar de consultar cada 5 s: fase 3.
