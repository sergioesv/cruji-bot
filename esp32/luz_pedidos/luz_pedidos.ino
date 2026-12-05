/*
 * LUZ DE PEDIDOS — ESP32
 * Pregunta al bot cada 3 segundos y prende la luz del local:
 *   PARPADEO → hay que cocinar YA (pedido nuevo de WhatsApp, o un separado de la página cuya hora llegó)
 *   FIJO     → alguien viene en camino y su pedido se está preparando
 *   APAGADO  → nada pendiente
 * Botón: "ya lo vi" → deja de parpadear (queda fijo hasta que marquen el pedido como listo).
 *
 * CONEXIONES
 *   PIN_LUZ    GPIO 2 = LED azul de la placa. Para un bombillo/tira LED usa un módulo relé o un MOSFET en ese pin.
 *   PIN_BOTON  GPIO 0 = botón BOOT de la placa (o un pulsador entre GPIO 0 y GND).
 *   PIN_PITO   (opcional) buzzer activo en GPIO 4: pita cuando entra algo nuevo. Pon -1 si no tienes.
 *
 * Solo necesitas cambiar las 4 líneas de CONFIGURACIÓN. Se programa con el Arduino IDE
 * (placa "ESP32 Dev Module"); no necesita librerías extra.
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

// ===================== CONFIGURACIÓN =====================
const char* WIFI_NOMBRE = "NombreDelWifi";
const char* WIFI_CLAVE  = "ClaveDelWifi";
const char* SERVIDOR    = "https://tu-bot.up.railway.app"; // la dirección del bot en Railway, sin "/" al final
const char* CLAVE_ESP32 = "la-misma-ESP32_CLAVE-de-Railway";
// =========================================================

const int PIN_LUZ = 2;
const int PIN_BOTON = 0;
const int PIN_PITO = -1;
const bool LUZ_ACTIVA_EN_ALTO = true; // algunos relés se prenden con LOW: cámbialo a false

const unsigned long CADA_MS = 3000;

String modo = "APAGADO";
int cantidad = 0;
unsigned long ultimaConsulta = 0;
unsigned long ultimoParpadeo = 0;
bool luzPrendida = false;
int fallosSeguidos = 0;

void ponerLuz(bool on) {
  luzPrendida = on;
  digitalWrite(PIN_LUZ, (on == LUZ_ACTIVA_EN_ALTO) ? HIGH : LOW);
}

void pitar(int veces) {
  if (PIN_PITO < 0) return;
  for (int i = 0; i < veces; i++) {
    digitalWrite(PIN_PITO, HIGH); delay(150);
    digitalWrite(PIN_PITO, LOW);  delay(120);
  }
}

void conectarWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.print("Conectando a WiFi");
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NOMBRE, WIFI_CLAVE);
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) {
    ponerLuz(i % 2); // parpadeo lento mientras conecta
    delay(250);
    Serial.print(".");
  }
  ponerLuz(false);
  Serial.println(WiFi.status() == WL_CONNECTED ? " listo" : " falló (reintento luego)");
}

// Hace la petición y lee "MODO N"
bool pedir(const char* metodo, const String& ruta) {
  WiFiClientSecure cliente;
  cliente.setInsecure(); // no verifica el certificado: suficiente para una luz
  HTTPClient http;
  http.setTimeout(5000);
  if (!http.begin(cliente, String(SERVIDOR) + ruta + "?clave=" + CLAVE_ESP32)) return false;
  int codigo = String(metodo) == "POST" ? http.POST("") : http.GET();
  bool ok = false;
  if (codigo == 200) {
    String r = http.getString();
    r.trim();
    int espacio = r.indexOf(' ');
    String nuevoModo = espacio > 0 ? r.substring(0, espacio) : r;
    int nuevaCantidad = espacio > 0 ? r.substring(espacio + 1).toInt() : 0;
    if (nuevoModo == "PARPADEO" && modo != "PARPADEO") pitar(2); // entró algo nuevo
    modo = nuevoModo;
    cantidad = nuevaCantidad;
    ok = true;
  } else {
    Serial.printf("Respuesta %d: %s\n", codigo, http.getString().c_str());
  }
  http.end();
  return ok;
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_LUZ, OUTPUT);
  pinMode(PIN_BOTON, INPUT_PULLUP);
  if (PIN_PITO >= 0) pinMode(PIN_PITO, OUTPUT);
  ponerLuz(false);
  conectarWifi();
}

void loop() {
  unsigned long t = millis();

  // Botón "ya lo vi"
  if (digitalRead(PIN_BOTON) == LOW) {
    delay(40);
    if (digitalRead(PIN_BOTON) == LOW) {
      Serial.println("Botón: visto");
      conectarWifi();
      pedir("POST", "/esp32/visto");
      while (digitalRead(PIN_BOTON) == LOW) delay(10); // esperar a que lo suelten
    }
  }

  // Preguntar al bot
  if (t - ultimaConsulta >= CADA_MS) {
    ultimaConsulta = t;
    conectarWifi();
    if (WiFi.status() == WL_CONNECTED && pedir("GET", "/esp32")) {
      fallosSeguidos = 0;
      Serial.printf("%s %d\n", modo.c_str(), cantidad);
    } else if (++fallosSeguidos >= 5) {
      modo = "SIN_CONEXION"; // tras ~15 s sin respuesta, un destello corto cada 2 s avisa que algo anda mal
    }
  }

  // Mostrar
  if (modo == "PARPADEO") {
    if (t - ultimoParpadeo >= 400) { ultimoParpadeo = t; ponerLuz(!luzPrendida); }
  } else if (modo == "FIJO") {
    ponerLuz(true);
  } else if (modo == "SIN_CONEXION") {
    ponerLuz((t % 2000) < 80);
  } else {
    ponerLuz(false);
  }
  delay(10);
}
