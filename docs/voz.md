# Identidad de voz de Jarvis

Cómo habla Jarvis, con qué voces, cómo se elige una y cómo se conecta un servicio de voz natural.
Los datos de precios y voces son de diciembre de 2026; cada tabla dice de dónde salen.

## Cómo funciona

Jarvis tiene dos motores de voz y usa siempre el mejor que esté disponible:

1. **Voz natural, generada en el servidor.** La pantalla le manda el texto al servidor de Jarvis, el servidor lo pide a un servicio de voz (Azure, Google o ElevenLabs) y devuelve el audio. Las claves de esos servicios viven solo en las variables de entorno del servidor: la pantalla pide audio, nunca claves.
2. **Voz del aparato.** La del navegador de la tablet o del celular. Es básica y depende de lo que tenga instalado cada aparato. Queda como respaldo: si la voz natural no está conectada, falla o tarda demasiado, lo que falte de la respuesta lo dice esta, para que Jarvis nunca se quede mudo ni deje una respuesta a medias.

```
respuesta de la IA
   │  se limpia (enlaces, símbolos) y se parte en frases; una cifra como «3.950» o «p. m.» no parte la frase
   ▼
trozos: el primero corto (hasta 90 letras) para arrancar pronto; los demás, de hasta 260, para sonar de corrido
   │  POST /api/voz/hablar  (tres trozos por delante; mientras suena uno, los siguientes ya vienen)
   ▼
server/voz.js ── memoria de audio ya generado ── servicio de voz (Azure · Google · ElevenLabs)
   │  MP3
   ▼
la pantalla lo decodifica y lo reproduce en orden; el núcleo late con el volumen real de la voz
   └─ si un trozo falla o tarda más de 7 s (12 s los siguientes): el resto lo dice la voz del aparato
```

Lo que se oye lo decide una sola pieza, `public/centro/voz.js`, que usan el centro de control y el panel anterior. Cada respuesta lleva un número de turno: si la interrumpen o llega otra, lo que quedaba de la anterior no suena, ni lo que estaba sonando ni lo que venía en camino.

## La sección «Identidad de voz Jarvis»

En Ajustes de la tablet. Permite:

- **Escuchar** cada voz con una frase de muestra. La muestra no dice el nombre del asistente, para que no se despierte a sí mismo.
- **Elegir** entre las voces naturales de los servicios conectados y las voces del propio aparato.
- **Ajustar** lo que el motor de cada voz permite de verdad: velocidad en todas; tono y estilo en algunas de Azure; estabilidad y expresividad en ElevenLabs. Los ajustes se oyen en la muestra antes de guardar.
- **Guardar.** La voz natural y sus ajustes se guardan en el servidor (`/data/voz.json`), así que es la misma en todas las pantallas y sobrevive a reinicios y despliegues. Si un aparato prefiere su propia voz, esa preferencia se guarda solo en ese aparato.
- **Interrumpir a Jarvis hablándole**, por aparato (ver más abajo).
- Ver cuánto tardó la última respuesta en empezar a sonar, y si la voz natural falló y por qué.

### Qué voz se recomienda

El servidor ordena las voces así (`puntaje` en `server/voz.js`):

1. Una voz **colombiana**, pero solo si es de calidad (natural o muy natural).
2. Después manda la **calidad**: una voz muy natural va antes que una natural.
3. A igual calidad, el **acento más cercano**: resto de Latinoamérica, sin dato, España.

Una voz floja nunca queda primero por el solo hecho de ser latina. Solo se listan voces masculinas que hablan español; las antiguas de cada servicio (Standard y WaveNet de Google, las retiradas de Azure) no entran. Una voz multilingüe se marca como «Multilingüe, acento de…», porque no es una voz de ese país.

Con la voz del aparato el criterio es el mismo: primero las mejoradas, después el acento.

## Servicios comparados (diciembre de 2026)

| Servicio | Voz masculina en español latino | Naturalidad | Gratis al mes | Ajustes | Notas |
|---|---|---|---|---|---|
| **Azure Speech** | La única con voz colombiana nativa (es-CO Gonzalo). También México y otras, y voces multilingües con acento latino | Natural; las multilingües y HD, muy naturales | 0,5 millones de caracteres en el nivel F0 | Velocidad y tono; estilo en algunas | El nivel gratuito solo existe en el recurso «Speech» suelto, no en Foundry, y admite 20 peticiones por minuto |
| **Google Chirp 3 HD** | Español de Estados Unidos (latino neutro); 16 voces masculinas | Muy natural | 1 millón de caracteres; después, 30 USD por millón | Velocidad | El proyecto debe tener facturación activa, aunque no cobra dentro del cupo |
| **ElevenLabs** | Biblioteca con voces por acento, incluidas colombianas; salen las que se agreguen a la cuenta | La más natural | Unos 10.000 caracteres (alcanza para probar) | Velocidad, estabilidad, expresividad | Planes de 6 USD (75.000) y 22 USD (275.000) al mes |
| Google Gemini-TTS | Español latino solo en vista previa | Muy natural, tono dirigible | No tiene | — | No se integró: sin capa gratuita, pide otro tipo de credencial y sus modelos se retiran en 2027 |
| OpenAI | — | — | — | — | Descartado: sus modelos de voz se apagan el 6 de enero de 2027 |

Referencia de uso: una respuesta hablada típica tiene entre 150 y 400 caracteres. Con 0,5 millones al mes alcanzan más de mil respuestas; el audio repetido no se vuelve a generar.

Fuentes: [precios de Azure Speech](https://azure.microsoft.com/pricing/details/cognitive-services/speech-services), [cuotas de Azure Speech](https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits), [Chirp 3 HD](https://docs.cloud.google.com/text-to-speech/docs/chirp3-hd), [primeros pasos de Google Text-to-Speech](https://docs.cloud.google.com/text-to-speech/docs/get-started).

## Conectar un servicio

Las claves las crea y las pega el dueño de la casa en el servidor (en EasyPanel: servicio jarvis, Environment). Después de guardar, Deploy. Se pueden conectar varios a la vez: en la sección de Ajustes aparecen las voces de todos, para compararlas de oído.

### Azure (voz colombiana, gratis)

1. Entrar a [portal.azure.com](https://portal.azure.com) con una cuenta de Microsoft. Al crear la cuenta de Azure puede pedir una tarjeta para verificar la identidad; el nivel F0 no cobra.
2. Crear un recurso, buscar **Speech** y elegir el recurso «Speech» de Microsoft. No el de Foundry: el nivel gratuito solo existe en el recurso Speech suelto.
3. Región: una cercana, por ejemplo East US. Plan de tarifa: **Free F0**. Crear.
4. Ir al recurso y abrir las claves. Copiar una clave y la región (por ejemplo `eastus`).
5. En el servidor: `AZURE_SPEECH_KEY` y `AZURE_SPEECH_REGION`.

### Google (muy natural, gratis hasta 1 millón)

1. Entrar a [console.cloud.google.com](https://console.cloud.google.com) y elegir el proyecto (sirve el mismo de Calendar y Gmail). El proyecto debe tener facturación activa.
2. Buscar **Cloud Text-to-Speech API** y activarla.
3. En APIs y servicios, Credenciales: crear una clave de API y restringirla a Cloud Text-to-Speech API.
4. En el servidor: `GOOGLE_TTS_KEY`.

### ElevenLabs (la más natural, de pago pasado el cupo de prueba)

1. Crear la cuenta en [elevenlabs.io](https://elevenlabs.io) y, en la biblioteca de voces, agregar a la cuenta las voces masculinas en español que interesen.
2. Crear una clave de API con permiso para texto a voz y para leer las voces.
3. En el servidor: `ELEVENLABS_API_KEY`.

### Variables

| Variable | Para qué |
|---|---|
| `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` | Azure Speech |
| `GOOGLE_TTS_KEY` | Google Cloud Text-to-Speech |
| `ELEVENLABS_API_KEY` | ElevenLabs |
| `ELEVENLABS_MODEL` | Modelo de ElevenLabs (por defecto `eleven_v4_turbo`; si la cuenta no lo acepta, Jarvis prueba otros) |
| `VOZ_LIMITE_DIARIO` | Tope de caracteres generados por día (por defecto 15000; 0 lo quita). Al llegar al tope habla la voz del aparato |

Sin ninguna de estas claves nada cambia: Jarvis habla con la voz del aparato y la sección de Ajustes lo dice.

## Rutas

| Ruta | Quién | Para qué |
|---|---|---|
| `GET /api/voz` | Cualquier clave | Servicios conectados, voces en orden de recomendación, voz elegida, ajustes, frase de muestra y uso del día |
| `POST /api/voz/ajustes` | Cualquier clave | Guarda `{ voz, ajustes }`. La voz debe existir en el catálogo; vacía significa «la recomendada» |
| `POST /api/voz/hablar` | Cualquier clave | `{ texto, voz?, ajustes? }` → `audio/mpeg`. Máximo 700 caracteres y 120 peticiones por minuto por equipo. Los errores llevan `motivo` (`sin_servicio`, `clave`, `limite`, `tope`, `voz`, `texto`, `servicio`) |

`GET /api/health` incluye `vozNatural`, la lista de servicios conectados.

## Interrumpir a Jarvis hablándole

Siempre se le puede interrumpir tocando el botón de hablar. Además, cada aparato puede activar en la sección de Ajustes «Callar a Jarvis cuando le hable encima»:

- Mientras Jarvis habla, la pantalla escucha el micrófono. Si alguien habla más fuerte que el eco de la propia voz de Jarvis durante un cuarto de segundo, Jarvis se calla y pasa a escuchar.
- La grabación empieza con el primer sonido, no cuando se confirma la voz, para no perder el comienzo de lo que le dicen.
- Al activarla, Jarvis **mide cómo se oye a sí mismo** por el micrófono de ese aparato (dice una frase y pide silencio). Con esa medida fija el umbral, para no interrumpirse solo. Si el aparato lo oye muy fuerte, avisa que habrá que hablarle alto o de cerca.
- Viene **desactivada**: en un lugar con televisor o conversación, cualquier voz cercana cortaría a Jarvis a media respuesta. A una alarma no se le interrumpe hablando.

## Esperas

Entre que llega la respuesta de la IA y que empieza a sonar la voz natural pasa lo que tarde el servicio en generar el primer trozo, más unas décimas. Para acortarlo:

- el primer trozo es corto y se pide de inmediato, junto con los dos siguientes;
- el audio ya generado se guarda en la memoria del servidor (las muestras y las frases repetidas no se vuelven a pedir ni a pagar);
- si dos pantallas piden lo mismo a la vez, se genera una sola vez;
- la lista de voces de cada servicio se pide cada seis horas, no en cada respuesta.

Medido en el ensayo, con un servicio simulado que tarda 140 ms por trozo: la voz empezó a sonar entre 0,2 y 0,4 s después de la respuesta de la IA, y en menos de 0,1 s cuando el audio ya estaba generado. Con un servicio real la espera depende de su respuesta y de la red.

## Privacidad

Con la voz natural, lo que Jarvis dice en voz alta viaja como texto al servicio de voz conectado, que lo convierte en audio. Lo que la persona le dice a Jarvis no va a ese servicio. Las claves no salen del servidor, y el servidor no guarda el audio en disco: lo tiene en memoria mientras está encendido. Si eso no conviene para algún aparato, en la sección de Ajustes se puede elegir la voz del propio aparato, que no envía nada.

## Pruebas

- `test/voz.test.js`: catálogo y orden de las voces, la petición exacta a cada servicio, reintentos, memoria, tope diario, guardado y recuperación, rutas y errores, con los tres servicios simulados (`test/ayudas/voz-falsa.js`). También el corte en frases y trozos.
- En navegador, fuera del repositorio, con MP3 reales (un tono distinto por trozo y por voz) y un oído en la salida de audio: orden, cortes, respaldo, muestras, guardado, interrupción y eco.

No se ha probado con un servicio de voz real ni en la tablet: eso se confirma al conectar una clave.
