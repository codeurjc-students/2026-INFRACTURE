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

> La publicación en DockerHub (imagen y Compose OCI) corresponde a `#121`–`#123` y `#131`. La validación formal por sistema operativo (macOS, Windows y Linux) corresponde a `#125`–`#127`.
