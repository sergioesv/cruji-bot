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

## Luz del local (ESP32)

| Luz | Qué significa |
|---|---|
| **Parpadea** | Hay que cocinar YA: llegó un pedido de WhatsApp, o le llegó la hora a un separado |
| **Fija** | Alguien viene en camino y su pedido se está preparando |
| **Apagada** | Nada pendiente |

El botón del ESP32 (o `/visto` por WhatsApp, o "💡 Ya lo vi" en la pantalla de cocina) significa "ya lo vi": deja de parpadear. Cuando marcan el pedido como listo, se apaga.

**Pasos**
1. En Railway agrega la variable `ESP32_CLAVE` con una clave larga inventada.
2. Abre `esp32/luz_pedidos/luz_pedidos.ino` en el Arduino IDE (placa "ESP32 Dev Module"), cambia las 4 líneas de CONFIGURACIÓN (WiFi, clave del WiFi, dirección del bot, `ESP32_CLAVE`) y súbelo.
3. Sin nada más, usa el LED azul de la placa (GPIO 2) y el botón BOOT (GPIO 0). Para un bombillo o tira LED de verdad, conecta un **módulo relé** (o MOSFET para tiras de 12 V) al GPIO 2. Buzzer opcional en GPIO 4.

## Pantalla de cocina

`https://tu-bot.up.railway.app/cocina.html?clave=TU_CLAVE` → lista de separados con la hora a la que toca cocinar cada uno, y botones Listo / Lo recogió / Cancelar. Usa `ESP32_CLAVE` (o `COCINA_CLAVE` si pones una distinta).

## Comandos nuevos por WhatsApp (celular de cocina)

- `/listo 7` → el separado #7 está listo (el estudiante lo ve en la página)
- `/entregado 7` · `/cancelar 7` → también sirven con separados
- `/visto` → apaga el parpadeo de la luz
- `/pedidos` → ahora también muestra los separados
