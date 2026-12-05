/**
 * ============================================================
 *  MENÚ Y DATOS DEL NEGOCIO — SALCHIPAPAS
 *  Este es el ÚNICO archivo que necesitas editar para cambiar
 *  productos, precios, salsas, bebidas, barrios u horario.
 * ============================================================
 *
 * Cada producto tiene:
 *   nombre      como lo ve el cliente
 *   corto       nombre corto para la lista de WhatsApp (máximo 24 letras)
 *   precio      en pesos, sin puntos (8000, no 8.000)
 *   categoria   para agrupar el menú (las bebidas deben tener "Bebidas" en la categoría)
 *   alias       otras formas en que la gente lo pide (en minúscula y sin tildes)
 *   descripcion (opcional) lo que trae, en pocas palabras; sale en el menú y en la lista
 *   opciones    (opcional) sabores o variantes; si el cliente no dice cuál, el bot pregunta
 *   enLista     true si aparece en la lista para elegir con un toque (máximo 10 en total)
 *
 * Para agregar un producto, copia un bloque completo, cambia el id (lo que va antes de los
 * dos puntos, sin espacios ni tildes) y sus datos. El id no se debe repetir.
 * Para agotar algo solo por hoy, NO lo borres: usa /agotado desde el celular de cocina.
 */

export const PRODUCTOS = {
  // ---------- SALCHIPAPAS ----------
  salchipapa_sencilla: {
    nombre: "Salchipapa sencilla",
    corto: "Salchipapa sencilla",
    precio: 8000,
    categoria: "🍟 Salchipapas",
    descripcion: "", // ej: "Papa a la francesa + salchicha + salsas"
    alias: ["sencilla", "sencillas", "normal", "salchipapa sencilla", "salchipapa normal"],
    enLista: true,
  },
  salchipapa_lomo: {
    nombre: "Salchipapa de lomo",
    corto: "Salchipapa de lomo",
    precio: 12000,
    categoria: "🍟 Salchipapas",
    descripcion: "", // ej: "Papa + salchicha + lomo en trocitos"
    alias: ["lomo", "de lomo", "con lomo", "salchipapa de lomo", "salchipapa con lomo"],
    enLista: true,
  },
  salchipapa_chorizo: {
    nombre: "Salchipapa de chorizo",
    corto: "Salchipapa de chorizo",
    precio: 12000,
    categoria: "🍟 Salchipapas",
    descripcion: "", // ej: "Papa + salchicha + chorizo"
    alias: ["chorizo", "de chorizo", "con chorizo", "chori", "choris", "de chori", "con chori", "salchichori", "salchi chori", "salchipapa chori", "salchipapa de chori", "salchipapa con chori", "salchipapa de chorizo", "salchipapa con chorizo"],
    enLista: true,
  },

  // ---------- BEBIDAS (⚠️ precios de ejemplo) ----------
  gaseosa_personal: {
    nombre: "Gaseosa personal 400 ml",
    corto: "Gaseosa personal",
    precio: 3500,
    categoria: "🥤 Bebidas",
    alias: ["gaseosa", "gaseosas", "coca cola", "cocacola", "coca", "postobon", "colombiana", "manzana", "uva"],
    opciones: ["Coca-Cola", "Coca-Cola sin azúcar", "Postobón manzana", "Postobón uva", "Colombiana"],
    enLista: false,
  },
  gaseosa_grande: {
    nombre: "Gaseosa 1.5 L",
    corto: "Gaseosa 1.5 L",
    precio: 7000,
    categoria: "🥤 Bebidas",
    alias: ["gaseosa grande", "litro y medio", "1.5", "1,5", "gaseosa familiar"],
    opciones: ["Coca-Cola", "Postobón manzana", "Colombiana"],
    enLista: false,
  },
  agua: {
    nombre: "Agua 600 ml",
    corto: "Agua",
    precio: 2500,
    categoria: "🥤 Bebidas",
    alias: ["agua", "botella de agua", "agua con gas"],
    opciones: ["Sin gas", "Con gas"],
    enLista: false,
  },
  jugo: {
    nombre: "Jugo Hit 500 ml",
    corto: "Jugo Hit",
    precio: 3500,
    categoria: "🥤 Bebidas",
    alias: ["jugo", "jugos", "hit"],
    opciones: ["Mango", "Mora", "Lulo", "Naranja-piña"],
    enLista: false,
  },
  te_frio: {
    nombre: "Té frío 400 ml",
    corto: "Té frío",
    precio: 3500,
    categoria: "🥤 Bebidas",
    alias: ["te", "te frio", "mr tea"],
    opciones: ["Durazno", "Limón"],
    enLista: false,
  },
};

// Salsas que van GRATIS. ⚠️ Ajusta a las que de verdad das.
// Si dejas porDefecto vacío "", el resumen no menciona salsas a menos que el cliente las pida.
export const SALSAS = {
  incluidas: ["Salsa rosada", "Salsa de piña", "Mayonesa", "Salsa de tomate"],
  porDefecto: "Todas las salsas de la casa",
  mostrarEnMenu: false, // false = el menú no habla de salsas (van incluidas igual)
  mostrarEnResumen: false, // false = el resumen solo las menciona si el cliente pidió algo especial ("sin piña")
};

export const NEGOCIO = {
  // ---------- IDENTIDAD (cómo se presenta el bot) ----------
  resumenBebidas: "Gaseosa, agua, jugo Hit o té frío", // cómo se nombran las bebidas al ofrecerlas (corto)
  mensajesCortos: true, // true = saludo, menú y respuestas cortos (la gente lee la notificación sin abrir el chat)
  marca: "Pedidito", // nombre del negocio que dice el bot. Cámbialo por la marca de las salchipapas si tienen una.
  emoji: "🍟",
  lema: "Salchipapas recién hechas, a domicilio.",
  descripcion: "salchipapas a domicilio", // cómo se describe el negocio ante la IA
  ejemploPedido: "2 salchipapas de lomo y 1 sencilla", // ejemplo que sale en el menú
  reglasProductos: `- Si dice "salchipapa" o "salchipapas" sin decir cuál, no adivines: pregunta si la quiere sencilla, de lomo o de chorizo, y pon falta_aclarar = true.
- "salchi" o "salchipapita" = salchipapa.
- "chori" o "salchichori" = chorizo (salchipapa de chorizo). "lomito" = lomo.`,

  // Al elegir de la lista: true = pregunta "¿cuántas?" con botones 1 · 2 · 3 · false = anota 1 y sigue
  preguntarCuantosEnLista: true,

  // Cuando el cliente pide "una salchipapa" sin decir cuál, el bot pregunta con botones (máximo 3 productos).
  // palabras: cómo la gente nombra el producto sin decir el tipo (en minúscula y sin tildes)
  preguntarTipo: {
    palabras: ["salchipapa", "salchipapas", "salchi", "salchis", "salchipapita", "salchipapitas"],
    productos: ["salchipapa_sencilla", "salchipapa_lomo", "salchipapa_chorizo"],
    pregunta: "¿Cuál salchipapa quieres?",
    botonOtra: "🍟 Otra salchi", // botón en "¿Algo más?" (máximo 20 letras)
  },

  // Quién atiende cuando el bot pasa la conversación a una persona (aparece en los mensajes al cliente)
  encargado: "Sergio",

  // ---------- DOMICILIOS ----------
  // ⚠️ Pon los barrios a los que llegan y lo que cuesta el domicilio a cada uno (en pesos, sin puntos). Ejemplo:
  //   barrios: { "La Paz": 2000, "Ciudad Jardín": 3000 },
  // Si dejas {} vacío, el bot acepta cualquier barrio y no cobra domicilio.
  barrios: {},

  // OPCIONAL: cobrar por distancia cuando el cliente manda su ubicación 📍.
  // Ubicación de la cocina (sacada del enlace de Google Maps que mandaste).
  ubicacionLocal: { lat: 2.4419948, lng: -76.6028088 },
  tarifasPorDistancia: [
    { hastaKm: 1, valor: 1500 }, // ⚠️ valores de ejemplo
    { hastaKm: 2.5, valor: 2500 },
    { hastaKm: 4, valor: 3500 },
    { hastaKm: 6, valor: 5000 },
  ],
  costoDomicilio: 0, // tarifa general si el barrio no tiene una propia. 0 = no se cobra ni se menciona

  pedidoMinimo: 0, // mínimo para domicilio en pesos. 0 = sin mínimo
  tiempoEntrega: "30 a 40 minutos", // lo que se le promete al cliente (se cambia en vivo con /demora)

  // Horario en hora de Colombia (formato 24 h: "17", "17:30", "23"). Vacíos "" = siempre abierto.
  horaAbre: "",
  horaCierra: "",

  nequi: "3026801968", // ⚠️ número de Nequi del negocio, ej: "3001234567". Vacío = solo efectivo. Con número, el bot ofrece botones Nequi / Efectivo
  nequiTitular: "sergio", // a nombre de quién está el Nequi, ej: "Sergio E." (el cliente lo ve al transferir y confía más)
  telefono: "3026801968", // número para llamar si hay una urgencia
  direccionLocal: "Carrera 3 # 3-21, Popayán", // si se puede recoger en el local, pon la dirección; vacío = solo domicilio

  imagenMenu: "", // enlace público a una foto del menú (opcional)
  catalogoWhatsApp: "", // ID del catálogo de Meta (opcional)

  // Respuestas a preguntas frecuentes. El bot SOLO responde lo que esté aquí;
  // lo que no sepa se lo pasa a una persona. Escribe frases cortas.
  informacion: ``,

  // ---------- SEPARAR DESDE LA PÁGINA WEB (+ luz ESP32) ----------
  // La página (la dirección del bot en Railway) deja que el estudiante elija, diga en cuánto llega y separe.
  // Paga al recoger. La luz del ESP32 se prende cuando toca empezar a cocinar: hora de llegada − minutosPreparacion.
  separar: {
    activo: true, // false = la página muestra que no se puede separar
    minutosPreparacion: 8, // ⚠️ cuánto se demora en salir una salchipapa desde que empiezan
    opcionesLlegada: [0, 10, 15, 20, 30, 45, 60], // botones "¿en cuánto llegas?" (0 = "ya voy en camino")
    maximoPorPersona: 2, // pedidos separados sin recoger por celular
    maximoUnidades: 15, // más que esto: que escriban por WhatsApp
    minutosNoRecogido: 40, // si pasan estos minutos después de la hora de llegada, avisa a cocina
  },

  // Tiempos (en minutos)
  minutosParaCambios: 10,
  minutosEsperaPersona: 5,
  minutosAlertaPedido: 45,
};

/**
 * ============================================================
 *  MEMES 🐱
 *  Las imágenes van en la carpeta "memes" del repositorio (al lado de este archivo).
 *  Aquí dices cuál va en cada momento. Si un momento tiene varias, se turnan.
 *  Para cambiar uno: sube la imagen nueva a la carpeta y cambia el nombre aquí.
 *  Para quitar un momento: deja su lista vacía [].
 *  El bot NUNCA manda memes en quejas, demoras, cuando el cliente está molesto
 *  o cuando lo está atendiendo una persona.
 * ============================================================
 */
export const MEMES = {
  activo: true, // false = el bot no manda ningún meme
  // Los memes son parte de la marca, pero salen por contexto y no como una ráfaga.
  probabilidad: 0.55, // respaldo general si un momento no tiene probabilidad propia
  probabilidadPorMomento: {
    saludo: 0.45,
    cliente_que_vuelve: 0.80,
    aclarar: 0.75,
    compartir: 0.70,
    bebida: 0.45,
    cambio: 0.85,
    confirmado: 0.70,
    en_cocina: 0.55,
    sin_confirmar: 0.65,
    nequi: 0.75,
    salio: 0.85,
    entregado: 0.65,
    entregado_noche: 0.80,
    gracias: 0.50,
    agotado_chorizo: 0.65,
    cancelado: 0.45,
    sticker: 0.85,
  },
  maximoConversacionCorta: 1, // hasta 3 mensajes del cliente
  maximoConversacionLarga: 2, // desde 4 mensajes; el segundo exige separación o reacción positiva
  mensajesParaConversacionLarga: 4,
  mensajesEntreMemes: 3,
  segundosEntreMemes: 45,
  pausaSaludoSegundos: 1.2,
  pausaSegundos: 0.6,
  siempre: [], // ningún meme es obligatorio: el momento y el estado del cliente mandan
  horaNoche: "22:30", // el meme nocturno dice 11 p. m.; se usa desde las 10:30 p. m.

  momentos: {
    saludo: ["saludo.jpg", "mesada.jpg", "saludo_3.jpg", "saludo_4.jpg"],
    cliente_que_vuelve: ["cliente_que_vuelve.jpg"],
    aclarar: ["aclarar.jpg", "aclarar_2.jpg"],
    compartir: ["compartir.jpg", "compartir_2.jpg", "compartir_3.jpg"],
    bebida: ["bebida.jpg"],
    cambio: ["cambio.jpg"],
    confirmado: ["confirmado.jpg", "confirmado_3.jpg"],
    en_cocina: ["confirmado_2.jpg"],
    sin_confirmar: ["sin_confirmar.jpg", "sin_confirmar_2.jpg"],
    nequi: ["nequi.jpg"],
    salio: ["salio.jpg", "salio_2.jpg", "salio_3.jpg"],
    entregado: ["entregado.jpg"],
    entregado_noche: ["entregado_noche.jpg"],
    gracias: ["gracias.jpg", "gracias_2.jpg", "gracias_3.jpg"],
    agotado_chorizo: ["agotado.jpg"],
    cancelado: ["cancelado.jpg"],
    cerrado: ["cerrado.jpg"],
    sticker: ["sticker_cliente.jpg"],
  },

  condiciones: {
    "mesada.jpg": { producto: "salchipapa_sencilla", precioExacto: 8000 },
  },
};
