/*
 * LUCES DE COCINA — Waveshare ESP32-S3-Relay-6CH
 * Pregunta al bot cada 3 segundos y prende un bombillo de color por cada cosa:
 *
 *   RELÉ 1 (GPIO 1)  🔴 ROJO      Hay que cocinar YA y nadie lo ha visto (pedido de caja, de WhatsApp,
 *                                  o un separado de la página cuya hora llegó). Se apaga con "Ya lo vi".
 *   RELÉ 2 (GPIO 2)  🟡 AMARILLO  Hay pedidos en preparación (alguien viene en camino / está esperando).
 *   RELÉ 3 (GPIO 41) 🔵 AZUL      Alguien pagó y subió el pantallazo: quien atiende revisa el Bre-B
 *                                  y toca "Pago OK" en la pantalla de cocina. Se apaga solo al confirmar.
 *   RELÉ 4 (GPIO 42) 🟢 VERDE     Hay pedidos listos esperando que los recojan.
 *   RELÉ 5 (GPIO 45) 📢 SIRENA    (opcional) Se prende unos segundos cuando entra algo nuevo.
 *                                  Sirve para una baliza giratoria o un timbre de 110 V.
 *   RELÉ 6 (GPIO 46)              Libre.
 *
 *   LED RGB de la placa (GPIO 38): muestra el color más importante (rojo y azul titilan).
 *   Pito de la placa (GPIO 21): 3 pitidos agudos = pedido nuevo · 2 graves = pago por revisar.
 *   Botón BOOT (GPIO 0): "Ya lo vi" → el rojo pasa a amarillo (lo estás haciendo).
 *
 * CONEXIÓN DE LOS BOMBILLOS (⚠️ 110 V: si no has trabajado con corriente, pídele ayuda a un electricista)
 *   Cada relé es un interruptor. Por cada bombillo: la FASE pasa por COM y sale por NO hacia el bombillo;
 *   el NEUTRO va directo al bombillo. Sirven bombillos LED de color de 110 V (rosca E27) o tiras LED de 12 V
 *   con su fuente. Los relés NO titilan a propósito (se gastarían): si quieres algo que titile, usa un
 *   bombillo o baliza que titile por sí sola.
 *   La placa se alimenta por USB-C (5 V) o por su bornera de 7–36 V.
 *
 * PROGRAMARLA (Arduino IDE)
 *   1. Instala "esp32 by Espressif" en el Gestor de tarjetas.
 *   2. Placa: "ESP32S3 Dev Module". En Herramientas pon "USB CDC On Boot: Enabled" para ver mensajes.
 *   3. Cambia las 4 líneas de CONFIGURACIÓN y súbelo. No necesita librerías extra.
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

// ===================== CONFIGURACIÓN =====================
const char* WIFI_NOMBRE = "NombreDelWifi";
const char* WIFI_CLAVE  = "ClaveDelWifi";
const char* SERVIDOR    = "https://www.papayanpopayan.com"; // sin "/" al final
const char* CLAVE_ESP32 = "la-misma-ESP32_CLAVE-de-Railway";
// =========================================================

// Pines de la Waveshare ESP32-S3-Relay-6CH
const int RELE_ROJO     = 1;   // CH1
const int RELE_AMARILLO = 2;   // CH2
const int RELE_AZUL     = 41;  // CH3
const int RELE_VERDE    = 42;  // CH4
const int RELE_SIRENA   = 45;  // CH5 (opcional)
const int RELE_LIBRE    = 46;  // CH6
const int PIN_RGB       = 38;  // LED RGB WS2812 de la placa
const int PIN_PITO      = 21;  // pito (buzzer pasivo) de la placa
const int PIN_BOTON     = 0;   // botón BOOT

const bool RELE_ACTIVO_EN_ALTO = true;   // si los relés hacen lo contrario, cámbialo a false
const bool USAR_PITO = true;             // false = sin pitidos
const unsigned long CADA_MS = 3000;      // cada cuánto pregunta al bot
const unsigned long SIRENA_MS = 4000;    // cuánto suena la sirena del relé 5 cuando entra algo
const unsigned long RECORDAR_MS = 30000; // si nadie toca "Ya lo vi", vuelve a pitar cada 30 s…
const int RECORDAR_VECES = 6;            // …hasta 6 veces

// Lo que respondió el bot: "PARPADEO 2 PAGOS 1 LISTOS 0"
String modo = "APAGADO";
int cantidad = 0, pagos = 0, listos = 0;
bool sinConexion = false;
int fallosSeguidos = 0;
unsigned long ultimaConsulta = 0, sirenaHasta = 0, ultimoRecordatorio = 0;
int recordatorios = 0;

void rele(int pin, bool on) { digitalWrite(pin, (on == RELE_ACTIVO_EN_ALTO) ? HIGH : LOW); }

void rgb(uint8_t r, uint8_t g, uint8_t b) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  rgbLedWrite(PIN_RGB, r, g, b);
#else
  neopixelWrite(PIN_RGB, r, g, b);
#endif
}

void pitar(int veces, int frecuencia) {
  if (!USAR_PITO) return;
  for (int i = 0; i < veces; i++) {
    tone(PIN_PITO, frecuencia, 140);
    delay(220);
  }
  noTone(PIN_PITO);
}

void conectarWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.print("Conectando a WiFi");
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NOMBRE, WIFI_CLAVE);
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) {
    rgb(i % 2 ? 40 : 0, 0, i % 2 ? 40 : 0); // morado titilando mientras conecta
    delay(250);
    Serial.print(".");
  }
  rgb(0, 0, 0);
  Serial.println(WiFi.status() == WL_CONNECTED ? " listo" : " falló (reintento luego)");
}

int numeroDespuesDe(const String& r, const String& palabra) {
  int i = r.indexOf(palabra);
  return i < 0 ? 0 : r.substring(i + palabra.length()).toInt();
}

bool pedir(bool esPost, const String& ruta) {
  WiFiClientSecure cliente;
  cliente.setInsecure(); // no verifica el certificado: suficiente para unas luces
  HTTPClient http;
  http.setTimeout(5000);
  if (!http.begin(cliente, String(SERVIDOR) + ruta + "?clave=" + CLAVE_ESP32)) return false;
  int codigo = esPost ? http.POST("") : http.GET();
  bool ok = false;
  if (codigo == 200) {
    String r = http.getString();
    r.trim();
    int espacio = r.indexOf(' ');
    String nuevoModo = espacio > 0 ? r.substring(0, espacio) : r;
    int nuevaCantidad = espacio > 0 ? r.substring(espacio + 1).toInt() : 0;
    int nuevosPagos = numeroDespuesDe(r, "PAGOS ");
    int nuevosListos = numeroDespuesDe(r, "LISTOS ");

    if (nuevoModo == "PARPADEO" && (modo != "PARPADEO" || nuevaCantidad > cantidad)) {
      pitar(3, 2200);                 // entró algo para cocinar
      sirenaHasta = millis() + SIRENA_MS;
      ultimoRecordatorio = millis();
      recordatorios = 0;
    }
    if (nuevosPagos > pagos) {
      pitar(2, 1100);                 // alguien subió un pago
      sirenaHasta = millis() + SIRENA_MS;
    }
    modo = nuevoModo;
    cantidad = nuevaCantidad;
    pagos = nuevosPagos;
    listos = nuevosListos;
    ok = true;
  } else {
    Serial.printf("Respuesta %d: %s\n", codigo, http.getString().c_str());
  }
  http.end();
  return ok;
}

void setup() {
  Serial.begin(115200);
  for (int p : {RELE_ROJO, RELE_AMARILLO, RELE_AZUL, RELE_VERDE, RELE_SIRENA, RELE_LIBRE}) {
    pinMode(p, OUTPUT);
    rele(p, false);
  }
  pinMode(PIN_BOTON, INPUT_PULLUP);
  rgb(0, 0, 0);
  // Prueba al encender: cada luz un momento, para saber que todo está bien conectado
  for (int p : {RELE_ROJO, RELE_AMARILLO, RELE_AZUL, RELE_VERDE}) {
    rele(p, true); delay(400); rele(p, false);
  }
  pitar(1, 1800);
  conectarWifi();
}

void loop() {
  unsigned long t = millis();

  // Botón "Ya lo vi"
  if (digitalRead(PIN_BOTON) == LOW) {
    delay(40);
    if (digitalRead(PIN_BOTON) == LOW) {
      Serial.println("Botón: ya lo vi");
      rgb(0, 40, 0);
      conectarWifi();
      pedir(true, "/esp32/visto");
      recordatorios = RECORDAR_VECES; // no más recordatorios para esto
      while (digitalRead(PIN_BOTON) == LOW) delay(10);
    }
  }

  // Preguntar al bot
  if (t - ultimaConsulta >= CADA_MS) {
    ultimaConsulta = t;
    conectarWifi();
    if (WiFi.status() == WL_CONNECTED && pedir(false, "/esp32")) {
      fallosSeguidos = 0;
      sinConexion = false;
      Serial.printf("%s %d · pagos %d · listos %d\n", modo.c_str(), cantidad, pagos, listos);
    } else if (++fallosSeguidos >= 5) {
      sinConexion = true; // ~15 s sin respuesta
    }
  }

  // Recordatorio con pitido si el rojo sigue sin que nadie lo vea
  if (modo == "PARPADEO" && recordatorios < RECORDAR_VECES && t - ultimoRecordatorio >= RECORDAR_MS) {
    ultimoRecordatorio = t;
    recordatorios++;
    pitar(2, 2200);
  }

  // Bombillos (fijos)
  bool rojo = !sinConexion && modo == "PARPADEO";
  rele(RELE_ROJO, rojo);
  rele(RELE_AMARILLO, !sinConexion && modo == "FIJO");
  rele(RELE_AZUL, !sinConexion && pagos > 0);
  rele(RELE_VERDE, !sinConexion && listos > 0);
  rele(RELE_SIRENA, t < sirenaHasta);

  // LED de la placa: lo más importante primero (rojo > azul > amarillo > verde)
  bool fase = (t / 400) % 2;
  if (sinConexion)            rgb((t % 2000) < 100 ? 60 : 0, 0, (t % 2000) < 100 ? 60 : 0); // destello morado: sin internet
  else if (rojo)              rgb(fase ? 80 : 0, 0, 0);
  else if (pagos > 0)         rgb(0, 0, fase ? 80 : 10);
  else if (modo == "FIJO")    rgb(60, 40, 0);
  else if (listos > 0)        rgb(0, 50, 0);
  else                        rgb(0, 0, 0);
  delay(10);
}
