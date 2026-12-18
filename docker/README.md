# Empaquetado y distribución local de Infracture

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
- **Persistencia permanente:** los datos relacionales se conservan en el volumen `infracture-postgres-data` (`postgres:18.7-alpine`), las imágenes en `infracture-storage-data` (`rustfs/rustfs:1.0.6`, [ADR 0033](../docs/adr/0033-rustfs-como-almacenamiento-s3.md)) y el certificado autofirmado local en `infracture-tls-data`. Detener con `docker compose down` (sin `-v`) conserva todos los datos.
- **Motor de experimentos aislado:** solo `docker-proxy` (`haproxy:3.2.26-alpine`, con su configuración incrustada en el propio Compose) monta `/var/run/docker.sock` en solo lectura y aplica una lista blanca estricta ([ADR 0013](../docs/adr/0013-motor-de-ejecucion-con-docker-compose.md)). Los experimentos corren en redes temporales etiquetadas, sin acceso a la plataforma ni al proxy.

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

Para arrancar un artefacto OCI publicado desde cualquier carpeta vacía **sin clonar el repositorio** ni instalar Java o Node, se requiere Docker Compose con soporte `oci://` (probado con **Docker Compose v5.8.1**, el mismo fijado en el flujo de publicación). Usa siempre un nombre de proyecto explícito (`-p infracture-<canal>`) para aislar los volúmenes y la red del nombre de la carpeta actual; si ya tienes otra instancia local de Infracture corriendo, sobrescribe también `INFRACTURE_BACKEND_CONTAINER`, `INFRACTURE_HTTPS_PORT` e `INFRACTURE_INSTANCE_ID` (ya que el nombre de contenedor por defecto es `infracture-app` y el puerto HTTPS es `443`):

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

> La preparación de release corresponde a `#123`, la publicación oficial `0.1.0`/`0.1`/`latest` a `#131` y la validación formal por sistema operativo (macOS, Windows y Linux) a `#125`–`#127`.
