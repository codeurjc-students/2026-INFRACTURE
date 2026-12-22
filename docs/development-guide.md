# Guía de desarrollo

Esta guía describe el estado actual de **Infracture Local** (candidato `0.1.0` de la Fase 3 en `main`, todavía sin release estable publicada): tecnologías y versiones, modelo de dominio, API REST, arquitectura del servidor y del cliente, despliegue empaquetado, control de calidad, proceso de desarrollo e instrucciones para ejecutar, editar y probar el código. Los comandos se ejecutan desde la raíz del repositorio salvo que se indique otro directorio.

Los documentos de inicio del proyecto ([`objectives.md`](objectives.md), [`methodology.md`](methodology.md), [`analysis.md`](analysis.md), [`state-of-the-art.md`](state-of-the-art.md) y [`authors.md`](authors.md)) se conservan tal como se escribieron en su fase; el vocabulario del dominio está en [`GLOSSARY.md`](../GLOSSARY.md) y las decisiones de diseño en [`docs/adr/`](adr/).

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
- [Creación de una release](#creación-de-una-release)

## Introducción

Infracture Local es una aplicación web **SPA** (*Single Page Application*) para diseñar arquitecturas de sistemas distribuidos con un catálogo controlado de componentes, lanzarlas en local sobre contenedores Docker aislados con carga sintética y observar cómo responden mediante estados, eventos en tiempo real (SSE), logs, métricas de CPU/memoria, contadores Prometheus e historial persistente.

En desarrollo, la SPA de React Router corre con Vite en `localhost:5173` y reenvía `/api` al backend de Spring Boot en `localhost:8080`. Docker Compose levanta PostgreSQL en `localhost:5432` y RustFS para el almacenamiento S3 de imágenes (`localhost:9000` para la API y `localhost:9002` para la consola, [ADR 0033](adr/0033-rustfs-como-almacenamiento-s3.md)). Con el perfil `app`, el backend también corre en contenedor y accede a Docker solo a través de `docker-proxy`. En la distribución empaquetada, una única imagen sirve tanto la SPA compilada como la API `/api/v1` por HTTPS en `https://localhost/` (puerto `443` hacia el `8443` interno), sin necesitar Java, Node.js ni Vite en la máquina donde se instala.

| Aspecto | Fase 2 (anterior) | Fase 3 actual (candidato `0.1.0` en `main`) |
| --- | --- | --- |
| Funcionalidad | Solo lectura paginada del catálogo (`GET /api/v1/component-templates`). | `F01`–`F09` completas: descubrimiento y perfiles públicos, cuentas con JWT/CSRF y avatares, proyectos con visibilidad y portadas SVG, editor de escenarios en React Flow con revisión optimista y borrador local, 6 tipos de componente y 4 perfiles de carga, validación de contratos y capacidades, motor Docker aislado con `Run`/`Stop`/límite de tiempo/recuperación, SSE, métricas, historial con retención, administración y borrados en dos pasos. |
| Fuera de Fase 3 | Diseño inicial con laboratorios guiados e inyección de fallos. | Laboratorios guiados (`GuidedLab`, `LabAttempt`, Lab Mentor), inyección de fallos (`FaultAction`, Toxiproxy), comparación de ejecuciones y análisis BFS de impacto siguen fuera de Fase 3 ([`docs/PHASE_3_SPEC.md`](PHASE_3_SPEC.md#out-of-scope)); no tienen tablas ni endpoints. Las optativas O1–O3 constan como no aplica. |
| API REST | 1 operación y errores estándar de Spring. | 71 operaciones bajo `/api/v1` en 17 controladores, errores RFC 7807 `application/problem+json`, OpenAPI 3.1.0 y colección Postman completa. |
| Despliegue y CI/CD | Solo entorno local de desarrollo; `Development CI` y `Full CI`. | Imagen combinada multi-etapa con HTTPS/443, Compose autocontenido y 5 repositorios OCI públicos en DockerHub (`pruizz/*`). Canales `dev` y manual operativos; flujo de release preparado (`#123`) pero sin publicar `0.1.0`/`0.1`/`latest` hasta `#131`. |

## Tecnologías

Las versiones fijadas en el repositorio vienen de [`.java-version`](../.java-version), [`.nvmrc`](../.nvmrc), [`backend/pom.xml`](../backend/pom.xml), [`frontend/package.json`](../frontend/package.json), [`compose.yaml`](../compose.yaml), [`docker/Dockerfile`](../docker/Dockerfile) y [`docker/docker-compose.yml`](../docker/docker-compose.yml).

### Servidor y persistencia

- [Eclipse Temurin (Java)](https://adoptium.net/) 25 LTS y [Spring Boot](https://spring.io/projects/spring-boot/) `4.1.1` implementan el monolito modular (`api`, `application`, `domain`, `persistence`), la seguridad y el servidor HTTPS que también sirve la SPA en distribución ([ADR 0018](adr/0018-monolito-modular-con-spring-boot.md)).
- [Spring Security](https://spring.io/projects/spring-security/), [JJWT](https://github.com/jwtk/jjwt) `0.13.0` y [Bouncy Castle](https://www.bouncycastle.org/) (`bcprov-jdk18on` `1.86`) gestionan las cookies `HttpOnly` de acceso y renovación, la protección CSRF y el cifrado de contraseñas con Argon2id ([ADR 0002](adr/0002-proteccion-csrf-con-jwt-en-cookies.md), [ADR 0006](adr/0006-argon2id-para-contrasenas.md), [ADR 0032](adr/0032-sesiones-por-id-y-version-de-token.md)).
- [PostgreSQL](https://www.postgresql.org/) `18.7-alpine` y [Flyway](https://documentation.red-gate.com/fd) (gestionado por Spring Boot `4.1.1`) mantienen las 36 migraciones SQL (`V1`–`V36`) con `spring.jpa.hibernate.ddl-auto=validate` y el canal `LISTEN`/`NOTIFY` para avisar de nuevos eventos SSE ([ADR 0017](adr/0017-eventos-de-ejecucion-por-sse-con-aviso-de-postgresql.md), [ADR 0019](adr/0019-postgresql-y-flyway-para-la-plataforma.md)).
- [RustFS](https://rustfs.com/) `1.0.6` y [AWS SDK for Java S3](https://aws.amazon.com/sdk-for-java/) `2.59.8` guardan los avatares PNG y las portadas SVG detrás de la interfaz `ObjectStorage` ([ADR 0033](adr/0033-rustfs-como-almacenamiento-s3.md)).
- [MapStruct](https://mapstruct.org/) `1.6.3` genera los mappers entre dominio y DTOs; [springdoc-openapi](https://springdoc.org/) `3.0.0` (plugin `1.5`) y [OpenAPI Generator](https://openapi-generator.tech/) `7.17.0` generan `docs/api/api-docs.yaml` y `docs/api/api-docs.html` ([ADR 0023](adr/0023-contrato-openapi-generado-desde-el-codigo.md)).

### Cliente SPA

- [Node.js](https://nodejs.org/) `24.19.0`, [React](https://react.dev/) `^19.2.7`, [TypeScript](https://www.typescriptlang.org/) `^5.9.3`, [React Router](https://reactrouter.com/) `^8` (`ssr: false`, [ADR 0020](adr/0020-react-router-en-modo-spa.md)) y [Vite](https://vite.dev/) `^8.0.3`.
- [Tailwind CSS](https://tailwindcss.com/) `^4.2.2`, [shadcn/ui](https://ui.shadcn.com/) `^4.22.0` sobre [Base UI](https://base-ui.com/) (`@base-ui/react ^1.9.0`), [Lucide React](https://lucide.dev/) `^1.59.0` y [react-easy-crop](https://github.com/ValentinH/react-easy-crop) `^6.2.5` para la interfaz y el recorte de avatares ([ADR 0021](adr/0021-shadcn-ui-sobre-base-ui-con-tailwind.md)).
- [React Flow (`@xyflow/react`)](https://reactflow.dev/) `^12.12.0` para el lienzo interactivo y el visor público solo lectura ([ADR 0014](adr/0014-react-flow-para-el-lienzo.md)), y [Recharts](https://recharts.org/) `^3.11.0` para las gráficas de CPU y memoria.

### Contenedores, motor de ejecución y pruebas

- [Docker Engine](https://docs.docker.com/) y [Docker Compose](https://docs.docker.com/compose/) (CLI con soporte `oci://`, fijado en CI a `v5.8.1`) levantan los servicios de plataforma y ejecutan cada experimento en una red aislada ([ADR 0013](adr/0013-motor-de-ejecucion-con-docker-compose.md)).
- [HAProxy](https://www.haproxy.org/) `3.2.26-alpine` actúa tanto de proxy de lista blanca del socket Docker (`docker-proxy`) como de balanceador en la imagen `load-balancer`.
- [Grafana k6](https://k6.io/) `2.3.0` ejecuta los cuatro perfiles de carga desde la imagen `load-generator` ([ADR 0012](adr/0012-la-carga-es-un-workload-del-escenario.md)). `demo-app` corre sobre Java 25 con caché AOT y sirve los roles de `HTTP_SERVICE` y `WORKER`.
- Las dependencias temporales de los experimentos usan `postgres:18.7-alpine`, `redis:8-alpine` y `rabbitmq:4-management-alpine`, fijadas por digest SHA-256 en sus drivers.
- Pruebas y calidad: JUnit 5, Mockito, AssertJ, REST Assured `6.0.1`, Testcontainers, JaCoCo `0.8.15`, Spotless `3.12.0` (Eclipse JDT `4.41`), Vitest `5.0.0`, Testing Library `16.3.3`, jsdom `30.0.1`, Playwright `1.63.0`, ESLint `10.10.0` y SonarQube Cloud.

## Herramientas

- [Git](https://git-scm.com/) y [GitHub](https://docs.github.com/) para el código, los issues, las pull requests, las reglas de rama, el tablero de proyecto y GitHub Actions.
- [Maven Wrapper](https://maven.apache.org/wrapper/) (`backend/mvnw`) para compilar y probar Java sin instalar Maven globalmente, y [npm](https://docs.npmjs.com/) (`npm ci`) para instalar exactamente las dependencias del lockfile.
- [Docker Desktop](https://docs.docker.com/desktop/) (o Docker Engine con el plugin de Compose en Linux) para PostgreSQL, RustFS, Testcontainers y los experimentos reales.
- [Visual Studio Code](https://code.visualstudio.com/) con [Extension Pack for Java](https://marketplace.visualstudio.com/items?itemName=vscjava.vscode-java-pack) y soporte TypeScript, y [Zed](https://zed.dev/) con la configuración de [`.zed/settings.json`](../.zed/settings.json) apuntando al mismo perfil de formato de Java ([`backend/eclipse-formatter.xml`](../backend/eclipse-formatter.xml)).
- [Postman](https://www.postman.com/) con la [colección del proyecto](api/infracture.postman_collection.json), que reúne las 71 peticiones en 10 carpetas, captura `XSRF-TOKEN` automáticamente y deja `baseUrl` en `http://localhost:8080` sin contraseñas ni secretos guardados.
- [Swagger UI](http://localhost:8080/swagger-ui.html) (con el backend arrancado), [OpenAPI YAML](api/api-docs.yaml), [OpenAPI HTML](api/api-docs.html) y [SonarQube Cloud](https://sonarcloud.io/project/overview?id=codeurjc-students_2026-INFRACTURE).

## Arquitectura

### Modelo del dominio

En PostgreSQL existen 15 tablas creadas por las migraciones `V1`–`V36`, correspondientes a las entidades JPA de `backend/src/main/java/es/codeurjc/infracture/**/domain/`. Los conceptos de laboratorios guiados (`GuidedLab`, `GuidedLabRevision`, `LabAttempt`) e inyección de fallos (`FaultAction`) que aparecen en [`GLOSSARY.md`](../GLOSSARY.md) y en el análisis inicial no están implementados en Fase 3 y no tienen tablas ni migraciones.

![Modelo de dominio persistente de Infracture: 15 tablas en PostgreSQL separadas por la frontera donde Run congela la revisión](images/development-guide/04-modelo-dominio.png)

El diagrama siguiente detalla todos los atributos, claves y relaciones entre las 15 tablas:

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

| Módulo | Entidad y tabla | Qué guarda y reglas principales |
| --- | --- | --- |
| `identity` | `User` (`users`) | Cuenta con rol (`USER`, `ADMIN`), unicidad normalizada de `username` y `email`, restricción de único administrador en BD (`V5`), `token_version` para revocar sesiones y flujos SSE al instante ([ADR 0032](adr/0032-sesiones-por-id-y-version-de-token.md)) y marcas de borrado en dos pasos (`deletion_requested_at`, `deletion_error`, [ADR 0034](adr/0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md)). |
| `catalog` | `ComponentTemplate` (`component_template`) | Seis fichas fijas (`http-service`, `worker`, `postgresql`, `redis`, `rabbitmq`, `load-balancer`) de tipo inmutable `ComponentType`, con nombre editable y flag `enabled`. Los contratos ejecutables viven en `ContractCatalog` ([ADR 0003](adr/0003-catalogo-controlado-con-contratos-versionados.md), [ADR 0010](adr/0010-una-sola-version-ejecutable-del-contrato.md)). |
| `project` | `Project` (`projects`) | Pertenece a un único `User`, tiene visibilidad (`PRIVATE` o `PUBLIC` con `published_at`), escenario de portada (`cover_scenario_id`), clave S3 de su portada SVG (`cover_image_key`) y, si está fijado en el perfil, su lugar entre los tres posibles (`pinned_position`, único por cuenta). |
| `project` | `Scenario` (`scenarios`), `Component` (`components`), `Connection` (`connections`), `Workload` (`scenario_workload`) | Escenario editable con control optimista `revision` ([ADR 0009](adr/0009-guardado-del-grafo-completo-con-revision-esperada.md)): hasta 50 nodos y 200 conexiones en borrador (máximo 12 ejecutables por defecto), conexiones por puerto con nombre ([ADR 0011](adr/0011-puertos-con-nombre-que-piden-capacidades.md)) y carga opcional `Workload` ([ADR 0012](adr/0012-la-carga-es-un-workload-del-escenario.md)). |
| `execution` | `Execution` (`executions`), `ExecutedComponent` (`executed_components`), `executed_connections`, `ExecutedWorkload` (`executed_workloads`, con `LoadSummary`) | Copia congelada de la revisión que se lanzó ([ADR 0004](adr/0004-ejecuciones-ligadas-a-una-revision-inmutable.md)), plan tipado `ExecutionPlan` sin secretos, fases (`RESERVED → STARTING → RUNNING → STOPPING → RELEASED`), causa de parada (`STOP_REQUESTED`, `TIME_LIMIT`, `ACCOUNT_DEACTIVATED`, `FAILURE`, `INTERRUPTION`, [ADR 0026](adr/0026-la-causa-de-parada-mas-grave-decide-el-resultado.md)), resultado (`COMPLETED`, `FAILED`, `INTERRUPTED`), reintentos de limpieza ([ADR 0028](adr/0028-reintentos-de-la-limpieza.md)) y fechas de purga por retención (`V30`). |
| `execution` | `ExecutionEvent` (`execution_events`) | Diario inmutable (`STATE`, `EVENT`, `LOG`) cuyo `id` sirve de cursor SSE; el trigger de `V17` lanza `NOTIFY execution_events` ([ADR 0017](adr/0017-eventos-de-ejecucion-por-sse-con-aviso-de-postgresql.md)). |
| `execution` | `MetricSample` (`execution_metric_samples` y `execution_counter_samples`) | Muestras cada 5 s de CPU, memoria y contadores/gauges Prometheus por nodo ejecutado; si un dato falta se guarda `NULL` o se omite la clave, nunca un cero artificial. |
| `examples` | `ExampleRecord` (`example_records`) | Registro auxiliar para no duplicar ni pisar cuentas, proyectos o escenarios de ejemplo entre reinicios ([ADR 0035](adr/0035-carga-de-ejemplos-con-registro-propio.md)). |

### API REST

Toda la API HTTP cuelga de `/api/v1` y reúne 71 operaciones repartidas en 17 controladores REST, todas reflejadas en el contrato OpenAPI generado desde el código:

- [Contrato OpenAPI 3.1.0 (YAML)](api/api-docs.yaml)
- [Documentación OpenAPI (HTML)](api/api-docs.html) y [vista pública en raw.githack.com](https://raw.githack.com/codeurjc-students/2026-INFRACTURE/main/docs/api/api-docs.html)
- [Swagger UI local](http://localhost:8080/swagger-ui.html) (con el backend arrancado, o `https://localhost/swagger-ui.html` en distribución HTTPS)
- [Colección Postman (71 peticiones)](api/infracture.postman_collection.json)

| Grupo | Rutas bajo `/api/v1` | Métodos y códigos | Cabecera `Location` y notas | Acceso |
| --- | --- | --- | --- | --- |
| Autenticación y CSRF (`AuthController`) | `/auth/csrf`, `/auth/login`, `/auth/refresh`, `/auth/logout` | `GET /csrf` (`204`), `POST /login` (`200`), `POST /refresh` (`200`), `POST /logout` (`204`) | Emite cookies `HttpOnly` (`AuthToken`, `RefreshToken`, `Secure` en HTTPS) y cookie `XSRF-TOKEN`. | Público (`/refresh` exige `RefreshToken`). |
| Cuenta propia (`UserController`) | `/users`, `/users/me`, `/users/me/email`, `/users/me/password`, `/users/me/avatar` | `POST /users` (`201`), `GET`/`PATCH /me` (`200`), `PUT /me/email` y `/password` (`200`), `DELETE /me` (`202`), `GET`/`PUT`/`DELETE /me/avatar` (`200`) | `POST /users` devuelve `Location: /api/v1/public/users/{username}`. `DELETE /me` impide borrar al único `ADMIN` (`409`). | `POST /users` público; resto autenticado (propia cuenta). |
| Catálogo y contratos (`ComponentTemplateController`, `ComponentContractController`, `WorkloadProfileController`) | `/component-templates`, `/component-contracts`, `/workload-profiles` | `GET` (`200`) | `/component-templates` paginado (`q`, `type`, `page`, `size`); `/component-contracts` devuelve los 6 contratos aunque una ficha esté deshabilitada. | Templates y contratos públicos; `/workload-profiles` autenticado. |
| Descubrimiento y perfiles públicos (`PublicProjectController`, `PublicScenarioController`, `PublicUserController`) | `/public/projects`, `/{id}`, `/{id}/cover`, `/{projectId}/scenarios`, `/{scenarioId}`, `/{scenarioId}/graph`, `/public/users/{username}`, `/{username}/avatar` | `GET` (`200`, `404` si es privado o la cuenta está inactiva) | Solo proyectos `PUBLIC` de cuentas activas; el grafo proyectado omite claves privadas y datos de la cuenta. | Público. |
| Proyectos propios (`ProjectController`) | `/projects`, `/{id}`, `/{id}/visibility`, `/{id}/cover-scenario`, `/{id}/cover`, `/deletions` | `POST` (`201`), `GET`/`PUT` (`200`), `DELETE` (`202`) | `POST /projects` devuelve `Location: /api/v1/projects/{id}`. Portadas SVG con CSP sandbox y `nosniff`. | Autenticado (propietario). |
| Escenarios y grafo (`ScenarioController`) | `/projects/{projectId}/scenarios`, `/{id}`, `/{id}/graph`, `/deletions` | `POST` (`201`), `GET`/`PUT` (`200`), `DELETE` (`202`) | `POST` devuelve `Location: /api/v1/projects/{projectId}/scenarios/{id}`. `PUT /graph` exige `revision` exacta (`409` en conflicto o durante ejecución). | Autenticado (propietario). |
| Ejecuciones, SSE, métricas e historial (`ExecutionController`, `ExecutionMetricsController`, `ExecutionHistoryController`) | `/projects/{projectId}/scenarios/{scenarioId}/executions` (`POST`, `/current`, `/{executionId}`, `/{executionId}/stop`, `/{executionId}/events`, `/{executionId}/event-page`, `/{executionId}/metrics`), `/executions` | `POST` (`202`), `POST /stop` (`202`), `GET /current` (`200`/`204`), `GET /events` (`200 text/event-stream`), resto `GET` (`200`) | `POST .../executions` devuelve `Location: .../executions/{executionId}` y `422` con `issues` si no es ejecutable. | Autenticado (propietario). |
| Administración: cuentas (`AdminUserController`) | `/admin/users`, `/{id}`, `/{id}/avatar`, `/{id}/deactivate`, `/{id}/reactivate`, `/deletions` | `GET`/`PATCH`/`POST` (`200`), `DELETE /{id}/avatar` (`200`), `DELETE /{id}` (`202`) | `PATCH` solo admite `displayName` (campos extra → `400`). El único `ADMIN` no se puede desactivar ni borrar (`409`). | `ROLE_ADMIN`. |
| Administración: proyectos y escenarios (`AdminProjectController`, `AdminScenarioController`) | `/admin/projects`, `/{projectId}`, `/{projectId}/cover`, `/{projectId}/unpublish`, `/deletions`, `/{projectId}/scenarios`, `/{scenarioId}`, `/{scenarioId}/graph`, `/scenarios/deletions` | `GET`/`POST /unpublish` (`200`), `DELETE` (`202`) | Lectura de cuentas activas o inactivas, despublicación reversible y borrado en dos pasos; sin edición ni acceso a ejecución o historial. | `ROLE_ADMIN`. |
| Administración: catálogo (`AdminComponentTemplateController`) | `/admin/component-templates`, `/{key}` | `GET`/`PATCH` (`200`) | Edita `name` (≤ 30 *code points*) y `enabled` de las 6 fichas fijas; deshabilitar impide añadir nodos nuevos (`400`) y lanzar `Run` (`422 TEMPLATE_DISABLED`). | `ROLE_ADMIN`. |

Las sesiones son sin estado (`SessionCreationPolicy.STATELESS`) con cookies `HttpOnly` (`AuthToken` y `RefreshToken`, con `Secure` bajo HTTPS). Cualquier petición que modifique estado (`POST`, `PUT`, `PATCH`, `DELETE`) exige la cabecera `X-XSRF-TOKEN` con el valor de la cookie `XSRF-TOKEN` obtenida en `GET /api/v1/auth/csrf`. `SecurityConfig` usa `NullAuthenticatedSessionStrategy` para no rotar el token CSRF de forma inesperada cuando hay peticiones concurrentes. Cambiar correo o contraseña, o desactivar una cuenta, incrementa `tokenVersion` y revoca tokens y flujos SSE al instante.

Los listados paginados aceptan `page` (desde `0`) y `size` (entre `1` y `100`, por defecto `10`) y devuelven `{ "content": [...], "page": { "size", "number", "totalElements", "totalPages" } }`. Las búsquedas y ordenaciones disponibles son:
- `GET /api/v1/component-templates`: `q`, `type`.
- `GET /api/v1/public/projects`: `q`, `author`, `sort` (`recent` | `name`).
- `GET /api/v1/executions`: `scenarioId`, `result` (`COMPLETED` | `FAILED` | `INTERRUPTED` | `ACTIVE`), `from`, `to` (ISO-8601), `sort` (`recent` | `oldest` | `longest` | `shortest`).
- `GET /api/v1/admin/users`: `q`, `role` (`USER` | `ADMIN`), `active` (`true` | `false`), `sort` (`recent` | `name` | `username`).
- `GET /api/v1/admin/projects`: `q`, `visibility` (`PRIVATE` | `PUBLIC`), `sort` (`recent` | `name`).
- Como excepción aceptada, las cinco colas cortas `GET .../deletions` devuelven un `List` sin paginar porque solo listan borrados en curso.

Todos los errores de la API salen como `application/problem+json` (RFC 7807, [ADR 0024](adr/0024-errores-de-la-api-como-problemdetail.md)) a través de `ApiExceptionHandler`, `ExecutionExceptionHandler`, `UserExceptionHandler` y `ApiErrorController` (`/error`), sin páginas Whitelabel ni detalles internos: `400` datos inválidos o campos desconocidos, `401` sin sesión o credenciales incorrectas, `403` sin permisos o CSRF inválido, `404` recurso inexistente o ajeno, `409` conflicto de revisión/reserva/unicidad/único administrador, `422` escenario no ejecutable (añade el array `issues`), `429` tope de 5 flujos SSE por cuenta, `500` error inesperado y `503` almacenamiento S3 no disponible.

Las operaciones lentas no bloquean la petición HTTP:
- `POST .../executions` reserva la revisión (`RESERVED`), compila `ExecutionPlan` y devuelve `202 Accepted` con `Location`; `ExecutionReconciler` se encarga del arranque, el sondeo, la carga k6 y la limpieza cada 2 s.
- `POST .../executions/{id}/stop` apunta `STOP_REQUESTED` (o reactiva reintentos tras un fallo de limpieza) y responde `202 Accepted`.
- `GET .../executions/{id}/events` abre un flujo SSE (`text/event-stream`) por hilo virtual respaldado por `LISTEN execution_events`: cada evento lleva su `id` como cursor (`Last-Event-ID` o `?after=`), envía `renew` antes de que caduque el token de acceso, `reset` si el cursor ya no existe y un latido cada 15 s (máximo 5 flujos por cuenta).
- `DELETE` sobre cuentas, proyectos y escenarios devuelve `202 Accepted`, oculta el recurso al momento, pide `Stop` si hay experimento activo y termina la limpieza en segundo plano mostrando el estado en `GET .../deletions`.

Ejemplos con `curl` (sin contraseñas reales):

```bash
# 1. Obtener token CSRF e iniciar sesión
curl -i -c cookies.txt http://localhost:8080/api/v1/auth/csrf
XSRF_TOKEN="$(awk '$6 == "XSRF-TOKEN" { print $7 }' cookies.txt)"

curl -i -b cookies.txt -c cookies.txt \
  -H "Content-Type: application/json" \
  -H "X-XSRF-TOKEN: ${XSRF_TOKEN}" \
  -d '{"email":"student@example.com","password":"ExamplePassphrase!2026"}' \
  http://localhost:8080/api/v1/auth/login

# 2. Crear proyecto (201 Created + Location)
curl -i -b cookies.txt \
  -H "Content-Type: application/json" \
  -H "X-XSRF-TOKEN: ${XSRF_TOKEN}" \
  -d '{"name":"Cache Lab","description":"Compare DB vs Redis cache-aside"}' \
  http://localhost:8080/api/v1/projects

# 3. Iniciar ejecución de la revisión 1 (202 Accepted + Location)
curl -i -b cookies.txt \
  -H "Content-Type: application/json" \
  -H "X-XSRF-TOKEN: ${XSRF_TOKEN}" \
  -d '{"revision":1}' \
  http://localhost:8080/api/v1/projects/1/scenarios/1/executions

# 4. Leer eventos en vivo por SSE desde el cursor 0
curl -N -b cookies.txt -H "Accept: text/event-stream" \
  "http://localhost:8080/api/v1/projects/1/scenarios/1/executions/1/events?after=0"
```

Ejemplo de respuesta `422 Unprocessable Content` (`application/problem+json`) al lanzar un escenario con errores de validación:

```json
{
  "type": "about:blank",
  "title": "Unprocessable Content",
  "status": 422,
  "detail": "Scenario cannot be executed because it has validation errors.",
  "instance": "/api/v1/projects/1/scenarios/1/executions",
  "issues": [
    {
      "severity": "ERROR",
      "code": "MISSING_REQUIRED_CONNECTION",
      "message": "Port 'database' requires at least 1 connection.",
      "target": { "kind": "COMPONENT", "key": "11111111-1111-4111-8111-111111111111" },
      "field": "database"
    }
  ]
}
```

### Arquitectura del servidor

El backend es un monolito modular en cuatro capas (`api → application → domain → persistence`) junto a `security`, `shared` y el cargador de ejemplos `examples` ([ADR 0018](adr/0018-monolito-modular-con-spring-boot.md)). El detalle de cada clase está en [`docs/CODE_MAP.md`](CODE_MAP.md#backend).

Los dos diagramas siguientes muestran las clases principales y sus dependencias reales entre capas (sin atributos ni métodos), divididos en dos partes para facilitar la lectura:

![Arquitectura del servidor (1/2): seguridad, identidad y catálogo](images/development-guide/02a-servidor-identidad-catalogo.png)

![Arquitectura del servidor (2/2): proyectos, escenarios y ejecución](images/development-guide/02b-servidor-proyectos-ejecucion.png)

Cada capa tiene una responsabilidad fija: `api` recibe y serializa HTTP/SSE, `application` agrupa los casos de uso y transacciones, `persistence` declara los repositorios Spring Data JPA y `domain` mantiene las entidades e invariantes. Ningún controlador accede a un repositorio; como `spring.jpa.open-in-view=false` está activo, los servicios devuelven vistas completas (`ExecutionView`, `ScenarioGraph`) antes de salir de la transacción.

Para que `identity` y `project` no dependan de `execution` ni de módulos superiores, existen tres interfaces invertidas: `AccountExecutionControl` (implementada por `ExecutionAccountControl`), `AccountProjectControl` (implementada por `DeletionService`) y `ScenarioExecutionControl` (implementada por `ExecutionScenarioControl`). Por su parte, `examples` solo corre al arrancar y ningún módulo depende de él, y `ComposeRuntimeEngine` es la única clase que conoce Docker Compose detrás de `RuntimeEngine`.

### Arquitectura del cliente

El cliente es una SPA en React y React Router 8 (`ssr: false`, [ADR 0020](adr/0020-react-router-en-modo-spa.md)) separada en rutas (`frontend/app/routes/`), áreas funcionales (`frontend/app/features/<área>/` con `api/`, `model/` y `components/`), componentes compartidos (`frontend/app/components/` con `AppHeader`, `PagedList`, `RouteErrorView` y `UserAvatar`) y un único cliente HTTP (`frontend/app/shared/api/api-fetch.ts`).

Las rutas `login`, `register` y `logout` no usan layout; la portada (`home`) y las vistas abiertas viven en `public-layout`, y tanto el área personal como `admin/*` pasan por `private-layout` con la guarda `requireUser` (más `role = ADMIN` en administración). Las rutas cargan y envían datos mediante `clientLoader` y `clientAction`. Todo el HTTP sale por `api-fetch` (que añade `X-XSRF-TOKEN` al escribir y renueva sesión automáticamente ante un `401`), incluidas las métricas de `ExecutionMetrics`, mientras que `use-execution-events` recibe estados, eventos y logs en vivo mediante `EventSource` (SSE).

![Arquitectura del cliente (1/2): acceso, catálogo, proyectos y administración](images/development-guide/03a-cliente-acceso-proyectos-admin.png)

![Arquitectura del cliente (2/2): editor de escenarios, ejecución en vivo e historial](images/development-guide/03b-cliente-editor-ejecucion.png)

## Control de calidad

Las pruebas se organizan en seis categorías ([ADR 0022](adr/0022-capas-de-prueba.md)) que cubren las nueve funcionalidades (`F01`–`F09`):

| # | Categoría | Herramientas | Qué comprueba |
| --- | --- | --- | --- |
| 1 | Unitaria servidor | [JUnit](https://junit.org/junit5/), [Mockito](https://site.mockito.org/), [AssertJ](https://assertj.github.io/doc/) | Reglas de dominio, contratos y capacidades, política de contraseñas e imágenes, compilación de planes, transiciones de estado y servicios aislados. |
| 2 | Integración servidor-BD | Spring Boot, Flyway, [Testcontainers](https://java.testcontainers.org/) (PostgreSQL y RustFS) | Migraciones `V1`–`V36`, restricciones de unicidad y único administrador, bloqueos pesimistas, consultas filtradas y paginadas, S3 y purga de retención. |
| 3 | Sistema / E2E API | Spring Boot, [REST Assured](https://rest-assured.io/), Testcontainers | Contratos reales bajo `/api/v1`: JWT/CSRF, cabeceras `Location`, códigos `200`/`201`/`202`/`204`/`4xx`/`503`, `ProblemDetail`, SSE y permisos. |
| 4 | Unitaria cliente | [Vitest](https://vitest.dev/), [Testing Library](https://testing-library.com/docs/react-testing-library/intro/), jsdom (+ `node --test` en `load-generator`) | Formularios, reducer del lienzo, borrador local, contadores, historial, rutas con `fetch` simulado y librería determinista de k6. |
| 5 | Integración cliente-API real | Vitest (`vitest.integration.config.ts`), backend real, PostgreSQL Testcontainers | Servicios HTTP reales del cliente contra Spring Boot en `localhost:8081`, con y sin datos de ejemplo. |
| 6 | Sistema / E2E en navegador | [Playwright](https://playwright.dev/), Chromium, stacks desechables | Flujos completos en `frontend/test/system/*.spec.ts` (8 pantallas, escritorio, móvil `390 px` y teclado) y experimentos reales con Docker y RustFS en `frontend/test/execution/*.spec.ts`. |

| Funcionalidad | 1. Unitaria servidor | 2. Integración BD | 3. E2E API | 4. Unitaria cliente | 5. Cliente-API real | 6. E2E navegador |
| --- | --- | --- | --- | --- | --- | --- |
| `F01` Pública | `ProjectServiceTests`, `PublicGraphProjectorTests`, `UserServiceTests` | `ProjectPersistenceIntegrationTests`, `ScenarioPersistenceIntegrationTests` | `ProjectApiSystemTests`, `PublicProfileApiSystemTests`, `SpaAndErrorContractApiSystemTests` | `discover`, `public-project`, `public-scenario`, `public-profile` | `projects.integration`, `error-handling.integration` | `projects.spec.ts`, `navigation-and-errors.spec.ts` |
| `F02` Cuenta y perfil | `UserTests`, `UserServiceTests`, `PasswordPolicyTests`, `AvatarServiceTests`, `AvatarImageTests`, `JwtTokenProviderTests`, `SecurityConfigTests` | `UserPersistenceIntegrationTests`, `S3ObjectStorageIntegrationTests` | `AuthenticationApiSystemTests`, `AccountApiSystemTests`, `AvatarApiSystemTests`, `AccountDeletionApiSystemTests` | `auth/*`, `account`, `avatar-form`, `edit-profile-dialog`, `settings-row` | `auth.integration` | `auth.spec.ts`, `profile-photo.spec.ts`, `examples.spec.ts` |
| `F03` Proyectos y portadas | `ProjectServiceTests`, `ProjectCoverServiceTests`, `ProjectCoverRendererTests`, `DeletionServiceTests` | `ProjectPersistenceIntegrationTests`, `ProjectCoverPersistenceIntegrationTests` | `ProjectApiSystemTests`, `ProjectCoverApiSystemTests`, `ProjectCoverStorageFailureApiSystemTests`, `DeletionApiSystemTests` | `projects/*`, `project-cover`, `confirm-deletion` | `projects.integration` | `projects.spec.ts`, `project-covers.spec.ts` |
| `F04` Escenarios y canvas | `ScenarioTests`, `ScenarioServiceTests` | `ScenarioPersistenceIntegrationTests` | `ScenarioApiSystemTests`, `ScenarioGraphApiSystemTests` | `graph-reducer`, `draft-storage`, `scenario-canvas` | `projects.integration`, `execution.integration` | `scenario-canvas.spec.ts`, `run-stop.spec.ts` |
| `F05` Catálogo y perfiles | `ComponentTemplateServiceTests`, `ContractCatalogTests`, `LoadBalancerDriverTests` y drivers | `ComponentTemplateRepositoryTests`, `ComponentTemplateMigrationIntegrationTests` | `ComponentTemplateApiSystemTests`, `WorkloadProfileApiSystemTests`, `AdminComponentTemplateApiSystemTests` | `component-catalogue/*`, `node-inspector`, `load-generator/test/*.test.js` | `component-catalogue.integration`, `admin-catalogue.integration` | `admin-catalogue.spec.ts`, `run-stop.spec.ts` |
| `F06` Validación | `ScenarioValidatorTests` | `ScenarioPersistenceIntegrationTests` | `ScenarioGraphApiSystemTests`, `ExecutionApiSystemTests` | `connections.test.ts`, `issue-list`, `workload-inspector` | `execution.integration` | `scenario-canvas.spec.ts`, `run-stop.spec.ts` |
| `F07` Ejecución y recuperación | `ExecutionTests`, `ExecutionPlanTests`, `PlanCompilerTests`, `ExecutionReconcilerTests`, `ComposeRenderTests` | `ExecutionPersistenceIntegrationTests`, `ExecutionPlanMigrationIntegrationTests`, `ComposeRuntimeEngineIntegrationTests` | `ExecutionApiSystemTests`, `ExecutionRecoveryApiSystemTests`, `ExecutionTimeLimitApiSystemTests` | `use-execution`, `run-button`, `execution-status` | `execution.integration` | `test/execution/run-stop.spec.ts`, `test/execution/examples.spec.ts` |
| `F08` Observación e historial | `ExecutionEventStreamTests`, `CounterScraperTests`, `LogRedactorTests`, `EvidenceRetentionServiceTests` | `ExecutionHistoryAndRetentionIntegrationTests` | `ExecutionMetricsApiSystemTests`, `ExecutionHistoryAndRetentionApiSystemTests` | `use-execution-events`, `execution-counters`, `execution-history/*` | `execution.integration` | `execution-history.spec.ts`, `run-stop.spec.ts` |
| `F09` Administración | `AdminUserControllerTests`, `AdminComponentTemplateControllerTests`, `AccountDeletionServiceTests` | `AdminInitializerIntegrationTests`, `AdminAccountPersistenceIntegrationTests`, `AdminProjectPersistenceIntegrationTests` | `AdminAccountApiSystemTests`, `AdminProjectApiSystemTests`, `AdminComponentTemplateApiSystemTests` | `admin/*` | `admin-accounts.integration`, `admin-projects.integration`, `admin-catalogue.integration` | `admin-accounts.spec.ts`, `admin-projects.spec.ts`, `admin-catalogue.spec.ts` |

`./mvnw verify` genera los informes de [JaCoCo](https://www.jacoco.org/jacoco/) (`0.8.15`) en `backend/target/site/jacoco/` y `npm run test:coverage` genera los de Vitest en `frontend/coverage/`. Ambos builds exigen por separado al menos un 70 % de líneas cubiertas. [SonarQube Cloud](https://sonarcloud.io/project/overview?id=codeurjc-students_2026-INFRACTURE) analiza Java, TypeScript y CSS con esos informes (`sonar-project.properties`) y bloquea el CI si el Quality Gate falla. [ESLint](https://eslint.org/) (`--max-warnings=0`) y [TypeScript](https://www.typescriptlang.org/) comprueban el cliente, y Spotless comprueba el [formato del código Java](#formato-del-código-java) dentro de `./mvnw verify`.

**Resultados comprobados sobre el candidato `0.1.0` (`#124`, [PR #201](https://github.com/codeurjc-students/2026-INFRACTURE/pull/201), diciembre de 2026):**

| Suite | Resultado | Cobertura / alcance |
| --- | --- | --- |
| Backend (`./mvnw spotless:check verify -DforkCount=3`) | 862 / 862 | JaCoCo 96,84 % líneas (`5 270 / 5 442`), 86,83 % ramas (`1 543 / 1 777`), Spotless limpio (327 ficheros). |
| Frontend (`npm run test:coverage`) | 401 / 401 (53 ficheros) | Vitest 91,04 % líneas; `lint` (0 avisos), `typecheck` y `build` en verde. |
| Librería de carga (`node --test load-generator/test/*.test.js`) | 19 / 19 | Selección determinista por semilla, mezcla CRUD y resumen de k6. |
| Integración cliente-API (`./scripts/test-client-server-integration.sh`) | 44 / 44 | 42 sin ejemplos y 2 con ejemplos cargados. |
| Sistema en navegador (`npm run test:system`) | 28 / 28 | 8 pantallas, escritorio, móvil `390 px`, teclado y errores `404`/`403`/`500`. |
| Ejecución real en navegador (`npm run test:execution`) | 20 / 20 | 6 tipos, todos los perfiles y cargas, `Stop`, límite de tiempo, interrupción, fallo y reintento de limpieza, borrados y ejemplos. |
| Scripts y workflows OCI (`./scripts/ci/test-publish-distribution.sh`, `#123`) | 167 / 167 | Resolución de ramas/tags, guardas anti-regresión, renderizado OCI y auditoría YAML. |
| Comprobación manual del paquete HTTPS (`#124`, puerto `:8443`) | Correcta | `docker-proxy` (`200`/`403`), SPA profunda HTTPS, cookies `HttpOnly; Secure`, `Run → Stop` sin restos y `/history` en móvil. |

**Tamaño del código:** el [análisis de `main` en SonarQube Cloud](https://sonarcloud.io/project/overview?id=codeurjc-students_2026-INFRACTURE) registra Quality Gate aprobado (`OK`), cobertura agregada del **92,8 %**, 288 clases (incluyendo interfaces y enumerados según la definición de Sonar), 1 928 funciones, 364 archivos y 27 775 líneas de código sin comentarios:

| Tecnología | Líneas de código |
| --- | ---: |
| TypeScript | 16 298 |
| Java | 11 239 |
| CSS | 238 |
| **Total** | **27 775** |

Algunos límites conocidos del entorno de pruebas: durante `#124` apareció un fallo transitorio de foco en jsdom en `public-scenario.test.tsx` en la primera ejecución que pasó al repetir aislado y en la suite completa; las rutas inexistentes con extensión (como `/old-page.html`) devuelven `404 application/problem+json` por diseño de `SpaWebConfig`, y las peticiones HTTP malformadas que rechaza Tomcat antes de Spring usan la respuesta del contenedor. En cuanto a la instalación OCI multiplataforma, la verificación en macOS (`#125`, macOS `27.2.1` `arm64`, Docker Desktop `4.102.0` y Compose `v5.8.1`) se completó sobre `:dev` (`2fc93d6`), mientras que Windows (`#126`), Linux (`#127`) y la publicación final (`#131`) siguen abiertas.

## Despliegue

![Arquitectura de despliegue de Infracture: aplicación HTTPS local con docker-proxy como única puerta hacia Docker y variante de desarrollo](images/development-guide/01-arquitectura-despliegue.png)

La imagen conjunta se construye con [`docker/Dockerfile`](../docker/Dockerfile) en tres etapas (`--platform=$BUILDPLATFORM`): primero compila la SPA con `node:24.19.0-alpine` (`npm ci && npm run build`), después empaqueta el JAR de Spring Boot con `eclipse-temurin:25-jdk-alpine` y finalmente crea la imagen de ejecución con `eclipse-temurin:25-jre-alpine`, `docker-cli`, `docker-cli-compose` y `curl`, corriendo con el usuario sin privilegios `infracture`.

En los Compose de distribución ([`docker/docker-compose.yml`](../docker/docker-compose.yml) y [`docker/docker-compose-dev.yml`](../docker/docker-compose-dev.yml)) se levantan cuatro contenedores con *healthchecks*: `platform-postgres`, `platform-storage` (RustFS), `docker-proxy` (HAProxy) e `infracture`. El contenedor `infracture` publica HTTPS en `127.0.0.1:443` (puerto interno `8443`) con sistema de ficheros de solo lectura (`read_only: true`), `tmpfs: [/tmp]`, `cap_drop: [ALL]` y `no-new-privileges:true` ([ADR 0030](adr/0030-contenedores-sin-privilegios.md)). Si no se montan certificados PEM propios (`INFRACTURE_TLS_CERT_FILE` / `INFRACTURE_TLS_KEY_FILE`, por ejemplo con `mkcert`), [`docker/entrypoint.sh`](../docker/entrypoint.sh) genera y guarda un certificado autofirmado PKCS#12 en el volumen `infracture-tls-data`. Los volúmenes `infracture-postgres-data`, `infracture-storage-data` e `infracture-tls-data` se conservan al ejecutar `docker compose down` sin `-v`.

Para aislar el motor de ejecución ([`docs/EXECUTION_ARCHITECTURE.md`](EXECUTION_ARCHITECTURE.md) y las explicaciones interactivas de [`docs/explainers/`](explainers/)):
- Solo `docker-proxy` monta `/var/run/docker.sock:ro` ([`docker/docker-proxy/haproxy.cfg`](../docker/docker-proxy/haproxy.cfg)). Su lista blanca permite únicamente las llamadas que necesitan `docker compose up --wait`, `ps`, `stop`, `logs`, `down -v`, `docker stats --no-stream` (`stream=false`) y el barrido por etiquetas; el resto (`exec`, `build`, `archive`, `info`, `prune`, `swarm`, `secrets`) devuelve `403 Forbidden`.
- Cada ejecución crea una red Docker aislada y solo puede haber una ejecución activa por instancia ([ADR 0015](adr/0015-una-ejecucion-por-instancia-en-local.md)). El backend se conecta a esa red solo el tiempo necesario para sondear `/` y leer `/metrics`. Las contraseñas temporales de PostgreSQL, Redis y RabbitMQ se derivan en memoria con HMAC-SHA256 (`ExecutionCredentials`), no se guardan en BD y `LogRedactor` las oculta en los logs.
- Todos los contenedores de experimento corren sin privilegios con límites de CPU, memoria y PIDs, un tope de 12 componentes por defecto (`INFRACTURE_EXECUTION_MAX_COMPONENTS`) y una duración máxima de 30 minutos desde `RUNNING` (`INFRACTURE_EXECUTION_MAX_DURATION`, [ADR 0029](adr/0029-tiempo-limite-fijado-por-el-servidor.md)). Si el backend se reinicia durante un experimento, al volver marca la ejecución como `INTERRUPTED` y limpia los contenedores sin reanudarla ([ADR 0005](adr/0005-recuperacion-sin-reanudacion-automatica.md), [ADR 0027](adr/0027-ejecuciones-abiertas-por-un-proceso-anterior.md)).

### Artefactos OCI en DockerHub

La distribución pública usa cinco repositorios públicos en DockerHub bajo `pruizz`, descargables de forma anónima con Docker Compose y soporte `oci://`. La guía completa paso a paso para usuarios finales (requisitos por sistema operativo, `.env`, HTTPS/`mkcert`, ejemplos, persistencia, diagnóstico y límites de soporte) está en [`docs/installation-and-usage.md`](installation-and-usage.md), y la referencia de empaquetado y CI/CD en [`docker/README.md`](../docker/README.md).

| Artefacto | Repositorio | URL pública | Estado de etiquetas |
| --- | --- | --- | --- |
| Aplicación combinada (Spring + SPA) | `pruizz/infracture` | <https://hub.docker.com/r/pruizz/infracture> | `:dev` (`ef2c920`) y tags manuales publicados. `:0.1.0`, `:0.1` y `:latest` aún no publicados (`#131`). |
| Artefacto OCI de Docker Compose | `pruizz/infracture-compose` | <https://hub.docker.com/r/pruizz/infracture-compose> | `:dev` publicado (fijado por digest `@sha256:...`) y tags manuales. `:0.1` y `:latest` aún no publicados (`#131`). |
| Demo HTTP Service / Worker | `pruizz/infracture-demo-app` | <https://hub.docker.com/r/pruizz/infracture-demo-app> | `:dev` y tags manuales publicados. `:0.1.0`, `:0.1` y `:latest` pendientes (`#131`). |
| Load Balancer (HAProxy) | `pruizz/infracture-load-balancer` | <https://hub.docker.com/r/pruizz/infracture-load-balancer> | `:dev` y tags manuales publicados. `:0.1.0`, `:0.1` y `:latest` pendientes (`#131`). |
| Load Generator (k6) | `pruizz/infracture-load-generator` | <https://hub.docker.com/r/pruizz/infracture-load-generator> | `:dev` y tags manuales publicados. `:0.1.0`, `:0.1` y `:latest` pendientes (`#131`). |

Para probar el canal `dev` publicado fuera del repositorio (sin clonar el código ni instalar Java ni Node; con la base de datos vacía hay que crear antes un `.env` local con las variables `INFRACTURE_ADMIN_*` de [ADR 0008](adr/0008-administrador-inicial-desde-configuracion.md)):

```bash
docker compose -p infracture-dev \
  -f oci://docker.io/pruizz/infracture-compose:dev \
  up -d --wait
```

Los comandos completos por sistema operativo (macOS y Linux verificados en `#125` y `#127`; Windows preparado y pendiente de equipo real en `#126`) y los comandos preparados para `:0.1` y `:latest` figuran en [`docs/installation-and-usage.md`](installation-and-usage.md) y se reconcilian con los artefactos publicados en `#131`.

## Proceso de desarrollo

El trabajo sigue un proceso iterativo con GitHub Flow: cada [issue](https://github.com/codeurjc-students/2026-INFRACTURE/issues) fija objetivo, alcance, criterios de aceptación y comprobaciones, siguiendo la especificación de Fase 3 ([`#60`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/60)) y el tablero [GitHub Project 2026-INFRACTURE](https://github.com/orgs/codeurjc-students/projects/51). Cada cambio se desarrolla en una rama corta en inglés (`kebab-case`) con commits bajo *Conventional Commits* y entra en `main` mediante una pull request vinculada al issue ([`.github/pull_request_template.md`](../.github/pull_request_template.md)), nunca con commits directos a `main`. Las reglas de registro y changelog están en [`docs/tracking.md`](tracking.md), [`CHANGELOG.md`](../CHANGELOG.md) y [`docs/AI_USAGE.md`](AI_USAGE.md).

El *ruleset* `Protect main` exige que la rama esté actualizada con `main` y que pasen los cuatro checks obligatorios: `Backend full tests`, `Frontend full tests`, `Client-server integration` y `Browser system tests`. Además, `Full CI` ejecuta `Experiment browser test` (repartido en 8 máquinas porque cada plataforma corre un experimento a la vez), `Distribution scripts and workflows` y `SonarQube Cloud`. En el commit `2fc93d6`, `main` acumula 298 commits integrados por pull request.

### Flujos de GitHub Actions

El repositorio mantiene seis workflows en `.github/workflows/` y una acción compuesta en `.github/actions/build-infracture-images/` para compartir la lógica de compilación y publicación:

| Workflow | Fichero | Disparador | Qué hace |
| --- | --- | --- | --- |
| Development CI | [`.github/workflows/development-ci.yml`](../.github/workflows/development-ci.yml) | `push` en ramas distintas de `main` | Unitarias de backend (sin Docker), `lint`, `typecheck`, `npm test`, `load-generator` y `build`. |
| Full CI | [`.github/workflows/pull-request-ci.yml`](../.github/workflows/pull-request-ci.yml) | `pull_request` a `main` y `push` a `main` | En PR: suite completa de backend (`-DforkCount=3`), frontend con cobertura, `distribution-scripts`, integración cliente-servidor, sistema en Chromium, 8 shards de experimentos Docker (con las imágenes construidas una sola vez) y SonarQube Cloud. En `push` a `main`: backend, frontend, `distribution-scripts` y SonarQube Cloud. |
| Publish Distribution (Shared) | [`.github/workflows/publish-distribution.yml`](../.github/workflows/publish-distribution.yml) | `workflow_call` | Flujo único para los tres canales: valida entradas y guardas anti-regresión, comprueba el Compose OCI y construye multi-arquitectura (`linux/amd64,linux/arm64`) antes de iniciar sesión en DockerHub, publica las 4 imágenes y `infracture-compose` fijado por digest, y verifica la descarga anónima final. |
| Publish Manual Build | [`.github/workflows/publish-manual.yml`](../.github/workflows/publish-manual.yml) | `workflow_dispatch` (`branch`, `commit`, `publish`) | Publica (o simula con `publish: false`) una rama y commit concretos bajo `<branch>-<YYYYMMDD-HHMMSSZ>-<commit>` sin tocar `dev` ni `latest` (`#121`). |
| Publish Dev Channel | [`.github/workflows/publish-dev.yml`](../.github/workflows/publish-dev.yml) | `workflow_run` (`Full CI` en `main`) | Publica `pruizz/*:dev` cuando `Full CI` termina en verde sobre un `push` a `main` y omite commits superados por un `main` más nuevo (`#122`). |
| Publish Release | [`.github/workflows/publish-release.yml`](../.github/workflows/publish-release.yml) | `release` (`published`) y `workflow_dispatch` (solo `dry-run` sin secretos) | Valida tag `X.Y` en la historia de `origin/main` y coincidencia de versiones (`pom.xml`, `package.json`, `docker-compose.yml`), publica `X.Y.0`/`X.Y`/`latest` con el mismo digest y Compose OCI `X.Y`/`latest` (`#123`). |

### Versiones y canales publicados

| Versión / canal | Tipo | Estado | Fecha | Notas |
| --- | --- | --- | --- | --- |
| `0.1` / `0.1.0` (`latest`) | Release estable | Pendiente (`#131`), aún no publicada | — | Candidato completo de Fase 3 (`F01`–`F09`, HTTPS/443 y distribución OCI). Aún no existen el tag `0.1`, la GitHub Release ni las etiquetas `0.1.0`/`0.1`/`latest` en DockerHub. |
| `dev` (`pruizz/*:dev`) | Canal de desarrollo | Publicado en DockerHub | Continuo (último run verde `#50664621205` sobre `ef2c920`) | Sigue la punta integrada de `main`; no sustituye a una release ni modifica `latest`. |
| Manual (`<branch>-<fechaUTC>-<sha>`) | Canal bajo demanda | Operativo (`#121`) | Según ejecución de `workflow_dispatch` | Sirve para probar una rama o commit concretos sin alterar `dev` ni `latest`. |

## Ejecución y edición del código

### Requisitos y clonación

Se necesita Git, Docker con el motor iniciado, Java 25 (`.java-version`), Node.js `24.19.0` (`.nvmrc`), npm y un navegador. En desarrollo manual, el servidor usa `localhost:8080`, la SPA `localhost:5173`, PostgreSQL `localhost:5432` y RustFS `localhost:9000` y `localhost:9002`; la distribución HTTPS usa `127.0.0.1:443`. Las pruebas cliente-servidor y de sistema en navegador usan `localhost:8081` y `localhost:5174` (deben ejecutarse por separado), y las pruebas de ejecución real (`test:execution`) usan `localhost:8080` y `localhost:5175` (no pueden correr a la vez que el backend local).

```bash
git clone https://github.com/codeurjc-students/2026-INFRACTURE.git
cd 2026-INFRACTURE
java -version
node --version
docker info
```

### Configuración inicial, base de datos, backend y frontend

Antes de arrancar por primera vez, copia `.env.example` a `.env` en la raíz (ignorado por Git) y rellena las variables del administrador inicial (`INFRACTURE_ADMIN_USERNAME`, `INFRACTURE_ADMIN_EMAIL`, `INFRACTURE_ADMIN_DISPLAY_NAME` e `INFRACTURE_ADMIN_PASSWORD`, de 15 a 128 caracteres con mayúscula, minúscula, número y símbolo; [ADR 0008](adr/0008-administrador-inicial-desde-configuracion.md)). No pongas credenciales reales en ficheros versionados.

Instala las dependencias del cliente y levanta PostgreSQL y RustFS. Si necesitas apuntar el proxy de Vite a otro destino, copia `frontend/.env.example` a `frontend/.env` y cambia `VITE_API_BASE_URL` en esa copia:

```bash
cd frontend
npm ci
cd ..
docker compose up -d --wait
```

En una terminal, arranca el backend (aplica Flyway `V1`–`V36` y crea el administrador inicial):

```bash
cd backend
./mvnw spring-boot:run
```

En otra terminal, arranca el cliente:

```bash
cd frontend
npm run dev
```

Abre <http://localhost:5173> para usar la aplicación. La salud del backend está en <http://localhost:8080/actuator/health>.

Como alternativa, tras `npm ci` y configurar `.env`, [`scripts/start-dev.sh`](../scripts/start-dev.sh) comprueba las versiones de Java y Node, coordina PostgreSQL, RustFS, backend y frontend desde la raíz y los detiene al recibir `Ctrl+C`:

```bash
./scripts/start-dev.sh
```

### Datos de ejemplo

La aplicación puede arrancar con dos cuentas de ejemplo, Marta (`marta@example.com`) e Iker (`iker@example.com`). Entre las dos tienen 16 proyectos, 12 de ellos públicos, y 26 escenarios listos para ejecutar. Cubren los seis tipos de componente, todos sus perfiles y las cuatro cargas. Cargarlos no lanza ningún experimento, así que el historial empieza vacío.

Se configuran en `.env`, en la raíz:

| Variable | Valor | Efecto |
| --- | --- | --- |
| `INFRACTURE_EXAMPLES` | `off` (por defecto), `load` o `remove` | Al arrancar no hace nada, carga los ejemplos o los borra. `.env.example` trae `load`. |
| `INFRACTURE_EXAMPLES_PASSWORD` | De 15 a 128 caracteres, con mayúscula, minúscula, número y carácter especial | Primera contraseña de las dos cuentas. Solo hace falta cuando hay que crearlas; si falta, el backend no arranca y lo explica. |

También vale como argumento: `./mvnw spring-boot:run -Dspring-boot.run.arguments=--infracture.examples=load`. Los ejemplos son independientes de Flyway, del catálogo y del administrador, que funcionan igual sin ellos.

Cada ejemplo se carga una sola vez ([ADR 0035](adr/0035-carga-de-ejemplos-con-registro-propio.md)). Reiniciar no duplica nada ni pisa lo que hayas cambiado o borrado:

| Quieres | Haz |
| --- | --- |
| Dejar de cargarlos, sin borrar nada | Pon `INFRACTURE_EXAMPLES=off`. |
| Quitarlos | Arranca con `INFRACTURE_EXAMPLES=remove`. |
| Volver a ponerlos después de quitarlos | Cuando Marta e Iker ya no salgan en `/admin/accounts`, arranca con `INFRACTURE_EXAMPLES=load`. |

`remove` borra las dos cuentas que creó la carga con todo lo suyo, **también lo que hayas creado o cambiado entrando como Marta o Iker**. Si hay un experimento suyo en marcha, primero lo para. No toca ninguna otra cuenta, y dejarlo puesto en los siguientes arranques no borra nada más. El borrado sigue unos segundos después de arrancar.

Si borras una de las cuentas a mano en `/admin/accounts`, `load` no la vuelve a crear. Para recuperarla hay que pasar por `remove`, que borra también la otra.

Si el backend corre en contenedor, `docker restart` no lee los cambios de `.env`. Vuelve a crearlo con `docker compose --profile app up -d --wait`.

Si al activarlos ya existe una cuenta real con ese nombre o correo, ese ejemplo se omite y la cuenta no se toca. Si el almacenamiento de imágenes está caído, los ejemplos se cargan sin imágenes y el siguiente arranque las completa.

### Experimentos con el backend en contenedor

Para lanzar experimentos reales con lectura de respuestas HTTP y contadores Prometheus, el backend debe correr dentro de Docker: así se une a la red de cada ejecución y puede pedir la respuesta del servicio. Construye una vez la imagen de demostración, la de carga (k6 con sus scripts fijos) y la del balanceador (HAProxy con entrypoint fijo), y arranca la plataforma con el perfil `app`, que añade `docker-proxy` y `backend`. No arranques a la vez `./mvnw spring-boot:run`, porque los dos usan el puerto 8080.

```bash
docker build -t infracture/demo-app:0.1.0 demo-app
docker build -t infracture/load-generator:0.1.0 load-generator
docker build -t infracture/load-balancer:0.1.0 load-balancer
docker compose --profile app up -d --wait --build
```

El cliente (`npm run dev`) funciona igual, porque el backend publica `127.0.0.1:8080`. Detén la plataforma sin borrar datos con:

```bash
docker compose --profile app down
```

Con `./mvnw spring-boot:run` desde la máquina, los experimentos también arrancan y se detienen, pero la respuesta real de cada servicio y los contadores Prometheus sobre la red interna quedan vacíos.

### Uso de herramientas

Abre la carpeta raíz del repositorio en Visual Studio Code (con [Extension Pack for Java](https://marketplace.visualstudio.com/items?itemName=vscjava.vscode-java-pack) y el soporte integrado de TypeScript) o en Zed (que aplica `.zed/settings.json`). Desde la terminal integrada ejecuta `docker compose` en la raíz, Maven Wrapper en `backend/` y npm en `frontend/`.

Para probar la API manualmente con Postman, mantén PostgreSQL, RustFS y el backend en marcha e importa la [colección del proyecto](api/infracture.postman_collection.json) (71 peticiones en 10 carpetas, con `baseUrl` en `http://localhost:8080`; si pruebas el paquete HTTPS, cámbiala a `https://localhost`). Ejecuta primero **01 - Auth & CSRF → Get CSRF Token**, que guarda la cookie `XSRF-TOKEN` en `{{xsrfToken}}`, y después **Register User** o **Log In** con variables locales para recorrer cualquier carpeta.

Al terminar el arranque manual, detén cliente y backend con `Ctrl+C` y detén PostgreSQL y RustFS sin borrar sus datos:

```bash
docker compose down
```

### Formato del código Java

El backend tiene un único formato, definido en el perfil Eclipse [`backend/eclipse-formatter.xml`](../backend/eclipse-formatter.xml): cuatro espacios, líneas y comentarios de 120 columnas y continuaciones de ocho espacios. El perfil conserva los saltos de línea que ya existen y no modifica el contenido de los text blocks. Lo usan [Spotless](https://github.com/diffplug/spotless/tree/main/plugin-maven) en Maven y jdtls en Zed, así que ambos producen el mismo resultado.

Desde `backend/`, formatea todo el código Java:

```bash
./mvnw spotless:apply
```

`./mvnw verify` ejecuta `spotless:check` y falla si algún fichero no tiene el formato del perfil. Para comprobar solo el formato:

```bash
./mvnw spotless:check
```

En [Zed](https://zed.dev/), el fichero [`.zed/settings.json`](../.zed/settings.json) indica a jdtls que use el mismo perfil (`java.format.settings.url` y `java.format.settings.profile`). La ruta es relativa, así que abre la carpeta raíz del repositorio. jdtls lee esta configuración al arrancar: tras cambiarla, ejecuta **editor: restart language server**. Con `format_on_save` activado, guardar un fichero `.java` lo formatea igual que `spotless:apply`.

### Compilación del frontend

Desde `frontend/`, tras `npm ci`, comprueba que la aplicación se puede compilar para producción:

```bash
npm run build
```

### OpenAPI

Con PostgreSQL en marcha y el puerto `8080` libre, genera de nuevo YAML y HTML a partir de los controladores reales (el perfil `openapi` desactiva la carga de ejemplos para no tocar datos locales):

```bash
cd backend
./mvnw verify -Popenapi
```

El resultado se guarda en `docs/api/`. Revisa los cambios generados antes de integrarlos y mantén sincronizada [`docs/api/infracture.postman_collection.json`](api/infracture.postman_collection.json).

## Ejecución de pruebas

Docker debe estar activo para las pruebas que usan Testcontainers o contenedores reales. Las pruebas del servidor crean su propio PostgreSQL desechable; no necesitan que `compose.yaml` esté levantado. Desde `backend/`:

```bash
./mvnw verify
```

Todas las clases comparten un servidor PostgreSQL, y `TestDatabase.create()` da a cada una su propia base vacía. Con `-DforkCount=3`, como en CI, la suite se reparte entre tres procesos y termina antes a cambio de usar más CPU y memoria.

Para ejecutar solo las pruebas unitarias rápidas (sin Docker) o una clase concreta:

```bash
./mvnw '-Dtest=*Tests,!*RepositoryTests,!*SystemTests,!*IntegrationTests' test
./mvnw -Dtest=ComponentTemplateServiceTests test
```

Desde `frontend/`, tras `npm ci`, ejecuta las comprobaciones estáticas y las pruebas:

```bash
npm run lint
npm run typecheck
npm test
npm run test:coverage
```

Estos comandos incluyen las pruebas de integración del frontend sin backend ni Docker. Para comprobar la librería compartida de los scripts de k6 (`load-generator/scripts/lib/`) desde la raíz:

```bash
node --test load-generator/test/*.test.js
```

Para comprobar los scripts y workflows de distribución OCI desde la raíz:

```bash
./scripts/ci/test-publish-distribution.sh
```

La integración cliente-servidor se ejecuta por separado desde la raíz contra el backend real con PostgreSQL desechable en `localhost:8081`. Hace dos pasadas, una sin datos de ejemplo y otra con ellos:

```bash
./scripts/test-client-server-integration.sh
```

Para la prueba de sistema en Chromium, instala el navegador una vez y ejecuta Playwright desde `frontend/`. Playwright arranca Vite en el puerto `5174` y el backend de pruebas en el `8081` mediante `scripts/test-client-server-integration.sh --serve`, con PostgreSQL desechable y sin tocar el entorno de desarrollo:

```bash
npx playwright install chromium
npm run test:system
```

La prueba de un experimento real en el navegador usa la plataforma en contenedores, como se instala Infracture, porque solo así el backend ve la respuesta y los contadores de los servicios. [`scripts/test-execution-stack.sh`](../scripts/test-execution-stack.sh) construye las imágenes de experimento, descarga las que faltan y levanta PostgreSQL, RustFS, `docker-proxy` y el backend en un proyecto Compose propio (`infracture-e2e`) con los ejemplos activados. Al terminar borra el proyecto entero. Usa los puertos `8080` y `5175`, así que no puede correr a la vez que el backend de desarrollo:

```bash
npm run test:execution
```

Para lanzar solo una parte, añade `-- -g "texto del título"`.

Los informes HTML de cobertura quedan en `backend/target/site/jacoco/index.html` y `frontend/coverage/index.html`; los resultados de Playwright quedan en `frontend/playwright-report/`.

## Creación de una release

Todavía no se ha publicado ninguna release estable de Infracture (`0.1` / `0.1.0` corresponde a [`#131`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/131)). El workflow [`.github/workflows/publish-release.yml`](../.github/workflows/publish-release.yml), sus validaciones de versión y commit, y el modo de prueba sin secretos (`workflow_dispatch` con `publish: false`) ya están integrados en `main` (`#123`).

El procedimiento de lanzamiento en dos PRs (`#60` ID41, detallado en [`docker/README.md`](../docker/README.md#publicación-de-release-estable-y-latest-123) y [`docs/tracking.md`](tracking.md#publicación-de-una-versión)) consta de tres pasos:

1. **PR 1 (pre-release `0.1.0` / `:0.1`):** confirmar `0.1.0` en `backend/pom.xml`, `frontend/package.json` y `frontend/package-lock.json`, `:0.1` en `docker/docker-compose.yml`, y pasar la sección `Unreleased` de `CHANGELOG.md` a `## [0.1.0] - AAAA-MM-DD` enlazando el tag `0.1`. Integrar en `main` con `Full CI` en verde.
2. **GitHub Release con tag `0.1`:** publicar la release definitiva sobre el commit integrado de la PR 1. `Publish Release` publica el mismo digest multi-arquitectura como `0.1.0`, `0.1` y `latest` en las cuatro imágenes y como `0.1` y `latest` en `infracture-compose`, y verifica la descarga anónima. Después se actualizan las fechas y enlaces finales en la documentación.
3. **PR 2 (post-release `0.2.0-SNAPSHOT` / `0.2.0` / `:0.2`):** subir en `main` las versiones a `0.2.0-SNAPSHOT` (`backend/pom.xml`), `0.2.0` (`frontend/package.json` y `package-lock.json`) y `:0.2` (`docker/docker-compose.yml`, como preparación del siguiente ciclo). Al integrarse solo actualiza `:dev` y deja intactos el tag `0.1` y las etiquetas `0.1.0`, `0.1` y `latest`.

Antes de esa publicación quedan abiertas las verificaciones OCI en Windows (`#126`) y Linux (`#127`) —la de macOS (`#125`) ya pasó sobre `:dev` (`2fc93d6`)—, la guía de instalación por plataforma (`#129`), la presentación final con capturas y vídeo (`#130`), el propio lanzamiento (`#131`) y la auditoría final de cierre (`#132`).
