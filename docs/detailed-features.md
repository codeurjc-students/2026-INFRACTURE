# Funcionalidades detalladas

Este documento actualiza el listado completo de funcionalidades del proyecto indicando su estado en la versión **0.1** y describiendo el comportamiento realmente implementado. La definición original de fases anteriores se conserva intacta en [Funcionalidades iniciales](initial-features.md).

## Funcionalidad básica

| Funcionalidad | Tipo de usuario | Estado |
| --- | --- | --- |
| [Consulta pública](#consulta-pública) | Anónimo, registrado y administrador | **Implementada** |
| [Registro, acceso y perfil](#registro-acceso-y-perfil) | Registrado y administrador | **Implementada** |
| [Gestión de proyectos](#gestión-de-proyectos) | Registrado y administrador | **Implementada** |
| [Escenarios y canvas](#escenarios-y-canvas) | Registrado y administrador | **Implementada** |
| [Catálogo de componentes](#catálogo-de-componentes) | Registrado y administrador | **Implementada** *(con ajuste)* |
| [Conexiones y validación](#conexiones-y-validación) | Registrado y administrador | **Implementada** |
| [Ejecución local](#ejecución-local) | Registrado y administrador | **Implementada** |
| [Observación e historial](#observación-e-historial) | Registrado y administrador | **Implementada** |
| [Administración](#administración) | Administrador | **Implementada** |

### Consulta pública
*Anónimo, registrado y administrador*

- Página de entrada interactiva en `/` con escenario de ejemplo, recorrido por los seis componentes y comparativa de fallo.
- Exploración de proyectos publicados en `/discover` en dos modos (*For you* de uno en uno y *Search* paginado de 10 en 10), con búsqueda por proyecto o escenario, ordenación por fecha, nombre o carga y filtro de hasta cuatro componentes sobre todos los escenarios de cada proyecto.
- Visor de grafos en solo lectura (`/discover/:projectId/scenarios/:scenarioId`), perfiles públicos de cuentas activas con biografía, proyectos fijados y mapa de actividad pública (`/users/:username`), y páginas de error `404`, `403` y `500`.

### Registro, acceso y perfil
*Registrado y administrador*

- Registro con inicio de sesión automático, inicio y cierre de sesión con JWT en cookies seguras renovables (7 días), protección CSRF y validación de campos al escribir.
- Perfil en `/account` con biografía, hasta tres proyectos públicos fijados, mapa de actividad del último año y avatar con recorte circular guardado en RustFS.
- Cambio de correo o contraseña con revocación del resto de sesiones y autoeliminación de cuenta en `/account/settings`, protegiendo al único administrador.

### Gestión de proyectos
*Registrado y administrador*

- Creación, listado y edición de proyectos propios (privados por defecto) en `/projects`, con búsqueda por proyecto o escenario y vista isométrica de edificios por escenario.
- Publicación y retirada voluntaria en `/discover`, portadas SVG generadas automáticamente a partir del escenario elegido (con respaldo al logotipo) y borrado definitivo deteniendo antes cualquier ejecución activa.

### Escenarios y canvas
*Registrado y administrador*

- Escenarios editables dentro de cada proyecto con salto rápido desde el lienzo.
- Vista **Design** a pantalla completa para diseñar hasta 50 componentes en borrador (12 ejecutables por defecto) con la carga posicionable como una pieza más, límites del tablero y minimapa.
- Borrador local aislado por cuenta y guardado atómico de la revisión completa con detección de conflictos entre pestañas.

### Catálogo de componentes
*Registrado y administrador — implementada con ajuste frente al diseño inicial*

- Seis tipos controlados y diez perfiles ejecutables: `HTTP Service` (`STATELESS`, `DATABASE_CRUD`, `CACHE_ASIDE`, `QUEUE_PRODUCER`, `DOWNSTREAM_HTTP`), `Load Balancer` (`ROUND_ROBIN`, `LEAST_CONNECTIONS`), `Worker` (`CONSUMER`), `PostgreSQL`, `Redis` y `RabbitMQ`.
- Cuatro perfiles de carga sintética (`CONSTANT_HTTP`, `REPEATED_READ`, `WEIGHTED_CRUD` y `TASK_PRODUCER`) configurados directamente sobre el escenario.
- **Ajuste frente al diseño inicial:** en `0.1` las plantillas del sistema son un conjunto fijo administrable (renombrado y activación/desactivación), sin creación de variantes personalizadas ni subida de iconos.

### Conexiones y validación
*Registrado y administrador*

- Conexiones dirigidas entre puertos compatibles con propagación de capacidades en cadenas `DOWNSTREAM_HTTP` y `Load Balancer`.
- Validación al guardar y antes de ejecutar (puertos obligatorios, ciclos, límites y desajustes al cambiar de perfil) con panel de incidencias diferenciando errores bloqueantes y avisos informativos.

### Ejecución local
*Registrado y administrador*

- Ejecución real con Docker Compose en red aislada a través de un proxy restringido (sin exponer el socket Docker a los experimentos) y una única ejecución activa por instancia.
- Carga reproducible con Grafana k6 tras comprobar la salud de los servicios, límite automático de duración (30 minutos por defecto), parada con limpieza etiquetada y recuperación sin reanudación automática tras caídas del servidor.

### Observación e historial
*Registrado y administrador*

- Eventos y logs en vivo por Server-Sent Events con reconexión por cursor y ocultación de secretos, junto a la lectura cada 5 segundos de CPU, memoria y métricas Prometheus por componente.
- Vista **Live** durante la ejecución y vista **Runs** por escenario para ejecuciones terminadas, con el diseño en funcionamiento, todas las medidas de cada componente y una gráfica en una sola pantalla; en **Runs**, además, reproductor de 1× a 60×, salto al fallo, informe completo con conclusiones (*Report*) y paginación con filtro de fallos.
- Instantáneas congeladas y retención configurable (7 días para logs, 30 días para eventos y métricas), conservando siempre el diseño y el resumen de carga.

### Administración
*Administrador*

- **Cuentas (`/admin/accounts`):** listado paginado, edición exclusiva del nombre visible, retirada de avatar, desactivación/reactivación reversible y borrado definitivo protegiendo al único administrador.
- **Proyectos (`/admin/projects`):** consulta en solo lectura de proyectos públicos y privados y de sus grafos, despublicación y borrado permanente sin editar diseños ni ver ejecuciones ajenas.
- **Catálogo (`/admin/catalogue`):** renombrado y activación/desactivación reversible de las seis plantillas del sistema.

## Funcionalidad intermedia

| Funcionalidad | Tipo de usuario | Estado |
| --- | --- | --- |
| Verificación del correo | Registrado y administrador | **Pendiente** |
| Recuperación de contraseña por correo | Registrado y administrador | **Pendiente** |
| Parada y reinicio de componentes | Registrado y administrador | **Pendiente** |
| Pausa y reanudación | Registrado y administrador | **Pendiente** |
| Latencia controlada | Registrado y administrador | **Pendiente** |
| Análisis de ejecución | Registrado y administrador | **Parcial** |
| Comunidad de proyectos | Registrado y administrador | **Parcial** |
| Gestión de imágenes | Registrado y administrador | **Parcial** |

- **Verificación del correo:** confirmación de la dirección de registro mediante enlace o código por correo electrónico.
- **Recuperación de contraseña por correo:** restablecimiento de contraseña mediante enlace o código temporal por correo electrónico.
- **Parada y reinicio de componentes:** detener y reiniciar componentes individuales dentro de una ejecución conservando el contexto.
- **Pausa y reanudación:** pausar temporalmente un componente compatible y reanudarlo sin crear otra ejecución.
- **Latencia controlada:** inyectar y retirar latencia dinámica sobre una conexión en caliente (por ejemplo con Toxiproxy); en `0.1` los retardos, el *jitter* y las tasas de error se configuran antes de lanzar la ejecución.
- **Análisis de ejecución:** en `0.1` existen eventos, métricas Prometheus, CPU y memoria por componente en vivo y después (con reproducción temporal); quedan pendientes la comparación entre estado esperado y observado, la comparativa entre ejecuciones y el análisis de impacto.
- **Comunidad de proyectos:** la consulta de perfiles públicos (con biografía, proyectos fijados, actividad y contadores de seguimiento), el seguimiento de perfiles con filtro *Following* en Discover, listas dedicadas `/users/:username/followers` y `/following` y ajuste de privacidad en `/account/settings`, el marcado de proyectos públicos ajenos con estrellas (con recuento público, gráfica histórica acumulativa con tabla accesible en proyectos públicos, ordenación por estrellas en Discover y perfiles públicos, ordenación por tendencia de 30 días en Discover y lista privada buscable en `/account`) y la exploración de proyectos publicados ya están implementados; queda pendiente clonar proyectos públicos completos como copia privada.
- **Gestión de imágenes:** en `0.1` están implementados el avatar de usuario en RustFS y las portadas SVG automáticas de proyectos; queda pendiente la subida administrativa de iconos personalizados para el catálogo.

## Funcionalidad avanzada

| Funcionalidad | Tipo de usuario | Estado |
| --- | --- | --- |
| Laboratorios guiados | Anónimo, registrado y administrador | **Pendiente** |
| Gamificación educativa | Registrado y administrador | **Pendiente** |
| Conceptos explorados | Registrado y administrador | **Pendiente** |
| Profesor de IA (Lab Mentor) | Registrado y administrador | **Pendiente** |
| Control avanzado de recursos | Registrado y administrador | **Pendiente** |

- **Laboratorios guiados:** consultar, realizar y administrar retos sobre escenarios preparados (como *Single Point of Failure*, *Cache Failure* y *Worker Recovery*).
- **Gamificación educativa:** registrar objetivos, intentos y una puntuación sencilla sin ranking global.
- **Conceptos explorados:** mostrar al finalizar cada laboratorio los conceptos asociados y reunirlos en el perfil sin duplicados.
- **Profesor de IA (Lab Mentor):** explicar resultados, logs, dependencias y conceptos mediante una API externa consultiva sin control directo sobre Docker.
- **Control avanzado de recursos:** estudiar límites dinámicos de CPU y memoria y otras mejoras de experimentación en fases posteriores.
