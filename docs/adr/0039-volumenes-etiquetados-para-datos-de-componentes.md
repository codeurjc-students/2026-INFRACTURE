---
status: accepted
date: 2026-12-28
---

# Volúmenes etiquetados por ejecución para los datos de PostgreSQL y RabbitMQ

## Contexto

El [ADR 0030](0030-contenedores-sin-privilegios.md) prohibía cualquier bloque `volumes` en el manifiesto Compose generado y montaba los directorios de datos de PostgreSQL (`/var/lib/postgresql`) y RabbitMQ (`/var/lib/rabbitmq`) en `tmpfs`, de modo que sus datos desaparecían al detener el contenedor.

La Fase 4 introduce fallos controlados que detienen y vuelven a arrancar componentes dentro de una ejecución en marcha (`US403`, `US404`, `ID406`). Si una base de datos o una cola pierde sus filas y tareas en cola al detenerse, los servicios que dependen de ellas no pueden mostrar una recuperación real. Al mismo tiempo, `Stop`, un fallo o un reinicio del backend deben borrar por completo esos datos para que dos ejecuciones consecutivas empiecen siempre igual, y Redis debe seguir volviendo vacío como una caché en memoria.

## Decisión

- **Almacenamiento tipado por tiempo de vida en `ExecutionPlan`:** `ExecutionPlan.Container.storage` pasa de `List<String>` a `List<Storage>`, donde cada entrada declara una ruta absoluta y un `StorageKind` (`EPHEMERAL` o `PERSISTENT`). El plan sigue hablando en términos propios de Infracture, sin sintaxis de Docker ni Compose ([ADR 0013](0013-motor-de-ejecucion-con-docker-compose.md)). `RunAs` sigue siendo obligatorio cuando `storage` no está vacío.
  - **PostgreSQL:** `/var/lib/postgresql` (`PERSISTENT`) y `/var/run/postgresql` (`EPHEMERAL`, directorio de sockets Unix).
  - **RabbitMQ:** `/var/lib/rabbitmq` (`PERSISTENT`).
  - **Redis y el resto:** lista vacía (`redis:8-alpine` mantiene `--save '' --appendonly no` y no declara ningún `VOLUME` en la imagen).
- **Migración retrocompatible (`V40__type_execution_plan_storage.sql`):** convierte las entradas de texto guardadas en los planes `0.1` en objetos `{ "path": "...", "kind": "EPHEMERAL" }`, conservando con exactitud que las ejecuciones `0.1` guardaban sus datos en memoria.
- **Volúmenes nombrados etiquetados en `ComposeRuntimeEngine.render`:**
  - Las entradas `EPHEMERAL` siguen montándose como `tmpfs` con `uid`, `gid` y `mode=0700`.
  - Las entradas `PERSISTENT` se declaran en el bloque `volumes:` del Compose con nombre determinista `<host>-<índice>` (sin texto del usuario) y las mismas etiquetas del nodo (`io.infracture.instance`, `io.infracture.execution`, `io.infracture.component`), sin ninguna otra clave ni `driver_opts`. Cada servicio los monta únicamente en sintaxis larga (`type: volume`, `source`, `target`). Cuando ningún nodo tiene almacenamiento persistente, las claves `volumes` no se emiten.
  - Siguen estrictamente prohibidos los *bind mounts* del host y cualquier volumen elegido por el usuario.
- **Permisos sin privilegios mediante *copy-up* de Docker:** las imágenes oficiales fijadas (`postgres:18.7-alpine` y `rabbitmq:4-management-alpine`) ya declaran `/var/lib/postgresql` (`70:70`) y `/var/lib/rabbitmq` (`100:101`) como `VOLUME` con esos propietarios. Al crear un volumen nombrado nuevo sobre esa ruta exacta, Docker inicializa su propiedad desde la imagen, por lo que ambos contenedores siguen ejecutándose sin root, con `read_only: true`, `cap_drop: [ALL]` y `no-new-privileges:true`.
- **Limpieza garantizada:** `ComposeRuntimeEngine.down` ya ejecuta `docker compose down -v`, barre `container`, `network` y `volume` filtrando por `io.infracture.instance` e `io.infracture.execution`, y falla la limpieza mientras quede algún volumen. `docker-proxy` ya permite las rutas `/volumes` necesarias (`GET`, `POST /volumes/create` y `DELETE`).

## Motivo y consecuencias

| Alternativa | Por qué no |
| --- | --- |
| Mantener `tmpfs` en PostgreSQL y RabbitMQ | Al parar y arrancar el contenedor, el `tmpfs` se vacía: desaparecen las tablas, filas y colas duraderas, impidiendo observar una recuperación real. |
| Usar *bind mounts* en directorios del host | Expondría rutas del anfitrión, rompería el aislamiento de [ADR 0030](0030-contenedores-sin-privilegios.md) y complicaría la propiedad UID/GID entre macOS, Windows y Linux. |
| Añadir una segunda lista `volumes` en `Container` | Introduce vocabulario de Compose en `ExecutionPlan` y deja `storage` significando implícitamente «solo memoria». Una sola lista tipada sigue el precedente de `MetricSeries.kind` (`V26`). |
| Fijar cuotas `o: size=...` en los volúmenes Docker | El driver `local` solo admite `size=` sobre XFS con `pquota` en Linux y falla en Docker Desktop (macOS/Windows) y ext4. |

Consecuencias aceptadas:

- **Consumo de disco sin tope del motor y menor presión de RAM:** los datos de PostgreSQL y RabbitMQ salen del límite de memoria de `384 MiB` del contenedor y pasan a disco sin cuota impuesta por el driver de Docker. El consumo medido queda acotado por los límites de duración (30 min) y carga (`50 req/s`), y se verifica bajo umbrales medidos (`≤ 150 MiB` por PostgreSQL y `≤ 50 MiB` por RabbitMQ en experimentos normales).
- **Sin `noexec` implícito:** a diferencia de `tmpfs`, los volúmenes Docker no montan `noexec` por defecto; el confinamiento sigue apoyándose en usuario sin privilegios, `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true` y el catálogo cerrado sin código de usuario.
- **Coincidencia exacta de rutas:** toda ruta `PERSISTENT` declarada por un driver debe coincidir con el `VOLUME` de la imagen para no crear volúmenes anónimos sin etiquetas de Infracture.

## Aplicación

Sustituye las dos frases del [ADR 0030](0030-contenedores-sin-privilegios.md) que excluían `volumes` del Compose generado y describían el almacenamiento de datos de PostgreSQL y RabbitMQ como `tmpfs` que desaparece al detener el contenedor.

- Dominio y migración: [`ExecutionPlan`](../../backend/src/main/java/es/codeurjc/infracture/execution/domain/ExecutionPlan.java), [`V40__type_execution_plan_storage.sql`](../../backend/src/main/resources/db/migration/V40__type_execution_plan_storage.sql).
- Drivers y motor: [`PostgresqlDriver`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/PostgresqlDriver.java), [`RabbitmqDriver`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/RabbitmqDriver.java), [`ComposeRuntimeEngine`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ComposeRuntimeEngine.java).
- Pruebas: [`ExecutionPlanTests`](../../backend/src/test/java/es/codeurjc/infracture/execution/domain/ExecutionPlanTests.java), [`ComposeRenderTests`](../../backend/src/test/java/es/codeurjc/infracture/execution/application/ComposeRenderTests.java), [`ExecutionPersistenceIntegrationTests`](../../backend/src/test/java/es/codeurjc/infracture/execution/persistence/ExecutionPersistenceIntegrationTests.java), [`ComposeRuntimeEngineIntegrationTests`](../../backend/src/test/java/es/codeurjc/infracture/execution/application/ComposeRuntimeEngineIntegrationTests.java), [`ExecutionStorageApiSystemTests`](../../backend/src/test/java/es/codeurjc/infracture/execution/api/ExecutionStorageApiSystemTests.java) y [`run-stop.spec.ts`](../../frontend/test/execution/run-stop.spec.ts).
