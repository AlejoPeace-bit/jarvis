// Carga de configuración: variables de entorno (+ archivo .env opcional para desarrollo local)
import fs from "node:fs";
import path from "node:path";

function loadDotEnv() {
  const file = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i === -1) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}
loadDotEnv();

const env = process.env;

export const config = {
  port: Number(env.PORT || 3000),
  dataDir: env.DATA_DIR || path.resolve(process.cwd(), "data"),
  publicUrl: (env.PUBLIC_URL || "").replace(/\/$/, ""),

  // Seguridad de la app: clave principal (celular/PC) y clave del panel de la cocina (permisos limitados)
  password: env.JARVIS_PASSWORD || "",
  panelPassword: env.PANEL_PASSWORD || "",

  // Cerebro
  anthropicApiKey: env.ANTHROPIC_API_KEY || "",
  model: env.CLAUDE_MODEL || "claude-sonnet-5-5",
  maxTokens: Number(env.MAX_TOKENS || 1500),
  // La tablet es de toda la casa: su conversación se olvida tras estos minutos sin hablarle (0 = nunca)
  panelConversacionMin: Number(env.PANEL_CONVERSACION_MIN ?? 30) || 0,

  // Voz natural de Jarvis: se enciende con la clave de al menos un servicio. Sin ninguna, habla el aparato.
  voz: {
    azureKey: env.AZURE_SPEECH_KEY || "",
    azureRegion: (env.AZURE_SPEECH_REGION || "").toLowerCase().replace(/[^a-z0-9]/g, ""),
    googleKey: env.GOOGLE_TTS_KEY || "",
    elevenKey: env.ELEVENLABS_API_KEY || "",
    elevenModelo: env.ELEVENLABS_MODEL || "eleven_v4_turbo",
    // Límite interno de caracteres por día para cada servicio (0 = sin límite). Vacío: el de fábrica de cada uno
    // (Azure 15.000, Google 30.000, ElevenLabs 2.000). Lo que se guarde en Ajustes con la clave principal manda sobre esto.
    limiteDiario: (() => { const t = (env.VOZ_LIMITE_DIARIO || "").trim(); const n = Number(t); return t && Number.isFinite(n) && n >= 0 ? Math.round(n) : null; })(),
    // Solo para pruebas: otra dirección para cada servicio
    azureUrl: env.AZURE_SPEECH_URL || "", googleUrl: env.GOOGLE_TTS_URL || "", elevenUrl: env.ELEVENLABS_URL || "",
  },

  // Búsqueda en internet (la hace Anthropic; unos 10 USD por cada 1000 búsquedas). WEB_SEARCH=off la apaga.
  webSearch: !/^(off|0|false|no)$/i.test(env.WEB_SEARCH || ""),
  // País para afinar la búsqueda (dos letras). El servicio no admite todos; "CO" lo rechaza, por eso va vacío:
  // la ciudad y la zona horaria ya ubican los resultados.
  country: (env.COUNTRY || "").trim().toUpperCase(),

  // Personalidad
  assistantName: env.ASSISTANT_NAME || "Jarvis",
  userName: env.USER_NAME || "Alejandro",
  userContext: env.USER_CONTEXT || "",
  timezone: env.TIMEZONE || "America/Bogota",

  // Google (Calendar + Gmail)
  google: {
    clientId: env.GOOGLE_CLIENT_ID || "",
    clientSecret: env.GOOGLE_CLIENT_SECRET || "",
    redirectUri:
      env.GOOGLE_REDIRECT_URI ||
      (env.PUBLIC_URL ? `${env.PUBLIC_URL.replace(/\/$/, "")}/auth/google/callback` : ""),
  },

  // n8n: flujos disponibles como herramientas (JSON en variable o archivo DATA_DIR/flujos.json)
  n8nFlowsJson: env.N8N_FLOWS || "",

  // Voz a texto en el servidor (Whisper): Groq (gratis) u OpenAI
  stt: {
    provider: (env.STT_PROVIDER || "groq").toLowerCase(),
    groqKey: env.GROQ_API_KEY || "",
    openaiKey: env.OPENAI_API_KEY || "",
    model: env.STT_MODEL || "",
    // Nombres propios que usas seguido (personas, obras, clientes), en una frase o separados por comas
    vocab: env.STT_VOCAB || "",
    // Solo para pruebas: otra dirección para el servicio de transcripción
    url: (env.STT_URL || "").replace(/\/$/, ""),
  },

  // Clima (Open-Meteo, sin clave). Por defecto Villavicencio.
  weather: { lat: Number(env.WEATHER_LAT || 4.142), lon: Number(env.WEATHER_LON || -73.6266), lugar: env.WEATHER_PLACE || "Villavicencio" },

  // Hoja de finanzas (Google Sheets) para el gasto del mes. ID = lo que va entre /d/ y /edit en la URL de la hoja.
  finance: { sheetId: env.FINANCE_SHEET_ID || "", gastosSheet: env.FINANCE_GASTOS_SHEET || "Gastos" },

  // Palabra de activación "Jarvis" en el panel (Picovoice Porcupine, gratis para uso personal: console.picovoice.ai)
  picovoiceKey: env.PICOVOICE_ACCESS_KEY || "",

  // YouTube (búsqueda de videos): clave gratis de la YouTube Data API v3
  youtubeKey: env.YOUTUBE_API_KEY || "",

  // Telegram: bot propio de Jarvis (token de @BotFather) y los chats autorizados a hablarle (IDs separados por coma).
  // Los recordatorios y el resumen de la mañana llegan al primero de la lista.
  telegram: {
    token: env.TELEGRAM_BOT_TOKEN || "",
    chatIds: (env.TELEGRAM_CHAT_ID || "").split(",").map((s) => s.trim()).filter(Boolean),
  },

  // Notion: bitácora de obra. Token de una integración interna y el ID de la base (data source) compartida con ella.
  notion: {
    token: env.NOTION_TOKEN || "",
    bitacora: (env.NOTION_BITACORA_DS || "").trim(),
    cotizaciones: (env.NOTION_COTIZACIONES_DS || "").trim(),
    // Días sin respuesta antes de recordar el seguimiento de una cotización
    diasSeguimiento: Math.max(1, Number(env.COTIZACION_SEGUIMIENTO_DIAS) || 5),
  },

  // Home Assistant
  homeAssistant: {
    url: (env.HA_URL || "").replace(/\/$/, ""),
    token: env.HA_TOKEN || "",
    // Cuánto se espera a que un aparato muestre el cambio antes de avisar que no respondió (milisegundos)
    esperaMs: Math.min(20_000, Math.max(500, Number(env.HA_ESPERA_MS) || 5000)),
  },
};

fs.mkdirSync(config.dataDir, { recursive: true });
