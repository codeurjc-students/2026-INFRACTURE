---
status: accepted
date: 2026-12-27
---

# Despertar por avisos tras el commit y reposo sin sondeo

## Contexto

Los [ADR 0025](0025-bucle-de-reconciliacion-con-bloqueo-de-fila.md) y [ADR 0034](0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md) arrancaban cuatro tareas `@Scheduled` a cadencia fija cada 2 s o 5 s (`ExecutionReconciler`, `TelemetryCollector`, `DeletionService` y `AccountDeletionService`), más `EvidenceRetentionService` cada 1 h. Ese diseño era sencillo pero tenía dos inconvenientes:

- **Latencia evitable:** pulsar **Run**, **Stop**, **Retry cleanup** o solicitar un borrado esperaba hasta 2 s a la siguiente vuelta programada.
- **Sondeo en reposo:** sin ningún experimento ni borrado pendiente, el backend ejecutaba unas 132 sentencias por minuto sobre PostgreSQL.

La especificación de Fase 4 (US405, US407, ID403 e ID407) exige reaccionar al instante a las acciones guardadas, no consultar la base de datos cada pocos segundos cuando no hay trabajo, mantener la revisión de 2 s mientras un experimento está activo y no perder nunca trabajo si se pierde un aviso.

## Decisión

Se adopta un **modelo híbrido con eventos internos de Spring en `AFTER_COMMIT`** sin nuevos canales `LISTEN/NOTIFY` ni migraciones SQL, manteniendo el estado como única fuente de verdad en PostgreSQL:

1. **Dos bucles despertables (`ReviewLoop`, `SmartLifecycle`) con hilo virtual y `ReentrantLock`/`Condition`:**
   - `ExecutionReconcilerLoop` ejecuta `ExecutionReconciler.reconcile()`, que devuelve el `Duration` hasta la siguiente revisión.
   - `DeletionReviewLoop` (en `project`) ejecuta `DeletionService.completePending()` y a continuación `AccountDeletionService.completePending()` en la misma vuelta (aislando los errores de cada paso para que un fallo en proyectos no bloquee las cuentas), aprovechando la dependencia existente `project → identity` ([ADR 0018](0018-monolito-modular-con-spring-boot.md)).
   - Ambos bucles revisan al arrancar (recuperación tras reinicio), despiertan al instante al recibir un aviso, agrupan múltiples avisos recibidos durante una vuelta en exactamente una vuelta adicional y capturan `Throwable` reintentando tras la pausa activa (2 s).
   - La propiedad `infracture.execution.reconciler.enabled=false` sigue desactivando ambos bucles junto con `@EnableScheduling` en pruebas de sistema.

2. **Dos eventos de intención publicados explícitamente dentro de la transacción y escuchados en `AFTER_COMMIT`:**
   - `ExecutionWorkEvent`: se publica en `ExecutionService.run`, `ExecutionService.stop` (siempre, también en *Retry cleanup* donde no cambian fase ni causa), `ExecutionScenarioControl.requestStop` y `ExecutionAccountControl.stopActiveForAccount`. Nunca se publica desde `ExecutionJournal.recordChanges` para evitar que una vuelta activa se autodespierte.
   - `DeletionWorkEvent` (en `shared`): se publica en toda solicitud de borrado de escenario, proyecto o cuenta y también dentro de la transacción de `Execution::release` (`RELEASED`), para que un borrado pendiente termine sin esperar al siguiente ciclo.
   - Los oyentes usan `@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)` sin `fallbackExecution` y solo llaman a `loop.wake()`, sin consultar la base de datos ni tomar bloqueos de fila.

3. **Cadencia adaptativa y red de seguridad en reposo:**
   - **Con trabajo que puede avanzar:** `2 s` (`infracture.execution.reconcile-interval`, `infracture.deletion.review-interval`).
   - **En reposo o con limpieza agotada esperando acción humana (`cleanupRetryNeeded` / `blockedCleanup`):** `5 min` por defecto (`infracture.execution.idle-review-interval`, `infracture.deletion.idle-review-interval`), reduciendo el reposo a menos de 1 consulta por minuto (~4 consultas cada 5 minutos) y recuperando cualquier aviso perdido de forma automática. Como excepción a la cadencia activa de 2 s, una limpieza agotada descansa a 5 min y despierta al instante al repetir Stop/Retry o al liberar.

4. **`TelemetryCollector` y `EvidenceRetentionService` permanecen en `@Scheduled`:**
   - `TelemetryCollector` mantiene `@Scheduled(fixedRate = 5s)` detrás de una guarda en memoria `volatile boolean sampling` (`RUNNING` sin `stopCause`), actualizada por `ExecutionReconciler` (y reconfirmada en base de datos dentro de `collect()`). Así hace **0 consultas** en reposo, `STARTING` y `STOPPING` sin introducir deriva por el tiempo de `docker stats` (conservando `intervalSeconds = 5`) ni arriesgar minutos de métricas perdidas ante un aviso perdido.
   - `EvidenceRetentionService` no cambia (1 h). `spring.task.scheduling.pool.size` baja de `5` a `2`.

5. **Apagado limpio sin `thread.interrupt()`:**
   - `ReviewLoop.stop()` marca `running = false`, despierta la `Condition` y espera con `join` acotado (`5 s`) **sin interrumpir el hilo virtual**. Interrumpir un hilo virtual en Java 25 cierra sockets de red en curso (`SocketException`) y provocaría que `ComposeRuntimeEngine` registrara un `failureReason` falso (`"was interrupted"`) en un apagado normal en lugar de la recuperación limpia del [ADR 0027](0027-ejecuciones-abiertas-por-un-proceso-anterior.md). Si el hilo anterior sigue ocupado durante un reinicio de contexto, `start()` reactiva la bandera y reutiliza ese mismo trabajador sin solapar dos hilos.

6. **Se mantienen sin cambios:**
   - [ADR 0017](0017-eventos-de-ejecucion-por-sse-con-aviso-de-postgresql.md) (`ExecutionEventSignal` y `LISTEN execution_events`) sigue vigente para los flujos SSE.
   - `ComposeRuntimeEngine` conserva la comprobación de `1 s` para cancelar `up --wait` durante `STARTING`.

## Motivo y consecuencias

| Alternativa | Por qué no |
| --- | --- |
| Reutilizar `NOTIFY execution_events` (V17) para el reconciler | Tiene dos fallos: (1) *Retry cleanup* en `STOPPING` solo pone `cleanupFailures = 0` sin cambiar fase ni causa, así que no inserta ningún evento y el trigger no se dispara; (2) cada escritura normal de logs/estados en `RUNNING` dispararía `NOTIFY` y autodespertaría al reconciler sin pausa. |
| Crear nuevos canales y triggers `LISTEN/NOTIFY` en PostgreSQL | Añade migraciones, triggers en varias tablas, inversión de dependencias entre `execution` y `project`/`identity`, y modo degradado cuando cae `LISTEN`, para una ventaja (multi-réplica) que Infracture Local no puede usar todavía. |
| Pasar `TelemetryCollector` a un tercer `ReviewLoop` | Cambia `fixedRate` por `fixedDelay` (desviando `intervalSeconds = 5` por lo que tarde `docker stats`), arriesga perder hasta 5 min de métricas si falta un aviso y añade otro hilo sin eliminar ninguna consulta adicional frente a la guarda `sampling`. |
| Usar `TaskScheduler` dinámico cancelando y reprogramando | Cancelar y reprogramar desde fuera mientras una vuelta corre permite solapes y acaba exigiendo el mismo candado que `ReviewLoop`. |
| Cero consultas absolutas en reposo sin respaldo periódico | Un aviso perdido en reposo dejaría una ejecución o un borrado colgados hasta otro aviso o un reinicio, incumpliendo ID403. |

### Por qué ADR 0017 sigue usando `NOTIFY` para SSE

Para los flujos SSE existen muchos productores de eventos (reconciler, servicios, borrados), el navegador espera recibir cada fila en orden y la señal se limita al módulo `execution` sin depender de recordar una llamada en cada escritura. Para el motor y los borrados, en cambio, hay ocho puntos explícitos (cuatro para el motor y cuatro para borrados) en el mismo proceso y el aviso solo adelanta la lectura.

### Límite de instancia única y evolución hacia Infracture Cloud

Este diseño **solo es válido con un único proceso de backend** ([ADR 0015](0015-una-ejecucion-por-instancia-en-local.md)).

- **Ni siquiera una réplica en Kubernetes es segura con despliegue gradual (*rolling update*):** mientras conviven el pod nuevo y el viejo, el pod nuevo interrumpiría las ejecuciones del viejo por `processStartedAt` ([ADR 0027](0027-ejecuciones-abiertas-por-un-proceso-anterior.md)). Hasta introducir *leases*, un despliegue de instancia única requiere estrategia `Recreate`.
- **Con varias réplicas (autoescalado en AWS/Kubernetes):** el primer cambio obligatorio es sustituir `processStartedAt` y la ejecución única por *leases* renovables y reparto de ejecuciones (por ejemplo `FOR UPDATE SKIP LOCKED`), no cambiar el transporte del aviso. Al ser el evento de dominio la frontera entre los servicios y `ReviewLoop`, cambiar después el transporte (SQS, EventBridge o `NOTIFY` con consideración de *pinning* en RDS Proxy / PgBouncer) queda acotado a un adaptador pequeño que llama a `wake()`.

## Aplicación

- Bucle y eventos: [`ReviewLoop`](../../backend/src/main/java/es/codeurjc/infracture/shared/ReviewLoop.java), [`DeletionWorkEvent`](../../backend/src/main/java/es/codeurjc/infracture/shared/DeletionWorkEvent.java), [`ExecutionWorkEvent`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ExecutionWorkEvent.java).
- Motor y telemetría: [`ExecutionReconciler`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ExecutionReconciler.java), [`ExecutionReconcilerLoop`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ExecutionReconcilerLoop.java), [`TelemetryCollector`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/TelemetryCollector.java), [`ExecutionService`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ExecutionService.java), [`ExecutionScenarioControl`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ExecutionScenarioControl.java), [`ExecutionAccountControl`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ExecutionAccountControl.java).
- Borrados: [`DeletionService`](../../backend/src/main/java/es/codeurjc/infracture/project/application/DeletionService.java), [`AccountDeletionService`](../../backend/src/main/java/es/codeurjc/infracture/identity/application/AccountDeletionService.java), [`DeletionReviewLoop`](../../backend/src/main/java/es/codeurjc/infracture/project/application/DeletionReviewLoop.java).
- Configuración: `spring.task.scheduling.pool.size=2` en [`application.properties`](../../backend/src/main/resources/application.properties).
- Pruebas: [`ReviewLoopTests`](../../backend/src/test/java/es/codeurjc/infracture/shared/ReviewLoopTests.java), [`DeletionReviewLoopTests`](../../backend/src/test/java/es/codeurjc/infracture/project/application/DeletionReviewLoopTests.java), [`WorkNoticeIntegrationTests`](../../backend/src/test/java/es/codeurjc/infracture/execution/application/WorkNoticeIntegrationTests.java), [`WakeUpApiSystemTests`](../../backend/src/test/java/es/codeurjc/infracture/execution/api/WakeUpApiSystemTests.java) y [`LostNoticeFallbackApiSystemTests`](../../backend/src/test/java/es/codeurjc/infracture/execution/api/LostNoticeFallbackApiSystemTests.java).
