# Cómo oye Jarvis y cómo diagnosticarlo

Esta guía cubre el **reconocimiento de voz** (pasar la voz a texto). La voz con la que Jarvis responde es otro servicio y tiene su propia guía: `docs/voz.md`.

## El camino de una frase

| Etapa | Qué pasa | Dónde |
| --- | --- | --- |
| A. Audio | La pantalla abre el micrófono pidiendo cancelación de eco, supresión de ruido y ganancia automática, en un canal. Graba en WebM/Opus y decide cuándo terminó la frase con un detector de volumen: hay voz si el nivel pasa 150 ms sobre un umbral que se adapta al ruido del lugar; la grabación termina tras 1,8 s sin voz; si no hubo voz en 7 s (6 s en la escucha automática tras una respuesta) se descarta sin enviarla; el tope es 45 s. | `public/panel.js` |
| B. Texto reconocido | El audio va a `POST /api/transcribe`. El servidor lo manda a Whisper (Groq: `whisper-large-v3` y, si falta, `whisper-large-v3-turbo`; con `STT_PROVIDER=openai`, `whisper-1`) con idioma `es`, temperatura 0 y un texto de contexto (frases de ejemplo y `STT_VOCAB`). Un filtro descarta los tramos que el propio motor marca como silencio, repetición o muy dudosos, y las frases fantasma típicas del silencio. | `server/stt.js` |
| C. Texto enviado a la IA | La pantalla quita «Jarvis» del comienzo y manda el texto a `POST /api/chat`. | `public/panel.js` |
| D. Intención | No hay un clasificador aparte: la intención es la herramienta que el modelo decide usar. | `server/agent.js` |
| E. Acción o respuesta | La herramienta se ejecuta (pasando por la puerta de autorización cuando aplica) y Jarvis responde. | `server/agent.js`, `server/tools/` |

Whisper no tiene variantes por país: el idioma es «español». Lo que acerca el resultado al habla local es el texto de contexto y el vocabulario propio (`STT_VOCAB`).

## Diagnóstico de escucha

En **Ajustes → Diagnóstico de escucha** (centro de control y panel anterior). Tiene tres pestañas.

**Micrófono.** Nivel de entrada en vivo, con la marca del umbral de voz; si en este momento se detecta voz; ruido del lugar; nivel de la última voz y el margen entre los dos. También el estado del micrófono: su nombre, la frecuencia de muestreo, los canales y qué filtros concedió de verdad el aparato (algunos ignoran lo que se les pide). Para comparar, las mediciones y pruebas de la ventana pueden pedir otro perfil de filtros: todos, sin supresión de ruido o ninguno. Jarvis sigue escuchando con todos; al cerrar la ventana el micrófono vuelve a su perfil de siempre.

**Prueba.** Se elige la distancia (0,5, 1, 2 o 3 m), se lee una de diez frases fijas (o una frase libre) y se graba por el mismo camino que usa Jarvis: mismo micrófono, mismo detector, misma grabadora. La grabación va a `POST /api/escucha/probar`, que la transcribe con el motor real y **no** se la pasa a la IA: una prueba nunca ejecuta nada. El resultado muestra:

- el texto reconocido y, palabra por palabra, cuáles acertó de la frase pedida (sin contar tildes, mayúsculas ni signos);
- la seguridad que informa el motor (`avg_logprob` del tramo más dudoso): alta desde −0,35, media hasta −0,6, baja por debajo. Los cortes son orientativos;
- nivel de la voz, ruido del lugar y margen;
- el tiempo de respuesta, separado en espera de silencio, envío y transcripción, y tiempo del motor;
- cuánto tardó en empezar a grabar y por qué terminó la grabación;
- los errores: sin voz, descartado por el filtro (y el motivo), límite del servicio, clave rechazada, sin conexión.

Opcionalmente transcribe la misma grabación una segunda vez **sin** el texto de contexto, para ver si el contexto ayuda o estorba. La ventana lleva la cuenta de la visita por distancia («2 m: 3 de 4 frases exactas»). Esas pruebas viven solo en la pantalla y se pierden al cerrarla. Cada prueba gasta una transcripción del servicio (dos con la comparación): con los límites base de Groq conviene no pasar de unas decenas por día.

Mientras la ventana está abierta, la palabra de activación queda en pausa, para que una frase de prueba no se ejecute como orden.

**Registro.** Los últimos 40 turnos con sus cinco etapas. Sirve para saber si una frase se torció antes de la transcripción (audio bajo, cortado o descartado), en la transcripción (texto distinto de lo dicho, seguridad baja) o después (texto correcto, herramienta equivocada).

La app del celular todavía no envía sus medidas ni une la respuesta con su audio: sus turnos de voz aparecen con las etapas A y B, y la respuesta como un turno escrito.

## Qué se guarda y qué no

- **Audio: nunca.** Ni en disco ni en memoria; solo su tamaño, duración y las medidas que tomó la pantalla.
- **Medidas: siempre**, en la memoria del servidor (se pierden al reiniciar): volumen de la voz y del ruido, tiempos, por qué se cortó, seguridad del motor, modelo, número de caracteres, herramientas elegidas y resultado.
- **Texto: solo con el modo de diagnóstico encendido.** Lo enciende quien tiene la clave principal, dura 30 minutos y se apaga solo. Mientras está encendido se guarda el texto reconocido, el enviado a la IA y la respuesta de los turnos **de voz**; lo que se escribe a mano nunca. Al apagarse (o vencer) el texto se borra. La tablet ve el texto de sus propios turnos; la clave principal, el de todos.
- **El registro del servidor ya no escribe lo que se dijo.** La línea `[voz]` informa modelo, tamaño, duración, tiempo, caracteres y seguridad.
- Lo que la pantalla informa de la grabación (cabecera `X-Captura`) se limpia en el servidor: solo números dentro de rango, síes y noes, y palabras de una lista.

## Rutas

| Ruta | Quién | Qué hace |
| --- | --- | --- |
| `POST /api/transcribe` | cualquier clave | Como antes devuelve `text`; ahora también `turno`, `seguridad` y, si no hubo texto, `motivo`. |
| `POST /api/chat` | cualquier clave | Acepta `turno` para unir la respuesta con su audio en el registro. |
| `GET /api/escucha` | cualquier clave | Motor en uso, estado del modo de diagnóstico y los turnos (con texto solo si corresponde). |
| `POST /api/escucha/probar?esperado=…&contexto=0\|1` | cualquier clave | Transcribe una grabación de prueba y la compara con la frase pedida. No llama a la IA. |
| `POST /api/escucha/modo` | clave principal | Enciende o apaga el modo de diagnóstico (`{ "activo": true }`). |
| `POST /api/escucha/borrar` | clave principal | Vacía el registro. |

## Prueba en la tablet, paso a paso

1. En la tablet: Ajustes → Diagnóstico de escucha. En **Micrófono**, hablar desde el sitio de siempre y anotar margen y filtros concedidos.
2. En **Prueba**, a 1 m y luego a 2 m, leer cinco frases en cada distancia. Meta propuesta: 9 de 10 frases exactas.
3. Si falla, repetir a 2 m con «Sin supresión de ruido» y con «Comparar sin el texto de contexto».
4. Para una frase real que salió mal: desde el celular, con la clave principal, abrir el centro de control, Ajustes → Diagnóstico de escucha → Registro, y encender el modo de diagnóstico. Repetir la frase en la tablet y mirar en qué etapa se tuerce.

Cómo leer el resultado:

| Lo que se ve | Dónde está el problema |
| --- | --- |
| Margen bajo, o voz muy por debajo de la de 0,5 m | Captura: distancia, ruido o filtros del aparato. |
| Buen margen y texto distinto de lo dicho, con seguridad baja | Motor de reconocimiento. |
| Buen margen, texto incompleto y «terminó tras el silencio de espera» | Una pausa de más de 1,8 s cortó la frase. |
| Sin contexto acierta y con contexto no | El texto de contexto está sesgando al motor. |
| Texto correcto en B y C, herramienta equivocada en D | Interpretación, no escucha. |

## Lo que se midió en laboratorio

Con la pantalla real, el servidor real y un micrófono simulado con voz sintética en un navegador de escritorio (no en la tablet, y sin el motor real):

- La grabación sale en WebM/Opus a 48 kHz, un canal y unos 129 kbps; el navegador concedió los tres filtros.
- La grabadora arranca entre 85 y 235 ms después de activarla (la primera vez incluye abrir el micrófono).
- La ganancia automática sube la voz baja: una voz a −56 dBFS llegó a −35 dBFS.
- La grabación termina 1,8 a 1,9 s después de la última voz. Una pausa de 1,3 s dentro de la frase no la corta; una de 2,0 s sí, y lo que sigue no llega a grabarse.
- Las medidas que toma la pantalla coinciden con el análisis del audio subido: nivel de voz con 1,5 dB de diferencia como mucho, y la espera final con 10 ms.

Nada de esto dice cómo se comporta la tablet ni cuánto acierta el motor con una voz real: para eso es la ventana.

## Variables

`GROQ_API_KEY` u `OPENAI_API_KEY`, `STT_PROVIDER`, `STT_MODEL`, `STT_VOCAB` (ver `.env.example`). `STT_URL` existe solo para que las pruebas automáticas apunten a un servicio simulado.
