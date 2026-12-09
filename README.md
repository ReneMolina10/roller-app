# ⚡ Control Hub: Generador de Correos + RollerCoin Room Optimizer

Aplicación web local ligera (sin Docker, sin XAMPP y sin dependencias externas de `npm`) con dos módulos profesionales:
1. **Generador de Correos & Bandeja Gmail IMAP**: Calcula todas las combinaciones con puntos (`.`), gestiona persistencia permanente de usados y lee la bandeja de entrada para copiar códigos de verificación OTP con 1 solo clic.
2. **RollerCoin Room Optimizer (Combinatorio & Historial)**: Conexión directa a la API pública de RollerCoin para cargar perfiles (ej. [wazabe](https://rollercoin.com/p/wazabe)), optimizador combinatorio global que evalúa el tradeoff real entre bonus alto vs meter más mineros en racks de mayor capacidad (6 vs 8 celdas), empaquetado exacto por estante de 1 y 2 celdas, comparativa de las mejores configuraciones posibles y persistencia de historial de mineros y racks.

---

## 📋 Requisitos

- **Node.js** instalado (cualquier versión moderna, ej. v16+).  
  *(No necesitas ejecutar `npm install`, ya que utiliza únicamente módulos nativos de Node.js: `http`, `https`, `tls`, `fs`, `path`).*

---

## 🚀 Cómo levantar el servicio

Tienes **dos formas** de iniciarlo:

### Opción 1: Con doble clic (Recomendado en Windows)
1. **Para iniciar:** Haz doble clic sobre **`iniciar.bat`**. Levantará el servidor **oculto en segundo plano** (la ventana negra se cerrará sola y el programa seguirá activo) y abrirá **http://localhost:8080** en tu navegador.
2. **Para detener:** Haz doble clic sobre **`detener.bat`**. Cerrará automáticamente el proceso en segundo plano del puerto `8080`.

### Opción 2: Desde la terminal (PowerShell / CMD)
Ejecuta cualquiera de estos comandos dentro de la carpeta del proyecto:

```bash
node server.js
```
o bien:
```bash
npm start
```
Luego abre en tu navegador: **http://localhost:8080**

---

## ⚙️ Configuración de Variables Globales (`.env`)

En la raíz del proyecto se encuentra el archivo **`.env`**, donde puedes configurar tu cuenta y preferencias globales:

```env
# Servidor Local
PORT=8080
HOST=127.0.0.1

# Credenciales Globales de Gmail (IMAP)
GMAIL_USER=tu_correo@gmail.com
GMAIL_APP_PASSWORD=xxxx xxxx xxxx xxxx
IMAP_HOST=imap.gmail.com
IMAP_PORT=993

# Parámetros Globales de la Aplicación
PAGE_SIZE=100
INBOX_LIMIT=25
AUTO_REFRESH_SECONDS=15
DEFAULT_THEME=dark
DB_PATH=data/database.json
```

### ¿Cómo obtener `GMAIL_APP_PASSWORD` (16 letras)?
1. Activa la **Verificación en 2 pasos** en tu cuenta de Google.
2. Entra a: https://myaccount.google.com/apppasswords
3. Crea una nueva clave de aplicación (ej. nombre `Calculadora`) y copia las **16 letras** generadas en `GMAIL_APP_PASSWORD` dentro del archivo `.env`.

---

## 👥 Cómo compartir el programa y sincronizar correos usados entre dos personas

Si tú y otra persona están creando cuentas al mismo tiempo con la misma cuenta de Gmail:

### Método 1: Sincronización Automática por Gmail (¡Ya Activa y Recomendada!)
Ambos pueden tener su propia carpeta en su computadora con las mismas credenciales de `.env`:
1. Cuando tu compañero use un correo y RollerCoin le envíe el código de confirmación a Gmail, el correo llegará a la bandeja compartida dirigido a esa variación exacta con puntos (ej. `rene1rollercoin1cuenta.s@gmail.com`).
2. Tu programa **detecta automáticamente cada correo recibido** y lo marca de inmediato como **USADO** en tu base de datos local `database.json`.
3. También cuentas con el botón **`⚡ Sync Usados con Gmail`** en la cabecera de la bandeja para escanear y poner tu lista al día en 1 segundo. ¡Así el botón "Copiar siguiente" se saltará automáticamente los que él ya usó!

### Método 2: Compartir en Red Local (Misma WiFi / Oficina)
Si están en la misma red local, no necesitan dos bases de datos separadas:
1. En tu archivo `.env`, cambia:
   ```env
   HOST=0.0.0.0
   ```
2. Inicia tu servidor con `iniciar.bat`.
3. Tu compañero simplemente abre su navegador en la IP de tu computadora, por ejemplo:  
   `http://192.168.1.50:8080`  
   *(Puedes ver tu IP ejecutando `ipconfig` en la terminal)*.
4. Ambos verán y usarán en tiempo real la misma base de datos sin duplicar nada.

### Método 3: Exportar e Importar Base de Datos
En la parte superior del Generador tienes:
- **`💾 Exportar BD`**: Descarga tu archivo `database.json` actual.
- **`📥 Importar BD`**: Permite seleccionar el archivo de tu compañero; el sistema **fusiona automáticamente los correos usados** de ambos sin borrar ni sobreescribir nada.

---

## 📁 Estructura del Proyecto

```text
calculadora_de_correos/
├── .env                    # Variables globales y credenciales IMAP
├── iniciar.bat             # Script para iniciar el servidor y abrir el navegador con doble clic
├── detener.bat             # Script para cerrar el servidor del puerto 8080 con doble clic
├── package.json            # Configuración de script "npm start"
├── server.js               # Servidor HTTP principal
├── data/
│   └── database.json       # Base de datos física donde se guardan los correos ya usados
├── backend/
│   ├── env.config.js       # Cargador de variables de entorno (.env)
│   ├── db.service.js       # Lectura y escritura en data/database.json
│   ├── imap.service.js     # Cliente IMAP nativo sobre TLS para Gmail
│   ├── mime.parser.js      # Decodificador de correos (UTF-8, Base64, Quoted-Printable)
│   ├── code.extractor.js   # Extractor regex de códigos OTP de confirmación
│   └── rollercoin.service.js # Consultas a API de RollerCoin y algoritmo de optimización
└── src/
    ├── index.html          # Interfaz con pestañas (Correos vs RollerCoin Optimizer)
    ├── css/
    │   ├── variables.css   # Variables CSS globales y temas (oscuro / claro)
    │   ├── layout.css      # Grid de 12 columnas (col-6) y estilos base
    │   ├── components.css  # Estilos de lista, paginación, bandeja y modales
    │   └── rollercoin.css  # Estilos de salas, racks con bonus, mineros y simulador
    └── js/
        ├── config.js       # Estado global y sincronización con .env
        ├── db.js           # Gestor de base de datos en cliente
        ├── generator.js    # Motor de combinaciones de correos
        ├── inbox.js        # Bandeja Gmail en vivo y visor con copiado de OTP
        ├── rollercoin.js   # Visualizador de 4 salas, swaps recomendados y calculadora
        └── main.js         # Inicialización general y navegación entre módulos
```
