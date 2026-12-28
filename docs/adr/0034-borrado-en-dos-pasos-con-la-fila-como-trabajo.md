---
status: accepted
date: 2026-12-12
---

# Borrado en dos pasos, con la propia fila como trabajo pendiente

## Contexto

Borrar un escenario, un proyecto o una cuenta toca tres sistemas: sus filas en PostgreSQL, sus imágenes (portadas o avatares) en RustFS y, si hay un experimento en marcha, sus contenedores en Docker. No existe una transacción que los cubra a los tres, y la limpieza de Docker puede tardar o fallar ([ADR 0028](0028-reintentos-de-la-limpieza.md)). La [especificación](../PHASE_3_SPEC.md) pide ocultar el contenido desde la solicitud (y revocar sesiones y SSE en cuentas), no anunciar un éxito con restos pendientes y continuar tras un reinicio.

## Decisión

> **Actualización ([ADR 0038](0038-despertar-por-avisos-y-reposo-sin-sondeo.md)):** los dos `@Scheduled` fijos cada 2 s de `DeletionService` y `AccountDeletionService` se han sustituido por un único bucle despertable (`DeletionReviewLoop`) que ejecuta proyectos y después cuentas, despierta al instante con `DeletionWorkEvent` en `AFTER_COMMIT` (en cada solicitud de borrado y al pasar una ejecución a `RELEASED`), revisa cada 2 s mientras queda trabajo accionable y descansa a 5 min en reposo o cuando el borrado espera un reintento manual de limpieza.

- **La solicitud oculta y para.** `DELETE` marca la fila con `deletion_requested_at` en una transacción corta, pide Stop si hay un experimento, quita la portada y, si hace falta, elige como nueva portada el escenario restante más antiguo. Tanto el propietario (`/api/v1/projects/...`) como el administrador (`/api/v1/admin/projects/...`, #114, admitiendo cuentas propietarias activas o inactivas sin exigir desactivación) bloquean primero la fila del propietario en `users` para preservar el orden global `users → projects → scenarios → executions`. En cuentas (#117, tanto desde `/api/v1/admin/users/{id}` por el administrador como desde `/api/v1/users/me` por el propio usuario ordinario tras confirmar su contraseña actual), además desactiva la cuenta, incrementa `token_version` para revocar sesiones y SSE, marca todos sus proyectos y escenarios y protege al administrador único tanto en dominio como con `CHECK` en PostgreSQL. Responde `202 Accepted`. Desde ese momento todas las consultas tratan el recurso como inexistente.
- **Un paso programado termina.** Cada 2 s, `DeletionService` recorre los escenarios marcados: si su experimento ya está liberado, borra la portada del almacenamiento y después, en una sola transacción, el historial y el escenario; un proyecto marcado se borra cuando no le quedan escenarios. A su vez, `AccountDeletionService` recorre las cuentas marcadas: cuando ya no les quedan proyectos, barre todos los objetos bajo `avatars/{userId}/` en RustFS y borra la fila de `users`.
- **La fila marcada es el trabajo pendiente.** Guarda todo lo que hace falta para seguir: la clave de la portada retirada o del avatar y el último error. Tras un fallo o un reinicio, el borrado continúa donde estaba.
- **El dueño o el administrador ven el error y pueden reintentar.** Los fallos de PostgreSQL o RustFS se reintentan solos en cada vuelta. Si Docker agota sus tres intentos, el borrado espera a que se pulse **Retry**, que repite el mismo `DELETE`, o a un reinicio del backend.
- **Las claves foráneas `fk_executions_scenario` y `fk_projects_owner` siguen sin cascada.** El borrado solo quita ejecuciones liberadas y proyectos sin escenarios, así que PostgreSQL rechaza borrar un escenario cuyos contenedores aún existen o una cuenta que todavía tiene proyectos.

## Motivo y consecuencias

| Alternativa | Por qué no |
| --- | --- |
| Rechazar el borrado con `409` mientras haya un experimento | Es más simple: bastaría una transacción, sin paso programado. Pero obliga a parar, esperar y volver a pedirlo, y la especificación acordada pide que borrar pare y limpie. |
| Borrarlo todo dentro de la petición | La parada puede tardar minutos y la petición se perdería con un reinicio. |
| Una tabla de trabajos de borrado | Duplica datos que ya están en la fila y obliga a mantener dos estados de acuerdo. |
| `ON DELETE CASCADE` desde el escenario hasta las ejecuciones | Un error de programación podría borrar el registro de un experimento vivo y dejar sus contenedores sin dueño. |
| Borrar primero las filas y después la portada | Si RustFS falla, nadie recuerda qué imagen quitar. |

Se aceptan estos límites:

- Mientras una limpieza agotada espera al dueño, nadie más puede ejecutar un experimento en la instalación, igual que tras un Stop ([ADR 0015](0015-una-ejecucion-por-instancia-en-local.md)).
- La portada de sustitución se genera una vez. Si RustFS falla en ese momento, el proyecto muestra el logo hasta que se guarde ese escenario.
- Si una portada o un avatar se estaba subiendo durante el borrado y su propia limpieza falla, la imagen queda sin referencia hasta el siguiente arranque, que ya barre `covers/` y `avatars/`.
- Un borrador sin guardar del escenario sigue en el navegador, pero no puede reaparecer porque los identificadores no se reutilizan.
- El borrado es definitivo: no hay papelera ni recuperación.

## Aplicación

Implementado para #115 y #116 con la migración [`V33__add_scenario_and_project_deletion.sql`](../../backend/src/main/resources/db/migration/V33__add_scenario_and_project_deletion.sql), [`DeletionService`](../../backend/src/main/java/es/codeurjc/infracture/project/application/DeletionService.java) y el puerto [`ScenarioExecutionControl`](../../backend/src/main/java/es/codeurjc/infracture/project/application/ScenarioExecutionControl.java), extendido a cuentas para #117 con [`V34__add_account_deletion.sql`](../../backend/src/main/resources/db/migration/V34__add_account_deletion.sql), [`AccountDeletionService`](../../backend/src/main/java/es/codeurjc/infracture/identity/application/AccountDeletionService.java) y el puerto [`AccountProjectControl`](../../backend/src/main/java/es/codeurjc/infracture/identity/application/AccountProjectControl.java), y reutilizado en la gestión administrativa acotada de proyectos y escenarios (#114) desde [`AdminProjectController`](../../backend/src/main/java/es/codeurjc/infracture/project/api/AdminProjectController.java) y [`AdminScenarioController`](../../backend/src/main/java/es/codeurjc/infracture/project/api/AdminScenarioController.java). Lo comprueban [`DeletionApiSystemTests`](../../backend/src/test/java/es/codeurjc/infracture/project/api/DeletionApiSystemTests.java), [`AdminProjectApiSystemTests`](../../backend/src/test/java/es/codeurjc/infracture/project/api/AdminProjectApiSystemTests.java), [`AccountDeletionApiSystemTests`](../../backend/src/test/java/es/codeurjc/infracture/identity/api/AccountDeletionApiSystemTests.java), [`DeletionServiceTests`](../../backend/src/test/java/es/codeurjc/infracture/project/application/DeletionServiceTests.java), [`AccountDeletionServiceTests`](../../backend/src/test/java/es/codeurjc/infracture/identity/application/AccountDeletionServiceTests.java) y las pruebas de navegador con Docker real de [`run-stop.spec.ts`](../../frontend/test/execution/run-stop.spec.ts).

## Referencias

- [RFC 9110, sección 9.3.5: `DELETE` y la respuesta `202`](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.3.5).
- [PostgreSQL: claves foráneas y `ON DELETE`](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-FK).
