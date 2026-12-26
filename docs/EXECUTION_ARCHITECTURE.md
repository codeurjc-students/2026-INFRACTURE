# Arquitectura de ejecución de Infracture

[Volver al README principal](../README.md)

Este documento explica cómo Infracture convierte un diagrama dibujado en el canvas en un experimento real sobre Docker, y cómo lo observa, lo detiene y lo conserva en el historial. Recorre el camino completo: el catálogo de componentes, las reglas que unen los nodos, la validación, la compilación a Docker, el ciclo de vida de una ejecución y las evidencias que produce.

Está escrito para dos lectores: quien vaya a programar el motor y quien quiera entender el funcionamiento sin leer el código. Los términos siguen el [glosario](../GLOSSARY.md). Las decisiones que fijan este diseño están en los [ADR](adr/) y los criterios de aceptación en la [spec de la Fase 3](PHASE_3_SPEC.md).

> **Estado.** Este documento describe el motor de Infracture 0.1.0, publicado el 23 de diciembre de 2026: catálogo, guardado del grafo, ejecución, observación e historial están implementados. El diseño se aprobó el 30 de octubre de 2026. Los fallos controlados y el análisis de impacto son de la Fase 4 y aún no existen en el código; los define la [spec de la Fase 4](PHASE_4_SPEC.md).

Los diagramas manuscritos se pueden editar en el [tablero de tldraw](https://www.tldraw.com/f/X_Wr0fqaWTqaOOYIWoRFA) o descargar juntos en el [archivo fuente `.tldr`](images/execution-architecture/execution-architecture.tldr). Los diagramas del proxy de Docker ([sección 9.6](#96-acceso-a-docker-desde-el-backend-contenedorizado)) y de resolución dinámica de capacidades ([sección 8.5](#85-resolución-dinámica-de-capacidades-offeredcapabilities)) se exportan desde sus propias páginas HTML ([`18-proxy-de-docker.html`](images/execution-architecture/18-proxy-de-docker.html) y [`19-resolucion-capacidades.html`](images/execution-architecture/19-resolucion-capacidades.html)), y el del ciclo de vida ([sección 10](#10-ciclo-de-vida-de-una-execution)) lo genera un modelo comprobado en TLA+.

## Índice

- [1. La idea en una página](#1-la-idea-en-una-página)
- [2. Vocabulario esencial](#2-vocabulario-esencial)
- [3. Plataforma y experimento](#3-plataforma-y-experimento)
- [4. El catálogo controlado](#4-el-catálogo-controlado)
- [5. Perfiles, puertos y capacidades](#5-perfiles-puertos-y-capacidades)
- [6. El escenario y su guardado](#6-el-escenario-y-su-guardado)
- [7. La carga (Workload)](#7-la-carga-workload)
- [8. La validación](#8-la-validación)
- [9. El motor de ejecución](#9-el-motor-de-ejecución)
- [10. Ciclo de vida de una Execution](#10-ciclo-de-vida-de-una-execution)
- [11. Observación: salud, métricas y eventos](#11-observación-salud-métricas-y-eventos)
- [12. Snapshot e historial](#12-snapshot-e-historial)
- [13. Recorridos de ejemplo](#13-recorridos-de-ejemplo)
- [14. Load Balancer](#14-load-balancer)
- [15. Evolución fuera de la Fase 3](#15-evolución-fuera-de-la-fase-3)
- [16. Mapa al código](#16-mapa-al-código)
- [17. Decisiones y referencias](#17-decisiones-y-referencias)

## 1. La idea en una página

Infracture no ejecuta imágenes ni comandos que elija el usuario. Ofrece un **catálogo cerrado** de piezas cuyo comportamiento conoce: un servicio HTTP, un Worker, PostgreSQL, Redis, RabbitMQ y un Load Balancer. La variedad no sale de permitir código arbitrario. Sale de combinar esas piezas, elegir para cada una un **perfil** de comportamiento, unirlas con **conexiones** y aplicarles una **carga**.

El recorrido completo tiene cinco etapas:

![Del canvas al historial](images/execution-architecture/01-del-canvas-al-historial.png)

1. **Diseñar.** El usuario coloca nodos en el canvas, elige su perfil y sus parámetros, los une con flechas y configura la carga.
2. **Guardar.** El grafo completo se guarda con un número de revisión. Un borrador incompleto también se puede guardar.
3. **Validar.** El backend comprueba que el diseño cumple los contratos del catálogo. Los errores bloquean la ejecución; los avisos no.
4. **Ejecutar.** `Run` congela esa revisión en un snapshot, la traduce a un plan y el motor lo aplica sobre Docker con Docker Compose.
5. **Observar.** El backend espera a que todo esté sano, lanza la carga y recoge métricas y eventos hasta que alguien pulsa `Stop` o se agota el tiempo.

Tres ideas sostienen todo el diseño:

- **El contrato manda.** Cada tipo de nodo tiene un contrato que dice qué se puede configurar, qué necesita y qué ofrece. El canvas, la validación y el motor leen ese mismo contrato.
- **Se ejecuta exactamente lo que se validó.** Una ejecución queda ligada a una revisión concreta y a una copia inmutable de ella.
- **Nada queda abandonado.** Cada recurso de Docker lleva etiquetas de Infracture, y cualquier forma de terminar acaba retirándolos todos.

## 2. Vocabulario esencial

| Término | Qué es | Ejemplo |
| --- | --- | --- |
| `ComponentType` | Familia de comportamiento que Infracture sabe ejecutar. | HTTP Service, Redis. |
| `Template contract` | Definición que el backend conoce para un tipo: perfiles, parámetros, puertos y capacidades. | Contrato del HTTP Service. |
| Perfil | Forma concreta de comportarse que ofrece un tipo. | `CACHE_ASIDE`. |
| Puerto | Hueco de salida con nombre de un perfil, que pide una capacidad. | `cache` pide `KEY_VALUE`. |
| Capacidad | Lo que un perfil ofrece a quien se conecta a él. | Redis ofrece `KEY_VALUE`. |
| `ComponentTemplate` | Ficha del catálogo de cada tipo: nombre y configuración inicial. El administrador la renombra y la activa o desactiva. | «HTTP Service». |
| `Component` | Nodo concreto del canvas, creado a partir de una ficha. | `orders-api`. |
| `Connection` | Flecha que sale de un puerto de un nodo hacia otro nodo. Significa «depende de». | `orders-api.cache → cache`. |
| `Workload` | Carga del escenario: objetivo, perfil de carga, parámetros y semilla. | `REPEATED_READ` a 10 peticiones/s. |
| `Scenario revision` | Número que identifica el estado exacto guardado de un escenario. | Revisión 8. |
| `ValidationIssue` | Problema que encuentra la validación, con severidad y objetivo. | ERROR en el puerto `cache`. |
| `Execution` | Experimento lanzado desde una revisión. | Ejecución del 30 de octubre. |
| `Execution snapshot` | Copia inmutable de lo que se ejecutó. | Revisión 8, imágenes y plan. |
| `ExecutionPlan` | Traducción del snapshot a los servicios que se ejecutan, en términos de Infracture. Solo el motor la pasa a Compose. | Nodos por clave, imagen, salud, límites y carga. |
| `ExecutedComponent` | Identidad histórica de un nodo dentro de una ejecución. | `orders-api` en la ejecución 12. |

## 3. Plataforma y experimento

Hay que distinguir dos mundos que conviven en la misma máquina:

- **La plataforma** es Infracture: está siempre encendida y guarda los datos de los usuarios.
- **El experimento** es temporal: nace con `Run` y desaparece con `Stop`.

![Plataforma y experimento](images/execution-architecture/02-plataforma-y-experimento.png)

- **Dos PostgreSQL distintos.** El de la plataforma guarda usuarios, proyectos, escenarios y ejecuciones. El PostgreSQL que el usuario arrastra al canvas es otro contenedor, creado solo para el experimento. Comparten tecnología, pero no comparten datos, credenciales, red ni ciclo de vida.
- **Docker de la máquina con proxy.** El backend no monta el socket de Docker. Solo lo monta `docker-proxy`, un HAProxy con una lista cerrada de las llamadas que el motor necesita (contenedores, redes, volúmenes, imágenes) que rechaza las demás. Los contenedores del experimento nunca tienen acceso a Docker ([ADR 0013](adr/0013-motor-de-ejecucion-con-docker-compose.md)).
- **Un proyecto Compose por ejecución.** Cada `Execution` vive en su propio proyecto Compose (por ejemplo `infracture-exec-12`), con su red aislada y sus etiquetas. Así se distingue de la plataforma y de cualquier otro contenedor del usuario.

Durante una ejecución trabajan dos planos:

| Plano | Quién | Qué hace |
| --- | --- | --- |
| Control | Backend de Infracture | Crea y retira recursos, espera la salud, recoge métricas y eventos, informa al navegador. |
| Datos | Contenedores del experimento | Se envían peticiones y mensajes entre ellos: carga → servicio → caché, base de datos o cola. |

El backend organiza y observa el experimento, pero no ejecuta su lógica de negocio ni envía cada petición de la carga.

## 4. El catálogo controlado

### 4.1 Tres niveles: tipo, contrato y ficha

![Tipo, contrato y ficha](images/execution-architecture/03-tipo-contrato-y-ficha.png)

| Nivel | Quién lo cambia | Cómo cambia | Dónde vive |
| --- | --- | --- | --- |
| `ComponentType` | Desarrollo | Con código y una release. | Enum de Java y `CHECK` de las tablas editables (`components`, `component_template`). El historial (`executed_components`) no lo restringe desde V21. |
| `Template contract` | Desarrollo | Con código, una release y, si es incompatible, una migración. | Código del backend (`ContractCatalog`). |
| `ComponentTemplate` | Administrador | Desde el panel, solo el nombre y si está activa. La configuración inicial cambia con una migración. | Tabla `component_template`. |
| `Component` | Usuario | Desde el canvas, dentro de lo que permite el contrato. | Tabla `components`. |

- **El contrato es código, no datos.** El administrador no puede crear fichas, perfiles, imágenes ni comandos. Así Infracture sabe siempre cómo validar, arrancar y medir cada nodo ([ADR 0003](adr/0003-catalogo-controlado-con-contratos-versionados.md)).
- **Una ficha por tipo.** El catálogo tiene seis fichas fijas. Las variantes de fichas y los iconos propios se descartaron, aunque el diagrama aún muestra `icon` y varias fichas por tipo.
- **La configuración inicial es de la ficha.** Un nodo nuevo copia la configuración de su ficha. Si después cambia la ficha, los nodos ya creados no cambian.
- **Los parámetros son enteros.** Todos los parámetros del catálogo son números enteros con mínimo y máximo. Un decimal se rechaza al guardar.
- **Siempre hay un perfil.** Los tipos sin variantes (PostgreSQL, Redis y RabbitMQ) tienen un único perfil `DEFAULT`, y el Worker tiene `CONSUMER`. Así todos los nodos se tratan igual.
- **El catálogo se inyecta.** `ContractCatalog` es un bean de Spring que reciben los servicios y el validador. Las entidades no lo consultan por su cuenta, y en las pruebas se puede sustituir por un catálogo pequeño.

### 4.2 Una sola versión ejecutable

El backend solo conoce **la versión actual** de cada contrato ([ADR 0010](adr/0010-una-sola-version-ejecutable-del-contrato.md)). Cuando un cambio del contrato deja de admitir algo que ya está guardado, se publica junto con una migración de Flyway que actualiza los nodos y las fichas guardados.

El siguiente ejemplo es inventado: el contrato real del HTTP Service conserva `responseDelayMs`, de 0 a 5000. Si una versión nueva lo renombrara a `latencyMs` y bajara su máximo a 2000, ocurriría esto:

![Migración de contratos](images/execution-architecture/04-migracion-de-contratos.png)

- **Lo convertible se convierte.** El valor 500 cabe en el nuevo rango y pasa a `latencyMs`.
- **Lo que no se puede convertir se marca.** El valor 3000 se conserva, pero la validación devuelve un error que bloquea `Run` hasta que el usuario elija un valor válido. No se pierde nada sin aviso.
- **El historial no cambia.** El snapshot de una ejecución pasada sigue diciendo «versión 1, `responseDelayMs` = 3000», porque eso es lo que se ejecutó.
- **La imagen no cuenta como versión.** Corregir un error de la imagen de demostración no crea una versión nueva. La imagen y su digest van con la release de Infracture y quedan anotados en cada snapshot.

## 5. Perfiles, puertos y capacidades

### 5.1 Cómo encaja una conexión

Cada perfil declara dos cosas:

- **Sus puertos.** Huecos de salida con nombre. Cada puerto pide una capacidad y admite un número mínimo y máximo de conexiones.
- **Sus capacidades.** Lo que ofrece a quien se conecte a él.

Una conexión es válida cuando el nodo de destino ofrece la capacidad que pide el puerto de origen ([ADR 0011](adr/0011-puertos-con-nombre-que-piden-capacidades.md)).

![Puertos y capacidades](images/execution-architecture/05-puertos-y-capacidades.png)

Es como un portátil: cada puerto tiene nombre y forma, y acepta cualquier aparato que hable ese protocolo, sea de la marca que sea. Gracias a eso, el Load Balancer encaja en cualquier puerto que pida `HTTP` sin tocar las reglas del HTTP Service.

### 5.2 Capacidades del catálogo

| Capacidad | Significado | La ofrecen |
| --- | --- | --- |
| `HTTP` | Acepta peticiones HTTP. | Todos los perfiles del HTTP Service y el Load Balancer. |
| `RESOURCE_READ` | Permite leer recursos (`GET /items/{id}`). | `DATABASE_CRUD`, `CACHE_ASIDE`, y cualquier `DOWNSTREAM_HTTP` o `LOAD_BALANCER` cuyos destinos la ofrezcan todos. |
| `RESOURCE_WRITE` | Permite crear y modificar recursos (`POST`, `PUT`). | `DATABASE_CRUD`, `CACHE_ASIDE`, y cualquier `DOWNSTREAM_HTTP` o `LOAD_BALANCER` cuyos destinos la ofrezcan todos. |
| `TASK_CREATE` | Permite crear tareas asíncronas (`POST /tasks`). | `QUEUE_PRODUCER`, y cualquier `DOWNSTREAM_HTTP` o `LOAD_BALANCER` cuyos destinos la ofrezcan todos. |
| `SQL_DATABASE` | Base de datos relacional. | PostgreSQL. |
| `KEY_VALUE` | Almacén clave-valor. | Redis. |
| `MESSAGE_BROKER` | Cola de mensajes. | RabbitMQ. |

### 5.3 Matriz completa de contratos de los seis tipos (#107)

Todo parámetro del catálogo tiene nombre, etiqueta visible, unidad opcional, descripción breve de su efecto, rango entero cerrado `[min, max]` y valor por defecto explícito (`ParameterContract`), publicados por `GET /api/v1/component-templates` y `GET /api/v1/component-contracts`. Un parámetro solo existe si cambia el comportamiento real de la imagen, se refleja en una evidencia observable y sirve para un experimento reproducible. Ningún contrato admite texto libre, comandos, imágenes, puertos ni secretos.

**HTTP Service (contrato v2, migración V31).** Una única imagen de demostración (`infracture/demo-app`) cuyo comportamiento cambia según `APP_MODE`. Todos sus perfiles comparten cuatro parámetros de control HTTP (`responseDelayMs` 0–5000 ms [0], `responseJitterMs` 0–5000 ms [0], `maxConcurrentRequests` 1–20 [20, acotado al máximo de 20 VUs de k6] y `errorRatePercent` 0–100 % [0, tasa determinista mediante acumulador de Bresenham]), aplicados solo a `/`, `/items`, `/items/**` y `/tasks` (nunca a `/health` ni `/metrics`):

| Perfil | Comportamiento y parámetros extra | Puertos (capacidad · cardinalidad) | Ofrece | Evidencias (`/metrics`) |
| --- | --- | --- | --- | --- |
| `STATELESS` | Responde sin consultar nada. Sin parámetros extra. | Ninguno. | `HTTP` | `requests`, `errors`, `requests_rejected` |
| `DATABASE_CRUD` | Lee, crea y actualiza recursos sobre los 1.000 ítems iniciales de PostgreSQL (`INITIAL_ITEMS=1000`, pool Hikari de 22 conexiones para proteger `/health` bajo 20 VUs). | `database` (`SQL_DATABASE` · 1) | `HTTP`, `RESOURCE_READ`, `RESOURCE_WRITE` | `requests`, `errors`, `requests_rejected`, `database_queries` |
| `CACHE_ASIDE` | Lee primero de Redis y, si falla, consulta PostgreSQL y rellena con `cacheTtlSeconds` (1–600 s [60], acotado a la duración máxima del `Workload`). Al modificar, invalida antes y después de PostgreSQL. | `cache` (`KEY_VALUE` · 1), `database` (`SQL_DATABASE` · 1) | `HTTP`, `RESOURCE_READ`, `RESOURCE_WRITE` | `requests`, `errors`, `requests_rejected`, `cache_hits`, `cache_misses`, `cache_errors`, `database_queries` |
| `QUEUE_PRODUCER` | Convierte cada petición `POST /tasks` en una tarea persistente confirmada y responde `202 Accepted`. | `queue` (`MESSAGE_BROKER` · 1), etiqueta «Publica en» | `HTTP`, `TASK_CREATE` | `requests`, `errors`, `requests_rejected`, `tasks_published`, `tasks_publish_failed` |
| `DOWNSTREAM_HTTP` | Llama a otro servicio HTTP con `downstreamTimeoutMs` (100–9000 ms [3000], siempre por debajo del timeout de 10 s de k6): compone `GET /` y reenvía una lista blanca fija de rutas (`GET /items/{id}`, `POST /items`, `PUT /items/{id}`, `POST /tasks`, cuerpo <= 16 KiB). | `downstream` (`HTTP` · 1, `forwardsCapabilities=true`) | `HTTP` + capacidades del destino | `requests`, `errors`, `requests_rejected`, `downstream_calls`, `downstream_failures`, `downstream_timeouts` |

**Worker (contrato v3, migraciones V27 y V31).**

| Perfil | Comportamiento y parámetros | Puertos | Ofrece | Evidencias (`/metrics`) |
| --- | --- | --- | --- | --- |
| `CONSUMER` | Consume tareas de `infracture.tasks` con `prefetch=1`, `concurrency` consumidores paralelos (1–20 [1]), duración simulada `processingMs` (0–5000 ms [100]), fallo determinista independiente por intento mediante hash de `(taskId, attempt)` contra `failurePercent` (0–100 % [0]; p. ej. ~12,5 % agotadas con 50 % y 3 intentos), persistencia opcional idempotente en PostgreSQL (pool `concurrency + 1`, propagando `queryDelayMs` vía `RESULT_QUERY_DELAY_MS` con `socketTimeout = ceil(queryDelayMs/1000) + 1 s`) o Redis antes del ACK manual, y reintentos acotados con `x-attempt` hasta `maxAttempts` (1–5 [3]) enrutando agotadas a `infracture.tasks.failed` tras confirmación del broker. Apagado ordenado acotado (4 s de espera + 10 s de respaldo Docker); entrega *at-least-once*. | `queue` (`MESSAGE_BROKER` · 1), etiqueta «Consume de»; `result` (`SQL_DATABASE` o `KEY_VALUE` · 0..1) | Nada | `tasks_completed`, `tasks_retried`, `tasks_failed`, `processing_time_avg_ms`; con `result`: `results_written`, `results_write_failed` |

**Dependencias y balanceo.**

| Tipo (versión) | Perfil | Parámetros `[min–max]` (`default`) | Puertos | Ofrece | Evidencias / Notas |
| --- | --- | --- | --- | --- | --- |
| PostgreSQL (`v2`) | `DEFAULT` | `queryDelayMs` `0–1000 ms` (`0`) | Ninguno | `SQL_DATABASE` | Semilla determinista de 1.000 ítems (`PostgresqlDefinition.INITIAL_ITEMS`). `queryDelayMs` se aplica como `pg_sleep` dentro de la misma transacción/conexión de cada consulta (sin doble conteo en `database_queries`). |
| Redis (`v1`) | `DEFAULT` | Ninguno | Ninguno | `KEY_VALUE` | Sin persistencia (`--save '' --appendonly no`); límite `64mb` con `volatile-lru` y contraseña HMAC. Evidencias en el cliente que lo usa. |
| RabbitMQ (`v1`) | `DEFAULT` | Ninguno | Ninguno | `MESSAGE_BROKER` | Imagen `rabbitmq:4-management-alpine` por digest, usuario `100:101`, `/var/lib/rabbitmq` en `tmpfs`, marca de agua `288MiB`, credenciales HMAC y Prometheus en `:15692/metrics` (`messages_ready`, `messages_unacked`, `messages_published`, `messages_delivered`). |
| Load Balancer (`v1`) | `ROUND_ROBIN`, `LEAST_CONNECTIONS` | `healthCheckIntervalMs` `500–30000 ms` (`2000`), `unhealthyThreshold` `1–10` (`2`), `healthyThreshold` `1–10` (`2`) | `backends` (`HTTP` · 1..10, `forwardsCapabilities=true`) | `HTTP` + intersección de backends | HAProxy generado sin texto libre; avisa `SINGLE_BACKEND` (`WARNING`) con 1 backend. Prometheus en `:8404/metrics` (`requests`, `active_backends`, `backend:<uuid>:requests`, `backend:<uuid>:up`). |

Los fallos inyectados en caliente no se declaran todavía porque pertenecen a la evolución fuera de la Fase 3 ([sección 15](#15-evolución-fuera-de-la-fase-3)).

### 5.4 Qué significa una flecha

Una flecha `A → B` significa siempre **«A depende de B»**: A necesita a B para hacer su trabajo. Esa dirección no siempre coincide con el recorrido de los datos. En mensajería, por ejemplo, ambas flechas apuntan a RabbitMQ:

![Dependencias y mensajes](images/execution-architecture/06-dependencias-y-mensajes.png)

Por eso cada puerto tiene una etiqueta visible, como «Publica en» o «Consume de», que evita la ambigüedad.

### 5.5 El grafo no puede tener ciclos

El grafo de dependencias completo debe ser **acíclico**. Si A depende de B y B depende de A, ninguno de los dos puede arrancar primero. Esta regla cubre las autollamadas, los ciclos HTTP y los ciclos indirectos que aparecerían con un Load Balancer.

El orden topológico del grafo es además el **orden de arranque**: primero arrancan los nodos sin dependencias y después los que dependen de ellos.

![Orden de arranque](images/execution-architecture/07-orden-de-arranque.png)

### 5.6 Cuotas y límites medidos (#107)

Los límites de contenedores y la cuota ejecutable por escenario no son arbitrarios: se han medido sobre escenarios reales con los seis tipos y carga máxima en el equipo de referencia (**macOS arm64**, Docker Desktop `29.10.1`, 12 vCPU, 12 GiB asignados a Docker), ejecutando cuatro campañas desechables (línea base de 6 tipos + tres peores casos con `docker stats --no-stream` cada segundo y comprobación de `OOMKilled` y salud):

| Escenario medido | Arranque (`up --wait`) | Resultado de carga | Consumo medido (picos) | Salud / OOM |
| --- | --- | --- | --- | --- |
| **Línea base (6 tipos + doble carga 50 req/s)** | 26 s | `WEIGHTED_CRUD` + `TASK_PRODUCER`, 0 errores, 0 descartadas | `HTTP CACHE_ASIDE` 275,8 MiB / 16,5 % CPU / 33 PIDs; `RabbitMQ` 201,9 MiB / 43,7 % CPU / 87 PIDs; `Worker` 161,7 MiB / 34 PIDs; `PostgreSQL` 149,5 MiB / 17 PIDs; `Redis` 35,3 MiB / 6 PIDs; `LB` 28,6 MiB / 1 PID; `k6` 66,4 MiB / 8 PIDs | 100 % `healthy`, 0 OOM |
| **Peor caso A (`queryDelayMs=1000` + 20 VUs, `datasetSize=1000`)** | 22 s | `REPEATED_READ`: 381 req, 0 fallos, 20 iteraciones descartadas por saturación (esperado), media `1012,5 ms`, p95 `1015,8 ms` | `HTTP` 244,9 MiB / 23,6 % CPU / 27 PIDs; `PostgreSQL` 119,5 MiB / 10,4 % CPU / 30 PIDs; `k6` 66,8 MiB / 8 PIDs; suma picos `431,2 MiB` | 100 % `healthy` (el pool Hikari de 22 evita inanición de `/health`), 0 OOM |
| **Peor caso B (`Worker concurrency=20`, `failurePercent=50`, `maxAttempts=3` + PG)** | 17 s | `TASK_PRODUCER`: 200 tareas, 0 fallos, 0 descartadas | `Worker` 168,5 MiB / 39,8 % CPU / 55 PIDs; `HTTP` 145,5 MiB / 29 PIDs; `RabbitMQ` 108,5 MiB / 42,8 % CPU / 45 PIDs; `PostgreSQL` 85,2 MiB / 14 PIDs; `k6` 19,5 MiB / 8 PIDs; suma picos `527,2 MiB` | 100 % `healthy`, 0 OOM |
| **Peor caso C (12 componentes, 6 tipos, límites por tipo + `WEIGHTED_CRUD` 50 req/s / 20 VUs vía `LB → DOWNSTREAM_HTTP → CACHE_ASIDE`)** | 34 s | 1.000 req (570 `read`, 207 `create`, 223 `update`), **0 fallos**, **0 descartadas**, media `28,81 ms`, p95 `28,77 ms` (la media queda por encima del p95 por unas pocas peticiones lentas) | `HTTP CACHE_ASIDE` 201,5 MiB / 40,3 % CPU / 33 PIDs; `Worker Redis` 174,9 MiB / 38 PIDs; `RabbitMQ` 173,7 MiB / 44,6 % CPU / 87 PIDs; `HTTP GW` 159,2 MiB / 28 PIDs; `PostgreSQL` 104,0 MiB / 22 PIDs; `Redis` 63,6 MiB / 6 PIDs; `LB` 9,5 MiB / 1 PID; `k6` 21,4 MiB / 8 PIDs; suma picos **1.696,3 MiB** (~1,66 GiB) | 12/12 `healthy`, 0 OOM |

A partir de estas mediciones se fijan dos cuotas coherentes:

- **Límites por tipo de contenedor (`ComponentDriver.limits()` y `PlanCompiler`):**
  - `HTTP_SERVICE`, `WORKER`, `POSTGRESQL` y `RABBITMQ`: **0,5 CPU, 384 MiB RAM, 200 PIDs** (margen ≥ 1,4× sobre picos de memoria y ≥ 2,3× sobre PIDs).
  - `REDIS` y `LOAD_BALANCER`: **0,25 CPU, 128 MiB RAM, 64 PIDs** (margen ≥ 2× sobre memoria con Redis a `64mb` y ≥ 10× sobre PIDs).
  - `Workload` (k6): **0,5 CPU, 256 MiB RAM, 100 PIDs** (margen ≥ 3,8× sobre pico medido de 66,8 MiB).
- **Cuota de escenario ejecutable (`infracture.execution.max-components`, por defecto `12`):**
  - El guardado estructural sigue permitiendo borradores de hasta **50 componentes** y **200 conexiones** (`Scenario.MAX_COMPONENTS` / `MAX_CONNECTIONS`) para no perder diseños grandes al editar.
  - Si un escenario supera `12` componentes, `ScenarioValidator` emite `SCENARIO_COMPONENT_LIMIT_EXCEEDED` (`ERROR`, `Target(SCENARIO, null)`), bloqueando `Run` (`422`) sin crear contenedores.
  - Con 12 componentes en el peor caso (todos pesados + k6), el techo teórico es `12 × 384 + 256 = 4.864 MiB` (~4,75 GiB) y el pico real medido en un escenario completo de 6 tipos es **1,66 GiB**, dejando margen holgado en un portátil de 8 GiB junto a la plataforma (`PostgreSQL`, `RustFS`, backend y frontend).
  - Volumen acotado de evidencias con el plazo por defecto de 30 minutos (`max-duration` es configurable y escala estas cifras): una muestra por nodo cada 5 s, es decir, como máximo `12 × 360 = 4.320` filas de métricas. Cada fila lleva CPU, memoria y los contadores que declara el nodo (un Load Balancer añade series por backend). Se guardan además como máximo `12 × 1.000 = 12.000` líneas de log.
  - Las respuestas reales de los nodos se sondean en paralelo por capas de dependencias, primero los destinos y después quienes los llaman, para que la sonda de un gateway no compita con la de su destino cuando `maxConcurrentRequests` es bajo.
  - **Límite conocido:** PostgreSQL mantiene su `max_connections` por defecto (100). Cada HTTP Service abre hasta 22 conexiones y cada Worker con `result` hasta `concurrency + 1`, así que varios clientes intensivos sobre la misma base dentro de la cuota de 12 (por ejemplo, 5 Workers con `concurrency=20` y `queryDelayMs=1000`) pueden agotar las conexiones y fallar escrituras. No se ha medido ese caso con varios clientes; las mediciones cubren un cliente por base.

## 6. El escenario y su guardado

El `Scenario` es el grafo editable: sus nodos, sus conexiones y su `Workload`. Se guarda **entero** en cada guardado. El ADR 0009, que llega con #79, recoge esta decisión.

![Guardado del grafo](images/execution-architecture/08-guardado-del-grafo.png)

- **Revisión esperada.** El cliente envía la revisión de la que partió. Si otra pestaña guardó antes, el servidor responde `409` y no sobrescribe nada.
- **Claves estables.** Cada nodo tiene un `componentKey` (UUID) que genera el navegador. Las conexiones y el `Workload` apuntan a esas claves, que se conservan entre guardados.
- **Borrador permitido.** Un escenario vacío o incompleto se puede guardar. Solo se rechaza lo que rompería la coherencia del grafo (sección 8).
- **Borrar un nodo** elimina sus conexiones en la misma operación. Si el nodo era el objetivo del `Workload`, el `Workload` se conserva sin objetivo y aparece un error.

## 7. La carga (Workload)

La carga no es un nodo del canvas: es un **ajuste del escenario** ([ADR 0012](adr/0012-la-carga-es-un-workload-del-escenario.md)). En el canvas se dibuja como una flecha de tráfico que entra en su objetivo.

![Carga reproducible](images/execution-architecture/09-carga-reproducible.png)

### 7.1 Qué contiene

| Campo | Qué es |
| --- | --- |
| Objetivo | Clave del `Component` que recibe la carga. Debe ofrecer la capacidad que pide el perfil. |
| Perfil de carga | Uno de los cuatro de la tabla siguiente. |
| Parámetros | Enteros acotados: peticiones por segundo, usuarios virtuales concurrentes, duración, tamaño del conjunto de datos, pesos… |
| Semilla | Número que hace reproducible la secuencia de decisiones aleatorias. |

Hay como máximo un `Workload` por escenario. Se guarda en la tabla `scenario_workload`, en el mismo guardado y con la misma revisión que el grafo, y entra en el snapshot.

### 7.2 Perfiles de carga

| Perfil | Qué hace | Pide al objetivo |
| --- | --- | --- |
| `CONSTANT_HTTP` | Repite una petición a frecuencia constante. | `HTTP` |
| `REPEATED_READ` | Lee una y otra vez un conjunto pequeño de recursos. Sirve para calentar una caché y ver aciertos y fallos. | `RESOURCE_READ` |
| `WEIGHTED_CRUD` | Mezcla lecturas, creaciones y actualizaciones con pesos, por ejemplo 80 % `GET`, 10 % `POST` y 10 % `PUT`. Admite secuencias con estado: crear, leer el recurso creado y modificarlo. | `RESOURCE_READ`, `RESOURCE_WRITE` |
| `TASK_PRODUCER` | Crea tareas continuamente con `POST /tasks`. | `TASK_CREATE` |

`TASK_PRODUCER` solo encaja con `QUEUE_PRODUCER`, porque es el único perfil que ofrece `TASK_CREATE`. El generador no sabe si su objetivo usa Redis, PostgreSQL o RabbitMQ: solo ve su API HTTP.

### 7.3 Cómo se genera

La carga la produce **Grafana k6** dentro de una imagen controlada por Infracture, [`load-generator/`](../load-generator). Esa imagen trae **un script fijo por perfil**, y su `run.sh` elige el script según `WORKLOAD_PROFILE`. El backend no genera código: solo pasa la dirección del objetivo y números por variables de entorno. Así queda el servicio de k6 en el plan de un `CONSTANT_HTTP`:

```text
WORKLOAD_PROFILE=CONSTANT_HTTP
TARGET_URL=http://c-3f0c8a1e-…:8080/
DURATION_SECONDS=60
REQUESTS_PER_SECOND=5
VIRTUAL_USERS=2
RANDOM_SEED=7
```

`CONSTANT_HTTP` usa el executor `constant-arrival-rate` de k6: empieza `REQUESTS_PER_SECOND` peticiones `GET` por segundo, con como mucho `VIRTUAL_USERS` en vuelo a la vez. Si no bastan, k6 no empieza las que faltan y las cuenta en `dropped_iterations`, que es evidencia de saturación. k6 no tiene opción de semilla, así que los scripts que eligen datos usan una propia en `load-generator/scripts/lib/selection.js`; en `CONSTANT_HTTP` la petición es siempre la misma. Los límites de cada número y lo que fija Infracture están en el [ADR 0016](adr/0016-limites-de-la-carga-constant-http.md).

`REPEATED_READ` (contrato v2) exige un destino que ofrezca `HTTP` y `RESOURCE_READ` y añade el parámetro `datasetSize` (`1` a `1000`, acotado por los 1.000 ítems iniciales de `PostgresqlDefinition.INITIAL_ITEMS` inyectados como `INITIAL_ITEMS=1000` en `demo-app`). `WEIGHTED_CRUD` (contrato v2) comparte el mismo techo `1..1000` en `datasetSize`. En cada iteración *i* del test (`exec.scenario.iterationInTest`), `REPEATED_READ` calcula el identificador en `1..datasetSize` mediante un generador `mulberry32` con mezcla asimétrica de `(seed, i)` y lanza `GET /items/{id}` (solo HTTP `200` cuenta como éxito). Las iteraciones descartadas no consumen índice, de modo que dos ejecuciones con la misma semilla reproducen la secuencia de identificadores elegidos aunque el número total de peticiones varíe con la saturación.

k6 agrega los resultados; Spring no envía las peticiones una a una. Al terminar, el script imprime una sola línea con el resumen y el backend la guarda en el snapshot de la ejecución (tabla `executed_workloads`):

```text
INFRACTURE_SUMMARY {"requests":42,"failedRequests":0,"droppedIterations":0,"averageLatencyMs":28.4,"p95LatencyMs":32.7}
```

Lo que k6 no midió queda vacío, nunca como 0. Si k6 nunca arrancó o no se pudo parar, no se guarda ningún resumen.

- **Sin carga se puede ejecutar.** Un escenario sin `Workload` muestra la advertencia «no habrá tráfico» y deja ejecutar, por ejemplo para observar solo el arranque y el consumo.
- **La carga arranca la última.** Solo empieza cuando todos los servicios están sanos, para que los resultados se puedan interpretar.
- **Que la carga termine no termina el experimento.** Cuando k6 cumple su duración, el backend guarda su resumen y el experimento sigue hasta `Stop` o el tiempo máximo, para observar el sistema después de la carga. Si k6 sale con un error, la ejecución falla.
- **Estado de 0.1.0.** Existen los cuatro perfiles de carga (`CONSTANT_HTTP` #87, `REPEATED_READ` #98, `WEIGHTED_CRUD` #99 y `TASK_PRODUCER` #102), con las librerías compartidas de selección determinista por semilla, mezcla CRUD con estado acotado y generación secuencial de tareas (`load-generator/scripts/lib/`), versión de contrato en `executed_workloads` y desglose por operación en `operation_summaries`. `TASK_PRODUCER` exige `HTTP` y `TASK_CREATE` (solo `QUEUE_PRODUCER`), envía `POST /tasks` con `{"sequence": n}` y solo cuenta HTTP `202` como tarea publicada.

## 8. La validación

### 8.1 Dos niveles

| Nivel | Cuándo | Qué comprueba | Resultado |
| --- | --- | --- | --- |
| **Estructural** | Al guardar | Que el grafo sea coherente: claves válidas y únicas, referencias dentro del escenario, fichas existentes y habilitadas para nodos nuevos, tipos y nombres conocidos, parámetros enteros. | `400 Bad Request`. No se guarda nada. |
| **De contrato** | Al guardar, al pulsar `Run` y al reservar la ejecución | Que el diseño se pueda ejecutar: perfil reconocido, parámetros dentro de límites, puertos obligatorios conectados, cardinalidades, capacidades compatibles, grafo acíclico, objetivo y perfil de la carga, cuotas de la instancia. | Lista de `ValidationIssue`. El borrador se guarda igualmente. |

La separación permite guardar un trabajo a medias sin perder nada, y a la vez impedir que se ejecute algo incorrecto. El backend repite la validación al reservar la ejecución, así que un cliente manipulado no puede saltársela.

### 8.2 Errores y advertencias

- **ERROR.** Impide construir un plan ejecutable y bloquea `Run`. Por ejemplo, `CACHE_ASIDE` sin Redis, un ciclo de dependencias o superar la cuota de componentes ejecutables (`SCENARIO_COMPONENT_LIMIT_EXCEEDED`).
- **WARNING.** Deja ejecutar, pero avisa de un efecto probable. Por ejemplo, un escenario sin `Workload`, un RabbitMQ sin consumidores (`NO_CONSUMER`) o un puerto de balanceo con un solo destino (`SINGLE_BACKEND`).

### 8.3 Forma de una incidencia

```json
{
  "severity": "ERROR",
  "code": "MISSING_CONNECTION",
  "message": "El puerto cache de orders-api necesita una conexión a algo que ofrezca KEY_VALUE.",
  "target": { "kind": "COMPONENT", "key": "6f1c…" },
  "field": "cache"
}
```

| Campo | Para qué sirve |
| --- | --- |
| `severity` | `ERROR` o `WARNING`. |
| `code` | Identificador estable para la interfaz y las pruebas, por ejemplo `MISSING_CONNECTION`, `CAPABILITY_MISMATCH`, `DEPENDENCY_CYCLE`, `PARAMETER_OUT_OF_RANGE` o `WORKLOAD_WITHOUT_TARGET`. |
| `message` | Texto para el usuario. |
| `target` | Qué está mal: un `COMPONENT`, una `CONNECTION`, el `WORKLOAD` o el `SCENARIO`, con su clave. |
| `field` | Opcional: el parámetro o puerto concreto. Permite al canvas marcar justo ese campo. |

### 8.4 Validez estática no es salud

Que un diseño sea válido significa que **se puede intentar** ejecutarlo. No garantiza que todos los procesos arranquen: una imagen puede no descargarse o un servicio puede no responder. Esa comprobación dinámica la hacen las comprobaciones de salud del motor ([sección 9.4](#94-arranque-ordenado-por-salud)).

### 8.5 Resolución dinámica de capacidades (`offeredCapabilities`)

Para la mayoría de los tipos, las capacidades que ofrece un nodo son estáticas y salen directamente de su `ProfileContract`. En cambio, los puertos marcados con `forwardsCapabilities = true` —hoy `LOAD_BALANCER.backends` (#144) y `HTTP_SERVICE.DOWNSTREAM_HTTP.downstream` (#107)— reenvían tráfico HTTP hacia sus destinos, así que solo pueden aceptar cargas especializadas (`REPEATED_READ`, `WEIGHTED_CRUD`, `TASK_PRODUCER`) cuando **todos** sus destinos conectados comparten esas capacidades. Si un balanceador apunta a un `CACHE_ASIDE` y a un `STATELESS`, el `STATELESS` fallaría las peticiones CRUD; si un `DOWNSTREAM_HTTP` apunta a un `CACHE_ASIDE`, reenvía `/items` y hereda `RESOURCE_READ` y `RESOURCE_WRITE`. Por tanto, la capacidad efectiva de un nodo con puerto de reenvío es su base declarada (`HTTP`) más la **intersección** de las capacidades de todos sus destinos en ese puerto:

$$\text{offered}(v) = \{\text{HTTP}\} \cup \bigcap_{b \in \text{forwarded}(v)} \text{offered}(b)$$

`ScenarioValidator.offeredCapabilities` resuelve esta función de forma dirigida por datos (`PortContract.forwardsCapabilities()`) mediante una búsqueda en profundidad (DFS) recursiva con **memoización por pasada de validación** (`Map<UUID, List<Capability>>` comprobado con `containsKey` para admitir `null`) y un conjunto de pila activa (`visiting`) para cortar ciclos:

![Resolución dinámica de capacidades](images/execution-architecture/19-resolucion-capacidades.png)

Cinco propiedades sostienen el algoritmo:

| Propiedad | Cómo se garantiza | Por qué importa |
| --- | --- | --- |
| **Complejidad lineal $O(V + E)$** | `cache` vive durante una llamada completa a `validate()` y memoriza tanto listas válidas como nodos rotos (`null`, distinguidos con `containsKey`). | Evita explosión exponencial en grafos en diamante o balanceadores encadenados (`LB1 → LB2 + LB3 → …`). |
| **Terminación ante ciclos** | `visiting` registra la rama DFS activa; al reencontrar un ancestro marca `cycleHit = true` y vacía `shared` sin volver a recursar. | Garantiza que el validador nunca entra en bucle infinito; `findCycles` reporta igualmente `DEPENDENCY_CYCLE`. |
| **Sin contaminación de caché por ciclos** | Cuando `cycleHit == true`, el balanceador que tocó el ciclo no escribe en `cache`. | Su resultado parcial depende del punto de entrada al ciclo, así que no debe reutilizarse desde otro camino. |
| **Sin errores en cascada (`null` vs. no-HTTP)** | Un backend inexistente o con perfil desconocido propaga `null`; un backend válido pero sin `HTTP` (p. ej. PostgreSQL) vacía `shared` y devuelve `[HTTP]`. | Si un backend ya tiene un error de perfil o referencia, la carga no añade un `CAPABILITY_MISMATCH` falso; si es PostgreSQL, el balanceador no hereda `SQL_DATABASE`. |
| **Paridad en el lienzo** | El frontend replica el mismo algoritmo (`offeredCapabilitiesMap` en `connections.ts`). | El selector de carga y los avisos del editor muestran exactamente las mismas capacidades aceptadas antes de guardar. |

## 9. El motor de ejecución

### 9.1 Cuatro piezas

El motor se divide en cuatro piezas con una responsabilidad cada una ([ADR 0013](adr/0013-motor-de-ejecucion-con-docker-compose.md)):

![Piezas del motor](images/execution-architecture/10-piezas-del-motor.png)

| Pieza | Responsabilidad | Cómo se prueba |
| --- | --- | --- |
| `PlanCompiler` | Traduce un snapshot a un `ExecutionPlan`: nombres, alias, red, variables, salud, dependencias, límites y etiquetas. No toca Docker. | Pruebas unitarias con ficheros de referencia: dado este snapshot, este plan. |
| `ComponentDriver` | Uno por `ComponentType`. Declara qué perfiles del tipo sabe ejecutar (`Run` rechaza los demás con `UNSUPPORTED_IN_THIS_VERSION`) y sabe qué imagen usa ese tipo, qué variables necesita cada perfil, cómo se comprueba su salud y de dónde se leen sus métricas. | Pruebas unitarias por tipo. |
| `RuntimeEngine` | Aplica un plan, observa su estado y lo retira. Tiene dos implementaciones: `docker compose` (la principal) y `docker-java` (la alternativa). | Pruebas de integración con Docker real. |
| `ExecutionReconciler` | Compara la fase deseada de cada ejecución con la real y actúa hasta igualarlas. | Pruebas unitarias con un `RuntimeEngine` simulado; pruebas de extremo a extremo con Docker. |

Añadir un tipo nuevo, como el Load Balancer, consiste en declarar su contrato y escribir su driver. Cambiar de `docker compose` a `docker-java` solo afecta al `RuntimeEngine`.

Se llama *reconciler* y no *controller* porque en el repositorio el sufijo `Controller` está reservado a los controladores REST.

### 9.2 Qué ocurre al pulsar Run

![De Run a Docker](images/execution-architecture/11-de-run-a-docker.png)

- **Una sola ejecución activa.** La instancia local admite una única `Execution` reservada, arrancando, activa o limpiándose. Un segundo `Run`, aunque sea de otro usuario, se rechaza. Es una decisión de 0.1.0 ([ADR 0015](adr/0015-una-ejecucion-por-instancia-en-local.md)); en Infracture Cloud pasará a una por usuario.
- **Run es idempotente mientras dura la reserva.** Un doble clic o un reintento tras un corte de red con la misma revisión devuelven la ejecución abierta, sin crear otra ni duplicar recursos. Cuando esa ejecución ya se liberó, un nuevo `Run` empieza otro experimento: el cliente nunca reintenta solo, así que no hace falta una clave de idempotencia.
- **Guardar y Run van en orden.** Los dos bloquean la misma fila del escenario. Si gana Run, el guardado recibe `409` y el snapshot es la revisión que se pidió. Si gana el guardado, Run recibe `409` por revisión antigua y no arranca nada.
- **El escenario queda en solo lectura** desde la reserva hasta que termina la limpieza, también desde otra pestaña o la API directa.
- **El canvas guarda antes de ejecutar.** Con cambios sin guardar, Run guarda y ejecuta la revisión que confirmó el servidor. Si el guardado falla o la revisión guardada tiene errores, no hay Run y el trabajo sigue en el borrador local.
- **Otras pestañas se enteran del bloqueo.** Al volver a la pestaña o al recibir un `409` al guardar, el canvas pregunta por la ejecución actual. Si otra pestaña reservó el escenario, guarda el trabajo sin guardar en el borrador y muestra el grafo que usa el experimento. Si otra pestaña guardó una revisión nueva, la muestra y espera un nuevo clic en Run.
- **Sin transacciones abiertas esperando a Docker.** La reserva y el snapshot se confirman en la base de datos antes de llamar a Docker. Lo que ocurre después se registra como eventos.

### 9.3 El ExecutionPlan

El plan describe el experimento con conceptos propios, no con los de Compose: un servicio por nodo, identificado por su clave, con su `container` (imagen, comando y usuario fijos, directorios de datos en memoria), su `wiring` (variables, contraseñas que necesita, solo por referencia, y nodos de los que depende), su sonda de salud, la dirección donde el backend pide su respuesta real y sus límites, y la carga con su nodo objetivo. `PlanCompiler` lo construye y se guarda tal cual en `executions.plan`, como evidencia de lo que se ejecutó. Así queda un HTTP Service `STATELESS` con carga `CONSTANT_HTTP` (recortado):

```json
{
  "project": "infracture-local-exec-12",
  "labels": { "io.infracture.instance": "local", "io.infracture.execution": "12" },
  "nodes": [{
    "key": "3f0c8a1e-…",
    "host": "c-3f0c8a1e-…",
    "container": { "image": "infracture/demo-app:0.1.0", "command": null, "user": null, "storage": [] },
    "wiring": {
      "environment": { "APP_ROLE": "http", "APP_MODE": "STATELESS", "COMPONENT_NAME": "orders-api" },
      "secrets": {},
      "dependencies": []
    },
    "health": { "type": "http", "port": 8080, "path": "/health", "intervalSeconds": 2, "timeoutSeconds": 2, "retries": 15, "startPeriodSeconds": 60 },
    "evidence": "http://c-3f0c8a1e-…:8080/",
    "limits": { "cpus": 0.5, "memoryBytes": 402653184, "pids": 200 }
  }],
  "load": {
    "image": "infracture/load-generator:0.1.0",
    "environment": { "WORKLOAD_PROFILE": "CONSTANT_HTTP", "TARGET_URL": "http://c-3f0c8a1e-…:8080/", "REQUESTS_PER_SECOND": "10" },
    "target": "3f0c8a1e-…",
    "limits": { "cpus": 0.5, "memoryBytes": 268435456, "pids": 100 }
  }
}
```

Solo `ComposeRuntimeEngine` convierte el plan en un fichero Compose, al aplicarlo. Cada nodo pasa a ser un servicio llamado como su `host`, la sonda se escribe como `healthcheck` (con `wget` si es HTTP, o con el comando de la imagen, como `pg_isready`), cada dependencia es un `depends_on` con `service_healthy`, y la carga es el servicio `workload` con el perfil `load` y `depends_on` de su objetivo. El motor añade además lo que comparten todos los contenedores: la red de la ejecución, las etiquetas, `read_only` con `tmpfs` y sin privilegios ([ADR 0030](adr/0030-contenedores-sin-privilegios.md)). El reconciler, el diario de eventos y el colector de métricas nombran los nodos por su clave y no conocen nombres de servicio de Compose. Así queda un HTTP Service `DATABASE_CRUD` conectado a un PostgreSQL (#97, extracto):

```yaml
name: infracture-local-exec-12
networks:
  exec:
    labels: { io.infracture.instance: local, io.infracture.execution: "12" }
services:
  c-3f0c8a1e-…:                       # orders-api
    image: infracture/demo-app:0.1.0
    environment:
      APP_ROLE: http
      APP_MODE: DATABASE_CRUD
      COMPONENT_NAME: orders-api
      DATABASE_URL: postgresql://c-7c2e4a6b-…:5432/app
      DATABASE_USER: app
      DATABASE_PASSWORD: ${INFRACTURE_SECRET_7c2e4a6b…}   # referencia, no el valor
    depends_on:
      c-7c2e4a6b-…: { condition: service_healthy }
    healthcheck: { test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8080/health"] }
    read_only: true
    tmpfs: ["/tmp"]
  c-7c2e4a6b-…:                       # orders-db
    image: postgres:18.7-alpine@sha256:…
    user: "70:70"
    environment:
      POSTGRES_DB: app
      POSTGRES_USER: app
      POSTGRES_PASSWORD: ${INFRACTURE_SECRET_7c2e4a6b…}
    healthcheck: { test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-p", "5432", "-U", "app", "-d", "app"] }
    read_only: true
    tmpfs: ["/tmp", "/var/lib/postgresql:uid=70,gid=70,mode=0700", "/var/run/postgresql:uid=70,gid=70,mode=0700"]
```

- **Todo lo genera Infracture.** El usuario no escribe imágenes, puertos, comandos, montajes ni variables. Un driver puede fijar el comando de su imagen, siempre el mismo ([ADR 0030](adr/0030-contenedores-sin-privilegios.md)). Nombres de contenedor, alias de red, credenciales temporales, comprobaciones de salud y etiquetas salen del contrato y del driver de cada tipo.
- **Direcciones por variable.** Cada servicio recibe la dirección de sus dependencias por variable de entorno, como `CACHE_URL`. En el futuro se podrá interponer un proxy de fallos sin tocar las imágenes ([sección 15](#15-evolución-fuera-de-la-fase-3)).
- **Una imagen para servicio y Worker.** `infracture/demo-app` es un único programa. `APP_ROLE=http|worker` elige el papel y `APP_MODE` el perfil. Hay un solo build y un solo digest por release.
- **Imágenes fijadas por digest.** Las imágenes oficiales se referencian por su digest (`infracture.execution.postgresql-image`), y el plan guardado lo conserva. Así se sabe exactamente qué se ejecutó.
- **Secretos fuera del plan guardado.** El plan guarda, para cada variable con contraseña, la clave del nodo dueño de esa contraseña (`secrets`). `ExecutionCredentials` deriva el valor con HMAC-SHA256 a partir de una clave aleatoria que solo vive en la memoria del backend, el proyecto de la ejecución y la clave del nodo. El motor lo pasa en el entorno del proceso `docker compose`, que lo sustituye en `${INFRACTURE_SECRET_…}`. No se usan los `secrets` de Compose porque Compose los copia con la API `archive`, que docker-proxy prohíbe. La contraseña nunca se guarda, y `LogRedactor` la borra de los logs. Un reinicio del backend crea otra clave, pero también interrumpe la ejecución abierta, y limpiar no necesita contraseñas.
- **Datos en memoria, sin volúmenes.** Un driver puede fijar el usuario de su imagen y unos directorios de datos, que el motor monta como `tmpfs` de ese usuario. Ocupan memoria del contenedor, dentro de su límite, y desaparecen con él, así que el plan nunca lleva `volumes` ([ADR 0030](adr/0030-contenedores-sin-privilegios.md)).
- **El texto del plan es literal.** Compose sustituye `${NOMBRE}` por variables de entorno de quien lo lanza, y el backend tiene ahí sus contraseñas. El plan incluye texto del usuario, como el nombre de un nodo, así que el motor escribe cada `$` como `$$` al pasarlo a Compose: un nodo llamado `${POSTGRES_PASSWORD}` recibe ese texto, no el valor. Las demás restricciones de cada contenedor están en el [ADR 0030](adr/0030-contenedores-sin-privilegios.md).

### 9.4 Arranque ordenado por salud

El orden lo deciden las dependencias del grafo, y Compose espera la salud real antes de seguir:

![Cronología del arranque](images/execution-architecture/12-cronologia-del-arranque.png)

- **`--wait`** hace que `docker compose up` no termine hasta que todos los servicios estén sanos, o falle si alguno no lo consigue a tiempo.
- **La carga arranca después.** El servicio de k6 lleva el perfil de Compose `load`, así que `up --wait` no lo arranca. Solo cuando termina bien, el motor lanza `docker compose --profile load up -d --no-deps workload`.
- **Cada espera tiene un límite.** Si una imagen no se descarga o un servicio no llega a estar sano, la ejecución pasa a fallida, se registra el motivo y se limpia.

### 9.5 Fase deseada y limpieza por etiqueta

El `ExecutionReconciler` funciona como un bucle de control: compara **lo que se quiere** con **lo que hay** y actúa hasta que coinciden. Cómo se ejecuta cada vuelta y cómo se ordena con Stop y con el guardado lo explica el [ADR 0025](adr/0025-bucle-de-reconciliacion-con-bloqueo-de-fila.md).

| Lo que ocurre | Fase deseada |
| --- | --- |
| El usuario pulsa `Run`. | `RUNNING` |
| El usuario pulsa `Stop`. | `STOPPED` |
| Se agota el tiempo máximo (30 minutos por defecto, contados desde `RUNNING`). | `STOPPED` |
| Falla Docker, una imagen o la salud. | `STOPPED` |
| Se borra el escenario, el proyecto o la cuenta. | `STOPPED` |
| El backend se reinicia y encuentra una ejecución inconclusa. | `STOPPED` |

Todas las formas de terminar piden lo mismo. Para alcanzar `STOPPED`, el motor sigue siempre la misma secuencia:

1. Detiene k6 con `docker compose --profile load stop workload` para que no se genere más trabajo. k6 recibe SIGTERM, termina de forma ordenada y sale con el código 105.
2. Recoge las últimas métricas disponibles: el código de salida de k6 (`ps`) y su línea de resumen (`logs`). Si k6 ya había terminado y su resumen está guardado, se salta este paso y el anterior.
3. Ejecuta `docker compose -p infracture-local-exec-12 --profile load down -v`, que retira contenedores, también el de k6, red y volúmenes temporales.
4. Busca por etiqueta (`io.infracture.instance=local` y `io.infracture.execution=12`, las dos a la vez) lo que haya quedado, lo retira y vuelve a comprobar que no queda nada.
5. Registra el resultado y libera la reserva.

No se guarda en qué paso iba el arranque, porque nunca se reanuda ([ADR 0005](adr/0005-recuperacion-sin-reanudacion-automatica.md)). Tras una caída, el backend solo necesita saber qué ejecuciones estaban abiertas y retirar todo lo que lleve su etiqueta. Si la limpieza falla, se registra aparte del resultado, `Run` sigue bloqueado y la limpieza se reintenta sin efectos duplicados: sola unas pocas veces y después cuando el dueño pulsa Stop ([sección 10.2](#102-fase-causa-y-resultado)). La limpieza filtra siempre por las etiquetas de Infracture, nunca por nombres parecidos, para no tocar contenedores ajenos.

### 9.6 Acceso a Docker desde el backend contenedorizado

En la distribución, el backend corre dentro de un contenedor. Para crear los contenedores del experimento usa el Docker de la máquina a través de un proxy:

![Proxy de Docker](images/execution-architecture/18-proxy-de-docker.png)

- **Solo el proxy monta el socket.** `docker-proxy` es la imagen oficial de HAProxy con una configuración propia, [`docker/docker-proxy/haproxy.cfg`](../docker/docker-proxy/haproxy.cfg). Monta `/var/run/docker.sock` en solo lectura y no publica su puerto.
- **El backend habla con el proxy.** Recibe `DOCKER_HOST=tcp://docker-proxy:2375`, así que el CLI de Docker envía cada llamada de la API al proxy en lugar de al socket.
- **El experimento no ve a ninguno de los dos.** Sus contenedores viven en su propia red, sin puertos publicados. El backend se une a esa red para medir y pedir la respuesta del servicio.

```yaml
services:
  backend:
    container_name: infracture-backend
    environment:
      DOCKER_HOST: tcp://docker-proxy:2375
      INFRACTURE_EXECUTION_BACKEND_CONTAINER: infracture-backend
  docker-proxy:
    image: haproxy:3.2.26-alpine
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - ./docker/docker-proxy/haproxy.cfg:/usr/local/etc/haproxy/haproxy.cfg:ro
```

El proxy quita la versión de la ruta (`/v1.51/containers/create` pasa a `/containers/create`) y la compara, junto con el método, con una lista blanca. Lo que no está en la lista recibe `403` y nunca llega a Docker:

| Recurso | Llamadas permitidas | Quién las usa |
| --- | --- | --- |
| Motor | `GET`/`HEAD /_ping`, `GET /version` | El CLI al conectar. |
| Contenedores | Listar, inspeccionar, `create`, `start`, `stop`, `kill` y borrar. | `compose up`, `ps`, `down` y la limpieza. |
| Estadísticas | Una sola lectura: `GET /containers/{id}/stats?stream=false`. El flujo continuo recibe `403`. | `docker stats --no-stream` (#93). |
| Redes | Listar, inspeccionar, `create`, `connect`, `disconnect` y borrar. | `compose` y el backend al unirse a la red. |
| Volúmenes | Listar, inspeccionar, `create` y borrar. | `compose down -v` y la limpieza. |
| Imágenes | Inspeccionar y descargar (`POST /images/create`). | `compose up`. |
| Todo lo demás (`exec`, `build`, `info`, `swarm`, `archive`…) | `403 Forbidden`, registrado en el log. | Nadie. |

La lista sale de registrar las llamadas reales del motor. Una llamada nueva se añade a propósito, como la lectura de estadísticas de #93.

| | Docker de la máquina con proxy (elegida) | Docker in Docker (descartada) |
| --- | --- | --- |
| Privilegios | El socket equivale a administrador; el proxy limita las operaciones. | `--privileged`, que también equivale a administrador. |
| Recursos | Reutiliza el motor y la caché de imágenes. | Un segundo motor con su propia caché. |
| Redes | El backend se une a la red de cada ejecución para medir, sin publicar puertos. | Las redes quedan dentro del otro motor. |
| Plataformas | Linux y Docker Desktop (macOS y Windows). | Problemas de almacenamiento en algunos sistemas. |

**Prueba al empezar P06.** Antes de programar el motor, una prueba corta en macOS, Windows y Linux confirma tres cosas: que el CLI funciona desde el contenedor, que el backend puede unirse a la red de una ejecución y que la limpieza por etiqueta no toca otros contenedores. Si el CLI falla, se usa `docker-java` con el mismo plan. El 2 de noviembre de 2026 pasó en macOS (Docker 29.9.2, Compose 5.6.1) a través de este proxy; Linux se comprueba en la CI y Windows está pendiente.

**Prueba de extremo a extremo (#86).** El 6 de noviembre de 2026, en macOS, el backend contenedorizado (`docker compose --profile app`) reservó un HTTP Service `STATELESS`, lo arrancó en unos 18 s, se unió a su red y obtuvo su respuesta real (`{"component":"orders-api",…}`). Tras Stop, la ejecución terminó `COMPLETED`, no quedó ningún contenedor, red ni volumen con su etiqueta y el proxy no rechazó ninguna llamada.

## 10. Ciclo de vida de una Execution

Una `Execution` guarda dos cosas por separado: la **fase**, que dice qué hace el motor, y la **causa de parada**, que dice por qué termina. El resultado final sale de la causa más grave registrada, así que una ejecución que falla o se interrumpe nunca acaba como éxito ([ADR 0005](adr/0005-recuperacion-sin-reanudacion-automatica.md)). Este diseño se comprobó con un modelo formal en TLA+ antes de programarlo ([sección 10.3](#103-cómo-se-comprobó-el-diseño-con-tla)).

### 10.1 Estados

El diagrama lo genera el verificador a partir del modelo, con la regla corregida y un solo escenario. Cada estado es una combinación real de fase y causa; cada flecha, una acción posible.

```mermaid
stateDiagram-v2
  s0: Sin ejecución
  state "Reserva tomada, escenario en solo lectura" as s1 {
    s2: Reservada
    s3: Reservada, Stop pedido
    s4: Arrancando
    s5: En marcha
    s6: Arrancando, Stop pedido
    s7: Limpiando tras una caída
    s8: Limpiando tras un fallo
    s9: Limpiando tras Stop
    s10: En marcha, fallo detectado
    s11: En marcha, tiempo agotado
    s12: En marcha, Stop pedido
    s13: Limpiando tras el tiempo límite
  }
  s14: Backend caído
  s15: Terminada con éxito
  s16: Terminada con fallo
  [*] --> s0
  s0 --> s2: pulsas Run
  s2 --> s3: pulsas Stop
  s2 --> s4: el plan se compila
  s14 --> s7: el backend arranca y reconcilia
  s3 --> s9: empieza la limpieza
  s4 --> s5: todo arranca sano
  s4 --> s6: pulsas Stop
  s4 --> s8: falla la descarga, el arranque o la salud
  s5 --> s10: un nodo o la carga se cae
  s5 --> s11: se agota el tiempo
  s5 --> s12: pulsas Stop
  s6 --> s8: falla la descarga, el arranque o la salud
  s6 --> s12: todo arranca sano
  s6 --> s9: el arranque se cancela
  s7 --> s16: no queda nada con la etiqueta
  s8 --> s16: no queda nada con la etiqueta
  s9 --> s15: no queda nada con la etiqueta
  s15 --> s2: pulsas Run
  s16 --> s2: pulsas Run
  s10 --> s8: empieza la limpieza
  s11 --> s10: un nodo o la carga se cae
  s11 --> s13: empieza la limpieza
  s12 --> s10: un nodo o la carga se cae
  s12 --> s9: empieza la limpieza
  s13 --> s15: no queda nada con la etiqueta
  s1 --> s14: el backend se cae
```

- **Stop corta el arranque (#88).** Mientras espera a Docker (descarga, creación o salud), el motor pregunta cada segundo si hay una causa de parada. Si la hay, termina `docker compose up` y la siguiente vuelta limpia lo que dejó. Cancelar no es un fallo: la causa sigue siendo Stop. Si el arranque ya había fallado o termina justo antes, manda lo que pasó primero según la regla de la peor causa.
- **Un fallo después de Stop sigue siendo un fallo.** El motor lee el estado de Docker fuera del bloqueo de la fila, así que un nodo puede caerse justo después de pulsar Stop o de agotarse el tiempo. La regla de la peor causa registra ese fallo y la ejecución termina con fallo.
- **Toda salida pasa por la limpieza.** Stop, el tiempo límite, un fallo o una caída llevan a `Limpiando…`, y la reserva solo se libera cuando no queda nada con la etiqueta de la ejecución.
- **Una interrupción nunca es un éxito.** Tras una caída, la ejecución se reconcilia, conserva su snapshot y sus evidencias, y se limpia sin reanudarse.
- **Cerrar el navegador no es Stop.** La ejecución sigue hasta que alguien la detiene o se agota el tiempo, y se puede volver a consultar.
- **Una limpieza que no termina deja `Run` bloqueado.** Si Docker no deja retirar algo, la ejecución se queda limpiando y el escenario sigue en solo lectura. El motor lo reintenta solo tres veces, cada vez tras una pausa más larga (10 s, 20 s). Después espera a que el dueño pulse **Retry cleanup**, que es el mismo Stop. Es el estado sin salida que el ADR 0005 acepta: el problema queda visible y se puede reintentar sin efectos duplicados.

### 10.2 Fase, causa y resultado

Así se guarda en `Execution` (#86). Las fases solo avanzan en orden; un método llamado fuera de su fase lanza un error.

| Fase (`phase`) | Qué hace el motor |
| --- | --- |
| `RESERVED` | La revisión está reservada y congelada; aún no hay contenedores. |
| `STARTING` | `docker compose up -d --wait` está en marcha; una causa de parada lo cancela. |
| `RUNNING` | Todos los servicios están sanos. |
| `STOPPING` | `docker compose down -v` y limpieza por etiqueta. |
| `RELEASED` | No queda nada; la reserva está libre y el escenario vuelve a ser editable. |

Stop, el tiempo límite, un fallo y una interrupción no cambian la fase: solo registran una causa. Una causa nueva sustituye a la guardada **solo si es más grave**; entre dos igual de graves se queda la primera. En cuanto hay causa, la fase deseada de la [sección 9.5](#95-fase-deseada-y-limpieza-por-etiqueta) pasa a ser `STOPPED`. El porqué de esta regla está en el [ADR 0026](adr/0026-la-causa-de-parada-mas-grave-decide-el-resultado.md).

| Causa (`stopCause`), de menos a más grave | La registra | Resultado al liberar (`outcome`) |
| --- | --- | --- |
| `STOP_REQUESTED` | El usuario pulsa Stop. | `COMPLETED` |
| `TIME_LIMIT`, igual de grave que Stop | El servidor alcanza el plazo de la [sección 10.4](#104-tiempo-límite-y-esperas) (#89). | `COMPLETED` |
| `ACCOUNT_DEACTIVATED`, igual de grave que Stop | El administrador desactiva (#113) o borra (#117) la cuenta propietaria. | `INTERRUPTED` |
| `FAILURE` | Falla la descarga, el arranque, la salud o un nodo en marcha. Se guarda el primer motivo. | `FAILED` |
| `INTERRUPTION` | El backend se reinicia con la ejecución abierta (#90). | `INTERRUPTED` |

Por ejemplo, si pulsas Stop mientras arranca y después falla la salud, la causa pasa de `STOP_REQUESTED` a `FAILURE` y el resultado es `FAILED`. Pulsar Stop dos veces no cambia nada.

**La limpieza va aparte (#88, [ADR 0028](adr/0028-reintentos-de-la-limpieza.md)).** Un fallo al limpiar no es una causa y no cambia el resultado: un experimento detenido con Stop termina `COMPLETED` aunque su limpieza necesitara varios intentos. Se guarda en tres campos que la API devuelve:

| Campo | Qué guarda |
| --- | --- |
| `cleanupFailures` | Intentos fallidos seguidos desde el último Stop. |
| `cleanupError` | El último error de Docker, por ejemplo `docker volume rm failed: volume is in use`. |
| `cleanupRetryNeeded` | `true` tras tres fallos: el motor ya no lo intenta solo y espera a que el dueño pulse Stop. |

No se guarda en qué paso iba la limpieza: cada intento repite `down -v` y la búsqueda por etiqueta, y solo libera la reserva cuando ya no queda nada.

### 10.4 Tiempo límite y esperas

El servidor termina cada experimento a los 30 minutos (#89, [ADR 0029](adr/0029-tiempo-limite-fijado-por-el-servidor.md)), aunque no haya ningún navegador abierto.

- **Cuándo empieza el reloj.** Cuando todos los nodos están sanos y la ejecución pasa a `RUNNING`. El arranque tiene su propia espera, así que una descarga lenta no quita tiempo al experimento.
- **Plazo fijo.** En ese momento se guarda `deadlineAt` (columna `deadline_at`) y ya no cambia. Cerrar la pestaña, reconectar o cambiar la configuración no lo mueve. Al volver, la API devuelve la misma ejecución con el mismo plazo.
- **Cómo termina.** En cada vuelta, el `ExecutionReconciler` compara el plazo con su `Clock` dentro de la transacción que bloquea la fila, antes de llamar a Docker. Si ha llegado, registra `TIME_LIMIT` y sigue el mismo camino que Stop: para k6 y guarda su resumen, ejecuta `down -v` y, si la limpieza falla, mantiene la reserva y la reintenta ([#88](#102-fase-causa-y-resultado)).
- **Qué ve la interfaz.** La API devuelve `deadlineAt` y `secondsLeft`, los segundos que quedan según el reloj del servidor. El canvas solo los muestra; nunca decide cuándo parar.
- **Configuración.** `infracture.execution.max-duration` (por defecto `30m`). Las pruebas lo reducen a un segundo para comprobar el final sin esperar 30 minutos.

Cada paso de Docker tiene además su propia espera, independiente del tiempo límite:

| Paso | Espera máxima | Si se agota |
| --- | --- | --- |
| Arranque de los nodos (`up --wait`) | 5 minutos | `FAILURE` y limpieza. |
| Arranque de k6 | 5 minutos | `FAILURE` y limpieza. |
| Parada de k6, `ps`, `logs` y `down -v` | 2 minutos cada uno | En la limpieza, fallo de limpieza que se reintenta. |
| Comprobación de salud del HTTP Service | 2 s por intento, cada 2 s; 15 fallos seguidos tras 60 s de arranque | Docker marca el nodo `UNHEALTHY` y la ejecución falla. |
| Petición de evidencia `GET /` | 2 s para conectar y 5 s en total | La respuesta queda vacía; la ejecución sigue. |

### 10.5 Reinicio del backend

Si el backend se cae con un experimento abierto, al volver lo cierra como interrumpido y nunca lo reanuda (#90, [ADR 0005](adr/0005-recuperacion-sin-reanudacion-automatica.md), [ADR 0027](adr/0027-ejecuciones-abiertas-por-un-proceso-anterior.md)).

- **Cómo sabe que es de antes.** Al arrancar, el `ExecutionReconciler` guarda su instante de inicio con su `Clock`. Solo hay un backend, así que una ejecución abierta creada antes de ese instante la dejó un proceso anterior. Lo comprueba en cada vuelta, dentro de la transacción que bloquea la fila. Así una reserva antigua nunca arranca, aunque la primera vuelta llegue antes de que la aplicación termine de arrancar.
- **Qué guarda.** La causa `INTERRUPTION`, la más grave, y en `interrupted_at` e `interrupted_phase` cuándo la encontró y en qué fase estaba. La API los devuelve como `interruptedAt` e `interruptedPhase`.
- **Qué hace después.** Lo mismo que Stop: para k6 si sigue vivo y guarda su resumen, ejecuta `down -v` por las etiquetas de instancia y ejecución, y libera la reserva. Los recursos con otra etiqueta de instancia no se tocan.
- **Si Docker no responde.** La limpieza falla como en [#88](#102-fase-causa-y-resultado): el error queda visible, `Run` sigue bloqueado y el motor lo reintenta tres veces. Cada reinicio da una ronda nueva de reintentos.
- **Un segundo reinicio no duplica nada.** Se conserva el primer instante y la primera fase, y lo que ya se hizo (el resumen de k6) no se repite.
- **Límite conocido en Docker Desktop.** Si el contenedor del backend arranca todavía unido a la red del experimento, al salir de ella durante la limpieza Docker Desktop deja de reenviar su puerto publicado (8080), aunque el backend sigue sano por dentro. La recuperación termina igual; basta con reiniciar el contenedor otra vez con `docker restart infracture-backend`. Se acepta por sencillez: el backend sigue uniéndose a la red del experimento porque los fallos controlados de la [sección 15](#15-evolución-fuera-de-la-fase-3) la necesitarán.

### 10.3 Cómo se comprobó el diseño con TLA+

**Qué es TLA+.** Es un lenguaje para describir y comprobar diseños, no para programar. Lo creó Leslie Lamport y se usa en la industria, por ejemplo en Amazon Web Services, para revisar sistemas concurrentes antes de escribir el código. Se escribe un modelo pequeño (variables, acciones posibles y reglas que deben cumplirse siempre) y el verificador **TLC** recorre todos los estados alcanzables, en cualquier orden. Si una regla se rompe, devuelve el camino más corto hasta ese estado.

**Por qué aquí.** Es la única parte del dominio con varios actores a la vez (usuario, motor, Docker, caídas del backend), fallos, reintentos y reglas que deben cumplirse en todos los estados. Además, el diagrama dibujado a mano y el diseño de #86 no coincidían en qué pasaba con un Stop durante el arranque. En el resto de Infracture (proyectos, catálogo, guardado del canvas) un modelo formal no aportaría nada que no digan ya las pruebas.

**El modelo.** Está en [`docs/models/execution-lifecycle/Execution.tla`](models/execution-lifecycle/Execution.tla), con unas 120 líneas. Representa dos escenarios que comparten un Docker, para que aparezca la reserva global.

| Parte | Contenido |
| --- | --- |
| Variables | Fase, fase deseada, causa, recursos en Docker, reserva liberada, revisión del escenario y del snapshot, si hubo problema, backend encendido. |
| Acciones | Pulsar Run, guardar el grafo, compilar el plan, `up --wait` bien o mal, caerse un nodo o la carga con el experimento en marcha, pulsar Stop, agotar el tiempo, empezar y terminar la limpieza, caída y reinicio del backend. |
| Reglas (invariantes) | `OneActiveExecution`: como mucho una ejecución sin liberar. `ReleasedLeavesNothing`: liberada implica cero recursos con la etiqueta. `RunsTheSavedRevision`: mientras hay ejecución, el escenario no cambia de revisión. `TroubleIsNeverSuccess`: una ejecución con fallo o caída nunca acaba con éxito. |

**El resultado.** La constante `FirstCauseWins` permite comparar las dos reglas posibles para la causa:

| Configuración | Escenarios | Regla de la causa | Estados distintos | Resultado |
| --- | --- | --- | --- | --- |
| [`first-cause.cfg`](models/execution-lifecycle/first-cause.cfg) | 2 | Manda la primera | 4.472 | Se rompe `TroubleIsNeverSuccess` |
| [`worst-cause.cfg`](models/execution-lifecycle/worst-cause.cfg) | 2 | Manda la peor | 2.232 | Se cumplen las cuatro reglas y no hay bloqueos |
| [`worst-cause-one.cfg`](models/execution-lifecycle/worst-cause-one.cfg) | 1 | Manda la peor | 80 | Se cumplen; genera el diagrama de la sección 10.1 |

Con la regla más natural, "manda la primera causa", TLC encontró este camino de cinco pasos:

1. Pulsas Run: la ejecución queda reservada.
2. El plan se compila: arrancando.
3. Pulsas Stop: el arranque sigue, porque Stop espera a que `up --wait` termine.
4. Falla la descarga, el arranque o la salud: se limpia, pero la causa guardada es Stop.
5. No queda nada con la etiqueta: **terminada con éxito**, aunque el arranque falló.

Hay un segundo camino al mismo error: pulsas Stop, el backend se cae durante la limpieza y, al reiniciar, la ejecución se cierra como Stop. Con la regla "manda la peor causa", TLC no encuentra ningún estado que rompa las reglas. Esa regla es la que implementa `StopCause`.

**Del modelo al código.** Cada camino que encontró TLC es un test de `ExecutionTests`: `failsWhenStartUpFailsAfterStopWasRequested` e `isInterruptedWhenTheBackendStopsDuringTheCleanupOfAStop`. El modelo comprueba el diseño en todos los casos, pero no es el código; los tests comprueban que el código sigue el diseño. Se complementan.

**Límites.**

- El modelo no incluye el borrado del escenario. Sí incluye la cancelación del arranque (#88), con la acción `StartCancelled`, y el tiempo límite (#89), con la acción `TimeLimitReached`, que pide la limpieza con una causa tan grave como Stop. Los reintentos de una limpieza fallida no se modelan, porque no cambian ni la fase ni la causa.
- Dos reglas se cumplen porque el modelo copia las guardas del diseño (solo se libera tras limpiar y el guardado se rechaza con la reserva tomada). Lo que demuestra es que ninguna combinación de Stop, fallo y caída las salta.
- El modelo agrupa fallo y caída en "terminada con fallo"; el código los distingue con `FAILED` e `INTERRUPTED`.

**Cómo repetirlo.** El modelo se comprueba con TLC (`tla2tools.jar`) y el diagrama se genera con la herramienta [Statechart](https://github.com/cursor/plugins/tree/main/pstack/skills/statechart), que usa la vista [`view.ts`](models/execution-lifecycle/view.ts) para poner los nombres en español. Cada `--out` debe ser una carpeta nueva:

```bash
export TLA2TOOLS=~/.agents/skills/statechart/tools/tla2tools.jar
~/.agents/skills/statechart/scripts/statechart docs/models/execution-lifecycle/Execution.tla \
  --config docs/models/execution-lifecycle/worst-cause-one.cfg \
  --view docs/models/execution-lifecycle/view.ts --out /tmp/execution-chart
```

**Cómo contarlo en la memoria.** El ciclo de vida se explica con el diagrama y las dos tablas de la sección 10.2, sin necesitar TLA+. La verificación es un apartado aparte, dentro del diseño: qué riesgo había (un fallo contado como éxito), qué técnica se usó y por qué solo aquí, qué encontró y cómo pasó a tests. Basta con entender las cuatro reglas y el camino de cinco pasos; no hace falta dominar el lenguaje.

### 10.6 Borrado del escenario o del proyecto

Borrar un escenario o un proyecto con un experimento abierto pide Stop y lo oculta en la misma transacción. Su historial y sus filas se borran cuando la ejecución está `RELEASED`, es decir, sin contenedores, red ni volúmenes ([ADR 0034](adr/0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md), #115 y #116).

## 11. Observación: salud, métricas y eventos

### 11.1 Proceso activo frente a servicio sano

- **Running:** el proceso del contenedor sigue vivo.
- **Healthy:** la comprobación específica del servicio responde bien.

Un contenedor puede estar activo y no estar sano, por ejemplo mientras PostgreSQL arranca. La interfaz muestra los dos estados por separado.

Así lo hace hoy el motor (#86):

- **Estado de cada nodo.** Mientras la ejecución está en `RUNNING`, cada vuelta del `ExecutionReconciler` lee `docker compose ps` y guarda para cada nodo `STARTING`, `HEALTHY`, `UNHEALTHY` o `EXITED`. La API lo devuelve en `components[]`.
- **Arrancar no es funcionar.** Si un nodo pasa a `UNHEALTHY` o desaparece estando en marcha, se registra `FAILURE` con su nombre (`orders-api is unhealthy`) y se limpia como cualquier otro fallo, salvo cuando se trata de un backend detrás de un `Load Balancer` sin otros dependientes directos (ni el `Workload` ni nodos que no sean balanceadores) y cada balanceador que apunta a él sigue activo con al menos otro backend `HEALTHY` (D3): en ese caso el estado real (`EXITED` o `UNHEALTHY`) se registra igual en el diario y el experimento continúa en `RUNNING`.
- **Respuesta real.** Al llegar a `RUNNING`, el backend se une a la red `exec` y pide `GET /` en paralelo (con hilos virtuales) a todos los nodos que declaran evidencia HTTP, guardando las respuestas en orden determinista del plan. Un `DATABASE_CRUD` responde además con el número de ítems que lee de su PostgreSQL, y su `/health` incluye la conexión: si la base de datos cae, el servicio pasa a `UNHEALTHY` aunque su proceso siga vivo. Solo funciona con el backend en contenedor; arrancado desde la máquina, la respuesta queda vacía.
- **Tiempo límite.** A los 30 minutos desde `RUNNING`, la ejecución termina con la causa `TIME_LIMIT` ([sección 10.4](#104-tiempo-límite-y-esperas)).
- **Guardado como eventos.** Desde #92, estado y respuesta se guardan como `ExecutionEvent` ([sección 11.3](#113-muestras-eventos-y-sse)). Sobreviven a un reinicio del backend y cualquier proceso del backend los puede servir.

### 11.2 Qué mide cada tipo

Cada `ComponentDriver` declara su endpoint Prometheus y las series tipadas que lee (`ExecutionPlan.Counters` con `MetricSeries`: nombre de serie Prometheus, `MetricKind` `COUNTER`/`GAUGE` y unidad opcional; migración V26), y un único `TelemetryCollector` las recoge con el mismo bucle cada 5 s junto a la CPU y la memoria (#93, #97, #101). El HTTP Service publica `requests`, `errors` y `requests_rejected` (peticiones rechazadas con `503` por `maxConcurrentRequests`, #107), además de `database_queries` en `DATABASE_CRUD`, `cache_hits`, `cache_misses`, `cache_errors` y `database_queries` en `CACHE_ASIDE` (#100), `tasks_published` y `tasks_publish_failed` (publicaciones no confirmadas por el broker; ante un *timeout*, el mensaje podría seguir entrando tras el `503`) en `QUEUE_PRODUCER` (#101), y `downstream_calls`, `downstream_failures` y `downstream_timeouts` en `DOWNSTREAM_HTTP` (#106, #107, contando tanto `GET /` como las rutas reenviadas) en `/metrics`; el Worker (`APP_ROLE=worker`, `CONSUMER`) publica en `/metrics` `tasks_completed`, `tasks_retried`, `tasks_failed` (solo tareas agotadas confirmadas en `infracture.tasks.failed`; los mensajes malformados descartados no se contabilizan aquí), el *gauge* `processing_time_avg_ms` (duración simulada de proceso excluyendo I/O del almacén de resultados, ausente hasta la primera tarea completada/fallida) (#103) y, únicamente cuando el puerto opcional `result` está conectado, `results_written` y `results_write_failed` (`COUNTER`, unidad `results`) (#104, #105); RabbitMQ publica en `:15692/metrics` los *gauges* `messages_ready` y `messages_unacked` y los contadores globales persistentes `messages_published` (`rabbitmq_global_messages_routed_total`) y `messages_delivered` (`rabbitmq_global_messages_delivered_total`, incluyendo entregas con ACK manual) (#101). Como `CounterScraper` suma las series de RabbitMQ sobre todas las colas del *vhost*, las tareas aparcadas en `infracture.tasks.failed` siguen contando dentro de `messages_ready` mientras `tasks_failed` del Worker explica la diferencia. PostgreSQL y Redis no tienen endpoint propio y sus evidencias las cuenta el servicio o Worker que los usa (`database_queries`, `cache_hits`, `cache_misses`, `cache_errors`, `results_written` y `results_write_failed`, donde `cache_errors` contabiliza cualquier operación fallida contra Redis: lectura, rellenado o invalidación). El resto de tipos añadirán sus fuentes con sus issues.

| Tipo | Salud | Métricas propias | Fuente |
| --- | --- | --- | --- |
| Todos | — | CPU (% de un núcleo) y memoria (bytes) | `docker stats --no-stream`, cada 5 s con la ejecución en `RUNNING`. |
| HTTP Service | `GET /health` | `requests`, `errors`, `requests_rejected` (#107), `database_queries` (#97), `cache_hits`, `cache_misses`, `cache_errors` (#100), `tasks_published`, `tasks_publish_failed` (#101), `downstream_calls`, `downstream_failures`, `downstream_timeouts` (#106) | Endpoint `/metrics` (formato Prometheus) de la imagen de demostración. |
| Worker | `GET /health` comprobando conexión real a RabbitMQ (`rabbit`), consumidor AMQP activo (`workerConsumer`) y, si `result` está conectado, salud del destino (`db` o `redis`) (#103, #104, #105) | `tasks_completed` (`COUNTER`, `tasks`), `tasks_retried` (`COUNTER`, `tasks`), `tasks_failed` (`COUNTER`, `tasks`), `processing_time_avg_ms` (`GAUGE`, `ms`); con `result` conectado añade `results_written` (`COUNTER`, `results`) y `results_write_failed` (`COUNTER`, `results`) | `/metrics` de la imagen de demostración (`APP_ROLE=worker`). |
| PostgreSQL | `pg_isready` por TCP (#97) | Las cuenta el servicio que la usa (`database_queries`) | `/metrics` del HTTP Service que la usa. |
| Redis | `redis-cli ping` comprobando salida exacta `PONG` con `REDISCLI_AUTH` (#100) | Las cuenta el servicio que la usa (`cache_hits`, `cache_misses`, `cache_errors`) | `/metrics` del HTTP Service que la usa. |
| RabbitMQ | `rabbitmq-diagnostics -q check_port_connectivity` con `timeout` de 5 s (#101) | `messages_ready` (`GAUGE`), `messages_unacked` (`GAUGE`), `messages_published` (`COUNTER`), `messages_delivered` (`COUNTER`), en unidad `messages` | Plugin `rabbitmq_prometheus` en `:15692/metrics`. |
| Workload (k6) | Progreso de k6 | Peticiones, errores, latencia media y p95, rendimiento | Resultados agregados de k6. Hoy, solo el resumen final ([sección 7.3](#73-cómo-se-genera)); por intervalos en P08. |
| Load Balancer | `GET /health` en `:8404` (independiente de la salud de los backends) y comprobaciones activas HTTP `GET /health` hacia cada backend (#144) | `requests` (`COUNTER`), `active_backends` (`GAUGE`) y, por cada backend conectado (`subject`), `backend:<uuid>:requests` (`COUNTER`) y `backend:<uuid>:up` (`GAUGE`, unidad `state`) | Endpoint Prometheus de HAProxy en `:8404/metrics?scope=backend&scope=server`. |

Para leer esas fuentes, el backend se une a la red de la ejecución. No hace falta publicar puertos en la máquina. Se une con la prioridad de puerta de enlace más baja (`--gw-priority -1`). Si no, Docker puede pasar su ruta por defecto a esa red, y en Linux las conexiones ya abiertas, como los streams de eventos, dejan de recibir respuesta sin cerrarse.

### 11.3 Muestras, eventos y SSE

- **`MetricSample`.** Lectura de un nodo en un instante, ligada a su `ExecutedComponent` (V19), junto con los contadores acumulados que publicó ese nodo en `execution_counter_samples` (V23). Nunca se guarda una fila por petición: son como mucho 360 muestras por nodo en una ejecución de 30 minutos.
- **`TelemetryCollector` y `CounterScraper`.** Corre cada 5 s en su propio hilo del planificador (`spring.task.scheduling.pool.size=3`, junto con el reconciler y la purga de retención), así un arranque largo del reconciler no lo frena. Lee Docker fuera de cualquier transacción, con un plazo de 4 s por comando, y a continuación `CounterScraper` pregunta a la vez a todos los nodos que declaran contadores (plazo de 3 s por nodo), filtra cada serie Prometheus por su mapa opcional de etiquetas `MetricSeries.labels` (si está vacío suma todas las combinaciones de etiquetas, conservando el comportamiento previo) y omite a quien no responde. Igual que la respuesta real, los contadores solo llegan cuando el backend corre en Docker y entra en la red del experimento. Antes de guardar vuelve a comprobar, con la fila bloqueada, que la ejecución sigue en `RUNNING` y sin causa de parada. Una lectura fallida deja un hueco y el experimento sigue.
- **`ExecutionEvent`.** Lo que pasa en una ejecución, en la tabla `execution_events` (#92). Hay tres tipos: `STATE`, cuando un nodo cambia de estado; `EVENT`, un paso del ciclo de vida (`PHASE`, `STOP`, `CLEANUP_FAILED`, `RESPONSE` o `LOGS_OMITTED`); y `LOG`, una línea que imprimió un nodo o la carga. El `ExecutionReconciler` y el servicio los escriben en la misma transacción que el cambio que describen. El `id` crece con cada evento y sirve de cursor.
- **Logs acotados y limpios.** En cada vuelta con la ejecución en `RUNNING`, el motor lee `docker compose logs --timestamps --since` desde la última línea leída. Guarda como mucho 100 líneas por vuelta (el resto, en la siguiente, sin separar nunca las líneas de un mismo instante) y 1.000 por nodo y ejecución; lo que pase de ahí solo se cuenta en un `LOGS_OMITTED`. Antes de guardarla, cada línea pierde los secretos del propio backend, el valor tras `password=`, `token=` o `api_key=`, los tokens Bearer y los JWT, y se corta a 500 caracteres. Si Docker no da los logs, el experimento sigue: son evidencia, no salud.
- **SSE.** `GET …/executions/{id}/events` envía los eventos en orden, cada uno con `id:` (el cursor), `event:` (`state`, `event` o `log`) y en `data:` el evento en JSON. Solo lo abre el propietario. Cada flujo lee la base de datos cuando PostgreSQL avisa de que su ejecución tiene eventos nuevos, y como mucho cada 15 s aunque no llegue ningún aviso. Cierra cuando la ejecución se libera y ya lo envió todo, o cuando el backend se apaga.
- **Aviso de PostgreSQL ([ADR 0017](adr/0017-eventos-de-ejecucion-por-sse-con-aviso-de-postgresql.md)).** Un trigger de `execution_events` (V17) hace `pg_notify` con el id de la ejecución cuando la transacción hace commit. `ExecutionEventSignal` escucha con una conexión propia y despierta solo a los flujos de esa ejecución. El aviso solo dice «vuelve a leer»: los eventos salen siempre de la tabla tras el cursor, así que un aviso perdido retrasa los eventos, pero no los pierde. Si la escucha se cae, los flujos leen cada segundo hasta que vuelve, y al volver todos leen una vez.
- **Reconexión sin pérdidas ni duplicados.** Tras un corte, el navegador reabre con `Last-Event-ID` y recibe solo lo posterior. Si ese cursor ya no existe (por ejemplo, purgado) o es de otra ejecución, recibe `reset` con el estado actual completo y sigue desde el último evento, sin inventar los que faltan.
- **Sesión.** El flujo termina cuando caduca el token de acceso con el que se abrió (5 min): antes envía `renew` con su cursor, la página renueva la sesión y reabre con `?after=`. El usuario no ve ningún corte. Si la cuenta deja de estar activa o cambia su versión de token (nuevo correo o contraseña), el flujo se corta en su siguiente lectura: en menos de 15 s. Un logout cierra el de esa pestaña; una copia robada de la cookie sirve como mucho hasta que caduca ([ADR 0007](adr/0007-revocacion-jwt-como-mejora-opcional.md)).
- **Límites.** Como mucho 200 eventos por envío, un comentario de latido cada 15 s y cinco flujos abiertos por cuenta (el sexto recibe `429`; el contador es de cada proceso). Un flujo bloqueado nunca frena al reconciler ni a otras pestañas.
- **Las muestras no van por SSE.** `GET …/executions/{id}/metrics` devuelve la serie de todos los nodos de la ejecución, con su fuente, sus unidades, los límites y los nombres de contadores declarados por cada nodo (`components[].counters`) y los valores acumulados de cada muestra (`samples[].counters`), con `from`, `to`, `after` y `limit` (máximo 1000). Una sola lectura cubre todos los nodos, así que observar muchos cuesta una petición. El cursor es el id de la muestra, que solo escribe el colector, así que sus ids se confirman en orden. Solo la lee el propietario. La página pide lo nuevo cada 5 s mientras la ejecución sigue activa y la pestaña está visible, y hace una última lectura al terminar. La misma ruta sirve para recargar y para consultar después de Stop. Así las muestras no comparten el cursor único del SSE ni su lote de 200 eventos, y como solo cambian cada 5 s, preguntar no añade un retraso apreciable.
- **Ausente no es cero.** Una lectura fallida se guarda con los valores vacíos y la gráfica muestra un hueco; un contador que no se pudo leer queda ausente del mapa `counters` y el inspector muestra «No reading», distinto de `0`. Docker imprime `0.00%` y `0B / 0B` para un contenedor parado, y eso también se guarda como ausente; un `0` de un contenedor en marcha es un cero real. Un resultado incompleto se muestra como incompleto.

```json
{
  "id": 14,
  "componentKey": "3f0c8a1e-5b7d-4c2a-9f1e-2d6b8a4c7e10",
  "at": "2026-10-30T18:42:10Z",
  "cpuPercent": 4.2,
  "memoryBytes": 134217728,
  "counters": {
    "requests": 50,
    "errors": 0,
    "cache_hits": 45,
    "cache_misses": 5,
    "cache_errors": 0,
    "database_queries": 6
  }
}
```

## 12. Snapshot e historial

Al reservar la ejecución, Infracture congela en el `Execution snapshot` todo lo necesario para explicar después qué se ejecutó:

| Contenido | Por qué |
| --- | --- |
| Revisión del escenario: nodos, conexiones y `Workload` | Es el diseño exacto que se validó. |
| Versión del contrato de cada nodo | Permite interpretar sus parámetros aunque el contrato cambie después. |
| Imagen y digest de cada servicio | Identifica el código que corrió. |
| `ExecutionPlan` compilado, sin secretos | Es la configuración real aplicada. Recalcularlo con una release posterior daría otro plan. |
| Versión de Infracture | Sitúa la ejecución en el tiempo del producto. |

Las métricas y eventos apuntan a `ExecutedComponent` y `ExecutedConnection`, no a los nodos editables. Así, editar o borrar nodos del canvas no altera el historial ([ADR 0004](adr/0004-ejecuciones-ligadas-a-una-revision-inmutable.md)).

Retención inicial, configurable (`infracture.execution.retention.logs`, `.events`, `.metrics`, `.purge-interval`) y contada desde el fin de la ejecución (`released_at`, solo sobre ejecuciones liberadas; #96):

| Dato | Se conserva |
| --- | --- |
| Logs resumidos (`LOG`) | 7 días desde `released_at` |
| Métricas (`MetricSample`) y eventos (`EVENT`, `STATE`) | 30 días desde `released_at` |
| Resumen, snapshot e identidades ejecutadas | Hasta borrar el escenario, el proyecto o la cuenta |

La purga (`EvidenceRetentionService`) borra por lotes acotados mediante SQL nativo solo las filas de ejecuciones liberadas cuyo plazo haya vencido y anota `logs_purged_at`, `events_purged_at` o `metrics_purged_at` únicamente en las ejecuciones que tuvieron filas purgadas, de modo que la API y la interfaz distinguen entre evidencia caducada, nunca recogida, valor cero, lectura ausente y error de consulta. El historial propio se consulta con `GET /api/v1/executions` (paginado, filtrable y ordenable en base de datos), el detalle inmutable con `GET …/executions/{id}` y las páginas acotadas de eventos o logs con `GET …/executions/{id}/event-page` (#95). Las ejecuciones reservadas con el esquema anterior sin `scenario_name` congelado muestran como respaldo el nombre actual del escenario.

## 13. Recorridos de ejemplo

### 13.1 Caché con `CACHE_ASIDE`

Redis no se conecta a PostgreSQL. Es el servicio quien coordina los dos:

![Lectura con caché](images/execution-architecture/14-lectura-con-cache.png)

Al leer un ítem (`GET /items/{id}`), el servicio consulta la clave `item:<host-bd>:<id>` en Redis (con espacio de nombres por base de datos para permitir compartir Redis entre bases de datos distintas): si acierta responde con `X-Cache: HIT` sin consultar PostgreSQL; si falla (`X-Cache: MISS`), consulta PostgreSQL y rellena Redis con el TTL configurable del contrato (`cacheTtlSeconds`, 1–600 s, por defecto 60 s, pasado como `CACHE_TTL_SECONDS`); si Redis falla o contiene JSON corrupto, cuenta `cache_errors` (nunca `cache_misses` ni `cache_hits`) y recurre a PostgreSQL (`X-Cache: BYPASS`). Al modificar un ítem (`PUT /items/{id}`), aplica borrar → escribir → borrar: invalida primero en Redis (si falla, responde `503` sin tocar PostgreSQL), actualiza PostgreSQL y vuelve a invalidar en Redis para cerrar lecturas concurrentes (manteniendo la carrera residual clásica de cache-aside acotada por el TTL). Las evidencias muestran cómo los `cache_misses` se estabilizan mientras suben los `cache_hits`.

### 13.2 Tareas con RabbitMQ y almacenamiento opcional de resultados

![Cola de tareas](images/execution-architecture/15-cola-de-tareas.png)

Sin Worker, las tareas se acumulan en la cola. Mientras se procesa, un mensaje está sin confirmar. Tras el `ACK`, RabbitMQ lo elimina. Si el Worker desaparece antes de confirmar, el mensaje vuelve a la cola.

Cuando el Worker conecta su puerto opcional `result` (`0..1`, rechazando dos destinos o PostgreSQL + Redis con `TOO_MANY_CONNECTIONS`), `demo-app` despacha por el esquema de `RESULT_URL` sin activar los beans de `ItemStore`/`ItemCache` del rol `http`:

- **PostgreSQL (`postgresql://`, #104).** Al arrancar crea de forma idempotente (bajo `pg_advisory_xact_lock` propio, distinto al de `items`) la tabla `task_results(task_id VARCHAR(255) PRIMARY KEY, sequence BIGINT, worker VARCHAR(100) NOT NULL, attempts INTEGER NOT NULL, processed_at TIMESTAMPTZ NOT NULL)`. Cada tarea completada ejecuta un `INSERT … ON CONFLICT (task_id) DO NOTHING` en autocommit antes del `ACK` manual, con *timeouts* acotados (`connectionTimeout=1000 ms`, `validationTimeout=750 ms`, `connectTimeout=1 s`, `socketTimeout=1 s`) para mantener `/health` (`db`) por debajo de la sonda de 2 s y el apagado por debajo de 4 s.
- **Redis (`redis://`, #105).** Verifica conectividad con `PING` al arrancar y escribe JSON controlado con `SET result:<taskId> <json> NX EX 1800` (`RESULT_TTL_SECONDS=1800`, 30 min coherente con `volatile-lru` y la duración máxima del experimento), sin comandos arbitrarios y sin colisionar con `item:<host-bd>:<id>` de `CACHE_ASIDE` si ambos comparten Redis (comparten el límite de 64 MB). Lettuce usa `commandTimeout=1 s`, `connectTimeout=1 s` y `REJECT_COMMANDS` al desconectar para no aplicar en diferido escrituras ya contabilizadas como fallidas.
- **Fallos, idempotencia y límites conocidos.** Un fallo de escritura nunca envía `ACK` ni cuenta en `tasks_completed`: incrementa `results_write_failed` y entra en los reintentos acotados (`x-attempt`) hasta `maxAttempts`, enrutando a `infracture.tasks.failed` tras confirmación del broker. Una redelivery duplicada (`ON CONFLICT DO NOTHING` / `SET NX` devuelve `false`) confirma la tarea y suma `tasks_completed` sin duplicar `results_written`. Como límite propio de entrega *at-least-once*, si expira un *timeout* de red tras aplicarse la escritura en el almacén, el intento cuenta en `results_write_failed` y el reintento posterior encuentra la clave/fila ya escrita sin incrementar `results_written` (que queda una unidad por debajo del almacenamiento real). Todos los resultados residen en almacenamiento temporal (`tmpfs`, D1) y desaparecen al pulsar `Stop`.

### 13.3 Cadena de servicios

![Cadena de servicios y acumulación de latencia](images/execution-architecture/15b-cadena-de-servicios.png)

La carga solo conoce `gateway-api` (`DOWNSTREAM_HTTP`). Este conoce `orders-api` por la variable `DOWNSTREAM_URL` que le genera Infracture y aplica su propio `downstreamTimeoutMs` (100–9000 ms, por defecto 3000 ms), mientras `orders-api` conoce `orders-db`. Además de componer `GET /`, `DOWNSTREAM_HTTP` hereda las capacidades de su destino (`forwardsCapabilities=true`) y reenvía una lista blanca fija de rutas (`GET /items/{id}`, `POST /items`, `PUT /items/{id}` y `POST /tasks`, con cuerpo acotado a 16 KiB y preservando solo `Content-Type`, `Location` y `X-Cache`), por lo que una cadena `Load Balancer → DOWNSTREAM_HTTP → CACHE_ASIDE → Redis + PostgreSQL` admite `REPEATED_READ` y `WEIGHTED_CRUD` y permite estudiar la acumulación de latencia y los timeouts (`504`) de extremo a extremo.

## 14. Load Balancer

El Load Balancer es el sexto `ComponentType` de 0.1.0 (#144). Se ejecuta con la imagen controlada `infracture/load-balancer:0.1.0` (`load-balancer/`, basada en `haproxy:3.2.26-alpine` fijada por digest y con el usuario no privilegiado `haproxy`), cuya entrada fija `/run.sh` escribe en `/tmp/haproxy.cfg` (`tmpfs`, sin volúmenes) la configuración generada en Java por `LoadBalancerDriver` y lanza `exec haproxy -db -f /tmp/haproxy.cfg`. El usuario nunca aporta configuración libre de HAProxy ni ningún texto libre de usuario entra en la configuración (los servidores se identifican por su nombre interno `c-<uuid>`).

![Load Balancer](images/execution-architecture/16-load-balancer.png)

| Elemento | Diseño |
| --- | --- |
| Perfiles | `ROUND_ROBIN` (`balance roundrobin`) y `LEAST_CONNECTIONS` (`balance leastconn`), contrato v1. |
| Puerto | `backends`, que pide `HTTP` y admite de `1` a `10` conexiones (`LoadBalancerDefinition.MAX_BACKENDS`). |
| Capacidades | `ScenarioValidator.offeredCapabilities` ([sección 8.5](#85-resolución-dinámica-de-capacidades-offeredcapabilities), replicado en el lienzo) calcula `HTTP` más la intersección de las capacidades comunes de **todos** sus backends mediante DFS memoizada con guarda de ciclos. Con dos `CACHE_ASIDE` ofrece `HTTP`, `RESOURCE_READ` y `RESOURCE_WRITE` (válido para `REPEATED_READ` y `WEIGHTED_CRUD`); con mezcla `CACHE_ASIDE` + `STATELESS` solo ofrece `HTTP`. Si un backend tiene perfil desconocido devuelve `null` para no fabricar un error secundario en la carga. |
| Parámetros | Enteros acotados: `healthCheckIntervalMs` (`500`–`30000`, inicial `2000`), `unhealthyThreshold` (`1`–`10`, inicial `2`, `fall`) y `healthyThreshold` (`1`–`10`, inicial `2`, `rise`). |
| Configuración HAProxy | `nbthread 1`, `maxconn 2000`, `hard-stop-after 5s`, `option redispatch 1`, `retries 2` (solo ante fallo de conexión), `timeout check 2s`, `resolvers docker` (`parse-resolv-conf`, `hold valid/nx 2s`, `init-addr libc,none`), comprobación activa `GET /health` esperando `200` y listener `:8404` solo para `/health` y `/metrics` (`prometheus-exporter`). |
| Tolerancia a caída (D3) | Durante el arranque todos los backends deben quedar sanos (`depends_on: service_healthy`). Ya en `RUNNING`, `ExecutionReconciler` tolera que un backend pase a `EXITED` o `UNHEALTHY` solo si no es objetivo directo del `Workload`, todos sus entrantes son puertos `backends` de `LOAD_BALANCER` y cada balanceador sigue activo con al menos otro backend `HEALTHY`. Si cae el último backend sano, la ejecución falla. |
| Evidencias | `GET /` sobre `:8080` como respuesta real reenviada y métricas Prometheus en `:8404/metrics?scope=backend&scope=server`: `requests` (`COUNTER`), `active_backends` (`GAUGE`) y, con `subject` UUID por backend, `backend:<uuid>:requests` (`COUNTER`) y `backend:<uuid>:up` (`GAUGE`, unidad `state` filtrando `state="UP"`). El inspector muestra cada backend con su nombre congelado (`subjectLabel`), estado `UP`/`DOWN` y tráfico. |

**Notas operativas y límites conocidos:**

- **Parada de contenedor vs. fallo de `/health`.** Al detener un contenedor con `docker stop`, el DNS embebido de Docker deja de resolver su nombre y HAProxy lo marca `MAINT` (antes de agotar `unhealthyThreshold`), que el filtro `state="UP"` muestra como `DOWN` en la interfaz. `unhealthyThreshold` actúa sobre backends en marcha cuyo `/health` falla; al rearrancar el contenedor (`docker start`), `resolvers docker` re-resuelve su nueva IP y `healthyThreshold` (`rise`) controla su reincorporación a `UP`.
- **Almacenes compartidos frente a separados.** Con varios backends `CACHE_ASIDE` o `DATABASE_CRUD`, `REPEATED_READ` funciona con bases de datos compartidas o separadas porque cada PostgreSQL se inicializa de forma idempotente con los 1.000 ítems fijos (`PostgresqlDefinition.INITIAL_ITEMS`); en cambio, `WEIGHTED_CRUD` crea ítems nuevos que solo son visibles desde todos los backends si comparten el mismo PostgreSQL (y Redis, para evitar lecturas obsoletas tras un `PUT`).
- **Parada de un backend individual.** Hasta que lleguen los fallos controlados de la [sección 15](#15-evolución-fuera-de-la-fase-3), detener o arrancar un backend durante un experimento se realiza con `docker stop`/`docker start` filtrando por las etiquetas de ejecución y componente.

Con el modelo de capacidades, el Load Balancer no obliga a cambiar el HTTP Service ni el `Workload`. Basta con declarar su contrato y escribir su driver.

## 15. Evolución fuera de la Fase 3

Estas piezas no forman parte de 0.1.0. El diseño actual las deja preparadas sin construirlas. Las dos primeras son de la Fase 4 y su comportamiento lo fija la [spec de la Fase 4](PHASE_4_SPEC.md), que manda sobre esta tabla:

| Pieza futura | Qué haría | Qué la deja preparada |
| --- | --- | --- |
| Fallos controlados | Parar, reiniciar o pausar un nodo e introducir latencia en una conexión con Toxiproxy. | Las direcciones de las dependencias ya llegan por variable de entorno, así que el compilador podrá apuntarlas a un proxy sin tocar las imágenes. |
| Análisis de impacto | Calcular con un recorrido en anchura (BFS) qué nodos se ven afectados por un fallo. | El grafo ya es acíclico y sus dependencias están explícitas. |
| Laboratorios guiados | Escenarios con objetivos, pistas y evaluación. | El snapshot y las evidencias ya identifican qué se ejecutó y qué se midió. |
| Una ejecución por usuario | Que cada usuario tenga su propio experimento en marcha, con un límite global, en Infracture Cloud. | La reserva ya es un índice único parcial: basta con cambiar su clave a `owner_id` ([ADR 0015](adr/0015-una-ejecucion-por-instancia-en-local.md)). |
| Otros destinos de ejecución | Traducir el mismo plan a Kubernetes. | El `ExecutionPlan` usa conceptos comunes (servicios, salud, dependencias, etiquetas) y el `RuntimeEngine` está aislado. |

## 16. Mapa al código

El backend es un monolito modular ([ADR 0018](adr/0018-monolito-modular-con-spring-boot.md)). Cada módulo sigue las capas `api`, `application`, `domain` y `persistence`.

![Mapa al código](images/execution-architecture/17-mapa-al-codigo.png)

| Pieza | Módulo | Estado |
| --- | --- | --- |
| `ComponentTemplate`, lectura del catálogo | `catalog` | Implementado. |
| `ContractCatalog`, `ProfileContract`, `ParameterContract` | `catalog` | Implementado para los seis tipos (#79, #107), con metadatos completos (`label`, `unit`, `description`, `defaultValue`), puertos con `forwardsCapabilities` y cuotas medidas. |
| Guardado del grafo con revisión esperada | `project` | Implementado (#79). |
| `Connection`, puertos y capacidades | `project`, `catalog` | Implementado (#80, #107). |
| `ScenarioValidator`, `ValidationIssue` | `project` | Implementado (#81, #144, #107), incluida la cuota de componentes ejecutables (`SCENARIO_COMPONENT_LIMIT_EXCEEDED`), el aviso `SINGLE_BACKEND` y la resolución de capacidades por `forwardsCapabilities`. |
| `Workload`, `WorkloadContract`, `ExecutedWorkload` | `project`, `catalog`, `execution` | Implementado para los cuatro perfiles (`CONSTANT_HTTP` #87, `REPEATED_READ` #98, `WEIGHTED_CRUD` #99 y `TASK_PRODUCER` #102), con su panel en el lienzo, suma declarativa de pesos, `GET /api/v1/workload-profiles`, versión de contrato congelada y resumen por operación. Cada perfil es un bean ordenado que registra `ContractCatalog`. |
| Motor: `PlanCompiler`, drivers, `RuntimeEngine`, `ExecutionReconciler` | `execution` | Implementado para los seis tipos: HTTP Service (`STATELESS` #86, `DATABASE_CRUD` con PostgreSQL #97, `CACHE_ASIDE` con Redis #100, `QUEUE_PRODUCER` con RabbitMQ #101 y cadenas acíclicas `DOWNSTREAM_HTTP` #106), Worker `CONSUMER` (#103, con almacenamiento opcional de resultados en PostgreSQL #104 o Redis #105) y Load Balancer (`ROUND_ROBIN` y `LEAST_CONNECTIONS` con HAProxy #144 y tolerancia D3 ante caída de un backend redundante). Cada driver declara sus perfiles y puertos soportados (`ports()`) y `Run` pregunta al compilador. |
| Eventos, logs y SSE: `ExecutionEvent`, `ExecutionJournal`, `ExecutionEventStream` | `execution` | Implementado (#92). |
| CPU, memoria y contadores: `TelemetryCollector`, `CounterScraper`, `MetricSample`, `ExecutionMetricsService` | `execution` | Implementado (#93, #97, #100, #101, #103, #104, #105, #106, #144): CPU y memoria de todos los nodos, `CounterScraper` con filtrado opcional por etiquetas Prometheus y métricas tipadas (`COUNTER`/`GAUGE` con unidad y `subject` opcional) del HTTP Service, RabbitMQ, Worker y Load Balancer (tráfico agregado, `active_backends` y tráfico/estado `UP`/`DOWN` por backend). |
| Historial: `ExecutionHistoryController`, `ExecutionHistoryService` | `execution` | Implementado: lista de ejecuciones terminadas, su detalle y la retención por plazos. |
| Load Balancer | `catalog`, `execution`, `load-balancer/` | Implementado (#144). |

Lo que hace cada clase, y quién la usa, está en el [mapa del código](CODE_MAP.md).

## 17. Decisiones y referencias

### Decisiones que fijan este diseño

| ADR | Decisión |
| --- | --- |
| [0003](adr/0003-catalogo-controlado-con-contratos-versionados.md) | Catálogo controlado con contratos. |
| [0004](adr/0004-ejecuciones-ligadas-a-una-revision-inmutable.md) | Ejecuciones ligadas a una revisión inmutable. |
| [0005](adr/0005-recuperacion-sin-reanudacion-automatica.md) | Recuperación sin reanudación automática. |
| [0010](adr/0010-una-sola-version-ejecutable-del-contrato.md) | Una sola versión ejecutable del contrato. |
| [0011](adr/0011-puertos-con-nombre-que-piden-capacidades.md) | Puertos con nombre que piden capacidades. |
| [0012](adr/0012-la-carga-es-un-workload-del-escenario.md) | La carga es un `Workload` del escenario. |
| [0013](adr/0013-motor-de-ejecucion-con-docker-compose.md) | Motor de ejecución con Docker Compose. |
| [0015](adr/0015-una-ejecucion-por-instancia-en-local.md) | Una ejecución por instancia en Infracture Local. |
| [0016](adr/0016-limites-de-la-carga-constant-http.md) | Límites de la carga `CONSTANT_HTTP`. |
| [0017](adr/0017-eventos-de-ejecucion-por-sse-con-aviso-de-postgresql.md) | Eventos de ejecución por SSE con aviso de PostgreSQL. |
| [0025](adr/0025-bucle-de-reconciliacion-con-bloqueo-de-fila.md) | Bucle de reconciliación con una vuelta programada y bloqueo de fila. |
| [0026](adr/0026-la-causa-de-parada-mas-grave-decide-el-resultado.md) | La causa de parada más grave decide el resultado. |
| [0027](adr/0027-ejecuciones-abiertas-por-un-proceso-anterior.md) | Ejecuciones abiertas por un proceso anterior. |
| [0028](adr/0028-reintentos-de-la-limpieza.md) | Reintentos de la limpieza y etiqueta de instancia. |
| [0029](adr/0029-tiempo-limite-fijado-por-el-servidor.md) | Tiempo límite fijado por el servidor. |
| [0030](adr/0030-contenedores-sin-privilegios.md) | Contenedores sin privilegios para la plataforma y el experimento. |
| [0034](adr/0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md) | Borrado en dos pasos, con la propia fila como trabajo pendiente. |
| [0035](adr/0035-carga-de-ejemplos-con-registro-propio.md) | Carga de ejemplos configurable, con registro propio de lo ya cargado. |

### Referencias para aprender

- [Docker Compose: servicios, `depends_on` y `healthcheck`](https://docs.docker.com/reference/compose-file/services/)
- [Docker Compose: `up --wait`](https://docs.docker.com/reference/cli/docker/compose/up/)
- [Docker: redes de contenedores](https://docs.docker.com/engine/network/)
- [HAProxy: listas de control de acceso](https://docs.haproxy.org/3.2/configuration.html#7)
- [OASIS TOSCA: requirements y capabilities](https://docs.oasis-open.org/tosca/TOSCA/v2.0/TOSCA-v2.0.html)
- [Kubernetes: el patrón controlador](https://kubernetes.io/docs/concepts/architecture/controller/)
- [Grafana k6: ejecutar pruebas de carga](https://grafana.com/docs/k6/latest/get-started/running-k6/)
- [HAProxy: comprobaciones de salud](https://www.haproxy.com/documentation/haproxy-configuration-tutorials/reliability/health-checks/)
- [Spring Boot Actuator: salud y métricas](https://docs.spring.io/spring-boot/reference/actuator/endpoints.html)
- [Redis: tipos de datos](https://redis.io/docs/latest/develop/data-types/)
- [RabbitMQ: Work Queues con Java](https://www.rabbitmq.com/tutorials/tutorial-two-java)
- [Toxiproxy: simulación de condiciones de red](https://github.com/Shopify/toxiproxy)
- [Google SRE: monitorización de sistemas distribuidos](https://sre.google/sre-book/monitoring-distributed-systems/)
- [Leslie Lamport: The TLA+ Home Page](https://lamport.azurewebsites.net/tla/tla.html)
- [Learn TLA+](https://learntla.com/)
- [Newcombe et al.: How Amazon Web Services Uses Formal Methods (CACM, 2015)](https://lamport.azurewebsites.net/tla/formal-methods-amazon.pdf)
