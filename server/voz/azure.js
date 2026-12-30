// Adaptador de Azure Speech. Es el único servicio con voz masculina nativa de Colombia.
import { config } from "../config.js";
import { AGENTE, genero, mejorIdioma, pais, pedir } from "./comun.js";

const xml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const porcentaje = (n) => `${n >= 0 ? "+" : ""}${Math.round(n)}%`;
const base = () => config.voz.azureUrl || `https://${config.voz.azureRegion}.tts.speech.microsoft.com`;

function explicar(estado, cuerpo) {
  if (estado === 401) return { mensaje: "Azure rechazó la clave, o la región no es la del recurso.", motivo: "clave" };
  if (estado === 403) {
    return /quota|volume/i.test(cuerpo)
      ? { mensaje: "Azure agotó la cuota del plan; en el gratuito se renueva cada mes.", motivo: "limite", pausa: 600_000 }
      : { mensaje: "Azure no autorizó la petición: la cuota del plan pudo agotarse o el recurso no incluye esa voz.", motivo: "permiso" };
  }
  if (estado === 429) return { mensaje: "Azure pidió bajar el ritmo; el plan gratuito admite 20 peticiones por minuto.", motivo: "limite", pausa: 30_000 };
  return null;
}
const opciones = (espera) => ({ quien: "Azure", explicar, espera, pista: "Revisa que AZURE_SPEECH_REGION sea la región del recurso, por ejemplo eastus." });

function ssml(voz, texto, a, simple) {
  let dentro = xml(texto);
  if (!simple) {
    const prosodia = [
      voz.controles.includes("velocidad") && a.velocidad !== 1 ? `rate='${porcentaje((a.velocidad - 1) * 100)}'` : "",
      voz.controles.includes("tono") && a.tono ? `pitch='${porcentaje(a.tono)}'` : "",
    ].filter(Boolean).join(" ");
    if (prosodia) dentro = `<prosody ${prosodia}>${dentro}</prosody>`;
    if (a.estilo && voz.estilos.includes(a.estilo)) dentro = `<mstts:express-as style='${xml(a.estilo)}'>${dentro}</mstts:express-as>`;
  }
  if (voz.modo === "multi") dentro = `<lang xml:lang='${xml(voz.idioma)}'>${dentro}</lang>`;
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xmlns:mstts='https://www.w3.org/2001/mstts' xml:lang='${xml(voz.idioma)}'><voice name='${xml(voz.clave)}'>${dentro}</voice></speak>`;
}

/** @type {import("./comun.js").Adaptador} */
export const azure = {
  id: "azure",
  nombre: "Azure",
  variables: ["AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION"],
  faltan: () => [!config.voz.azureKey && "AZURE_SPEECH_KEY", !config.voz.azureRegion && "AZURE_SPEECH_REGION"].filter(Boolean),
  // 15.000 al día y 450.000 al mes quedan por debajo de la cuota gratuita (0,5 millones al mes)
  limites: { dia: 15_000, mes: 450_000 },
  oficial: {
    gratis: "0,5 millones de caracteres al mes en voces neuronales, solo en un recurso «Speech» con plan Free (F0).",
    cargos: "El plan Free (F0) no cobra por uso: al agotarse la cuota, Azure rechaza las peticiones hasta el mes siguiente. El plan Standard (S0) cobra cada carácter desde el primero.",
    restricciones: "En el plan gratuito, 20 peticiones por minuto. Un recurso creado dentro de Foundry no tiene cuota gratuita. Las voces HD no figuran en la cuota gratuita y solo existen en algunas regiones.",
    fuente: "https://azure.microsoft.com/pricing/details/speech/",
    verificado: "2026-12-30",
  },

  async voces() {
    const res = await pedir(`${base()}/cognitiveservices/voices/list`, { headers: { "Ocp-Apim-Subscription-Key": config.voz.azureKey } }, opciones());
    const lista = await res.json();
    const voces = [];
    for (const v of Array.isArray(lista) ? lista : []) {
      if (/deprecat/i.test(v.Status || "")) continue;
      const nativa = /^es-/i.test(v.Locale || "");
      // Las voces multilingües de otro idioma también hablan español, con el acento que se les pida
      const idioma = nativa ? v.Locale : mejorIdioma((v.SecondaryLocaleList || []).map((l) => (typeof l === "string" ? l : l?.Name || "")));
      if (!idioma) continue;
      const alta = /dragonhd|:.*hd/i.test(v.ShortName || "") || /hd/i.test(v.VoiceType || "");
      const multi = /multilingual/i.test(v.ShortName || "");
      const estilos = Array.isArray(v.StyleList) ? v.StyleList.slice(0, 12) : [];
      voces.push({
        id: `azure:${v.ShortName}`, servicio: "azure", clave: v.ShortName,
        nombre: String(v.LocalName || v.DisplayName || v.ShortName).replace(/\s*Multilingual\s*/i, "").replace(/:.*$/, "").trim(),
        idioma, pais: pais(idioma), nativa, genero: genero(v.Gender),
        // Una voz multilingüe de otro idioma suena natural, pero su español no es de nacimiento: no sube de nivel por eso
        calidad: alta || (multi && nativa) ? 3 : 2,
        estilos,
        // Las voces HD no admiten velocidad ni tono (lo dice su documentación): no se ofrece lo que no hacen
        controles: alta ? [] : ["velocidad", "tono", ...(estilos.length ? ["estilo"] : [])],
        modo: alta ? "hd" : multi && !nativa ? "multi" : "normal",
        plan: alta ? "duda" : "gratis",
        nota: alta
          ? "Voz HD: puede no entrar en la cuota gratuita ni existir en la región del recurso. Se comprueba al escucharla."
          : "Entra en la cuota gratuita del plan Free (F0).",
      });
    }
    return voces;
  },

  async sintetizar(voz, texto, a, { espera } = {}) {
    const enviar = (simple) => pedir(`${base()}/cognitiveservices/v1`, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": config.voz.azureKey, "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3", "User-Agent": AGENTE },
      body: ssml(voz, texto, a, simple),
    }, opciones(espera));
    let res;
    try { res = await enviar(false); } catch (err) {
      // Algunas voces no admiten todos los ajustes: se reintenta una vez con el texto solo
      if (err.http !== 400) throw err;
      res = await enviar(true);
    }
    return Buffer.from(await res.arrayBuffer());
  },
};
