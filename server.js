/**
 * BOT DE PEDIDOS POR WHATSAPP v5.9 (Pedidito) — sirve para cualquier negocio de comida: todo lo del negocio va en menu.js
 * WhatsApp Cloud API (Meta) + Groq (Whisper para notas de voz + modelo que entiende pedidos)
 *
 * ARCHIVOS
 *   server.js  este archivo (no hace falta tocarlo)
 *   menu.js    productos, precios, bebidas, salsas, barrios, horario, datos del negocio y memes
 *   memes/     (opcional) carpeta con las imágenes de los memes que se nombran en menu.js
 *
 * VARIABLES EN RAILWAY
 *   WHATSAPP_TOKEN, PHONE_ID, GROQ_API_KEY, VERIFY_TOKEN, APP_SECRET
 *   MI_NUMERO_COCINA  celular principal (con 57): recibe pedidos y atiende cuando el bot pasa a una persona
 *   ADMINS            (opcional) otros celulares del equipo separados por coma: reciben pedidos y,
 *                     si el principal no responde en 5 minutos, también los casos de atención
 *   GROQ_MODEL        (opcional) por defecto openai/gpt-oss-120b
 *   PUBLIC_URL        (opcional) dirección pública del bot para los memes; Railway la da sola
 *
 * COMANDOS: desde un celular del equipo escríbele /ayuda al bot.
 */

import QRCode from "qrcode";
import express from "express";
import axios from "axios";
import FormData from "form-data";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import * as MENU from "./menu.js";
const { PRODUCTOS, SALSAS, NEGOCIO } = MENU;
const MEMES = MENU.MEMES || {}; // si un menu.js viejo no tiene memes, el bot funciona igual sin ellos

// ======================= CONFIGURACIÓN =======================
const env = process.env;
const { WHATSAPP_TOKEN, PHONE_ID, GROQ_API_KEY, APP_SECRET } = env;
const VERIFY_TOKEN = env.VERIFY_TOKEN || "cruji123";
const GROQ_MODEL = env.GROQ_MODEL || "openai/gpt-oss-120b";
const GRAPH = "https://graph.facebook.com/v22.0";

const soloDigitos = (s) => String(s || "").replace(/\D/g, "");
// WhatsApp ya deja que algunas personas oculten su número: entonces llegan con un ID tipo "CO.1234567890" (BSUID)
const esTelefono = (id) => /^\d{7,15}$/.test(String(id || ""));
const idDe = (s) => {
  const t = String(s || "").trim();
  return /[a-z]/i.test(t) ? t : soloDigitos(t);
};
const COCINA = idDe(env.MI_NUMERO_COCINA);
const EQUIPO = [...new Set([COCINA, ...String(env.ADMINS || "").split(",").map(idDe)].filter(Boolean))];

const ENCARGADO = String(NEGOCIO.encargado || "").trim();
// Identidad del negocio (menu.js)
const MARCA = String(NEGOCIO.marca || "nuestro negocio").trim();
const EMOJI = String(NEGOCIO.emoji || "😋").trim();
const LEMA = String(NEGOCIO.lema || "").trim();
const DESCRIPCION_NEGOCIO = String(NEGOCIO.descripcion || "un negocio de comida a domicilio").trim();
const EJEMPLO_PEDIDO = String(NEGOCIO.ejemploPedido || "").trim();
const RESUMEN_BEBIDAS_MENU = String(NEGOCIO.resumenBebidas || "").trim();
const REGLAS_PRODUCTOS = String(NEGOCIO.reglasProductos || "").trim();
const CON_QUIEN = ENCARGADO ? `con ${ENCARGADO}` : "con alguien del equipo";
const A_QUIEN = ENCARGADO ? `a ${ENCARGADO}` : "al equipo";
// Barrios: puede ser una lista ["La Paz", ...] o un objeto { "La Paz": 2000, ... } con la tarifa de cada uno
const TARIFAS = new Map();
if (Array.isArray(NEGOCIO.barrios)) NEGOCIO.barrios.forEach((b) => TARIFAS.set(String(b).trim(), null));
else Object.entries(NEGOCIO.barrios || {}).forEach(([b, v]) => TARIFAS.set(String(b).trim(), v === null || v === "" ? null : Number(v)));
TARIFAS.delete("");
const BARRIOS = [...TARIFAS.keys()];
const COSTO_DOMICILIO = Number(NEGOCIO.costoDomicilio) || 0; // tarifa general si el barrio no tiene una propia
// Cobro por distancia (opcional): ubicación del local + tabla de tarifas
const LOCAL_GPS =
  NEGOCIO.ubicacionLocal && Number.isFinite(Number(NEGOCIO.ubicacionLocal.lat)) && Number.isFinite(Number(NEGOCIO.ubicacionLocal.lng))
    ? { lat: Number(NEGOCIO.ubicacionLocal.lat), lng: Number(NEGOCIO.ubicacionLocal.lng) }
    : null;
const TABLA_DISTANCIA = (NEGOCIO.tarifasPorDistancia || [])
  .map((t) => ({ hastaKm: Number(t.hastaKm), valor: Number(t.valor) }))
  .filter((t) => t.hastaKm > 0 && t.valor >= 0)
  .sort((a, b) => a.hastaKm - b.hastaKm);
const POR_DISTANCIA = Boolean(LOCAL_GPS && TABLA_DISTANCIA.length);
const PEDIDO_MINIMO = Number(NEGOCIO.pedidoMinimo) || 0;
const NEQUI = soloDigitos(NEGOCIO.nequi);
const NEQUI_TITULAR = String(NEGOCIO.nequiTitular || "").trim(); // a nombre de quién está el Nequi (el cliente lo ve al transferir)
const TELEFONO = String(NEGOCIO.telefono || "").trim();
const LOCAL = String(NEGOCIO.direccionLocal || "").trim();
const IMAGEN_MENU = String(NEGOCIO.imagenMenu || "").trim();
const CATALOGO_WA = soloDigitos(NEGOCIO.catalogoWhatsApp); // ID del catálogo de Meta (opcional): activa el carrito de WhatsApp
const INFORMACION = String(NEGOCIO.informacion || "").trim();
let TIEMPO_BASE = String(NEGOCIO.tiempoEntrega || "30 a 40 minutos").trim();
let tiempoEntrega = TIEMPO_BASE;

const MIN = 60 * 1000;
const T = {
  rafaga: Number(env.ESPERA_RAFAGA_MS) || 2500, // espera para juntar mensajes seguidos del mismo cliente
  cambios: (Number(NEGOCIO.minutosParaCambios) || 10) * MIN,
  esperaPersona: (Number(NEGOCIO.minutosEsperaPersona) || 5) * MIN,
  alertaPedido: (Number(NEGOCIO.minutosAlertaPedido) || 45) * MIN,
  liberarPersona: 30 * MIN, // sin mensajes de nadie en este tiempo, el bot retoma
  recordarConfirmacion: 10 * MIN,
  reinicio: 3 * 60 * MIN, // conversación nueva tras 3 horas sin escribir
  limpieza: 12 * 60 * MIN,
};
const ahora = () => Date.now() + (globalThis.__desfaseTiempo || 0);

// Pedir el tipo con botones ("una salchi" → Sencilla / Lomo / Chorizo)
const PT = NEGOCIO.preguntarTipo || {};
const TIPOS = (PT.productos || []).filter((id) => PRODUCTOS[id]).slice(0, 3);
const PALABRAS_TIPO = (PT.palabras || []).map((w) => String(w).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")).filter(Boolean);
const PREGUNTA_TIPO = String(PT.pregunta || "¿Cuál quieres?").trim();
// Mensajes cortos (menu.js → mensajesCortos: true): la gente lee la notificación sin abrir el chat
const CORTO = NEGOCIO.mensajesCortos === true;
// Primer mensaje: el cliente debe saber desde el inicio que habla con un bot (menu.js → avisoBot para cambiar el texto)
const AVISO_BOT = String(NEGOCIO.avisoBot || `Soy el bot de ${MARCA} 🤖.`).trim();
// Botones y listas desplegables en el flujo (tipo, "¿algo más?", bebidas, sabores, menú). Apagado por defecto:
// el bot habla en texto corrido y los botones quedan solo para el pago y la confirmación (menu.js → botonesEnFlujo)
const BOTONES_FLUJO = NEGOCIO.botonesEnFlujo === true;
const SALSAS_EN_MENU = SALSAS.mostrarEnMenu !== false;
const SALSAS_EN_RESUMEN = SALSAS.mostrarEnResumen !== false;

// ======================= UTILIDADES =======================
const norm = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/️/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const pesos = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("es-CO");
const cortar = (s, n) => Array.from(String(s || "")).slice(0, n).join("");
const minutosDesde = (ts) => Math.max(0, Math.round((ahora() - ts) / MIN));
const unir = (...partes) => partes.flat().filter(Boolean).join("\n\n");
const minutosMaximosEntrega = () => {
  const nums = String(tiempoEntrega).match(/\d+/g);
  return nums ? Number(nums[nums.length - 1]) : 40;
};

// ======================= PRODUCTOS =======================
const IDS = Object.keys(PRODUCTOS);
// Productos que no se ofrecen al público: ocultos (ya no se venden) o "solo caja" (ej. el café de la mañana).
// Para la página y el bot cuentan como agotados; la caja usa agotadoEnCaja.
const oculto = (id) => PRODUCTOS[id]?.oculto === true;
const soloCaja = (id) => PRODUCTOS[id]?.soloCaja === true;
class Agotados extends Set {
  has(id) {
    return super.has(id) || oculto(id) || soloCaja(id);
  }
}
const agotados = new Agotados();
const agotadoReal = (id) => Set.prototype.has.call(agotados, id); // "se acabó" de verdad (a mano o por inventario)
const agotadoEnCaja = (id) => agotadoReal(id) || oculto(id);

// ---------- Productos editados desde /admin (nuevos, precios, solo caja, ocultos) ----------
// Se guardan en estado.json y mandan sobre menu.js. Nunca se borran del todo (los pedidos viejos los nombran): se ocultan.
let productosEditados = {}; // id → { nuevo, nombre, precio, tipo, categoria, descripcion, soloCaja, oculto, llevaSalsas, conAdiciones }
const ADICIONES_BASE = [...(PRODUCTOS.salchipapa_sencilla?.adiciones || IDS.filter((id) => PRODUCTOS[id].esAdicion))];
const CAT_BEBIDAS = IDS.map((id) => PRODUCTOS[id].categoria).find((c) => norm(c).includes("bebida")) || "🥤 Bebidas";
function aplicarProductos() {
  for (const [id, e] of Object.entries(productosEditados)) {
    if (!PRODUCTOS[id]) {
      if (!e.nuevo) continue; // era de menu.js y ya no está
      PRODUCTOS[id] = { alias: [] };
      IDS.push(id);
      OPCIONES_MENU[id] = [];
    }
    const p = PRODUCTOS[id];
    if (e.nombre) { p.nombre = e.nombre; p.corto = e.nombre; }
    if (e.precio) p.precio = e.precio;
    if (e.descripcion !== undefined) p.descripcion = e.descripcion;
    p.soloCaja = e.soloCaja === true;
    p.oculto = e.oculto === true;
    if (e.nuevo) {
      p.categoria = e.tipo === "bebida" ? CAT_BEBIDAS : e.categoria || "🍽️ Otros";
      p.alias = [norm(e.nombre)];
      p.llevaSalsas = e.tipo !== "bebida" && e.llevaSalsas === true;
      p.adiciones = e.tipo !== "bebida" && e.conAdiciones ? ADICIONES_BASE : [];
      p.enLista = false;
    }
  }
}
const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "producto";
function verProductos() {
  return IDS.map((id) => {
    const p = PRODUCTOS[id];
    return {
      id,
      nombre: p.nombre,
      precio: Number(p.precio) || 0,
      categoria: p.categoria || "",
      tipo: esAdicion(id) ? "adicion" : esBebida(id) ? "bebida" : "comida",
      descripcion: p.descripcion || "",
      sabores: saboresDe(id),
      soloCaja: soloCaja(id),
      oculto: oculto(id),
      nuevo: productosEditados[id]?.nuevo === true,
      llevaSalsas: llevaSalsas(id),
      conAdiciones: adicionesDe(id).length > 0,
    };
  });
}
// Guarda un producto nuevo (sin id) o cambia uno. Devuelve { error } o { ok, id }.
function guardarProducto(b) {
  const id = b?.id ? String(b.id) : "";
  if (id && !PRODUCTOS[id]) return { error: "No encontré ese producto." };
  const nombre = cortar(String(b?.nombre ?? (id ? PRODUCTOS[id].nombre : "")).replace(/\s+/g, " ").trim(), 40);
  if (nombre.length < 2) return { error: "Escribe el nombre del producto." };
  const precio = Math.round(Number(String(b?.precio ?? (id ? PRODUCTOS[id].precio : "")).replace(/[^\d]/g, "")));
  if (!precio || precio < 100 || precio > 1000000) return { error: "Escribe el precio (ej. 2500)." };
  const otro = IDS.find((x) => x !== id && !oculto(x) && norm(PRODUCTOS[x].nombre) === norm(nombre));
  if (otro) return { error: `Ya hay un producto que se llama ${PRODUCTOS[otro].nombre}.` };
  const descripcion = cortar(String(b?.descripcion ?? "").replace(/\s+/g, " ").trim(), 120);
  const e = { ...(productosEditados[id] || {}), nombre, precio, descripcion, soloCaja: b?.soloCaja === true, oculto: b?.oculto === true };
  let nuevoId = id;
  if (!id || e.nuevo) {
    e.nuevo = true;
    e.tipo = b?.tipo === "bebida" ? "bebida" : "comida";
    e.categoria = cortar(String(b?.categoria || "").replace(/\s+/g, " ").trim(), 30);
    e.llevaSalsas = b?.llevaSalsas === true;
    e.conAdiciones = b?.conAdiciones === true;
  }
  if (!id) {
    nuevoId = slug(nombre);
    while (PRODUCTOS[nuevoId]) nuevoId += "_2";
    const lista = String(b?.sabores || "").split(",").map((x) => cortar(x.replace(/\s+/g, " ").trim(), 30)).filter(Boolean);
    if (lista.length) sabores[nuevoId] = [...new Set(lista)].slice(0, 20);
  }
  productosEditados[nuevoId] = e;
  aplicarProductos();
  recalcularOpciones();
  guardarEstado();
  return { ok: true, id: nuevoId };
}
const esBebida = (id) => norm(PRODUCTOS[id]?.categoria).includes("bebida");
// Adiciones (menu.js → esAdicion): no se venden solas, van encima de los productos que las nombran en "adiciones"
const esAdicion = (id) => PRODUCTOS[id]?.esAdicion === true;
const adicionesDe = (id) => (PRODUCTOS[id]?.adiciones || []).filter((a) => PRODUCTOS[a] && esAdicion(a));

// ======================= INVENTARIO Y SABORES (dinámico) =======================
// Desde la pantalla de cocina (📦 Inventario) se escribe lo que HAY: sabores de cada producto y cuántas unidades.
// Cada venta (página, caja o WhatsApp) descuenta sola; al llegar a 0 deja de ofrecerse en todas partes
// (la página, la caja y el bot), y avisa al equipo cuando quedan pocas.
// Lo que no se cuenta (ej. las papas) solo se marca "Hay / Se acabó".
const INV = NEGOCIO.inventario || {};
let AVISAR_QUEDAN = Math.max(0, Number(INV.avisarCuandoQuedan ?? 3));
const OPCIONES_MENU = Object.fromEntries(IDS.map((id) => [id, [...(PRODUCTOS[id].opciones || [])]])); // lo de menu.js
let sabores = {}; // id → todos los sabores que se manejan (si se editaron en la pantalla)
let inventario = {}; // "id" o "id|sabor" → unidades que quedan (solo lo que se cuenta)
const saboresAgotados = new Set(); // "id|sabor" marcados "se acabó" a mano
const agotadosAuto = new Set(); // productos agotados porque se acabaron todos sus sabores o su conteo llegó a 0
const claveInv = (id, sabor) => (sabor ? `${id}|${sabor}` : id);
const saboresDe = (id) => sabores[id] || OPCIONES_MENU[id] || [];
const nombreInv = (id, sabor) => `${PRODUCTOS[id]?.corto || PRODUCTOS[id]?.nombre || id}${sabor ? ` ${sabor}` : ""}`;
const saborDisponible = (id, sabor) => {
  const k = claveInv(id, sabor);
  return !saboresAgotados.has(k) && !(k in inventario && inventario[k] <= 0);
};
// Lo que se ofrece (PRODUCTOS[id].opciones) = solo los sabores que hay. Todo el bot y la página leen de ahí.
function recalcularOpciones() {
  for (const id of IDS) {
    const todos = saboresDe(id);
    PRODUCTOS[id].opciones = todos.filter((x) => saborDisponible(id, x));
    const sinNada = (todos.length > 0 && !PRODUCTOS[id].opciones.length) || (id in inventario && inventario[id] <= 0);
    if (sinNada && !agotadoReal(id)) {
      agotados.add(id);
      agotadosAuto.add(id);
    } else if (!sinNada && agotadosAuto.has(id)) {
      agotados.delete(id);
      agotadosAuto.delete(id);
    }
  }
}
// signo +1 = vender (descuenta), −1 = devolver (pedido cancelado o cambiado)
function moverInventario(items, signo) {
  const avisos = [];
  for (const i of items || []) {
    const pares = [[i.id, saboresDe(i.id).includes(i.nota) ? i.nota : "", Number(i.cantidad) || 0]];
    for (const a of i.adiciones || []) pares.push([a.id, "", (Number(a.cantidad) || 0) * (Number(i.cantidad) || 0)]);
    for (const [id, sabor, n] of pares) {
      const k = claveInv(id, sabor);
      if (!(k in inventario) || !n) continue;
      const antes = inventario[k];
      inventario[k] = Math.max(0, antes - signo * n);
      if (signo > 0 && antes > 0 && inventario[k] === 0) avisos.push(`🚫 Se acabó ${nombreInv(id, sabor)}: ya no se ofrece. Cuando llegue más, súmalo en 📦 Inventario.`);
      else if (signo > 0 && antes > AVISAR_QUEDAN && inventario[k] <= AVISAR_QUEDAN) avisos.push(`⚠️ Quedan ${inventario[k]} de ${nombreInv(id, sabor)}.`);
    }
  }
  recalcularOpciones();
  if (avisos.length) avisarEquipo(avisos.join("\n")).catch(() => {});
}
function venderInventario(pedido) {
  if (!pedido || pedido.inv) return;
  moverInventario(pedido.items, 1);
  pedido.inv = true;
}
function devolverInventario(pedido) {
  if (!pedido?.inv) return;
  moverInventario(pedido.items, -1);
  pedido.inv = false;
}
function datosInventario() {
  return IDS.filter((id) => !oculto(id)).map((id) => ({
    id,
    nombre: PRODUCTOS[id].nombre,
    tipo: esAdicion(id) ? "adicion" : esBebida(id) ? "bebida" : "comida",
    soloCaja: soloCaja(id),
    agotado: agotadoReal(id) && !agotadosAuto.has(id), // "se acabó" puesto a mano
    disponible: !agotadoReal(id),
    cantidad: id in inventario ? inventario[id] : null,
    sabores: saboresDe(id).map((x) => ({ nombre: x, agotado: saboresAgotados.has(claveInv(id, x)), cantidad: claveInv(id, x) in inventario ? inventario[claveInv(id, x)] : null })),
  }));
}
function cambiarInventario(b) {
  const id = String(b?.id || "");
  if (!PRODUCTOS[id]) return "No encontré ese producto.";
  const sabor = String(b?.sabor || "").replace(/\s+/g, " ").trim().slice(0, 30);
  const k = claveInv(id, sabor);
  const n = Math.floor(Number(b?.n));
  switch (b?.accion) {
    case "agotar":
      if (sabor) saboresAgotados.add(k);
      else agotados.add(id), agotadosAuto.delete(id);
      break;
    case "hay":
      if (sabor) saboresAgotados.delete(k);
      else agotados.delete(id), agotadosAuto.delete(id);
      if (k in inventario && inventario[k] <= 0) delete inventario[k]; // dicen que hay: deja de contarse hasta que escriban cuántas
      break;
    case "fijar": // "hay 12"; vacío = no contar
      if (b?.n === null || b?.n === "" || !Number.isFinite(n)) delete inventario[k];
      else inventario[k] = Math.max(0, Math.min(9999, n));
      if (inventario[k] > 0) sabor ? saboresAgotados.delete(k) : (agotados.delete(id), agotadosAuto.delete(id));
      break;
    case "sumar":
      if (!Number.isFinite(n)) return "Cantidad inválida.";
      if (!n) return "";
      inventario[k] = Math.max(0, Math.min(9999, (inventario[k] || 0) + n));
      if (n > 0) sabor ? saboresAgotados.delete(k) : (agotados.delete(id), agotadosAuto.delete(id));
      break;
    case "agregarSabor": {
      if (!sabor) return "Escribe el sabor.";
      const lista = saboresDe(id);
      if (lista.some((x) => norm(x) === norm(sabor))) return `${sabor} ya está.`;
      if (lista.length >= 20) return "Máximo 20 sabores por producto.";
      sabores[id] = [...lista, sabor];
      break;
    }
    case "quitarSabor":
      sabores[id] = saboresDe(id).filter((x) => x !== sabor);
      delete inventario[k];
      saboresAgotados.delete(k);
      break;
    default:
      return "Acción desconocida.";
  }
  recalcularOpciones();
  guardarEstado();
  return "";
}
// Salsas por producto: todo lo que no sea bebida ni adición, salvo que menu.js diga llevaSalsas: false
const llevaSalsas = (id) => Boolean(SALSAS.incluidas?.length) && !esBebida(id) && !esAdicion(id) && PRODUCTOS[id]?.llevaSalsas !== false;
const etiquetaAdicion = (a) => String(PRODUCTOS[a].etiqueta || PRODUCTOS[a].nombre).trim();
// "papa, chorizo, lomo o pollo $4.000 · salchicha $3.000 · queso $1.000"
function textoPreciosAdiciones(ids) {
  const porPrecio = new Map();
  for (const a of ids.filter((x) => !agotados.has(x))) porPrecio.set(PRODUCTOS[a].precio, [...(porPrecio.get(PRODUCTOS[a].precio) || []), etiquetaAdicion(a)]);
  return [...porPrecio]
    .sort((x, y) => y[0] - x[0])
    .map(([precio, n]) => `${n.length > 1 ? n.slice(0, -1).join(", ") + " o " + n.at(-1) : n[0]} ${pesos(precio)}`)
    .join(" · ");
}
// Una línea por grupo de productos que comparten las mismas adiciones
function lineasAdiciones() {
  const grupos = new Map();
  for (const id of IDS) {
    const ads = adicionesDe(id);
    if (!ads.length || esAdicion(id)) continue;
    const k = ads.join(",");
    grupos.set(k, [...(grupos.get(k) || []), id]);
  }
  return [...grupos].map(([k, ids]) => {
    const cats = [...new Set(ids.map((id) => PRODUCTOS[id].categoria))];
    const para =
      cats.length === 1 && IDS.filter((x) => PRODUCTOS[x].categoria === cats[0] && !esAdicion(x)).length === ids.length && ids.length > 1
        ? `a las ${minuscula(String(cats[0]).replace(/\p{Extended_Pictographic}/gu, "").trim())}`
        : `${ids.length === 1 ? "al" : "a"} ${ids.map((id) => minuscula(PRODUCTOS[id].corto || PRODUCTOS[id].nombre)).join(", ")}`;
    const ads = k.split(",");
    return ads.length === 1 ? `➕ ${mayuscula(para)} solo se le adiciona ${etiquetaAdicion(ads[0])} (${pesos(PRODUCTOS[ads[0]].precio)})` : `➕ Adiciones ${para}: ${textoPreciosAdiciones(ads)}`;
  });
}

function buscarProducto(texto) {
  const t = norm(texto);
  if (!t) return null;
  let mejor = null;
  let largo = 0;
  for (const [id, p] of Object.entries(PRODUCTOS)) {
    if (p.oculto) continue;
    for (const candidato of [id.replace(/_/g, " "), p.nombre, p.corto, ...(p.alias || [])]) {
      const n = norm(candidato);
      if (n && (t === n || t.includes(n)) && n.length > largo) {
        mejor = id;
        largo = n.length;
      }
    }
  }
  return mejor;
}

function validarProductos(lista) {
  const mapa = new Map();
  const quitados = new Set();
  for (const p of lista || []) {
    const id = p?.id;
    const cantidad = Math.round(Number(p?.cantidad));
    if (!PRODUCTOS[id] || !(cantidad > 0)) continue;
    if (agotados.has(id)) {
      quitados.add(PRODUCTOS[id].nombre);
      continue;
    }
    const nota = String(p.nota || "").trim();
    const clave = `${id}|${norm(nota)}`;
    const previo = mapa.get(clave);
    if (!previo) mapa.set(clave, { id, cantidad, nota, vistas: new Set([cantidad]) });
    else if (!previo.vistas.has(cantidad)) {
      // "2 pasteles y otros 3" en líneas distintas: se suman. Una línea repetida idéntica (error del modelo): se ignora.
      previo.cantidad += cantidad;
      previo.vistas.add(cantidad);
    }
  }
  return { carrito: [...mapa.values()].map(({ id, cantidad, nota }) => ({ id, cantidad, nota })), quitados: [...quitados] };
}

const nombreItem = (i) => `${PRODUCTOS[i.id].nombre}${i.nota ? ` (${i.nota})` : ""}`;
const listaCarrito = (carrito) => carrito.map((i) => `${i.cantidad}x ${nombreItem(i)}`).join(", ");
const unidades = (carrito) => carrito.reduce((s, i) => s + i.cantidad, 0);

// Red de seguridad: si el cliente nombró una bebida y el modelo se la dejó por fuera, el código la agrega
// (el modelo solo interpreta; lo que se pidió lo garantiza el código). No aplica si la niega ("sin gaseosa").
function bebidaOlvidada(texto, lista) {
  const t = norm(texto);
  if (!t) return null;
  const NUM = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };
  if ((lista || []).some((p) => esBebida(p?.id))) return null; // ya hay una bebida: el modelo la entendió (evita confundir "coca grande")
  let mejor = null;
  for (const id of IDS) {
    if (!esBebida(id) || agotados.has(id)) continue;
    const p = PRODUCTOS[id];
    for (const cand of [p.nombre, p.corto, ...(p.alias || [])]) {
      const n = norm(cand);
      if (!n || n.length < 4) continue;
      const i = t.indexOf(n);
      if (i < 0 || (mejor && n.length <= mejor.largo)) continue;
      const antes = t.slice(Math.max(0, i - 25), i);
      if (/\b(sin|no quiero|no)\s+(\w+\s+){0,2}$/.test(antes) || /\b(quita|quitar|quitale|cancela)\b/.test(antes)) continue;
      const m = antes.match(/(\d+|un|una|uno|dos|tres|cuatro|cinco|seis)\s+(?:de\s+|la\s+|las\s+)?$/);
      const cantidad = m ? (/^\d+$/.test(m[1]) ? Number(m[1]) : NUM[m[1]]) : 1;
      const nota = (p.opciones || []).find((o) => t.includes(norm(o))) || "";
      mejor = { id, cantidad: cantidad > 0 && cantidad <= 20 ? cantidad : 1, nota, largo: n.length };
    }
  }
  return mejor ? { id: mejor.id, cantidad: mejor.cantidad, nota: mejor.nota } : null;
}

// ---------- Domicilio dinámico ----------
// Distancia en km por calles (aprox.): línea recta × 1.3
function kmPorCalles(u) {
  if (!LOCAL_GPS || !u) return null;
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(u.lat - LOCAL_GPS.lat);
  const dLng = rad(u.lng - LOCAL_GPS.lng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(LOCAL_GPS.lat)) * Math.cos(rad(u.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.3;
}
// Devuelve { valor, detalle } o { fuera: true, km } si la ubicación está más lejos que la tabla
function domicilioDe(c) {
  if (c.entrega === "recoger") return { valor: 0, detalle: "" };
  if (c.domicilioManual != null) return { valor: c.domicilioManual, detalle: c.barrio || "" };
  if (POR_DISTANCIA && c.ubicacion) {
    const km = kmPorCalles(c.ubicacion);
    const tramo = TABLA_DISTANCIA.find((t) => km <= t.hastaKm);
    if (!tramo) return { fuera: true, km };
    return { valor: tramo.valor, detalle: `${km.toFixed(1).replace(".", ",")} km` };
  }
  const b = barrioCubierto(c);
  if (b && TARIFAS.get(b) != null) return { valor: TARIFAS.get(b), detalle: b };
  return { valor: COSTO_DOMICILIO, detalle: b || "" };
}

function calcular(c, carrito = c.carrito) {
  const subtotal = carrito.reduce((s, i) => s + PRODUCTOS[i.id].precio * i.cantidad, 0);
  const d = domicilioDe(c);
  const domicilio = d.fuera ? 0 : d.valor;
  return { subtotal, domicilio, total: subtotal + domicilio, detalleDomicilio: d.detalle || "" };
}

function textoTarifas() {
  if (POR_DISTANCIA) return `según la distancia (desde ${pesos(TABLA_DISTANCIA[0].valor)})`;
  const valores = [...TARIFAS.values()].filter((v) => v != null);
  if (!valores.length) return COSTO_DOMICILIO ? pesos(COSTO_DOMICILIO) : "";
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  return min === max ? (min ? pesos(min) : "gratis") : `desde ${pesos(min)} según el barrio`;
}

// Menú: lo principal (productos y combos) con detalle; bebidas y salsas en una línea al final.
// Los sabores no se listan aquí: el bot los pregunta cuando el cliente pide ese producto.
// Marcas como "Coca-Cola" (con otra mayúscula en la primera palabra) se dejan como están
const minuscula = (s) => (/^\S+\p{Lu}/u.test(s.split(/\s/)[0] || "") ? s : s.charAt(0).toLowerCase() + s.slice(1));
// Plural simple en español, solo para la primera palabra (agua→aguas, salchipapa→salchipapas, té→tés)
function formaPlural(palabra) {
  const t = String(palabra || "");
  if (!t) return t;
  if (/[aeiouáéíóú]$/i.test(t)) return t + "s";
  if (/z$/i.test(t)) return t.slice(0, -1) + "ces";
  return t + "es";
}
// "1 agua, 2 aguas" / "1 salchipapa de lomo, 2 salchipapas de lomo": para que el cliente sepa qué está contando
function ejemploCantidad(p) {
  const partes = String(p.corto || p.nombre).split(/\s+/);
  const resto = partes.slice(1).join(" ");
  const singular = minuscula([partes[0], resto].filter(Boolean).join(" "));
  const plural = minuscula([formaPlural(partes[0]), resto].filter(Boolean).join(" "));
  return `1 ${singular}, 2 ${plural}...`;
}
// Pluraliza también lo que sigue al nombre, SOLO para las salchipapas (que es donde se sabe que
// "sencilla" es un adjetivo que concuerda). En lo demás ("Jugo Hit", "Gaseosa personal") no se toca,
// para no pluralizar por error una marca o un tamaño.
function formaPluralFrase(resto) {
  if (!resto) return resto;
  const palabras = resto.split(/\s+/);
  if (/^(de|del|con|sin)$/i.test(palabras[0])) return resto; // "de lomo" no cambia
  const ultima = palabras.pop();
  return [...palabras, formaPlural(ultima)].join(" ");
}
const mayuscula = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
// Para las salchipapas usa la palabra corta que ya usas en el chat ("salchi"), si está configurada
function palabraBase(p, id) {
  if (TIPOS.includes(id) && PT.palabras?.length) {
    const cortas = PT.palabras.map(String).filter((w) => !/s$/i.test(w));
    if (cortas.length) return cortas.reduce((a, b) => (b.length < a.length ? b : a));
  }
  return String(p.corto || p.nombre).split(/\s+/)[0];
}
// Texto del botón: "1 Salchi de lomo", "2 Salchis de lomo"... (máximo 20 letras, que es lo que deja WhatsApp)
function tituloCantidadBoton(p, id, n) {
  const partes = String(p.corto || p.nombre).split(/\s+/);
  const resto = TIPOS.includes(id) ? (n === 1 ? partes.slice(1).join(" ") : formaPluralFrase(partes.slice(1).join(" "))) : partes.slice(1).join(" ");
  const base = palabraBase(p, id);
  const baseForma = n === 1 ? base : formaPlural(base);
  return cortar(`${n} ${[mayuscula(baseForma), resto].filter(Boolean).join(" ")}`, 20);
}
const esCategoria = (cat, palabra) => norm(cat).includes(palabra);

function menuTexto() {
  const grupos = new Map();
  for (const id of IDS) {
    const cat = PRODUCTOS[id].categoria;
    grupos.set(cat, [...(grupos.get(cat) || []), id]);
  }
  const principales = [];
  const alFinal = [];
  let salsaExtra = null;
  for (const [cat, ids] of grupos) {
    const disponibles = ids.filter((id) => !agotados.has(id));
    if (esCategoria(cat, "bebida")) {
      if (disponibles.length) {
        const desde = Math.min(...disponibles.map((id) => PRODUCTOS[id].precio));
        alFinal.push(
          CORTO ? `🥤 Bebidas desde ${pesos(desde)}${RESUMEN_BEBIDAS_MENU ? ` (${minuscula(RESUMEN_BEBIDAS_MENU)})` : ""}` : `🥤 Bebidas: ${disponibles.map((id) => minuscula(PRODUCTOS[id].corto || PRODUCTOS[id].nombre)).join(", ")} (desde ${pesos(desde)})`
        );
      }
      continue;
    }
    if (ids.every(esAdicion)) continue; // van en las líneas de adiciones
    if (esCategoria(cat, "salsa")) {
      if (disponibles.length) salsaExtra = Math.min(...disponibles.map((id) => PRODUCTOS[id].precio));
      continue;
    }
    const emojiCat = (String(cat).match(/\p{Extended_Pictographic}/u) || [""])[0];
    const vineta = CORTO && emojiCat ? emojiCat : "•";
    const lineas = ids.map((id) => {
      const p = PRODUCTOS[id];
      const nombre = p.corto || p.nombre;
      if (agotados.has(id)) return `${vineta} ${nombre}: agotado hoy 😔`;
      return `${vineta} ${nombre} — ${pesos(p.precio)}${p.descripcion ? `\n   _${p.descripcion}_` : ""}`;
    });
    principales.push(CORTO ? lineas.join("\n") : `*${cat}*\n${lineas.join("\n")}`);
  }
  alFinal.unshift(...lineasAdiciones());
  if (SALSAS.incluidas?.length && SALSAS_EN_MENU) {
    const sal = SALSAS.incluidas.map(minuscula);
    alFinal.push(`🌶️ Incluye ${sal.length <= 2 ? sal.join(" o ") : sal.slice(0, -1).join(", ") + " y " + sal.at(-1)}${salsaExtra != null ? ` (porción extra ${pesos(salsaExtra)})` : ""}`);
  }
  // Mensajes cortos: el menú queda solo con productos y bebidas; domicilio y pago se ven al armar el pedido
  if (!CORTO) {
    if (textoTarifas()) alFinal.push(`🛵 Domicilio: ${textoTarifas()}`);
    alFinal.push(NEQUI ? "💜 Pagas por Nequi o en efectivo" : "💵 Pago en efectivo al recibir");
    if (PEDIDO_MINIMO) alFinal.push(`Pedido mínimo para domicilio: ${pesos(PEDIDO_MINIMO)}`);
  }
  return unir(principales.join("\n\n"), alFinal.join("\n"));
}

// Menú en renglones sin viñetas ni emojis: un producto por línea y las bebidas aparte, en negrita
function menuRenglones() {
  const platos = IDS.filter((id) => !agotados.has(id) && !esBebida(id) && !esAdicion(id) && !esCategoria(PRODUCTOS[id].categoria, "salsa")).map(
    (id) => `${PRODUCTOS[id].corto || PRODUCTOS[id].nombre} — ${pesos(PRODUCTOS[id].precio)}`
  );
  const bebidas = IDS.filter((id) => esBebida(id) && !agotados.has(id));
  const tomar = bebidas.length ? `*Para tomar:* ${minuscula(nombresBebidas())}, desde ${pesos(Math.min(...bebidas.map((id) => PRODUCTOS[id].precio)))}` : "";
  return unir(platos.join("\n"), lineasAdiciones().join("\n"), tomar);
}

// ======================= HORARIO =======================
// Horario POR DÍA (0 = domingo … 6 = sábado): { abre, cierra } en minutos desde medianoche, o null = cerrado.
// Lo inicial sale de menu.js (horaAbre, horaCierra, diasCerrado); desde ⚙️ Ajustes se cambia día por día.
// Si cierra es menor que abre, cierra pasada la medianoche (ej. 6 p. m. a 2 a. m.).
function aMinutos(v) {
  const m = String(v ?? "").trim().match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!m || Number(m[1]) > 24 || Number(m[2] || 0) > 59) return null;
  return (Number(m[1]) * 60 + Number(m[2] || 0)) % 1440;
}
const NOMBRES_DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const ORDEN_SEMANA = [1, 2, 3, 4, 5, 6, 0]; // se muestra de lunes a domingo
const sinTilde = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
function horarioDeMenu() {
  const a = aMinutos(NEGOCIO.horaAbre);
  const c = aMinutos(NEGOCIO.horaCierra);
  const cerrados = new Set((NEGOCIO.diasCerrado || []).map((d) => NOMBRES_DIAS.findIndex((n) => sinTilde(n) === sinTilde(d))).filter((i) => i >= 0));
  return NOMBRES_DIAS.map((_, i) => (cerrados.has(i) ? null : a == null || c == null || a === c ? { abre: 0, cierra: 0, todoElDia: true } : { abre: a, cierra: c }));
}
let HORARIO = horarioDeMenu();
let cerradoManual = false;
// Lo que se les dice a los clientes cuando se cierra a mano ("Se fue la luz"). Lo escribe el equipo.
let motivoCierre = "";
let abiertoHasta = 0; // abierto a mano fuera del horario hasta esta hora (ms); 0 = no
const limpiarMotivo = (t) => String(t || "").replace(/\s+/g, " ").trim().slice(0, 200);

function diaBogota() {
  const d = new Intl.DateTimeFormat("en-US", { timeZone: "America/Bogota", weekday: "short" }).format(new Date(ahora()));
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(d);
}
function minutosBogota() {
  const partes = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Bogota",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ahora()));
  const valor = (tipo) => Number(partes.find((p) => p.type === tipo)?.value || 0);
  return valor("hour") * 60 + valor("minute");
}
const pasaMedianoche = (h) => h && !h.todoElDia && h.cierra <= h.abre;
function dentroDeHorario() {
  const d = diaBogota();
  const m = minutosBogota();
  const hoy = HORARIO[d];
  const ayer = HORARIO[(d + 6) % 7];
  if (hoy?.todoElDia) return true;
  if (hoy && (pasaMedianoche(hoy) ? m >= hoy.abre : m >= hoy.abre && m < hoy.cierra)) return true;
  return Boolean(pasaMedianoche(ayer) && m < ayer.cierra); // la noche de ayer sigue abierta
}
const siempreAbierto = () => HORARIO.every((h) => h?.todoElDia);
const abiertoExtra = () => !dentroDeHorario() && ahora() < abiertoHasta;
const abierto = () => !cerradoManual && (dentroDeHorario() || ahora() < abiertoHasta);
function fmtHora(min) {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "a. m." : "p. m."}`;
}
const fmtHorasDia = (h) => (!h ? "cerrado" : h.todoElDia ? "abierto todo el día" : `de ${fmtHora(h.abre)} a ${fmtHora(h.cierra)}`);
// "Lunes a sábado de 10 a. m. a 11 p. m. · Domingo cerrado" (junta los días seguidos con el mismo horario)
function textoHorario() {
  if (siempreAbierto()) return "Abierto todos los días";
  const grupos = [];
  for (const d of ORDEN_SEMANA) {
    const txt = fmtHorasDia(HORARIO[d]);
    const ult = grupos.at(-1);
    if (ult && ult.txt === txt) ult.dias.push(d);
    else grupos.push({ txt, dias: [d] });
  }
  if (grupos.length === 1) return `Todos los días ${grupos[0].txt}`;
  return grupos
    .map((g) => {
      const dias = g.dias.length === 1 ? NOMBRES_DIAS[g.dias[0]] : g.dias.length === 2 ? `${NOMBRES_DIAS[g.dias[0]]} y ${NOMBRES_DIAS[g.dias[1]]}` : `${NOMBRES_DIAS[g.dias[0]]} a ${NOMBRES_DIAS[g.dias.at(-1)]}`;
      return mayuscula(`${dias} ${g.txt}`);
    })
    .join(" · ");
}
// "hoy a las 6 p. m." / "mañana a las 10 a. m." / "el lunes a las 10 a. m."
function proximaApertura() {
  const d = diaBogota();
  const m = minutosBogota();
  for (let k = 0; k <= 7; k++) {
    const h = HORARIO[(d + k) % 7];
    if (!h || h.todoElDia) { if (h && k > 0) return k === 1 ? "mañana" : `el ${NOMBRES_DIAS[(d + k) % 7]}`; continue; }
    if (k === 0 && h.abre <= m) continue;
    const cuando = k === 0 ? "hoy" : k === 1 ? "mañana" : `el ${NOMBRES_DIAS[(d + k) % 7]}`;
    return `${cuando} a las ${fmtHora(h.abre)}`;
  }
  return "";
}
function mensajeCerrado() {
  if (cerradoManual) {
    if (motivoCierre) return `Por ahora no estamos recibiendo pedidos 😔 ${/[.!?…)]$/u.test(motivoCierre) || /\p{Extended_Pictographic}$/u.test(motivoCierre) ? motivoCierre : motivoCierre + "."} ¡Gracias por escribirnos! Vuelve a intentarlo más tarde.`;
    return "Por ahora no estamos recibiendo pedidos 😔 ¡Gracias por escribirnos! Vuelve a intentarlo más tarde.";
  }
  const vuelta = proximaApertura();
  const inicio = HORARIO[diaBogota()] ? "Ahora estamos cerrados 😴" : `Hoy ${NOMBRES_DIAS[diaBogota()]} descansamos 😴`;
  const punto = (t) => (t.endsWith(".") ? t : t + ".");
  return `${inicio}${vuelta ? ` Abrimos ${punto(vuelta)}` : ""} Nuestro horario: ${punto(textoHorario())} ¡Te esperamos!`;
}

// ======================= CLIENTES (memoria) =======================
// Vive en la memoria del servidor y se copia a disco cada pocos segundos (ver GUARDADO EN DISCO).
const clientes = new Map();
const porCodigo = new Map();
let contador = 0;

function obtenerCliente(num, nombrePerfil) {
  let c = clientes.get(num);
  if (!c) {
    c = {
      num,
      nombre: "",
      historial: [],
      carrito: [],
      entrega: "domicilio",
      barrio: "",
      barrioAceptado: "",
      domicilioManual: null,
      direccion: "",
      ubicacion: null,
      pago: "",
      pagaCon: null,
      salsas: "",
      notas: "",
      preguntoPago: false,
      ofrecioBebida: false,
      pidioUbicacion: false,
      menuEnviado: 0,
      desdeLista: null,
      estado: "armando", // armando | esperando_confirmacion | confirmado
      resumenEnviado: 0,
      recordoConfirmacion: false,
      pedido: null,
      pedidoAnterior: null,
      humano: null,
      fallos: 0,
      paso: "",
      pasoVeces: 0,
      avisoCerrado: 0,
      ultimaActividad: ahora(),
      codigo: null,
      ultimoCodigoPedido: null,
    };
    clientes.set(num, c);
  }
  if (nombrePerfil && !c.nombre) c.nombre = String(nombrePerfil).trim();
  return c;
}

function codigoDe(c) {
  if (!c.codigo) {
    c.codigo = ++contador;
    porCodigo.set(c.codigo, c.num);
  }
  return c.codigo;
}
function codigoParaPedidoNuevo(c) {
  if (c.codigo && c.codigo !== c.ultimoCodigoPedido) {
    c.ultimoCodigoPedido = c.codigo;
    return c.codigo;
  }
  c.codigo = ++contador;
  porCodigo.set(c.codigo, c.num);
  c.ultimoCodigoPedido = c.codigo;
  return c.codigo;
}
const clientePorCodigo = (n) => clientes.get(porCodigo.get(Number(n)));

function recordar(c, role, content) {
  if (!content) return;
  c.historial.push({ role, content: cortar(content, 1500) });
  while (c.historial.length > 14) c.historial.shift();
  if (role === "assistant") c.ecos = [...(c.ecos || []), { k: suave(content), ts: ahora() }].slice(-6);
}
// ¿La respuesta del modelo repite algo que el bot acaba de mandar? (el modelo a veces copia el historial)
function esEco(c, texto) {
  const k = suave(texto);
  if (k.length < 25) return false;
  return (c.ecos || []).some((e) => ahora() - e.ts < 3 * MIN && (e.k.includes(k) || k.includes(e.k)));
}

function guardarPedidoPrevio(c) {
  c.pedidoAnterior = c.pedido;
  c.pedidosPrevios = [c.pedido, ...(c.pedidosPrevios || []).filter((p) => p !== c.pedido)].slice(0, 5);
}
// Empezar un pedido nuevo (el anterior sigue su curso en cocina y se puede manejar con su número)
function empezarPedidoNuevo(c) {
  if (c.pedido) guardarPedidoPrevio(c);
  Object.assign(c, {
    carrito: [],
    entrega: "domicilio",
    pago: "",
    pagaCon: null,
    salsas: "",
    notas: "",
    preguntoPago: false,
    ofrecioBebida: false,
    ofrecioCompartir: false,
    memeCambio: false,
    memesPedido: 0,
    turnoUltimoMeme: 0,
    reaccionPositivaMeme: false,
    turnosCliente: 0,
    cantidadPendiente: null,
    productoPendiente: null,
    pidioTelefono: false,
    pidioUbicacion: false,
    estado: "armando",
    recordoConfirmacion: false,
    ultimoResumenHash: "",
    pedido: null,
    fallos: 0,
    paso: "",
    pasoVeces: 0,
    ronda: (c.ronda || 0) + 1,
  });
}
function reiniciarSiHaceFalta(c) {
  const t = ahora();
  const inactivo = t - c.ultimaActividad > T.reinicio;
  const terminado = c.pedido && ["entregado", "cancelado"].includes(c.pedido.estado);
  const viejo = c.pedido && t - c.pedido.ts > T.reinicio;
  if (!inactivo && !terminado && !viejo) return;
  if (c.pedido) guardarPedidoPrevio(c);
  c.ronda = (c.ronda || 0) + 1;
  Object.assign(c, {
    historial: [],
    carrito: [],
    entrega: "domicilio",
    pago: "",
    pagaCon: null,
    salsas: "",
    notas: "",
    preguntoPago: false,
    ofrecioBebida: false,
    ofrecioCompartir: false,
    memeCambio: false,
    memesPedido: 0,
    turnoUltimoMeme: 0,
    reaccionPositivaMeme: false,
    turnosCliente: 0,
    cantidadPendiente: null,
    productoPendiente: null,
    vecesPago: 0,
    pidioTelefono: false,
    pidioUbicacion: false,
    estado: "armando",
    recordoConfirmacion: false,
    ultimoResumenHash: "",
    pedido: null,
    fallos: 0,
    paso: "",
    pasoVeces: 0,
  });
  // Se conservan nombre, barrio, dirección y ubicación: aparecen en el resumen y el cliente los puede cambiar.
}

// "Huella" del pedido para saber si el cliente cambió algo (ignora tildes, mayúsculas y signos)
const suave = (s) => norm(s).replace(/[^a-z0-9ñ ]/g, "").replace(/\s+/g, " ").trim();
const huella = (c) =>
  JSON.stringify([
    c.carrito.map((i) => [i.id, i.cantidad, suave(i.nota)]).sort(),
    c.entrega,
    suave(c.barrio),
    suave(c.direccion),
    c.ubicacion,
    c.pago,
    c.pagaCon,
    suave(c.salsas),
    suave(c.notas),
  ]);

// ======================= WHATSAPP =======================
const authMeta = () => ({ Authorization: `Bearer ${WHATSAPP_TOKEN}` });

// Botones viejos: cada pedido es una "ronda". Si el cliente toca un botón de una ronda anterior, no se mezcla con lo de ahora
const rondaDeMensaje = new Map(); // id del mensaje con botones -> ronda del cliente cuando se envió
async function enviar(to, payload) {
  if (!to) {
    console.error("No se envió: mensaje sin destinatario");
    return { ok: false };
  }
  // Teléfono → "to". Número oculto (ID "CO.123…") → "recipient"
  const destino = esTelefono(to) ? { to } : { recipient: to };
  try {
    const r = await axios.post(
      `${GRAPH}/${PHONE_ID}/messages`,
      { messaging_product: "whatsapp", recipient_type: "individual", ...destino, ...payload },
      { headers: authMeta(), timeout: 15000 }
    );
    const id = r.data?.messages?.[0]?.id;
    if (id && payload.type === "interactive" && !EQUIPO.includes(to)) {
      rondaDeMensaje.set(id, clientes.get(to)?.ronda || 0);
      if (rondaDeMensaje.size > 20000) rondaDeMensaje.delete(rondaDeMensaje.keys().next().value);
    }
    return { ok: true, id };
  } catch (e) {
    const err = e.response?.data?.error;
    console.error(`Error enviando a ${to}:`, JSON.stringify(err || e.message));
    alertaToken(err?.code);
    // Sin respuesta (timeout, red) o error interno de Meta: el mensaje pudo haber llegado igual.
    // Se marca "incierto" para no mandar un respaldo que el cliente vería repetido.
    const incierto = !e.response || e.response.status >= 500 || [1, 2, 131000].includes(Number(err?.code));
    return { ok: false, codigo: err?.code, incierto };
  }
}

// Si el token de WhatsApp venció o no tiene permisos, dejarlo MUY claro en los logs (máximo una vez cada 10 min)
let ultimaAlertaToken = 0;
function alertaToken(codigo) {
  if (![190, 131005, 10, 200].includes(Number(codigo))) return;
  if (Date.now() - ultimaAlertaToken < 10 * 60 * 1000) return;
  ultimaAlertaToken = Date.now();
  console.error(
    "\n🚨🚨🚨 EL TOKEN DE WHATSAPP NO SIRVE (venció o no tiene permisos). El bot recibe mensajes pero NO puede responder.\n" +
      "   Arreglo: genera un token nuevo (ideal: el permanente del usuario del sistema) y ponlo en Railway → Variables → WHATSAPP_TOKEN.\n"
  );
}
const enviarTexto = (to, texto) => enviar(to, { type: "text", text: { body: cortar(texto, 4000), preview_url: false } });

async function enviarBotones(to, texto, botones, respaldo = "Responde *SÍ* para confirmar, o dime qué quieres cambiar.") {
  const r = await enviar(to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: cortar(texto, 1024) },
      action: { buttons: botones.map(([id, title]) => ({ type: "reply", reply: { id, title: cortar(title, 20) } })) },
    },
  });
  if (r.ok) return r;
  // Si no se sabe si los botones llegaron, NO se manda el mismo texto otra vez (era la causa de los mensajes duplicados)
  if (r.incierto) {
    console.warn(`Botones a ${to} sin confirmación de Meta: no se reenvían en texto para no duplicar`);
    return r;
  }
  return enviarTexto(to, respaldo ? `${texto}\n\n${respaldo}` : texto);
}
const BOTONES_RESUMEN = [
  ["confirmar", "✅ Confirmar"],
  ["cambiar", "✏️ Cambiar algo"],
  ["humano", "Hablar con alguien"],
];

async function responder(c, texto) {
  recordar(c, "assistant", texto);
  return enviarTexto(c.num, texto);
}

async function marcarLeido(id) {
  const base = { messaging_product: "whatsapp", status: "read", message_id: id };
  try {
    await axios.post(`${GRAPH}/${PHONE_ID}/messages`, { ...base, typing_indicator: { type: "text" } }, { headers: authMeta(), timeout: 10000 });
  } catch {
    try {
      await axios.post(`${GRAPH}/${PHONE_ID}/messages`, base, { headers: authMeta(), timeout: 10000 });
    } catch {
      /* no es grave */
    }
  }
}

// ======================= MEMES =======================
// Las imágenes viven en la carpeta "memes" y el mismo bot las publica en https://<tu-bot>/memes/archivo.jpg
const CARPETA_MEMES = path.join(path.dirname(fileURLToPath(import.meta.url)), "memes");
let memesEnCarpeta = new Set();
try {
  memesEnCarpeta = new Set(fs.readdirSync(CARPETA_MEMES).filter((f) => /\.(jpe?g|png)$/i.test(f)));
} catch {
  /* sin carpeta de memes: no se mandan */
}
const MEMES_ACTIVOS = MEMES.activo !== false && memesEnCarpeta.size > 0;
const PROB_MEME = Math.min(1, Math.max(0, Number(env.MEMES_PROBABILIDAD ?? MEMES.probabilidad ?? 0.55)));
const PROB_POR_MOMENTO = MEMES.probabilidadPorMomento || {};
const MEMES_SIEMPRE = new Set(MEMES.siempre || []);
const MAX_MEMES_CORTA = Math.max(0, Number(MEMES.maximoConversacionCorta ?? 1));
const MAX_MEMES_LARGA = Math.max(MAX_MEMES_CORTA, Number(env.MEMES_MAXIMO ?? MEMES.maximoConversacionLarga ?? 2));
const UMBRAL_CONVERSACION_LARGA = Math.max(2, Number(MEMES.mensajesParaConversacionLarga ?? 4));
const TURNOS_ENTRE_MEMES = Math.max(1, Number(MEMES.mensajesEntreMemes ?? 3));
const MS_ENTRE_MEMES = Math.max(0, Number(MEMES.segundosEntreMemes ?? 45) * 1000);
const HORA_NOCHE = aMinutos(MEMES.horaNoche || "22:30") ?? 22 * 60 + 30;
// Dirección pública: PUBLIC_URL, o la que Railway da sola, o la que usa Meta para llamar al webhook
let urlPublica = String(env.PUBLIC_URL || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : "")).replace(/\/+$/, "");
const memeCumpleCondicion = (archivo) => {
  const regla = MEMES.condiciones?.[archivo];
  if (!regla) return true;
  const p = PRODUCTOS[regla.producto];
  if (!p) return false;
  if (regla.precioExacto != null && Number(p.precio) !== Number(regla.precioExacto)) return false;
  return true;
};
const memesDe = (momento) => (MEMES.momentos?.[momento] || []).filter((f) => memesEnCarpeta.has(f) && memeCumpleCondicion(f));
const memesFaltantes = Object.values(MEMES.momentos || {})
  .flat()
  .filter((f) => !memesEnCarpeta.has(f));

const memesVistosPorCliente = new Map();
// Manda un meme del momento (si toca). Nunca rompe el flujo: si falla, sigue como si nada.
async function enviarMeme(c, momento) {
  try {
    if (!MEMES_ACTIVOS || !urlPublica || c.humano || c.memesDesactivados) return false;
    if (c.sinMemesHasta && ahora() < c.sinMemesHasta) return false;
    const lista = memesDe(momento);
    if (!lista.length) return false;
    const prob = Math.min(1, Math.max(0, Number(PROB_POR_MOMENTO[momento] ?? PROB_MEME)));
    if (!MEMES_SIEMPRE.has(momento) && Math.random() >= prob) return false;
    if (ahora() - (c.ultimoMeme || 0) < MS_ENTRE_MEMES) return false;
    const turnos = c.turnosCliente || 0;
    const maximo = turnos >= UMBRAL_CONVERSACION_LARGA ? MAX_MEMES_LARGA : MAX_MEMES_CORTA;
    if (!MEMES_SIEMPRE.has(momento) && (c.memesPedido || 0) >= maximo) return false;
    // Un segundo meme requiere conversación larga y, además, separación o una reacción positiva.
    if ((c.memesPedido || 0) >= 1) {
      const separados = turnos - (c.turnoUltimoMeme || 0) >= TURNOS_ENTRE_MEMES;
      if (turnos < UMBRAL_CONVERSACION_LARGA || (!separados && !c.reaccionPositivaMeme)) return false;
    }
    // Memes que ya vio este cliente (se guardan aparte para recordarlos entre pedidos, aunque pasen días)
    if (!memesVistosPorCliente.has(c.num)) memesVistosPorCliente.set(c.num, []);
    c.memesVistos = memesVistosPorCliente.get(c.num);
    const nuevos = lista.filter((f) => !c.memesVistos.includes(f));
    const opciones = nuevos.length ? nuevos : lista;
    const archivo = opciones[Math.floor(Math.random() * opciones.length)];
    const r = await enviar(c.num, { type: "image", image: { link: `${urlPublica}/memes/${encodeURIComponent(archivo)}` } });
    if (r.ok) {
      recordar(c, "assistant", `[Le envié un meme (${momento}) para sacarle una sonrisa]`); // así el modelo sabe de qué habla si el cliente lo comenta
      c.ultimoMeme = ahora();
      c.turnoUltimoMeme = c.turnosCliente || 0;
      c.memesPedido = (c.memesPedido || 0) + 1;
      c.reaccionPositivaMeme = false;
      c.memesVistos.push(archivo);
      if (c.memesVistos.length > 60) c.memesVistos.shift();
      if (memesVistosPorCliente.size > 5000) memesVistosPorCliente.delete(memesVistosPorCliente.keys().next().value);
    }
    return r.ok;
  } catch {
    return false;
  }
}
// Meme primero, una pausa corta y luego el mensaje concreto: así la notificación que ve el cliente es la útil
const PAUSA_SALUDO = Number(env.PAUSA_MEME_MS ?? (Number(MEMES.pausaSaludoSegundos ?? 1.2) * 1000));
const PAUSA_PEDIDO = Number(env.PAUSA_MEME_MS ?? (Number(MEMES.pausaSegundos ?? 0.6) * 1000));
const esperarMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function memeAntes(c, momento, pausa = PAUSA_PEDIDO) {
  const ok = await enviarMeme(c, momento);
  if (ok && pausa > 0) await esperarMs(pausa);
  return ok;
}
const silenciarMemes = (c, minutos = 60) => {
  c.sinMemesHasta = ahora() + minutos * MIN;
};
const esDeNoche = () => {
  const m = minutosBogota();
  return m >= HORA_NOCHE || m < 5 * 60;
};

// "Anotado: ..." solo si ese mismo listado no se acaba de decir en el mensaje (evita repetir el pedido dos veces)
const eco = (pre, lista) => (pre.includes(lista) ? "" : `Anotado: ${lista} ✅\n`);
// Igual que eco, pero si ya se le dijo esa misma lista al cliente, no se repite (mensajes más cortos)
function ecoUnaVez(c, pre, lista) {
  const e = eco(pre, lista);
  if (!e) return "";
  if (CORTO && c.ecoDicho === lista) return "";
  c.ecoDicho = lista;
  return e;
}
const tituloCategoria = (cat, max) => cortar(String(cat).replace(/^[^\p{L}\p{N}]+/u, "").trim() || "Menú", max);
const CONSEJO_TODO_JUNTO = EJEMPLO_PEDIDO ? `💡 También puedes escribirme todo junto, ej: *${EJEMPLO_PEDIDO}*` : "💡 También puedes escribirme todo tu pedido en un solo mensaje";

// Lista de WhatsApp para elegir con un toque (máximo 10 productos)
async function enviarLista(c, cuerpo, boton = "🛒 Elegir producto") {
  const filas = IDS.filter((id) => PRODUCTOS[id].enLista && !agotados.has(id)).slice(0, 10);
  if (!filas.length) return { ok: false };
  const secciones = new Map();
  for (const id of filas) {
    const p = PRODUCTOS[id];
    const titulo = tituloCategoria(p.categoria, 24);
    secciones.set(titulo, [
      ...(secciones.get(titulo) || []),
      { id: `prod:${id}`, title: cortar(p.corto || p.nombre, 24), description: cortar(`${p.descripcion ? p.descripcion + " · " : ""}${pesos(p.precio)}`, 72) },
    ]);
  }
  return enviar(c.num, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: cortar(cuerpo, 4096) },
      action: { button: cortar(boton, 20), sections: [...secciones].map(([title, rows]) => ({ title, rows })) },
    },
  });
}

// Lista desplegable SOLO de bebidas (se ofrece después de elegir la comida): cada fila se anota con un toque
async function enviarListaBebidas(c, cuerpo) {
  const filas = IDS.filter((id) => esBebida(id) && !agotados.has(id)).slice(0, 9);
  if (!filas.length) return { ok: false };
  const rows = filas.map((id) => {
    const p = PRODUCTOS[id];
    const detalle = p.opciones?.length ? `${pesos(p.precio)} · ${p.opciones.join(", ")}` : pesos(p.precio);
    return { id: `prod:${id}`, title: cortar(p.corto || p.nombre, 24), description: cortar(detalle, 72) };
  });
  rows.unshift({ id: "bebida_no", title: "🙅 No, gracias", description: "Seguir sin bebida" }); // primera opción: seguir rápido
  return enviar(c.num, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: cortar(cuerpo, 1024) },
      action: { button: "🥤 Elegir bebida", sections: [{ title: "🥤 Bebidas", rows }] },
    },
  });
}

// Carrito nativo de WhatsApp (si hay catálogo de Meta): el cliente agrega varias cosas y lo envía de una vez
async function enviarCatalogo(c, intro) {
  if (!CATALOGO_WA) return { ok: false };
  const secciones = new Map();
  for (const id of IDS.filter((i) => !agotados.has(i))) {
    const titulo = tituloCategoria(PRODUCTOS[id].categoria, 24);
    secciones.set(titulo, [...(secciones.get(titulo) || []), { product_retailer_id: id }]);
  }
  return enviar(c.num, {
    type: "interactive",
    interactive: {
      type: "product_list",
      header: { type: "text", text: cortar(`Menú ${MARCA} ${EMOJI}`, 60) },
      body: { text: cortar(`${intro}\n\nAgrega al carrito todo lo que quieras 🛒 y me lo envías.`, 1024) },
      footer: { text: "O escríbeme tu pedido 😊" },
      action: { catalog_id: CATALOGO_WA, sections: [...secciones].slice(0, 10).map(([title, product_items]) => ({ title, product_items: product_items.slice(0, 30) })) },
    },
  });
}

// En el menú de WhatsApp: enlace a la página para separar (menu.js → separar.ofrecerEnWhatsApp)
function lineaSeparar() {
  if (!SEPARAR_ACTIVO || NEGOCIO.separar?.ofrecerEnWhatsApp === false || !urlPublica || !LOCAL) return "";
  return `\n\n🏃 ¿Vienes al local? Sepáralo aquí y lo encuentras calientico, sin hacer fila: ${urlPublica}/`;
}
async function enviarMenu(c, intro = "¡Claro! Este es nuestro menú 😋") {
  // 1) Con catálogo de Meta: carrito nativo (varias cosas a la vez, con fotos)
  const cat = await enviarCatalogo(c, intro);
  if (cat.ok) {
    recordar(c, "assistant", `${intro}\n[Se envió el catálogo con carrito]`);
    c.menuEnviado = ahora();
    return cat;
  }
  // 2) Texto en renglones: saludo, un producto por línea, bebidas en negrita y la pregunta (sin lista desplegable)
  if (!BOTONES_FLUJO) {
    const cierre = CORTO ? "¿Qué se te antoja? 😊" : `¿Qué se te antoja? Escríbeme tu pedido, ej: *${EJEMPLO_PEDIDO || "2 salchipapas y 1 gaseosa"}* 😊`;
    const cuerpo = `${intro}${/tenemos/i.test(intro) ? "" : " Hoy tenemos:"}\n${menuRenglones()}${lineaSeparar()}\n\n${cierre}`;
    recordar(c, "assistant", cuerpo);
    const r = await enviarTexto(c.num, cuerpo);
    if (r.ok) c.menuEnviado = ahora();
    return r;
  }
  // 3) Foto del menú (opcional) + carta en texto con lista para elegir
  if (IMAGEN_MENU) await enviar(c.num, { type: "image", image: { link: IMAGEN_MENU, caption: cortar(intro, 1000) } });
  const cuerpo = CORTO
    ? `${IMAGEN_MENU ? "" : intro + "\n\n"}${menuTexto()}${lineaSeparar()}\n\n¿Cuál te provoca?`
    : `${IMAGEN_MENU ? "" : intro + "\n\n"}${menuTexto()}${lineaSeparar()}\n\n${CONSEJO_TODO_JUNTO}\n\n¿Qué se te antoja? Escríbeme o elige aquí`;
  recordar(c, "assistant", cuerpo);
  let r = await enviarLista(c, cuerpo);
  if (!r.ok) r = await enviarTexto(c.num, cuerpo);
  if (r.ok) c.menuEnviado = ahora(); // solo cuenta como "ya lo vio" si de verdad le llegó
  return r;
}

// Después de elegir algo de la lista: "¿Algo más?" con la lista otra vez, hasta que diga "listo"
async function preguntarAlgoMas(c, pre = "") {
  const principales = c.carrito.filter((i) => !esBebida(i.id));
  if (!c.ofrecioCompartir && principales.length === 1 && principales[0].cantidad === 1) {
    c.ofrecioCompartir = true;
    await memeAntes(c, "compartir");
  }
  const texto = `${pre}${ecoUnaVez(c, pre, listaCarrito(c.carrito))}¿Algo más? 😊`;
  c.paso = "mas";
  c.pasoVeces = 0;
  if (!BOTONES_FLUJO) {
    const hayBebida = IDS.some((id) => esBebida(id) && !agotados.has(id)) && !c.carrito.some((i) => esBebida(i.id));
    const textoLibre = `${texto.replace(/¿Algo más\? 😊$/, "")}¿Algo más? 😊${hayBebida ? " ¿Una bebida?" : ""} Si ya está, dime *eso es todo*`;
    recordar(c, "assistant", textoLibre);
    return responder(c, textoLibre);
  }
  recordar(c, "assistant", texto);
  // Botones directos: [Eso es todo] [Otra salchi] [Bebida]. Sin tipos/bebidas configurados: [Agregar algo]
  const hayTipos = TIPOS.some((id) => !agotados.has(id));
  const hayBebidas = IDS.some((id) => esBebida(id) && !agotados.has(id));
  const botones = [["mas_fin", "✅ Eso es todo"]];
  if (hayTipos) botones.push(["mas_otra", cortar(String(PT.botonOtra || "➕ Otra"), 20)]);
  if (hayBebidas) botones.push(["mas_bebida", "🥤 Bebida"]);
  if (botones.length < 3 && !(hayTipos && hayBebidas)) botones.push(["mas_agregar", "➕ Agregar algo"]);
  return enviarBotones(c.num, texto, botones.slice(0, 3), "Escríbeme qué más quieres, o dime *no, gracias* y seguimos 😊");
}

// Oferta de bebida: lista con "No, gracias" de primera y el texto diciendo qué hay
const RESUMEN_BEBIDAS = String(NEGOCIO.resumenBebidas || "").trim();
function nombresBebidas() {
  if (RESUMEN_BEBIDAS) return RESUMEN_BEBIDAS;
  const n = IDS.filter((id) => esBebida(id) && !agotados.has(id)).map((id) => minuscula(PRODUCTOS[id].corto || PRODUCTOS[id].nombre));
  return n.length <= 1 ? n.join("") : `${n.slice(0, -1).join(", ")} o ${n.at(-1)}`;
}
async function ofrecerBebida(c, pre = "") {
  c.ofrecioBebida = true;
  c.paso = "bebida";
  c.pasoVeces = 0;
  const texto = CORTO ? `${pre}¿Algo de tomar? 🥤 ${nombresBebidas()}` : `${pre}¿Le agregamos algo de tomar? 🥤 Tenemos ${nombresBebidas()}.\nSi no, dime *no, gracias* y seguimos 😊`;
  if (!BOTONES_FLUJO) return pregunta(c, "bebida", CORTO ? `${pre}¿Algo de tomar? 🥤 ${nombresBebidas()}. Si no, dime *no, gracias* 😊` : texto);
  recordar(c, "assistant", texto);
  const r = await enviarListaBebidas(c, texto);
  if (r.ok) return r;
  return pregunta(c, "bebida", `${pre}¿Le agregamos algo de tomar? 🥤 Tenemos ${nombresBebidas()}. Si no, dime *no, gracias* 😊`);
}

// ---------- Avisos al equipo (con reintento si WhatsApp no los entrega) ----------
const avisosEnviados = new Map(); // id del mensaje -> { a, texto }
const pendientesEquipo = [];

async function avisarA(a, texto, botones = null) {
  let r;
  if (botones?.length) {
    // Con botones para cocina (máximo 3). Si el texto es muy largo, va el texto y luego los botones
    if (Array.from(texto).length <= 1000) r = await enviarBotones(a, texto, botones, "");
    else {
      r = await enviarTexto(a, texto);
      if (r.ok) await enviarBotones(a, "👆 ¿Qué hacemos?", botones, "");
    }
  } else r = await enviarTexto(a, texto);
  if (r.ok) {
    if (r.id) {
      avisosEnviados.set(r.id, { a, texto, botones });
      if (avisosEnviados.size > 500) avisosEnviados.delete(avisosEnviados.keys().next().value);
    }
    return true;
  }
  pendientesEquipo.push({ a, texto, botones });
  console.error(`⚠️ El aviso a ${a} no salió. Ese celular debe escribirle algo al bot (ej: /ayuda) para volver a recibir avisos.`);
  return false;
}
async function avisarEquipo(texto, destinos = EQUIPO, botones = null) {
  if (!destinos.length) {
    console.warn("⚠️ Falta MI_NUMERO_COCINA: nadie está recibiendo los avisos.");
    return false;
  }
  let alguno = false;
  for (const a of destinos) alguno = (await avisarA(a, texto, botones)) || alguno;
  return alguno;
}
function manejarEstadoEntrega(st) {
  if (st?.status !== "failed") return;
  console.error(`Mensaje a ${st.recipient_id || st.recipient_user_id} no entregado:`, JSON.stringify(st.errors?.[0] || {}));
  const info = avisosEnviados.get(st.id);
  if (info) {
    avisosEnviados.delete(st.id);
    pendientesEquipo.push(info);
    console.error(`⚠️ Un aviso para ${info.a} no llegó (probablemente pasaron 24 h sin que ese celular le escribiera al bot). Se reenviará cuando escriba.`);
  }
}
async function reenviarPendientes(a) {
  const mios = pendientesEquipo.filter((p) => p.a === a);
  if (!mios.length) return;
  for (let i = pendientesEquipo.length - 1; i >= 0; i--) if (pendientesEquipo[i].a === a) pendientesEquipo.splice(i, 1);
  await enviarTexto(a, `📥 Tenías ${mios.length} aviso(s) que no te habían llegado:`);
  for (const p of mios) await avisarA(a, p.texto, p.botones);
}

// ---------- Audio y archivos ----------
async function transcribirAudio(audioId) {
  try {
    const info = await axios.get(`${GRAPH}/${audioId}`, { headers: authMeta() });
    const audio = await axios.get(info.data.url, { headers: authMeta(), responseType: "arraybuffer" });
    const form = new FormData();
    form.append("file", Buffer.from(audio.data), { filename: "audio.ogg", contentType: "audio/ogg" });
    form.append("model", "whisper-large-v3-turbo");
    form.append("language", "es");
    const r = await axios.post("https://api.groq.com/openai/v1/audio/transcriptions", form, {
      headers: { ...form.getHeaders(), Authorization: `Bearer ${GROQ_API_KEY}` },
      timeout: 30000,
    });
    return String(r.data?.text || "").trim();
  } catch (e) {
    console.error("Error transcribiendo audio:", JSON.stringify(e.response?.data || e.message));
    return "";
  }
}

async function reenviarArchivo(media, tipo, caption, destinos) {
  try {
    const info = await axios.get(`${GRAPH}/${media.id}`, { headers: authMeta() });
    const archivo = await axios.get(info.data.url, { headers: authMeta(), responseType: "arraybuffer" });
    const mime = info.data.mime_type || media.mime_type || "application/octet-stream";
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", mime);
    form.append("file", Buffer.from(archivo.data), {
      filename: media.filename || (tipo === "image" ? "imagen.jpg" : "archivo"),
      contentType: mime,
    });
    const subida = await axios.post(`${GRAPH}/${PHONE_ID}/media`, form, { headers: { ...form.getHeaders(), ...authMeta() } });
    const cuerpo =
      tipo === "image"
        ? { type: "image", image: { id: subida.data.id, caption: cortar(caption, 1000) } }
        : { type: "document", document: { id: subida.data.id, caption: cortar(caption, 1000), filename: media.filename || "archivo" } };
    for (const a of destinos) await enviar(a, cuerpo);
  } catch (e) {
    console.error("No se pudo reenviar el archivo:", JSON.stringify(e.response?.data || e.message));
    await avisarEquipo(`${caption}\n(No pude reenviarte el archivo; pídeselo al cliente.)`, destinos);
  }
}

// ======================= CEREBRO (Groq) =======================
const INTENCIONES = ["saludo", "pedido", "pregunta", "confirmar", "cancelar", "estado_pedido", "queja", "hablar_humano", "agradecimiento", "otro"];

const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "intencion", "productos", "falta_aclarar", "entrega", "barrio", "direccion", "nombre",
    "pago", "paga_con", "salsas", "notas", "mostrar_menu", "frustrado", "necesita_humano", "respuesta",
  ],
  properties: {
    intencion: { type: "string", enum: INTENCIONES },
    productos: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "cantidad", "nota"],
        properties: { id: { type: "string", enum: IDS }, cantidad: { type: "integer" }, nota: { type: "string" } },
      },
    },
    falta_aclarar: { type: "boolean" },
    entrega: { type: "string", enum: ["", "domicilio", "recoger"] },
    barrio: { type: "string" },
    direccion: { type: "string" },
    nombre: { type: "string" },
    pago: { type: "string", enum: ["", "efectivo", "nequi"] },
    paga_con: { type: ["integer", "null"] },
    salsas: { type: "string" },
    notas: { type: "string" },
    mostrar_menu: { type: "boolean" },
    frustrado: { type: "boolean" },
    necesita_humano: { type: "boolean" },
    respuesta: { type: "string" },
  },
};

const HAY_DOMICILIOS = NEGOCIO.domicilios !== false;
function infoNegocio() {
  const l = [];
  if (!HAY_DOMICILIOS) {
    // Sin domicilios: que la IA nunca diga que sí hay
    l.push(`NO HACEMOS DOMICILIOS por ahora (ni a ningún barrio, ni con costo extra). Solo para RECOGER en el local: ${LOCAL || "el local"}.`);
    l.push(`Por WhatsApp no se toman pedidos: se separan en la página ${urlPublica || ""} y se recogen sin hacer fila.`);
    l.push("Se paga al recoger, en efectivo o transferencia (Bre-B).");
    if (!siempreAbierto()) l.push(`Horario: ${textoHorario()}${textoHorario().endsWith(".") ? "" : "."}`);
    if (SALSAS.incluidas?.length) l.push(`Salsas incluidas gratis: ${SALSAS.incluidas.join(", ")}.`);
    if (INFORMACION) l.push(INFORMACION);
    return l.join("\n");
  }
  l.push(BARRIOS.length ? `Domicilios a: ${BARRIOS.join(", ")}.` : "Hacemos domicilios.");
  l.push(`Tiempo de entrega aproximado: ${tiempoEntrega}.`);
  if (POR_DISTANCIA) l.push(`El domicilio se cobra según la distancia (desde ${pesos(TABLA_DISTANCIA[0].valor)}); el valor exacto sale en el resumen.`);
  else if ([...TARIFAS.values()].some((v) => v != null)) {
    l.push(`Costo del domicilio por barrio: ${[...TARIFAS].map(([b, v]) => `${b} ${v != null ? (v ? pesos(v) : "gratis") : "por confirmar"}`).join(", ")}.`);
  } else if (COSTO_DOMICILIO) l.push(`Costo del domicilio: ${pesos(COSTO_DOMICILIO)}.`);
  if (PEDIDO_MINIMO) l.push(`Pedido mínimo para domicilio: ${pesos(PEDIDO_MINIMO)}.`);
  l.push(NEQUI ? "Formas de pago: efectivo al recibir o Nequi." : "Forma de pago: efectivo al recibir.");
  if (LOCAL) l.push(`También se puede recoger en el local: ${LOCAL}.`);
  else l.push("Solo domicilios (no hay para recoger).");
  if (!siempreAbierto()) l.push(`Horario: ${textoHorario()}${textoHorario().endsWith(".") ? "" : "."}`);
  if (SALSAS.incluidas?.length) l.push(`Salsas incluidas gratis: ${SALSAS.incluidas.join(", ")}.`);
  if (INFORMACION) l.push(INFORMACION);
  return l.join("\n");
}

function promptSistema() {
  const productos = Object.entries(PRODUCTOS)
    .filter(([id]) => !oculto(id))
    .map(([id, p]) => {
      let linea = `- ${id}: ${p.nombre} (${pesos(p.precio)})`;
      if (p.opciones?.length) linea += ` | opciones: ${p.opciones.join(", ")}`;
      if (p.detalle) linea += ` | ${p.detalle}`;
      if (esAdicion(id)) {
        const para = IDS.filter((x) => adicionesDe(x).includes(id)).map((x) => PRODUCTOS[x].nombre);
        linea += ` | ADICIÓN: no se vende sola${para.length ? `; solo va con: ${para.join(", ")}` : ""}`;
      } else if (adicionesDe(id).length) linea += ` | se le puede adicionar: ${adicionesDe(id).map(etiquetaAdicion).join(", ")}`;
      if (soloCaja(id)) linea += " | SOLO SE VENDE EN EL LOCAL: no lo ofrezcas por WhatsApp";
      else if (agotados.has(id)) linea += " | AGOTADO HOY: no lo ofrezcas";
      return linea;
    })
    .join("\n");
  return `Eres el asistente de pedidos por WhatsApp de ${MARCA}: ${DESCRIPCION_NEGOCIO}.
Tu meta: que el cliente pida fácil y rápido y se sienta bien atendido.
Tono: amiguero, cálido y cercano, colombiano neutro, sin jerga paisa. Frases cortas (máximo 2 líneas) y máximo 1 emoji.
Los clientes escriben con errores, abreviaturas o por nota de voz mal transcrita: interpreta con sentido común (diminutivos como "una salchipapita" = una salchipapa; barrios mal escritos; "una coca" = una Coca-Cola).
Risas y reacciones ("jajaja", "jeje", "xd", "qué caja", "qué risa", "qué chistoso", "qué bacano", "qué chimba", "me morí", "😂") NO son un pedido ni una queja: son el cliente divirtiéndose. Responde corto y con buen humor (intencion = "otro") y retoma lo que falta del pedido. "Caja" y "qué caja" en Colombia significa algo muy gracioso.
${MEMES_ACTIVOS ? `Este negocio manda memes graciosos (imágenes) en momentos del pedido. Si el cliente comenta de risa o de los memes ("jaja qué risa ese meme", "qué memes tan buenos"), responde con humor y en una línea (ej: "Jaja qué bueno que te sacó una sonrisa 😄") y sigue con lo que falta del pedido. Nunca digas que no sabes de qué memes habla ni que eres un bot que no los manda.\n` : ""}
PRODUCTOS (usa SOLO estos id):
${productos}
Reglas de productos:
${REGLAS_PRODUCTOS ? REGLAS_PRODUCTOS + "\n" : ""}- Si no dice la cantidad, pregúntala (falta_aclarar = true).
- Si el producto tiene opciones, pon la elegida en "nota" (ej: "Coca-Cola"). Varias opciones del mismo producto = una línea por opción (2 de Coca-Cola y 1 de manzana = dos líneas).
- "nota" también sirve para indicaciones de ese producto (ej: "bien doraditas"). Si no hay, "".
- NUNCA repitas un producto en la lista: cada producto (con su nota) va UNA sola vez con la cantidad TOTAL (si tenía 5 de un producto y no las cambia, siguen siendo 5).
- Si dice "una, y otra" o "me da una y me da una" sin repetir el producto, son DOS del último producto nombrado (cantidad 2, en UNA sola línea). Nunca ignores un producto que el cliente nombró (bebidas incluidas): si dudas de algo, anota lo claro y pregunta solo por lo dudoso.
- Si pide algo que no vendemos, dilo con amabilidad y ofrece lo que hay.
- En Colombia "una gaseosa de 2000" o "una de tres mil" habla del PRECIO, no del tamaño: ofrécele la opción más parecida diciendo su precio de la lista (ej: "¿Te sirve la gaseosa personal de $3.500?") y pon falta_aclarar = true.

INFORMACIÓN DEL NEGOCIO (es lo único que sabes; no inventes nada más):
${infoNegocio()}

CAMPOS DEL JSON:
- intencion: "saludo" | "pedido" (pide o cambia productos, o da barrio, dirección, nombre, salsas o forma de pago) | "pregunta" | "confirmar" (acepta el resumen) | "cancelar" (ya no quiere el pedido) | "estado_pedido" (pregunta por un pedido ya confirmado: "¿ya viene?", "¿cuánto falta?") | "queja" (problema con un pedido ya hecho o entregado: demora excesiva, llegó frío, incompleto, equivocado, cobro mal; o molestia con el servicio) | "hablar_humano" (pide de forma clara hablar con una persona; OJO: "háblalo", "háblame", "qué hubo", "quiubo", "oe", "bien o qué" son SALUDOS colombianos, intencion = "saludo") | "agradecimiento" | "otro".
- productos: el pedido COMPLETO como debe quedar (lo del carrito actual + los cambios del cliente). Si en este mensaje no habla de productos, devuelve [].
- falta_aclarar: true solo si tu respuesta pregunta algo sobre los productos (cuál, cuántos o qué sabor).
- entrega: "recoger" si dice que pasa a recoger; "domicilio" si lo pide a domicilio; si no lo dice, "".
- barrio, direccion, nombre: lo que el cliente diga en ESTE mensaje; si no lo dice, "". La dirección es calle o carrera, número, casa o apto y referencias, sin el barrio.
- pago: "efectivo" o "nequi" si lo dice; si no, "". "Transferencia", "transfiero", "consignación", "Bre-B", "llave" o "neki" = "nequi".
- paga_con: con cuánto paga en efectivo, en pesos ("con 50", "billete de 50" = 50000; "exacto" = 0). Si no lo dice, null.
- salsas: qué salsas incluidas quiere, si lo dice (ej: "ají picante", "sin ají"); si no, "".
- notas: indicaciones generales del pedido (ej: "llamar al llegar", "timbre dañado"); si no, "".
- mostrar_menu: true si pide el menú, el catálogo, la carta, qué hay o precios.
- frustrado: true si se nota molesto, repite lo mismo, dice que no le entiendes o usa groserías.
- necesita_humano: true si pregunta algo que NO está en la información del negocio (ingredientes, alergias, facturas, pedidos para eventos, trabajo, proveedores, etc.).
- respuesta: texto corto para el cliente (saludar, responder, aclarar). Si saluda o charla ("¿cómo estás?"), responde en UNA frase corta y cálida. En saludos, charla y preguntas generales NO termines preguntando qué quiere pedir: el sistema agrega esa pregunta y el menú.
REGLAS DE LA RESPUESTA: nunca confirmes pedidos ni digas que va en camino; nunca digas totales ni sumes precios (eso lo hace el sistema); si mencionas el precio de UN producto, usa exactamente el de la lista; para mostrar todos los precios usa mostrar_menu; nunca inventes datos. Cuando el pedido avanza, la respuesta puede ser muy corta: el sistema pregunta dirección y pago, y arma el resumen.`;
}

function estadoParaModelo(c) {
  const l = [];
  l.push(`Carrito actual: ${c.carrito.length ? listaCarrito(c.carrito) : "vacío"}`);
  l.push(
    `Entrega: ${c.entrega} | Barrio: ${c.barrio || "sin dato"} | Dirección: ${
      c.direccion || (c.ubicacion ? "envió ubicación GPS" : "sin dato")
    } | Pago: ${c.pago || "sin dato"} | Salsas: ${c.salsas || "sin dato"}`
  );
  if (c.nombre) l.push(`Nombre del cliente: ${c.nombre}`);
  if (c.estado === "esperando_confirmacion") l.push("El cliente tiene un RESUMEN pendiente de confirmar.");
  if (c.pedido) l.push(`Pedido ya confirmado #${c.pedido.codigo}: ${c.pedido.lista} (${estadoLegible(c.pedido)}, hace ${minutosDesde(c.pedido.ts)} min).`);
  else if (c.pedidoAnterior) l.push(`Pedido anterior #${c.pedidoAnterior.codigo}: ${c.pedidoAnterior.lista} (${estadoLegible(c.pedidoAnterior)}).`);
  l.push(`Agotados hoy: ${[...agotados].map((id) => PRODUCTOS[id].nombre).join(", ") || "ninguno"}.`);
  return "ESTADO ACTUAL (lo maneja el sistema):\n" + l.join("\n");
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function leerRespuesta(o) {
  const texto = (v) => (typeof v === "string" ? v.trim() : "");
  let pagaCon = o?.paga_con;
  pagaCon = pagaCon === null || pagaCon === undefined || pagaCon === "" ? null : Number(pagaCon);
  if (!Number.isFinite(pagaCon)) pagaCon = null;
  return {
    intencion: INTENCIONES.includes(o?.intencion) ? o.intencion : "otro",
    productos: Array.isArray(o?.productos) ? o.productos : [],
    falta_aclarar: o?.falta_aclarar === true,
    entrega: ["domicilio", "recoger"].includes(o?.entrega) ? o.entrega : "",
    barrio: texto(o?.barrio),
    direccion: texto(o?.direccion),
    nombre: texto(o?.nombre),
    pago: ["efectivo", "nequi"].includes(o?.pago) ? o.pago : "",
    paga_con: pagaCon,
    salsas: texto(o?.salsas),
    notas: texto(o?.notas),
    mostrar_menu: o?.mostrar_menu === true,
    frustrado: o?.frustrado === true,
    necesita_humano: o?.necesita_humano === true,
    respuesta: texto(o?.respuesta),
  };
}

async function interpretar(c) {
  const mensajes = [
    { role: "system", content: promptSistema() },
    { role: "system", content: estadoParaModelo(c) },
    ...c.historial.slice(-12),
  ];
  const formatos = [
    { type: "json_schema", json_schema: { name: "respuesta_cruji", strict: true, schema: ESQUEMA } },
    { type: "json_object" },
    { type: "json_object" },
  ];
  let ultimoError;
  for (let intento = 0; intento < formatos.length; intento++) {
    const body = { model: GROQ_MODEL, temperature: 0.2, messages: mensajes, response_format: formatos[intento] };
    if (GROQ_MODEL.startsWith("openai/gpt-oss")) body.reasoning_effort = "low";
    try {
      const r = await axios.post("https://api.groq.com/openai/v1/chat/completions", body, {
        headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
        timeout: 30000,
      });
      const contenido = String(r.data?.choices?.[0]?.message?.content || "").replace(/```json|```/g, "").trim();
      const objeto = contenido.match(/\{[\s\S]*\}/);
      return leerRespuesta(JSON.parse(objeto ? objeto[0] : contenido));
    } catch (e) {
      ultimoError = e;
      const status = e.response?.status;
      console.error(`Cerebro intento ${intento + 1} falló:`, JSON.stringify(e.response?.data || e.message));
      if (status === 429) {
        const espera = Math.min(Number(e.response?.headers?.["retry-after"]) * 1000 || 3000, 8000);
        await esperar(espera);
        continue;
      }
      // El modelo escribió bien pero sin el formato: se aprovecha su respuesta
      const generado = e.response?.data?.error?.failed_generation;
      if (typeof generado === "string" && generado.trim()) {
        const bloque = generado.match(/\{[\s\S]*\}/);
        if (bloque) {
          try {
            return leerRespuesta(JSON.parse(bloque[0]));
          } catch {
            /* sigue */
          }
        }
        const limpio = generado.replace(/["}\s]+$/, "").replace(/^["{\s]+/, "").trim();
        if (limpio) return leerRespuesta({ intencion: "otro", respuesta: limpio });
      }
    }
  }
  throw ultimoError;
}

// ======================= FLUJO DEL PEDIDO =======================
const PIDE_HUMANO =
  /(hablar con (alguien|una persona|un humano|un asesor|una asesora|el dueno|la duena|el encargado|la encargada)|\basesora?\b|\bhumano\b|\boperadora?\b|persona real|atencion al cliente)/;
const QUEJA_RAPIDA = /(no (me )?ha llegado|no llega|llego (frio|mal|incompleto)|me falto|reclamo|queja|me cobraron)/;
const PIDE_MENU = /(\bmenu\b|\bcatalogo\b|\bcarta\b|que (tienen|tienes|venden|vendes|hay)\b|\bprecios?\b)/;
const AFIRMACION =
  /^(si+|s|dale|listo|ok|okay|okey|oki|confirmo|confirmar|confirmado|de una|perfecto|correcto|asi es|eso|claro|va|vale|hagale|👍|✅|👌)( (por favor|porfa|gracias|senor|senora|confirmo|de una|dale))?$/;
// El cliente está quitando o reemplazando algo: ahí sí se respeta el carrito que arme el modelo
const QUITA_O_CAMBIA =
  /\b(quit\w*|saca\w*|elimin\w*|borr\w*|sin|mejor|cambi\w*|reemplaz\w*|en vez|en lugar|solo|solamente|nada mas|no quiero|ya no|olvid\w*|menos|que sea|que sean|era|eran|corrij\w*|correg\w*)\b/;
const esAfirmacion = (t) => AFIRMACION.test(norm(t).replace(/[!¡.,;]+/g, "").trim());
// "No, gracias / así está bien / eso es todo / ya con eso"... en todas sus formas
const FRASE_FIN =
  "no|nop|nel|nones|listo|ya|ya esta|ya con eso|con eso|con eso esta bien|eso|eso es todo|eso seria todo|eso no mas|eso nomas|es todo|seria todo|nada|nada mas|solo eso|asi|asi esta bien|asi esta|asi no mas|asi nomas|asi estoy bien|por ahora no|no por ahora|no mas|no quiero mas|nada por ahora|seguir|sigamos|continuar|terminar|de resto nada|lo demas esta bien";
const FIN = new RegExp(`^(${FRASE_FIN})( (${FRASE_FIN}))*$`);
const RELLENO = /\b(gracias|muchas|muy|amable|por favor|porfa|senor|senora|senorita|amigo|amiga|mijo|mija|vecino|vecina|joven|de verdad|la verdad|pues|entonces)\b/g;
const esNegacion = (t) => {
  const limpio = norm(t).replace(/[¿?¡!.,;👍🙏😊🙂]+/gu, " ").replace(RELLENO, " ").replace(/\s+/g, " ").trim();
  return limpio === "" ? /gracias/.test(norm(t)) : FIN.test(limpio);
};
// Incluye la jerga colombiana: "háblalo", "qué hubo", "oe", "bien o qué"... (son saludos, NO "quiero hablar con alguien")
const PALABRA_SALUDO =
  "hola+|holi+|ola+|buenas+|buenos dias|buen dia|buenas tardes|buenas noches|hey+|que mas|q mas|quiubo|quibo|quihubo|que hubo|q hubo|quiubole|epa|saludos|hablalo|hablame|habla pues|habla|oe+|oee+|ole|alo|que hay|que se dice|que cuenta|que cuentas|bien o que|bueno o que|que hace|que haces";
const EXTRA_SALUDO = `como (estas|esta|vas|va|amaneciste|le va|te va)|que tal|todo bien|vecino|vecina|amigo|amiga|senor|senora|joven|don|dona|muchachos|chicos|parce|parcero|parcera|mor|socio|mijo|mija|pues|ve|bro|cruji${
  MARCA ? "|" + MARCA.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ñ ]/g, "") : ""
}`;
const SALUDO = new RegExp(`^(${PALABRA_SALUDO})( (${PALABRA_SALUDO}|${EXTRA_SALUDO}))*$`);
const esSaludo = (t) => SALUDO.test(norm(t).replace(/[¿?¡!.,;👋😊🙂]+/gu, " ").replace(/\s+/g, " ").trim());
const MENU_RECIENTE = 30 * MIN;

function primerNombre(c) {
  const p = String(c.nombre || "").trim().split(/\s+/)[0] || "";
  return /^\p{L}{2,15}$/u.test(p) ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : "";
}

// Un saludo nunca se queda en "hola": lleva directo al pedido
async function saludar(c) {
  const nombre = primerNombre(c);
  const hola = `*¡Hola${nombre ? ", " + nombre : ""}!*`;
  const p = c.pedido;
  if (p && ["recibido", "en_camino"].includes(p.estado)) {
    const estado = p.estado === "en_camino" ? "ya va en camino 🛵" : `está en cocina 👩‍🍳 (lleva ${minutosDesde(p.ts)} min)`;
    return responder(c, `${hola} Tu pedido #${p.codigo} ${estado}. ¿Te ayudo con algo más?`);
  }
  if (c.estado === "esperando_confirmacion") return enviarResumen(c, `${hola} Tu pedido está listo para confirmar\n\n`);
  if (c.carrito.length) {
    const sigo = `${hola} Seguimos con tu pedido: ${listaCarrito(c.carrito)} 😊`;
    if (c.paso === "aclarar") return responder(c, `${sigo}\n${RECORDATORIO_PASO.aclarar}`);
    return siguientePaso(c, null, [sigo]);
  }
  if (!c.menuEnviado || ahora() - c.menuEnviado > MENU_RECIENTE) {
    await memeAntes(c, c.pedidoAnterior ? "cliente_que_vuelve" : "saludo", PAUSA_SALUDO); // la pausa solo si salió meme
    return enviarMenu(c, `${hola} ${AVISO_BOT} Hoy tenemos:`); // se aclara desde el primer mensaje que es un bot
  }
  return responder(c, `${hola} ¿Qué se te antoja hoy? 😊 (Si quieres ver el menú otra vez, escribe *menú*)`);
}

const FLUJO = new Set(["telefono", "tipo", "aclarar", "opcion", "mas", "minimo", "bebida", "direccion", "ubicacion", "pago", "cambio"]);
const RECORDATORIO_PASO = {
  mas: "¿Algo más? Si ya está, dime *no, gracias* y seguimos 😊",
  direccion: "Cuando puedas, me pasas la dirección 🏠",
  ubicacion: "Si puedes, me mandas tu ubicación 📍 (si no, dime y seguimos)",
  pago: "Y me cuentas cómo vas a pagar 💵",
  opcion: "Y me dices de qué sabor 😊",
  aclarar: "Y me confirmas qué productos quieres 😊",
  tipo: "Y me dices cuál quieres 😊",
  telefono: "Y si puedes, me pasas tu celular para el domiciliario 📱",
};

// ---------- "Una salchi" sin decir cuál: preguntar con botones ----------
const NUM_PALABRA = { un: 1, una: 1, uno: 1, otra: 1, otro: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
const conPalabraTipo = (n) => PALABRAS_TIPO.some((w) => new RegExp(`(^|[^a-zñ])${w}([^a-zñ]|$)`).test(n));
function pideSinTipo(texto) {
  if (!TIPOS.length) return false;
  const n = norm(texto);
  if (!conPalabraTipo(n)) return false;
  // ¿Dijo cuál? ("sencilla", "de lomo", "chorizo"...)
  return !TIPOS.some((id) => {
    const p = PRODUCTOS[id];
    return [p.nombre, p.corto, ...(p.alias || [])].some((a) => {
      const x = norm(a);
      return x && !PALABRAS_TIPO.includes(x) && n.includes(x);
    });
  });
}
function cantidadDicha(texto) {
  if (!PALABRAS_TIPO.length) return null;
  const m = norm(texto).match(new RegExp(`(\\d+|${Object.keys(NUM_PALABRA).join("|")})\\s+(?:${PALABRAS_TIPO.join("|")})(?![a-zñ])`));
  if (!m) return null;
  const v = /^\d+$/.test(m[1]) ? Number(m[1]) : NUM_PALABRA[m[1]];
  return v > 0 && v <= 50 ? v : null;
}
// Botón corto: "Salchipapa de lomo" → "Lomo $12.000" (se quita lo que todos tienen en común)
const PREFIJO_TIPO = (() => {
  const nombres = TIPOS.map((id) => String(PRODUCTOS[id].corto || PRODUCTOS[id].nombre).split(/\s+/));
  let k = 0;
  while (nombres.length > 1 && nombres.every((w) => w.length > k + 1 && norm(w[k]) === norm(nombres[0][k]))) k++;
  return k;
})();
function tituloTipo(id) {
  let w = String(PRODUCTOS[id].corto || PRODUCTOS[id].nombre).split(/\s+/).slice(PREFIJO_TIPO);
  if (w.length > 1 && /^(de|con|del)$/i.test(w[0])) w = w.slice(1);
  const t = w.join(" ");
  return cortar(`${t.charAt(0).toUpperCase() + t.slice(1)} ${pesos(PRODUCTOS[id].precio)}`, 20);
}
async function preguntarTipo(c, pre = "", cantidad = null, { conMeme = true } = {}) {
  const disponibles = TIPOS.filter((id) => !agotados.has(id));
  if (!disponibles.length) return false;
  if (c.paso === "tipo") c.pasoVeces++;
  else {
    c.paso = "tipo";
    c.pasoVeces = 1;
  }
  if (c.pasoVeces >= 3) return false; // ya se le preguntó: que la IA le explique con sus palabras
  c.cantidadPendiente = cantidad;
  if (conMeme) await memeAntes(c, "aclarar");
  if (!BOTONES_FLUJO) {
    const opciones = disponibles.map((id) => `${tituloTipo(id).replace(/ \$[\d.]+$/, "").toLowerCase()} (${pesos(PRODUCTOS[id].precio)})`);
    const lista = opciones.length > 1 ? `${opciones.slice(0, -1).join(", ")} o ${opciones.at(-1)}` : opciones[0];
    const textoLibre = `${pre}${PREGUNTA_TIPO} Tenemos ${lista} 😊`;
    recordar(c, "assistant", textoLibre);
    await enviarTexto(c.num, textoLibre);
    return true;
  }
  const texto = `${pre}${PREGUNTA_TIPO}`;
  recordar(c, "assistant", texto);
  await enviarBotones(
    c.num,
    texto,
    disponibles.map((id) => [`prod:${id}`, tituloTipo(id)]),
    `Escríbeme cuál: ${disponibles.map((id) => tituloTipo(id)).join(" / ")}`
  );
  return true;
}

function barrioCubierto(c) {
  if (!c.barrio) return null;
  if (!BARRIOS.length) return c.barrio;
  if (c.barrioAceptado && norm(c.barrio) === norm(c.barrioAceptado)) return c.barrio;
  const t = norm(c.barrio);
  return BARRIOS.find((b) => t === norm(b) || t.includes(norm(b))) || null;
}

function datosCompletos(c) {
  if (!c.carrito.length) return false;
  if (c.carrito.some((i) => PRODUCTOS[i.id].opciones?.length && !i.nota)) return false;
  if (c.entrega !== "recoger" && (!barrioCubierto(c) || (!c.direccion && !c.ubicacion) || domicilioDe(c).fuera)) return false;
  return Boolean(c.pago);
}

async function pregunta(c, paso, texto) {
  if (c.paso === paso) c.pasoVeces++;
  else {
    c.paso = paso;
    c.pasoVeces = 1;
  }
  if (c.pasoVeces >= 3) {
    return pasarAHumano(c, `El cliente no logra completar este paso del pedido: ${paso}`, {
      tipo: "pedido",
      mensaje: `Para no enredarte más, te paso ${CON_QUIEN} y te ayuda a terminar el pedido. Te escribe en unos minutos.`,
    });
  }
  return responder(c, texto);
}

// "Tu total es $22.500 (con domicilio)." para que el cliente sepa con cuánto pagar
function totalTexto(c) {
  const { domicilio, total } = calcular(c);
  return `Tu total es *${pesos(total)}*${domicilio > 0 ? ` (con domicilio de ${pesos(domicilio)})` : ""}. `;
}

function textoPago(c, total) {
  if (c.pago === "nequi") return "💜 Pago por Nequi";
  if (c.pagaCon === 0 || (c.pagaCon && c.pagaCon === total)) return "💵 Efectivo, pago exacto";
  if (c.pagaCon && c.pagaCon > total) return `💵 Efectivo: pagas con ${pesos(c.pagaCon)} (cambio ${pesos(c.pagaCon - total)})`;
  return "💵 Efectivo al recibir";
}
const textoEntrega = (c) =>
  c.entrega === "recoger"
    ? `🏪 Recoges en: ${LOCAL}`
    : `📍 ${c.barrio}${c.direccion ? " — " + c.direccion : ""}${c.ubicacion ? " (ubicación 📍 recibida)" : ""}`;

async function siguientePaso(c, r, avisos = []) {
  const pre = avisos.length ? avisos.join("\n") + "\n\n" : "";

  // "Quiero una salchi" (sin decir cuál): botones Sencilla / Lomo / Chorizo
  if (r?.falta_aclarar && c.ultimoTexto && pideSinTipo(c.ultimoTexto)) {
    const yaLleva = c.carrito.length ? eco(pre, listaCarrito(c.carrito)) : "";
    if (await preguntarTipo(c, pre + yaLleva, cantidadDicha(c.ultimoTexto))) return;
  }

  if (!c.carrito.length) {
    if (avisos.length) return enviarMenu(c, `${pre}¿Te provoca algo más? Mira lo que tenemos hoy 😊`);
    if (r?.mostrar_menu || !r?.respuesta) return enviarMenu(c, r?.respuesta || "¿Qué se te antoja? 😊");
    return pregunta(c, "productos", r.respuesta);
  }
  // Si lo único que falta es la dirección (ya dio el barrio), no hay nada que aclarar de los productos: se sigue al paso de dirección
  const soloFaltaDireccion = c.barrio && !c.direccion && !c.ubicacion && !c.carrito.some((i) => PRODUCTOS[i.id].opciones?.length && !i.nota);
  if (r?.falta_aclarar && r.respuesta && !(soloFaltaDireccion && (r.barrio || r.direccion))) {
    const llevo = eco(pre, listaCarrito(c.carrito)).replace(/^Anotado:/, "Llevo:");
    return pregunta(c, "aclarar", pre + llevo + r.respuesta);
  }

  const sinOpcion = c.carrito.find((i) => PRODUCTOS[i.id].opciones?.length && !i.nota);
  if (sinOpcion) {
    const p = PRODUCTOS[sinOpcion.id];
    const textoOpcion = `${pre}Para ${sinOpcion.cantidad}x ${p.nombre}, ¿de cuál? Tenemos: ${p.opciones.join(", ")}`;
    // Sabores con un toque (lista); si la lista no sale, queda la pregunta escrita
    if (BOTONES_FLUJO && p.opciones.length >= 2 && p.opciones.length <= 10 && c.paso !== "opcion") {
      const cuerpo = `${pre}${CORTO ? `¿De cuál?` : `Para ${sinOpcion.cantidad}x ${p.nombre}, ¿de cuál?`}`;
      const r = await enviar(c.num, {
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: cortar(cuerpo, 1024) },
          action: { button: "Elegir", sections: [{ title: cortar(p.corto || p.nombre, 24), rows: p.opciones.map((o, i) => ({ id: `op:${sinOpcion.id}:${i}`, title: cortar(o, 24) })) }] },
        },
      });
      if (r.ok) {
        c.paso = "opcion";
        c.pasoVeces = 1;
        recordar(c, "assistant", textoOpcion);
        return r;
      }
    }
    return pregunta(c, "opcion", textoOpcion);
  }

  // Venía eligiendo de la lista: ofrecer agregar otra cosa antes de seguir
  if (c.desdeLista) {
    c.desdeLista = null;
    return preguntarAlgoMas(c, pre);
  }

  const lista = listaCarrito(c.carrito);
  const { subtotal } = calcular(c);
  const domicilio = c.entrega !== "recoger";

  if (domicilio && PEDIDO_MINIMO && subtotal < PEDIDO_MINIMO) {
    return pregunta(
      c,
      "minimo",
      `${pre}Llevas: ${lista} (${pesos(subtotal)}) ✅\nEl pedido mínimo para domicilio es ${pesos(PEDIDO_MINIMO)}, te faltan ${pesos(
        PEDIDO_MINIMO - subtotal
      )}. ¿Le agregamos algo? 😊${LOCAL ? `\nTambién puedes recogerlo en ${LOCAL}.` : ""}`
    );
  }

  if (!c.ofrecioBebida) {
    c.ofrecioBebida = true;
    const bebidas = IDS.filter((id) => esBebida(id) && !agotados.has(id));
    const yaTiene = c.carrito.some((i) => esBebida(i.id) || PRODUCTOS[i.id].incluyeBebida);
    if (bebidas.length && !yaTiene) {
      await memeAntes(c, "bebida");
      return ofrecerBebida(c, `${pre}${ecoUnaVez(c, pre, lista)}`);
    }
  }

  if (domicilio) {
    if (!c.barrio) {
      const llegamos = BARRIOS.length ? `\n(Llegamos a ${BARRIOS.join(", ")})` : "";
      if (c.ubicacion) return pregunta(c, "direccion", `${pre}¿Y en qué barrio es? 🏠${llegamos}`);
      return pregunta(c, "direccion", `${pre}${ecoUnaVez(c, pre, lista)}¿A dónde te lo llevamos? Dime el barrio, la dirección y una referencia 🏠${llegamos}`);
    }
    const cubierto = barrioCubierto(c);
    if (!cubierto) return barrioNoCubierto(c);
    c.barrio = cubierto;
    const dom = domicilioDe(c);
    if (dom.fuera) return barrioNoCubierto(c, `Su ubicación está a ${dom.km.toFixed(1).replace(".", ",")} km (más lejos que la tabla de tarifas)`);
    if (!c.direccion && !c.ubicacion) {
      return pregunta(
        c,
        "direccion",
        `${pre}¡Listo, ${cubierto}! ¿Me das la dirección exacta? (calle o carrera, número, casa o apto y una referencia). También puedes mandarme tu ubicación 📍 o un link de Google Maps`
      );
    }
    // Dirección "de referencia" (sin números, ej: "la tienda de doña Mari"): pedir ubicación una vez, sin obligar
    if (!c.ubicacion && !c.pidioUbicacion && c.direccion && !/\d/.test(c.direccion)) {
      c.pidioUbicacion = true;
      return pregunta(
        c,
        "ubicacion",
        `${pre}¡Anotado! 📍 Si puedes, mándame tu ubicación (en el clip 📎 → Ubicación) para que el domiciliario llegue sin perderse. Si no puedes, no hay problema 😊`
      );
    }
  }

  // Número oculto: pedir un celular para que el domiciliario pueda llamar (una vez, sin obligar)
  if (domicilio && !esTelefono(c.num) && !c.telefono && !c.pidioTelefono) {
    c.pidioTelefono = true;
    return pregunta(c, "telefono", `${pre}¿Me regalas tu número de celular? 📱 Es solo para que el domiciliario te pueda llamar si no encuentra la dirección.`);
  }

  if (!c.pago) {
    if (!c.preguntoPago) {
      c.preguntoPago = true;
      if (NEQUI) {
        // Botones: Nequi primero (es lo que más se usa)
        c.paso = "pago";
        c.pasoVeces = 1;
        const texto = `${pre}${totalTexto(c)}¿Cómo vas a pagar?`;
        recordar(c, "assistant", texto);
        return enviarBotones(
          c.num,
          texto,
          [
            ["pago_nequi", "💜 Nequi"],
            ["pago_efectivo", "💵 Efectivo"],
          ],
          "Escríbeme *Nequi* o *efectivo* (y con cuánto pagas, para llevarte el cambio)"
        );
      }
      return pregunta(c, "pago", `${pre}${totalTexto(c)}El pago es en efectivo al recibir 💵 ¿Con cuánto pagas, para llevarte el cambio? (si es exacto, dime "exacto")`);
    }
    // No quedó claro cómo paga: con Nequi, se le vuelven a mostrar los botones (una vez más) en vez de suponer efectivo
    if (NEQUI && (c.vecesPago || 0) < 1) {
      c.vecesPago = (c.vecesPago || 0) + 1;
      c.paso = "pago";
      const texto = `${pre}¿Me confirmas cómo pagas?`;
      recordar(c, "assistant", texto);
      return enviarBotones(c.num, texto, [
        ["pago_nequi", "💜 Nequi"],
        ["pago_efectivo", "💵 Efectivo"],
      ], "Escríbeme *Nequi* o *efectivo*");
    }
    c.pago = "efectivo";
  }
  return enviarResumen(c, pre);
}

// Firma de lo que muestra el resumen: si no cambió nada, el resumen no se vuelve a mandar
const firmaResumen = (c, total) =>
  JSON.stringify([
    c.carrito.map((i) => [i.id, i.cantidad, suave(i.nota)]).sort(),
    c.entrega,
    suave(c.barrio),
    suave(c.direccion),
    c.ubicacion,
    c.pago,
    c.pagaCon,
    suave(c.salsas),
    suave(c.notas),
    total,
    c.pedido?.codigo || 0,
  ]);

async function enviarResumen(c, pre = "") {
  const { domicilio, total, detalleDomicilio } = calcular(c);
  const esCambio = Boolean(c.pedido);
  const firma = firmaResumen(c, total);
  if (c.estado === "esperando_confirmacion" && c.ultimoResumenHash === firma) {
    // Mismo pedido, mismo resumen: no se repite. Si pasó un rato, solo se recuerda con los botones.
    if (!pre && ahora() - (c.resumenEnviado || 0) < 2 * MIN) return { ok: true, repetido: true };
    c.resumenEnviado = ahora();
    return enviarBotones(c.num, `${pre}¿Te confirmo el pedido de arriba? 👆`, BOTONES_RESUMEN);
  }
  let txt = `${pre}${esCambio ? `📝 Así quedaría tu pedido #${c.pedido.codigo} con el cambio:` : "📝 Este es tu pedido:"}\n`;
  txt += c.carrito.map((i) => `• ${i.cantidad}x ${nombreItem(i)} — ${pesos(PRODUCTOS[i.id].precio * i.cantidad)}`).join("\n");
  if (domicilio) txt += `\n• Domicilio${detalleDomicilio ? ` (${detalleDomicilio})` : ""} — ${pesos(domicilio)}`;
  txt += `\n*Total: ${pesos(total)}*`;
  txt += `\n${textoEntrega(c)}`;
  txt += `\n${textoPago(c, total)}`;
  if (c.salsas || (SALSAS_EN_RESUMEN && SALSAS.porDefecto)) {
    // "sin salsas" / "sin ají" no lleva el "(incluidas)": se vería contradictorio
    const quitaSalsa = /\b(sin|no|nada)\b/.test(norm(c.salsas));
    txt += `\n🌶️ Salsas: ${c.salsas || SALSAS.porDefecto}${quitaSalsa ? "" : " (incluidas)"}`;
  }
  if (c.notas) txt += `\n📝 ${c.notas}`;
  if (!esCambio) txt += `\n⏱️ ${c.entrega === "recoger" ? "Listo en" : "Llega en"} ${tiempoEntrega} aprox.`;
  txt += `\n\n¿Lo confirmo?`;
  c.estado = "esperando_confirmacion";
  c.resumenEnviado = ahora();
  c.ultimoResumenHash = firma;
  c.recordoConfirmacion = false;
  c.paso = "resumen";
  c.pasoVeces = 0;
  recordar(c, "assistant", txt);
  if (c.pago !== "nequi" && c.pagaCon >= 100000 && c.pagaCon - total >= 50000 && !c.memeCambio) {
    c.memeCambio = true;
    await memeAntes(c, "cambio");
  }
  return enviarBotones(c.num, txt, BOTONES_RESUMEN);
}

const mapa = (u) => `https://maps.google.com/?q=${u.lat},${u.lng}`;

// Botones para cocina según cómo va el pedido (en vez de escribir /salio 7, /pagook 7...)
function botonesPedido(p) {
  if (!p) return [];
  const b = [];
  if (p.pago === "nequi" && !p.pagoVerificado && ["recibido", "en_camino"].includes(p.estado)) {
    b.push([`cmd:pagook:${p.codigo}`, "💜 Pago OK"], [`cmd:pagomal:${p.codigo}`, "❌ Pago no llegó"]);
  }
  if (p.estado === "recibido") b.push([`cmd:salio:${p.codigo}`, "🛵 Salió"]);
  else if (p.estado === "en_camino") b.push([`cmd:entregado:${p.codigo}`, "✅ Entregado"]);
  return b.slice(0, 3);
}
const enlaceCliente = (c) =>
  esTelefono(c.num)
    ? `wa.me/${c.num}`
    : c.telefono
    ? `📱 ${telLocal(c.telefono)} (número oculto en WhatsApp: respóndele por aquí con #${c.codigo} tu mensaje)`
    : `número oculto (respóndele por aquí: #${c.codigo} tu mensaje)`;
const telLocal = (num) => (num.startsWith("57") && num.length === 12 ? `${num.slice(2, 5)} ${num.slice(5, 8)} ${num.slice(8)}` : num);

// Tarjeta lista para reenviar al domiciliario
function textoDomiciliario(p, c, actualizado = false) {
  let t = `🛵 DOMICILIO #${p.codigo}${actualizado ? " (ACTUALIZADO)" : ""} — ${MARCA}\n`;
  t += esTelefono(c.num)
    ? `👤 ${c.nombre || "Cliente"} — ${telLocal(c.num)}\n💬 wa.me/${c.num}\n`
    : c.telefono
    ? `👤 ${c.nombre || "Cliente"} — 📞 ${telLocal(c.telefono)}\n`
    : `👤 ${c.nombre || "Cliente"} — sin teléfono (no lo quiso dar; si hace falta, escríbele tú con #${c.pedido?.codigo || c.codigo} texto)\n`;
  t += `📍 ${p.barrio}${p.direccion ? " — " + p.direccion : ""}\n`;
  t += p.ubicacion ? `🗺️ ${mapa(p.ubicacion)}\n` : "🗺️ Sin ubicación GPS: si no encuentras, llama al cliente\n";
  if (p.pago === "nequi") t += `💜 Pago por Nequi (${pesos(p.total)}): NO cobrar. Sal solo cuando cocina confirme el pago\n`;
  else {
    t += `💵 Cobrar: ${pesos(p.total)}`;
    if (p.pagaCon > p.total) t += ` (paga con ${pesos(p.pagaCon)} → cambio ${pesos(p.pagaCon - p.total)})`;
    t += "\n";
  }
  if (p.notas) t += `📝 ${p.notas}\n`;
  return t.trim();
}

function textoCocina(p, anterior, c) {
  const enc = anterior ? `✏️ CAMBIO EN PEDIDO #${p.codigo}` : `🔔 PEDIDO #${p.codigo} — ${MARCA}`;
  let t = `${enc}\n👤 ${c.nombre || "Cliente"} — ${enlaceCliente(c)}\n`;
  t += p.entrega === "recoger" ? "🏪 RECOGE EN EL LOCAL\n" : `📍 ${p.barrio}${p.direccion ? " — " + p.direccion : ""}\n`;
  if (p.ubicacion) t += `🗺️ ${mapa(p.ubicacion)}\n`;
  t += p.items.map((i) => `• ${i.cantidad}x ${nombreItem(i)}`).join("\n") + "\n";
  if (p.salsas) t += `🌶️ ${p.salsas}\n`;
  if (p.notas) t += `📝 ${p.notas}\n`;
  t += p.domicilio ? `Subtotal ${pesos(p.subtotal)} + domicilio ${pesos(p.domicilio)}\n` : "";
  t += `TOTAL: ${pesos(p.total)}\n`;
  if (p.pago === "nequi") t += `💜 NEQUI — ⚠️ cocina ya, pero NO despaches hasta ver la plata en tu Nequi (/pagook ${p.codigo})\n`;
  else if (p.pagaCon === 0 || p.pagaCon === p.total) t += "💵 Efectivo — pago exacto\n";
  else if (p.pagaCon > p.total) t += `💵 Efectivo — paga con ${pesos(p.pagaCon)} → llevar cambio de ${pesos(p.pagaCon - p.total)}\n`;
  else t += "💵 Efectivo — no dijo con cuánto paga (lleva cambio)\n";
  if (unidades(p.items) >= 30) t += `⚠️ Pedido grande: ${unidades(p.items)} unidades\n`;
  if (anterior) t += `\n(Antes: ${anterior.lista} — ${pesos(anterior.total)})\n`;
  t += `\nCuando salga: /salio ${p.codigo}`;
  if (p.entrega !== "recoger") t += `\n👇 El siguiente mensaje es para reenviar al domiciliario`;
  return t;
}

async function confirmarPedido(c) {
  if (!datosCompletos(c)) {
    c.estado = "armando";
    return siguientePaso(c, null);
  }
  const anterior = c.pedido && c.pedido.estado === "recibido" ? c.pedido : null;
  if (anterior && ahora() - anterior.ts > T.cambios) {
    const pedido = listaCarrito(c.carrito);
    restaurarDesdePedido(c);
    return pasarAHumano(c, `Quiere cambiar el pedido #${anterior.codigo} (que ya se está preparando) a: ${pedido}`, {
      tipo: "pedido",
      mensaje: `Tu pedido ya se está preparando 👩‍🍳 Le paso el cambio ${A_QUIEN} para ver si alcanzamos. Te confirma en unos minutos.`,
    });
  }
  const { subtotal, domicilio, total } = calcular(c);
  const codigo = anterior ? anterior.codigo : codigoParaPedidoNuevo(c);
  c.pedido = {
    codigo,
    items: c.carrito.map((i) => ({ ...i })),
    lista: listaCarrito(c.carrito),
    subtotal,
    domicilio,
    total,
    entrega: c.entrega,
    barrio: c.barrio,
    direccion: c.direccion,
    ubicacion: c.ubicacion,
    pago: c.pago,
    pagaCon: c.pagaCon,
    salsas: c.salsas || SALSAS.porDefecto || "",
    notas: c.notas,
    ts: anterior ? anterior.ts : ahora(),
    estado: "recibido",
    alertado: false,
    actualizado: ahora(),
    comprobante: anterior ? anterior.comprobante : Boolean(c.comprobantePrevio),
    pagoVerificado: anterior ? anterior.pagoVerificado && anterior.total === total : false,
    idVenta: anterior ? anterior.idVenta : undefined, // si cambió el pedido, es la misma venta
  };
  if (anterior) devolverInventario(anterior); // cambió el pedido: se devuelve lo anterior y se descuenta lo nuevo
  venderInventario(c.pedido);
  c.comprobantePrevio = false;
  c.estado = "confirmado";
  c.ultimoResumenHash = "";
  guardarEstado(); // un pedido confirmado se guarda de una vez, sin esperar al reloj
  if (!anterior) c.ronda = (c.ronda || 0) + 1; // los botones del pedido que se acaba de confirmar ya quedan "viejos"
  c.paso = "";
  c.pasoVeces = 0;
  c.fallos = 0;

  let msg;
  if (anterior) {
    msg = `¡Listo, actualicé tu pedido #${codigo}! ✅ Nuevo total: ${pesos(total)}`;
    if (c.pago === "nequi" && total !== anterior.total) msg += `\nRecuerda que por Nequi el total ahora es ${pesos(total)} 💜`;
  } else {
    msg =
      c.entrega === "recoger"
        ? `¡Confirmado! 🎉 Tu pedido #${codigo} ya está en cocina. Estará listo en ${tiempoEntrega} aprox. en ${LOCAL}. Te aviso cuando esté listo 😊`
        : CORTO
        ? `¡Confirmado! 🎉 Pedido #${codigo} en cocina. Llega en ${tiempoEntrega} aprox. 🛵`
        : `¡Confirmado! 🎉 Tu pedido #${codigo} ya está en cocina. Llega en ${tiempoEntrega} aprox. Te aviso cuando salga 🛵`;
  }
  const datosNequi =
    !anterior && c.pago === "nequi"
      ? `💜 Transfiere ${pesos(total)} al Nequi *${NEQUI}*${NEQUI_TITULAR ? ` (a nombre de ${NEQUI_TITULAR})` : ""} y mándame el pantallazo por aquí 📸`
      : "";
  // Cocina primero (no se demora por el meme), luego meme y el mensaje concreto al cliente
  await avisarEquipo(textoCocina(c.pedido, anterior, c), EQUIPO, botonesPedido(c.pedido));
  if (c.pedido.entrega !== "recoger") await avisarEquipo(textoDomiciliario(c.pedido, c, Boolean(anterior)));
  if (!anterior) await memeAntes(c, "confirmado");
  await responder(c, msg);
  if (datosNequi) await responder(c, datosNequi);
}

function restaurarDesdePedido(c) {
  const p = c.pedido;
  if (!p) return;
  Object.assign(c, {
    carrito: p.items.map((i) => ({ ...i })),
    entrega: p.entrega,
    barrio: p.barrio,
    direccion: p.direccion,
    ubicacion: p.ubicacion,
    pago: p.pago,
    pagaCon: p.pagaCon,
    salsas: p.salsas,
    notas: p.notas,
    estado: "confirmado",
  });
}

async function cancelarPorCliente(c, r) {
  if (!c.pedido) {
    if (!c.carrito.length) return responder(c, r?.respuesta || "¡Listo! 😊 Si se te antoja algo, aquí estoy.");
    Object.assign(c, { carrito: [], estado: "armando", paso: "", pasoVeces: 0, ofrecioBebida: false, ofrecioCompartir: false, preguntoPago: false, pidioUbicacion: false });
    await memeAntes(c, "cancelado");
    await responder(c, "Listo, no te tomo el pedido. Si se te antoja algo más tarde, aquí estoy 😊");
    return;
  }
  const p = c.pedido;
  if (p.estado === "recibido" && ahora() - p.ts <= T.cambios) {
    p.estado = "cancelado";
    devolverInventario(p);
    p.actualizado = ahora();
    await avisarEquipo(`❌ CANCELADO pedido #${p.codigo} (${p.lista}).\nEl cliente lo canceló: NO lo prepares.`);
    await memeAntes(c, "cancelado");
    await responder(c, `Listo, cancelé tu pedido #${p.codigo}. Si se te antoja algo más tarde, aquí estoy 😊`);
    return;
  }
  return pasarAHumano(c, `Quiere cancelar el pedido #${p.codigo}, que ya ${p.estado === "en_camino" ? "salió" : "se está preparando"}`, {
    tipo: "pedido",
    mensaje: `Tu pedido ya ${p.estado === "en_camino" ? "va en camino 🛵" : "se está preparando 👩‍🍳"} Le paso tu mensaje ${A_QUIEN} para ver qué podemos hacer. Te escribe en unos minutos.`,
  });
}

const estadoLegible = (p) =>
  ({ recibido: "en cocina", en_camino: "en camino", entregado: "entregado", cancelado: "cancelado" }[p?.estado] || p?.estado);

async function responderEstado(c) {
  const p = c.pedido;
  const min = minutosDesde(p.ts);
  if (p.estado === "en_camino") return responder(c, `¡Tu pedido #${p.codigo} ya va en camino! 🛵 Llega en unos minutos.`);
  if (p.estado === "cancelado") return responder(c, `Tu pedido #${p.codigo} fue cancelado. Si quieres, te tomo uno nuevo 😊`);
  if (min < minutosMaximosEntrega()) {
    await memeAntes(c, "en_cocina");
    return responder(c, `Tu pedido #${p.codigo} está en cocina 👩‍🍳 (lleva ${min} min). Te aviso apenas ${p.entrega === "recoger" ? "esté listo" : "salga"} 🛵`);
  }
  return pasarAHumano(c, `Pregunta por su pedido #${p.codigo}: lleva ${min} min y no ha salido`, {
    tipo: "queja",
    mensaje: `Perdón por la demora. Ya le estoy preguntando a cocina por tu pedido #${p.codigo} y te escriben ya mismo.`,
  });
}

async function barrioNoCubierto(c, porDistancia = "") {
  const b = c.barrio;
  const codigo = codigoDe(c);
  const recoger = LOCAL ? `\nSi prefieres, también puedes recogerlo en ${LOCAL}.` : "";
  return pasarAHumano(c, porDistancia || `Barrio fuera de cobertura: ${b}`, {
    tipo: "pedido",
    mensaje: porDistancia
      ? `Tu ubicación queda un poco lejos de nuestra zona 😅 pero déjame consultarlo: le paso tu pedido ${A_QUIEN} y te confirma en unos minutos si podemos llegar y cuánto sale el domicilio.${recoger}`
      : `Todavía no tenemos domicilio fijo en ${b} 😔 pero déjame consultarlo: le paso tu pedido ${A_QUIEN} y te confirma en unos minutos si podemos llegar.${recoger}`,
    extra: `Si sí llegan, escribe el valor del domicilio: /aceptar ${codigo} 4000`,
  });
}

// ======================= PASAR A UNA PERSONA =======================
// tipos: "persona" (pidió alguien), "consulta" (pregunta que el bot no sabe),
//        "queja" (problema), "pedido" (barrio, cambios fuera de tiempo, se enredó)
async function pasarAHumano(c, motivo, { tipo = "persona", mensaje, extra } = {}) {
  silenciarMemes(c, 120);
  const codigo = codigoDe(c);
  const t = ahora();
  const estaAbierto = abierto();
  c.humano = {
    desde: t,
    motivo,
    tipo,
    ultimoMsgCliente: t,
    ultimaRespuesta: null,
    esperandoDesde: t,
    recordatorios: 0,
    escalado: false,
    sinRecordatorios: !estaAbierto,
  };
  const msg =
    mensaje ||
    (estaAbierto
      ? `Te paso ${CON_QUIEN} para ayudarte mejor. Te escribe por aquí en unos minutos.`
      : `Ya le dejé tu mensaje ${A_QUIEN}. Te responde apenas pueda.`);
  await responder(c, msg);

  const ultimos = c.historial
    .filter((h) => h.role === "user")
    .slice(-4)
    .map((h) => `  “${cortar(h.content, 200)}”`)
    .join("\n");
  const p = c.pedido || c.pedidoAnterior;
  let aviso = `🙋 #${codigo} NECESITA UNA PERSONA\n👤 ${c.nombre || "Cliente"} — ${enlaceCliente(c)}\nMotivo: ${motivo}\n`;
  if (ultimos) aviso += `Últimos mensajes:\n${ultimos}\n`;
  if (p) aviso += `Pedido #${p.codigo}: ${p.lista} — ${pesos(p.total)} (${estadoLegible(p)}, hace ${minutosDesde(p.ts)} min)\n`;
  else if (c.carrito.length) aviso += `Lleva en el carrito: ${listaCarrito(c.carrito)}\n`;
  if (c.barrio) aviso += `Barrio: ${c.barrio}${c.direccion ? " — " + c.direccion : ""}\n`;
  aviso += `\nResponde: #${codigo} tu mensaje\nDevolver al bot: #${codigo} bot`;
  if (extra) aviso += `\n${extra}`;
  const botonesAviso = [[`cmd:bot:${codigo}`, "🤖 Devolver al bot"]];
  if (p?.pago === "nequi" && !p.pagoVerificado && ["recibido", "en_camino"].includes(p.estado)) botonesAviso.unshift([`cmd:pagook:${p.codigo}`, "💜 Pago OK"]);
  await avisarEquipo(aviso, COCINA ? [COCINA] : EQUIPO, botonesAviso);
}

async function revisarPersonas() {
  const t = ahora();
  for (const c of clientes.values()) {
    const h = c.humano;
    if (!h) continue;
    const ultimo = Math.max(h.desde, h.ultimoMsgCliente || 0, h.ultimaRespuesta || 0);
    if (t - ultimo > T.liberarPersona) {
      liberarDeHumano(c);
      continue;
    }
    if (!h.esperandoDesde || h.sinRecordatorios) continue;
    const espera = t - h.esperandoDesde;
    const min = minutosDesde(h.esperandoDesde);

    // 1er recordatorio (5 min): al cliente y a todo el equipo
    if (h.recordatorios === 0 && espera >= T.esperaPersona) {
      h.recordatorios = 1;
      h.escalado = true;
      await responder(c, `Sigues en mi lista. Ya le avisé de nuevo ${A_QUIEN}, ya casi te responde.`);
      await avisarEquipo(`⏰ #${c.codigo} lleva ${min} min esperando respuesta (${h.motivo}).\nResponde: #${c.codigo} tu mensaje · o devuélvelo al bot: #${c.codigo} bot`);
      continue;
    }
    // 2º (10 min): no dejar al cliente en el aire
    if (h.recordatorios === 1 && espera >= 2 * T.esperaPersona) {
      h.recordatorios = 2;
      if (h.tipo === "consulta" || h.tipo === "persona") {
        liberarDeHumano(c);
        await responder(c, `Perdón la espera. Mientras te responden, te sigo atendiendo yo: si quieres pedir, dime qué se te antoja 😊`);
        await avisarEquipo(`⏰ #${c.codigo} lleva ${min} min sin respuesta. El bot volvió a atenderlo, pero su pregunta sigue pendiente: #${c.codigo} tu mensaje`);
      } else {
        await responder(
          c,
          `Perdón la espera. Tu caso está marcado como prioritario y te responden apenas se libere alguien.${TELEFONO ? ` Si es urgente, llámanos al ${TELEFONO}.` : ""}`
        );
        await avisarEquipo(`🚨 #${c.codigo} lleva ${min} min SIN RESPUESTA (${h.motivo}).\nResponde: #${c.codigo} tu mensaje`);
      }
      continue;
    }
    // 3º (20 min): último aviso al equipo
    if (h.recordatorios === 2 && espera >= 4 * T.esperaPersona) {
      h.recordatorios = 3;
      await avisarEquipo(`🚨 #${c.codigo} lleva ${min} min esperando. Si nadie responde en 10 min, el bot retoma la conversación.`);
    }
  }
}

function liberarDeHumano(c) {
  c.humano = null;
  if (c.barrio && !barrioCubierto(c)) c.barrio = "";
  c.paso = "";
  c.pasoVeces = 0;
  c.fallos = 0;
}

// ======================= TURNO DEL CLIENTE =======================
// ======================= BOT INFORMATIVO (no toma pedidos) =======================
const BOT_TOMA_PEDIDOS = NEGOCIO.botTomaPedidos === true;
const ATIENDE = String(NEGOCIO.atiende || ENCARGADO || "alguien del equipo").trim();
const TEL_HUMANO = soloDigitos(NEGOCIO.telefonoPublico || NEGOCIO.telefono);
const waHumano = () => (TEL_HUMANO ? `https://wa.me/${TEL_HUMANO.length === 10 ? "57" + TEL_HUMANO : TEL_HUMANO}` : "");
const linkPagina = () => (urlPublica ? `${urlPublica}/` : "");
// "No tengo datos", "solo tengo WhatsApp", "no me abre la página", "me lo anotas"…
const NO_PUEDE_PAGINA =
  /(no tengo|sin|se me acabaron( los)?|no me (quedan|alcanzan)( los)?) (datos|internet|megas|saldo|plan|wifi)|solo (tengo )?(whats?app|wasap)|(no (me )?(abre|carga|sirve|funciona|deja|entra|abrio|cargo)( la pagina| el link| el enlace)?)|no (se|puedo|pude) (usar|entrar|abrir|pedir)( (a|en|por))? (la )?(pagina|link|enlace)|la pagina no|no le entiendo|me lo (anotas|apuntas|tomas)|anotamelo|tomame el pedido|no tengo como entrar/;
const conHumano = () => {
  const wa = waHumano();
  return wa ? `Escríbele a ${ATIENDE} 👇\n${wa}${TEL_HUMANO ? `\n📞 o llámalo: ${TEL_HUMANO.replace(/^57/, "").replace(/(\d{3})(\d{3})(\d{4})/, "$1 $2 $3")}` : ""}` : "";
};
const pieInfo = () => {
  const l = linkPagina();
  return l ? `\n\n🍟 *Para pedir:* ${l}\n(lo separas y lo recoges calientico, sin hacer fila)` : "";
};
async function modoInformativo(c, entrada, texto, n) {
  const nombre = primerNombre(c);
  const hola = `*¡Hola${nombre ? ", " + nombre : ""}!*`;
  const aPagina = (antes = "") =>
    responder(c, `${antes}Por aquí no tomamos pedidos 🙏 Sepáralo en nuestra página, es rapidito 👇\n${linkPagina()}\n\n¿No puedes abrir la página? ${conHumano()}`);

  // Pedido de WhatsApp de antes que sigue activo: se puede preguntar cómo va
  const activo = c.pedido && ["recibido", "en_camino"].includes(c.pedido.estado);

  // No tiene internet / no puede usar la página → con la persona
  if (NO_PUEDE_PAGINA.test(n)) return responder(c, `¡Tranqui! 😊 ${conHumano()}\n\nÉl te toma el pedido.`);
  // Botones de productos de menús viejos, ubicaciones, carritos → a la página
  if (entrada.producto || entrada.ubicacion || String(entrada.boton || "").startsWith("prod:")) return aPagina();
  if (esSaludo(texto)) {
    if (activo) return responderEstado(c);
    await memeAntes(c, c.pedidoAnterior ? "cliente_que_vuelve" : "saludo", PAUSA_SALUDO);
    return responder(c, `${hola} Soy el asistente de ${MARCA} 🤖${pieInfo()}\n\nTambién te ayudo con el menú, precios, horario o cómo llegar. ¿Qué necesitas?`);
  }
  if (PIDE_MENU.test(n) && n.split(" ").length <= 6 && !/\d/.test(n)) {
    c.menuEnviado = ahora();
    return responder(c, `¡Claro! Este es nuestro menú 😋\n${menuRenglones()}${pieInfo()}`);
  }

  // Preguntan por domicilio y no hay: se dice claro
  if (!HAY_DOMICILIOS && /domicil|delivery|rappi|\b(envian|hacen envios?|tienen envios?|llegan a|me lo (llevan|traen|mandan|envian)|me (llevan|traen) (una|un|el|la|dos|2))\b/.test(n)) {
    return responder(c, `Por ahora no tenemos domicilios 🙏 Solo para recoger en el local${LOCAL ? ` (${LOCAL})` : ""}.\n\nSepáralo aquí y lo encuentras calientico, sin hacer fila 👇\n${linkPagina()}`);
  }
  // Pedido obvio ("quiero 2 salchipapas", "me regalas una costipapa"): directo a la página, sin gastar IA
  if (/\b(quiero|quisiera|regalame|me (das|regalas|mandas|vendes|traes|envias)|pedir|pedido|domicilio|para llevar|me apartas|separame|aparta(me)?)\b/.test(n) && !/\?|cuanto|precio|vale|horario|hora|donde|abren|cierran/.test(n)) return aPagina();
  if (buscarProducto(n) && !/\?|cuanto|precio|vale|tiene|lleva|trae/.test(n)) return aPagina();

  let r;
  try {
    r = await interpretar(c);
  } catch (e) {
    console.error("Error en el cerebro:", JSON.stringify(e.response?.data || e.message));
    return responder(c, `Uy, no te entendí bien 😅${pieInfo()}\n\n¿Tienes una duda? ${conHumano()}`);
  }
  if (r.intencion === "estado_pedido") {
    if (activo) return responderEstado(c);
    return responder(c, `Si separaste en la página, abre el link de tu pedido o entra a ${linkPagina()} desde el mismo celular y ahí ves cómo va 😊\n\n¿Algún problema? ${conHumano()}`);
  }
  if (["hablar_humano", "queja", "cancelar"].includes(r.intencion) || r.necesita_humano || r.frustrado) {
    const motivo = r.intencion === "queja" ? "Qué pena contigo 😔 " : "";
    return responder(c, `${motivo}Eso te lo resuelve ${ATIENDE} 😊 ${conHumano()}`);
  }
  if (["pedido", "confirmar"].includes(r.intencion) || (r.productos || []).length) return aPagina();
  // Preguntas, charla, agradecimientos: responde la IA y recuerda cómo pedir
  let msg = String(r.respuesta || "¿En qué te ayudo? 😊").replace(/\s*¿?(te (lo )?anoto|qu[eé] se te antoja|te tomo el pedido|cu[aá]l te provoca)[^\n]*$/i, "").trim();
  if (r.intencion === "agradecimiento") { await memeAntes(c, "gracias"); return responder(c, msg || "¡Con gusto! 😊"); }
  if (r.mostrar_menu) msg += `\n\n${menuRenglones()}`;
  return responder(c, `${msg}${pieInfo()}`);
}

async function procesarTurno(c, entrada) {
  reiniciarSiHaceFalta(c);
  const t = ahora();
  c.ultimaActividad = t;
  const texto = String(entrada.texto || "").trim();
  if (texto && !entrada.yaRecordado) recordar(c, "user", texto);
  c.ultimoTexto = texto;
  if (texto) c.turnosCliente = (c.turnosCliente || 0) + 1;
  const textoNorm = norm(texto);
  if (/\b(sin memes?|no (me )?mandes memes?|no quiero memes?|quita los memes?)\b/.test(textoNorm)) {
    c.memesDesactivados = true;
    if (!c.carrito.length && !c.pedido) return responder(c, "Listo, seguimos sin memes 👍");
  }
  else if (/\b(con memes?|quiero memes?|activa los memes?|memes si|memes sí)\b/.test(textoNorm)) {
    c.memesDesactivados = false;
  }
  if (/\b(rapido|rápido|de afan|de afán|tengo afan|tengo afán|entro a clase|sin tanta vuelta)\b/.test(textoNorm)) {
    silenciarMemes(c, 30);
  }
  if (/jaj+a|jej+e|xd+|que caja|qué caja|que risa|qué risa|buen meme|me dio risa|😂|🤣/.test(textoNorm)) {
    c.reaccionPositivaMeme = true;
  }

  // A) Conversación en manos de una persona: el bot solo reenvía
  if (c.humano) {
    const h = c.humano;
    h.ultimoMsgCliente = t;
    if (!h.esperandoDesde) {
      h.esperandoDesde = t;
      h.recordatorios = 0;
    }
    // Lo que el cliente escribe y nadie le ha contestado: si devuelven el chat al bot, el bot lo responde
    if (texto) h.sinResponder = [...(h.sinResponder || []), texto].slice(-5);
    const destinos = h.escalado || !COCINA ? EQUIPO : [COCINA];
    await avisarEquipo(`💬 #${c.codigo} ${c.nombre || ""}: ${texto || "(mensaje)"}\nResponde: #${c.codigo} tu mensaje`, destinos);
    return;
  }

  const n = norm(texto);

  // B) Cerrado (si no tiene un pedido en curso)
  if (!abierto() && !c.pedido) {
    if (QUEJA_RAPIDA.test(n) || PIDE_HUMANO.test(n)) {
      return pasarAHumano(c, "Mensaje fuera de horario", {
        tipo: "queja",
        mensaje: `Ahora estamos cerrados, pero ya le dejé tu mensaje ${A_QUIEN}. Te responde apenas pueda.`,
      });
    }
    if (t - c.avisoCerrado > 10 * MIN) {
      c.avisoCerrado = t;
      await memeAntes(c, "cerrado");
      await responder(c, mensajeCerrado());
    }
    return;
  }

  // Bot informativo: no toma pedidos, manda a la página (o a la persona si no puede usarla)
  if (!BOT_TOMA_PEDIDOS) return modoInformativo(c, entrada, texto, n);

  // Botones para empezar otro pedido (vienen de la pregunta de abajo)
  if (entrada.boton === "nuevo_pedido") {
    empezarPedidoNuevo(c);
    return enviarMenu(c, `¡Listo! Pedido nuevo ${EMOJI}`);
  }
  if (entrada.boton === "nuevo_no") return responder(c, "¡Listo! 😊 Cualquier cosa, aquí estoy.");

  // Tocó un botón de un pedido que ya terminó: no se mezcla con lo de ahora
  if (entrada.viejo && !["humano", "cambiar"].includes(entrada.boton)) {
    const p = c.pedido;
    if (p && ["recibido", "en_camino"].includes(p.estado)) {
      const estado = p.estado === "en_camino" ? "ya va en camino 🛵" : "ya está en cocina 👩‍🍳";
      const texto = `Tu pedido #${p.codigo} ${estado} ✅\n¿Quieres hacer otro pedido aparte?`;
      recordar(c, "assistant", texto);
      return enviarBotones(c.num, texto, [
        ["nuevo_pedido", "🆕 Pedido nuevo"],
        ["nuevo_no", "👍 No, gracias"],
      ], "Si quieres otro pedido, escríbeme *pedido nuevo* 😊");
    }
    if (!entrada.producto) {
      // Era un paso de un pedido viejo (pago, cantidad, "eso es todo"...): empezar de nuevo
      if (c.carrito.length || c.estado !== "armando") empezarPedidoNuevo(c);
      return enviarMenu(c, `Ese botón era de un pedido anterior 😊 Empecemos de nuevo`);
    }
    // Tocó un producto viejo sin pedido en curso: arranca un pedido nuevo con ese producto
    if (c.estado !== "armando") empezarPedidoNuevo(c);
  }
  if (/^(pedido nuevo|nuevo pedido|otro pedido)$/.test(n) && c.pedido && ["recibido", "en_camino"].includes(c.pedido.estado)) {
    empezarPedidoNuevo(c);
    return enviarMenu(c, `¡Listo! Pedido nuevo ${EMOJI}`);
  }

  // C) Atajos sin IA (más rápidos y seguros)
  if (entrada.boton === "humano" || PIDE_HUMANO.test(n)) return pasarAHumano(c, "Pidió hablar con una persona", { tipo: "persona" });

  // Eligió de la lista o tocó un botón de tipo: se anota de una (la cantidad que ya dijo, o 1) y se pregunta "¿Algo más?"
  if (entrada.producto) {
    const id = entrada.producto;
    if (agotados.has(id)) {
      if (id === "salchipapa_chorizo") await memeAntes(c, "agotado_chorizo"); // el meme habla de la de chorizo
      return responder(c, `Uy, hoy se nos acabó ${PRODUCTOS[id].nombre} 😔 ¿Te provoca otra cosa?`);
    }
    // Mensajes cortos: "¿Cuántas?" con botones 1 · 2 · 3 (o escribe el número)
    if (!c.cantidadPendiente && CORTO && NEGOCIO.preguntarCuantosEnLista !== false) {
      const p = PRODUCTOS[id];
      const cuantos = /a$/i.test(String(p.nombre).split(/\s+/)[0]) ? "cuántas" : "cuántos";
      c.productoPendiente = id;
      c.paso = "cantidad";
      c.pasoVeces = 1;
      if (c.estado === "esperando_confirmacion") c.estado = "armando";
      const texto = `${p.corto || p.nombre}: ¿${cuantos}?\n(si son más, escríbeme el número)`;
      recordar(c, "assistant", texto);
      return enviarBotones(c.num, texto, [1, 2, 3].map((n) => [`cant:${id}:${n}`, tituloCantidadBoton(p, id, n)]), "");
    }
    // Negocios de "por docena" (pasteles, empanadas) prefieren preguntar cuántos; en menu.js: preguntarCuantosEnLista
    if (!c.cantidadPendiente && NEGOCIO.preguntarCuantosEnLista !== false) {
      const p = PRODUCTOS[id];
      const cuantos = /a$/i.test(String(p.nombre).split(/\s+/)[0]) ? "cuántas" : "cuántos";
      c.paso = "aclarar";
      c.pasoVeces = 0;
      c.desdeLista = id;
      if (c.estado === "esperando_confirmacion") c.estado = "armando";
      return responder(c, `¡Buena elección! 😋 ${p.nombre}: ¿${cuantos} quieres? (${ejemploCantidad(p)})${p.opciones?.length ? `\nY dime de cuál: ${p.opciones.join(", ")}` : ""}`);
    }
    const cantidad = c.cantidadPendiente || 1;
    c.cantidadPendiente = null;
    const previo = c.carrito.find((i) => i.id === id && !i.nota);
    if (previo) previo.cantidad += cantidad;
    else c.carrito.push({ id, cantidad, nota: "" });
    c.desdeLista = id;
    c.paso = "";
    c.pasoVeces = 0;
    if (c.estado === "esperando_confirmacion") c.estado = "armando";
    recordar(c, "user", `[Anotó ${cantidad}x ${PRODUCTOS[id].nombre}]`);
    return siguientePaso(c, null, CORTO ? [] : ["¡Buena elección! 😋"]);
  }

  // Ubicación GPS: se aprovecha según el momento del pedido
  if (entrada.ubicacion && c.ubicacion) {
    const p = c.pedido;
    if (p && ["recibido", "en_camino"].includes(p.estado)) {
      p.ubicacion = c.ubicacion;
      await avisarEquipo(`📍 #${p.codigo} ${c.nombre || ""} envió su ubicación (reenvíasela al domiciliario):\n${mapa(c.ubicacion)}`);
      return responder(c, "¡Gracias! 📍 Ya le pasé tu ubicación al domiciliario 🛵");
    }
    if (c.carrito.length) {
      if (c.estado === "esperando_confirmacion") return enviarResumen(c, "¡Gracias! 📍 Ubicación recibida.\n\n");
      return siguientePaso(c, null, ["¡Gracias! 📍 Ubicación recibida."]);
    }
    return responder(c, "¡Gracias! 📍 Guardé tu ubicación para el domicilio. ¿Qué se te antoja hoy? 😊");
  }

  if (entrada.carritoCatalogo) {
    const { carrito: nuevos, quitados } = validarProductos(entrada.carritoCatalogo);
    if (nuevos.length) {
      // Se suma a lo que ya llevaba (por si pidió algo por chat antes de usar el carrito)
      const suma = new Map(c.carrito.map((i) => [`${i.id}|${norm(i.nota)}`, { ...i }]));
      for (const i of nuevos) {
        const k = `${i.id}|${norm(i.nota)}`;
        if (suma.has(k)) suma.get(k).cantidad += i.cantidad;
        else suma.set(k, { ...i });
      }
      c.carrito = [...suma.values()];
      c.estado = "armando";
      const avisos = [`¡Recibí tu carrito! 🛒 ${listaCarrito(c.carrito)}`];
      if (quitados.length) avisos.push(`Uy, hoy se nos acabó: ${quitados.join(", ")} 😔`);
      return siguientePaso(c, null, avisos);
    }
  }

  if (c.estado === "esperando_confirmacion") {
    if (entrada.boton === "confirmar" || esAfirmacion(texto)) return confirmarPedido(c);
    if (entrada.boton === "cambiar") {
      c.estado = "armando";
      c.paso = "cambio";
      return responder(c, "¡Claro! Dime qué quieres cambiar 😊 (productos, dirección, salsas o forma de pago)");
    }
  } else if (entrada.boton === "confirmar" || entrada.boton === "cambiar") {
    if (c.pedido) return responder(c, `Tu pedido #${c.pedido.codigo} ya está confirmado 😊 Si quieres cambiar algo, escríbeme qué.`);
    if (c.carrito.length) return siguientePaso(c, null);
  }

  // "¿Algo más?": botones o "no, gracias / eso es todo" siguen con el pedido sin gastar modelo
  if (entrada.boton === "mas_otra" && c.estado !== "confirmado") {
    if (c.estado === "esperando_confirmacion") c.estado = "armando";
    if (await preguntarTipo(c, "", null, { conMeme: false })) return;
    return enviarMenu(c, "Esto es lo que tenemos 😋");
  }
  if (entrada.boton === "mas_bebida" && c.estado !== "confirmado") {
    if (c.estado === "esperando_confirmacion") c.estado = "armando";
    return ofrecerBebida(c);
  }
  if (entrada.boton === "mas_agregar") {
    c.paso = "mas";
    const r = await enviarLista(c, "Elige lo que quieras agregar (o escríbemelo)", "➕ Agregar algo");
    return r.ok ? r : enviarMenu(c, "Esto es lo que tenemos 😋");
  }
  if ((entrada.boton === "mas_fin" || (c.paso === "mas" && esNegacion(texto))) && c.estado === "armando" && c.carrito.length) {
    return siguientePaso(c, null);
  }
  if (entrada.boton === "mas_fin") {
    // Botón viejo: si ya hay resumen pendiente, se lo mostramos otra vez; si ya confirmó, se lo recordamos
    if (c.estado === "esperando_confirmacion") return enviarResumen(c);
    if (c.pedido) return responder(c, `Tu pedido #${c.pedido.codigo} ya está confirmado 😊`);
  }
  // Celular para el domiciliario (clientes con número oculto)
  if (c.paso === "telefono" && c.estado === "armando" && c.carrito.length) {
    const cel = soloDigitos(texto).replace(/^57(?=3\d{9}$)/, "");
    if (/^3\d{9}$/.test(cel)) {
      c.telefono = "57" + cel;
      return siguientePaso(c, null, ["¡Gracias! 📱 Anotado."]);
    }
    if (esNegacion(texto) || /prefiero no|no (lo )?quiero|no doy|sin numero|no tengo/.test(n)) return siguientePaso(c, null, ["Listo, sin problema 😊"]);
    if (/\d{7,}/.test(soloDigitos(texto)) && soloDigitos(texto).length <= 12) {
      return pregunta(c, "telefono", "Mmm, ese número no me cuadra 🤔 ¿Me lo pasas así: 3001234567? (si prefieres no darlo, dime *no*)");
    }
  }

  // Pago escrito con palabras ("nequi", "neki", "transferencia", "efectivo") = como tocar el botón
  if (NEQUI && !entrada.boton && c.paso === "pago" && !c.pago && c.carrito.length && texto && n.split(" ").length <= 6 && !/\d/.test(n)) {
    if (/nequi|neki|nequy|nekii|transfer|transf|consign|bre ?b|llave/.test(n)) entrada.boton = "pago_nequi";
    else if (/efectivo|efectibo|cash|en plata|contra ?entrega|en billete|billete|al recibir/.test(n)) entrada.boton = "pago_efectivo";
  }
  // Botones de pago
  if (entrada.boton === "pago_nequi" && c.carrito.length && NEQUI) {
    c.pago = "nequi";
    c.pagaCon = null;
    if (c.estado === "esperando_confirmacion") return enviarResumen(c, "Listo, por Nequi 💜\n\n");
    return siguientePaso(c, null);
  }
  if (entrada.boton === "pago_efectivo" && c.carrito.length) {
    c.pago = "efectivo";
    if (c.estado === "esperando_confirmacion") c.estado = "armando";
    return pregunta(c, "pago", `¡Listo! 💵 ${totalTexto(c)}¿Con cuánto pagas, para llevarte el cambio? (si es exacto, dime "exacto")`);
  }

  // Cantidad: botón 1·2·3 o número escrito cuando se le preguntó "¿cuántas?"
  if (c.paso === "cantidad" && c.productoPendiente) {
    let cantidad = null;
    const b = String(entrada.boton || "");
    if (b.startsWith("cant:")) {
      const [, pid, nTxt] = b.split(":");
      if (pid === c.productoPendiente) cantidad = Number(nTxt);
    } else if (texto) {
      const t1 = n.replace(/[^a-z0-9ñ ]/g, " ").trim();
      const m1 = t1.match(/^(\d{1,2})\b/) || t1.match(new RegExp(`^(${Object.keys(NUM_PALABRA).join("|")})\\b`));
      if (m1 && t1.split(/\s+/).length <= 4) cantidad = /^\d+$/.test(m1[1]) ? Number(m1[1]) : NUM_PALABRA[m1[1]];
    }
    if (cantidad > 0 && cantidad <= 50) {
      c.cantidadPendiente = cantidad;
      const id = c.productoPendiente;
      c.productoPendiente = null;
      return procesarTurno(c, { producto: id, texto: "", yaRecordado: true });
    }
    if (b.startsWith("cant:")) return; // botón viejo de otro producto: se ignora
    c.productoPendiente = null; // escribió otra cosa: que la IA lo entienda
  }
  // Eligió un sabor de la lista (op:producto:número)
  if (String(entrada.boton || "").startsWith("op:") && c.carrito.length) {
    const [, pid, idx] = entrada.boton.split(":");
    const opcion = PRODUCTOS[pid]?.opciones?.[Number(idx)];
    const item = c.carrito.find((i) => i.id === pid && !i.nota);
    if (opcion && item) {
      item.nota = opcion;
      if (c.estado === "esperando_confirmacion") c.estado = "armando";
      recordar(c, "user", `[Eligió ${opcion}]`);
      return siguientePaso(c, null);
    }
  }
  // "No, gracias" desde la lista de bebidas
  if (entrada.boton === "bebida_no" && c.estado === "armando" && c.carrito.length) return siguientePaso(c, null);
  // "No, así está bien" después de ofrecer bebida: seguir sin gastar modelo
  if (c.paso === "bebida" && c.estado === "armando" && c.carrito.length && esNegacion(texto)) return siguientePaso(c, null);
  // "No tengo datos / no sé cómo" al pedir la ubicación: seguir sin ella
  if (c.paso === "ubicacion" && c.estado === "armando" && c.carrito.length && (esNegacion(texto) || /no (tengo|puedo|se|me deja|hay)|sin datos|despues|ahorita no/.test(n))) {
    return siguientePaso(c, null);
  }

  // Saludo puro ("hola", "buenas noches", "hola cómo estás"): directo a la acción, sin gastar modelo
  if (esSaludo(texto)) return saludar(c);

  // "menú", "qué tienen", "catálogo"... sin pedir nada más en el mismo mensaje
  if (PIDE_MENU.test(n) && n.split(" ").length <= 6 && !/\d/.test(n) && !buscarProducto(n)) return enviarMenu(c);

  // D) Entender con IA
  let r;
  try {
    r = await interpretar(c);
  } catch (e) {
    c.fallos++;
    console.error("Error en el cerebro:", JSON.stringify(e.response?.data || e.message));
    if (c.fallos >= 2) {
      return pasarAHumano(c, "El bot no logró entender (falla técnica)", {
        tipo: "persona",
        mensaje: `Perdón, se me están enredando los mensajes 😅 Te paso ${CON_QUIEN} para que te atienda.`,
      });
    }
    return responder(c, "Uy, no te entendí bien 😅 ¿Me lo repites con otras palabras?");
  }

  if (r.intencion === "hablar_humano") return pasarAHumano(c, "Pidió hablar con una persona", { tipo: "persona" });
  if (r.intencion === "queja") {
    return pasarAHumano(c, "Queja o problema con un pedido", {
      tipo: "queja",
      mensaje: `Qué pena contigo 😔 Ya le paso tu caso ${A_QUIEN} para solucionarlo. Te escribe en unos minutos.`,
    });
  }
  if (r.necesita_humano) {
    return pasarAHumano(c, "Pregunta que el bot no sabe responder", {
      tipo: "consulta",
      mensaje: `Esa te la responde mejor ${ENCARGADO || "alguien del equipo"}. Ya le pasé tu pregunta, te escribe en unos minutos.`,
    });
  }
  if (r.frustrado) {
    silenciarMemes(c);
    c.fallos++;
    if (c.fallos >= 2) {
      return pasarAHumano(c, "Cliente molesto o el bot no lo entiende", {
        tipo: "persona",
        mensaje: `Perdón si no te estoy entendiendo. Te paso ${CON_QUIEN} ya mismo.`,
      });
    }
  }
  if (r.intencion === "cancelar") return cancelarPorCliente(c, r);
  if (r.intencion === "estado_pedido" && c.pedido) return responderEstado(c);

  // E) Actualizar los datos del pedido
  const antes = huella(c);
  const avisos = [];
  // Con un pedido ya confirmado, solo se aceptan cambios si el cliente de verdad está pidiendo algo
  const puedeCambiar = !c.pedido || r.intencion === "pedido";
  if (!puedeCambiar) {
    r.productos = [];
    r.barrio = r.direccion = r.entrega = r.pago = r.salsas = r.notas = "";
    r.paga_con = null;
  }
  if (["agradecimiento", "saludo"].includes(r.intencion)) r.productos = [];
  // "Con cuánto paga" solo si el cliente lo dijo de verdad (evita un "pago exacto" inventado)
  if (r.paga_con === 0 && !/exact/.test(n)) r.paga_con = null;
  if (r.paga_con > 0 && !/\d|mil|billete|veinte|treinta|cuarenta|cincuenta|cien/.test(n)) r.paga_con = null;
  if (puedeCambiar && r.intencion === "pedido") {
    const base = r.productos.length ? r.productos : c.carrito;
    const falta = bebidaOlvidada(n, base);
    if (falta && !c.carrito.some((i) => i.id === falta.id)) r.productos = [...base, falta];
  }
  if (r.productos.length) {
    const { carrito, quitados } = validarProductos(r.productos);
    // Red de seguridad: el modelo debe devolver el pedido COMPLETO, pero a veces devuelve solo lo nuevo
    // ("ponle otra de lomo" → solo la de lomo). Si se le "cayó" un producto y el cliente no pidió quitar
    // ni cambiar nada, se conserva lo que ya llevaba en vez de borrarlo.
    if (c.carrito.length && !QUITA_O_CAMBIA.test(n)) {
      const ids = new Set(carrito.map((i) => i.id));
      for (const i of c.carrito) if (!ids.has(i.id) && !agotados.has(i.id)) carrito.push({ ...i });
    }
    c.carrito = carrito;
    c.cantidadPendiente = null;
    if (quitados.length) {
      avisos.push(`Uy, hoy se nos acabó: ${quitados.join(", ")} 😔`);
      if (quitados.includes(PRODUCTOS.salchipapa_chorizo?.nombre)) await memeAntes(c, "agotado_chorizo"); // el meme habla de la de chorizo
    }
  }
  if (r.entrega === "recoger" && !LOCAL) avisos.push("Por ahora solo hacemos domicilios 🛵");
  else if (r.entrega) c.entrega = r.entrega;
  if (r.barrio) {
    if (norm(r.barrio) !== norm(c.barrio)) c.domicilioManual = null; // otro barrio: la tarifa especial ya no aplica
    c.barrio = r.barrio;
  }
  if (r.direccion) c.direccion = r.direccion;
  if (r.nombre) c.nombre = r.nombre;
  if (r.pago === "nequi" && !NEQUI) {
    avisos.push("Por ahora recibimos solo efectivo");
    c.pago = "efectivo";
  } else if (r.pago) c.pago = r.pago;
  if (r.paga_con !== null) c.pagaCon = r.paga_con > 0 && r.paga_con < 1000 ? r.paga_con * 1000 : r.paga_con;
  if (r.salsas) c.salsas = r.salsas;
  if (r.notas) c.notas = r.notas;
  const cambio = huella(c) !== antes;
  if (cambio) c.fallos = 0;

  // F) Ya hay un pedido confirmado
  if (c.pedido) {
    if (!cambio) {
      if (!avisos.length && r.respuesta && esEco(c, r.respuesta)) return console.log(`Respuesta repetida del modelo para ${c.num}: no se envía`);
      if (r.intencion === "agradecimiento") await memeAntes(c, "gracias");
      return responder(c, unir(avisos, r.respuesta || "¡Con gusto! 😊"));
    }
    if (c.pedido.estado !== "recibido" || t - c.pedido.ts > T.cambios) {
      const pedido = listaCarrito(c.carrito);
      const p = c.pedido;
      restaurarDesdePedido(c);
      return pasarAHumano(c, `Quiere cambiar el pedido #${p.codigo} (ya ${estadoLegible(p)}) a: ${pedido}`, {
        tipo: "pedido",
        mensaje: `Tu pedido ya ${p.estado === "en_camino" ? "va en camino 🛵" : "se está preparando 👩‍🍳"} Le paso el cambio ${A_QUIEN} para ver si alcanzamos. Te confirma en unos minutos.`,
      });
    }
    return siguientePaso(c, r, avisos);
  }

  // G) Menú, preguntas y charla
  if (r.mostrar_menu && !cambio) return enviarMenu(c, unir(avisos, r.respuesta || "¡Claro! Este es nuestro menú 😋"));
  const enFlujo = c.carrito.length > 0 && FLUJO.has(c.paso);
  const hablaDelPedido = cambio || ["pedido", "confirmar"].includes(r.intencion) || (enFlujo && !["pregunta", "saludo"].includes(r.intencion));
  if (!hablaDelPedido) {
    if (!avisos.length && r.respuesta && esEco(c, r.respuesta)) return console.log(`Respuesta repetida del modelo para ${c.num}: no se envía`);
    let msg = unir(avisos, r.respuesta || "¿En qué te ayudo? 😊");
    if (c.estado === "esperando_confirmacion") msg += "\n\n(Tu pedido sigue esperando que lo confirmes 😊)";
    else if (enFlujo && RECORDATORIO_PASO[c.paso] && !r.falta_aclarar && !/\?\s*$/.test(r.respuesta)) msg += `\n\n${RECORDATORIO_PASO[c.paso]}`; // una sola pregunta a la vez
    else if (!c.carrito.length && !c.pedido) {
      // Charla o pregunta sin pedido: responder corto y llevar a la acción
      if (!c.menuEnviado || ahora() - c.menuEnviado > MENU_RECIENTE) return enviarMenu(c, msg);
      msg += r.intencion === "pregunta" ? "\n\n¿Te anoto algo? 😊" : `\n\n¿Qué se te antoja hoy? ${EMOJI}`;
    }
    if (r.intencion === "agradecimiento" && !enFlujo) await memeAntes(c, "gracias");
    return responder(c, msg);
  }
  if (c.estado === "esperando_confirmacion" && !cambio && r.intencion === "confirmar") return confirmarPedido(c);
  return siguientePaso(c, r, avisos);
}

// ======================= COMANDOS DEL EQUIPO =======================
const AYUDA = () => `🤖 COMANDOS ${MARCA.toUpperCase()}
(Casi todo también está en botones: en cada aviso de pedido, y en el menú de cocina de abajo 👇. Para abrirlo cuando quieras: /menu)

#7 texto → le escribes al cliente #7 (el bot se pausa con él)
#7 bot → el bot vuelve a atender al #7
/salio 7 → le avisa al cliente que va en camino
/pagook 7 → viste la plata en tu Nequi: pago confirmado
/pagomal 7 → no llegó (o llegó incompleto): el bot le avisa con tacto y te pasa el chat
/entregado 7 → cierra el pedido
/cancelar 7 motivo → cancela y le avisa al cliente
/aceptar 7 4000 → sí llegan al barrio del #7, con ese valor de domicilio
/agotado ${PRODUCTOS[IDS[0]]?.corto || "producto"} · /hay ${PRODUCTOS[IDS[0]]?.corto || "producto"} → productos agotados
/demora 50 · /demora normal → tiempo de entrega
/cerrar · /abrir → pausar o reanudar pedidos
/pedidos → pedidos y clientes pendientes
/listo 7 → (separado de la página) ya está listo: el estudiante lo ve en la página
/visto → apaga la luz del ESP32 (igual que el botón del ESP32)
/enlace → te manda el enlace de la página para separar
/borrarmemoria si → borra todas las conversaciones y pedidos guardados (empieza de cero)

⚠️ Escríbele algo al bot cada día (por ejemplo /abrir al empezar): WhatsApp solo deja que el bot te mande avisos si le escribiste en las últimas 24 horas.`;

// Menú de cocina con un toque (lo general; lo de cada pedido va en los botones del aviso)
async function enviarMenuCocina(a) {
  const r = await enviar(a, {
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: "🧑‍🍳 Menú de cocina: elige una acción 👇" },
      action: {
        button: "Ver acciones",
        sections: [
          { title: "Pedidos", rows: [{ id: "cmd:pedidos", title: "📋 Pedidos activos", description: "Cómo va cada pedido y cada pago" }] },
          {
            title: "Atención",
            rows: [
              { id: "cmd:abrir", title: "✅ Abrir pedidos" },
              { id: "cmd:cerrar", title: "🔒 Cerrar pedidos", description: "El bot deja de recibir pedidos nuevos" },
              { id: "cmd:demora:50", title: "⏱️ Hay demora (50 min)" },
              { id: "cmd:demora:normal", title: "⏱️ Tiempo normal" },
            ],
          },
          {
            title: "Productos",
            rows: [
              { id: "cmd:menuagotar", title: "🚫 Se acabó algo" },
              { id: "cmd:menuhay", title: "✅ Volvió a haber" },
            ],
          },
        ],
      },
    },
  });
  if (!r.ok) await enviarTexto(a, AYUDA());
  return r;
}
// Botón o fila tocada por cocina → el mismo comando escrito
function comandoDeBoton(id) {
  const [, cmd, x, y] = String(id).split(":");
  if (cmd === "bot") return `#${x} bot`;
  if ((cmd === "agotado" || cmd === "hay") && PRODUCTOS[x]) return `/${cmd} ${PRODUCTOS[x].nombre}`;
  return `/${[cmd, x, y].filter(Boolean).join(" ")}`;
}

async function comandoEquipo(a, texto, responder = null) {
  const t = texto.trim();
  // responder: la pantalla de cocina recibe la respuesta en la página en vez de por WhatsApp
  const responderA = responder || ((msg, botones = null) => (botones?.length ? enviarBotones(a, msg, botones, "") : enviarTexto(a, msg)));

  // #7 mensaje / #7 bot
  const m = t.match(/^#\s*(\d+)\s*([\s\S]*)$/);
  if (m) {
    const c = clientePorCodigo(m[1]);
    if (!c) return responderA(`No encontré el #${m[1]}.`);
    const msg = m[2].trim();
    if (!msg) return responderA(`Escribe el mensaje después del número. Ej: #${m[1]} Hola, ya sale tu pedido`);
    if (norm(msg) === "bot") {
      const sinResponder = c.humano?.sinResponder || [];
      liberarDeHumano(c);
      silenciarMemes(c, 30); // acaba de hablar con una persona: sin chistes por un rato
      if (sinResponder.length) {
        // El cliente escribió algo que nadie contestó: el bot se lo responde de una
        await responderA(`🤖 El bot vuelve a atender al #${m[1]} y ya le responde lo último que escribió: “${cortar(sinResponder.join(" / "), 120)}”`);
        return encolar(c.num, () => turnoSeguro(c, { texto: sinResponder.join("\n"), yaRecordado: true }));
      }
      await responderA(`🤖 El bot vuelve a atender al #${m[1]}.`);
      // Sin nada pendiente: el bot retoma donde iba, sin dejar al cliente en el aire
      if (c.carrito.length && !c.pedido) return encolar(c.num, () => siguientePaso(c, null, ["Listo 😊 Sigo yo con tu pedido."]));
      return encolar(c.num, () => responder(c, `Aquí sigo yo para lo que necesites 😊${c.pedido ? "" : ` Si se te antoja algo, escríbeme ${EMOJI}`}`));
    }
    const r = await enviarTexto(c.num, msg);
    if (!r.ok) return responderA(`⚠️ No pude enviarle el mensaje al #${m[1]}. Si pasaron más de 24 h desde su último mensaje, WhatsApp no deja escribirle.`);
    recordar(c, "assistant", msg);
    if (!c.humano) {
      c.humano = { desde: ahora(), motivo: "El equipo tomó la conversación", tipo: "persona", ultimoMsgCliente: 0, recordatorios: 0, escalado: false, sinRecordatorios: false };
    }
    c.humano.ultimaRespuesta = ahora();
    c.humano.esperandoDesde = null;
    c.humano.recordatorios = 0;
    c.humano.sinResponder = []; // la persona ya le contestó
    return responderA(`✅ Enviado al #${m[1]}. Cuando termines: #${m[1]} bot`);
  }

  const [cmdCrudo, ...resto] = t.slice(1).trim().split(/\s+/);
  const cmd = norm(cmdCrudo);
  const arg = resto.join(" ").trim();
  const pedidoDe = (num) => {
    const c = clientePorCodigo(num);
    const n = Number(num);
    const p = c && [c.pedido, c.pedidoAnterior, ...(c.pedidosPrevios || [])].find((x) => x?.codigo === n);
    return { c, p };
  };

  if (cmd === "enlace" || cmd === "pagina") {
    if (!urlPublica) return responderA("Todavía no sé la dirección pública del bot. Pon PUBLIC_URL en Railway (o espera al primer mensaje de un cliente).");
    return responderA(`🔗 Página para separar (compártela en estados, grupos y el perfil):\n${urlPublica}/\n\n🧑‍🍳 Pantalla de cocina:\n${urlPublica}/cocina.html?clave=TU_CLAVE`);
  }
  if (["listo", "salio", "entregado", "cancelar", "visto", "luz"].includes(cmd)) {
    const hecho = await comandoSeparado(cmd, arg, responderA);
    if (hecho !== false) return hecho;
  }

  switch (cmd) {
    case "ayuda":
    case "comandos":
      await responderA(AYUDA());
      return enviarMenuCocina(a);
    case "":
    case "menu":
    case "acciones":
      return enviarMenuCocina(a);
    case "menuagotar":
    case "menuhay": {
      const ids = cmd === "menuagotar" ? IDS.filter((i) => !agotados.has(i)) : [...agotados];
      if (!ids.length) return responderA(cmd === "menuhay" ? "✅ No hay nada agotado." : "Todo está agotado 😅");
      return enviar(a, {
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: cmd === "menuagotar" ? "¿Qué se acabó? 🚫" : "¿Qué volvió a haber? ✅" },
          action: {
            button: "Elegir producto",
            sections: [{ title: "Productos", rows: ids.slice(0, 10).map((i) => ({ id: `cmd:${cmd === "menuagotar" ? "agotado" : "hay"}:${i}`, title: cortar(PRODUCTOS[i].corto || PRODUCTOS[i].nombre, 24) })) }],
          },
        },
      });
    }
    case "borrarmemoria": {
      if (norm(arg) !== "si") {
        return responderA(
          "⚠️ Esto borra TODAS las conversaciones y pedidos guardados (también los que están en cocina) y los códigos vuelven a empezar en #1. Los productos agotados se mantienen.\nPara hacerlo escribe: /borrarmemoria si"
        );
      }
      for (const b of rafagas.values()) clearTimeout(b.timer); // mensajes a medio juntar de clientes que se van a borrar
      rafagas.clear();
      const cuantos = clientes.size;
      clientes.clear();
      porCodigo.clear();
      memesVistosPorCliente.clear();
      rondaDeMensaje.clear();
      separados = [];
      contador = 0;
      guardarEstado();
      console.log(`Memoria borrada desde ${a}: ${cuantos} conversación(es)`);
      return responderA(`🧹 Memoria borrada: ${cuantos} conversación(es). El bot arranca de cero y el próximo pedido será el #1.`);
    }
    case "abrir": {
      cerradoManual = false;
      motivoCierre = "";
      const horas = Math.min(12, Math.max(1, Number(String(arg).match(/\d+/)?.[0]) || 3));
      if (!dentroDeHorario()) abiertoHasta = ahora() + horas * 3600e3;
      guardarEstado();
      return responderA(dentroDeHorario() ? "✅ Abierto: el bot está tomando pedidos." : `✅ Abierto fuera del horario por ${horas} h (hasta las ${fmtHora(minutosBogota() + horas * 60)}). Para más tiempo: /abrir 5 · Para cerrar: /cerrar`);
    }
    case "cerrar":
      cerradoManual = true;
      abiertoHasta = 0;
      motivoCierre = limpiarMotivo(arg);
      guardarEstado();
      return responderA(`🔒 Cerrado. Los clientes nuevos verán:\n"${mensajeCerrado()}"\nLos pedidos en curso siguen normales. Para reabrir: /abrir${motivoCierre ? "" : "\n(Tip: /cerrar se fue la luz → les dice el motivo)"}`);
    case "agotado":
    case "hay": {
      const id = buscarProducto(arg);
      if (!id) return responderA(`No encontré "${arg}". Prueba con: ${IDS.map((i) => PRODUCTOS[i].corto || PRODUCTOS[i].nombre).join(", ")}`);
      if (cmd === "agotado") agotados.add(id);
      else agotados.delete(id);
      const lista = [...agotados].map((i) => PRODUCTOS[i].nombre).join(", ") || "ninguno";
      return responderA(`${cmd === "agotado" ? "🚫" : "✅"} ${PRODUCTOS[id].nombre}: ${cmd === "agotado" ? "agotado" : "disponible"}.\nAgotados ahora: ${lista}`);
    }
    case "demora": {
      if (!arg || norm(arg) === "normal") tiempoEntrega = TIEMPO_BASE;
      else tiempoEntrega = /^\d+$/.test(arg) ? `unos ${arg} minutos` : arg;
      return responderA(`⏱️ Tiempo de entrega para pedidos nuevos: ${tiempoEntrega}`);
    }
    case "pagook":
    case "pagobien": {
      const { c, p } = pedidoDe(arg.split(/\s+/)[0]);
      if (!p) return responderA(`No encontré el pedido #${arg}.`);
      p.pagoVerificado = true;
      p.actualizado = ahora();
      await memeAntes(c, "nequi");
      await enviarTexto(c.num, `✅ ¡Pago confirmado! Gracias 💜 ${p.estado === "en_camino" ? "Tu pedido ya va en camino 🛵" : "Tu pedido sigue en cocina y te aviso cuando salga 🛵"}`);
      return responderA(`✅ Pago del #${p.codigo} verificado (${pesos(p.total)}).${p.estado === "recibido" ? " Cuando salga, toca 🛵 Salió." : ""}`, botonesPedido(p));
    }
    case "pagomal": {
      const [num, ...motivo] = arg.split(/\s+/);
      const { c, p } = pedidoDe(num);
      if (!p) return responderA(`No encontré el pedido #${num}.`);
      p.pagoVerificado = false;
      p.actualizado = ahora();
      const razon = motivo.join(" ").trim();
      await pasarAHumano(c, `Pago por Nequi NO verificado del pedido #${p.codigo} (${pesos(p.total)})${razon ? `: ${razon}` : ""}`, {
        tipo: "pedido",
        mensaje: `Uy 😕 No vemos tu pago de ${pesos(p.total)} en nuestro Nequi${razon ? ` (${razon})` : ""}. ¿Lo revisas porfa? Si ya pagaste, mándame otra vez el comprobante 📸, o dime si prefieres pagar en efectivo al recibir. Tu pedido queda apartado mientras tanto`,
        extra: `Si ya llegó: /pagook ${p.codigo} · Si paga en efectivo, escríbele: #${c.codigo} listo, pagas en efectivo`,
      });
      return responderA(`❌ Le avisé al #${p.codigo} que el pago no aparece. El chat quedó contigo.`);
    }
    case "salio":
    case "listo": {
      const [numSalio, confirma] = arg.split(/\s+/);
      const { c, p } = pedidoDe(numSalio);
      if (!p) return responderA(`No encontré el pedido #${arg}.`);
      if (p.pago === "nequi" && !p.pagoVerificado && !/^(si|sí|ya)$/i.test(confirma || "")) {
        return responderA(
          `⚠️ El #${p.codigo} es por Nequi y el pago NO está verificado${p.comprobante ? " (mandó pantallazo, pero revisa tu app)" : " (ni siquiera mandó pantallazo)"}.\nRevisa tu Nequi: /pagook ${p.codigo}\nSi igual sale: /salio ${p.codigo} si`,
          [
            [`cmd:pagook:${p.codigo}`, "💜 Pago OK"],
            [`cmd:salio:${p.codigo}:si`, "🛵 Salir igual"],
          ]
        );
      }
      p.estado = "en_camino";
      p.actualizado = ahora();
      if (p.entrega !== "recoger") await memeAntes(c, "salio");
      const r = await enviarTexto(
        c.num,
        p.entrega === "recoger" ? `🎉 ¡Tu pedido #${p.codigo} ya está listo! Te esperamos en ${LOCAL}.` : `🛵 ¡Tu pedido #${p.codigo} ya va en camino! Llega en unos minutos.`
      );
      return responderA(r.ok ? `✅ Le avisé al cliente #${p.codigo} que va en camino.` : `⚠️ No pude avisarle al cliente #${p.codigo}.`, botonesPedido(p));
    }
    case "entregado": {
      const { c, p } = pedidoDe(arg);
      if (!p) return responderA(`No encontré el pedido #${arg}.`);
      p.estado = "entregado";
      p.actualizado = ahora();
      await memeAntes(c, esDeNoche() ? "entregado_noche" : "entregado");
      await enviarTexto(c.num, `¡Gracias por pedir en ${MARCA}! 💛 Que lo disfrutes. Cualquier cosa, aquí estamos.`);
      return responderA(`✅ Pedido #${p.codigo} entregado.`);
    }
    case "cancelar": {
      const [num, ...motivo] = arg.split(/\s+/);
      const { c, p } = pedidoDe(num);
      if (!p) return responderA(`No encontré el pedido #${num}.`);
      p.estado = "cancelado";
      devolverInventario(p);
      p.actualizado = ahora();
      const razon = motivo.join(" ").trim();
      await enviarTexto(c.num, `Lo sentimos mucho 😔 Tuvimos que cancelar tu pedido #${p.codigo}${razon ? `: ${razon}` : "."} Si quieres, te tomamos otro pedido.`);
      return responderA(`❌ Pedido #${p.codigo} cancelado y el cliente ya sabe.`);
    }
    case "aceptar": {
      const [num, valorTxt] = arg.split(/\s+/);
      const c = clientePorCodigo(num);
      if (!c) return responderA(`No encontré el #${num}.`);
      if (!c.barrio) return responderA(`El #${num} no tiene barrio pendiente.`);
      const digitos = soloDigitos(valorTxt);
      const valor = digitos ? Number(digitos) * (digitos.length <= 2 ? 1000 : 1) : null; // "4" o "4000" = $4.000
      const sinValor = domicilioDe({ ...c, barrioAceptado: c.barrio, domicilioManual: null });
      if (valor == null && sinValor.fuera) return responderA(`Está fuera de la tabla de distancias: escribe el valor del domicilio. Ej: /aceptar ${num} 6000`);
      c.barrioAceptado = c.barrio;
      if (valor != null) c.domicilioManual = valor;
      const aplicado = domicilioDe(c).valor || 0;
      liberarDeHumano(c);
      await siguientePaso(c, null);
      return responderA(
        `✅ Aceptado ${c.barrio} para el #${num} con domicilio de ${aplicado ? pesos(aplicado) : "$0 (gratis)"}.${valor == null ? ` (Para otro valor: /aceptar ${num} 4000)` : ""} El bot sigue con su pedido.`
      );
    }
    case "pedidos": {
      const activos = [];
      const esperando = [];
      for (const c of clientes.values()) {
        if (c.pedido && ["recibido", "en_camino"].includes(c.pedido.estado)) {
          const pago = c.pedido.pago === "nequi" ? (c.pedido.pagoVerificado ? " 💜✅" : c.pedido.comprobante ? " 💜❓ por verificar" : " 💜⏳ sin pantallazo") : "";
          activos.push(`#${c.pedido.codigo} ${estadoLegible(c.pedido)} (${minutosDesde(c.pedido.ts)} min)${pago} — ${c.pedido.lista}`);
        }
        if (c.humano) esperando.push(`#${c.codigo} ${c.humano.esperandoDesde ? `esperando hace ${minutosDesde(c.humano.esperandoDesde)} min` : "atendido"} — ${c.humano.motivo}`);
      }
      for (const s of separados.filter(separadoActivo)) {
        activos.push(`#${s.codigo} 🧾 web ${s.estado === "listo" ? "listo, esperando que lo recojan" : s.estado} — ${s.nombre} llega ${fmtHoraTs(s.llegada)} — ${s.lista}`);
      }
      return responderA(
        `📋 PEDIDOS ACTIVOS\n${activos.join("\n") || "Ninguno"}\n\n🙋 CON UNA PERSONA\n${esperando.join("\n") || "Ninguno"}\n\nAgotados: ${
          [...agotados].map((i) => PRODUCTOS[i].nombre).join(", ") || "ninguno"
        }\nTiempo de entrega: ${tiempoEntrega}\nEstado: ${abierto() ? "abierto ✅" : "cerrado 🔒"}`
      );
    }
    default:
      return responderA("No entendí ese comando. Escribe /ayuda");
  }
}

// ======================= REVISIONES PERIÓDICAS =======================
async function revisarPendientes() {
  await revisarPersonas();
  const t = ahora();
  for (const c of [...clientes.values()]) {
    // Resumen sin confirmar: un recordatorio
    if (c.estado === "esperando_confirmacion" && !c.humano && !c.recordoConfirmacion && t - c.resumenEnviado > T.recordarConfirmacion) {
      c.recordoConfirmacion = true;
      await memeAntes(c, "sin_confirmar");
      await enviarBotones(c.num, "¿Te confirmo el pedido? 😊 Está listo para pasar a cocina.", BOTONES_RESUMEN);
    }
    // Pedido que no ha salido: alerta a cocina
    const p = c.pedido;
    // Nequi sin pantallazo a los 10 min: un recordatorio al cliente
    if (p && p.pago === "nequi" && p.estado === "recibido" && !p.comprobante && !p.pagoVerificado && !p.recordoComprobante && !c.humano && t - p.ts > T.recordarConfirmacion) {
      p.recordoComprobante = true;
      await enviarTexto(c.num, `¿Ya hiciste la transferencia de ${pesos(p.total)} al Nequi ${NEQUI}? 💜 Cuando puedas, mándame el pantallazo por aquí 📸`);
    }
    if (p && p.estado === "recibido" && !p.alertado && t - p.ts > T.alertaPedido) {
      p.alertado = true;
      await avisarEquipo(`⏰ El pedido #${p.codigo} lleva ${minutosDesde(p.ts)} min y no ha salido.\nCuando salga: /salio ${p.codigo}`, EQUIPO, botonesPedido(p));
    }
    // Limpieza de memoria
    const activo = p && ["recibido", "en_camino"].includes(p.estado);
    if (t - c.ultimaActividad > T.limpieza && !activo && !c.humano) {
      clientes.delete(c.num);
      for (const [cod, num] of porCodigo) if (num === c.num) porCodigo.delete(cod);
    }
  }
}
const reloj = setInterval(() => revisarPendientes().catch((e) => console.error("Error en revisión:", e.message)), 30 * 1000);
reloj.unref?.();

// ======================= RECEPCIÓN DE MENSAJES =======================
const vistos = new Set();
function yaVisto(id) {
  if (vistos.has(id)) return true;
  vistos.add(id);
  if (vistos.size > 3000) vistos.delete(vistos.values().next().value);
  return false;
}

const colas = new Map();
function encolar(clave, tarea) {
  const previa = colas.get(clave) || Promise.resolve();
  const siguiente = previa.then(tarea).catch((e) => console.error(`Error atendiendo ${clave}:`, e?.response?.data || e?.message || e));
  colas.set(clave, siguiente);
  siguiente.then(() => {
    if (colas.get(clave) === siguiente) colas.delete(clave);
  });
  return siguiente;
}

async function turnoSeguro(c, entrada) {
  try {
    await procesarTurno(c, entrada);
  } catch (e) {
    console.error(`Error procesando a ${c.num}:`, e?.response?.data || e?.message || e);
    c.fallos++;
    await responder(c, "Uy, tuve un problema por un momento 😅 ¿Me repites, por favor?").catch(() => {});
  }
}

const rafagas = new Map();
function acumular(c, texto) {
  let b = rafagas.get(c.num);
  if (!b) {
    b = { partes: [], timer: null };
    rafagas.set(c.num, b);
  }
  b.partes.push(texto);
  clearTimeout(b.timer);
  b.timer = setTimeout(() => {
    rafagas.delete(c.num);
    const unido = b.partes.filter(Boolean).join("\n");
    encolar(c.num, () => turnoSeguro(c, { texto: unido }));
  }, T.rafaga);
}

// Link de Google Maps pegado en el chat → coordenadas (sirve "Compartir ubicación" de Maps y los links cortos maps.app.goo.gl)
const HOST_MAPA = /^(www\.)?(google\.[a-z.]+|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl|g\.co)$/i;
function coordsDeUrl(u) {
  const t = decodeURIComponent(String(u));
  const m =
    t.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/) ||
    t.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/) ||
    t.match(/[?&](?:q|ll|query|destination|daddr|center)=(-?\d{1,3}\.\d+)[, +]+(-?\d{1,3}\.\d+)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
async function coordenadasDeTexto(texto) {
  const url = String(texto || "").match(/https?:\/\/[^\s]+/i)?.[0];
  if (!url) return null;
  try {
    let actual = url.replace(/[)\].,;]+$/, "");
    for (let i = 0; i < 5; i++) {
      const host = new URL(actual).hostname;
      if (!HOST_MAPA.test(host)) return null;
      const directo = coordsDeUrl(actual);
      if (directo) return directo;
      const r = await axios.get(actual, { maxRedirects: 0, validateStatus: () => true, timeout: 6000, responseType: "stream" });
      r.data.destroy();
      const sig = r.headers?.location;
      if (!sig) return null;
      actual = new URL(sig, actual).toString();
    }
  } catch {
    /* link raro o sin respuesta: el bot sigue como si fuera texto normal */
  }
  return null;
}

async function recibir(m, nombrePerfil, contacto = null) {
  if (!m?.id || yaVisto(m.id)) return;
  // Con número visible llega "from"; si la persona ocultó su número, llega solo "from_user_id" (ID tipo "CO.123…")
  const num = m.from || contacto?.wa_id || m.from_user_id || contacto?.user_id;
  if (!num) return console.warn("Mensaje sin remitente, ignorado");
  console.log(`Mensaje recibido de ${num} (${m.type})`);
  const esEquipo = EQUIPO.includes(num);
  if (esEquipo) encolar(`equipo:${num}`, () => reenviarPendientes(num));
  const textoPlano = m.type === "text" ? String(m.text?.body || "") : "";

  // Comandos del equipo: empiezan con / o #. Cualquier otro mensaje del equipo se atiende como cliente (sirve para probar).
  if (esEquipo && /^\s*[/#]/.test(textoPlano)) return encolar(`equipo:${num}`, () => comandoEquipo(num, textoPlano));
  if (esEquipo && m.type === "interactive") {
    const rid = String((m.interactive?.button_reply || m.interactive?.list_reply || {}).id || "");
    if (rid.startsWith("cmd:")) return encolar(`equipo:${num}`, () => comandoEquipo(num, comandoDeBoton(rid)));
  }

  // "Mi código" desde la página: se le manda el código de verificación y no pasa al bot
  if (!esEquipo && textoPlano && /confirmo/i.test(textoPlano) && (await confirmoCelular(num, textoPlano))) return marcarLeido(m.id);

  const c = obtenerCliente(num, nombrePerfil);
  c.ultimoMensajeProcesado = m.id;
  marcarLeido(m.id);

  switch (m.type) {
    case "text": {
      const coords = await coordenadasDeTexto(textoPlano);
      if (coords) {
        c.ubicacion = coords;
        const resto = textoPlano.replace(/https?:\/\/[^\s]+/gi, "").trim();
        const texto = `[Envié mi ubicación: ${mapa(coords)}]${resto ? " " + resto : ""}`;
        if (rafagas.has(num)) return acumular(c, texto);
        return encolar(num, () => turnoSeguro(c, { ubicacion: true, texto }));
      }
      return acumular(c, textoPlano);
    }
    case "audio": {
      const transcrito = await transcribirAudio(m.audio?.id);
      console.log("Transcrito:", transcrito || "(vacío)");
      if (!transcrito) return encolar(num, () => responder(c, "Uy, no alcancé a escuchar bien tu nota de voz 😅 ¿Me la repites o me escribes?"));
      return acumular(c, transcrito);
    }
    case "interactive": {
      const resp = m.interactive?.button_reply || m.interactive?.list_reply || {};
      const id = String(resp.id || "");
      // Doble toque: WhatsApp manda dos mensajes con ids distintos, pero mismo botón del mismo mensaje
      const toque = `${m.context?.id || ""}|${id}`;
      if (m.context?.id && (c.botonesUsados || []).includes(toque)) return console.log(`Botón repetido de ${num} ignorado (${id})`);
      c.botonesUsados = [...(c.botonesUsados || []), toque].slice(-30);
      // ¿Tocó un botón de un mensaje de un pedido anterior? (WhatsApp dice a qué mensaje responde)
      const rondaBoton = rondaDeMensaje.get(m.context?.id);
      const viejo = rondaBoton !== undefined && rondaBoton < (c.ronda || 0);
      if (id.startsWith("prod:") && PRODUCTOS[id.slice(5)]) {
        return encolar(num, () => turnoSeguro(c, { producto: id.slice(5), texto: `Quiero ${PRODUCTOS[id.slice(5)].nombre}`, viejo }));
      }
      return encolar(num, () => turnoSeguro(c, { boton: id, texto: resp.title || "", viejo }));
    }
    case "button":
      return acumular(c, m.button?.text || "");
    case "location": {
      const l = m.location || {};
      if (l.latitude == null || l.longitude == null) return;
      c.ubicacion = { lat: l.latitude, lng: l.longitude };
      if (!c.direccion && l.address) c.direccion = cortar(String(l.address), 120); // la dirección que trae el pin evita volver a preguntarla
      const texto = `[Envié mi ubicación${l.address ? ` (${l.address})` : l.name ? ` (${l.name})` : ""}: ${mapa(c.ubicacion)}]`;
      // Si venía escribiendo, se junta con sus mensajes; si no, se atiende de una
      if (rafagas.has(num)) return acumular(c, texto);
      return encolar(num, () => turnoSeguro(c, { ubicacion: true, texto }));
    }
    case "order": {
      // Carrito enviado desde un catálogo de WhatsApp (si algún día conectas uno con los mismos id de menu.js)
      const items = (m.order?.product_items || []).map((i) => ({ id: i.product_retailer_id, cantidad: i.quantity, nota: "" }));
      return encolar(num, () => turnoSeguro(c, { carritoCatalogo: items, texto: "[Envió un carrito del catálogo]" }));
    }
    case "image":
    case "document":
    case "video":
      return encolar(num, () => manejarArchivo(c, m));
    case "reaction": {
      const emoji = norm(m.reaction?.emoji || "");
      if (c.estado === "esperando_confirmacion" && ["👍", "✅", "👌", "🙌", "❤", "🫶"].includes(emoji)) {
        return encolar(num, () => turnoSeguro(c, { boton: "confirmar", texto: m.reaction.emoji }));
      }
      return; // las demás reacciones se ignoran
    }
    case "sticker":
      return encolar(num, () => responderSticker(c));
    default:
      return encolar(num, () => responder(c, "Por ahora te entiendo mejor por texto o nota de voz 😊"));
  }
}

// Sticker sin pedido en curso: se responde con un meme y la lista para pedir. En medio de un pedido se ignora.
async function responderSticker(c) {
  reiniciarSiHaceFalta(c);
  if (c.humano || !abierto()) return;
  const enCurso = c.carrito.length || c.estado !== "armando" || (c.pedido && ["recibido", "en_camino"].includes(c.pedido.estado));
  if (enCurso) return;
  c.ultimaActividad = ahora();
  const yaLosVio = memesDe("sticker").every((f) => (memesVistosPorCliente.get(c.num) || []).includes(f));
  const conMeme = !yaLosVio && (await memeAntes(c, "sticker"));
  if (!c.menuEnviado || ahora() - c.menuEnviado > MENU_RECIENTE) return enviarMenu(c, conMeme ? "Mientras tanto, mira lo que tenemos 😋" : `¡Hola! Mira lo que tenemos hoy en ${MARCA} ${EMOJI}`);
  if (conMeme) {
    const texto = `¿Qué se te antoja? ${EMOJI} Elige aquí`;
    recordar(c, "assistant", texto);
    return enviarLista(c, texto);
  }
}

async function manejarArchivo(c, m) {
  const tipo = m.type;
  const media = m[tipo] || {};
  const codigo = codigoDe(c);
  const p = c.pedido;
  const esComprobante = (p?.pago || c.pago) === "nequi";
  let caption = `📎 #${codigo} ${c.nombre || ""} (${enlaceCliente(c)}) envió ${tipo === "image" ? "una imagen" : "un archivo"}`;
  if (esComprobante) caption += " — posible comprobante de Nequi";
  if (media.caption) caption += `: “${media.caption}”`;
  if (p) caption += `\nPedido #${p.codigo}: total ${pesos(p.total)}`;
  if (esComprobante && p) {
    caption += `\n\n👉 Revisa en TU app de Nequi que llegaron ${pesos(p.total)} (valor exacto, hora y quién envía). El pantallazo solo no basta.\n✅ Llegó: /pagook ${p.codigo}\n❌ No llegó: /pagomal ${p.codigo}`;
  }
  caption += `\nResponde: #${codigo} tu mensaje`;

  if (c.humano) {
    await reenviarArchivo(media, tipo, caption, c.humano.escalado || !COCINA ? EQUIPO : [COCINA]);
    if (esComprobante && p && !p.pagoVerificado) {
      await avisarEquipo(`💜 ¿Llegaron ${pesos(p.total)} del #${p.codigo} a tu Nequi?`, c.humano.escalado || !COCINA ? EQUIPO : [COCINA], botonesPedido(p));
    }
    c.humano.ultimoMsgCliente = ahora();
    if (!c.humano.esperandoDesde) c.humano.esperandoDesde = ahora();
    return;
  }
  await reenviarArchivo(media, tipo, caption, EQUIPO);
  if (esComprobante && p && !p.pagoVerificado) await avisarEquipo(`💜 ¿Llegaron ${pesos(p.total)} del #${p.codigo} a tu Nequi?`, EQUIPO, botonesPedido(p));
  if (esComprobante) {
    if (p) {
      p.comprobante = true;
      if (p.pagoVerificado) return responder(c, "¡Recibido! Tu pago ya está confirmado 💜");
      return responder(c, "¡Recibido! Tu pedido ya está en cocina 👩‍🍳 y estamos verificando el pago. Te aviso apenas quede confirmado 💜");
    }
    c.comprobantePrevio = true;
    return responder(c, "¡Recibido! Apenas confirmes el pedido lo verificamos 💜");
  }
  return pasarAHumano(c, `Envió ${tipo === "image" ? "una imagen" : "un archivo"}`, {
    tipo: "persona",
    mensaje: `¡Recibido! Se lo paso ${A_QUIEN} para que lo revise. Te escribe en unos minutos.`,
  });
}

// ======================= SEPARAR DESDE LA PÁGINA WEB + LUZ ESP32 =======================
// El estudiante entra a la página, elige, dice en cuánto llega y toca "Separar". Paga al recoger.
// Cocina recibe el aviso por WhatsApp y la luz del ESP32 se prende cuando toca empezar a cocinar
// (hora de llegada − minutos de preparación): ni se demora cuando llega, ni se enfría esperando.
const SEP = NEGOCIO.separar || {};
let SEPARAR_ACTIVO = SEP.activo !== false;
let MIN_PREPARACION = Number(SEP.minutosPreparacion) || 8;
const OPCIONES_LLEGADA = (SEP.opcionesLlegada || [0, 10, 15, 20, 30, 45, 60]).map(Number).filter((n) => n >= 0 && n <= 180);
const MAX_ACTIVOS_POR_PERSONA = Number(SEP.maximoPorPersona) || 2;
const MAX_UNIDADES_WEB = Number(SEP.maximoUnidades) || 15;
const MIN_NO_RECOGIDO = Number(SEP.minutosNoRecogido) || 40; // pasa la hora de llegada + esto: se avisa a cocina
// CUPOS: la cocina es una sola persona. La página no puede prometer más de lo que se alcanza a freír,
// y debe dejar espacio a los que piden en el mostrador. Se cuentan por franja de la HORA DE COCINAR.
const MIN_FRANJA = Math.max(5, Number(SEP.minutosFranja) || 10);
let CUPOS_FRANJA = Math.max(0, Number(SEP.cuposPorFranja ?? 3)); // 0 = sin límite
// Pago anticipado: enlace de Bre-B (o del banco). El cliente paga, sube el pantallazo y alguien lo confirma en la cocina.
let ENLACE_PAGO = String(NEGOCIO.enlacePago || env.ENLACE_PAGO || "").trim();
let NOMBRE_PAGO = String(NEGOCIO.nombrePago || "Bre-B").trim();
const CARPETA_COMPROBANTES = () => path.join(CARPETA_DATOS, "comprobantes");
const UNIDADES_PEDIDO_GRANDE = Number(SEP.unidadesPedidoGrande) || 4; // más que esto ocupa 2 cupos
const CLAVE_ESP32 = String(env.ESP32_CLAVE || "").trim();
let CLAVE_COCINA_WEB = String(env.COCINA_CLAVE || env.ESP32_CLAVE || "").trim();

let separados = []; // pedidos separados desde la página (se guardan en estado.json)
const separadoPorCodigo = (n) => separados.find((s) => s.codigo === Number(n));
const separadoActivo = (s) => ["nuevo", "preparando", "listo"].includes(s.estado);
// Momento en que cocina debe empezar a prepararlo
const horaDeCocinar = (s) => s.llegada - MIN_PREPARACION * MIN;
const franjaDe = (ts) => Math.floor(Math.max(ts, ahora()) / (MIN_FRANJA * MIN)); // si ya pasó su hora, ocupa la franja de ahora
const cuposQueOcupa = (items) => (unidades(items) > UNIDADES_PEDIDO_GRANDE ? 2 : 1);
// Cupos que quedan en la franja en que habría que cocinar a alguien que llega en "llegaEn" minutos
function cuposLibres(llegaEn) {
  if (!CUPOS_FRANJA) return 99;
  const franja = franjaDe(ahora() + (llegaEn - MIN_PREPARACION) * MIN);
  const ocupados = separados
    .filter((s) => ["nuevo", "preparando"].includes(s.estado) && franjaDe(horaDeCocinar(s)) === franja)
    .reduce((t, s) => t + cuposQueOcupa(s.items), 0);
  return Math.max(0, CUPOS_FRANJA - ocupados);
}
const estadoCupos = () => ({ opciones: OPCIONES_LLEGADA.map((m) => ({ min: m, libres: cuposLibres(m) })) });
const fmtHoraTs = (ts) =>
  new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(ts));

function datosMenuWeb(caja = false) {
  const productos = IDS.filter((id) => !oculto(id) && (caja || !soloCaja(id))).map((id) => {
    const p = PRODUCTOS[id];
    return {
      id,
      nombre: p.nombre,
      precio: Number(p.precio) || 0,
      categoria: p.categoria || "",
      descripcion: p.descripcion || "",
      opciones: p.opciones || [],
      agotado: caja ? agotadoEnCaja(id) : agotados.has(id),
      soloCaja: soloCaja(id),
      esAdicion: esAdicion(id),
      esBebida: esBebida(id),
      corto: p.corto || "",
      llevaSalsas: llevaSalsas(id),
      etiqueta: esAdicion(id) ? etiquetaAdicion(id) : "",
      adiciones: adicionesDe(id),
    };
  });
  return {
    marca: MARCA,
    emoji: EMOJI,
    lema: LEMA,
    abierto: abierto() && SEPARAR_ACTIVO,
    mensajeCerrado: !SEPARAR_ACTIVO ? "Por ahora no se puede separar desde la página." : abierto() ? "" : mensajeCerrado(),
    direccionLocal: LOCAL,
    telefono: soloDigitos(NEGOCIO.telefonoPublico || NEGOCIO.telefono),
    horario: siempreAbierto() ? "" : textoHorario(),
    enlaceMaps: String(NEGOCIO.enlaceGoogleMaps || "").trim(),
    enlaceResena: String(NEGOCIO.enlaceResena || NEGOCIO.enlaceGoogleMaps || "").trim(),
    instagram: USUARIO_IG,
    google: { ...GOOGLE },
    nequi: NEQUI,
    whatsapp: WHATSAPP_BOT,
    opcionesLlegada: OPCIONES_LLEGADA,
    cupos: estadoCupos().opciones,
    salsas: SALSAS.incluidas || [],
    minutosPreparacion: MIN_PREPARACION,
    productos,
  };
}

function estadoPublico(s) {
  return {
    codigo: s.codigo,
    nombre: s.nombre,
    lista: s.lista,
    notas: s.notas || "",
    total: s.total,
    debe: s.debe || 0,
    estado: s.estado,
    llegada: s.llegada,
    horaLlegada: fmtHoraTs(s.llegada),
    direccionLocal: LOCAL,
    pago: s.pago || "al_recoger",
    enlacePago: ENLACE_PAGO,
    nombrePago: NOMBRE_PAGO,
    // Para la pantalla de "pedido separado": productos con precio, mapa y WhatsApp del local (lo atiende una persona)
    items: (s.items || []).map((i) => {
      const p = PRODUCTOS[i.id];
      const adic = (i.adiciones || []).map((a) => ` + ${a.cantidad > 1 ? a.cantidad + " " : ""}${etiquetaAdicion(a.id)}`).join("");
      const unidad = (Number(p?.precio) || 0) + (i.adiciones || []).reduce((t, a) => t + (Number(PRODUCTOS[a.id]?.precio) || 0) * a.cantidad, 0);
      return { cantidad: i.cantidad, nombre: (p ? nombreItem(i) : i.id) + adic, subtotal: s.gratis ? 0 : unidad * i.cantidad };
    }),
    gps: LOCAL_GPS,
    enlaceMaps: String(NEGOCIO.enlaceGoogleMaps || "").trim(),
    telefonoLocal: soloDigitos(NEGOCIO.telefonoPublico || NEGOCIO.telefono),
  };
}

function armarItems(lista, { notaLibre = false } = {}) {
  const items = [];
  const seAcabo = notaLibre ? agotadoEnCaja : (id) => agotados.has(id); // notaLibre = caja: ahí sí se vende lo de "solo caja"
  for (const it of Array.isArray(lista) ? lista.slice(0, 30) : []) {
    const p = PRODUCTOS[it?.id];
    const cantidad = Math.min(15, Math.floor(Number(it?.cantidad)));
    if (!p || esAdicion(it.id) || !(cantidad > 0)) continue; // las adiciones solo van dentro de un producto
    if (seAcabo(it.id)) return { error: soloCaja(it.id) && !oculto(it.id) ? `${p.nombre} solo se vende en el local.` : `${p.nombre} se agotó por hoy 😔 Quítalo y vuelve a intentar.` };
    if (it.opcion && saboresDe(it.id).includes(it.opcion) && !saborDisponible(it.id, it.opcion))
      return { error: `${p.nombre} ${it.opcion} se acabó 😔 Elige otro sabor.` };
    const opcion = (p.opciones || []).includes(it.opcion) ? it.opcion : "";
    // Las adiciones son POR UNIDAD: "2x Lomo papa + queso" = las dos llevan queso
    const adiciones = [];
    for (const a of Array.isArray(it.adiciones) ? it.adiciones.slice(0, 10) : []) {
      const n = Math.min(3, Math.floor(Number(a?.cantidad)));
      if (!adicionesDe(it.id).includes(a?.id) || !(n > 0)) continue;
      if (seAcabo(a.id)) return { error: `La ${PRODUCTOS[a.id].nombre.toLowerCase()} se agotó por hoy 😔` };
      const ya = adiciones.find((x) => x.id === a.id);
      if (ya) ya.cantidad += n;
      else adiciones.push({ id: a.id, cantidad: n });
    }
    // Salsas de esta unidad: solo se dice lo distinto a "todas" ("sin piña", "SIN SALSAS", "solo tomate")
    let salsas = "";
    if (llevaSalsas(it.id) && Array.isArray(it.salsas)) {
      const todas = SALSAS.incluidas;
      const si = todas.filter((x) => it.salsas.includes(x));
      const no = todas.filter((x) => !si.includes(x));
      salsas = !no.length ? "" : !si.length ? "SIN SALSAS" : no.length <= si.length ? `sin ${no.join(", ").toLowerCase()}` : `solo ${si.join(", ").toLowerCase()}`;
    }
    // En caja se escribe a mano lo especial de cada unidad ("sin piña", "bien tostada")
    if (notaLibre && it.nota) salsas = [salsas, cortar(String(it.nota).replace(/\s+/g, " ").trim(), 60)].filter(Boolean).join(", ");
    const previo = items.find((x) => x.id === it.id && x.nota === opcion && x.salsas === salsas && JSON.stringify(x.adiciones) === JSON.stringify(adiciones));
    if (previo) previo.cantidad += cantidad;
    else items.push({ id: it.id, cantidad, nota: opcion, adiciones, salsas });
  }
  return { items };
}

function crearSeparado(body, ip, { sinCodigo = false } = {}) {
  if (!SEPARAR_ACTIVO) return { error: "Por ahora no se puede separar desde la página." };
  if (!abierto()) return { error: mensajeCerrado() };
  const nombre = cortar(String(body?.nombre || "").replace(/\s+/g, " ").trim(), 40);
  if (nombre.length < 2) return { error: "Escribe tu nombre para saber de quién es el pedido." };
  let tel = soloDigitos(body?.telefono);
  if (tel.length === 10) tel = "57" + tel;
  if (!/^57\d{10}$/.test(tel)) return { error: "Escribe tu celular (10 números) por si hay que avisarte algo." };
  const llegaEn = Number(body?.llegaEn);
  if (!OPCIONES_LLEGADA.includes(llegaEn)) return { error: "Elige en cuánto tiempo llegas." };

  const armado = armarItems(body?.items);
  if (armado.error) return armado;
  const items = armado.items;
  if (!items.length) return { error: "Elige al menos un producto." };
  if (unidades(items) > MAX_UNIDADES_WEB)
    return { error: `Para más de ${MAX_UNIDADES_WEB} unidades escríbenos por WhatsApp y lo cuadramos 😊` };

  if (cuposLibres(llegaEn) < cuposQueOcupa(items)) {
    const otra = OPCIONES_LLEGADA.find((m) => m > llegaEn && cuposLibres(m) >= cuposQueOcupa(items));
    return {
      error: otra != null
        ? `A esa hora ya tenemos la cocina llena 🔥 Elige ${otra} min o más y te lo tenemos recién hecho.`
        : "Ahorita tenemos la cocina llena 🔥 Ven y pide en el local, o intenta en un ratico.",
      cupos: estadoCupos().opciones,
    };
  }

  if (celulares[tel]?.bloqueado) {
    console.log(`📵 Pedido de la página rechazado: ${tel} está bloqueado`);
    return { error: "Por ahora no podemos recibir tu pedido por la página 🙏 Escríbenos por WhatsApp o ven al local y te atendemos." };
  }
  const activosMios = separados.filter((s) => separadoActivo(s) && s.telefono === tel);
  if (activosMios.length >= MAX_ACTIVOS_POR_PERSONA)
    return { error: "Ya tienes pedidos separados pendientes. Recógelos primero o escríbenos por WhatsApp." };
  // Celular nuevo: primero se comprueba con un código por WhatsApp (así nadie separa con un número inventado)
  if (necesitaCodigo(tel) && !sinCodigo) {
    if (!body?.codigo) return { necesitaCodigo: true, tel };
    const error = revisarCodigo(tel, body.codigo);
    if (error) return { error, codigoMalo: true };
  }

  const precioDe = (id) => Number(PRODUCTOS[id].precio) || 0;
  const subtotal = items.reduce((t, i) => t + (precioDe(i.id) + i.adiciones.reduce((u, a) => u + precioDe(a.id) * a.cantidad, 0)) * i.cantidad, 0);
  // "1x Lomo papa + queso + pollo, 1x Lomo papa, 1x Burrito"
  const lista = items
    .map((i) => `${i.cantidad}x ${nombreItem(i)}${i.adiciones.map((a) => ` + ${a.cantidad > 1 ? a.cantidad + " " : ""}${etiquetaAdicion(a.id)}`).join("")}${i.salsas ? ` — ${i.salsas}` : ""}`)
    .join("\n");
  const notas = cortar(String(body?.notas || "").replace(/\s+/g, " ").trim(), 120);
  const s = {
    codigo: ++contador,
    token: crypto.randomBytes(12).toString("hex"),
    nombre,
    telefono: tel,
    ip,
    items,
    lista,
    notas,
    total: subtotal,
    ts: ahora(),
    llegada: ahora() + llegaEn * MIN,
    origen: "web",
    pago: "al_recoger", // al_recoger → por_revisar (subió pantallazo) → ok / rechazado
    estado: "nuevo", // nuevo → preparando → listo → entregado (o cancelado)
    vistoLuz: false, // alguien en cocina ya tocó el botón del ESP32 (o marcó el pedido)
    alertado: false,
    actualizado: ahora(),
  };
  separados.push(s);
  venderInventario(s);
  guardarEstado();
  const cuando = llegaEn === 0 ? "YA MISMO (viene en camino)" : `en ${llegaEn} min (${fmtHoraTs(s.llegada)})`;
  const cocinar = llegaEn <= MIN_PREPARACION ? "🔥 Empieza YA" : `🔥 Empieza a las ${fmtHoraTs(horaDeCocinar(s))} (la luz se prende sola)`;
  avisarEquipo(
    `🧾 SEPARADO WEB #${s.codigo} — ${s.nombre}\n${s.lista}\n🥫 Salsas: todas, salvo lo que diga cada una${s.notas ? `\n📝 ${s.notas}` : ""}\nTOTAL: ${pesos(s.total)} (paga al recoger)\n🚶 Llega ${cuando}\n${cocinar}\n📱 wa.me/${tel}\n\nCuando esté listo: /listo ${s.codigo}`,
    EQUIPO,
    botonesSeparado(s)
  ).catch((e) => console.error("Aviso de separado:", e.message));
  return { ok: true, separado: s };
}

// PEDIDO DE CAJA: el que pide en el mostrador también entra a la cola, para que cocina no dependa de la memoria.
// Ocupa cupo igual que los de la página: si el mostrador está lleno, la página ofrece horas más tarde.
function crearPedidoCaja(body) {
  const armado = armarItems(body?.items, { notaLibre: true });
  if (armado.error) return armado;
  const items = armado.items;
  if (!items.length) return { error: "Toca al menos un producto." };
  const precioDe = (id) => Number(PRODUCTOS[id].precio) || 0;
  const total = items.reduce((t, i) => t + (precioDe(i.id) + i.adiciones.reduce((u, a) => u + precioDe(a.id) * a.cantidad, 0)) * i.cantidad, 0);
  // 🎁 Gratis (comida del equipo, cortesía, se quemó…): se cocina y descuenta inventario, pero no es venta
  const gratis = body?.pago === "gratis" ? cortar(String(body?.motivoGratis || "").replace(/\s+/g, " ").trim(), 80) : "";
  if (body?.pago === "gratis" && gratis.length < 3) return { error: "Escribe por qué es gratis (ej. comida del equipo)." };
  const codigo = ++contador;
  const s = {
    codigo,
    token: crypto.randomBytes(12).toString("hex"),
    nombre: cortar(String(body?.nombre || "").replace(/\s+/g, " ").trim(), 30) || `Caja #${codigo}`,
    telefono: "",
    items,
    lista: items
      .map((i) => `${i.cantidad}x ${nombreItem(i)}${i.adiciones.map((a) => ` + ${a.cantidad > 1 ? a.cantidad + " " : ""}${etiquetaAdicion(a.id)}`).join("")}${i.salsas ? ` — ${i.salsas}` : ""}`)
      .join("\n"),
    notas: cortar(String(body?.notas || "").replace(/\s+/g, " ").trim(), 120),
    total: gratis ? 0 : total,
    ts: ahora(),
    llegada: ahora() + MIN_PREPARACION * MIN, // está ahí esperando: se cocina ya
    origen: "caja",
    pago: gratis ? "ok" : ["ok", "al_recoger"].includes(body?.pago) ? body.pago : "al_recoger",
    metodo: !gratis && body?.pago === "ok" && ["efectivo", "transferencia"].includes(body?.metodo) ? body.metodo : "",
    ...(gratis ? { gratis, valorRegalado: total } : {}),
    estado: "nuevo",
    vistoLuz: false,
    alertado: true, // no se avisa "no lo recogió": está en el local
    actualizado: ahora(),
  };
  separados.push(s);
  venderInventario(s);
  guardarEstado();
  return { ok: true, separado: s };
}

// Una línea del pedido como texto: "1x Lomo papa + queso — sin piña"
const lineaItem = (i) => `${i.cantidad}x ${nombreItem(i)}${(i.adiciones || []).map((a) => ` + ${a.cantidad > 1 ? a.cantidad + " " : ""}${etiquetaAdicion(a.id)}`).join("")}${i.salsas ? ` — ${i.salsas}` : ""}`;

// CORREGIR un pedido (se ingresó mal): body.conservar = cuántas deja de cada línea que ya tenía (en orden),
// body.items = lo nuevo que se agrega. El inventario se devuelve y se vuelve a descontar con lo que queda.
function corregirPedido(s, body) {
  if (!s || !separadoActivo(s)) return { error: "Ese pedido ya no está en la cola." };
  const conservar = Array.isArray(body?.conservar) ? body.conservar : s.items.map((i) => i.cantidad);
  const quedan = [];
  s.items.forEach((i, k) => {
    const n = Math.max(0, Math.min(i.cantidad, Math.floor(Number(conservar[k] ?? i.cantidad)) || 0));
    if (n) quedan.push({ ...i, cantidad: n });
  });
  const armado = armarItems(body?.items, { notaLibre: true });
  if (armado.error) return armado;
  const nuevos = armado.items;
  if (!quedan.length && !nuevos.length) return { error: "El pedido quedaría vacío. Si no lo quiere, cancélalo con ❌." };
  const precioDe = (id) => Number(PRODUCTOS[id]?.precio) || 0;
  const valorDe = (l) => l.reduce((t, i) => t + (precioDe(i.id) + (i.adiciones || []).reduce((u, a) => u + precioDe(a.id) * a.cantidad, 0)) * i.cantidad, 0);
  const antes = s.total;
  const pagado = s.pago === "ok" ? antes : s.debe ? antes - s.debe : 0;
  // Inventario: se devuelve todo lo anterior y se descuenta lo que queda
  if (s.inv) moverInventario(s.items, -1);
  s.items = [...quedan, ...nuevos];
  if (s.inv) moverInventario(s.items, 1);
  s.total = valorDe(s.items);
  s.lista = s.items.map(lineaItem).join("\n");
  if (s.estado === "listo" && nuevos.some((i) => !esBebida(i.id))) { s.estado = "preparando"; s.vistoLuz = false; }
  if (s.gratis) { s.valorRegalado = s.total; s.total = 0; } // sigue siendo gratis
  // Plata: si ya había pagado algo, queda debiendo la diferencia o hay que devolverle
  s.devolver = 0;
  if (pagado > 0 && !s.gratis) {
    if (s.total > pagado) { s.pago = "al_recoger"; s.debe = s.total - pagado; }
    else { s.pago = "ok"; s.debe = 0; s.devolver = pagado - s.total; }
  }
  s.corregido = (s.corregido || 0) + 1;
  s.actualizado = ahora();
  guardarEstado();
  return { ok: true, antes, devolver: s.devolver };
}

// AGREGAR a un pedido que ya existe (pidió costillas y luego quiere gaseosa).
// Suma los productos, descuenta inventario solo de lo nuevo y, si ya había pagado, queda debiendo lo agregado.
function agregarAPedido(s, body) {
  if (!s || !separadoActivo(s)) return { error: "Ese pedido ya no está en la cola." };
  const armado = armarItems(body?.items, { notaLibre: true });
  if (armado.error) return armado;
  const nuevos = armado.items;
  if (!nuevos.length) return { error: "Toca al menos un producto." };
  const precioDe = (id) => Number(PRODUCTOS[id].precio) || 0;
  const valor = nuevos.reduce((t, i) => t + (precioDe(i.id) + i.adiciones.reduce((u, a) => u + precioDe(a.id) * a.cantidad, 0)) * i.cantidad, 0);
  if (s.inv) moverInventario(nuevos, 1); // lo de antes ya estaba descontado
  s.items = [...s.items, ...nuevos];
  if (s.gratis) s.valorRegalado = (s.valorRegalado || 0) + valor; // lo que se agrega a un gratis también es gratis
  else s.total += valor;
  s.lista = s.items
    .map((i) => `${i.cantidad}x ${nombreItem(i)}${i.adiciones.map((a) => ` + ${a.cantidad > 1 ? a.cantidad + " " : ""}${etiquetaAdicion(a.id)}`).join("")}${i.salsas ? ` — ${i.salsas}` : ""}`)
    .join("\n");
  // Si agregan comida a un pedido listo, vuelve a cocina; si es solo bebida, sigue como estaba
  if (s.estado === "listo" && nuevos.some((i) => !esBebida(i.id))) { s.estado = "preparando"; s.vistoLuz = false; }
  // Si ya había pagado, queda debiendo solo lo agregado (se cobra con los botones 💵 / 📲 de siempre)
  if (s.pago === "ok" && !s.gratis) { s.pago = "al_recoger"; s.debe = (s.debe || 0) + valor; }
  s.agregados = (s.agregados || 0) + 1;
  s.actualizado = ahora();
  guardarEstado();
  return { ok: true, valor };
}

// Pantallazo del pago: llega como JPG (la página lo achica antes de subirlo)
function guardarComprobante(s, dataUrl) {
  const m = String(dataUrl || "").match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return "Sube una foto o pantallazo del pago.";
  const buf = Buffer.from(m[1], "base64");
  if (buf.length < 2000 || buf.length > 1.5 * 1024 * 1024 || buf[0] !== 0xff || buf[1] !== 0xd8) return "La imagen no sirvió. Intenta con otro pantallazo.";
  if ((s.comprobantes || 0) >= 3) return "Ya subiste varios pantallazos. Si hay un problema, escríbenos.";
  fs.mkdirSync(CARPETA_COMPROBANTES(), { recursive: true });
  fs.writeFileSync(path.join(CARPETA_COMPROBANTES(), `${s.codigo}-${s.token}.jpg`), buf);
  s.comprobantes = (s.comprobantes || 0) + 1;
  s.pago = "por_revisar";
  s.pagoVisto = false;
  s.actualizado = ahora();
  guardarEstado();
  avisarEquipo(`💳 ${s.nombre} (#${s.codigo}) subió el pantallazo del pago: ${pesos(s.total)}.\nRevísalo en tu ${NOMBRE_PAGO} y confírmalo en la pantalla de cocina.`).catch(() => {});
  return "";
}
const archivoComprobante = (s) => path.join(CARPETA_COMPROBANTES(), `${s.codigo}-${s.token}.jpg`);

// Cola única de cocina, EN ORDEN: página, caja y WhatsApp. Primero lo que toca cocinar antes.
// Lo que hay que preparar de un pedido, para el resumen del cocinero: [{ n: "Salchipapa doble", c: 2, tipo: "comida" }]
function piezasCocina(items) {
  const out = [];
  for (const i of items || []) {
    const p = PRODUCTOS[i.id];
    if (!p) continue;
    const sabor = i.nota && saboresDe(i.id).includes(i.nota) ? ` ${i.nota}` : "";
    out.push({ n: (p.corto || p.nombre) + sabor, c: Number(i.cantidad) || 1, tipo: esBebida(i.id) ? "bebida" : esAdicion(i.id) ? "adicion" : "comida" });
    for (const a of i.adiciones || []) if (PRODUCTOS[a.id]) out.push({ n: "+ " + etiquetaAdicion(a.id), c: (Number(a.cantidad) || 1) * (Number(i.cantidad) || 1), tipo: "adicion" });
  }
  return out;
}

function colaCocina() {
  const t = ahora();
  const cola = separados.filter(separadoActivo).map((s) => ({
    ...estadoPublico(s),
    origen: s.origen || "web",
    telefono: s.telefono,
    cocinarA: fmtHoraTs(horaDeCocinar(s)),
    orden: Math.max(horaDeCocinar(s), s.ts),
    tocaCocinar: horaDeCocinar(s) <= t,
    comprobante: s.pago === "por_revisar" || (s.comprobantes > 0 && s.pago !== "al_recoger"),
    piezas: piezasCocina(s.items),
    lineas: (s.items || []).map((i) => ({ texto: lineaItem({ ...i, cantidad: 1 }).replace(/^1x /, ""), cantidad: i.cantidad, precio: (Number(PRODUCTOS[i.id]?.precio) || 0) + (i.adiciones || []).reduce((u, a) => u + (Number(PRODUCTOS[a.id]?.precio) || 0) * a.cantidad, 0) })),
    devolver: s.devolver || 0,
    gratis: s.gratis || "",
    valorRegalado: s.valorRegalado || 0,
  }));
  for (const c of clientes.values()) {
    const p = c.pedido;
    if (!p || p.estado !== "recibido") continue;
    cola.push({
      codigo: p.codigo,
      nombre: c.nombre || "Cliente",
      lista: p.lista,
      piezas: piezasCocina(p.items),
      notas: [p.salsas ? `Salsas: ${p.salsas}` : "", p.notas || ""].filter(Boolean).join(" · "),
      total: p.total,
      estado: "nuevo",
      origen: "whatsapp",
      entrega: p.entrega === "recoger" ? "recoger" : "domicilio",
      direccion: p.entrega === "recoger" ? "" : [p.barrio, p.direccion].filter(Boolean).join(", "),
      telefono: c.num,
      pago: p.pago === "nequi" ? (p.pagoVerificado ? "ok" : p.comprobante ? "por_revisar" : "pendiente") : "al_recoger",
      orden: p.ts,
      tocaCocinar: true,
      horaLlegada: "",
      cocinarA: fmtHoraTs(p.ts),
    });
  }
  cola.sort((a, b) => (a.estado === "listo") - (b.estado === "listo") || a.orden - b.orden);
  return cola;
}

function botonesSeparado(s) {
  if (s.estado === "nuevo" || s.estado === "preparando") return [[`cmd:listo:${s.codigo}`, "✅ Listo"], [`cmd:cancelar:${s.codigo}`, "❌ Cancelar"]];
  if (s.estado === "listo") return [[`cmd:entregado:${s.codigo}`, "🤝 Lo recogió"]];
  return [];
}


// ======================= 🔐 CÓDIGO POR WHATSAPP (celulares nuevos de la página) =======================
// La primera vez que un celular separa por la página, le llega un código de 4 números por WhatsApp.
// Con el código bien, el celular queda verificado y no se le vuelve a pedir.
// Se manda con la plantilla de autenticación de Meta (WA_PLANTILLA_CODIGO); si no hay plantilla aprobada,
// se intenta como mensaje normal (llega si el cliente le escribió al bot en las últimas 24 h) y, si tampoco,
// el cliente lo pide escribiéndole "código" al bot (eso siempre funciona: él escribe primero).
const VERIFICAR_CELULAR = env.VERIFICAR_CELULAR !== "no";
const PLANTILLA_CODIGO = String(env.WA_PLANTILLA_CODIGO || "codigo_verificacion").trim();
const IDIOMA_PLANTILLA = String(env.WA_PLANTILLA_IDIOMA || "es").trim();
const codigos = new Map(); // tel → { codigo, expira, intentos, envios: [ts] }
const MIN_CODIGO = 10; // minutos que dura un código
const esNumeroPrueba = (tel) => (NEGOCIO.numerosPrueba || []).some((n) => { const d = String(n).replace(/\D/g, ""); return d && (d.length === 10 ? "57" + d : d) === tel; });
const necesitaCodigo = (tel) => VERIFICAR_CELULAR && (esNumeroPrueba(tel) || (!celulares[tel]?.verificado && !(celulares[tel]?.recogidos > 0)));
function revisarCodigo(tel, dado) {
  const c = codigos.get(tel);
  if (!c || ahora() > c.expira) return "El código venció. Toca «Mandar otro código».";
  if (c.intentos >= 5) return "Muchos intentos. Toca «Mandar otro código».";
  if (String(dado).replace(/\D/g, "") !== c.codigo) { c.intentos++; return "Ese código no es. Revisa el WhatsApp e intenta otra vez."; }
  marcarVerificado(tel);
  return "";
}
function marcarVerificado(tel) {
  codigos.delete(tel);
  const cel = (celulares[tel] ||= { nombre: "", pedidos: 0, recogidos: 0, noVino: 0, cancelados: 0, ultimo: ahora(), bloqueado: false, porque: "" });
  cel.verificado = true;
  guardarEstado();
}
// Plan B sin plantilla: el cliente manda "Confirmo mi pedido … 1234" desde su WhatsApp (con un toque) y eso prueba que el número es suyo.
// Es gratis: como el cliente escribe primero, no hace falta plantilla aprobada por Meta.
const refsCodigo = new Map(); // ref (va a la página) → tel
let plantillaFallo = 0; // si la plantilla falló, no se reintenta durante 30 min
const fraseConfirmar = (codigo) => `Confirmo mi pedido en ${MARCA} 🔐 ${codigo}`;
// Crea (o reusa si sigue vigente) y manda el código. Devuelve { ok, por: "plantilla" | "mensaje" } o { ok: false, espera }
async function mandarCodigo(tel, { nuevo = false } = {}) {
  const t = ahora();
  let c = codigos.get(tel);
  const envios = (c?.envios || []).filter((x) => t - x < 60 * MIN);
  if (envios.length >= 4) return { ok: false, error: "Ya te mandamos varios códigos. Espera un rato o escríbenos por WhatsApp." };
  if (envios.length && t - envios.at(-1) < 30 * 1000) return { ok: true, por: c.por, yaEnviado: true }; // no repetir en menos de 30 s
  if (!c || nuevo || t > c.expira) c = { codigo: String(crypto.randomInt(0, 10000)).padStart(4, "0"), expira: t + MIN_CODIGO * MIN, intentos: 0 };
  c.envios = [...envios, t];
  codigos.set(tel, c);
  if (codigos.size > 5000) codigos.delete(codigos.keys().next().value);
  if (!WHATSAPP_TOKEN || !PHONE_ID) { console.log(`🔐 (sin WhatsApp configurado) código para ${tel}: ${c.codigo}`); return { ok: env.CODIGO_EN_LOG === "si", por: "log" }; } // CODIGO_EN_LOG=si solo para pruebas locales
  const conCliente = () => {
    // Sin plantilla: el cliente confirma escribiendo desde su WhatsApp (solo si hay número del bot para escribirle)
    if (!WHATSAPP_BOT) return null;
    c.por = "cliente";
    c.ref ||= crypto.randomBytes(9).toString("hex");
    refsCodigo.set(c.ref, tel);
    if (refsCodigo.size > 5000) refsCodigo.delete(refsCodigo.keys().next().value);
    return { ok: true, por: "cliente", ref: c.ref, frase: fraseConfirmar(c.codigo) };
  };
  if (t - plantillaFallo < 30 * MIN) {
    const b = conCliente();
    if (b) return b;
  }
  let r = await enviar(tel, {
    type: "template",
    template: {
      name: PLANTILLA_CODIGO,
      language: { code: IDIOMA_PLANTILLA },
      components: [
        { type: "body", parameters: [{ type: "text", text: c.codigo }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: c.codigo }] },
      ],
    },
  });
  if (r.ok) { c.por = "plantilla"; return { ok: true, por: "plantilla" }; }
  // Sin plantilla aprobada no se manda texto libre (Meta no lo entrega si el cliente no ha escrito en 24 h):
  // el cliente confirma escribiéndonos él. Si tampoco hay número del bot, el pedido pasa sin verificar.
  plantillaFallo = t;
  console.log(`🔐 Plantilla "${PLANTILLA_CODIGO}" no disponible: el cliente confirma por WhatsApp con un toque`);
  const b = conCliente();
  if (b) return b;
  codigos.delete(tel);
  return { ok: false, por: "" };
}
// Al confirmar, el pedido se separa aquí mismo (no depende de que la página siga abierta) y se le manda el link
const tokenPorRef = new Map(); // ref → token del pedido ya separado
async function confirmarYSeparar(tel, x, aQuien) {
  const espera = x.pedido;
  marcarVerificado(tel);
  let token = "";
  if (espera) {
    const r = crearSeparado(espera.body, espera.ip, { sinCodigo: true });
    if (!r.error) {
      token = r.separado.token;
      anotarCelular(r.separado, "pedidos");
      if (x.ref) tokenPorRef.set(x.ref, token);
      if (tokenPorRef.size > 5000) tokenPorRef.delete(tokenPorRef.keys().next().value);
    } else console.log(`🔐 ${tel} confirmó pero no se pudo separar: ${r.error}`);
  }
  // El cliente nos escribió: WhatsApp deja contestarle 24 h gratis. Se guarda para avisarle (con memes) cómo va su pedido.
  if (celulares[tel]) celulares[tel].wa = { a: aQuien, desde: ahora() };
  const link = urlPublica ? `${urlPublica}/${token ? `?pedido=${token}` : ""}` : "";
  if (token) {
    const cm = obtenerCliente(aQuien, espera?.body?.nombre || "");
    cm.memesPedido = 0; // pedido nuevo de la página: sus memes cuentan desde cero
    await memeAntes(cm, "confirmado");
  }
  await enviarTexto(aQuien, token
    ? `✅ ¡Listo! Tu pedido quedó separado 🍟\n\nMíralo aquí 👇\n${link}`
    : `✅ ¡Listo! Número confirmado.${link ? `\n\nToca aquí para terminar tu pedido 👇\n${link}` : ""}`);
}
// Llega "Confirmo mi pedido en Papayán 🔐 1234": si es del mismo número que puso en la página, queda verificado
async function confirmoCelular(num, texto) {
  if (texto.length > 120 || !/confirmo/i.test(texto)) return false;
  const dado = (texto.match(/\b(\d{4})\b/) || [])[1];
  if (!dado) return false;
  const c = codigos.get(num);
  if (c && ahora() <= c.expira && c.codigo === dado) {
    console.log(`🔐 ${num} confirmó su número por WhatsApp`);
    await confirmarYSeparar(num, c, num);
    return true;
  }
  // WhatsApp a veces oculta el número y manda un ID anónimo ("CO.123…"): no se puede comparar el número,
  // así que vale el código correcto y ese WhatsApp queda asociado al celular del pedido.
  if (!/^\d+$/.test(num)) {
    for (const [tel, x] of codigos) {
      if (x.codigo === dado && ahora() <= x.expira) {
        console.log(`🔐 ${tel} confirmó desde un WhatsApp con número oculto (${num})`);
        await confirmarYSeparar(tel, x, num);
        celulares[tel].whatsappOculto = num;
        return true;
      }
    }
  }
  // El código es de otro número: escribió desde un WhatsApp distinto al que puso en la página
  for (const [tel, x] of codigos) {
    if (x.codigo === dado && ahora() <= x.expira) {
      await enviarTexto(num, `😅 Este WhatsApp no es el número que pusiste en la página (el que termina en ${tel.slice(-4)}).\nConfirma desde ese WhatsApp, o en la página toca «Cambiar número» y pon este.`);
      return true;
    }
  }
  await enviarTexto(num, `Ese código ya venció 🙈 Vuelve a la página y toca «Separar» otra vez.`);
  return true;
}

// ======================= 📵 HISTORIAL POR CELULAR (pedidos de la página) =======================
// Cuántas veces pidió, recogió, no vino o canceló. Quien no viene varias veces queda bloqueado para separar por la página
// (puede seguir pidiendo por WhatsApp o en el local). Se ve y se cambia en /admin → 🏪 Local.
let celulares = {}; // "573001234567" → { nombre, pedidos, recogidos, noVino, cancelados, ultimo, bloqueado, porque, cuando }
const BLOQUEO_NO_VINO = 2; // a las 2 veces que no viene (si no ha recogido más de lo que ha fallado)
function anotarCelular(s, que) {
  const tel = s?.telefono;
  if (!tel || s.origen === "caja" || s.origen === "whatsapp") return;
  const c = (celulares[tel] ||= { nombre: "", pedidos: 0, recogidos: 0, noVino: 0, cancelados: 0, ultimo: 0, bloqueado: false, porque: "" });
  if (s.nombre) c.nombre = s.nombre;
  c.ultimo = ahora();
  c[que] = (c[que] || 0) + 1;
  if (que === "noVino" && !c.bloqueado && c.noVino >= BLOQUEO_NO_VINO && c.noVino > c.recogidos) {
    c.bloqueado = true;
    c.porque = "auto";
    c.cuando = ahora();
    console.log(`📵 ${tel} bloqueado solo: no vino ${c.noVino} veces`);
    avisarEquipo(`📵 ${c.nombre || "Un cliente"} (wa.me/${tel}) quedó bloqueado en la página: separó y no vino ${c.noVino} veces. Puede seguir pidiendo por WhatsApp o en el local. Para desbloquearlo: /admin → 🏪 Local.`).catch(() => {});
  }
  guardarEstado();
}
const normalizarCel = (t) => { const d = soloDigitos(t); return d.length === 10 ? "57" + d : d; };
function verCelulares() {
  return Object.entries(celulares)
    .map(([tel, c]) => ({ tel, ...c }))
    .sort((a, b) => (b.bloqueado - a.bloqueado) || (b.noVino - a.noVino) || (b.ultimo - a.ultimo));
}

// Comandos de cocina (/listo, /salio, /entregado, /cancelar, /visto) cuando el número es de un separado web
// Avisos por WhatsApp a quien separó en la página y confirmó su número (dentro de las 24 h que WhatsApp permite)
async function avisarSeparado(s, momento, texto) {
  if (s.origen === "caja") return;
  const w = celulares[s.telefono]?.wa;
  if (!w?.a || ahora() - w.desde > 23 * 60 * MIN) return;
  try {
    const c = obtenerCliente(w.a, s.nombre);
    // Cada momento del pedido de la página (confirmado, entregado, cancelado) pasa con minutos de diferencia: su meme no compite con el anterior
    if (momento) { c.memesPedido = 0; await memeAntes(c, momento); }
    await enviarTexto(w.a, texto);
  } catch (e) { console.error("Aviso de separado:", e.message); }
}
async function comandoSeparado(cmd, arg, responderA) {
  if (cmd === "visto" || cmd === "luz") {
    const n = apagarLuz();
    return responderA(n ? `💡 Luz apagada: ${n} pedido(s) marcados como vistos.` : "💡 No había nada prendiendo la luz.");
  }
  const [num, ...resto] = arg.split(/\s+/);
  const s = separadoPorCodigo(num);
  if (!s) return false;
  s.actualizado = ahora();
  s.vistoLuz = true;
  if (cmd === "listo" || cmd === "salio") {
    const antes = s.estado;
    s.estado = "listo";
    s.listoEn = ahora();
    if (antes !== "listo") avisarSeparado(s, null, `🍟 ¡Tu pedido #${s.codigo} está listo! Pasa a recogerlo calientico 😋\nDices tu nombre o el número #${s.codigo}.`);
    return responderA(s.origen === "caja" ? `✅ #${s.codigo} ${s.nombre} listo.` : `✅ Separado #${s.codigo} listo. ${s.nombre} lo ve en la página.`, botonesSeparado(s));
  }
  if (cmd === "entregado") {
    if (s.estado !== "entregado") {
      anotarCelular(s, "recogidos");
      const resena = String(NEGOCIO.enlaceResena || NEGOCIO.enlaceGoogleMaps || "").trim();
      avisarSeparado(s, esDeNoche() ? "entregado_noche" : "entregado", `¡Gracias por venir! Que lo disfrutes 💛${resena ? `\n\n⭐ Si te gustó, nos ayudas mucho con una reseña:\n${resena}` : ""}`);
    }
    s.estado = "entregado";
    return responderA(`🤝 Separado #${s.codigo} entregado.`);
  }
  if (cmd === "cancelar") {
    const yaCerrado = s.estado === "cancelado";
    s.estado = "cancelado";
    devolverInventario(s);
    s.motivo = resto.join(" ").trim();
    if (!yaCerrado) anotarCelular(s, s.motivo === "novino" ? "noVino" : "cancelados");
    if (!yaCerrado && s.motivo !== "novino") avisarSeparado(s, "cancelado", `Tu pedido #${s.codigo} fue cancelado 😔\n¿Alguna duda? ${conHumano()}`);
    if (s.motivo === "novino") return responderA(`🚫 #${s.codigo} ${s.nombre}: no vino. Queda anotado en su celular.`);
    return responderA(s.origen === "caja" ? `❌ #${s.codigo} ${s.nombre} cancelado.` : `❌ Separado #${s.codigo} cancelado. ${s.nombre} lo ve en la página (wa.me/${s.telefono} si quieres avisarle).`);
  }
  return false;
}

// Lo que dice la luz:
//   PARPADEO  hay algo que toca cocinar YA y nadie en cocina lo ha visto (pedido de WhatsApp nuevo, o un separado cuya hora llegó)
//   FIJO      hay separados que ya se deben estar preparando y no están listos (alguien viene en camino)
//   APAGADO   nada por hacer
function estadoLuz() {
  const t = ahora();
  const sinVer = [];
  const enPreparacion = [];
  for (const s of separados) {
    if (!["nuevo", "preparando"].includes(s.estado) || horaDeCocinar(s) > t) continue;
    if (!s.vistoLuz) sinVer.push(s.codigo);
    else enPreparacion.push(s.codigo);
  }
  for (const c of clientes.values()) {
    const p = c.pedido;
    if (p && p.estado === "recibido" && !p.vistoLuz) sinVer.push(p.codigo);
  }
  const proximos = separados.filter((s) => ["nuevo", "preparando"].includes(s.estado) && horaDeCocinar(s) > t);
  const proximoEn = proximos.length ? Math.ceil((Math.min(...proximos.map(horaDeCocinar)) - t) / MIN) : null;
  const modo = sinVer.length ? "PARPADEO" : enPreparacion.length ? "FIJO" : "APAGADO";
  // Pagos por revisar (luz azul para quien atiende) y pedidos listos esperando que los recojan (luz verde)
  let pagos = separados.filter((s) => separadoActivo(s) && s.pago === "por_revisar").length;
  for (const c of clientes.values()) {
    const p = c.pedido;
    if (p && ["recibido", "en_camino"].includes(p.estado) && p.pago === "nequi" && p.comprobante && !p.pagoVerificado) pagos++;
  }
  const listos = separados.filter((s) => s.estado === "listo").length;
  return { modo, sinVer: sinVer.length, enPreparacion: enPreparacion.length, codigos: [...sinVer, ...enPreparacion], proximoEn, pagos, listos };
}

// Botón del ESP32 (o /visto): "ya lo vi, lo estoy haciendo" → deja de parpadear
function apagarLuz() {
  const t = ahora();
  let n = 0;
  for (const s of separados) {
    if (s.estado === "nuevo" && horaDeCocinar(s) <= t && !s.vistoLuz) {
      s.vistoLuz = true;
      s.estado = "preparando";
      avisarSeparado(s, "en_cocina", `👩‍🍳 Ya estamos preparando tu pedido #${s.codigo}. Te aviso por aquí cuando esté listo.`);
      n++;
    }
  }
  for (const c of clientes.values()) {
    if (c.pedido && c.pedido.estado === "recibido" && !c.pedido.vistoLuz) {
      c.pedido.vistoLuz = true;
      n++;
    }
  }
  if (n) guardarEstado();
  return n;
}

async function revisarSeparados() {
  const t = ahora();
  for (const s of separados) {
    if (separadoActivo(s) && !s.alertado && s.telefono && t > s.llegada + MIN_NO_RECOGIDO * MIN) {
      s.alertado = true;
      await avisarEquipo(`⏰ ${s.nombre} no ha recogido el separado #${s.codigo} (${s.lista}). Iba a llegar a las ${fmtHoraTs(s.llegada)}.\n📱 wa.me/${s.telefono}`, EQUIPO, botonesSeparado(s));
    }
  }
  // Limpieza: lo terminado hace más de 12 h se borra
  separados = separados.filter((s) => {
    const queda = separadoActivo(s) || t - s.actualizado < T.limpieza;
    if (!queda && s.comprobantes) fs.rm(archivoComprobante(s), { force: true }, () => {});
    return queda;
  });
}
const relojSeparados = setInterval(() => revisarSeparados().catch((e) => console.error("Error en separados:", e.message)), 30 * 1000);
relojSeparados.unref?.();

const claveValida = (dada, clave) => {
  if (!clave) return false;
  const a = Buffer.from(String(dada || ""));
  const b = Buffer.from(clave);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Claves de cocina/admin/ESP32 con bloqueo: 10 claves malas desde la misma IP en 15 min = bloqueada 15 min.
// Así las claves pueden ser fáciles de escribir sin que alguien las adivine probando.
const fallosClave = new Map();
// Devuelve el índice de la clave que coincide (0, 1, …) o -1. Cuenta los fallos para el bloqueo.
function cualClave(req, claves) {
  const t = ahora();
  const f = (fallosClave.get(req.ip) || []).filter((x) => t - x < 15 * MIN);
  if (f.length >= 10) return -1;
  const dada = req.query.clave || req.get("x-clave") || "";
  const i = claves.findIndex((c) => claveValida(dada, c));
  if (i >= 0) return i;
  f.push(t);
  fallosClave.set(req.ip, f);
  if (fallosClave.size > 5000) fallosClave.clear();
  return -1;
}
const claveOk = (req, ...claves) => cualClave(req, claves) >= 0;
// /admin: el dueño (super admin) o el administrador
const rolAdmin = (req) => ["super", "admin"][cualClave(req, [CLAVE_SUPER, CLAVE_ADMIN])] || "";

// Límite sencillo por IP para que nadie llene la cocina de pedidos falsos
const intentosPorIp = new Map();
function demasiadosIntentos(ip) {
  const t = ahora();
  const lista = (intentosPorIp.get(ip) || []).filter((x) => t - x < 10 * MIN);
  lista.push(t);
  intentosPorIp.set(ip, lista);
  if (intentosPorIp.size > 5000) intentosPorIp.clear();
  return lista.length > 20; // generoso: en la U muchos estudiantes salen por el mismo WiFi (misma IP)
}

// ======================= ⚙️ AJUSTES (desde la página /ajustes.html) =======================
// Lo que se cambia en la página manda sobre menu.js y queda guardado en el disco. Necesita ADMIN_CLAVE en Railway
// (distinta de la de cocina: quien atiende no debe poder cambiar, por ejemplo, el enlace de pago).
let CLAVE_ADMIN = String(env.ADMIN_CLAVE || "").trim();
const CLAVE_COCINA_ENV = CLAVE_COCINA_WEB;
const CLAVE_ADMIN_ENV = CLAVE_ADMIN;
// 👑 Super admin = el dueño. Solo él cambia lo de la plata (enlace / llave de pago) y las claves de admin y super.
let CLAVE_SUPER = String(env.SUPERADMIN_CLAVE || "").trim();
const CLAVE_SUPER_ENV = CLAVE_SUPER;
const SOLO_SUPER = { enlacePago: "el enlace o llave de pago", nombrePago: "el nombre del botón de pago", claveAdmin: "la clave del administrador", claveSuper: "la clave del super admin" };
let WHATSAPP_BOT = soloDigitos(NEGOCIO.whatsappBot || env.NUMERO_BOT || "");
let GOOGLE = { estrellas: Number(NEGOCIO.googleEstrellas) || 0, resenas: Number(NEGOCIO.googleResenas) || 0 };
let ajustes = {}; // solo lo que se cambió en la página
const DEFECTO = {
  minutosPreparacion: MIN_PREPARACION,
  cuposPorFranja: CUPOS_FRANJA,
  separarActivo: SEPARAR_ACTIVO,
  enlacePago: ENLACE_PAGO,
  nombrePago: NOMBRE_PAGO,
  whatsappBot: WHATSAPP_BOT,
  avisarCuandoQuedan: AVISAR_QUEDAN,
  googleEstrellas: GOOGLE.estrellas,
  googleResenas: GOOGLE.resenas,
  tiempoEntrega: TIEMPO_BASE,
};
const horarioATexto = (h) => NOMBRES_DIAS.map((_, i) => (!h[i] ? null : h[i].todoElDia ? { abre: "00:00", cierra: "00:00", todoElDia: true } : { abre: hhmm(h[i].abre), cierra: hhmm(h[i].cierra) }));
function aplicarAjustes() {
  const v = { ...DEFECTO, ...ajustes };
  MIN_PREPARACION = v.minutosPreparacion;
  CUPOS_FRANJA = v.cuposPorFranja;
  SEPARAR_ACTIVO = v.separarActivo;
  ENLACE_PAGO = v.enlacePago;
  NOMBRE_PAGO = v.nombrePago || "Bre-B";
  WHATSAPP_BOT = v.whatsappBot;
  AVISAR_QUEDAN = v.avisarCuandoQuedan;
  GOOGLE = { estrellas: v.googleEstrellas, resenas: v.googleResenas };
  if (TIEMPO_BASE !== v.tiempoEntrega) tiempoEntrega = v.tiempoEntrega; // si lo cambian aquí, reemplaza el /demora
  TIEMPO_BASE = v.tiempoEntrega;
  // Claves: las que se pongan en ⚙️ Ajustes mandan sobre las de Railway
  CLAVE_COCINA_WEB = ajustes.claveCocina || CLAVE_COCINA_ENV;
  CLAVE_ADMIN = ajustes.claveAdmin || CLAVE_ADMIN_ENV;
  CLAVE_SUPER = ajustes.claveSuper || CLAVE_SUPER_ENV;
  HORARIO = Array.isArray(ajustes.horario) ? ajustes.horario.map((h) => (!h ? null : h.todoElDia ? { abre: 0, cierra: 0, todoElDia: true } : { abre: aMinutos(h.abre), cierra: aMinutos(h.cierra) })) : horarioDeMenu();
}
function verAjustes(rol = "admin") {
  const { claveAdmin, claveSuper, ...visibles } = ajustes; // las de admin y super nunca se muestran
  return {
    ...DEFECTO,
    ...visibles,
    claveCocina: CLAVE_COCINA_WEB,
    rol,
    soloSuper: Object.keys(SOLO_SUPER),
    horario: horarioATexto(HORARIO),
    horarioTexto: textoHorario(),
    abiertoAhora: abierto(),
    cerradoManual,
    motivoCierre,
    dentroDeHorario: dentroDeHorario(),
    abiertoHasta: abiertoExtra() ? abiertoHasta : 0,
    mensajeCerrado: abierto() ? "" : mensajeCerrado(),
  };
}
// Revisa y guarda lo que llega de la página. Devuelve un error en palabras, o "".
function cambiarAjustes(b, rol = "admin") {
  if (rol !== "super") {
    // El admin no puede tocar lo del dueño (se ignora si viene igual a lo que ya está)
    for (const [campo, nombre] of Object.entries(SOLO_SUPER)) {
      if (b[campo] === undefined || b[campo] === "") continue;
      const actual = campo === "enlacePago" ? ENLACE_PAGO : campo === "nombrePago" ? NOMBRE_PAGO : null;
      if (actual !== null && String(b[campo]).trim() === actual) continue;
      return `🔒 Solo el dueño (super admin) puede cambiar ${nombre}.`;
    }
  }
  const nuevo = { ...ajustes };
  const numero = (campo, min, max) => {
    if (b[campo] === undefined) return "";
    const n = Math.round(Number(b[campo]));
    if (!Number.isFinite(n) || n < min || n > max) return `${campo}: debe ser un número entre ${min} y ${max}.`;
    nuevo[campo] = n;
    return "";
  };
  const errores = [
    numero("minutosPreparacion", 1, 60),
    numero("cuposPorFranja", 0, 50),
    numero("avisarCuandoQuedan", 0, 100),
    numero("googleResenas", 0, 100000),
  ];
  if (b.googleEstrellas !== undefined) {
    const n = Math.round(Number(b.googleEstrellas) * 10) / 10;
    if (!(n >= 0 && n <= 5)) errores.push("Las estrellas de Google van de 0 a 5.");
    else nuevo.googleEstrellas = n;
  }
  if (b.separarActivo !== undefined) nuevo.separarActivo = Boolean(b.separarActivo);
  if (b.enlacePago !== undefined) {
    // Sirve un enlace de cobro (https://…) o una LLAVE Bre-B (@alias, celular, correo, documento)
    let e = String(b.enlacePago || "").trim();
    if (/^www\.|^[a-z0-9-]+\.[a-z]{2,}\//i.test(e)) e = "https://" + e; // pegaron el enlace sin https://
    if (e && /^http:\/\//i.test(e)) e = e.replace(/^http:/i, "https:");
    if (e && /^https:\/\//i.test(e) ? !/^https:\/\/[^\s<>"']{4,300}$/.test(e) : e && !/^[^\s<>"']{3,80}$/.test(e.replace(/ /g, "")))
      errores.push("Pega el enlace de pago (https://…) o tu llave Bre-B (ej. @papayan o el celular).");
    else nuevo.enlacePago = /^https:\/\//i.test(e) ? e : e.replace(/ /g, "");
  }
  if (b.nombrePago !== undefined) nuevo.nombrePago = cortar(String(b.nombrePago || "").trim(), 20) || "Bre-B";
  if (b.whatsappBot !== undefined) {
    let w = soloDigitos(b.whatsappBot);
    if (w.length === 10) w = "57" + w;
    if (w && !/^57\d{10}$/.test(w)) errores.push("El WhatsApp del bot debe tener 10 números.");
    else nuevo.whatsappBot = w;
  }
  for (const [campo, nombre] of [["claveCocina", "de cocina"], ["claveAdmin", "de administrador"], ["claveSuper", "de super admin"]]) {
    if (b[campo] === undefined || b[campo] === "") continue;
    const c = String(b[campo]).trim();
    if (!/^[A-Za-z0-9ñÑ._-]{6,40}$/.test(c)) errores.push(`La clave ${nombre} debe tener mínimo 6 letras o números, sin espacios.`);
    else nuevo[campo] = c;
  }
  const claves = [nuevo.claveCocina || CLAVE_COCINA_ENV, nuevo.claveAdmin || CLAVE_ADMIN_ENV, nuevo.claveSuper || CLAVE_SUPER_ENV].filter(Boolean);
  if (new Set(claves).size !== claves.length) errores.push("Las claves de cocina, administrador y super admin deben ser distintas.");
  if (b.tiempoEntrega !== undefined) nuevo.tiempoEntrega = cortar(String(b.tiempoEntrega || "").trim(), 40) || DEFECTO.tiempoEntrega;
  if (b.horario !== undefined) {
    if (!Array.isArray(b.horario) || b.horario.length !== 7) errores.push("El horario debe tener los 7 días.");
    else {
      const h = b.horario.map((d, i) => {
        if (!d) return null;
        if (d.todoElDia) return { abre: "00:00", cierra: "00:00", todoElDia: true };
        const a = aMinutos(d.abre);
        const c = aMinutos(d.cierra);
        if (a == null || c == null) return errores.push(`Revisa las horas del ${NOMBRES_DIAS[i]}.`), null;
        if (a === c) return errores.push(`El ${NOMBRES_DIAS[i]} abre y cierra a la misma hora.`), null;
        return { abre: hhmm(a), cierra: hhmm(c) };
      });
      nuevo.horario = h;
    }
  }
  const error = errores.filter(Boolean).join(" ");
  if (error) return error;
  if (b.cerradoManual !== undefined) {
    cerradoManual = Boolean(b.cerradoManual);
    if (!cerradoManual) motivoCierre = "";
    else abiertoHasta = 0;
  }
  // Abrir fuera del horario por unas horas (0 = quitar el tiempo extra)
  if (b.abrirHoras !== undefined) {
    const h = Number(b.abrirHoras);
    if (!Number.isFinite(h) || h < 0 || h > 12) return "Las horas extra deben ser entre 0 y 12.";
    abiertoHasta = h ? ahora() + h * 3600e3 : 0;
    if (h) { cerradoManual = false; motivoCierre = ""; }
  }
  if (b.motivoCierre !== undefined && cerradoManual) motivoCierre = limpiarMotivo(b.motivoCierre);
  ajustes = nuevo;
  aplicarAjustes();
  guardarEstado();
  return "";
}

// ======================= GUARDADO EN DISCO =======================
// Clientes, pedidos y códigos se guardan en un archivo para que un reinicio de Railway no los borre.
// En Railway: crea un Volume y móntalo (ej. en /data); el bot usa esa carpeta solo (RAILWAY_VOLUME_MOUNT_PATH).
// Sin volumen se guarda en ./datos, que Railway borra en cada despliegue (sirve en local).
const CARPETA_DATOS = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || path.join(path.dirname(fileURLToPath(import.meta.url)), "datos");
const ARCHIVO_ESTADO = path.join(CARPETA_DATOS, "estado.json");
let ultimoGuardado = "";

function guardarEstado() {
  try {
    revisarVentas();
  } catch (e) {
    console.error("Ventas:", e.message);
  }
  try {
    const json = JSON.stringify({
      version: 1,
      guardado: ahora(),
      contador,
      // memesVistos se reconecta al cargar (es la misma lista que memesVistosPorCliente)
      clientes: [...clientes.values()].map(({ memesVistos, ...c }) => c),
      porCodigo: [...porCodigo],
      agotados: [...agotados],
      ajustes,
      cerradoManual,
      motivoCierre,
      abiertoHasta,
      productosEditados,
      celulares,
      agotadosAuto: [...agotadosAuto],
      sabores,
      inventario,
      saboresAgotados: [...saboresAgotados],
      vistos: [...vistos],
      memesVistosPorCliente: [...memesVistosPorCliente],
      rondaDeMensaje: [...rondaDeMensaje].slice(-3000),
      separados,
    });
    if (json === ultimoGuardado) return;
    fs.mkdirSync(CARPETA_DATOS, { recursive: true });
    // Primero a un archivo temporal y luego se renombra: si se cae a mitad, el archivo anterior queda intacto
    fs.writeFileSync(`${ARCHIVO_ESTADO}.tmp`, json);
    fs.renameSync(`${ARCHIVO_ESTADO}.tmp`, ARCHIVO_ESTADO);
    ultimoGuardado = json;
  } catch (e) {
    console.error("No pude guardar el estado:", e.message);
  }
}

// ---------------------------------------------------------------------------
// CONTROL DE VENTAS
// Cada pedido (página, caja, WhatsApp) queda anotado en ventas.jsonl (una línea por cambio, la última manda).
// Se anota al crearse y se actualiza si lo cancelan, lo entregan o cambia cómo pagó. Nunca se borra.
// ---------------------------------------------------------------------------
const ARCHIVO_VENTAS = path.join(CARPETA_DATOS, "ventas.jsonl");
const ventas = new Map(); // id → registro
const HORA_BOGOTA = -5 * 60 * MIN;
const fechaBogota = (ts) => new Date(ts + HORA_BOGOTA).toISOString().slice(0, 10);
const horaBogota = (ts) => new Date(ts + HORA_BOGOTA).getUTCHours();

function cargarVentas() {
  try {
    if (!fs.existsSync(ARCHIVO_VENTAS)) return;
    for (const linea of fs.readFileSync(ARCHIVO_VENTAS, "utf8").split("\n")) {
      if (!linea.trim()) continue;
      try {
        const v = JSON.parse(linea);
        if (v && v.id) ventas.set(v.id, { ...(ventas.get(v.id) || {}), ...v });
      } catch (_) {} // una línea cortada (se cayó a mitad) no daña las demás
    }
    console.log(`Ventas: ${ventas.size} pedido(s) en el historial`);
  } catch (e) {
    console.error("No pude leer las ventas:", e.message);
  }
}

// Lo que cuenta de un pedido para las ventas
function fotoVenta(p, origen) {
  const lineas = [];
  for (const i of p.items || []) {
    const prod = PRODUCTOS[i.id];
    if (!prod) continue;
    const sabor = i.nota && saboresDe(i.id).includes(i.nota) ? ` (${i.nota})` : "";
    lineas.push([prod.nombre + sabor, i.cantidad, Number(prod.precio) || 0]);
    for (const a of i.adiciones || []) if (PRODUCTOS[a.id]) lineas.push(["+ " + etiquetaAdicion(a.id), a.cantidad * i.cantidad, Number(PRODUCTOS[a.id].precio) || 0]);
  }
  const estado = p.estado === "cancelado" ? "cancelado" : ["entregado", "en_camino"].includes(p.estado) ? "entregado" : "pendiente";
  // Cómo pagó: transferencia (Bre-B / Nequi) o efectivo. "" = no se sabe todavía
  let metodo = p.metodo || "";
  if (!metodo && origen === "whatsapp") metodo = p.pago === "nequi" ? "transferencia" : p.pago === "efectivo" ? "efectivo" : "";
  if (!metodo && p.pago === "ok" && p.comprobantes) metodo = "transferencia";
  return {
    id: p.idVenta,
    ts: p.ts,
    codigo: p.codigo,
    origen,
    entrega: p.entrega === "domicilio" ? "domicilio" : "recoger",
    lineas,
    domicilio: Number(p.domicilio) || 0,
    total: Number(p.total) || 0,
    estado,
    metodo: p.gratis ? "gratis" : metodo,
    pagado: origen === "whatsapp" ? estado === "entregado" || Boolean(p.pagoVerificado) : p.pago === "ok" || estado === "entregado",
    ...(p.gratis ? { gratis: p.gratis, regalado: Number(p.valorRegalado) || 0 } : {}),
  };
}

function anotarVenta(p, origen) {
  if (!p || !p.ts) return;
  if (!p.idVenta) p.idVenta = crypto.randomBytes(6).toString("hex");
  const nuevo = fotoVenta(p, origen);
  const viejo = ventas.get(nuevo.id);
  if (viejo && JSON.stringify(viejo) === JSON.stringify({ ...viejo, ...nuevo })) return;
  ventas.set(nuevo.id, { ...(viejo || {}), ...nuevo });
  try {
    fs.mkdirSync(CARPETA_DATOS, { recursive: true });
    fs.appendFileSync(ARCHIVO_VENTAS, JSON.stringify(nuevo) + "\n");
  } catch (e) {
    console.error("No pude anotar la venta:", e.message);
  }
}

// Repasa los pedidos vivos y anota lo que cambió (corre con cada guardado)
function revisarVentas() {
  for (const s of separados) anotarVenta(s, s.origen === "caja" ? "caja" : "web");
  for (const c of clientes.values()) if (c.pedido) anotarVenta(c.pedido, "whatsapp");
}

// Resumen para la página de ventas. desde / hasta: "AAAA-MM-DD" (hora de Colombia), ambos incluidos
function resumenVentas(desde, hasta) {
  const dentro = (v) => { const f = fechaBogota(v.ts); return f >= desde && f <= hasta; };
  const todas = [...ventas.values()].filter(dentro).sort((a, b) => a.ts - b.ts);
  const validas = todas.filter((v) => v.estado !== "cancelado" && !v.gratis); // lo regalado no es venta
  const regalados = todas.filter((v) => v.estado !== "cancelado" && v.gratis);
  const porMotivo = {};
  for (const v of regalados) { const k = v.gratis.toLowerCase(); (porMotivo[k] ||= { motivo: v.gratis, pedidos: 0, valor: 0 }); porMotivo[k].pedidos++; porMotivo[k].valor += v.regalado || 0; }
  const canceladas = todas.filter((v) => v.estado === "cancelado");
  const suma = (l) => l.reduce((t, v) => t + v.total, 0);
  const grupo = (l, clave) => {
    const g = {};
    for (const v of l) { const k = clave(v); (g[k] ||= { pedidos: 0, plata: 0 }); g[k].pedidos++; g[k].plata += v.total; }
    return g;
  };
  const productos = {};
  let unidades = 0;
  for (const v of validas)
    for (const [nombre, cant, precio] of v.lineas) {
      (productos[nombre] ||= { nombre, unidades: 0, plata: 0 });
      productos[nombre].unidades += cant;
      productos[nombre].plata += cant * precio;
      if (!nombre.startsWith("+ ")) unidades += cant;
    }
  const porHora = Array.from({ length: 24 }, (_, h) => ({ hora: h, pedidos: 0, plata: 0 }));
  for (const v of validas) { const h = porHora[horaBogota(v.ts)]; h.pedidos++; h.plata += v.total; }
  const porDia = [];
  for (let d = new Date(desde + "T12:00:00Z"); fechaBogota(d.getTime() - HORA_BOGOTA) <= hasta && porDia.length < 400; d = new Date(d.getTime() + 24 * 60 * MIN)) {
    const f = d.toISOString().slice(0, 10);
    const l = validas.filter((v) => fechaBogota(v.ts) === f);
    porDia.push({ fecha: f, pedidos: l.length, plata: suma(l) });
  }
  // Mismo número de días justo antes, para comparar
  const dias = porDia.length || 1;
  const antesHasta = new Date(new Date(desde + "T12:00:00Z").getTime() - 24 * 60 * MIN).toISOString().slice(0, 10);
  const antesDesde = new Date(new Date(desde + "T12:00:00Z").getTime() - dias * 24 * 60 * MIN).toISOString().slice(0, 10);
  // Si el periodo incluye hoy (que no ha terminado), se compara hasta esta misma hora
  const enCurso = hasta >= fechaBogota(ahora());
  const corte = enCurso ? ahora() - dias * 24 * 60 * MIN : Infinity;
  const anteriores = [...ventas.values()].filter((v) => { const f = fechaBogota(v.ts); return f >= antesDesde && f <= antesHasta && v.ts <= corte && v.estado !== "cancelado"; });
  return {
    desde,
    hasta,
    plata: suma(validas),
    pedidos: validas.length,
    unidades,
    promedio: validas.length ? Math.round(suma(validas) / validas.length) : 0,
    domicilios: validas.reduce((t, v) => t + v.domicilio, 0),
    pendientes: validas.filter((v) => v.estado === "pendiente").length,
    sinPagar: validas.filter((v) => !v.pagado).reduce((t, v) => t + v.total, 0),
    canceladas: { pedidos: canceladas.length, plata: suma(canceladas) },
    regalos: { pedidos: regalados.length, valor: regalados.reduce((t, v) => t + (v.regalado || 0), 0), porMotivo: Object.values(porMotivo).sort((a, b) => b.valor - a.valor) },
    anterior: { desde: antesDesde, hasta: antesHasta, plata: suma(anteriores), pedidos: anteriores.length, aEstaHora: enCurso },
    porCanal: grupo(validas, (v) => (v.origen === "whatsapp" && v.entrega === "domicilio" ? "domicilio" : v.origen)),
    porMetodo: grupo(validas, (v) => v.metodo || "sin_dato"),
    productos: Object.values(productos).sort((a, b) => b.unidades - a.unidades || b.plata - a.plata),
    porHora,
    porDia,
    lista: todas.slice(-400).reverse().map((v) => ({ codigo: v.codigo, hora: v.ts, origen: v.origen, entrega: v.entrega, total: v.total, estado: v.estado, metodo: v.metodo, pagado: v.pagado, gratis: v.gratis || "", regalado: v.regalado || 0, detalle: v.lineas.map(([n, c]) => `${c}x ${n}`).join(", ") })),
  };
}

function csvVentas(desde, hasta) {
  const q = (t) => `"${String(t).replace(/"/g, '""')}"`;
  const filas = [["fecha", "hora", "pedido", "canal", "entrega", "estado", "pago", "domicilio", "total", "detalle"].join(",")];
  for (const v of [...ventas.values()].sort((a, b) => a.ts - b.ts)) {
    const f = fechaBogota(v.ts);
    if (f < desde || f > hasta) continue;
    const hora = new Date(v.ts + HORA_BOGOTA).toISOString().slice(11, 16);
    filas.push([f, hora, v.codigo, v.origen, v.entrega, v.estado, v.gratis ? q(`gratis: ${v.gratis} (valía ${v.regalado})`) : v.metodo || "", v.domicilio, v.total, q(v.lineas.map(([n, c]) => `${c}x ${n}`).join(", "))].join(","));
  }
  return "﻿" + filas.join("\n"); // el BOM hace que Excel lea bien las tildes
}

// ======================= GASTOS Y COMPRAS =======================
// Lo que sale: compras de materia prima, aseo, servicios, arriendo, nómina… Se guarda en gastos.json.
// "costo" = lo que se gasta para hacer la comida (materia prima y empaques): sirve para ver lo que deja cada venta.
const CATEGORIAS_GASTO = {
  materia_prima: { nombre: "Materia prima", emoji: "🥔", costo: true, ejemplos: "papas, salchichas, carnes, pollo, queso, salsas, aceite, gaseosas para vender" },
  empaques: { nombre: "Empaques", emoji: "🥡", costo: true, ejemplos: "cajas, bolsas, servilletas, tenedores, vasos" },
  aseo: { nombre: "Aseo", emoji: "🧽", ejemplos: "jabón, desengrasante, bolsas de basura, guantes" },
  servicios: { nombre: "Servicios", emoji: "💡", ejemplos: "luz, agua, gas, internet, celular" },
  arriendo: { nombre: "Arriendo", emoji: "🏠", ejemplos: "arriendo del local" },
  nomina: { nombre: "Nómina", emoji: "👥", ejemplos: "pagos al equipo" },
  mantenimiento: { nombre: "Mantenimiento", emoji: "🛠️", ejemplos: "arreglos, equipos, utensilios" },
  otros: { nombre: "Otros", emoji: "📦", ejemplos: "lo que no encaje en otra" },
};
// Entradas de plata que no son ventas. "ganancia: false" = entra al cajón pero no es plata ganada (base, aportes, préstamos, propinas).
const CATEGORIAS_INGRESO = {
  base: { nombre: "Base de caja", emoji: "💵", ejemplos: "plata para dar vueltas al abrir" },
  aporte: { nombre: "Aporte de socio", emoji: "👤", ejemplos: "plata que mete un socio o accionista (escribe su nombre)" },
  prestamo: { nombre: "Préstamo", emoji: "🏦", ejemplos: "plata prestada" },
  propinas: { nombre: "Propinas", emoji: "🙏", ejemplos: "propinas para el equipo" },
  otras_ventas: { nombre: "Venta de otras cosas", emoji: "♻️", ganancia: true, ejemplos: "aceite usado, reciclaje, cajas" },
  otro_ingreso: { nombre: "Otro ingreso", emoji: "📦", ganancia: true, ejemplos: "lo que no encaje en otra" },
};
const esIngreso = (g) => g.tipo === "ingreso";
const catDe = (g) => (esIngreso(g) ? CATEGORIAS_INGRESO : CATEGORIAS_GASTO)[g.cat];
const ARCHIVO_GASTOS = path.join(CARPETA_DATOS, "gastos.json");
let gastos = []; // { id, ts, fecha, cat, que, valor, pago: "caja" | "otro", quien }
function cargarGastos() {
  try {
    if (!fs.existsSync(ARCHIVO_GASTOS)) return;
    const d = JSON.parse(fs.readFileSync(ARCHIVO_GASTOS, "utf8"));
    gastos = Array.isArray(d) ? d.filter((g) => g && g.id && catDe(g)) : [];
  } catch (e) {
    console.error("No pude leer los gastos:", e.message);
  }
}
function guardarGastos() {
  try {
    fs.mkdirSync(CARPETA_DATOS, { recursive: true });
    const tmp = ARCHIVO_GASTOS + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(gastos));
    fs.renameSync(tmp, ARCHIVO_GASTOS);
  } catch (e) {
    console.error("No pude guardar los gastos:", e.message);
  }
}
// Revisa lo que llega y lo anota. quien: "equipo" | "admin" | "super". El equipo solo anota con fecha de hoy.
function anotarGasto(b, quien) {
  const ingreso = b?.tipo === "ingreso";
  const cat = String(b?.cat || "");
  if (!(ingreso ? CATEGORIAS_INGRESO : CATEGORIAS_GASTO)[cat]) return { error: ingreso ? "Elige de dónde viene la plata." : "Elige la categoría." };
  const que = cortar(String(b?.que || "").replace(/\s+/g, " ").trim(), 80);
  if (que.length < 2) return { error: ingreso ? "Escribe de qué es la plata." : "Escribe qué compraste o pagaste." };
  const valor = Math.round(Number(String(b?.valor ?? "").replace(/[^\d]/g, "")));
  if (!valor || valor < 100) return { error: "Escribe el valor (ej. 20000)." };
  if (valor > 100000000) return { error: "Ese valor es muy alto, revísalo." };
  const hoy = fechaBogota(ahora());
  let fecha = hoy;
  if (quien !== "equipo" && /^\d{4}-\d{2}-\d{2}$/.test(String(b?.fecha || ""))) fecha = String(b.fecha);
  if (fecha > hoy) return { error: "La fecha no puede ser en el futuro." };
  const g = { id: crypto.randomBytes(6).toString("hex"), ts: ahora(), fecha, cat, que, valor, pago: b?.pago === "caja" ? "caja" : "otro", quien };
  if (ingreso) g.tipo = "ingreso";
  gastos.push(g);
  guardarGastos();
  return { ok: true, gasto: g };
}
function borrarGasto(id, quien) {
  const i = gastos.findIndex((g) => g.id === id);
  if (i < 0) return { error: "Ese gasto ya no existe." };
  // El equipo solo borra lo que anotó hoy (por si se equivocó); el admin y el dueño, cualquiera
  if (quien === "equipo" && (gastos[i].quien !== "equipo" || gastos[i].fecha !== fechaBogota(ahora()))) return { error: "🔒 Ese gasto solo lo puede borrar el administrador." };
  gastos.splice(i, 1);
  guardarGastos();
  return { ok: true };
}
function resumenGastos(desde, hasta) {
  const todos = gastos.filter((g) => g.fecha >= desde && g.fecha <= hasta).sort((a, b) => (a.fecha === b.fecha ? b.ts - a.ts : a.fecha < b.fecha ? 1 : -1));
  const lista = todos.filter((g) => !esIngreso(g)), entradas = todos.filter(esIngreso);
  const agrupar = (l) => { const r = {}; for (const g of l) { (r[g.cat] ||= { total: 0, cuantos: 0 }); r[g.cat].total += g.valor; r[g.cat].cuantos++; } return r; };
  const suma = (l) => l.reduce((t, g) => t + g.valor, 0);
  return {
    total: suma(lista),
    costo: suma(lista.filter((g) => CATEGORIAS_GASTO[g.cat].costo)),
    deCaja: suma(lista.filter((g) => g.pago === "caja")),
    porCat: agrupar(lista),
    lista, // solo gastos (lo que sale)
    ingresos: {
      total: suma(entradas),
      ganancia: suma(entradas.filter((g) => CATEGORIAS_INGRESO[g.cat].ganancia)), // lo que sí cuenta como plata ganada
      aCaja: suma(entradas.filter((g) => g.pago === "caja")),
      porCat: agrupar(entradas),
      lista: entradas,
    },
    movimientos: todos, // gastos y entradas juntos, lo más nuevo primero
  };
}
function csvGastos(desde, hasta) {
  const q = (t) => `"${String(t).replace(/"/g, '""')}"`;
  const filas = [["fecha", "tipo", "categoria", "que", "valor", "caja_o_cuenta", "anotado_por"].join(",")];
  for (const g of resumenGastos(desde, hasta).movimientos.slice().reverse()) {
    const ing = esIngreso(g);
    filas.push([g.fecha, ing ? "entrada" : "gasto", q(catDe(g).nombre), q(g.que), ing ? g.valor : -g.valor, g.pago === "caja" ? "caja (efectivo)" : "transferencia / otra plata", g.quien].join(","));
  }
  return "﻿" + filas.join("\n");
}

function cargarEstado() {
  let d;
  try {
    d = JSON.parse(fs.readFileSync(ARCHIVO_ESTADO, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") console.error("No pude leer el estado guardado (arranca vacío):", e.message);
    return;
  }
  if (d.celulares && typeof d.celulares === "object") celulares = d.celulares;
  if (d.productosEditados && typeof d.productosEditados === "object") {
    productosEditados = d.productosEditados;
    aplicarProductos(); // antes de leer inventario y agotados (nombran productos nuevos)
  }
  for (const [num, lista] of d.memesVistosPorCliente || []) memesVistosPorCliente.set(num, lista);
  for (const c of d.clientes || []) {
    // Un mismo pedido puede estar en pedido, pedidoAnterior y pedidosPrevios: que vuelva a ser el mismo objeto
    const unicos = new Map();
    for (const p of [c.pedido, c.pedidoAnterior, ...(c.pedidosPrevios || [])]) if (p && !unicos.has(p.codigo)) unicos.set(p.codigo, p);
    const mismo = (p) => (p ? unicos.get(p.codigo) : p);
    c.pedido = mismo(c.pedido);
    c.pedidoAnterior = mismo(c.pedidoAnterior);
    if (c.pedidosPrevios) c.pedidosPrevios = [...new Set(c.pedidosPrevios.map(mismo))];
    if (memesVistosPorCliente.has(c.num)) c.memesVistos = memesVistosPorCliente.get(c.num);
    clientes.set(c.num, c);
  }
  for (const [cod, num] of d.porCodigo || []) porCodigo.set(Number(cod), num);
  for (const id of d.agotados || []) if (PRODUCTOS[id]) agotados.add(id);
  if (d.ajustes && typeof d.ajustes === "object") ajustes = d.ajustes;
  cerradoManual = Boolean(d.cerradoManual);
  motivoCierre = cerradoManual ? limpiarMotivo(d.motivoCierre) : "";
  abiertoHasta = Number(d.abiertoHasta) || 0;
  for (const id of d.agotadosAuto || []) if (PRODUCTOS[id]) agotadosAuto.add(id);
  for (const [id, lista] of Object.entries(d.sabores || {})) if (PRODUCTOS[id] && Array.isArray(lista)) sabores[id] = lista.map(String);
  for (const [k, n] of Object.entries(d.inventario || {})) if (PRODUCTOS[k.split("|")[0]] && Number.isFinite(Number(n))) inventario[k] = Number(n);
  for (const k of d.saboresAgotados || []) saboresAgotados.add(k);
  for (const id of d.vistos || []) vistos.add(id);
  for (const [id, ronda] of d.rondaDeMensaje || []) rondaDeMensaje.set(id, ronda);
  separados = Array.isArray(d.separados) ? d.separados : [];
  contador = Math.max(Number(d.contador) || 0, ...porCodigo.keys(), ...separados.map((x) => Number(x.codigo) || 0), 0);
  ultimoGuardado = "";
  const activos = [...clientes.values()].filter((c) => c.pedido && ["recibido", "en_camino"].includes(c.pedido.estado)).length;
  console.log(`Estado recuperado: ${clientes.size} conversación(es), ${activos} pedido(s) activo(s), último código #${contador}`);
}

cargarEstado();
cargarVentas();
cargarGastos();
aplicarAjustes();
recalcularOpciones();
const relojGuardado = setInterval(guardarEstado, 5 * 1000);
relojGuardado.unref?.();
// Railway manda SIGTERM antes de reiniciar o desplegar: se guarda lo último antes de salir
for (const senal of ["SIGTERM", "SIGINT"]) {
  process.on(senal, () => {
    guardarEstado();
    process.exit(0);
  });
}

// ======================= SERVIDOR =======================
const app = express();
app.use(
  express.json({
    limit: "2mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// Memes: el bot publica la carpeta "memes" para que WhatsApp pueda descargar las imágenes
app.use("/memes", express.static(CARPETA_MEMES, { maxAge: "7d" }));
// Si Railway no dio la dirección pública, se toma la que usa Meta (o tú) para llegar al bot
app.use((req, _res, next) => {
  const host = req.get("x-forwarded-host") || req.get("host") || "";
  if (!urlPublica && host && !/^(localhost|127\.|0\.0\.0\.0|\[::)/.test(host)) urlPublica = `https://${host}`;
  next();
});

// Página para separar pedidos (carpeta web/)
const CARPETA_WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), "web");
app.set("trust proxy", 1); // Railway (un proxy) pone la IP real del visitante en x-forwarded-for
app.disable("x-powered-by");
// Cabeceras de seguridad. SAMEORIGIN (no DENY) porque /admin muestra /ventas adentro.
// La CSP no restringe scripts (las páginas los llevan adentro); solo impide incrustar el sitio en páginas ajenas, plugins y <base> raros.
app.use((_req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Content-Security-Policy": "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=31536000",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  next();
});
app.get("/salud", (_req, res) => res.send(`${MARCA}: bot activo`));
// Página principal con los datos del negocio para Google (nombre, dirección, teléfono, menú) en JSON-LD
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const USUARIO_IG = String(NEGOCIO.instagram || "").trim().replace(/^@/, "").replace(/[^\w.]/g, "");
function datosGoogle() {
  const tel = soloDigitos(NEGOCIO.telefonoPublico || NEGOCIO.telefono);
  const base = urlPublica || "";
  const secciones = new Map();
  for (const id of IDS) {
    const p = PRODUCTOS[id];
    if (esAdicion(id)) continue;
    const cat = String(p.categoria || "Menú").replace(/\p{Extended_Pictographic}/gu, "").trim();
    secciones.set(cat, [...(secciones.get(cat) || []), { "@type": "MenuItem", name: p.nombre, ...(p.descripcion ? { description: p.descripcion } : {}), offers: { "@type": "Offer", price: String(p.precio), priceCurrency: "COP" } }]);
  }
  return {
    "@context": "https://schema.org",
    "@type": "FastFoodRestaurant",
    name: MARCA,
    ...(base ? { url: base + "/", image: base + "/logo.jpg" } : {}),
    ...(tel ? { telephone: "+57" + tel.replace(/^57(?=\d{10}$)/, "") } : {}),
    ...(LOCAL ? { address: { "@type": "PostalAddress", streetAddress: LOCAL.split(",")[0].trim(), addressLocality: NEGOCIO.ciudad || "", addressRegion: NEGOCIO.departamento || "", addressCountry: "CO" } } : {}),
    ...(LOCAL_GPS ? { geo: { "@type": "GeoCoordinates", latitude: LOCAL_GPS.lat, longitude: LOCAL_GPS.lng } } : {}),
    ...(NEGOCIO.enlaceGoogleMaps ? { hasMap: NEGOCIO.enlaceGoogleMaps } : {}),
    ...(USUARIO_IG ? { sameAs: ["https://www.instagram.com/" + USUARIO_IG] } : {}),
    ...(!siempreAbierto()
      ? {
          openingHoursSpecification: HORARIO.map((h, i) =>
            h
              ? {
                  "@type": "OpeningHoursSpecification",
                  dayOfWeek: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][i],
                  opens: h.todoElDia ? "00:00" : hhmm(h.abre),
                  closes: h.todoElDia ? "23:59" : hhmm(h.cierra),
                }
              : null
          ).filter(Boolean),
        }
      : {}),
    servesCuisine: "Comida rápida",
    priceRange: "$",
    acceptsReservations: false,
    hasMenu: { "@type": "Menu", hasMenuSection: [...secciones].map(([name, items]) => ({ "@type": "MenuSection", name, hasMenuItem: items })) },
  };
}
let plantillaInicio = null;
app.get(["/", "/index.html"], (_req, res) => {
  try {
    plantillaInicio ??= fs.readFileSync(path.join(CARPETA_WEB, "index.html"), "utf8");
    const ld = JSON.stringify(datosGoogle()).replace(/</g, "\\u003c");
    res.type("html").set("Cache-Control", "no-cache").send(plantillaInicio.replace("<!--DATOS_GOOGLE-->", `<script type="application/ld+json">${ld}</script>`));
  } catch (e) {
    console.error("No pude armar la página:", e.message);
    res.status(500).send("Error cargando la página");
  }
});
// Enlaces fáciles: /cocina (cocina y caja) y /admin (ajustes)
app.get(["/cocina", "/caja"], (_req, res) => res.sendFile(path.join(CARPETA_WEB, "cocina.html")));
app.get("/ventas", (_req, res) => res.sendFile(path.join(CARPETA_WEB, "ventas.html")));
app.get(["/admin", "/ajustes"], (_req, res) => res.sendFile(path.join(CARPETA_WEB, "ajustes.html")));
app.use(express.static(CARPETA_WEB, { maxAge: "5m" }));

app.get("/api/menu", (_req, res) => res.json(datosMenuWeb()));
app.get("/api/cupos", (_req, res) => res.json(estadoCupos()));
// Pedidos de la página por IP (aparte del límite general): frena a quien manda pedidos falsos en serie.
// Generoso porque en la universidad muchos salen por el mismo WiFi.
const separadosPorIp = new Map();
const MAX_SEPARADOS_IP = 6; // por cada 30 minutos
app.post("/api/separar", async (req, res) => {
  if (demasiadosIntentos(req.ip)) return res.status(429).json({ error: "Muchos intentos seguidos. Espera unos minutos 🙏" });
  if (String(req.body?.sitioWeb || "").trim()) { console.log(`🤖 Pedido descartado (trampa de bots) desde ${req.ip}`); return res.status(400).json({ error: "No se pudo separar. Intenta otra vez." }); }
  const t = ahora();
  const recientes = (separadosPorIp.get(req.ip) || []).filter((x) => t - x < 30 * MIN);
  if (recientes.length >= MAX_SEPARADOS_IP) { console.log(`🚫 Muchos pedidos desde ${req.ip}`); return res.status(429).json({ error: "Ya se separaron muchos pedidos desde esta conexión. Si necesitas más, escríbenos por WhatsApp 🙏" }); }
  let r = crearSeparado(req.body, req.ip);
  if (r.necesitaCodigo) {
    const envio = await mandarCodigo(r.tel, { nuevo: req.body?.reenviar === true });
    if (envio.error) return res.status(429).json({ error: envio.error });
    // Si WhatsApp no deja mandarlo y no hay número del bot para pedirlo, no se pierde la venta: pasa sin código
    if (!envio.ok) {
      console.log(`🔐 Sin forma de mandar el código a ${r.tel}: el pedido pasa sin verificar`);
      r = crearSeparado(req.body, req.ip, { sinCodigo: true });
    } else {
      if (envio.por === "cliente") {
        const x = codigos.get(r.tel);
        const { codigo, reenviar, ...body } = req.body || {};
        if (x) x.pedido = { body, ip: req.ip };
      }
      return res.json({ necesitaCodigo: true, enviado: envio.ok, por: envio.por || "", ref: envio.ref || "", frase: envio.frase || "", whatsapp: WHATSAPP_BOT, minutos: MIN_CODIGO });
    }
  }
  if (r.error) return res.status(400).json({ error: r.error, codigoMalo: r.codigoMalo || false });
  recientes.push(t);
  separadosPorIp.set(req.ip, recientes);
  anotarCelular(r.separado, "pedidos");
  if (separadosPorIp.size > 5000) separadosPorIp.clear();
  res.json({ token: r.separado.token, ...estadoPublico(r.separado) });
});
// Código QR para confirmar desde un computador: se escanea con el celular y abre WhatsApp con el mensaje listo
app.get("/api/qr/:ref", async (req, res) => {
  const tel = refsCodigo.get(String(req.params.ref));
  const c = tel && codigos.get(tel);
  if (!c || !WHATSAPP_BOT) return res.status(404).end();
  try {
    const svg = await QRCode.toString(`https://wa.me/${WHATSAPP_BOT}?text=${encodeURIComponent(fraseConfirmar(c.codigo))}`, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    res.set("Cache-Control", "no-store").type("image/svg+xml").send(svg);
  } catch (e) { res.status(500).end(); }
});
// La página pregunta si el cliente ya confirmó su número por WhatsApp (plan B sin plantilla)
app.get("/api/verificacion/:ref", (req, res) => {
  const tel = refsCodigo.get(String(req.params.ref));
  if (!tel) return res.status(404).json({ verificado: false });
  const token = tokenPorRef.get(String(req.params.ref));
  const s = token && separados.find((x) => x.token === token);
  res.json({ verificado: !!celulares[tel]?.verificado, ...(s ? { token, ...estadoPublico(s) } : {}) });
});
app.get("/api/separado/:token", (req, res) => {
  const s = separados.find((x) => x.token === String(req.params.token));
  if (!s) return res.status(404).json({ error: "No encontré ese pedido." });
  res.json(estadoPublico(s));
});

// ESP32: pregunta cada pocos segundos. Respuesta en texto plano para que el código del ESP32 sea simple:
//   "PARPADEO 2"  /  "FIJO 1"  /  "APAGADO 0"
app.get("/esp32", (req, res) => {
  if (!CLAVE_ESP32) return res.status(503).type("text").send("FALTA_CLAVE");
  if (!claveOk(req, CLAVE_ESP32)) return res.status(401).type("text").send("CLAVE_MALA");
  const l = estadoLuz();
  res.type("text").send(`${l.modo} ${l.sinVer + l.enPreparacion} PAGOS ${l.pagos} LISTOS ${l.listos}`);
});
// Botón del ESP32: "ya lo vi"
app.post("/esp32/visto", (req, res) => {
  if (!claveOk(req, CLAVE_ESP32, CLAVE_COCINA_WEB)) return res.status(401).type("text").send("CLAVE_MALA");
  apagarLuz();
  const l = estadoLuz();
  res.type("text").send(`${l.modo} ${l.sinVer + l.enPreparacion} PAGOS ${l.pagos} LISTOS ${l.listos}`);
});
// Para la pantalla de cocina (cocina.html): todo en JSON
app.get("/api/cocina", (req, res) => {
  if (!claveOk(req, CLAVE_COCINA_WEB)) return res.status(401).json({ error: "Clave incorrecta" });
  const cola = colaCocina();
  res.json({ luz: estadoLuz(), cola, separados: cola.filter((x) => x.origen !== "whatsapp"), nombrePago: NOMBRE_PAGO });
});
// ⚙️ Ajustes generales (clave de administrador)
// ---------- Control de ventas ----------
// Dueño y administrador ven cualquier fecha
function rangoVentas(req) {
  const hoy = fechaBogota(ahora());
  const fecha = (t) => (/^\d{4}-\d{2}-\d{2}$/.test(String(t || "")) ? String(t) : "");
  let desde = fecha(req.query.desde) || hoy, hasta = fecha(req.query.hasta) || desde;
  if (hasta < desde) [desde, hasta] = [hasta, desde];
  return { desde, hasta };
}
app.get("/api/ventas", (req, res) => {
  const rol = rolAdmin(req);
  if (!rol) return res.status(401).json({ error: "Clave incorrecta" });
  const { desde, hasta } = rangoVentas(req);
  res.json({ rol, hoy: fechaBogota(ahora()), ...resumenVentas(desde, hasta), gastos: resumenGastos(desde, hasta), categoriasGasto: CATEGORIAS_GASTO, categoriasIngreso: CATEGORIAS_INGRESO });
});
app.get("/api/gastos.csv", (req, res) => {
  const rol = rolAdmin(req);
  if (!rol) return res.status(401).send("Clave incorrecta");
  const { desde, hasta } = rangoVentas(req);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="gastos-papayan-${desde}${hasta !== desde ? "-a-" + hasta : ""}.csv"`);
  res.send(csvGastos(desde, hasta));
});
// 💸 Gastos: el equipo (clave de cocina) anota los de hoy; el admin y el dueño anotan con cualquier fecha y borran
const quienGasta = (req) => rolAdmin(req) || (claveOk(req, CLAVE_COCINA_WEB) ? "equipo" : "");
app.get("/api/gastos", (req, res) => {
  const quien = quienGasta(req);
  if (!quien) return res.status(401).json({ error: "Clave incorrecta" });
  const hoy = fechaBogota(ahora());
  res.json({ hoy, quien, categorias: CATEGORIAS_GASTO, categoriasIngreso: CATEGORIAS_INGRESO, ...resumenGastos(hoy, hoy) });
});
app.post("/api/gastos", (req, res) => {
  const quien = quienGasta(req);
  if (!quien) return res.status(401).json({ error: "Clave incorrecta" });
  const r = anotarGasto(req.body, quien);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
});
app.post("/api/gastos/:id/borrar", (req, res) => {
  const quien = quienGasta(req);
  if (!quien) return res.status(401).json({ error: "Clave incorrecta" });
  const r = borrarGasto(String(req.params.id), quien);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
});
app.get("/api/ventas.csv", (req, res) => {
  const rol = rolAdmin(req);
  if (!rol) return res.status(401).send("Clave incorrecta");
  const { desde, hasta } = rangoVentas(req);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="ventas-papayan-${desde}${hasta !== desde ? "-a-" + hasta : ""}.csv"`);
  res.send(csvVentas(desde, hasta));
});

app.get("/api/ajustes", (req, res) => {
  if (!CLAVE_ADMIN && !CLAVE_SUPER) return res.status(503).json({ error: "Falta ADMIN_CLAVE en Railway." });
  const rol = rolAdmin(req);
  if (!rol) return res.status(401).json({ error: "Clave incorrecta" });
  res.json(verAjustes(rol));
});
app.post("/api/ajustes", (req, res) => {
  if (!CLAVE_ADMIN && !CLAVE_SUPER) return res.status(503).json({ error: "Falta ADMIN_CLAVE en Railway." });
  const rol = rolAdmin(req);
  if (!rol) return res.status(401).json({ error: "Clave incorrecta" });
  if (demasiadosIntentos(req.ip)) return res.status(429).json({ error: "Muchos cambios seguidos. Espera unos minutos." });
  const error = cambiarAjustes(req.body || {}, rol);
  if (error) return res.status(400).json({ error });
  res.json(verAjustes(rol));
});
// 📵 Celulares: historial de la página y bloqueo
app.get("/api/celulares", (req, res) => {
  if (!rolAdmin(req)) return res.status(401).json({ error: "Clave incorrecta" });
  res.json({ celulares: verCelulares(), bloqueoNoVino: BLOQUEO_NO_VINO });
});
app.post("/api/celulares", (req, res) => {
  const rol = rolAdmin(req);
  if (!rol) return res.status(401).json({ error: "Clave incorrecta" });
  const tel = normalizarCel(req.body?.tel);
  if (!/^57\d{10}$/.test(tel)) return res.status(400).json({ error: "Escribe el celular (10 números)." });
  const c = (celulares[tel] ||= { nombre: "", pedidos: 0, recogidos: 0, noVino: 0, cancelados: 0, ultimo: ahora(), bloqueado: false, porque: "" });
  c.bloqueado = req.body?.bloqueado === true;
  c.porque = c.bloqueado ? "admin" : "";
  c.cuando = ahora();
  if (!c.bloqueado) c.noVino = 0; // desbloquear le da otra oportunidad
  console.log(`📵 ${tel} ${c.bloqueado ? "bloqueado" : "desbloqueado"} por ${rol}`);
  guardarEstado();
  res.json({ ok: true, celulares: verCelulares(), bloqueoNoVino: BLOQUEO_NO_VINO });
});
// 🍟 Productos: el admin y el dueño agregan, cambian precios, marcan "solo caja" u ocultan
app.get("/api/productos", (req, res) => {
  const rol = rolAdmin(req);
  if (!rol) return res.status(401).json({ error: "Clave incorrecta" });
  const categorias = [...new Set(IDS.filter((id) => !esAdicion(id) && !esBebida(id)).map((id) => PRODUCTOS[id].categoria).filter(Boolean))];
  res.json({ productos: verProductos(), categorias });
});
app.post("/api/productos", (req, res) => {
  const rol = rolAdmin(req);
  if (!rol) return res.status(401).json({ error: "Clave incorrecta" });
  const r = guardarProducto(req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  console.log(`🍟 Producto ${req.body?.id ? "cambiado" : "nuevo"} por ${rol}: ${PRODUCTOS[r.id].nombre} ${pesos(PRODUCTOS[r.id].precio)}${soloCaja(r.id) ? " (solo caja)" : ""}${oculto(r.id) ? " (oculto)" : ""}`);
  res.json({ ok: true, id: r.id, productos: verProductos() });
});
// 🧹 Empezar de cero (solo el dueño): vacía la cola y las conversaciones, la numeración vuelve a #1
// y, si se pide, el historial de ventas queda guardado aparte (no se pierde, pero deja de contar).
app.post("/api/ajustes/reiniciar", (req, res) => {
  const rol = rolAdmin(req);
  if (!rol) return res.status(401).json({ error: "Clave incorrecta" });
  if (rol !== "super") return res.status(403).json({ error: "🔒 Solo el dueño (super admin) puede empezar de cero." });
  if (String(req.body?.confirmar || "").trim().toUpperCase() !== "BORRAR") return res.status(400).json({ error: "Escribe BORRAR para confirmar." });
  for (const b of rafagas.values()) clearTimeout(b.timer);
  rafagas.clear();
  // Lo que estaba en cola vuelve al inventario
  for (const s of separados) if (separadoActivo(s)) devolverInventario(s);
  for (const c of clientes.values()) if (c.pedido && ["recibido", "en_camino"].includes(c.pedido.estado)) devolverInventario(c.pedido);
  const pedidos = separados.length;
  clientes.clear();
  porCodigo.clear();
  memesVistosPorCliente.clear();
  rondaDeMensaje.clear();
  separados = [];
  contador = 0;
  let ventasBorradas = 0;
  if (req.body?.ventas) {
    ventasBorradas = ventas.size;
    try {
      if (fs.existsSync(ARCHIVO_VENTAS)) fs.renameSync(ARCHIVO_VENTAS, path.join(CARPETA_DATOS, `ventas-hasta-${fechaBogota(ahora())}-${Date.now()}.jsonl`));
    } catch (e) {
      console.error("No pude apartar las ventas:", e.message);
    }
    ventas.clear();
  }
  recalcularOpciones();
  guardarEstado();
  console.log(`🧹 Empezar de cero: ${pedidos} pedido(s) de la página/caja, ${ventasBorradas} venta(s) apartadas`);
  res.json({ ok: true, mensaje: `🧹 Listo: cola vacía, el próximo pedido será el #1${req.body?.ventas ? " y las ventas empiezan en $0" : ""}.` });
});

// Inventario: ver y cambiar lo que hay
app.get("/api/cocina/inventario", (req, res) => {
  if (!claveOk(req, CLAVE_COCINA_WEB)) return res.status(401).json({ error: "Clave incorrecta" });
  res.json({ productos: datosInventario(), avisarCuandoQuedan: AVISAR_QUEDAN });
});
app.post("/api/cocina/inventario", (req, res) => {
  if (!claveOk(req, CLAVE_COCINA_WEB)) return res.status(401).json({ error: "Clave incorrecta" });
  const error = cambiarInventario(req.body);
  if (error) return res.status(400).json({ error });
  res.json({ productos: datosInventario(), avisarCuandoQuedan: AVISAR_QUEDAN });
});
// Lo que sirve para armar pedidos de caja
app.get("/api/cocina/menu", (req, res) => {
  if (!claveOk(req, CLAVE_COCINA_WEB)) return res.status(401).json({ error: "Clave incorrecta" });
  res.json(datosMenuWeb(true));
});
app.post("/api/cocina/caja", (req, res) => {
  if (!claveOk(req, CLAVE_COCINA_WEB)) return res.status(401).json({ error: "Clave incorrecta" });
  const r = crearPedidoCaja(req.body);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ ok: true, codigo: r.separado.codigo });
});
app.get("/api/cocina/comprobante/:codigo", (req, res) => {
  if (!claveOk(req, CLAVE_COCINA_WEB)) return res.status(401).end();
  const s = separadoPorCodigo(req.params.codigo);
  if (!s || !s.comprobantes || !fs.existsSync(archivoComprobante(s))) return res.status(404).end();
  res.set("Cache-Control", "no-store").sendFile(archivoComprobante(s));
});
// Acciones de la pantalla: usan los mismos comandos que el equipo escribe por WhatsApp (/listo 23, /pagook 23…)
app.post("/api/cocina/:codigo/:accion", async (req, res) => {
  if (!claveOk(req, CLAVE_COCINA_WEB)) return res.status(401).json({ error: "Clave incorrecta" });
  const codigo = String(Number(req.params.codigo));
  let accion = req.params.accion;
  const s = separadoPorCodigo(codigo);
  if (accion === "corregir") {
    const r = corregirPedido(s, req.body);
    if (r.error) return res.status(400).json({ error: r.error });
    if (s.gratis) return res.json({ ok: true, mensaje: `✏️ #${codigo} corregido · 🎁 sigue gratis (vale ${pesos(s.valorRegalado)})` });
    return res.json({ ok: true, mensaje: `✏️ #${codigo} corregido: ${pesos(r.antes)} → ${pesos(s.total)}${r.devolver ? `. Hay que devolverle ${pesos(r.devolver)}` : s.debe ? `. Falta cobrar ${pesos(s.debe)}` : ""}` });
  }
  if (accion === "agregar") {
    const r = agregarAPedido(s, req.body);
    if (r.error) return res.status(400).json({ error: r.error });
    if (s.gratis) return res.json({ ok: true, mensaje: `➕ Agregado al #${codigo} · 🎁 también gratis (${pesos(r.valor)})` });
    return res.json({ ok: true, mensaje: `➕ Agregado al #${codigo} (${pesos(r.valor)}). Total: ${pesos(s.total)}` });
  }
  if (s && ["pagook", "pagomal"].includes(accion)) {
    s.pago = accion === "pagook" ? "ok" : "rechazado";
    s.metodo = accion === "pagook" ? "transferencia" : "";
    s.actualizado = ahora();
    guardarEstado();
    return res.json({ ok: true, mensaje: accion === "pagook" ? `✅ Pago del #${codigo} confirmado.` : `❌ El #${codigo} paga al recoger.` });
  }
  // "Ya pagó" / "Lo recogió" diciendo cómo pagó (para el cuadre de caja)
  const [base, metodo] = accion.split("_");
  if (s && ["efectivo", "transferencia"].includes(metodo) && ["cobrado", "entregado"].includes(base)) {
    s.metodo = metodo;
    s.pago = "ok";
    s.debe = 0;
    s.devolver = 0;
    if (base === "cobrado") { s.actualizado = ahora(); guardarEstado(); return res.json({ ok: true }); }
    accion = "entregado";
  }
  if (s && accion === "cobrado") {
    s.pago = "ok";
    s.actualizado = ahora();
    guardarEstado();
    return res.json({ ok: true });
  }
  const comando = { listo: "listo", salio: "salio", salioigual: "salio", entregado: "entregado", cancelar: "cancelar", novino: "cancelar", pagook: "pagook", pagomal: "pagomal" }[accion];
  if (!comando) return res.status(400).json({ error: "Acción desconocida" });
  const respuestas = [];
  try {
    await comandoEquipo(null, `/${comando} ${codigo}${accion === "salioigual" ? " si" : accion === "novino" ? " novino" : ""}`, async (msg) => respuestas.push(msg));
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
  guardarEstado();
  const mensaje = respuestas.join("\n");
  if (/^No encontr/.test(mensaje)) return res.status(404).json({ error: mensaje });
  res.json({ ok: true, mensaje, confirmar: /Salir igual|NO está verificado/.test(mensaje) });
});
// El cliente sube el pantallazo del pago desde la página
app.post("/api/separado/:token/comprobante", (req, res) => {
  if (demasiadosIntentos(req.ip)) return res.status(429).json({ error: "Muchos intentos seguidos. Espera unos minutos 🙏" });
  const s = separados.find((x) => x.token === req.params.token);
  if (!s || !separadoActivo(s)) return res.status(404).json({ error: "No encontré ese pedido." });
  if (s.pago === "ok") return res.json(estadoPublico(s));
  const error = guardarComprobante(s, req.body?.imagen);
  if (error) return res.status(400).json({ error });
  res.json(estadoPublico(s));
});

app.get("/webhook", (req, res) => {
  if (req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === VERIFY_TOKEN) {
    console.log("Webhook verificado");
    return res.status(200).send(req.query["hub.challenge"]);
  }
  return res.sendStatus(403);
});

app.post("/webhook", (req, res) => {
  if (APP_SECRET) {
    const firma = req.get("x-hub-signature-256") || "";
    const esperada = "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(req.rawBody || "").digest("hex");
    const ok = firma.length === esperada.length && crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperada));
    if (!ok) {
      console.warn("Firma inválida, petición ignorada");
      return res.sendStatus(401);
    }
  }
  res.sendStatus(200); // responder ya para que Meta no reintente

  for (const entry of req.body?.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      for (const st of v.statuses || []) manejarEstadoEntrega(st);
      for (const m of v.messages || []) {
        const contacto =
          (v.contacts || []).find((x) => (m.from && x.wa_id === m.from) || (m.from_user_id && x.user_id === m.from_user_id)) || v.contacts?.[0];
        recibir(m, contacto?.profile?.name, contacto).catch((e) => console.error("Error recibiendo:", e?.message || e));
      }
    }
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Bot de ${MARCA} corriendo en puerto ${PORT}`);
  console.log(
    `Equipo: ${EQUIPO.length} celular(es) | Modelo: ${GROQ_MODEL} | Barrios: ${BARRIOS.join(", ") || "todos"} | Horario: ${
      textoHorario()
    } | Nequi: ${NEQUI ? "sí" : "no"}`
  );
  console.log(
    `Memes: ${MEMES_ACTIVOS ? `${memesEnCarpeta.size} en la carpeta, salen ${Math.round(PROB_MEME * 100)}% de las veces` : MEMES.activo === false ? "apagados en menu.js" : "no hay carpeta memes (no se mandan)"}${
      MEMES_ACTIVOS ? ` | Dirección: ${urlPublica || "se toma con el primer mensaje"}` : ""
    }`
  );
  if (MEMES_ACTIVOS && memesFaltantes.length) console.warn(`⚠️ Memes nombrados en menu.js que NO están en la carpeta memes: ${memesFaltantes.join(", ")}`);
  console.log(`Guardado: ${ARCHIVO_ESTADO}`);
  if (env.RAILWAY_ENVIRONMENT && !env.RAILWAY_VOLUME_MOUNT_PATH && !env.DATA_DIR)
    console.warn("⚠️ Sin Volume en Railway: los pedidos se pierden en cada despliegue. Crea un Volume y móntalo (ej. /data).");
  if (!COCINA) console.warn("⚠️ Falta MI_NUMERO_COCINA: nadie recibirá pedidos ni avisos.");
  if (!GROQ_API_KEY) console.warn("⚠️ Falta GROQ_API_KEY: el bot no podrá entender mensajes.");
});
