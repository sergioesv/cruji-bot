# cruji-bot

Bot de pedidos por WhatsApp + página para **separar pedidos** + **luz en el local con ESP32**.

## Página para separar (estudiantes)

La página queda en la dirección del bot en Railway (ej. `https://tu-bot.up.railway.app/`).
El estudiante elige, dice **en cuánto llega** (ya / 10 / 15 / 20 / 30 / 45 / 60 min), pone nombre y celular, y toca **Separar**. Paga al recoger.
La página se queda mostrando cómo va su pedido (separado → en cocina → listo) y vibra/suena cuando está listo.

- Cocina recibe el aviso por WhatsApp con botones **✅ Listo** / **❌ Cancelar**.
- La comida **no se empieza al tiro**: se empieza `minutosPreparacion` antes de que llegue (así no se enfría si se demora, y no espera si llega a tiempo).
- **Cupos por franja:** la página no acepta más de `cuposPorFranja` separados (por defecto 3) que haya que empezar a cocinar en la misma franja de `minutosFranja` (10 min). Así no se promete más de lo que una persona alcanza a freír y queda espacio para los del mostrador. Los botones llenos dicen "lleno"; un pedido de más de `unidadesPedidoGrande` unidades ocupa 2 cupos.
- Ajustes en `menu.js` → `separar` (minutos de preparación, opciones de llegada, límites).
- El logo está en `web/logo.jpg`.

## Luces de cocina (ESP32)

**Recomendado: Waveshare ESP32-S3-Relay-6CH** → `esp32/luz_pedidos_s3_relay6ch/luz_pedidos_s3_relay6ch.ino`

| Relé | Color | Qué significa | Se apaga cuando… |
|---|---|---|---|
| CH1 | 🔴 Rojo | Hay que cocinar YA y nadie lo ha visto (caja, WhatsApp o separado al que le llegó la hora) | tocan "Ya lo vi" (botón BOOT, pantalla o `/visto`) |
| CH2 | 🟡 Amarillo | Hay pedidos en preparación | los marcan listos |
| CH3 | 🔵 Azul | Alguien pagó y subió el pantallazo | quien atiende toca "Pago OK" o "No llegó" |
| CH4 | 🟢 Verde | Hay pedidos listos esperando que los recojan | los marcan "Lo recogió" |
| CH5 | 📢 Sirena (opcional) | Suena unos segundos cuando entra algo nuevo | sola |

El LED RGB de la placa repite el color más importante y el pito suena: 3 agudos = pedido nuevo, 2 graves = pago. Si nadie toca "Ya lo vi", vuelve a pitar cada 30 s.

Placa sencilla (ESP32 normal, una sola luz): `esp32/luz_pedidos/luz_pedidos.ino`.

**Pasos**
1. En Railway agrega la variable `ESP32_CLAVE` con una clave larga inventada.
2. Abre el `.ino` en el Arduino IDE, pon la `ESP32_CLAVE` en CONFIGURACIÓN y súbelo (placa "ESP32S3 Dev Module", USB CDC On Boot: Enabled).
   El WiFi de la Waveshare se configura desde el celular: conéctate a la red "Papayan-Luces" (clave papayan123) y elige el WiFi del local. Sostener BOOT 5 s lo borra para configurar otro.
3. Respuesta de `/esp32`: `PARPADEO 2 PAGOS 1 LISTOS 0` (los ESP32 viejos solo leen las dos primeras palabras y siguen funcionando).

## ⚙️ Ajustes (administrador)

**papayanpopayan.com/admin** → pide la clave **cada vez** que se entra (no se queda abierto), tiene botón **🔒 Salir** y se cierra solo tras 10 minutos sin uso. Tras 10 claves malas desde el mismo lugar se bloquea 15 minutos.

| Rol | Clave | Puede cambiar |
|---|---|---|
| 🍳 Cocina | `COCINA_CLAVE` | cola, caja, inventario |
| ⚙️ Administrador | `ADMIN_CLAVE` | horario, abrir/cerrar, cupos, WhatsApp, Google, clave de cocina |
| 👑 Super admin (dueño) | `SUPERADMIN_CLAVE` | todo, más el enlace/llave de pago, la clave del administrador y la suya |

- **Horario por día**, con días cerrados y horarios que pasan de medianoche. El bot, la página y Google lo leen de aquí.
- **🔑 Claves** de cocina, administrador y super admin (las tres deben ser distintas).
- **Cerrar ya / Volver a abrir** para imprevistos, con un **mensaje para los clientes** ("Se fue la luz ⚡"): se elige uno rápido o se escribe. Por WhatsApp: `/cerrar se fue la luz` y `/abrir`.
- Minutos de preparación, cupos, enlace de pago Bre-B, WhatsApp del bot, tiempo de domicilio, aviso de inventario y estrellas de Google.

- **🧹 Empezar de cero** (solo el dueño): vacía la cola y las conversaciones, la numeración vuelve a #1 y, si se marca, las ventas quedan en $0. El historial anterior se guarda aparte en el Volume (`ventas-hasta-…jsonl`), no se pierde.

Lo que se guarda aquí manda sobre `menu.js` y queda en el disco (Volume).

## 📊 Control de ventas

**papayanpopayan.com/ventas** (también desde el botón 📊 de /admin). Pide la clave cada vez, como /admin.

- **👑 Dueño y ⚙️ administrador:** hoy, ayer, 7 días, este mes, mes pasado o las fechas que quiera, y **⬇️ Descargar para Excel**.
- Total vendido, pedidos, promedio por pedido y comparación con el periodo anterior (si es hoy, contra ayer a la misma hora).
- **Cuadre de caja:** efectivo, transferencia, por cobrar y cancelados (los cancelados no suman).
- Por canal (página, caja, WhatsApp, domicilio), **lo más vendido** (con sabores y adiciones), ventas por día y **horas pico**.
- Cada pedido queda anotado en el disco (`ventas.jsonl` en el Volume) al crearse y se actualiza si lo cancelan o lo entregan. No se borra aunque se borre la memoria del bot.
- Para que el cuadre cuadre, en la caja se marca **💵 Pagó efectivo / 📲 Pagó transf.** y, al entregar un pedido sin pagar, **🤝 Recogió · 💵** o **🤝 Recogió · 📲**. Los pagos con pantallazo confirmados cuentan solos como transferencia.

## Pantalla de cocina (cola en orden + pedidos de caja + pagos)

**papayanpopayan.com/cocina** → pide la clave de cocina una vez por celular (`COCINA_CLAVE`, se puede cambiar en /admin).

- **🍳 Cola:** TODOS los pedidos en un solo lugar y numerados en el orden en que hay que cocinarlos: los de la página, los de la caja y los de WhatsApp. Así nadie depende de la memoria.
- **➕ Pedido de caja:** quien atiende toca los productos, las adiciones y escribe "sin piña"; queda en la cola y prende el rojo. Los pedidos de caja también ocupan cupo, así la página no promete de más cuando el mostrador está lleno.
- **💳 Pagos:** el cliente paga con el enlace de Bre-B desde la página y sube el pantallazo → luz azul → "👀 Ver pantallazo", revisas tu app y tocas "✅ Pago OK" o "❌ No llegó". El cliente lo ve en su página.

- **✏️ Agregar o corregir un pedido:** cada pedido de la página o de la caja tiene este botón. Arriba salen sus productos con − / + para quitar lo que se ingresó mal, y abajo se toca lo que va en su lugar o lo que quiere agregar (pidió costillas y luego quiere gaseosa). Queda en el mismo número, el inventario y la venta se ajustan, y si ya había pagado la tarjeta dice "💵 Falta cobrar $X" o "↩️ Devolverle $X". Si agregan comida a un pedido listo, vuelve a cocina.

- **📦 Inventario:** se escribe lo que HAY: sabores de cada gaseosa (agregar / quitar), cuántas unidades, o solo "Hay / Se acabó" para lo que no se cuenta. Cada venta (página, caja, WhatsApp) descuenta sola y un pedido cancelado devuelve. Al llegar a 0 deja de ofrecerse en todas partes y avisa al equipo cuando quedan pocas (`menu.js` → `inventario.avisarCuandoQuedan`).

Para activar el pago anticipado pega tu enlace en `menu.js` → `enlacePago` (o la variable `ENLACE_PAGO` en Railway).

## Comandos nuevos por WhatsApp (celular de cocina)

- `/listo 7` → el separado #7 está listo (el estudiante lo ve en la página)
- `/entregado 7` · `/cancelar 7` → también sirven con separados
- `/visto` → apaga el parpadeo de la luz
- `/pedidos` → ahora también muestra los separados

## 💸 Gastos y compras

- **Equipo** (🍳 /cocina → 💸 Gastos): elige el tipo, escribe qué (ej. *3 kg de papa*) y el valor, y si la plata salió **de la caja**. Solo puede borrar lo que anotó hoy.
- **Admin y dueño** (📊 /ventas → Gastos y ganancia): anotan con cualquier fecha (arriendo, nómina, recibos), borran y descargan el Excel de gastos.
- Tipos: 🥔 Materia prima · 🥡 Empaques · 🧽 Aseo · 💡 Servicios · 🏠 Arriendo · 👥 Nómina · 🛠️ Mantenimiento · 📦 Otros.
- /ventas muestra: **Ventas − (materia prima + empaques) = lo que deja la comida**, y **− lo demás = ganancia**. En el cuadre: *efectivo que debe haber* = efectivo cobrado − gastos pagados con la caja.
- **➕ Entrada** (botón arriba en la misma pestaña 💸 Gastos, y 💰 Entrada de dinero en /ventas): plata que no es venta. 👤 Aporte de socio (accionista), 💵 Base de caja, 🏦 Préstamo y 🙏 Propinas cuentan en la caja pero **no** como ganancia; ♻️ Venta de otras cosas (aceite usado, reciclaje) y 📦 Otro ingreso **sí** suman a la ganancia.
- Efectivo que debe haber = efectivo cobrado + entradas a la caja − gastos pagados con la caja.
- Se guardan en `gastos.json` (en el volumen). "Empezar de cero" no los borra.

## 🍟 Productos y precios (sin programar)

En **/admin → 🍟 Productos y precios** (admin y dueño):
- **＋ Agregar producto:** nombre, precio, comida o bebida, categoría (o una nueva), sabores separados por coma, si lleva salsas o adiciones.
- **¿Dónde se vende?** *Página, WhatsApp y caja* o **Solo en caja** (ej. el café de la mañana: se cobra en el mostrador y no sale en la página ni en el bot).
- Tocar un producto para cambiar nombre, precio o descripción, o **🙈 Ya no se vende** (se oculta en todas partes; se puede volver a poner).
- Se guarda en `estado.json` y manda sobre `menu.js`. Los sabores y cantidades se manejan en Cocina → 📦 Inventario.

## Cómo está organizado

- **🍳 /cocina:** solo **Cola** y **Caja** a la vista (para vender rápido). En **⋮**: 📦 Inventario, 💸 Gastos y entradas, ⚙️ Administración.
- **⚙️ /admin**, en pestañas: **🏪 Local** (abrir/cerrar, horario, separar), **🍟 Productos** (productos, precios, aviso de inventario), **📊 Ventas** (ventas, gastos, entradas y ganancia; es /ventas por dentro) y **⚙️ Ajustes** (pagos, WhatsApp, Google, claves, empezar de cero).

## 🎁 Gratis (comida del equipo, cortesías, lo que se quemó)

En la **Caja**, al enviar, tocar **🎁 Gratis** y el motivo (Comida del equipo, Cortesía a un cliente, Se quemó o se dañó, Reposición, Prueba, o escribirlo). Se cocina y descuenta inventario como cualquier pedido, pero **no suma a la venta**. En /ventas sale aparte: cuánto valía lo regalado y por qué.

## 📵 Clientes que separan y no vienen

- En la cola, los pedidos de la página tienen **🚫 No vino** (también por WhatsApp: `/cancelar 23 novino`). Queda anotado en el celular del cliente.
- Cada celular lleva: pidió, recogió, no vino, canceló.
- **Bloqueo automático:** a las **2** veces que no viene (si no ha recogido más veces de las que falló) ya no puede separar por la página; el equipo recibe un aviso. Puede seguir pidiendo por WhatsApp o en el local.
- **/admin → 🏪 Local → 📵:** lista de los que no vienen y bloqueados, bloquear un número a mano, desbloquear (le borra los "no vino") y ver todos.

## 🔐 Verificación del celular (como en una pasarela de pago)

- La **primera vez** que un número separa por la página, le llega a su WhatsApp un **código de 4 dígitos** (plantilla de Meta). Lo escribe en la página y queda separado. Después ese número ya no lo vuelve a pedir.
- Los números que ya recogieron alguna vez no lo piden.
- El cliente **no tiene que escribirle a nadie**: el código llega solo, se puede reenviar a los 30 s, vence en 10 min, máximo 5 intentos y 4 envíos por hora.
- **Plan B (sin plantilla aprobada):** la página muestra **"✅ Confirmar con WhatsApp"**. Se abre el WhatsApp del cliente con el mensaje listo ("Confirmo mi pedido en Papayán 🔐 1234"), lo envía, el sistema confirma que llegó desde el mismo número y la página separa sola. Es gratis porque el cliente escribe primero. Ese mensaje no pasa al bot.
- Si no hay forma de verificar (sin WhatsApp configurado), el pedido **pasa sin verificar** para no perder la venta.
- **Plantilla en Meta (WhatsApp Manager → Plantillas):** categoría *Autenticación*, nombre `codigo_verificacion`, idioma *Español (es)*, botón *Copiar código*. Para usar otro nombre o idioma: variables `WA_PLANTILLA_CODIGO` y `WA_PLANTILLA_IDIOMA` en Railway. Para apagar la verificación: `VERIFICAR_CELULAR=no`.

## 🤖 Bot de WhatsApp: informa y manda a la página

Con `botTomaPedidos: false` en `menu.js` (así está ahora):
- **No toma pedidos.** Si alguien pide por WhatsApp, le contesta con el link de la página.
- **Informa:** menú con precios, horario, ubicación y preguntas generales.
- **Si no puede usar la página** ("no tengo datos", "no me abre", "me lo anotas") o pide hablar con alguien, tiene una queja o quiere cancelar, le da el WhatsApp y el teléfono de **Andrés** (`atiende` y `telefonoPublico` en `menu.js`).
- Sigue procesando los mensajes **"Confirmo mi pedido…"** de la verificación del celular.
- Para volver a que tome pedidos completos: `botTomaPedidos: true`.
- **Domicilios:** con `domicilios: false` (así está ahora) el bot dice claro que no hay domicilios, solo para recoger, y manda el link. Cuando tengan domicilios, se cambia a `true` y se llenan `barrios` / tarifas.

En la página, el botón **💬 Escríbenos** lleva al WhatsApp de Andrés, no al bot.

**Desde un computador**, la confirmación muestra un **código QR**. Se escanea con el celular, se abre WhatsApp con el mensaje listo y solo hay que enviarlo.

### 😂 Memes en los pedidos de la página

Quien confirma su número por WhatsApp abre la ventana de 24 h, así que el bot le puede escribir gratis:
- **Al confirmar:** meme de *confirmado* + "Tu pedido quedó separado" con el link.
- **En preparación** (cuando la cocina marca que lo vio, con el botón de la luz o "Visto"): meme de *en_cocina* + "Ya estamos preparando tu pedido".
- **Listo** (en /cocina): "¡Tu pedido #X está listo! Pasa a recogerlo".
- **Entregado:** meme de *entregado* (o *entregado_noche* tarde) + gracias y link para la reseña de Google.
- **Cancelado** (no "No vino"): meme de *cancelado* + el WhatsApp de Andrés.

Los memes salen con la misma probabilidad de `menu.js` (MEMES). En el bot siguen saliendo al saludar, al dar gracias, con el local cerrado y con stickers.
