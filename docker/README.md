# Empaquetado y distribución local de Infracture

> **¿Solo quieres instalar y usar Infracture?** Sigue la [guía paso a paso de instalación, configuración y uso por plataforma](../docs/installation-and-usage.md). Este documento cubre la referencia técnica de empaquetado, variables y flujos de publicación CI/CD.

Esta carpeta contiene los archivos de distribución de Infracture, separados del [`compose.yaml`](../compose.yaml) de la raíz (reservado para desarrollo local y pruebas de ejecución):

| Archivo | Propósito |
| --- | --- |
| [`Dockerfile`](Dockerfile) | Imagen conjunta multi-etapa (React estático + Spring Boot + CLI de Docker/Compose) sin requerir Java, Node ni Vite en la máquina del usuario. |
| [`docker-compose.yml`](docker-compose.yml) | Distribución estable (`pruizz/infracture:0.1`, mismo artefacto que `0.1.0`), autocontenida para ejecutarse fuera del repositorio. |
| [`docker-compose-dev.yml`](docker-compose-dev.yml) | Canal de desarrollo (`pruizz/infracture:dev`), autocontenido para ejecutarse fuera del repositorio. |
| [`entrypoint.sh`](entrypoint.sh) | Configura TLS local cuando `SERVER_SSL_ENABLED=true` y arranca la JVM. |

## Puertos, seguridad y persistencia

- **HTTPS en puerto 443:** Spring escucha HTTPS en el puerto interno `8443` bajo el usuario sin privilegios `infracture` (`read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, [ADR 0030](../docs/adr/0030-contenedores-sin-privilegios.md)). Compose publica `127.0.0.1:443:8443`, de modo que la web y la API quedan disponibles en `https://localhost/`.
- **Cookies de sesión:** con HTTPS activado, `AuthToken` y `RefreshToken` llevan el atributo `Secure` además de `HttpOnly` ([ADR 0002](../docs/adr/0002-proteccion-csrf-con-jwt-en-cookies.md)).
- **Persistencia permanente:** los datos relacionales se conservan en el volumen `infracture-postgres-data` (`postgres:18.7-alpine`), las imágenes en `infracture-storage-data` (`rustfs/rustfs:1.0.7`, [ADR 0033](../docs/adr/0033-rustfs-como-almacenamiento-s3.md)), el certificado autofirmado local en `infracture-tls-data` y la clave de firma de sesiones JWT en `infracture-security-data` (`/var/lib/infracture/security/jwt-signing.key`). Detener con `docker compose down` (sin `-v`) conserva todos los datos.
- **Buzón local de pruebas (Mailpit):** el servicio `platform-mail` (`axllent/mailpit:v1.35.1` fijado por digest, multiarquitectura `linux/amd64` y `linux/arm64`, [ADR 0036](../docs/adr/0036-correo-por-smtp-con-mailpit-en-local.md)) es efímero, corre sin privilegios (`read_only: true`, `cap_drop: [ALL]`, usuario `65532:65532`) y publica su web únicamente en `127.0.0.1:8025` (SMTP `1025` permanece interno). `infracture` no declara `depends_on` sobre `platform-mail`, de modo que puede apagarse o sustituirse por un SMTP real solo con `.env`.
- **Motor de experimentos aislado:** solo `docker-proxy` (`haproxy:3.2.29-alpine`, con su configuración incrustada en el propio Compose) monta `/var/run/docker.sock` en solo lectura y aplica una lista blanca estricta ([ADR 0013](../docs/adr/0013-motor-de-ejecucion-con-docker-compose.md)). Los experimentos corren en redes temporales etiquetadas, sin acceso a la plataforma ni al proxy.

## Certificado TLS local y confianza

Ni la imagen Docker ni el repositorio incluyen claves privadas ni certificados prefabricados. Al arrancar por HTTPS existen dos modos:

1. **Autofirmado generado automáticamente (por defecto):** si no se configura ningún certificado propio, [`entrypoint.sh`](entrypoint.sh) genera un keystore PKCS#12 con `keytool` válido para `localhost` y `127.0.0.1` y lo guarda en el volumen `infracture-tls-data` con permisos `0600`. Al reiniciar el contenedor se reutiliza la misma huella, por lo que basta con aceptar la excepción en el navegador una vez.
2. **Certificado local de confianza opcional (p. ej. `mkcert`):** para abrir `https://localhost/` sin aviso del navegador, genera un par PEM con `mkcert localhost 127.0.0.1` (tras `mkcert -install`) y añade un fichero override de Compose que monte los PEM en solo lectura:

```yaml
services:
  infracture:
    environment:
      INFRACTURE_TLS_CERT_FILE: /etc/infracture/tls/localhost+1.pem
      INFRACTURE_TLS_KEY_FILE: /etc/infracture/tls/localhost+1-key.pem
    volumes:
      - ./certs:/etc/infracture/tls:ro
```

## Clave de firma de sesiones (JWT)

En el primer arranque, Spring Boot genera una clave simétrica HS256 de 256 bits y la guarda en `/var/lib/infracture/security/jwt-signing.key` (volumen `infracture-security-data`) con permisos `0600`, separada de los certificados TLS y de la base de datos ([ADR 0002](../docs/adr/0002-proteccion-csrf-con-jwt-en-cookies.md)). Así, reiniciar o actualizar el contenedor conserva las sesiones válidas hasta su caducidad normal, y un fichero dañado o ilegible detiene el arranque con un mensaje claro en lugar de crear otra clave en silencio.

Para **cerrar todas las sesiones activas** (rotación de clave), **recuperar un fichero dañado** (incluso si el contenedor está en bucle de reinicio) o tras **restaurar una copia de seguridad antigua de PostgreSQL** (que podría devolver un `token_version` anterior), borra el fichero desde un contenedor temporal montando el volumen y reinicia `infracture` (es preferible borrarlo para que el servidor lo regenere con permisos `0600` en lugar de escribirlo a mano):

```bash
docker run --rm -v infracture_infracture-security-data:/security alpine rm /security/jwt-signing.key
docker compose -p infracture restart infracture
```

*(Sustituye el prefijo `infracture_` por el nombre de proyecto `-p` que uses en Compose.)*

## Inventario de variables de entorno

| Categoría | Variable | Obligatoria | Valor por defecto local | Propósito |
| --- | --- | --- | --- | --- |
| App / red | `INFRACTURE_HTTPS_PORT` | No | `443` | Puerto HTTPS publicado en `127.0.0.1`. |
| App / red | `INFRACTURE_BACKEND_CONTAINER` | No | `infracture-app` | Nombre del contenedor de aplicación al que se conectan las redes de experimento. |
| App / red | `INFRACTURE_INSTANCE_ID` | No | `local` | Aísla etiquetas y recursos de experimentos entre instalaciones distintas. |
| Sesión | `INFRACTURE_SECURITY_SECURE_COOKIES` | No | `true` | Marca `Secure` en `AuthToken` y `RefreshToken`. |
| TLS | `INFRACTURE_TLS_CERT_FILE` | No | *(vacío)* | Ruta al certificado PEM propio (requiere `INFRACTURE_TLS_KEY_FILE`). |
| TLS | `INFRACTURE_TLS_KEY_FILE` | No | *(vacío)* | Ruta a la clave privada PEM propia (requiere `INFRACTURE_TLS_CERT_FILE`). |
| TLS | `INFRACTURE_TLS_VALIDITY_DAYS` | No | `365` | Validez en días del certificado autofirmado generado automáticamente. |
| PostgreSQL | `POSTGRES_DB` | No | `infracture` | Nombre de la base de datos de plataforma. |
| PostgreSQL | `POSTGRES_USER` | No | `infracture` | Usuario de PostgreSQL. |
| PostgreSQL | `POSTGRES_PASSWORD` | No | `infracture_local` | Contraseña local de PostgreSQL (sustituible en `.env`). |
| S3 / imágenes | `STORAGE_ACCESS_KEY` | No | `infracture` | Clave de acceso S3 compartida entre RustFS y el backend. |
| S3 / imágenes | `STORAGE_SECRET_KEY` | No | `infracture_local` | Clave secreta S3 local (sustituible en `.env`). |
| S3 / imágenes | `STORAGE_BUCKET` | No | `infracture-images` | Bucket S3 donde se guardan avatares y portadas. |
| Correo / SMTP | `INFRACTURE_MAIL_UI_PORT` | No | `8025` | Puerto local en `127.0.0.1` de la interfaz web de Mailpit. |
| Correo / SMTP | `INFRACTURE_MAIL_HOST` | No | `platform-mail` | Servidor SMTP saliente ([ADR 0036](../docs/adr/0036-correo-por-smtp-con-mailpit-en-local.md)). |
| Correo / SMTP | `INFRACTURE_MAIL_PORT` | No | `1025` | Puerto SMTP (`587` habitual para `starttls`, `465` para `tls`). |
| Correo / SMTP | `INFRACTURE_MAIL_ENCRYPTION` | No | `none` | `none`, `starttls` o `tls` (verificación TLS estricta en `starttls`/`tls`; las credenciales exigen cifrado). |
| Correo / SMTP | `INFRACTURE_MAIL_USERNAME` | Si el SMTP autentica | *(vacío)* | Usuario SMTP (debe configurarse junto a `INFRACTURE_MAIL_PASSWORD`). |
| Correo / SMTP | `INFRACTURE_MAIL_PASSWORD` | Si el SMTP autentica | *(vacío)* | Contraseña o *App Password* SMTP. |
| Correo / SMTP | `INFRACTURE_MAIL_FROM` | No | `no-reply@infracture.local` | Dirección remitente (los proveedores reales exigen un remitente verificado). |
| Correo / SMTP | `INFRACTURE_MAIL_FROM_NAME` | No | `Infracture` | Nombre visible del remitente. |
| Admin inicial | `INFRACTURE_ADMIN_USERNAME` | Para crear admin | *(vacío)* | Nombre de usuario del administrador inicial ([ADR 0008](../docs/adr/0008-administrador-inicial-desde-configuracion.md)). |
| Admin inicial | `INFRACTURE_ADMIN_EMAIL` | Para crear admin | *(vacío)* | Correo del administrador inicial. |
| Admin inicial | `INFRACTURE_ADMIN_DISPLAY_NAME` | Para crear admin | *(vacío)* | Nombre visible del administrador inicial. |
| Admin inicial | `INFRACTURE_ADMIN_PASSWORD` | Para crear admin | *(vacío)* | Contraseña del administrador inicial (15–128 caracteres con mayúscula, minúscula, número y símbolo). |
| Ejemplos | `INFRACTURE_EXAMPLES` | No | `off` | `off` no hace nada; `load` carga ejemplos sin duplicar; `remove` elimina las cuentas de ejemplo ([ADR 0035](../docs/adr/0035-carga-de-ejemplos-con-registro-propio.md)). |
| Ejemplos | `INFRACTURE_EXAMPLES_PASSWORD` | Si `load` crea cuentas | *(vacío)* | Contraseña inicial para las cuentas de ejemplo (`marta` e `iker`). |
| Motor / límites | `INFRACTURE_EXECUTION_MAX_DURATION` | No | `30m` | Duración máxima de un experimento desde que todos los nodos están sanos. |
| Motor / límites | `INFRACTURE_EXECUTION_MAX_COMPONENTS` | No | `12` | Máximo de componentes para ejecutar un escenario. |
| Retención | `INFRACTURE_EXECUTION_RETENTION_LOGS` | No | `7d` | Retención de logs resumidos tras liberar la ejecución. |
| Retención | `INFRACTURE_EXECUTION_RETENTION_EVENTS` | No | `30d` | Retención de eventos de ejecución. |
| Retención | `INFRACTURE_EXECUTION_RETENTION_METRICS` | No | `30d` | Retención de muestras de métricas. |
| Retención | `INFRACTURE_EXECUTION_RETENTION_PURGE_INTERVAL` | No | `1h` | Frecuencia de purga de evidencias caducadas. |
| Imágenes demo | `INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE` | No | `pruizz/infracture-demo-app:0.1` (`:dev` en dev) | Imagen de demostración para HTTP Service y Worker. |
| Imágenes demo | `INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE` | No | `pruizz/infracture-load-balancer:0.1` (`:dev` en dev) | Imagen del Load Balancer (HAProxy). |
| Imágenes demo | `INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE` | No | `pruizz/infracture-load-generator:0.1` (`:dev` en dev) | Imagen del generador de carga (k6). |

## Repositorios públicos en DockerHub y descarga sin credenciales

La distribución oficial utiliza cinco repositorios públicos bajo el espacio de nombres `pruizz` (descargables de forma anónima, sin credenciales de publicación):

| Artefacto | Repositorio DockerHub | URL pública |
| --- | --- | --- |
| Aplicación combinada (Spring + React) | `pruizz/infracture` | `https://hub.docker.com/r/pruizz/infracture` |
| Artefacto OCI de `docker-compose.yml` | `pruizz/infracture-compose` | `https://hub.docker.com/r/pruizz/infracture-compose` |
| Imagen demo HTTP Service / Worker | `pruizz/infracture-demo-app` | `https://hub.docker.com/r/pruizz/infracture-demo-app` |
| Imagen Load Balancer (HAProxy) | `pruizz/infracture-load-balancer` | `https://hub.docker.com/r/pruizz/infracture-load-balancer` |
| Imagen Load Generator (k6) | `pruizz/infracture-load-generator` | `https://hub.docker.com/r/pruizz/infracture-load-generator` |

Para arrancar un artefacto OCI publicado desde cualquier carpeta vacía **sin clonar el repositorio** ni instalar Java o Node, se requiere Docker Compose con soporte `oci://` (probado con **Docker Compose v5.8.1**, el mismo fijado en el flujo de publicación). Usa siempre un nombre de proyecto explícito (`-p infracture-<canal>`) para aislar los volúmenes y la red del nombre de la carpeta actual; si ya tienes otra instancia local de Infracture corriendo, sobrescribe también `INFRACTURE_BACKEND_CONTAINER`, `INFRACTURE_HTTPS_PORT`, `INFRACTURE_MAIL_UI_PORT` e `INFRACTURE_INSTANCE_ID` (ya que el nombre de contenedor por defecto es `infracture-app`, el puerto HTTPS es `443` y el buzón local es `8025`):

```bash
docker compose -p infracture-manual \
  -f oci://docker.io/pruizz/infracture-compose:<tag> \
  up -d
```

Para comprobar el commit exacto que se está ejecutando en el contenedor y compararlo con la procedencia del Compose descargado:

```bash
docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' infracture-app
docker compose -f oci://docker.io/pruizz/infracture-compose:<tag> config
```

## Publicación manual desde GitHub Actions (`#121`)

El flujo manual [`.github/workflows/publish-manual.yml`](../.github/workflows/publish-manual.yml) (`workflow_dispatch`) valida la rama y el commit elegidos y delega toda la construcción y publicación en el flujo compartido [`.github/workflows/publish-distribution.yml`](../.github/workflows/publish-distribution.yml) (reutilizable por `#122` y `#123` sin duplicar pasos).

- **Entradas de `workflow_dispatch`:**
  - `branch`: cualquier rama existente en `origin` (`main` o una rama de funcionalidad; vacío usa la rama seleccionada).
  - `commit`: último commit de la rama (si se deja vacío) o un SHA hexadecimal exacto (7–40 caracteres) que pertenezca a la historia de esa rama. Las ramas inexistentes, SHAs ajenos a la rama, etiquetas que coincidan con un prefijo hexadecimal o commits sin los archivos de empaquetado se rechazan antes de compilar o publicar; nunca se sustituye en silencio el SHA pedido por el `HEAD`.
  - `publish`: `true` publica en DockerHub; `false` ejecuta la validación completa, la compilación multi-arquitectura (`linux/amd64,linux/arm64`) y la simulación de Compose OCI sin subir nada.
- **Formato del tag y procedencia:** `<branch-name>-<YYYYMMDD-HHMMSSZ>-<commit>` (UTC, rama normalizada en minúsculas a `[a-z0-9._-]` hasta 40 caracteres y SHA corto de 7 caracteres). Las cinco piezas (cuatro imágenes multi-arquitectura + artefacto OCI de Compose) reciben exactamente ese mismo tag y el Compose OCI fija las cuatro imágenes por `tag@sha256:...`. La rama original sin normalizar y el SHA completo de 40 caracteres se conservan en las etiquetas OCI (`org.opencontainers.image.revision`, `es.codeurjc.infracture.branch`) y en el bloque `x-infracture-provenance` del Compose.
- **Aislamiento de canales y concurrencia:** el canal manual nunca modifica `dev` ni `latest`, ni altera el mapeo de versión estable (`0.1.0` con alias `0.1`). El flujo compartido serializa la concurrencia por canal/tag y solo publica el artefacto OCI de Compose tras compilar y verificar las cuatro imágenes, validando al final de forma anónima (sin credenciales) los cinco artefactos en DockerHub.
- **Credenciales y marcadores públicos:** las contraseñas por defecto del Compose (`infracture_local`) son únicamente marcadores públicos locales sustituibles por `.env`. La única credencial real del registro es el secreto de GitHub Actions `DOCKERHUB_TOKEN` (PAT con permisos de publicación sobre los cinco repositorios `pruizz/*`), accesible únicamente en el paso de inicio de sesión y nunca incluido en imágenes, logs ni Compose. Para ejecutar `workflow_dispatch` sobre GitHub, el flujo debe estar integrado en `main` y contar con `DOCKERHUB_TOKEN` configurado y autorización explícita del alumno.

## Publicación automática del canal `dev` (`#122`)

El flujo [`.github/workflows/publish-dev.yml`](../.github/workflows/publish-dev.yml) (*Publish Dev Channel*) publica automáticamente el canal `dev` tras cada cambio integrado en `main`, reutilizando íntegramente el flujo compartido [`.github/workflows/publish-distribution.yml`](../.github/workflows/publish-distribution.yml) sin duplicar pasos de compilación ni publicación.

- **Disparador y puertas de calidad:** `publish-dev.yml` escucha exclusivamente el evento `workflow_run` (`completed`) de **`Full CI`** sobre `main` y exige en sus guardas que `event == 'push'`, `head_branch == 'main'`, `head_repository == github.repository` y `conclusion == 'success'`. Nunca se dispara en *pull requests* ni en otras ramas, y toma siempre el SHA exacto integrado en `main` (`workflow_run.head_sha`).
  - Antes del merge, el *ruleset* `Protect main` exige PR actualizada con `main` (`strict`) y checks obligatorios de backend, frontend, integración cliente-servidor y pruebas de sistema en navegador (`Full CI` ejecuta también en cada PR las pruebas de experimentos, los scripts de distribución y SonarQube Cloud, pero el *ruleset* actual no los exige para integrar; las pruebas de experimentos no se repiten en `main`).
  - Tras integrar en `main`, `Full CI` ejecuta `Backend full tests`, `Frontend full tests`, `Distribution scripts and workflows` y el Quality Gate de `SonarQube Cloud` sobre el commit integrado antes de disparar `Publish Dev Channel`.
- **Artefactos y aislamiento de canales:** valida estrictamente `channel=dev`, `source_branch=main` y la única etiqueta `dev`, renderiza [docker/docker-compose-dev.yml](docker-compose-dev.yml) fijando las cuatro imágenes multi-arquitectura (`linux/amd64,linux/arm64`) por `dev@sha256:...` con `x-infracture-provenance`, publica los cinco artefactos en `pruizz/*:dev` y los comprueba al final de forma anónima. Un merge ordinario en `main` **nunca** modifica `latest` ni etiquetas de versión estable.
- **Política de actualización, concurrencia y anti-regresión:**
  - `dev` apunta siempre al commit más reciente integrado en `main` cuyo `Full CI` terminó en verde y que seguía siendo la punta viva de `main` al entrar en el bloqueo serializado `publish-dev` (`cancel-in-progress: false`).
  - Si varios merges aterrizan muy seguidos, `Full CI` cancela ejecuciones intermedias en `main` y [`scripts/ci/resolve-dev-target.sh`](../scripts/ci/resolve-dev-target.sh) omite limpiamente (`should_publish=false`) cualquier commit ya superado por un `main` más nuevo.
  - Si el último commit de `main` falla `Full CI`, `dev` conserva el último commit publicado correctamente en lugar de retroceder.
  - Dentro del bloqueo `publish-dev` del flujo compartido, [`scripts/ci/assert-branch-tip.sh`](../scripts/ci/assert-branch-tip.sh) vuelve a comprobar sin credenciales la punta viva de `refs/heads/main`, impidiendo que una ejecución retrasada o un *Re-run failed jobs* de un run antiguo mueva `dev` hacia atrás.
- **Arranque del canal `dev` fuera del repositorio y verificación de SHA:**

```bash
# En una carpeta vacía fuera del repositorio (con puerto/nombre propios si convive con otra instancia):
INFRACTURE_HTTPS_PORT=8443 \
INFRACTURE_BACKEND_CONTAINER=infracture-dev-app \
INFRACTURE_INSTANCE_ID=dev \
  docker compose -p infracture-dev \
  -f oci://docker.io/pruizz/infracture-compose:dev \
  up -d --wait

# Comprobar que el contenedor y el Compose OCI coinciden con el commit integrado en main:
docker inspect infracture-dev-app --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}'
docker compose -f oci://docker.io/pruizz/infracture-compose:dev config
```

### Diagnóstico y recuperación ante fallos de publicación (`dev`, sin secretos)

| Situación | Comportamiento del flujo | Recuperación segura |
| --- | --- | --- |
| Falla algún job o el Quality Gate en `Full CI` sobre `main` | `Publish Dev Channel` se omite y no toca DockerHub (`dev` conserva el último commit válido). | Corregir el fallo mediante PR o re-ejecutar `Full CI` si fue un error transitorio en la punta de `main`. |
| Commit superado por un merge posterior o *re-run* de un run antiguo | `resolve` lo omite limpiamente (`superseded_by_newer_main`) o `assert-branch-tip.sh` falla de forma segura en *Re-run failed jobs*. | Normalmente ninguna. Si el run del commit más nuevo aparece cancelado, ejecutar **Re-run all jobs** en ese run; si falló su `Full CI`, seguir la primera fila. |
| Falta o caducó `DOCKERHUB_TOKEN` | Si falta el secreto, falla en `Verify DockerHub token` antes del pre-flight; si es inválido o caducó, falla tras el pre-flight en `Log in to DockerHub` sin subir nada ni exponer credenciales. | Actualizar el secreto `DOCKERHUB_TOKEN` en el repositorio y ejecutar **Re-run all jobs** sobre la punta actual de `main`. |
| Corte transitorio de DockerHub a mitad de la subida de imágenes | Las etiquetas `:dev` de las cuatro imágenes pueden quedar temporalmente de commits distintos, pero `infracture-compose:dev` (publicado al final y fijado por `dev@sha256:...`) sigue siendo el artefacto autoritativo coherente. | Ejecutar **Re-run all jobs** en `Publish Dev Channel` mientras el commit siga siendo la punta de `main` (la guarda de punta viva impide retrocesos). |
| Falla la verificación anónima final (`verify-published-artifacts.sh`) | El job falla indicando el artefacto, plataforma o digest incoherente sin mostrar secretos. | Verificar visibilidad pública de los cinco repositorios `pruizz/*` y propagación en DockerHub; repetir con **Re-run all jobs**. |

## Publicación de release estable y `latest` (`#123`)

El flujo de release [`.github/workflows/publish-release.yml`](../.github/workflows/publish-release.yml) convierte una **GitHub Release publicada** en la distribución versionada y actualiza `latest` reutilizando íntegramente [`.github/workflows/publish-distribution.yml`](../.github/workflows/publish-distribution.yml) sin duplicar pasos de compilación ni publicación.

> **Estado actual:** `#123` prepara y verifica el workflow, sus validaciones y el procedimiento. **Todavía no se ha creado ningún tag ni GitHub Release real ni se han publicado `0.1.0`/`0.1`/`latest` en DockerHub**; la publicación oficial corresponde a `#131` previa autorización expresa del alumno.

### Mapeo fijo de versiones (`#60` ID41) y aislamiento de canales

| Etapa | Ficheros en Git (`main` / commit etiquetado) | Artefactos en DockerHub |
| --- | --- | --- |
| **PR 1 — Pre-release** | `backend/pom.xml`: `0.1.0`<br>`frontend/package.json` y `package-lock.json`: `0.1.0`<br>`docker/docker-compose.yml`: las 4 imágenes en `:0.1` | Ninguno todavía (su merge solo actualiza `:dev`). |
| **GitHub Release / tag `0.1`** *(en `#131`)* | Tag Git `0.1` sobre el SHA integrado de la PR 1 (ancestro de `origin/main`). | **4 imágenes** (`pruizz/infracture`, `infracture-demo-app`, `infracture-load-balancer`, `infracture-load-generator`): `0.1.0`, alias `0.1` y `latest` con **idéntico digest multi-arch**.<br>**Compose OCI** (`pruizz/infracture-compose`): `0.1` y `latest` (fijando `:0.1@sha256:...` y `app_version: 0.1.0`). |
| **PR 2 — Post-release** *(en `#131`)* | `backend/pom.xml`: `0.2.0-SNAPSHOT`<br>`frontend/package.json` y `package-lock.json`: `0.2.0`<br>`docker/docker-compose.yml`: las 4 imágenes en `:0.2` | **No mueve el tag `0.1` ni modifica `0.1.0`, `0.1` ni `latest`.** Su merge actualiza únicamente `:dev`. La referencia `:0.2` en `main` es preparación para desarrollo y no implica una release `0.2`. |

- **Validación previa a compilar o publicar ([`scripts/ci/resolve-release-target.sh`](../scripts/ci/resolve-release-target.sh)):**
  - Acepta únicamente eventos `release` con `types: [published]`, `draft == false` y `prerelease == false`, y tags en formato estricto `X.Y` (rechaza `v0.1`, `0.1.0`, sufijos `-SNAPSHOT` o entradas multilínea).
  - Resuelve el SHA exacto desde `refs/tags/<X.Y>^{commit}` (compatible con tags ligeros y anotados), exige que pertenezca a la historia de `origin/main` (GitHub Flow) **sin exigir que siga siendo la punta actual de `main`**: aunque `main` avance inmediatamente después (PR 2 a `0.2.0-SNAPSHOT`), el commit de la release `0.1` permanece fijado y nunca se sustituye.
  - Comprueba sobre ese commit exacto (`git show <sha>:...`) que `backend/pom.xml` y `frontend/package.json` declaran `X.Y.0` (`0.1.0`) y que las cuatro referencias de `docker/docker-compose.yml` apuntan a `:X.Y` (`:0.1`). Cualquier desajuste aborta antes de compilar o subir nada.
- **Concurrencia, anti-regresión y verificación anónima:**
  - Las publicaciones reales se serializan en `publish-release` (`cancel-in-progress: false`); las simulaciones `dry-run` usan su propio grupo (`publish-release-dry-run`) para no bloquear publicaciones reales.
  - Dentro del bloqueo `publish-release` (antes de compilar o iniciar sesión), [`scripts/ci/assert-tag-commit.sh`](../scripts/ci/assert-tag-commit.sh) consulta los tags remotos sin credenciales para confirmar que `refs/tags/<X.Y>` sigue resolviendo a `commit_sha` y que no existe un tag `X.Y` numéricamente superior (p. ej. `0.2` o `0.10 > 0.9`), impidiendo que un *re-run* antiguo mueva `latest` hacia atrás.
  - [`scripts/ci/validate-publish-inputs.sh`](../scripts/ci/validate-publish-inputs.sh) aísla los tres canales: `manual` y `dev` no pueden tocar `latest` ni tags estables; `release` no puede tocar `dev` ni tags manuales.
  - Tras empujar las 4 imágenes multi-arquitectura (`0.1.0,0.1,latest`) y el Compose OCI (`0.1,latest`), [`scripts/ci/verify-published-artifacts.sh`](../scripts/ci/verify-published-artifacts.sh) comprueba de forma anónima que `0.1.0`, `0.1` y `latest` resuelven al mismo digest y mismo `org.opencontainers.image.revision` en `linux/amd64` y `linux/arm64`, y que tanto `infracture-compose:0.1` como `infracture-compose:latest` fijan esos 4 digests y ese SHA.

### Requisitos de credenciales y aprobación previa

- **Único secreto necesario:** `DOCKERHUB_TOKEN` en *Settings → Secrets and variables → Actions* con permisos de escritura sobre los cinco repositorios públicos `pruizz/*` (el mismo ya validado en `#121` y `#122`). Nunca se guarda en el repositorio ni se expone en logs, artefactos ni en el job `dry-run` (que no declara `secrets:`).
- **Descarga de usuarios:** 100 % anónima; nadie que instale Infracture necesita credenciales de DockerHub.
- **Condiciones de aprobación:** no se crea ninguna PR de versión, tag Git, GitHub Release ni publicación estable sin revisión y autorización explícita del alumno (ver también el procedimiento de notas y changelog en [`docs/tracking.md`](../docs/tracking.md#publicación-de-una-versión)).

### Procedimiento completo de las dos PRs de `#60` ID41 (para ejecutar en `#131`)

1. **PR 1 — Preparación pre-release (`0.1.0` / `:0.1`):**
   - Confirmar en rama de PR que `backend/pom.xml` tiene `<version>0.1.0</version>`, `frontend/package.json` (y `frontend/package-lock.json`) tiene `"version": "0.1.0"` y las cuatro referencias de `docker/docker-compose.yml` usan `:0.1`.
   - Preparar `CHANGELOG.md` y las notas de versión siguiendo [`docs/tracking.md#publicación-de-una-versión`](../docs/tracking.md#publicación-de-una-versión).
   - Verificar que `Full CI` pasa en verde e integrar la PR 1 en `main` mediante GitHub Flow (nunca commits directos a `main`). Anotar el SHA integrado en `main` (debe contener ya `#123`).
2. **Publicación autorizada de la GitHub Release / tag `0.1`:**
   - Con autorización explícita del alumno, crear y publicar en GitHub la release **no borrador y no pre-release** con tag **`0.1`** apuntando exactamente al SHA integrado de la PR 1.
   - GitHub Actions ejecutará `Publish Release` → `Publish Distribution (Shared)` y verificará anónimamente los cinco repositorios (`0.1.0`/`0.1`/`latest` en imágenes y `0.1`/`latest` en Compose OCI).
   - Comprobar fuera del repositorio la instalación y el SHA tanto en versión fija como en `latest`:

```bash
# Versión fija 0.1 (desde una carpeta vacía fuera del repositorio):
docker compose -p infracture-release \
  -f oci://docker.io/pruizz/infracture-compose:0.1 \
  up -d --wait

# Canal estable latest (con puerto/nombre distintos si convive con otra instancia):
INFRACTURE_HTTPS_PORT=8444 \
INFRACTURE_MAIL_UI_PORT=8026 \
INFRACTURE_BACKEND_CONTAINER=infracture-latest-app \
INFRACTURE_INSTANCE_ID=latest \
  docker compose -p infracture-latest \
  -f oci://docker.io/pruizz/infracture-compose:latest \
  up -d --wait

# Verificar digest compartido (0.1.0 == 0.1 == latest) y procedencia:
docker buildx imagetools inspect --format '{{.Manifest.Digest}}' docker.io/pruizz/infracture:0.1.0
docker buildx imagetools inspect --format '{{.Manifest.Digest}}' docker.io/pruizz/infracture:0.1
docker buildx imagetools inspect --format '{{.Manifest.Digest}}' docker.io/pruizz/infracture:latest
docker compose -f oci://docker.io/pruizz/infracture-compose:0.1 config
```

3. **PR 2 — Preparación post-release (`0.2.0-SNAPSHOT` / `0.2.0` / `:0.2`):**
   - Inmediatamente después de validar la publicación `0.1`, abrir una segunda PR hacia `main` (sin añadir funcionalidad de fases posteriores) que actualice:
     - `backend/pom.xml`: `<version>0.2.0-SNAPSHOT</version>`
     - `frontend/package.json` y `frontend/package-lock.json`: `0.2.0` (p. ej. `cd frontend && npm version 0.2.0 --no-git-tag-version`)
     - `docker/docker-compose.yml`: las cuatro imágenes `pruizz/infracture*:0.2` (actualizando el comentario de cabecera y añadiendo un aviso explícito de que `:0.2` en `main` es preparación para desarrollo y que la instalación estable se realiza mediante el artefacto OCI `0.1` o `latest`)
   - Integrar la PR 2 con autorización del alumno: su merge actualiza únicamente `:dev` y deja intactos el tag Git `0.1`, las imágenes `0.1.0`/`0.1`/`latest` y el Compose OCI `0.1`/`latest`.

### Simulación controlada de preparación (sin publicar ni crear tags)

- **Desde GitHub Actions (`Publish Release` → *Run workflow*):** el disparador `workflow_dispatch` está fijado estructuralmente en el YAML a `publish: false` y **no recibe `DOCKERHUB_TOKEN`**. Permite validar `tag_name` (`0.1`) y un commit concreto (o la punta de la rama elegida), ejecutar el *pre-flight* de Compose OCI y compilar las cuatro imágenes multi-arquitectura etiquetando el resumen como **Preparation dry-run (NOT an actual release publication)**.
- **Desde local (sin subir nada):**

```bash
./scripts/ci/test-publish-distribution.sh
./scripts/ci/resolve-release-target.sh --repo . --event-name workflow_dispatch --tag-name 0.1 --default-branch main
```

### Diagnóstico y recuperación ante fallos de publicación (`release`, sin secretos)

| Situación | Comportamiento del flujo | Recuperación segura |
| --- | --- | --- |
| Desajuste de versión en `pom.xml`, `package.json`, `docker/docker-compose.yml` o formato de tag (`v0.1`, `0.1.0`, `SNAPSHOT`) | `resolve-release-target.sh` falla antes de compilar o autenticar en DockerHub. | No publicar; corregir en PR hacia `main` y etiquetar el nuevo SHA integrado antes de publicar la release. |
| Release guardada como borrador (*draft*) o *pre-release*, o promoción posterior de una *pre-release* | El flujo ignora borradores y *pre-releases* (`draft == false && prerelease == false`). Promocionar una *pre-release* emite `released`, no `published`, por lo que tampoco publica. | Publicar directamente como release completa (o publicar un borrador normal sin marcar *pre-release*). |
| El commit etiquetado no contiene el workflow de `#123` o tiene un bug en el propio flujo | En `on: release`, GitHub ejecuta los ficheros del commit del tag; una corrección posterior en `main` no llega a un *re-run* del tag antiguo. | Asegurarse antes de etiquetar de que el SHA elegido ya integra `#123` y las correcciones necesarias. |
| Falta o caducó `DOCKERHUB_TOKEN`, o corte transitorio de DockerHub durante una publicación fallida | Si falla antes del push no se sube nada; si corta a mitad, `infracture-compose` (publicado al final con digests) mantiene coherencia hasta completar la publicación. | Actualizar `DOCKERHUB_TOKEN` si procede y ejecutar **Re-run all jobs** solo mientras la release siga pendiente de quedar publicada y sea el tag `X.Y` más alto. |
| *Re-run* sobre una release ya completada en verde o sobre una versión anterior cuando ya existe una mayor | Si ya existe un tag `X.Y` superior, `assert-tag-commit.sh` bloquea el job para no retroceder `latest`. Re-ejecutar una release ya verde regeneraría `build_date` y cambiaría los digests registrados en `#131`. | **No re-ejecutar una release ya publicada en verde** ni intentar republicar versiones anteriores. |

## Construcción local de preparación (antes de publicar en DockerHub)

```bash
docker build -f docker/Dockerfile \
  --build-arg APP_VERSION=0.1.0 \
  --build-arg GIT_COMMIT="$(git rev-parse HEAD)" \
  --build-arg BUILD_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  -t pruizz/infracture:0.1.0 \
  -t pruizz/infracture:0.1 .

docker build -t pruizz/infracture-demo-app:0.1 demo-app
docker build -t pruizz/infracture-load-balancer:0.1 load-balancer
docker build -t pruizz/infracture-load-generator:0.1 load-generator
```

> La release estable `0.1` (`Infracture 0.1.0`) se ha publicado el 23 de diciembre de 2026 desde el commit `923a9dc` (`Publish Release` run `#51328143452`) con las imágenes `:0.1.0`/`:0.1`/`:latest` y el Compose OCI `:0.1`/`:latest` verificados; `main` queda preparado en `0.2.0-SNAPSHOT` / `0.2.0` / `:0.2` para el siguiente ciclo. La verificación OCI está completada en macOS (`#125`, `#131`) y Linux (`#127`) y sigue pendiente en un equipo Windows real (`#126`).
