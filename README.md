# Excavadora IA · Práctica 5.3

Estación web en español para proponer movimientos de una excavadora virtual mediante voz. El panel arranca en modo local y desarmado. El modo AWS requiere el contrato y el catálogo del vehículo virtual, además del servicio auxiliar de voz. Mantén el hardware desconectado durante toda la práctica.

## Probar el panel

Desde la raíz del repositorio, ejecuta `python -m http.server 3000 --directory frontend` y abre `http://localhost:3000/`. Con Live Server abre `frontend/index.html`. El micrófono requiere localhost o HTTPS. En Android e iOS abre la URL HTTPS, concede permiso desde el botón **Grabar** y revisa los permisos del sitio si el navegador lo bloquea.

1. Abre **Probar con texto**, elige un ejemplo y pulsa **Interpretar**.
2. Revisa la transcripción, el código y el JSON. Habilita el control con **Desarmado** y pulsa **Confirmar comando** antes de que venza la propuesta, a los 20 s.
3. Revisa la aceptación REST simulada y el evento simulado por separado. **DETENER** y **Escape** funcionan sin IA y vuelven a desarmar.
4. Para probar el micrófono local, usa un navegador con `SpeechRecognition.processLocally` y el modelo `es-MX` instalado. Si el sistema no ofrece reconocimiento en el dispositivo, usa la entrada de texto. En modo AWS, se graba con MediaRecorder y se informa qué proveedor recibe la voz.

### Activación por voz con Ruki

En **Entrada de voz**, activa **Ruki manos libres** con el micrófono grande o el interruptor y concede permiso al sitio. Di «Ruki». Cuando el micrófono cambie a verde, tienes siete segundos para dar una orden. También puedes decir «Ruki, muévete al lado contrario de la derecha» de corrido para girar a la izquierda. Cada activación admite un movimiento. El navegador guarda tu elección y, si mantiene el permiso concedido, Ruki vuelve a escuchar al abrir o regresar a la pestaña. Al ocultarla se pausa el micrófono. El interruptor, **DETENER** y **Escape** desactivan esa reanudación.

El modo local ejecuta automáticamente los movimientos de simulación reconocidos con Ruki. En modo AWS, Gemini o Groq interpreta la transcripción y el panel pide confirmación antes de enviar un movimiento. «Ruki, detente» llama a DETENER directamente en ambos modos.

Si el navegador muestra que el micrófono está bloqueado, abre los permisos del sitio junto a la dirección, selecciona **Permitir** para Micrófono y vuelve al panel. Si estás usando el panel dentro de otra página, ábrelo en una pestaña propia.

La función usa SpeechRecognition del navegador. Prefiere un modelo local de español instalado y puede usar el servicio de voz del navegador cuando el reconocimiento local no está disponible. En un navegador sin reconocimiento continuo, usa **Probar con texto**.

### Catálogo de simulación

| Frase de ejemplo | Código local |
| --- | --- |
| Avanza despacio | `SIM_AVANZAR` |
| Da marcha atrás | `SIM_RETROCEDER` |
| Gira a la izquierda | `SIM_GIRAR_IZQUIERDA` |
| Gira a la derecha | `SIM_GIRAR_DERECHA` |
| Muévete al lado contrario de la derecha | `SIM_GIRAR_IZQUIERDA` |
| Levanta el brazo | `SIM_SUBIR_BRAZO` |
| Baja el brazo | `SIM_BAJAR_BRAZO` |
| Detén la excavadora | `SIM_DETENER` |

El catálogo real queda pendiente de confirmar en Swagger. Los identificadores `SIM_` son exclusivos del navegador. En modo AWS se interpreta el audio grabado o la transcripción de Ruki. La entrada de texto conserva su función de prueba local.

## Arquitectura

Cada práctica web tiene su propia carpeta con `index.html` en la raíz del frontend. Los recursos se ordenan por tipo dentro de `assets/` y se enlazan con rutas relativas.

```text
frontend/
  index.html                    Panel, micrófono, estados REST/WSS y consola
  assets/
    favicon.svg                Icono del sitio
    css/
      styles.css               Estilos del panel
      bootstrap.min.css        Bootstrap
    js/
      app.js                   Coordina la sesión y los adaptadores
      audio-manager.js         Captura, visualización y liberación del micrófono
      microphone.js            Permisos y diagnósticos del micrófono
      wake-voice.js            Escucha continua y activación por voz
      ai-client.js             Interpretación y validación de propuestas
      command-controller.js    Armado, confirmación y STOP
      api-client.js            Cliente REST y simulador local
      ws-client.js             Cliente WebSocket
      config.js                Catálogo local y configuración de AWS
      ui.js                    Actualización del panel
      lucide.min.js            Biblioteca de iconos
    images/                    Imagen de la excavadora
    fonts/                     Tipografías
    licenses/                  Licencias de bibliotecas y fuentes
backend/
  main.py            FastAPI, autenticación, CORS, límites y normalización
  providers.py       Adaptadores Gemini y Groq
  schemas.py         Contrato Pydantic y validación del catálogo
  requirements.txt   Dependencias del servicio
  .env.example       Variables sin credenciales
tests/               Pruebas de propuestas, control y servicio de voz
.github/workflows/   Publicación exclusiva del directorio frontend en GitHub Pages
```

En AWS, el navegador envía audio o la transcripción de Ruki a `POST /voice/interpret` y recibe la propuesta. Solo después de confirmar usa REST. La aceptación REST registra la solicitud, y WSS registra el evento observado. Ninguno acredita movimiento físico. El indicador RDS depende de un diagnóstico documentado desde la API.

## Instalar el servicio auxiliar

Requiere Python 3.11 o posterior, `ffmpeg` y `ffprobe`. Ejecuta desde `backend/`:

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
```

En PowerShell activa con `.venv\Scripts\Activate.ps1` y copia con `Copy-Item .env.example .env`. En Linux, genera un token de voz por usuario con `python -c "import secrets; print(secrets.token_urlsafe(32))"` y guárdalo en `VOICE_TOKENS`. El token se ingresa en el panel al seleccionar AWS. Las claves de Gemini, Groq y AWS se configuran en el servidor o en la sesión autorizada correspondiente. Mantén `.env` fuera de Git y restringe sus permisos, por ejemplo con `chmod 600 .env`.

### Proveedor Gemini

1. En [Google AI Studio](https://aistudio.google.com/apikey), crea una clave para un proyecto sin facturación.
2. Selecciona en tu cuenta un modelo con entrada de audio, salida JSON estructurada y acceso en el nivel gratuito. Guarda la clave en `GEMINI_API_KEY` y el modelo en `GEMINI_MODEL`. Verifica las cuotas y disponibilidad en la cuenta. [Precios](https://ai.google.dev/gemini-api/docs/pricing) · [Audio](https://ai.google.dev/gemini-api/docs/audio).
3. El servidor envía el audio WAV multimodal y solicita un objeto JSON. Pydantic valida tipos, catálogo y duración al recibir la respuesta.

### Proveedor Groq

1. En [Groq Console](https://console.groq.com/keys), crea una clave con Free Plan y guárdala en `GROQ_API_KEY`.
2. Conserva `GROQ_STT_MODEL=whisper-large-v3-turbo` si aparece disponible en tu cuenta. Para `GROQ_CHAT_MODEL`, elige un modelo de chat gratuito que admita `json_object`. [Audio](https://console.groq.com/docs/speech-to-text) · [Límites](https://console.groq.com/docs/rate-limits) · [Salidas estructuradas](https://console.groq.com/docs/structured-outputs).
3. Groq transcribe el WAV con Whisper en español y envía al chat únicamente la transcripción para interpretar el movimiento.

La respuesta 429 deja el panel desarmado y requiere una nueva operación manual. Ambos proveedores tienen cuotas y disponibilidad variables. AWS puede generar costos propios.

### Prueba por Swagger y despliegue HTTPS

Carga `COMMAND_CATALOG_JSON` con el catálogo cotejado en Swagger. Cada objeto incluye `codigo`, `descripcion` y, en una única entrada, `detener: true`. Autoriza en `VOICE_ALLOWED_ORIGINS` el origen de Pages, por ejemplo el origen HTTPS completo de la cuenta GitHub Pages sin el nombre del repositorio. Cada token tiene su ventana de peticiones local al proceso. Para mantener un límite global, ejecuta un solo worker o aplica un límite compartido en el proxy.

En EC2 ejecuta en un entorno de servicio independiente:

```sh
uvicorn main:app --host 127.0.0.1 --port 8001
```

Abre localmente `/docs` en esa instancia. En **Authorize** indica el token de voz y prueba `POST /voice/interpret` con `proveedor` (`gemini` o `groq`) y una entrada `audio` (WAV, WebM, Ogg o MP4 de audio) o `texto` (transcripción de hasta 500 caracteres). El servidor valida el contenedor y la duración decodificada antes de enviar audio. El proceso no conserva un historial de grabaciones ni transcripciones. Configura el proxy para que no registre cuerpos, Authorization ni tokens.

En el virtual host HTTPS dedicado de EC2, dirige la ruta nueva al servicio local. Usa el certificado y nombre DNS del entorno.

```nginx
location = /voice/interpret {
    client_max_body_size 2112k;
    client_body_timeout 8s;
    proxy_read_timeout 25s;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_pass http://127.0.0.1:8001;
}
```

Conserva cerrado el puerto 8001 en el security group. Configura CORS del servicio de voz y de la API existente para el origen documentado, según sus mecanismos de autenticación. Verifica TLS, el acceso WSS y la ausencia de contenido mixto. Usa `HTTPS` y `WSS` también para las pruebas de teléfono.

## Conectar los contratos reales

Antes de habilitar AWS, registra en el proyecto las URL HTTPS/WSS, el ID de prueba, Swagger, el cuerpo exacto para escritura, catálogo y DETENER, autenticación, errores y eventos. Sigue estos pasos con hardware desconectado.

1. Desde Swagger verifica el catálogo, vehículo y una orden. En Postman abre **New → WebSocket**, conecta con la autenticación documentada y conserva el evento para la comparación.
2. Configura `voiceUrl`, `apiBase`, `wsUrl` y `vehicleId` en `frontend/assets/js/config.js`. En `remote.bridge` implementa las funciones de la tabla con especificaciones reales. Las rutas son relativas a `apiBase` o del mismo origen HTTPS.
3. Comprueba que el catálogo del servidor de voz coincida con el catálogo retornado por REST. Llena una tabla de prueba con las frases equivalentes a cada código real.
4. En el panel elige AWS e ingresa el token de voz y la credencial REST/WSS si corresponde. Activa el control cuando REST y WSS estén verificados.
5. Para cada movimiento y STOP, registra frase, código, aceptación HTTP, evento observado en el panel y en Postman, latencia y discrepancias. Compara vehículo, tipo, código, ID y hora cuando la API los exponga. Cuando no haya ID en ambos lados, el panel señala la coincidencia por código y la consola conserva los campos disponibles.

| Función del bridge | Entrada y salida esperadas |
| --- | --- |
| `catalog`, `vehicle` | Reciben `{ vehicleId, token }`. Devuelven `{ method, path, headers?, credentials? }` para la consulta GET real. |
| `readCatalog` | Convierte la respuesta a un arreglo `{ code, label, stop? }`. Un único código debe tener `stop: true`. |
| `readVehicle` | Recibe el JSON y el contexto. Devuelve si el vehículo corresponde a la prueba virtual documentada. |
| `command` | Recibe `{ vehicleId, token, proposal, stop }`. Devuelve método de escritura, ruta, cabeceras, y cuerpo exacto si aplica. Traduce STOP con el contrato real. |
| `readReceipt` | Valida la respuesta de escritura y devuelve `{ id }` si el contrato trae el identificador. Puede devolver `{}` si hay aceptación sin ID. |
| `socket`, `readEvent` | `socket` devuelve `{ url, protocols? }` según autenticación de navegador. `readEvent` recibe el mensaje y devuelve `{ vehicleId, code, id?, type?, time? }` o `null` si el mensaje no aplica. |
| `apiHealth`, `rdsDiagnostic` | Consultas GET opcionales. Implementa `readApiHealth` y `readRdsDiagnostic` para validar sus respuestas si el contrato las ofrece. |

El navegador utiliza el mecanismo WSS admitido por la API, como cookies del origen o subprotocolo, según el contrato. El botón STOP usa REST directamente. Ante una falla de IA, REST o WSS el control se desarma, descarta la propuesta e intenta detener si el catálogo verificado y REST lo permiten. Abortar una petición o recibir un evento no confirma una parada física. El backend debe hacer cumplir los pulsos según el contrato y el panel evita reenvíos automáticos.

## Verificación

```sh
npm test
python -m pip install httpx
python -m unittest discover -s tests -p 'test_*.py'
```

| Prueba | En el entorno actual |
| --- | --- |
| Confirmación individual, seis movimientos y DETENER con REST y evento | Verificados en simulación de navegador |
| Silencio, órdenes negadas/múltiples, tipos y códigos inválidos | Verificados con datos sintéticos |
| Límite de voz, autenticación, 429, timeout y JSON del proveedor | Verificados con pruebas automatizadas y adaptadores simulados |
| Ruki, giros inversos, activación caducada y STOP por voz | Verificados con transcripciones simuladas en Chromium |
| Grabación, fallback de texto y diseño responsivo | Verificados con dispositivo de audio simulado en Chromium |
| Desconexión WSS, 429 y fallo REST en el panel | Verificados con servicios de prueba: desarme, STOP y recuperación sin reenvío |
| Acentos, ruido y permisos de micrófono en teléfono real | Pendientes de prueba con dispositivo y proveedor |
| IA gratuita, WSS independiente, Swagger, REST y RDS en AWS | Pendientes de credenciales y contratos reales |

En AWS repite pérdida WSS, fallo REST, rechazo, cuotas, cambios de modo y visibilidad. Comprueba que el estado queda desarmado y que se requiere una acción manual al recuperar la conexión.

## Publicación en GitHub Pages

Sube el repositorio independiente a GitHub y habilita **Settings → Pages → Source → GitHub Actions**. El flujo de `main` despliega solo `frontend/`, con sus rutas relativas. Comprueba el dominio HTTPS de Pages en escritorio y teléfono, autoriza su origen en CORS y registra los dos enlaces públicos. Verifica que el repositorio no incluya `.env` ni credenciales antes de hacerlo público.

## Integración posterior con CONTROL

Integra los módulos `audio-manager.js` y `ai-client.js` como fuentes de propuestas. Reutiliza el adaptador REST de CONTROL y dirige joystick, visión, sensores y voz al mismo árbitro con una sola fuente habilitada. Al cambiar de fuente, cancela propuestas y envía STOP. Antes de conectar el hardware, incorpora watchdog y parada física independiente, y revisa el contrato de pulsos y la recuperación de comunicación.

## Créditos

Interfaz de la práctica 5.3 creada con JavaScript, Bootstrap, FastAPI, Lucide, Manrope y Space Grotesk. Ilustración de excavadora generada para el proyecto. Las licencias de terceros están en `frontend/assets/licenses/`.
