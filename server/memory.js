// Memoria de conversación (por sesión) y memoria larga (notas) persistidas en DATA_DIR
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

const SESSIONS_FILE = path.join(config.dataDir, "sessions.json");
const NOTES_FILE = path.join(config.dataDir, "memoria.md");
const MAX_MESSAGES = 40; // mensajes recordados por sesión

// En el archivo, cuándo se usó cada conversación por última vez. La clave lleva «@» para que nunca
// coincida con el nombre de una conversación (solo letras, números, guion y guion bajo).
const VISTOS = "@vistos";
let sessions = new Map();
let vistos = new Map();
try {
  if (fs.existsSync(SESSIONS_FILE)) {
    const { [VISTOS]: v, ...raw } = JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8"));
    sessions = new Map(Object.entries(raw));
    vistos = new Map(Object.entries(v && typeof v === "object" ? v : {}));
  }
} catch (err) {
  console.warn("No se pudo leer sessions.json, se empieza vacío:", err.message);
}

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(SESSIONS_FILE, JSON.stringify({ ...Object.fromEntries(sessions), [VISTOS]: Object.fromEntries(vistos) }));
    } catch (err) {
      console.warn("No se pudo guardar sessions.json:", err.message);
    }
  }, 800);
}

function hasToolResult(msg) {
  return Array.isArray(msg.content) && msg.content.some((b) => b.type === "tool_result");
}

/** Recorta el historial sin partir un par tool_use/tool_result. */
export function trimHistory(messages, max = MAX_MESSAGES) {
  const out = messages.slice();
  while (out.length > max) out.shift();
  // El historial debe empezar con un mensaje de usuario "normal" (no un tool_result huérfano)
  while (out.length && (out[0].role !== "user" || hasToolResult(out[0]))) out.shift();
  return out;
}

export const sessionStore = {
  /**
   * Lo recordado de una conversación. Con `caducaMs`, una conversación que lleva más de ese tiempo sin
   * usarse se olvida y empieza limpia (una guardada sin fecha, de una versión anterior, cuenta como vieja).
   */
  get(sessionId, { caducaMs = 0 } = {}) {
    if (caducaMs > 0 && sessions.has(sessionId) && Date.now() - (vistos.get(sessionId) || 0) > caducaMs) this.reset(sessionId);
    return sessions.get(sessionId) || [];
  },
  set(sessionId, messages) {
    sessions.set(sessionId, trimHistory(messages));
    vistos.set(sessionId, Date.now());
    scheduleSave();
  },
  reset(sessionId) {
    sessions.delete(sessionId);
    vistos.delete(sessionId);
    scheduleSave();
  },
  /** Deja constancia en la conversación de algo que ocurrió fuera de ella (una aprobación en pantalla), para que el asistente lo sepa. */
  anotar(sessionId, hecho, resultado) {
    const previos = sessions.get(sessionId);
    if (!previos?.length) return;
    sessions.set(sessionId, trimHistory([...previos, { role: "user", content: `[${hecho}]` }, { role: "assistant", content: [{ type: "text", text: resultado }] }]));
    vistos.set(sessionId, Date.now());
    scheduleSave();
  },
};

export const notes = {
  read() {
    try {
      return fs.existsSync(NOTES_FILE) ? fs.readFileSync(NOTES_FILE, "utf8") : "";
    } catch {
      return "";
    }
  },
  add(text) {
    const date = new Date().toLocaleDateString("es-CO", { timeZone: config.timezone });
    fs.appendFileSync(NOTES_FILE, `- [${date}] ${text.trim().replace(/\s+/g, " ")}\n`);
  },
  remove(fragment) {
    const current = notes.read();
    const lines = current.split("\n");
    const kept = lines.filter((l) => !l.toLowerCase().includes(fragment.toLowerCase()));
    fs.writeFileSync(NOTES_FILE, kept.join("\n"));
    return lines.length - kept.length;
  },
};
