---
status: accepted
date: 2026-12-27
---

# Códigos de verificación por correo en `identity`

## Contexto

Con el envío de correo SMTP disponible ([ADR 0036](0036-correo-por-smtp-con-mailpit-en-local.md)), la Fase 4 necesita un mecanismo común de códigos de un solo uso para demostrar la posesión de una dirección de correo en tres flujos consecutivos: verificación de la cuenta tras el registro (`#252`), confirmación del cambio de dirección (`#254`) y recuperación de contraseña (`#255`).

La especificación de la Fase 4 fija las reglas de seguridad y operación:

- **US445, US446 y US465:** códigos de 6 cifras aleatorias, vigencia de 10 minutos, 3 intentos por código, límites de solicitud y fallos acumulados sin bloquear nunca el inicio de sesión normal, y flujo no bloqueante si el servidor SMTP falla.
- **ID427:** un único mecanismo reutilizable donde el código se guarda solo como hash, funciona una única vez incluso bajo concurrencia, solo sirve para su cuenta, propósito y dirección de destino, y queda anulado al cambiar correo o contraseña o al desactivar la cuenta.
- **US407:** evitar tareas periódicas `@Scheduled` que consulten PostgreSQL en reposo.

## Decisión

- **Motor único `VerificationCodeService` y dos tablas en `identity`.** Se añade `email_verified_at` a `users` (las cuentas previas de la `0.1`, el administrador inicial y las cuentas de ejemplo quedan verificadas sin enviar correo; solo el registro público `POST /api/v1/users` nace sin verificar) y dos tablas ligadas a `users(id) ON DELETE CASCADE`:
  - `account_verification_codes`: almacena cada código emitido con `user_id`, `purpose` (`EMAIL_VERIFICATION`, `EMAIL_CHANGE`, `PASSWORD_RECOVERY`), `target_email` normalizado, `code_hash`, `attempts`, `created_at`, `expires_at`, `consumed_at` y `cancelled_at`. Un índice único parcial sobre `(user_id, purpose) WHERE consumed_at IS NULL AND cancelled_at IS NULL` impide que existan dos códigos activos simultáneos para el mismo propósito.
  - `account_code_states`: clave primaria `(user_id, purpose)` con `accumulated_failures` y `locked_until`. Permite que pedir un código nuevo anule el anterior sin reiniciar los fallos acumulados y aisla el bloqueo exclusivamente a ese propósito.
- **Generación y almacenamiento en hash.** Cada código se genera con `SecureRandom` (`000000`–`999999`) y se almacena codificado con el `PasswordEncoder` existente (Argon2id, [ADR 0006](0006-argon2id-para-contrasenas.md)) sobre `purpose + "\n" + userId + "\n" + targetEmail + "\n" + rawCode`. Dado que el espacio de 6 cifras es acotado ($10^6$), la defensa real contra fuerza bruta reside en la vigencia de 10 minutos, el límite de 3 intentos por código y el bloqueo temporal tras 10 fallos acumulados; Argon2id con sal por código evita exponer códigos en claro o tablas precalculadas si se filtra la base de datos. Ni `AccountVerificationCode.toString()`, ni `OutgoingMail.toString()` ni las respuestas HTTP incluyen jamás el código.
- **Orden de bloqueo y concurrencia.** Todas las mutaciones de `VerificationCodeService` exigen `@Transactional(propagation = Propagation.MANDATORY)` y que el llamador haya bloqueado primero la fila de `users` con `PESSIMISTIC_WRITE` (`users → …`, respetando el orden global de bloqueos). Al emitir un código nuevo se carga el código activo del propósito, se cancela y se hace `saveAndFlush` antes de insertar el siguiente (evitando actualizaciones masivas con `clearAutomatically` que podrían desacoplar la entidad `User` en la misma transacción). Dos consumos simultáneos se serializan sobre la fila de `users`, de modo que únicamente uno puede prosperar.
- **Persistencia de fallos con `noRollbackFor` o `TransactionTemplate`.** Tanto `VerificationCodeService.verifyAndConsume` como los servicios llamadores (`EmailVerificationService.verifyEmail`, y del mismo modo el flujo futuro de `#255`) declaran `noRollbackFor = { InvalidVerificationCodeException.class, VerificationRateLimitException.class }`. Sin esta regla en ambos límites transaccionales, la excepción de negocio marcaría la transacción como *rollback-only*, provocando `UnexpectedRollbackException` (500) y perdiendo el conteo de intentos y el bloqueo. En `#254`, `EmailChangeService.confirmChange` utiliza `TransactionTemplate` capturando esas dos excepciones dentro del *callback* para confirmar el intento fallido/bloqueo y dejar que un conflicto de índice único (`uk_users_email_normalized`) haga *rollback* limpio antes de cancelar la solicitud pendiente en una segunda transacción corta. Ningún cambio sobre `users` ocurre antes de que `verifyAndConsume` termine con éxito.
- **Política uniforme de límites, errores y limpieza perezosa.**
  - Espera mínima de **60 s** entre envíos (configurable por propiedad `infracture.verification.resend-cooldown` para pruebas de navegador), máximo **5 códigos por ventana móvil de 1 hora**, **3 intentos** por código y bloqueo temporal de **15 minutos** para ese propósito al alcanzar **10 fallos acumulados** (devolviendo `429 Too Many Requests` en el 10.º fallo con cabecera `Retry-After` y `retryAfterSeconds`, y reiniciándose al verificar con éxito).
  - Cualquier código incorrecto, caducado, ya usado, ausente o con formato inválido responde el mismo `400 Bad Request` (`"The code is invalid or has expired."`) sin filtrar pistas; una cuenta ya verificada en `EMAIL_VERIFICATION` o una confirmación/reenvío de `EMAIL_CHANGE` sin código abierto responde `409 Conflict`.
  - El estado (`GET /api/v1/users/me/email-verification`) expone `emailVerified`, `codePending`, marcas de tiempo y segundos restantes (`resendAfterSeconds`, `lockedForSeconds`) para que las cuentas atrás sobrevivan a recargas de página sin desfase de reloj.
  - Los cambios de correo, contraseña, desactivación y solicitud de borrado anulan los códigos pendientes en la misma transacción. La limpieza de filas cerradas o caducadas se ejecuta de forma perezosa en esas operaciones borrando únicamente registros anteriores a la ventana móvil de 1 hora (`created_at < now - 1h`), sin ningún `@Scheduled`.
- **Patrón visual compartido en frontend.** Todas las pantallas de código comparten `VerificationCodePanel` sobre `InputOTP` (`input-otp` de shadcn/ui, un único `<input autocomplete="one-time-code">` accesible) en formato `3 — 3` de 6 casillas con verificación automática al sexto dígito, animaciones CSS en compositor respetando `prefers-reduced-motion` y acciones minimalistas. En `/account/verify-email` se integra en `AuthLayout` (valle térmico y titular fracturado); en `/account/settings` se despliega *inline* dentro de la fila `Email`.

## Motivo y consecuencias

| Alternativa | Por qué no |
| --- | --- |
| Enlaces mágicos con token en URL | Quedan fuera de especificación (US445/US446 piden códigos de 6 cifras), los escáneres de correo pueden consumir enlaces al pre-cargarlos y no se integran igual en el cambio de correo o recuperación. |
| Usar `@Modifying(clearAutomatically = true)` para cancelar códigos | Limpiar el contexto de persistencia dentro de `AccountDeletionService` o `UserService` desacopla la entidad `User` ya modificada y puede perder silenciosamente la desactivación o el borrado. |
| Guardar solo un hash SHA-256 sin sal ni clave | Permite precalcular las $10^6$ combinaciones de una sola vez si se expone la tabla; reutilizar `PasswordEncoder` (Argon2id) aporta sal aleatoria por fila y comparación en tiempo constante sin añadir código criptográfico propio. |
| Purgar códigos caducados con un `@Scheduled` | Introduce sondeo periódico en reposo contra US407; la limpieza perezosa en cada operación de la cuenta mantiene la tabla acotada sin coste cuando la instancia está inactiva. |

Se aceptan estos límites:

- Si una cuenta solicita un código y nunca vuelve a realizar operaciones de código, sus filas antiguas permanecen hasta la siguiente operación o hasta el borrado de la cuenta (`ON DELETE CASCADE`).
- Los llamadores futuros (como `#255`) deben mantener el mismo orden de bloqueo (`users` primero) y declarar `noRollbackFor` (o confirmar en `TransactionTemplate` como `#254`) para `InvalidVerificationCodeException` y `VerificationRateLimitException`.

## Aplicación

Implementado para `#252` en `V38__add_email_verification_and_codes.sql`, `VerificationCodePurpose`, `AccountVerificationCode`, `AccountCodeState`, `AccountCodeStateId`, `AccountVerificationCodeRepository`, `AccountCodeStateRepository`, `VerificationCodeService`, `EmailVerificationService`, `InvalidVerificationCodeException`, `VerificationRateLimitException`, `UserService`, `AccountDeletionService`, `AccountMailService`, `UserController`, `UserExceptionHandler`, `ExampleLoader` y en el frontend (`verification-code-panel.tsx`, `verify-email.tsx`, `register.tsx`, `account-settings.tsx`, `account.tsx`).

Extendido para `#254` sin nuevas migraciones ni columnas en `users`: `EmailChangeService` deriva el estado pendiente directamente del código activo `EMAIL_CHANGE` en `account_verification_codes` (caducando automáticamente a los 10 min o al 3.er fallo, tras lo cual volver a intentarlo exige de nuevo la contraseña actual), con `EmailChangeStatusDTO`, la cancelación acotada por propósito `VerificationCodeService.cancelPending`, la retirada del cambio directo `PUT /api/v1/users/me/email`, los avisos enmascarados en `AccountMailService`/`MailLayout.maskAddress` y la pantalla dedicada `/account/confirm-email-change` (`confirm-email-change.tsx`) reutilizando `AuthLayout` y `VerificationCodePanel`.
