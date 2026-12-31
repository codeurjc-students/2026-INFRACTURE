# Guía de desarrollo

Esta guía describe el estado técnico actual de **Infracture Local** (versión `0.1`): tecnologías, herramientas, arquitectura, control de calidad, empaquetado, proceso de desarrollo y comandos para trabajar sobre el código. Los comandos se ejecutan desde la raíz del repositorio salvo que se indique otro directorio.

Los documentos de inicio del proyecto ([`state-of-the-art.md`](state-of-the-art.md), [`objectives.md`](objectives.md), [`methodology.md`](methodology.md), [`initial-features.md`](initial-features.md), [`analysis.md`](analysis.md) y [`authors.md`](authors.md)) se conservan tal como se escribieron en fases anteriores. El vocabulario común está en [`GLOSSARY.md`](../GLOSSARY.md) y las decisiones técnicas en [`docs/adr/`](adr/).

## Índice

- [Introducción](#introducción)
- [Tecnologías](#tecnologías)
- [Herramientas](#herramientas)
- [Arquitectura](#arquitectura)
  - [Modelo del dominio](#modelo-del-dominio)
  - [API REST](#api-rest)
  - [Arquitectura del servidor](#arquitectura-del-servidor)
  - [Arquitectura del cliente](#arquitectura-del-cliente)
- [Control de calidad](#control-de-calidad)
- [Despliegue](#despliegue)
- [Proceso de desarrollo](#proceso-de-desarrollo)
- [Ejecución y edición del código](#ejecución-y-edición-del-código)
- [Ejecución de pruebas](#ejecución-de-pruebas)

## Introducción

Infracture Local es una aplicación web **SPA** (*Single Page Application*) con cliente React y servidor Spring Boot (monolito modular) para diseñar arquitecturas de sistemas distribuidos, ejecutarlas en local sobre contenedores Docker aislados y observar sus estados, logs, eventos, métricas e historial.

En desarrollo trabajan como procesos separados: Vite sirve la SPA en `localhost:5173` y reenvía `/api` al backend en `localhost:8080`, mientras Docker Compose levanta PostgreSQL (`5432`), RustFS (`9000` y consola `9002`, [ADR 0033](adr/0033-rustfs-como-almacenamiento-s3.md)) y Mailpit (`1025` SMTP y web en `127.0.0.1:8025`, [ADR 0036](adr/0036-correo-por-smtp-con-mailpit-en-local.md)). Con el perfil `app`, el backend también corre en contenedor y accede a Docker únicamente a través de `docker-proxy`. En la distribución final, una sola imagen sirve la SPA compilada y la API `/api/v1` por HTTPS en `https://localhost/` (puerto `443` hacia el `8443` interno).

Las funcionalidades previstas para fases posteriores (laboratorios guiados, inyección de fallos en caliente, comparativa de ejecuciones y análisis de impacto) quedan fuera de esta versión y no tienen tablas ni endpoints todavía.

## Tecnologías

Las versiones fijadas en el proyecto provienen de [`.java-version`](../.java-version), [`.nvmrc`](../.nvmrc), [`backend/pom.xml`](../backend/pom.xml), [`frontend/package.json`](../frontend/package.json), [`compose.yaml`](../compose.yaml), [`docker/Dockerfile`](../docker/Dockerfile) y [`docker/docker-compose.yml`](../docker/docker-compose.yml).

### Servidor y persistencia

- [Eclipse Temurin (Java)](https://adoptium.net/) 25 LTS y [Spring Boot](https://spring.io/projects/spring-boot/) `4.2.1` implementan el monolito modular (`api`, `application`, `domain`, `persistence`), la seguridad y el servidor HTTPS ([ADR 0018](adr/0018-monolito-modular-con-spring-boot.md)).
- [Spring Security](https://spring.io/projects/spring-security/), [JJWT](https://github.com/jwtk/jjwt) `0.13.0` y [Bouncy Castle](https://www.bouncycastle.org/) (`bcprov-jdk18on` `1.87`) gestionan las cookies `HttpOnly` de acceso y renovación, CSRF y el cifrado de contraseñas con Argon2id ([ADR 0002](adr/0002-proteccion-csrf-con-jwt-en-cookies.md), [ADR 0006](adr/0006-argon2id-para-contrasenas.md), [ADR 0032](adr/0032-sesiones-por-id-y-version-de-token.md)).
- [PostgreSQL](https://www.postgresql.org/) `18.7-alpine` y [Flyway](https://documentation.red-gate.com/fd) mantienen las 37 migraciones SQL (`V1`–`V37`) con `ddl-auto=validate` y `LISTEN`/`NOTIFY` para avisar de eventos SSE ([ADR 0017](adr/0017-eventos-de-ejecucion-por-sse-con-aviso-de-postgresql.md), [ADR 0019](adr/0019-postgresql-y-flyway-para-la-plataforma.md)).
- [RustFS](https://rustfs.com/) `1.0.7` y [AWS SDK for Java S3](https://aws.amazon.com/sdk-for-java/) `2.61.7` guardan avatares PNG y portadas SVG detrás de la interfaz `ObjectStorage` ([ADR 0033](adr/0033-rustfs-como-almacenamiento-s3.md)).
- [Spring Boot Mail (`spring-boot-starter-mail`)](https://docs.spring.io/spring-boot/reference/io/email.html) (Jakarta Mail / Angus Mail) y [Mailpit](https://mailpit.axllent.org/) `v1.35.1` (fijado por digest) envían y reciben correo SMTP estándar en local y en pruebas ([ADR 0036](adr/0036-correo-por-smtp-con-mailpit-en-local.md)).
- [MapStruct](https://mapstruct.org/) `1.7.0` genera los mappers; [springdoc-openapi](https://springdoc.org/) `3.3.1` y [OpenAPI Generator](https://openapi-generator.tech/) `7.17.0` exportan `docs/api/api-docs.yaml` y `docs/api/api-docs.html` ([ADR 0023](adr/0023-contrato-openapi-generado-desde-el-codigo.md)).

### Cliente SPA

- [Node.js](https://nodejs.org/) `24.24.0`, [React](https://react.dev/) `^19.3.1`, [TypeScript](https://www.typescriptlang.org/) `^5.9.3`, [React Router](https://reactrouter.com/) `^8.5.5` (`ssr: false`, [ADR 0020](adr/0020-react-router-en-modo-spa.md)) y [Vite](https://vite.dev/) `^8.4.6`.
- [Tailwind CSS](https://tailwindcss.com/) `^4.3.5`, [shadcn/ui](https://ui.shadcn.com/) `^4.24.1` sobre [Base UI](https://base-ui.com/) (`@base-ui/react ^1.10.0`), [Lucide React](https://lucide.dev/) `^1.96.0` y [react-easy-crop](https://github.com/ValentinH/react-easy-crop) `^6.3.0` ([ADR 0021](adr/0021-shadcn-ui-sobre-base-ui-con-tailwind.md)).
- [React Flow (`@xyflow/react`)](https://reactflow.dev/) `^12.12.1` para el lienzo y el visor público ([ADR 0014](adr/0014-react-flow-para-el-lienzo.md)), y [Recharts](https://recharts.org/) `^3.11.0` para las gráficas de ejecución.

### Contenedores, motor de ejecución y pruebas

- [Docker Engine](https://docs.docker.com/) y [Docker Compose](https://docs.docker.com/compose/) (CLI con soporte `oci://`) coordinan la plataforma y ejecutan cada experimento en una red aislada ([ADR 0013](adr/0013-motor-de-ejecucion-con-docker-compose.md)).
- [HAProxy](https://www.haproxy.org/) `3.2.29-alpine` actúa como proxy del socket Docker (`docker-proxy`) y como balanceador en los experimentos (`load-balancer`).
- [Grafana k6](https://k6.io/) `2.4.0` ejecuta los cuatro perfiles de carga (`load-generator`, [ADR 0012](adr/0012-la-carga-es-un-workload-del-escenario.md)). `demo-app` corre sobre Java 25 con caché AOT para `HTTP_SERVICE` y `WORKER`.
- Las dependencias temporales y el proxy de conexiones de cada ejecución usan `postgres:18.7-alpine`, `redis:8-alpine`, `rabbitmq:4-management-alpine` y `ghcr.io/shopify/toxiproxy:2.13.0` fijadas por digest SHA-256 ([ADR 0041](adr/0041-proxy-de-conexiones-con-toxiproxy.md)).
- Calidad y pruebas: JUnit 5, Mockito, AssertJ, REST Assured `6.0.1`, Testcontainers, JaCoCo `0.8.16`, Spotless `3.12.0`, Vitest `5.1.2`, Testing Library `16.3.3`, Playwright `1.66.1`, ESLint `10.17.0` y SonarQube Cloud.

## Herramientas

- [Git](https://git-scm.com/) y [GitHub](https://docs.github.com/) para el código, los issues, las pull requests, el tablero de proyecto y GitHub Actions.
- [Maven Wrapper](https://maven.apache.org/wrapper/) (`backend/mvnw`) y [npm](https://docs.npmjs.com/) (`npm ci`).
- [Docker Desktop](https://docs.docker.com/desktop/) (o Docker Engine con Compose en Linux).
- [Visual Studio Code](https://code.visualstudio.com/) (con Extension Pack for Java y TypeScript), [Zed](https://zed.dev/) (configurado en [`.zed/settings.json`](../.zed/settings.json) con el mismo formateador Java [`backend/eclipse-formatter.xml`](../backend/eclipse-formatter.xml)) y **T3 Code** (entorno de trabajo en *worktrees* junto con los asistentes de IA OpenAI Codex, Claude Code y Google Antigravity; véase [`docs/AI_USAGE.md`](AI_USAGE.md)).
- [Postman](https://www.postman.com/) con la [colección del proyecto](api/infracture.postman_collection.json) (76 peticiones en 10 carpetas, captura automática de `XSRF-TOKEN` y `baseUrl` en `http://localhost:8080`).
- [Swagger UI](http://localhost:8080/swagger-ui.html) (con el backend arrancado), [OpenAPI YAML](api/api-docs.yaml), [OpenAPI HTML](api/api-docs.html) y [SonarQube Cloud](https://sonarcloud.io/project/overview?id=codeurjc-students_2026-INFRACTURE).

## Arquitectura

### Modelo del dominio

PostgreSQL mantiene 15 tablas creadas por las migraciones `V1`–`V37`, correspondientes a las entidades JPA de `backend/src/main/java/es/codeurjc/infracture/**/domain/`. Al pulsar `Run`, la revisión editable del escenario se congela en tablas propias de ejecución (`executed_*`) para que ediciones posteriores no alteren el historial ([ADR 0004](adr/0004-ejecuciones-ligadas-a-una-revision-inmutable.md)).

![Modelo de dominio persistente de Infracture: 15 tablas en PostgreSQL separadas por la frontera donde Run congela la revisión](images/development-guide/04-modelo-dominio.png)

El diagrama siguiente detalla los atributos, claves y relaciones entre las 15 tablas:

```mermaid
erDiagram
    users ||--o{ projects : "owns (owner_id)"
    projects ||--o{ scenarios : "contains (project_id)"
    projects |o--o| scenarios : "cover (cover_scenario_id)"
    scenarios ||--o{ components : "contains (scenario_id)"
    components ||--o{ connections : "source/target (scenario_id, key)"
    scenarios ||--o| scenario_workload : "configures (scenario_id)"
    components |o--o{ scenario_workload : "target (target_key)"
    component_template ||--o{ components : "seeds (template_key)"
    scenarios ||--o{ executions : "runs (scenario_id)"
    executions ||--o{ executed_components : "freezes (execution_id)"
    executed_components ||--o{ executed_connections : "source/target (execution_id, key)"
    executions ||--o| executed_workloads : "freezes (execution_id)"
    executed_components ||--o{ executed_workloads : "target (target_key)"
    executions ||--o{ execution_events : "journals (execution_id)"
    executed_components ||--o{ execution_metric_samples : "samples (executed_component_id)"
    execution_metric_samples ||--o{ execution_counter_samples : "records (metric_sample_id)"

    users {
        bigint id PK
        varchar username UK
        varchar email UK
        varchar display_name
        varchar bio
        varchar encoded_password
        varchar role "USER | ADMIN"
        boolean active
        varchar avatar_key
        int token_version
        timestamptz deletion_requested_at
        varchar deletion_error
        timestamptz created_at
        timestamptz updated_at
    }

    component_template {
        bigint id PK
        varchar template_key UK
        varchar name
        varchar type "ComponentType"
        boolean enabled
        jsonb initial_configuration
    }

    projects {
        bigint id PK
        bigint owner_id FK
        varchar name
        varchar description
        varchar visibility "PRIVATE | PUBLIC"
        timestamptz published_at
        bigint cover_scenario_id
        varchar cover_image_key
        int pinned_position
        timestamptz deletion_requested_at
        timestamptz created_at
        timestamptz updated_at
    }

    scenarios {
        bigint id PK
        bigint project_id FK
        varchar name
        varchar description
        int revision
        timestamptz deletion_requested_at
        varchar deletion_error
        varchar retired_cover_key
        timestamptz created_at
        timestamptz updated_at
    }

    components {
        bigint id PK
        bigint scenario_id FK
        uuid component_key
        varchar template_key
        varchar type "ComponentType"
        varchar name
        double position_x
        double position_y
        varchar profile
        jsonb parameters
    }

    connections {
        bigint scenario_id FK
        uuid source_key
        varchar port
        uuid target_key
    }

    scenario_workload {
        bigint scenario_id PK,FK
        uuid target_key
        varchar profile
        jsonb parameters
        int seed
        double position_x
        double position_y
    }

    executions {
        bigint id PK
        bigint scenario_id FK
        int scenario_revision
        varchar scenario_name
        varchar phase "RESERVED..RELEASED"
        varchar stop_cause
        varchar outcome "COMPLETED | FAILED | INTERRUPTED"
        varchar failure_reason
        int cleanup_failures
        varchar cleanup_error
        timestamptz cleanup_failed_at
        timestamptz deadline_at
        timestamptz interrupted_at
        varchar interrupted_phase
        jsonb plan "ExecutionPlan"
        timestamptz created_at
        timestamptz updated_at
        timestamptz released_at
        bigint duration_seconds "generated"
        timestamptz logs_purged_at
        timestamptz events_purged_at
        timestamptz metrics_purged_at
    }

    executed_components {
        bigint id PK
        bigint execution_id FK
        uuid component_key
        varchar name
        varchar type "ComponentType"
        int contract_version
        varchar profile
        jsonb parameters
    }

    executed_connections {
        bigint execution_id FK
        uuid source_key
        varchar port
        uuid target_key
    }

    executed_workloads {
        bigint execution_id PK,FK
        uuid target_key FK
        varchar profile
        int contract_version
        jsonb parameters
        int seed
        timestamptz summary_collected_at
        boolean completed
        bigint requests
        bigint failed_requests
        bigint dropped_iterations
        double average_latency_ms
        double p95_latency_ms
        jsonb operation_summaries
    }

    execution_events {
        bigint id PK
        bigint execution_id FK
        uuid component_key
        varchar kind "STATE | EVENT | LOG"
        timestamptz at
        jsonb payload
    }

    execution_metric_samples {
        bigint id PK
        bigint executed_component_id FK
        timestamptz sampled_at
        double cpu_percent
        bigint memory_bytes
    }

    execution_counter_samples {
        bigint metric_sample_id PK,FK
        varchar name PK
        double value
    }

    example_records {
        varchar example_key PK
        varchar account_key
        bigint resource_id
        timestamptz created_at
    }
```

| Módulo | Entidades | Responsabilidad principal |
| --- | --- | --- |
| `identity` | `User` | Cuentas (`USER` / `ADMIN`), biografía, unicidad normalizada, restricción de único administrador en BD, `token_version` para revocar sesiones y SSE ([ADR 0032](adr/0032-sesiones-por-id-y-version-de-token.md)) y borrado en dos pasos ([ADR 0034](adr/0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md)). |
| `catalog` | `ComponentTemplate` | Seis plantillas fijas (`http-service`, `worker`, `postgresql`, `redis`, `rabbitmq`, `load-balancer`) con nombre editable y estado `enabled`. Los contratos ejecutables viven en `ContractCatalog` ([ADR 0010](adr/0010-una-sola-version-ejecutable-del-contrato.md)). |
| `project` | `Project`, `Scenario`, `Component`, `Connection`, `Workload` | Proyectos con visibilidad, portada SVG y posición fijada en el perfil (`pinned_position`, hasta 3); escenarios editables con revisión optimista ([ADR 0009](adr/0009-guardado-del-grafo-completo-con-revision-esperada.md)), puertos tipados ([ADR 0011](adr/0011-puertos-con-nombre-que-piden-capacidades.md)) y carga posicionable ([ADR 0012](adr/0012-la-carga-es-un-workload-del-escenario.md)). |
| `execution` | `Execution`, `ExecutedComponent`, `ExecutedConnection`, `ExecutedWorkload`, `ExecutionEvent`, `MetricSample` | Instantánea congelada de la ejecución, fases, causa de parada y resultado ([ADR 0026](adr/0026-la-causa-de-parada-mas-grave-decide-el-resultado.md)), reintentos de limpieza ([ADR 0028](adr/0028-reintentos-de-la-limpieza.md)), retención por plazos, diario SSE (`NOTIFY`) y muestras cada 5 s de CPU, memoria y métricas Prometheus. |
| `examples` | `ExampleRecord` | Registro auxiliar para no duplicar ni pisar datos de ejemplo al reiniciar ([ADR 0035](adr/0035-carga-de-ejemplos-con-registro-propio.md)). |

### API REST

Toda la API cuelga de `/api/v1` y agrupa 76 operaciones en 18 controladores REST, documentadas desde el código:

- [Contrato OpenAPI 3.1.0 (YAML)](api/api-docs.yaml)
- [Documentación OpenAPI (HTML)](api/api-docs.html) y [vista pública en raw.githack.com](https://raw.githack.com/codeurjc-students/2026-INFRACTURE/main/docs/api/api-docs.html)
- [Swagger UI local](http://localhost:8080/swagger-ui.html) (o `https://localhost/swagger-ui.html` en distribución HTTPS)
- [Colección Postman (76 peticiones)](api/infracture.postman_collection.json)

| Grupo | Rutas bajo `/api/v1` | Métodos y códigos | Notas y acceso |
| --- | --- | --- | --- |
| Autenticación y CSRF | `/auth/csrf`, `/auth/login`, `/auth/refresh`, `/auth/logout` | `GET /csrf` (`204`), `POST /login` y `/refresh` (`200`), `POST /logout` (`204`) | Público (`/refresh` requiere `RefreshToken`). Emite cookies `HttpOnly` y `XSRF-TOKEN`. |
| Cuenta propia y actividad | `/users`, `/users/me`, `/users/me/email-verification` (`GET`, `/code`, `/verify`), `/users/me/email-change` (`GET`, `POST`, `/code`, `/confirm`, `DELETE`), `/users/me/password`, `/users/me/avatar`, `/users/me/activity` | `POST /users` (`201`), `GET`/`PATCH`/`PUT`/`POST` (`200`), `DELETE /me` (`202`), `DELETE /me/email-change` (`204`), `DELETE /me/avatar` (`200`) | `POST /users` público (`Location: /api/v1/public/users/{username}`); resto autenticado. |
| Catálogo y contratos | `/component-templates`, `/component-contracts`, `/workload-profiles` | `GET` (`200`) | Templates y contratos públicos; `/workload-profiles` autenticado. |
| Descubrimiento y perfiles públicos | `/public/projects`, `/{id}`, `/{id}/cover`, `/{projectId}/scenarios`, `/{scenarioId}`, `/{scenarioId}/graph`, `/public/users/{username}`, `/{username}/avatar`, `/{username}/activity` | `GET` (`200`, `404` si privado o cuenta inactiva) | Público. Solo proyectos `PUBLIC` de cuentas activas; actividad pública en UTC sin horas ni resultados. |
| Proyectos propios | `/projects`, `/projects/pinned`, `/{id}`, `/{id}/visibility`, `/{id}/cover-scenario`, `/{id}/cover`, `/deletions` | `POST` (`201` + `Location`), `GET`/`PUT` (`200`), `DELETE` (`202`) | Propietario autenticado. `PUT /projects/pinned` fija hasta 3 proyectos públicos. |
| Escenarios y grafo | `/projects/{projectId}/scenarios`, `/{id}`, `/{id}/graph`, `/deletions` | `POST` (`201` + `Location`), `GET`/`PUT` (`200`), `DELETE` (`202`) | Propietario autenticado. `PUT /graph` valida `revision` exacta (`409` en conflicto o ejecución). |
| Ejecuciones, SSE, métricas e historial | `/projects/{projectId}/scenarios/{scenarioId}/executions` (`POST`, `/current`, `/{executionId}`, `/stop`, `/events`, `/event-page`, `/metrics`), `/executions` | `POST` (`202` + `Location`), `POST /stop` (`202`), `GET /current` (`200`/`204`), `GET /events` (`text/event-stream`), resto `GET` (`200`) | Propietario autenticado. `422` con `issues` si el escenario no es ejecutable. |
| Administración: cuentas | `/admin/users`, `/{id}`, `/{id}/avatar`, `/{id}/deactivate`, `/{id}/reactivate`, `/deletions` | `GET`/`PATCH`/`POST`/`DELETE /avatar` (`200`), `DELETE /{id}` (`202`) | `ROLE_ADMIN`. `PATCH` solo acepta `displayName`; único `ADMIN` protegido (`409`). |
| Administración: proyectos | `/admin/projects`, `/{projectId}`, `/{projectId}/cover`, `/unpublish`, `/deletions`, `/{projectId}/scenarios`, `/{scenarioId}`, `/{scenarioId}/graph`, `/scenarios/deletions` | `GET`/`POST /unpublish` (`200`), `DELETE` (`202`) | `ROLE_ADMIN`. Consulta solo lectura, despublicación y borrado; sin acceso a ejecuciones ajenas. |
| Administración: catálogo | `/admin/component-templates`, `/{key}` | `GET`/`PATCH` (`200`) | `ROLE_ADMIN`. Edita `name` y `enabled` de las seis plantillas fijas. |

Las sesiones son sin estado con cookies `HttpOnly` (`AuthToken` y `RefreshToken`, `Secure` bajo HTTPS). Cualquier operación de escritura (`POST`, `PUT`, `PATCH`, `DELETE`) exige la cabecera `X-XSRF-TOKEN` obtenida en `GET /api/v1/auth/csrf`. Los errores se devuelven siempre como `application/problem+json` (RFC 7807, [ADR 0024](adr/0024-errores-de-la-api-como-problemdetail.md)).

Los listados paginados aceptan `page` (desde `0`) y `size` (`1`–`100`, por defecto `10`) y devuelven `{ "content": [...], "page": { "size", "number", "totalElements", "totalPages" } }`:
- `GET /api/v1/component-templates`: `q`, `type`.
- `GET /api/v1/public/projects`: `q`, `author`, `blocks` (hasta 4 `ComponentType`, admite repetición), `sort` (`recent` | `name` | `load`).
- `GET /api/v1/executions`: `scenarioId`, `result`, `from`, `to` (ISO-8601), `sort` (`recent` | `oldest` | `longest` | `shortest`).
- `GET /api/v1/admin/users`: `q`, `role`, `active`, `sort` (`recent` | `name` | `username`).
- `GET /api/v1/admin/projects`: `q`, `visibility`, `sort` (`recent` | `name`).
- Las colas cortas `GET .../deletions` devuelven un `List` sin paginar porque solo listan borrados en curso.

Las operaciones largas responden `202 Accepted` sin bloquear el hilo HTTP: el inicio y parada de ejecuciones se procesan en segundo plano (`ExecutionReconciler`) con seguimiento por SSE (`GET .../events`), y los borrados de cuentas, proyectos y escenarios ocultan el recurso de inmediato mientras detienen y limpian cualquier experimento activo.

### Arquitectura del servidor

El backend sigue un monolito modular en cuatro capas (`api → application → domain → persistence`), acompañadas por `activity`, `mail`, `security`, `shared` y el cargador de ejemplos `examples` ([ADR 0018](adr/0018-monolito-modular-con-spring-boot.md)). El detalle clase a clase está en [`docs/CODE_MAP.md`](CODE_MAP.md#backend).

Los dos diagramas siguientes muestran las clases principales y sus dependencias entre capas (sin atributos ni métodos):

![Arquitectura del servidor (1/2): seguridad, identidad y catálogo](images/development-guide/02a-servidor-identidad-catalogo.png)

![Arquitectura del servidor (2/2): proyectos, escenarios y ejecución](images/development-guide/02b-servidor-proyectos-ejecucion.png)

- **`api`**: controladores REST, DTOs y mappers MapStruct; recibe peticiones HTTP/SSE y serializa respuestas. Ningún controlador accede directamente a un repositorio.
- **`application`**: servicios con la lógica de negocio y límites transaccionales; devuelven vistas completas antes de salir de la transacción (`open-in-view=false`).
- **`domain`**: entidades JPA, invariantes y contratos del catálogo y del plan de ejecución.
- **`persistence`**: repositorios Spring Data JPA y especificaciones de consulta.

Para evitar dependencias cíclicas hacia `execution`, `identity` y `project` usan interfaces invertidas (`AccountExecutionControl`, `AccountProjectControl` y `ScenarioExecutionControl`). El acceso a Docker Compose queda encapsulado únicamente en `ComposeRuntimeEngine` detrás de `RuntimeEngine`, y el detalle del motor vive en [`docs/EXECUTION_ARCHITECTURE.md`](EXECUTION_ARCHITECTURE.md).

### Arquitectura del cliente

El cliente es una SPA en React y React Router 8 (`ssr: false`, [ADR 0020](adr/0020-react-router-en-modo-spa.md)) organizada en rutas (`frontend/app/routes/`), áreas funcionales (`frontend/app/features/<área>/` con `api/`, `model/` y `components/`), componentes compartidos (`frontend/app/components/`) y un único cliente HTTP (`frontend/app/shared/api/api-fetch.ts`).

Las vistas de acceso (`login`, `register`, `logout`) van sin barra; la portada y las vistas abiertas usan `public-layout`, y el área privada y `/admin/*` pasan por `private-layout` con `requireUser` (más comprobación de rol `ADMIN`). Las rutas cargan y envían datos con `clientLoader` y `clientAction`. Todo el HTTP pasa por `api-fetch` (que inyecta `X-XSRF-TOKEN` y renueva sesión automáticamente ante un `401`), mientras `use-execution-events` recibe estados, eventos y logs en vivo mediante `EventSource` (SSE). Cada escenario se reparte entre sus vistas **Design**, **Live** y **Runs** (el mapa completo de módulos está en [`docs/CODE_MAP.md`](CODE_MAP.md#frontend)).

![Arquitectura del cliente (1/2): acceso, catálogo, proyectos y administración](images/development-guide/03a-cliente-acceso-proyectos-admin.png)

![Arquitectura del cliente (2/2): editor de escenarios, ejecución en vivo e historial](images/development-guide/03b-cliente-editor-ejecucion.png)

## Control de calidad

Las pruebas cubren seis categorías ([ADR 0022](adr/0022-capas-de-prueba.md)):

| # | Categoría | Herramientas | Qué verifica |
| --- | --- | --- | --- |
| 1 | Unitaria servidor | [JUnit](https://junit.org/junit5/), [Mockito](https://site.mockito.org/), [AssertJ](https://assertj.github.io/doc/) | Reglas de dominio, contratos, política de contraseñas e imágenes, compilación de planes, transiciones y servicios aislados. |
| 2 | Integración servidor-BD | Spring Boot, Flyway, [Testcontainers](https://java.testcontainers.org/) (PostgreSQL y RustFS) | Migraciones `V1`–`V37`, restricciones de unicidad y único administrador, bloqueos, filtros, paginación, S3, actividad y retención. |
| 3 | E2E API | Spring Boot, [REST Assured](https://rest-assured.io/), Testcontainers | Contratos reales bajo `/api/v1`: JWT/CSRF, `Location`, códigos HTTP, `ProblemDetail`, SSE y permisos. |
| 4 | Unitaria cliente | [Vitest](https://vitest.dev/), [Testing Library](https://testing-library.com/docs/react-testing-library/intro/), jsdom (+ `node --test` en `load-generator`) | Formularios, estado del lienzo, borrador local, perfiles, vistas Live/Runs, rutas con `fetch` simulado y librería de k6. |
| 5 | Integración cliente-API | Vitest (`vitest.integration.config.ts`), backend real, Testcontainers | Servicios HTTP del cliente contra Spring Boot real en `localhost:8081`, con y sin datos de ejemplo. |
| 6 | E2E en navegador | [Playwright](https://playwright.dev/), Chromium, stacks desechables | Flujos completos en escritorio, móvil (`390 px`) y teclado (`frontend/test/system/`), y experimentos reales en Docker + RustFS (`frontend/test/execution/`). |

`./mvnw verify` genera informes de cobertura con [JaCoCo](https://www.jacoco.org/jacoco/) (`backend/target/site/jacoco/`) y `npm run test:coverage` con Vitest (`frontend/coverage/`). Ambos lados exigen por separado al menos un **70 %** de líneas cubiertas. [SonarQube Cloud](https://sonarcloud.io/project/overview?id=codeurjc-students_2026-INFRACTURE) analiza Java, TypeScript y CSS en CI y bloquea la integración si falla el Quality Gate; [ESLint](https://eslint.org/) (`--max-warnings=0`), TypeScript y Spotless validan el estilo y el tipado.

**Resultados comprobados en la versión `0.1.0` (`Full CI`, diciembre de 2026):**

| Suite | Resultado | Cobertura / alcance |
| --- | --- | --- |
| Backend (`./mvnw verify`) | 896 / 896 | Umbral de cobertura JaCoCo superado (≥ 70 %) y `spotless:check` limpio. |
| Frontend (`npm run test:coverage`) | 573 / 573 (71 ficheros) | Vitest 91,56 % líneas, 84,76 % ramas; `lint` (0 avisos), `typecheck` y `build` en verde. |
| Librería de carga (`node --test load-generator/test/*.test.js`) | 19 / 19 | Selección determinista por semilla, mezcla CRUD y resumen de k6. |
| Integración cliente-API (`./scripts/test-client-server-integration.sh`) | 45 / 45 | 43 sin ejemplos y 2 con ejemplos cargados contra el backend real. |
| Sistema en navegador (`npm run test:system`) | 27 / 27 | Recorridos completos en escritorio, móvil (`390 px`), teclado y páginas de error. |
| Ejecución real en navegador (`npm run test:execution`) | 20 / 20 | 6 tipos, todos los perfiles y cargas en 8 shards con Docker y RustFS reales. |
| Scripts y workflows OCI (`./scripts/ci/test-publish-distribution.sh`) | 167 / 167 | Resolución de ramas y tags, guardas anti-regresión, renderizado OCI y auditoría YAML. |

**Tamaño del código:** el [análisis de `main` en SonarQube Cloud](https://sonarcloud.io/project/overview?id=codeurjc-students_2026-INFRACTURE) registra Quality Gate aprobado (`OK`), cobertura agregada del **91,7 %** (**94,6 %** de líneas), 303 clases (incluyendo interfaces y enumerados según el criterio de Sonar), 3 088 funciones, 461 archivos y 41 028 líneas de código sin comentarios:

| Tecnología | Líneas de código |
| --- | ---: |
| TypeScript | 25 914 |
| Java | 11 490 |
| CSS | 3 624 |
| **Total** | **41 028** |

## Despliegue

![Arquitectura de despliegue de Infracture: aplicación HTTPS local con docker-proxy como única puerta hacia Docker y variante de desarrollo](images/development-guide/01-arquitectura-despliegue.png)

La aplicación se empaqueta en una única imagen Docker multi-etapa ([`docker/Dockerfile`](../docker/Dockerfile)): compila la SPA con `node:24.24.0-alpine`, construye el JAR de Spring Boot con `eclipse-temurin:25-jdk-alpine` y ejecuta sobre `eclipse-temurin:25-jre-alpine` (con `docker-cli`, `docker-cli-compose` y usuario sin privilegios `infracture`).

Los ficheros [`docker/docker-compose.yml`](../docker/docker-compose.yml) y [`docker/docker-compose-dev.yml`](../docker/docker-compose-dev.yml) coordinan cinco contenedores con *healthchecks*: `platform-postgres`, `platform-storage` (RustFS), `platform-mail` (Mailpit, buzón local en `127.0.0.1:8025`), `docker-proxy` (HAProxy) e `infracture`. El contenedor principal publica HTTPS en `127.0.0.1:443`, corre con sistema de ficheros de solo lectura y sin capacidades Linux ([ADR 0030](adr/0030-contenedores-sin-privilegios.md)), y genera automáticamente un certificado autofirmado persistente si no se monta uno propio.

Para aislar los experimentos, solo `docker-proxy` monta `/var/run/docker.sock:ro` con una lista blanca estricta (`compose up/ps/stop/logs/down`, `stats --no-stream` y limpieza por etiquetas; el resto devuelve `403`). Cada ejecución crea su propia red aislada con contraseñas temporales derivadas en memoria y límites de CPU, memoria, PIDs, componentes y duración máxima ([ADR 0015](adr/0015-una-ejecucion-por-instancia-en-local.md), [ADR 0029](adr/0029-tiempo-limite-fijado-por-el-servidor.md)).

### Artefactos en DockerHub

Los artefactos multi-arquitectura (`linux/amd64` y `linux/arm64`) se publican en DockerHub con descarga anónima:

| Artefacto | Repositorio en DockerHub |
| --- | --- |
| Aplicación combinada (Spring + SPA) | <https://hub.docker.com/r/pruizz/infracture> |
| Docker Compose como artefacto OCI | <https://hub.docker.com/r/pruizz/infracture-compose> |
| Servicios de experimento (`HTTP Service` / `Worker`) | <https://hub.docker.com/r/pruizz/infracture-demo-app> |
| Balanceador de carga (HAProxy) | <https://hub.docker.com/r/pruizz/infracture-load-balancer> |
| Generador de carga (k6) | <https://hub.docker.com/r/pruizz/infracture-load-generator> |

Para ejecutar la aplicación directamente desde el artefacto OCI (con el `.env` en la carpeta actual):

```bash
docker compose -p infracture \
  -f oci://docker.io/pruizz/infracture-compose:latest \
  up -d --wait
```

Las instrucciones completas por sistema operativo (`:latest`, `:0.1` y `:dev`) están en [Ejecución](installation-and-usage.md), y la referencia técnica de variables y construcción en [`docker/README.md`](../docker/README.md).

## Proceso de desarrollo

### Gestión de tareas y Git

El proyecto se organiza con [GitHub Issues](https://github.com/codeurjc-students/2026-INFRACTURE/issues) y el tablero [GitHub Project 2026-INFRACTURE](https://github.com/orgs/codeurjc-students/projects/51). Se utiliza GitHub Flow: cada tarea se desarrolla en una rama corta en inglés (`kebab-case`) con commits bajo *Conventional Commits* y se integra en `main` mediante una *pull request* tras superar los controles de CI. Nunca se realizan commits directos a `main`.

### Integración y entrega continua

Los flujos de GitHub Actions viven en `.github/workflows/` y comparten la lógica de compilación y publicación mediante `publish-distribution.yml` y la acción `.github/actions/build-infracture-images/`:

| Workflow | Disparador | Función |
| --- | --- | --- |
| `development-ci.yml` | `push` en ramas de trabajo | Comprobaciones rápidas: unitarias de backend, `lint`, `typecheck`, tests de frontend y `load-generator`, y `build`. |
| `pull-request-ci.yml` | `pull_request` y `push` a `main` | Suite completa de backend (2 máquinas), frontend con cobertura, scripts de distribución, integración cliente-servidor, pruebas de sistema (2 máquinas), experimentos Docker en Chromium (8 máquinas) y análisis en SonarQube Cloud. |
| `publish-dev.yml` | `workflow_run` tras `Full CI` en `main` | Publica las cuatro imágenes y el Compose OCI con la etiqueta `dev` sin modificar `latest`. |
| `publish-release.yml` | `release` (`published`) | Comprueba que `pom.xml`, `package.json` y `docker-compose.yml` coinciden con el tag y publica las imágenes (`X.Y.0`, `X.Y` y `latest`) y el Compose OCI (`X.Y` y `latest`). |
| `publish-manual.yml` | `workflow_dispatch` | Publica bajo demanda una rama y commit concretos con etiqueta `<rama>-<fechaUTC>-<commit>` sin tocar `dev` ni `latest`. |

`Full CI` decide primero qué hace falta ejecutar ([`plan-checks.sh`](../scripts/ci/plan-checks.sh)):

- **Solo documentación** (`docs/`, `*.md` o `LICENSE`): se omiten las suites de backend, frontend, integración, navegador y experimentos. `Development CI` tampoco se lanza. Basta un fichero fuera de esa lista para que se ejecute todo.
- **`main` tras integrar una PR:** si los ficheros son exactamente los que probó la PR, no se repiten las suites y SonarQube Cloud analiza `main` con la cobertura de aquella ejecución. Si difieren, o si esa cobertura ya no existe (se guarda 7 días), se ejecutan las de backend y frontend.
- **Cualquier otro caso, o si la decisión falla:** se ejecuta todo.

Las suites repartidas terminan en un único check con el nombre que exige la protección de rama, que falla si falla cualquiera de sus partes. El backend junta la cobertura de sus dos partes antes de exigir el 70 %. [`split-tests.mjs`](../scripts/ci/split-tests.mjs) reparte los experimentos por duración, con los segundos de `frontend/test/execution/durations.json`; una prueba que no esté en ese fichero también se ejecuta. En CI, una prueba de navegador que falla se repite una vez y el informe la marca como *flaky*: hay que corregirla, no ignorarla.

Las capas de Docker se guardan en caché solo al publicar desde `main`, porque una PR no puede leer la caché de otra.

### Versionado y publicación de releases

El lanzamiento de cada versión sigue un procedimiento en dos *pull requests* para mantener sincronizadas las versiones del repositorio con las imágenes publicadas (detallado también en [`docs/tracking.md`](tracking.md#publicación-de-una-versión)):

1. **Preparación de la release (PR 1):** fijar la versión `X.Y.0` en `backend/pom.xml`, `frontend/package.json` y `frontend/package-lock.json`, el tag `:X.Y` en `docker/docker-compose.yml`, y pasar las entradas de `Unreleased` en `CHANGELOG.md` a la nueva versión.
2. **Publicación en GitHub:** crear la GitHub Release con tag `X.Y` sobre ese commit integrado. `publish-release.yml` construye y publica los artefactos `X.Y.0`, `X.Y` y `latest` y verifica su descarga anónima.
3. **Siguiente ciclo (PR 2):** subir `main` a `0.2.0-SNAPSHOT` (`backend/pom.xml`), `0.2.0` (`frontend/package.json` y `package-lock.json`) y `:0.2` (`docker/docker-compose.yml`).

| Versión / canal | Estado | Fecha | Resumen |
| --- | --- | --- | --- |
| `0.1` / `0.1.0` (`latest`) | Publicado ([release `0.1`](https://github.com/codeurjc-students/2026-INFRACTURE/releases/tag/0.1)) | 2026-12-23 | Primera versión funcional: consulta pública, perfiles con biografía/actividad/proyectos fijados, proyectos con portadas SVG, editor **Design** con 6 tipos y carga posicionable, ejecución aislada en Docker con **Live** y **Runs**, y administración. |
| `dev` | Publicado en DockerHub | Continuo | Sigue la punta integrada de `main` tras pasar CI. |

## Ejecución y edición del código

> Si solo quieres usar Infracture sin clonar el repositorio, arranca directamente el artefacto OCI siguiendo [Ejecución](installation-and-usage.md). Los pasos siguientes son únicamente para compilar y editar el código fuente.

### Requisitos y arranque local

Necesitas Git, Docker, Java 25 (`.java-version`) y Node.js `24.24.0` (`.nvmrc`). En desarrollo, el backend usa `localhost:8080`, el cliente `localhost:5173`, PostgreSQL `5432`, RustFS `9000`/`9002` y Mailpit `1025`/`8025`.

1. Clona el repositorio, copia `.env.example` a `.env` en la raíz y rellena las variables `INFRACTURE_ADMIN_*` (nunca pongas contraseñas reales en ficheros versionados).
2. Instala las dependencias del cliente y levanta PostgreSQL, RustFS y Mailpit:
   ```bash
   git clone https://github.com/codeurjc-students/2026-INFRACTURE.git
   cd 2026-INFRACTURE
   cd frontend && npm ci && cd ..
   docker compose up -d --wait
   ```
3. Arranca backend y frontend en dos terminales (o usa `./scripts/start-dev.sh` para coordinarlo todo desde la raíz):
   ```bash
   cd backend && ./mvnw spring-boot:run
   cd frontend && npm run dev
   ```
   Abre <http://localhost:5173> (salud del backend en <http://localhost:8080/actuator/health>, buzón de pruebas en <http://127.0.0.1:8025>). Al terminar, detén PostgreSQL, RustFS y Mailpit sin borrar datos con `docker compose down`.

### Datos de ejemplo

La aplicación puede cargar al arrancar dos cuentas de ejemplo (`marta@example.com` e `iker@example.com`, 16 proyectos y 26 escenarios) sin lanzar experimentos automáticamente. Se controlan desde `.env` mediante `INFRACTURE_EXAMPLES` (`off`, `load` o `remove`) e `INFRACTURE_EXAMPLES_PASSWORD`, o como argumento (`./mvnw spring-boot:run -Dspring-boot.run.arguments=--infracture.examples=load`). Cada ejemplo se registra una sola vez ([ADR 0035](adr/0035-carga-de-ejemplos-con-registro-propio.md)), así que reiniciar no duplica ni pisa cambios. El detalle completo de uso está en [Ejecución](installation-and-usage.md#datos-de-ejemplo-y-configuración).

### Experimentos con el backend en contenedor

Para leer respuestas HTTP reales y métricas Prometheus sobre la red interna de cada experimento en desarrollo, el backend debe ejecutarse en contenedor mediante el perfil `app` (no arranques `./mvnw spring-boot:run` a la vez porque ambos usan el puerto `8080`):

```bash
docker build -t infracture/demo-app:0.1.0 demo-app
docker build -t infracture/load-generator:0.1.0 load-generator
docker build -t infracture/load-balancer:0.1.0 load-balancer
docker compose --profile app up -d --wait --build
```

Detén el stack sin borrar datos con `docker compose --profile app down`.

### Formato del código Java

El backend utiliza el perfil Eclipse [`backend/eclipse-formatter.xml`](../backend/eclipse-formatter.xml) (cuatro espacios, 120 columnas), aplicado por Spotless y por jdtls en Zed (`.zed/settings.json`). Desde `backend/`:

```bash
./mvnw spotless:apply
./mvnw spotless:check
```

### Compilación del frontend

Desde `frontend/`, tras `npm ci`, comprueba que la SPA compila para producción con `npm run build`.

### OpenAPI

Con PostgreSQL en marcha y el puerto `8080` libre, regenera `docs/api/api-docs.yaml` y `docs/api/api-docs.html` desde los controladores reales. El comando arranca el backend sobre la base de datos de desarrollo y aplica en ella las migraciones pendientes, también si se lanza desde otro *worktree*. Si el puerto `8080` está ocupado, exporta el contrato del servidor que ya estaba en marcha.

```bash
cd backend
./mvnw verify -Popenapi
```

Mantén sincronizada la colección [`docs/api/infracture.postman_collection.json`](api/infracture.postman_collection.json) cuando cambie algún endpoint.

## Ejecución de pruebas

Las pruebas del servidor crean su propio PostgreSQL desechable con Testcontainers (requieren Docker activo, pero no `compose.yaml`).

- **Backend completo** (desde `backend/`):
  ```bash
  ./mvnw verify
  ```
  *(Añade `-DforkCount=3` para acelerar en paralelo, o `-Dtest=NombreTests test` para una clase concreta.)*
- **Frontend** (desde `frontend/`):
  ```bash
  npm run lint
  npm run typecheck
  npm test
  npm run test:coverage
  ```
- **Librería de carga k6 y scripts de distribución OCI** (desde la raíz):
  ```bash
  node --test load-generator/test/*.test.js
  ./scripts/ci/test-publish-distribution.sh
  ```
- **Integración cliente-servidor** (desde la raíz, usa `localhost:8081` y `18025` para el buzón Mailpit desechable):
  ```bash
  ./scripts/test-client-server-integration.sh
  ```
- **Sistema en navegador** (desde `frontend/`, compila la aplicación y la sirve desde el backend en `localhost:8081`; usa también `18025`):
  ```bash
  npx playwright install chromium
  npm run test:system
  ```
- **Experimentos reales en navegador** (desde `frontend/`, levanta un stack Docker propio en `8080`, con la aplicación compilada dentro, y no puede correr a la vez que el backend local):
  ```bash
  npm run test:execution
  ```

Los informes HTML de cobertura quedan en `backend/target/site/jacoco/index.html` y `frontend/coverage/index.html`, y el informe de Playwright en `frontend/playwright-report/`.
