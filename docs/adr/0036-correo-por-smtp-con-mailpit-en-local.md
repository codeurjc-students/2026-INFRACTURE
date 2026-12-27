---
status: accepted
date: 2026-12-27
---

# Correo saliente por SMTP estándar con Mailpit en local

## Contexto

Infracture necesita enviar correo electrónico real para avisar de cambios sensibles de la cuenta (empezando por el cambio de contraseña en #251) y, a continuación, entregar códigos de verificación de correo (#252), confirmación de cambio de dirección (#254) y recuperación de contraseña (#255).

La [especificación de la Fase 4](../PHASE_4_SPEC.md) fija tres requisitos clave:

- **ID401:** el envío vive en un módulo pequeño propio que usa `identity`.
- **ID426:** el correo sale por SMTP estándar, la instalación incluye un buzón de pruebas sin configuración extra, cambiar a un servicio real es solo configuración y un fallo de correo nunca impide guardar ni registrarse.
- **ID427:** los códigos futuros se guardan solo como hash (no en texto claro) y caducan en 10 minutos. Además, **US407** evita sondeos periódicos innecesarios contra PostgreSQL en reposo.

Hacía falta decidir qué buzón incluir en local, cómo exponer la configuración SMTP para pasar a un proveedor real sin riesgos de seguridad y cómo entregar y reintentar los mensajes tras el *commit* sin bloquear peticiones ni filtrar direcciones o cuerpos en los logs.

## Decisión

- **Módulo dedicado `mail` con SMTP estándar (`spring-boot-starter-mail`).** Vive en `es.codeurjc.infracture.mail.application` sin dependencias sobre `identity` (`identity` → `mail`). `AccountMailService` en `identity` compone el mensaje usando la plantilla reutilizable `MailLayout` (identidad visual de [`DESIGN.md`](../../DESIGN.md), multipart `multipart/alternative` directo con `text/plain` seguido de `text/html`, sin contraseñas ni tokens) y publica un evento `OutgoingMail`.
- **Mailpit fijado por versión y digest como buzón local (`platform-mail`).** Se incluye `axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721` (multiarquitectura `linux/amd64` y `linux/arm64`) en [`compose.yaml`](../../compose.yaml), [`docker/docker-compose.yml`](../../docker/docker-compose.yml) y [`docker/docker-compose-dev.yml`](../../docker/docker-compose-dev.yml):
  - Su interfaz web se publica únicamente en `127.0.0.1:${INFRACTURE_MAIL_UI_PORT:-8025}:8025` (nunca expuesta fuera de la máquina, porque Mailpit no tiene inicio de sesión y más adelante recibirá códigos de recuperación).
  - El puerto SMTP `1025` solo se publica en `127.0.0.1` en el `compose.yaml` de desarrollo; en distribución queda en la red interna de Compose.
  - Es efímero (sin volumen persistente), corre sin privilegios (`read_only: true`, `tmpfs: [/tmp]`, `cap_drop: [ALL]`, usuario `65532:65532`, sonda nativa `/mailpit readyz`) y **no** figura en `depends_on` de `infracture`, de modo que detenerlo o sustituirlo por un SMTP real nunca impide arrancar la aplicación.
  - Los scripts de publicación (`verify-published-artifacts.sh` y `test-publish-distribution.sh`) verifican el digest fijado, el enlace exclusivo a `127.0.0.1:8025`, las siete variables `INFRACTURE_MAIL_*` y el soporte `amd64`/`arm64` sin replicar una imagen espejo bajo `pruizz/*`.
- **Contrato explícito de 7 variables `INFRACTURE_MAIL_*`.** `HOST`, `PORT`, `ENCRYPTION` (`none` | `starttls` | `tls`), `USERNAME`, `PASSWORD`, `FROM` y `FROM_NAME`.
  - `starttls` exige STARTTLS obligatorio (`mail.smtp.starttls.required=true`) y verificación de identidad TLS del servidor (`mail.smtp.ssl.checkserveridentity=true`); `tls` usa SSL/TLS implícito con la misma verificación.
  - El arranque falla rápido ante configuración inválida, credenciales a medias, saltos de línea en cabeceras o credenciales configuradas con `encryption=none` (para evitar enviar contraseñas SMTP en claro por error).
  - `management.health.mail.enabled=false` desactiva el indicador de salud SMTP de Actuator para que una caída del correo nunca marque la aplicación como no sana.
- **Entrega asíncrona `AFTER_COMMIT` en memoria, sin tabla outbox y sin `@Scheduled`.**
  - `MailDeliveryService` escucha `OutgoingMail` con `@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)` (`fallbackExecution = true` cubre llamadores sin transacción como el registro en #252 sin afectar al no-envío en *rollback*).
  - Ejecuta el envío en un `Executors.newVirtualThreadPerTaskExecutor()` privado (sin declarar ningún bean `TaskScheduler`, preservando intacto el pool de 5 hilos de Spring Boot) que se detiene con `shutdownNow()` en `@PreDestroy`.
  - Usa 5 s de *timeout* de conexión y 30 s de lectura/escritura (RFC 5321), construye el `MimeMessage` una sola vez (`saveChanges()`) para conservar el mismo `Message-ID` entre reintentos, y hace hasta **3 intentos** (inmediato, +5 s y +15 s) **solo** ante fallos transitorios de conexión/E/S, cierre inesperado (`-1` / `[EOF]`) o respuestas SMTP `4xx`. Nunca reintenta errores permanentes (`5xx`, autenticación, TLS/certificado, STARTTLS ausente o construcción).
  - **Privacidad en logs:** `OutgoingMail.toString()` expone solo `kind` y `userId`, las direcciones se enmascaran (`a***@e***.com`) y nunca se escribe el cuerpo ni el texto literal de las excepciones de Jakarta/Angus Mail (que suelen incluir la dirección completa del destinatario).

## Motivo y consecuencias

| Alternativa | Por qué no |
| --- | --- |
| Tabla outbox persistente en PostgreSQL con `@Scheduled` | Obligaría a almacenar cuerpos de correo en PostgreSQL (rompiendo ID427 al llegar los códigos de 6 cifras en #252/#254/#255, que solo pueden guardarse como hash) y añadiría otro bucle periódico de consulta en reposo contra US407. |
| MailHog o GreenMail como buzón incluido | MailHog lleva años sin mantenimiento; GreenMail es una librería de pruebas Java, no un buzón instalable con interfaz web para el usuario local. |
| Exponer flags sueltos de JavaMail (`mail.smtp.*`) en `.env` | Facilita configuraciones inseguras como STARTTLS oportunista (degradable a texto claro) o sin verificación del certificado del servidor. |
| Replicar Mailpit en DockerHub bajo `pruizz/*` | Añade mantenimiento y riesgo de desfase frente a parches de seguridad de un proyecto de terceros; el resto de servicios de plataforma (`postgres`, `rustfs`, `haproxy`) ya se referencian directamente en Compose, y aquí se refuerza con versión y digest fijados. |
| Enviar el correo de forma síncrona dentro de la petición HTTP | Un servidor SMTP lento o caído bloquearía o haría fallar el cambio de contraseña (y el registro en #252), incumpliendo US465 e ID426. |

Se aceptan estos límites:

- Al no haber tabla outbox, un reinicio del backend o una caída del servidor SMTP superior a ~20 s pierde el aviso en vuelo; para los códigos futuros (#252/#254/#255) el usuario solicita otro, y en el cambio de contraseña queda constancia sanitizada en el log del servidor.
- Los 3 intentos con esperas de 5 s y 15 s suponen que `INFRACTURE_MAIL_HOST` es un servicio de envío (SMTP relay) que gestiona su propia cola final, no el servidor MX directo del destinatario.
- Mailpit no tiene autenticación y solo es apto como buzón local en `127.0.0.1`; en un despliegue real con usuarios debe configurarse un proveedor SMTP real y dejar `platform-mail` detenido (`--scale platform-mail=0`). Su digest fijado debe actualizarse periódicamente.

## Aplicación

Implementado para #251 en [`backend/src/main/java/es/codeurjc/infracture/mail/application/`](../../backend/src/main/java/es/codeurjc/infracture/mail/application/) (`MailEncryption`, `MailProperties`, `MailConfiguration`, `OutgoingMail`, `MailLogSanitizer`, `MailLayout`, `MailDeliveryService`), [`AccountMailService`](../../backend/src/main/java/es/codeurjc/infracture/identity/application/AccountMailService.java) y [`UserService.changePassword`](../../backend/src/main/java/es/codeurjc/infracture/identity/application/UserService.java), los ficheros de Compose ([`compose.yaml`](../../compose.yaml), [`docker/docker-compose.yml`](../../docker/docker-compose.yml), [`docker/docker-compose-dev.yml`](../../docker/docker-compose-dev.yml)) y [`scripts/ci/verify-published-artifacts.sh`](../../scripts/ci/verify-published-artifacts.sh). Lo comprueban `MailPropertiesTests`, `MailConfigurationTests`, `AccountMailServiceTests`, `MailDeliveryServiceTests`, `MailStrictEncryptionIntegrationTests`, `PasswordChangeMailTransactionIntegrationTests`, `AccountMailApiSystemTests`, `AccountMailNonBlockingApiSystemTests`, `auth.integration.test.tsx`, `auth.spec.ts` y `test-publish-distribution.sh`.

## Referencias

- [RFC 5321: Simple Mail Transfer Protocol (§4.5.3.2 timeouts)](https://datatracker.ietf.org/doc/html/rfc5321#section-4.5.3.2).
- [Mailpit: documentación y endpoints `/readyz` y `/api/v1`](https://mailpit.axllent.org/docs/).
- [Spring Framework: Transaction-bound Events](https://docs.spring.io/spring-framework/reference/data-access/transaction/event.html).
- [Especificación de la Fase 4: cuentas y correo](../PHASE_4_SPEC.md).
