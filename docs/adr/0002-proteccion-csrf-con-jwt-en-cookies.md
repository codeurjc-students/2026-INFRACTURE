---
status: accepted
date: 2026-10-15
---

# Sesión con JWT en cookies y protección CSRF

## Contexto

React consume la API REST de Infracture con JWT en cookies de autenticación `HttpOnly`. El navegador puede enviar esas cookies automáticamente, por lo que una petición necesita una protección adicional frente a operaciones forjadas desde otra web. Usar REST y sesiones sin estado no elimina por sí solo ese riesgo.

## Decisión

Mantener CSRF en las operaciones de escritura de la API, incluidos registro, login, renovación y logout, con `.csrf(csrf -> csrf.spa().sessionAuthenticationStrategy(new NullAuthenticatedSessionStrategy()))` en Spring Security.

El cliente leerá la cookie `XSRF-TOKEN` y enviará su valor en la cabecera `X-XSRF-TOKEN`. Esta cookie es legible por JavaScript para preparar la petición; las cookies JWT conservan `HttpOnly`. El token CSRF y los JWT tienen funciones independientes. Al usar sesiones sin estado (`STATELESS`), `NullAuthenticatedSessionStrategy` evita que Spring rote `XSRF-TOKEN` en cada petición autenticada (lo que causaba rechazos `403` por carrera entre lecturas y escrituras concurrentes o multi-pestaña); como compromiso explícito, el token CSRF se mantiene igual al iniciar y cerrar sesión y la protección descansa en la coincidencia entre cookie y cabecera.

Antes de la primera escritura, el cliente obtendrá la cookie mediante un `GET` público. La obtención del token y el envío de la cabecera se centralizarán en el cliente HTTP de React.

## Duración y almacenamiento de la sesión

| Token | Cookie | Duración | Uso |
| --- | --- | --- | --- |
| Acceso | `AuthToken` | 5 minutos | Autentica cada petición a la API. |
| Renovación | `RefreshToken` | 7 días | Obtiene un token de acceso nuevo con `POST /api/v1/auth/refresh`. |

Ambas cookies son `HttpOnly`, usan `Path=/` y su `Max-Age` coincide con la duración del token. El servidor no guarda estado por sesión: valida la firma y la caducidad de cada JWT, y compara su versión con `users.token_version`. Cambiar el correo o la contraseña sube esa versión, renueva la sesión que hizo el cambio y termina las demás ([ADR 0032](0032-sesiones-por-id-y-version-de-token.md)).

La clave simétrica HS256 de 256 bits que firma los tokens se genera una sola vez en el primer arranque y se guarda en el fichero configurado en `infracture.security.jwt.signing-key-path` (`INFRACTURE_JWT_SIGNING_KEY_FILE`: `/var/lib/infracture/security/jwt-signing.key` en el volumen `infracture-security-data` en Docker y `${user.home}/.infracture/jwt-signing.key` en desarrollo local), con creación exclusiva y permisos solo para el usuario de la aplicación (`0600` en POSIX). Así, reiniciar o actualizar el servidor conserva las sesiones válidas hasta su caducidad normal mientras siguen vigentes las revocaciones por `token_version` y desactivación de cuenta. Si el fichero existe pero es ilegible, está vacío o dañado, el backend detiene el arranque con un mensaje claro en lugar de crear otra clave en silencio. Borrar o sustituir la clave y reiniciar cierra todas las sesiones activas; conviene hacerlo también al restaurar una copia de seguridad antigua de la base de datos (que pudiera devolver un `token_version` anterior) o al recrear la base de datos desde cero manteniendo la clave local (por ejemplo tras `docker compose down -v` en desarrollo), para evitar que cookies antiguas coincidan con cuentas nuevas que reciban el mismo identificador.

El logout borra las dos cookies, pero no revoca en el servidor copias de tokens todavía vigentes; la revocación queda como [mejora opcional](0007-revocacion-jwt-como-mejora-opcional.md). Con el token de acceso caducado, la API responde `401`. El frontend llama entonces una vez a `POST /api/v1/auth/refresh` y repite la petición; las peticiones que caducan a la vez comparten esa renovación. Si la renovación también falla, lleva a `/login?redirectTo=<página>` y, tras iniciar sesión, vuelve a esa página si pertenece a la aplicación.

Las cookies de sesión llevan el atributo `Secure` cuando la aplicación sirve por HTTPS (`infracture.security.secure-cookies`, que sigue por defecto a `server.ssl.enabled`); en desarrollo local sobre HTTP queda desactivado. La protección frente a peticiones forjadas la aporta CSRF.

## Motivo y consecuencias

Desactivar CSRF simplificaría las peticiones, pero eliminaría esta protección con el transporte por cookies elegido. Autenticar exclusivamente mediante una cabecera de autorización permitiría revisar la necesidad de CSRF en esos endpoints, a cambio de cambiar el manejo de credenciales.

Se acepta una petición inicial y una cabecera adicional en React y los clientes de API. Las escrituras sin un token CSRF válido reciben `403`; los `GET` se mantienen sin efectos de escritura. Esta protección no requiere nuevas entidades ni tablas.

## Aplicación

La configuración y sus pruebas se consultan en [SecurityConfig](../../backend/src/main/java/es/codeurjc/infracture/security/SecurityConfig.java) y [SecurityConfigTests](../../backend/src/test/java/es/codeurjc/infracture/security/SecurityConfigTests.java). `GET /api/v1/auth/csrf` está implementado en [AuthController](../../backend/src/main/java/es/codeurjc/infracture/identity/api/AuthController.java): permite acceso anónimo y devuelve `204` con la cookie `XSRF-TOKEN` cuando el cliente aún no la tiene.

En React, [`apiFetch`](../../frontend/app/shared/api/api-fetch.ts) solicita esa cookie antes de la primera escritura y añade la cabecera. Las duraciones se definen en [TokenType](../../backend/src/main/java/es/codeurjc/infracture/security/jwt/TokenType.java). [JwtSigningKeyLoader](../../backend/src/main/java/es/codeurjc/infracture/security/jwt/JwtSigningKeyLoader.java) crea y valida la clave persistida en disco y [JwtTokenProvider](../../backend/src/main/java/es/codeurjc/infracture/security/jwt/JwtTokenProvider.java) recibe un `Clock`, de modo que las pruebas comprueban la caducidad adelantando el reloj sin esperar. Las cubren [JwtSigningKeyLoaderTests](../../backend/src/test/java/es/codeurjc/infracture/security/jwt/JwtSigningKeyLoaderTests.java), [JwtTokenProviderTests](../../backend/src/test/java/es/codeurjc/infracture/security/jwt/JwtTokenProviderTests.java), [AuthenticationApiSystemTests](../../backend/src/test/java/es/codeurjc/infracture/identity/api/AuthenticationApiSystemTests.java) y [SessionRestartIntegrationTests](../../backend/src/test/java/es/codeurjc/infracture/identity/api/SessionRestartIntegrationTests.java), junto con las pruebas de integración y navegador del frontend de la [issue #74](https://github.com/codeurjc-students/2026-INFRACTURE/issues/74) y la [issue #250](https://github.com/codeurjc-students/2026-INFRACTURE/issues/250).

## Referencias

- [Spring Security: CSRF y aplicaciones sin estado](https://docs.spring.io/spring-security/reference/features/exploits/csrf.html#csrf-and-stateless-browser-applications).
- [Spring Security: integración CSRF con SPA](https://docs.spring.io/spring-security/reference/servlet/exploits/csrf.html#csrf-integration-javascript-spa).
- [Decisiones de cuenta y sesión de Fase 3](../PHASE_3_SPEC.md#permisos-cuenta-e-imágenes).
