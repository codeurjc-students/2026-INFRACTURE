# Mapa del código

Este documento sirve para explicar cualquier pieza de Infracture en un minuto: qué hace, quién la usa y dónde seguir leyendo. No repite el diseño. El porqué de cada decisión está en la [arquitectura de ejecución](EXECUTION_ARCHITECTURE.md), en los [ADR](adr/) y en el [glosario](../GLOSSARY.md).

**Cómo se mantiene.** Cada PR que añade, renombra o cambia el papel de una clase actualiza aquí su línea. Una clase cuyo papel no cabe en una frase es una señal de que hace demasiado.

## Índice

- [Cómo está organizado](#cómo-está-organizado)
- [Recorridos principales](#recorridos-principales)
- [Backend](#backend)
- [Frontend](#frontend)
- [Fuera de las aplicaciones](#fuera-de-las-aplicaciones)
- [Explicaciones visuales](#explicaciones-visuales)

## Cómo está organizado

**Backend** ([`backend/src/main/java/es/codeurjc/infracture`](../backend/src/main/java/es/codeurjc/infracture)). Es un monolito modular de Spring Boot ([ADR 0018](adr/0018-monolito-modular-con-spring-boot.md)). Cada módulo es un paquete con cuatro capas, y una petición siempre las recorre en el mismo orden:

```
api (controlador + DTO + mapper) → application (servicio) → domain (entidades y reglas) → persistence (repositorio)
```

| Módulo | Responsabilidad |
| --- | --- |
| `identity` | Cuentas, registro, administrador inicial, política de contraseñas y foto de perfil. |
| `security` | Inicio de sesión con JWT en cookies, CSRF y qué rutas son públicas. |
| `catalog` | Plantillas de componentes y el contrato de cada tipo: perfiles, parámetros, puertos y capacidades. |
| `project` | Proyectos, escenarios, el grafo (nodos y conexiones) y su validación. |
| `activity` | Cuántos proyectos, escenarios y ejecuciones hizo una cuenta cada día del último año. No tiene tablas propias: lee las de `project` y `execution`. |
| `execution` | Run y Stop: reserva, plan de Compose, motor de Docker y bucle de control. |
| `examples` | Cuentas, proyectos y escenarios de ejemplo que se cargan al arrancar si están activados. Ningún otro módulo depende de él. |
| `mail` | Envío de correo saliente por SMTP estándar tras el *commit*, plantilla de marca Infracture, reintentos transitorios acotados y enmascarado de logs ([ADR 0036](adr/0036-correo-por-smtp-con-mailpit-en-local.md)). |
| `shared` | Excepciones comunes, su traducción a respuestas HTTP y el almacenamiento de objetos (S3). |

**Frontend** ([`frontend/app`](../frontend/app)). Es una SPA de React con React Router ([ADR 0020](adr/0020-react-router-en-modo-spa.md)). Cada ruta de `routes/` carga sus datos en un `clientLoader` y guarda en un `clientAction`; la lógica de cada área vive en `features/<área>/`, con `api/` (llamadas HTTP), `model/` (tipos de los DTO) y `components/`.

## Recorridos principales

### Registrarse e iniciar sesión

1. `routes/register.tsx` envía el formulario con `auth-service.register` a `POST /api/v1/users`.
2. `UserController` → `UserService.registerUser` valida con `PasswordPolicy`, cifra la contraseña (`EncoderConfig`) y guarda el `User`.
3. `auth-service.login` llama a `POST /api/v1/auth/login`; `AuthController` → `UserLoginService` comprueba las credenciales y `JwtTokenProvider` deja los tokens de acceso y renovación en cookies `HttpOnly`.
4. En cada petición, `JwtRequestFilter` lee la cookie, carga la cuenta por id y rechaza el token si su versión ya no es la actual. Las que cambian datos llevan además la cabecera CSRF, que `api-fetch.ts` obtiene de `GET /api/v1/auth/csrf`.
5. Si el token de acceso caduca, `api-fetch.ts` llama a `POST /api/v1/auth/refresh` y repite la petición. `private-layout.tsx` (`requireUser`) manda a `/login` a quien no tenga sesión.

### Diseñar y guardar un escenario

1. `routes/scenario.tsx` carga a la vez proyecto, escenario, grafo, catálogo habilitado, contratos por tipo (`/api/v1/component-contracts`), perfiles de carga y la ejecución actual, y monta `ScenarioCanvas`.
2. Cada cambio del lienzo (añadir, mover, conectar, configurar, la carga del panel Load) es una acción de `graph-reducer.ts`; `draft-storage.ts` guarda el trabajo sin guardar en el navegador ([ADR 0031](adr/0031-borrador-local-del-lienzo.md)).
3. Guardar envía el grafo entero con la revisión de partida: `graph-service.saveGraph` → `PUT …/graph` → `ScenarioController` → `ScenarioService.saveGraph`.
4. `ScenarioService` bloquea la fila del escenario, rechaza la escritura si una ejecución lo reserva y llama a `Scenario.replaceGraph`, que comprueba la revisión (409 si otra pestaña guardó antes) y las reglas estructurales.
5. `ScenarioValidator` revisa el grafo guardado contra los contratos de `ContractCatalog` y devuelve errores y avisos; el lienzo los pinta en los nodos, las flechas y el panel de incidencias.

### Run → Stop

1. `RunButton` → `scenario-canvas.tsx` (guarda antes si hay cambios) → `use-execution.ts` → `execution-service.runScenario` → `POST …/executions` con la revisión que confirmó el servidor.
2. `ExecutionService.run` bloquea el escenario, comprueba que no hay otra ejecución, vuelve a validar, guarda la `Execution` en `RESERVED` con la copia congelada de nodos, conexiones y carga (`ExecutedWorkload`) y le adjunta el `ExecutionPlan` de `PlanCompiler`, que incluye la carga de k6. No toca Docker.
3. `ExecutionReconcilerLoop` despierta al instante tras el *commit* de `Run`, pasa a `STARTING` y pide a `ComposeRuntimeEngine` un `docker compose up --wait` a través de `docker-proxy`, que arranca solo los nodos. Al estar sanos, `startLoad` lanza k6, la fase pasa a `RUNNING` y `ServiceProbe` pide la respuesta real del servicio.
4. Mientras corre, cada vuelta lee `docker compose ps` y guarda en `execution_events`, con `ExecutionJournal`, el estado de cada nodo cuando cambia y las líneas nuevas de `docker compose logs`, limpias de secretos. El front abre `GET …/executions/{id}/events` (SSE) tanto en **Live** (`use-live-run.ts`, para recibir eventos y avisos de logs al instante mientras consulta las métricas incrementales cada 5 s) como en **Design** mientras la ejecución siga activa (para actualizar `GET …/executions/current` y mantener el editor en solo lectura). Al llegar el plazo que se fijó en `RUNNING`, el bucle registra `TIME_LIMIT` y limpia como en Stop.
5. Stop solo apunta la causa (`POST …/executions/{id}/stop`); el bucle para k6 con `stopLoad` y guarda su resumen, hace `down -v`, borra lo que quede con las etiquetas y libera la reserva. Si k6 termina antes por sí solo, su resumen se guarda en cuanto la vigilancia lo ve parado. Si Stop llega mientras arranca, el motor corta el arranque y la siguiente vuelta limpia. Si la limpieza falla, la ejecución sigue en `STOPPING` con el error a la vista y se reintenta. Detalle completo en la [página De Run a Stop](explainers/run-to-stop.html).

## Backend

Rutas relativas a `backend/src/main/java/es/codeurjc/infracture/`. Los `*DTO` son la forma JSON de la API y los `*Mapper` (MapStruct) convierten entre DTO y dominio; se listan juntos por módulo.

### `identity`

| Clase | Qué hace | Quién la usa |
| --- | --- | --- |
| `UserController`, `DeleteAccountDTO`, `EmailVerificationStatusDTO`, `EmailChangeStatusDTO`, `VerifyEmailCodeDTO` | `POST /api/v1/users` (registro), `GET`, `PATCH` y `DELETE /api/v1/users/me` (autoeliminación con contraseña actual, `202` y cierre de cookies, protegiendo al único administrador), `PUT /api/v1/users/me/password`, `GET /api/v1/users/me/email-verification`, `POST /api/v1/users/me/email-verification/code` y `/verify`, `GET`/`POST`/`DELETE /api/v1/users/me/email-change`, `POST /api/v1/users/me/email-change/code` y `/confirm`, y `PUT`, `GET` y `DELETE /api/v1/users/me/avatar`. | Front: `auth-service`, `<img>` de la foto. |
| `PublicUserController`, `PublicProfileDTO` | Perfil público solo lectura (`GET /api/v1/public/users/{username}`) y avatar público (`GET /api/v1/public/users/{username}/avatar`) de cuentas activas, con la biografía y sin correo ni datos privados. | Front: `public-profile-service`, `<img>` del perfil público. |
| `AdminUserController`, `AdminUpdateUserDTO`, `AdminUserDTO`, `AdminActiveExecutionDTO`, `PendingAccountDeletionDTO` | Administración de cuentas solo para `ADMIN` (`/api/v1/admin/users`): listado paginado con búsqueda y filtros, consulta por id, edición exclusiva de `displayName` (rechazando campos extra), lectura o retirada de avatar, desactivación/reactivación reversible (`/deactivate`, `/reactivate`) y borrado definitivo en dos pasos (`DELETE /{id}` → `202`, pendientes en `GET /deletions`) con protección del único administrador (409). | Front: `admin-user-service`, `<img>` del panel admin. |
| `AuthController` | `login`, `refresh`, `logout` y `csrf` bajo `/api/v1/auth`. | Front: `auth-service`, `api-fetch`. |
| `UserExceptionHandler` | Convierte usuario repetido, contraseña rechazada, código inválido/caducado y límite de verificación (`Retry-After`) en errores 409, 400 y 429. | Spring, ante esas excepciones. |
| `RegisterUserDTO`, `UserDTO`, `UserMapper` | Datos de registro y de la cuenta visible (incluyendo `emailVerified`); rechazan campos desconocidos. `UserMapper` convierte la clave de la foto en `avatarUrl` con su versión (propia, pública o administrativa) y mapea los borrados pendientes y el estado de verificación de correo. | Controladores de `identity`. |
| `UserService`, `AdminUserSort`, `AccountExecutionControl`, `AccountExecutionState` | Registra usuarios (emitiendo y encolando el primer código de verificación tras el *commit*), crea cuentas verificadas sin correo para ejemplos y el administrador inicial, edita la cuenta propia o el nombre visible en administración, desactiva y reactiva cuentas bloqueando la fila (`tokenVersion` no se revierte, anulando códigos pendientes y deteniendo ejecuciones activas vía `AccountExecutionControl`), exige cuenta activa bloqueada en cambios de credenciales (anulando códigos pendientes y encolando el aviso por correo al cambiar la contraseña), alta de proyectos y `Run`, y busca/ordena cuentas paginadas. | Controladores, `AdminInitializer`, `ExampleLoader`, seguridad, `ProjectService`, `ExecutionService`, `EmailChangeService`, `EmailVerificationService`. |
| `VerificationCodeService`, `EmailVerificationService`, `EmailChangeService`, `InvalidVerificationCodeException`, `VerificationRateLimitException` | Motor único de códigos de 6 cifras en hash Argon2id por cuenta, propósito y correo destino ([ADR 0037](adr/0037-codigos-de-verificacion-por-correo.md)): vigencia de 10 min, 3 intentos, espera de 60 s, 5 códigos/hora, bloqueo temporal de 15 min a los 10 fallos acumulados, limpieza perezosa, verificación de correo autenticado y cambio de correo en dos pasos sobre el código activo `EMAIL_CHANGE` (sin reserva, caducando a los 10 min o al 3.er fallo, revalidando unicidad al confirmar/reenviar, verificando la dirección confirmada y rotando sesiones). | `UserService`, `AccountDeletionService`, `UserController`. |
| `AccountMailService` | Compone con `MailLayout` y `Clock` los correos de la cuenta en inglés (aviso de cambio de contraseña, código de verificación, código de confirmación de cambio de correo y aviso enmascarado a la dirección anterior, texto y HTML sin secretos) y publica el evento `OutgoingMail` para su entrega tras el *commit*. | `UserService`, `EmailVerificationService`, `EmailChangeService`. |
| `AccountDeletionService`, `AccountProjectControl`, `PendingAccountDeletion` | Borra cuentas en dos pasos ([ADR 0034](adr/0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md), [ADR 0038](adr/0038-despertar-por-avisos-y-reposo-sin-sondeo.md)), tanto desde administración (`requestAccountDeletion`) como por autoeliminación con contraseña actual (`requestOwnAccountDeletion`): bloquea `users → projects → scenarios → executions`, desactiva y revoca sesiones/SSE, anula códigos pendientes, marca los proyectos propios vía `AccountProjectControl`, pide Stop, publica `DeletionWorkEvent` y en `DeletionReviewLoop` barre `avatars/{userId}/` y borra la fila cuando ya no quedan proyectos. | `AdminUserController`, `UserController`, `DeletionReviewLoop`. |
| `AvatarService` | Sustituye, quita y lee la foto: guarda la nueva, cambia la clave en una transacción corta y borra la anterior. Al arrancar borra las imágenes que ninguna cuenta usa. | `UserController`, Spring al iniciar. |
| `AvatarImage` | Acepta solo PNG o JPEG cuadrados de 128 a 1024 px y hasta 2 MB, mira el tamaño antes de decodificar y los vuelve a codificar como PNG sin metadatos. | `AvatarService`. |
| `PasswordPolicy` | Exige de 15 a 128 caracteres y rechaza las contraseñas más comunes de una lista incluida. | `UserService`. |
| `AdminInitializer` | Crea al arrancar el único administrador con las variables `INFRACTURE_ADMIN_*`, antes que los ejemplos. | Spring, al iniciar. |
| `PasswordPolicyException`, `UserAlreadyExistsException` | Errores de registro con su mensaje para el usuario. | `UserService`, `UserExceptionHandler`. |
| `User`, `UserRole`, `AccountVerificationCode`, `AccountCodeState`, `AccountCodeStateId`, `VerificationCodePurpose` | La cuenta (incluyendo `emailVerifiedAt`) y el estado persistido de los códigos de verificación y fallos acumulados por propósito. | Todo `identity` y `project`. |
| `UserRepository`, `AccountVerificationCodeRepository`, `AccountCodeStateRepository` | Búsquedas de cuentas sin distinguir mayúsculas, bloqueos de fila, gestión del código activo, ventana móvil de envíos, limpieza perezosa y estado de bloqueos por propósito. | `UserService`, `VerificationCodeService`, `AvatarService`, `RepositoryUserDetailsService`. |

### `security`

| Clase | Qué hace | Quién la usa |
| --- | --- | --- |
| `SecurityConfig` | La cadena de filtros: rutas públicas (incluidas lecturas `GET`/`HEAD` de la SPA), CSRF con cookie, sesión sin estado y filtro JWT. | Spring Security. |
| `EncoderConfig` | El cifrado de contraseñas con Argon2. | `UserService`, autenticación. |
| `RepositoryUserDetailsService` | Carga el usuario por correo en el login y por id y versión desde un token. | Autenticación. |
| `AuthenticatedUser` | La cuenta autenticada: id, versión de token y correo actual. | Filtro JWT, controladores. |
| `JwtSigningKeyLoader` | Crea una sola vez (permisos `0600`) o carga y valida la clave HS256 persistida en disco; detiene el arranque si está dañada o ilegible. | `JwtTokenProvider`. |
| `JwtTokenProvider` | Crea, firma, lee y valida los tokens de acceso y renovación con la clave cargada por `JwtSigningKeyLoader`. | `UserLoginService`, `JwtRequestFilter`. |
| `JwtRequestFilter` | Autentica cada petición a rutas reservadas de backend con el token de la cookie; ignora rutas SPA y deja propagar fallos ajenos a autenticación para responder 500 en lugar de 401. | `SecurityConfig`. |
| `UserLoginService` | Inicia sesión, renueva y cierra, escribiendo o borrando las cookies `HttpOnly` (con `Secure` en HTTPS mediante `infracture.security.secure-cookies`). | `AuthController`. |
| `UnauthorizedHandlerJwt` | Responde 401 cuando falta una sesión válida. | `SecurityConfig`. |
| `LoginRequest`, `AuthResponse`, `TokenType` | Cuerpo del login, respuesta y tipo de token. | `AuthController`, `UserLoginService`. |

### `catalog`

| Clase | Qué hace | Quién la usa |
| --- | --- | --- |
| `ComponentTemplateController` | `GET /api/v1/component-templates`, paginado y con filtros por nombre y tipo (solo fichas habilitadas). | Front: catálogo, lienzo y visor público. |
| `AdminComponentTemplateController` | `GET` y `PATCH` bajo `/api/v1/admin/component-templates` (solo `ADMIN`): listado fijo de fichas de sistema ordenado por tipo y clave, edición de nombre visible y activación/desactivación reversible. | Front: `admin-catalogue-service`. |
| `ComponentContractController` | `GET /api/v1/component-contracts` (público): contratos reconocidos de todos los tipos admitidos en `ContractCatalog`, independientemente de si una ficha está deshabilitada. | Front: `component-template-service` (lienzo y visor público). |
| `WorkloadProfileController`, `WorkloadProfileDTO` | `GET /api/v1/workload-profiles`: cada perfil de carga con su versión de contrato, sus límites, la semilla, lo que pide al objetivo, sus valores iniciales y sus reglas de suma entre campos. | Front: lienzo (panel Load). |
| `ComponentTemplateDTO`, `AdminComponentTemplateDTO`, `AdminUpdateComponentTemplateDTO`, `TemplateContractDTO`, `ComponentTypeContractDTO`, `ComponentConfigurationDTO`, `ComponentTemplateMapper` | Plantilla pública y administrativa, contratos por tipo y actualización administrativa (`name`, `enabled`) con rechazo de campos desconocidos (`@JsonAnySetter`); el mapper también convierte los perfiles de carga. | Controladores de `catalog`. |
| `ComponentTemplateService` | Lista las plantillas activas para el canvas, devuelve el catálogo completo ordenado para administración y actualiza nombre (NFC, ≤30 *code points*) y disponibilidad reversible sin tocar nodos guardados. | Controladores, `ScenarioService`. |
| `ContractCatalog` | Reúne el contrato de cada tipo y cada perfil de carga, cada uno de su bean. No deja arrancar si a un tipo le falta o le sobra uno, o si dos beans declaran el mismo perfil de carga. | Validación, `ExecutionService`, controladores de `catalog`. |
| `HttpServiceDefinition`, `WorkerDefinition`, `PostgresqlDefinition`, `RedisDefinition`, `RabbitmqDefinition`, `LoadBalancerDefinition` | El contrato de cada tipo: perfiles, parámetros con su rango, puertos y capacidades (`LoadBalancerDefinition` declara `ROUND_ROBIN`, `LEAST_CONNECTIONS`, salud `500–30000 ms` / `1–10` / `1–10` y puerto `backends` `1..10`). | `ContractCatalog`. |
| `ConstantHttpDefinition`, `RepeatedReadDefinition`, `WeightedCrudDefinition`, `TaskProducerDefinition` | Los cuatro perfiles de carga (`CONSTANT_HTTP`, `REPEATED_READ`, `WEIGHTED_CRUD` y `TASK_PRODUCER`), cada uno con sus límites, capacidades requeridas, valores iniciales y reglas de suma. | `ContractCatalog`. |
| `ComponentTemplate` | Una ficha del catálogo guardada en la base de datos, con clave y tipo inmutables y métodos controlados `rename` y `setEnabled`. | Servicio y repositorio. |
| `ComponentType`, `Capability` | Los seis tipos (`HTTP_SERVICE`, `WORKER`, `POSTGRESQL`, `REDIS`, `RABBITMQ`, `LOAD_BALANCER`) y lo que un nodo ofrece a una flecha (por ejemplo, caché). | Todo el dominio. |
| `TemplateContract`, `ProfileContract`, `ParameterContract`, `PortContract`, `ContractViolation` | Las piezas de un contrato y el resultado de comprobar una configuración. `ParameterContract` lleva nombre visible, unidad, descripción, límites y valor por defecto, y su `check` comprueba los parámetros de nodos y carga. `PortContract.consumes` marca el puerto que saca mensajes de lo que conecta, como la cola del Worker; `forwardsCapabilities`, el que hace que su nodo ofrezca también lo que comparten sus destinos. | Definiciones, `ScenarioValidator`. |
| `WorkloadContract`, `WorkloadProfileDefinition` | El contrato de un perfil de carga (versión, límites, capacidades que pide al objetivo, valores iniciales y reglas de suma) y la semilla, común a todos; interfaz que implementa cada perfil. | `ContractCatalog`, `ScenarioValidator`. |
| `ComponentConfiguration`, `ComponentTypeDefinition` | Perfil más parámetros de un nodo; interfaz que implementa cada definición. | Dominio de `project` y `catalog`. |
| `ComponentTemplateRepository` | Búsquedas paginadas de plantillas activas y búsqueda por clave. | `ComponentTemplateService`. |

### `project`

| Clase | Qué hace | Quién la usa |
| --- | --- | --- |
| `ProjectController`, `ProjectStarDTO` | Crear, listar, leer, editar, cambiar la visibilidad (`PUT /{id}/visibility`), elegir escenario representativo (`PUT /{id}/cover-scenario`), leer y sustituir los fijados en el perfil (`GET` y `PUT /pinned`), gestionar estrellas y listar proyectos públicos marcados (`GET /starred`, `GET`/`PUT`/`DELETE /{id}/star`), servir la portada privada (`GET /{id}/cover`) y borrar (`DELETE /{id}`, con los borrados pendientes en `GET /deletions`) proyectos. | Front: `project-service`, `star-button`, `starred-projects-section`. |
| `ProjectStarService`, `ProjectStarState`, `StarredProjectSort` | Reglas de estrellas sobre proyectos públicos ajenos y listado privado paginado, buscable y ordenable (`starred`/`stars`/`name`). Bloquea `users → projects (FOR SHARE)` al dar estrella, oculta recuentos en proyectos privados y cuentas inactivas y los recupera al republicar o reactivar. | `ProjectController`, `PublicProjectController`. |
| `AdminProjectController`, `AdminScenarioController`, `AdminProjectDTO`, `AdminPendingProjectDeletionDTO`, `ProjectCoverResponses` | Gestión administrativa acotada solo para `ADMIN` (`/api/v1/admin/projects`): listado paginado con búsqueda y filtro por visibilidad de proyectos públicos y privados (cuentas activas o inactivas), detalle, portada no cacheable (`no-cache, private`), despublicación reversible (`POST /{id}/unpublish`), lectura paginada de escenarios y grafo solo lectura (`PublicScenarioGraphDTO`) y borrado recuperable (`DELETE` → `202` + `/deletions`), sin edición ni acceso a ejecución/historial. `ProjectCoverResponses` unifica cabeceras SVG (CSP sandbox y `nosniff`). | Front: `admin-project-service`, `<img>` de `ProjectCover`. |
| `PublicProjectController`, `PublicProjectDTO` | Descubrimiento paginado (`GET /api/v1/public/projects`, filtros `q`, `author`, `blocks` y `sort`; cada proyecto lleva en `shownScenario` el escenario que se dibuja), detalle solo lectura (`GET /api/v1/public/projects/{id}`), portada pública (`GET /api/v1/public/projects/{id}/cover`) y fijados de una cuenta (`GET /api/v1/public/users/{username}/pinned-projects`), siempre de proyectos publicados. | Front: `project-service`. |
| `PublicScenarioController` | Listado paginado, detalle y grafo solo lectura (`GET /api/v1/public/projects/{projectId}/scenarios`, `…/{scenarioId}` y `…/{scenarioId}/graph`) de escenarios de proyectos publicados. | Front: `scenario-service`, `graph-service`. |
| `ScenarioController` | Escenarios de un proyecto, leer o guardar su grafo (`/graph`), duplicar o clonar un escenario (`POST …/scenarios/{id}/clone`) y borrarlos (`DELETE /{id}`, con los pendientes en `GET /deletions`). | Front: `scenario-service`, `graph-service`, `clone-scenario-dialog`. |
| `ScenarioCloneService` | Duplica escenarios propios y clona escenarios públicos ajenos en un proyecto propio existente o uno nuevo privado: bloquea `users → proyecto destino (FOR UPDATE) → escenario origen (FOR SHARE)`, sin bloqueo en el proyecto origen, aplica `PublicGraphProjector` en copias ajenas, rechaza con `409` fichas deshabilitadas y `404` uniforme en privados ajenos (también `ADMIN`), remapea identidades UUID en una transacción y regenera la portada tras el *commit* si faltaba. | `ScenarioController`. |
| `*DTO`, `ChangeProjectVisibilityDTO`, `PinProjectsDTO`, `SelectCoverScenarioDTO`, `PublicScenarioGraphDTO`, `CloneScenarioDTO`, `ClonedScenarioDTO`, `ProjectMapper`, `ScenarioMapper` | Proyecto (con `visibility`, `publishedAt`, `author` público, `coverScenarioId` y `coverUrl` privada/pública), cambio de visibilidad, selección de portada, escenario, clonado (`CloneScenarioDTO`/`ClonedScenarioDTO`), grafo privado y proyección pública solo lectura (`PublicScenarioGraphDTO`), nodo, conexión, carga (`WorkloadDTO`), posición e incidencia en JSON. | Controladores de `project`, `ExecutionExceptionHandler`. |
| `ProjectService`, `PublicProjectSort`, `AdminProjectSort` | Reglas de proyectos: solo el dueño gestiona los propios, cambia su visibilidad (`publish`/`makePrivate`) y bloquea la fila al editar (`lockOwnProject`); sustituye los fijados, que han de ser públicos, bloqueando la fila de la cuenta (`pinProjects`), y suelta el que pasa a privado; consulta pública paginada (`recent`/`stars`/`name`/`load`), que devuelve cada proyecto con el escenario que coincide (`PublicProject`), y consulta/despublicación administrativa acotada (`searchAdminProjects`, `getAdminProject`, `unpublishAsAdmin`). | `ProjectController`, `PublicProjectController`, `AdminProjectController`, `ProjectCoverService`, `ScenarioService`. |
| `ProjectCoverService` | Selecciona el escenario representativo, regenera o limpia la portada fuera de transacción comprobando escenario y revisión, lee la imagen desde `ObjectStorage` y elimina objetos huérfanos en `covers/` al arrancar. La clave de cada portada lleva el número de su estilo: al arrancar vuelve a dibujar las de un estilo anterior. | `ProjectController`, `PublicProjectController`, `ScenarioService`, Spring al iniciar. |
| `ProjectImporter`, `ProjectDraft` | Crea en una sola transacción un proyecto con sus escenarios, grafos, escenario representativo y visibilidad. No genera la portada: la pide quien lo llama, después del *commit*. | `ExampleLoader`. |
| `ProjectCoverRenderer` | Renderiza el grafo persistido de un escenario en un SVG vectorial `800×400` con tema claro/oscuro (`prefers-color-scheme`), las mismas máquinas (`covers/pieces.txt`) y cables que el canvas, encuadre completo (*fit view*) y escape XML de todas las etiquetas. | `ProjectCoverService`. |
| `ScenarioService` | Escenarios y grafo: marca el primer escenario como representativo, bloquea la fila al escribir, impide editar si hay una ejecución, dispara `refreshCover` tras guardar el grafo, devuelve el grafo con sus incidencias y sirve consultas públicas solo lectura filtradas por visibilidad y cuenta activa. | `ScenarioController`, `PublicScenarioController`, `ExecutionService`. |
| `PublicGraphProjector`, `PublicScenarioGraph` | Proyecta un escenario guardado sobre una vista pública solo lectura exponiendo únicamente perfiles y parámetros reconocidos en `ContractCatalog`, excluyendo claves no reconocidas o datos privados. | `ScenarioService`, `PublicScenarioController`. |
| `ScenarioValidator` | Revisa el escenario guardado contra los contratos y la disponibilidad de fichas: rangos, fichas deshabilitadas (`TEMPLATE_DISABLED`), conexiones obligatorias, ciclos, capacidades que un Load Balancer o un `DOWNSTREAM_HTTP` reenvían de sus destinos (intersección memoizada con guarda de ciclos), máximo de componentes ejecutables, balanceador con un solo backend (`SINGLE_BACKEND`), escenario vacío, broker al que no lee ningún puerto consumidor y la carga. Nunca impide guardar. | `ScenarioService`, `ExecutionService`. |
| `ScenarioGraph` | El escenario más sus incidencias, lo que devuelve el servicio. | `ScenarioService`, controlador. |
| `DeletionService`, `DeletionReviewLoop`, `PendingDeletion`, `AdminPendingProjectDeletion` | Borra escenarios y proyectos en dos pasos (por propietario o por `ADMIN` sobre cuentas activas o inactivas, respetando el orden `users → projects → scenarios → executions`) e implementa `AccountProjectControl` para el borrado de cuentas: la petición los oculta, pide Stop, sustituye o retira la portada y publica `DeletionWorkEvent`; `DeletionReviewLoop` (`ReviewLoop`, `SmartLifecycle`) despierta tras el *commit* (y al liberar una ejecución) para ejecutar `DeletionService` y después `AccountDeletionService` en la misma vuelta (`2 s` en activo, `5 min` en reposo o con limpieza agotada) ([ADR 0034](adr/0034-borrado-en-dos-pasos-con-la-fila-como-trabajo.md), [ADR 0038](adr/0038-despertar-por-avisos-y-reposo-sin-sondeo.md)). | `ProjectController`, `ScenarioController`, `AdminProjectController`, `AdminScenarioController`, `AccountDeletionService`, Spring (`SmartLifecycle`). |
| `ScenarioExecutionControl` | Lo que `project` necesita de las ejecuciones: si el escenario está reservado, pedir Stop, saber si la limpieza está bloqueada y borrar el historial. La implementa `execution`, así `project` no depende de él. | `ScenarioService`, `DeletionService`. |
| `DetailNormalizer` | Recorta y normaliza nombres y descripciones. | `ProjectService`, `ScenarioService`. |
| `Project`, `ProjectVisibility`, `Scenario` | Las entidades, visibilidad (`PRIVATE`/`PUBLIC` con `publishedAt` coherente) y portada (`coverScenarioId`, `coverImageKey`). `Scenario.replaceGraph` comprueba la revisión y las reglas estructurales del grafo y de su carga. | Servicios. |
| `Workload` | La carga del escenario: objetivo (puede quedar vacío), perfil, parámetros, semilla y, si se ha movido, su posición en el lienzo. No es un componente; se guarda con el grafo en `scenario_workload`. | `Scenario`, validador, `Execution`. |
| `Component`, `ComponentDraft`, `Connection` | Un nodo guardado, un nodo recibido para guardar y una flecha (origen, puerto, destino). | `Scenario`, validador, `Execution`. |
| `ValidationIssue` | Una incidencia: gravedad, código, mensaje, elemento y campo. | Validador, front. |
| `ProjectRepository`, `ScenarioRepository` | Búsquedas por dueño, proyecto y proyectos públicos de cuentas activas (`@EntityGraph` de `owner`), con una consulta SQL (`searchPublicProjects`) que filtra por autor, texto y bloques, mira todos los escenarios de cada proyecto y elige el que se dibuja; bloqueo pesimista (`findWithLock…`, `findForUpdate…`), asignación atómica de primera portada (`selectCoverScenarioIfMissing`) y claves de portada en uso. | Servicios. |

### `activity`

| Clase | Qué hace | Quién la usa |
| --- | --- | --- |
| `ActivityController`, `ActivityDTO`, `ActivityDayDTO`, `ActivityMapper` | Actividad propia (`GET /api/v1/users/me/activity`, con la zona horaria en `zone`) y pública (`GET /api/v1/public/users/{username}/activity`). La pública siempre usa UTC: si aceptara una zona, repitiendo la petición con varias se sabría a qué hora empezó una ejecución. | Front: `activity-service`. |
| `ActivityService`, `Activity` | Cuenta por día las filas creadas en las últimas 53 semanas, sin lo que se está borrando. A los demás solo les cuenta lo de los proyectos que ahora son públicos. | `ActivityController`. |

### `examples`

| Clase | Qué hace | Quién la usa |
| --- | --- | --- |
| `ExampleLoader`, `ExampleMode` | Al arrancar con `load`, crea los ejemplos que nunca se cargaron y después sus avatares y portadas. Con `remove`, pide el borrado de las cuentas que cargó y las olvida. Con `off`, nada ([ADR 0035](adr/0035-carga-de-ejemplos-con-registro-propio.md)). Nunca lanza un experimento. | Spring, al iniciar. |
| `ExampleData` | El contenido: las cuentas de Marta e Iker, sus 16 proyectos y sus 26 escenarios, con los valores por defecto de `ContractCatalog` y los cambios de cada ejemplo. | `ExampleLoader`. |
| `ExampleRecord`, `ExampleRecordRepository` | Qué ejemplos se cargaron ya y qué cuenta o proyecto es cada uno. | `ExampleLoader`. |

### `execution`

| Clase | Qué hace | Quién la usa |
| --- | --- | --- |
| `ExecutionController` | Run (`POST …/executions`), Stop (`…/{id}/stop`), ejecución actual (`…/current`), detalle propietario (`…/{id}`), página acotada de eventos/logs (`…/{id}/event-page`) y flujo SSE (`…/{id}/events`). | Front: `execution-service`, `execution-history-service`, `use-execution-events`. |
| `ExecutionHistoryController` | `GET /api/v1/executions`: listado paginado solo del propietario con filtros por escenario, resultado y fechas y ordenación en BD. | Front: `execution-history-service`. |
| `ExecutionEventStream`, `TooManyStreamsException` | Envía los eventos de una ejecución a una pestaña, cada uno con su id como cursor, en un hilo virtual: lee la base de datos cuando `ExecutionEventSignal` avisa y como mucho cada 15 s (cada segundo si nadie escucha), manda `renew` al caducar el token, `reset` con `id:<último-cursor>` si el cursor ya no existe, o con el estado final si la ejecución terminó y no queda ningún evento que lo diga, y un latido cada 15 s. Cinco flujos por cuenta como mucho (429). Al apagarse el backend, cierra todos. | `ExecutionController`. |
| `ExecutionDTO`, `ExecutedComponentDTO`, `ExecutedConnectionDTO`, `ExecutedWorkloadDTO`, `ExecutionEvidenceDTO`, `ExecutionSummaryDTO`, `ExecutionEventPageDTO`, `RunExecutionDTO`, `ExecutionMapper` | Representaciones JSON de la ejecución completa (snapshot inmutable, conexiones, plan sin secretos y estado de retención `evidence`), resumen paginado del historial y páginas acotadas de eventos/logs (compartiendo formato de ítem con SSE). | `ExecutionController`, `ExecutionHistoryController`. |
| `ExecutionMetricsController`, `ExecutionMetricsDTO`, `MetricComponentDTO`, `MetricDescriptorDTO`, `MetricSampleDTO` | `GET …/executions/{id}/metrics`: la serie de CPU, memoria y métricas de todos los nodos de una ejecución, con su fuente, unidades, límites y los contadores y *gauges* declarados por cada nodo (`counters` como lista de `MetricDescriptorDTO` con `name`, `kind`, `unit` y los opcionales `subject`/`subjectLabel` para métricas por backend). | Front: `execution-service`, `use-execution-metrics`. |
| `ExecutionExceptionHandler` | Convierte un Run con errores en 422 con la lista de incidencias. | Spring. |
| `ExecutionService`, `ExecutionView` | Reserva la revisión exacta (idempotente, una sola activa), apunta Stop y lee la actual o una del propietario (`getOwn`). Devuelve la vista completa (incluyendo política de retención), leída dentro de su transacción, porque la capa web no tiene sesión de base de datos. No toca Docker. | `ExecutionController`, `ExecutionHistoryService`. |
| `ExecutionHistoryService`, `ExecutionHistorySort`, `ExecutionResultFilter`, `ExecutionEventCategory` | Listado paginado del historial propio (con validación de rango y ordenación en BD) y lectura acotada por cursor (`limit + 1`) de eventos (`STATE`/`EVENT`) o logs (`LOG`) con metadatos de retención. | `ExecutionHistoryController`, `ExecutionController`. |
| `EvidenceRetentionPolicy`, `EvidenceRetentionConfiguration`, `EvidenceRetentionService` | Política configurable en días enteros positivos (`logs` 7 d, `events` y `metrics` 30 d desde `released_at`) publicada como bean y purga periódica/invocable por lotes acotados en SQL nativo dirigida con `EXISTS` desde `executions`, preservando resúmenes, snapshots y ejecuciones activas o sin evidencia recogida. | Spring (`@Scheduled`), `ExecutionService`, `ExecutionHistoryService`. |
| `ExecutionEventSignal` | Despierta a los flujos de una ejecución cuando PostgreSQL avisa de eventos nuevos (trigger de V17, `LISTEN execution_events`) con una conexión propia fuera del pool. Si la conexión se cae, reconecta cada segundo y, al volver, despierta a todos (ADR 0017). | `ExecutionEventStream`. |
| `ExecutionFeed` | Lo siguiente que recibe un observador: hasta 200 eventos tras su cursor, si la ejecución terminó y si la cuenta sigue activa. | `ExecutionEventStream`. |
| `CounterScraper` | Consulta en paralelo el endpoint `/metrics` de los nodos que declaran contadores (plazo de 3 s), filtra cada serie Prometheus por sus etiquetas opcionales (o suma todas si no declara filtro) y omite los nodos que no responden. | `TelemetryCollector`. |
| `TelemetryCollector` | Cada 5 s (`@Scheduled fixedRate`), protegido por la guarda en memoria `reconciler.isSampling()` para no consultar la BD fuera de `RUNNING`, lee la CPU, la memoria y los contadores de cada nodo fuera de cualquier transacción y los guarda. Una lectura fallida deja un hueco y no afecta al experimento. | Spring (`@Scheduled`), `ExecutionReconciler`. |
| `ExecutionMetricsService` | Lee una página de la serie de todos los nodos de una ejecución para su propietario, con los límites, descriptores y `subjectLabel` resueltos desde `ExecutedComponent`, y valida rango, cursor y límite. | `ExecutionMetricsController`. |
| `ExecutionScenarioControl` | Implementa `ScenarioExecutionControl`: el escenario está reservado mientras haya una ejecución sin liberar, y el historial borrado solo incluye ejecuciones liberadas. | `ScenarioService`, `DeletionService`. |
| `ExecutionAccountControl` | Implementa `AccountExecutionControl`: solicita parada administrativa (`ACCOUNT_DEACTIVATED`) sobre una ejecución activa al desactivar o borrar una cuenta, reintenta limpiezas atascadas, despierta flujos SSE tras el `commit` y proyecta el estado de limpieza pendiente sin exponer cuentas activas. | `UserService`, `AccountDeletionService`, `AdminUserController`. |
| `PlanCompiler` | Responde si un perfil y un puerto de un tipo tienen soporte en su driver (`runs`, `runsPort`, lo pregunta Run antes de reservar) y convierte la ejecución en un `ExecutionPlan` tipado: nodos por clave con imagen, variables, salud, evidencia, contadores y límites, más la carga de k6. Agrupa por puerto las dependencias ordenadas determinísticamente (`Map<String, List<Dependency>>`), rechaza puertos no soportados y guarda sus destinos en `Wiring.dependencies`. Sin secretos ni sintaxis de Compose. | `ExecutionService`. |
| `ComponentDriver`, `HttpServiceDriver`, `WorkerDriver`, `PostgresqlDriver`, `RedisDriver`, `RabbitmqDriver`, `LoadBalancerDriver` | Lo que cada tipo añade al plan: perfiles y puertos (`ports()`), imagen, comando y usuario fijos, variables, contraseñas por referencia, almacenamiento tipado (`EPHEMERAL`/`PERSISTENT`), sonda de salud, límites medidos de CPU, memoria y procesos (`limits()`), evidencia, métricas Prometheus (`counters(host, component, dependencies)` con `MetricKind`, unidad, filtro `labels` y `subject` opcional), `httpUrl` y `address`, con helper *fail-closed* `ComponentDriver.single()`. `HttpServiceDriver` ejecuta los 5 perfiles HTTP; `WorkerDriver` ejecuta `CONSUMER` en `demo-app` con puerto opcional `result` (PostgreSQL/Redis); `PostgresqlDriver`, `RedisDriver` y `RabbitmqDriver` ejecutan las dependencias temporales (PostgreSQL y RabbitMQ con volumen persistente etiquetado por ejecución y `/var/run/postgresql` efímero; Redis solo en memoria); `LoadBalancerDriver` ejecuta `ROUND_ROBIN` y `LEAST_CONNECTIONS` en `infracture/load-balancer:0.1.0` generando `HAPROXY_CONFIG` en Java (`nbthread 1`, `maxconn 2000`, `hard-stop-after 5s`, `option redispatch 1`, `resolvers docker`, `httpchk /health`), sonda `/health` en `:8404`, evidencia `:8080/` y métricas agregadas y por backend en `:8404/metrics?scope=backend&scope=server`. | `PlanCompiler`. |
| `ExecutionCredentials` | Deriva la contraseña temporal de cada nodo (HMAC-SHA256 con una clave que solo vive en memoria) y la da como variables `INFRACTURE_SECRET_…` para el proceso de Compose. Nunca se guarda. | `ComposeRuntimeEngine`, `LogRedactor`. |
| `ExecutionReconciler`, `ExecutionReconcilerLoop`, `ExecutionWorkEvent` | Máquina de control de Docker conducida por `ExecutionReconcilerLoop` (`ReviewLoop`, `SmartLifecycle`): arranca al instante al recibir `ExecutionWorkEvent` en `AFTER_COMMIT` (Run, Stop, Retry cleanup o desactivación), revisa cada 2 s en activo y cada 5 min en reposo o con limpieza agotada ([ADR 0038](adr/0038-despertar-por-avisos-y-reposo-sin-sondeo.md)); arranca los nodos y k6, sondea `GET /` por capas, vigila nodos y carga, aplica el plazo, recupera ejecuciones de un proceso anterior, limpia, publica `DeletionWorkEvent` al liberar y mantiene la guarda `isSampling()` para `TelemetryCollector`. | Spring (`SmartLifecycle`), `ExecutionService`, `ExecutionScenarioControl`, `ExecutionAccountControl`, `TelemetryCollector`. |
| `ExecutionScheduling` | Activa `@EnableScheduling` para `TelemetryCollector` y `EvidenceRetentionService`; los tests de API apagan este planificador y los `ReviewLoop` con `infracture.execution.reconciler.enabled=false`. | Spring. |
| `RuntimeEngine`, `ComposeRuntimeEngine`, `RuntimeStatus`, `LogLine`, `ResourceUsage` | Habla con Docker con el CLI: `up --wait`, `startLoad`, `stopLoad` (para k6 y lee su código y su resumen), `ps`, `logs --timestamps`, `stats --no-stream`, `down -v`, barrido por etiquetas y unirse a la red. Es el único sitio que conoce Compose: traduce el `ExecutionPlan` a un fichero Compose (`render`, con el confinamiento del ADR 0030 y volúmenes nombrados etiquetados para `PERSISTENT` según el ADR 0039) y devuelve estados, líneas y consumos por clave de nodo. Mientras arranca, pregunta cada segundo si debe parar y, si es así, termina el comando. | Reconciler, `TelemetryCollector`. |
| `LoadReport` | Lo que dejó k6: código de salida (0 terminó, 105 lo paró Stop, vacío si nunca arrancó) y resumen. | Motor, reconciler. |
| `RuntimeEngineException`, `StartCancelledException` | Docker no pudo hacer algo; su mensaje acaba como motivo del fallo o de la limpieza fallida. La segunda dice que el arranque se canceló por Stop, que no es un fallo. | Motor, reconciler. |
| `ComponentStatus` | Estado de un nodo según Docker: arrancando, sano, no sano o parado. | Motor, diario, DTO. |
| `ExecutionJournal` | Escribe los eventos en la misma transacción que el cambio que describen y con la fila de la ejecución bloqueada, para que se confirmen en el orden de su id: fases, causa de parada, limpiezas fallidas, estados de nodo cuando cambian, respuestas y líneas de log (100 por vuelta, 1.000 por nodo y ejecución). Lee lo último visto de cada nodo. | Reconciler, servicio. |
| `LogRedactor` | Limpia cada línea de log: los secretos del propio backend, las contraseñas temporales de la ejecución, el valor tras `password=` o `token=`, los tokens Bearer y los JWT, y corta a 500 caracteres. | `ExecutionJournal`. |
| `ServiceProbe` | Una petición `GET /` al servicio como evidencia de que funciona (hasta 16 KiB, conservando también cuerpos no-2xx como `502`/`504` `problem+json`). | Reconciler. |
| `ScenarioNotRunnableException` | Run encontró errores; lleva las incidencias. | `ExecutionService`, handler. |
| `Execution` | La entidad: fase, causa de parada (gana la más grave), resultado, plazo del tiempo límite, nombre congelado del escenario, copia congelada, plan, duración generada (`duration_seconds`) y marcas de purga de solo lectura (`*_purged_at`, V30). Lleva aparte los fallos de limpieza, que no cambian el resultado. | Servicio, reconciler, historial. |
| `ExecutedComponent` | Copia inmutable de un nodo tal como estaba al reservar. | `Execution`, `MetricSample`. |
| `ExecutionPlan` | Lo que se ejecuta, en términos de Infracture: proyecto, etiquetas, un servicio por nodo (clave, `host`, `Container` con `Storage(path, StorageKind)` `EPHEMERAL`/`PERSISTENT`, `Wiring`, sonda HTTP o por comando, evidencia, `Counters` con endpoint y series tipadas `MetricSeries` con `metric`, `MetricKind` `COUNTER`/`GAUGE`, `unit`, filtro `labels` opcional y `subject` UUID opcional, límites) y la carga con su objetivo. Se guarda en `executions.plan` (JSONB). | `PlanCompiler`, motor, reconciler, métricas, DTO. |
| `MetricSample`, `MetricSampleRepository` | CPU, memoria y contadores acumulados de un nodo en un instante, con valores vacíos o contadores ausentes si no hubo lectura; tablas `execution_metric_samples` (V19) y `execution_counter_samples` (V23). La consulta de una página por cursor y rango. | `TelemetryCollector`, `ExecutionMetricsService`. |
| `ExecutedWorkload`, `LoadSummary` | Copia de la carga al reservar y el resumen agregado de k6 al terminar; lo que k6 no midió queda vacío. Se guarda el primer resumen. | `Execution`, reconciler, DTO. |
| `Phase`, `StopCause`, `Outcome` | Qué hace el motor, por qué para y cómo acabó. | `Execution`, DTO. |
| `ExecutionRepository` | La ejecución activa (con bloqueo y nodos), la última de un escenario, si un escenario está reservado y `searchOwnHistory` paginado del propietario con `@EntityGraph`. | Servicio, historial, reconciler, reservas. |
| `ExecutionEvent`, `ExecutionEventRepository` | Un hecho de la ejecución (`STATE`, `EVENT` o `LOG`), inmutable, con su id creciente como cursor; tabla `execution_events` (V16), que avisa de cada inserción (V17). Consultas por cursor, por tipo, paginación por categoría (`findByExecutionIdAndKindInAndIdGreaterThanOrderById`) y recuento de líneas por nodo. | Diario, `ExecutionFeed`, `ExecutionHistoryService`. |

### `mail`

| Clase | Qué hace | Quién la usa |
| --- | --- | --- |
| `MailProperties`, `MailEncryption` | Valida al arrancar las siete propiedades `infracture.mail.*` (`NONE`/`STARTTLS`/`TLS`, credenciales completas y solo con cifrado, remitente único sin saltos de línea) y enmascara su `toString()`. | `MailConfiguration`, `MailDeliveryService`. |
| `MailConfiguration` | Construye el `JavaMailSender` con *timeouts* acotados (5 s conexión, 30 s lectura/escritura) y verificación TLS estricta en `STARTTLS`/`TLS`, sin sustituir el `TaskScheduler` de Spring Boot. | Spring, `MailDeliveryService`. |
| `OutgoingMail`, `MailLayout` | Evento inmutable de correo (con `toString()` redactado y rechazo de saltos de línea) y constructor reutilizable de texto plano + HTML con la identidad de `DESIGN.md` y escape HTML. | `AccountMailService`, `MailDeliveryService`. |
| `MailDeliveryService`, `MailLogSanitizer` | Construye mensajes `multipart/alternative` directos (conservando `Message-ID` en reintentos), escucha `OutgoingMail` en `AFTER_COMMIT` (`fallbackExecution = true`) sobre un ejecutor privado de hilos virtuales, reintenta solo fallos transitorios (3 intentos: 0, +5 s, +15 s) y registra logs con direcciones enmascaradas y causas sanitizadas sin cuerpos ni direcciones completas. | Spring (eventos), `AccountMailService`. |

### `shared` y arranque

| Clase | Qué hace | Quién la usa |
| --- | --- | --- |
| `ConflictException`, `InvalidDataException`, `NotFoundException` | Errores de negocio comunes: 409, 400 y 404. | Todos los servicios. |
| `ApiExceptionHandler` | Traduce cualquier error a `application/problem+json` con un mensaje claro ([ADR 0024](adr/0024-errores-de-la-api-como-problemdetail.md)); el almacenamiento caído es un 503. | Spring. |
| `ApiErrorController` | Sustituye al `BasicErrorController` de Spring Boot en `/error` (`@Hidden`) para que despachos de error de contenedor respondan `application/problem+json` sin HTML Whitelabel ni detalles internos. | Contenedor / Spring MVC. |
| `SpaWebConfig` | Sirve los ficheros estáticos de React (`/assets/**` con caché inmutable y rutas profundas a `index.html` con `no-cache`) sin interceptar `/api`, `/actuator`, `/v3`, `/swagger-ui` ni `/error`, y comparte esa guarda con `SecurityConfig`. | Spring MVC, `SecurityConfig`. |
| `storage/ObjectStorage`, `StoredObject` | Guarda, lee, borra y lista ficheros por clave; el resto del código no sabe qué servidor hay detrás ([ADR 0033](adr/0033-rustfs-como-almacenamiento-s3.md)). | `AvatarService`, `ProjectCoverService`. |
| `storage/S3ObjectStorage`, `StorageConfiguration` | Implementación con el SDK de AWS sobre un bucket que crea en la primera escritura, y el único `S3Client` con *timeouts* acotados, configurado con `infracture.storage.*`. | Spring. |
| `storage/StorageUnavailableException` | El servidor de almacenamiento no pudo completar la operación. | `ApiExceptionHandler`, `AvatarService`, `ProjectCoverService`. |
| `ReviewLoop`, `DeletionWorkEvent` | Bucle despertable sobre hilo virtual (`ReentrantLock`/`Condition`, sin `interrupt()` al apagar, con agrupación de avisos y reintento ante errores) y evento de dominio compartido tras el *commit* para despertar borrados pendientes desde `project`, `identity` y `execution` ([ADR 0038](adr/0038-despertar-por-avisos-y-reposo-sin-sondeo.md)). | `ExecutionReconcilerLoop`, `DeletionReviewLoop`, `DeletionService`, `AccountDeletionService`, `ExecutionReconciler`. |
| `InfractureBackendApplication` | Punto de entrada de Spring Boot. | `./mvnw spring-boot:run`, imagen. |

## Frontend

Rutas relativas a `frontend/app/`. Los ficheros de `features/*/model/` son los tipos de los DTO del backend con el mismo nombre; no se listan uno a uno.

### Rutas (`routes/`)

| Fichero | Qué hace |
| --- | --- |
| `home.tsx`, `not-found.tsx` | Landing con la explicación del producto y accesos coherentes por actor (monta las piezas de `features/landing`) y página 404 integrada para URLs desconocidas. |
| `public-layout.tsx`, `discover.tsx`, `public-project.tsx`, `public-scenario.tsx`, `public-profile.tsx` | Layout público con sesión opcional, descubrimiento con dos vistas (diseños de uno en uno o lista con búsqueda y orden) y filtro por bloques, con el estado en la dirección, detalle público solo lectura con escenarios paginados, visor de grafos públicos solo lectura (`/discover/:projectId/scenarios/:scenarioId`) y perfil público de cuentas activas con avatar, biografía, proyectos fijados, actividad y proyectos publicados. |
| `register.tsx`, `login.tsx`, `logout.tsx`, `verify-email.tsx`, `confirm-email-change.tsx`, `account.tsx`, `account-settings.tsx`, `admin-accounts.tsx`, `admin-projects.tsx`, `admin-project.tsx`, `admin-scenario.tsx`, `admin-catalogue.tsx` | Alta, inicio y cierre de sesión, verificación del correo tras el registro (`/account/verify-email` en el valle térmico), confirmación del cambio de correo (`/account/confirm-email-change` reutilizando el valle térmico y `VerificationCodePanel`), perfil propio (`/account`) con aviso discreto si el correo no está verificado, proyectos fijados, actividad y últimas ejecuciones, ajustes de la cuenta (`/account/settings`, con estado y verificación *inline* de correo y resumen de cambio pendiente) y paneles administrativos de cuentas (`/admin/accounts`), proyectos ajenos acotados (`/admin/projects`, detalle y visor de grafo solo lectura) y catálogo fijo (`/admin/catalogue`) con guarda de rol `ADMIN`. |
| `private-layout.tsx` | Envuelve las páginas privadas y exige sesión (`requireUser`). |
| `projects.tsx`, `new-project.tsx`, `project.tsx` | Lista de proyectos propios, alta, y página de un proyecto con la tabla de sus escenarios. La `action` de `project.tsx` atiende también a la lista: nombre, visibilidad, portada y borrados. |
| `new-scenario.tsx`, `scenario.tsx` | Alta de escenario y el editor; `scenario.tsx` carga todo lo que necesita el lienzo, también la ejecución actual. |
| `live-run.tsx` | La ejecución en marcha de un escenario (`…/scenarios/:scenarioId/live`), con `live-stage`. Si no hay ninguna, vuelve al diseño; si acaba de terminar, lleva a ella en Runs. |
| `scenario-runs.tsx`, `execution-detail.tsx` | Las ejecuciones terminadas de un escenario. La primera (`…/scenarios/:scenarioId/executions`) lleva a la última o dice que aún no hay ninguna; la segunda (`…/executions/:executionId`) carga la ejecución con sus lecturas y eventos y la enseña con `run-stage`. |

### `shared/` y `components/`

| Fichero | Qué hace |
| --- | --- |
| `shared/api/all-pages.ts` | Lee todas las páginas de un recurso paginado. |
| `shared/api/api-fetch.ts` | Todas las llamadas HTTP: añade CSRF, renueva la sesión ante un 401 y convierte los errores en `HttpError`. |
| `shared/use-paged-items.ts` | Primera página de una lista más las que se cargan después, sin repetir elementos y con el error de la última petición. |
| `shared/use-cancel-pending-search.ts` | Cancela de forma síncrona una búsqueda diferida al pulsar cualquier enlace (`click` en fase de captura) o al abandonar la ruta. |
| `components/app-header.tsx`, `components/notice.tsx`, `components/route-error-view.tsx`, `logo.tsx`, `paged-list.tsx`, `user-avatar.tsx` | Barra superior compartida responsive (Discover y Projects con sesión, Admin y cuenta/acceso), estática en toda la aplicación y con panel flotante al hacer scroll solo en la landing (`floatOnScroll`); aviso de una línea con su acción, que usan el lienzo, los formularios y las listas; el mismo aviso con reintento para una lista que no carga dentro de una página que sigue en pie, isotipo, lista paginada y la foto de la cuenta en círculo, con las iniciales si no hay. `components/ui/` son los componentes de shadcn sin cambios. |
| `components/heat-columns.tsx` | Gráfico de una magnitud en el tiempo con columnas de puntos y la escala térmica. Lo usa la demo de la landing. |
| `components/fractured-text.tsx` | Titular cortado por una grieta que se abre dentro de `data-broken="true"`. Lo usan la landing y el acceso. |

### `features/error-page`

| Pieza | Qué hace |
| --- | --- |
| `error-page.tsx`, `night-shift.tsx`, `exit-key.tsx` | Página de error a pantalla completa para la ruta desconocida, el `ErrorBoundary` de `root.tsx` y la administración sin permiso (403): una sala de servidores de noche con el código en el monitor y la lámpara del techo como interruptor y una tecla como única salida. |
| `route-error-page.tsx` | `ErrorBoundary` común de las rutas que no tienen nada que mostrar sin sus datos: sesión caducada (401) con vuelta a la misma página, no encontrado o de otra cuenta (404) y fallo de carga con reintento. |

### `features/landing`

Todo son ejemplos fijos: la landing no llama a la API, y sabe si hay sesión por `public-layout`.

| Fichero | Qué hace |
| --- | --- |
| `components/fault-demo.tsx`, `fault-scenario.ts` | Escenario de ejemplo que se ejecuta, falla y se recupera al bajar por la página o con sus botones. El reducer decide qué componentes se degradan según sus dependencias. |
| `components/component-parts.tsx`, `machines.ts`, `machine-stage.ts` | Los seis tipos de componente dibujados en SVG, en una parrilla y todos en marcha: qué hace cada uno, cómo se rompe y cómo vuelve. `MachineStage` lleva el reloj y las animaciones de cada dibujo. |
| `components/spare-comparison.tsx`, `spare-scene.ts` | El mismo servicio caído, solo y con otro de repuesto, a la vez. Se reproduce una vez al llegar a ella y deja el resultado a la vista. Usa el mismo motor y las mismas piezas que los componentes, y dibuja una barra por petición. Es un ejemplo fijo. |
| `globe.ts`, `globe-geography.ts`, `horizon.ts` | Los dos dibujos en canvas: el planeta de puntos con sus ciudades en la portada, que bajo ella cae en columnas de calor, y su amanecer tras el nombre en el pie. Son decorativos y devuelven su función de limpieza. |
| `use-reveal.ts`, `landing.css` | Aparición de los bloques al entrar en pantalla, preferencia de movimiento reducido y los estilos, todos dentro de `.landing`. |

### `features/auth`, `features/admin`, `features/profile` y `features/projects`

| Fichero | Qué hace |
| --- | --- |
| `auth/api/auth-service.ts`, `auth/api/public-profile-service.ts`, `auth/session.ts` | Llamadas de cuenta, sesión y perfil público; `requireUser` y la redirección segura tras iniciar sesión. |
| `auth/components/*` | Formularios de acceso, registro y cuenta, y campo de contraseña. `auth-layout.tsx` es la página centrada que comparten acceso, registro y verificación de correo; `verification-code-panel.tsx` (`verification-code.css`) implementa la entrada animada de 6 dígitos (`3 — 3` sobre `InputOTP`) con verificación automática, cuenta atrás persistente y reutilización *inline* en ajustes. `avatar-form.tsx` elige, recorta en círculo y sube o quita la foto; `edit-profile-dialog.tsx` edita foto, nombre, biografía y usuario; `change-email-dialog.tsx` (`change-email-dialog.css`) abre el diálogo de solicitud de cambio de correo con el esquema en vivo de ruta actual → nueva dirección; `settings-row.tsx` abre el formulario de un ajuste en su fila, también el de borrar la cuenta. `auth/account-action.ts` guarda los cambios de las dos páginas. |
| `auth/live-check.ts`, `auth/components/auth-field.tsx`, `auth/components/form-error.tsx` | Comprobación de los campos del acceso y el registro mientras se escribe, con las mismas reglas que el servidor; campo de una línea que dice qué falla debajo, lista de requisitos de la contraseña y error general del formulario. |
| `auth/heat-valley.ts`, `auth/auth.css` | El valle de columnas de calor, en canvas, que hay detrás del acceso y el registro, y los estilos de las dos páginas, dentro de `.auth`. Es decorativo. |
| `auth/crop-image.ts` | Dibuja el recorte elegido en un PNG de 512 px antes de subirlo. |
| `admin/api/admin-user-service.ts`, `admin/api/admin-project-service.ts`, `admin/api/admin-catalogue-service.ts`, `admin/admin-loader.ts`, `admin/admin-queries.ts` (filtros de la URL), `admin/components/*` | Llamadas administrativas de cuentas (`/api/v1/admin/users`), proyectos/escenarios acotados (`/api/v1/admin/projects`) y catálogo (`/api/v1/admin/component-templates`), guarda compartida `loadAsAdmin`, layout y navegación (`admin-page.tsx`, `admin-nav.tsx`), filas (`admin-account-row.tsx`, `admin-project-row.tsx`, `admin-template-row.tsx`), errores dedicados (`admin-project-error.tsx`) y panel de borrados pendientes de cuentas (`pending-account-deletions.tsx`). |
| `profile/api/activity-service.ts`, `profile/components/*` | Lo que comparten el perfil propio y el público: la página con la persona a un lado (`profile-page.tsx`), los proyectos fijados y su selector (`pinned-projects.tsx`, `pin-projects-dialog.tsx`, que también los guarda), el mapa del año (`activity-map.tsx`), que trata los días como UTC para que ninguno cambie de fecha, y la sección privada de proyectos con estrella del perfil propio (`starred-projects-section.tsx`). |
| `projects/api/*` | Llamadas de proyectos y escenarios. |
| `projects/components/*`, `details-form-data.ts` | Portada automática con respaldo al isotipo (`project-cover.tsx`), tarjeta de proyecto de los perfiles, con el diseño de su portada (`project-card.tsx`), botón de estrella estilo GitHub con contador dividido (`star-button.tsx`, junto a `StarCount` y `RailStarAction`), confirmación de borrado en cuenta y administración (`confirm-deletion.tsx`) y avance de los borrados pendientes (`pending-deletions.tsx`), navegador reutilizable de proyectos públicos (`public-project-browser.tsx`), migas, formulario de nombre y descripción y página de error o 404. |
| `projects/project-overview.ts`, `components/project-list.tsx`, `components/project-block.tsx`, `components/public-scenario-table.tsx`, `components/scenario-table.tsx`, `components/scenario-runs.tsx` | Los proyectos propios. `public-scenario-table` aísla la tabla pública sin ejecuciones ni menús para que `/discover/{id}` no descargue código privado y `scenario-table` la reutiliza añadiendo historial y acciones. `project-overview` reúne escenarios, ejecuciones y, solo en la página del proyecto, los diseños; `project-list` ordena por último uso y pide los diseños del proyecto señalado la primera vez que lo dibuja, `project-block` lo pinta como una manzana de edificios, en rojo los que fallaron la última vez, y la tabla dice de qué componentes está hecho cada escenario. |
| `projects/components/composer-sheet.tsx`, `empty-canvas.tsx` | Hoja en la que se crea un proyecto o un escenario, con el selector de visibilidad y sus textos, y dibujo que ocupa el sitio de un diseño vacío. |
| `projects/discover-params.ts`, `use-graph.ts`, `components/discover-feed.tsx`, `discover-row.tsx`, `found-scenario.tsx`, `block-tray.tsx`, `architecture-stage.tsx`, `architecture-sketch.tsx`, `discover.css` | Discover. `discover-params` lee y escribe el estado en la dirección; `discover-feed` pasa los diseños de uno en uno y carga solo el visible y sus vecinos; `discover-row` es la fila de la lista, que reutiliza `public-project-browser`; `found-scenario` nombra el escenario dibujado cuando no es la portada; `block-tray` elige los bloques. `architecture-sketch` dibuja un grafo con sus peticiones y `architecture-stage` permite ampliarlo y moverlo. |
| `projects/components/visibility-menu.tsx`, `project-menu.tsx`, `scenario-menu.tsx`, `delete-dialog.tsx`, `scenario-switcher.tsx`, `clone-scenario-dialog.tsx`, `clone-scenario-trigger.tsx`, `clone-scenario.ts` | Acciones del propietario en menús (`components/ui/menu.tsx`): visibilidad, nombre, portada, duplicado/clonado (`clone-scenario-dialog` con selector de destino integrado y manzana isométrica `CloneCityBlock` de `project-block.tsx`, más `clone-scenario-trigger` para el editor y las vistas públicas con deshabilitación ante fichas desactivadas y retorno tras login) y borrado con confirmación. `scenario-switcher` cambia de escenario sin salir de la vista abierta. |

### `features/scenario-canvas`

| Fichero | Qué hace |
| --- | --- |
| `components/scenario-bar.tsx` | La barra superior de un escenario, con sus vistas: **Design**, **Runs** y, mientras hay una ejecución en marcha, **Live**. El editor le añade sus botones. |
| `components/scenario-canvas.tsx` | El editor completo: lienzo de React Flow a todo el ancho con la paleta, el zoom y el panel lateral flotando encima, y los avisos. No enseña medidas de la ejecución. Decide qué se puede hacer en cada momento (guardar, Run, solo lectura). |
| `components/public-scenario-viewer.tsx` | Visor público solo lectura de un grafo de escenario (`/discover/:projectId/scenarios/:scenarioId`): zoom, paneo por ratón/táctil/teclado, directorio de componentes, inspector de nodos, conexiones, carga y detalles sin controles de edición, guardado, ejecución ni historial. |
| `canvas-view.ts` | Utilidades compartidas entre el editor y el visor público: tema de React Flow, límites del tablero, etiquetas/puertos de nodos, la carga y su cable como piezas de React Flow (`toLoadNode`, `toLoadEdge`) y el hook `useBoardViewport`. |
| `graph-reducer.ts` | El estado del grafo y todas sus acciones: añadir, mover, conectar, configurar, la carga y su sitio (`loadPosition`), guardar y conflicto. |
| `connections.ts` | Identidad de las flechas, cálculo memoizado de capacidades efectivas por nodo (`offeredCapabilitiesMap`, igual que `ScenarioValidator.offeredCapabilities`) y comprobación local de compatibilidad (`connectionIssue`). |
| `draft-storage.ts` | El borrador sin guardar en `localStorage`, por cuenta y escenario, con la carga. |
| `api/graph-service.ts`, `api/execution-service.ts` | Leer y guardar el grafo; Run, ejecución actual, Stop y la URL del flujo de eventos con su cursor. |
| `component-catalogue/api/workload-profile-service.ts` | Lee los perfiles de carga con sus límites (`GET /api/v1/workload-profiles`). |
| `use-execution.ts` | Estado de la ejecución, Run y Stop sin dobles envíos (Stop también reintenta una limpieza fallida). Vuelve a leer la ejecución con cada estado o evento del flujo, y al volver a la pestaña, por si otra la reservó. |
| `use-execution-events.ts` | Sigue el flujo SSE de una ejecución con `EventSource` y avisa de cada cambio de estado o evento: renueva la sesión y reabre tras el último al recibir `renew`, y lo cierra al recibir la liberación. |
| `execution-counters.ts`, `wire-traffic.ts`, `event-text.ts` | Vocabulario que usan Live y Runs: el nombre de cada contador, qué contadores salen por cada puerto y cada evento en una frase. |
| `execution-status.ts` | Palabra y tono de cada fase, de cada estado de nodo y de la carga, con el vocabulario de `DESIGN.md`, y el texto de la cuenta atrás. |
| `components/component-palette.tsx`, `components/canvas-zoom.tsx` | Las piezas que flotan sobre el lienzo, para añadirlas con un clic o arrastrando, con la carga aparte; y el zoom, que también usa el visor público. |
| `components/board-map.tsx` | El borde del tablero sobre el lienzo y el minimapa con el tablero entero, que mueve la vista al pulsarlo. Los usan el editor y el visor público. |
| `components/component-node.tsx` | Cómo se dibuja un nodo: su máquina, puertos, parámetros cambiados e incidencias (`issue-count.tsx`, que comparte con la carga). |
| `canvas-pieces.ts`, `components/piece.tsx`, `piece.css` | La geometría común del canvas y Discover: dónde entran y salen los cables de cada tipo y la curva que los une. `Piece` pinta el dibujo y sus colores en cada tema y estado. |
| `piece-drawings.ts`, `isometric.ts` | El dibujo de cada tipo como un sólido isométrico, y los trazos con los que se construye (cajas, discos, tambores, placas). Las portadas usan los mismos dibujos: `piece-drawings.test.ts` los exporta a `backend/src/main/resources/covers/pieces.txt` y falla si no coinciden. |
| `components/load-node.tsx` | La carga como un grupo de personas con su frecuencia y un solo puerto. Se mueve, se conecta y se borra como un componente, pero sus cambios van al `Workload` del escenario. |
| `components/cable.tsx`, `components/wire-edge.tsx`, `components/traffic-dots.tsx` | Un cable y sus conectores, el cable que se arrastra al conectar y los trazos que lo recorren en Live y Runs (animación en `app.css`). |
| `components/node-inspector.tsx` | Formulario del nodo seleccionado y sus conexiones. |
| `components/parameter-field.tsx` | Campo de un parámetro entero con su nombre, unidad, descripción y límites; lo usan el nodo y la carga. |
| `components/workload-inspector.tsx` | Panel Load: añadir, configurar o quitar la carga (objetivo, perfil, números, suma en vivo de pesos y semilla). |
| `components/issue-list.tsx`, `issue-note.tsx` | Panel de incidencias y una incidencia en una línea. Las de la carga abren el panel Load. |
| `components/scenario-details.tsx` | Nombre y descripción del escenario en el panel lateral. |
| `components/run-button.tsx`, `execution-badge.tsx`, `status-icon.tsx` | Botón Run/Stop/Retry cleanup, estado de la ejecución en la cabecera de Live e icono de cada estado. |
| `components/component-icon.tsx` | Icono vectorial y etiqueta legible (`formatComponentType`) de cada tipo de componente. |

### `features/execution-history`

| Fichero | Qué hace |
| --- | --- |
| `api/execution-history-service.ts` | Llamadas HTTP al historial paginado (`GET /api/v1/executions`), las terminadas aparte de la que está en marcha, detalle de ejecución (`…/executions/{id}`) y páginas acotadas de eventos/logs (`…/event-page`). |
| `run-record.ts` | Reúne lo que se sabe de una ejecución: la copia congelada, todas sus páginas de métricas y eventos, y si falta algo por no haber podido cargarse. Los logs se piden aparte. |
| `run-series.ts` | Los cálculos, sin React: tráfico por segundo a partir de los contadores, porcentaje del límite, estado en cada momento, dónde empezó el fallo y las escalas de la gráfica. |
| `run-measures.ts` | Todas las medidas de un componente, las cuente él o quien lo usa: orden, palabras, si es un problema, su valor en un momento o en total y cuántos problemas hubo hasta entonces. |
| `run-findings.ts` | Lo que destaca de una ejecución, en frases: qué cayó, cuánto falló, quién se acercó a su límite y dónde se acumuló trabajo. |
| `run-player.ts` | El reproductor de una ejecución terminada: momento, pausa y velocidades según su duración. |
| `use-live-run.ts` | Sigue la ejecución en marcha y la para: recibe eventos y avisos de logs en tiempo real por SSE (`useExecutionEvents`), pide métricas incrementales cada 5 s (con respaldo si el SSE no está disponible) y, al llegar `RELEASED`, recarga la ruta para pasar a Runs. |
| `run-layout.ts` | Coloca los componentes en columnas según quién llama a quién, porque la ejecución no guarda las posiciones del canvas. |
| `components/live-stage.tsx`, `run-stage.tsx`, `run-frame.tsx` | Las cabeceras de la ejecución en marcha (tiempo, estado y Stop) y de una terminada (resultado, lista desplegable y avisos), y lo que comparten: pantalla completa y cifras. |
| `components/run-dashboard.tsx`, `run-stage.css` | El cuerpo común de las dos: lo que destaca, el dibujo, la gráfica y la tabla. Guarda el momento y la medida elegidos. |
| `components/run-board.tsx`, `run-timeline.tsx`, `run-chart.tsx`, `run-table.tsx`, `run-details.tsx`, `run-events.tsx`, `run-list.tsx` | Las piezas: el dibujo con su tráfico, la gráfica con los momentos señalados y sus controles, la tabla de componentes, el detalle de uno o de la carga, los eventos con sus logs y la lista de ejecuciones, de diez en diez y con filtro de fallos. |
| `history-format.ts` | Etiquetas de resultado sin falsos éxitos según `stopCause`, formateo de duraciones/fechas. |

## Fuera de las aplicaciones

| Ruta | Qué es |
| --- | --- |
| `backend/src/main/resources/db/migration/` | Migraciones de Flyway, de `V1` en adelante. Nunca se editan una vez en `main`. |
| `demo-app/` | La imagen `infracture/demo-app`, compartida por HTTP Service (`APP_ROLE=http`) y Worker (`APP_ROLE=worker`, validado en arranque por `DemoStartupValidator`): en `http` aplica a la API, nunca a `/health` ni `/metrics`, el límite de concurrencia, la espera y los errores simulados (`ResponseDelay`), y ejecuta `STATELESS`, `DATABASE_CRUD` (`GET`/`POST`/`PUT /items` sobre PostgreSQL temporal con 1.000 ítems iniciales y `queryDelayMs` en cada consulta), `CACHE_ASIDE` (`CacheConfiguration` con Lettuce e `ItemCache` con claves `item:<dbHost>:<id>`, `X-Cache: HIT\|MISS\|BYPASS`, invalidación borrar→escribir→borrar en `PUT` y `cache_errors`, con `ItemStore` e `ItemCache` restringidos a `APP_ROLE=http`), `QUEUE_PRODUCER` (`QueueConfiguration` con conexión separada de publicación, `TaskTopology`, `TaskPublisher` y `TaskController`: declara `infracture.tasks` e `infracture.tasks.failed`, valida `POST /tasks` y responde `202` solo tras *publisher confirm* o `503` `problem+json`) y `DOWNSTREAM_HTTP` (`DownstreamClient`, con `downstreamTimeoutMs` y `502`/`504` `problem+json`, y `DownstreamForwardController`, que reenvía solo `/items` y `/tasks` a su destino); en `worker` (`CONSUMER`, `WorkerConfiguration`, `WorkerTaskConsumer`, `WorkerResultStore`, `WorkerPostgresResultConfiguration` y `WorkerRedisResultConfiguration`) consume `infracture.tasks` con `prefetch=1` y hasta 20 consumidores en paralelo, persiste resultados opcionalmente antes del ACK manual en PostgreSQL (`task_results` con `ON CONFLICT DO NOTHING`, *timeouts* acotados y salud `db`) o Redis (`result:<taskId>` con `SET NX EX 1800`, `REJECT_COMMANDS` y salud `redis`) según `RESULT_URL`, gestiona reintentos acotados con `x-attempt` hasta `MAX_ATTEMPTS` y enrutado confirmado a `infracture.tasks.failed` (incluyendo fallos de escritura), apagado ordenado acotado (4 s con cierre forzado de canal), indicador `workerConsumer` y métricas Prometheus en `/metrics`. |
| `load-generator/` | La imagen `infracture/load-generator`: k6 con un script fijo por perfil de carga, la librería compartida `scripts/lib/` (selección determinista por semilla, mezcla CRUD, generación secuencial de tareas y resumen común), sus pruebas unitarias en `test/` y `run.sh`, que elige el script. |
| `load-balancer/` | La imagen `infracture/load-balancer`: `haproxy:3.2.29-alpine` fijada por digest con el usuario no privilegiado `haproxy` y el entrypoint fijo `run.sh`, que vuelca `HAPROXY_CONFIG` a `/tmp/haproxy.cfg` (`tmpfs`) y ejecuta `haproxy -db`. |
| `docker/Dockerfile`, `docker/entrypoint.sh`, `docker/docker-compose.yml`, `docker/docker-compose-dev.yml`, `docker/docker-proxy/haproxy.cfg`, `docker/README.md` | Imagen conjunta multi-etapa (React estático + Spring + CLI de Docker), arranque TLS local (autofirmado persistido o PEM propio), Compose de distribución estable (`0.1`) y desarrollo (`dev`) autocontenidos con `docker-proxy` e inventario de variables. | Distribución local HTTPS/443 y perfil `app` de desarrollo. |
| `compose.yaml` | PostgreSQL, RustFS y Mailpit (`platform-mail`) de desarrollo y, con `--profile app`, el proxy y el backend en contenedor. |
| `backend/eclipse-formatter.xml`, `.zed/settings.json` | El formato único del código Java: Spotless lo comprueba en `./mvnw verify` y jdtls lo aplica al guardar en Zed. |
| `scripts/` | Arranque de desarrollo, entornos desechables de las pruebas de integración y de navegador, y utilidades de publicación OCI en `scripts/ci/` (`resolve-manual-target.sh`, `resolve-dev-target.sh`, `resolve-release-target.sh`, `assert-branch-tip.sh`, `assert-tag-commit.sh`, `validate-publish-inputs.sh`, `render-oci-compose.sh`, `verify-published-artifacts.sh` y su suite `test-publish-distribution.sh`). `plan-checks.sh` decide qué suites necesita `Full CI` y `split-tests.mjs` reparte los experimentos entre máquinas. |
| `.github/workflows/publish-distribution.yml`, `.github/workflows/publish-manual.yml`, `.github/workflows/publish-dev.yml`, `.github/workflows/publish-release.yml`, `.github/actions/build-infracture-images/` | Flujo compartido de compilación multi-arquitectura (`linux/amd64,linux/arm64`) y publicación en DockerHub (imagen combinada, tres imágenes demo y Compose OCI) con guardas de punta viva (`dev`), inmutabilidad/anti-regresión de tag (`release`) y validación anónima final, invocado por el disparador manual (`workflow_dispatch`), el canal automático `dev` (`workflow_run` tras `Full CI` en `main`) y el flujo de release (`release` publicada + `workflow_dispatch` de preparación sin secretos). |
| `docs/models/execution-lifecycle/` | El modelo TLA+ del ciclo de vida de una ejecución. |
| `docs/images/development-guide/` | Diagramas de arquitectura enlazados desde `docs/development-guide.md`: cinco escenas Excalidraw editables (`.excalidraw` + PNG `@2x`) para despliegue (`01-arquitectura-despliegue`), servidor (`02a-servidor-identidad-catalogo`, `02b-servidor-proyectos-ejecucion`) y cliente (`03a-cliente-acceso-proyectos-admin`, `03b-cliente-editor-ejecucion`), más la lámina HTML+SVG (`_base.css`) y PNG `@2x` del modelo de dominio (`04-modelo-dominio`). |
| `docs/images/v0.1/` | Las 12 capturas reales de Infracture `0.1` (visitante, usuario registrado con **Design**, **Live** y **Runs**, y administración) enlazadas desde `README.md` y `docs/features.md`. |
| `docs/installation-and-usage.md` | Guía de instalación, configuración y uso local mediante Docker Compose OCI por plataforma (macOS, Linux y Windows), HTTPS/TLS, ejemplos, persistencia, diagnóstico y alcance estrictamente local. |
| `docs/features.md` | Presentación funcional de Infracture `0.1.0` agrupada por tipo de usuario (visitante, registrado y administrador), con capturas reales y enlace al vídeo de demostración (`#130`). |
| `docs/initial-features.md` | Conservación histórica de la lista inicial de funcionalidades y referencia a los bocetos previos a Fase 3, separada del estado actualizado en `docs/detailed-features.md`. |

## Explicaciones visuales

Páginas interactivas guardadas en [`docs/explainers/`](explainers/). Se abren directamente en el navegador, sin servidor:

| Página | Qué explica |
| --- | --- |
| [De Run a Stop](explainers/run-to-stop.html) | El recorrido completo de un experimento paso a paso, con lo que cambia en la base de datos y en Docker, en cuatro casos: todo bien, falla el arranque, un nodo cae y falla la limpieza. |
| [PlanCompiler paso a paso](explainers/plan-compiler.html) | Cómo una ejecución reservada se convierte en el plan de Compose, etapa a etapa, en JSON y en YAML. |
| [Proxy de Docker](explainers/docker-proxy.html) | Por qué el backend llega a Docker a través de HAProxy y qué llamadas deja pasar. |