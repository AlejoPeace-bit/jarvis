// La casa para la IA. Estas herramientas NO hablan con Home Assistant: consultan el catálogo del gestor de
// dispositivos y piden acciones con nombre fijo a la puerta de autorización, igual que un botón de la pantalla.
import { ACCIONES_CASA, estadoEnPalabras } from "../acciones-casa.js";
import { catalogo, buscar, conexion, haConfigured } from "../dispositivos.js";
import { pedir, paraLaIA, ctxDeHerramienta } from "../puerta.js";

const TIPOS = ["luz", "interruptor", "ventilador", "clima", "persiana", "cerradura", "camara", "sensor", "escena", "rutina"];

function describir(d) {
  const out = { id: d.entity_id, nombre: d.nombre, tipo: d.tipo, estado: estadoEnPalabras(d.dominio, d.estado) };
  if (d.estado === "unavailable") return out;
  if (d.dominio === "sensor") out.estado = `${d.estado}${d.unidad ? " " + d.unidad : ""}`;
  if (d.dominio === "camera" || d.dominio === "scene" || d.dominio === "script") delete out.estado;
  if (d.regulable && d.brillo != null && d.estado !== "off") out.brillo = `${d.brillo}%`;
  if (d.dominio === "fan" && d.porcentaje != null) out.velocidad = `${d.porcentaje}%`;
  if (d.dominio === "climate") { out.objetivo = d.objetivo; out.temperatura = d.actual; }
  return out;
}

export function homeAssistantTools() {
  if (!haConfigured()) return [];
  return [
    {
      politica: "lectura",
      definition: {
        name: "casa_estado",
        description:
          "Catálogo y estado real de la casa (Home Assistant) por espacios: luces, interruptores, ventiladores, aire, persianas, cerraduras, cámaras, sensores, escenas y rutinas. Filtra por espacio tal como lo diga la persona ('habitación principal', 'el baño', 'las habitaciones') o por tipo. Devuelve el id de cada aparato, que es lo que recibe casa_controlar. Solo existe lo que aparece aquí: si un aparato no sale, no está conectado y hay que decirlo así.",
        input_schema: {
          type: "object",
          properties: {
            espacio: { type: "string", description: "Espacio o aparato a consultar. Vacío = toda la casa." },
            tipo: { type: "string", enum: TIPOS, description: "Solo este tipo de aparato (opcional)." },
          },
          required: [],
        },
      },
      async execute({ espacio, tipo }) {
        const todos = await catalogo({ rutinas: true });
        const vistos = buscar(todos, espacio || "").filter((d) => !tipo || d.tipo === tipo);
        if (!vistos.length) {
          const espacios = [...new Set(todos.map((d) => d.area))];
          return `No hay aparatos conectados con ese filtro. ${espacios.length ? `Espacios con aparatos: ${espacios.join(", ")}.` : "Home Assistant no tiene aparatos."}`;
        }
        const porEspacio = new Map();
        for (const d of vistos.slice(0, 120)) {
          if (!porEspacio.has(d.area)) porEspacio.set(d.area, []);
          porEspacio.get(d.area).push(describir(d));
        }
        return JSON.stringify({
          lectura: conexion().modo === "en_vivo" ? "estado en vivo" : "consulta directa a Home Assistant",
          espacios: [...porEspacio].map(([nombre, aparatos]) => ({ espacio: nombre, aparatos })),
        });
      },
    },
    {
      politica: "propia", // la puerta de autorización la registra con su resultado comprobado
      definition: {
        name: "casa_controlar",
        description:
          "Pide una acción sobre aparatos de la casa. Solo existen las acciones de la lista y solo sobre aparatos del catálogo (casa_estado). Di a qué se aplica con 'dispositivos' (ids exactos), con 'espacios' (por nombre; se entiende que son sus luces salvo que indiques 'tipo') o con 'todas_las_luces'. Usa 'excepto' para dejar algo como está. Ejemplos: apagar las habitaciones menos el pasillo = {accion:'apagar', espacios:['habitaciones'], excepto:['pasillo']}; apagar todo = {accion:'apagar', todas_las_luces:true}. La respuesta trae el resultado COMPROBADO de cada aparato: repítelo tal cual, incluso si alguno no cambió o está sin conexión. Abrir una cerradura queda pendiente hasta que la persona lo apruebe en la pantalla.",
        input_schema: {
          type: "object",
          properties: {
            accion: { type: "string", enum: Object.keys(ACCIONES_CASA), description: "encender, apagar o alternar (luces, interruptores, ventilador, aire; 'encender' también activa una escena o rutina dada en 'dispositivos'); brillo (valor 1 a 100, solo luces regulables); velocidad (ventilador, valor 0 a 100); temperatura (aire, valor 16 a 30); modo_clima (modo); persianas; cerrar_cerradura; abrir_cerradura." },
            dispositivos: { type: "array", items: { type: "string" }, description: "Ids exactos del catálogo, ej. switch.iluminacion_pasillo_interruptor_1" },
            espacios: { type: "array", items: { type: "string" }, description: "Espacios por nombre, como los dice la persona" },
            todas_las_luces: { type: "boolean", description: "true = todas las luces de la casa" },
            excepto: { type: "array", items: { type: "string" }, description: "Espacios o ids que se dejan como están" },
            tipo: { type: "string", enum: ["luz", "interruptor", "ventilador", "clima", "todo"], description: "Con 'espacios': a qué tipo de aparato se aplica (por defecto, las luces)" },
            valor: { type: "number", description: "Brillo, velocidad o temperatura, según la acción" },
            modo: { type: "string", description: "Para modo_clima: cool, heat, fan_only, dry, auto u off" },
          },
          required: ["accion"],
        },
      },
      async execute(input, ctx = {}) {
        if (!Object.hasOwn(ACCIONES_CASA, String(input?.accion))) throw new Error(`La acción '${String(input?.accion).slice(0, 40)}' no existe. Acciones: ${Object.keys(ACCIONES_CASA).join(", ")}.`);
        const { accion, dispositivos, espacios, todas_las_luces, excepto, tipo, valor, modo } = input;
        return paraLaIA(await pedir(`casa.${accion}`, { dispositivos, espacios, todas_las_luces, excepto, tipo, valor, modo }, ctxDeHerramienta(ctx)));
      },
    },
  ];
}
