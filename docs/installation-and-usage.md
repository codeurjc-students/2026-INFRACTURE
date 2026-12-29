# Ejecución (instalación y uso local)

Esta guía explica cómo instalar y ejecutar **Infracture** directamente desde el artefacto OCI de Docker Compose publicado en DockerHub (`oci://docker.io/pruizz/infracture-compose`), sin clonar el repositorio ni instalar Java ni Node.js.

## Arranque directo con Docker Compose OCI

Si ya tienes Docker y Docker Compose (`v2.33+` / `v5.x`), crea una carpeta vacía con el fichero `.env` del paso siguiente y ejecuta:

```bash
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:latest \
  up -d --wait
```

Después abre **`https://localhost/`** (usa `:0.1` para fijar esa versión o `:dev` para la última compilación de `main`).

## Requisitos previos

Necesitas Docker con soporte para artefactos OCI en Docker Compose (**Docker Compose v5.x** o mínimo **v2.33+**), los puertos `443` y `8025` libres en `localhost` (configurables con `INFRACTURE_HTTPS_PORT` e `INFRACTURE_MAIL_UI_PORT`) y un navegador moderno. No hace falta cuenta de DockerHub para descargar las imágenes.

- **Windows:** instala [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/) con el backend WSL 2. *(Las instrucciones están preparadas para PowerShell, pendientes aún de comprobación en un equipo Windows real.)*
- **macOS:** instala [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/). *(Verificado en macOS `arm64` con Docker Desktop.)*
- **Linux:** instala [Docker Engine](https://docs.docker.com/engine/install/) y el [plugin de Docker Compose](https://docs.docker.com/compose/install/linux/), y añade tu usuario al grupo `docker` (`sudo usermod -aG docker "$USER"`, abriendo después una sesión nueva) para usar `/var/run/docker.sock` sin `sudo`. *(Verificado en Ubuntu `x86_64` con Docker Engine y Compose nativo.)*

Puedes comprobar que todo está listo con:

```bash
docker version
docker compose version
```

## Puesta en marcha

### 1. Crea una carpeta de trabajo

Guarda en una carpeta propia el fichero `.env` (y, si los usas, tu certificado local o Compose opcional). Los datos de la aplicación se conservan en volúmenes de Docker.

```bash
mkdir -p ~/infracture-local
cd ~/infracture-local
```

### 2. Crea el fichero `.env`

PostgreSQL y RustFS funcionan en local con valores por defecto listos para usar. En cambio, por seguridad ([ADR 0008](adr/0008-administrador-inicial-desde-configuracion.md)), Infracture **no incluye ninguna contraseña fija de administrador**: solo en el primer arranque con la base de datos vacía hay que definir las variables `INFRACTURE_ADMIN_*` en `.env` (la contraseña debe tener entre 15 y 128 caracteres con mayúscula, minúscula, número y símbolo).

```dotenv
# Administrador inicial (necesario solo en el primer arranque con BD vacía)
INFRACTURE_ADMIN_USERNAME=admin
INFRACTURE_ADMIN_EMAIL=admin@infracture.local
INFRACTURE_ADMIN_DISPLAY_NAME=Admin Local
INFRACTURE_ADMIN_PASSWORD=Cambia-Esta-Clave-Admin-2026!

# Datos de ejemplo (opcional: cambia a "off" para arrancar sin ejemplos)
INFRACTURE_EXAMPLES=load
INFRACTURE_EXAMPLES_PASSWORD=Cambia-Esta-Clave-Ejemplos-2026!
```

Si prefieres arrancar sin modificar ni poblar la base de datos con ejemplos, pon `INFRACTURE_EXAMPLES=off` y omite `INFRACTURE_EXAMPLES_PASSWORD`. Tras completarse el primer arranque, los reinicios posteriores funcionan incluso sin volver a declarar `INFRACTURE_ADMIN_*`.

### 3. Arranca Infracture desde DockerHub OCI

El artefacto OCI se publica en [`pruizz/infracture-compose`](https://hub.docker.com/r/pruizz/infracture-compose) con soporte multi-arquitectura (`linux/amd64` y `linux/arm64`). Usar un nombre de proyecto fijo (`-p infracture`) asegura que los volúmenes persistentes no cambien si mueves la carpeta.

**Última versión disponible (`latest`):**

```bash
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:latest \
  up -d --wait
```

**Versión específica (`0.1`, equivalente a Infracture `0.1.0`):**

```bash
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:0.1 \
  up -d --wait
```

**Canal de desarrollo (`dev`, publicado actualmente desde `main`):**

```bash
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:dev \
  up -d --wait
```

*(En Windows PowerShell sustituye `\` por el acento grave `` ` `` al dividir líneas. La primera vez que ejecutes un artefacto `oci://` en Docker Compose v5, confirma con `y` cuando pregunte por las variables; el fichero `.env` se aplica normalmente al crear los contenedores.)*

### 4. Abre la aplicación

Entra en **`https://localhost/`** desde el navegador.

- **Visitante:** puedes explorar `/` y `/discover` directamente sin iniciar sesión.
- **Administrador:** inicia sesión con el correo y contraseña definidos en `INFRACTURE_ADMIN_*`.
- **Cuentas de ejemplo (si activaste `INFRACTURE_EXAMPLES=load`):** inicia sesión con `marta@example.com` o `iker@example.com` usando la contraseña de `INFRACTURE_EXAMPLES_PASSWORD`, o crea tu propia cuenta en `/register`.

## Datos de ejemplo y configuración

Con `INFRACTURE_EXAMPLES=load` se cargan dos cuentas (`marta` e `iker`) con **16 proyectos** (12 públicos y 4 privados) y **26 escenarios** listos para abrir o ejecutar, que cubren los seis tipos de componente (`HTTP Service`, `Load Balancer`, `Worker`, `PostgreSQL`, `Redis` y `RabbitMQ`), sus diez perfiles ejecutables y los cuatro perfiles de carga. Cargar los ejemplos **no lanza ningún experimento automáticamente**.

Cada ejemplo se registra una sola vez ([ADR 0035](adr/0035-carga-de-ejemplos-con-registro-propio.md)), de modo que reiniciar la aplicación no duplica registros ni sobrescribe cambios realizados sobre ellos.

| Objetivo | Configuración en `.env` | Resultado |
| --- | --- | --- |
| Arrancar sin modificar la base de datos | `INFRACTURE_EXAMPLES=off` | Conserva intactas las cuentas, proyectos, imágenes y ejemplos ya existentes. |
| Cargar los datos de ejemplo | `INFRACTURE_EXAMPLES=load` y `INFRACTURE_EXAMPLES_PASSWORD=...` | Carga `marta`, `iker` y sus proyectos sin afectar a otras cuentas. |
| Retirar los datos de ejemplo | `INFRACTURE_EXAMPLES=remove` | Elimina `marta`, `iker` y todo lo creado en esas dos cuentas, deteniendo antes cualquier experimento suyo y sin tocar cuentas reales. |

> Tras editar `.env`, vuelve a ejecutar `docker compose -p infracture -f oci://... up -d --wait` (`docker restart` no relee `.env`).

### Configuración por defecto y variables más útiles

| Elemento | Valor por defecto | Variable en `.env` |
| --- | --- | --- |
| PostgreSQL interno | Usuario `infracture`, BD `infracture`, clave `infracture_local` | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` |
| Almacenamiento S3 interno (RustFS) | Clave `infracture`, secreto `infracture_local`, bucket `infracture-images` | `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_BUCKET` |
| Buzón local de pruebas (Mailpit) | Web en `http://127.0.0.1:8025`, SMTP interno `platform-mail:1025` | `INFRACTURE_MAIL_UI_PORT`, `INFRACTURE_MAIL_*` |
| Puerto HTTPS local | `443` en `127.0.0.1` | `INFRACTURE_HTTPS_PORT` (p. ej. `8443` → `https://localhost:8443/`) |
| Límites de experimento | `30m` de duración, `12` componentes | `INFRACTURE_EXECUTION_MAX_DURATION`, `INFRACTURE_EXECUTION_MAX_COMPONENTS` |
| Retención del historial | Logs `7d`, eventos `30d`, métricas `30d` | `INFRACTURE_EXECUTION_RETENTION_*` |

El listado completo de variables soportadas por el empaquetado está en [`docker/README.md`](../docker/README.md#inventario-de-variables-de-entorno).

### Abrir la consola de RustFS (opcional)

Por defecto el almacenamiento de imágenes no se expone fuera de Docker. Si quieres inspeccionar los ficheros guardados, crea `compose.storage.yml` en tu carpeta de trabajo y añádelo con `-f compose.storage.yml`:

```yaml
services:
  platform-storage:
    environment:
      RUSTFS_CONSOLE_ENABLE: "true"
    ports:
      - "127.0.0.1:9000:9000"
      - "127.0.0.1:9002:9001"
```

La consola queda accesible solo en local en `http://localhost:9002/rustfs/console/` con la clave y el secreto de la tabla anterior.

## Correo y buzón de pruebas (Mailpit)

Sin configuración adicional, Infracture incluye **Mailpit** (`platform-mail`) como buzón local de pruebas ([ADR 0036](adr/0036-correo-por-smtp-con-mailpit-en-local.md)):

- Todos los avisos (como el cambio de contraseña) se entregan en **`http://127.0.0.1:8025`** (configurable con `INFRACTURE_MAIL_UI_PORT`) y **nunca salen de tu máquina ni llegan a bandejas reales**.
- El puerto `8025` escucha solo en `127.0.0.1` porque Mailpit no tiene inicio de sesión. Su contenido es efímero y se vacía al recrear el contenedor.
- Si detienes el buzón (`docker compose -p infracture stop platform-mail`), la aplicación sigue funcionando y los cambios de contraseña continúan guardándose sin bloquearse.

### Pasar a un servicio SMTP real

Cambiar a un proveedor real (Resend, Brevo, Amazon SES, Gmail o un servidor SMTP institucional) solo requiere definir estas variables en `.env`:

```dotenv
INFRACTURE_MAIL_HOST=smtp.example.com
INFRACTURE_MAIL_PORT=587
INFRACTURE_MAIL_ENCRYPTION=starttls
INFRACTURE_MAIL_USERNAME=tu-usuario-smtp
INFRACTURE_MAIL_PASSWORD=tu-clave-o-app-password
INFRACTURE_MAIL_FROM=no-reply@tu-dominio-verificado.com
INFRACTURE_MAIL_FROM_NAME=Infracture
```

Ten en cuenta al usar un proveedor real:

- **`INFRACTURE_MAIL_ENCRYPTION`:** usa `starttls` (habitual en el puerto `587`) o `tls` (puerto `465`). Ambos exigen cifrado y verificación del certificado del servidor. La aplicación rechaza arrancar si se configuran credenciales con `none`.
- **Remitente verificado (`INFRACTURE_MAIL_FROM`):** los proveedores reales suelen rechazar el valor local por defecto `no-reply@infracture.local`; configura una dirección o dominio verificado en tu proveedor.
- **Gmail:** exige una *Contraseña de aplicación* (*App Password*) con verificación en dos pasos activada, no la contraseña habitual de la cuenta.
- **Desactivar Mailpit en producción:** como `infracture` no depende de `platform-mail` para arrancar, puedes arrancar sin el buzón local con `--scale platform-mail=0` (o pararlo con `docker compose -p infracture stop platform-mail`).

## HTTPS y certificado local

En el primer arranque, Infracture genera automáticamente un certificado autofirmado para `localhost` y `127.0.0.1` y lo guarda en el volumen `infracture-tls-data`, de modo que solo hay que aceptar la excepción del navegador la primera vez.

Si prefieres evitar el aviso del navegador con un certificado local de confianza mediante [`mkcert`](https://github.com/FiloSottile/mkcert):

1. Genera los ficheros dentro de tu carpeta de trabajo (`mkcert -install` una sola vez):
   ```bash
   mkdir -p certs
   mkcert -cert-file certs/localhost.pem -key-file certs/localhost-key.pem localhost 127.0.0.1
   ```
   *(En Linux, da permisos de lectura al usuario no root del contenedor: `chmod 755 certs && chmod 644 certs/*.pem`.)*
2. Crea un fichero `compose.tls.yml` con la ruta absoluta a `certs`:
   ```yaml
   services:
     infracture:
       environment:
         INFRACTURE_TLS_CERT_FILE: /etc/infracture/tls/localhost.pem
         INFRACTURE_TLS_KEY_FILE: /etc/infracture/tls/localhost-key.pem
       volumes:
         - /ruta/absoluta/a/tu/carpeta/certs:/etc/infracture/tls:ro
   ```
3. Arranca combinando ambos ficheros:
   ```bash
   docker compose -p infracture --project-directory . \
     -f oci://docker.io/pruizz/infracture-compose:latest \
     -f compose.tls.yml \
     up -d --wait
   ```

## Persistencia y parada

Los datos de la plataforma viven en cuatro volúmenes nombrados (`infracture-postgres-data`, `infracture-storage-data`, `infracture-tls-data` e `infracture-security-data`), completamente separados de los contenedores y redes temporales de cada experimento. La clave de firma de sesiones se crea automáticamente en `infracture-security-data` con permisos exclusivos de la aplicación, de modo que reiniciar o actualizar el servidor no cierra las sesiones abiertas.

- **Parar conservando todos los datos:**
  ```bash
  docker compose -p infracture -f oci://docker.io/pruizz/infracture-compose:latest down
  ```
- **Cerrar todas las sesiones abiertas o recuperar una clave dañada:** borra `jwt-signing.key` montando el volumen en un contenedor temporal y reinicia `infracture` (el servidor generará una nueva clave con permisos `0600`; hazlo también si restauras una copia antigua de la base de datos y sustituye el prefijo `infracture_` por tu nombre de proyecto `-p`):
  ```bash
  docker run --rm -v infracture_infracture-security-data:/security alpine rm /security/jwt-signing.key
  docker compose -p infracture -f oci://docker.io/pruizz/infracture-compose:latest restart infracture
  ```
- **Borrar todos los datos locales para empezar desde cero (acción destructiva):** añade `-v` al comando `down`.
- **Ejecutar dos instalaciones en paralelo:** usa otro `-p` y sobrescribe en su `.env` `INFRACTURE_HTTPS_PORT`, `INFRACTURE_MAIL_UI_PORT`, `INFRACTURE_BACKEND_CONTAINER` e `INFRACTURE_INSTANCE_ID`.

## Problemas frecuentes

- **`infracture-app` no queda `healthy` en el primer arranque:** comprueba `docker logs --tail 40 infracture-app`; suele faltar alguna variable `INFRACTURE_ADMIN_*` o no cumplirse la política de contraseña.
- **Puerto `443` ocupado:** define `INFRACTURE_HTTPS_PORT=8443` en `.env` y abre `https://localhost:8443/`.
- **Puerto `8025` ocupado:** define `INFRACTURE_MAIL_UI_PORT=8026` en `.env` y abre el buzón de pruebas en `http://127.0.0.1:8026`.
- **Error de `oci://` no reconocido:** actualiza Docker Desktop o el plugin `docker-compose-plugin` a Docker Compose `v2.33+` / `v5.x`.
- **Permiso denegado en `/var/run/docker.sock` en Linux:** añade el usuario al grupo `docker` e inicia una nueva sesión.
- **En macOS Docker Desktop, `https://localhost/` deja de responder tras matar bruscamente el contenedor (`docker kill`):** ejecuta `docker restart infracture-app` para reactivar el reenvío del puerto `443`.

## Alcance local y despliegue externo

Infracture `0.1` es una aplicación diseñada para ejecutarse **exclusivamente en local** sobre el motor Docker del propio equipo (`127.0.0.1:443`). No se incluye despliegue en servidores externos ni en proveedores cloud en esta entrega; la evolución en la nube pertenece a un proyecto independiente (*Infracture Cloud*).
