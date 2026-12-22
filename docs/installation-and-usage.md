# Instalación, configuración y uso local con Docker Compose OCI

Esta guía explica cómo instalar, configurar y usar **Infracture** en tu equipo **sin clonar el repositorio ni instalar Java, Node.js ni Vite**. Todo se descarga de forma anónima desde los repositorios públicos de DockerHub (`pruizz/*`) mediante un artefacto OCI de Docker Compose.

> **Estado de publicación antes de la release `0.1.0`:** el canal de desarrollo **`dev`** (`oci://docker.io/pruizz/infracture-compose:dev`) ya está publicado y verificado en DockerHub. Los comandos de la versión estable **`0.1`** y **`latest`** para Infracture `0.1.0` están preparados en esta guía, pero **no existirán en DockerHub hasta completar la publicación oficial en [`#131`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/131)**, momento en el que se verificarán y se actualizarán los digests finales.

## Índice

- [Requisitos previos por sistema operativo](#requisitos-previos-por-sistema-operativo)
- [Instalación rápida paso a paso](#instalación-rápida-paso-a-paso)
- [Elegir canal o versión (`dev`, `0.1`, `latest` o manual)](#elegir-canal-o-versión-dev-01-latest-o-manual)
- [Acceso por HTTPS y certificado TLS local](#acceso-por-https-y-certificado-tls-local)
- [Datos de ejemplo, credenciales locales y configuración](#datos-de-ejemplo-credenciales-locales-y-configuración)
- [Persistencia, reinicios y separación de datos](#persistencia-reinicios-y-separación-de-datos)
- [Ejecución, observación, parada y recuperación](#ejecución-observación-parada-y-recuperación)
- [Solución de problemas y diagnóstico](#solución-de-problemas-y-diagnóstico)
- [Alcance local y despliegue externo](#alcance-local-y-despliegue-externo)
- [Plataformas verificadas, límites de soporte y procedencia](#plataformas-verificadas-límites-de-soporte-y-procedencia)

---

## Requisitos previos por sistema operativo

Solo necesitas Docker con soporte de artefactos OCI en Docker Compose (**Docker Compose v5.x** o mínimo **v2.33+**), el puerto local `127.0.0.1:443` libre (o elegir otro puerto con `INFRACTURE_HTTPS_PORT`) y un navegador web moderno. No necesitas cuenta de DockerHub para descargar ni ejecutar Infracture.

### macOS

1. Instala **Docker Desktop for Mac** siguiendo la documentación oficial: [Install Docker Desktop on Mac](https://docs.docker.com/desktop/setup/install/mac-install/).
2. Abre Docker Desktop y comprueba en la terminal que responde el motor y Compose:

```bash
docker version
docker compose version
```

- **Combinación verificada:** `macOS 27.2.1` (`arm64`), Docker Desktop `4.102.0`, Docker Engine `29.10.1`, Docker Compose `v5.8.1`.

### Linux

1. Instala **Docker Engine** y el **plugin de Docker Compose** siguiendo la documentación oficial: [Install Docker Engine on Linux](https://docs.docker.com/engine/install/) y [Install the Docker Compose plugin](https://docs.docker.com/compose/install/linux/).
2. Añade tu usuario al grupo `docker` para ejecutar `docker` y `docker compose` sin `sudo` (tras ejecutarlo, cierra sesión y vuelve a entrar, o abre una nueva shell con `newgrp docker`):

```bash
sudo usermod -aG docker "$USER"
```

3. Comprueba que tu usuario tiene acceso al socket `/var/run/docker.sock` y que Compose soporta `oci://`:

```bash
id
ls -la /var/run/docker.sock
docker version
docker compose version
```

- **Combinación verificada:** `Ubuntu 26.04.1 LTS` (`x86_64`, kernel `7.0.0-1021-aws`), Docker Engine `29.4.2`, Docker Compose `v5.1.3` (el paquete nativo soporta `oci://` sin plugins adicionales), usuario perteneciente al grupo `docker` sobre `/var/run/docker.sock` (`srw-rw---- root:docker`).

### Windows

1. Instala **Docker Desktop for Windows** con el backend **WSL 2** siguiendo la documentación oficial: [Install Docker Desktop on Windows](https://docs.docker.com/desktop/setup/install/windows-install/).
2. Abre Docker Desktop, espera a que el motor esté listo y comprueba en **PowerShell**:

```powershell
docker version
docker compose version
```

- **Estado de verificación:** las instrucciones están preparadas para Windows con Docker Desktop + WSL 2, pero **siguen pendientes de verificación en un equipo Windows real** ([`#126`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/126)). No se asume equivalencia automática desde macOS o Linux hasta completar esa prueba.

---

## Instalación rápida paso a paso

### 1. Crea una carpeta vacía fuera del repositorio

Esta carpeta guardará únicamente tu fichero `.env` (y, si quieres, un certificado local opcional). Los datos de la base de datos y las imágenes se guardan en volúmenes nombrados de Docker.

**macOS / Linux (`bash` / `zsh`):**

```bash
mkdir -p ~/infracture-local
cd ~/infracture-local
```

**Windows (`PowerShell`):**

```powershell
New-Item -ItemType Directory -Force -Path "$HOME\infracture-local" | Out-Null
Set-Location "$HOME\infracture-local"
```

### 2. Crea el fichero `.env`

Infracture **no incluye ninguna contraseña de administrador predefinida** ([ADR 0008](adr/0008-administrador-inicial-desde-configuracion.md)). En el **primer arranque con la base de datos vacía**, debes indicar las variables `INFRACTURE_ADMIN_*`; si faltan, el servidor se detiene de forma segura indicándolo en los logs.

La contraseña (tanto del administrador como la opcional de los ejemplos) debe tener entre **15 y 128 caracteres** e incluir al menos una mayúscula, una minúscula, un número y un carácter especial.

Crea `.env` dentro de la carpeta que acabas de crear (sustituye las contraseñas por las que quieras usar en tu equipo):

```dotenv
# Administrador inicial (obligatorio solo en el primer arranque con BD vacía)
INFRACTURE_ADMIN_USERNAME=admin
INFRACTURE_ADMIN_EMAIL=admin@infracture.local
INFRACTURE_ADMIN_DISPLAY_NAME=Admin Local
INFRACTURE_ADMIN_PASSWORD=Cambia-Esta-Clave-Admin-2026!

# Opcional: carga 16 proyectos y 26 escenarios listos para probar (marta e iker)
INFRACTURE_EXAMPLES=load
INFRACTURE_EXAMPLES_PASSWORD=Cambia-Esta-Clave-Ejemplos-2026!
```

> Si prefieres empezar con la plataforma completamente vacía (sin cuentas ni proyectos de ejemplo), cambia `INFRACTURE_EXAMPLES=off` y omite `INFRACTURE_EXAMPLES_PASSWORD`. Tras completarse el primer arranque, los reinicios posteriores funcionan incluso si retiras las variables `INFRACTURE_ADMIN_*` de `.env`.

### 3. Descarga y arranca desde DockerHub OCI

El siguiente comando descarga el Compose OCI y las imágenes públicas necesarias y espera hasta que los cuatro contenedores (`platform-postgres`, `platform-storage`, `docker-proxy` e `infracture-app`) estén sanos (`healthy`).

Usa siempre `-p infracture` (un nombre de proyecto fijo) para que los volúmenes persistentes queden ligados a ese nombre y no cambien si renombras la carpeta.

**Con el canal `dev` (publicado y disponible ahora):**

**macOS / Linux:**

```bash
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:dev \
  up -d --wait
```

**Windows (PowerShell):**

```powershell
docker compose -p infracture `
  -f oci://docker.io/pruizz/infracture-compose:dev `
  up -d --wait
```

> **Aviso de Docker Compose v5 con `oci://`:** la primera vez que ejecutes un artefacto `oci://`, Docker Compose muestra una tabla de variables y pregunta `Do you want to proceed with these variables? [Y/n]:`. Aunque algunas variables de `.env` aparezcan como `<unset>` en esa tabla previa, **`.env` sí se aplica al crear los contenedores**. Pulsa `y` y `Enter` para continuar.

### 4. Abre la aplicación en el navegador

Entra en:

- **`https://localhost/`**

Con el certificado autofirmado por defecto verás una advertencia del navegador la primera vez (acepta la excepción local para `localhost`). A partir de ahí puedes:

- Navegar como visitante por `/` y `/discover`.
- Iniciar sesión como administrador con el correo y contraseña de `INFRACTURE_ADMIN_*`.
- Si activaste `INFRACTURE_EXAMPLES=load`, iniciar sesión como **`marta@example.com`** o **`iker@example.com`** usando la contraseña que pusiste en `INFRACTURE_EXAMPLES_PASSWORD`, o registrar tu propia cuenta en `/register`.

---

## Elegir canal o versión (`dev`, `0.1`, `latest` o manual)

Todos los artefactos se publican en DockerHub bajo `pruizz` (descarga anónima) con imágenes multi-arquitectura (`linux/amd64` y `linux/arm64`) y el Compose OCI fijado por digest (`@sha256:...`):

| Canal / versión | Referencia Compose OCI | Estado actual | Cuándo usarlo |
| --- | --- | --- | --- |
| **Desarrollo (`dev`)** | `oci://docker.io/pruizz/infracture-compose:dev` | **Publicado y verificado** en macOS (`#125`) y Linux (`#127`) | Para probar la versión más reciente integrada en `main` antes de la release. |
| **Versión estable fija (`0.1.0`)** | `oci://docker.io/pruizz/infracture-compose:0.1` | **Preparado** — se publica y verifica en [`#131`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/131) | Para instalar siempre la versión exacta Infracture `0.1.0` (el tag de imagen `0.1` comparte digest exacto con `0.1.0`). |
| **Última estable (`latest`)** | `oci://docker.io/pruizz/infracture-compose:latest` | **Preparado** — se publica y verifica en [`#131`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/131) | Para seguir siempre la última release estable publicada. |
| **Build manual puntual** | `oci://docker.io/pruizz/infracture-compose:<rama>-<AAAAMMDD-HHMMSSZ>-<sha7>` | **Operativo** (`#121`) | Para probar un commit o rama concretos generados bajo demanda sin tocar `dev` ni `latest`. |

### Comandos preparados para la release estable `0.1.0` (disponibles tras `#131`)

**Versión fija `0.1` (Infracture `0.1.0`):**

```bash
# macOS / Linux
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:0.1 \
  up -d --wait
```

```powershell
# Windows (PowerShell)
docker compose -p infracture `
  -f oci://docker.io/pruizz/infracture-compose:0.1 `
  up -d --wait
```

**Última estable (`latest`):**

```bash
# macOS / Linux
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:latest \
  up -d --wait
```

```powershell
# Windows (PowerShell)
docker compose -p infracture `
  -f oci://docker.io/pruizz/infracture-compose:latest `
  up -d --wait
```

### Comprobar qué commit y digest estás ejecutando

Puedes verificar en cualquier momento el commit exacto del contenedor activo y compararlo con la procedencia del Compose OCI descargado:

```bash
docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' infracture-app
docker compose -f oci://docker.io/pruizz/infracture-compose:dev config | grep -A 6 'x-infracture-provenance'
docker buildx imagetools inspect --format '{{.Manifest.Digest}}' docker.io/pruizz/infracture:dev
```

*(Tras la release `#131`, sustituye `:dev` por `:0.1` o `:latest` para comprobar la versión estable.)*

---

## Acceso por HTTPS y certificado TLS local

Infracture sirve tanto la interfaz React como la API `/api/v1` por **HTTPS en `https://localhost/`** (`127.0.0.1:443 -> 8443`). Las cookies de sesión (`AuthToken` y `RefreshToken`) se envían con `HttpOnly` y `Secure`, y la recarga directa de rutas profundas (`/discover`, `/projects`, `/history`, `/admin`, `/login`) responde directamente desde Spring.

Ni la imagen ni el repositorio incluyen claves privadas prefabricadas. Tienes dos opciones:

### Opción A — Certificado autofirmado automático (por defecto)

No tienes que hacer nada extra. En el primer arranque, el contenedor genera automáticamente un keystore PKCS#12 válido para `localhost` y `127.0.0.1` (con permisos `0600` y 365 días de validez por defecto) y lo guarda en el volumen `infracture-tls-data`.

Al reiniciar o actualizar la aplicación sin borrar volúmenes, se reutiliza exactamente la misma huella TLS, así que solo tendrás que aceptar la excepción del navegador una vez.

### Opción B — Certificado local de confianza sin avisos del navegador (`mkcert`, opcional)

Si prefieres abrir `https://localhost/` con candado verde y sin avisos del navegador:

1. Instala [`mkcert`](https://github.com/FiloSottile/mkcert) y registra su CA local una sola vez (`mkcert -install`).
2. Dentro de tu carpeta de instalación (`~/infracture-local`), genera el certificado y la clave en una subcarpeta `certs/`:

```bash
mkdir -p certs
mkcert -cert-file certs/localhost.pem -key-file certs/localhost-key.pem localhost 127.0.0.1
```

3. **Solo en Linux:** el contenedor `infracture-app` se ejecuta con el usuario sin privilegios `infracture` ([ADR 0030](adr/0030-contenedores-sin-privilegios.md)), por lo que Docker Engine exige permisos de lectura en la carpeta y los ficheros montados:

```bash
chmod 755 certs
chmod 644 certs/localhost.pem certs/localhost-key.pem
```

4. Crea un fichero `compose.tls.yml` en tu carpeta indicando la **ruta absoluta** a `certs` (con artefactos `oci://`, Docker Compose v5 resuelve las rutas relativas respecto a su caché OCI, por lo que usar ruta absoluta o `--project-directory .` evita errores de montaje):

```yaml
services:
  infracture:
    environment:
      INFRACTURE_TLS_CERT_FILE: /etc/infracture/tls/localhost.pem
      INFRACTURE_TLS_KEY_FILE: /etc/infracture/tls/localhost-key.pem
    volumes:
      - /ruta/absoluta/a/tu/carpeta/certs:/etc/infracture/tls:ro
```

*(En Windows PowerShell, puedes usar una ruta como `C:/Users/TuUsuario/infracture-local/certs:/etc/infracture/tls:ro`.)*

5. Arranca combinando el artefacto OCI con tu fichero `compose.tls.yml`:

```bash
docker compose -p infracture --project-directory . \
  -f oci://docker.io/pruizz/infracture-compose:dev \
  -f compose.tls.yml \
  up -d --wait
```

---

## Datos de ejemplo, credenciales locales y configuración

### Credenciales y valores por defecto en local

| Elemento | Valor por defecto | Dónde se cambia | Notas |
| --- | --- | --- | --- |
| Administrador inicial | *(sin valor por defecto)* | `INFRACTURE_ADMIN_*` en `.env` | Obligatorio solo en el primer arranque con BD vacía ([ADR 0008](adr/0008-administrador-inicial-desde-configuracion.md)). |
| Cuentas de ejemplo | `marta@example.com`, `iker@example.com` | `INFRACTURE_EXAMPLES=load` + `INFRACTURE_EXAMPLES_PASSWORD` en `.env` | Desactivadas por defecto (`off`). No tienen contraseña fija: usan la que pongas en `.env`. |
| PostgreSQL interno | Usuario `infracture`, BD `infracture`, clave local `infracture_local` | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` en `.env` | Solo accesible en la red interna de Compose; marcador local sustituible. |
| Almacenamiento S3 interno (RustFS) | Clave `infracture`, secreto local `infracture_local`, bucket `infracture-images` | `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_BUCKET` en `.env` | Guarda avatares y portadas SVG; marcador local sustituible. |
| Puerto HTTPS local | `443` en `127.0.0.1` | `INFRACTURE_HTTPS_PORT` en `.env` | Si el 443 está ocupado, por ejemplo `INFRACTURE_HTTPS_PORT=8443` → `https://localhost:8443/`. |
| Límites de experimento | `30m` de duración máx., `12` componentes máx. | `INFRACTURE_EXECUTION_MAX_DURATION`, `INFRACTURE_EXECUTION_MAX_COMPONENTS` | 1 ejecución simultánea por instancia. |
| Retención de evidencias | Logs `7d`, eventos `30d`, métricas `30d` | `INFRACTURE_EXECUTION_RETENTION_*` | Los resúmenes del historial se conservan tras la purga. |

El inventario completo de las 28 variables de entorno soportadas por los ficheros de distribución está en [`docker/README.md`](../docker/README.md#inventario-de-variables-de-entorno).

### Abrir la consola de RustFS (opcional)

La instalación no publica el almacenamiento de imágenes fuera de Docker ni enciende su consola web, porque Infracture no la necesita. Para ver los ficheros guardados, crea `compose.storage.yml` en tu carpeta:

```yaml
services:
  platform-storage:
    environment:
      RUSTFS_CONSOLE_ENABLE: "true"
    ports:
      - "127.0.0.1:9000:9000"
      - "127.0.0.1:9002:9001"
```

Arranca añadiéndolo con otro `-f`, como el fichero del certificado, y abre `http://localhost:9002/rustfs/console/` con la clave y el secreto de la tabla anterior. Solo se puede entrar desde tu equipo. Borrar ficheros a mano deja avatares o portadas sin imagen.

### Activar, desactivar o eliminar los ejemplos sin tocar tus datos

Los ejemplos incluyen 2 cuentas (`marta` e `iker`), 16 proyectos (12 públicos) y 26 escenarios que cubren los 6 tipos de componente, sus 10 perfiles y las 4 cargas. Cargarlos **no lanza ningún experimento automáticamente**.

Cada ejemplo se registra una sola vez ([ADR 0035](adr/0035-carga-de-ejemplos-con-registro-propio.md)), así que reiniciar con `load` no duplica nada ni sobrescribe cambios que hayas hecho.

| Qué quieres hacer | Qué poner en `.env` | Efecto |
| --- | --- | --- |
| Arrancar sin tocar los ejemplos | `INFRACTURE_EXAMPLES=off` | No crea ni borra nada; conserva tus cuentas, proyectos e imágenes (y los ejemplos si ya estaban cargados). |
| Cargar los ejemplos por primera vez | `INFRACTURE_EXAMPLES=load` y `INFRACTURE_EXAMPLES_PASSWORD=...` | Carga Marta, Iker y sus proyectos/imágenes sin afectar a ninguna cuenta o proyecto tuyo. |
| Eliminar los ejemplos | `INFRACTURE_EXAMPLES=remove` | Elimina las cuentas de ejemplo `marta` e `iker` y todo lo creado dentro de ellas (parando antes cualquier experimento suyo). No toca cuentas reales. |

> **Importante al cambiar `.env`:** `docker restart` no relee `.env`. Después de modificar `.env`, aplica el cambio ejecutando de nuevo:
>
> ```bash
> docker compose -p infracture -f oci://docker.io/pruizz/infracture-compose:dev up -d --wait
> ```

---

## Persistencia, reinicios y separación de datos

Infracture separa claramente los datos permanentes de tu plataforma y los recursos temporales de cada experimento:

- **Datos permanentes (volúmenes de plataforma):**
  - `infracture-postgres-data`: usuarios, proyectos, escenarios, revisiones e historial de ejecuciones.
  - `infracture-storage-data`: avatares de perfil y portadas SVG de proyectos (RustFS).
  - `infracture-tls-data`: certificado autofirmado local.
- **Recursos temporales (experimentos):**
  - Cada vez que pulsas **Run**, el motor crea contenedores efímeros y una red aislada (`infracture-<instance>-exec-<id>_exec`) con bases de datos/cachés/colas temporales en memoria. Al pulsar **Stop** (o cumplirse el tiempo límite), se eliminan automáticamente sin tocar tus volúmenes de plataforma ni otros contenedores ajenos de tu equipo.

### Parar Infracture de forma habitual (conservando todos tus datos)

Usa siempre `down` **sin `-v`**:

```bash
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:dev \
  down
```

Cuando quieras volver a abrirlo, ejecuta de nuevo `up -d --wait`: tus cuentas, avatares, proyectos, portadas, historial y huella TLS seguirán intactos.

### Borrar todos los datos locales (solo para empezar desde cero)

> **Atención (acción destructiva):** añade `-v` **únicamente** si quieres eliminar por completo la base de datos, todas las imágenes subidas y el certificado local de esta instalación.

```bash
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:dev \
  down -v
```

### Ejecutar dos instalaciones a la vez en el mismo equipo

Si necesitas tener dos instalaciones separadas en paralelo (por ejemplo `dev` y `0.1`), usa un `-p` distinto y sobrescribe en el `.env` de la segunda carpeta el puerto, el nombre del contenedor y el identificador de instancia:

```dotenv
INFRACTURE_HTTPS_PORT=8443
INFRACTURE_BACKEND_CONTAINER=infracture-app-alt
INFRACTURE_INSTANCE_ID=alt
```

---

## Ejecución, observación, parada y recuperación

1. **Lanzar un experimento (`Run`):** desde el lienzo de un escenario válido, pulsa **Run**. El backend guarda los cambios pendientes, reserva el turno único de ejecución de la instancia ([ADR 0015](adr/0015-una-ejecucion-por-instancia-en-local.md)) y crea los contenedores en una red aislada sin acceso al socket Docker ni a las credenciales de plataforma.
2. **Observar en vivo:** al pulsar **Run** se abre **Live**, con el diseño en funcionamiento, una gráfica y una tabla con todas las medidas de cada componente: CPU y memoria reales (`DOCKER_STATS`) y métricas Prometheus, leídas cada 5 segundos. **What happened** enseña los eventos y, si se marcan, los logs, sin contraseñas ni tokens. Al terminar, la ejecución queda en **Runs**.
3. **Parar (`Stop`) o límite de tiempo:** pulsar **Stop** detiene primero el generador de carga y limpia todos los contenedores y la red del experimento. Si no pulsas Stop, el servidor detiene el experimento automáticamente al cumplirse `INFRACTURE_EXECUTION_MAX_DURATION` (`30m` por defecto) marcándolo como `TIME_LIMIT`.
4. **Recuperación tras caída o reinicio del equipo:** si el contenedor `infracture-app` se detiene bruscamente durante un experimento, al volver a arrancar el backend **no reanuda** el experimento ([ADR 0005](adr/0005-recuperacion-sin-reanudacion-automatica.md)): lo marca como `INTERRUPTED`, conserva las evidencias recogidas hasta ese momento, limpia los contenedores huérfanos del experimento y libera la reserva global.
   - Si algún recurso de Docker no pudo borrarse por un fallo transitorio, la interfaz mantiene bloqueado `Run` y muestra el botón **Retry cleanup** tras los reintentos automáticos.
   - Si eliminas un proyecto o escenario mientras está corriendo, el borrado devuelve `202 Accepted`, para y limpia primero la ejecución y retira después el proyecto y su portada sin dejar huérfanos.

---

## Solución de problemas y diagnóstico

### Comandos rápidos de comprobación (sin exponer secretos)

```bash
# Estado y healthchecks de los 4 contenedores
docker compose -p infracture -f oci://docker.io/pruizz/infracture-compose:dev ps

# Salud HTTPS del contenedor de aplicación
curl -kfsS https://localhost/actuator/health

# Últimas líneas del log del backend (el backend no imprime contraseñas ni tokens)
docker logs --tail 50 infracture-app
```

### Problemas frecuentes

| Síntoma | Causa habitual | Cómo resolverlo |
| --- | --- | --- |
| `infracture-app` sale o queda `unhealthy` en el primer arranque | Faltan variables `INFRACTURE_ADMIN_*` en `.env` o la contraseña no cumple la política (15–128 caracteres con mayúscula, minúscula, dígito y símbolo). | Revisa `docker logs --tail 40 infracture-app`, completa `.env` y vuelve a ejecutar `docker compose -p infracture -f oci://... up -d --wait`. |
| Error `address already in use` en `127.0.0.1:443` | Otro servicio local (o una segunda instalación de Infracture) ya ocupa el puerto `443`. | Añade `INFRACTURE_HTTPS_PORT=8443` en `.env`, vuelve a arrancar y abre `https://localhost:8443/`. |
| `docker compose` dice no reconocer `oci://` | Versión antigua de Docker Compose (< `v2.33`). | Actualiza Docker Desktop (macOS/Windows) o el paquete `docker-compose-plugin` en Linux a la última versión `v5.x`. |
| `permission denied` sobre `/var/run/docker.sock` en Linux | Tu usuario no pertenece al grupo `docker` o no abriste una sesión nueva tras añadirlo. | Ejecuta `sudo usermod -aG docker "$USER"`, cierra sesión y vuelve a entrar (comprueba con `id` que aparece `docker`). |
| Falla el arranque al montar un certificado `mkcert`/PEM propio | Con `oci://`, las rutas relativas en `compose.tls.yml` se resuelven contra la caché OCI; además, en Linux el usuario `infracture` necesita permiso de lectura POSIX. | Usa una **ruta absoluta** en `volumes:` (y `--project-directory .`) y en Linux aplica `chmod 755 certs && chmod 644 certs/*.pem`. |
| En macOS Docker Desktop, `https://localhost/` deja de responder tras un `docker kill infracture-app` | En Docker Desktop `4.102.0` (macOS), el *port-forwarder* de `127.0.0.1:443` puede quedar colgado tras un `SIGKILL` mientras el contenedor estaba conectado a una red de experimento (en Linux Docker Engine se recupera directamente con `docker start`). | Ejecuta `docker restart infracture-app`. |
| Un experimento se rechaza con `409 Conflict` | Ya hay otra ejecución activa o en limpieza en la misma instancia (`1` ejecución simultánea por diseño). | Espera a que termine o para la ejecución en curso desde el lienzo o el historial. |
| Al editar `.env` no se aplica el cambio (ej. `INFRACTURE_EXAMPLES=load`) | Se usó `docker restart` en lugar de recrear el contenedor con Compose. | Ejecuta `docker compose -p infracture -f oci://... up -d --wait` desde la carpeta donde está `.env`. |

---

## Alcance local y despliegue externo

Infracture `0.1.0` está diseñado y acotado como una **aplicación web estrictamente local** ([`#60`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/60)): cada usuario ejecuta la plataforma y los contenedores de sus experimentos sobre el motor Docker de su propio equipo (`127.0.0.1:443`).

- **Sin despliegue externo en `0.1.0`:** en esta versión no existe despliegue en servidores externos ni en la nube; la evolución y despliegue en AWS corresponden a un proyecto separado (*Infracture Cloud*). El requisito de instalación y operación de `0.1.0` se cubre íntegramente con esta distribución autocontenida en Docker Compose OCI.
- **Condiciones académicas de seguimiento:** el tratamiento de este alcance local y el estado de la referencia de calendario académico (sin asumir un año no confirmado) se registran explícitamente en [`docs/tracking.md#pendientes-académicos-c11`](tracking.md#pendientes-académicos-c11).

---

## Plataformas verificadas, límites de soporte y procedencia

### Matriz de plataformas y límites conocidos

| Plataforma | Arquitectura | Entorno exacto probado | Estado | Límites / notas reales observadas |
| --- | --- | --- | --- | --- |
| **macOS** | `arm64` | `macOS 27.2.1`, Docker Desktop `4.102.0`, Docker Engine `29.10.1`, Docker Compose `v5.8.1` | **Verificado** ([`#125`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/125)) | `mkcert` + `oci://` requiere ruta absoluta o `--project-directory .`; tras un `SIGKILL` sobre `infracture-app` puede requerir `docker restart infracture-app` para reactivar el *forwarder* del puerto `443`. No cubre `x86_64`. |
| **Linux** | `x86_64` | `Ubuntu 26.04.1 LTS`, kernel `7.0.0-1021-aws`, Docker Engine `29.4.2`, Docker Compose `v5.1.3`, usuario en grupo `docker` (`/var/run/docker.sock` `srw-rw---- root:docker`) | **Verificado** ([`#127`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/127), [run `#50670609510`](https://github.com/codeurjc-students/2026-INFRACTURE/actions/runs/50670609510)) | Compose nativo soporta `oci://` sin configuración extra; los certificados PEM montados requieren ruta absoluta y permisos legibles (`0755`/`0644`) para el usuario no root `infracture`; tras `docker kill` + `docker start`, HTTPS recupera directamente sin reinicio extra. No extrapola otras distribuciones/arquitecturas. |
| **Windows** | `x86_64` / `arm64` | Docker Desktop + WSL 2 *(sin equipo Windows verificado aún)* | **Pendiente de verificación real** ([`#126`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/126)) | Comandos PowerShell preparados sobre la misma distribución multi-arquitectura; pendiente acreditar en máquina Windows real sin extrapolar desde macOS/Linux. |

### Repositorios públicos en DockerHub y digests verificados

- `https://hub.docker.com/r/pruizz/infracture`
- `https://hub.docker.com/r/pruizz/infracture-compose`
- `https://hub.docker.com/r/pruizz/infracture-demo-app`
- `https://hub.docker.com/r/pruizz/infracture-load-balancer`
- `https://hub.docker.com/r/pruizz/infracture-load-generator`

| Verificación | Commit (`main`) | Canal | Artefacto OCI `infracture-compose` | Digest `pruizz/infracture` | Evidencia |
| --- | --- | --- | --- | --- | --- |
| macOS (`#125`) | `2fc93d6` | `dev` | `sha256:442f095b66b395f3a2963a4f77a4321ec9129e8ac55a30e9e8c9827bae9280a6` | `sha256:6d702e258283ed0b0c0ecacc5f3e61d476d0ceb0a784150946b55a4fbaee1888` | [Run `#50533898600`](https://github.com/codeurjc-students/2026-INFRACTURE/actions/runs/50533898600) y comentario de cierre en [`#125`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/125) |
| Linux (`#127`) | `ef2c920` | `dev` | `sha256:7dc9fcfc0bdf5d42eebde3705388014204122ee17cc7c92c97d5210aaa4379ee` | `sha256:9afdf716ca822e6a5209916e199708ec39cdad89d9bf0d28fafd09fe859c554e` | [Run `#50664621205`](https://github.com/codeurjc-students/2026-INFRACTURE/actions/runs/50664621205) (publicación) y [run `#50670609510`](https://github.com/codeurjc-students/2026-INFRACTURE/actions/runs/50670609510) (verificación Linux) |
| Release `0.1.0` (`0.1` / `latest`) | *Pendiente (`#131`)* | `0.1`, `latest` | *Se registrará y verificará tras publicar la release en `#131`* | *Idem* | [`#131`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/131) |

> **Reconciliación tras la release (`#131`):** al publicar oficialmente `0.1.0`/`0.1`/`latest` en `#131`, se actualizarán esta tabla y los comandos de ejemplo para reflejar los digests y etiquetas estables realmente publicados, repitiendo las comprobaciones afectadas si el paquete final cambia.

Para el detalle interno del empaquetado, los flujos de publicación (`manual`, `dev` y `release`) y la construcción local desde código fuente, consulta [`docker/README.md`](../docker/README.md) y la [Guía de desarrollo](development-guide.md).
