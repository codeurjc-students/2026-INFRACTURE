# Funcionalidades de Infracture 0.1.0

Este documento describe las funcionalidades implementadas en la versión **0.1.0** de Infracture agrupadas por tipo de usuario, siguiendo la estructura prevista para la demostración en vídeo de ~1 minuto.

- Para el estado completo de cada requisito (implementado, parcial o pendiente) y sus diferencias frente al diseño inicial, véase [Funcionalidades detalladas](detailed-features.md).
- Para instalar y ejecutar la aplicación localmente mediante Docker Compose OCI, véase la [Guía de instalación y uso local](installation-and-usage.md).
- Para el contrato HTTP completo de los endpoints implicados, véase [`docs/api/`](api/).

> **Estado de capturas reales y vídeo (`#130`):** las funcionalidades descritas a continuación corresponden al comportamiento implementado y verificado en `main` para la candidata `0.1.0` (`#124`). Las **capturas de pantalla reales** y el **vídeo de ~1 minuto con voz en off** quedan **pendientes de captura final** tras concluir el pulido visual del frontend, y se enlazarán en cada bloque antes del cierre de `#130` y la publicación de `#131`. No se incluyen bocetos de Fase 1 como sustituto de capturas reales.

## Índice

- [1. Usuario anónimo (visitante)](#1-usuario-anónimo-visitante)
- [2. Usuario registrado](#2-usuario-registrado)
- [3. Administrador](#3-administrador)
- [4. Guion de referencia para el vídeo (~1 minuto)](#4-guion-de-referencia-para-el-vídeo-1-minuto)

---

## 1. Usuario anónimo (visitante)

Cualquier persona que abre Infracture sin iniciar sesión puede conocer el producto y explorar arquitecturas publicadas en modo solo lectura, sin acceso a cuentas privadas, edición ni ejecución.

### 1.1 Página de entrada (`/` — Landing)

- Presenta el propósito de Infracture con un escenario de ejemplo interactivo, un recorrido por los seis tipos de componente disponibles y una comparativa visual del mismo fallo con y sin servicio de respaldo.
- Enlaza directamente al registro (`/register`), al inicio de sesión (`/login`) y a la exploración pública (`/discover`).
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

### 1.2 Exploración pública de proyectos (`/discover` y `/discover/:id`)

- Muestra únicamente los proyectos publicados voluntariamente por cuentas activas. Un proyecto sin componentes en ninguno de sus escenarios no aparece, salvo que se busque por texto; en el perfil de su autor sí se lista.
- **For you** enseña los diseños de uno en uno, del más reciente al más antiguo, y pide más al acercarse al final. **Search** es la lista: búsqueda por nombre y descripción del proyecto o por nombre de escenario, orden por fecha, nombre o carga, y botón **More results** (10 elementos por página).
- En las dos vistas, la bandeja de bloques limita los resultados a los proyectos con algún escenario que use los componentes elegidos (hasta cuatro; repetir uno pide esa cantidad). El filtro queda en la dirección, así que se puede compartir.
- Cada proyecto aparece una sola vez y se dibuja el escenario que coincide, con su nombre si no es la portada; el orden por carga usa la de ese escenario. Sin búsqueda ni filtro se dibuja la portada o, si está vacía, el escenario con componentes más antiguo.
- Al abrir un proyecto (`/discover/:id`) se consultan su nombre, descripción, enlace al autor y la tabla de escenarios con los componentes de cada uno, sin exponer correo electrónico ni datos privados.
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

### 1.3 Visor público de escenarios en solo lectura (`/discover/:projectId/scenarios/:scenarioId`)

- Permite abrir cualquier escenario de un proyecto publicado y recorrer su grafo completo con zoom, paneo y directorio de componentes.
- El inspector lateral muestra el perfil, los parámetros de dominio, las conexiones y la configuración de carga (`Workload`) en modo estrictamente solo lectura, sin controles de guardado, borrado ni `Run`.
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

### 1.4 Perfiles públicos (`/users/:username`) y páginas de error

- Muestra nombre visible, nombre de usuario, avatar y biografía (si existen), los proyectos fijados, el mapa de actividad del último año y los demás proyectos publicados, paginados, de cuentas activas, cada uno con el diseño de su portada, que se pone en marcha al señalarlo (en la lista, una búsqueda o una portada vacía enseñan otro escenario, como en Discover); las cuentas desactivadas o inexistentes devuelven páginas de error coherentes (`404`, `403`, `500`) con el mismo estilo de la aplicación. Los errores que ocupan toda la página (no existe, es de otra cuenta, falta permiso, sesión caducada o fallo de carga) muestran una sala de servidores de noche con el código en la pantalla de un monitor; la lámpara del techo se enciende y se apaga.
- La actividad pública solo cuenta proyectos, escenarios y ejecuciones por día (en UTC) de los proyectos que son públicos en ese momento, también lo hecho antes de publicarlos. No da horas, nombres ni resultados. Al despublicar o borrar un proyecto, su actividad deja de verse.

---

## 2. Usuario registrado

Al registrarse (`/register`, con inicio de sesión automático) o iniciar sesión (`/login`), el usuario dispone de una sesión segura mediante cookies `HttpOnly; Secure` renovables hasta 7 días y protección CSRF (`X-XSRF-TOKEN`).

### 2.1 Perfil, avatar y ajustes de cuenta (`/account` y `/account/settings`)

- En `/account` se consultan el perfil propio, el número de proyectos y de ejecuciones, y la actividad del último año, y se editan el nombre visible, el nombre de usuario, una biografía de hasta 160 caracteres y la foto de perfil (PNG, JPEG o WebP recortada en círculo y almacenada en RustFS; también se puede retirar).
- El mapa de actividad suma cada proyecto creado, cada escenario creado y cada ejecución lanzada, día a día y en la zona horaria del navegador. Borrar un proyecto o un escenario borra también su actividad.
- Se fijan hasta tres proyectos públicos, en el orden en que se eligen, y todo el mundo los ve los primeros. Al hacer privado un proyecto deja de estar fijado.
- En `/account/settings` se cambian el correo o la contraseña (revocando las sesiones en otros dispositivos), se cierra sesión y se permite la autoeliminación definitiva de la cuenta confirmando la contraseña actual (`202 Accepted`, deteniendo antes cualquier experimento activo y protegiendo al único administrador).
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

### 2.2 Gestión de proyectos, portadas y publicación (`/projects`)

- Cada cuenta crea, edita y organiza sus propios proyectos (privados por defecto) y sus escenarios.
- `/projects` lista los proyectos por último uso, con su número de escenarios. Al lado se dibuja el proyecto señalado como una manzana de edificios: uno por escenario, más alto cuantos más componentes tiene, y rojo si su última ejecución falló (se miran las 100 ejecuciones más recientes de la cuenta). Dibuja los 36 usados más recientemente y, si hay más, lo dice debajo. Con siete proyectos o más aparece un buscador por proyecto o escenario.
- La página de un proyecto lista sus escenarios por orden de creación, con los componentes de cada uno y el resultado de sus últimas ejecuciones. Desde el canvas se pasa a otro escenario del mismo proyecto sin volver atrás.
- La portada SVG se genera automáticamente a partir del escenario representativo al guardar, y el propietario puede elegir qué escenario actúa como portada (`PUT /api/v1/projects/{id}/cover-scenario`).
- El propietario puede publicar o retirar voluntariamente un proyecto en `/discover`, así como eliminar definitivamente proyectos o escenarios (si hay una ejecución activa, el servidor devuelve `202 Accepted`, la detiene y limpia primero y elimina después el proyecto, su historial y su portada).
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

### 2.3 Editor visual de escenarios, catálogo y validación (`/projects/:projectId/scenarios/:scenarioId`)

- Permite diseñar grafos sobre un canvas visual con los **6 tipos de componente** y **10 perfiles ejecutables** controlados:
  - `HTTP Service` (`STATELESS`, `DATABASE_CRUD`, `CACHE_ASIDE`, `QUEUE_PRODUCER`, `DOWNSTREAM_HTTP`)
  - `Load Balancer` (`ROUND_ROBIN`, `LEAST_CONNECTIONS`, con HAProxy y comprobaciones activas `/health`)
  - `Worker` (`CONSUMER`, con reintentos acotados y almacenamiento opcional de resultados en PostgreSQL o Redis)
  - `PostgreSQL`, `Redis` y `RabbitMQ` (temporales en memoria por ejecución).
- Conecta puertos compatibles según las capacidades ofrecidas y propagadas, permite configurar hasta 50 componentes en borrador (cuota ejecutable de 12 componentes), conserva un borrador local en navegador por cuenta y escenario y gestiona conflictos de guardado entre pestañas sin sobrescribir cambios (`409`).
- Las piezas flotan sobre el canvas y la configuración aparece al lado del componente elegido. El panel **Load** configura una carga reproducible con Grafana k6 (`CONSTANT_HTTP`, `REPEATED_READ`, `WEIGHTED_CRUD` o `TASK_PRODUCER`) dibujada como una pieza más, con su frecuencia: se añade, se mueve, se conecta a su destino y se borra como un componente, y su sitio se guarda con el diseño. El borde del tablero está marcado, nada puede salir de él y el minimapa lo enseña entero.
- El panel de incidencias señala errores bloqueantes (conexiones faltantes, ciclos, límites superados) y avisos informativos (`NO_CONSUMER`, `SINGLE_BACKEND`) que llevan directamente al componente afectado.
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

### 2.4 Ejecución real en Docker, observación en vivo y parada (`Run` → `Stop`)

- Pulsar **Run** guarda los cambios pendientes, valida la revisión exacta, reserva el turno único de ejecución de la instancia local (`409` si ya hay otra en curso) y arranca los contenedores del experimento en una red Docker aislada a través de `docker-proxy`, sin acceso al socket Docker ni a secretos de plataforma.
- Después se abre **Live**, la vista de lo que está corriendo. Arriba, el diseño en funcionamiento con el tráfico de cada conexión; en medio, una gráfica; debajo, una tabla con todas las medidas de cada componente. Se actualiza sola con cada lectura, cada cinco segundos, y puede enseñar la última o el total desde el inicio. Desde ahí se para. La pestaña **Live** solo existe mientras hay una ejecución en marcha; al terminar, la página pasa sola a la ejecución guardada en **Runs**.
- Desde **Live** se consultan también los eventos y los logs, sin contraseñas ni tokens, y la cuenta atrás hasta el límite automático de duración (30 minutos por defecto, configurable con `INFRACTURE_EXECUTION_MAX_DURATION`). Pulsar un componente abre sus medidas, su configuración y lo que le ha pasado.
- **Design** se queda solo con el diseño: mientras hay una ejecución en marcha pasa a solo lectura, con un aviso y el botón **Stop**, y las medidas se ven en **Live** y **Runs**.
- Pulsar **Stop** detiene primero el generador de carga y elimina los contenedores y la red del experimento sin afectar a los datos de plataforma ni a contenedores ajenos; si el backend se reinicia durante una ejecución, reconcilia el experimento como `INTERRUPTED` sin reanudarlo y limpia los recursos huérfanos.
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

### 2.5 Ejecuciones de un escenario (`Runs`)

- **Runs** enseña solo las ejecuciones terminadas del escenario y abre la última. La que está en marcha no aparece hasta que termina. Dos flechas llevan a la anterior y a la siguiente, y una lista desplegable enseña todas por días, con su resultado real (sin falsos éxitos cuando termina por interrupción o fallo) y su duración. La lista carga diez y ofrece «More results»; también puede enseñar solo las que fallaron. Aquí no hay Run ni Stop.
- Una ejecución se lee de arriba abajo, igual que en **Live**: lo que hay que saber en una frase (qué falló, qué se acercó a su límite, dónde se acumuló trabajo), el diseño que se ejecutó con lo que pasó por cada conexión, una sola gráfica y una tabla con una fila por componente. La página puede ocupar toda la pantalla.
- La tabla responde lo mismo de cada componente: tráfico, problemas, CPU, memoria y sus medidas propias. Al pulsar una cifra, la gráfica pasa a enseñarla. Al pulsar un componente se abren todas sus medidas, también las que quedaron a cero, su configuración, sus eventos y sus logs. Medidas propias:
  - `HTTP Service`: errores, peticiones rechazadas, consultas a la base de datos, aciertos y fallos de caché, tareas publicadas y llamadas al servicio siguiente, según su perfil.
  - `Redis`: porcentaje de consultas que respondió la caché, con sus aciertos, fallos y errores. Los cuentan los servicios que la usan.
  - `PostgreSQL`: consultas recibidas y, si la comparten varios, cuántas hizo cada uno.
  - `RabbitMQ`: mensajes en espera, en curso, publicados y entregados.
  - `Worker`: tiempo medio por tarea, tareas completadas, reintentadas y fallidas, y resultados guardados.
  - `Load Balancer`: servicios activos y peticiones enviadas a cada uno.
  - Carga: lo pedido, lo que no llegó a enviarse a tiempo y, por operación, peticiones, fallos, media y percentil 95.
- Una ejecución terminada se recorre como un vídeo: **Play**, pausa, velocidades de 1× a 60× según su duración y un botón que lleva a donde empezó el fallo. Recorre las lecturas guardadas de toda la ejecución, sin volver a ejecutar nada. Al mover el ratón por la gráfica, toda la página enseña ese momento; al pulsar, se queda en él.
- Se conservan el diseño y la carga ejecutados y el resumen de k6. Los logs se guardan 7 días y los eventos y las métricas, 30 por defecto; la página distingue lo caducado, el cero real y lo que nunca se recogió. La latencia solo se conoce como media y percentil 95 de toda la carga.
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

---

## 3. Administrador

La cuenta de administrador inicial se configura en el primer arranque mediante `INFRACTURE_ADMIN_*` ([ADR 0008](adr/0008-administrador-inicial-desde-configuracion.md)) y dispone de tres paneles acotados bajo `/admin/*`.

### 3.1 Administración de cuentas (`/admin/accounts`)

- Listado paginado con búsqueda, filtros y ordenación.
- Edición en línea únicamente del nombre visible (`displayName`) y retirada de avatar con confirmación; el backend rechaza cambios de correo, nombre de usuario, contraseña o rol.
- Desactivación y reactivación reversible de cuentas ordinarias (cerrando sesiones, ocultando contenido público y deteniendo experimentos activos) y borrado definitivo en dos pasos (`202 Accepted`), protegiendo siempre al único administrador (`409`).
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

### 3.2 Moderación de proyectos (`/admin/projects`)

- Consulta paginada con búsqueda y filtros de proyectos públicos y privados, e inspección de grafos de escenarios en solo lectura.
- Permite despublicar proyectos públicos y eliminar definitivamente proyectos o escenarios, sin editar diseños ajenos ni acceder a ejecuciones o historial de otros usuarios.
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

### 3.3 Administración del catálogo (`/admin/catalogue`)

- Muestra las plantillas del sistema en orden determinista, permite renombrarlas en línea y activarlas o desactivarlas de forma reversible.
- Desactivar una plantilla impide añadir nuevos nodos de ese tipo (`400`) y lanzar nuevas ejecuciones que la usen (`422 TEMPLATE_DISABLED`), manteniendo visibles los escenarios guardados, las vistas públicas y el historial previo.
- *Captura real (`0.1.0`): pendiente de captura tras el pulido final del frontend.*

---

## 4. Guion de referencia para el vídeo (~1 minuto)

Guion previsto para grabar la demostración con voz en off una vez finalizado el pulido visual del frontend (sin secretos visibles en pantalla ni en audio):

| Tramo | Actor | Qué se muestra en pantalla | Idea principal de la locución |
| --- | --- | --- | --- |
| `0:00–0:15` | **Visitante** | Landing (`/`) → `/discover` → proyecto publicado → visor solo lectura de un escenario y perfil `/users/marta`. | Qué es Infracture `0.1.0`: explorar arquitecturas distribuidas publicadas y sus grafos sin crear cuenta. |
| `0:15–0:48` | **Usuario registrado** | Inicio de sesión → `/projects` → abrir un proyecto y un escenario en el canvas (componentes, puertos, panel Load) → **Run** → vista **Live** con el diseño en funcionamiento y todas las métricas → **Stop** → **Runs** con el diseño ejecutado, su reproducción y sus evidencias. | Diseñar una arquitectura controlada, ejecutarla localmente en contenedores Docker aislados, observar tráfico, eventos y métricas reales, detener con limpieza automática y conservar el historial. |
| `0:48–1:00` | **Administrador** | `/admin/accounts` → `/admin/projects` → `/admin/catalogue` (renombrar/desactivar plantilla). | Gestión acotada de cuentas, moderación de proyectos y control de disponibilidad del catálogo del sistema. |

---

## Trazabilidad principal

- Especificación de Fase 3: [`docs/PHASE_3_SPEC.md`](PHASE_3_SPEC.md) ([`#60`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/60)).
- Verificación funcional y de calidad de la candidata `0.1.0`: [`#124`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/124) (cerrado).
- Presentación de la versión (README, capturas reales y vídeo): [`#130`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/130) (abierto hasta incorporar capturas reales y vídeo).
- Guía técnica (dominio, API, arquitecturas, calidad y CI/CD): [`docs/development-guide.md`](development-guide.md) ([`#128`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/128), cerrado).
- Instalación y uso local con Docker Compose OCI: [`docs/installation-and-usage.md`](installation-and-usage.md) ([`#129`](https://github.com/codeurjc-students/2026-INFRACTURE/issues/129), cerrado).
