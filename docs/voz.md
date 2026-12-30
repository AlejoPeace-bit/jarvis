# Identidad de voz de Jarvis

Cómo habla Jarvis, con qué voces, cómo se elige una, cómo se conecta un servicio de voz natural y qué pasa cuando uno falla.
Los precios y cuotas se revisaron en las páginas oficiales el 30 de diciembre de 2026; cada tabla dice de dónde salen.

## Cómo funciona

Jarvis tiene dos motores de voz y usa siempre el mejor que esté disponible:

1. **Voz natural, generada en el servidor.** La pantalla le manda el texto al servidor de Jarvis, el servidor lo pide a un servicio de voz (Azure, Google o ElevenLabs) y devuelve el audio. Las claves de esos servicios viven solo en las variables de entorno del servidor: la pantalla pide audio, nunca claves.
2. **Voz del aparato.** La del navegador de la tablet o del celular. Es básica y depende de lo que tenga instalado cada aparato. Es el último respaldo: si la voz natural no está conectada, falla o tarda demasiado, lo que falte de la respuesta lo dice esta, para que Jarvis nunca se quede mudo ni deje una respuesta a medias.

```
respuesta de la IA  (el cerebro conversacional no sabe con qué servicio se va a decir)
   │  se limpia (enlaces, símbolos) y se parte en frases; una cifra como «3.950» o «p. m.» no parte la frase
   ▼
trozos: el primero corto (hasta 90 letras) para arrancar pronto; los demás, de hasta 260, para sonar de corrido
   │  POST /api/voz/hablar  (tres trozos por delante; mientras suena uno, los siguientes ya vienen)
   ▼
capa de voz (server/voz/index.js): voz elegida · límites internos · memoria de audio · consumo · respaldo
   │
   ├─ adaptador del servicio principal ──► Azure · Google · ElevenLabs
   └─ si falla o no contesta en 4,5 s: adaptador del servicio de respaldo autorizado
   │  MP3 (uno solo por trozo, venga de quien venga)
   ▼
la pantalla lo decodifica y lo reproduce en orden; el núcleo late con el volumen real de la voz
   └─ si ningún servicio entrega un trozo, o tarda más de 8 s (12 s los siguientes): el resto lo dice la voz del aparato
```

Lo que se oye lo decide una sola pieza, `public/centro/voz.js`, que usan el centro de control y el panel anterior. Cada respuesta lleva un número de turno: si la interrumpen o llega otra, lo que quedaba de la anterior no suena, ni lo que estaba sonando ni lo que venía en camino. Nunca hay dos audios a la vez.

## Arquitectura: una capa y un adaptador por servicio

| Archivo | Qué hace |
|---|---|
| `server/voz/index.js` | La capa de voz. Es lo único que conoce el resto del servidor. Junta las voces de todos los servicios, guarda las preferencias, aplica los límites internos, lleva la memoria de audio, decide el respaldo y hace la prueba de conexión |
| `server/voz/comun.js` | El contrato que cumple cada adaptador, los errores con su motivo, la forma común de pedir (espera máxima, traducción de errores) y el filtro que impide que una clave aparezca en un mensaje |
| `server/voz/azure.js`, `google.js`, `elevenlabs.js` | Un adaptador por servicio: cómo se listan sus voces, cómo se le pide el audio, qué ajustes admite cada voz, cómo se leen sus errores, sus límites internos de fábrica y sus condiciones comerciales de referencia |
| `server/voz/consumo.js` | La cuenta interna: caracteres, solicitudes, frases servidas de memoria, errores y cambios de proveedor por día y por servicio, en la base de datos de Jarvis (`voz_uso`) |
| `public/centro/voz.js`, `voz.css` | El motor de voz de las pantallas y la ventana «Identidad de voz Jarvis» |

Cada adaptador expone lo mismo (`Adaptador` en `comun.js`): `id`, `nombre`, `variables` (los nombres de sus variables de entorno), `faltan()`, `voces()`, `sintetizar(voz, texto, ajustes, { espera })`, `cuenta()` si el servicio informa su plan, `limites` y `oficial`. Para sumar otro servicio basta escribir su archivo y añadirlo a la lista de `index.js`: ni el cerebro conversacional, ni los comandos, ni las pantallas cambian.

Cambiar de proveedor es elegir una voz de otro servicio y guardar. No se reconstruye nada ni se reinicia el servidor.

## Biblioteca unificada de voces

Todas las voces en español de los servicios conectados salen en una sola lista. De cada una se sabe:

| Dato | Ejemplo |
|---|---|
| Proveedor | Azure, Google, ElevenLabs |
| Idioma y país o acento | es-CO, Colombia. Una voz multilingüe se marca «Multilingüe, acento de…», porque no es una voz de ese país |
| Género | masculina, femenina o neutra |
| Naturalidad | «Natural» o «Muy natural» |
| Disponibilidad | si se puede usar ahora; si el servicio la rechazó hace poco, dice por qué |
| Compatibilidad con el plan | `gratis` (entra en la cuota gratuita), `creditos` (gasta créditos del plan), `duda` (no se pudo confirmar que entre en la cuota gratuita) o `no` (el plan contratado no la incluye) |
| Ajustes que admite de verdad | velocidad en casi todas; tono y estilo en algunas de Azure; estabilidad y expresividad en ElevenLabs; ninguno en las voces HD de Azure |

Las antiguas de cada servicio (Standard y WaveNet de Google, las retiradas de Azure) no entran.

### Qué voz se recomienda

El orden lo da `puntaje` en `server/voz/index.js`:

1. Primero la **naturalidad**: una voz muy natural va antes que una natural.
2. A igual naturalidad, el **acento más cercano**: Colombia, resto de Latinoamérica, sin dato, España.
3. A igual acento, una voz nativa antes que una multilingüe.

Una voz colombiana no pasa por delante de otra claramente más natural, y una voz floja nunca queda primero por ser latina. La recomendada es la mejor voz masculina disponible cuyo encaje en el plan no esté en duda: no se propone por defecto algo que quizá no suene o que podría cobrar. La mejor voz masculina colombiana se señala aparte («Colombiana») para compararla de oído con la recomendada.

Con la voz del aparato el criterio es el mismo: primero las mejoradas, después el acento.

## La sección «Identidad de voz Jarvis»

En Ajustes de la tablet. Tiene tres pestañas.

**Voz**

- Filtrar la biblioteca por proveedor y por tipo de voz (de entrada, las masculinas).
- **Escuchar** cada voz con una frase de muestra real. La muestra no dice el nombre del asistente, para que no se despierte a sí mismo.
- **Elegir** una voz natural o una del propio aparato.
- **Ajustar** lo que esa voz permite: velocidad, tono, estilo, estabilidad, expresividad. Lo que no admite no se ofrece.
- **Guardar.** La voz natural y sus ajustes se guardan en el servidor (`/data/voz.json`): es la misma en todas las pantallas y sobrevive a reinicios y despliegues. Si un aparato prefiere su propia voz, esa preferencia se guarda solo en ese aparato.
- **Restaurar la voz recomendada**, con un segundo toque para confirmar.
- **Interrumpir a Jarvis hablándole**, por aparato (ver más abajo).
- Ver cuánto tardó la última respuesta en empezar a sonar, y si habló el respaldo o la voz del aparato y por qué.

**Proveedores**

- El estado de cada servicio: «Sin conectar» (y qué variable falta, por su nombre), «Conectado» con cuántas voces, «Con error» o «En pausa» con lo que dijo el servicio.
- **Probar conexión**, que comprueba paso a paso y contra el servicio de verdad: variables puestas, conexión, clave aceptada, voces en español, un audio corto y, por último, que ese audio suene en el aparato desde el que se prueba. Gasta unos 40 caracteres.
- Los costos y cuotas de referencia de cada servicio, con la fecha en que se revisaron.
- El **servicio de respaldo**: cuál puede hablar si el principal falla. Solo se cambia con la clave principal.

**Consumo**

- Por servicio: caracteres y solicitudes de hoy y del mes, estimado del mes al ritmo actual, errores, veces que entró como respaldo y frases servidas de memoria (que no cuestan).
- Los límites internos diario y mensual, que se cambian con la clave principal, y «Límites de fábrica».
- Lo que informa el propio servicio, cuando lo informa (ElevenLabs dice su plan y sus créditos usados).
- Los últimos fallos, cambios de proveedor y pruebas.

## Respaldo automático

Cuando el servicio principal no puede decir un trozo:

1. **Se detecta.** Un error del servicio, una clave rechazada, una cuota agotada, el límite interno o una respuesta que no llega en 4,5 s.
2. **Se registra** en el historial de Jarvis (`voz.error`) y en la cuenta de errores del servicio. Un mismo fallo se anota una vez por minuto, no una vez por frase.
3. **Habla el servicio de respaldo**, si hay uno conectado y autorizado. Usa su mejor voz masculina y conserva la velocidad elegida; el tono y el estilo son propios de cada servicio y no se trasladan. El cambio queda registrado (`voz.respaldo`).
4. **Si tampoco puede, o no hay respaldo autorizado, habla la voz del aparato** lo que falte de la respuesta.
5. **Se informa.** La pantalla muestra un aviso breve («Hablando con la voz de respaldo…» o «Hablando con la voz de este aparato…») y la ventana de Ajustes dice qué pasó.

Reglas que lo hacen seguro:

- **Nadie se usa sin permiso.** Tener la clave de un servicio puesta no lo convierte en respaldo. Hay que elegirlo en Proveedores con la clave principal, porque puede costar dinero. De fábrica no hay respaldo.
- **Un solo audio por trozo.** El servidor responde con el audio del principal o con el del respaldo, nunca con los dos. Lo que ya sonó no se repite: el respaldo sigue desde el trozo que falló.
- **Al que falla no se le insiste.** Queda en pausa (1 minuto por un error o una cuota por minuto, 10 minutos por una clave rechazada o una cuota agotada) y los trozos siguientes van directo al respaldo, sin esperar otra vez. Una prueba de conexión o guardar los ajustes lo reactiva antes.
- **Una voz rechazada por el plan se aparta 6 horas** y la lista dice por qué, sin poner en pausa al servicio entero.
- **Una muestra no se sustituye.** Si en Ajustes se pide escuchar una voz y esa voz falla, se dice por qué; no suena otra en su lugar.
- **Llegar al límite interno no es un error del servicio**: no lo pone en pausa ni cuenta como fallo, pero sí da paso al respaldo.

El cerebro conversacional no se entera de nada de esto: entrega un texto y la capa de voz decide quién lo dice.

## Consumo y límites internos

Jarvis cuenta lo que él mismo le pide a cada servicio. **Esa cuenta no es la factura ni el contador del proveedor**, y los límites internos no son los límites de facturación del servicio: son un freno propio, para cortar a tiempo si algo se sale de lo normal. Lo que diga la cuenta del proveedor es lo que vale.

- Se cuentan los caracteres que de verdad se generaron. Un trozo que falló no gasta, y una frase servida de memoria tampoco.
- El gasto se aparta antes de pedir, para que dos peticiones a la vez no se salten el límite.
- Al llegar al límite diario o mensual de un servicio, ese servicio no recibe más peticiones hasta el día o el mes siguiente; habla el respaldo o la voz del aparato.

Límites de fábrica, en caracteres (0 quita el límite):

| Servicio | Diario | Mensual | Por qué |
|---|---|---|---|
| Azure | 15.000 | 450.000 | Queda por debajo de los 0,5 millones gratuitos del plan F0 |
| Google | 30.000 | 900.000 | Queda por debajo del millón gratuito de Chirp 3 HD, para no llegar al cobro automático |
| ElevenLabs | 2.000 | 9.000 | Queda por debajo de los 10.000 del plan gratuito |

Se cambian en la pestaña Consumo con la clave principal. `VOZ_LIMITE_DIARIO`, si se pone en el servidor, reemplaza el límite diario de fábrica de todos los servicios; lo que se guarde en Ajustes manda sobre eso.

## Condiciones comerciales (revisadas el 30 de diciembre de 2026)

| Servicio | Gratis al mes | Qué pasa al pasarse | Restricciones |
|---|---|---|---|
| **Azure Speech** | 0,5 millones de caracteres en voces neuronales, solo en un recurso «Speech» con plan Free (F0) | En F0 no cobra: rechaza las peticiones hasta el mes siguiente. El plan Standard (S0) cobra desde el primer carácter | 20 peticiones por minuto en F0, sin ampliación. Un recurso creado dentro de Foundry no tiene cuota gratuita. Las voces HD no figuran en la cuota gratuita, no admiten velocidad ni tono y solo existen en algunas regiones |
| **Google Cloud Text-to-Speech** | 1 millón de caracteres en Chirp 3 HD y otro millón en Neural2 | **Cobra solo**: 30 USD por millón en Chirp 3 HD, 16 USD en Neural2, 160 USD en Studio | El proyecto debe tener facturación activa aunque no llegue a cobrar. Cuenta espacios y saltos de línea. En español solo hay voces de Estados Unidos y de España |
| **ElevenLabs** | Unos 10.000 caracteres, para uso no comercial | Deja de responder al acabarse los créditos, salvo que la cuenta tenga créditos de pago por uso | Planes de 6 USD (75.000 caracteres) y 22 USD (275.000) al mes. Algunas voces de la biblioteca exigen plan de pago o gastan más créditos. Cada voz debe agregarse primero a la cuenta |

No se integraron: Google Gemini-TTS (sin capa gratuita y con otro tipo de credencial) ni OpenAI (sus modelos de voz se apagan el 6 de enero de 2027).

Lo que no se pudo confirmar en las páginas oficiales: el precio por carácter del plan Standard de Azure (la página de precios no mostró la cifra) y si el plan gratuito de Azure sirve las voces HD. Por eso esas voces salen con «Plan por confirmar» y no se recomiendan por defecto.

Referencia de uso: una respuesta hablada típica tiene entre 150 y 400 caracteres. Con 0,5 millones al mes alcanzan más de mil respuestas.

Fuentes: [precios de Azure Speech](https://azure.microsoft.com/pricing/details/speech/), [cuotas y límites de Azure Speech](https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits), [voces HD de Azure](https://learn.microsoft.com/azure/ai-services/speech-service/high-definition-voices), [precios de Google Text-to-Speech](https://cloud.google.com/text-to-speech/pricing), [precios de la API de ElevenLabs](https://elevenlabs.io/pricing/api).

## Conectar un servicio

Las claves las crea y las pega el dueño de la casa en el servidor (en EasyPanel: servicio jarvis, Environment). Después de guardar, Deploy. Se pueden conectar varios a la vez. Ninguno se conecta solo ni se activa un plan de pago desde Jarvis.

### Azure (voz colombiana, sin cobro en el plan F0)

1. Entrar a [portal.azure.com](https://portal.azure.com) con una cuenta de Microsoft. Al crear la cuenta de Azure puede pedir una tarjeta para verificar la identidad; el plan F0 no cobra.
2. Crear un recurso, buscar **Speech** y elegir el recurso «Speech» de Microsoft. No el de Foundry: la cuota gratuita solo existe en el recurso Speech suelto.
3. Región: una cercana, por ejemplo East US. Plan de tarifa: **Free F0**. Crear.
4. Ir al recurso y abrir las claves. Copiar una clave y la región (por ejemplo `eastus`).
5. En el servidor: `AZURE_SPEECH_KEY` y `AZURE_SPEECH_REGION`.

### Google (muy natural; cobra solo si se pasa del millón)

1. Entrar a [console.cloud.google.com](https://console.cloud.google.com) y elegir el proyecto. El proyecto debe tener facturación activa, y conviene crear en Facturación un presupuesto con alerta.
2. Buscar **Cloud Text-to-Speech API** y activarla.
3. En APIs y servicios, Credenciales: crear una clave de API y restringirla a Cloud Text-to-Speech API.
4. En el servidor: `GOOGLE_TTS_KEY`.

### ElevenLabs (opcional; la más natural, de pago pasado el cupo de prueba)

1. Crear la cuenta en [elevenlabs.io](https://elevenlabs.io) y, en la biblioteca de voces, agregar a la cuenta las voces en español que interesen.
2. Crear una clave de API con permiso para texto a voz, para leer las voces y para leer el usuario (así Jarvis puede mostrar el plan y los créditos).
3. En el servidor: `ELEVENLABS_API_KEY`.

### Variables

| Variable | Para qué |
|---|---|
| `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` | Azure Speech |
| `GOOGLE_TTS_KEY` | Google Cloud Text-to-Speech |
| `ELEVENLABS_API_KEY` | ElevenLabs |
| `ELEVENLABS_MODEL` | Modelo de ElevenLabs (por defecto `eleven_v4_turbo`; si la cuenta no lo acepta, Jarvis prueba otros) |
| `VOZ_LIMITE_DIARIO` | Opcional. Límite diario de fábrica, en caracteres, para todos los servicios (0 lo quita). Sin ponerla, cada servicio usa el suyo |

Sin ninguna de estas claves nada cambia: Jarvis habla con la voz del aparato y la sección de Ajustes dice qué falta.

## Rutas

| Ruta | Quién | Para qué |
|---|---|---|
| `GET /api/voz` | Cualquier clave | Estado de cada servicio, biblioteca de voces, voz elegida y recomendada, ajustes, respaldo, límites, consumo y últimos eventos. `administra` dice si esa clave puede cambiar respaldo y límites |
| `POST /api/voz/ajustes` | Cualquier clave para `{ voz, ajustes }` y `{ restaurar: "voz" }`. Solo la clave principal para `{ respaldo }`, `{ limites }` y `{ restaurar: "limites" }` | Guarda solo lo que venga. La voz debe existir y estar disponible; vacía significa «la recomendada» |
| `POST /api/voz/probar` | Cualquier clave | `{ servicio, voz? }` → los pasos de la prueba de conexión, cada uno con su resultado y su tiempo |
| `POST /api/voz/hablar` | Cualquier clave | `{ texto, voz?, ajustes? }` → `audio/mpeg`. Máximo 700 caracteres y 120 peticiones por minuto por equipo. `X-Voz` dice qué voz habló; si fue el respaldo, `X-Voz-Respaldo` y `X-Voz-Aviso` dicen quién falló y por qué. Los errores llevan `motivo`: `sin_servicio`, `clave`, `permiso`, `plan`, `limite`, `tope`, `voz`, `texto`, `servicio` |

`GET /api/health` incluye `vozNatural`, la lista de servicios conectados.

## Interrumpir a Jarvis hablándole

Siempre se le puede interrumpir tocando el botón de hablar. Además, cada aparato puede activar en la sección de Ajustes «Callar a Jarvis cuando le hable encima»:

- Mientras Jarvis habla, la pantalla escucha el micrófono. Si alguien habla más fuerte que el eco de la propia voz de Jarvis durante un cuarto de segundo, Jarvis se calla y pasa a escuchar.
- La grabación empieza con el primer sonido, no cuando se confirma la voz, para no perder el comienzo de lo que le dicen.
- Al activarla, Jarvis **mide cómo se oye a sí mismo** por el micrófono de ese aparato (dice una frase y pide silencio). Con esa medida fija el umbral, para no interrumpirse solo. Si el aparato lo oye muy fuerte, avisa que habrá que hablarle alto o de cerca.
- Viene **desactivada**: en un lugar con televisor o conversación, cualquier voz cercana cortaría a Jarvis a media respuesta. A una alarma no se le interrumpe hablando.

## Esperas y reproducción por fragmentos

Entre que llega la respuesta de la IA y que empieza a sonar la voz natural pasa lo que tarde el servicio en generar el primer trozo, más unas décimas. Para acortarlo:

- el primer trozo es corto y se pide de inmediato, junto con los dos siguientes;
- el audio ya generado se guarda en la memoria del servidor (las muestras y las frases repetidas no se vuelven a pedir ni a pagar);
- si dos pantallas piden lo mismo a la vez, se genera una sola vez;
- la lista de voces de cada servicio se pide cada seis horas, no en cada respuesta;
- un servicio que acaba de fallar queda en pausa, así que las frases siguientes no vuelven a esperarlo.

**Sobre el streaming.** La respuesta ya se genera y se reproduce por fragmentos: cada trozo es una frase o un grupo de frases, se piden varios por delante y suenan en orden. Se evaluó además recibir cada trozo en flujo continuo de bytes y se dejó fuera por ahora, por tres razones: obligaría a un reproductor distinto por servicio (los tres entregan el flujo de forma diferente y en Android el reproductor de flujo de MP3 no es parejo); un corte a mitad de un trozo dejaría una palabra a medias, justo el tipo de reinicio que se quiere evitar, y el respaldo ya no podría retomar limpio desde el comienzo del trozo; y la ganancia es pequeña, porque el primer trozo es corto. Si con un servicio real el arranque resultara lento en la tablet, el punto para añadirlo es `sintetizar` de cada adaptador, sin tocar lo demás.

Medido en el ensayo, con servicios simulados que tardan 140 ms por trozo: la voz empezó a sonar entre 0,2 y 0,4 s después de la respuesta de la IA, y en menos de 0,1 s cuando el audio ya estaba generado. Con el principal caído y un respaldo autorizado, el arranque quedó igual; con el principal colgado, se le esperaron 4,5 s una sola vez y las respuestas siguientes arrancaron sin espera. Con un servicio real la espera depende de su respuesta y de la red.

## Privacidad y claves

- Con la voz natural, lo que Jarvis dice en voz alta viaja como texto al servicio de voz conectado, que lo convierte en audio. Lo que la persona le dice a Jarvis no va a ese servicio. Con un respaldo autorizado, ese texto puede ir a cualquiera de los dos servicios.
- Las claves viven solo en las variables de entorno del servidor. A la pantalla viajan los nombres de las variables que faltan, nunca sus valores. Los mensajes de error, el historial y la consola pasan por un filtro que tacha cualquier clave, incluso si un servicio la devuelve en su respuesta.
- El servidor no guarda el audio en disco: lo tiene en memoria mientras está encendido.
- Si la voz natural no conviene para algún aparato, en la sección de Ajustes se puede elegir la voz del propio aparato, que no envía nada.

## Pruebas

**Simuladas** (los tres servicios imitados por `test/ayudas/voz-falsa.js`, que responde con la forma documentada de cada uno):

- `test/voz.test.js`: contrato de los adaptadores, la petición exacta a cada servicio, biblioteca y orden, plan de cada voz, reintentos, memoria, consumo, límites diario y mensual, guardado y recuperación tras reiniciar, restaurar, respaldo (solo si está autorizado, un solo audio, pausa, eventos, recuperación), servicio lento, traducción de errores, prueba de conexión, que ninguna clave se filtre y permisos de cada ruta. También el corte en frases y trozos.
- En navegador, fuera del repositorio, con MP3 reales (un tono distinto por trozo y por voz) y un oído en la salida de audio: orden, cortes, cambio de servicio a mitad de respuesta, los dos servicios caídos, límites, muestras, guardado, prueba de conexión, interrupción y eco, en el centro de control y en el panel anterior.

**Con servicios reales:**

- Conexión y rechazo de clave, en los tres. Con claves inventadas y pasando por el propio código de Jarvis (la capa de voz y cada adaptador), se llamó a Azure, Google y ElevenLabs de verdad. Los tres respondieron, y cada uno rechaza una clave que no vale a su manera: Azure con 401 y sin cuerpo, Google con 400 `API_KEY_INVALID`, ElevenLabs con 400 `invalid_api_key` (401 si no llega ninguna clave). En los tres casos «Probar conexión» marca bien la conexión y señala la clave, y ninguna clave aparece en lo que ve la pantalla.
- Esa comprobación corrigió un error con Google: antes Jarvis lo habría mostrado como «el servicio falló» en vez de «clave rechazada». Los servicios simulados de las pruebas responden ahora igual que los reales.
- Nada más. Falta, con claves de verdad: que cada servicio acepte la clave, liste sus voces y genere audio; cómo suena cada voz; la espera real; el respaldo entre dos servicios reales; y todo ello en la tablet. Eso se confirma con «Probar conexión» en cada servicio, que hace esa prueba contra el servicio real y termina reproduciendo el audio en el aparato.
