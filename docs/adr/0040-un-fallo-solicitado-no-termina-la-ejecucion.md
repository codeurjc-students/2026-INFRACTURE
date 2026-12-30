---
status: accepted
date: 2026-12-29
---

# Un fallo solicitado no termina la ejecución

## Contexto

En `0.1` cualquier componente que se detenía o pasaba a `UNHEALTHY` durante `RUNNING` terminaba de inmediato la ejecución con causa `FAILURE` (salvo un backend redundante detrás de un Load Balancer mientras otro siguiera sano). La Fase 4 introduce la inyección de fallos controlados (`FaultAction`) para estudiar cómo reacciona una arquitectura y cómo se recupera cuando el fallo termina (`#231`).

Si un fallo provocado por el propietario terminara la ejecución, sería imposible observar sus efectos sobre el resto de componentes ni comprobar la recuperación al volver a arrancarlo. Al mismo tiempo, las caídas inesperadas sin fallo activo deben seguir fallando el experimento como en `0.1`, y una ejecución que no consigue recuperarse tras retirar los fallos no puede quedarse degradada indefinidamente.

## Decisión

- **El fallo solicitado (`FaultAction`) se persiste separado de `ExecutionEvent` y se aplica de forma asíncrona por el reconciler:** cada petición recorre `PENDING` → `ACTIVE` → `REVERTING` → `ENDED`, o `FAILED` si Docker falla al aplicarla o retirarla. `POST /faults` y `POST /faults/{id}/end` solo persisten el cambio bajo el bloqueo de fila de la ejecución y despiertan a `ExecutionReconcilerLoop` (`202 Accepted`), evitando carreras con `watch()` y `down()`.
- **Un único fallo abierto por objetivo:** un índice único parcial en `fault_actions` sobre `(execution_id, target_kind, target_key)` para los estados abiertos (`PENDING`, `ACTIVE`, `REVERTING`) impide solapamientos incluso ante peticiones concurrentes (`409 Conflict`).
- **Mientras haya al menos un fallo aplicado (`ACTIVE` o `REVERTING`), ninguna caída de componente termina la ejecución:** esto incluye tanto el componente objetivo como cualquier otro componente que caiga mientras el fallo está activo. Un fallo todavía `PENDING` no protege la ejecución hasta que Docker confirma que pasó a `ACTIVE`; un fallo `FAILED` al aplicarse nunca cuenta como activo.
- **Margen de recuperación de 60 segundos al terminar el último fallo aplicado:** cuando el último fallo en `ACTIVE`/`REVERTING` pasa a `ENDED` (o a `FAILED` al intentar arrancar el componente), se abre una ventana de recuperación (`executions.recovery_deadline_at`, configurable con `infracture.execution.recovery-window`, por defecto `60s`).
  - Durante esa ventana solo `HEALTHY` (o un backend redundante tolerado de Load Balancer) cuenta como recuperado; `STARTING`, `UNHEALTHY` y `EXITED` mantienen la ventana abierta.
  - La ventana se cierra de inmediato en cuanto todos los componentes vuelven a estar sanos, devolviendo la regla estricta de `0.1` sin esperar a agotar los 60 segundos.
  - Si un nuevo fallo pasa a `ACTIVE` durante la ventana, esta se limpia; un fallo nuevo que fracase al aplicarse (`FAILED`) no borra ni reinicia la ventana existente.
  - Si el instante de observación previo a `status()` alcanza el límite y algún componente sigue sin recuperarse, la ejecución falla nombrando ese componente (priorizando `EXITED`/`UNHEALTHY` sobre `STARTING`).
- **Detener un componente y arrancarlo solo toca ese contenedor:** la parada abrupta usa `docker compose kill <service>` tras verificar que el contenedor existe, y el arranque usa `docker container start <id>` localizado por las etiquetas de ejecución y componente. No se usa `docker compose start` porque arrancaría también toda la cadena `depends_on`, rompiendo fallos simultáneos. Se admite solicitar `STOP` sobre un componente ya caído para permitir recuperarlo después con `Start`.
- **Resultado (`Outcome`) al terminar con fallos abiertos:** `Stop`, `TIME_LIMIT`, `ACCOUNT_DEACTIVATED` e `INTERRUPTION` cierran todos los fallos abiertos como `ENDED` en la misma transacción que `beginStopping()` (dejando `started_at = null` en los que seguían `PENDING`) y limpian `recovery_deadline_at`. `Stop` y `TIME_LIMIT` durante un fallo activo o una ventana de recuperación terminan como `COMPLETED` (se mantiene la jerarquía de causas del [ADR 0026](0026-la-causa-de-parada-mas-grave-decide-el-resultado.md)).
- **Los fallos del motor Docker y de la carga siguen terminando la ejecución:** la tolerancia cubre caídas de componentes del escenario, no errores del motor Docker ni salidas con error del generador de carga `k6` (que tampoco deja de recoger su resumen si termina su duración durante un fallo).

## Motivo y consecuencias

| Alternativa | Por qué no |
| --- | --- |
| Llamar a Docker directamente desde el controlador HTTP | Competiría con `watch()` y `down()` sobre el mismo proyecto Compose y mantendría peticiones HTTP bloqueadas mientras Docker responde. |
| Usar `docker compose start <service>` | Compose arranca y espera también las dependencias `depends_on: service_healthy`; al arrancar una API con su base de datos parada en fallo simultáneo, arrancaría la base de datos dejando su fallo falsamente `ACTIVE`. |
| Dejar abierta la ventana de 60 s aunque todo ya esté sano | Un fallo inesperado ocurrido a los 20 s de recuperarse quedaría oculto durante los 40 s restantes. |
| Tratar `STARTING` como recuperado | Cerraría la ventana en el primer tick tras `docker start`, fallando la ejecución en cuanto fallara una comprobación de salud dentro de los 60 s. |
| Guardar los fallos únicamente en `execution_events` | Los eventos caducan por retención (30 días), mientras que el historial y los futuros resúmenes de recuperación deben sobrevivir a la purga. |

Consecuencias aceptadas:

- Un componente que caiga de forma inesperada mientras otro fallo está activo no fallará la ejecución hasta 60 s después de que termine el último fallo (a menos que el propietario lo recupere).
- Al reiniciar un componente dentro de la misma ejecución, sus contadores Prometheus vuelven a cero; el frontend compensa los descensos acumulados por serie en `run-series.ts` para no perder tráfico ni errores anteriores al reinicio.

## Aplicación

La lógica vive en [`FaultAction`](../../backend/src/main/java/es/codeurjc/infracture/execution/domain/FaultAction.java), [`ExecutionHealthEvaluator`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ExecutionHealthEvaluator.java), [`FaultReconciler`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/FaultReconciler.java), [`ExecutionReconciler`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ExecutionReconciler.java), [`FaultService`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/FaultService.java), [`ComposeRuntimeEngine`](../../backend/src/main/java/es/codeurjc/infracture/execution/application/ComposeRuntimeEngine.java) y la migración `V42__create_fault_actions.sql`.

El modelo formal con fallos y ventana de recuperación se mantiene en [`docs/models/execution-lifecycle/ExecutionFaults.tla`](../models/execution-lifecycle/ExecutionFaults.tla) junto a [`docs/models/execution-lifecycle/Execution.tla`](../models/execution-lifecycle/Execution.tla), con configuraciones de comprobación y contraejemplos verificados con TLC.
