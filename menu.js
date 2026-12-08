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

// Lo que se le puede adicionar a las papas (los ids de la sección ADICIONES)
const ADICIONES_PAPAS = ["adicion_papa", "adicion_chorizo", "adicion_lomo", "adicion_pollo", "adicion_salchicha", "queso"];

export const PRODUCTOS = {
  // ---------- PAPAS ----------
  salchipapa_sencilla: {
    nombre: "Salchipapa",
    corto: "Salchipapa",
    precio: 6000,
    categoria: "🍟 Papas",
    descripcion: "",
    alias: ["salchipapa", "salchipapas", "salchi", "salchis", "salchipapita", "salchipapitas", "sencilla", "sencillas", "normal", "salchipapa sencilla", "salchipapa normal"],
    adiciones: ADICIONES_PAPAS,
    enLista: true,
  },
  salchipapa_lomo: {
    nombre: "Lomo papa",
    corto: "Lomo papa",
    precio: 8000,
    categoria: "🍟 Papas",
    descripcion: "",
    alias: ["lomo", "lomo papa", "lomopapa", "lomito", "papa con lomo", "papas con lomo", "de lomo", "con lomo", "salchipapa de lomo", "salchipapa con lomo"],
    adiciones: ADICIONES_PAPAS,
    enLista: true,
  },
  salchipapa_chorizo: {
    nombre: "Chori papa",
    corto: "Chori papa",
    precio: 8000,
    categoria: "🍟 Papas",
    descripcion: "",
    alias: ["chorizo", "chori", "choris", "chori papa", "choripapa", "choripapas", "papa con chorizo", "papas con chorizo", "de chorizo", "con chorizo", "salchichori", "salchipapa de chorizo", "salchipapa con chorizo"],
    adiciones: ADICIONES_PAPAS,
    enLista: true,
  },
  pollo_papa: {
    nombre: "Pollo papa",
    corto: "Pollo papa",
    precio: 8000,
    categoria: "🍟 Papas",
    descripcion: "",
    alias: ["pollo", "pollo papa", "pollopapa", "papa con pollo", "papas con pollo", "de pollo", "con pollo", "salchipapa de pollo", "salchipapa con pollo"],
    adiciones: ADICIONES_PAPAS,
    enLista: true,
  },
  costipapa: {
    nombre: "Costipapa",
    corto: "Costipapa",
    precio: 10000,
    categoria: "🍟 Papas",
    descripcion: "",
    alias: ["costipapa", "costi papa", "costi", "costilla", "costillas", "costillita", "papa con costilla", "papas con costilla", "de costilla", "con costilla", "salchipapa de costilla"],
    adiciones: ADICIONES_PAPAS,
    enLista: true,
  },
  salchipapa_doble: {
    nombre: "Salchipapa doble",
    corto: "Salchipapa doble",
    precio: 15000, // ⚠️ escribiste 150000; se dejó en 15.000
    categoria: "🍟 Papas",
    descripcion: "Doble porción con dos combinaciones",
    alias: ["doble", "salchipapa doble", "papa doble", "porcion doble", "la doble"],
    opciones: ["Lomo y chorizo", "Lomo y pollo", "Pollo y chorizo", "Salchicha y lomo", "Salchicha y pollo", "Salchicha y chorizo"], // ⚠️ ajusta a las combinaciones reales
    adiciones: ADICIONES_PAPAS,
    enLista: true,
  },

  // ---------- BURRITOS ----------
  burrito: {
    nombre: "Burrito",
    corto: "Burrito",
    precio: 10000,
    categoria: "🌯 Burritos",
    descripcion: "",
    alias: ["burrito", "burritos", "burro"],
    adiciones: ["queso"], // al burrito solo se le adiciona queso
    enLista: true,
  },

  // ---------- ADICIONES ----------
  // esAdicion: true = no se vende sola; va encima de un producto que la tenga en su lista "adiciones".
  // etiqueta: cómo se nombra en la línea de adiciones del menú.
  adicion_papa: {
    nombre: "Adición de papa",
    etiqueta: "papa",
    precio: 4000,
    categoria: "➕ Adiciones",
    esAdicion: true,
    alias: ["adicion de papa", "extra de papa", "mas papa", "papa extra"],
    enLista: false,
  },
  adicion_chorizo: {
    nombre: "Adición de chorizo",
    etiqueta: "chorizo",
    precio: 4000,
    categoria: "➕ Adiciones",
    esAdicion: true,
    alias: ["adicion de chorizo", "extra de chorizo", "mas chorizo", "chorizo extra"],
    enLista: false,
  },
  adicion_lomo: {
    nombre: "Adición de lomo",
    etiqueta: "lomo",
    precio: 4000,
    categoria: "➕ Adiciones",
    esAdicion: true,
    alias: ["adicion de lomo", "extra de lomo", "mas lomo", "lomo extra"],
    enLista: false,
  },
  adicion_pollo: {
    nombre: "Adición de pollo",
    etiqueta: "pollo",
    precio: 4000,
    categoria: "➕ Adiciones",
    esAdicion: true,
    alias: ["adicion de pollo", "extra de pollo", "mas pollo", "pollo extra"],
    enLista: false,
  },
  adicion_salchicha: {
    nombre: "Adición de salchicha",
    etiqueta: "salchicha",
    precio: 3000,
    categoria: "➕ Adiciones",
    esAdicion: true,
    alias: ["adicion de salchicha", "extra de salchicha", "mas salchicha", "salchicha extra"],
    enLista: false,
  },
  queso: {
    nombre: "Adición de queso",
    etiqueta: "queso",
    precio: 1000,
    categoria: "➕ Adiciones",
    esAdicion: true,
    alias: ["queso", "porcion de queso", "con queso", "extra queso", "adicion de queso", "quesito"],
    enLista: false,
  },

  // ---------- BEBIDAS ----------
  coca_cola: {
    nombre: "Coca-Cola",
    corto: "Coca-Cola",
    precio: 3500,
    categoria: "🥤 Bebidas",
    alias: ["coca cola", "cocacola", "coca", "cocacolita"],
    enLista: false,
  },
  postobon: {
    nombre: "Gaseosa Postobón",
    corto: "Postobón",
    precio: 3000,
    categoria: "🥤 Bebidas",
    alias: ["postobon", "gaseosa", "gaseosas", "colombiana", "manzana", "uva", "naranja", "pepsi"],
    opciones: ["Colombiana", "Manzana", "Uva", "Naranja"], // sabores iniciales: se cambian en la pantalla de cocina → 📦 Inventario
    enLista: false,
  },
  cifrut: {
    nombre: "Cifrut",
    corto: "Cifrut",
    precio: 2000,
    categoria: "🥤 Bebidas",
    alias: ["cifrut", "cifru", "jugo", "jugos", "jugo cifrut"],
    enLista: false,
  },
};

// Salsas que van GRATIS. ⚠️ Ajusta a las que de verdad das.
// Si dejas porDefecto vacío "", el resumen no menciona salsas a menos que el cliente las pida.
export const SALSAS = {
  incluidas: ["Tomate", "Rosada", "BBQ", "Piña", "Mostaza", "Ajo"],
  porDefecto: "Todas las salsas de la casa",
  mostrarEnMenu: false, // false = el menú no habla de salsas (van incluidas igual)
  mostrarEnResumen: false, // false = el resumen solo las menciona si el cliente pidió algo especial ("sin piña")
};

export const NEGOCIO = {
  // ---------- IDENTIDAD (cómo se presenta el bot) ----------
  resumenBebidas: "Coca-Cola, Postobón o Cifrut", // cómo se nombran las bebidas al ofrecerlas (corto)
  mensajesCortos: true, // true = saludo, menú y respuestas cortos (la gente lee la notificación sin abrir el chat)
  marca: "Papayán", // nombre del negocio que dice el bot. Cámbialo por la marca de las salchipapas si tienen una.
  emoji: "🍟",
  lema: "Salchipapas recién hechas, para recoger calienticas.",
  descripcion: "salchipapas para recoger en el local", // cómo se describe el negocio ante la IA
  ejemploPedido: "2 lomo papa y 1 salchipapa", // ejemplo que sale en el menú
  reglasProductos: `- "Salchipapa", "salchi" o "salchipapita" = la Salchipapa de $6.000 (no preguntes cuál).
- Si dice solo "una papa" o "unas papas" sin decir cuál, pregunta si la quiere salchipapa, lomo papa, chori papa o pollo papa, y pon falta_aclarar = true.
- "chori" o "choripapa" = Chori papa. "lomito" = Lomo papa.
- La salchipapa doble lleva dos combinaciones: si no dice cuáles, pregúntale.
- Las adiciones NO se venden solas: van encima de un producto. A las papas se les puede adicionar papa, chorizo, lomo, pollo, salchicha o queso; al burrito SOLO queso. Si pide otra adición para el burrito, dile con amabilidad que al burrito solo se le pone queso.
- Al anotar una adición, pon en la nota a qué producto va (ej: nota "para la lomo papa"). "Adición" sola: pregunta de qué y para cuál.`,

  // Al elegir de la lista: true = pregunta "¿cuántas?" con botones 1 · 2 · 3 · false = anota 1 y sigue
  preguntarCuantosEnLista: true,

  // Cuando el cliente pide "una salchipapa" sin decir cuál, el bot pregunta con botones (máximo 3 productos).
  // palabras: cómo la gente nombra el producto sin decir el tipo (en minúscula y sin tildes)
  preguntarTipo: {
    palabras: [], // apagado: "salchipapa" ya es un producto; la IA pregunta cuando dicen solo "una papa"
    productos: ["salchipapa_sencilla", "salchipapa_lomo", "salchipapa_chorizo"],
    pregunta: "¿Cuál quieres?",
    botonOtra: "🍟 Otra papa", // botón en "¿Algo más?" (máximo 20 letras)
  },

  // Quién atiende cuando el bot pasa la conversación a una persona (aparece en los mensajes al cliente)
  encargado: "Sergio",

  // ---------- DOMICILIOS ----------
  // false = NO hay domicilios: el bot lo dice claro y manda a separar en la página para recoger. true = sí hay.
  domicilios: false,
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

  // Horario inicial en hora de Colombia (formato 24 h: "17", "17:30", "23"). Vacíos "" = siempre abierto.
  // Se puede cambiar día por día en la página de ⚙️ Ajustes (/ajustes.html); lo de allá manda sobre esto.
  horaAbre: "10",
  horaCierra: "23",
  diasCerrado: ["domingo"], // días que no se abre (lunes, martes, miércoles, jueves, viernes, sábado, domingo)

  nequi: "", // ⚠️ PENDIENTE: el número real de Nequi (3026801968 es del administrador, NO es Nequi). número de Nequi del negocio, ej: "3001234567". Vacío = solo efectivo. Con número, el bot ofrece botones Nequi / Efectivo
  nequiTitular: "", // a nombre de quién está el Nequi, ej: "Sergio E." (el cliente lo ve al transferir y confía más)
  // PAGO ANTICIPADO en la página: enlace de cobro de Bre-B (o del banco). El cliente paga, sube el pantallazo,
  // se prende la luz AZUL y quien atiende lo confirma en la pantalla de cocina. Vacío = no se ofrece.
  enlacePago: "", // ⚠️ PENDIENTE: pega aquí tu enlace de pago Bre-B
  nombrePago: "Bre-B", // cómo se llama el botón: "Pagar con Bre-B"
  telefono: "3108443874", // número del local para llamar si hay una urgencia (el bot lo da a clientes que esperan)
  // ---------- BOT DE WHATSAPP ----------
  // false = el bot NO toma pedidos: informa (menú, precios, horario, ubicación) y manda a la página.
  //         Si el cliente no puede usar la página, lo manda con la persona de abajo.  true = toma pedidos completos.
  botTomaPedidos: false,
  atiende: "Andrés", // quien contesta en el local (su WhatsApp es telefonoPublico)
  numerosPrueba: ["3105110497"], // celulares de prueba: SIEMPRE piden confirmar por WhatsApp (para probar el flujo completo)

  // ---------- PÁGINA WEB Y GOOGLE ----------
  // Deben ser IGUALES a los del Perfil de Negocio de Google (así Google conecta la página con el pin de Maps)
  telefonoPublico: "3108443874", // ⚠️ para LLAMAR: un número que conteste una persona (el mismo de Google Maps)
  whatsappBot: "", // ⚠️ número del bot de WhatsApp, ej: "3001234567". Vacío = la página no muestra el botón "Pedir por WhatsApp"
  enlaceGoogleMaps: "https://maps.app.goo.gl/fUrcj5piXEejk2mH7", // botón "Cómo llegar / Déjanos tu reseña"
  instagram: "papayanpopayan", // usuario de Instagram (sin @). Sale en el pie de la página y en los datos que lee Google
  enlaceResena: "https://g.page/r/CRia5Z6Pu7L4EBM/review", // opcional: enlace directo para escribir reseña (Perfil de Google → "Pedir reseñas"). Vacío = usa el de Maps
  googleEstrellas: 4.9, // lo que muestra Google; actualízalo de vez en cuando (0 = no mostrar)
  googleResenas: 13,
  ciudad: "Popayán",
  departamento: "Cauca",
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
    ofrecerEnWhatsApp: true, // true = cuando el bot manda el menú, también manda el enlace para separar
    minutosPreparacion: 8, // ⚠️ cuánto se demora en salir una salchipapa desde que empiezan
    opcionesLlegada: [0, 10, 15, 20, 30, 45, 60], // botones "¿en cuánto llegas?" (0 = "ya voy en camino")
    maximoPorPersona: 2, // pedidos separados sin recoger por celular
    maximoUnidades: 15, // más que esto: que escriban por WhatsApp
    minutosNoRecogido: 40, // si pasan estos minutos después de la hora de llegada, avisa a cocina
    // CUPOS: máximo de separados de la página que hay que EMPEZAR A COCINAR en cada franja de minutos.
    // Con ~20 pedidos por hora en total (1 cada 3 min), 3 cada 10 min deja espacio a los que piden en el local.
    // Si ves que da para más, súbelo; si te ahogas, bájalo. 0 = sin límite.
    minutosFranja: 10,
    cuposPorFranja: 3,
    unidadesPedidoGrande: 4, // un pedido con más unidades que esto ocupa 2 cupos
  },

  // INVENTARIO: se maneja en la pantalla de cocina → 📦 Inventario (sabores, cantidades, hay / se acabó).
  inventario: {
    avisarCuandoQuedan: 3, // avisa por WhatsApp al equipo cuando quedan estas unidades (0 = no avisar)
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
