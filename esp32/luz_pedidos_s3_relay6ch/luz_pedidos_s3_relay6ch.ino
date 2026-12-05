/*
 * LUCES DE COCINA — Waveshare ESP32-S3-Relay-6CH
 * Pregunta al bot cada 3 segundos y prende un bombillo de color por cada cosa:
 *
 *   RELÉ 1 (GPIO 1)  🔴 ROJO      Hay que cocinar YA y nadie lo ha visto (pedido de caja, de WhatsApp,
 *                                  o un separado de la página cuya hora llegó). Se apaga con "Ya lo vi".
 *   RELÉ 2 (GPIO 2)  🟡 AMARILLO  Hay pedidos en preparación.
 *   RELÉ 3 (GPIO 41) 🔵 AZUL      Alguien pagó y subió el pantallazo: quien atiende lo revisa y toca
 *                                  "Pago OK" en papayanpopayan.com/cocina. Se apaga solo al confirmar.
 *   RELÉ 4 (GPIO 42) 🟢 VERDE     Hay pedidos listos esperando que los recojan.
 *   RELÉ 5 (GPIO 45) 📢 SIRENA    (opcional) Se prende unos segundos cuando entra algo nuevo.
 *   RELÉ 6 (GPIO 46)              Libre.
 *
 *   LED de la placa (GPIO 38): muestra el color más importante (rojo y azul titilan).
 *       Morado fijo     = esperando que le configures el WiFi (ver abajo).
 *       Morado titila   = conectándose al WiFi.
 *       Destello morado = sin internet o el bot no responde.
 *   Pito de la placa (GPIO 21): 3 pitidos agudos = pedido nuevo · 2 graves = pago por revisar.
 *   Botón BOOT (GPIO 0):
 *       Toque corto            = "Ya lo vi" (el rojo pasa a amarillo).
 *       Sostenido 5 segundos   = borrar el WiFi y volver a configurarlo (la luz se pone blanca).
 *
 * CONFIGURAR EL WIFI (desde el celular, sin tocar el código)
 *   1. Prende la placa. La primera vez (o si el WiFi falla) la luz queda MORADA FIJA.
 *   2. En el celular busca la red WiFi "Papayan-Luces" (clave: papayan123) y conéctate.
 *   3. Se abre una página sola (si no, abre http://192.168.4.1). Elige el WiFi del local, escribe su clave y Guardar.
 *   4. La placa se reinicia, se conecta y prueba cada bombillo. Listo.
 *
 * CONEXIÓN DE LOS BOMBILLOS (⚠️ 110 V: si no has trabajado con corriente, pídele ayuda a un electricista)
 *   Cada relé es un interruptor. Por cada bombillo: la FASE entra por COM y sale por NO hacia el bombillo;
 *   el NEUTRO va directo al bombillo. Sirven bombillos LED de color de 110 V (rosca E27) o tiras LED de 12 V
 *   con su fuente. Los relés no titilan a propósito (se gastarían).
 *   La placa se alimenta por USB-C (5 V) o por su bornera de 7–36 V.
 *
 * SUBIRLO (Arduino IDE)
 *   1. Archivo → Preferencias → "Gestor de URLs adicionales de tarjetas":
 *        https://espressif.github.io/arduino-esp32/package_esp32_index.json
 *   2. Herramientas → Placa → Gestor de tarjetas → instala "esp32 by Espressif Systems".
 *   3. Herramientas → Placa: "ESP32S3 Dev Module" · USB CDC On Boot: "Enabled" · Puerto: el de la placa.
 *   4. Revisa las 2 líneas de CONFIGURACIÓN y dale a Subir (→). No necesita librerías extra.
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>

// ===================== CONFIGURACIÓN =====================
const char* SERVIDOR    = "https://www.papayanpopayan.com";   // sin "/" al final
const char* CLAVE_ESP32 = "PON-AQUI-LA-ESP32_CLAVE-DE-RAILWAY";
// =========================================================

const char* RED_CONFIG       = "Papayan-Luces"; // WiFi que crea la placa para configurarla
const char* CLAVE_RED_CONFIG = "papayan123";    // mínimo 8 caracteres

// Pines de la Waveshare ESP32-S3-Relay-6CH
const int RELE_ROJO     = 1;   // CH1
const int RELE_AMARILLO = 2;   // CH2
const int RELE_AZUL     = 41;  // CH3
const int RELE_VERDE    = 42;  // CH4
const int RELE_SIRENA   = 45;  // CH5 (opcional)
const int RELE_LIBRE    = 46;  // CH6
const int RELES[] = {RELE_ROJO, RELE_AMARILLO, RELE_AZUL, RELE_VERDE, RELE_SIRENA, RELE_LIBRE};
const int PIN_RGB   = 38;  // LED RGB WS2812 de la placa
const int PIN_PITO  = 21;  // pito (buzzer pasivo) de la placa
const int PIN_BOTON = 0;   // botón BOOT

const bool RELE_ACTIVO_EN_ALTO = true;   // si los relés hacen lo contrario, cámbialo a false
const bool USAR_PITO = true;             // false = sin pitidos
const unsigned long CADA_MS = 3000;      // cada cuánto pregunta al bot
const unsigned long SIRENA_MS = 4000;    // cuánto suena la sirena del relé 5 cuando entra algo
const unsigned long RECORDAR_MS = 30000; // si nadie toca "Ya lo vi", vuelve a pitar cada 30 s…
const int RECORDAR_VECES = 6;            // …hasta 6 veces

Preferences prefs;
WebServer web(80);
DNSServer dns;
String wifiNombre, wifiClave, opcionesRedes;

// Lo que respondió el bot: "PARPADEO 2 PAGOS 1 LISTOS 0"
String modo = "APAGADO";
int cantidad = 0, pagos = 0, listos = 0;
bool sinConexion = true;
int fallosSeguidos = 0;
unsigned long ultimaConsulta = 0, sirenaHasta = 0, ultimoRecordatorio = 0, ultimoIntentoWifi = 0;
int recordatorios = 0;

// ---------- Salidas ----------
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

// ---------- WiFi guardado en la placa ----------
void cargarWifi() {
  prefs.begin("luces", true);
  wifiNombre = prefs.getString("ssid", "");
  wifiClave = prefs.getString("pass", "");
  prefs.end();
}
void guardarWifi(const String& nombre, const String& clave) {
  prefs.begin("luces", false);
  prefs.putString("ssid", nombre);
  prefs.putString("pass", clave);
  prefs.end();
}
void borrarWifi() {
  prefs.begin("luces", false);
  prefs.clear();
  prefs.end();
}

// ---------- Página para configurar el WiFi desde el celular ----------
String escapar(const String& t) {
  String r;
  for (size_t i = 0; i < t.length(); i++) {
    char c = t[i];
    if (c == '<') r += "&lt;";
    else if (c == '>') r += "&gt;";
    else if (c == '&') r += "&amp;";
    else if (c == '"') r += "&quot;";
    else r += c;
  }
  return r;
}

void paginaPortal() {
  String h = F("<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
               "<title>Luces Papayán</title><style>body{font-family:sans-serif;background:#111;color:#eee;padding:20px;max-width:420px;margin:auto}"
               "input,select,button{width:100%;padding:12px;margin:6px 0 14px;font-size:16px;border-radius:10px;border:1px solid #444;box-sizing:border-box}"
               "button{background:#ff6a00;color:#fff;border:none;font-weight:bold}</style></head><body>"
               "<h2>💡 Luces de cocina Papayán</h2><p>Elige el WiFi del local y escribe su clave.</p>"
               "<form method='POST' action='/guardar'><label>WiFi</label><select name='ssid'>");
  h += opcionesRedes;
  h += F("</select><label>Si no aparece, escribe el nombre</label><input name='ssid2' placeholder='Nombre del WiFi' autocapitalize='off'>"
         "<label>Clave del WiFi</label><input name='pass' type='password'>"
         "<button>Guardar y conectar</button></form></body></html>");
  web.send(200, "text/html", h);
}

void guardarPortal() {
  String nombre = web.arg("ssid2");
  nombre.trim();
  if (!nombre.length()) nombre = web.arg("ssid");
  if (!nombre.length()) {
    web.send(400, "text/html", "<meta charset='utf-8'>Falta el nombre del WiFi. <a href='/'>Volver</a>");
    return;
  }
  guardarWifi(nombre, web.arg("pass"));
  web.send(200, "text/html",
           "<meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
           "<body style='font-family:sans-serif;background:#111;color:#eee;padding:20px'><h2>✅ Guardado</h2>"
           "<p>La placa se reinicia y se conecta a <b>" + escapar(nombre) + "</b>. Si la luz vuelve a quedar morada fija, "
           "la clave estaba mal: conéctate otra vez a Papayan-Luces y repite.</p></body>");
  delay(1500);
  ESP.restart();
}

void modoConfiguracion() {
  Serial.printf("Modo configuración: conéctate al WiFi \"%s\" (clave %s) y abre http://192.168.4.1\n", RED_CONFIG, CLAVE_RED_CONFIG);
  for (int p : RELES) rele(p, false);
  rgb(40, 0, 40);
  WiFi.disconnect(true);
  WiFi.mode(WIFI_AP_STA);
  int n = WiFi.scanNetworks();
  opcionesRedes = "";
  for (int i = 0; i < n; i++) {
    String s = WiFi.SSID(i);
    String valor = "value=\"" + escapar(s) + "\"";
    if (!s.length() || opcionesRedes.indexOf(valor) >= 0) continue; // sin nombre o repetida
    opcionesRedes += "<option " + valor + ">" + escapar(s) + "</option>";
  }
  if (!opcionesRedes.length()) opcionesRedes = "<option value=''>(no encontré redes: escríbela abajo)</option>";
  WiFi.softAP(RED_CONFIG, CLAVE_RED_CONFIG);
  dns.start(53, "*", WiFi.softAPIP()); // cualquier dirección lleva a la página de configuración
  web.on("/", paginaPortal);
  web.on("/guardar", HTTP_POST, guardarPortal);
  web.onNotFound([]() {
    web.sendHeader("Location", "http://192.168.4.1/", true);
    web.send(302, "text/plain", "");
  });
  web.begin();
  unsigned long inicio = millis();
  while (true) {
    dns.processNextRequest();
    web.handleClient();
    // Si ya había un WiFi guardado (ej. se fue la luz y el router tardó), a los 10 min vuelve a intentar
    if (wifiNombre.length() && millis() - inicio > 600000UL) ESP.restart();
    delay(5);
  }
}

bool conectarWifi(unsigned long esperaMs) {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(wifiNombre.c_str(), wifiClave.c_str());
  Serial.printf("Conectando a %s", wifiNombre.c_str());
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < esperaMs) {
    bool fase = (millis() / 250) % 2;
    rgb(fase ? 40 : 0, 0, fase ? 40 : 0); // morado titilando
    delay(50);
  }
  rgb(0, 0, 0);
  bool ok = WiFi.status() == WL_CONNECTED;
  Serial.println(ok ? " listo" : " falló");
  return ok;
}

// ---------- Hablar con el bot ----------
int numeroDespuesDe(const String& r, const String& palabra) {
  int i = r.indexOf(palabra);
  return i < 0 ? 0 : r.substring(i + palabra.length()).toInt();
}

bool pedir(bool esPost, const String& ruta) {
  if (WiFi.status() != WL_CONNECTED) return false;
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
      pitar(3, 2200); // entró algo para cocinar
      sirenaHasta = millis() + SIRENA_MS;
      ultimoRecordatorio = millis();
      recordatorios = 0;
    }
    if (nuevosPagos > pagos) {
      pitar(2, 1100); // alguien subió un pago
      sirenaHasta = millis() + SIRENA_MS;
    }
    modo = nuevoModo;
    cantidad = nuevaCantidad;
    pagos = nuevosPagos;
    listos = nuevosListos;
    ok = true;
  } else {
    // 401 = la CLAVE_ESP32 no coincide con la de Railway
    Serial.printf("Respuesta %d: %s\n", codigo, http.getString().c_str());
  }
  http.end();
  return ok;
}

// ---------- Programa ----------
void setup() {
  Serial.begin(115200);
  for (int p : RELES) {
    pinMode(p, OUTPUT);
    rele(p, false);
  }
  pinMode(PIN_BOTON, INPUT_PULLUP);
  rgb(0, 0, 0);

  cargarWifi();
  if (!wifiNombre.length() || !conectarWifi(20000)) modoConfiguracion(); // no vuelve de ahí: se reinicia al guardar

  // Prueba al arrancar: cada luz un momento, para saber que todo está bien conectado
  for (int p : {RELE_ROJO, RELE_AMARILLO, RELE_AZUL, RELE_VERDE}) {
    rele(p, true);
    delay(400);
    rele(p, false);
  }
  pitar(1, 1800);
}

void loop() {
  unsigned long t = millis();

  // Botón BOOT: toque corto = "Ya lo vi"; sostenido 5 s = configurar otro WiFi
  if (digitalRead(PIN_BOTON) == LOW) {
    unsigned long t0 = millis();
    while (digitalRead(PIN_BOTON) == LOW) {
      if (millis() - t0 >= 5000) rgb(60, 60, 60); // blanco: ya puedes soltar
      delay(10);
    }
    unsigned long duro = millis() - t0;
    if (duro >= 5000) {
      Serial.println("Borrando WiFi…");
      pitar(3, 1500);
      borrarWifi();
      ESP.restart();
    } else if (duro >= 40) {
      Serial.println("Botón: ya lo vi");
      rgb(0, 40, 0);
      pedir(true, "/esp32/visto");
      recordatorios = RECORDAR_VECES; // no más recordatorios para esto
    }
  }

  // Si se cayó el WiFi, reintenta cada 15 s sin frenar lo demás
  if (WiFi.status() != WL_CONNECTED && t - ultimoIntentoWifi >= 15000) {
    ultimoIntentoWifi = t;
    WiFi.reconnect();
  }

  // Preguntar al bot
  if (t - ultimaConsulta >= CADA_MS) {
    ultimaConsulta = t;
    if (pedir(false, "/esp32")) {
      fallosSeguidos = 0;
      sinConexion = false;
      Serial.printf("%s %d · pagos %d · listos %d\n", modo.c_str(), cantidad, pagos, listos);
    } else if (++fallosSeguidos >= 5) {
      sinConexion = true; // ~15 s sin respuesta
    }
  }

  // Recordatorio con pitido si el rojo sigue sin que nadie lo vea
  if (!sinConexion && modo == "PARPADEO" && recordatorios < RECORDAR_VECES && t - ultimoRecordatorio >= RECORDAR_MS) {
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
  if (sinConexion)         rgb((t % 2000) < 100 ? 60 : 0, 0, (t % 2000) < 100 ? 60 : 0); // destello morado
  else if (rojo)           rgb(fase ? 80 : 0, 0, 0);
  else if (pagos > 0)      rgb(0, 0, fase ? 80 : 10);
  else if (modo == "FIJO") rgb(60, 40, 0);
  else if (listos > 0)     rgb(0, 50, 0);
  else                     rgb(0, 0, 0);
  delay(10);
}
