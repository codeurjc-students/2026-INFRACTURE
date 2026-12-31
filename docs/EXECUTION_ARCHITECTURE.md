# Arquitectura de ejecución de Infracture

[Volver al README principal](../README.md)

Este documento es la referencia técnica de extremo a extremo de cómo funciona Infracture por dentro: cómo arranca la plataforma, cómo se validan y compilan los escenarios del lienzo, cómo el backend orquesta contenedores Docker a través de un proxy restringido, qué hace cada bucle despertable y tarea `@Scheduled`, cómo avisa PostgreSQL mediante `LISTEN`/`NOTIFY`, qué consume cada vista del frontend y qué ejecuta realmente cada imagen del experimento.

Describe la implementación actual en el repositorio (rama `main`, `0.2.0-SNAPSHOT` sobre lo publicado en **Infracture Local `0.1.0`**: catálogo de seis tipos, cuatro perfiles de carga, motor Docker Compose, fallos controlados de parada y arranque de componentes, observabilidad, historial y borrado en dos pasos). El resto de piezas de la Fase 4 —duración programada, pausa, latencia con Toxiproxy, CPU dinámica y análisis de impacto— figuran en la [spec de la Fase 4](PHASE_4_SPEC.md) y aquí se indica qué deja preparado el diseño actual. El vocabulario sigue el [glosario](../GLOSSARY.md), las decisiones de arquitectura viven en [`docs/adr/`](adr/) y el índice clase por clase está en el [mapa del código](CODE_MAP.md).

> **Diagramas editables.** Todos los diagramas de esta referencia están hechos en **Excalidraw** (`.excalidraw` editables con flechas enlazadas junto a sus PNG `@2x` en [`docs/images/execution-architecture/`](images/execution-architecture/)). El diagrama de estados completo de la [sección 7.4](#74-verificación-formal-del-ciclo-de-vida-con-tla) se genera directamente a partir del modelo formal en TLA+.

## Índice

- [1. Visión general: de un grafo en el lienzo a un experimento en Docker](#1-visión-general-de-un-grafo-en-el-lienzo-a-un-experimento-en-docker)
- [2. Arquitectura de despliegue, `docker-proxy` y secuencia de arranque](#2-arquitectura-de-despliegue-docker-proxy-y-secuencia-de-arranque)
- [3. El catálogo controlado: contratos, perfiles, puertos, capacidades y carga](#3-el-catálogo-controlado-contratos-perfiles-puertos-capacidades-y-carga)
- [4. Escenario, guardado concurrente y algoritmos de validación](#4-escenario-guardado-concurrente-y-algoritmos-de-validación)
- [5. Compilación del plan, drivers, secretos efímeros y confinamiento](#5-compilación-del-plan-drivers-secretos-efímeros-y-confinamiento)
- [6. Orquestación: quién avisa a quién, `Run`, bucles despertables y `ExecutionReconciler`](#6-orquestación-quién-avisa-a-quién-run-bucles-despertables-y-executionreconciler)
- [7. Ciclo de vida, causas de parada, recuperación y borrado en dos pasos](#7-ciclo-de-vida-causas-de-parada-recuperación-y-borrado-en-dos-pasos)
- [8. Observabilidad: eventos, `LISTEN`/`NOTIFY`, SSE, métricas y vistas del frontend](#8-observabilidad-eventos-listennotify-sse-métricas-y-vistas-del-frontend)
- [9. Anatomía interna de las imágenes del experimento (plano de datos)](#9-anatomía-interna-de-las-imágenes-del-experimento-plano-de-datos)
- [10. Snapshot inmutable, historial y política de retención](#10-snapshot-inmutable-historial-y-política-de-retención)
- [11. Mapa del código, fronteras entre módulos y evolución futura](#11-mapa-del-código-fronteras-entre-módulos-y-evolución-futura)

---

## 1. Visión general: de un grafo en el lienzo a un experimento en Docker

Infracture no deja al usuario escribir imágenes Docker, comandos ni código arbitrario. Ofrece un **catálogo cerrado** de seis tipos de componente (`HTTP_SERVICE`, `WORKER`, `POSTGRESQL`, `REDIS`, `RABBITMQ` y `LOAD_BALANCER`) cuyo comportamiento y métricas conoce de antemano. La variedad de experimentos sale de combinar esos bloques, elegir un **perfil** y parámetros enteros acotados para cada nodo, unirlos por **puertos** compatibles y aplicarles una **carga** (`Workload`).

![Del lienzo al historial: qué dispara cada etapa](images/execution-architecture/01-flujo-extremo-a-extremo.png)

### Un experimento concreto de principio a fin (`k6 → orders-api → PostgreSQL`)

Antes de entrar en cada pieza, conviene seguir un ejemplo real desde el clic hasta el historial:

1. **Guardar y validar.** El usuario coloca `orders-api` (`HTTP_SERVICE`, perfil `DATABASE_CRUD`), lo conecta por su puerto `database` a `orders-db` (`POSTGRESQL`) y configura una carga `REPEATED_READ` de 10 req/s sobre `orders-api`. Al guardar (`PUT .../graph`), PostgreSQL incrementa `scenarios.revision` y `ScenarioValidator` confirma que no hay ningún `ERROR`.
2. **Pulsar `Run`.** El navegador envía `POST .../executions` con esa revisión exacta. `ExecutionService.run` bloquea la cuenta y el escenario, vuelve a validar, congela el escenario en `executed_components`, `executed_connections` y `executed_workloads`, compila el `ExecutionPlan` en JSONB (sin contraseñas) y responde **`202 Accepted`** en fase `RESERVED`. **Todavía no existe ningún contenedor.**
3. **El navegador abre `Live` y el reconciler arranca Docker.** El navegador pasa a `/scenarios/:id/live`, carga el estado inicial y abre un flujo SSE (`GET .../executions/{id}/events`). Al confirmarse el *commit* de `Run`, un evento de Spring (`ExecutionWorkEvent`) despierta al instante a `ExecutionReconcilerLoop`, que detecta la fila `RESERVED`, pasa a `STARTING`, deriva en memoria la contraseña temporal de PostgreSQL, envía el manifiesto Compose por entrada estándar a `docker compose up -d --wait` (vía `docker-proxy`) y espera a que arranque primero `orders-db` (`pg_isready`) y después `orders-api` (`GET /health`).
4. **Carga, observación y tiempo real.** Cuando ambos están sanos, el reconciler conecta el backend a la red del experimento, lanza el contenedor `workload` (k6), guarda `RUNNING` con el plazo de 30 minutos y hace una sonda `GET /` a `orders-api`. Al confirmarse cada evento en `execution_events`, un trigger de PostgreSQL despierta al SSE y la vista `Live` muestra los cambios de fase y estado. En paralelo, `TelemetryCollector` recoge cada 5 s CPU, memoria (`docker stats`) y contadores Prometheus (`requests`, `database_queries`) solo mientras `ExecutionReconciler` indica que hay muestreo activo, y `Live` los consulta incrementalmente cada 5 s.
5. **Pulsar `Stop` e historial.** `POST .../stop` solo escribe `STOP_REQUESTED` en la fila y publica `ExecutionWorkEvent` tras el *commit*. El reconciler despierta al instante, detiene k6 para leer su línea `INFRACTURE_SUMMARY`, ejecuta `down -v`, barre cualquier resto por etiquetas, marca la ejecución `RELEASED` (`COMPLETED`) y publica `DeletionWorkEvent`. El SSE envía `PHASE/RELEASED` y cierra; `Live` redirige automáticamente a `Runs`, donde queda el historial inmutable, y el escenario vuelve a ser editable.

### Dos planos y tres garantías

Durante un experimento trabajan dos planos bien separados:

| Plano | Quién lo ejecuta | Responsabilidad real |
| --- | --- | --- |
| **Plano de control** | Backend Spring Boot (`ExecutionService`, `ExecutionReconciler`, `TelemetryCollector`, `ExecutionEventStream`) | Reservar la revisión, compilar el plan, llamar a Docker vía `docker-proxy`, vigilar salud, recoger logs/métricas y servir la API y el SSE al navegador. |
| **Plano de datos** | Contenedores temporales del experimento (`load-generator`, `load-balancer`, `demo-app`, PostgreSQL, Redis, RabbitMQ) | Intercambiar tráfico real HTTP, SQL, Redis y AMQP dentro de la red aislada `<proyecto>_exec`. El backend nunca ejecuta las peticiones de la carga ni la lógica de negocio del escenario. |

Todo el diseño se apoya en tres invariantes comprobadas en PostgreSQL, en pruebas automatizadas y en TLA+:

- **El contrato manda.** El frontend, el validador y el compilador leen las mismas definiciones de `ContractCatalog`.
- **Se ejecuta exactamente lo validado.** `Run` congela el escenario en tablas `executed_*` e impide editarlo hasta que Docker queda limpio ([ADR 0004](adr/0004-ejecuciones-ligadas-a-una-revision-inmutable.md)).
- **Nada queda abandonado.** Todos los recursos Docker llevan `io.infracture.instance` e `io.infracture.execution`, y ninguna ejecución pasa a `RELEASED` mientras siga existiendo algún recurso con esas etiquetas.

### Vocabulario esencial

| Término | Significado en el código | Dónde vive |
| --- | --- | --- |
| `ComponentType` | Familia de comportamiento ejecutable (6 valores fijos). | Enum `ComponentType` + `CHECK` en `components` y `component_template`. |
| `Template contract` | Reglas de un tipo: perfiles, parámetros `[min..max]`, puertos y capacidades. | Beans `ComponentTypeDefinition` en `ContractCatalog`. |
| `ComponentTemplate` | Ficha del catálogo (nombre visible, `enabled`, configuración inicial). Una por tipo. | Tabla `component_template`. |
| `Component` | Nodo editable en el lienzo con UUID estable (`componentKey`). | Tabla `components`. |
| `Connection` | Arista dirigida `(sourceKey, port, targetKey)` que significa «origen depende de destino». | Tabla `connections`. |
| `Workload` | Configuración de carga del escenario (objetivo, perfil, parámetros, semilla). No es un nodo. | Tabla `scenario_workload`. |
| `Scenario revision` | Entero creciente (`>= 1`) usado para concurrencia optimista y congelación. | Columna `scenarios.revision`. |
| `ValidationIssue` | Incidencia `ERROR` o `WARNING` con código estable, objetivo y campo opcional. | Devuelto por `ScenarioValidator`. |
| `Execution` | Experimento con fase (`Phase`), causa de parada (`StopCause`), resultado (`Outcome`) y plazo (`deadlineAt`). | Tabla `executions`. |
| `ExecutionPlan` | Plan tipado sin secretos (servicios, variables, sondas, métricas, límites y carga). | Columna `executions.plan` (JSONB). |
| `ExecutedComponent` | Copia congelada de un nodo dentro de una ejecución concreta. | Tabla `executed_components`. |

---

## 2. Arquitectura de despliegue, `docker-proxy` y secuencia de arranque

<a id="96-acceso-a-docker-desde-el-backend-contenedorizado"></a>

En la misma máquina conviven dos mundos independientes: **la plataforma** (siempre encendida, con usuarios, proyectos, escenarios e historial) y **el experimento** (efímero, creado al pulsar `Run` y destruido al terminar).

![Plataforma, proxy de Docker y experimento aislado](images/execution-architecture/02-arquitectura-despliegue-y-proxy.png)

Un matiz importante: **hay dos PostgreSQL distintos**. `platform-postgres` guarda los datos de Infracture en un volumen persistente de la plataforma; en cambio, el PostgreSQL que un usuario coloca en el lienzo es otro contenedor dentro de la red del experimento, con credenciales efímeras y un volumen propio etiquetado por ejecución (conserva los datos si el contenedor se reinicia durante el experimento y se elimina siempre al pulsar `Stop`, fallar o reiniciarse el backend, [ADR 0039](adr/0039-volumenes-etiquetados-para-datos-de-componentes.md)).

### 2.1 Empaquetado y modos de despliegue

La distribución empaqueta el frontend y el backend en una sola imagen multi-etapa ([`docker/Dockerfile`](../docker/Dockerfile)):

1. **Etapa `frontend-build` (Node.js Alpine):** compila la SPA de React Router (`ssr: false`) en `/src/frontend/build/client`.
2. **Etapa `backend-build` (Temurin JDK 25 Alpine):** compila el JAR de Spring Boot.
3. **Etapa final (Temurin JRE 25 Alpine):** instala únicamente `docker-cli`, `docker-cli-compose` y `curl`, copia `/app/app.jar`, `/app/static` y `/app/entrypoint.sh`, y ejecuta la JVM con el usuario sin privilegios `infracture:infracture`.

Dentro de Spring Boot, `SpaWebConfig` sirve `/assets/**` con caché inmutable de un año (`public, max-age=31536000, immutable`) y redirige las rutas de la SPA a `index.html` (`no-cache`) sin interceptar los prefijos de backend (`/api`, `/actuator`, `/v3`, `/swagger-ui`, `/error`, `/swagger-ui.html`). La compresión HTTP (`server.compression.enabled=true`) cubre HTML, JS, CSS, JSON y SVG, pero excluye `text/event-stream` para no retener eventos SSE en búferes.

Existen tres modos de despliegue:

| Modo | Fichero Compose | Qué corre | Puertos en `127.0.0.1` | TLS y cookies | Acceso a Docker |
| --- | --- | --- | --- | --- | --- |
| **Desarrollo en host** | [`compose.yaml`](../compose.yaml) (sin perfil `app`) | `platform-postgres` y `platform-storage` (RustFS) en Docker; Spring Boot (`./mvnw spring-boot:run`) y Vite (`npm run dev`) en el host | `5432` (PG), `9000`/`9002` (RustFS S3 y consola), `8080` (API), `5173` (Vite proxy `/api`) | HTTP plano; `secure-cookies=false` | Directo al socket Docker del host (sin `docker-proxy`). `backend-container` está vacío, así que no hay `GET /` ni `/metrics` de red interna. |
| **Desarrollo contenedorizado (`--profile app`)** | [`compose.yaml`](../compose.yaml) (`--profile app`) | Los anteriores + `docker-proxy` (monta `./docker/docker-proxy/haproxy.cfg:ro`, sin `tmpfs`) + `backend` (`infracture-backend`) sirviendo API y SPA | Igual que arriba + `8080` del contenedor `backend`. `docker-proxy` no publica puertos. | HTTP plano; `secure-cookies=false` | `DOCKER_HOST=tcp://docker-proxy:2375`. El backend sí entra en la red del experimento y recoge sondas y `/metrics`. |
| **Distribución final (OCI)** | [`docker/docker-compose.yml`](../docker/docker-compose.yml) (imágenes `:0.2` en `main`, `:0.1` en release `0.1.0`) y [`docker-compose-dev.yml`](../docker/docker-compose-dev.yml) | `platform-postgres`, `platform-storage` (sin consola web), `docker-proxy` (configuración embebida en `HAPROXY_CONFIG` escrita en `tmpfs: [/tmp]`), `infracture` (`infracture-app`) | **Solo `443 → 8443`** en `infracture`. Ni PG, ni RustFS ni `docker-proxy` publican puertos. | **HTTPS directo en Spring Boot (`:8443`)**, HTTP/2 y `secure-cookies=true`. | `DOCKER_HOST=tcp://docker-proxy:2375`. Todos los servicios con `restart: unless-stopped`. |

Cuando `SERVER_SSL_ENABLED=true`, [`docker/entrypoint.sh`](../docker/entrypoint.sh) admite un par PEM propio (`INFRACTURE_TLS_CERT_FILE` / `INFRACTURE_TLS_KEY_FILE`), configuración Spring SSL explícita o, por defecto, genera y reutiliza un almacén PKCS#12 autofirmado EC `secp256r1` (`CN=localhost`, `SAN=dns:localhost,ip:127.0.0.1`) en el volumen persistente `infracture-tls-data` (`/var/lib/infracture/tls`).

En los modos contenedorizados, `infracture` corre sin root (`USER infracture`) con `read_only: true`, `tmpfs: [/tmp]`, `DOCKER_CONFIG=/tmp/docker`, `cap_drop: [ALL]` y `security_opt: [no-new-privileges:true]`. `docker-proxy` también usa `read_only: true`, `cap_drop: [ALL]` y `no-new-privileges:true`, pero corre como `root` porque en Linux el socket del host pertenece a `root`. `platform-postgres` y `platform-storage` mantienen su configuración estándar de volumen persistente.

### 2.2 El cortafuegos del socket: `docker-proxy` (HAProxy)

El socket `/var/run/docker.sock` equivale a privilegios de administrador en el host. Para no montarlo en el backend ni recurrir a Docker-in-Docker (`--privileged`, segunda caché de imágenes y redes aisladas dentro de otro demonio), únicamente `docker-proxy` monta `/var/run/docker.sock` y expone `:2375` solo dentro de la red interna de Compose ([ADR 0013](adr/0013-motor-de-ejecucion-con-docker-compose.md)).

El backend apunta su CLI a `DOCKER_HOST=tcp://docker-proxy:2375`. [`docker/docker-proxy/haproxy.cfg`](../docker/docker-proxy/haproxy.cfg) (y su copia embebida en los Compose de distribución) procesa cada llamada HTTP en seis pasos:

1. **Entrada:** `frontend docker` escucha en `:2375` (IPv4 interna, sin publicar; `timeout client/server 10m`, `timeout connect 5s`).
2. **Normalización de versión:** `http-request set-var(txn.api) path,regsub(^/v[0-9.]+/,/)` quita el prefijo de versión (`/v1.51/containers/create` pasa a `/containers/create`).
3. **Clasificación con 13 ACLs cerradas:** comprueba `var(txn.api)` y el método HTTP contra la lista blanca derivada de las llamadas reales del motor.
4. **Autorización explícita:** solo las combinaciones listadas abajo pasan `http-request allow`.
5. **Rechazo por defecto:** cualquier otra llamada recibe `403 Forbidden`. Con `option httplog` y `option dontlog-normal`, el tráfico normal no llena el log pero cada `403` queda registrado en `stdout`.
6. **Reenvío:** las peticiones autorizadas llegan a `server docker /var/run/docker.sock`.

| Recurso | ACLs y rutas permitidas (`var(txn.api)`) | Métodos y condiciones | Uso en el motor |
| --- | --- | --- | --- |
| Motor | `/_ping`, `/version` | `GET`, `HEAD` | Comprobación inicial del CLI y healthcheck del proxy. |
| Contenedores (lectura) | `/containers/json`, `/containers/{id}/json`, `/containers/{id}/logs` | `GET` | `compose ps`, inspección y `compose logs`. |
| Estadísticas | `/containers/{id}/stats` | `GET` **y query exacta `stream=false`** | `docker stats --no-stream` (impide flujos continuos). |
| Contenedores (ciclo) | `/containers/create`, `/containers/{id}/(start\|stop\|kill)` | `POST` | `compose up`, `stop` y `down`. |
| Contenedores (borrado) | `/containers/{id}` | `DELETE` | `compose down` y barrido por etiquetas. |
| Redes | `/networks`, `/networks/{id}`; `/networks/create`, `…/(connect\|disconnect)`; `/networks/{id}` | `GET`, `POST`, `DELETE` | Red `exec` del experimento y unión temporal del backend. |
| Volúmenes | `/volumes`, `/volumes/{id}`; `/volumes/create`; `/volumes/{id}` | `GET`, `POST`, `DELETE` | `compose down -v` y limpieza de residuos. |
| Imágenes | `/images/{ref}/json`; `/images/create` | `GET`, `POST` | Inspección y descarga durante `compose up`. |
| **Todo lo demás** | `exec`, `build`, `attach`, `archive`, `events`, `info`, `swarm`, `pause`, `commit`, `DELETE /images/…`, `stats` sin `stream=false`… | **Bloqueado (`403 Forbidden`)** | Rechazado y registrado en el log del proxy. |

Como `archive` está bloqueado, el motor no usa `secrets` de Compose (que copian ficheros vía `archive`) y `compose up` siempre se invoca en segundo plano (`-d`, sin `attach`).

> **Qué protege y qué NO protege `docker-proxy`:** el proxy reduce la superficie de ataque impidiendo `exec`, `build`, `archive`, `swarm` y accesos accidentales, pero **filtra únicamente método HTTP, ruta y query, no el cuerpo JSON de `POST /containers/create`**. Además, montar `/var/run/docker.sock:ro` solo impide sustituir el fichero del socket, no convierte la API de Docker en solo lectura. Un proceso backend completamente comprometido podría seguir pidiendo contenedores con montajes del host: el confinamiento real depende tanto del proxy como de que los contenedores del experimento no ven el proxy ni el socket y nunca ejecutan código del usuario.

### 2.3 Red del experimento y unión temporal del backend (`--gw-priority -1`)

Cada ejecución crea su proyecto Compose `infracture-<instance>-exec-<id>` con una única red interna `<proyecto>_exec` y **ningún puerto publicado en el host en despliegues contenedorizados** (únicamente en desarrollo en host / tests JUnit, cuando `infracture.execution.backend-container` está vacío y la ejecución tiene rutas de proxy, el proxy publica un puerto efímero en `127.0.0.1` autenticado con `TOXIPROXY_AUTH_TOKEN`, [ADR 0041](adr/0041-proxy-de-conexiones-con-toxiproxy.md)). Cada nodo responde dentro de esa red por su nombre DNS `c-<componentKey>`.

Para configurar el proxy de conexiones, sondear `GET /` (`ServiceProbe`) y leer `/metrics` (`CounterScraper`) sin publicar puertos, `ComposeRuntimeEngine.up()` conecta el contenedor del propio backend a esa red (si `infracture.execution.backend-container` está configurado): cuando el plan incluye proxy, la unión ocurre **justo tras arrancar el proxy y antes de levantar los nodos** para poblar y verificar sus rutas; sin proxy, ocurre al terminar `up --wait`:

```sh
docker network connect --gw-priority -1 <proyecto>_exec <backend-container>
```

`--gw-priority -1` asigna la prioridad de puerta de enlace más baja para que Docker mantenga la ruta por defecto del backend en su red de plataforma (en Linux, sin esta bandera, las conexiones HTTP/SSE ya abiertas con el navegador pueden quedarse colgadas). Antes de `down -v`, `ComposeRuntimeEngine.down()` desconecta el backend con `docker network disconnect --force`, ya que Docker impide borrar una red con contenedores conectados.

> **Límite conocido en Docker Desktop:** si el backend se cae mientras sigue unido a una red de experimento y se desconecta de ella durante la recuperación al arrancar, Docker Desktop puede dejar de reenviar su puerto publicado en el host aunque el contenedor siga sano por dentro. La recuperación termina con normalidad y basta con reiniciar el contenedor (`docker restart infracture-backend` o `infracture-app`).

### 2.4 Qué ocurre exactamente al arrancar la plataforma

Al levantar Infracture, el arranque sigue un orden estricto para que no haya condiciones de carrera ni ejecuciones huérfanas:

1. **Dependencias de Compose:** arrancan primero `platform-postgres`, `platform-storage` y `docker-proxy` hasta superar sus `healthcheck`.
2. **Entrada y TLS (`docker/entrypoint.sh`):** si `SERVER_SSL_ENABLED=true`, prepara el certificado PEM o el PKCS#12 autofirmado en `/var/lib/infracture/tls` y lanza `exec java -jar /app/app.jar`.
3. **Esquema y catálogo:** Flyway aplica las migraciones pendientes y Hibernate valida el esquema (`ddl-auto=validate`). A continuación, `ContractCatalog` verifica que cada `ComponentType` tenga exactamente una definición y que ningún perfil de carga esté duplicado; si algo falla, Spring aborta el arranque.
4. **Claves y marcas de proceso:** `ExecutionCredentials` genera en memoria la clave aleatoria HMAC-SHA256 de 32 bytes; `ExecutionReconciler` registra `processStartedAt = clock.instant()`; `AdminInitializer` asegura el administrador inicial; `AvatarService` y `ProjectCoverService` limpian objetos huérfanos en S3; `ExampleLoader` carga ejemplos si está activado.
5. **Hilos de escucha, bucles despertables y tareas programadas:** `ExecutionEventSignal` abre su hilo virtual y su conexión JDBC dedicada ejecutando `LISTEN execution_events`; `ExecutionReconcilerLoop` y `DeletionReviewLoop` arrancan sus hilos virtuales despertables (`ReviewLoop`, `SmartLifecycle`); y Spring activa el planificador de dos hilos (`pool.size=2`) para `TelemetryCollector` (con guarda en memoria) y `EvidenceRetentionService`.
6. **Primera vuelta de recuperación:** al arrancar, `ExecutionReconcilerLoop` y `DeletionReviewLoop` ejecutan una revisión inmediata sin esperar plazo alguno; `ExecutionReconciler` detecta cualquier ejecución abierta con `createdAt < processStartedAt`, la marca `INTERRUPTION` y la limpia sin reanudarla, y `DeletionReviewLoop` retoma cualquier borrado pendiente.

---

## 3. El catálogo controlado: contratos, perfiles, puertos, capacidades y carga

<a id="4-el-catálogo-controlado"></a>
<a id="5-perfiles-puertos-y-capacidades"></a>

### 3.1 Tres niveles y versión única ejecutable

El catálogo separa qué cambia el código, qué toca el administrador y qué edita el usuario ([ADR 0003](adr/0003-catalogo-controlado-con-contratos-versionados.md)):

- **Nivel 1 — `ComponentType` y `TemplateContract` (código Java):** cada tipo tiene un único bean `ComponentTypeDefinition` registrado en `ContractCatalog`. Todos los parámetros son enteros acotados (`accept-float-as-int=false` rechaza decimales).
- **Nivel 2 — `ComponentTemplate` (tabla `component_template`):** seis fichas fijas, una por tipo. Desde `/api/v1/admin/component-templates`, el administrador solo puede renombrarlas (≤ 30 *code points* NFC) o activar/desactivarlas. Desactivar una ficha no borra nodos existentes, pero hace que `ScenarioValidator` emita `TEMPLATE_DISABLED` (`ERROR`) y bloquee `Run`.
- **Nivel 3 — `Component` (tabla `components`):** al crear un nodo en el lienzo se copia `initial_configuration` de su ficha. Su `templateKey` queda inmutable tras el primer guardado.

El backend solo ejecuta **la versión actual** de cada contrato ([ADR 0010](adr/0010-una-sola-version-ejecutable-del-contrato.md)). Cuando un contrato cambia (`V27`, `V31`), una migración Flyway actualiza `component_template` y `components` respetando valores ya guardados, mientras `executed_components` permanece congelado con su `contract_version` histórico.

### 3.2 Semántica de flechas, puertos, capacidades y orden de arranque

Cada perfil declara sus **puertos de salida** (nombre, etiqueta, capacidades aceptadas, cardinalidad `min..max` y banderas `consumes` y `forwardsCapabilities`) y las **capacidades que ofrece** ([ADR 0011](adr/0011-puertos-con-nombre-que-piden-capacidades.md)).

![Puertos, capacidades y orden de arranque en Docker Compose](images/execution-architecture/03-catalogo-contratos-y-capacidades.png)

- **Una flecha `A → B` significa siempre «A depende de B».** Así, las dependencias coinciden con el orden topológico de arranque en Docker Compose (`depends_on: condition: service_healthy`). En mensajería asíncrona, tanto `QUEUE_PRODUCER` («Publica en») como `WORKER` («Consume de», `consumes=true`) apuntan hacia RabbitMQ para que el broker arranque antes que ambos.
- **Puertos (OR) frente a carga (AND):** un puerto encaja si el destino ofrece **al menos una** capacidad aceptada (el puerto `result` del Worker acepta `SQL_DATABASE` o `KEY_VALUE`). Un `Workload` exige que su objetivo ofrezca **todas** sus capacidades requeridas.
- **Grafo acíclico dirigido (DAG, sin bucles de dependencias):** sin ciclos, las capas sin dependencias arrancan primero y la carga k6 siempre arranca la última.

| Capacidad | Qué significa | Quién la ofrece |
| --- | --- | --- |
| `HTTP` | Acepta tráfico HTTP en `:8080`. | Todos los perfiles de `HTTP_SERVICE` y `LOAD_BALANCER`. |
| `RESOURCE_READ` | Soporta `GET /items/{id}`. | `DATABASE_CRUD`, `CACHE_ASIDE`, y `DOWNSTREAM_HTTP` / `LOAD_BALANCER` cuyos destinos la compartan todos. |
| `RESOURCE_WRITE` | Soporta `POST /items` y `PUT /items/{id}`. | `DATABASE_CRUD`, `CACHE_ASIDE`, y `DOWNSTREAM_HTTP` / `LOAD_BALANCER` cuyos destinos la compartan todos. |
| `TASK_CREATE` | Soporta `POST /tasks`. | `QUEUE_PRODUCER`, y `DOWNSTREAM_HTTP` / `LOAD_BALANCER` cuyos destinos la compartan todos. |
| `SQL_DATABASE` | Base de datos relacional PostgreSQL. | `POSTGRESQL`. |
| `KEY_VALUE` | Almacén clave-valor Redis. | `REDIS`. |
| `MESSAGE_BROKER` | Broker de colas AMQP RabbitMQ. | `RABBITMQ`. |

### 3.3 Matriz completa de contratos de los seis tipos

Todo parámetro expone nombre, etiqueta, unidad opcional, descripción, rango entero cerrado `[min..max]` y valor por defecto en `GET /api/v1/component-templates` y `GET /api/v1/component-contracts`.

#### `HTTP_SERVICE` (`HttpServiceDefinition`, contrato `v2`)

Parámetros comunes a los cinco perfiles: `responseDelayMs` (`0–5000 ms`, defecto `0`), `responseJitterMs` (`0–5000 ms`, defecto `0`), `maxConcurrentRequests` (`1–20`, defecto `20`) y `errorRatePercent` (`0–100 %`, defecto `0`).

| Perfil | Parámetros extra `[min..max]` (defecto) | Puertos (`capacidad` · `min..max`) | Capacidades ofrecidas |
| --- | --- | --- | --- |
| `STATELESS` | Ninguno | Ninguno | `HTTP` |
| `DATABASE_CRUD` | Ninguno | `database` (`SQL_DATABASE` · `1..1`) | `HTTP`, `RESOURCE_READ`, `RESOURCE_WRITE` |
| `CACHE_ASIDE` | `cacheTtlSeconds` (`1–600 s`, defecto `60`) | `cache` (`KEY_VALUE` · `1..1`), `database` (`SQL_DATABASE` · `1..1`) | `HTTP`, `RESOURCE_READ`, `RESOURCE_WRITE` |
| `QUEUE_PRODUCER` | Ninguno | `queue` («Publica en», `MESSAGE_BROKER` · `1..1`) | `HTTP`, `TASK_CREATE` |
| `DOWNSTREAM_HTTP` | `downstreamTimeoutMs` (`100–9000 ms`, defecto `3000`) | `downstream` («Calls», `HTTP` · `1..1`, `forwardsCapabilities=true`) | `HTTP` + capacidades reenviadas del destino |

#### Resto de tipos de componente

| Tipo (contrato) | Perfiles | Parámetros `[min..max]` (defecto) | Puertos (`capacidad` · `min..max`) | Capacidades ofrecidas |
| --- | --- | --- | --- | --- |
| `WORKER` (`v3`) | `CONSUMER` | `processingMs` (`0–5000 ms`, `100`), `concurrency` (`1–20`, `1`), `failurePercent` (`0–100 %`, `0`), `maxAttempts` (`1–5`, `3`) | `queue` («Consume de», `MESSAGE_BROKER` · `1..1`, `consumes=true`); `result` (`SQL_DATABASE` o `KEY_VALUE` · `0..1`) | Ninguna |
| `POSTGRESQL` (`v2`) | `DEFAULT` | `queryDelayMs` (`0–1000 ms`, `0`) | Ninguno | `SQL_DATABASE` |
| `REDIS` (`v1`) | `DEFAULT` | Ninguno | Ninguno | `KEY_VALUE` |
| `RABBITMQ` (`v1`) | `DEFAULT` | Ninguno | Ninguno | `MESSAGE_BROKER` |
| `LOAD_BALANCER` (`v1`) | `ROUND_ROBIN`, `LEAST_CONNECTIONS` | `healthCheckIntervalMs` (`500–30000 ms`, `2000`), `unhealthyThreshold` (`1–10`, `2`), `healthyThreshold` (`1–10`, `2`) | `backends` (`HTTP` · `1..10`, `forwardsCapabilities=true`) | `HTTP` + intersección de sus backends |

### 3.4 La carga (`Workload`) y sus cuatro perfiles

<a id="7-la-carga-workload"></a>

La carga no es un nodo del catálogo sino una configuración opcional del escenario (`scenario_workload`, como máximo una por escenario, [ADR 0012](adr/0012-la-carga-es-un-workload-del-escenario.md)). Sin carga, el escenario se puede ejecutar con el aviso `NO_WORKLOAD`; si se borra el nodo objetivo, la clave foránea `ON DELETE SET NULL (target_key)` conserva los parámetros de carga y la validación señala `WORKLOAD_WITHOUT_TARGET`.

Todos los perfiles publican su contrato en `GET /api/v1/workload-profiles`, comparten `seed` (`0..2.147.483.647`, defecto `0`) y los tres parámetros de ritmo ([ADR 0016](adr/0016-limites-de-la-carga-constant-http.md)): `requestsPerSecond` (`1–50 req/s`, defecto `5`), `virtualUsers` (`1–20 VUs`, defecto `2`) y `durationSeconds` (`10–600 s`, defecto `60`).

| Perfil (contrato) | Requiere en objetivo (AND) | Parámetros extra y reglas | Tráfico que genera k6 |
| --- | --- | --- | --- |
| `CONSTANT_HTTP` (`v1`) | `HTTP` | Ninguno | `GET /` a tasa constante (`constant-arrival-rate`). |
| `REPEATED_READ` (`v2`) | `HTTP`, `RESOURCE_READ` | `datasetSize` (`1–1000`, defecto `10`; acotado a `PostgresqlDefinition.INITIAL_ITEMS = 1000`) | `GET /items/{id}` con secuencia reproducible por `(seed, iteración)` en `1..datasetSize`. Solo `200` cuenta como éxito. |
| `WEIGHTED_CRUD` (`v2`) | `HTTP`, `RESOURCE_READ`, `RESOURCE_WRITE` | `datasetSize` (`1–1000`, `10`), `readWeight` (`0–100 %`, `60`), `createWeight` (`0–100 %`, `20`), `updateWeight` (`0–100 %`, `20`). Regla: `read + create + update == 100` (`WEIGHTS_MUST_SUM_100`). | Mezcla `GET /items/{id}`, `POST /items` (`201`) y `PUT /items/{id}` (`200`) reutilizando hasta 50 IDs creados por VU y reportando `operation_summaries`. |
| `TASK_PRODUCER` (`v1`) | `HTTP`, `TASK_CREATE` | Ninguno | `POST /tasks` con `{"sequence": n}`. Solo `202 Accepted` cuenta como éxito. |

---

## 4. Escenario, guardado concurrente y algoritmos de validación

<a id="8-la-validación"></a>

### 4.1 Guardado completo del grafo, bloqueos y revisión esperada

El escenario se guarda entero en cada `PUT .../graph` ([ADR 0009](adr/0009-guardado-del-grafo-completo-con-revision-esperada.md)). `ScenarioService.saveGraph` usa `TransactionTemplate` para confirmar la transacción **antes** de regenerar la portada SVG en RustFS (`ProjectCoverService.refreshCover`):

1. **Bloqueo pesimista (`FOR UPDATE`):** `lockOwnScenario` bloquea la fila del escenario (`ScenarioRepository.findForUpdateByIdAndProjectId`), serializando `saveGraph` y `ExecutionService.run`.
2. **Comprobación de reserva:** si `ScenarioExecutionControl.isReserved(scenarioId)` es verdadero (`executions.existsByScenarioIdAndReleasedAtIsNull`), responde `409 Conflict`.
3. **Concurrencia optimista (`expectedRevision`):** si `expectedRevision != scenario.revision`, responde `409 Conflict` para no pisar otra pestaña. Si coincide, incrementa `revision` en `+1`.
4. **Validación estructural (`400 Bad Request`):** rechaza más de **50 componentes** (`MAX_COMPONENTS`) o **200 conexiones** (`MAX_CONNECTIONS`), claves nulas o duplicadas, nombres vacíos o > 30 *code points*, cambiar `templateKey` de un nodo ya guardado, crear un nodo nuevo con ficha deshabilitada, conexiones duplicadas o con extremos ajenos, un objetivo de carga inexistente o campos JSON desconocidos (`@JsonAnySetter`).
5. **Mutación y validación de contrato:** los nodos existentes conservan su entidad JPA y los eliminados salen por `orphanRemoval`. Tras `saveAndFlush`, `ScenarioValidator.validate` devuelve las `ValidationIssue` con **`200 OK`** aunque haya errores de contrato: nunca se pierde un borrador a medias.

### 4.2 Niveles de validación y forma de `ValidationIssue`

<a id="83-forma-de-una-incidencia"></a>

| Nivel | Cuándo se ejecuta | Qué comprueba | Efecto |
| --- | --- | --- | --- |
| **Estructural** | Al guardar (`PUT .../graph`) | Integridad de claves, límites de borrador (50 / 200), enteros y ficha habilitada en nodos nuevos. | `400 Bad Request`; no guarda. |
| **De contrato** | Al leer/guardar el grafo y al pulsar `Run` | Ficha activa (`TEMPLATE_DISABLED`), perfiles, rangos enteros, cardinalidades, capacidades, ciclos, cuota ejecutable (≤ 12 nodos), broker sin consumidor y carga. | Devuelve `ValidationIssue`. Solo `ERROR` bloquea `Run` (`422`). |
| **De soporte del driver** | Al reservar `Run` (`ExecutionService.blockingIssues`) | Pregunta a `PlanCompiler.runs(type, profile)` y `runsPort(type, port)` si el driver soporta ese perfil y puerto. | Añade `ERROR` `UNSUPPORTED_IN_THIS_VERSION` (`422`). |

Ejemplo real de incidencia generada por `ScenarioValidator`:

```json
{
  "severity": "ERROR",
  "code": "MISSING_CONNECTION",
  "message": "orders-api needs at least 1 connection on port cache",
  "target": { "kind": "COMPONENT", "key": "6f1c..." },
  "field": "cache"
}
```

Los tipos de objetivo (`target.kind`) son `COMPONENT` (UUID), `CONNECTION` (`"sourceKey:port:targetKey"`), `WORKLOAD` (`null`) y `SCENARIO` (`null`). El campo opcional `field` marca el parámetro o puerto exacto en el inspector.

Códigos emitidos en orden:
- **Por componente:** `TEMPLATE_DISABLED`, `UNKNOWN_TYPE`, `MISSING_PROFILE`, `UNKNOWN_PROFILE`, `MISSING_PARAMETER`, `PARAMETER_OUT_OF_RANGE`, `UNEXPECTED_PARAMETER`, `MISSING_CONNECTION`, `TOO_MANY_CONNECTIONS` y el aviso `SINGLE_BACKEND` (`WARNING` en `LOAD_BALANCER.backends` cuando solo tiene 1 destino).
- **Por conexión:** `UNKNOWN_PORT`, `CAPABILITY_MISMATCH` y `DEPENDENCY_CYCLE`.
- **De grafo y carga:** `NO_CONSUMER` (`WARNING` si un `MESSAGE_BROKER` tiene publicadores pero ningún puerto `consumes=true`), `EMPTY_SCENARIO`, `SCENARIO_COMPONENT_LIMIT_EXCEEDED` (supera `infracture.execution.max-components`, por defecto `12`), `NO_WORKLOAD` (`WARNING` si el escenario no está vacío), `WORKLOAD_WITHOUT_TARGET` y `WEIGHTS_MUST_SUM_100`.

### 4.3 Algoritmo de detección de ciclos (`findCycles`)

`ScenarioValidator.findCycles` realiza una búsqueda en profundidad (DFS) de tres colores con `visited` (nodos explorados) y `onPath` (pila de recursión activa). Si una arista saliente apunta a un nodo presente en `onPath`, cierra un ciclo (directo, autollamada o indirecto a través de un balanceador o gateway) y emite `DEPENDENCY_CYCLE` sobre esa conexión.

### 4.4 Algoritmo de resolución dinámica de capacidades (`offeredCapabilities`)

Los nodos con un puerto marcado con `forwardsCapabilities = true` (`LOAD_BALANCER.backends` y `HTTP_SERVICE.DOWNSTREAM_HTTP.downstream`) solo aceptan cargas especializadas (`REPEATED_READ`, `WEIGHTED_CRUD`, `TASK_PRODUCER`) cuando **todos** sus destinos HTTP comparten esas capacidades:

$$\text{offered}(v) = \text{base}(v) \cup \bigcap_{b \in \text{forwarded}(v)} \text{offered}(b)$$

![Capacidades heredadas en Load Balancer y DOWNSTREAM_HTTP](images/execution-architecture/04-resolucion-capacidades.png)

`ScenarioValidator.offeredCapabilities` calcula esta función mediante DFS recursiva (replicada en el frontend en `connections.ts` para mantener paridad en el lienzo), con complejidad acotada por $O(V \cdot E)$ al consultar `scenario.connectionsFrom(key)` en cada nodo y cinco reglas clave:

1. **Memoización por pasada (`cache`):** un `Map<UUID, List<Capability>>` comprobado con `containsKey` memoriza tanto listas válidas como `null`, evitando explosión exponencial en grafos en diamante.
2. **Guarda de ciclos (`visiting`):** antes de descender añade `v` a `visiting`. Si encuentra un destino ya en `visiting`, marca `cycleHit = true`, vacía `shared` y continúa sin entrar en recursión infinita.
3. **Sin contaminación de caché por ciclos:** si `cycleHit == true`, el resultado truncado **no** se guarda en `cache`, porque depende del punto de entrada al ciclo.
4. **Sin errores en cascada (`null` frente a no-HTTP):** un destino roto o con perfil desconocido propaga `null` (evitando un `CAPABILITY_MISMATCH` secundario falso en la carga); un destino válido pero sin `HTTP` (p. ej. PostgreSQL) vacía `shared` y deja solo `[HTTP]`.
5. **Intersección con `EnumSet`:** el primer destino HTTP inicializa `shared = EnumSet.copyOf(targetOffered)` y los siguientes aplican `shared.retainAll(targetOffered)`.

---

## 5. Compilación del plan, drivers, secretos efímeros y confinamiento

<a id="9-el-motor-de-ejecución"></a>
<a id="93-el-executionplan"></a>

El motor se divide en cuatro piezas ([ADR 0013](adr/0013-motor-de-ejecucion-con-docker-compose.md)): `PlanCompiler`, seis `ComponentDriver` (uno por `ComponentType`), `ComposeRuntimeEngine` (única pieza que conoce Docker Compose y el CLI) y `ExecutionReconciler`.

![Compilación del plan y contraseñas efímeras en dos momentos](images/execution-architecture/05-compilacion-plan-y-secretos.png)

### 5.1 Del snapshot al `ExecutionPlan` JSONB (durante `POST Run`)

Tras insertar la `Execution` en PostgreSQL (para tener ya su `id`), `ExecutionService.run` llama a `PlanCompiler.compile(execution)` y guarda el `ExecutionPlan` en `executions.plan` (JSONB):

- **Nombres y etiquetas:** proyecto Compose `infracture-<instance>-exec-<id>` (`infracture.instance-id`, defecto `local`), nombre DNS interno `c-<componentKey>` y etiquetas `io.infracture.instance`, `io.infracture.execution` (+ `io.infracture.component` en los nodos).
- **Determinismo y comportamiento *fail-closed* (fallar cerrado antes que arrancar a medias):** las conexiones salientes se agrupan por puerto en un `TreeMap` ordenadas por UUID; si falta soporte de puerto o dirección, el compilador rechaza la compilación en lugar de ignorar la conexión.
- **Sin valores de contraseña en BD:** `wiring.secrets` solo guarda `{nombreVariable -> UUID del nodo dueño}` (p. ej. `DATABASE_PASSWORD -> <uuid-pg>`).

| `ComponentDriver` | Propiedad de imagen (defecto en código) | Usuario y almacenamiento (`EPHEMERAL` / `PERSISTENT`) | Sonda de salud | Evidencia / Contadores |
| --- | --- | --- | --- | --- |
| `HttpServiceDriver` | `http-service-image` (`infracture/demo-app:0.1.0`) | Imagen / solo `/tmp` | HTTP `:8080/health` (2 s, 15 reintentos, 60 s inicio) | `GET :8080/` · `/metrics` según perfil |
| `WorkerDriver` | `http-service-image` (`infracture/demo-app:0.1.0`) | Imagen / solo `/tmp` | HTTP `:8080/health` (2 s, 15 reintentos, 60 s inicio) | Sin `GET /` · `/metrics` (tareas + opcional `result`) |
| `PostgresqlDriver` | `postgresql-image` (`postgres:18.7-alpine@sha256:…`) | `70:70` · `/var/lib/postgresql` (`PERSISTENT`), `/var/run/postgresql` (`EPHEMERAL`) | `pg_isready` TCP `:5432` (2 s, 15 reintentos, 60 s) | Ninguno (lo cuenta el cliente) |
| `RedisDriver` | `redis-image` (`redis:8-alpine@sha256:…`) | `999:1000` · solo `/tmp` (sin volumen; vuelve vacío) | `redis-cli ping` = `PONG` (2 s, 15 reintentos, 60 s) | Ninguno (lo cuenta el cliente) |
| `RabbitmqDriver` | `rabbitmq-image` (`rabbitmq:4-management-alpine@sha256:…`) | `100:101` · `/var/lib/rabbitmq` (`PERSISTENT`) | `rabbitmq-diagnostics check_port_connectivity` (3 s, timeout 5 s, 15 reintentos, 60 s) | `:15692/metrics` (4 series) |
| `LoadBalancerDriver` | `load-balancer-image` (`infracture/load-balancer:0.1.0`) | Imagen (`haproxy`) / solo `/tmp` | HTTP `:8404/health` (2 s, 15 reintentos, 30 s) | `GET :8080/` · `:8404/metrics?scope=backend&scope=server` |
| `Workload` (k6) | `load-generator-image` (`infracture/load-generator:0.1.0`) | Imagen / solo `/tmp` | Perfil Compose `load`; `depends_on` proxy y objetivo sanos | Línea `INFRACTURE_SUMMARY` en logs |
| `Proxy` (Toxiproxy, si hay ≥ 1 ruta) | `proxy-image` (`ghcr.io/shopify/toxiproxy:2.13.0@sha256:…`) | `65532:65532` · solo `/tmp` | `CMD /toxiproxy-cli -h http://127.0.0.1:8474 list` (1 s, 3 reintentos, 5 s) | Infraestructura (fuera de lienzo, logs, métricas y cuota) |

Cuando la ejecución tiene al menos una conexión o una carga, `PlanCompiler` añade el bloque opcional `ExecutionPlan.proxy` (`host: proxy-<id>`, alias DNS por destino `p-<targetKey>`, destinos enraizados `c-<targetKey>.:<puerto>` con `dns_opt: ["ndots:1"]` para evitar reenvíos al DNS externo cuando un destino se detiene, y un puerto `20000+` exclusivo por conexión `source:port:target` y por la carga `workload:target`) y reescribe las URLs de dependencias y de `TARGET_URL` hacia esos alias, manteniendo directas las sondas de observabilidad (`ServiceProbe` y `CounterScraper`) ([ADR 0041](adr/0041-proxy-de-conexiones-con-toxiproxy.md)).

### 5.2 Secretos efímeros HMAC-SHA256, escape `$$` y entrega por `stdin` (en el Reconciler)

1. **Clave en RAM (`ExecutionCredentials`):** al arrancar Spring se generan 32 bytes aleatorios con `SecureRandom` para **HMAC-SHA256** (un código de autenticación con clave que permite derivar contraseñas distintas y deterministas por ejecución sin guardarlas). Cada nodo dueño de secreto recibe `Base64URL(HMAC_SHA256(clave, project + "/" + ownerUUID))`, y el proxy de conexiones recibe `INFRACTURE_PROXY_AUTH_TOKEN = Base64URL(HMAC_SHA256(clave, project + "/proxy"))` (`TOXIPROXY_AUTH_TOKEN`), redactado también por `LogRedactor`.
2. **Inyección en el subproceso:** cada llamada a `docker compose` recibe las variables `INFRACTURE_SECRET_<uuidSinGuiones>` en `ProcessBuilder.environment()`. No se usan `secrets` de Compose porque `docker-proxy` prohíbe `archive`.
3. **Escape literal de `$` (`ComposeRuntimeEngine.render`):** los secretos se envuelven en el marcador `Secret(owner)` mientras el resto del texto permanece como `String`. La función `literal(obj)` convierte cada `$` de cualquier `String` en `$$` y traduce solo `Secret(owner)` a `${INFRACTURE_SECRET_<uuid>}`. Así un nodo llamado `${POSTGRES_PASSWORD}` recibe ese texto literal y nunca filtra variables del backend.
4. **Manifiesto JSON por `stdin` y confinamiento ([ADR 0030](adr/0030-contenedores-sin-privilegios.md), [ADR 0039](adr/0039-volumenes-etiquetados-para-datos-de-componentes.md)):** el mapa se serializa a JSON y se pasa por `stdin` a `docker compose --ansi never -p <proyecto> -f - ...` sin escribir ficheros en disco. Todos los servicios llevan `networks: [exec]`, `read_only: true`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `tmpfs` con `uid/gid/mode=0700` para entradas `EPHEMERAL`, volúmenes nombrados etiquetados por el motor (`type: volume`, nunca *bind mounts* del host) para entradas `PERSISTENT`, `depends_on: service_healthy` y límites de CPU, RAM y PIDs.

### 5.3 Cuotas y límites de recursos medidos

<a id="56-cuotas-y-límites-medidos-107"></a>

Los límites de `ComponentDriver.limits()` y la cuota ejecutable (`infracture.execution.max-components`, por defecto `12`) salen de cuatro campañas medidas sobre los seis tipos a carga máxima (`50 req/s`, `20 VUs`) en macOS arm64 (Docker Desktop, 12 vCPU, 12 GiB):

| Escenario medido | Arranque (`up --wait`) | Resultado de carga | Picos medidos | Salud / OOM |
| --- | --- | --- | --- | --- |
| **Línea base (6 tipos + doble carga 50 req/s)** | 26 s | `WEIGHTED_CRUD` + `TASK_PRODUCER`, 0 errores, 0 descartadas | HTTP `CACHE_ASIDE` 275,8 MiB; RabbitMQ 201,9 MiB / 87 PIDs; Worker 161,7 MiB; PG 149,5 MiB; Redis 35,3 MiB; LB 28,6 MiB; k6 66,4 MiB | 100 % `healthy`, 0 OOM |
| **Peor caso A (`queryDelayMs=1000` + 20 VUs)** | 22 s | `REPEATED_READ`: 381 req, 0 fallos, 20 iteraciones descartadas (saturación esperada), media `1012,5 ms` | Suma picos `431,2 MiB` (pool Hikari 22 protege `/health`) | 100 % `healthy`, 0 OOM |
| **Peor caso B (`Worker concurrency=20`, `failurePercent=50`, `maxAttempts=3` + PG)** | 17 s | `TASK_PRODUCER`: 200 tareas, 0 fallos | Worker 168,5 MiB / 55 PIDs; suma picos `527,2 MiB` | 100 % `healthy`, 0 OOM |
| **Peor caso C (12 componentes, 6 tipos + `WEIGHTED_CRUD` vía `LB → DOWNSTREAM_HTTP → CACHE_ASIDE`)** | 34 s | 1.000 req, 0 fallos, 0 descartadas, media `28,81 ms`, p95 `28,77 ms` | Suma picos **1.696,3 MiB** (~1,66 GiB) | 12/12 `healthy`, 0 OOM |

| Grupo | CPU | Memoria | PIDs | Margen sobre picos |
| --- | --- | --- | --- | --- |
| `HTTP_SERVICE`, `WORKER`, `POSTGRESQL`, `RABBITMQ` | `0,5` | `384 MiB` | `200` | ≥ 1,4× RAM y ≥ 2,3× PIDs |
| `REDIS`, `LOAD_BALANCER` | `0,25` | `128 MiB` | `64` | ≥ 2× RAM (Redis `64mb`) y ≥ 10× PIDs |
| `Workload` (k6) | `0,5` | `256 MiB` | `100` | ≥ 3,8× RAM |
| `Proxy` (Toxiproxy, si hay rutas) | `0,5` | `128 MiB` | `64` | > 10× RAM (`12,34 MiB`) y > 9× PIDs (`7`) a 50 req/s (`< 0,2 ms` añadidos) |

Con `12` componentes como máximo, el techo teórico absoluto con todos pesados + k6 + el proxy Toxiproxy (`128 MiB`) es **`4.992 MiB`** (~4,88 GiB) y el pico real medido de un escenario completo de seis tipos es `1,66 GiB` (+ `~12,3 MiB` del proxy). En una ejecución de 30 minutos el volumen queda acotado a `12 × 360 = 4.320` muestras de métricas y, contando los 12 nodos más el generador de carga k6, **`13 × 1.000 = 13.000` líneas de log**.

Con volúmenes etiquetados en disco ([ADR 0039](adr/0039-volumenes-etiquetados-para-datos-de-componentes.md)), las mediciones en la misma máquina confirman que el arranque y el espacio en disco se mantienen dentro de los umbrales aceptados:

| Medición con volúmenes etiquetados | Valor medido | Umbral aceptado |
| --- | --- | --- |
| Arranque `up --wait` (PostgreSQL + RabbitMQ) | `6,9 s` (pila de 5 servicios: `12,1 s`) | `≤ 30 s` (`≤ 45 s` pila completa) |
| Recuperación tras parada abrupta (`SIGKILL` + `start`) | `6,8 s` (clientes reconectan en `< 1 s`) | `≤ 20 s` |
| Disco PostgreSQL (inicial / 1.000 ítems + `task_results` / 31.000 filas = 50 req/s × 600 s de altas) | `46,6 MiB` / `62,8 MiB` / `66,1 MiB` | `≤ 150 MiB` por volumen |
| Disco RabbitMQ (inicial + colas duraderas y mensajes persistentes) | `236–328 KiB` (~`0,3 MiB`) | `≤ 50 MiB` por volumen |
| Volúmenes residuales tras `Stop`, fallo o reinicio del backend | `0` | `0` |

> **Límite conocido de conexiones SQL:** PostgreSQL mantiene su `max_connections` por defecto (`100`). Cada `HTTP_SERVICE` abre hasta `22` conexiones y cada `WORKER` con `result` hasta `concurrency + 1`, por lo que conectar múltiples clientes muy concurrentes a la misma base de datos puede agotar las conexiones.

---

## 6. Orquestación: quién avisa a quién, `Run`, bucles despertables y `ExecutionReconciler`

<a id="92-qué-ocurre-al-pulsar-run"></a>
<a id="95-fase-deseada-y-limpieza-por-etiqueta"></a>

### 6.1 Quién avisa a quién (mapa de coordinación)

Una idea clave para entender todo el backend es que **`Run` y `Stop` nunca llaman a Docker directamente**: solo escriben el estado en PostgreSQL y publican un evento interno de Spring tras el *commit* (`AFTER_COMMIT`) que despierta al instante al bucle `ExecutionReconcilerLoop`, con una red de seguridad periódica (2 s en activo, 5 min en reposo) por si un aviso se perdiera ([ADR 0038](adr/0038-despertar-por-avisos-y-reposo-sin-sondeo.md)). A su vez, los eventos no llegan al navegador mediante polling del backend, sino por un trigger de PostgreSQL que despierta al servidor SSE al confirmar cada transacción:

| Acción o evento | Quién actúa | Qué escribe en PostgreSQL | Quién reacciona y cómo |
| --- | --- | --- | --- |
| Usuario pulsa **Run** | `ExecutionService.run` | Inserta `executions` (`RESERVED`), snapshot `executed_*`, `plan` JSONB y `PHASE/RESERVED`. | `ExecutionWorkEvent` (`AFTER_COMMIT`) despierta al instante a `ExecutionReconcilerLoop`, que pasa a `STARTING`. |
| Usuario pulsa **Stop** / **Retry cleanup** (o borra escenario/cuenta) | `ExecutionService.stop` / `ExecutionScenarioControl` / `ExecutionAccountControl` | Escribe `stop_cause` (o reinicia `cleanupFailures` en *Retry cleanup*) y `STOP` en `execution_events`. | Si Docker está en `up --wait`, el sondeo de cancelación lo corta en ≤ 1 s; en `RUNNING` o limpieza agotada, `ExecutionWorkEvent` (`AFTER_COMMIT`) despierta al instante a `ExecutionReconcilerLoop`. |
| Se inserta un `ExecutionEvent` | Trigger `tr_execution_events_notify` (`V17`) | Al hacer `COMMIT`, ejecuta `pg_notify('execution_events', executionId)`. | `ExecutionEventSignal` despierta a `ExecutionEventStream` (SSE), que lee las filas nuevas de la tabla y las envía a **Live** y **Design**. |
| Vence el plazo de 30 min | `ExecutionReconciler` (TX 1) | Registra `TIME_LIMIT` y avanza a `STOPPING`. | El mismo tick limpia Docker y libera la reserva. |
| Se muestrea telemetría | `TelemetryCollector` (cada 5 s solo en `RUNNING`) | Inserta `execution_metric_samples` + `execution_counter_samples`. | **Live** pide solo las muestras nuevas cada 5 s (`GET .../metrics?after=...`). |
| Limpieza terminada (`RELEASED`) | `ExecutionReconciler` (TX 2) | Fija `phase=RELEASED`, `outcome`, `released_at` y `PHASE/RELEASED`. | El SSE envía `PHASE/RELEASED` y cierra; **Live** redirige a **Runs**, **Design** desbloquea el lienzo y `DeletionWorkEvent` (`AFTER_COMMIT`) despierta al instante a `DeletionReviewLoop`. |

### 6.2 Qué ocurre exactamente al pulsar `Run`

En el frontend, pulsar **Run** guarda primero los cambios pendientes del lienzo y envía `POST /api/v1/projects/{projectId}/scenarios/{scenarioId}/executions` con `{"revision": <revisiónConfirmada>}`. En el backend, `ExecutionService.run` ejecuta una única transacción corta sin tocar Docker:

1. **Bloqueo en orden global:** bloquea primero la cuenta activa (`userRepository.findWithLockById`) y después el escenario (`scenarioRepository.findForUpdateByIdAndProjectId`). Todo el sistema respeta el mismo orden parcial de bloqueos **`users → projects → scenarios → executions`** (con `ORDER BY id` en bloqueos múltiples) para impedir interbloqueos (*deadlocks*).
2. **Idempotencia mientras dura la reserva:** busca `executions.findByReleasedAtIsNull()`. Si existe una ejecución abierta:
   - Otro escenario → `409 Conflict` ([ADR 0015](adr/0015-una-ejecucion-por-instancia-en-local.md)).
   - Mismo escenario, otra revisión → `409 Conflict`.
   - Mismo escenario **y misma revisión** → devuelve la ejecución existente con `202 Accepted` (idempotente ante doble clic o reintento de red).
3. **Revisión exacta y validación completa:** si `scenario.revision != revision`, responde `409 Conflict`. Ejecuta `blockingIssues(scenario)` (todos los `ERROR` de `ScenarioValidator` más las comprobaciones de soporte de `PlanCompiler`). Si hay algún error, devuelve **`422 Unprocessable Content`** (`ProblemDetail` con `issues`).
4. **Reserva global atómica y snapshot:** inserta la `Execution` en `RESERVED` con sus `executed_*`. La unicidad global la garantiza PostgreSQL con el índice único parcial (`V10`):
   ```sql
   CREATE UNIQUE INDEX ux_executions_single_active
       ON executions ((TRUE))
       WHERE released_at IS NULL;
   ```
   Si dos peticiones compiten a la vez, la segunda recibe `DataIntegrityViolationException` sobre ese índice y devuelve `409 Conflict`.
5. **Compilación y respuesta:** compila y adjunta `ExecutionPlan`, escribe `PHASE/RESERVED` en `ExecutionJournal`, inicializa las relaciones necesarias dentro de la transacción (`spring.jpa.open-in-view=false`) y responde **`202 Accepted`** con cabecera `Location`.

### 6.3 Bucles despertables, tareas `@Scheduled` y cada fase de `ExecutionReconciler`

`infracture.execution.reconciler.enabled=false` desactiva tanto los dos bucles despertables (`ExecutionReconcilerLoop` y `DeletionReviewLoop`, basados en `ReviewLoop`) como `ExecutionScheduling` (`@EnableScheduling` sobre un pool de **dos hilos**, `spring.task.scheduling.pool.size=2`, para telemetría y purga de retención) ([ADR 0038](adr/0038-despertar-por-avisos-y-reposo-sin-sondeo.md)):

![Bucles despertables, tareas @Scheduled, patrón de transacciones cortas del reconciler y orden de bloqueos](images/execution-architecture/06-bucle-reconciler-y-concurrencia.png)

| Bucle o tarea | Activación y cadencia | Responsabilidad |
| --- | --- | --- |
| `ExecutionReconcilerLoop` (`ReviewLoop`) | Inmediato al arrancar y en `ExecutionWorkEvent` (`AFTER_COMMIT`); `2 s` en activo; `5 min` en reposo o con limpieza agotada. | Máquina de control de Docker: arrancar, sondear, vigilar, cancelar, aplicar plazo y limpiar. Un solo hilo virtual, sin solapes y apagado sin `interrupt()`. |
| `DeletionReviewLoop` (`ReviewLoop`) | Inmediato al arrancar y en `DeletionWorkEvent` (`AFTER_COMMIT`, incluidos borrados y `RELEASED`); `2 s` con trabajo accionable; `5 min` en reposo o bloqueado por limpieza agotada. | Completa `DeletionService` (escenarios/proyectos) y a continuación `AccountDeletionService` (cuentas y `avatars/{userId}/`) en la misma vuelta, aislando errores por paso. |
| `TelemetryCollector.collectScheduled()` | `@Scheduled(fixedRate = 5s)` (`metrics-interval`) detrás de la guarda en memoria `reconciler.isSampling()` (0 consultas en reposo, `STARTING` y `STOPPING`). | Recoger `docker stats` y `/metrics` Prometheus en `RUNNING` sin `stopCause`, manteniendo `intervalSeconds = 5` sin deriva. |
| `EvidenceRetentionService.purgeScheduled()` | `@Scheduled(fixedDelay = 1h)` (`retention.purge-interval`) | Purgar por lotes SQL las evidencias caducadas de ejecuciones liberadas. |

Cada vuelta de `ExecutionReconciler` sigue el patrón **TX 1 corta (`FOR UPDATE` → decide qué toca) → máximo 1 paso de Docker fuera de transacción → TX 2 corta (`FOR UPDATE` → guarda resultado y diario)** ([ADR 0025](adr/0025-bucle-de-reconciliacion-con-bloqueo-de-fila.md)).

#### Fase `STARTING`: arrancar en orden, cancelar si llega Stop y sondear `GET /`

1. En TX 1 corta, `RESERVED` pasa a `STARTING`.
2. Fuera de transacción, `ComposeRuntimeEngine.up` comparte un único presupuesto de arranque (5 min de `--wait-timeout`, 6 min de plazo total) cancelable cada **1 s** (`existsByIdAndStopCauseIsNotNull`, enviando `SIGTERM` hasta 10 s antes de `SIGKILL` y lanzando `StartCancelledException`):
   - **Con proxy (`plan.proxy() != null`):** arranca primero `proxy-<id>` (`up -d --wait <proxy>`), conecta el backend a `<proyecto>_exec` con `--gw-priority -1` (o lee el puerto efímero local `127.0.0.1` en modo host), puebla y verifica las rutas (`POST /populate` + `GET /proxies`), arranca todos los nodos con `up -d --wait --no-recreate` y vuelve a verificar `GET /proxies` antes de lanzar la carga ([ADR 0041](adr/0041-proxy-de-conexiones-con-toxiproxy.md)).
   - **Sin proxy (`plan.proxy() == null`):** lanza un único `up -d --wait` y conecta después el backend si `backend-container` está configurado.
3. Si existe `Workload`, lanza `docker compose --profile load up -d --no-deps workload` (también cancelable cada 1 s).
4. En TX 2 corta guarda **`RUNNING`** y fija `deadlineAt = now + maxDuration` (`30m`).
5. Ya en `RUNNING`, ejecuta `ServiceProbe` (`GET /`, 2 s de conexión, 5 s total, hasta `16 KiB`, conservando cuerpos no-2xx no vacíos) en paralelo con hilos virtuales **por capas topológicas** (primero los destinos y después los gateways/balanceadores que los llaman, para que un gateway con `maxConcurrentRequests` bajo no compita con la sonda de su destino) y registra cada respuesta como evento `RESPONSE`.

> **Detalles importantes de `STARTING`:** durante el arranque **no se recogen estados individuales de nodo ni logs**; si `up --wait` falla, la ejecución conserva únicamente `failureReason` y pasa a `STOPPING`. Además, si fallara la escritura en PostgreSQL justo después de terminar `up` (en este mismo proceso), la ejecución permanecería en `STARTING` hasta recibir `Stop` o reiniciarse el backend.

#### Fase `RUNNING`: fallos controlados, vigilancia, ventana de recuperación y logs

1. Antes de observar estados, `FaultReconciler` aplica (`docker compose kill <service>`) y retira (`docker container start <id>`, sin arrastrar `depends_on`, ambos con *timeout* de **20 s**) las acciones de fallo en estado `PENDING` o `REVERTING` reclamadas en la misma vuelta, registrando `FAULT` en `execution_events`. Al terminar el último fallo aplicado (`ACTIVE`/`REVERTING`), se abre la ventana de recuperación `executions.recovery_deadline_at` (60 s por defecto, [ADR 0040](adr/0040-un-fallo-solicitado-no-termina-la-ejecucion.md)).
2. Toma `observedAt` antes de leer `docker compose --profile load ps --all --format json` y traduce cada nodo a `STARTING`, `HEALTHY`, `UNHEALTHY` o `EXITED` (un contenedor ausente cuenta como `EXITED`). En una única transacción con bloqueo de fila escribe los cambios de estado en `ExecutionJournal` y evalúa la salud con `ExecutionHealthEvaluator`:
   - Con algún fallo aplicado (`ACTIVE`/`REVERTING`), cualquier caída de componente se tolera sin terminar la ejecución.
   - Con la ventana de recuperación abierta, la ventana se cierra de inmediato cuando todos los nodos están `HEALTHY` (o son backends redundantes tolerados detrás de un `LOAD_BALANCER`); si `observedAt` alcanza el límite y algún componente sigue sin recuperarse, la ejecución falla nombrándolo.
   - Sin fallos activos ni ventana abierta, rige la regla de `0.1`: cualquier nodo `UNHEALTHY` o `EXITED` falla la ejecución salvo la **regla de redundancia detrás de un Load Balancer** (no es objetivo directo del `Workload`, todas sus conexiones entrantes proceden del puerto `backends` de uno o más `LOAD_BALANCER` activos y cada uno conserva otro backend `HEALTHY`).
3. De forma independiente a las caídas toleradas de componentes, si el contenedor `workload` terminó (`EXITED`), llama a `stopLoad` para guardar su resumen `INFRACTURE_SUMMARY` (primera escritura gana): con código `0`, el experimento **continúa en `RUNNING`** hasta `Stop` o `deadlineAt`; con otro código, registra `FAILURE`.
4. Lee `docker compose logs --timestamps --since <últimoInstante>` y guarda las líneas nuevas en `ExecutionJournal` (cualquier error de lectura de logs se ignora porque son evidencia, no salud).
5. Cuando la ejecución pasa a `STOPPING` (por `Stop`, `TIME_LIMIT`, desactivación o reinicio del backend), todos los fallos abiertos se cierran como `ENDED` y se limpia `recovery_deadline_at` en la misma transacción.

#### Fase `STOPPING`: detener carga, desmontar, barrer por etiquetas y liberar

1. Si había carga sin resumen guardado, ejecuta `stopLoad` (`docker compose --profile load stop --timeout 15 workload` para que k6 capture `SIGTERM` y emita `INFRACTURE_SUMMARY`), ignorando errores para no bloquear la limpieza.
2. Ejecuta `ComposeRuntimeEngine.down(plan)`:
   - Desconecta el backend (`docker network disconnect --force <proyecto>_exec <backend>`).
   - Ejecuta `docker compose --profile load down -v` (timeout 2 min).
   - **Barrido por etiquetas** en orden estricto `container → network → volume`: busca y elimina con `rm -f` todo recurso que lleve **ambas** etiquetas `io.infracture.instance=<inst>` e `io.infracture.execution=<id>`.
   - **Verificación final:** vuelve a listar los tres tipos; si queda algún recurso (`total > 0`), lanza `RuntimeEngineException` y no libera la reserva.
3. Si la limpieza termina con cero residuos, TX 2 llama a `locked.release()` (`phase = RELEASED`, `outcome = stopCause.outcome()`, `releasedAt = now`) y limpia el cursor de logs en memoria.

---

## 7. Ciclo de vida, causas de parada, recuperación y borrado en dos pasos

<a id="102-fase-causa-y-resultado"></a>

Una `Execution` separa la **fase** (`Phase`, monotónica hacia delante) de la **causa de parada** (`StopCause`). En cuanto existe una causa de parada, el objetivo del reconciler es limpiar y liberar.

![Ciclo de vida, jerarquía de StopCause y reintentos de limpieza](images/execution-architecture/07-ciclo-vida-y-causas-parada.png)

### 7.1 Fases, jerarquía de `StopCause` y `Outcome`

| Fase (`Phase`) | Significado | Reserva activa |
| --- | --- | --- |
| `RESERVED` | Revisión congelada y `ExecutionPlan` guardado; sin contenedores aún. | Sí |
| `STARTING` | `docker compose up -d --wait` (y `startLoad`) en marcha; cancelable cada 1 s. | Sí |
| `RUNNING` | Todos los nodos sanos, plazo `deadlineAt` fijado, vigilancia y telemetría activas. | Sí |
| `STOPPING` | Parada de carga, `down -v` y barrido por etiquetas. | Sí |
| `RELEASED` | Cero recursos en Docker, `outcome` y `released_at` fijados; escenario editable. | No |

La regla de precedencia de `StopCause` es **«manda la causa más grave»** ([ADR 0026](adr/0026-la-causa-de-parada-mas-grave-decide-el-resultado.md)): una nueva causa solo sustituye a la actual si su gravedad es estrictamente mayor; entre causas igual de graves gana la primera.

| `StopCause` | Gravedad | Quién la registra | `Outcome` al liberar |
| --- | :---: | --- | --- |
| `STOP_REQUESTED` | 1 | El propietario pulsa `Stop`, o se solicita borrado del escenario/proyecto. | `COMPLETED` |
| `TIME_LIMIT` | 1 | El reconciler alcanza `deadlineAt`. | `COMPLETED` |
| `ACCOUNT_DEACTIVATED` | 1 | Se desactiva o solicita el borrado de la cuenta propietaria. | `INTERRUPTED` |
| `FAILURE` | 2 | Falla imagen, arranque, salud, nodo no tolerado o carga con salida `!= 0`. Guarda el primer `failureReason` (≤ 1000 chars). | `FAILED` |
| `INTERRUPTION` | 3 | Reinicio del backend con una ejecución abierta. Guarda `interruptedAt` e `interruptedPhase`. | `INTERRUPTED` |

### 7.2 Plazo máximo del servidor y timeouts de Docker

<a id="104-tiempo-límite-y-esperas"></a>

El tiempo límite lo fija el servidor ([ADR 0029](adr/0029-tiempo-limite-fijado-por-el-servidor.md)) mediante `infracture.execution.max-duration` (por defecto `30m`), contado desde que la ejecución alcanza `RUNNING`. Queda guardado en `executions.deadline_at`; cerrar el navegador no detiene el experimento ni mueve el plazo.

| Operación | Timeout máximo | Qué ocurre si expira |
| --- | --- | --- |
| `docker compose up --wait` (proxy + nodos en dos pasos con presupuesto compartido) | 5 min (6 min presupuesto total) | `StopCause.FAILURE` y paso a `STOPPING`. |
| API HTTP del proxy (`ToxiproxyClient`: `/populate` y `/proxies`) | 2 s conexión / 5 s petición | `RuntimeEngineException` (`StopCause.FAILURE`) y paso a `STOPPING`. |
| `docker compose --profile load up workload` | 5 min | `StopCause.FAILURE` y paso a `STOPPING`. |
| `stopLoad`, `ps`, `logs`, `down -v`, `network`, barrido | 2 min cada comando | En `STOPPING`, fallo de limpieza con reintento. |
| `docker stats --no-stream` y `ps` de telemetría | 4 s cada comando | Muestra vacía (hueco); el experimento continúa. |
| Raspado HTTP `/metrics` (`CounterScraper`) | 3 s por nodo | Contadores omitidos en esa muestra; continúa. |
| Sonda `GET /` (`ServiceProbe`) | 2 s conexión / 5 s total | Respuesta omitida; el experimento continúa. |

### 7.3 Reinicio del backend y reintentos de limpieza fallida

<a id="105-reinicio-del-backend"></a>

Infracture **nunca reanuda automáticamente** un experimento tras una caída ([ADR 0005](adr/0005-recuperacion-sin-reanudacion-automatica.md), [ADR 0027](adr/0027-ejecuciones-abiertas-por-un-proceso-anterior.md)):

- **Detección por marca de arranque (`processStartedAt`):** cualquier ejecución sin liberar con `createdAt < processStartedAt` perteneció a un proceso anterior. En la primera vuelta, dentro de la transacción `FOR UPDATE`, se marca `INTERRUPTION` (guardando una sola vez `interruptedAt` e `interruptedPhase`) y pasa a `STOPPING`.
- **Limpieza fallida separada del resultado ([ADR 0028](adr/0028-reintentos-de-la-limpieza.md)):** un fallo al limpiar no cambia el `Outcome`, pero deja la ejecución en `STOPPING` (manteniendo el escenario y `Run` bloqueados). Guarda `cleanupFailures`, `cleanupError` y `cleanupFailedAt`, y hace **3 intentos automáticos** (`cleanupPause = 10s`): tras el 1.er fallo espera **10 s**, tras el 2.º espera **20 s**, y al 3.er fallo marca `cleanupRetryNeeded = true` y espera. Pulsar **Retry cleanup** (`POST .../stop`), desactivar la cuenta o reiniciar el backend reinicia `cleanupFailures = 0` para otra ronda.

### 7.4 Verificación formal del ciclo de vida con TLA+

<a id="103-cómo-se-comprobó-el-diseño-con-tla"></a>

Antes de implementar el reconciler se modeló la concurrencia entre `Run`, `saveGraph`, `Stop`, tiempo límite, fallos y caídas en [`docs/models/execution-lifecycle/Execution.tla`](models/execution-lifecycle/Execution.tla) y se comprobó con **TLC** bajo cuatro invariantes: `OneActiveExecution`, `ReleasedLeavesNothing`, `RunsTheSavedRevision` y `TroubleIsNeverSuccess`.

Con «manda la primera causa» (`first-cause.cfg`, 4.472 estados), TLC encontró un contraejemplo de cinco pasos (`Run` → `STARTING` → `Stop` → falla la salud antes de cancelar → limpieza → cerraba `COMPLETED` pese al fallo). Con «manda la peor causa» (`worst-cause.cfg`, 2.232 estados), las cuatro invariantes se cumplen sin bloqueos. Ese contraejemplo pasó directamente a pruebas unitarias en `ExecutionTests`.

Con la incorporación de los fallos controlados ([ADR 0040](adr/0040-un-fallo-solicitado-no-termina-la-ejecucion.md)), el modelo [`docs/models/execution-lifecycle/ExecutionFaults.tla`](models/execution-lifecycle/ExecutionFaults.tla) verifica con TLC (`faults.cfg`, 12.174 estados distintos) las invariantes `ActiveMeansStopped`, `NoWindowDuringFault`, `NothingOpenAfterStop`, `ReleasedLeavesNothing` y `TroubleIsNeverSuccess`, además de las propiedades `NoEarlyFailure` y `WindowEnds`, junto a cuatro configuraciones negativas que producen contraejemplo para cada regla rota (`STARTING` contado como recuperado, arranque con dependencias, `PENDING` bloqueando la ventana y limpieza durante una llamada Docker).

El siguiente diagrama lo genera TLC a partir de `worst-cause-one.cfg` (80 estados, 1 escenario):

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

*(Notas de correspondencia con el código: en el modelo TLA+, la etiqueta `s2 → s4: el plan se compila` representa el inicio del arranque; en Java, `PlanCompiler` compila el plan durante `POST Run` al guardar `RESERVED`, y el reconciler simplemente avanza a `STARTING`. Además, `ACCOUNT_DEACTIVATED` se incorporó en `V32` como causa de gravedad 1 cuyo resultado al liberar es `INTERRUPTED`.)*

### 7.5 Borrado en dos pasos y desactivación de cuentas

Borrar un escenario, un proyecto o una cuenta nunca elimina filas con contenedores activos ([ADR 0034](adr/0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md); `executions.scenario_id` no lleva `ON DELETE CASCADE`):

1. **Petición (`202 Accepted`):** siguiendo el orden `users → projects → scenarios → executions`, marca `deletion_requested_at` (ocultando el recurso), solicita `Stop` (o `ACCOUNT_DEACTIVATED` si es cuenta) y, al desactivar o borrar una cuenta, registra un `afterCommit` que llama a `signal.wakeEveryStream()` para cerrar de inmediato los flujos SSE con sesiones revocadas.
2. **Finalización asíncrona (`DeletionReviewLoop` → `DeletionService` y `AccountDeletionService`):** despierta al instante tras el *commit* de la solicitud o al pasar una ejecución a `RELEASED` (`2 s` mientras el trabajo puede avanzar; `5 min` en reposo o con limpieza agotada). Mientras el escenario siga reservado, espera y copia cualquier `cleanupError` bloqueado en `deletion_error`. Al llegar `RELEASED`, `DeletionService` borra la portada en S3 fuera de transacción, elimina el historial liberado, la fila del escenario y proyectos vacíos; inmediatamente en la misma vuelta, al quedar cero proyectos, `AccountDeletionService` barre `avatars/{userId}/` en S3 y borra la fila de `users`.

---

## 8. Observabilidad: eventos, `LISTEN`/`NOTIFY`, SSE, métricas y vistas del frontend

<a id="113-muestras-eventos-y-sse"></a>

Infracture separa por completo **el diario de hechos y logs** (entregado por PostgreSQL `LISTEN`/`NOTIFY` hacia SSE) de **las series numéricas de telemetría** (muestreadas cada 5 s y leídas por cursor HTTP). Así, el volumen de métricas no satura el cursor único del SSE ni sus lotes de 200 elementos.

![Cómo llegan los datos al navegador: LISTEN/NOTIFY + SSE frente a telemetría cada 5 s](images/execution-architecture/08-eventos-sse-y-telemetria.png)

### 8.1 Diario atómico (`ExecutionJournal`) y limpieza de logs (`LogRedactor`)

Cada hecho relevante se guarda en `execution_events` (`@Immutable`) con un `id BIGINT GENERATED BY DEFAULT AS IDENTITY` creciente que sirve de cursor:
- **`STATE`:** `{"status": "<ComponentStatus>"}`, insertado solo cuando cambia el estado de un nodo.
- **`EVENT`:** transiciones (`PHASE`, `STOP`, `CLEANUP_FAILED`, `RESPONSE` y `LOGS_OMITTED`), escritas en orden causal (`STOP` → `CLEANUP_FAILED` → `PHASE`) dentro de la misma transacción que actualiza `executions`.
- **`LOG`:** línea de salida de un nodo o de k6 (`componentKey = null`), leída en `RUNNING` con `docker compose logs --timestamps --since`.

**Escrituras por turnos:** cada método de escritura de `ExecutionJournal` bloquea primero la fila de `executions` (`findForUpdateById`) y la retiene hasta confirmar. PostgreSQL reparte el `id` al insertar, no al confirmar; sin ese turno, un `Stop` podría confirmar el evento 6 mientras una tanda de logs aún tiene el 5 sin confirmar, y un flujo que ya hubiera leído el 6 nunca enviaría el 5. Como Docker y HTTP quedan fuera de estas transacciones, `Stop` espera como mucho a la escritura en curso.

Límites y redacción:
- **Límites de ingesta:** máximo **100 líneas por vuelta** (ampliando el corte si la última marca de tiempo se repite para no perder líneas en el siguiente `--since`) y **1.000 líneas por origen y ejecución**; el exceso se contabiliza en un único evento `LOGS_OMITTED`. Tras un reinicio del backend, `lastLogAt` recupera la última marca de tiempo para evitar duplicados.
- **Redacción en 6 pasos (`LogRedactor.clean`):** sustituye por `[redacted]`: (1) secretos del backend (`spring.datasource.password`, `infracture.admin.password` de ≥ 4 caracteres), (2) las contraseñas efímeras HMAC de la ejecución, (3) pares `password|passwd|pwd|secret|token|api_key`, (4) cabeceras `Bearer …`, (5) tokens JWT `eyJ…`, y (6) corta a **500 caracteres**.

### 8.2 Notificación reactiva: `LISTEN`/`NOTIFY` y `ExecutionEventStream` (SSE)

La migración `V17` instala un trigger en `execution_events` ([ADR 0017](adr/0017-eventos-de-ejecucion-por-sse-con-aviso-de-postgresql.md)):

```sql
CREATE TRIGGER tr_execution_events_notify
    AFTER INSERT ON execution_events
    FOR EACH ROW EXECUTE FUNCTION notify_execution_event(); -- pg_notify('execution_events', NEW.execution_id::TEXT)
```

PostgreSQL entrega los avisos **solo al hacer `COMMIT`** y deduplica notificaciones iguales dentro de la misma transacción. (Ten en cuenta que la detección de un contenedor caído depende de la vuelta de 2 s de `ExecutionReconciler`: la entrega inmediata por SSE cuenta desde que ese cambio se confirma en la base de datos.)

- **`ExecutionEventSignal` (`SmartLifecycle`):** mantiene un hilo virtual (`execution-events-listener`) con una conexión JDBC dedicada **fuera de HikariCP** ejecutando `LISTEN execution_events`. Llama a `PGConnection.getNotifications(1000)` y tras 10 ciclos silenciosos (~10 s) comprueba `isValid(1)`. Si la conexión cae, marca `listening = false`, reintenta cada **1 s** y, al reconectar, incrementa un contador de versión global (`epoch`) y llama a `wakeEveryStream()` para que todos los flujos relean por si perdieron avisos durante el corte. El aviso **no transporta los datos**: solo indica «hay filas nuevas en la tabla».
- **`ExecutionEventStream` (`GET .../executions/{id}/events`):**
  - Ejecuta cada cliente SSE en un **hilo virtual propio** y permite como máximo **5 flujos abiertos por cuenta** (`429 Too Many Requests`).
  - Acepta cursor en `Last-Event-ID` o `?after=`. Si el cursor no existe o es de otra ejecución, envía `event: reset` con el `ExecutionDTO` actual y el último `id` conocido, que pasa a ser el cursor del cliente. Lee primero ese `id` y después el estado, para que el estado incluya todo lo que el cursor se salta.
  - Lee lotes de hasta **200 eventos** (`ExecutionFeed.next`, `@Transactional(readOnly = true)`), comprobando `users.isSessionCurrent(userId, tokenVersion)` en cada lectura.
  - Cuando no hay eventos nuevos y la ejecución sigue activa, espera en `signal.await` hasta **15 s** (enviando `:keep-alive` si `LISTEN` está sano) o **1 s** (sondeo de respaldo si `LISTEN` se cayó).
  - **Cierre automático:** al alcanzar `RELEASED` y entregar el último evento, **el servidor cierra el flujo SSE**. Si en ese flujo no ha salido `PHASE/RELEASED` (los eventos se purgaron o el cliente ya los tenía todos), envía antes un `event: reset` con el `ExecutionDTO` final: sin él, `EventSource` tomaría el cierre por un corte y reconectaría sin fin. También envía `event: renew` con `{"after": <cursor>}` al caducar el JWT de acceso (margen de 30 s en `SseEmitter`) para que el cliente renueve la cookie y reabra sin huecos, y cierra todos los flujos ordenadamente al apagarse la JVM (`ContextClosedEvent`).

### 8.3 Telemetría cada 5 s (`TelemetryCollector` y `CounterScraper`)

Cada **5 s** (`fixedRate`), `TelemetryCollector.collect()` aplica el patrón de dos transacciones:

1. **TX 1:** comprueba si la ejecución activa está en `RUNNING` sin `stopCause` y copia el plan y sus `ExecutedComponent`.
2. **Fuera de transacción:**
   - `ComposeRuntimeEngine.usage(plan)` ejecuta `compose ps` (4 s) y un único `docker stats --no-stream --format json` (4 s). `0B / 0B` (contenedor parado) se guarda como `null`, nunca como `0`.
   - `CounterScraper.scrape(plan)` consulta en paralelo con `HttpClient.sendAsync` (timeout de **3 s** por nodo) los endpoints `/metrics` Prometheus, filtra por etiquetas declaradas en cada `MetricSeries` y omite los nodos que no responden.
3. **TX 2 (`FOR UPDATE`):** vuelve a bloquear la ejecución y comprueba que sigue en `RUNNING` sin `stopCause` (si llegó `Stop` durante la lectura, descarta la muestra) antes de insertar en `execution_metric_samples` y `execution_counter_samples`.

**Ausente nunca es cero:** una lectura fallida deja `cpuPercent`/`memoryBytes` en `null` (hueco en la gráfica) y omite claves del mapa `counters` («No reading» en el inspector), distinto de un `0` real medido.

| Tipo | Comprobación de salud | Métricas recogidas además de CPU y RAM | Fuente |
| --- | --- | --- | --- |
| `HTTP_SERVICE` | `GET :8080/health` | Comunes: `requests`, `errors`, `requests_rejected`. Por perfil: `database_queries`; `cache_hits`, `cache_misses`, `cache_errors`; `tasks_published`, `tasks_publish_failed`; `downstream_calls`, `downstream_failures`, `downstream_timeouts`. | `/metrics` de `demo-app` |
| `WORKER` | `GET :8080/health` (`rabbit`, `workerConsumer` y destino `db`/`redis` si hay `result`) | `tasks_completed`, `tasks_retried`, `tasks_failed`, `processing_time_avg_ms` (`GAUGE`); con `result`: `results_written`, `results_write_failed`. | `/metrics` de `demo-app` |
| `POSTGRESQL` | `pg_isready` `:5432` | Medido en el cliente (`database_queries`, `results_written`). | Cliente que lo usa |
| `REDIS` | `redis-cli ping` → `PONG` | Medido en el cliente (`cache_hits/misses/errors`, `results_written`). | Cliente que lo usa |
| `RABBITMQ` | `rabbitmq-diagnostics check_port_connectivity` | `messages_ready` (`GAUGE`), `messages_unacked` (`GAUGE`), `messages_published`, `messages_delivered`. | `:15692/metrics` |
| `LOAD_BALANCER` | `GET :8404/health` + sondas activas a cada backend | `requests`, `errors` (respuestas 5xx, también las que da HAProxy cuando no le queda ningún backend), `active_backends` (`GAUGE`) y, por cada backend (`subject`), `backend:<uuid>:requests` y `backend:<uuid>:up` (`state="UP"`). | `:8404/metrics` de HAProxy |
| `Workload` (k6) | Estado del contenedor | `requests`, `failedRequests`, `droppedIterations`, `averageLatencyMs`, `p95LatencyMs`, `operations`. | Resumen final `INFRACTURE_SUMMARY` |

### 8.4 Cómo consume cada vista del frontend estos canales

Cada vista del escenario utiliza solo el canal que necesita:

- **Vista Live (`/projects/:projectId/scenarios/:scenarioId/live`):** `useLiveRun` abre el **SSE** (`useExecutionEvents`) a partir del último cursor de evento ya cargado por `clientLoader` (`?after=<lastEventId>`):
  - Al abrirse o reconectarse el SSE (`onOpen`), refresca `GET .../executions/{id}` para cerrar cualquier carrera ocurrida entre la carga inicial y la apertura del stream.
  - Los eventos `STATE` y `EVENT` se añaden directamente a `run.events` y disparan un refresco agrupado (como máximo una petición en vuelo más otra pendiente para evitar solapes) de `GET .../executions/{id}`. Si llega `PHASE/RELEASED` o un `reset` con `RELEASED` (o si `Stop` responde ya con `RELEASED`), la ruta revalida y navega directamente a **Runs**.
  - Los eventos `LOG` incrementan `logPulse` sin entrar en `run.events`: si el usuario tiene abierto el panel de logs (`useRunLogs`), las peticiones de `GET .../event-page?category=LOGS` se agrupan (como máximo una en vuelo más una de puesta al día, incluso ante ráfagas de 100 líneas); si el panel está cerrado, **no se hace ninguna petición**.
  - Las métricas se leen aparte cada **5 s** (`GET .../metrics?after=<lastSampleId>`, pausado con pestaña oculta y con puesta al día inmediata al volver a primer plano). Si el SSE devuelve `reset` o queda no disponible (p. ej. `429`), pasa automáticamente a sincronización incremental completa (`readOn`).
- **Vista Design (`/projects/:projectId/scenarios/:scenarioId`):** mientras no haya ejecución activa no abre ningún SSE (solo comprueba `GET .../executions/current` al recuperar el foco de la pestaña). Solo si el escenario está bloqueado por una ejecución activa, `useExecution` abre SSE para mantener el lienzo en solo lectura y desbloquearlo en cuanto llega `RELEASED`.
- **Vista Runs (`/projects/:projectId/scenarios/:scenarioId/executions/:executionId`):** lectura estática sin SSE ni polling sobre el detalle, eventos y métricas, con logs bajo demanda y avisos de retención.

---

## 9. Anatomía interna de las imágenes del experimento (plano de datos)

![Recorrido del tráfico dentro de k6, HAProxy, demo-app y los almacenes temporales](images/execution-architecture/09-interiores-experimento.png)

### 9.1 `infracture/demo-app`: una imagen para `HTTP_SERVICE` y `WORKER`

`demo-app` es una única aplicación Spring Boot sobre Java 25 con **hilos virtuales**, `SerialGC` y caché AOT (`/app/app.aot`). Desactiva por defecto las autoconfiguraciones de JDBC, Redis y RabbitMQ y activa solo las piezas que pide el rol (`APP_ROLE=http|worker`), el perfil (`APP_MODE`) y las variables de entorno. `DemoStartupValidator` valida todos los rangos al iniciar.

#### Pipeline HTTP común (`APP_ROLE=http`)

Un filtro y un interceptor se aplican exclusivamente a las rutas de negocio (`/`, `/items`, `/items/**`, `/tasks`) y **nunca** a `/health` ni `/metrics`:
1. **Filtro `ApiCounters` (`OncePerRequestFilter`):** incrementa `infracture.requests` y, ante excepción o estado `>= 400`, `infracture.request.errors`.
2. **Interceptor `ResponseDelay` (`HandlerInterceptor`):**
   - **Límite de concurrencia:** adquiere sin bloqueo un permiso de `Semaphore(MAX_CONCURRENT_REQUESTS)`. Si está lleno, suma `infracture.requests.rejected` y devuelve **`503 Service Unavailable`**. El permiso se libera en el bloque de error si se inyecta un `500` antes de entrar al controlador, o en `afterCompletion` al terminar la petición.
   - **Latencia y jitter:** espera `RESPONSE_DELAY_MS + random(0..RESPONSE_JITTER_MS)`.
   - **Tasa de error uniforme (acumulador tipo Bresenham):** algoritmo determinista que reparte los errores uniformemente sin depender del azar: sobre el índice secuencial `seq` de petición admitida (`slot = floorMod(seq, 100)`), responde **`500 Internal Server Error`** si `((slot + 1) * rate) / 100 > (slot * rate) / 100`, fallando exactamente `rate` de cada 100 peticiones admitidas.

#### Comportamiento de cada perfil HTTP

- **`STATELESS`:** responde únicamente a `GET /` con metadatos del nodo.
- **`DATABASE_CRUD`:** pool HikariCP de **22 conexiones** (margen para 20 VUs de k6 sin ahogar `/health`, `connectionTimeout=1500ms`). Al arrancar, `ItemStore.initialize()` toma `pg_advisory_xact_lock(97)`, crea `items` y siembra de forma idempotente 1.000 ítems (`1..1000`). Expone `GET /items/{id}`, `POST /items` (`201`) y `PUT /items/{id}` (incrementa `version`). Si `DATABASE_QUERY_DELAY_MS > 0`, ejecuta `pg_sleep` y la consulta dentro de la misma transacción.
- **`CACHE_ASIDE`:** cliente Lettuce (`commandTimeout=1000ms`) con claves `item:<host-postgresql>:<id>` y TTL `CACHE_TTL_SECONDS`.
  - En `GET /items/{id}` busca primero en Redis (`X-Cache: HIT`); si falta (`MISS`), lee de PostgreSQL y guarda en Redis con TTL; si Redis falla o contiene JSON corrupto, responde `X-Cache: BYPASS` sumando `cache_errors` (nunca `cache_misses`).
  - En `PUT /items/{id}` aplica **borrar → escribir → borrar**: invalida primero en Redis (si falla, aborta con `503` sin tocar PostgreSQL), actualiza PostgreSQL y vuelve a invalidar en Redis en modo *best-effort*.
- **`QUEUE_PRODUCER`:** declara `infracture.tasks` e `infracture.tasks.failed` (`ConfirmType.CORRELATED`, `publisherReturns=true`, `mandatory=true`). `POST /tasks` publica un JSON persistente con `x-attempt: 1` y espera confirmación del broker hasta `2000 ms`: si confirma devuelve **`202 Accepted`** (`tasks_published`); si no, **`503`** (`tasks_publish_failed`).
- **`DOWNSTREAM_HTTP`:** solo compone `GET /` y reenvía una lista blanca fija de rutas (`GET /items/{id}`, `POST /items`, `PUT /items/{id}`, `POST /tasks`), sin redirecciones, con cuerpo ≤ `16 KiB` y preservando `Content-Type`, `Location` y `X-Cache`. Traduce timeouts del destino a **`504`** (`downstream_timeouts`) y errores de red o no-2xx en `/` a **`502`** (`downstream_failures`).

#### Comportamiento del Worker (`APP_ROLE=worker`, `APP_MODE=CONSUMER`)

- **Consumo y concurrencia:** `SimpleMessageListenerContainer` con `AcknowledgeMode.MANUAL`, `prefetchCount=1`, `CONCURRENCY` hilos (`1..20`) y apagado ordenado de `4 s`. El indicador `workerConsumer` solo reporta `UP` con consumidores activos.
- **Procesamiento, fallos y reintentos:** descarta mensajes malformados con `basicReject(..., false)`. Para tareas válidas simula `PROCESSING_MS` (medido en `processing_time_avg_ms`, excluyendo el I/O de `result`) y evalúa `UUID.nameUUIDFromBytes((taskId + ":" + attempt))` mod `100 < failurePercent`: para un mismo `(taskId, attempt)` la decisión es determinista e independiente entre reintentos (aunque cada ejecución genera UUIDs de tarea aleatorios, por lo que distintas ejecuciones fallan tareas distintas manteniendo la proporción esperada).
  - Si falla y `attempt < maxAttempts`, republica en `infracture.tasks` con `x-attempt = attempt + 1`; si agotó los intentos, publica en `infracture.tasks.failed` con `x-failed-reason = MAX_ATTEMPTS_EXCEEDED`. Solo tras confirmación del broker (`2000 ms`) envía `basicAck` al original (si falla la confirmación, espera `1000 ms` y hace `basicNack` con requeue).
- **Puerto opcional `result` (0..1, escrito antes del ACK manual):**
  - **PostgreSQL (`postgresql://`):** pool Hikari `CONCURRENCY + 1`, tabla `task_results(task_id PK, sequence, worker, attempts, processed_at)` creada bajo `pg_advisory_xact_lock(1001)` e inserción idempotente `ON CONFLICT (task_id) DO NOTHING`.
  - **Redis (`redis://`):** Lettuce `commandTimeout=1s`, `REJECT_COMMANDS`, escritura idempotente `SET result:<taskId> <json> NX EX 1800`.
  - Un fallo de escritura suma `results_write_failed` y entra en reintentos sin enviar ACK; una reentrega duplicada confirma la tarea sin duplicar `results_written`.

### 9.2 `infracture/load-balancer` (HAProxy)

<a id="14-load-balancer"></a>

La imagen [`load-balancer/`](../load-balancer) parte de `haproxy:3.2-alpine` fijada por digest y corre como usuario no privilegiado `haproxy`. `/run.sh` escribe `HAPROXY_CONFIG` (generada en Java por `LoadBalancerDriver`, sin texto libre de usuario) en `/tmp/haproxy.cfg` y lanza `exec haproxy -db -f /tmp/haproxy.cfg`.

- **Puertos internos:** `:8080` recibe el tráfico (`balance roundrobin` o `balance leastconn`, `option http-buffer-request`, `option redispatch 1`, `retries 2`, `retry-on conn-failure empty-response`, `nbthread 1`, `maxconn 2000`, `hard-stop-after 5s`) y `:8404` sirve `/health` (`200 ok`) y `/metrics` (Prometheus), con los servidores nombrados siempre `c-<backendKey>` aunque conecten mediante el alias y puerto del proxy (`p-<backendKey>:<puerto>`).
- **Sondas y DNS:** usa `resolvers docker` (`parse-resolv-conf`, `hold 2s`, `init-addr libc,none`) y comprobaciones activas `GET /health` esperando `200` (`inter`, `fall`, `rise`).
- **Nota operativa:** a través del proxy de conexiones ([ADR 0041](adr/0041-proxy-de-conexiones-con-toxiproxy.md)), al parar un backend el alias del proxy sigue resolviéndose en DNS y Toxiproxy cierra la conexión al fallar el dial hacia `c-<uuid>:8080`; `option http-buffer-request` + `retry-on conn-failure empty-response` redistribuye peticiones en curso hacia los backends sanos mientras las sondas activas (`unhealthyThreshold`) marcan el servidor `DOWN`. Al rearrancarlo, `healthyThreshold` controla su vuelta a `UP`. Con varios backends `DATABASE_CRUD` o `CACHE_ASIDE`, `REPEATED_READ` funciona con bases compartidas o separadas, mientras que `WEIGHTED_CRUD` necesita compartir PostgreSQL (y Redis) para ver desde todos los backends los ítems creados.

### 9.3 `infracture/load-generator` (Grafana k6)

La imagen [`load-generator/`](../load-generator) trae cuatro scripts fijos en `/scripts/` y `/run.sh` elige el correspondiente a `WORKLOAD_PROFILE` lanzando `exec k6 run --quiet <script>` (usando `exec` para que `SIGTERM` de `stopLoad` llegue a k6 y ejecute `handleSummary`):

- **Executor común (`lib/load.js`):** `constant-arrival-rate` (`rate = REQUESTS_PER_SECOND`, `preAllocatedVUs = maxVUs = VIRTUAL_USERS`, `duration = DURATION_SECONDS`, `gracefulStop = 5s`, `discardResponseBodies = true`). Si los VUs se saturan, k6 cuenta el déficit en `dropped_iterations`.
- **Generador determinista (`lib/selection.js`):** en cada iteración `i`, mezcla `(seed ^ imul(i + 1, 0x9e3779b1)) >>> 0` en `mulberry32`. En `REPEATED_READ`, las iteraciones descartadas no consumen índice, de modo que dos ejecuciones con la misma semilla eligen exactamente la misma secuencia de ítems.
- **Estado acotado en `WEIGHTED_CRUD` (`lib/crud.js`):** extrae 5 valores en orden fijo por iteración (`op`, `reuse`, `id`, `name`, `quantity`), por lo que la secuencia de operaciones y cargas útiles es determinista para cada `(seed, iteración)`. Cada VU mantiene una lista FIFO de hasta **50 IDs** recién creados y reutiliza uno con probabilidad del 50 %; como esa lista vive por VU, los IDs reutilizados concretos dependen de la planificación entre VUs.
- **Resumen final:** `handleSummary` imprime `INFRACTURE_SUMMARY <json>` en `stdout`, parseado por `ComposeRuntimeEngine.stopLoad()` y guardado una única vez en `executed_workloads`. Lo que k6 no midió queda en `null`.

---

## 10. Snapshot inmutable, historial y política de retención

Al reservar una ejecución, PostgreSQL congela en `executions`, `executed_components`, `executed_connections` y `executed_workloads` la revisión y nombre congelado (`scenario_name`), la configuración y versión de contrato de cada nodo y de la carga, el `ExecutionPlan` JSONB y la duración calculada mediante columna generada almacenada (`duration_seconds`, `V30`). `V21` eliminó el `CHECK` de tipos en `executed_components` para no tener que migrar el historial al añadir tipos nuevos.

### Retención y purga por lotes (`EvidenceRetentionService`)

`EvidenceRetentionService` ejecuta cada hora (`infracture.execution.retention.purge-interval=1h`) tres purgas en SQL nativo por lotes de **200 ejecuciones** (solo sobre ejecuciones liberadas, `released_at IS NOT NULL`):

| Categoría | Retención por defecto | Propiedad | Columna de marca | Qué se borra |
| --- | --- | --- | --- | --- |
| Logs (`LOG`) | **7 días** desde `released_at` | `infracture.execution.retention.logs` | `logs_purged_at` | Filas `kind = 'LOG'` de `execution_events`. |
| Eventos (`EVENT`, `STATE`) | **30 días** desde `released_at` | `infracture.execution.retention.events` | `events_purged_at` | Filas `kind IN ('STATE', 'EVENT')` de `execution_events`. |
| Métricas | **30 días** desde `released_at` | `infracture.execution.retention.metrics` | `metrics_purged_at` | `execution_metric_samples` (y en cascada `execution_counter_samples`). |
| Snapshot, plan y resumen | Hasta borrar escenario, proyecto o cuenta | — | — | Se conserva íntegro. |

Cada purga exige `EXISTS (...)` antes de escribir `*_purged_at`, de modo que `GET .../executions/{id}` y `event-page` distinguen con precisión entre evidencia caducada, nunca recogida, lectura ausente y valor `0`.

### Endpoints principales de ejecución e historial

| Endpoint | Método | Propósito |
| --- | --- | --- |
| `/api/v1/projects/{pid}/scenarios/{sid}/executions` | `POST` | Reservar revisión exacta y compilar `ExecutionPlan` (`202` / `409` / `422`). |
| `/api/v1/projects/{pid}/scenarios/{sid}/executions/current` | `GET` | Ejecución activa de un escenario (`200` o `204`). |
| `/api/v1/projects/{pid}/scenarios/{sid}/executions/{eid}` | `GET` | Detalle completo del propietario (snapshot, plan sin secretos, retención). |
| `/api/v1/projects/{pid}/scenarios/{sid}/executions/{eid}/stop` | `POST` | Solicitar `Stop` o rearmar `Retry cleanup` (`202`). |
| `/api/v1/projects/{pid}/scenarios/{sid}/executions/{eid}/events` | `GET` | Flujo SSE reactivo (`text/event-stream`, cursor `Last-Event-ID` / `?after=`). |
| `/api/v1/projects/{pid}/scenarios/{sid}/executions/{eid}/event-page` | `GET` | Página JSON acotada (`category=EVENTS\|LOGS`, `after`, `limit <= 200`). |
| `/api/v1/projects/{pid}/scenarios/{sid}/executions/{eid}/metrics` | `GET` | Serie temporal de todos los nodos (`from`, `to`, `after`, `limit <= 1000`). |
| `/api/v1/executions` | `GET` | Historial paginado del propietario (filtros `scenarioId`, `result`, `from`, `to`, `sort`). |

---

## 11. Mapa del código, fronteras entre módulos y evolución futura

<a id="16-mapa-al-código"></a>

El backend es un monolito modular en Spring Boot ([ADR 0018](adr/0018-monolito-modular-con-spring-boot.md)). Los módulos de dominio principales (`identity`, `catalog`, `project`, `execution`) siguen las cuatro capas `api → application → domain → persistence`; otros más ligeros solo incluyen las capas que necesitan (por ejemplo, `activity` lee `project` y `execution` sin tablas ni dominio propios, y `examples` solo carga datos iniciales en `example_records`). Para evitar dependencias circulares, `project` e `identity` declaran interfaces mínimas (`ScenarioExecutionControl`, `AccountExecutionControl`, `AccountProjectControl`) que implementan `execution` y `project`:

![Módulos del backend e inversión de dependencias](images/execution-architecture/10-mapa-modulos-y-tablas.png)

El detalle clase por clase se mantiene actualizado en [`docs/CODE_MAP.md`](CODE_MAP.md).

### Qué queda preparado para fases posteriores (fuera de `0.1.0`)

Estas capacidades no existen todavía en el código; las dos primeras pertenecen a la Fase 4 ([`docs/PHASE_4_SPEC.md`](PHASE_4_SPEC.md)):

| Evolución futura | Qué hará | Qué deja preparado el diseño actual |
| --- | --- | --- |
| **Fallos controlados (`FaultAction`)** | Ya implementados parar y arrancar cualquiera de los seis tipos con ventana de recuperación de 60 s ([ADR 0040](adr/0040-un-fallo-solicitado-no-termina-la-ejecucion.md)) y el enrutado de todas las conexiones y la carga a través del proxy Toxiproxy ([ADR 0041](adr/0041-proxy-de-conexiones-con-toxiproxy.md)); quedan por añadir duración programada, pausa, CPU dinámica y el control de latencia sobre las rutas del proxy (`#238`). | `fault_actions` ya usa `target_kind`/`target_key` extensible y endpoints unificados; `ExecutionPlan.proxy` ya expone cada arista como `source:port:target` y `workload:target` sobre un puerto dedicado de Toxiproxy con API autenticada lista para aplicar toxics `latency` en `#238`. |
| **Análisis de impacto** | Calcular mediante recorrido en anchura (BFS) qué nodos quedan afectados por un fallo. | El grafo de dependencias ya es explícito y acíclico. |
| **Laboratorios guiados** | Escenarios evaluables con objetivos, pistas e intentos ligados a una ejecución. | El snapshot inmutable, las métricas y el resumen de carga ya ofrecen evidencia verificable. |
| **Una ejecución por usuario (Cloud)** | Permitir varias ejecuciones simultáneas aisladas por cuenta. | La reserva global es un índice único parcial (`ux_executions_single_active`) sustituible por una clave por propietario ([ADR 0015](adr/0015-una-ejecucion-por-instancia-en-local.md)). |
| **Otros motores de ejecución** | Ejecutar el mismo plan sobre otro destino (p. ej. Kubernetes). | `ExecutionPlan` es agnóstico de Compose y solo `ComposeRuntimeEngine` conoce Docker. |

### Decisiones de arquitectura (ADRs) y referencias

| ADR | Decisión registrada |
| --- | --- |
| [0003](adr/0003-catalogo-controlado-con-contratos-versionados.md) · [0010](adr/0010-una-sola-version-ejecutable-del-contrato.md) | Catálogo controlado en código con una sola versión ejecutable del contrato. |
| [0004](adr/0004-ejecuciones-ligadas-a-una-revision-inmutable.md) · [0009](adr/0009-guardado-del-grafo-completo-con-revision-esperada.md) | Guardado completo con revisión esperada y ejecuciones ligadas a un snapshot inmutable. |
| [0011](adr/0011-puertos-con-nombre-que-piden-capacidades.md) · [0012](adr/0012-la-carga-es-un-workload-del-escenario.md) · [0016](adr/0016-limites-de-la-carga-constant-http.md) | Puertos por capacidad y `Workload` como ajuste del escenario con límites acotados. |
| [0013](adr/0013-motor-de-ejecucion-con-docker-compose.md) · [0015](adr/0015-una-ejecucion-por-instancia-en-local.md) · [0030](adr/0030-contenedores-sin-privilegios.md) · [0039](adr/0039-volumenes-etiquetados-para-datos-de-componentes.md) · [0040](adr/0040-un-fallo-solicitado-no-termina-la-ejecucion.md) · [0041](adr/0041-proxy-de-conexiones-con-toxiproxy.md) | Motor Docker Compose con `docker-proxy`, reserva global en local, contenedores sin privilegios, volúmenes etiquetados por ejecución, fallos controlados con ventana de recuperación y proxy de conexiones con Toxiproxy. |
| [0005](adr/0005-recuperacion-sin-reanudacion-automatica.md) · [0025](adr/0025-bucle-de-reconciliacion-con-bloqueo-de-fila.md) · [0026](adr/0026-la-causa-de-parada-mas-grave-decide-el-resultado.md) · [0027](adr/0027-ejecuciones-abiertas-por-un-proceso-anterior.md) · [0028](adr/0028-reintentos-de-la-limpieza.md) · [0029](adr/0029-tiempo-limite-fijado-por-el-servidor.md) | Bucle reconciler con bloqueo de fila, peor causa gana, sin reanudación tras reinicio, reintentos de limpieza y plazo fijado por el servidor. |
| [0017](adr/0017-eventos-de-ejecucion-por-sse-con-aviso-de-postgresql.md) · [0018](adr/0018-monolito-modular-con-spring-boot.md) · [0034](adr/0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md) | Eventos por SSE con `LISTEN`/`NOTIFY` de PostgreSQL, monolito modular y borrado en dos pasos. |

**Referencias técnicas externas:** [Docker Compose Specification](https://docs.docker.com/reference/compose-file/services/), [HAProxy ACLs & Health Checks](https://docs.haproxy.org/3.2/configuration.html#7), [Grafana k6 Executors](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/), [PostgreSQL `LISTEN`/`NOTIFY`](https://www.postgresql.org/docs/current/sql-notify.html), [Kubernetes Controller Pattern](https://kubernetes.io/docs/concepts/architecture/controller/), [OASIS TOSCA Requirements & Capabilities](https://docs.oasis-open.org/tosca/TOSCA/v2.0/TOSCA-v2.0.html), [TLA+ & AWS Formal Methods](https://lamport.azurewebsites.net/tla/formal-methods-amazon.pdf).
